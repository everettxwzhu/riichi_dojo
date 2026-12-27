from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Any

from backend.game_manager import REPLAYS_DIR
from backend.rank_goals import evaluate_goal_progress, get_rank_catalogs

PROJECT_ROOT = Path(__file__).resolve().parents[1]
CAREER_GOAL_PATH = PROJECT_ROOT / "data" / "career_goal.json"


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


def load_career_goal() -> dict[str, Any]:
    default = {
        "platform": "majsoul",
        "current_rank_id": "ms_adept_3",
        "target_rank_id": "ms_expert_1",
        "current_pt": 500,
    }
    if not CAREER_GOAL_PATH.exists():
        return default
    try:
        data = json.loads(CAREER_GOAL_PATH.read_text(encoding="utf-8"))
        if isinstance(data, dict) and data.get("platform") in ("tenhou", "majsoul"):
            return {**default, **data}
    except Exception:
        pass
    return default


def save_career_goal(goal: dict[str, Any]) -> dict[str, Any]:
    CAREER_GOAL_PATH.parent.mkdir(parents=True, exist_ok=True)
    clean = {
        "platform": goal.get("platform", "majsoul") if goal.get("platform") in ("tenhou", "majsoul") else "majsoul",
        "current_rank_id": str(goal.get("current_rank_id", "ms_adept_3")),
        "target_rank_id": str(goal.get("target_rank_id", "ms_expert_1")),
        "current_pt": max(0, int(goal.get("current_pt", 0) or 0)),
    }
    tmp = CAREER_GOAL_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(clean, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(CAREER_GOAL_PATH)
    return clean


def compute_local_replay_stats() -> dict[str, Any]:
    """Parse all saved local human replays in `data/replays/` into Riichi career metrics."""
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

        if len(recent_matches) < 30:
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

    rank_sum = sum(rank_counts)
    avg_rank = round(sum((i + 1) * c for i, c in enumerate(rank_counts)) / rank_sum, 2) if rank_sum > 0 else 0.0
    rank_rates = [_pct(c, rank_sum, 1) for c in rank_counts]
    rank_avg_scores = [round(rank_score_sums[i] / rank_counts[i]) if rank_counts[i] > 0 else 0 for i in range(4)]

    win_rate = _pct(wins, total_kyokus, 1)
    deal_in_rate = _pct(deal_ins, total_kyokus, 1)
    win_minus_dealin = round(win_rate - deal_in_rate, 1) if total_kyokus > 0 else 0.0
    avg_win_pts = round(total_win_points / wins) if wins > 0 else 0
    avg_dealin_pts = round(total_deal_in_loss / deal_ins) if deal_ins > 0 else 0
    win_eff = round((win_rate / 100.0) * avg_win_pts) if avg_win_pts > 0 else 0
    di_loss = round((deal_in_rate / 100.0) * avg_dealin_pts) if avg_dealin_pts > 0 else 0

    recent_matches.sort(key=lambda x: int(x.get("timestamp", 0)), reverse=True)
    rank_trend = [
        {
            "rank": int(m.get("rank", 2)),
            "score": int(m.get("score", 25000)),
            "label": "本地雀道",
            "source": "local",
            "room": m.get("room_label", ""),
            "time": m.get("created_at", ""),
        }
        for m in reversed(recent_matches[:20])
    ]

    return {
        "total_matches": total_matches,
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
        "bust_rate": _pct(bust_count, total_matches, 1),
        "win_rate": win_rate,
        "deal_in_rate": deal_in_rate,
        "win_minus_dealin": win_minus_dealin,
        "tsumo_share": _pct(tsumo_wins, wins, 1),
        "dama_win_share": _pct(dama_wins, wins, 1),
        "mangan_plus_rate": _pct(mangan_plus_wins, wins, 1),
        "oya_win_rate": _pct(oya_wins, oya_kyokus, 1),
        "avg_win_points": avg_win_pts,
        "avg_deal_in_points": avg_dealin_pts,
        "win_efficiency": win_eff,
        "dealin_loss_ev": di_loss,
        "net_point_efficiency": win_eff - di_loss,
        "avg_kyoku_delta": round(total_kyoku_delta / total_kyokus) if total_kyokus > 0 else 0,
        "avg_win_turn": round(win_turn_sum / wins, 2) if wins > 0 else 0.0,
        "riichi_rate": _pct(riichi_kyokus, total_kyokus, 1),
        "riichi_win_rate": _pct(riichi_wins, riichi_kyokus, 1),
        "riichi_deal_in_rate": _pct(riichi_deal_ins, riichi_kyokus, 1),
        "riichi_net_ev": round(riichi_delta_sum / riichi_kyokus) if riichi_kyokus > 0 else 0,
        "first_riichi_rate": _pct(first_riichi_cnt, riichi_kyokus, 1),
        "chase_riichi_rate": _pct(chase_riichi_cnt, riichi_kyokus, 1),
        "avg_riichi_turn": round(riichi_turn_sum / riichi_kyokus, 2) if riichi_kyokus > 0 else 0.0,
        "riichi_good_shape_rate": 0.0,
        "ippatsu_rate": 0.0,
        "uradora_rate": 0.0,
        "call_rate": _pct(call_kyokus, total_kyokus, 1),
        "call_win_rate": _pct(call_wins, call_kyokus, 1),
        "call_deal_in_rate": _pct(call_deal_ins, call_kyokus, 1),
        "draw_rate": _pct(draw_kyokus, total_kyokus, 1),
        "draw_tenpai_rate": _pct(draw_tenpai, draw_kyokus, 1),
        "deal_in_while_riichi_rate": _pct(deal_in_while_riichi, deal_ins, 1),
        "deal_in_while_open_rate": _pct(deal_in_while_open, deal_ins, 1),
        "deal_in_to_riichi_share": _pct(deal_in_to_riichi, deal_ins, 1),
        "deal_in_to_call_share": _pct(deal_in_to_call, deal_ins, 1),
        "be_tsumo_mangan_rate": _pct(be_tsumo_mangan, total_kyokus, 1),
        "recent_matches": recent_matches,
        "rank_trend": rank_trend,
    }


def _classify_playstyle(stats: dict[str, Any]) -> dict[str, Any]:
    """Generate a concise Riichi playstyle archetype & descriptive tags from local matches."""
    if stats["total_kyokus"] < 12:
        return {
            "archetype": "待定型（样本积累中）",
            "tags": ["在本地雀道积累 12 局以上解锁画像"],
            "summary": "当前本地局内攻防样本不足 12 局，先在本地多打几场半庄，即可生成完整风格画像。",
        }

    wr = stats["win_rate"]
    dr = stats["deal_in_rate"]
    rr = stats["riichi_rate"]
    cr = stats["call_rate"]
    awp = stats["avg_win_points"]
    diff = stats["win_minus_dealin"]

    tags: list[str] = []
    if diff >= 10.0:
        tags.append("高和铳差")
    elif diff < 5.0:
        tags.append("和铳差待提升")
    if dr <= 12.2:
        tags.append("低铳稳守")
    elif dr >= 15.0:
        tags.append("放铳偏高")
    if wr >= 23.0:
        tags.append("高效和牌")
    if cr >= 36.0:
        tags.append("副露速攻")
    elif cr <= 22.0:
        tags.append("门前重炮")
    if rr >= 21.0:
        tags.append("积极先制立直")
    if awp >= 6700:
        tags.append("高打点输出")
    elif 0 < awp <= 5600:
        tags.append("轻打点速和")

    if dr >= 15.2 and wr >= 22.5:
        archetype = "高攻高铳型"
        summary = "进攻火力充足但放铳率偏高，适当加强对先制立直的弃和纪律有助于拉升顺位。"
    elif dr >= 15.2:
        archetype = "放铳偏高型"
        summary = "当前最影响成绩的是放铳失血，建议优先练习立直应对、安全牌留存与南场避四。"
    elif dr <= 12.2 and wr >= 22.5:
        archetype = "攻守均衡型"
        summary = "和牌率与防守纪律兼备、和铳差稳定，可继续复盘细节押引与副露判断。"
    elif dr <= 12.2:
        archetype = "稳健避四型"
        summary = "防守稳健、吃四风险低；可适当提升牌效与机会手进攻频率，拉高一位率。"
    elif cr >= 36.0:
        archetype = "副露速攻型"
        summary = "节奏明快、善于通过副露抢先听牌，注意保留安牌防范副露后被立直反击。"
    elif cr <= 23.0 and rr >= 19.5:
        archetype = "门前立直型"
        summary = "依靠高质量立直与打点施压，遇到役牌或断幺速攻好机会也可灵活提速。"
    else:
        archetype = "均衡实战型"
        summary = "攻守节奏比较平衡，结合下方的目标段位对照清单逐项补足短板即可。"

    return {"archetype": archetype, "tags": tags[:5], "summary": summary}


def compute_career_stats() -> dict[str, Any]:
    """Compute local Riichi Dojo career analytics and benchmark evaluation against target rank."""
    stats = compute_local_replay_stats()
    playstyle = _classify_playstyle(stats)
    saved_goal = load_career_goal()
    goal_report = evaluate_goal_progress(stats, saved_goal)
    advice_list = [p["detail"] for p in goal_report["action_plan"]]

    stats.update({
        "playstyle": playstyle,
        "advice": advice_list,
        "goal": saved_goal,
        "goal_report": goal_report,
        "rank_catalogs": get_rank_catalogs(),
    })
    return stats
