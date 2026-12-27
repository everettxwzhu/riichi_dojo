from __future__ import annotations

import asyncio
import json
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from backend.engines.registry import create_seat_engine
from backend.game_manager import REPLAYS_DIR, format_kyoku_label, mask_event_for_player
from backend.models import CandidateAdvice, ReplayMeta, ReviewDecisionPoint, ReviewReport
from backend.tiles import (
    SEAT_WINDS,
    WIND_NAMES_ZH,
    dora_from_indicator,
    format_mjai_action_label,
    is_red_five,
    normalize_mjai_key,
    tile_sort_key,
    tile_zh,
)


def list_replays() -> list[ReplayMeta]:
    REPLAYS_DIR.mkdir(parents=True, exist_ok=True)
    items: list[ReplayMeta] = []
    for p in sorted(REPLAYS_DIR.glob("*.json"), key=lambda x: x.stat().st_mtime, reverse=True):
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
            items.append(
                ReplayMeta(
                    replay_id=data["replay_id"],
                    created_at=data.get("created_at", ""),
                    mode=data.get("mode", "4p-red-east"),
                    human_seat=int(data.get("human_seat", 0)),
                    names=data.get("names", ["东家", "南家", "西家", "北家"]),
                    seat_engines=data.get("seat_engines", ["human", "mortal", "akochan", "balanced"]),
                    final_scores=data.get("final_scores", [25000, 25000, 25000, 25000]),
                    ranks=data.get("ranks", [1, 2, 3, 4]),
                    event_count=len(data.get("events", [])),
                    kyoku_count=int(data.get("kyoku_count", 0)),
                )
            )
        except Exception:
            continue
    return items


def load_replay_raw(replay_id: str) -> Optional[dict[str, Any]]:
    if not replay_id or Path(replay_id).name != replay_id or "/" in replay_id or "\\" in replay_id:
        return None
    path = REPLAYS_DIR / f"{replay_id}.json"
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def delete_replay(replay_id: str) -> bool:
    if not replay_id or Path(replay_id).name != replay_id or "/" in replay_id or "\\" in replay_id:
        return False
    path = REPLAYS_DIR / f"{replay_id}.json"
    if not path.exists() or not path.is_file():
        return False
    path.unlink()
    return True


def import_mjai_jsonl(content: str, name: str = "导入牌谱", human_seat: int = 0) -> dict[str, Any]:
    events: list[dict[str, Any]] = []
    for line in content.splitlines():
        line = line.strip()
        if not line:
            continue
        events.append(json.loads(line))
    if not events:
        raise ValueError("牌谱内容为空")

    replay_id = f"imp_{uuid.uuid4().hex[:8]}"
    kyoku_count = sum(1 for e in events if e.get("type") == "start_kyoku")
    final_scores = [25000, 25000, 25000, 25000]
    for e in reversed(events):
        if e.get("type") == "start_kyoku" and e.get("scores"):
            final_scores = [int(x) for x in e["scores"]]
            break
    # Apply final deltas if present
    for e in reversed(events):
        if e.get("type") in ("hora", "ryukyoku") and e.get("deltas"):
            for i in range(4):
                final_scores[i] += int(e["deltas"][i])
            break
        if e.get("type") == "start_kyoku":
            break

    order = sorted(range(4), key=lambda p: (-final_scores[p], p))
    ranks = [0, 0, 0, 0]
    for r, p in enumerate(order, start=1):
        ranks[p] = r

    payload = {
        "replay_id": replay_id,
        "created_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "mode": "4p-red-half" if kyoku_count > 4 else "4p-red-east",
        "human_seat": human_seat,
        "names": [f"{name}·东", f"{name}·南", f"{name}·西", f"{name}·北"],
        "seat_engines": ["imported"] * 4,
        "final_scores": final_scores,
        "ranks": ranks,
        "kyoku_count": kyoku_count,
        "events": events,
    }
    (REPLAYS_DIR / f"{replay_id}.json").write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return payload


