from __future__ import annotations

import asyncio
import json
import threading
import time
from pathlib import Path
from typing import Any, Optional

import riichi_engine
from riichi_engine import ActionType

from backend.engines.base import BaseSeatEngine, EngineDecision
from backend.models import CandidateAdvice
from backend.tiles import (
    TILE34_TO_MJAI,
    format_mjai_action_label,
    normalize_mjai_key,
    tid_to_mjai,
    tile_zh,
)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
PXR_MODELS_DIR = PROJECT_ROOT / "models" / "pxr"
PXR_DEFAULT_WEIGHTS = PXR_MODELS_DIR / "pxr_7M_v1.2.pt"

PXR_SLOT_TO_MJAI = TILE34_TO_MJAI + ["5mr", "5pr", "5sr"]

_SHARED_LOCK = threading.Lock()
_SHARED_PLAYER: Any = None
_NEXT_GAME_ID = 1


def probe_pxr() -> tuple[bool, str]:
    try:
        import pxr_mahjong  # noqa: F401
    except Exception:
        return False, "未安装 pxr-mahjong 包"
    if not PXR_DEFAULT_WEIGHTS.exists() or PXR_DEFAULT_WEIGHTS.stat().st_size < 1_000_000:
        return False, "缺少权重 models/pxr/pxr_7M_v1.2.pt"
    size_mb = PXR_DEFAULT_WEIGHTS.stat().st_size / (1024 * 1024)
    return True, f"PxR Attention 已就绪 ({size_mb:.1f} MB)"


def _get_shared_pxr_player() -> Any:
    global _SHARED_PLAYER
    with _SHARED_LOCK:
        if _SHARED_PLAYER is None:
            import pxr_mahjong as pxr

            # CPU mode runs ~13ms/turn without MPS shader compile stall and stays thread-safe behind _SHARED_LOCK
            _SHARED_PLAYER = pxr.load(
                str(PXR_DEFAULT_WEIGHTS),
                device="cpu",
                sample="deterministic",
                threads=4,
            )
        return _SHARED_PLAYER


def _rust_action_to_pxr_tuple(action: Any) -> Optional[tuple[int, Optional[int], list[int]]]:
    from pxr_mahjong.game import rules as pxr_rules

    mapping = {
        ActionType.DISCARD: pxr_rules.DISCARD,
        ActionType.RIICHI: pxr_rules.RIICHI,
        ActionType.PASS: pxr_rules.PASS,
        ActionType.CHI: pxr_rules.CHI,
        ActionType.PON: pxr_rules.PON,
        ActionType.DAIMINKAN: pxr_rules.DAIMINKAN,
        ActionType.ANKAN: pxr_rules.ANKAN,
        ActionType.KAKAN: pxr_rules.KAKAN,
        ActionType.TSUMO: pxr_rules.TSUMO,
        ActionType.RON: pxr_rules.RON,
        ActionType.KYUSHU_KYUHAI: pxr_rules.KYUSHU,
    }
    code = mapping.get(action.action_type)
    if code is None:
        return None
    tile = int(action.tile) if action.tile is not None else None
    consumed = [int(x) for x in (action.consume_tiles or [])]
    return (code, tile, consumed)


def _rust_action_to_mjai(action: Any, player_id: int, drawn_tile: Optional[int], last_ev: Optional[dict[str, Any]]) -> dict[str, Any]:
    raw = action.to_mjai()
    ev = json.loads(raw) if isinstance(raw, str) else dict(raw)
    if ev.get("type") != "none":
        ev.setdefault("actor", player_id)
    if ev.get("type") == "dahai":
        ev["tsumogiri"] = drawn_tile is not None and action.tile == drawn_tile
    if ev.get("type") in ("chi", "pon", "daiminkan", "hora") and last_ev is not None:
        if "target" not in ev and last_ev.get("actor") is not None:
            ev["target"] = int(last_ev["actor"])
        if "pai" not in ev and last_ev.get("pai"):
            ev["pai"] = last_ev["pai"]
    return ev


