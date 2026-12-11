from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Optional


@dataclass(frozen=True)
class RankTier:
    id: str
    platform: str  # "tenhou" | "majsoul"
    order: int
    name: str
    room: str
    init_pt: int
    promo_pt: int
    min_rate: int  # Tenhou R requirement (0 for Majsoul / lower Tenhou)
    # 4-player Hanchan expected PT vector by placement [1st, 2nd, 3rd, 4th]
    # For Majsoul this represents base room reward + standard soten/uma approx + 4th rank penalty
    hanchan_pt: tuple[int, int, int, int]
    # Majsoul raw room base rewards (excluding soten+uma) and 4th penalty for exact score-based EV
    ms_room_base: tuple[int, int, int, int] = (0, 0, 0, 0)
    ms_fourth_penalty: int = 0
    # Statistical benchmarks needed to stably climb out of this rank toward the next rank
    benchmarks: dict[str, float] = None  # type: ignore[assignment]
    strategy_focus: str = ""


def _tier_benchmarks(tier: str) -> dict[str, float]:
    """Realistic 4-player Riichi statistical target lines for climbing each skill tier."""
    presets: dict[str, dict[str, float]] = {
        "beginner": {
            "avg_rank_max": 2.52,
            "last_rate_max": 25.0,
            "top2_rate_min": 50.0,
            "win_rate_min": 20.5,
            "deal_in_rate_max": 16.0,
            "win_minus_dealin_min": 4.5,
            "riichi_rate_min": 15.0,
            "riichi_rate_max": 24.0,
            "call_rate_min": 20.0,
            "call_rate_max": 42.0,
            "avg_win_points_min": 5800.0,
            "avg_deal_in_points_max": 6000.0,
            "draw_tenpai_min": 40.0,
            "riichi_win_rate_min": 46.0,
            "net_point_eff_min": 350.0,
        },
        "intermediate_low": {  # 天凤初段~二段 / 雀魂雀士2~3 -> 雀杰
            "avg_rank_max": 2.46,
            "last_rate_max": 23.5,
            "top2_rate_min": 52.0,
            "win_rate_min": 21.5,
            "deal_in_rate_max": 14.8,
            "win_minus_dealin_min": 6.7,
            "riichi_rate_min": 16.5,
            "riichi_rate_max": 23.0,
            "call_rate_min": 24.0,
            "call_rate_max": 38.0,
            "avg_win_points_min": 6100.0,
            "avg_deal_in_points_max": 5800.0,
            "draw_tenpai_min": 44.0,
            "riichi_win_rate_min": 48.0,
            "net_point_eff_min": 500.0,
        },
        "intermediate_high": {  # 天凤三段~四段 / 雀魂雀杰1~3 -> 雀豪
            "avg_rank_max": 2.40,
            "last_rate_max": 22.0,
            "top2_rate_min": 54.0,
            "win_rate_min": 22.2,
            "deal_in_rate_max": 13.8,
            "win_minus_dealin_min": 8.4,
            "riichi_rate_min": 17.5,
            "riichi_rate_max": 22.5,
            "call_rate_min": 26.0,
            "call_rate_max": 37.0,
            "avg_win_points_min": 6300.0,
            "avg_deal_in_points_max": 5600.0,
            "draw_tenpai_min": 47.0,
            "riichi_win_rate_min": 50.0,
            "net_point_eff_min": 640.0,
        },
        "advanced": {  # 天凤五段~六段(特上) / 雀魂雀豪1~3(玉间) -> 雀圣
            "avg_rank_max": 2.36,
            "last_rate_max": 20.5,
            "top2_rate_min": 55.5,
            "win_rate_min": 22.6,
            "deal_in_rate_max": 12.8,
            "win_minus_dealin_min": 9.8,
            "riichi_rate_min": 18.0,
            "riichi_rate_max": 22.0,
            "call_rate_min": 28.0,
            "call_rate_max": 37.0,
            "avg_win_points_min": 6450.0,
            "avg_deal_in_points_max": 5450.0,
            "draw_tenpai_min": 50.0,
            "riichi_win_rate_min": 51.0,
            "net_point_eff_min": 760.0,
        },
        "master": {  # 天凤七段+(凤凰) / 雀魂雀圣1~3(王座) -> 魂天
            "avg_rank_max": 2.32,
            "last_rate_max": 19.2,
            "top2_rate_min": 57.0,
            "win_rate_min": 23.0,
            "deal_in_rate_max": 12.0,
            "win_minus_dealin_min": 11.0,
            "riichi_rate_min": 18.5,
            "riichi_rate_max": 22.0,
            "call_rate_min": 30.0,
            "call_rate_max": 37.0,
            "avg_win_points_min": 6550.0,
            "avg_deal_in_points_max": 5300.0,
            "draw_tenpai_min": 52.0,
            "riichi_win_rate_min": 52.0,
            "net_point_eff_min": 860.0,
        },
    }
    return dict(presets[tier])


