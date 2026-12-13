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

# Built-in Akochan tactics presets: jun_pt + setup_mjai.json overrides + optional EV/deal-in biases
AKOCHAN_PRESETS: dict[str, dict[str, Any]] = {
    "akochan": {
        "name": "Akochan · 天凤避四",
        "tag": "天凤避四",
        "jun_pt": [90, 45, 0, -135],
        "tactics_overrides": {},
        "ev_bias": {},
        "description": "天凤凤凰桌顺位配分（+90/+45/0/-135），极度重视避四，放铳风控严格。",
    },
    "akochan_balanced": {
        "name": "Akochan · 均衡标准",
        "tag": "均衡王道",
        "jun_pt": [90, 30, -30, -90],
        "tactics_overrides": {},
        "ev_bias": {},
        "description": "经典均衡顺位配分（+90/+30/-30/-90），攻守平衡，适合多种竞技规则。",
    },
    "akochan_top": {
        "name": "Akochan · 争一激进",
        "tag": "争一强攻",
        "jun_pt": [150, 30, -60, -120],
        "tactics_overrides": {"use_ori_exp_at_dp_fuuro": True},
        "ev_bias": {},
        "description": "争一高赏顺位配分（+150/+30/-60/-120），类 M-League 风格，进攻更积极。",
    },
    "akochan_saikouisen": {
        "name": "Akochan · 最高位战 10-30",
        "tag": "最高位10-30",
        "jun_pt": [120, 40, -40, -120],
        "tactics_overrides": {"use_ori_exp_at_dp_fuuro": True, "do_kan_ordinary": True},
        "ev_bias": {},
        "description": "对应最高位战 10-30 马点配分（+120/+40/-40/-120），重视一位与二位连对。",
    },
    "akochan_majsoul": {
        "name": "Akochan · 雀魂玉之间",
        "tag": "雀魂玉间",
        "jun_pt": [125, 60, -5, -180],
        "tactics_overrides": {"use_ori_exp_at_dp_fuuro": True},
        "ev_bias": {},
        "description": "雀魂玉之间配分（+125/+60/-5/-180），在强避四基础上积极争冠。",
    },
    "akochan_furo_speed": {
        "name": "Akochan · 鸣牌速攻流",
        "tag": "速攻鸣牌",
        "jun_pt": [135, 35, -45, -125],
        "tactics_overrides": {
            "use_ori_exp_at_dp_fuuro": True,
            "do_ankan_inclusive": True,
            "do_kakan_inclusive": True,
            "do_kan_ordinary": True,
        },
        "ev_bias": {"call_bonus": 10.0, "riichi_bonus": 3.0},
        "description": "鼓励积极吃碰副露与开杠，加快对局节奏、压制门前手。",
    },
    "akochan_iron_wall": {
        "name": "Akochan · 铁壁守势流",
        "tag": "铁壁低铳",
        "jun_pt": [90, 45, 0, -135],
        "tactics_overrides": {
            "do_ankan_inclusive": False,
            "do_kakan_inclusive": False,
            "do_kan_ordinary": False,
            "use_ori_exp_at_dp_fuuro": False,
        },
        "ev_bias": {"call_bonus": -6.0, "riichi_bonus": -4.0, "deal_in_penalty": -160.0},
        "description": "克制开杠与边际鸣牌，对即时放铳率施加重度惩罚，极低铳率稳健派。",
    },
    "akochan_menzen_cannon": {
        "name": "Akochan · 门清重炮流",
        "tag": "门清重炮",
        "jun_pt": [160, 20, -60, -120],
        "tactics_overrides": {"do_kan_ordinary": False},
        "ev_bias": {"call_bonus": -12.0, "riichi_bonus": 9.0, "deal_in_penalty": -35.0},
        "description": "压低边际副露倾向、强化立直打点追求，专注门前高番重炮。",
    },
}


def _ensure_tactics_file(preset_id: str, *, fast_base: bool = False) -> Path:
    TACTICS_DIR.mkdir(parents=True, exist_ok=True)
    preset = AKOCHAN_PRESETS.get(preset_id) or AKOCHAN_PRESETS["akochan"]
    suffix = "_light" if fast_base else ""
    out = TACTICS_DIR / f"{preset_id}{suffix}.json"
    base = json.loads(AKOCHAN_DEFAULT_TACTICS.read_text(encoding="utf-8"))
    base["tactics"]["jun_pt"] = list(preset["jun_pt"])
    if fast_base:
        base["tactics"]["base"] = "light"
    for k, v in (preset.get("tactics_overrides") or {}).items():
        base["tactics"][k] = v
    rendered = json.dumps(base, ensure_ascii=False)
    if not out.exists() or out.read_text(encoding="utf-8") != rendered:
        out.write_text(rendered, encoding="utf-8")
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


def _score_akochan_item(item: dict[str, Any], ev_bias: dict[str, float]) -> float:
    rev = item.get("review") or {}
    base_ev = float(rev.get("pt_exp_total", -1e9))
    if not ev_bias or base_ev <= -1e8:
        return base_ev
    moves = item.get("moves") or []
    first_t = moves[0].get("type", "") if moves else ""
    if first_t == "hora":
        return base_ev + 10000.0  # Never suppress winning actions!
    adj = base_ev
    if first_t in ("chi", "pon"):
        adj += float(ev_bias.get("call_bonus", 0.0))
    elif first_t == "reach":
        adj += float(ev_bias.get("riichi_bonus", 0.0))
    deal_p = rev.get("total_houjuu_hai_prob_now")
    if deal_p is not None and "deal_in_penalty" in ev_bias:
        adj += float(deal_p) * float(ev_bias["deal_in_penalty"])
    return adj


def _parse_akochan_review(
    raw_list: list[dict[str, Any]],
    ev_bias: Optional[dict[str, float]] = None,
) -> tuple[dict[str, Any], list[dict[str, Any]], list[CandidateAdvice], dict[str, list[dict[str, Any]]]]:
    if not raw_list:
        return {"type": "none"}, [], [], {}

    bias = ev_bias or {}
    has_ev = any("pt_exp_total" in (item.get("review") or {}) for item in raw_list)
    if has_ev:
        raw_list = sorted(
            raw_list,
            key=lambda x: _score_akochan_item(x, bias),
            reverse=True,
        )

    evs = [_score_akochan_item(x, bias) for x in raw_list]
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

    def __init__(
        self,
        player_id: int,
        engine_id: str = "akochan",
        game_mode: str = "4p-red-half",
        *,
        akadora: bool = True,
        fast_base: bool = False,
    ):
        super().__init__(player_id, game_mode)
        self.engine_id = engine_id if engine_id in AKOCHAN_PRESETS else "akochan"
        preset = AKOCHAN_PRESETS[self.engine_id]
        self.name = preset["name"]
        self._ev_bias: dict[str, float] = dict(preset.get("ev_bias") or {})
        self._akadora = akadora
        self._tactics_path = _ensure_tactics_file(self.engine_id, fast_base=fast_base)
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
                "aka_flag": bool(self._akadora),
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

            best_first, followups, candidates, followups_map = _parse_akochan_review(
                last_parsed_output,
                ev_bias=self._ev_bias,
            )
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
