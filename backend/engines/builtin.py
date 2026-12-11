from __future__ import annotations

import math
import time
from typing import Any, Optional
import riichi_engine
from riichi_engine import ActionType

from backend.engines.base import BaseSeatEngine, EngineDecision
from backend.models import CandidateAdvice
from backend.tiles import (
    TILE34_TO_MJAI,
    compute_shanten_and_waits,
    count_visible_t34,
    dora_from_indicator,
    format_mjai_action_label,
    is_red_five,
    mjai_to_t34,
    normalize_mjai_key,
    tid_to_mjai,
)


def _softmax(scores: list[float], temp: float = 1.0) -> list[float]:
    if not scores:
        return []
    m = max(scores)
    exps = [math.exp(max(-30.0, (s - m) / max(temp, 1e-6))) for s in scores]
    total = sum(exps) or 1.0
    return [e / total for e in exps]


def _parse_action_mjai(act: Any) -> dict[str, Any]:
    import json
    raw = act.to_mjai()
    return json.loads(raw) if isinstance(raw, str) else raw


class BuiltinSeatEngine(BaseSeatEngine):
    """Fast zero-dependency heuristic engines:
    - efficiency: maximizes shanten reduction + ukeire + dora retention + auto riichi
    - balanced: efficiency + folds with genbutsu/suji when opponents declare riichi and hand is far
    - tsumogiri: simple sparring bot that always discards drawn tile (wins/riichis if ready)
    """

    def __init__(self, player_id: int, style: str = "balanced", game_mode: str = "4p-red-half"):
        super().__init__(player_id, game_mode)
        self.style = style
        self.engine_id = style
        self.name = {
            "efficiency": "牌效全攻 (内置)",
            "balanced": "攻守均衡 (内置)",
            "tsumogiri": "摸切沙包 (内置)",
        }.get(style, f"内置({style})")

    async def feed_events(
        self,
        events: list[dict[str, Any]],
        need_action: bool = False,
        obs: Any = None,
    ) -> Optional[EngineDecision]:
        if not need_action or obs is None:
            return None

        t0 = time.perf_counter()
        legal = obs.legal_actions()
        if not legal:
            return EngineDecision(action_mjai={"type": "none"})

        # Always take wins
        for a in legal:
            if a.action_type in (ActionType.TSUMO, ActionType.RON):
                m = _parse_action_mjai(a)
                cand = CandidateAdvice(
                    action_key=normalize_mjai_key(m),
                    label=format_mjai_action_label(m),
                    mjai=m,
                    prob=1.0,
                    ev=10.0,
                    is_best=True,
                )
                return EngineDecision(
                    action_mjai=m,
                    candidates=[cand],
                    note="可和牌，直接和了",
                    elapsed_ms=int((time.perf_counter() - t0) * 1000),
                )

        if self.style == "tsumogiri":
            return self._decide_tsumogiri(obs, legal, t0)

        return self._decide_heuristic(obs, legal, t0)

    def _decide_tsumogiri(self, obs: Any, legal: list[Any], t0: float) -> EngineDecision:
        for a in legal:
            if a.action_type == ActionType.PASS:
                m = _parse_action_mjai(a)
                return EngineDecision(
                    action_mjai=m,
                    candidates=[CandidateAdvice(action_key="none", label="过", mjai=m, prob=1.0, is_best=True)],
                    note="摸切模式：不鸣牌",
                    elapsed_ms=int((time.perf_counter() - t0) * 1000),
                )
        drawn = obs.drawn_tile
        chosen = legal[0]
        if drawn is not None:
            for a in legal:
                if a.action_type == ActionType.DISCARD and a.tile == drawn:
                    chosen = a
                    break
        m = _parse_action_mjai(chosen)
        return EngineDecision(
            action_mjai=m,
            candidates=[CandidateAdvice(action_key=normalize_mjai_key(m), label=format_mjai_action_label(m), mjai=m, prob=1.0, is_best=True)],
            note="摸切模式",
            elapsed_ms=int((time.perf_counter() - t0) * 1000),
        )

    def _decide_heuristic(self, obs: Any, legal: list[Any], t0: float) -> EngineDecision:
        hand_tids = list(obs.hand)
        hand_mjai = [tid_to_mjai(t) for t in hand_tids]
        all_discards = [[tid_to_mjai(t) for t in d] for d in obs.discards]
        all_melds = [[[tid_to_mjai(t) for t in m.tiles] for m in ml] for ml in obs.melds]
        dora_inds = [tid_to_mjai(t) for t in obs.dora_indicators]
        dora_t34s = {mjai_to_t34(dora_from_indicator(ind)) for ind in dora_inds}
        visible = count_visible_t34(hand_mjai, all_discards, all_melds, dora_inds)

        opp_riichis = [
            p for p in range(4) if p != self.player_id and obs.riichi_declared[p]
        ]
        safe_against_riichi: set[int] = set()
        suji_against_riichi: set[int] = set()
        for rp in opp_riichis:
            for p_str in all_discards[rp]:
                t34 = mjai_to_t34(p_str)
                if t34 >= 0:
                    safe_against_riichi.add(t34)
                    if t34 < 27:
                        suit = t34 // 9
                        num = t34 % 9
                        if num >= 3:
                            suji_against_riichi.add(suit * 9 + num - 3)
                        if num <= 5:
                            suji_against_riichi.add(suit * 9 + num + 3)

        my_shanten = int(riichi_engine.calculate_shanten(hand_tids)) if len(hand_tids) % 3 == 1 else 8
        if len(hand_tids) % 3 == 2:
            # Estimate best shanten after discard
            best_sh = 8
            for i in range(len(hand_tids)):
                sh = int(riichi_engine.calculate_shanten(hand_tids[:i] + hand_tids[i + 1 :]))
                if sh < best_sh:
                    best_sh = sh
            my_shanten = best_sh

        folding = self.style == "balanced" and len(opp_riichis) > 0 and my_shanten >= 2 and not obs.riichi_declared[self.player_id]

        scored: list[tuple[float, dict[str, Any]]] = []
        seen_keys: set[str] = set()

        for a in legal:
            m = _parse_action_mjai(a)
            key = normalize_mjai_key(m)
            if key in seen_keys:
                continue
            seen_keys.add(key)

            atype = a.action_type
            if atype == ActionType.RIICHI:
                score = 22.0 if not folding else 18.0
                scored.append((score, m))
            elif atype == ActionType.PASS:
                score = 5.0 if not folding else 12.0
                scored.append((score, m))
            elif atype in (ActionType.PON, ActionType.CHI):
                # Only call if it advances yakuhai / tanyao or strong efficiency & not folding
                if folding:
                    score = -6.0
                else:
                    pai = m.get("pai", "")
                    t34 = mjai_to_t34(pai)
                    # Yakuhai pon is strong
                    is_dragon = t34 in (31, 32, 33)
                    is_wind = t34 in (27 + obs.round_wind, 27 + ((self.player_id - obs.oya) % 4))
                    if atype == ActionType.PON and (is_dragon or is_wind):
                        score = 10.5
                    elif my_shanten <= 1:
                        score = 6.5 if self.style == "efficiency" else 4.0
                    else:
                        score = 2.0
                scored.append((score, m))
            elif atype in (ActionType.ANKAN, ActionType.KAKAN, ActionType.DAIMINKAN):
                score = 3.5 if (atype == ActionType.ANKAN and not opp_riichis) else -2.0
                scored.append((score, m))
            elif atype == ActionType.KYUSHU_KYUHAI:
                score = 8.0 if my_shanten >= 4 else -5.0
                scored.append((score, m))
            elif atype == ActionType.DISCARD and a.tile is not None:
                pai = tid_to_mjai(a.tile)
                t34 = mjai_to_t34(pai)
                idx = hand_tids.index(a.tile) if a.tile in hand_tids else -1
                if idx >= 0:
                    rem_hand = hand_tids[:idx] + hand_tids[idx + 1 :]
                    sh, waits = compute_shanten_and_waits(rem_hand, len(obs.melds[self.player_id]), visible)
                    ukeire = sum(w["remaining"] for w in waits)
                else:
                    sh, ukeire = 6, 0

                # Base efficiency value
                score = -sh * 8.0 + min(ukeire, 40) * 0.28

                # Keep dora and red 5s
                if t34 in dora_t34s:
                    score -= 2.4
                if is_red_five(pai):
                    score -= 1.8

                # Prefer discarding isolated honors/terminals slightly over middle tiles when tied
                if t34 >= 27:
                    score += 0.35
                elif t34 % 9 in (0, 8):
                    score += 0.25
                elif t34 % 9 in (3, 4, 5):
                    score -= 0.20

                # Defense bonus when opponent is in riichi
                if opp_riichis:
                    if t34 in safe_against_riichi:
                        score += 18.0 if folding else 1.8
                    elif t34 >= 27 and visible.get(t34, 0) >= 2:
                        score += 11.0 if folding else 0.8
                    elif t34 in suji_against_riichi:
                        score += 7.5 if folding else 0.4
                    elif folding:
                        # Penalize dangerous middle tiles when folding
                        if t34 < 27 and 2 <= (t34 % 9) <= 6:
                            score -= 5.0
                scored.append((score, m))
            else:
                scored.append((0.0, m))

        scored.sort(key=lambda x: x[0], reverse=True)
        probs = _softmax([s for s, _ in scored], temp=2.5)
        candidates: list[CandidateAdvice] = []
        for i, ((sc, m), pr) in enumerate(zip(scored[:8], probs[:8])):
            candidates.append(
                CandidateAdvice(
                    action_key=normalize_mjai_key(m),
                    label=format_mjai_action_label(m),
                    mjai=m,
                    prob=round(pr, 4),
                    ev=round(sc, 2),
                    is_best=(i == 0),
                )
            )
        best_mjai = scored[0][1]
        note = "防守弃和优先（对手立直）" if folding else f"牌效评估（当前 {my_shanten} 向听）"
        return EngineDecision(
            action_mjai=best_mjai,
            candidates=candidates,
            note=note,
            elapsed_ms=int((time.perf_counter() - t0) * 1000),
        )