def reconstruct_replay_frames(replay_data: dict[str, Any]) -> dict[str, Any]:
    """Reconstruct complete Tenhou-style table state at every meaningful frame of an MJAI replay."""
    events: list[dict[str, Any]] = replay_data.get("events", [])
    names: list[str] = replay_data.get("names", ["东家", "南家", "西家", "北家"])
    seat_engines: list[str] = replay_data.get("seat_engines", ["human", "mortal", "akochan", "balanced"])

    frames: list[dict[str, Any]] = []
    kyoku_starts: list[dict[str, Any]] = []

    hands: list[list[str]] = [[], [], [], []]
    drawn_tiles: list[Optional[str]] = [None, None, None, None]
    rivers: list[list[dict[str, Any]]] = [[], [], [], []]
    melds: list[list[dict[str, Any]]] = [[], [], [], []]
    scores = [25000, 25000, 25000, 25000]
    riichi_declared = [False, False, False, False]
    riichi_pending = [False, False, False, False]
    dora_inds: list[str] = []
    round_wind = "E"
    kyoku_num = 1
    honba = 0
    riichi_sticks = 0
    oya = 0
    remaining = 70
    kyoku_idx = -1
    turn_in_kyoku = 0
    current_turn = 0

    def snapshot(ev_index: int, ev: dict[str, Any], caption: str) -> dict[str, Any]:
        players = []
        for s in range(4):
            sorted_h = sorted(hands[s], key=tile_sort_key)
            players.append({
                "seat": s,
                "name": names[s] if s < len(names) else f"玩家{s}",
                "engine_id": seat_engines[s] if s < len(seat_engines) else "",
                "wind": SEAT_WINDS[(s - oya) % 4],
                "score": scores[s],
                "is_oya": s == oya,
                "is_riichi": riichi_declared[s],
                "hand_count": len(sorted_h) + (1 if drawn_tiles[s] else 0),
                "hand": [{"tid": i, "pai": p, "is_red": is_red_five(p)} for i, p in enumerate(sorted_h)],
                "drawn_tile": (
                    {"tid": 999, "pai": drawn_tiles[s], "is_red": is_red_five(drawn_tiles[s])}
                    if drawn_tiles[s]
                    else None
                ),
                "discards": [dict(d) for d in rivers[s]],
                "melds": [dict(m) for m in melds[s]],
            })
        return {
            "frame_index": len(frames),
            "event_index": ev_index,
            "kyoku_index": max(0, kyoku_idx),
            "kyoku_label": format_kyoku_label(round_wind, kyoku_num),
            "turn_in_kyoku": turn_in_kyoku,
            "round_wind": round_wind,
            "kyoku_number": kyoku_num,
            "honba": honba,
            "riichi_sticks": riichi_sticks,
            "oya": oya,
            "remaining_tiles": max(0, remaining),
            "dora_indicators": list(dora_inds),
            "dora_tiles": [dora_from_indicator(x) for x in dora_inds],
            "current_turn": current_turn,
            "event": ev,
            "caption": caption,
            "players": players,
        }

    def remove_tile(seat: int, pai: str) -> None:
        if drawn_tiles[seat] == pai:
            drawn_tiles[seat] = None
            return
        if pai in hands[seat]:
            hands[seat].remove(pai)
            if drawn_tiles[seat] is not None:
                hands[seat].append(drawn_tiles[seat])
                drawn_tiles[seat] = None
            return
        # Fallback ignoring red suffix
        base = pai.rstrip("r")
        for i, h in enumerate(hands[seat]):
            if h.rstrip("r") == base:
                hands[seat].pop(i)
                if drawn_tiles[seat] is not None:
                    hands[seat].append(drawn_tiles[seat])
                    drawn_tiles[seat] = None
                return

    for ev_idx, ev in enumerate(events):
        t = ev.get("type")
        if t == "start_kyoku":
            kyoku_idx += 1
            turn_in_kyoku = 0
            round_wind = ev.get("bakaze", "E")
            kyoku_num = int(ev.get("kyoku", 1))
            honba = int(ev.get("honba", 0))
            riichi_sticks = int(ev.get("kyotaku", 0))
            oya = int(ev.get("oya", 0))
            scores = [int(x) for x in ev.get("scores", [25000, 25000, 25000, 25000])]
            dora_inds = [ev.get("dora_marker", "1m")]
            tehais = ev.get("tehais") or [[], [], [], []]
            hands = [list(tehais[p]) for p in range(4)]
            drawn_tiles = [None, None, None, None]
            rivers = [[], [], [], []]
            melds = [[], [], [], []]
            riichi_declared = [False, False, False, False]
            riichi_pending = [False, False, False, False]
            remaining = 70
            current_turn = oya
            lbl = format_kyoku_label(round_wind, kyoku_num)
            kyoku_starts.append({
                "kyoku_index": kyoku_idx,
                "kyoku_label": f"{lbl}" + (f" {honba}本场" if honba > 0 else ""),
                "frame_index": len(frames),
            })
            frames.append(snapshot(ev_idx, ev, f"开局：{lbl}"))

        elif t == "tsumo":
            actor = int(ev["actor"])
            pai = ev["pai"]
            if drawn_tiles[actor] is not None:
                hands[actor].append(drawn_tiles[actor])
            drawn_tiles[actor] = pai
            remaining = max(0, remaining - 1)
            current_turn = actor
            turn_in_kyoku += 1
            frames.append(snapshot(ev_idx, ev, f"{names[actor]} 摸牌 {tile_zh(pai)}"))

        elif t == "dahai":
            actor = int(ev["actor"])
            pai = ev["pai"]
            remove_tile(actor, pai)
            is_r = riichi_pending[actor]
            riichi_pending[actor] = False
            rivers[actor].append({
                "pai": pai,
                "tsumogiri": bool(ev.get("tsumogiri", False)),
                "is_riichi": is_r,
                "called": False,
            })
            current_turn = actor
            frames.append(snapshot(ev_idx, ev, f"{names[actor]} 打 {tile_zh(pai)}" + ("（摸切）" if ev.get("tsumogiri") else "")))

        elif t == "reach":
            actor = int(ev["actor"])
            riichi_pending[actor] = True
            current_turn = actor
            frames.append(snapshot(ev_idx, ev, f"{names[actor]} 宣告立直"))

        elif t == "reach_accepted":
            actor = int(ev["actor"])
            riichi_declared[actor] = True
            scores[actor] -= 1000
            riichi_sticks += 1

        elif t in ("chi", "pon", "daiminkan"):
            actor = int(ev["actor"])
            target = ev.get("target")
            pai = ev["pai"]
            consumed = list(ev.get("consumed") or [])
            if target is not None and rivers[target]:
                rivers[target][-1]["called"] = True
            for c in consumed:
                remove_tile(actor, c)
            melds[actor].append({
                "type": t,
                "tiles": sorted([pai] + consumed, key=tile_sort_key),
                "called_tile": pai,
                "from_who": target,
                "opened": True,
            })
            current_turn = actor
            zh = {"chi": "吃", "pon": "碰", "daiminkan": "明杠"}[t]
            frames.append(snapshot(ev_idx, ev, f"{names[actor]} {zh} {tile_zh(pai)}"))

        elif t == "ankan":
            actor = int(ev["actor"])
            consumed = list(ev.get("consumed") or [])
            for c in consumed:
                remove_tile(actor, c)
            melds[actor].append({
                "type": "ankan",
                "tiles": consumed,
                "called_tile": None,
                "from_who": actor,
                "opened": False,
            })
            current_turn = actor
            frames.append(snapshot(ev_idx, ev, f"{names[actor]} 暗杠 {tile_zh(consumed[0]) if consumed else ''}"))

        elif t == "kakan":
            actor = int(ev["actor"])
            pai = ev["pai"]
            remove_tile(actor, pai)
            # Upgrade matching pon meld to kakan
            base = pai.rstrip("r")
            upgraded = False
            for m in melds[actor]:
                if m["type"] == "pon" and m["tiles"] and m["tiles"][0].rstrip("r") == base:
                    m["type"] = "kakan"
                    m["tiles"] = sorted(m["tiles"] + [pai], key=tile_sort_key)
                    upgraded = True
                    break
            if not upgraded:
                melds[actor].append({
                    "type": "kakan",
                    "tiles": [pai] + list(ev.get("consumed") or []),
                    "called_tile": pai,
                    "from_who": actor,
                    "opened": True,
                })
            current_turn = actor
            frames.append(snapshot(ev_idx, ev, f"{names[actor]} 加杠 {tile_zh(pai)}"))

        elif t == "dora":
            dora_inds.append(ev["dora_marker"])

        elif t == "hora":
            actor = int(ev["actor"])
            deltas = ev.get("deltas") or [0, 0, 0, 0]
            for i in range(4):
                scores[i] += int(deltas[i])
            zh = "自摸" if ev.get("tsumo") or ev.get("target") == actor else "荣和"
            frames.append(snapshot(ev_idx, ev, f"{names[actor]} {zh}（{deltas[actor]:+d}）"))

        elif t == "ryukyoku":
            deltas = ev.get("deltas") or [0, 0, 0, 0]
            for i in range(4):
                scores[i] += int(deltas[i])
            frames.append(snapshot(ev_idx, ev, "流局"))

    return {
        "replay_id": replay_data["replay_id"],
        "meta": {
            "replay_id": replay_data["replay_id"],
            "created_at": replay_data.get("created_at", ""),
            "mode": replay_data.get("mode", "4p-red-east"),
            "human_seat": int(replay_data.get("human_seat", 0)),
            "names": names,
            "seat_engines": seat_engines,
            "final_scores": replay_data.get("final_scores", scores),
            "ranks": replay_data.get("ranks", [1, 2, 3, 4]),
            "event_count": len(events),
            "kyoku_count": len(kyoku_starts),
        },
        "kyokus": kyoku_starts,
        "frames": frames,
    }


