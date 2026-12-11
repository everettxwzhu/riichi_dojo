from __future__ import annotations

import asyncio
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from backend.rank_goals import MAJSOUL_LEVEL_ID_MAP, majsoul_level_label
from backend.tenhou_mjlog import (
    analyze_tenhou_log_ids,
    extract_all_tenhou_log_ids,
    extract_tenhou_log_id,
    tenhou_viewer_url,
)

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
CAREER_ACCOUNTS_PATH = DATA_DIR / "career_accounts.json"
CAREER_GOAL_PATH = DATA_DIR / "career_goal.json"

AMAE_BASES = [
    "https://5-data.amae-koromo.com/api/v2/pl4",
    "https://3.data.amae-koromo.com/api/v2/pl4",
]
AMAE_DEFAULT_MODES = "16,15,12,11,9,8"
AMAE_MODE_LABELS = {
    8: "金之间·东",
    9: "金之间·南",
    11: "玉之间·东",
    12: "玉之间·南",
    15: "王座·东",
    16: "王座·南",
}
TENHOU_ROOM_LABELS = {0: "一般桌", 1: "上级桌", 2: "特上桌", 3: "凤凰桌"}


def _atomic_write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def load_saved_accounts() -> list[dict[str, Any]]:
    if not CAREER_ACCOUNTS_PATH.exists():
        return []
    try:
        data = json.loads(CAREER_ACCOUNTS_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def save_accounts(accounts: list[dict[str, Any]]) -> None:
    _atomic_write_json(CAREER_ACCOUNTS_PATH, accounts)


def load_career_goal() -> dict[str, Any]:
    default_goal = {
        "platform": "majsoul",
        "current_rank_id": "ms_adept_3",
        "target_rank_id": "ms_expert_1",
        "current_pt": 500,
    }
    if not CAREER_GOAL_PATH.exists():
        return default_goal
    try:
        data = json.loads(CAREER_GOAL_PATH.read_text(encoding="utf-8"))
        if isinstance(data, dict) and data.get("platform") in ("tenhou", "majsoul"):
            return {**default_goal, **data}
    except Exception:
        pass
    return default_goal


def save_career_goal(goal: dict[str, Any]) -> dict[str, Any]:
    cleaned = {
        "platform": goal.get("platform", "majsoul") if goal.get("platform") in ("tenhou", "majsoul") else "majsoul",
        "current_rank_id": str(goal.get("current_rank_id", "ms_adept_3")),
        "target_rank_id": str(goal.get("target_rank_id", "ms_expert_1")),
        "current_pt": max(0, int(goal.get("current_pt", 0))),
    }
    _atomic_write_json(CAREER_GOAL_PATH, cleaned)
    return cleaned


def _http_get_json_sync(url: str, timeout: float = 15.0) -> Any:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "RiichiDojo/1.0 (+local-stats-client)",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


async def _fetch_amae_json(rel_path: str, timeout: float = 12.0) -> Any:
    """Polite async fetch for amae-koromo with 429 retry/backoff and mirror fallback."""
    last_err: Optional[Exception] = None
    for base in AMAE_BASES:
        url = f"{base}{rel_path}"
        for retry in range(3):
            try:
                return await asyncio.to_thread(_http_get_json_sync, url, timeout)
            except urllib.error.HTTPError as e:
                last_err = e
                if e.code == 429:
                    await asyncio.sleep(1.2 * (retry + 1))
                    continue
                if e.code == 404:
                    raise ValueError("牌谱屋未找到该玩家记录（注：牌谱屋仅收录金之间、玉之间、王座之间的四麻对局）") from e
                break
            except Exception as e:
                last_err = e
                await asyncio.sleep(0.5)
                break
    raise RuntimeError(f"请求雀魂牌谱屋失败：{last_err}")


async def search_majsoul_players(query: str, limit: int = 12) -> list[dict[str, Any]]:
    q = query.strip()
    if not q:
        return []
    encoded = urllib.parse.quote(q, safe="")
    raw = await _fetch_amae_json(f"/search_player/{encoded}?limit={min(20, max(1, limit))}")
    if not isinstance(raw, list):
        return []
    results: list[dict[str, Any]] = []
    for item in raw:
        lvl = item.get("level") or {}
        lid = int(lvl.get("id", 0))
        ts = int(item.get("latest_timestamp", 0))
        results.append({
            "account_id": int(item["id"]),
            "nickname": str(item.get("nickname", "")),
            "level_id": lid,
            "level_label": majsoul_level_label(lid) if lid else "未知",
            "rank_id": MAJSOUL_LEVEL_ID_MAP.get(lid, ""),
            "score": int(lvl.get("score", 0)) + int(lvl.get("delta", 0)),
            "latest_time": datetime.fromtimestamp(ts).strftime("%Y-%m-%d") if ts > 0 else "",
        })
    return results


def _pct100(val: Any) -> float:
    try:
        return round(float(val) * 100.0, 2)
    except Exception:
        return 0.0


def _distribute_counts(total: int, rates: list[float]) -> list[int]:
    if total <= 0 or len(rates) != 4:
        return [0, 0, 0, 0]
    raw = [total * float(r) for r in rates]
    counts = [int(round(x)) for x in raw]
    diff = total - sum(counts)
    if diff != 0:
        # Adjust the largest bucket
        idx = max(range(4), key=lambda i: raw[i])
        counts[idx] = max(0, counts[idx] + diff)
    return counts


async def fetch_majsoul_account_stats(
    account_id: int,
    nickname: str = "",
    modes: str = AMAE_DEFAULT_MODES,
) -> dict[str, Any]:
    """Fetch complete 4-player match & hand-level stats for a Majsoul UID from amae-koromo."""
    start_ms = 1262304000000  # 2010-01-01
    end_ms = int(time.time() * 1000) + 86400 * 1000
    mode_q = f"?mode={urllib.parse.quote(modes, safe=',')}" if modes else ""

    basic = await _fetch_amae_json(f"/player_stats/{account_id}/{start_ms}/{end_ms}{mode_q}")
    await asyncio.sleep(0.85)
    ext = await _fetch_amae_json(f"/player_extended_stats/{account_id}/{start_ms}/{end_ms}{mode_q}")
    await asyncio.sleep(0.85)
    try:
        recs_raw = await _fetch_amae_json(
            f"/player_records/{account_id}/{end_ms}/{start_ms}?limit=20&mode={urllib.parse.quote(modes, safe=',')}&descending=true"
        )
    except Exception:
        recs_raw = []

    total_matches = int(basic.get("count", 0))
    total_kyokus = int(ext.get("count", 0))
    rank_rates_frac = basic.get("rank_rates") or [0.0, 0.0, 0.0, 0.0]
    rank_counts = _distribute_counts(total_matches, rank_rates_frac)
    rank_avg_scores = [int(round(float(x))) for x in (basic.get("rank_avg_score") or [0, 0, 0, 0])]

    lvl = basic.get("level") or {}
    lid = int(lvl.get("id", 0))
    level_label = majsoul_level_label(lid) if lid else "未知"
    cur_pt = max(0, int(lvl.get("score", 0)) + int(lvl.get("delta", 0)))
    resolved_nick = str(basic.get("nickname") or nickname or f"UID-{account_id}")

    win_rate = _pct100(ext.get("和牌率", 0))
    deal_in_rate = _pct100(ext.get("放铳率", 0))
    riichi_rate = _pct100(ext.get("立直率", 0))
    call_rate = _pct100(ext.get("副露率", 0))
    avg_win_pts = int(round(float(ext.get("平均打点", 0) or 0)))
    avg_dealin_pts = int(round(float(ext.get("平均铳点", 0) or 0)))

    # Parse recent 20 matches
    recent_matches: list[dict[str, Any]] = []
    if isinstance(recs_raw, list):
        for r in recs_raw[:20]:
            players = r.get("players") or []
            # Sort players by score descending to determine rank
            sorted_p = sorted(players, key=lambda x: int(x.get("score", 0)), reverse=True)
            my_rank = 0
            my_score = 25000
            for idx, pl in enumerate(sorted_p):
                if int(pl.get("accountId", -1)) == int(account_id):
                    my_rank = idx + 1
                    my_score = int(pl.get("score", 25000))
                    break
            if my_rank == 0:
                continue
            mid = int(r.get("modeId", 9))
            ts = int(r.get("endTime", r.get("startTime", 0)))
            recent_matches.append({
                "source": "majsoul",
                "account_label": resolved_nick,
                "match_id": str(r.get("uuid", "")),
                "timestamp": ts,
                "created_at": datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M") if ts > 0 else "",
                "mode": "4p-red-east" if mid in (8, 11, 15) else "4p-red-half",
                "room_label": AMAE_MODE_LABELS.get(mid, "雀魂段位场"),
                "rank": my_rank,
                "score": my_score,
            })

    # Reconstruct absolute counts from extended stats for exact weighted multi-account merging
    wins_est = int(round(total_kyokus * float(ext.get("和牌率", 0) or 0)))
    deal_ins_est = int(round(total_kyokus * float(ext.get("放铳率", 0) or 0)))
    riichi_est = int(round(total_kyokus * float(ext.get("立直率", 0) or 0)))
    calls_est = int(round(total_kyokus * float(ext.get("副露率", 0) or 0)))
    draws_est = int(round(total_kyokus * float(ext.get("流局率", 0) or 0)))

    di_riichi_cnt = int(ext.get("放铳至立直", 0) or 0)
    di_call_cnt = int(ext.get("放铳至副露", 0) or 0)
    di_dama_cnt = int(ext.get("放铳至默听", 0) or 0)
    di_total_src = max(1, di_riichi_cnt + di_call_cnt + di_dama_cnt)

    return {
        "nickname": resolved_nick,
        "external_id": str(account_id),
        "level_id": lid,
        "level_label": level_label,
        "rank_id": MAJSOUL_LEVEL_ID_MAP.get(lid, ""),
        "current_pt": cur_pt,
        "played_modes": [AMAE_MODE_LABELS.get(int(m), str(m)) for m in (basic.get("played_modes") or [])],
        "stats": {
            "total_matches": total_matches,
            "total_kyokus": total_kyokus,
            "rank_counts": rank_counts,
            "rank_avg_scores": rank_avg_scores,
            "avg_rank": round(float(basic.get("avg_rank", 0) or 0), 3),
            "bust_rate": _pct100(basic.get("negative_rate", 0)),
            # Hand-level rates (0..100%)
            "has_hand_stats": total_kyokus > 0,
            "wins": wins_est,
            "deal_ins": deal_ins_est,
            "riichi_kyokus": riichi_est,
            "call_kyokus": calls_est,
            "draw_kyokus": draws_est,
            "win_rate": win_rate,
            "tsumo_share": _pct100(ext.get("自摸率", 0)),
            "dama_win_share": _pct100(ext.get("默听率", 0)),
            "deal_in_rate": deal_in_rate,
            "riichi_rate": riichi_rate,
            "call_rate": call_rate,
            "avg_win_points": avg_win_pts,
            "avg_deal_in_points": avg_dealin_pts,
            "win_efficiency": int(round(float(ext.get("打点效率", 0) or 0))),
            "dealin_loss_ev": int(round(float(ext.get("铳点损失", 0) or 0))),
            "net_point_efficiency": int(round(float(ext.get("净打点效率", 0) or 0))),
            "avg_win_turn": round(float(ext.get("和了巡数", 0) or 0), 2),
            "avg_riichi_turn": round(float(ext.get("立直巡目", 0) or 0), 2),
            "draw_rate": _pct100(ext.get("流局率", 0)),
            "draw_tenpai_rate": _pct100(ext.get("流听率", 0)),
            "ippatsu_rate": _pct100(ext.get("一发率", 0)),
            "uradora_rate": _pct100(ext.get("里宝率", 0)),
            "riichi_win_rate": _pct100(ext.get("立直后和牌率", 0)),
            "riichi_deal_in_rate": _pct100(ext.get("立直后放铳率", 0)),
            "riichi_net_ev": int(round(float(ext.get("立直收支", 0) or 0))),
            "first_riichi_rate": _pct100(ext.get("先制率", 0)),
            "chase_riichi_rate": _pct100(ext.get("追立率", 0)),
            "riichi_good_shape_rate": _pct100(ext.get("立直好型", 0)),
            "call_win_rate": _pct100(ext.get("副露后和牌率", 0)),
            "call_deal_in_rate": _pct100(ext.get("副露后放铳率", 0)),
            "deal_in_while_riichi_rate": _pct100(ext.get("放铳时立直率", 0)),
            "deal_in_while_open_rate": _pct100(ext.get("放铳时副露率", 0)),
            "deal_in_to_riichi_share": round(di_riichi_cnt / di_total_src * 100.0, 1) if di_riichi_cnt + di_call_cnt + di_dama_cnt > 0 else 0.0,
            "deal_in_to_call_share": round(di_call_cnt / di_total_src * 100.0, 1) if di_riichi_cnt + di_call_cnt + di_dama_cnt > 0 else 0.0,
            "be_tsumo_mangan_rate": _pct100(ext.get("被炸率", 0)),
        },
        "recent_matches": recent_matches,
    }


async def fetch_tenhou_account_stats(
    tenhou_name: str,
    min_level: int = 0,
    play_length: int = 0,  # 0=all, 1=east, 2=hanchan
) -> dict[str, Any]:
    """Fetch 4-player Tenhou ranked stats for a Tenhou ID from nodocchi.moe."""
    name = tenhou_name.strip()
    if not name:
        raise ValueError("请输入天凤账号 ID")
    url = f"https://nodocchi.moe/api/listuser.php?name={urllib.parse.quote(name, safe='')}"
    try:
        raw = await asyncio.to_thread(_http_get_json_sync, url, 28.0)
    except Exception as e:
        raise RuntimeError(f"请求天凤 Nodocchi 失败：{e}") from e

    if not isinstance(raw, dict) or not raw.get("list"):
        raise ValueError(f"未在 Nodocchi 找到天凤账号「{name}」的对局记录（请检查大小写）")

    games: list[dict[str, Any]] = raw.get("list") or []
    rate_info = raw.get("rate") or {}
    rate_4p = int(round(float(rate_info.get("4", 0) or 0))) if isinstance(rate_info, dict) else 0

    rank_counts = [0, 0, 0, 0]
    room_counts: dict[str, int] = {"一般桌": 0, "上级桌": 0, "特上桌": 0, "凤凰桌": 0}
    hanchan_cnt = 0
    east_cnt = 0
    ptr_sum_by_rank = [0.0, 0.0, 0.0, 0.0]
    matched_games: list[dict[str, Any]] = []
    name_lower = name.lower()

    for g in games:
        if str(g.get("playernum")) != "4":
            continue
        # Exclude custom lobbies (ranked Tenhou lobby is absent or "0")
        lobby = str(g.get("lobby", "") or "")
        if lobby and lobby != "0":
            continue
        lvl = int(g.get("playerlevel", 0) or 0)
        if lvl < min_level:
            continue
        plen = int(g.get("playlength", 2) or 2)
        if play_length in (1, 2) and plen != play_length:
            continue

        my_rank = 0
        my_ptr = 0.0
        for r in range(1, 5):
            pname = str(g.get(f"player{r}", ""))
            if pname == name or pname.lower() == name_lower:
                my_rank = r
                try:
                    my_ptr = float(g.get(f"player{r}ptr", 0) or 0)
                except Exception:
                    my_ptr = 0.0
                break
        if my_rank == 0:
            continue

        rank_counts[my_rank - 1] += 1
        ptr_sum_by_rank[my_rank - 1] += my_ptr
        room_lbl = TENHOU_ROOM_LABELS.get(lvl, "一般桌")
        room_counts[room_lbl] = room_counts.get(room_lbl, 0) + 1
        if plen == 2:
            hanchan_cnt += 1
        else:
            east_cnt += 1

        matched_games.append({
            "starttime": int(g.get("starttime", 0) or 0),
            "rank": my_rank,
            "ptr": my_ptr,
            "room_label": f"{room_lbl}·{'南' if plen == 2 else '东'}",
            "mode": "4p-red-half" if plen == 2 else "4p-red-east",
            "url": str(g.get("url", "") or ""),
        })

    total_matches = sum(rank_counts)
    if total_matches == 0:
        raise ValueError(f"账号「{name}」在所选条件下没有四麻段位战记录")

    avg_rank = round(sum((i + 1) * c for i, c in enumerate(rank_counts)) / total_matches, 3)
    # Exact inverse of Tenhou Nodocchi ptr:
    # Tenhou owari ptr = (score - 30000)/1000 + [+40, +10, -10, -20]
    # => score = (ptr + [-10, +20, +40, +50]) * 1000
    nod_score_offset = [-10.0, 20.0, 40.0, 50.0]
    rank_avg_scores = [
        int(round(((ptr_sum_by_rank[i] / rank_counts[i]) + nod_score_offset[i]) * 1000))
        if rank_counts[i] > 0
        else 0
        for i in range(4)
    ]

    matched_games.sort(key=lambda x: x["starttime"], reverse=True)
    public_log_ids: list[str] = []
    recent_matches = []
    for g in matched_games[:40]:
        lid = extract_tenhou_log_id(g["url"])
        if lid and lid not in public_log_ids:
            public_log_ids.append(lid)
        viewer = tenhou_viewer_url(lid) if lid else ""
        recent_matches.append({
            "source": "tenhou",
            "account_label": name,
            "match_id": lid or f"th_{g['starttime']}",
            "external_url": viewer,
            "timestamp": g["starttime"],
            "created_at": datetime.fromtimestamp(g["starttime"]).strftime("%Y-%m-%d %H:%M") if g["starttime"] > 0 else "",
            "mode": g["mode"],
            "room_label": g["room_label"],
            "rank": g["rank"],
            "score": int(round((g["ptr"] + nod_score_offset[g["rank"] - 1]) * 1000)),
            "ptr": g["ptr"],
        })

    # Also collect any older public log_ids (up to 40 total) for auto hand-level .mjlog analysis
    for g in matched_games[40:]:
        if len(public_log_ids) >= 40:
            break
        lid = extract_tenhou_log_id(g["url"])
        if lid and lid not in public_log_ids:
            public_log_ids.append(lid)

    # Identify primary room played
    primary_room = max(room_counts.items(), key=lambda kv: kv[1])[0]
    level_label = f"R{rate_4p} · {primary_room}" if rate_4p > 0 else primary_room

    return {
        "nickname": str(raw.get("name") or name),
        "external_id": name,
        "rate_4p": rate_4p,
        "level_label": level_label,
        "profile_url": f"https://nodocchi.moe/tenhoulog/#!&name={urllib.parse.quote(name, safe='')}",
        "room_counts": room_counts,
        "public_log_ids": public_log_ids,
        "stats": {
            "total_matches": total_matches,
            "hanchan_matches": hanchan_cnt,
            "east_matches": east_cnt,
            "total_kyokus": 0,
            "has_hand_stats": False,
            "rank_counts": rank_counts,
            "rank_avg_scores": rank_avg_scores,
            "avg_rank": avg_rank,
            "bust_rate": 0.0,
        },
        "recent_matches": recent_matches,
    }


def apply_manual_hand_overlay(account: dict[str, Any], overlay: dict[str, Any]) -> dict[str, Any]:
    """Attach or update user-provided hand-level combat metrics (e.g. from Tenhou client or Majsoul Silver room)."""
    clean: dict[str, Any] = {}
    float_keys = [
        "win_rate",
        "deal_in_rate",
        "riichi_rate",
        "call_rate",
        "riichi_win_rate",
        "draw_tenpai_rate",
        "tsumo_share",
        "avg_win_points",
        "avg_deal_in_points",
    ]
    for k in float_keys:
        if overlay.get(k) is not None and str(overlay.get(k)).strip() != "":
            clean[k] = float(overlay[k])
    if overlay.get("total_kyokus") is not None and str(overlay.get("total_kyokus")).strip() != "":
        clean["total_kyokus"] = max(0, int(overlay["total_kyokus"]))
    account["manual_hand_overlay"] = clean
    return account


async def add_or_sync_majsoul_account(
    account_id: int,
    nickname: str = "",
    label: str = "",
    modes: str = AMAE_DEFAULT_MODES,
) -> dict[str, Any]:
    fetched = await fetch_majsoul_account_stats(account_id, nickname=nickname, modes=modes)
    accounts = load_saved_accounts()
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    existing = next(
        (a for a in accounts if a.get("platform") == "majsoul" and a.get("source_type") == "amae_koromo" and str(a.get("external_id")) == str(account_id)),
        None,
    )
    if existing is None:
        existing = {
            "id": f"ms_{account_id}",
            "platform": "majsoul",
            "source_type": "amae_koromo",
            "external_id": str(account_id),
            "enabled": True,
            "modes": modes,
        }
        accounts.append(existing)

    existing["nickname"] = fetched["nickname"]
    existing["label"] = label.strip() or existing.get("label") or fetched["nickname"]
    existing["level_id"] = fetched["level_id"]
    existing["level_label"] = fetched["level_label"]
    existing["rank_id"] = fetched["rank_id"]
    existing["current_pt"] = fetched["current_pt"]
    existing["played_modes"] = fetched["played_modes"]
    existing["modes"] = modes
    existing["stats"] = fetched["stats"]
    existing["recent_matches"] = fetched["recent_matches"]
    existing["last_synced_at"] = now_str
    save_accounts(accounts)
    return existing


async def _enrich_tenhou_account_with_mjlogs(account: dict[str, Any], log_ids: list[str]) -> None:
    """Download/cache official Tenhou .mjlog XMLs, attach verified viewer links, and populate full hand-level stats."""
    if not log_ids:
        return
    name = str(account.get("nickname") or account.get("external_id") or "")
    analysis = await analyze_tenhou_log_ids(log_ids, target_player=name, max_logs=60)
    hs = analysis["hand_stats"]
    # Require >= 12 parsed kyokus before populating career hand-level averages (prevents a single
    # public 1-kyoku yakuman bust log from skewing career deal-in rate to 100%).
    if hs.get("has_hand_stats") and int(hs.get("total_kyokus", 0)) >= 12:
        st = account.setdefault("stats", {})
        st.update(hs)
    account["parsed_mjlog_count"] = int(analysis["parsed_count"])
    account["parsed_mjlog_kyokus"] = int(hs.get("total_kyokus", 0))
    if analysis["latest_dan"]:
        r4 = int(account.get("rate_4p") or 0)
        rc = account.get("room_counts") or {}
        primary_room = max(rc.items(), key=lambda kv: kv[1])[0] if rc else "天凤"
        account["level_label"] = f"{analysis['latest_dan']} · R{r4} · {primary_room}" if r4 > 0 else f"{analysis['latest_dan']} · {primary_room}"

    # Attach exact Tenhou viewer URLs (with &tw=seat) onto recent_matches and prepend any newly parsed matches not in Nodocchi
    existing_recent: list[dict[str, Any]] = account.get("recent_matches") or []
    by_id = {m.get("match_id"): m for m in existing_recent}
    for pm in analysis["matches"]:
        lid = pm["match_id"]
        if lid in by_id:
            by_id[lid]["external_url"] = pm["external_url"]
            by_id[lid]["score"] = pm["score"]
            by_id[lid]["room_label"] = pm["room_label"]
            continue
        # Match by timestamp window (±3600s) + same rank if Nodocchi entry lacked url
        matched = False
        for em in existing_recent:
            if not em.get("external_url") and em.get("rank") == pm["rank"] and abs(int(em.get("timestamp", 0)) - int(pm.get("timestamp", 0))) <= 3600:
                em["match_id"] = lid
                em["external_url"] = pm["external_url"]
                em["score"] = pm["score"]
                matched = True
                break
        if not matched:
            existing_recent.append(pm)
            by_id[lid] = pm

    existing_recent.sort(key=lambda x: int(x.get("timestamp", 0)), reverse=True)
    account["recent_matches"] = existing_recent[:40]


async def add_or_sync_tenhou_account(
    tenhou_name: str,
    label: str = "",
    min_level: int = 0,
    play_length: int = 0,
    manual_hand_overlay: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    fetched = await fetch_tenhou_account_stats(tenhou_name, min_level=min_level, play_length=play_length)
    accounts = load_saved_accounts()
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    ext_id = fetched["nickname"]
    existing = next(
        (a for a in accounts if a.get("platform") == "tenhou" and a.get("source_type") in ("nodocchi", "tenhou_mjlog") and str(a.get("external_id")).lower() == ext_id.lower()),
        None,
    )
    if existing is None:
        existing = {
            "id": f"th_{uuid.uuid4().hex[:8]}",
            "platform": "tenhou",
            "source_type": "nodocchi",
            "external_id": ext_id,
            "enabled": True,
            "saved_log_ids": [],
        }
        accounts.append(existing)

    existing["source_type"] = "nodocchi"
    existing["nickname"] = fetched["nickname"]
    existing["label"] = label.strip() or existing.get("label") or fetched["nickname"]
    existing["rate_4p"] = fetched["rate_4p"]
    existing["level_label"] = fetched["level_label"]
    existing["profile_url"] = fetched["profile_url"]
    existing["room_counts"] = fetched["room_counts"]
    existing["min_level"] = min_level
    existing["play_length"] = play_length
    existing["stats"] = fetched["stats"]
    existing["recent_matches"] = fetched["recent_matches"]
    existing["last_synced_at"] = now_str
    if manual_hand_overlay:
        apply_manual_hand_overlay(existing, manual_hand_overlay)

    # Merge previously saved log_ids + newly discovered public log_ids and auto-parse .mjlog XMLs!
    merged_logs: list[str] = []
    for lid in list(existing.get("saved_log_ids") or []) + list(fetched.get("public_log_ids") or []):
        if lid and lid not in merged_logs:
            merged_logs.append(lid)
    existing["saved_log_ids"] = merged_logs[:120]
    if merged_logs:
        await _enrich_tenhou_account_with_mjlogs(existing, merged_logs)

    save_accounts(accounts)
    return existing


async def sync_tenhou_logs_for_account(
    tenhou_name: str,
    raw_logs: list[str] | str,
    label: str = "",
) -> dict[str, Any]:
    """Import a player's Tenhou replay links/IDs (from web bookmarklet or paste), fetch official .mjlog XMLs, and compute full stats + official links."""
    blob = "\n".join(raw_logs) if isinstance(raw_logs, list) else str(raw_logs or "")
    new_ids = extract_all_tenhou_log_ids(blob)
    if not new_ids:
        raise ValueError("未检测到有效的天凤牌谱链接或 ID（格式如 2026120123gm-0089-0000-97be1e36）")

    name = tenhou_name.strip()
    accounts = load_saved_accounts()
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    existing = next(
        (a for a in accounts if a.get("platform") == "tenhou" and (str(a.get("external_id", "")).lower() == name.lower() or str(a.get("nickname", "")).lower() == name.lower())),
        None,
    )
    if existing is None:
        # Try syncing Nodocchi first to get full historical match counts, else create mjlog-backed account
        try:
            existing = await add_or_sync_tenhou_account(name, label=label)
            accounts = load_saved_accounts()
            existing = next(a for a in accounts if a["id"] == existing["id"])
        except Exception:
            existing = {
                "id": f"th_{uuid.uuid4().hex[:8]}",
                "platform": "tenhou",
                "source_type": "tenhou_mjlog",
                "external_id": name,
                "nickname": name,
                "label": label.strip() or name,
                "level_label": "天凤牌谱同步",
                "profile_url": f"https://nodocchi.moe/tenhoulog/#!&name={urllib.parse.quote(name, safe='')}",
                "enabled": True,
                "saved_log_ids": [],
                "stats": {"total_matches": 0, "rank_counts": [0, 0, 0, 0], "rank_avg_scores": [0, 0, 0, 0], "avg_rank": 0.0, "total_kyokus": 0, "has_hand_stats": False},
                "recent_matches": [],
            }
            accounts.append(existing)

    merged_logs: list[str] = []
    for lid in new_ids + list(existing.get("saved_log_ids") or []):
        if lid and lid not in merged_logs:
            merged_logs.append(lid)
    existing["saved_log_ids"] = merged_logs[:120]
    await _enrich_tenhou_account_with_mjlogs(existing, merged_logs)

    # If account had no Nodocchi match counts, compute match counts from parsed mjlogs directly
    if existing.get("source_type") == "tenhou_mjlog" or int(existing.get("stats", {}).get("total_matches", 0)) == 0:
        rms = existing.get("recent_matches") or []
        rc = [0, 0, 0, 0]
        rsum = [0, 0, 0, 0]
        for m in rms:
            r = int(m.get("rank", 0))
            if 1 <= r <= 4:
                rc[r - 1] += 1
                rsum[r - 1] += int(m.get("score", 25000))
        tot = sum(rc)
        existing["stats"]["total_matches"] = tot
        existing["stats"]["rank_counts"] = rc
        existing["stats"]["rank_avg_scores"] = [round(rsum[i] / rc[i]) if rc[i] > 0 else 0 for i in range(4)]
        existing["stats"]["avg_rank"] = round(sum((i + 1) * c for i, c in enumerate(rc)) / tot, 3) if tot > 0 else 0.0

    existing["last_synced_at"] = now_str
    save_accounts(accounts)
    return existing


def import_majsoul_client_sync(payload: dict[str, Any]) -> dict[str, Any]:
    """Ingest official Majsoul web client JSON (`fetchAccountInfo` + `fetchAccountStatisticInfo`) covering ALL rooms including Bronze & Silver."""
    account_id = int(payload.get("account_id") or payload.get("account", {}).get("account_id") or 0)
    nickname = str(payload.get("nickname") or payload.get("account", {}).get("nickname") or "").strip()
    if not nickname and account_id <= 0:
        raise ValueError("同步数据中缺少雀魂 account_id 或 nickname")

    acct_info = payload.get("account") or {}
    lvl_obj = payload.get("level") or acct_info.get("level") or {}
    lid = int(lvl_obj.get("id", 0) or 0)
    cur_pt = max(0, int(lvl_obj.get("score", 0) or 0))
    level_label = majsoul_level_label(lid) if lid else str(payload.get("level_label") or "雀魂网页同步")

    # Parse `detail_data` (AccountDetailStatisticV2) -> rank_statistic -> total_statistic
    detail = payload.get("detail_data") or payload.get("statistic", {}).get("detail_data") or {}
    rank_stat = detail.get("rank_statistic") or {}
    total_stat = rank_stat.get("total_statistic") or {}
    all_games = total_stat.get("all_games") or rank_stat.get("total_played_liqi") or {}
    round_stat = total_stat.get("round_statistic") or {}

    # Try extracting 1/2/3/4 placements from multiple known Majsoul protobuf JSON layouts
    rank_counts = [0, 0, 0, 0]
    total_matches = 0
    if isinstance(all_games, dict) and all_games.get("positions"):
        pos = all_games["positions"]
        for i in range(min(4, len(pos))):
            rank_counts[i] = int(pos[i] or 0)
        total_matches = sum(rank_counts)
    elif isinstance(total_stat.get("count"), int) and total_stat.get("count", 0) > 0:
        total_matches = int(total_stat["count"])
        pos = total_stat.get("positions") or total_stat.get("rank_counts") or []
        for i in range(min(4, len(pos))):
            rank_counts[i] = int(pos[i] or 0)

    # Fallback: sum `statistic_data` array for 4-player ranked (mahjong_category == 1, game_category == 2)
    stat_list = payload.get("statistic_data") or payload.get("statistic", {}).get("statistic_data") or []
    if sum(rank_counts) == 0 and isinstance(stat_list, list):
        for item in stat_list:
            cat = int(item.get("mahjong_category", 1) or 1)
            gcat = int(item.get("game_category", 2) or 2)
            if cat != 1 or gcat != 2:
                continue
            gdata = item.get("game_final_position") or item.get("positions") or []
            if len(gdata) >= 4:
                for i in range(4):
                    rank_counts[i] += int(gdata[i] or 0)
            st_inner = item.get("statistic") or {}
            if sum(rank_counts) == 0 and isinstance(st_inner, dict):
                # Majsoul statistic_data sometimes stores `count` + `final_position_counts`
                fpc = st_inner.get("final_position_counts") or []
                for i in range(min(4, len(fpc))):
                    rank_counts[i] += int(fpc[i] or 0)
        total_matches = sum(rank_counts)

    # Also accept direct pre-normalized fields if the bookmarklet computed them cleanly
    if sum(rank_counts) == 0 and isinstance(payload.get("rank_counts"), list) and len(payload["rank_counts"]) == 4:
        rank_counts = [int(x or 0) for x in payload["rank_counts"]]
        total_matches = sum(rank_counts)

    total_matches = max(total_matches, int(payload.get("total_matches", 0) or 0))
    rsum = sum(rank_counts)
    avg_rank = round(sum((i + 1) * c for i, c in enumerate(rank_counts)) / rsum, 3) if rsum > 0 else float(payload.get("avg_rank", 0) or 0)

    # Extract hand-level stats from `round_statistic` or top-level normalized keys
    def _num(obj: dict[str, Any], *keys: str, scale100: bool = False) -> float:
        for k in keys:
            if k in obj and obj[k] is not None:
                v = float(obj[k])
                if scale100 and 0 < v <= 1.0:
                    return round(v * 100.0, 2)
                return round(v, 2)
        return 0.0

    total_kyokus = int(round_stat.get("total_round_count") or round_stat.get("count") or payload.get("total_kyokus") or 0)
    win_rate = _num(round_stat, "agari_rate", "win_rate", scale100=True) or _num(payload, "win_rate", scale100=True)
    deal_in_rate = _num(round_stat, "houjuu_rate", "fangchong_rate", "deal_in_rate", scale100=True) or _num(payload, "deal_in_rate", scale100=True)
    riichi_rate = _num(round_stat, "riichi_rate", "lizhi_rate", scale100=True) or _num(payload, "riichi_rate", scale100=True)
    call_rate = _num(round_stat, "fulu_rate", "call_rate", scale100=True) or _num(payload, "call_rate", scale100=True)
    tsumo_share = _num(round_stat, "zimo_rate", "tsumo_rate", scale100=True) or _num(payload, "tsumo_share", scale100=True)
    draw_tenpai = _num(round_stat, "liuju_tingpai_rate", "draw_tenpai_rate", scale100=True) or _num(payload, "draw_tenpai_rate", scale100=True)
    riichi_win = _num(round_stat, "lizhi_hule_rate", "riichi_win_rate", scale100=True) or _num(payload, "riichi_win_rate", scale100=True)
    avg_win_pts = int(round(_num(round_stat, "avg_agari_score", "he_avg_score", "avg_win_points") or _num(payload, "avg_win_points")))
    avg_di_pts = int(round(_num(round_stat, "avg_houjuu_score", "fangchong_avg_score", "avg_deal_in_points") or _num(payload, "avg_deal_in_points")))
    avg_win_turn = _num(round_stat, "avg_agari_turn", "he_avg_xun", "avg_win_turn") or _num(payload, "avg_win_turn")
    bust_rate = _num(total_stat, "negative_rate", "bust_rate", scale100=True) or _num(payload, "bust_rate", scale100=True)

    # Compute from counts inside round_statistic if rates weren't direct
    if total_kyokus > 0:
        if win_rate == 0 and round_stat.get("agari_count"):
            win_rate = round(float(round_stat["agari_count"]) / total_kyokus * 100.0, 2)
        if deal_in_rate == 0 and round_stat.get("houjuu_count"):
            deal_in_rate = round(float(round_stat["houjuu_count"]) / total_kyokus * 100.0, 2)
        if riichi_rate == 0 and round_stat.get("riichi_count"):
            riichi_rate = round(float(round_stat["riichi_count"]) / total_kyokus * 100.0, 2)
        if call_rate == 0 and round_stat.get("fulu_count"):
            call_rate = round(float(round_stat["fulu_count"]) / total_kyokus * 100.0, 2)
    elif (win_rate > 0 or deal_in_rate > 0) and total_matches > 0:
        total_kyokus = total_matches * 9

    accounts = load_saved_accounts()
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    ext_key = str(account_id) if account_id > 0 else nickname
    acc_id = f"mscli_{ext_key}"
    existing = next((a for a in accounts if a.get("id") == acc_id), None)
    if existing is None:
        existing = {
            "id": acc_id,
            "platform": "majsoul",
            "source_type": "majsoul_client",
            "external_id": ext_key,
            "enabled": True,
        }
        accounts.append(existing)

    existing["nickname"] = nickname or f"UID-{ext_key}"
    existing["label"] = str(payload.get("label") or existing.get("label") or f"{existing['nickname']}(网页全房)").strip()
    existing["level_id"] = lid
    existing["level_label"] = f"{level_label} · 网页全房"
    existing["rank_id"] = MAJSOUL_LEVEL_ID_MAP.get(lid, "")
    existing["current_pt"] = cur_pt
    existing["last_synced_at"] = now_str
    existing["stats"] = {
        "total_matches": total_matches,
        "total_kyokus": total_kyokus,
        "has_hand_stats": total_kyokus > 0 and (win_rate > 0 or deal_in_rate > 0),
        "rank_counts": rank_counts,
        "rank_avg_scores": [0, 0, 0, 0],
        "avg_rank": avg_rank,
        "bust_rate": bust_rate,
        "wins": int(round(total_kyokus * win_rate / 100.0)),
        "deal_ins": int(round(total_kyokus * deal_in_rate / 100.0)),
        "riichi_kyokus": int(round(total_kyokus * riichi_rate / 100.0)),
        "call_kyokus": int(round(total_kyokus * call_rate / 100.0)),
        "draw_kyokus": int(round(total_kyokus * 0.13)),
        "win_rate": win_rate,
        "tsumo_share": tsumo_share,
        "deal_in_rate": deal_in_rate,
        "riichi_rate": riichi_rate,
        "call_rate": call_rate,
        "avg_win_points": avg_win_pts,
        "avg_deal_in_points": avg_di_pts,
        "avg_win_turn": avg_win_turn,
        "draw_tenpai_rate": draw_tenpai,
        "riichi_win_rate": riichi_win,
        "win_efficiency": int(round(win_rate / 100.0 * avg_win_pts)),
        "dealin_loss_ev": int(round(deal_in_rate / 100.0 * avg_di_pts)),
        "net_point_efficiency": int(round(win_rate / 100.0 * avg_win_pts - deal_in_rate / 100.0 * avg_di_pts)),
    }
    existing["recent_matches"] = payload.get("recent_matches") or existing.get("recent_matches") or []
    save_accounts(accounts)
    return existing


def add_or_update_manual_account(payload: dict[str, Any]) -> dict[str, Any]:
    """Add or edit a manual stats snapshot (ideal for Majsoul Bronze/Silver rooms or Tenhou alt accounts)."""
    accounts = load_saved_accounts()
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    acc_id = str(payload.get("id") or f"man_{uuid.uuid4().hex[:8]}")
    platform = payload.get("platform", "majsoul")
    if platform not in ("majsoul", "tenhou"):
        platform = "majsoul"

    existing = next((a for a in accounts if a.get("id") == acc_id), None)
    if existing is None:
        existing = {
            "id": acc_id,
            "platform": platform,
            "source_type": "manual",
            "external_id": acc_id,
            "enabled": True,
        }
        accounts.append(existing)

    r1 = max(0, int(payload.get("rank1", 0)))
    r2 = max(0, int(payload.get("rank2", 0)))
    r3 = max(0, int(payload.get("rank3", 0)))
    r4 = max(0, int(payload.get("rank4", 0)))
    total_matches = r1 + r2 + r3 + r4
    if total_matches == 0 and int(payload.get("total_matches", 0)) > 0:
        total_matches = int(payload["total_matches"])
    avg_rank = (
        round((r1 * 1 + r2 * 2 + r3 * 3 + r4 * 4) / total_matches, 3)
        if (r1 + r2 + r3 + r4) > 0
        else float(payload.get("avg_rank", 0) or 0)
    )

    total_kyokus = max(0, int(payload.get("total_kyokus", 0) or 0))
    win_rate = float(payload.get("win_rate", 0) or 0)
    deal_in_rate = float(payload.get("deal_in_rate", 0) or 0)
    has_hand = win_rate > 0 or deal_in_rate > 0
    if has_hand and total_kyokus == 0 and total_matches > 0:
        total_kyokus = total_matches * 9  # Reasonable Hanchan average (~9 kyokus/game)

    riichi_rate = float(payload.get("riichi_rate", 0) or 0)
    call_rate = float(payload.get("call_rate", 0) or 0)
    avg_win_pts = int(round(float(payload.get("avg_win_points", 0) or 0)))
    avg_dealin_pts = int(round(float(payload.get("avg_deal_in_points", 0) or 0)))
    draw_tenpai_rate = float(payload.get("draw_tenpai_rate", 0) or 0)
    riichi_win_rate = float(payload.get("riichi_win_rate", 0) or 0)

    wins_est = int(round(total_kyokus * win_rate / 100.0))
    di_est = int(round(total_kyokus * deal_in_rate / 100.0))
    riichi_est = int(round(total_kyokus * riichi_rate / 100.0))
    calls_est = int(round(total_kyokus * call_rate / 100.0))

    existing["platform"] = platform
    existing["nickname"] = str(payload.get("nickname") or "未命名账号").strip()
    existing["label"] = str(payload.get("label") or existing["nickname"]).strip()
    existing["level_label"] = str(payload.get("level_label") or ("银之间/手动" if platform == "majsoul" else "天凤/手动")).strip()
    existing["stats"] = {
        "total_matches": total_matches,
        "total_kyokus": total_kyokus,
        "has_hand_stats": has_hand and total_kyokus > 0,
        "rank_counts": [r1, r2, r3, r4],
        "rank_avg_scores": [0, 0, 0, 0],
        "avg_rank": avg_rank,
        "bust_rate": float(payload.get("bust_rate", 0) or 0),
        "wins": wins_est,
        "deal_ins": di_est,
        "riichi_kyokus": riichi_est,
        "call_kyokus": calls_est,
        "draw_kyokus": int(round(total_kyokus * 0.13)),
        "win_rate": win_rate,
        "deal_in_rate": deal_in_rate,
        "riichi_rate": riichi_rate,
        "call_rate": call_rate,
        "avg_win_points": avg_win_pts,
        "avg_deal_in_points": avg_dealin_pts,
        "draw_tenpai_rate": draw_tenpai_rate,
        "riichi_win_rate": riichi_win_rate,
        "win_efficiency": int(round(win_rate / 100.0 * avg_win_pts)),
        "dealin_loss_ev": int(round(deal_in_rate / 100.0 * avg_dealin_pts)),
        "net_point_efficiency": int(round(win_rate / 100.0 * avg_win_pts - deal_in_rate / 100.0 * avg_dealin_pts)),
    }
    existing["recent_matches"] = []
    existing["last_synced_at"] = now_str
    save_accounts(accounts)
    return existing


async def sync_existing_account(account_id: str) -> dict[str, Any]:
    accounts = load_saved_accounts()
    acc = next((a for a in accounts if a.get("id") == account_id), None)
    if acc is None:
        raise KeyError("未找到该绑定账号")
    stype = acc.get("source_type")
    if stype == "amae_koromo":
        return await add_or_sync_majsoul_account(
            int(acc["external_id"]),
            nickname=acc.get("nickname", ""),
            label=acc.get("label", ""),
            modes=acc.get("modes", AMAE_DEFAULT_MODES),
        )
    if stype == "nodocchi":
        return await add_or_sync_tenhou_account(
            str(acc["external_id"]),
            label=acc.get("label", ""),
            min_level=int(acc.get("min_level", 0)),
            play_length=int(acc.get("play_length", 0)),
        )
    return acc


async def sync_all_external_accounts() -> dict[str, Any]:
    accounts = load_saved_accounts()
    updated: list[str] = []
    errors: list[dict[str, str]] = []
    for acc in accounts:
        stype = acc.get("source_type")
        if stype not in ("amae_koromo", "nodocchi"):
            continue
        try:
            await sync_existing_account(acc["id"])
            updated.append(acc.get("label") or acc.get("nickname") or acc["id"])
            await asyncio.sleep(0.8)
        except Exception as e:
            errors.append({"id": acc["id"], "label": acc.get("label", acc["id"]), "error": str(e)})
    return {"updated": updated, "errors": errors, "accounts": load_saved_accounts()}


def update_account_meta(account_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    accounts = load_saved_accounts()
    acc = next((a for a in accounts if a.get("id") == account_id), None)
    if acc is None:
        raise KeyError("未找到该绑定账号")
    if "enabled" in patch:
        acc["enabled"] = bool(patch["enabled"])
    if "label" in patch and str(patch["label"]).strip():
        acc["label"] = str(patch["label"]).strip()
    if "manual_hand_overlay" in patch and isinstance(patch["manual_hand_overlay"], dict):
        apply_manual_hand_overlay(acc, patch["manual_hand_overlay"])
    save_accounts(accounts)
    return acc


def delete_saved_account(account_id: str) -> bool:
    accounts = load_saved_accounts()
    new_list = [a for a in accounts if a.get("id") != account_id]
    if len(new_list) == len(accounts):
        return False
    save_accounts(new_list)
    return True
