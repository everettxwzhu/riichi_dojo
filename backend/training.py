from __future__ import annotations

import json
import random
import time
import uuid
from typing import Any, Optional

import riichi_engine
from riichi_engine import ActionType

from backend.engines.registry import create_seat_engine
from backend.game_manager import format_kyoku_label, mask_event_for_player
from backend.llm_protocol import _classify_tile_safety, _compute_riichi_safety, build_rdmp_packet
from backend.tiles import (
    SEAT_WINDS,
    count_visible_t34,
    dora_from_indicator,
    format_mjai_action_label,
    is_red_five,
    normalize_mjai_key,
    tid_to_mjai,
    tile_sort_key,
    tile_zh,
)

# In-memory cache of active nanikiru / chinitsu / score problems (solo local app)
_NANIKIRU_CACHE: dict[str, dict[str, Any]] = {}
_CHINITSU_CACHE: dict[str, dict[str, Any]] = {}
_SCORE_CACHE: dict[str, dict[str, Any]] = {}


def _trim_cache(cache: dict[str, Any], max_size: int = 40) -> None:
    while len(cache) > max_size:
        oldest = next(iter(cache))
        cache.pop(oldest, None)


def _extract_snapshot_from_env(env: riichi_engine.RiichiEnv, obs: Any, seat: int, mjai_log: list[dict[str, Any]]) -> dict[str, Any]:
    """Build clean SeatView-like table state dict for a training problem."""
    wind_map = {0: "E", 1: "S", 2: "W", 3: "N"}
    rw = wind_map.get(int(env.round_wind), "E")
    knum = int(env.kyoku_idx) + 1
    oya = int(env.oya)
    dora_inds = [tid_to_mjai(t) for t in env.dora_indicators]
    scores = list(env.scores())

    # Reconstruct rivers with tsumogiri / riichi / called flags from mjai_log (current kyoku only)
    start_idx = 0
    for i in range(len(mjai_log) - 1, -1, -1):
        if mjai_log[i].get("type") == "start_kyoku":
            start_idx = i
            break
    rivers: list[list[dict[str, Any]]] = [[], [], [], []]
    r_pend = [False, False, False, False]
    for ev in mjai_log[start_idx:]:
        t = ev.get("type")
        if t == "reach":
            r_pend[int(ev["actor"])] = True
        elif t == "dahai":
            a = int(ev["actor"])
            rivers[a].append({
                "pai": ev["pai"],
                "tsumogiri": bool(ev.get("tsumogiri", False)),
                "is_riichi": r_pend[a],
                "called": False,
            })
            r_pend[a] = False
        elif t in ("chi", "pon", "daiminkan"):
            tgt = ev.get("target")
            if tgt is not None and rivers[int(tgt)]:
                rivers[int(tgt)][-1]["called"] = True

    players: list[dict[str, Any]] = []
    for s in range(4):
        raw_hand = list(env.hands[s])
        drawn_tid = env.drawn_tile if (s == seat and len(raw_hand) % 3 == 2) else None
        hand_items = []
        drawn_item = None
        if s == seat:
            rem = list(raw_hand)
            if drawn_tid is not None and drawn_tid in rem:
                rem.remove(drawn_tid)
                dp = tid_to_mjai(drawn_tid)
                drawn_item = {"tid": drawn_tid, "pai": dp, "is_red": is_red_five(dp)}
            rem_pairs = sorted([(tid, tid_to_mjai(tid)) for tid in rem], key=lambda x: tile_sort_key(x[1]))
            hand_items = [{"tid": tid, "pai": p, "is_red": is_red_five(p)} for tid, p in rem_pairs]

        melds_list = []
        for m in env.melds[s]:
            melds_list.append({
                "type": str(m.meld_type).split(".")[-1].lower(),
                "tiles": [tid_to_mjai(t) for t in m.tiles],
                "called_tile": tid_to_mjai(m.called_tile) if m.called_tile is not None else None,
                "from_who": m.from_who,
                "opened": bool(m.opened),
            })

        players.append({
            "seat": s,
            "name": "你" if s == seat else ["东家", "南家", "西家", "北家"][(s - oya) % 4],
            "wind": SEAT_WINDS[(s - oya) % 4],
            "score": scores[s],
            "is_oya": s == oya,
            "is_riichi": bool(env.riichi_declared[s]),
            "hand_count": len(raw_hand),
            "hand": hand_items,
            "drawn_tile": drawn_item,
            "discards": rivers[s],
            "melds": melds_list,
        })

    return {
        "round_wind": rw,
        "kyoku_number": knum,
        "kyoku_label": format_kyoku_label(rw, knum),
        "honba": int(env.honba),
        "riichi_sticks": int(env.riichi_sticks),
        "oya": oya,
        "remaining_tiles": int(env.remaining_tiles),
        "dora_indicators": dora_inds,
        "dora_tiles": [dora_from_indicator(x) for x in dora_inds],
        "turn_in_kyoku": len(rivers[seat]) + 1,
        "actor_seat": seat,
        "players": players,
    }