def _pxr_index_to_candidate(
    idx121: int,
    prob: float,
    logit: float,
    rank_idx: int,
    legal_actions: list[Any],
    player_id: int,
    drawn_tile: Optional[int],
    last_ev: Optional[dict[str, Any]],
) -> CandidateAdvice:
    from pxr_mahjong.game import actions as pxr_act

    # 0..36: discard slot
    if 0 <= idx121 < 37:
        pai = PXR_SLOT_TO_MJAI[idx121]
        is_tsumogiri = drawn_tile is not None and tid_to_mjai(drawn_tile) == pai
        mjai = {"type": "dahai", "actor": player_id, "pai": pai, "tsumogiri": is_tsumogiri}
        return CandidateAdvice(
            action_key=normalize_mjai_key(mjai),
            label=format_mjai_action_label(mjai),
            mjai=mjai,
            prob=round(prob, 4),
            q_value=round(logit, 3),
            is_best=(rank_idx == 0),
        )

    # 37..73: riichi + discard slot
    if 37 <= idx121 < 74:
        pai = PXR_SLOT_TO_MJAI[idx121 - 37]
        mjai = {"type": "reach", "actor": player_id}
        return CandidateAdvice(
            action_key="reach",
            label=f"立直 → 打 {tile_zh(pai)}",
            mjai=mjai,
            prob=round(prob, 4),
            q_value=round(logit, 3),
            is_best=(rank_idx == 0),
        )

    # Try exact match against legal_actions for calls/kan/wins/pass
    for act in legal_actions:
        if act.action_type == ActionType.RIICHI:
            continue
        tup = _rust_action_to_pxr_tuple(act)
        if tup is None:
            continue
        # Compute 121 index using same formula as pxr_mahjong.game.actions.index_of
        t_code, tile, consumed = tup
        try:
            class _Stub:
                action_type = t_code
                tile = tup[1]
                consume_tiles = tup[2]

            if pxr_act.index_of(_Stub()) == idx121:  # type: ignore[arg-type]
                mjai = _rust_action_to_mjai(act, player_id, drawn_tile, last_ev)
                return CandidateAdvice(
                    action_key=normalize_mjai_key(mjai),
                    label=format_mjai_action_label(mjai),
                    mjai=mjai,
                    prob=round(prob, 4),
                    q_value=round(logit, 3),
                    is_best=(rank_idx == 0),
                )
        except Exception:
            continue

    # Fallback decoding by index range
    if 74 <= idx121 < 108:
        pai = TILE34_TO_MJAI[idx121 - 74]
        mjai = {"type": "ankan", "actor": player_id, "pai": pai}
        label = f"杠 {tile_zh(pai)}"
    elif idx121 == 108:
        mjai = {"type": "hora", "actor": player_id, "target": player_id}
        label = "自摸"
    elif idx121 == 109:
        mjai = {"type": "ryukyoku", "actor": player_id}
        label = "九种九牌"
    elif idx121 == 110:
        mjai = {"type": "none"}
        label = "过"
    elif idx121 == 111:
        mjai = {"type": "hora", "actor": player_id}
        label = "荣和"
    elif idx121 == 112:
        mjai = {"type": "daiminkan", "actor": player_id}
        label = "大明杠"
    elif 113 <= idx121 <= 118:
        pai = str((last_ev or {}).get("pai") or "")
        mjai = {"type": "chi", "actor": player_id, "pai": pai}
        label = f"吃 {tile_zh(pai)}".strip()
    else:
        pai = str((last_ev or {}).get("pai") or "")
        mjai = {"type": "pon", "actor": player_id, "pai": pai}
        label = f"碰 {tile_zh(pai)}".strip()

    return CandidateAdvice(
        action_key=normalize_mjai_key(mjai),
        label=label,
        mjai=mjai,
        prob=round(prob, 4),
        q_value=round(logit, 3),
        is_best=(rank_idx == 0),
    )


def _sanitize_for_pxr(ev: dict[str, Any]) -> dict[str, Any]:
    if ev.get("type") == "start_game":
        return {"type": "start_game"}
    return ev


