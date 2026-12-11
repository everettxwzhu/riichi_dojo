from __future__ import annotations

import json
from datetime import datetime
from typing import Any, Optional

from backend.external_sync import load_career_goal, load_saved_accounts
from backend.game_manager import REPLAYS_DIR
from backend.rank_goals import evaluate_goal_progress, get_rank_catalogs


def _pct(num: float, den: float, digits: int = 1) -> float:
    return round((num / den) * 100.0, digits) if den > 0 else 0.0


def _parse_ts(created_at: str, fallback: float = 0.0) -> int:
    if not created_at:
        return int(fallback)
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return int(datetime.strptime(created_at[:19], fmt).timestamp())
        except Exception:
            continue
    return int(fallback)


def compute_local_replay_stats() -> dict[str, Any]:
    """Deeply parse all saved local human replays in `data/replays/` into pro-grade Riichi metrics."""
    REPLAYS_DIR.mkdir(parents=True, exist_ok=True)
    files = sorted(REPLAYS_DIR.glob("*.json"), key=lambda x: x.stat().st_mtime, reverse=True)

    total_matches = 0
    hanchan_matches = 0
    east_matches = 0
    total_kyokus = 0
    rank_counts = [0, 0, 0, 0]
    rank_score_sums = [0, 0, 0, 0]
    bust_count = 0

    wins = 0
    tsumo_wins = 0
    dama_wins = 0
    mangan_plus_wins = 0
    oya_kyokus = 0
    oya_wins = 0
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

    recent_matches: list[dict[str, Any]] = []

    for p in files:
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue

        human_seat = int(data.get("human_seat", 0))
        if human_seat < 0 or human_seat > 3:
            continue

        events: list[dict[str, Any]] = data.get("events") or []
        if not events:
            continue

        total_matches += 1
        mode = str(data.get("mode", "4p-red-half"))
        if mode == "4p-red-half":
            hanchan_matches += 1
        elif mode == "4p-red-east":
            east_matches += 1

        ranks = data.get("ranks") or [1, 2, 3, 4]
        scores = data.get("final_scores") or [25000, 25000, 25000, 25000]
        my_rank = int(ranks[human_seat]) if human_seat < len(ranks) else 1
        my_score = int(scores[human_seat]) if human_seat < len(scores) else 25000
        if 1 <= my_rank <= 4:
            rank_counts[my_rank - 1] += 1
            rank_score_sums[my_rank - 1] += my_score
        if my_score < 0:
            bust_count += 1

        if len(recent_matches) < 25:
            created_str = str(data.get("created_at", ""))
            recent_matches.append({
                "source": "local",
                "account_label": "本地雀道",
                "replay_id": data.get("replay_id", p.stem),
                "match_id": data.get("replay_id", p.stem),
                "timestamp": _parse_ts(created_str, p.stat().st_mtime),
                "created_at": created_str,
                "mode": mode,
                "room_label": "半庄战" if mode == "4p-red-half" else ("一局战" if mode == "4p-red-single" else "东风战"),
                "rank": my_rank,
                "score": my_score,
                "kyoku_count": int(data.get("kyoku_count", 0)),
            })

        in_kyoku = False
        k_oya = 0
        k_riichi = False
        k_called = False
        k_won = False
        k_dealt_in = False
        k_delta = 0
        k_my_discards = 0
        k_other_riichi: set[int] = set()
        k_other_called: set[int] = set()

        def flush_kyoku() -> None:
            nonlocal total_kyokus, oya_kyokus, oya_wins, riichi_kyokus, riichi_wins, riichi_deal_ins
            nonlocal riichi_delta_sum, call_kyokus, call_wins, call_deal_ins, total_kyoku_delta
            if not in_kyoku:
                return
            total_kyokus += 1
            total_kyoku_delta += k_delta
            if k_oya == human_seat:
                oya_kyokus += 1
                if k_won:
                    oya_wins += 1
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
                flush_kyoku()
                in_kyoku = True
                k_oya = int(ev.get("oya", 0))
                k_riichi = False
                k_called = False
                k_won = False
                k_dealt_in = False
                k_delta = 0
                k_my_discards = 0
                k_other_riichi = set()
                k_other_called = set()
            elif t == "dahai":
                if int(ev.get("actor", -1)) == human_seat:
                    k_my_discards += 1
            elif t == "reach_accepted":
                actor = int(ev.get("actor", -1))
                if actor == human_seat:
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
                if actor == human_seat:
                    k_called = True
                elif actor >= 0:
                    k_other_called.add(actor)
            elif t == "hora":
                actor = int(ev.get("actor", -1))
                target = int(ev.get("target", actor))
                deltas = ev.get("deltas") or [0, 0, 0, 0]
                my_d = int(deltas[human_seat]) if human_seat < len(deltas) else 0
                k_delta += my_d
                if actor == human_seat:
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
                elif target == human_seat and target != actor and not k_dealt_in:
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
                elif target == actor and actor != human_seat:
                    # Someone else tsumo'd; check if we got hit for mangan+ (oya >=4000 or ko >=4000 loss)
                    if my_d <= -4000:
                        be_tsumo_mangan += 1
            elif t == "ryukyoku":
                deltas = ev.get("deltas") or [0, 0, 0, 0]
                my_d = int(deltas[human_seat]) if human_seat < len(deltas) else 0
                k_delta += my_d
                if ev.get("reason", "exhaustive_draw") == "exhaustive_draw":
                    draw_kyokus += 1
                    if my_d > 0:
                        draw_tenpai += 1
            elif t == "end_kyoku":
                flush_kyoku()
                in_kyoku = False

        flush_kyoku()

    avg_rank = round(sum((i + 1) * c for i, c in enumerate(rank_counts)) / total_matches, 3) if total_matches > 0 else 0.0
    rank_avg_scores = [round(rank_score_sums[i] / rank_counts[i]) if rank_counts[i] > 0 else 0 for i in range(4)]

    win_rate = _pct(wins, total_kyokus, 2)
    deal_in_rate = _pct(deal_ins, total_kyokus, 2)
    avg_win_pts = round(total_win_points / wins) if wins > 0 else 0
    avg_dealin_pts = round(total_deal_in_loss / deal_ins) if deal_ins > 0 else 0
    win_eff = round((win_rate / 100.0) * avg_win_pts)
    di_loss = round((deal_in_rate / 100.0) * avg_dealin_pts)

    return {
        "id": "local",
        "platform": "local",
        "source_type": "local",
        "label": "本地雀道",
        "nickname": "本地对局",
        "level_label": f"{total_matches} 战",
        "enabled": True,
        "last_synced_at": "实时本地统计",
        "stats": {
            "total_matches": total_matches,
            "hanchan_matches": hanchan_matches,
            "east_matches": east_matches,
            "total_kyokus": total_kyokus,
            "has_hand_stats": total_kyokus > 0,
            "rank_counts": rank_counts,
            "rank_avg_scores": rank_avg_scores,
            "avg_rank": avg_rank,
            "bust_rate": _pct(bust_count, total_matches, 2),
            "wins": wins,
            "deal_ins": deal_ins,
            "riichi_kyokus": riichi_kyokus,
            "call_kyokus": call_kyokus,
            "draw_kyokus": draw_kyokus,
            "win_rate": win_rate,
            "tsumo_share": _pct(tsumo_wins, wins, 2),
            "dama_win_share": _pct(dama_wins, wins, 2),
            "mangan_plus_rate": _pct(mangan_plus_wins, wins, 2),
            "oya_win_rate": _pct(oya_wins, oya_kyokus, 2),
            "deal_in_rate": deal_in_rate,
            "riichi_rate": _pct(riichi_kyokus, total_kyokus, 2),
            "call_rate": _pct(call_kyokus, total_kyokus, 2),
            "avg_win_points": avg_win_pts,
            "avg_deal_in_points": avg_dealin_pts,
            "win_efficiency": win_eff,
            "dealin_loss_ev": di_loss,
            "net_point_efficiency": win_eff - di_loss,
            "avg_kyoku_delta": round(total_kyoku_delta / total_kyokus) if total_kyokus > 0 else 0,
            "avg_win_turn": round(win_turn_sum / wins, 2) if wins > 0 else 0.0,
            "avg_riichi_turn": round(riichi_turn_sum / riichi_kyokus, 2) if riichi_kyokus > 0 else 0.0,
            "draw_rate": _pct(draw_kyokus, total_kyokus, 2),
            "draw_tenpai_rate": _pct(draw_tenpai, draw_kyokus, 2),
            "riichi_win_rate": _pct(riichi_wins, riichi_kyokus, 2),
            "riichi_deal_in_rate": _pct(riichi_deal_ins, riichi_kyokus, 2),
            "riichi_net_ev": round(riichi_delta_sum / riichi_kyokus) if riichi_kyokus > 0 else 0,
            "first_riichi_rate": _pct(first_riichi_cnt, riichi_kyokus, 2),
            "chase_riichi_rate": _pct(chase_riichi_cnt, riichi_kyokus, 2),
            "call_win_rate": _pct(call_wins, call_kyokus, 2),
            "call_deal_in_rate": _pct(call_deal_ins, call_kyokus, 2),
            "deal_in_while_riichi_rate": _pct(deal_in_while_riichi, deal_ins, 2),
            "deal_in_while_open_rate": _pct(deal_in_while_open, deal_ins, 2),
            "deal_in_to_riichi_share": _pct(deal_in_to_riichi, deal_ins, 2),
            "deal_in_to_call_share": _pct(deal_in_to_call, deal_ins, 2),
            "be_tsumo_mangan_rate": _pct(be_tsumo_mangan, total_kyokus, 2),
        },
        "recent_matches": recent_matches,
    }


