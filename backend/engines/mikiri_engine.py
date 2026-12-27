from __future__ import annotations

import asyncio
import math
import sys
import threading
import time
from pathlib import Path
from typing import Any, Optional

from backend.engines.base import BaseSeatEngine, EngineDecision
from backend.models import CandidateAdvice
from backend.tiles import format_mjai_action_label, normalize_mjai_key, tile_zh

PROJECT_ROOT = Path(__file__).resolve().parents[2]
MIKIRI_DIR = PROJECT_ROOT / "vendor" / "mikiri"
MIKIRI_PY_DIR = MIKIRI_DIR / "bindings" / "python"
MIKIRI_LIB_CANDIDATES = [
    MIKIRI_DIR / "build" / "native" / "libmikiri_c.dylib",
    MIKIRI_DIR / "build" / "native" / "libmikiri_c.so",
]
MIKIRI_MODELS_DIR = PROJECT_ROOT / "models" / "mikiri"

# Four-player Miai / Mikiri profiles (same C++ engine, two 49MB safetensors packages)
MIKIRI_PRESETS: dict[str, dict[str, Any]] = {
    "mikiri_b": {
        "name": "Miai B · 均衡标准（Mikiri）",
        "tag": "均衡王道",
        "bot": "B",
        "model_file": "riichi-4p-2613.safetensors",
        "description": "纯自博弈强化学习模型 Miai（Mikiri C++ 引擎），B 配置偏均衡顺位（+45/+15/-15/-45），适合 M-League 及通用半庄。",
    },
    "mikiri_a": {
        "name": "Miai A · 争一强攻（Mikiri）",
        "tag": "争一强攻",
        "bot": "A",
        "model_file": "riichi-4p-2613.safetensors",
        "description": "纯自博弈模型 Miai A 配置（[9,3,3,1] 争一权重），高打点进攻与一位争夺更积极。",
    },
    "mikiri_c": {
        "name": "Miai C · 天凤避四（Mikiri）",
        "tag": "天凤避四",
        "bot": "C",
        "model_file": "riichi-4p-2613.safetensors",
        "description": "纯自博弈模型 Miai C 配置（[3,3,9,1] 避四权重），在 RiichiLab 榜单名列前茅，防守与避四纪律严密。",
    },
    "mikiri_h": {
        "name": "Miai H · 半庄特化（Mikiri）",
        "tag": "半庄特化",
        "bot": "H",
        "model_file": "riichi-4p-H-2613.safetensors",
        "description": "使用独立半庄特化权重（riichi-4p-H-2613）的 Miai H 模型，中后盘顺位与局势判断细腻。",
    },
}

_SHARED_LOCK = threading.Lock()
_SHARED_LIB: Any = None
_SHARED_MODELS: dict[str, Any] = {}


def _find_mikiri_lib() -> Optional[Path]:
    for cand in MIKIRI_LIB_CANDIDATES:
        if cand.exists():
            return cand
    return None


def _ensure_mikiri_syspath() -> None:
    p = str(MIKIRI_PY_DIR)
    if p not in sys.path:
        sys.path.insert(0, p)


def probe_mikiri(engine_id: str = "mikiri_b") -> tuple[bool, str]:
    lib_path = _find_mikiri_lib()
    if lib_path is None:
        return False, "未编译 vendor/mikiri/build/native/libmikiri_c.dylib"
    preset = MIKIRI_PRESETS.get(engine_id) or MIKIRI_PRESETS["mikiri_b"]
    model_path = MIKIRI_MODELS_DIR / preset["model_file"]
    if not model_path.exists() or model_path.stat().st_size < 1_000_000:
        return False, f"缺少权重 models/mikiri/{preset['model_file']}"
    size_mb = model_path.stat().st_size / (1024 * 1024)
    return True, f"C++ Accelerate 已就绪 ({size_mb:.1f} MB)"


def _get_shared_mikiri_model(model_file: str) -> tuple[Any, Any]:
    global _SHARED_LIB
    with _SHARED_LOCK:
        if _SHARED_LIB is None:
            lib_path = _find_mikiri_lib()
            if lib_path is None:
                raise RuntimeError("Mikiri 原生动态库不存在")
            _ensure_mikiri_syspath()
            from mikiri import MikiriLibrary

            _SHARED_LIB = MikiriLibrary(str(lib_path))

        if model_file not in _SHARED_MODELS:
            model_path = MIKIRI_MODELS_DIR / model_file
            if not model_path.exists():
                raise RuntimeError(f"Mikiri 权重不存在: {model_path}")
            _SHARED_MODELS[model_file] = _SHARED_LIB.load_file(str(model_path))

        return _SHARED_LIB, _SHARED_MODELS[model_file]


def _sanitize_for_mikiri(ev: dict[str, Any]) -> dict[str, Any]:
    t = ev.get("type")
    if t == "start_game":
        return {"type": "start_game"}
    return ev