TENHOU_RANKS: list[RankTier] = [
    RankTier("tenhou_9kyu", "tenhou", 1, "9级~3级", "一般桌", 0, 60, 0, (30, 15, 0, 0), benchmarks=_tier_benchmarks("beginner"), strategy_focus="先把牌效与门前立直打扎实，减少无效手役和听牌错漏。"),
    RankTier("tenhou_2kyu", "tenhou", 2, "2级", "一般桌", 0, 100, 0, (30, 15, 0, -15), benchmarks=_tier_benchmarks("beginner"), strategy_focus="开始出现 4 位扣分，学会面对对手立直时辨认现物与筋牌弃和。"),
    RankTier("tenhou_1kyu", "tenhou", 3, "1级", "上级桌", 0, 100, 0, (60, 15, 0, -30), benchmarks=_tier_benchmarks("beginner"), strategy_focus="初入上级桌，保持高先制立直率并把放铳率压到 15.5% 以下即可顺利升初段。"),
    RankTier("tenhou_1dan", "tenhou", 4, "初段", "上级桌", 200, 400, 0, (60, 15, 0, -45), benchmarks=_tier_benchmarks("intermediate_low"), strategy_focus="初段开始有降段风险：核心是提升 5 块理论牌效与面对先制立直的果断弃和，把和铳差拉开到 +6.5% 以上。"),
    RankTier("tenhou_2dan", "tenhou", 5, "二段", "上级桌", 400, 800, 0, (60, 15, 0, -60), benchmarks=_tier_benchmarks("intermediate_low"), strategy_focus="二段吃四开始扣 60pt（抵消一个一位）：减少愚形无打点追立，提升流局听牌与副露速攻的平衡。"),
    RankTier("tenhou_3dan", "tenhou", 6, "三段", "上级桌", 600, 1200, 0, (60, 15, 0, -75), benchmarks=_tier_benchmarks("intermediate_high"), strategy_focus="冲刺四段并攒够 R1800 进特上桌：放铳率压进 14% 内，同时控制副露后的守备力。"),
    RankTier("tenhou_4dan", "tenhou", 7, "四段", "特上桌", 800, 1600, 1800, (75, 30, 0, -90), benchmarks=_tier_benchmarks("intermediate_high"), strategy_focus="踏入特上桌分水岭：对手防守显著变强，需要掌握南场顺位攻防与好型立直判断。"),
    RankTier("tenhou_5dan", "tenhou", 8, "五段", "特上桌", 1000, 2000, 1800, (75, 30, 0, -105), benchmarks=_tier_benchmarks("advanced"), strategy_focus="特上五段四位扣 105pt：彻底建立避四意识，南场领先守位、落后精准反攻，把吃四率压到 21% 以下。"),
    RankTier("tenhou_6dan", "tenhou", 9, "六段", "特上桌", 1200, 2400, 1800, (75, 30, 0, -120), benchmarks=_tier_benchmarks("advanced"), strategy_focus="冲刺凤凰门票（七段 + R2000）：精雕每一手押引与副露时机，和铳差冲击 +10% 左右。"),
    RankTier("tenhou_7dan", "tenhou", 10, "七段", "凤凰桌", 1400, 2800, 2000, (90, 45, 0, -135), benchmarks=_tier_benchmarks("master"), strategy_focus="进入凤凰桌殿堂：四位扣 135pt，全桌高压副露与精细读牌，控制放铳率 ≤ 12% 并提升局收支。"),
    RankTier("tenhou_8dan", "tenhou", 11, "八段", "凤凰桌", 1600, 3200, 2000, (90, 45, 0, -150), benchmarks=_tier_benchmarks("master"), strategy_focus="凤凰高段极度考验细节：减少恶手率、提高立直好型率与高打点副露效率，吃四率需压至 19.5% 内。"),
    RankTier("tenhou_9dan", "tenhou", 12, "九段", "凤凰桌", 1800, 3600, 2000, (90, 45, 0, -165), benchmarks=_tier_benchmarks("master"), strategy_focus="冲击十段：每一巡的兜牌、听牌率与微差押引决定生死，持续用 Mortal 复盘消灭 ΔQ 恶手。"),
    RankTier("tenhou_10dan", "tenhou", 13, "十段", "凤凰桌", 2000, 4000, 2000, (90, 45, 0, -180), benchmarks=_tier_benchmarks("master"), strategy_focus="冲刺天凤位：需要超强避四率（吃四 ≤ 18%）与极高连对率，保持顶尖稳定的 AI 一致率。"),
    RankTier("tenhou_tenhoui", "tenhou", 14, "天凤位", "凤凰桌", 0, 0, 2000, (90, 45, 0, -180), benchmarks=_tier_benchmarks("master"), strategy_focus="天凤之巅！"),
]