def _find_actual_player_response(events: list[dict[str, Any]], after_idx: int, player_id: int) -> Optional[dict[str, Any]]:
    """Inspect the event stream right after `after_idx` to determine what `player_id` actually chose."""
    skip_types = {"dora", "reach_accepted"}
    idx = after_idx + 1
    while idx < len(events) and events[idx].get("type") in skip_types:
        idx += 1
    if idx >= len(events):
        return None
    nxt = events[idx]
    t = nxt.get("type")
    if t in ("end_kyoku", "end_game", "start_kyoku"):
        return None
    if nxt.get("actor") == player_id and t in ("dahai", "reach", "chi", "pon", "daiminkan", "ankan", "kakan", "hora", "ryukyoku"):
        return nxt
    # If another player moved (tsumo/dahai/etc.), player_id chose PASS ("none") — unless preempted by another player's ron/pon!
    if t in ("hora", "pon", "daiminkan") and nxt.get("actor") != player_id:
        return None  # Preempted by higher-priority call/ron; skip scoring
    return {"type": "none"}


async def run_ai_review(
    replay_data: dict[str, Any],
    engine_id: str = "mortal",
    player_id: Optional[int] = None,
) -> ReviewReport:
    """Run Mortal / Akochan / Built-in over every decision of `player_id` in the replay."""
    events: list[dict[str, Any]] = replay_data.get("events", [])
    pid = int(replay_data.get("human_seat", 0)) if player_id is None else player_id
    if pid < 0:
        pid = 0
    mode = replay_data.get("mode", "4p-red-east")

    # Reconstruct frames to map event_index -> frame_index
    reconstructed = reconstruct_replay_frames(replay_data)
    ev_to_frame: dict[int, dict[str, Any]] = {
        f["event_index"]: f for f in reconstructed["frames"]
    }

    if not engine_id.startswith(("mortal", "akochan", "mikiri", "epsilon")):
        engine_id = "mortal"
    engine = create_seat_engine(engine_id, player_id=pid, game_mode=mode)

    decisions: list[ReviewDecisionPoint] = []
    pending_batch: list[dict[str, Any]] = []
    kyoku_index = -1
    kyoku_label = "东一局"
    turn_in_kyoku = 0
    is_riichi = False

    try:
        for idx, ev in enumerate(events):
            t = ev.get("type")
            masked = mask_event_for_player(ev, pid)
            pending_batch.append(masked)

            if t == "start_kyoku":
                kyoku_index += 1
                kyoku_label = format_kyoku_label(ev.get("bakaze", "E"), int(ev.get("kyoku", 1)))
                turn_in_kyoku = 0
                is_riichi = False
                continue
            if t == "reach_accepted" and ev.get("actor") == pid:
                is_riichi = True
                continue

            actor = ev.get("actor")
            if t == "tsumo" and actor == pid:
                turn_in_kyoku += 1

            # Decision triggers where `pid` may choose an action
            is_decision_trigger = (
                (t == "tsumo" and actor == pid)
                or (t in ("dahai", "kakan") and actor != pid)
                or (t in ("chi", "pon", "reach") and actor == pid)
            )
            if not is_decision_trigger:
                continue

            # Skip trivial forced tsumogiri after riichi (unless can win/ankan — Mortal handles it)
            actual = _find_actual_player_response(events, idx, pid)
            if actual is None:
                continue

            # Feed buffered events and ask engine for evaluation
            dec = await engine.feed_events(pending_batch, need_action=True)
            pending_batch = []
            if dec is None or not dec.candidates:
                continue

            # Only grade real decision points (where >= 2 legal options exist)
            if len(dec.candidates) < 2:
                continue
            # Also skip trivial non-riichi passes on opponent discards when AI strongly agrees with pass (>97%)
            actual_key = normalize_mjai_key(actual)
            best = dec.candidates[0]
            if actual_key == "none" and best.action_key == "none" and best.prob >= 0.95:
                continue

            # Compare actual vs AI recommendation
            is_match = (actual_key == best.action_key)
            # For chi/pon/kan where Mortal's action_key might match action type
            if not is_match and actual_key.split(":")[0] in ("chi", "pon", "ankan", "kakan", "daiminkan"):
                if actual_key.split(":")[0] == best.action_key.split(":")[0] and best.action_key.split(":")[0] != "dahai":
                    is_match = True

            # Find actual candidate's score/prob to compute EV diff & severity
            actual_cand: Optional[CandidateAdvice] = None
            for c in dec.candidates:
                if c.action_key == actual_key:
                    actual_cand = c
                    break

            ev_diff = 0.0
            if not is_match:
                if best.q_value is not None:
                    missing_penalty = 5.0 if engine_id.startswith("mikiri") else (0.015 if engine_id.startswith("epsilon") else 1.5)
                    aq = actual_cand.q_value if (actual_cand and actual_cand.q_value is not None) else (best.q_value - missing_penalty)
                    ev_diff = round(max(0.0, best.q_value - aq), 4 if engine_id.startswith("epsilon") else 3)
                elif best.ev is not None:
                    aev = actual_cand.ev if (actual_cand and actual_cand.ev is not None) else (best.ev - 8.0)
                    ev_diff = round(max(0.0, best.ev - aev), 2)
                else:
                    ap = actual_cand.prob if actual_cand else 0.0
                    ev_diff = round(max(0.0, best.prob - ap), 3)

            # Classify severity cleanly
            if is_match:
                severity = "good"
            elif engine_id.startswith("mortal"):
                if ev_diff >= 0.65:
                    severity = "blunder"
                elif ev_diff >= 0.25:
                    severity = "mistake"
                else:
                    severity = "inaccuracy"
            elif engine_id.startswith("mikiri"):
                # Mikiri raw logits span a wide unscaled range; calibrate against Mortal severity rates
                if ev_diff >= 4.5:
                    severity = "blunder"
                elif ev_diff >= 2.0:
                    severity = "mistake"
                else:
                    severity = "inaccuracy"
            elif engine_id.startswith("epsilon"):
                # Epsilon-Prism per-move PRISM value deltas are typically 0.001..0.02
                if ev_diff >= 0.008:
                    severity = "blunder"
                elif ev_diff >= 0.003:
                    severity = "mistake"
                else:
                    severity = "inaccuracy"
            else:  # akochan pt scale
                if ev_diff >= 6.0:
                    severity = "blunder"
                elif ev_diff >= 2.5:
                    severity = "mistake"
                else:
                    severity = "inaccuracy"

            frame = ev_to_frame.get(idx)
            frame_idx = frame["frame_index"] if frame else 0

            decisions.append(
                ReviewDecisionPoint(
                    frame_index=frame_idx,
                    kyoku_index=max(0, kyoku_index),
                    kyoku_label=kyoku_label,
                    turn_in_kyoku=turn_in_kyoku,
                    player_id=pid,
                    actual_action_key=actual_key,
                    actual_label=format_mjai_action_label(actual),
                    actual_mjai=actual,
                    best_action_key=best.action_key,
                    best_label=best.label,
                    is_match=is_match,
                    ev_diff=ev_diff,
                    severity=severity,  # type: ignore[arg-type]
                    candidates=dec.candidates[:6],
                )
            )
    finally:
        await engine.close()

    total = len(decisions)
    matched = sum(1 for d in decisions if d.is_match)
    mistakes = sum(1 for d in decisions if d.severity == "mistake")
    blunders = sum(1 for d in decisions if d.severity == "blunder")
    match_rate = round((matched / total * 100.0) if total > 0 else 100.0, 1)
    # Intuitive 0..100 rating (like Mortal Rating)
    penalty = sum(
        (0.0 if d.is_match else (2.5 if d.severity == "blunder" else (1.2 if d.severity == "mistake" else 0.4)))
        for d in decisions
    )
    rating = round(max(40.0, min(100.0, 100.0 - (penalty / max(total, 1)) * 35.0)), 1)

    return ReviewReport(
        replay_id=replay_data["replay_id"],
        engine_id=engine.engine_id,
        engine_name=engine.name,
        player_id=pid,
        total_decisions=total,
        matched_decisions=matched,
        match_rate=match_rate,
        mistakes_count=mistakes,
        blunders_count=blunders,
        rating=rating,
        decisions=decisions,
    )