class PxrSeatEngine(BaseSeatEngine):
    """PxR-Mahjong (Player × River Attention) seat engine backed by shared CPU PyTorch runner."""

    def __init__(
        self,
        player_id: int,
        engine_id: str = "pxr_7m",
        game_mode: str = "4p-red-half",
    ):
        super().__init__(player_id, game_mode)
        self.engine_id = "pxr_7m"
        self.name = "PxR-7M v1.2（注意力架构）"
        self._player = _get_shared_pxr_player()
        with _SHARED_LOCK:
            global _NEXT_GAME_ID
            self._game_id = _NEXT_GAME_ID
            _NEXT_GAME_ID += 1
        self._buffered_lines: list[str] = []
        self._last_event: Optional[dict[str, Any]] = None
        self._last_decision: Optional[EngineDecision] = None
        self._closed = False

    def _feed_sync(
        self,
        events: list[dict[str, Any]],
        need_action: bool,
        obs: Any = None,
    ) -> Optional[EngineDecision]:
        import torch
        from pxr_mahjong.play.engine import batch_tensors

        t0 = time.perf_counter()
        for ev in events:
            self._last_event = ev
            clean = _sanitize_for_pxr(ev)
            self._buffered_lines.append(json.dumps(clean, separators=(",", ":")))

        if not need_action:
            return None

        if obs is None:
            # PxR requires exact legal actions + drawn_tile; return cached if re-queried without obs
            return self._last_decision

        legal_actions = list(obs.legal_actions())
        if not legal_actions:
            return EngineDecision(
                action_mjai={"type": "none"},
                candidates=[],
                note="PxR-7M · 无合法动作",
                elapsed_ms=int((time.perf_counter() - t0) * 1000),
            )

        drawn_tile = obs.drawn_tile
        legal_tuples: list[tuple[int, Optional[int], list[int]]] = []
        valid_actions: list[Any] = []
        for a in legal_actions:
            tup = _rust_action_to_pxr_tuple(a)
            if tup is not None:
                legal_tuples.append(tup)
                valid_actions.append(a)

        if not valid_actions:
            return EngineDecision(
                action_mjai={"type": "none"},
                candidates=[],
                note="PxR-7M · 无可映射动作",
                elapsed_ms=int((time.perf_counter() - t0) * 1000),
            )

        lines_to_send = self._buffered_lines
        self._buffered_lines = []

        if not lines_to_send:
            # Same decision queried again (e.g. Coach re-peek on same step)
            if self._last_decision is not None:
                return self._last_decision

        with _SHARED_LOCK:
            if self._closed:
                return None
            player = self._player
            try:
                pick = player.seats.add(self._game_id, self.player_id, lines_to_send, legal_tuples, drawn_tile)
                if player.seats.top > player.run.f.slots:
                    player._grow()

                candidates: list[CandidateAdvice] = []
                if pick >= 0:
                    chosen_act = valid_actions[pick]
                    chosen_mjai = _rust_action_to_mjai(chosen_act, self.player_id, drawn_tile, self._last_event)
                    candidates.append(
                        CandidateAdvice(
                            action_key=normalize_mjai_key(chosen_mjai),
                            label=format_mjai_action_label(chosen_mjai),
                            mjai=chosen_mjai,
                            prob=1.0,
                            is_best=True,
                        )
                    )
                else:
                    chosen_idx = 0
                    with torch.no_grad():
                        while (n := player.seats.collect(player.buf)) is not None:
                            x = batch_tensors(player.buf, n)
                            lg = player.run(player.run.stage(x, player.mirror))
                            legal_mask = x["legal"].bool()
                            logits_row = lg.float().cpu()[0]
                            probs_row = torch.softmax(
                                logits_row.masked_fill(~legal_mask[0], float("-inf")), -1
                            )
                            argmax_arr = lg.argmax(1).cpu().numpy()
                            applied = player.seats.apply(argmax_arr)
                            if applied:
                                chosen_idx = applied[0][1]

                            n_legal = int(legal_mask[0].sum().item())
                            k = min(8, max(1, n_legal))
                            top_vals, top_idxs = torch.topk(probs_row, k=k)
                            seen: set[str] = set()
                            for p_val, i_val in zip(top_vals.tolist(), top_idxs.tolist()):
                                if not bool(legal_mask[0, i_val].item()):
                                    continue
                                cand = _pxr_index_to_candidate(
                                    int(i_val),
                                    float(p_val),
                                    float(logits_row[i_val].item()),
                                    len(candidates),
                                    valid_actions,
                                    self.player_id,
                                    drawn_tile,
                                    self._last_event,
                                )
                                dedup = cand.label if cand.action_key == "reach" else cand.action_key
                                if dedup in seen:
                                    continue
                                seen.add(dedup)
                                candidates.append(cand)

                    chosen_act = valid_actions[chosen_idx]
                    chosen_mjai = _rust_action_to_mjai(chosen_act, self.player_id, drawn_tile, self._last_event)
            except Exception:
                # Reset seat state cleanly on any stream mismatch so shared runner stays healthy
                try:
                    player.end_game(self._game_id)
                except Exception:
                    pass
                raise

        dec = EngineDecision(
            action_mjai=chosen_mjai,
            candidates=candidates,
            note="PxR-7M v1.2 · Player×River 注意力网络",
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
        return await asyncio.to_thread(self._feed_sync, events, need_action, obs)

    async def close(self) -> None:
        with _SHARED_LOCK:
            if not self._closed:
                self._closed = True
                try:
                    self._player.end_game(self._game_id)
                except Exception:
                    pass