def get_nanikiru_record(problem_id: str) -> Optional[dict[str, Any]]:
    return _NANIKIRU_CACHE.get(problem_id)


def _slice_current_kyoku_log(full_log: list[dict[str, Any]]) -> list[dict[str, Any]]:
    kyoku_start_idx = 0
    for idx in range(len(full_log) - 1, -1, -1):
        if full_log[idx].get("type") == "start_kyoku":
            kyoku_start_idx = idx
            break
    if kyoku_start_idx > 0 and full_log and full_log[0].get("type") == "start_game":
        return [full_log[0]] + full_log[kyoku_start_idx:]
    return full_log


def _attach_defense_safety_hints(snap: dict[str, Any]) -> None:
    """Annotate each tile in the actor's hand with exact genbutsu / suji / kabe safety vs Riichi opponents."""
    actor_seat = int(snap["actor_seat"])
    players = snap["players"]
    actor = next((p for p in players if int(p["seat"]) == actor_seat), None)
    if actor is None:
        return
    if not any(int(p["seat"]) != actor_seat and p.get("is_riichi") for p in players):
        return

    my_tiles = [t["pai"] for t in (actor.get("hand") or [])]
    if actor.get("drawn_tile"):
        my_tiles.append(actor["drawn_tile"]["pai"])
    all_disc = [[d["pai"] for d in (p.get("discards") or [])] for p in players]
    all_melds = [[m["tiles"] for m in (p.get("melds") or [])] for p in players]
    visible = count_visible_t34(my_tiles, all_disc, all_melds, snap.get("dora_indicators") or [])
    safety_map = _compute_riichi_safety(players, visible, actor_seat)

    hints: dict[str, str] = {}
    for pai in set(my_tiles):
        tag = _classify_tile_safety(pai, safety_map, visible, actor_seat)
        if tag:
            hints[pai] = tag
    snap["safety_hints"] = hints


