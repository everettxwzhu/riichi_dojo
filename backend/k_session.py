"""Virtual Parlor K-Rate Session Engine (模拟雀庄 · 打K 体验场).

Purely virtual chips / play-money simulation designed for learning real-world
offline Riichi Mahjong accounting (K-rate, Shugi/祝仪, Uma/马点, Oka/返点,
5-down-6-up rounding, Tobi bonus, and Parlor Table Fees / 场代) and experiencing
multi-Hanchan variance safely without any real money.
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

PROJECT_ROOT = Path(__file__).resolve().parents[1]
K_SESSIONS_PATH = PROJECT_ROOT / "data" / "k_sessions.json"


class KRulesConfig(BaseModel):
    preset_id: str = "k10_z2"
    rate_per_1000: int = 10  # ¥ per 1,000 pts (e.g. K5=5, K10=10, K20=20)
    shugi_value: int = 20  # ¥ per 1 shugi chip (e.g. 祝2 under K10 = ¥20)
    shugi_open_aka: bool = False  # False = 经典雀庄门前限定; True = 副露赤宝也算祝仪
    shugi_yakuman: bool = True  # 役满祝仪：荣和 10 枚 / 自摸每家 5 枚
    uma: list[int] = Field(default_factory=lambda: [30, 10, -10, -30])
    start_score: int = 25000
    return_score: int = 30000  # 25k起 30k返 -> Oka = +20pt to 1st place
    rounding: Literal["5_down_6_up", "exact"] = "5_down_6_up"
    tobi_bonus_pt: int = 10  # 击飞赏（pt，如 K10 下 10pt = ¥100）
    table_fee_per_hanchan: int = 40  # 每人每半庄场代/桌费（¥）
    top_fee: int = 20  # 一位额外头赏场代（¥，雀庄常见トップ賞）
    total_hanchans: int = 4  # 一节包含多少个半庄（2/4/6/8）
    mode: Literal["4p-red-half", "4p-red-east"] = "4p-red-half"
    rule_preset: Literal["tenhou", "majsoul", "mleague", "saikouisen", "jpml_a", "parlor_official"] = "majsoul"
    seat_engines: list[str] = Field(default_factory=lambda: ["human", "mortal", "akochan", "balanced"])
    first_dealer_mode: Literal["random", "rotate", "fixed_east"] = "random"
    random_first_dealer: bool = True
    codename_style: str = "random"
    opponent_tier: Literal["casual", "parlor", "strong"] = "parlor"
    ai_delay_ms: int = 680


K_PRESETS: list[dict[str, Any]] = [
    {
        "id": "k5_z1",
        "name": "温和入门 · K5 祝1",
        "tag": "低波动 · 推荐首试",
        "summary": "千点 ¥5 · 祝仪 ¥10/枚 · 马点 10-20 · 场代 ¥20",
        "rules": KRulesConfig(
            preset_id="k5_z1",
            rate_per_1000=5,
            shugi_value=10,
            shugi_open_aka=False,
            shugi_yakuman=True,
            uma=[20, 10, -10, -20],
            start_score=25000,
            return_score=30000,
            rounding="5_down_6_up",
            tobi_bonus_pt=10,
            table_fee_per_hanchan=20,
            top_fee=10,
            total_hanchans=4,
            mode="4p-red-half",
            opponent_tier="parlor",
        ).model_dump(),
    },
    {
        "id": "k10_z2",
        "name": "经典雀庄 · K10 祝2",
        "tag": "线下最常见 · 点ピン",
        "summary": "千点 ¥10 · 祝仪 ¥20/枚 · 马点 10-30 · 场代 ¥40+头赏¥20",
        "rules": KRulesConfig(
            preset_id="k10_z2",
            rate_per_1000=10,
            shugi_value=20,
            shugi_open_aka=False,
            shugi_yakuman=True,
            uma=[30, 10, -10, -30],
            start_score=25000,
            return_score=30000,
            rounding="5_down_6_up",
            tobi_bonus_pt=10,
            table_fee_per_hanchan=40,
            top_fee=20,
            total_hanchans=4,
            mode="4p-red-half",
            opponent_tier="parlor",
        ).model_dump(),
    },
    {
        "id": "k10_z5",
        "name": "高祝仪刺激局 · K10 祝5",
        "tag": "极高方差 · 祝仪定胜负",
        "summary": "千点 ¥10 · 祝仪 ¥50/枚（含鸣牌赤）· 马点 10-30 · 场代 ¥50",
        "rules": KRulesConfig(
            preset_id="k10_z5",
            rate_per_1000=10,
            shugi_value=50,
            shugi_open_aka=True,
            shugi_yakuman=True,
            uma=[30, 10, -10, -30],
            start_score=25000,
            return_score=30000,
            rounding="5_down_6_up",
            tobi_bonus_pt=10,
            table_fee_per_hanchan=50,
            top_fee=20,
            total_hanchans=4,
            mode="4p-red-half",
            opponent_tier="parlor",
        ).model_dump(),
    },
    {
        "id": "k20_z5",
        "name": "高压深水体验 · K20 祝5",
        "tag": "戒赌清醒专场 · 感受大起大落",
        "summary": "千点 ¥20 · 祝仪 ¥100/枚 · 马点 10-30 · 场代 ¥60+头赏¥40",
        "rules": KRulesConfig(
            preset_id="k20_z5",
            rate_per_1000=20,
            shugi_value=100,
            shugi_open_aka=False,
            shugi_yakuman=True,
            uma=[30, 10, -10, -30],
            start_score=25000,
            return_score=30000,
            rounding="5_down_6_up",
            tobi_bonus_pt=10,
            table_fee_per_hanchan=60,
            top_fee=40,
            total_hanchans=4,
            mode="4p-red-half",
            opponent_tier="strong",
        ).model_dump(),
    },
]


def format_rules_short_label(rules: KRulesConfig) -> str:
    k_part = f"K{rules.rate_per_1000}"
    if rules.shugi_value <= 0:
        z_part = "无祝仪"
    elif rules.rate_per_1000 > 0 and rules.shugi_value % rules.rate_per_1000 == 0:
        z_part = f"祝{rules.shugi_value // rules.rate_per_1000}（¥{rules.shugi_value}）"
    else:
        z_part = f"祝¥{rules.shugi_value}"
    return f"{k_part} · {z_part}"


def round_5_down_6_up(raw_diff_pts: int) -> int:
    """Authentic Japanese parlor 五舍六入 (round raw score diff from return_score to integer 1000-pt units).

    Examples (with return_score = 30,000):
      32,500 -> diff +2,500 -> +2  (500 rounds toward 0)
      32,600 -> diff +2,600 -> +3  (600 rounds away from 0)
      24,500 -> diff -5,500 -> -5  (-500 rounds toward 0 -> -5, i.e. 24,500 rounds UP to 25k!)
      24,400 -> diff -5,600 -> -6  (-600 rounds away from 0 -> -6)
    """
    sign = 1 if raw_diff_pts >= 0 else -1
    abs_val = abs(raw_diff_pts)
    thousands = abs_val // 1000
    rem = abs_val % 1000
    if rem >= 600:
        thousands += 1
    return sign * thousands


def compute_round_shugi(
    winners: list[Any],
    rules: KRulesConfig,
) -> Optional[dict[str, Any]]:
    """Compute authentic Shugi (祝仪 / chips) transfers for a Hora round.

    - 一发 (Ippatsu): 1 chip
    - 赤宝牌 (Aka Dora): 1 chip per red 5 (menzen-only unless `shugi_open_aka=True`)
    - 里宝牌 (Ura Dora): 1 chip per ura dora hit
    - 役满祝仪 (if `shugi_yakuman=True`): Tsumo = 5 chips/player (× yakuman mult); Ron = 10 chips (× mult)
    - Tsumo: EACH of the 3 other players pays `chips_each` (winner receives 3 × `chips_each`!)
    - Ron: ONLY the discarder (`from_seat`) pays `chips_each`!
    """
    if rules.shugi_value <= 0 or not winners:
        return None

    chip_deltas = [0, 0, 0, 0]
    details: list[dict[str, Any]] = []

    for w in winners:
        seat = int(w.seat if hasattr(w, "seat") else w["seat"])
        name = str(w.name if hasattr(w, "name") else w.get("name", ""))
        is_tsumo = bool(w.is_tsumo if hasattr(w, "is_tsumo") else w["is_tsumo"])
        from_seat = int(w.from_seat if hasattr(w, "from_seat") else w["from_seat"])
        yakuman = bool(w.yakuman if hasattr(w, "yakuman") else w.get("yakuman", False))
        han = int(w.han if hasattr(w, "han") else w.get("han", 0))
        melds = w.melds if hasattr(w, "melds") else w.get("melds", [])
        yaku_list = w.yaku if hasattr(w, "yaku") else w.get("yaku", [])

        is_closed = all(
            not (m.opened if hasattr(m, "opened") else bool(m.get("opened", True)))
            for m in melds
        )

        ippatsu_cnt = 0
        aka_cnt = 0
        ura_cnt = 0
        yakuman_each = 0

        if yakuman and rules.shugi_yakuman:
            mult = max(1, han // 13)
            yakuman_each = (5 if is_tsumo else 10) * mult
        else:
            for y in yaku_list:
                yname = str(y.get("name", ""))
                yhan = int(y.get("han", 0) or 0)
                if yname == "一发":
                    ippatsu_cnt += 1
                elif yname == "赤宝牌":
                    if is_closed or rules.shugi_open_aka:
                        aka_cnt += max(1, yhan)
                elif yname == "里宝牌":
                    ura_cnt += max(1, yhan)

        chips_each = ippatsu_cnt + aka_cnt + ura_cnt + yakuman_each
        if chips_each <= 0:
            continue

        if is_tsumo:
            total_won = chips_each * 3
            for s in range(4):
                chip_deltas[s] += total_won if s == seat else -chips_each
        else:
            total_won = chips_each
            chip_deltas[seat] += chips_each
            chip_deltas[from_seat] -= chips_each

        breakdown_tags: list[str] = []
        if yakuman_each > 0:
            breakdown_tags.append(f"役满祝仪×{yakuman_each}")
        if ippatsu_cnt > 0:
            breakdown_tags.append(f"一发×{ippatsu_cnt}")
        if aka_cnt > 0:
            breakdown_tags.append(f"赤宝×{aka_cnt}")
        if ura_cnt > 0:
            breakdown_tags.append(f"里宝×{ura_cnt}")

        details.append({
            "seat": seat,
            "name": name,
            "is_tsumo": is_tsumo,
            "from_seat": from_seat,
            "ippatsu": ippatsu_cnt,
            "aka": aka_cnt,
            "ura": ura_cnt,
            "yakuman_each": yakuman_each,
            "chips_each": chips_each,
            "chips_total": total_won,
            "money_total": total_won * rules.shugi_value,
            "tags": breakdown_tags,
        })

    if not details:
        return None

    money_deltas = [c * rules.shugi_value for c in chip_deltas]
    return {
        "shugi_value": rules.shugi_value,
        "chip_deltas": chip_deltas,
        "money_deltas": money_deltas,
        "details": details,
    }


def compute_hanchan_settlement(
    *,
    hanchan_index: int,
    scores: list[int],
    ranks: list[int],
    names: list[str],
    shugi_chips: list[int],
    rules: KRulesConfig,
    tobi_winner_seat: Optional[int] = None,
    tobi_loser_seat: Optional[int] = None,
) -> dict[str, Any]:
    """Settle a completed Hanchan with authentic Oka, Uma, 五舍六入, Tobi bonus, Shugi, and Table Fees."""
    oka_total_pt = round(((rules.return_score - rules.start_score) * 4) / 1000.0, 2)
    uma = rules.uma if len(rules.uma) == 4 else [30, 10, -10, -30]

    # Step 1: Raw point difference vs return_score
    raw_pt: list[float] = [0.0, 0.0, 0.0, 0.0]
    top_seat = ranks.index(1) if 1 in ranks else 0

    if rules.rounding == "5_down_6_up":
        # Round seats ranked 2, 3, 4 first; rank 1 absorbs exact rounding residual so sum == 0!
        non_top_sum = 0
        for s in range(4):
            if s == top_seat:
                continue
            r_pt = round_5_down_6_up(scores[s] - rules.return_score)
            raw_pt[s] = float(r_pt)
            non_top_sum += r_pt
        # Total raw sum across 4 seats before Oka is `-oka_total_pt` (e.g. -20pt when 25k/30k)
        raw_pt[top_seat] = float(-int(round(oka_total_pt)) - non_top_sum)
    else:
        for s in range(4):
            raw_pt[s] = round((scores[s] - rules.return_score) / 1000.0, 2)

    # Step 2: Oka, Uma, Tobi, Total pt, Money, Shugi, Fees
    oka_pt = [oka_total_pt if s == top_seat else 0.0 for s in range(4)]
    uma_pt = [float(uma[max(0, min(3, ranks[s] - 1))]) for s in range(4)]
    tobi_pt = [0.0, 0.0, 0.0, 0.0]
    if (
        rules.tobi_bonus_pt > 0
        and tobi_winner_seat is not None
        and tobi_loser_seat is not None
        and tobi_winner_seat != tobi_loser_seat
    ):
        tobi_pt[tobi_winner_seat] = float(rules.tobi_bonus_pt)
        tobi_pt[tobi_loser_seat] = float(-rules.tobi_bonus_pt)

    total_pt = [round(raw_pt[s] + oka_pt[s] + uma_pt[s] + tobi_pt[s], 2) for s in range(4)]
    score_money = [int(round(total_pt[s] * rules.rate_per_1000)) for s in range(4)]
    shugi_money = [int(shugi_chips[s]) * rules.shugi_value for s in range(4)]
    table_fees = [
        rules.table_fee_per_hanchan + (rules.top_fee if s == top_seat else 0)
        for s in range(4)
    ]
    net_money = [score_money[s] + shugi_money[s] - table_fees[s] for s in range(4)]

    seats_ledger = []
    for s in range(4):
        seats_ledger.append({
            "seat": s,
            "name": names[s] if s < len(names) else f"座位{s + 1}",
            "rank": ranks[s],
            "score": scores[s],
            "raw_pt": raw_pt[s],
            "oka_pt": oka_pt[s],
            "uma_pt": uma_pt[s],
            "tobi_pt": tobi_pt[s],
            "total_pt": total_pt[s],
            "score_money": score_money[s],
            "shugi_chips": int(shugi_chips[s]),
            "shugi_money": shugi_money[s],
            "table_fee": table_fees[s],
            "net_money": net_money[s],
        })

    return {
        "hanchan_index": hanchan_index,
        "completed_at": datetime.now().strftime("%H:%M:%S"),
        "scores": list(scores),
        "ranks": list(ranks),
        "tobi_triggered": tobi_loser_seat is not None,
        "tobi_winner_seat": tobi_winner_seat,
        "tobi_loser_seat": tobi_loser_seat,
        "seats": seats_ledger,
        "human_rank": ranks[0],
        "human_score": scores[0],
        "human_total_pt": total_pt[0],
        "human_score_money": score_money[0],
        "human_shugi_chips": int(shugi_chips[0]),
        "human_shugi_money": shugi_money[0],
        "human_table_fee": table_fees[0],
        "human_net_money": net_money[0],
    }


def build_anti_gambling_insight(session_dict: dict[str, Any]) -> dict[str, Any]:
    """Generate a grounded, sobering mathematical breakdown of variance & parlor rake."""
    hanchans = session_dict.get("hanchans") or []
    n = len(hanchans)
    rules = KRulesConfig(**session_dict["rules"])
    cum_score = int(session_dict.get("cumulative_score_money", 0))
    cum_shugi = int(session_dict.get("cumulative_shugi_money", 0))
    cum_fee = int(session_dict.get("cumulative_fees", 0))
    cum_net = int(session_dict.get("cumulative_net_money", 0))
    gross = cum_score + cum_shugi

    ranks = [int(h["human_rank"]) for h in hanchans]
    avg_rank = round(sum(ranks) / n, 2) if n > 0 else 2.5
    per_hanchan_net = round(cum_net / n, 1) if n > 0 else 0.0
    # Expected monthly cost if playing 20 similar sessions (same length)
    proj_10_sessions = int(round(cum_net * 10))
    proj_10_fees = int(round(cum_fee * 10))
    # Table-wide rake per hanchan = 4 * fee + top_fee
    table_rake_total = (rules.table_fee_per_hanchan * 4 + rules.top_fee) * n

    headline = ""
    bullets: list[str] = []

    if n == 0:
        headline = "本节尚未打完任何半庄"
    elif cum_net < 0:
        headline = f"本节 {n} 个半庄净亏 ¥{abs(cum_net):,}（其中纯场代抽水 ¥{cum_fee:,}）"
        bullets.append(
            f"好险这是本地免费模拟！按本节状态如果去线下真金白银打 10 节，大约会亏掉 ¥{abs(proj_10_sessions):,}。"
        )
    elif cum_net == 0:
        headline = f"本节 {n} 个半庄打平，但全桌已被雀庄抽走 ¥{table_rake_total:,} 场代"
        bullets.append("零和博弈再叠加稳定抽水，长期下来四家整体一定是负期望。")
    else:
        headline = f"本节 {n} 个半庄幸运盈利 +¥{cum_net:,}（扣除场代 ¥{cum_fee:,} 后）"
        if cum_shugi > 0 and cum_shugi >= max(1, cum_score):
            bullets.append(
                f"警惕「祝仪幻觉」：你这节盈利里有 +¥{cum_shugi:,} 来自高波动祝仪（一发/赤宝/里宝），短期运气成分极大，下一节同样容易倒吐回去。"
            )
        else:
            bullets.append(
                f"这节手感不错（平均顺位 {avg_rank} 位），但别忘了短期 {n} 个半庄的样本极小；仅靠 1 节正收益很容易让人低估线下打K的连吃四回撤。"
            )

    if cum_fee > 0 and n > 0:
        per_h_fee = round(cum_fee / n, 1)
        breakeven_pt = round(per_h_fee / max(1, rules.rate_per_1000), 1)
        bullets.append(
            f"场代隐性成本：你平均每半庄先背 -¥{per_h_fee} 桌费（约等于每半庄开局先亏 {breakeven_pt}pt ≈ {int(breakeven_pt * 1000)} 点）；打 10 节光自己交场代就要 ¥{proj_10_fees:,}！"
        )
    if gross > 0 and cum_net <= 0:
        bullets.append(
            f"最真实的「白打工」瞬间：你牌桌战绩明明赢了 +¥{gross:,}，扣完 ¥{cum_fee:,} 场代反而变成 {cum_net:+,} 元！"
        )

    bullets.append(
        "线下打K真正赚大钱的几乎永远只有收场代的雀庄。想练牌、体验刺激，在本地免费打模拟局最香！"
    )

    return {
        "headline": headline,
        "avg_rank": avg_rank,
        "per_hanchan_net": per_hanchan_net,
        "table_rake_total": table_rake_total,
        "proj_10_sessions_net": proj_10_sessions,
        "proj_10_sessions_fees": proj_10_fees,
        "bullets": bullets,
    }


class KSessionStore:
    """Manages the active virtual K-session + persisted history (`data/k_sessions.json`)."""

    def __init__(self) -> None:
        self.active: Optional[dict[str, Any]] = None
        self.history: list[dict[str, Any]] = []
        self._load()

    def _load(self) -> None:
        if not K_SESSIONS_PATH.exists():
            return
        try:
            raw = json.loads(K_SESSIONS_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                self.history = list(raw.get("history") or [])
                # Note: active mid-hanchan session from before restart stays cleanly between hanchans if >=1 done
                saved_active = raw.get("active")
                if isinstance(saved_active, dict) and saved_active.get("status") != "finished":
                    saved_active["current_game_id"] = None
                    saved_active["live_shugi_chips"] = [0, 0, 0, 0]
                    if saved_active.get("hanchans"):
                        saved_active["status"] = "between_hanchans"
                        self.active = saved_active
        except Exception:
            self.history = []

    def _save(self) -> None:
        K_SESSIONS_PATH.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "active": self.active,
            "history": self.history[:40],
        }
        tmp = K_SESSIONS_PATH.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(K_SESSIONS_PATH)

    def create_session(self, rules: KRulesConfig, player_names: list[str]) -> dict[str, Any]:
        # Archive any prior unfinished session with >= 1 completed hanchan
        if self.active and self.active.get("hanchans") and self.active.get("status") != "finished":
            self.finish_session(self.active["session_id"])

        sess = {
            "session_id": f"k-{uuid.uuid4().hex[:8]}",
            "created_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
            "finished_at": "",
            "status": "playing",  # playing | between_hanchans | finished
            "rules": rules.model_dump(),
            "rules_label": format_rules_short_label(rules),
            "player_names": list(player_names),
            "current_hanchan_index": 1,
            "current_game_id": None,
            "live_shugi_chips": [0, 0, 0, 0],
            "hanchans": [],
            "cumulative_score_money": 0,
            "cumulative_shugi_chips": 0,
            "cumulative_shugi_money": 0,
            "cumulative_fees": 0,
            "cumulative_net_money": 0,
            "seat_cumulative_net": [0, 0, 0, 0],
            "insight": None,
        }
        self.active = sess
        self._save()
        return sess

    def attach_game(self, session_id: str, game_id: str, hanchan_index: int) -> None:
        if not self.active or self.active["session_id"] != session_id:
            return
        self.active["current_game_id"] = game_id
        self.active["current_hanchan_index"] = hanchan_index
        self.active["live_shugi_chips"] = [0, 0, 0, 0]
        self.active["status"] = "playing"
        self._save()

    def add_live_shugi(self, session_id: str, chip_deltas: list[int]) -> None:
        if not self.active or self.active["session_id"] != session_id:
            return
        cur = self.active.get("live_shugi_chips") or [0, 0, 0, 0]
        self.active["live_shugi_chips"] = [int(cur[i]) + int(chip_deltas[i]) for i in range(4)]

    def record_hanchan_end(
        self,
        session_id: str,
        *,
        scores: list[int],
        ranks: list[int],
        names: list[str],
        tobi_winner_seat: Optional[int] = None,
        tobi_loser_seat: Optional[int] = None,
    ) -> Optional[dict[str, Any]]:
        if not self.active or self.active["session_id"] != session_id:
            return None
        rules = KRulesConfig(**self.active["rules"])
        idx = len(self.active["hanchans"]) + 1
        settlement = compute_hanchan_settlement(
            hanchan_index=idx,
            scores=scores,
            ranks=ranks,
            names=names,
            shugi_chips=list(self.active.get("live_shugi_chips") or [0, 0, 0, 0]),
            rules=rules,
            tobi_winner_seat=tobi_winner_seat,
            tobi_loser_seat=tobi_loser_seat,
        )
        self.active["hanchans"].append(settlement)
        self.active["live_shugi_chips"] = [0, 0, 0, 0]
        self.active["current_game_id"] = None

        self.active["cumulative_score_money"] += settlement["human_score_money"]
        self.active["cumulative_shugi_chips"] += settlement["human_shugi_chips"]
        self.active["cumulative_shugi_money"] += settlement["human_shugi_money"]
        self.active["cumulative_fees"] += settlement["human_table_fee"]
        self.active["cumulative_net_money"] += settlement["human_net_money"]
        seat_cum = list(self.active.get("seat_cumulative_net") or [0, 0, 0, 0])
        for s_item in settlement["seats"]:
            seat_cum[s_item["seat"]] += int(s_item["net_money"])
        self.active["seat_cumulative_net"] = seat_cum
        self.active["insight"] = build_anti_gambling_insight(self.active)

        if len(self.active["hanchans"]) >= rules.total_hanchans:
            self.active["status"] = "finished"
            self.active["finished_at"] = datetime.now().strftime("%Y-%m-%d %H:%M")
            self._archive_active_copy()
        else:
            self.active["status"] = "between_hanchans"
            self.active["current_hanchan_index"] = len(self.active["hanchans"]) + 1

        self._save()
        return settlement

    def _archive_active_copy(self) -> None:
        if not self.active:
            return
        sid = self.active["session_id"]
        self.history = [h for h in self.history if h.get("session_id") != sid]
        self.history.insert(0, json.loads(json.dumps(self.active)))
        self.history = self.history[:40]

    def finish_session(self, session_id: str) -> Optional[dict[str, Any]]:
        if not self.active or self.active["session_id"] != session_id:
            return None
        self.active["status"] = "finished"
        self.active["finished_at"] = datetime.now().strftime("%Y-%m-%d %H:%M")
        self.active["current_game_id"] = None
        self.active["insight"] = build_anti_gambling_insight(self.active)
        if self.active.get("hanchans"):
            self._archive_active_copy()
        finished = json.loads(json.dumps(self.active))
        self.active = None
        self._save()
        return finished

    def delete_history(self, session_id: str) -> bool:
        before = len(self.history)
        self.history = [h for h in self.history if h.get("session_id") != session_id]
        if len(self.history) != before:
            self._save()
            return True
        return False

    def build_table_k_info(self, session_id: str) -> Optional[dict[str, Any]]:
        sess = self.active if (self.active and self.active["session_id"] == session_id) else None
        if sess is None:
            sess = next((h for h in self.history if h.get("session_id") == session_id), None)
        if sess is None:
            return None
        rules = KRulesConfig(**sess["rules"])
        live_chips = list(sess.get("live_shugi_chips") or [0, 0, 0, 0])
        hanchans = sess.get("hanchans") or []
        return {
            "session_id": sess["session_id"],
            "status": sess["status"],
            "rules": sess["rules"],
            "rules_label": sess["rules_label"],
            "current_hanchan_index": sess["current_hanchan_index"],
            "completed_hanchans": len(hanchans),
            "total_hanchans": rules.total_hanchans,
            "live_shugi_chips": live_chips,
            "live_shugi_money": [c * rules.shugi_value for c in live_chips],
            "cumulative_score_money": sess["cumulative_score_money"],
            "cumulative_shugi_chips": sess["cumulative_shugi_chips"],
            "cumulative_shugi_money": sess["cumulative_shugi_money"],
            "cumulative_fees": sess["cumulative_fees"],
            "cumulative_net_money": sess["cumulative_net_money"],
            "seat_cumulative_net": sess.get("seat_cumulative_net", [0, 0, 0, 0]),
            "latest_hanchan": hanchans[-1] if hanchans else None,
            "hanchans": hanchans,
            "insight": sess.get("insight"),
        }

    def get_overview_payload(self) -> dict[str, Any]:
        # Lifetime virtual stats across all completed sessions
        all_done = list(self.history)
        total_sessions = len(all_done)
        total_hanchans = sum(len(s.get("hanchans") or []) for s in all_done)
        total_net = sum(int(s.get("cumulative_net_money", 0)) for s in all_done)
        total_score = sum(int(s.get("cumulative_score_money", 0)) for s in all_done)
        total_shugi = sum(int(s.get("cumulative_shugi_money", 0)) for s in all_done)
        total_fees = sum(int(s.get("cumulative_fees", 0)) for s in all_done)
        return {
            "presets": K_PRESETS,
            "active_session": self.active,
            "history": self.history[:20],
            "lifetime": {
                "total_sessions": total_sessions,
                "total_hanchans": total_hanchans,
                "total_net_money": total_net,
                "total_score_money": total_score,
                "total_shugi_money": total_shugi,
                "total_fees": total_fees,
            },
        }


k_session_store = KSessionStore()