def _format_mikiri_candidate(
    item: dict[str, Any],
    player_id: int,
    rank_idx: int,
) -> CandidateAdvice:
    raw_mjai = dict(item.get("mjai") or {"type": "none"})
    raw_type = str(raw_mjai.get("type") or "none")
    raw_label = str(item.get("label") or "")

    # Mikiri emits combined reach_dahai candidates in top_k; normalize MJAI to "reach"
    # while keeping the informative Chinese label "立直 → 打 X" for Coach / Review UI.
    if raw_type == "reach_dahai" or (raw_type == "reach" and raw_mjai.get("pai")):
        pai = str(raw_mjai.get("pai") or "")
        mjai = {"type": "reach", "actor": player_id}
        label = f"立直 → 打 {tile_zh(pai)}" if pai else "立直"
        action_key = "reach"
    else:
        if raw_type != "none" and "actor" not in raw_mjai:
            raw_mjai["actor"] = player_id
        mjai = raw_mjai
        label = format_mjai_action_label(mjai)
        if not label:
            label = raw_label or "过"
        action_key = normalize_mjai_key(mjai)

    prob = float(item.get("prob") or 0.0)
    logit_val = item.get("logit")
    q_val = round(float(logit_val), 3) if logit_val is not None and math.isfinite(float(logit_val)) else None

    return CandidateAdvice(
        action_key=action_key,
        label=label,
        mjai=mjai,
        prob=round(max(0.0, min(1.0, prob)), 4),
        q_value=q_val,
        is_best=(rank_idx == 0),
    )


class MikiriSeatEngine(BaseSeatEngine):
    """Zero-GIL native C++ Miai/Mikiri inference seat engine."""

    def __init__(
        self,
        player_id: int,
        engine_id: str = "mikiri_b",
        game_mode: str = "4p-red-half",
        *,
        fast_base: bool = False,
    ):
        super().__init__(player_id, game_mode)
        self.engine_id = engine_id if engine_id in MIKIRI_PRESETS else "mikiri_b"
        preset = MIKIRI_PRESETS[self.engine_id]
        self.name = preset["name"]
        self._tag = preset["tag"]
        self._bot_id = preset["bot"]
        self._fast_base = fast_base
        self._east_only = "east" in game_mode
        self._lib, self._model = _get_shared_mikiri_model(preset["model_file"])
        self._scoring = self._lib.scoring(4, self._bot_id)
        self._session = self._model.new_mjai_session(
            seat=player_id,
            bot=self._bot_id,
            east_only=self._east_only,
            top_k=8,
        )
        self._lock = threading.Lock()
        self._last_decision: Optional[EngineDecision] = None

    def _compute_expected_pt(self, value_probs: Optional[list[float]]) -> Optional[float]:
        if not value_probs or self._scoring is None:
            return None
        vmin, vmax = self._model.info.value_support
        bins = len(value_probs)
        if bins < 2:
            return None
        step = (vmax - vmin) / (bins - 1)
        expected_raw = sum(float(p) * (vmin + i * step) for i, p in enumerate(value_probs))
        return round(float(self._scoring.pt(expected_raw)), 1)

    def _feed_sync(self, events: list[dict[str, Any]], need_action: bool) -> Optional[EngineDecision]:
        t0 = time.perf_counter()
        if not events:
            if need_action and self._last_decision is not None:
                return self._last_decision
            return None

        clean_evs = [_sanitize_for_mikiri(ev) for ev in events]
        with self._lock:
            if self._session is None:
                return None
            res = self._session.feed(clean_evs, with_outcome=(need_action and not self._fast_base))

        if not need_action:
            return None

        reply = dict(res.get("reply") or {"type": "none"})
        if reply.get("type") == "reach_dahai":
            reply = {"type": "reach", "actor": self.player_id}
        elif reply.get("type") != "none" and "actor" not in reply:
            reply["actor"] = self.player_id

        top_k = res.get("top_k") or []
        candidates: list[CandidateAdvice] = []
        seen_keys: set[str] = set()
        for raw_item in top_k:
            cand = _format_mikiri_candidate(raw_item, self.player_id, len(candidates))
            # Allow distinct reach->discard suggestions to show up, deduplicate identical non-reach actions
            dedup = cand.label if cand.action_key == "reach" else cand.action_key
            if dedup in seen_keys:
                continue
            seen_keys.add(dedup)
            candidates.append(cand)
            if len(candidates) >= 8:
                break

        if not candidates and reply.get("type") != "none":
            candidates.append(
                CandidateAdvice(
                    action_key=normalize_mjai_key(reply),
                    label=format_mjai_action_label(reply),
                    mjai=reply,
                    prob=1.0,
                    is_best=True,
                )
            )
        elif not candidates and res.get("acted"):
            candidates.append(
                CandidateAdvice(
                    action_key="none",
                    label="过",
                    mjai={"type": "none"},
                    prob=1.0,
                    is_best=True,
                )
            )

        note_parts = [f"Miai {self._bot_id}", self._tag]
        exp_pt = self._compute_expected_pt(res.get("value_probs"))
        if exp_pt is not None:
            sign = "+" if exp_pt >= 0 else ""
            note_parts.append(f"局势估值 {sign}{exp_pt:.1f}pt")

        dec = EngineDecision(
            action_mjai=reply,
            candidates=candidates,
            note=" · ".join(note_parts),
            elapsed_ms=int((time.perf_counter() - t0) * 1000),
        )
        self._last_decision = dec
        return dec

    async def feed_events(
        self,
        events: list[dict[str, Any]],
        need_action: bool = False,
        obs: Any = None,
    ) -> Optional[EngineDecision]:
        return await asyncio.to_thread(self._feed_sync, events, need_action)

    async def close(self) -> None:
        with self._lock:
            if self._session is not None:
                try:
                    self._session.close()
                except Exception:
                    pass
                self._session = None
