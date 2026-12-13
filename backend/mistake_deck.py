from __future__ import annotations

import json
import os
import time
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Optional

from backend.llm_protocol import build_rdmp_packet
from backend.tiles import format_mjai_action_label, normalize_mjai_key, tile_zh

PROJECT_ROOT = Path(__file__).resolve().parents[1]
DECK_PATH = PROJECT_ROOT / "data" / "mistake_deck.json"

CATEGORY_META: dict[str, dict[str, str]] = {
    "defense": {"label": "对立直防守", "desc": "他家立直后的押引、兜牌与安全牌选择"},
    "call": {"label": "副露判断", "desc": "吃 / 碰 / 明杠 vs 门前高打点的取舍"},
    "riichi": {"label": "立直判断", "desc": "听牌后的立直、默听与改良取舍"},
    "all_last": {"label": "终局顺位", "desc": "南四局 / 东四局的顺位条件与保位打法"},
    "efficiency": {"label": "牌效打点", "desc": "孤张取舍、搭子选择与打点速度平衡"},
}

# Leitner / spaced-repetition intervals in hours per mastery box
BOX_INTERVAL_HOURS = {0: 0, 1: 24, 2: 72, 3: 168, 4: 336}


def _now_iso() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _future_iso(hours: int) -> str:
    return (datetime.now() + timedelta(hours=hours)).strftime("%Y-%m-%d %H:%M:%S")