async def generate_nanikiru_problem(
    engine_id: str = "mortal",
    difficulty: str = "normal",
    stage: str = "all",
    focus: str = "general",
) -> dict[str, Any]:
    """Generate a real-table Hanchan training problem using fast Rust rollout + Mortal/Akochan evaluation.
    Supports three tactical focuses:
    - `general`: 实战何切 (mid/late Hanchan 0-1 shanten tile efficiency & value)
    - `defense`: 对立直防守特训 (opponent has declared Riichi -> push / fold / mawashi)
    - `call`:    何鸣特训 (response phase with Chi / Pon / Daiminkan vs Pass)
    """
    game_mode = "4p-red-half"
    stage_norm = stage if stage in ("all", "south", "east") else "all"
    focus_norm = focus if focus in ("general", "defense", "call") else "general"
    seed_base = int(time.time() * 1000) ^ random.randint(1, 999999)
    chosen_env = None
    chosen_obs = None
    chosen_seat = 0
    chosen_log: list[dict[str, Any]] = []
    chosen_decision = None
    chosen_engine_name = engine_id
    chosen_call_context: Optional[dict[str, Any]] = None

    max_attempts = 16 if focus_norm in ("defense", "call") else 10
    prefer_call_action = focus_norm == "call" and (random.Random(seed_base).random() < 0.55)

    for attempt in range(max_attempts):
        env = riichi_engine.RiichiEnv(
            game_mode=game_mode,
            seed=f"drill-{focus_norm}-{seed_base}-{attempt}",
            random_first_dealer=True,
        )
        obs = env.reset()
        rng = random.Random(seed_base + attempt * 7919)
        if stage_norm == "south":
            target_abs_kyoku = rng.randint(4, 7)
        elif stage_norm == "east":
            target_abs_kyoku = rng.randint(0, 3)
        else:
            target_abs_kyoku = rng.choices(range(8), weights=[1, 1, 2, 2, 3, 3, 3, 3], k=1)[0]

        target_turn_min = 5 if difficulty == "normal" else (7 if difficulty == "hard" else 3)
        if focus_norm == "call":
            target_turn_min = 2 if difficulty != "hard" else 5

        steps = 0
        evals_in_attempt = 0
        last_eval_key: tuple[int, int, int, int] = (-1, -1, -1, -1)
        found = False

        while not env.done() and steps < 1600:
            steps += 1
            cur_wind = int(env.round_wind)
            cur_abs_kyoku = cur_wind * 4 + int(env.kyoku_idx)

            if stage_norm == "east" and cur_wind >= 1:
                break

            in_target_stage = (
                (stage_norm == "south" and cur_wind >= 1 and cur_abs_kyoku >= target_abs_kyoku)
                or (stage_norm == "east" and cur_wind == 0 and cur_abs_kyoku >= target_abs_kyoku)
                or (stage_norm == "all" and cur_abs_kyoku >= target_abs_kyoku)
                or (attempt >= max_attempts - 4 and (stage_norm != "south" or cur_wind >= 1))
            )

            # === Branch A: Call-decision (何鸣特训) on Response phase ===
            if focus_norm == "call" and in_target_stage and evals_in_attempt < 6:
                for seat, o in obs.items():
                    if env.riichi_declared[seat] or env.remaining_tiles < 14:
                        continue
                    legal = o.legal_actions()
                    has_pass = any(a.action_type == ActionType.PASS for a in legal)
                    has_ron = any(a.action_type == ActionType.RON for a in legal)
                    has_call = any(
                        a.action_type in (ActionType.CHI, ActionType.PON, ActionType.DAIMINKAN)
                        for a in legal
                    )
                    turns = len(o.discards[seat]) + 1
                    eval_key = (cur_abs_kyoku, int(env.honba), seat, steps)
                    if not (has_pass and has_call and not has_ron and turns >= target_turn_min and eval_key != last_eval_key):
                        continue

                    last_eval_key = eval_key
                    evals_in_attempt += 1
                    full_log = json.loads(env.mjai_log_slice_json(0))
                    kyoku_log = _slice_current_kyoku_log(full_log)
                    ai = create_seat_engine(engine_id, player_id=seat, game_mode=game_mode)
                    try:
                        masked = [mask_event_for_player(ev, seat) for ev in kyoku_log]
                        dec = await ai.feed_events(masked, need_action=True, obs=o)
                    finally:
                        await ai.close()

                    if dec and len(dec.candidates) >= 2:
                        top_c = dec.candidates[0]
                        top_p = float(top_c.prob)
                        is_ai_call = top_c.action_key != "none"
                        interesting = (
                            (is_ai_call and (prefer_call_action or attempt >= 4))
                            or (not is_ai_call and top_p < 0.88 and (not prefer_call_action or attempt >= 4))
                            or (top_p < 0.94 and attempt >= 8)
                            or attempt >= max_attempts - 3
                        )
                        if interesting:
                            # Locate triggering dahai event
                            last_dahai = next(
                                (e for e in reversed(full_log) if e.get("type") == "dahai"),
                                None,
                            )
                            call_ctx = None
                            if last_dahai is not None:
                                from_s = int(last_dahai["actor"])
                                rel = (from_s - seat + 4) % 4
                                rel_zh = {1: "下家", 2: "对家", 3: "上家"}.get(rel, "他家")
                                call_ctx = {
                                    "from_seat": from_s,
                                    "from_name": ["东家", "南家", "西家", "北家"][(from_s - int(env.oya)) % 4],
                                    "rel_label": rel_zh,
                                    "pai": last_dahai.get("pai", ""),
                                    "pai_zh": tile_zh(last_dahai.get("pai", "")),
                                }
                            chosen_env = env
                            chosen_obs = o
                            chosen_seat = seat
                            chosen_log = full_log
                            chosen_decision = dec
                            chosen_engine_name = ai.name
                            chosen_call_context = call_ctx
                            found = True
                            break
                if found:
                    break

            # === Branch B: Discard-turn drills (general 何切 / defense 对立直防守) ===
            elif focus_norm in ("general", "defense") and in_target_stage and evals_in_attempt < 5 and len(obs) == 1:
                seat, o = next(iter(obs.items()))
                legal = o.legal_actions()
                discards = [a for a in legal if a.action_type == ActionType.DISCARD]
                has_win = any(a.action_type in (ActionType.TSUMO, ActionType.RON) for a in legal)
                turns = len(o.discards[seat]) + 1
                eval_key = (cur_abs_kyoku, int(env.honba), seat, turns // 2)
                opp_riichi = any(bool(env.riichi_declared[s]) for s in range(4) if s != seat)
                min_rem = 10 if focus_norm == "defense" else 16
                min_disc = 6 if focus_norm == "defense" else 8

                if (
                    eval_key != last_eval_key
                    and not env.riichi_declared[seat]
                    and not has_win
                    and turns >= target_turn_min
                    and len(discards) >= min_disc
                    and env.remaining_tiles >= min_rem
                    and (focus_norm != "defense" or opp_riichi)
                ):
                    hand = list(o.hand)
                    best_sh = min(
                        int(riichi_engine.calculate_shanten(hand[:i] + hand[i + 1 :], len(o.melds[seat])))
                        for i in range(len(hand))
                    )
                    if focus_norm == "defense":
                        # 0..2 shanten under opponent Riichi creates authentic push/fold/mawashi spots
                        qualifies = best_sh <= 2 or attempt >= max_attempts - 4
                    else:
                        want_riichi_pressure = difficulty == "hard" and opp_riichi
                        qualifies = best_sh in (0, 1) and (difficulty != "hard" or want_riichi_pressure or attempt >= 4)

                    if qualifies:
                        last_eval_key = eval_key
                        evals_in_attempt += 1
                        full_log = json.loads(env.mjai_log_slice_json(0))
                        kyoku_log = _slice_current_kyoku_log(full_log)
                        ai = create_seat_engine(engine_id, player_id=seat, game_mode=game_mode)
                        try:
                            masked = [mask_event_for_player(ev, seat) for ev in kyoku_log]
                            dec = await ai.feed_events(masked, need_action=True, obs=o)
                        finally:
                            await ai.close()

                        if dec and len(dec.candidates) >= 2:
                            top_p = float(dec.candidates[0].prob)
                            if top_p < 0.96 or attempt >= max_attempts - 4:
                                chosen_env = env
                                chosen_obs = o
                                chosen_seat = seat
                                chosen_log = full_log
                                chosen_decision = dec
                                chosen_engine_name = ai.name
                                found = True
                                break

            # Advance fast with shanten-greedy step
            acts = {}
            for s, o in obs.items():
                legal = o.legal_actions()
                pick = None
                for pref in (ActionType.TSUMO, ActionType.RON, ActionType.RIICHI, ActionType.PASS):
                    for a in legal:
                        if a.action_type == pref:
                            pick = a
                            break
                    if pick is not None:
                        break
                if pick is None:
                    h = list(o.hand)
                    best_a, best_sh = legal[0], 99
                    seen_t34: set[int] = set()
                    melds_cnt = len(o.melds[s])
                    for a in legal:
                        if a.action_type == ActionType.DISCARD and a.tile in h:
                            t34 = a.tile >> 2
                            if t34 in seen_t34:
                                continue
                            seen_t34.add(t34)
                            rem = list(h)
                            rem.remove(a.tile)
                            sh = int(riichi_engine.calculate_shanten(rem, melds_cnt))
                            if sh < best_sh:
                                best_sh, best_a = sh, a
                    pick = best_a
                acts[s] = pick
            obs = env.step(acts)

        if found:
            break

    if chosen_env is None or chosen_obs is None or chosen_decision is None:
        raise RuntimeError("生成特训题失败，请重试")

    snap = _extract_snapshot_from_env(chosen_env, chosen_obs, chosen_seat, chosen_log)
    snap["mode"] = game_mode
    snap["mode_label"] = "南风场（半庄）"
    snap["focus"] = focus_norm
    if chosen_call_context is not None:
        snap["call_context"] = chosen_call_context
    _attach_defense_safety_hints(snap)

    legal = chosen_obs.legal_actions()
    options: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    for a in legal:
        mj = json.loads(a.to_mjai())
        key = normalize_mjai_key(mj)
        if key in seen_keys:
            continue
        seen_keys.add(key)
        options.append({
            "action_key": key,
            "type": mj.get("type", "none"),
            "pai": mj.get("pai"),
            "label": format_mjai_action_label(mj),
            "mjai": mj,
        })

    cands_dicts = [c.model_dump() for c in chosen_decision.candidates]
    prefix = {"general": "nk", "defense": "df", "call": "cl"}[focus_norm]
    problem_id = f"{prefix}_{uuid.uuid4().hex[:8]}"
    record = {
        "problem_id": problem_id,
        "engine_id": engine_id,
        "engine_name": chosen_engine_name,
        "difficulty": difficulty,
        "stage": stage_norm,
        "focus": focus_norm,
        "mode": game_mode,
        "snapshot": snap,
        "options": options,
        "candidates": cands_dicts,
        "note": chosen_decision.note,
    }
    _NANIKIRU_CACHE[problem_id] = record
    _trim_cache(_NANIKIRU_CACHE)

    return {
        "problem_id": problem_id,
        "engine_name": chosen_engine_name,
        "difficulty": difficulty,
        "stage": stage_norm,
        "focus": focus_norm,
        "mode": game_mode,
        "mode_label": "南风场（半庄）",
        "snapshot": snap,
        "options": options,
    }


def grade_nanikiru_answer(problem_id: str, action_key: str) -> dict[str, Any]:
    rec = _NANIKIRU_CACHE.get(problem_id)
    if rec is None:
        raise KeyError("题目已过期，请重新出题")

    cands: list[dict[str, Any]] = rec["candidates"]
    best = cands[0]
    best_q = best.get("q_value")
    chosen_cand = next((c for c in cands if c.get("action_key") == action_key), None)
    opt_obj = next((o for o in rec["options"] if o["action_key"] == action_key), None)
    actual_label = (chosen_cand["label"] if chosen_cand else (opt_obj["label"] if opt_obj else action_key))

    is_match = action_key == best["action_key"]
    ev_diff = 0.0
    if not is_match:
        if best_q is not None and chosen_cand and chosen_cand.get("q_value") is not None:
            ev_diff = round(float(best_q) - float(chosen_cand["q_value"]), 4)
        else:
            ev_diff = round(max(0.0, float(best.get("prob", 0.5)) - float((chosen_cand or {}).get("prob", 0.0))), 3)

    if is_match:
        severity = "good"
    elif ev_diff < 0.04:
        severity = "inaccuracy"
    elif ev_diff < 0.12:
        severity = "mistake"
    else:
        severity = "blunder"

    snap = rec["snapshot"]
    focus_label = {
        "defense": "特训道场·对立直防守",
        "call": "特训道场·何鸣判断",
    }.get(str(rec.get("focus", "general")), "特训道场·实战何切")
    rdmp = build_rdmp_packet(
        mode=rec.get("mode", "4p-red-half"),
        rule_preset="tenhou",
        kyoku_label=snap["kyoku_label"],
        round_wind=snap["round_wind"],
        honba=snap["honba"],
        riichi_sticks=snap["riichi_sticks"],
        oya=snap["oya"],
        remaining_tiles=snap["remaining_tiles"],
        dora_indicators=snap["dora_indicators"],
        players=snap["players"],
        actor_seat=snap["actor_seat"],
        engine_name=rec["engine_name"],
        candidates=cands,
        actual_choice_label=actual_label,
        actual_choice_key=action_key,
        severity=severity,
        source_label=focus_label,
        turn_in_kyoku=snap["turn_in_kyoku"],
    )

    return {
        "problem_id": problem_id,
        "is_match": is_match,
        "severity": severity,
        "ev_diff": ev_diff,
        "actual_action_key": action_key,
        "actual_label": actual_label,
        "best_action_key": best["action_key"],
        "best_label": best["label"],
        "candidates": cands[:6],
        "engine_name": rec["engine_name"],
        "rdmp": rdmp,
    }


def generate_chinitsu_problem(difficulty: str = "normal") -> dict[str, Any]:
    min_waits = {"easy": 2, "normal": 3, "hard": 5}.get(difficulty, 3)
    seed = int(time.time() * 1000) ^ random.randint(1, 2**31 - 1)
    suit, hand, waits = riichi_engine.generate_chinitsu_quiz(seed, min_waits)
    problem_id = f"ch_{uuid.uuid4().hex[:8]}"
    _CHINITSU_CACHE[problem_id] = {
        "suit": suit,
        "hand": hand,
        "waits": waits,
        "difficulty": difficulty,
    }
    _trim_cache(_CHINITSU_CACHE)
    return {
        "problem_id": problem_id,
        "suit": suit,
        "suit_label": {"m": "万子", "p": "筒子", "s": "索子"}[suit],
        "hand": hand,
        "difficulty": difficulty,
        "candidate_tiles": [f"{n}{suit}" for n in range(1, 10)],
    }


def grade_chinitsu_answer(problem_id: str, selected_tiles: list[str]) -> dict[str, Any]:
    rec = _CHINITSU_CACHE.get(problem_id)
    if rec is None:
        raise KeyError("题目已过期，请重新出题")
    expected = set(rec["waits"])
    selected = set(selected_tiles)
    missed = sorted(expected - selected, key=tile_sort_key)
    extra = sorted(selected - expected, key=tile_sort_key)
    correct = len(missed) == 0 and len(extra) == 0
    return {
        "problem_id": problem_id,
        "correct": correct,
        "expected_waits": rec["waits"],
        "missed": missed,
        "extra": extra,
        "wait_count": len(rec["waits"]),
    }


def generate_score_problem(rule_preset: str = "tenhou") -> dict[str, Any]:
    seed = int(time.time() * 1000) ^ random.randint(1, 2**31 - 1)
    rule = (
        riichi_engine.RuleConfig.mleague("4p-red-half")
        if rule_preset == "mleague"
        else riichi_engine.RuleConfig.tenhou("4p-red-half")
    )
    raw = json.loads(riichi_engine.generate_score_quiz_json(seed, rule))
    if not raw or "winner" not in raw:
        raise RuntimeError("出题失败，请重试")

    w = raw["winner"]
    sc = w["score"]
    is_oya = bool(w["is_oya"])
    is_tsumo = bool(w["is_tsumo"])
    han = int(sc["han"])
    fu = int(sc["fu"])
    yakuman = bool(sc["yakuman"])
    tsumo_ko = int(sc["tsumo_agari_ko"]) if is_tsumo else 0
    tsumo_oya = int(sc["tsumo_agari_oya"]) if is_tsumo else 0
    base_points = int(sc["base_points"])

    if is_tsumo:
        score_text = f"{tsumo_ko}点 ALL" if is_oya else f"{tsumo_ko} / {tsumo_oya}点"
    else:
        score_text = f"{base_points}点"

    melds_view = [
        {
            "type": str(m["meld_type"]).lower(),
            "tiles": [tid_to_mjai(int(t)) for t in m["tiles"]],
            "opened": bool(m["opened"]),
        }
        for m in w.get("melds", [])
    ]
    hand_strs = sorted([tid_to_mjai(int(t)) for t in w["hand"]], key=tile_sort_key)
    win_pai = tid_to_mjai(int(w["winning_tile"]))
    dora_inds = [tid_to_mjai(int(t)) for t in w.get("dora_indicators", [])]
    ura_inds = [tid_to_mjai(int(t)) for t in w.get("ura_dora_indicators", [])]

    problem_id = f"sc_{uuid.uuid4().hex[:8]}"
    answer = {
        "han": han,
        "fu": fu,
        "yakuman": yakuman,
        "base_points": base_points,
        "tsumo_ko": tsumo_ko,
        "tsumo_oya": tsumo_oya,
        "score_text": score_text,
        "yaku_items": sc.get("yaku_items", []),
    }
    _SCORE_CACHE[problem_id] = answer
    _trim_cache(_SCORE_CACHE)

    return {
        "problem_id": problem_id,
        "rule_preset": rule_preset,
        "is_oya": is_oya,
        "is_tsumo": is_tsumo,
        "is_riichi": bool(w.get("is_riichi", False)),
        "round_wind": SEAT_WINDS[int(w.get("round_wind", 0)) % 4],
        "seat_wind": SEAT_WINDS[int(w.get("seat_wind", 0)) % 4],
        "honba": int(raw.get("honba", 0)),
        "riichi_sticks": int(raw.get("riichi_sticks", 0)),
        "hand": hand_strs,
        "winning_tile": win_pai,
        "winning_tile_zh": tile_zh(win_pai),
        "melds": melds_view,
        "dora_indicators": dora_inds,
        "ura_dora_indicators": ura_inds,
        "answer": answer,
    }
