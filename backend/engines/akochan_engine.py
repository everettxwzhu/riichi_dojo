from __future__ import annotations

import asyncio
import json
import math
import time
from pathlib import Path
from typing import Any, Optional

from backend.engines.base import BaseSeatEngine, EngineDecision
from backend.models import CandidateAdvice
from backend.tiles import format_mjai_action_label, normalize_mjai_key

PROJECT_ROOT = Path(__file__).resolve().parents[2]
AKOCHAN_DIR = PROJECT_ROOT / "vendor" / "akochan"
AKOCHAN_EXE = AKOCHAN_DIR / "system.exe"
AKOCHAN_DEFAULT_TACTICS = AKOCHAN_DIR / "setup_mjai.json"
TACTICS_DIR = PROJECT_ROOT / "models" / "akochan_tactics"

# Built-in Akochan rank-point (jun_pt) presets: Avoid 4th / Balanced / Top-seeking
AKOCHAN_PRESETS: dict[str, dict[str, Any]] = {
    "akochan": {
        "name": "Akochan · 天凤避四",
        "jun_pt": [90, 45, 0, -135],
        "description": "天凤凤凰桌顺位配分（+90/+45/0/-135），极度重视避四，放铳风控严格。",
    },
    "akochan_balanced": {
        "name": "Akochan · 均衡标准",
        "jun_pt": [90, 30, -30, -90],
        "description": "经典均衡顺位配分（+90/+30/-30/-90），攻守平衡，适合雀魂等常规规则。",
    },
    "akochan_top": {
        "name": "Akochan · 争一激进",
        "jun_pt": [150, 30, -60, -120],
        "description": "争一高赏顺位配分（+150/+30/-60/-120），类 M-League 风格，进攻更积极。",
    },
}


def _ensure_tactics_file(preset_id: str) -> Path:
    TACTICS_DIR.mkdir(parents=True, exist_ok=True)
    preset = AKOCHAN_PRESETS.get(preset_id) or AKOCHAN_PRESETS["akochan"]
    out = TACTICS_DIR / f"{preset_id}.json"
    if not out.exists():
        base = json.loads(AKOCHAN_DEFAULT_TACTICS.read_text(encoding="utf-8"))
        base["tactics"]["jun_pt"] = preset["jun_pt"]
        out.write_text(json.dumps(base, ensure_ascii=False), encoding="utf-8")
    return out


def probe_akochan() -> tuple[bool, str]:
    if not AKOCHAN_EXE.exists():
        return False, "缺少 vendor/akochan/system.exe"
    if not (AKOCHAN_DIR / "libai.dylib").exists():
        return False, "缺少 vendor/akochan/libai.dylib"
    return True, "C++ 本地二进制已就绪"


def _softmax(vals: list[float], temp: float = 3.0) -> list[float]:
    if not vals:
        return []
    m = max(vals)
    exps = [math.exp(max(-30.0, (v - m) / max(temp, 1e-6))) for v in vals]
    s = sum(exps) or 1.0
    return [e / s for e in exps]