async def run_divergence_review(
    replay_data: dict[str, Any],
    engine_a: str = "mortal",
    engine_b: str = "akochan",
    player_id: Optional[int] = None,
) -> dict[str, Any]:
    """Compare two AI engines (e.g. Mortal 争一/均衡 vs Akochan 天凤避四) across every decision
    and surface their sharpest strategic divergences."""
    pid = int(replay_data.get("human_seat", 0)) if player_id is None else player_id
    if pid < 0:
        pid = 0

    report_a, report_b = await asyncio.gather(
        run_ai_review(replay_data, engine_id=engine_a, player_id=pid),
        run_ai_review(replay_data, engine_id=engine_b, player_id=pid),
    )

    reconstructed = reconstruct_replay_frames(replay_data)
    frames_by_idx = {int(f["frame_index"]): f for f in (reconstructed.get("frames") or [])}

    map_a = {d.frame_index: d for d in report_a.decisions}
    map_b = {d.frame_index: d for d in report_b.decisions}
    common_frames = sorted(set(map_a.keys()) & set(map_b.keys()))

    agreed_count = 0
    divergences: list[dict[str, Any]] = []

    for fidx in common_frames:
        da = map_a[fidx]
        db = map_b[fidx]
        if da.best_action_key == db.best_action_key:
            agreed_count += 1
            continue

        # Compute conviction-weighted disagreement score (0..200)
        a_top_prob = da.candidates[0].prob if da.candidates else 0.5
        a_prob_of_b = next((c.prob for c in da.candidates if c.action_key == db.best_action_key), 0.0)
        b_top_prob = db.candidates[0].prob if db.candidates else 0.5
        b_prob_of_a = next((c.prob for c in db.candidates if c.action_key == da.best_action_key), 0.0)
        disagreement_score = round(((a_top_prob - a_prob_of_b) + (b_top_prob - b_prob_of_a)) * 100.0, 1)

        # Classify strategic disagreement theme
        at = da.best_action_key.split(":")[0]
        bt = db.best_action_key.split(":")[0]
        frame = frames_by_idx.get(fidx)
        opp_riichi = bool(
            frame
            and any(
                int(p.get("seat", -1)) != pid and bool(p.get("is_riichi"))
                for p in (frame.get("players") or [])
            )
        )
        if at == "reach" or bt == "reach":
            tag = "立直 / 默听分歧"
        elif at in ("chi", "pon", "daiminkan", "none") or bt in ("chi", "pon", "daiminkan", "none"):
            tag = "副露 / 门前分歧"
        elif opp_riichi:
            tag = "攻守 / 弃和分歧"
        else:
            tag = "牌效 / 打点分歧"

        if da.is_match and not db.is_match:
            player_alignment = "agree_a"
        elif db.is_match and not da.is_match:
            player_alignment = "agree_b"
        else:
            player_alignment = "neither"

        divergences.append({
            "frame_index": fidx,
            "kyoku_index": da.kyoku_index,
            "kyoku_label": da.kyoku_label,
            "turn_in_kyoku": da.turn_in_kyoku,
            "tag": tag,
            "disagreement_score": disagreement_score,
            "actual_action_key": da.actual_action_key,
            "actual_label": da.actual_label,
            "player_alignment": player_alignment,
            "engine_a_best_key": da.best_action_key,
            "engine_a_best_label": da.best_label,
            "engine_a_prob": round(a_top_prob * 100.0, 1),
            "engine_a_ev_diff": da.ev_diff,
            "engine_a_candidates": [c.model_dump() for c in da.candidates[:4]],
            "engine_b_best_key": db.best_action_key,
            "engine_b_best_label": db.best_label,
            "engine_b_prob": round(b_top_prob * 100.0, 1),
            "engine_b_ev_diff": db.ev_diff,
            "engine_b_candidates": [c.model_dump() for c in db.candidates[:4]],
        })

    divergences.sort(key=lambda x: (-x["disagreement_score"], x["frame_index"]))
    total_common = len(common_frames)
    agreement_rate = round((agreed_count / total_common * 100.0) if total_common > 0 else 100.0, 1)

    return {
        "replay_id": replay_data["replay_id"],
        "player_id": pid,
        "engine_a_id": report_a.engine_id,
        "engine_a_name": report_a.engine_name,
        "engine_b_id": report_b.engine_id,
        "engine_b_name": report_b.engine_name,
        "total_common_decisions": total_common,
        "agreed_count": agreed_count,
        "divergence_count": len(divergences),
        "agreement_rate": agreement_rate,
        "report_a": report_a.model_dump(),
        "report_b": report_b.model_dump(),
        "divergences": divergences,
    }
