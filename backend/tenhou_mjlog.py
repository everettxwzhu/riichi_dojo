from __future__ import annotations

import asyncio
import gzip
import json
import re
import urllib.parse
import urllib.request
import uuid
import xml.etree.ElementTree as ET
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from backend.game_manager import REPLAYS_DIR
from backend.tiles import tid_to_mjai

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
MJLOG_CACHE_DIR = DATA_DIR / "tenhou_mjlogs"

TENHOU_DAN_NAMES = [
    "新人", "9级", "8级", "7级", "6级", "5级", "4级", "3级", "2级", "1级",
    "初段", "二段", "三段", "四段", "五段", "六段", "七段", "八段", "九段", "十段", "天凤位",
]
TENHOU_WIND_MAP = {0: "E", 1: "S", 2: "W", 3: "N"}
LOG_ID_RE = re.compile(r"(\d{10}gm-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{8})", re.IGNORECASE)


def extract_tenhou_log_id(text: str) -> Optional[str]:
    m = LOG_ID_RE.search(text or "")
    return m.group(1) if m else None


def extract_all_tenhou_log_ids(text: str) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for m in LOG_ID_RE.finditer(text or ""):
        lid = m.group(1)
        if lid not in seen:
            seen.add(lid)
            out.append(lid)
    return out


def tenhou_viewer_url(log_id: str, tw: Optional[int] = None) -> str:
    base = f"https://tenhou.net/0/?log={log_id}"
    if tw is not None and 0 <= tw <= 3:
        return f"{base}&tw={tw}"
    return base


def _download_mjlog_sync(log_id: str, timeout: float = 12.0) -> str:
    MJLOG_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_path = MJLOG_CACHE_DIR / f"{log_id}.xml"
    if cache_path.exists() and cache_path.stat().st_size > 100:
        return cache_path.read_text(encoding="utf-8", errors="replace")

    url = f"https://tenhou.net/0/log/?{log_id}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
            "Accept-Encoding": "gzip",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    xml_text = raw.decode("utf-8", errors="replace")
    if "<mjloggm" not in xml_text:
        raise ValueError(f"天凤牌谱 {log_id} 返回内容无效或暂不可访问")
    cache_path.write_text(xml_text, encoding="utf-8")
    return xml_text


async def fetch_mjlog_xml(log_id: str) -> str:
    return await asyncio.to_thread(_download_mjlog_sync, log_id)


def _decode_tenhou_meld(who: int, m: int) -> dict[str, Any]:
    """Decode Tenhou 16-bit meld integer `m` into MJAI event payload."""
    from_offset = m & 0x03
    target = (who + from_offset) % 4

    if m & 0x04:
        # Chi (shuntsu)
        t = (m >> 10) & 0x3F
        called_pos = t % 3
        t //= 3
        suit = t // 7
        num = t % 7
        base_t34 = suit * 9 + num
        r0 = (m >> 3) & 0x03
        r1 = (m >> 5) & 0x03
        r2 = (m >> 7) & 0x03
        tids = [(base_t34 + 0) * 4 + r0, (base_t34 + 1) * 4 + r1, (base_t34 + 2) * 4 + r2]
        called_tid = tids[called_pos]
        consumed = [tid_to_mjai(x) for i, x in enumerate(tids) if i != called_pos]
        return {
            "type": "chi",
            "actor": who,
            "target": target,
            "pai": tid_to_mjai(called_tid),
            "consumed": consumed,
        }

    if m & 0x08:
        # Pon (koutsu)
        unused = (m >> 5) & 0x03
        t = (m >> 9) & 0x7F
        called_idx = t % 3
        t34 = t // 3
        tids = [t34 * 4 + i for i in range(4) if i != unused]
        called_tid = tids[called_idx]
        consumed = [tid_to_mjai(x) for i, x in enumerate(tids) if i != called_idx]
        return {
            "type": "pon",
            "actor": who,
            "target": target,
            "pai": tid_to_mjai(called_tid),
            "consumed": consumed,
        }

    if m & 0x10:
        # Kakan (added kan)
        added = (m >> 5) & 0x03
        t = (m >> 9) & 0x7F
        t34 = t // 3
        added_tid = t34 * 4 + added
        consumed = [tid_to_mjai(t34 * 4 + i) for i in range(4) if i != added]
        return {
            "type": "kakan",
            "actor": who,
            "pai": tid_to_mjai(added_tid),
            "consumed": consumed,
        }

    # Kan (Ankan when from_offset == 0, Daiminkan otherwise)
    called_tid = (m >> 8) & 0xFF
    t34 = called_tid // 4
    if from_offset == 0:
        return {
            "type": "ankan",
            "actor": who,
            "consumed": [tid_to_mjai(t34 * 4 + i) for i in range(4)],
        }
    consumed = [tid_to_mjai(t34 * 4 + i) for i in range(4) if (t34 * 4 + i) != called_tid]
    return {
        "type": "daiminkan",
        "actor": who,
        "target": target,
        "pai": tid_to_mjai(called_tid),
        "consumed": consumed,
    }