def _effective_account_stats(acc: dict[str, Any]) -> dict[str, Any]:
    """Merge optional manual hand-level overlay onto an account (useful for Tenhou Nodocchi accounts)."""
    st = dict(acc.get("stats") or {})
    overlay = acc.get("manual_hand_overlay") or {}
    if overlay and not st.get("has_hand_stats"):
        tk = int(overlay.get("total_kyokus") or 0)
        if tk <= 0:
            tk = int(st.get("total_matches", 0)) * 9
        wr = float(overlay.get("win_rate", 0) or 0)
        dr = float(overlay.get("deal_in_rate", 0) or 0)
        if tk > 0 and (wr > 0 or dr > 0):
            st["total_kyokus"] = tk
            st["has_hand_stats"] = True
            for k in ("win_rate", "deal_in_rate", "riichi_rate", "call_rate", "riichi_win_rate", "draw_tenpai_rate", "tsumo_share"):
                if k in overlay:
                    st[k] = float(overlay[k])
            for k in ("avg_win_points", "avg_deal_in_points"):
                if k in overlay:
                    st[k] = int(round(float(overlay[k])))
            st["wins"] = int(round(tk * float(st.get("win_rate", 0)) / 100.0))
            st["deal_ins"] = int(round(tk * float(st.get("deal_in_rate", 0)) / 100.0))
            st["riichi_kyokus"] = int(round(tk * float(st.get("riichi_rate", 0)) / 100.0))
            st["call_kyokus"] = int(round(tk * float(st.get("call_rate", 0)) / 100.0))
            st["draw_kyokus"] = int(round(tk * 0.13))
            awp = int(st.get("avg_win_points", 0))
            adp = int(st.get("avg_deal_in_points", 0))
            st["win_efficiency"] = int(round(float(st.get("win_rate", 0)) / 100.0 * awp))
            st["dealin_loss_ev"] = int(round(float(st.get("deal_in_rate", 0)) / 100.0 * adp))
            st["net_point_efficiency"] = st["win_efficiency"] - st["dealin_loss_ev"]
    return st