# Majsoul 4P Hanchan:
# Final PT = room_base[rank] + round((score - 25000)/1000 + uma[rank]) - (fourth_penalty if rank==4 else 0)
# Typical average (score-25000)/1000 + uma for 1/2/3/4 in Hanchan is approximately (+30, +10, -10, -30).
MAJSOUL_RANKS: list[RankTier] = [
    RankTier("ms_novice_1", "majsoul", 1, "初心 1星", "铜之间", 0, 20, 0, (45, 18, -8, -20), (20, 10, 0, 0), 0, _tier_benchmarks("beginner"), "熟悉立直规则、基本牌效与役种，打满基本盘即可升星。"),
    RankTier("ms_novice_2", "majsoul", 2, "初心 2星", "铜之间", 0, 80, 0, (45, 18, -8, -20), (20, 10, 0, 0), 0, _tier_benchmarks("beginner"), "多练两面搭子与断幺平和，减少无役副露。"),
    RankTier("ms_novice_3", "majsoul", 3, "初心 3星", "铜之间", 0, 200, 0, (45, 18, -8, -20), (20, 10, 0, 0), 0, _tier_benchmarks("beginner"), "冲刺雀士：养成看宝牌与基础弃和习惯。"),
    RankTier("ms_adept_1", "majsoul", 4, "雀士 1星", "银之间", 300, 600, 0, (70, 30, -10, -50), (40, 20, 0, 0), 20, _tier_benchmarks("beginner"), "进入银之间：开始有真实 4 位扣分，面对先制立直不要无脑硬冲。"),
    RankTier("ms_adept_2", "majsoul", 5, "雀士 2星", "银之间", 400, 800, 0, (70, 30, -10, -70), (40, 20, 0, 0), 40, _tier_benchmarks("intermediate_low"), "银之间 4 位罚分加倍：优先巩固 5 块理论牌效与立直攻防平衡。"),
    RankTier("ms_adept_3", "majsoul", 6, "雀士 3星", "银之间", 500, 1000, 0, (70, 30, -10, -90), (40, 20, 0, 0), 60, _tier_benchmarks("intermediate_low"), "冲刺雀杰进金之间！银间四位合计约扣 90pt：把放铳率压进 14.8% 内、和牌率稳在 21.5%+，基本稳稳升杰。"),
    RankTier("ms_expert_1", "majsoul", 7, "雀杰 1星", "金之间", 600, 1200, 0, (110, 50, -10, -110), (80, 40, 0, 0), 80, _tier_benchmarks("intermediate_high"), "踏入金之间（牌谱屋开始自动收录）：对手提速明显，需要兼顾副露速攻与安全牌留存。"),
    RankTier("ms_expert_2", "majsoul", 8, "雀杰 2星", "金之间", 700, 1400, 0, (110, 50, -10, -130), (80, 40, 0, 0), 100, _tier_benchmarks("intermediate_high"), "金之间四位扣分已超过一位收益：减少愚形追立与低打点对攻，把和铳差拉到 +8% 以上。"),
    RankTier("ms_expert_3", "majsoul", 9, "雀杰 3星", "金之间", 1000, 2000, 0, (110, 50, -10, -150), (80, 40, 0, 0), 120, _tier_benchmarks("intermediate_high"), "冲刺雀豪进玉之间！控制吃四率 ≤ 22%、放铳率 ≤ 13.8%，学会南场看分差定攻守策略。"),
    RankTier("ms_master_1", "majsoul", 10, "雀豪 1星", "玉之间", 1400, 2800, 0, (140, 65, -10, -195), (110, 55, 0, 0), 165, _tier_benchmarks("advanced"), "初入「地狱玉」：四位约扣 195pt，必须强化立直应对、中盘兜牌与副露后的守备留安。"),
    RankTier("ms_master_2", "majsoul", 11, "雀豪 2星", "玉之间", 1600, 3200, 0, (140, 65, -10, -210), (110, 55, 0, 0), 180, _tier_benchmarks("advanced"), "玉间中段拉锯：和铳差力争 ≥ +9.5%、流局听牌率 ≥ 50%，多用 Mortal 复盘修正微妙的鸣牌与弃和。"),
    RankTier("ms_master_3", "majsoul", 12, "雀豪 3星", "玉之间", 1800, 3600, 0, (140, 65, -10, -225), (110, 55, 0, 0), 195, _tier_benchmarks("advanced"), "冲刺雀圣入王座！吃四率压进 20.5% 内、放铳率 ≤ 12.8%，重点打磨南场顺位战与 All Last 条件战。"),
    RankTier("ms_saint_1", "majsoul", 13, "雀圣 1星", "王座之间", 2000, 4000, 0, (150, 70, -10, -240), (120, 60, 0, 0), 210, _tier_benchmarks("master"), "王座之间起步：全桌高水平博弈，保持 ≤ 12% 放铳率同时兼顾副露提速与高打点手役。"),
    RankTier("ms_saint_2", "majsoul", 14, "雀圣 2星", "王座之间", 3000, 6000, 0, (150, 70, -10, -255), (120, 60, 0, 0), 225, _tier_benchmarks("master"), "王座中段：吃四率 19% 是生命线，重点审查副露后放铳与中后盘无筋对攻。"),
    RankTier("ms_saint_3", "majsoul", 15, "雀圣 3星", "王座之间", 4500, 9000, 0, (150, 70, -10, -270), (120, 60, 0, 0), 240, _tier_benchmarks("master"), "冲刺魂天！需要极低的吃四率与顶级 AI 一致率，每战每一巡的期望值积累都将拉开差距。"),
    RankTier("ms_celestial", "majsoul", 16, "魂天", "王座之间", 0, 0, 0, (150, 70, -10, -270), (120, 60, 0, 0), 240, _tier_benchmarks("master"), "雀魂巅峰魂天！"),
]