def _parse_akochan_review(raw_list: list[dict[str, Any]]) -> tuple[dict[str, Any], list[dict[str, Any]], list[CandidateAdvice], dict[str, list[dict[str, Any]]]]:
    if not raw_list:
        return {"type": "none"}, [], [], {}

    has_ev = any("pt_exp_total" in (item.get("review") or {}) for item in raw_list)
    if has_ev:
        raw_list = sorted(
            raw_list,
            key=lambda x: float((x.get("review") or {}).get("pt_exp_total", -1e9)),
            reverse=True,
        )

    evs = [float((x.get("review") or {}).get("pt_exp_total", 0.0)) for x in raw_list]
    probs = _softmax(evs, temp=3.5) if has_ev and len(raw_list) > 1 else [1.0 if i == 0 else 0.0 for i in range(len(raw_list))]

    candidates: list[CandidateAdvice] = []
    followups_by_key: dict[str, list[dict[str, Any]]] = {}
    seen: set[str] = set()

    for idx, (item, pr) in enumerate(zip(raw_list, probs)):
        moves = item.get("moves") or []
        if not moves:
            continue
        first = moves[0]
        label = format_mjai_action_label(first)
        if len(moves) >= 2 and first.get("type") in ("reach", "chi", "pon"):
            second_label = format_mjai_action_label(moves[1])
            label = f"{label} → {second_label}"

        key = normalize_mjai_key(first)
        if len(moves) >= 2 and key not in followups_by_key:
            followups_by_key[key] = moves[1:]
        disp_key = key if len(moves) == 1 else f"{key}+{normalize_mjai_key(moves[1])}"
        if disp_key in seen:
            continue
        seen.add(disp_key)

        rev = item.get("review") or {}
        ev_val = round(float(rev["pt_exp_total"]), 2) if "pt_exp_total" in rev else None
        deal_in = round(float(rev["total_houjuu_hai_prob_now"]), 4) if "total_houjuu_hai_prob_now" in rev else None

        if len(candidates) < 8:
            candidates.append(
                CandidateAdvice(
                    action_key=key,
                    label=label,
                    mjai=first,
                    prob=round(pr, 4),
                    ev=ev_val,
                    deal_in_prob=deal_in,
                    is_best=(len(candidates) == 0),
                )
            )

    best_moves = raw_list[0].get("moves") or [{"type": "none"}]
    return best_moves[0], best_moves[1:], candidates, followups_by_key