def _weighted_avg(pairs: list[tuple[float, float]], digits: int = 1) -> float:
    w_sum = sum(w for _, w in pairs if w > 0)
    if w_sum <= 0:
        return 0.0
    val = sum(v * w for v, w in pairs if w > 0) / w_sum
    return round(val, digits)


def _classify_playstyle(merged: dict[str, Any]) -> dict[str, Any]:
    """Generate a concise Riichi playstyle archetype & descriptive tags."""
    if merged["total_kyokus"] < 12:
        return {
            "archetype": "待定型（样本积累中）",
            "tags": ["继续积累有效局数或绑定雀魂/天凤账号"],
            "summary": "当前局内攻防样本不足 12 局，先多打几场半庄或绑定雀魂牌谱屋/天凤账号，即可解锁完整风格画像。",
        }

    wr = merged["win_rate"]
    dr = merged["deal_in_rate"]
    rr = merged["riichi_rate"]
    cr = merged["call_rate"]
    awp = merged["avg_win_points"]
    diff = merged["win_minus_dealin"]

    tags: list[str] = []
    if diff >= 10.0:
        tags.append("高和铳差强手")
    elif diff < 5.0:
        tags.append("和铳差待提升")
    if dr <= 12.2:
        tags.append("铁壁防守")
    elif dr >= 15.0:
        tags.append("放铳偏高")
    if wr >= 23.0:
        tags.append("高效和牌")
    if cr >= 36.0:
        tags.append("副露速攻流")
    elif cr <= 22.0:
        tags.append("门前重炮流")
    if rr >= 21.0:
        tags.append("积极先制立直")
    if awp >= 6700:
        tags.append("高打点输出")
    elif 0 < awp <= 5600:
        tags.append("轻打点速和")

    if dr >= 15.2 and wr >= 22.5:
        archetype = "狂攻对日型"
        summary = "进攻火力充足但放铳率偏高，适当加强对先制立直的弃和纪律即可大幅拉升顺位。"
    elif dr >= 15.2:
        archetype = "放铳警戒型"
        summary = "当前最影响升段的是放铳失血，建议优先练习立直应对、安全牌留存与南场避四。"
    elif dr <= 12.2 and wr >= 22.5:
        archetype = "六边形凤凰型"
        summary = "攻守兼具、和铳差优异，已具备冲击高段位的核心素质，继续精雕微差押引即可。"
    elif dr <= 12.2:
        archetype = "铁壁避四型"
        summary = "防守极稳、吃四风险低；可适当提升牌效与机会手进攻频率，放大一位率。"
    elif cr >= 36.0:
        archetype = "鸣牌速攻型"
        summary = "节奏明快、善于通过副露抢先听牌，注意保留安牌防范副露后被立直反杀。"
    elif cr <= 23.0 and rr >= 19.5:
        archetype = "门前立直重炮型"
        summary = "依靠高质量立直与打点压制对手，遇到役牌/断幺速攻好机会也可灵活提速。"
    else:
        archetype = "均衡实战型"
        summary = "攻守节奏比较平衡，结合下方的目标段位差距清单逐项拔高短板即可稳步升段。"

    return {"archetype": archetype, "tags": tags[:5], "summary": summary}