RANK_BY_ID: dict[str, RankTier] = {r.id: r for r in TENHOU_RANKS + MAJSOUL_RANKS}

# Mapping from amae-koromo level.id (10101..10601) -> our RankTier.id
MAJSOUL_LEVEL_ID_MAP: dict[int, str] = {
    10101: "ms_novice_1",
    10102: "ms_novice_2",
    10103: "ms_novice_3",
    10201: "ms_adept_1",
    10202: "ms_adept_2",
    10203: "ms_adept_3",
    10301: "ms_expert_1",
    10302: "ms_expert_2",
    10303: "ms_expert_3",
    10401: "ms_master_1",
    10402: "ms_master_2",
    10403: "ms_master_3",
    10501: "ms_saint_1",
    10502: "ms_saint_2",
    10503: "ms_saint_3",
    10601: "ms_celestial",
}


def majsoul_level_label(level_id: int) -> str:
    if level_id >= 10601:
        lv = level_id - 10600
        return f"魂天 Lv.{lv}" if lv > 1 else "魂天"
    rid = MAJSOUL_LEVEL_ID_MAP.get(level_id)
    return RANK_BY_ID[rid].name if rid and rid in RANK_BY_ID else f"段位({level_id})"


def get_rank_catalogs() -> dict[str, list[dict[str, Any]]]:
    def ser(lst: list[RankTier]) -> list[dict[str, Any]]:
        return [
            {
                "id": r.id,
                "platform": r.platform,
                "order": r.order,
                "name": r.name,
                "room": r.room,
                "init_pt": r.init_pt,
                "promo_pt": r.promo_pt,
                "min_rate": r.min_rate,
                "hanchan_pt": list(r.hanchan_pt),
            }
            for r in lst
        ]

    return {
        "tenhou": ser(TENHOU_RANKS),
        "majsoul": ser(MAJSOUL_RANKS),
    }