def parse_mjlog_xml(xml_text: str, target_player: Optional[str] = None, log_id: str = "") -> dict[str, Any]:
    """Parse an official Tenhou `.mjlog` XML into MJAI events + metadata + final scores."""
    root = ET.fromstring(xml_text)
    names = ["P0", "P1", "P2", "P3"]
    dan_codes = [0, 0, 0, 0]
    rates = [1500.0, 1500.0, 1500.0, 1500.0]
    mode = "4p-red-half"
    room_label = "天凤四麻"
    final_scores = [25000, 25000, 25000, 25000]
    events: list[dict[str, Any]] = []
    kyoku_count = 0

    in_kyoku = False
    last_draw_tid: list[Optional[int]] = [None, None, None, None]

    for elem in root:
        tag = elem.tag
        if tag == "GO":
            gtype = int(elem.attrib.get("type", "9"))
            is_hanchan = bool(gtype & 0x08)
            mode = "4p-red-half" if is_hanchan else "4p-red-east"
            lvl_hi = (gtype >> 5) & 1
            lvl_lo = (gtype >> 7) & 1
            room_idx = (lvl_hi << 1) | lvl_lo
            room_name = {0: "一般桌", 1: "上级桌", 2: "特上桌", 3: "凤凰桌"}.get(room_idx, "天凤桌")
            room_label = f"{room_name}·{'南' if is_hanchan else '东'}"
        elif tag == "UN":
            if "n0" in elem.attrib and not events:
                names = [
                    urllib.parse.unquote(elem.attrib.get(f"n{i}", f"P{i}"))
                    for i in range(4)
                ]
                if "dan" in elem.attrib:
                    dan_codes = [int(x) for x in elem.attrib["dan"].split(",")[:4]]
                if "rate" in elem.attrib:
                    rates = [float(x) for x in elem.attrib["rate"].split(",")[:4]]
                events.append({"type": "start_game", "names": names})
        elif tag == "INIT":
            if in_kyoku:
                events.append({"type": "end_kyoku"})
            in_kyoku = True
            kyoku_count += 1
            last_draw_tid = [None, None, None, None]
            seed_parts = [int(x) for x in elem.attrib.get("seed", "0,0,0,0,0,0").split(",")]
            kyoku_raw = seed_parts[0]
            honba = seed_parts[1]
            kyotaku = seed_parts[2]
            dora_tid = seed_parts[5]
            bakaze = TENHOU_WIND_MAP.get(kyoku_raw // 4, "E")
            kyoku_num = (kyoku_raw % 4) + 1
            oya = int(elem.attrib.get("oya", str(kyoku_raw % 4)))
            scores = [int(x) * 100 for x in elem.attrib.get("ten", "250,250,250,250").split(",")[:4]]
            final_scores = list(scores)
            tehais = []
            for s in range(4):
                raw_h = elem.attrib.get(f"hai{s}", "")
                tids = [int(x) for x in raw_h.split(",") if x.strip()]
                tehais.append([tid_to_mjai(t) for t in tids])
            events.append({
                "type": "start_kyoku",
                "bakaze": bakaze,
                "dora_marker": tid_to_mjai(dora_tid),
                "kyoku": kyoku_num,
                "honba": honba,
                "kyotaku": kyotaku,
                "oya": oya,
                "scores": scores,
                "tehais": tehais,
            })
        elif len(tag) >= 2 and tag[0] in ("T", "U", "V", "W") and tag[1:].isdigit():
            actor = {"T": 0, "U": 1, "V": 2, "W": 3}[tag[0]]
            tid = int(tag[1:])
            last_draw_tid[actor] = tid
            events.append({"type": "tsumo", "actor": actor, "pai": tid_to_mjai(tid)})
        elif len(tag) >= 2 and tag[0] in ("D", "E", "F", "G") and tag[1:].isdigit():
            actor = {"D": 0, "E": 1, "F": 2, "G": 3}[tag[0]]
            tid = int(tag[1:])
            tsumogiri = last_draw_tid[actor] == tid
            last_draw_tid[actor] = None
            events.append({
                "type": "dahai",
                "actor": actor,
                "pai": tid_to_mjai(tid),
                "tsumogiri": tsumogiri,
            })
        elif tag == "N":
            who = int(elem.attrib.get("who", "0"))
            m_val = int(elem.attrib.get("m", "0"))
            last_draw_tid[who] = None
            events.append(_decode_tenhou_meld(who, m_val))
        elif tag == "DORA":
            hai = int(elem.attrib.get("hai", "0"))
            events.append({"type": "dora", "dora_marker": tid_to_mjai(hai)})
        elif tag == "REACH":
            who = int(elem.attrib.get("who", "0"))
            step = elem.attrib.get("step", "1")
            if step == "1":
                events.append({"type": "reach", "actor": who})
            elif step == "2":
                deltas = [0, 0, 0, 0]
                deltas[who] = -1000
                events.append({"type": "reach_accepted", "actor": who, "deltas": deltas})
        elif tag == "AGARI":
            who = int(elem.attrib.get("who", "0"))
            from_who = int(elem.attrib.get("fromWho", str(who)))
            sc_parts = [int(x) for x in elem.attrib.get("sc", "250,0,250,0,250,0,250,0").split(",")]
            deltas = [sc_parts[i * 2 + 1] * 100 for i in range(4)]
            final_scores = [(sc_parts[i * 2] + sc_parts[i * 2 + 1]) * 100 for i in range(4)]
            machi = elem.attrib.get("machi")
            events.append({
                "type": "hora",
                "actor": who,
                "target": from_who,
                "pai": tid_to_mjai(int(machi)) if machi and machi.isdigit() else None,
                "deltas": deltas,
            })
            if "owari" in elem.attrib:
                ow = elem.attrib["owari"].split(",")
                if len(ow) >= 8:
                    final_scores = [int(float(ow[i * 2])) * 100 for i in range(4)]
        elif tag == "RYUUKYOKU":
            sc_parts = [int(x) for x in elem.attrib.get("sc", "250,0,250,0,250,0,250,0").split(",")]
            deltas = [sc_parts[i * 2 + 1] * 100 for i in range(4)]
            final_scores = [(sc_parts[i * 2] + sc_parts[i * 2 + 1]) * 100 for i in range(4)]
            rtype = elem.attrib.get("type", "")
            reason = "exhaustive_draw" if not rtype else rtype
            events.append({
                "type": "ryukyoku",
                "reason": reason,
                "deltas": deltas,
            })
            if "owari" in elem.attrib:
                ow = elem.attrib["owari"].split(",")
                if len(ow) >= 8:
                    final_scores = [int(float(ow[i * 2])) * 100 for i in range(4)]

    if in_kyoku:
        events.append({"type": "end_kyoku"})
    events.append({"type": "end_game"})

    order = sorted(range(4), key=lambda s: (-final_scores[s], s))
    ranks = [0, 0, 0, 0]
    for r, s in enumerate(order, start=1):
        ranks[s] = r

    target_seat = 0
    matched_player = False
    if target_player:
        tl = target_player.strip().lower()
        for idx, n in enumerate(names):
            if n == target_player.strip() or n.lower() == tl:
                target_seat = idx
                matched_player = True
                break

    dan_labels = [
        TENHOU_DAN_NAMES[c] if 0 <= c < len(TENHOU_DAN_NAMES) else f"段({c})"
        for c in dan_codes
    ]

    # Parse timestamp from log_id prefix YYYYMMDDHH
    ts = 0
    created_at = ""
    if len(log_id) >= 10 and log_id[:10].isdigit():
        try:
            dt = datetime.strptime(log_id[:10], "%Y%m%d%H")
            ts = int(dt.timestamp())
            created_at = dt.strftime("%Y-%m-%d %H:00")
        except Exception:
            pass

    return {
        "log_id": log_id,
        "viewer_url": tenhou_viewer_url(log_id, target_seat if matched_player else None) if log_id else "",
        "names": names,
        "dan_codes": dan_codes,
        "dan_labels": dan_labels,
        "rates": rates,
        "mode": mode,
        "room_label": room_label,
        "final_scores": final_scores,
        "ranks": ranks,
        "kyoku_count": kyoku_count,
        "target_seat": target_seat,
        "matched_player": matched_player,
        "timestamp": ts,
        "created_at": created_at,
        "events": events,
    }


def _aggregate_mjai_hand_stats(parsed_games: list[dict[str, Any]]) -> dict[str, Any]:
    """Compute deep hand-level combat metrics across parsed Tenhou `.mjlog` games for `target_seat`."""
    total_kyokus = 0
    wins = 0
    tsumo_wins = 0
    dama_wins = 0
    mangan_plus_wins = 0
    win_turn_sum = 0
    deal_ins = 0
    deal_in_to_riichi = 0
    deal_in_to_call = 0
    deal_in_while_riichi = 0
    deal_in_while_open = 0
    riichi_kyokus = 0
    first_riichi_cnt = 0
    chase_riichi_cnt = 0
    riichi_wins = 0
    riichi_deal_ins = 0
    riichi_delta_sum = 0
    riichi_turn_sum = 0
    call_kyokus = 0
    call_wins = 0
    call_deal_ins = 0
    draw_kyokus = 0
    draw_tenpai = 0
    be_tsumo_mangan = 0
    total_win_points = 0
    total_deal_in_loss = 0
    total_kyoku_delta = 0

    for g in parsed_games:
        seat = int(g["target_seat"])
        events = g["events"]

        in_kyoku = False
        k_riichi = False
        k_called = False
        k_won = False
        k_dealt_in = False
        k_delta = 0
        k_my_discards = 0
        k_other_riichi: set[int] = set()
        k_other_called: set[int] = set()

        def flush_k() -> None:
            nonlocal total_kyokus, riichi_kyokus, riichi_wins, riichi_deal_ins, riichi_delta_sum
            nonlocal call_kyokus, call_wins, call_deal_ins, total_kyoku_delta
            if not in_kyoku:
                return
            total_kyokus += 1
            total_kyoku_delta += k_delta
            if k_riichi:
                riichi_kyokus += 1
                riichi_delta_sum += k_delta
                if k_won:
                    riichi_wins += 1
                if k_dealt_in:
                    riichi_deal_ins += 1
            if k_called:
                call_kyokus += 1
                if k_won:
                    call_wins += 1
                if k_dealt_in:
                    call_deal_ins += 1

        for ev in events:
            t = ev.get("type")
            if t == "start_kyoku":
                flush_k()
                in_kyoku = True
                k_riichi = False
                k_called = False
                k_won = False
                k_dealt_in = False
                k_delta = 0
                k_my_discards = 0
                k_other_riichi = set()
                k_other_called = set()
            elif t == "dahai":
                if int(ev.get("actor", -1)) == seat:
                    k_my_discards += 1
            elif t == "reach_accepted":
                actor = int(ev.get("actor", -1))
                if actor == seat:
                    if not k_riichi:
                        k_riichi = True
                        k_delta -= 1000
                        riichi_turn_sum += max(1, k_my_discards)
                        if len(k_other_riichi) == 0:
                            first_riichi_cnt += 1
                        else:
                            chase_riichi_cnt += 1
                elif actor >= 0:
                    k_other_riichi.add(actor)
            elif t in ("chi", "pon", "daiminkan"):
                actor = int(ev.get("actor", -1))
                if actor == seat:
                    k_called = True
                elif actor >= 0:
                    k_other_called.add(actor)
            elif t == "hora":
                actor = int(ev.get("actor", -1))
                target = int(ev.get("target", actor))
                deltas = ev.get("deltas") or [0, 0, 0, 0]
                my_d = int(deltas[seat]) if seat < len(deltas) else 0
                k_delta += my_d
                if actor == seat:
                    wins += 1
                    k_won = True
                    win_turn_sum += max(1, k_my_discards)
                    if target == actor:
                        tsumo_wins += 1
                    if not k_riichi and not k_called:
                        dama_wins += 1
                    gain = max(0, my_d)
                    total_win_points += gain
                    if gain >= 7700:
                        mangan_plus_wins += 1
                elif target == seat and target != actor and not k_dealt_in:
                    deal_ins += 1
                    k_dealt_in = True
                    total_deal_in_loss += abs(min(0, my_d))
                    if k_riichi:
                        deal_in_while_riichi += 1
                    if k_called:
                        deal_in_while_open += 1
                    if actor in k_other_riichi:
                        deal_in_to_riichi += 1
                    elif actor in k_other_called:
                        deal_in_to_call += 1
                elif target == actor and actor != seat and my_d <= -4000:
                    be_tsumo_mangan += 1
            elif t == "ryukyoku":
                deltas = ev.get("deltas") or [0, 0, 0, 0]
                my_d = int(deltas[seat]) if seat < len(deltas) else 0
                k_delta += my_d
                if ev.get("reason", "exhaustive_draw") == "exhaustive_draw":
                    draw_kyokus += 1
                    if my_d > 0:
                        draw_tenpai += 1
            elif t == "end_kyoku":
                flush_k()
                in_kyoku = False
        flush_k()

    def pct(n: float, d: float) -> float:
        return round((n / d) * 100.0, 2) if d > 0 else 0.0

    win_rate = pct(wins, total_kyokus)
    deal_in_rate = pct(deal_ins, total_kyokus)
    avg_win_pts = round(total_win_points / wins) if wins > 0 else 0
    avg_dealin_pts = round(total_deal_in_loss / deal_ins) if deal_ins > 0 else 0
    win_eff = round((win_rate / 100.0) * avg_win_pts)
    di_loss = round((deal_in_rate / 100.0) * avg_dealin_pts)

    return {
        "total_kyokus": total_kyokus,
        "has_hand_stats": total_kyokus > 0,
        "wins": wins,
        "deal_ins": deal_ins,
        "riichi_kyokus": riichi_kyokus,
        "call_kyokus": call_kyokus,
        "draw_kyokus": draw_kyokus,
        "win_rate": win_rate,
        "tsumo_share": pct(tsumo_wins, wins),
        "dama_win_share": pct(dama_wins, wins),
        "mangan_plus_rate": pct(mangan_plus_wins, wins),
        "deal_in_rate": deal_in_rate,
        "riichi_rate": pct(riichi_kyokus, total_kyokus),
        "call_rate": pct(call_kyokus, total_kyokus),
        "avg_win_points": avg_win_pts,
        "avg_deal_in_points": avg_dealin_pts,
        "win_efficiency": win_eff,
        "dealin_loss_ev": di_loss,
        "net_point_efficiency": win_eff - di_loss,
        "avg_kyoku_delta": round(total_kyoku_delta / total_kyokus) if total_kyokus > 0 else 0,
        "avg_win_turn": round(win_turn_sum / wins, 2) if wins > 0 else 0.0,
        "avg_riichi_turn": round(riichi_turn_sum / riichi_kyokus, 2) if riichi_kyokus > 0 else 0.0,
        "draw_rate": pct(draw_kyokus, total_kyokus),
        "draw_tenpai_rate": pct(draw_tenpai, draw_kyokus),
        "riichi_win_rate": pct(riichi_wins, riichi_kyokus),
        "riichi_deal_in_rate": pct(riichi_deal_ins, riichi_kyokus),
        "riichi_net_ev": round(riichi_delta_sum / riichi_kyokus) if riichi_kyokus > 0 else 0,
        "first_riichi_rate": pct(first_riichi_cnt, riichi_kyokus),
        "chase_riichi_rate": pct(chase_riichi_cnt, riichi_kyokus),
        "call_win_rate": pct(call_wins, call_kyokus),
        "call_deal_in_rate": pct(call_deal_ins, call_kyokus),
        "deal_in_while_riichi_rate": pct(deal_in_while_riichi, deal_ins),
        "deal_in_while_open_rate": pct(deal_in_while_open, deal_ins),
        "deal_in_to_riichi_share": pct(deal_in_to_riichi, deal_ins),
        "deal_in_to_call_share": pct(deal_in_to_call, deal_ins),
        "be_tsumo_mangan_rate": pct(be_tsumo_mangan, total_kyokus),
    }


async def analyze_tenhou_log_ids(
    log_ids: list[str],
    target_player: str,
    max_logs: int = 40,
) -> dict[str, Any]:
    """Download/cache official Tenhou `.mjlog` files and compute full hand-level stats + verified viewer links."""
    parsed_games: list[dict[str, Any]] = []
    errors: list[str] = []
    for lid in log_ids[:max_logs]:
        try:
            xml = await fetch_mjlog_xml(lid)
            parsed = parse_mjlog_xml(xml, target_player=target_player, log_id=lid)
            if parsed["matched_player"]:
                parsed_games.append(parsed)
        except Exception as e:
            errors.append(f"{lid}: {e}")
        # Polite tiny delay only when fetching uncached
        await asyncio.sleep(0.05)

    parsed_games.sort(key=lambda g: g["timestamp"], reverse=True)
    hand_stats = _aggregate_mjai_hand_stats(parsed_games)
    latest_dan = parsed_games[0]["dan_labels"][parsed_games[0]["target_seat"]] if parsed_games else ""

    matches_list = [
        {
            "source": "tenhou",
            "account_label": target_player,
            "match_id": g["log_id"],
            "external_url": g["viewer_url"],
            "timestamp": g["timestamp"],
            "created_at": g["created_at"],
            "mode": g["mode"],
            "room_label": g["room_label"],
            "rank": g["ranks"][g["target_seat"]],
            "score": g["final_scores"][g["target_seat"]],
            "kyoku_count": g["kyoku_count"],
        }
        for g in parsed_games
    ]

    return {
        "parsed_count": len(parsed_games),
        "errors": errors,
        "latest_dan": latest_dan,
        "hand_stats": hand_stats,
        "matches": matches_list,
    }


async def import_tenhou_url_as_local_replay(url_or_id: str, player_name: Optional[str] = None) -> dict[str, Any]:
    """Download an official Tenhou `.mjlog`, convert to local MJAI replay JSON, and save for Mortal AI review."""
    log_id = extract_tenhou_log_id(url_or_id)
    if not log_id:
        raise ValueError("无法识别天凤牌谱链接或牌谱 ID（格式应包含如 2026120123gm-0089-0000-97be1e36）")
    xml = await fetch_mjlog_xml(log_id)
    parsed = parse_mjlog_xml(xml, target_player=player_name, log_id=log_id)

    REPLAYS_DIR.mkdir(parents=True, exist_ok=True)
    replay_id = f"th_{log_id[-8:]}_{uuid.uuid4().hex[:4]}"
    payload = {
        "replay_id": replay_id,
        "created_at": parsed["created_at"] or datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "mode": parsed["mode"],
        "human_seat": parsed["target_seat"],
        "names": parsed["names"],
        "seat_engines": ["tenhou"] * 4,
        "final_scores": parsed["final_scores"],
        "ranks": parsed["ranks"],
        "kyoku_count": parsed["kyoku_count"],
        "tenhou_log_id": log_id,
        "tenhou_url": parsed["viewer_url"],
        "events": parsed["events"],
    }
    (REPLAYS_DIR / f"{replay_id}.json").write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return payload