def _load_deck_raw() -> list[dict[str, Any]]:
    if not DECK_PATH.exists():
        return []
    try:
        data = json.loads(DECK_PATH.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return data
        if isinstance(data, dict) and isinstance(data.get("cards"), list):
            return data["cards"]
    except Exception:
        return []
    return []


def _save_deck_raw(cards: list[dict[str, Any]]) -> None:
    DECK_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = DECK_PATH.with_suffix(".json.tmp")
    tmp.write_text(
        json.dumps({"version": 1, "updated_at": _now_iso(), "cards": cards}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    os.replace(tmp, DECK_PATH)


def classify_mistake_category(
    *,
    snapshot: dict[str, Any],
    actual_action_key: str,
    best_action_key: str,
    candidates: list[dict[str, Any]],
    mode: str = "4p-red-half",
) -> str:
    """Automatically tag a mistake card with its primary Riichi tactical weakness."""
    actor_seat = int(snapshot.get("actor_seat", 0))
    players = snapshot.get("players") or []

    # 1. Response / Call judgment (chi / pon / daiminkan / none)
    a_type = actual_action_key.split(":")[0]
    b_type = best_action_key.split(":")[0]
    call_types = {"chi", "pon", "daiminkan", "none"}
    if a_type in call_types or b_type in call_types or snapshot.get("call_context"):
        return "call"

    # 2. All Last rank-driven spot (南四局 in Hanchan, 东四局 in East-only)
    rw = str(snapshot.get("round_wind", "E"))
    knum = int(snapshot.get("kyoku_number", 1))
    if (mode == "4p-red-half" and rw == "S" and knum >= 4) or (mode == "4p-red-east" and rw == "E" and knum >= 4):
        return "all_last"

    # 3. Opponent Riichi defense / push-fold
    opp_riichi = any(
        int(p.get("seat", -1)) != actor_seat and bool(p.get("is_riichi"))
        for p in players
    )
    if opp_riichi:
        return "defense"

    # 4. Riichi vs Dama judgment
    top_types = {str(c.get("action_key", "")).split(":")[0] for c in candidates[:3]}
    if a_type == "reach" or b_type == "reach" or "reach" in top_types:
        return "riichi"

    return "efficiency"


def _build_options_from_snapshot_and_candidates(
    snapshot: dict[str, Any],
    candidates: list[dict[str, Any]],
    actual_mjai: Optional[dict[str, Any]] = None,
) -> list[dict[str, Any]]:
    """Construct complete clickable options (hand discards + call/riichi/pass actions) for re-testing."""
    options: list[dict[str, Any]] = []
    seen: set[str] = set()

    def add_mjai(mj: dict[str, Any]) -> None:
        if not mj or not mj.get("type"):
            return
        key = normalize_mjai_key(mj)
        if key in seen:
            return
        seen.add(key)
        options.append({
            "action_key": key,
            "type": mj.get("type", "none"),
            "pai": mj.get("pai"),
            "label": format_mjai_action_label(mj),
            "mjai": mj,
        })

    # Include all AI candidates and player's actual move first
    for c in candidates:
        mj = c.get("mjai")
        if isinstance(mj, dict):
            add_mjai(mj)
    if isinstance(actual_mjai, dict):
        add_mjai(actual_mjai)

    # If this is a discard turn (14 tiles / not purely a response call), add every unique tile in hand as a clickable discard option
    is_call_spot = bool(snapshot.get("call_context")) or any(
        o["type"] in ("chi", "pon", "daiminkan", "none") for o in options
    )
    actor_seat = int(snapshot.get("actor_seat", 0))
    actor = next((p for p in (snapshot.get("players") or []) if int(p.get("seat", -1)) == actor_seat), None)
    if not is_call_spot and actor is not None:
        all_tiles = list(actor.get("hand") or [])
        if actor.get("drawn_tile"):
            all_tiles.append(actor["drawn_tile"])
        for t in all_tiles:
            pai = t["pai"] if isinstance(t, dict) else str(t)
            add_mjai({"type": "dahai", "actor": actor_seat, "pai": pai, "tsumogiri": False})

    return options


def _is_card_due(card: dict[str, Any], now_str: str) -> bool:
    if card.get("mastered"):
        return False
    nxt = str(card.get("next_review_at") or "")
    return not nxt or nxt <= now_str


def list_mistake_cards(
    *,
    category: str = "all",
    only_due: bool = False,
    include_mastered: bool = True,
) -> dict[str, Any]:
    cards = _load_deck_raw()
    now_str = _now_iso()

    by_category: dict[str, dict[str, int]] = {
        k: {"total": 0, "due": 0, "mastered": 0}
        for k in CATEGORY_META
    }
    due_total = 0
    mastered_total = 0

    for c in cards:
        cat = c.get("category", "efficiency")
        if cat not in by_category:
            cat = "efficiency"
        is_due = _is_card_due(c, now_str)
        is_mastered = bool(c.get("mastered", False))
        by_category[cat]["total"] += 1
        if is_due:
            by_category[cat]["due"] += 1
            due_total += 1
        if is_mastered:
            by_category[cat]["mastered"] += 1
            mastered_total += 1

    filtered: list[dict[str, Any]] = []
    for c in cards:
        if category != "all" and c.get("category") != category:
            continue
        is_due = _is_card_due(c, now_str)
        if only_due and not is_due:
            continue
        if not include_mastered and c.get("mastered"):
            continue
        item = dict(c)
        item["is_due"] = is_due
        item["category_label"] = CATEGORY_META.get(item.get("category", "efficiency"), CATEGORY_META["efficiency"])["label"]
        filtered.append(item)

    # Sort: due cards first, then blunders before mistakes, then largest EV diff, then newest
    filtered.sort(
        key=lambda x: (
            0 if x.get("is_due") else 1,
            0 if x.get("severity") == "blunder" else 1,
            -float(x.get("ev_diff", 0.0)),
            str(x.get("created_at", "")),
        )
    )

    return {
        "stats": {
            "total": len(cards),
            "due": due_total,
            "mastered": mastered_total,
            "by_category": by_category,
            "categories": CATEGORY_META,
        },
        "cards": filtered,
    }


def upsert_mistake_cards(new_cards: list[dict[str, Any]]) -> dict[str, Any]:
    """Insert or refresh mistake cards cleanly by `card_id` without resetting review progress on duplicates."""
    if not new_cards:
        return {"added": 0, "updated": 0, "total": len(_load_deck_raw())}
    existing = _load_deck_raw()
    by_id = {c["card_id"]: idx for idx, c in enumerate(existing) if "card_id" in c}
    added = 0
    updated = 0

    for nc in new_cards:
        cid = nc["card_id"]
        if cid in by_id:
            # Refresh AI evaluation fields while preserving user's spaced-repetition progress
            cur = existing[by_id[cid]]
            cur["engine_id"] = nc["engine_id"]
            cur["engine_name"] = nc["engine_name"]
            cur["ev_diff"] = nc["ev_diff"]
            cur["severity"] = nc["severity"]
            cur["best_action_key"] = nc["best_action_key"]
            cur["best_label"] = nc["best_label"]
            cur["candidates"] = nc["candidates"]
            updated += 1
        else:
            existing.append(nc)
            by_id[cid] = len(existing) - 1
            added += 1

    # Keep deck crisp (cap at 300 most relevant cards)
    if len(existing) > 300:
        existing.sort(key=lambda c: (bool(c.get("mastered")), str(c.get("created_at", ""))))
        existing = existing[-300:]

    _save_deck_raw(existing)
    return {"added": added, "updated": updated, "total": len(existing)}


def build_cards_from_replay_report(
    replay_raw: dict[str, Any],
    reconstructed: dict[str, Any],
    report_dict: dict[str, Any],
    *,
    frame_indices: Optional[list[int]] = None,
    severities: tuple[str, ...] = ("blunder", "mistake"),
) -> list[dict[str, Any]]:
    """Convert replay AI review mistakes into self-contained, playable Mistake Deck cards."""
    frames_by_idx = {int(f["frame_index"]): f for f in (reconstructed.get("frames") or [])}
    events = replay_raw.get("events") or []
    replay_id = str(replay_raw.get("replay_id", ""))
    mode = str(replay_raw.get("mode", "4p-red-half"))
    rule_preset = str(replay_raw.get("rule_preset", "tenhou"))
    names = replay_raw.get("names") or ["东家", "南家", "西家", "北家"]
    now_str = _now_iso()

    wanted_frames = set(frame_indices) if frame_indices is not None else None
    out: list[dict[str, Any]] = []

    for dec in report_dict.get("decisions") or []:
        fidx = int(dec["frame_index"])
        sev = str(dec.get("severity", "good"))
        if wanted_frames is not None:
            if fidx not in wanted_frames:
                continue
        else:
            if sev not in severities:
                continue

        frame = frames_by_idx.get(fidx)
        if not frame:
            continue

        pid = int(dec.get("player_id", report_dict.get("player_id", 0)))
        ev_idx = int(frame.get("event_index", 0))
        ev = events[ev_idx] if 0 <= ev_idx < len(events) else {}

        # Detect if this decision was a call response to another player's discard
        call_context = None
        if ev.get("type") == "dahai" and int(ev.get("actor", -1)) != pid:
            from_s = int(ev["actor"])
            rel = (from_s - pid + 4) % 4
            rel_zh = {1: "下家", 2: "对家", 3: "上家"}.get(rel, "他家")
            call_context = {
                "from_seat": from_s,
                "from_name": names[from_s] if 0 <= from_s < len(names) else rel_zh,
                "rel_label": rel_zh,
                "pai": ev.get("pai", ""),
                "pai_zh": tile_zh(ev.get("pai", "")),
            }

        # Build clean snapshot matching TrainingDojo's expected structure
        snap_players: list[dict[str, Any]] = []
        for p in frame.get("players") or []:
            s = int(p["seat"])
            snap_players.append({
                "seat": s,
                "name": p.get("name", f"Seat{s}"),
                "wind": p.get("wind", "E"),
                "score": int(p.get("score", 25000)),
                "is_oya": bool(p.get("is_oya", False)),
                "is_riichi": bool(p.get("is_riichi", False)),
                "hand_count": int(p.get("hand_count", len(p.get("hand") or []))),
                "hand": list(p.get("hand") or []) if s == pid else [],
                "drawn_tile": p.get("drawn_tile") if s == pid else None,
                "discards": list(p.get("discards") or []),
                "melds": list(p.get("melds") or []),
            })

        # Note: in replay frames, `dora_indicators` is present; compute dora_tiles cleanly if absent
        dora_inds = list(frame.get("dora_indicators") or [])
        dora_tiles = list(frame.get("dora_tiles") or [])
        snapshot: dict[str, Any] = {
            "round_wind": frame.get("round_wind", "E"),
            "kyoku_number": int(frame.get("kyoku_number", 1)),
            "kyoku_label": frame.get("kyoku_label", "东一局"),
            "honba": int(frame.get("honba", 0)),
            "riichi_sticks": int(frame.get("riichi_sticks", 0)),
            "oya": int(frame.get("oya", 0)),
            "remaining_tiles": int(frame.get("remaining_tiles", 30)),
            "dora_indicators": dora_inds,
            "dora_tiles": dora_tiles,
            "turn_in_kyoku": int(dec.get("turn_in_kyoku", 1)),
            "actor_seat": pid,
            "players": snap_players,
            "mode": mode,
            "mode_label": "南风场（半庄）" if mode == "4p-red-half" else ("东风场" if mode == "4p-red-east" else "一局战"),
        }
        if call_context is not None:
            snapshot["call_context"] = call_context

        cands = list(dec.get("candidates") or [])
        actual_key = str(dec.get("actual_action_key", ""))
        best_key = str(dec.get("best_action_key", ""))
        category = classify_mistake_category(
            snapshot=snapshot,
            actual_action_key=actual_key,
            best_action_key=best_key,
            candidates=cands,
            mode=mode,
        )
        options = _build_options_from_snapshot_and_candidates(snapshot, cands, dec.get("actual_mjai"))
        card_id = f"rep_{replay_id}_{fidx}_{pid}"

        out.append({
            "card_id": card_id,
            "source": "replay",
            "source_label": f"牌谱 {replay_id} · {snapshot['kyoku_label']} 第{snapshot['turn_in_kyoku']}巡",
            "replay_id": replay_id,
            "frame_index": fidx,
            "mode": mode,
            "rule_preset": rule_preset,
            "category": category,
            "engine_id": str(report_dict.get("engine_id", "mortal")),
            "engine_name": str(report_dict.get("engine_name", "Mortal")),
            "severity": sev,
            "ev_diff": float(dec.get("ev_diff", 0.0)),
            "actual_action_key": actual_key,
            "actual_label": str(dec.get("actual_label", "")),
            "best_action_key": best_key,
            "best_label": str(dec.get("best_label", "")),
            "snapshot": snapshot,
            "options": options,
            "candidates": cands[:6],
            "box": 0,
            "attempts": 0,
            "correct_streak": 0,
            "mastered": False,
            "created_at": now_str,
            "last_reviewed_at": None,
            "next_review_at": now_str,
        })

    return out


def add_card_from_training(
    *,
    problem_record: dict[str, Any],
    actual_action_key: str,
    actual_label: str,
    severity: str,
    ev_diff: float,
) -> dict[str, Any]:
    """Save a missed Training Dojo drill problem straight into the personal Mistake Deck."""
    snap = dict(problem_record["snapshot"])
    cands = list(problem_record.get("candidates") or [])
    best = cands[0] if cands else {"action_key": "", "label": ""}
    mode = str(problem_record.get("mode", "4p-red-half"))
    category = classify_mistake_category(
        snapshot=snap,
        actual_action_key=actual_action_key,
        best_action_key=str(best.get("action_key", "")),
        candidates=cands,
        mode=mode,
    )
    # Honor explicit training focus when applicable
    focus = str(problem_record.get("focus", ""))
    if focus == "defense":
        category = "defense"
    elif focus == "call":
        category = "call"

    now_str = _now_iso()
    card_id = f"trn_{problem_record.get('problem_id', uuid.uuid4().hex[:8])}"
    card = {
        "card_id": card_id,
        "source": "training",
        "source_label": f"特训道场 · {snap.get('kyoku_label', '')} 第{snap.get('turn_in_kyoku', 1)}巡",
        "replay_id": None,
        "frame_index": None,
        "mode": mode,
        "rule_preset": "tenhou",
        "category": category,
        "engine_id": str(problem_record.get("engine_id", "mortal")),
        "engine_name": str(problem_record.get("engine_name", "Mortal")),
        "severity": severity if severity in ("blunder", "mistake", "inaccuracy") else "mistake",
        "ev_diff": float(ev_diff),
        "actual_action_key": actual_action_key,
        "actual_label": actual_label,
        "best_action_key": str(best.get("action_key", "")),
        "best_label": str(best.get("label", "")),
        "snapshot": snap,
        "options": list(problem_record.get("options") or []),
        "candidates": cands[:6],
        "box": 0,
        "attempts": 0,
        "correct_streak": 0,
        "mastered": False,
        "created_at": now_str,
        "last_reviewed_at": None,
        "next_review_at": now_str,
    }
    res = upsert_mistake_cards([card])
    return {"card": card, **res}


def answer_mistake_card(card_id: str, action_key: str) -> dict[str, Any]:
    """Grade a Mistake Deck retry, update spaced-repetition schedule, and return full feedback + RDMP."""
    cards = _load_deck_raw()
    target_idx = next((i for i, c in enumerate(cards) if c.get("card_id") == card_id), None)
    if target_idx is None:
        raise KeyError("错题卡片不存在")

    card = cards[target_idx]
    cands: list[dict[str, Any]] = card.get("candidates") or []
    best = cands[0] if cands else {"action_key": card.get("best_action_key", ""), "label": card.get("best_label", "")}
    chosen_cand = next((c for c in cands if c.get("action_key") == action_key), None)
    opt_obj = next((o for o in (card.get("options") or []) if o.get("action_key") == action_key), None)
    chosen_label = (chosen_cand["label"] if chosen_cand else (opt_obj["label"] if opt_obj else action_key))

    best_key = str(best.get("action_key", ""))
    is_match = action_key == best_key
    if not is_match and action_key.split(":")[0] in ("chi", "pon", "ankan", "kakan", "daiminkan"):
        if action_key.split(":")[0] == best_key.split(":")[0] and best_key.split(":")[0] != "dahai":
            is_match = True

    best_q = best.get("q_value")
    ev_diff = 0.0
    if not is_match:
        if best_q is not None and chosen_cand and chosen_cand.get("q_value") is not None:
            ev_diff = round(max(0.0, float(best_q) - float(chosen_cand["q_value"])), 4)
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

    # Update Leitner spaced-repetition state
    card["attempts"] = int(card.get("attempts", 0)) + 1
    card["last_reviewed_at"] = _now_iso()
    if is_match:
        card["correct_streak"] = int(card.get("correct_streak", 0)) + 1
        next_box = min(4, int(card.get("box", 0)) + 1)
        card["box"] = next_box
        # Master after 2 consecutive correct recalls (or reaching box 3)
        card["mastered"] = bool(card["correct_streak"] >= 2 or next_box >= 3)
        card["next_review_at"] = _future_iso(BOX_INTERVAL_HOURS.get(next_box, 168))
    else:
        card["correct_streak"] = 0
        card["box"] = 0
        card["mastered"] = False
        card["next_review_at"] = _now_iso()

    cards[target_idx] = card
    _save_deck_raw(cards)

    snap = card["snapshot"]
    rdmp = build_rdmp_packet(
        mode=card.get("mode", "4p-red-half"),
        rule_preset=card.get("rule_preset", "tenhou"),
        kyoku_label=snap["kyoku_label"],
        round_wind=snap["round_wind"],
        honba=int(snap.get("honba", 0)),
        riichi_sticks=int(snap.get("riichi_sticks", 0)),
        oya=int(snap.get("oya", 0)),
        remaining_tiles=int(snap.get("remaining_tiles", 30)),
        dora_indicators=list(snap.get("dora_indicators") or []),
        players=list(snap.get("players") or []),
        actor_seat=int(snap.get("actor_seat", 0)),
        engine_name=card.get("engine_name", "Mortal"),
        candidates=cands,
        actual_choice_label=chosen_label,
        actual_choice_key=action_key,
        severity=severity,
        source_label=f"错题本复测({card.get('source_label', card_id)})",
        turn_in_kyoku=int(snap.get("turn_in_kyoku", 1)),
    )

    return {
        "card_id": card_id,
        "is_match": is_match,
        "severity": severity,
        "ev_diff": ev_diff,
        "actual_action_key": action_key,
        "actual_label": chosen_label,
        "original_mistake_label": card.get("actual_label", ""),
        "best_action_key": best_key,
        "best_label": str(best.get("label", "")),
        "candidates": cands[:6],
        "engine_name": card.get("engine_name", "Mortal"),
        "box": card["box"],
        "correct_streak": card["correct_streak"],
        "mastered": card["mastered"],
        "next_review_at": card["next_review_at"],
        "rdmp": rdmp,
    }


def delete_mistake_card(card_id: str) -> bool:
    cards = _load_deck_raw()
    nxt = [c for c in cards if c.get("card_id") != card_id]
    if len(nxt) == len(cards):
        return False
    _save_deck_raw(nxt)
    return True


def reset_mistake_card(card_id: str) -> Optional[dict[str, Any]]:
    cards = _load_deck_raw()
    for c in cards:
        if c.get("card_id") == card_id:
            c["box"] = 0
            c["correct_streak"] = 0
            c["mastered"] = False
            c["next_review_at"] = _now_iso()
            _save_deck_raw(cards)
            return c
    return None