def _compute_stable_rank(platform: str, rank_rates: list[float], rank_avg_scores: list[int], room_hint: str) -> str:
    """Estimate stable rank (安定段位) where expected Hanchan PT ≈ 0 under the user's current placement rates."""
    if sum(rank_rates) <= 0:
        return "样本不足"
    probs = [r / 100.0 for r in rank_rates]
    p4 = probs[3]
    if p4 <= 0.001:
        return "天凤位+" if platform == "tenhou" else "魂天+"

    if platform == "tenhou":
        # Solve: p1*R1 + p2*R2 - p4 * D4 = 0 => D4 = (p1*R1 + p2*R2) / p4
        # In Tenhou: D4 = 15 * (dan + 2) for dan >= 1 (初段=45, 二段=60, ..., 十段=180)
        if room_hint == "凤凰桌":
            r1, r2 = 90.0, 45.0
        elif room_hint == "特上桌":
            r1, r2 = 75.0, 30.0
        elif room_hint == "一般桌":
            r1, r2 = 30.0, 15.0
        else:
            r1, r2 = 60.0, 15.0
        d4 = (probs[0] * r1 + probs[1] * r2) / p4
        est_dan = (d4 / 15.0) - 2.0
        if est_dan < 0.5:
            return f"约 1级~初段（{room_hint}）"
        if est_dan > 10.5:
            return f"约 十段+（{room_hint}）"
        return f"约 {est_dan:.1f} 段（{room_hint}）"

    # Majsoul: solve for sustainable 4th-place penalty given room base rewards + score/uma
    uma = [15.0, 5.0, -5.0, -15.0]
    default_scores = [40000, 30000, 20000, 10000]
    scores = rank_avg_scores if (len(rank_avg_scores) == 4 and all(s != 0 for s in rank_avg_scores)) else default_scores
    soten_uma = [(scores[i] - 25000.0) / 1000.0 + uma[i] for i in range(4)]

    room_base_map = {
        "铜之间": (20.0, 10.0, 0.0, 0.0),
        "银之间": (40.0, 20.0, 0.0, 0.0),
        "金之间": (80.0, 40.0, 0.0, 0.0),
        "玉之间": (110.0, 55.0, 0.0, 0.0),
        "王座之间": (120.0, 60.0, 0.0, 0.0),
    }
    base = room_base_map.get(room_hint, (80.0, 40.0, 0.0, 0.0))
    gross_ev = sum(probs[i] * (base[i] + soten_uma[i]) for i in range(4))
    sustainable_p4 = gross_ev / p4

    best_label = "初心"
    for r in MAJSOUL_RANKS:
        if r.ms_fourth_penalty <= sustainable_p4:
            best_label = r.name
    return f"约 {best_label}（{room_hint}）"