class AkochanSeatEngine(BaseSeatEngine):
    """Wraps Akochan `system.exe pipe_detailed <tactics.json> <player_id>` with configurable rank-pt preset."""

    def __init__(self, player_id: int, engine_id: str = "akochan", game_mode: str = "4p-red-east"):
        super().__init__(player_id, game_mode)
        self.engine_id = engine_id if engine_id in AKOCHAN_PRESETS else "akochan"
        preset = AKOCHAN_PRESETS[self.engine_id]
        self.name = preset["name"]
        self._tactics_path = _ensure_tactics_file(self.engine_id)
        self._proc: Optional[asyncio.subprocess.Process] = None
        self._lock = asyncio.Lock()
        self._pending_followups: list[dict[str, Any]] = []
        self._last_followups_by_key: dict[str, list[dict[str, Any]]] = {}
        self._last_raw_review: list[dict[str, Any]] = []

    async def _ensure_started(self) -> None:
        if self._proc is not None and self._proc.returncode is None:
            return
        self._proc = await asyncio.create_subprocess_exec(
            str(AKOCHAN_EXE),
            "pipe_detailed",
            str(self._tactics_path),
            str(self.player_id),
            cwd=str(AKOCHAN_DIR),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )

    def _sanitize_event(self, ev: dict[str, Any]) -> dict[str, Any]:
        if ev.get("type") == "start_game":
            return {
                "type": "start_game",
                "kyoku_first": 4 if "east" in self.game_mode else 0,
                "aka_flag": True,
                "names": ["P0", "P1", "P2", "P3"],
            }
        return ev

    def _triggers_akochan_output(self, ev: dict[str, Any]) -> bool:
        t = ev.get("type")
        actor = ev.get("actor")
        if actor is None:
            return False
        if actor == self.player_id and t == "tsumo":
            return True
        if actor != self.player_id and t in ("dahai", "kakan"):
            return True
        return False

    async def feed_events(
        self,
        events: list[dict[str, Any]],
        need_action: bool = False,
        obs: Any = None,
    ) -> Optional[EngineDecision]:
        async with self._lock:
            t0 = time.perf_counter()
            await self._ensure_started()
            assert self._proc and self._proc.stdin and self._proc.stdout

            last_parsed_output: Optional[list[dict[str, Any]]] = None
            last_event: Optional[dict[str, Any]] = None

            for ev in events:
                last_event = ev
                t = ev.get("type")
                if t in ("start_kyoku", "end_kyoku"):
                    self._pending_followups.clear()
                    self._last_followups_by_key.clear()
                    self._last_raw_review = []

                sanitized = self._sanitize_event(ev)
                line = json.dumps(sanitized, separators=(",", ":")) + "\n"
                self._proc.stdin.write(line.encode("utf-8"))
                await self._proc.stdin.drain()

                if self._triggers_akochan_output(sanitized):
                    out_bytes = await asyncio.wait_for(self._proc.stdout.readline(), timeout=15.0)
                    if not out_bytes:
                        raise RuntimeError("Akochan 子进程异常退出")
                    out_str = out_bytes.decode("utf-8", errors="replace").strip()
                    if out_str:
                        try:
                            last_parsed_output = json.loads(out_str)
                            self._last_raw_review = last_parsed_output
                        except json.JSONDecodeError:
                            last_parsed_output = None

            if not need_action:
                return None

            if last_event and last_event.get("actor") == self.player_id and last_event.get("type") in ("reach", "chi", "pon"):
                if self._pending_followups:
                    nxt = self._pending_followups.pop(0)
                    cand = CandidateAdvice(
                        action_key=normalize_mjai_key(nxt),
                        label=format_mjai_action_label(nxt),
                        mjai=nxt,
                        prob=1.0,
                        is_best=True,
                    )
                    return EngineDecision(
                        action_mjai=nxt,
                        candidates=[cand],
                        note=f"{self.name} · 鸣牌/立直后切牌",
                        elapsed_ms=int((time.perf_counter() - t0) * 1000),
                    )
                ev_key = normalize_mjai_key(last_event)
                matched_followups: list[tuple[float, dict[str, Any], dict[str, Any]]] = []
                for item in self._last_raw_review:
                    moves = item.get("moves") or []
                    if len(moves) >= 2 and normalize_mjai_key(moves[0]) == ev_key:
                        rev = item.get("review") or {}
                        matched_followups.append((float(rev.get("pt_exp_total", 0.0)), moves[1], rev))
                if matched_followups:
                    matched_followups.sort(key=lambda x: x[0], reverse=True)
                    probs = _softmax([x[0] for x in matched_followups], temp=3.5)
                    cands = [
                        CandidateAdvice(
                            action_key=normalize_mjai_key(m),
                            label=format_mjai_action_label(m),
                            mjai=m,
                            prob=round(pr, 4),
                            ev=round(ev_v, 2) if "pt_exp_total" in rev else None,
                            deal_in_prob=round(float(rev["total_houjuu_hai_prob_now"]), 4) if "total_houjuu_hai_prob_now" in rev else None,
                            is_best=(i == 0),
                        )
                        for i, ((ev_v, m, rev), pr) in enumerate(zip(matched_followups[:6], probs[:6]))
                    ]
                    return EngineDecision(
                        action_mjai=matched_followups[0][1],
                        candidates=cands,
                        note=f"{self.name} · 后续切牌评估",
                        elapsed_ms=int((time.perf_counter() - t0) * 1000),
                    )
                return None

            if last_parsed_output is None:
                return EngineDecision(
                    action_mjai={"type": "none"},
                    candidates=[],
                    note=f"{self.name} · 无候选动作",
                    elapsed_ms=int((time.perf_counter() - t0) * 1000),
                )

            best_first, followups, candidates, followups_map = _parse_akochan_review(last_parsed_output)
            self._pending_followups = list(followups)
            self._last_followups_by_key = followups_map

            has_ev = any(c.ev is not None for c in candidates)
            note = f"{self.name} · 期望PT与铳率模拟" if has_ev else f"{self.name} · 前期牌效启发式"
            return EngineDecision(
                action_mjai=best_first,
                candidates=candidates,
                note=note,
                elapsed_ms=int((time.perf_counter() - t0) * 1000),
            )

    async def close(self) -> None:
        if self._proc is not None:
            try:
                if self._proc.stdin and not self._proc.stdin.is_closing():
                    self._proc.stdin.close()
                if self._proc.returncode is None:
                    self._proc.terminate()
                    try:
                        await asyncio.wait_for(self._proc.wait(), timeout=2.0)
                    except asyncio.TimeoutError:
                        self._proc.kill()
            except Exception:
                pass
            self._proc = None