def compute_career_stats(
    scope: str = "all",  # "all" | "majsoul" | "tenhou" | "local"
    include_local: bool = True,
    account_ids: Optional[list[str]] = None,
) -> dict[str, Any]:
    """Compute deep career analytics across Local + multiple Majsoul & Tenhou accounts, plus rank goal evaluation."""
    local_entry = compute_local_replay_stats()
    saved_accounts = load_saved_accounts()

    # Build full breakdown for UI account management & side-by-side comparison
    all_entries: list[dict[str, Any]] = [local_entry] + saved_accounts
    selected_entries: list[dict[str, Any]] = []
    id_filter = set(account_ids) if account_ids else None

    for entry in all_entries:
        eid = str(entry.get("id", ""))
        plat = str(entry.get("platform", ""))
        if id_filter is not None:
            if eid in id_filter:
                selected_entries.append(entry)
            continue
        if plat == "local":
            if include_local and scope in ("all", "local"):
                selected_entries.append(entry)
        else:
            if not entry.get("enabled", True):
                continue
            if scope == "all" or scope == plat:
                selected_entries.append(entry)

    # Aggregate match-level & hand-level metrics using exact sample-size weights
    total_matches = 0
    hanchan_matches = 0
    east_matches = 0
    rank_counts = [0, 0, 0, 0]
    rank_score_weighted: list[list[tuple[float, float]]] = [[], [], [], []]
    bust_pairs: list[tuple[float, float]] = []

    total_kyokus = 0
    wins_total = 0
    deal_ins_total = 0
    riichi_total = 0
    call_total = 0
    draw_total = 0

    # Weighted accumulators for hand-level percentages/averages
    k_acc: dict[str, list[tuple[float, float]]] = {
        "win_rate": [],
        "deal_in_rate": [],
        "riichi_rate": [],
        "call_rate": [],
        "draw_rate": [],
        "be_tsumo_mangan_rate": [],
        "avg_kyoku_delta": [],
    }
    win_acc: dict[str, list[tuple[float, float]]] = {
        "tsumo_share": [],
        "dama_win_share": [],
        "mangan_plus_rate": [],
        "avg_win_points": [],
        "avg_win_turn": [],
    }
    di_acc: dict[str, list[tuple[float, float]]] = {
        "avg_deal_in_points": [],
        "deal_in_while_riichi_rate": [],
        "deal_in_while_open_rate": [],
        "deal_in_to_riichi_share": [],
        "deal_in_to_call_share": [],
    }
    riichi_acc: dict[str, list[tuple[float, float]]] = {
        "riichi_win_rate": [],
        "riichi_deal_in_rate": [],
        "riichi_net_ev": [],
        "first_riichi_rate": [],
        "chase_riichi_rate": [],
        "avg_riichi_turn": [],
        "riichi_good_shape_rate": [],
        "ippatsu_rate": [],
        "uradora_rate": [],
    }
    call_acc: dict[str, list[tuple[float, float]]] = {
        "call_win_rate": [],
        "call_deal_in_rate": [],
    }
    draw_acc: dict[str, list[tuple[float, float]]] = {
        "draw_tenpai_rate": [],
    }

    merged_recent: list[dict[str, Any]] = []
    active_sources_labels: list[str] = []

    for entry in selected_entries:
        st = _effective_account_stats(entry)
        m_cnt = int(st.get("total_matches", 0))
        if m_cnt > 0 or int(st.get("total_kyokus", 0)) > 0:
            active_sources_labels.append(str(entry.get("label") or entry.get("nickname") or entry.get("id")))
        total_matches += m_cnt
        hanchan_matches += int(st.get("hanchan_matches", 0))
        east_matches += int(st.get("east_matches", 0))

        rc = st.get("rank_counts") or [0, 0, 0, 0]
        ras = st.get("rank_avg_scores") or [0, 0, 0, 0]
        for i in range(4):
            ci = int(rc[i]) if i < len(rc) else 0
            rank_counts[i] += ci
            if ci > 0 and i < len(ras) and int(ras[i]) != 0:
                rank_score_weighted[i].append((float(ras[i]), float(ci)))

        if m_cnt > 0 and st.get("bust_rate") is not None and entry.get("source_type") != "nodocchi":
            bust_pairs.append((float(st["bust_rate"]), float(m_cnt)))

        if st.get("has_hand_stats") and int(st.get("total_kyokus", 0)) > 0:
            tk = int(st["total_kyokus"])
            total_kyokus += tk
            w_cnt = max(1, int(st.get("wins", round(tk * float(st.get("win_rate", 0)) / 100.0))))
            di_cnt = max(1, int(st.get("deal_ins", round(tk * float(st.get("deal_in_rate", 0)) / 100.0))))
            r_cnt = max(1, int(st.get("riichi_kyokus", round(tk * float(st.get("riichi_rate", 0)) / 100.0))))
            c_cnt = max(1, int(st.get("call_kyokus", round(tk * float(st.get("call_rate", 0)) / 100.0))))
            dr_cnt = max(1, int(st.get("draw_kyokus", round(tk * max(0.08, float(st.get("draw_rate", 13.0)) / 100.0)))))

            wins_total += int(st.get("wins", round(tk * float(st.get("win_rate", 0)) / 100.0)))
            deal_ins_total += int(st.get("deal_ins", round(tk * float(st.get("deal_in_rate", 0)) / 100.0)))
            riichi_total += int(st.get("riichi_kyokus", round(tk * float(st.get("riichi_rate", 0)) / 100.0)))
            call_total += int(st.get("call_kyokus", round(tk * float(st.get("call_rate", 0)) / 100.0)))
            draw_total += int(st.get("draw_kyokus", round(tk * float(st.get("draw_rate", 0)) / 100.0)))

            for key in k_acc:
                if key in st and st[key] is not None and (key in ("win_rate", "deal_in_rate", "riichi_rate", "call_rate") or float(st[key]) != 0.0):
                    k_acc[key].append((float(st[key]), float(tk)))
            for key in win_acc:
                if key in st and st[key] is not None and float(st[key]) > 0:
                    win_acc[key].append((float(st[key]), float(w_cnt)))
            for key in di_acc:
                if key in st and st[key] is not None and float(st[key]) > 0:
                    di_acc[key].append((float(st[key]), float(di_cnt)))
            for key in riichi_acc:
                if key in st and st[key] is not None and (float(st[key]) != 0.0):
                    riichi_acc[key].append((float(st[key]), float(r_cnt)))
            for key in call_acc:
                if key in st and st[key] is not None and float(st[key]) > 0:
                    call_acc[key].append((float(st[key]), float(c_cnt)))
            for key in draw_acc:
                if key in st and st[key] is not None and float(st[key]) > 0:
                    draw_acc[key].append((float(st[key]), float(dr_cnt)))

        for rm in entry.get("recent_matches") or []:
            merged_recent.append({**rm, "account_id": entry.get("id", "")})

    # Compute final merged stats
    rank_sum = sum(rank_counts)
    match_den = rank_sum if rank_sum > 0 else total_matches
    avg_rank = round(sum((i + 1) * c for i, c in enumerate(rank_counts)) / rank_sum, 2) if rank_sum > 0 else 0.0
    rank_rates = [_pct(c, rank_sum, 1) for c in rank_counts]
    rank_avg_scores = [int(round(_weighted_avg(rank_score_weighted[i], 0))) for i in range(4)]

    win_rate = _weighted_avg(k_acc["win_rate"], 1)
    deal_in_rate = _weighted_avg(k_acc["deal_in_rate"], 1)
    win_minus_dealin = round(win_rate - deal_in_rate, 1) if total_kyokus > 0 else 0.0
    riichi_rate = _weighted_avg(k_acc["riichi_rate"], 1)
    call_rate = _weighted_avg(k_acc["call_rate"], 1)
    avg_win_pts = int(round(_weighted_avg(win_acc["avg_win_points"], 0)))
    avg_dealin_pts = int(round(_weighted_avg(di_acc["avg_deal_in_points"], 0)))
    win_eff = int(round((win_rate / 100.0) * avg_win_pts)) if avg_win_pts > 0 else 0
    di_loss = int(round((deal_in_rate / 100.0) * avg_dealin_pts)) if avg_dealin_pts > 0 else 0
    net_eff = win_eff - di_loss

    merged_recent.sort(key=lambda x: int(x.get("timestamp", 0)), reverse=True)
    recent_top = merged_recent[:30]
    rank_trend = [
        {
            "rank": int(m.get("rank", 2)),
            "score": int(m.get("score", 25000)),
            "label": m.get("account_label", ""),
            "source": m.get("source", "local"),
            "room": m.get("room_label", ""),
            "time": m.get("created_at", ""),
        }
        for m in reversed(recent_top[:20])
    ]

    merged: dict[str, Any] = {
        "scope": scope,
        "include_local": include_local,
        "active_sources": active_sources_labels,
        "total_matches": match_den,
        "hanchan_matches": hanchan_matches,
        "east_matches": east_matches,
        "total_kyokus": total_kyokus,
        "rank_counts": rank_counts,
        "rank_rates": rank_rates,
        "rank_avg_scores": rank_avg_scores,
        "avg_rank": avg_rank,
        "top_rate": rank_rates[0],
        "top2_rate": round(rank_rates[0] + rank_rates[1], 1) if rank_sum > 0 else 0.0,
        "last_rate": rank_rates[3],
        "last_avoid_rate": round(100.0 - rank_rates[3], 1) if rank_sum > 0 else 0.0,
        "bust_rate": _weighted_avg(bust_pairs, 1),
        # Hand-level combat metrics
        "win_rate": win_rate,
        "deal_in_rate": deal_in_rate,
        "win_minus_dealin": win_minus_dealin,
        "tsumo_share": _weighted_avg(win_acc["tsumo_share"], 1),
        "dama_win_share": _weighted_avg(win_acc["dama_win_share"], 1),
        "mangan_plus_rate": _weighted_avg(win_acc["mangan_plus_rate"], 1),
        "avg_win_points": avg_win_pts,
        "avg_deal_in_points": avg_dealin_pts,
        "win_efficiency": win_eff,
        "dealin_loss_ev": di_loss,
        "net_point_efficiency": net_eff,
        "avg_kyoku_delta": int(round(_weighted_avg(k_acc["avg_kyoku_delta"], 0))),
        "avg_win_turn": _weighted_avg(win_acc["avg_win_turn"], 2),
        # Riichi quality
        "riichi_rate": riichi_rate,
        "riichi_win_rate": _weighted_avg(riichi_acc["riichi_win_rate"], 1),
        "riichi_deal_in_rate": _weighted_avg(riichi_acc["riichi_deal_in_rate"], 1),
        "riichi_net_ev": int(round(_weighted_avg(riichi_acc["riichi_net_ev"], 0))),
        "first_riichi_rate": _weighted_avg(riichi_acc["first_riichi_rate"], 1),
        "chase_riichi_rate": _weighted_avg(riichi_acc["chase_riichi_rate"], 1),
        "avg_riichi_turn": _weighted_avg(riichi_acc["avg_riichi_turn"], 2),
        "riichi_good_shape_rate": _weighted_avg(riichi_acc["riichi_good_shape_rate"], 1),
        "ippatsu_rate": _weighted_avg(riichi_acc["ippatsu_rate"], 1),
        "uradora_rate": _weighted_avg(riichi_acc["uradora_rate"], 1),
        # Calling & draw & defense detail
        "call_rate": call_rate,
        "call_win_rate": _weighted_avg(call_acc["call_win_rate"], 1),
        "call_deal_in_rate": _weighted_avg(call_acc["call_deal_in_rate"], 1),
        "draw_rate": _weighted_avg(k_acc["draw_rate"], 1),
        "draw_tenpai_rate": _weighted_avg(draw_acc["draw_tenpai_rate"], 1),
        "deal_in_while_riichi_rate": _weighted_avg(di_acc["deal_in_while_riichi_rate"], 1),
        "deal_in_while_open_rate": _weighted_avg(di_acc["deal_in_while_open_rate"], 1),
        "deal_in_to_riichi_share": _weighted_avg(di_acc["deal_in_to_riichi_share"], 1),
        "deal_in_to_call_share": _weighted_avg(di_acc["deal_in_to_call_share"], 1),
        "be_tsumo_mangan_rate": _weighted_avg(k_acc["be_tsumo_mangan_rate"], 1),
    }

    # Build per-account summary table
    account_breakdown: list[dict[str, Any]] = []
    for entry in all_entries:
        st = _effective_account_stats(entry)
        rc = st.get("rank_counts") or [0, 0, 0, 0]
        rsum = sum(int(x) for x in rc)
        account_breakdown.append({
            "id": entry.get("id", ""),
            "platform": entry.get("platform", "local"),
            "source_type": entry.get("source_type", "local"),
            "label": entry.get("label") or entry.get("nickname") or "",
            "nickname": entry.get("nickname") or "",
            "external_id": entry.get("external_id") or "",
            "level_label": entry.get("level_label") or "",
            "profile_url": entry.get("profile_url") or "",
            "parsed_mjlog_count": int(entry.get("parsed_mjlog_count") or 0),
            "current_pt": entry.get("current_pt"),
            "rate_4p": entry.get("rate_4p"),
            "enabled": bool(entry.get("enabled", True)),
            "last_synced_at": entry.get("last_synced_at", ""),
            "total_matches": int(st.get("total_matches", rsum)),
            "total_kyokus": int(st.get("total_kyokus", 0)),
            "has_hand_stats": bool(st.get("has_hand_stats", False)),
            "avg_rank": round(float(st.get("avg_rank", 0) or 0), 2),
            "top_rate": _pct(rc[0], rsum, 1) if rsum > 0 else 0.0,
            "last_avoid_rate": round(100.0 - _pct(rc[3], rsum, 1), 1) if rsum > 0 else 0.0,
            "win_rate": round(float(st.get("win_rate", 0) or 0), 1) if st.get("has_hand_stats") else None,
            "deal_in_rate": round(float(st.get("deal_in_rate", 0) or 0), 1) if st.get("has_hand_stats") else None,
            "riichi_rate": round(float(st.get("riichi_rate", 0) or 0), 1) if st.get("has_hand_stats") else None,
            "call_rate": round(float(st.get("call_rate", 0) or 0), 1) if st.get("has_hand_stats") else None,
            "room_counts": entry.get("room_counts"),
            "played_modes": entry.get("played_modes"),
            "manual_hand_overlay": entry.get("manual_hand_overlay"),
        })

    # Style diagnosis & goal evaluation
    playstyle = _classify_playstyle(merged)
    saved_goal = load_career_goal()
    goal_report = evaluate_goal_progress(merged, saved_goal)

    # Legacy concise advice array (backward-compatible + enriched)
    advice_list = [p["detail"] for p in goal_report["action_plan"]]

    merged.update({
        "playstyle": playstyle,
        "advice": advice_list,
        "goal": saved_goal,
        "goal_report": goal_report,
        "rank_catalogs": get_rank_catalogs(),
        "accounts": account_breakdown,
        "recent_matches": recent_top,
        "rank_trend": rank_trend,
    })
    return merged
