from __future__ import annotations

import json
from typing import Any

from backend.game_manager import REPLAYS_DIR


def compute_career_stats() -> dict[str, Any]:
    """Aggregate personal Tenhou-style combat metrics across all saved replays in `data/replays/`."""
    REPLAYS_DIR.mkdir(parents=True, exist_ok=True)
    files = sorted(REPLAYS_DIR.glob("*.json"), key=lambda x: x.stat().st_mtime, reverse=True)

    total_matches = 0
    total_kyokus = 0
    rank_counts = [0, 0, 0, 0]  # 1st, 2nd, 3rd, 4th

    wins = 0
    tsumo_wins = 0
    deal_ins = 0
    riichi_kyokus = 0
    riichi_wins = 0
    call_kyokus = 0
    draw_kyokus = 0
    draw_tenpai = 0
    total_win_points = 0
    total_deal_in_loss = 0
    recent_matches: list[dict[str, Any]] = []

    for p in files:
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue

        human_seat = int(data.get("human_seat", 0))
        if human_seat < 0 or human_seat > 3:
            continue  # Skip 4-AI spectate replays

        events: list[dict[str, Any]] = data.get("events") or []
        if not events:
            continue

        total_matches += 1
        ranks = data.get("ranks") or [1, 2, 3, 4]
        scores = data.get("final_scores") or [25000, 25000, 25000, 25000]
        my_rank = int(ranks[human_seat]) if human_seat < len(ranks) else 1
        if 1 <= my_rank <= 4:
            rank_counts[my_rank - 1] += 1

        if len(recent_matches) < 12:
            recent_matches.append({
                "replay_id": data.get("replay_id", p.stem),
                "created_at": data.get("created_at", ""),
                "mode": data.get("mode", "4p-red-east"),
                "rank": my_rank,
                "score": int(scores[human_seat]) if human_seat < len(scores) else 25000,
                "kyoku_count": int(data.get("kyoku_count", 0)),
            })

        # Walk kyoku by kyoku
        in_kyoku = False
        k_riichi = False
        k_called = False
        k_won = False
        k_dealt_in = False

        def flush_kyoku() -> None:
            nonlocal total_kyokus, riichi_kyokus, riichi_wins, call_kyokus
            if not in_kyoku:
                return
            total_kyokus += 1
            if k_riichi:
                riichi_kyokus += 1
                if k_won:
                    riichi_wins += 1
            if k_called:
                call_kyokus += 1

        for ev in events:
            t = ev.get("type")
            if t == "start_kyoku":
                flush_kyoku()
                in_kyoku = True
                k_riichi = False
                k_called = False
                k_won = False
                k_dealt_in = False
            elif t == "reach_accepted" and int(ev.get("actor", -1)) == human_seat:
                k_riichi = True
            elif t in ("chi", "pon", "daiminkan") and int(ev.get("actor", -1)) == human_seat:
                k_called = True
            elif t == "hora":
                actor = int(ev.get("actor", -1))
                target = int(ev.get("target", actor))
                deltas = ev.get("deltas") or [0, 0, 0, 0]
                if actor == human_seat:
                    wins += 1
                    k_won = True
                    if target == actor:
                        tsumo_wins += 1
                    total_win_points += max(0, int(deltas[human_seat]))
                elif target == human_seat and target != actor and not k_dealt_in:
                    deal_ins += 1
                    k_dealt_in = True
                    total_deal_in_loss += abs(min(0, int(deltas[human_seat])))
            elif t == "ryukyoku":
                if ev.get("reason", "exhaustive_draw") == "exhaustive_draw":
                    draw_kyokus += 1
                    deltas = ev.get("deltas") or [0, 0, 0, 0]
                    if int(deltas[human_seat]) > 0:
                        draw_tenpai += 1
            elif t == "end_kyoku":
                flush_kyoku()
                in_kyoku = False

        flush_kyoku()

    def pct(num: int, den: int) -> float:
        return round((num / den) * 100.0, 1) if den > 0 else 0.0

    avg_rank = (
        round(sum((i + 1) * c for i, c in enumerate(rank_counts)) / total_matches, 2)
        if total_matches > 0
        else 0.0
    )
    win_rate = pct(wins, total_kyokus)
    deal_in_rate = pct(deal_ins, total_kyokus)
    riichi_rate = pct(riichi_kyokus, total_kyokus)
    call_rate = pct(call_kyokus, total_kyokus)
    tsumo_share = pct(tsumo_wins, wins)
    riichi_win_rate = pct(riichi_wins, riichi_kyokus)
    draw_tenpai_rate = pct(draw_tenpai, draw_kyokus)
    avg_win_pts = round(total_win_points / wins) if wins > 0 else 0
    avg_deal_in_pts = round(total_deal_in_loss / deal_ins) if deal_ins > 0 else 0

    # Personalized style diagnosis & training advice
    advice_list: list[str] = []
    if total_kyokus < 8:
        advice_list.append("当前样本局数较少，先打几场东风战或半庄战即可生成精准段位画像。")
    else:
        if deal_in_rate > 15.0:
            advice_list.append(f"放铳率 {deal_in_rate}% 偏高（天凤凤凰桌基准 ~12.5%），建议在特训道场重点刷「困难何切」练立直应对与弃和。")
        elif deal_in_rate <= 11.5:
            advice_list.append(f"防守极其扎实（放铳率仅 {deal_in_rate}%），注意不要过度弃和导致进攻机会流失。")
        if win_rate < 20.0:
            advice_list.append(f"和牌率 {win_rate}% 略偏低（基准 ~22.5%），建议多刷「何切牌效」与「清一色多面听」提升牌效速度。")
        elif win_rate >= 24.0:
            advice_list.append(f"和牌率 {win_rate}% 非常出色，进攻效率高于常规均值。")
        if call_rate > 38.0:
            advice_list.append(f"副露率 {call_rate}% 偏激进，容易手牌变短丧失守备力，复盘时重点关注 Mortal 对吃碰的判定。")
        elif call_rate < 18.0:
            advice_list.append(f"门前倾向明显（副露率 {call_rate}%），遇到役牌/断幺速攻局面可适当提速鸣牌。")
        if avg_win_pts > 0 and avg_win_pts < 5800:
            advice_list.append(f"平均和牌打点 {avg_win_pts} 点偏轻，注意保留宝牌与平和/三色等打点手役。")
        if not advice_list:
            advice_list.append("攻守结构整体均衡，建议结合 Mortal 复盘 + RDMP 给 LLM 解读恶手，冲击更高一致率！")

    return {
        "total_matches": total_matches,
        "total_kyokus": total_kyokus,
        "rank_counts": rank_counts,
        "rank_rates": [pct(c, total_matches) for c in rank_counts],
        "avg_rank": avg_rank,
        "top_rate": pct(rank_counts[0], total_matches),
        "last_avoid_rate": pct(total_matches - rank_counts[3], total_matches) if total_matches > 0 else 0.0,
        "win_rate": win_rate,
        "tsumo_share": tsumo_share,
        "deal_in_rate": deal_in_rate,
        "riichi_rate": riichi_rate,
        "riichi_win_rate": riichi_win_rate,
        "call_rate": call_rate,
        "draw_tenpai_rate": draw_tenpai_rate,
        "avg_win_points": avg_win_pts,
        "avg_deal_in_points": avg_deal_in_pts,
        "advice": advice_list,
        "recent_matches": recent_matches,
    }