def evaluate_goal_progress(stats: dict[str, Any], goal: dict[str, Any]) -> dict[str, Any]:
    """Evaluate user's current career stats against their chosen rank promotion goal."""
    platform = goal.get("platform", "majsoul")
    cur_id = goal.get("current_rank_id", "ms_adept_3" if platform == "majsoul" else "tenhou_1dan")
    tgt_id = goal.get("target_rank_id", "ms_expert_1" if platform == "majsoul" else "tenhou_2dan")

    cur_rank = RANK_BY_ID.get(cur_id)
    if cur_rank is None or cur_rank.platform != platform:
        cur_rank = RANK_BY_ID["ms_adept_3" if platform == "majsoul" else "tenhou_1dan"]
    tgt_rank = RANK_BY_ID.get(tgt_id)
    if tgt_rank is None or tgt_rank.platform != platform or tgt_rank.order <= cur_rank.order:
        # Pick next tier automatically
        lst = TENHOU_RANKS if platform == "tenhou" else MAJSOUL_RANKS
        nxt = next((r for r in lst if r.order > cur_rank.order), lst[-1])
        tgt_rank = nxt

    current_pt = int(goal.get("current_pt", cur_rank.init_pt))
    promo_pt = cur_rank.promo_pt if cur_rank.promo_pt > 0 else 100
    remaining_pt = max(0, promo_pt - current_pt)
    progress_pct = round(min(100.0, max(0.0, (current_pt / promo_pt) * 100.0)), 1) if promo_pt > 0 else 100.0

    # Calculate expected Hanchan PT under current placement distribution
    total_matches = int(stats.get("total_matches", 0))
    total_kyokus = int(stats.get("total_kyokus", 0))
    rank_rates: list[float] = stats.get("rank_rates") or [0.0, 0.0, 0.0, 0.0]
    rank_avg_scores: list[int] = stats.get("rank_avg_scores") or [0, 0, 0, 0]

    ev_pt: Optional[float] = None
    est_games: Optional[int] = None
    pt_vector = list(cur_rank.hanchan_pt)
    if total_matches >= 1:
        probs = [r / 100.0 for r in rank_rates]
        if platform == "majsoul" and len(rank_avg_scores) == 4 and all(s != 0 for s in rank_avg_scores):
            uma = [15.0, 5.0, -5.0, -15.0]
            pt_vector = [
                round(cur_rank.ms_room_base[i] + (rank_avg_scores[i] - 25000.0) / 1000.0 + uma[i] - (cur_rank.ms_fourth_penalty if i == 3 else 0), 1)
                for i in range(4)
            ]
        ev_pt = round(sum(probs[i] * pt_vector[i] for i in range(4)), 1)
        if ev_pt > 0.5 and remaining_pt > 0:
            est_games = max(1, int(round(remaining_pt / ev_pt)))

    stable_rank = _compute_stable_rank(platform, rank_rates, rank_avg_scores, cur_rank.room)

    # Gap analysis against target climb benchmarks (use current rank's climb-out benchmarks, tightened if skipping multiple tiers)
    bm = dict(cur_rank.benchmarks)
    if tgt_rank.order >= cur_rank.order + 2:
        # Blend slightly harder targets if aiming multiple tiers ahead
        for k, v in tgt_rank.benchmarks.items():
            bm[k] = round((bm[k] + v) / 2.0, 2)

    has_matches = total_matches > 0
    has_kyokus = total_kyokus > 0

    def check_metric(
        key: str,
        label: str,
        value: Optional[float],
        target_str: str,
        mode: str,  # "min" | "max" | "range"
        lo: float = 0.0,
        hi: float = 0.0,
        unit: str = "%",
        drill_hint: str = "",
        drill_tab: str = "nanikiru",
    ) -> dict[str, Any]:
        if value is None:
            return {
                "key": key,
                "label": label,
                "current": "暂无",
                "target": target_str,
                "status": "nodata",
                "gap_score": 0.0,
                "delta_text": "等待局内数据",
                "drill_hint": drill_hint,
                "drill_tab": drill_tab,
            }

        fmt_val = f"{value:.2f}" if unit == "" else (f"{int(round(value)):,}" if unit == "点" else f"{value:.1f}{unit}")
        if mode == "min":
            diff = value - lo
            if diff >= 0:
                status = "pass"
                delta_text = f"超标 +{diff:.1f}{unit}" if unit != "点" else f"超标 +{int(round(diff))}"
                gap_score = 0.0
            elif diff >= -(max(1.0, lo * 0.08)):
                status = "close"
                delta_text = f"差 {abs(diff):.1f}{unit}" if unit != "点" else f"差 {int(round(abs(diff)))}"
                gap_score = abs(diff) / max(1.0, lo)
            else:
                status = "gap"
                delta_text = f"落后 {abs(diff):.1f}{unit}" if unit != "点" else f"落后 {int(round(abs(diff)))}"
                gap_score = abs(diff) / max(1.0, lo) * 2.0
        elif mode == "max":
            diff = hi - value
            if diff >= 0:
                status = "pass"
                delta_text = f"优于目标 {diff:.2f}{unit}" if unit == "" else (f"优于目标 {int(round(diff))}" if unit == "点" else f"优于目标 {diff:.1f}{unit}")
                gap_score = 0.0
            elif abs(diff) <= max(0.08, hi * 0.08):
                status = "close"
                delta_text = f"略高 +{abs(diff):.2f}{unit}" if unit == "" else (f"略高 +{int(round(abs(diff)))}" if unit == "点" else f"略高 +{abs(diff):.1f}{unit}")
                gap_score = abs(diff) / max(1.0, hi)
            else:
                status = "gap"
                delta_text = f"超出 +{abs(diff):.2f}{unit}" if unit == "" else (f"超出 +{int(round(abs(diff)))}" if unit == "点" else f"超出 +{abs(diff):.1f}{unit}")
                gap_score = abs(diff) / max(1.0, hi) * 2.2
        else:  # range
            if lo <= value <= hi:
                status = "pass"
                delta_text = "处于理想区间"
                gap_score = 0.0
            elif value < lo:
                diff = lo - value
                status = "close" if diff <= 2.5 else "gap"
                delta_text = f"偏低 -{diff:.1f}{unit}"
                gap_score = diff / max(1.0, lo)
            else:
                diff = value - hi
                status = "close" if diff <= 3.0 else "gap"
                delta_text = f"偏高 +{diff:.1f}{unit}"
                gap_score = diff / max(1.0, hi)

        return {
            "key": key,
            "label": label,
            "current": fmt_val,
            "target": target_str,
            "status": status,
            "gap_score": round(gap_score, 3),
            "delta_text": delta_text,
            "drill_hint": drill_hint,
            "drill_tab": drill_tab,
        }

    checks: list[dict[str, Any]] = [
        check_metric(
            "avg_rank", "平均顺位",
            float(stats["avg_rank"]) if has_matches else None,
            f"≤ {bm['avg_rank_max']:.2f}", "max", hi=bm["avg_rank_max"], unit="",
            drill_hint="南场顺位攻防决定均顺，建议在「实战何切」切换「仅南场」专练。",
            drill_tab="nanikiru",
        ),
        check_metric(
            "last_rate", "吃四率",
            float(stats["rank_rates"][3]) if has_matches else None,
            f"≤ {bm['last_rate_max']:.1f}%", "max", hi=bm["last_rate_max"], unit="%",
            drill_hint="吃四是升段最大杀手！重点练立直应对、安全牌留存与南场避四弃和。",
            drill_tab="nanikiru",
        ),
        check_metric(
            "win_rate", "和牌率",
            float(stats["win_rate"]) if has_kyokus else None,
            f"≥ {bm['win_rate_min']:.1f}%", "min", lo=bm["win_rate_min"], unit="%",
            drill_hint="和牌率偏低通常源于五块理论不熟或切牌漏进张，建议刷「早巡牌效何切」+「清一色多面听」。",
            drill_tab="chinitsu",
        ),
        check_metric(
            "deal_in_rate", "放铳率",
            float(stats["deal_in_rate"]) if has_kyokus else None,
            f"≤ {bm['deal_in_rate_max']:.1f}%", "max", hi=bm["deal_in_rate_max"], unit="%",
            drill_hint="放铳率偏高是最立竿见影的涨分点！开启「高压立直何切」强化现物/筋/壁弃和纪律。",
            drill_tab="nanikiru",
        ),
        check_metric(
            "win_minus_dealin", "和铳差（和-铳）",
            float(stats["win_minus_dealin"]) if has_kyokus else None,
            f"≥ +{bm['win_minus_dealin_min']:.1f}%", "min", lo=bm["win_minus_dealin_min"], unit="%",
            drill_hint="和铳差是衡量综合攻防实力的黄金指标，同步提牌效 + 降放铳即可快速拉升。",
            drill_tab="nanikiru",
        ),
        check_metric(
            "riichi_rate", "立直率",
            float(stats["riichi_rate"]) if has_kyokus else None,
            f"{bm['riichi_rate_min']:.0f}% ~ {bm['riichi_rate_max']:.0f}%", "range",
            lo=bm["riichi_rate_min"], hi=bm["riichi_rate_max"], unit="%",
            drill_hint="门前好型听牌果断先制立直，避免无谓默听浪费里宝与压制力。",
            drill_tab="nanikiru",
        ),
        check_metric(
            "call_rate", "副露率",
            float(stats["call_rate"]) if has_kyokus else None,
            f"{bm['call_rate_min']:.0f}% ~ {bm['call_rate_max']:.0f}%", "range",
            lo=bm["call_rate_min"], hi=bm["call_rate_max"], unit="%",
            drill_hint="控制副露质量：役牌/断幺带宝牌可积极提速，无打点愚形副露易变短手放铳。",
            drill_tab="nanikiru",
        ),
        check_metric(
            "avg_win_points", "平均和牌打点",
            float(stats["avg_win_points"]) if (has_kyokus and stats.get("avg_win_points", 0) > 0) else None,
            f"≥ {int(bm['avg_win_points_min']):,}点", "min", lo=bm["avg_win_points_min"], unit="点",
            drill_hint="打点偏轻时注意保留赤宝/宝牌周边与平和三色手役，并用「番符心算」建立打点条件感。",
            drill_tab="score",
        ),
        check_metric(
            "avg_deal_in_points", "平均放铳失点",
            float(stats["avg_deal_in_points"]) if (has_kyokus and stats.get("avg_deal_in_points", 0) > 0) else None,
            f"≤ {int(bm['avg_deal_in_points_max']):,}点", "max", hi=bm["avg_deal_in_points_max"], unit="点",
            drill_hint="大铳往往来自对亲家立直或高宝牌副露硬推无筋中张，高打点警报下优先兜牌。",
            drill_tab="nanikiru",
        ),
        check_metric(
            "draw_tenpai_rate", "流局听牌率",
            float(stats["draw_tenpai_rate"]) if (has_kyokus and stats.get("draw_tenpai_rate", 0) > 0) else None,
            f"≥ {bm['draw_tenpai_min']:.0f}%", "min", lo=bm["draw_tenpai_min"], unit="%",
            drill_hint="后盘在无立直威胁时积极做形式听牌，每局 1500~3000 点的流局听牌差对升段极其关键。",
            drill_tab="nanikiru",
        ),
    ]

    passed_count = sum(1 for c in checks if c["status"] == "pass")
    evaluated_count = sum(1 for c in checks if c["status"] != "nodata")
    bottlenecks = sorted(
        [c for c in checks if c["status"] in ("gap", "close")],
        key=lambda x: x["gap_score"],
        reverse=True,
    )[:3]

    # Build targeted promotion prescription
    action_plan: list[dict[str, str]] = [
        {
            "title": f"{cur_rank.name} → {tgt_rank.name}（{cur_rank.room}）核心策略",
            "detail": cur_rank.strategy_focus,
            "drill_tab": "nanikiru",
        }
    ]
    for b in bottlenecks:
        if b["drill_hint"]:
            action_plan.append({
                "title": f"优先修复：{b['label']}（当前 {b['current']} / 目标 {b['target']}）",
                "detail": b["drill_hint"],
                "drill_tab": b["drill_tab"],
            })

    if not bottlenecks and evaluated_count >= 5:
        action_plan.append({
            "title": "核心指标已全面达标！",
            "detail": f"你的攻防数据已经达到 {tgt_rank.name} 升段线，保持心态稳定、堆积有效半庄数即可顺利晋级；继续用 Mortal 复盘消灭单局恶手冲击更高段位！",
            "drill_tab": "nanikiru",
        })

    return {
        "platform": platform,
        "platform_label": "天凤" if platform == "tenhou" else "雀魂",
        "current_rank": {
            "id": cur_rank.id,
            "name": cur_rank.name,
            "room": cur_rank.room,
            "init_pt": cur_rank.init_pt,
            "promo_pt": cur_rank.promo_pt,
            "min_rate": cur_rank.min_rate,
        },
        "target_rank": {
            "id": tgt_rank.id,
            "name": tgt_rank.name,
            "room": tgt_rank.room,
            "min_rate": tgt_rank.min_rate,
        },
        "current_pt": current_pt,
        "promo_pt": promo_pt,
        "remaining_pt": remaining_pt,
        "progress_pct": progress_pct,
        "hanchan_pt_vector": pt_vector,
        "ev_pt_per_game": ev_pt,
        "estimated_games_to_promote": est_games,
        "stable_rank_estimate": stable_rank,
        "passed_count": passed_count,
        "evaluated_count": evaluated_count,
        "gap_checks": checks,
        "action_plan": action_plan,
    }
