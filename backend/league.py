"""Pro Mahjong League Engine (雀道职业联赛).

Supports:
- 6 selectable rulesets (M-League, 最高位战, 日本职业麻将联盟·公式规则/凤凰战, 全国雀庄公式战, 天凤, 雀魂)
- 100% real neural/search AI model opponents (Mortal weights x Q-value/temperature personas + Akochan custom tactics)
- Named pro players, balanced round-robin table draws (卓组), real-model background NPC table simulation,
  live pt standings (滚榜) with tie-splitting & JPML floating Uma (沈浮马), and optional Top-4 Finals (决定战).
"""

from __future__ import annotations

import asyncio
import json
import random
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Literal, Optional

import riichi_engine
from pydantic import BaseModel, Field
from riichi_engine import ActionType, RuleConfig

from backend.engines.akochan_engine import AKOCHAN_PRESETS, probe_akochan
from backend.engines.epsilon_engine import probe_epsilon
from backend.engines.mikiri_engine import MIKIRI_PRESETS, probe_mikiri
from backend.engines.mortal_engine import MORTAL_PERSONAS, discover_mortal_models, probe_mortal, split_mortal_engine_id
from backend.engines.pxr_engine import probe_pxr
from backend.engines.registry import create_seat_engine, get_engine_display_name

PROJECT_ROOT = Path(__file__).resolve().parents[1]
LEAGUES_PATH = PROJECT_ROOT / "data" / "leagues.json"

LeagueRuleId = Literal[
    "mleague",
    "saikouisen",
    "jpml_a",
    "parlor_official",
    "tenhou",
    "majsoul",
]

# ---------------------------------------------------------------------------
# 6 Official League Rulesets (RuleConfig + pt/Uma Settlement Specification)
# ---------------------------------------------------------------------------

LEAGUE_RULESETS: dict[str, dict[str, Any]] = {
    "mleague": {
        "id": "mleague",
        "name": "M-League 规则",
        "short": "M-League",
        "start_score": 25000,
        "return_score": 30000,
        "akadora": True,
        "ippatsu": True,
        "uradora": True,
        "kiriage_mangan": True,
        "tobi": False,
        "head_bump": True,
        "uma_type": "fixed",
        "uma": [30.0, 10.0, -10.0, -30.0],  # +20 oka -> +50/+10/-10/-30
        "uma_label": "10-30（含返点 +50/+10/-10/-30）",
        "summary": "25,000起/30,000返 · 有赤宝 · 切上满贯 · 无击飞 · 头跳 · 10-30马点",
        "tags": ["有赤宝", "切上满贯", "头跳", "无击飞"],
    },
    "saikouisen": {
        "id": "saikouisen",
        "name": "最高位战规则",
        "short": "最高位战",
        "start_score": 30000,
        "return_score": 30000,
        "akadora": False,
        "ippatsu": True,
        "uradora": True,
        "kiriage_mangan": True,
        "tobi": False,
        "head_bump": False,
        "uma_type": "fixed",
        "uma": [30.0, 10.0, -10.0, -30.0],
        "uma_label": "10-30（+30/+10/-10/-30）",
        "summary": "30,000起/30,000返 · 无赤宝 · 有一发里宝 · 切上满贯 · 无击飞 · 10-30马点",
        "tags": ["无赤宝", "切上满贯", "有一发里宝", "无击飞"],
    },
    "jpml_a": {
        "id": "jpml_a",
        "name": "日本职业麻将联盟 · 公式规则（凤凰战）",
        "short": "联盟公式A",
        "start_score": 30000,
        "return_score": 30000,
        "akadora": False,
        "ippatsu": False,
        "uradora": False,
        "kiriage_mangan": False,
        "tobi": False,
        "head_bump": True,
        "uma_type": "jpml_float",
        "uma": [12.0, -1.0, -3.0, -8.0],  # Representative (actual uses 沈浮马)
        "uma_label": "沈浮马（1浮+12/-1/-3/-8 · 2浮+8/+4/-4/-8 · 3浮+8/+3/+1/-12）",
        "summary": "30,000起/30,000返 · 无赤/无一发/无里宝 · 头跳 · 经典沈浮马点",
        "tags": ["无赤宝", "无一发无里宝", "沈浮马点", "头跳"],
    },
    "parlor_official": {
        "id": "parlor_official",
        "name": "全国雀庄公式战规则（全雀公）",
        "short": "全国雀庄公式",
        "start_score": 25000,
        "return_score": 30000,
        "akadora": True,
        "ippatsu": True,
        "uradora": True,
        "kiriage_mangan": False,
        "tobi": True,
        "head_bump": False,
        "uma_type": "fixed",
        "uma": [30.0, 10.0, -10.0, -30.0],
        "uma_label": "10-30（含返点 +50/+10/-10/-30）",
        "summary": "25,000起/30,000返 · 3赤宝 · 有一发里宝 · 有击飞 · 10-30马点",
        "tags": ["3赤宝", "有击飞", "无西入", "10-30马点"],
    },
    "tenhou": {
        "id": "tenhou",
        "name": "天凤标准规则",
        "short": "天凤标准",
        "start_score": 25000,
        "return_score": 30000,
        "akadora": True,
        "ippatsu": True,
        "uradora": True,
        "kiriage_mangan": False,
        "tobi": True,
        "head_bump": False,
        "uma_type": "fixed",
        "uma": [20.0, 10.0, -10.0, -20.0],
        "uma_label": "10-20（含返点 +40/+10/-10/-20）",
        "summary": "25,000起/30,000返 · 3赤宝 · 有击飞 · 有西入 · 10-20马点",
        "tags": ["3赤宝", "有击飞", "有西入", "10-20马点"],
    },
    "majsoul": {
        "id": "majsoul",
        "name": "雀魂现代规则",
        "short": "雀魂规则",
        "start_score": 25000,
        "return_score": 30000,
        "akadora": True,
        "ippatsu": True,
        "uradora": True,
        "kiriage_mangan": False,
        "tobi": True,
        "head_bump": False,
        "uma_type": "fixed",
        "uma": [20.0, 10.0, -10.0, -20.0],
        "uma_label": "10-20（含返点 +40/+10/-10/-20）",
        "summary": "25,000起/30,000返 · 3赤宝 · 支持双倍役满 · 有击飞 · 10-20马点",
        "tags": ["3赤宝", "双倍役满", "有击飞", "10-20马点"],
    },
}


def build_rust_rule_for_preset(rule_preset: str, mode: str) -> RuleConfig:
    if rule_preset == "mleague":
        return RuleConfig.mleague(mode)
    if rule_preset == "majsoul":
        return RuleConfig.majsoul(mode)
    if rule_preset == "saikouisen":
        return RuleConfig.saikouisen(mode)
    if rule_preset == "jpml_a":
        return RuleConfig.jpml_a(mode)
    if rule_preset == "parlor_official":
        return RuleConfig.parlor_official(mode)
    return RuleConfig.tenhou(mode)


def compute_league_table_pts(
    scores: list[int],
    ranks: list[int],
    rule_preset: str,
) -> list[float]:
    """Compute official league pt (to 0.1 precision) with authentic tie-splitting & JPML 沈浮马."""
    spec = LEAGUE_RULESETS.get(rule_preset) or LEAGUE_RULESETS["mleague"]
    start_score = int(spec["start_score"])
    return_score = int(spec["return_score"])
    oka_total = (return_score - start_score) * 4 / 1000.0

    # Order seats by final score descending (tie-broken by engine rank ascending)
    order = sorted(range(4), key=lambda s: (-scores[s], ranks[s]))

    # Determine slot-level bonus (Oka + Uma) for positions 0..3
    if spec["uma_type"] == "jpml_float":
        float_cnt = sum(1 for sc in scores if sc >= return_score)
        if float_cnt == 1:
            slot_bonus = [12.0, -1.0, -3.0, -8.0]
        elif float_cnt == 2:
            slot_bonus = [8.0, 4.0, -4.0, -8.0]
        elif float_cnt == 3:
            slot_bonus = [8.0, 3.0, 1.0, -12.0]
        else:
            slot_bonus = [0.0, 0.0, 0.0, 0.0]
    else:
        uma = list(spec["uma"])
        slot_bonus = [uma[0] + oka_total, uma[1], uma[2], uma[3]]

    # Split bonuses equally across exact score ties!
    seat_bonus = [0.0, 0.0, 0.0, 0.0]
    i = 0
    while i < 4:
        j = i + 1
        while j < 4 and scores[order[j]] == scores[order[i]]:
            j += 1
        shared = sum(slot_bonus[i:j]) / float(j - i)
        for k in range(i, j):
            seat_bonus[order[k]] = shared
        i = j

    pts = [
        round(((scores[s] - return_score) / 1000.0) + seat_bonus[s], 1)
        for s in range(4)
    ]
    # Keep exact zero-sum to 0.1 pt (assign any 0.1 floating rounding residual to rank 1)
    residual = round(-sum(pts), 1)
    if abs(residual) > 0.0 and abs(residual) <= 0.3:
        pts[order[0]] = round(pts[order[0]] + residual, 1)
    return pts


def compute_projected_league_pts(
    scores: list[int],
    riichi_sticks: int,
    rule_preset: str,
    first_dealer: int = 0,
) -> tuple[list[float], list[int]]:
    """Compute hypothetical table pts & ranks if the match ended right now with `(scores, riichi_sticks)`.

    Per official pro rules, any leftover riichi sticks on the table after a draw go to the current 1st place
    (breaking ties by starting-dealer distance), ensuring exact zero-sum pt projection.
    """
    eff_scores = [int(x) for x in scores]
    order = sorted(range(4), key=lambda s: (-eff_scores[s], (s - first_dealer) % 4))
    if riichi_sticks > 0:
        eff_scores[order[0]] += int(riichi_sticks) * 1000
        order = sorted(range(4), key=lambda s: (-eff_scores[s], (s - first_dealer) % 4))
    eff_ranks = [0, 0, 0, 0]
    for rk_idx, s in enumerate(order, start=1):
        eff_ranks[s] = rk_idx
    pts = compute_league_table_pts(eff_scores, eff_ranks, rule_preset)
    return pts, eff_ranks


# ---------------------------------------------------------------------------
# Curated Named Pro Roster (100% Real Models: Mortal Personas + Akochan Tactics)
# ---------------------------------------------------------------------------

PRO_NPC_TEMPLATES: list[dict[str, str]] = [
    {"id": "npc_01", "name": "陈默", "style_tag": "王道均衡", "engine_id": "mortal_v4_582k"},
    {"id": "npc_02", "name": "林骁", "style_tag": "天凤避四", "engine_id": "mikiri_c"},
    {"id": "npc_03", "name": "陆知行", "style_tag": "注意力派", "engine_id": "pxr_7m"},
    {"id": "npc_04", "name": "周烈", "style_tag": "纯自博弈", "engine_id": "epsilon_prism"},
    {"id": "npc_05", "name": "沈清河", "style_tag": "鸣牌速攻", "engine_id": "mortal_v4_582k@speed_call"},
    {"id": "npc_06", "name": "苏晚晴", "style_tag": "半庄特化", "engine_id": "mikiri_h"},
    {"id": "npc_07", "name": "顾明远", "style_tag": "最高位10-30", "engine_id": "akochan_saikouisen"},
    {"id": "npc_08", "name": "许嘉宁", "style_tag": "门清重炮", "engine_id": "mortal_v4_298k@menzen_cannon"},
    {"id": "npc_09", "name": "叶青锋", "style_tag": "争一强攻", "engine_id": "mikiri_a"},
    {"id": "npc_10", "name": "赵磐石", "style_tag": "铁壁低铳", "engine_id": "akochan_iron_wall"},
    {"id": "npc_11", "name": "韩震宇", "style_tag": "乱战激进", "engine_id": "mortal@chaos_aggro"},
    {"id": "npc_12", "name": "唐锦书", "style_tag": "均衡标准", "engine_id": "mikiri_b"},
    {"id": "npc_13", "name": "江阔", "style_tag": "副露快攻", "engine_id": "akochan_furo_speed"},
    {"id": "npc_14", "name": "宋轻舟", "style_tag": "默听暗杀", "engine_id": "mortal_v4_298k@dama_sniper"},
    {"id": "npc_15", "name": "程安澜", "style_tag": "雀魂玉间", "engine_id": "akochan_majsoul"},
]


def extract_table_match_stats(mjai_log: Optional[list[dict[str, Any]]]) -> list[dict[str, int]]:
    """Extract per-seat hand-level pro mahjong statistics from a table's MJAI event log."""
    stats = [
        {
            "kyokus": 0,
            "wins": 0,
            "tsumo_wins": 0,
            "dama_wins": 0,
            "deal_ins": 0,
            "riichis": 0,
            "riichi_wins": 0,
            "furo_kyokus": 0,
            "win_points_sum": 0,
            "deal_in_points_sum": 0,
            "mangan_plus": 0,
            "yakuman_count": 0,
        }
        for _ in range(4)
    ]
    if not mjai_log:
        return stats

    in_kyoku = False
    k_riichi = [False, False, False, False]
    k_called = [False, False, False, False]
    k_dealt_in = [False, False, False, False]

    def _flush_kyoku() -> None:
        if not in_kyoku:
            return
        for s in range(4):
            stats[s]["kyokus"] += 1
            if k_riichi[s]:
                stats[s]["riichis"] += 1
            if k_called[s]:
                stats[s]["furo_kyokus"] += 1

    for ev in mjai_log:
        t = ev.get("type")
        if t == "start_kyoku":
            _flush_kyoku()
            in_kyoku = True
            k_riichi = [False, False, False, False]
            k_called = [False, False, False, False]
            k_dealt_in = [False, False, False, False]
        elif t == "reach_accepted":
            a = int(ev.get("actor", -1))
            if 0 <= a < 4:
                k_riichi[a] = True
        elif t in ("chi", "pon", "daiminkan"):
            a = int(ev.get("actor", -1))
            if 0 <= a < 4:
                k_called[a] = True
        elif t == "hora":
            a = int(ev.get("actor", -1))
            tgt = int(ev.get("target", a))
            deltas = ev.get("deltas") or [0, 0, 0, 0]
            if 0 <= a < 4:
                stats[a]["wins"] += 1
                if tgt == a:
                    stats[a]["tsumo_wins"] += 1
                if k_riichi[a]:
                    stats[a]["riichi_wins"] += 1
                elif not k_called[a]:
                    stats[a]["dama_wins"] += 1
                gain = max(0, int(deltas[a])) if a < len(deltas) else 0
                stats[a]["win_points_sum"] += gain
                if gain >= 7700:
                    stats[a]["mangan_plus"] += 1
                if gain >= 32000:
                    stats[a]["yakuman_count"] += 1
            if 0 <= tgt < 4 and tgt != a:
                loss = abs(min(0, int(deltas[tgt]))) if tgt < len(deltas) else 0
                stats[tgt]["deal_in_points_sum"] += loss
                if not k_dealt_in[tgt]:
                    k_dealt_in[tgt] = True
                    stats[tgt]["deal_ins"] += 1

    _flush_kyoku()
    return stats


def _pct1(num: float, den: float) -> float:
    return round((num / den) * 100.0, 1) if den > 0 else 0.0


def extract_score_timeline(
    mjai_log: Optional[list[dict[str, Any]]],
    final_scores: list[int],
    start_score: int = 25000,
) -> list[dict[str, Any]]:
    """Extract M-League-style per-kyoku 4-player score progression timeline from MJAI event log."""
    wind_zh = {"E": "东", "S": "南", "W": "西", "N": "北"}
    knum_zh = {1: "一", 2: "二", 3: "三", 4: "四"}

    if not mjai_log:
        return [
            {"label": "开局", "full_label": "开局配点", "scores": [start_score] * 4, "event": "start"},
            {"label": "终局", "full_label": "终局结算", "scores": [int(x) for x in final_scores], "event": "end"},
        ]

    timeline: list[dict[str, Any]] = []
    cur_short = ""
    cur_full = ""
    cur_event = "ryukyoku"

    for ev in mjai_log:
        t = ev.get("type")
        if t == "start_kyoku":
            sc = [int(x) for x in (ev.get("scores") or [start_score] * 4)]
            if not timeline:
                timeline.append({
                    "label": "开局",
                    "full_label": "开局配点",
                    "scores": sc,
                    "event": "start",
                })
            else:
                timeline.append({
                    "label": cur_short or f"第{len(timeline)}局",
                    "full_label": cur_full or cur_short,
                    "scores": sc,
                    "event": cur_event,
                })
            bk = wind_zh.get(str(ev.get("bakaze", "E")), "东")
            kn = int(ev.get("kyoku", 1))
            hb = int(ev.get("honba", 0))
            cur_short = f"{bk}{kn}" + (f"·{hb}本" if hb > 0 else "")
            cur_full = f"{bk}{knum_zh.get(kn, str(kn))}局" + (f" {hb}本场" if hb > 0 else "")
            cur_event = "ryukyoku"
        elif t == "hora":
            cur_event = "hora"

    if not timeline:
        timeline.append({
            "label": "开局",
            "full_label": "开局配点",
            "scores": [start_score] * 4,
            "event": "start",
        })
    timeline.append({
        "label": cur_short or "终局",
        "full_label": f"{cur_full}（终局）" if cur_full else "终局结算",
        "scores": [int(x) for x in final_scores],
        "event": cur_event,
    })
    return timeline


def list_league_model_options() -> list[dict[str, Any]]:
    """List ALL available real model + persona combinations selectable for League NPCs (no heuristic bots)."""
    options: list[dict[str, Any]] = []
    mortal_models = [m for m in discover_mortal_models() if m["available"]]
    for m in mortal_models:
        base_id = m["engine_id"]
        base_short = m["name"].split("（")[0]
        for p_key, p_cfg in MORTAL_PERSONAS.items():
            eid = base_id if p_key == "balanced" else f"{base_id}@{p_key}"
            options.append({
                "engine_id": eid,
                "family": "mortal",
                "name": f"{base_short} · {p_cfg['name']}",
                "style_tag": p_cfg["tag"],
                "description": f"{m['name']} + {p_cfg['description']}",
            })

    for pid, preset in MIKIRI_PRESETS.items():
        mk_ok, _ = probe_mikiri(pid)
        if mk_ok:
            options.append({
                "engine_id": pid,
                "family": "mikiri",
                "name": preset["name"],
                "style_tag": preset["tag"],
                "description": preset["description"],
            })

    pxr_ok, _ = probe_pxr()
    if pxr_ok:
        options.append({
            "engine_id": "pxr_7m",
            "family": "pxr",
            "name": "PxR-7M v1.2（注意力架构）",
            "style_tag": "注意力派",
            "description": "Player×River 交叉注意力网络（7M 参数），读取四家牌河时序与对局攻防形态。",
        })

    eps_ok, _ = probe_epsilon()
    if eps_ok:
        options.append({
            "engine_id": "epsilon_prism",
            "family": "epsilon",
            "name": "Epsilon-Prism v760（纯自博弈）",
            "style_tag": "纯自博弈",
            "description": "4860 万半庄纯自博弈强化学习模型（PRISM 顺位价值头），棋风独立于人类牌谱。",
        })

    ako_ok, _ = probe_akochan()
    if ako_ok:
        for pid, preset in AKOCHAN_PRESETS.items():
            options.append({
                "engine_id": pid,
                "family": "akochan",
                "name": preset["name"],
                "style_tag": preset.get("tag", "Akochan"),
                "description": preset["description"],
            })
    return options


def _resolve_valid_model_id(preferred: str, available_ids: list[str]) -> str:
    if preferred in available_ids:
        return preferred
    # If preferred is a mortal persona whose base isn't installed, keep persona on first installed mortal!
    if preferred.startswith("mortal"):
        _, persona = split_mortal_engine_id(preferred)
        first_mortal = next((eid for eid in available_ids if eid.startswith("mortal") and "@" not in eid), None)
        if first_mortal:
            cand = first_mortal if (not persona or persona == "balanced") else f"{first_mortal}@{persona}"
            if cand in available_ids:
                return cand
            return first_mortal
    for prefix in ("mikiri", "pxr", "epsilon", "akochan"):
        if preferred.startswith(prefix):
            first_match = next((eid for eid in available_ids if eid.startswith(prefix)), None)
            if first_match:
                return first_match
    return available_ids[0] if available_ids else "mortal"


def build_default_roster(num_players: int, human_name: str = "你") -> list[dict[str, Any]]:
    avail_opts = list_league_model_options()
    avail_ids = [o["engine_id"] for o in avail_opts]
    opt_by_id = {o["engine_id"]: o for o in avail_opts}

    roster: list[dict[str, Any]] = [
        {
            "player_id": "human",
            "name": (human_name or "你").strip() or "你",
            "is_human": True,
            "engine_id": "human",
            "engine_label": "亲自出牌",
            "style_tag": "参赛选手",
        }
    ]
    need = max(3, min(15, num_players - 1))
    for tpl in PRO_NPC_TEMPLATES[:need]:
        eid = _resolve_valid_model_id(tpl["engine_id"], avail_ids)
        opt = opt_by_id.get(eid)
        roster.append({
            "player_id": tpl["id"],
            "name": tpl["name"],
            "is_human": False,
            "engine_id": eid,
            "engine_label": opt["name"] if opt else get_engine_display_name(eid),
            "style_tag": opt["style_tag"] if opt else tpl["style_tag"],
        })
    return roster


# ---------------------------------------------------------------------------
# Balanced Round-Robin Table Draw (卓组编排)
# ---------------------------------------------------------------------------

def generate_balanced_schedule(
    player_ids: list[str],
    num_rounds: int,
    seed: str,
) -> list[list[list[str]]]:
    """Generate `num_rounds` balanced 4-player table draws minimizing repeat pairings."""
    rng = random.Random(seed)
    n = len(player_ids)
    assert n % 4 == 0 and n >= 4, "League size must be a multiple of 4"
    num_tables = n // 4

    pair_counts: dict[tuple[str, str], int] = {}

    def pair_key(a: str, b: str) -> tuple[str, str]:
        return (a, b) if a < b else (b, a)

    def draw_cost(tables: list[list[str]]) -> int:
        cost = 0
        for tbl in tables:
            for i in range(4):
                for j in range(i + 1, 4):
                    c = pair_counts.get(pair_key(tbl[i], tbl[j]), 0)
                    cost += c * c * 10 + c
        return cost

    schedule: list[list[list[str]]] = []
    for _ in range(num_rounds):
        best_tables: Optional[list[list[str]]] = None
        best_cost = 10**9
        for _attempt in range(80):
            shuffled = list(player_ids)
            rng.shuffle(shuffled)
            tables = [shuffled[t * 4 : (t + 1) * 4] for t in range(num_tables)]
            c = draw_cost(tables)
            if c < best_cost:
                best_cost = c
                best_tables = tables
                if c == 0:
                    break
        assert best_tables is not None
        # Put human's table first (table index 0) and randomize seating order inside each table
        human_t_idx = next((ti for ti, tbl in enumerate(best_tables) if "human" in tbl), 0)
        if human_t_idx != 0:
            best_tables[0], best_tables[human_t_idx] = best_tables[human_t_idx], best_tables[0]
        # Inside human's table, put human at seat 0 (bottom view); dealer still rolls randomly!
        if "human" in best_tables[0]:
            others = [p for p in best_tables[0] if p != "human"]
            rng.shuffle(others)
            best_tables[0] = ["human"] + others
        for tbl in best_tables:
            for i in range(4):
                for j in range(i + 1, 4):
                    pk = pair_key(tbl[i], tbl[j])
                    pair_counts[pk] = pair_counts.get(pk, 0) + 1
        schedule.append(best_tables)

    return schedule


# ---------------------------------------------------------------------------
# Real-Model Background NPC Table Runner
# ---------------------------------------------------------------------------

async def simulate_real_model_npc_table(
    *,
    table_player_ids: list[str],
    roster_by_id: dict[str, dict[str, Any]],
    rule_preset: str,
    mode: str,
    seed: str,
    on_progress: Optional[Any] = None,
) -> dict[str, Any]:
    """Play a COMPLETE Hanchan / East match with 4 REAL AI models (Mortal / PersonaMortal / Akochan)."""
    from backend.game_manager import _match_mjai_to_legal, mask_event_for_player

    rule = build_rust_rule_for_preset(rule_preset, mode)
    akadora = bool(rule.akadora)
    env = riichi_engine.RiichiEnv(
        game_mode=mode,
        seed=seed,
        rule=rule,
        random_first_dealer=True,
    )
    obs_dict = env.reset()

    ai_mode = "4p-red-half" if mode == "4p-red-half" else "4p-red-east"
    def _build_npc_engines() -> list[Any]:
        built = []
        for seat, pid in enumerate(table_player_ids):
            eid = roster_by_id[pid]["engine_id"]
            try:
                eng = create_seat_engine(eid, player_id=seat, game_mode=ai_mode, akadora=akadora, fast_base=True)
            except Exception:
                # Fallback to default installed mortal if a specific model fails
                eng = create_seat_engine("mortal", player_id=seat, game_mode=ai_mode, akadora=akadora, fast_base=True)
            built.append(eng)
        return built

    seat_engines = await asyncio.to_thread(_build_npc_engines)

    cursors = [0, 0, 0, 0]
    full_log: list[dict[str, Any]] = []
    env_cursor = 0
    wind_zh = {0: "东", 1: "南", 2: "西", 3: "北"}
    base_kyokus = 8.0 if mode == "4p-red-half" else 4.0
    last_prog_key = ("", -1)
    last_pct = 3

    try:
        steps = 0
        while not env.done() and steps < 6000:
            raw_slice = json.loads(env.mjai_log_slice_json(env_cursor))
            if raw_slice:
                full_log.extend(raw_slice)
                env_cursor += len(raw_slice)

            if on_progress is not None:
                rw_i = int(env.round_wind)
                ki = int(env.kyoku_idx)
                hb = int(env.honba)
                rem = int(env.remaining_tiles)
                k_pos = min(float(rw_i * 4 + ki), base_kyokus - 0.15)
                in_kyoku = max(0.0, min(1.0, (70.0 - rem) / 70.0))
                raw_pct = int(round(((k_pos + in_kyoku) / base_kyokus) * 95.0))
                pct = max(last_pct, min(96, max(3, raw_pct)))
                last_pct = pct
                hb_str = f" {hb}本" if hb > 0 else ""
                k_lbl = f"{wind_zh.get(rw_i, '东')}{ki + 1}局{hb_str} · 余{rem}张"
                prog_key = (f"{rw_i}-{ki}-{hb}", pct)
                if prog_key != last_prog_key:
                    last_prog_key = prog_key
                    on_progress(k_lbl, pct)

            acts: dict[int, Any] = {}
            for seat, obs in obs_dict.items():
                new_evs = [
                    mask_event_for_player(ev, seat, strip_aka=(not akadora))
                    for ev in full_log[cursors[seat] :]
                ]
                cursors[seat] = len(full_log)
                dec = await seat_engines[seat].feed_events(new_evs, need_action=True, obs=obs)
                mjai = dec.action_mjai if dec is not None else {"type": "none"}
                acts[seat] = _match_mjai_to_legal(obs, mjai)

            obs_dict = env.step(acts)
            steps += 1
            # Yield cleanly to event loop so the user's live table stays 100% lag-free
            if steps % 6 == 0:
                await asyncio.sleep(0)

        # Flush any trailing MJAI events (final hora / end_kyoku) so hand stats are 100% complete
        tail_slice = json.loads(env.mjai_log_slice_json(env_cursor))
        if tail_slice:
            full_log.extend(tail_slice)

        scores = [int(x) for x in env.scores()]
        ranks = [int(r) for r in env.ranks()]
        pts = compute_league_table_pts(scores, ranks, rule_preset)
        seat_stats = extract_table_match_stats(full_log)
        spec_start = int((LEAGUE_RULESETS.get(rule_preset) or LEAGUE_RULESETS["mleague"])["start_score"])
        score_timeline = extract_score_timeline(full_log, scores, start_score=spec_start)
        return {
            "player_ids": list(table_player_ids),
            "names": [roster_by_id[pid]["name"] for pid in table_player_ids],
            "engine_labels": [roster_by_id[pid]["engine_label"] for pid in table_player_ids],
            "scores": scores,
            "ranks": ranks,
            "pts": pts,
            "seat_stats": seat_stats,
            "score_timeline": score_timeline,
            "steps": steps,
        }
    finally:
        for eng in seat_engines:
            try:
                await eng.close()
            except Exception:
                pass


# ---------------------------------------------------------------------------
# Request Config & Persistent League Store (`data/leagues.json`)
# ---------------------------------------------------------------------------

class LeaguePlayerCustom(BaseModel):
    player_id: Optional[str] = None
    name: str
    engine_id: str


class LeagueCreateConfig(BaseModel):
    title: str = "雀道职业个人联赛"
    human_name: str = "你"
    rule_preset: LeagueRuleId = "mleague"
    mode: Literal["4p-red-half", "4p-red-east"] = "4p-red-half"
    num_players: Literal[8, 12, 16] = 8
    regular_rounds: int = 8  # Regular season rounds (1 Hanchan per round per player)
    has_finals: bool = True  # Top 4 advance to 4-Hanchan Final (决定战)
    finals_rounds: int = 4
    finals_halve_pts: bool = True  # Halve regular-season pt entering Finals (M-League/Phoenix style)
    save_replays: bool = True  # Save human's league matches to replay library for Mortal/LLM review
    ai_delay_ms: int = 680
    custom_npcs: Optional[list[LeaguePlayerCustom]] = None


class LeagueStore:
    """Manages active & archived Pro Leagues + background real-model NPC table tasks."""

    def __init__(self) -> None:
        self.active: Optional[dict[str, Any]] = None
        self.history: list[dict[str, Any]] = []
        self._bg_tasks: dict[tuple[str, int], asyncio.Task[Any]] = {}
        self._npc_sem = asyncio.Semaphore(1)  # Serialize NPC tables cleanly so live table never lags
        self._load()

    def _load(self) -> None:
        if not LEAGUES_PATH.exists():
            return
        try:
            raw = json.loads(LEAGUES_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                self.history = list(raw.get("history") or [])
                act = raw.get("active")
                if isinstance(act, dict) and act.get("status") != "finished":
                    # Reset any interrupted runtime-only fields cleanly
                    act["current_game_id"] = None
                    for rnd in act.get("rounds") or []:
                        for nt in rnd.get("npc_tables") or []:
                            if nt.get("status") == "running":
                                nt["status"] = "pending"
                                nt["progress"] = ""
                    self.active = act
        except Exception:
            self.history = []

    def _save(self) -> None:
        LEAGUES_PATH.parent.mkdir(parents=True, exist_ok=True)
        payload = {"active": self.active, "history": self.history[:30]}
        tmp = LEAGUES_PATH.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(LEAGUES_PATH)

    @staticmethod
    def _build_initial_standings(roster: list[dict[str, Any]]) -> list[dict[str, Any]]:
        standings: list[dict[str, Any]] = []
        for idx, p in enumerate(roster, start=1):
            standings.append({
                "player_id": p["player_id"],
                "name": p["name"],
                "is_human": p["is_human"],
                "engine_id": p["engine_id"],
                "engine_label": p["engine_label"],
                "style_tag": p["style_tag"],
                "rank": idx,
                "prev_rank": idx,
                "rank_delta": 0,
                "games": 0,
                "total_pt": 0.0,
                "last_pt": 0.0,
                "ranks_count": [0, 0, 0, 0],
                "avg_rank": 0.0,
                "top_rate": 0.0,
                "ren_tai_rate": 0.0,
                "last_avoid_rate": 0.0,
                "max_score": 0,
                "min_score": 0,
                "score_sum": 0,
                "avg_score": 0,
                "best_round_pt": 0.0,
                "recent_ranks": [],
                "kyokus": 0,
                "wins": 0,
                "tsumo_wins": 0,
                "dama_wins": 0,
                "deal_ins": 0,
                "riichis": 0,
                "riichi_wins": 0,
                "furo_kyokus": 0,
                "win_points_sum": 0,
                "deal_in_points_sum": 0,
                "mangan_plus": 0,
                "yakuman_count": 0,
                "win_rate": 0.0,
                "deal_in_rate": 0.0,
                "win_minus_dealin": 0.0,
                "tsumo_rate": 0.0,
                "dama_rate": 0.0,
                "riichi_rate": 0.0,
                "riichi_win_rate": 0.0,
                "furo_rate": 0.0,
                "avg_win_score": 0,
                "avg_deal_in_score": 0,
                "pt_history": [0.0],
                "in_finals": False,
            })
        return standings

    def create_league(self, cfg: LeagueCreateConfig) -> dict[str, Any]:
        # Archive any prior active league that has completed rounds
        if self.active and self.active.get("completed_rounds", 0) > 0:
            self.abandon_or_archive_active()

        avail_opts = list_league_model_options()
        avail_ids = [o["engine_id"] for o in avail_opts]
        opt_by_id = {o["engine_id"]: o for o in avail_opts}

        if cfg.custom_npcs and len(cfg.custom_npcs) >= cfg.num_players - 1:
            roster: list[dict[str, Any]] = [
                {
                    "player_id": "human",
                    "name": (cfg.human_name or "你").strip() or "你",
                    "is_human": True,
                    "engine_id": "human",
                    "engine_label": "亲自出牌",
                    "style_tag": "参赛选手",
                }
            ]
            for idx, npc in enumerate(cfg.custom_npcs[: cfg.num_players - 1]):
                eid = _resolve_valid_model_id(npc.engine_id, avail_ids)
                opt = opt_by_id.get(eid)
                roster.append({
                    "player_id": npc.player_id or f"npc_{idx + 1:02d}",
                    "name": npc.name.strip() or f"职业雀士{idx + 1}",
                    "is_human": False,
                    "engine_id": eid,
                    "engine_label": opt["name"] if opt else get_engine_display_name(eid),
                    "style_tag": opt["style_tag"] if opt else "职业模型",
                })
        else:
            roster = build_default_roster(cfg.num_players, human_name=cfg.human_name)

        league_id = f"lg-{uuid.uuid4().hex[:8]}"
        player_ids = [p["player_id"] for p in roster]
        reg_rounds = max(2, min(20, int(cfg.regular_rounds)))
        schedule = generate_balanced_schedule(player_ids, reg_rounds, seed=f"{league_id}-sched")

        rounds_data: list[dict[str, Any]] = []
        for r_idx, tables in enumerate(schedule, start=1):
            human_tbl = tables[0]
            npc_tbls = [
                {
                    "table_index": ti + 1,
                    "player_ids": tbl,
                    "status": "pending",  # pending | running | done | error
                    "progress": "",
                    "progress_pct": 0,
                    "result": None,
                }
                for ti, tbl in enumerate(tables[1:], start=1)
            ]
            rounds_data.append({
                "round_number": r_idx,
                "phase": "regular",
                "status": "pending",  # pending | playing | settling | done
                "human_table": {
                    "table_index": 1,
                    "player_ids": human_tbl,
                    "status": "pending",
                    "result": None,
                    "replay_id": "",
                    "start_pts": None,
                    "live_scores": None,
                    "live_rsticks": 0,
                    "live_first_dealer": 0,
                    "kyoku_completed": 0,
                },
                "npc_tables": npc_tbls,
                "standings_after": None,
            })

        standings = self._build_initial_standings(roster)

        rule_spec = LEAGUE_RULESETS[cfg.rule_preset]
        league = {
            "league_id": league_id,
            "title": cfg.title.strip() or f"{rule_spec['short']} · 职业个人联赛",
            "created_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
            "finished_at": "",
            "status": "regular",  # regular | finals | finished
            "phase_label": "常规赛",
            "config": cfg.model_dump(exclude={"custom_npcs"}),
            "rule_spec": rule_spec,
            "roster": roster,
            "current_round": 1,
            "completed_rounds": 0,
            "total_regular_rounds": reg_rounds,
            "current_game_id": None,
            "rounds": rounds_data,
            "standings": standings,
            "champion": None,
        }
        self.active = league
        self._save()
        return league

    def get_league(self, league_id: str) -> Optional[dict[str, Any]]:
        if self.active and self.active["league_id"] == league_id:
            return self.active
        return next((h for h in self.history if h["league_id"] == league_id), None)

    def get_current_round_obj(self, league: dict[str, Any]) -> Optional[dict[str, Any]]:
        rnum = int(league.get("current_round", 1))
        for r in league.get("rounds") or []:
            if int(r["round_number"]) == rnum:
                return r
        return None

    def ensure_background_npc_tables(self, league_id: str, round_number: int) -> None:
        """Spawn real-model background simulation for all pending NPC tables in `(league_id, round_number)`."""
        league = self.get_league(league_id)
        if not league or league.get("status") == "finished":
            return
        rnd = next((r for r in league["rounds"] if r["round_number"] == round_number), None)
        if not rnd:
            return
        need_any = any(nt["status"] in ("pending", "error") for nt in rnd.get("npc_tables") or [])
        if not need_any:
            return
        key = (league_id, round_number)
        existing = self._bg_tasks.get(key)
        if existing is not None and not existing.done():
            return

        my_epoch = int(rnd.get("reset_epoch") or 0)

        async def _worker() -> None:
            roster_by_id = {p["player_id"]: p for p in league["roster"]}
            rule_preset = league["config"]["rule_preset"]
            mode = league["config"]["mode"]
            for nt in rnd["npc_tables"]:
                if nt["status"] == "done":
                    continue
                async with self._npc_sem:
                    if not self.active or self.active["league_id"] != league_id:
                        return
                    if int(rnd.get("reset_epoch") or 0) != my_epoch:
                        return
                    nt["status"] = "running"
                    nt["progress"] = "模型初始化中…"
                    nt["progress_pct"] = 2
                    self._save()

                    def _on_prog(lbl: str, pct: int = 0, _nt=nt) -> None:
                        if int(rnd.get("reset_epoch") or 0) != my_epoch:
                            return
                        _nt["progress"] = lbl
                        _nt["progress_pct"] = max(int(_nt.get("progress_pct", 0)), int(pct))

                    try:
                        res = await simulate_real_model_npc_table(
                            table_player_ids=list(nt["player_ids"]),
                            roster_by_id=roster_by_id,
                            rule_preset=rule_preset,
                            mode=mode,
                            seed=f"{league_id}-r{round_number}-t{nt['table_index']}-{uuid.uuid4().hex[:4]}",
                            on_progress=_on_prog,
                        )
                        if (
                            not self.active
                            or self.active["league_id"] != league_id
                            or int(rnd.get("reset_epoch") or 0) != my_epoch
                        ):
                            return
                        nt["result"] = res
                        nt["status"] = "done"
                        nt["progress"] = "已完赛"
                        nt["progress_pct"] = 100
                    except asyncio.CancelledError:
                        return
                    except Exception as exc:
                        if int(rnd.get("reset_epoch") or 0) != my_epoch:
                            return
                        nt["status"] = "error"
                        nt["progress"] = f"异常: {exc}"
                    self._save()

            if int(rnd.get("reset_epoch") or 0) != my_epoch:
                return
            # If human's table ALSO already finished while NPC tables were running -> commit standings now!
            self._try_commit_round(league_id, round_number)

        self._bg_tasks[key] = asyncio.create_task(_worker())

    def init_human_table_live_snapshot(
        self,
        league_id: str,
        round_number: int,
        *,
        scores: list[int],
        first_dealer: int = 0,
    ) -> None:
        """Snapshot pre-round `start_pt` and initial table scores at the start of the round."""
        league = self.get_league(league_id)
        if not league:
            return
        rnd = next((r for r in league["rounds"] if r["round_number"] == round_number), None)
        if not rnd:
            return
        tbl = rnd["human_table"]
        if not tbl.get("start_pts"):
            st_by_id = {r["player_id"]: float(r.get("total_pt", 0.0)) for r in league["standings"]}
            tbl["start_pts"] = {pid: round(st_by_id.get(pid, 0.0), 1) for pid in tbl["player_ids"]}
        tbl["live_scores"] = [int(x) for x in scores]
        tbl["live_rsticks"] = 0
        tbl["live_first_dealer"] = int(first_dealer) % 4
        tbl["kyoku_completed"] = 0
        self._save()

    def update_human_table_live_scores(
        self,
        league_id: str,
        round_number: int,
        *,
        scores: list[int],
        riichi_sticks: int = 0,
    ) -> None:
        """Called right after EVERY kyoku ends to refresh the projected `game` pt snapshot."""
        league = self.get_league(league_id)
        if not league:
            return
        rnd = next((r for r in league["rounds"] if r["round_number"] == round_number), None)
        if not rnd:
            return
        tbl = rnd["human_table"]
        tbl["live_scores"] = [int(x) for x in scores]
        tbl["live_rsticks"] = int(riichi_sticks)
        tbl["kyoku_completed"] = int(tbl.get("kyoku_completed") or 0) + 1
        self._save()

    def record_human_table_result(
        self,
        league_id: str,
        round_number: int,
        *,
        table_player_ids: list[str],
        scores: list[int],
        ranks: list[int],
        replay_id: str = "",
        mjai_log: Optional[list[dict[str, Any]]] = None,
    ) -> Optional[dict[str, Any]]:
        league = self.get_league(league_id)
        if not league:
            return None
        rnd = next((r for r in league["rounds"] if r["round_number"] == round_number), None)
        if not rnd:
            return None

        roster_by_id = {p["player_id"]: p for p in league["roster"]}
        rule_preset = league["config"]["rule_preset"]
        pts = compute_league_table_pts(scores, ranks, rule_preset)
        seat_stats = extract_table_match_stats(mjai_log)
        spec_start = int((LEAGUE_RULESETS.get(rule_preset) or LEAGUE_RULESETS["mleague"])["start_score"])
        score_timeline = extract_score_timeline(mjai_log, scores, start_score=spec_start)
        res = {
            "player_ids": list(table_player_ids),
            "names": [roster_by_id[pid]["name"] for pid in table_player_ids],
            "engine_labels": [roster_by_id[pid]["engine_label"] for pid in table_player_ids],
            "scores": list(scores),
            "ranks": list(ranks),
            "pts": pts,
            "seat_stats": seat_stats,
            "score_timeline": score_timeline,
        }
        rnd["human_table"]["result"] = res
        rnd["human_table"]["status"] = "done"
        rnd["human_table"]["replay_id"] = replay_id
        rnd["status"] = "settling"
        league["current_game_id"] = None
        self._save()

        # Make sure background NPC tables are running (in case of server restart)
        self.ensure_background_npc_tables(league_id, round_number)
        self._try_commit_round(league_id, round_number)
        return res

    def _apply_round_results_to_standings(self, league: dict[str, Any], rnd: dict[str, Any]) -> None:
        """Apply one completed round's table results into `league['standings']` and update rankings."""
        st_by_id = {row["player_id"]: row for row in league["standings"]}
        for row in league["standings"]:
            row["prev_rank"] = row["rank"]
            row["last_pt"] = 0.0

        all_results = [rnd["human_table"]["result"]] + [nt["result"] for nt in rnd["npc_tables"]]
        for res in all_results:
            if not res:
                continue
            seat_stats_list = res.get("seat_stats") or []
            for seat_i, pid in enumerate(res["player_ids"]):
                row = st_by_id.get(pid)
                if not row:
                    continue
                rk = int(res["ranks"][seat_i])
                sc = int(res["scores"][seat_i])
                pt = float(res["pts"][seat_i])
                prev_games = int(row.get("games", 0))
                games = prev_games + 1
                row["games"] = games
                row["total_pt"] = round(float(row["total_pt"]) + pt, 1)
                row["last_pt"] = pt
                rc = list(row["ranks_count"])
                rc[max(0, min(3, rk - 1))] += 1
                row["ranks_count"] = rc
                total_r = rc[0] * 1 + rc[1] * 2 + rc[2] * 3 + rc[3] * 4
                row["avg_rank"] = round(total_r / max(1, games), 2)
                row["top_rate"] = _pct1(rc[0], games)
                row["ren_tai_rate"] = _pct1(rc[0] + rc[1], games)
                row["last_avoid_rate"] = _pct1(games - rc[3], games)
                if prev_games == 0 or sc > int(row.get("max_score", 0)):
                    row["max_score"] = sc
                if prev_games == 0 or sc < int(row.get("min_score", sc)):
                    row["min_score"] = sc
                row["score_sum"] = int(row.get("score_sum", 0)) + sc
                row["avg_score"] = int(round(row["score_sum"] / max(1, games)))
                if prev_games == 0 or pt > float(row.get("best_round_pt", pt)):
                    row["best_round_pt"] = round(pt, 1)
                rec = list(row.get("recent_ranks") or [])
                rec.append(rk)
                row["recent_ranks"] = rec[-8:]
                row["pt_history"].append(row["total_pt"])

                # Accumulate real hand-level pro stats from table MJAI log
                ss = seat_stats_list[seat_i] if seat_i < len(seat_stats_list) else None
                if isinstance(ss, dict):
                    for k in (
                        "kyokus",
                        "wins",
                        "tsumo_wins",
                        "dama_wins",
                        "deal_ins",
                        "riichis",
                        "riichi_wins",
                        "furo_kyokus",
                        "win_points_sum",
                        "deal_in_points_sum",
                        "mangan_plus",
                        "yakuman_count",
                    ):
                        row[k] = int(row.get(k, 0)) + int(ss.get(k, 0))
                    ky = int(row.get("kyokus", 0))
                    wn = int(row.get("wins", 0))
                    di = int(row.get("deal_ins", 0))
                    ri = int(row.get("riichis", 0))
                    row["win_rate"] = _pct1(wn, ky)
                    row["deal_in_rate"] = _pct1(di, ky)
                    row["win_minus_dealin"] = round(row["win_rate"] - row["deal_in_rate"], 1)
                    row["tsumo_rate"] = _pct1(int(row.get("tsumo_wins", 0)), wn)
                    row["dama_rate"] = _pct1(int(row.get("dama_wins", 0)), wn)
                    row["riichi_rate"] = _pct1(ri, ky)
                    row["riichi_win_rate"] = _pct1(int(row.get("riichi_wins", 0)), ri)
                    row["furo_rate"] = _pct1(int(row.get("furo_kyokus", 0)), ky)
                    row["avg_win_score"] = int(round(int(row.get("win_points_sum", 0)) / wn)) if wn > 0 else 0
                    row["avg_deal_in_score"] = (
                        int(round(int(row.get("deal_in_points_sum", 0)) / di)) if di > 0 else 0
                    )

        # For non-finalists during Finals phase, append unchanged pt so history lengths stay aligned
        if rnd["phase"] == "finals":
            played_set = set(rnd["human_table"]["player_ids"])
            for row in league["standings"]:
                if row["player_id"] not in played_set:
                    row["pt_history"].append(row["total_pt"])

        # Sort standings (during Finals, Top-4 finalists stay on top ranked among themselves!)
        if rnd["phase"] == "finals":
            league["standings"].sort(
                key=lambda r: (not r.get("in_finals", False), -float(r["total_pt"]), float(r["avg_rank"] or 9.0))
            )
        else:
            league["standings"].sort(
                key=lambda r: (-float(r["total_pt"]), float(r["avg_rank"] or 9.0), -int(r["max_score"]))
            )

        for new_rk, row in enumerate(league["standings"], start=1):
            row["rank"] = new_rk
            row["rank_delta"] = int(row["prev_rank"]) - new_rk  # Positive = climbed up!

        rnd["standings_after"] = [
            {
                "player_id": r["player_id"],
                "name": r["name"],
                "rank": r["rank"],
                "rank_delta": r["rank_delta"],
                "total_pt": r["total_pt"],
                "last_pt": r["last_pt"],
            }
            for r in league["standings"]
        ]

    @staticmethod
    def _apply_finals_entry_pts(league: dict[str, Any]) -> list[str]:
        """Mark Top-4 finalists and apply regular -> finals pt carry-over (halve or reset to 0)."""
        cfg = league["config"]
        top4 = league["standings"][:4]
        halve = bool(cfg.get("finals_halve_pts", True))
        for row in league["standings"]:
            row["in_finals"] = False
        top4_ids: list[str] = []
        for row in top4:
            row["in_finals"] = True
            if halve:
                row["total_pt"] = round(float(row["total_pt"]) / 2.0, 1)
            else:
                row["total_pt"] = 0.0
            row["pt_history"].append(row["total_pt"])
            top4_ids.append(row["player_id"])
        for row in league["standings"][4:]:
            row["pt_history"].append(row["total_pt"])
        return top4_ids

    def _try_commit_round(self, league_id: str, round_number: int) -> bool:
        """Commit round results into official standings once ALL tables in that round have finished."""
        league = self.get_league(league_id)
        if not league:
            return False
        rnd = next((r for r in league["rounds"] if r["round_number"] == round_number), None)
        if not rnd or rnd["status"] == "done":
            return False

        # Check all tables finished (note: in Finals without human, human_table may be an AI table)
        if rnd["human_table"]["status"] != "done":
            return False
        if any(nt["status"] != "done" for nt in rnd.get("npc_tables") or []):
            return False

        self._apply_round_results_to_standings(league, rnd)
        rnd["status"] = "done"
        league["completed_rounds"] = sum(1 for r in league["rounds"] if r["status"] == "done")

        # Transition check: Next round, Regular -> Finals, or Season Complete!
        total_reg = int(league["total_regular_rounds"])
        cfg = league["config"]
        if rnd["phase"] == "regular" and round_number >= total_reg:
            if cfg.get("has_finals", True):
                self._enter_finals_phase(league)
            else:
                self._finalize_league(league)
        elif rnd["phase"] == "finals" and round_number >= len(league["rounds"]):
            self._finalize_league(league)
        else:
            league["current_round"] = round_number + 1

        self._save()
        return True

    def _enter_finals_phase(self, league: dict[str, Any]) -> None:
        cfg = league["config"]
        top4_ids = self._apply_finals_entry_pts(league)

        # Put human at seat 0 if human made Top 4!
        if "human" in top4_ids:
            top4_ids = ["human"] + [p for p in top4_ids if p != "human"]

        finals_n = max(1, min(8, int(cfg.get("finals_rounds", 4))))
        base_r = len(league["rounds"])
        for k in range(1, finals_n + 1):
            league["rounds"].append({
                "round_number": base_r + k,
                "phase": "finals",
                "status": "pending",
                "human_table": {
                    "table_index": 1,
                    "player_ids": list(top4_ids),
                    "status": "pending",
                    "result": None,
                    "replay_id": "",
                    "start_pts": None,
                    "live_scores": None,
                    "live_rsticks": 0,
                    "live_first_dealer": 0,
                    "kyoku_completed": 0,
                },
                "npc_tables": [],
                "standings_after": None,
            })
        league["status"] = "finals"
        league["phase_label"] = "决定战（Final 4）"
        league["current_round"] = base_r + 1

    async def reset_to_round(self, league_id: str, target_round: int) -> dict[str, Any]:
        """Reset active league back to right BEFORE `target_round` starts.
        Clears results of round `target_round` and all subsequent rounds, cancels running NPC tasks,
        and deterministically recomputes all standings & stats from completed rounds `1 .. target_round - 1`.
        """
        if not self.active or self.active["league_id"] != league_id:
            raise ValueError("未找到进行中的联赛")
        league = self.active
        rounds = league.get("rounds") or []
        if target_round < 1 or target_round > len(rounds):
            raise ValueError(f"轮次超出范围（可选 1 ~ {len(rounds)}）")

        for r in rounds:
            if int(r["round_number"]) < target_round and r.get("status") != "done":
                raise ValueError(f"第 {r['round_number']} 轮尚未完成，无法跳转到第 {target_round} 轮前")

        # 1. Bump reset_epoch and cancel all background NPC tasks for rounds >= target_round
        for r in rounds:
            if int(r["round_number"]) >= target_round:
                r["reset_epoch"] = int(r.get("reset_epoch") or 0) + 1

        tasks_to_await: list[asyncio.Task[Any]] = []
        for (lid, rnum), task in list(self._bg_tasks.items()):
            if lid == league_id and rnum >= target_round:
                self._bg_tasks.pop((lid, rnum), None)
                if not task.done():
                    task.cancel()
                    tasks_to_await.append(task)
        if tasks_to_await:
            await asyncio.gather(*tasks_to_await, return_exceptions=True)

        # 2. If resetting back into Regular season, discard generated Finals rounds (Top-4 may change!)
        total_reg = int(league["total_regular_rounds"])
        if target_round <= total_reg:
            league["rounds"] = [r for r in rounds if int(r["round_number"]) <= total_reg]
            rounds = league["rounds"]

        # 3. Reset all rounds >= target_round back to clean "pending" pre-start state (preserving schedule!)
        for r in rounds:
            if int(r["round_number"]) >= target_round:
                r["status"] = "pending"
                r["standings_after"] = None
                ht = r["human_table"]
                ht["status"] = "pending"
                ht["result"] = None
                ht["replay_id"] = ""
                ht["start_pts"] = None
                ht["live_scores"] = None
                ht["live_rsticks"] = 0
                ht["live_first_dealer"] = 0
                ht["kyoku_completed"] = 0
                ht.pop("progress", None)
                ht.pop("progress_pct", None)
                for nt in r.get("npc_tables") or []:
                    nt["status"] = "pending"
                    nt["progress"] = ""
                    nt["progress_pct"] = 0
                    nt["result"] = None

        # 4. Deterministically recompute standings from scratch across rounds 1 .. target_round - 1
        league["standings"] = self._build_initial_standings(league["roster"])
        for r in sorted(rounds, key=lambda x: int(x["round_number"])):
            rn = int(r["round_number"])
            if rn >= target_round:
                break
            self._apply_round_results_to_standings(league, r)
            if r["phase"] == "regular" and rn == total_reg and target_round > total_reg:
                self._apply_finals_entry_pts(league)

        # 5. Restore league phase / pointers cleanly
        league["completed_rounds"] = target_round - 1
        league["current_round"] = target_round
        league["current_game_id"] = None
        league["champion"] = None
        league["finished_at"] = ""
        if target_round <= total_reg:
            league["status"] = "regular"
            league["phase_label"] = "常规赛"
        else:
            league["status"] = "finals"
            league["phase_label"] = "决定战（Final 4）"

        # If this league had already finished and archived a copy in history, remove stale finished copy
        self.history = [h for h in self.history if h.get("league_id") != league_id]
        self._save()
        return league

    def _finalize_league(self, league: dict[str, Any]) -> None:
        league["status"] = "finished"
        league["phase_label"] = "赛季已完结"
        league["finished_at"] = datetime.now().strftime("%Y-%m-%d %H:%M")
        league["current_game_id"] = None
        if league["standings"]:
            champ = league["standings"][0]
            league["champion"] = {
                "player_id": champ["player_id"],
                "name": champ["name"],
                "engine_label": champ["engine_label"],
                "total_pt": champ["total_pt"],
                "is_human": champ["is_human"],
            }
        self._archive_copy(league)

    def _archive_copy(self, league: dict[str, Any]) -> None:
        lid = league["league_id"]
        self.history = [h for h in self.history if h.get("league_id") != lid]
        self.history.insert(0, json.loads(json.dumps(league)))
        self.history = self.history[:30]

    def abandon_or_archive_active(self) -> Optional[dict[str, Any]]:
        if not self.active:
            return None
        act = self.active
        # Cancel any running NPC background tasks for this league
        for (lid, _), task in list(self._bg_tasks.items()):
            if lid == act["league_id"] and not task.done():
                task.cancel()
        if act.get("completed_rounds", 0) > 0:
            self._finalize_league(act)
        archived = json.loads(json.dumps(act))
        self.active = None
        self._save()
        return archived

    async def simulate_ai_only_finals_round(self, league_id: str, round_number: int) -> dict[str, Any]:
        """If the human missed the Top-4 Finals, run the real-model AI Finals round to crown the champion."""
        league = self.get_league(league_id)
        if not league:
            raise ValueError("未找到联赛")
        rnd = next((r for r in league["rounds"] if r["round_number"] == round_number), None)
        if not rnd:
            raise ValueError("未找到该轮次")
        tbl = rnd["human_table"]
        if "human" in tbl["player_ids"]:
            raise ValueError("你已晋级本场决定战，请亲自上桌！")
        if tbl["status"] == "done":
            return league
        roster_by_id = {p["player_id"]: p for p in league["roster"]}
        tbl["status"] = "running"
        tbl["progress"] = "模型初始化中…"
        tbl["progress_pct"] = 2
        self._save()

        def _on_fprog(lbl: str, pct: int = 0) -> None:
            tbl["progress"] = lbl
            tbl["progress_pct"] = max(int(tbl.get("progress_pct", 0)), int(pct))

        res = await simulate_real_model_npc_table(
            table_player_ids=list(tbl["player_ids"]),
            roster_by_id=roster_by_id,
            rule_preset=league["config"]["rule_preset"],
            mode=league["config"]["mode"],
            seed=f"{league_id}-final-r{round_number}-{uuid.uuid4().hex[:4]}",
            on_progress=_on_fprog,
        )
        tbl["result"] = res
        tbl["status"] = "done"
        tbl["progress"] = "已完赛"
        tbl["progress_pct"] = 100
        self._try_commit_round(league_id, round_number)
        return league

    def delete_history(self, league_id: str) -> bool:
        before = len(self.history)
        self.history = [h for h in self.history if h.get("league_id") != league_id]
        if len(self.history) != before:
            self._save()
            return True
        return False

    def build_table_league_info(self, league_id: str, round_number: int) -> Optional[dict[str, Any]]:
        league = self.get_league(league_id)
        if not league:
            return None
        rnd = next((r for r in league["rounds"] if r["round_number"] == round_number), None)
        if not rnd:
            return None
        st_by_id = {r["player_id"]: r for r in league["standings"]}
        htbl = rnd["human_table"]
        pids = list(htbl["player_ids"])
        saved_start_pts: dict[str, float] = htbl.get("start_pts") or {}
        rule_preset = league["config"]["rule_preset"]

        # Resolve per-seat projected table pt delta & live rank (updated after each kyoku!)
        h_res = htbl.get("result")
        if h_res and len(h_res.get("pts", [])) == 4:
            live_deltas = [float(x) for x in h_res["pts"]]
            live_ranks = [int(x) for x in h_res["ranks"]]
        elif htbl.get("live_scores") and len(htbl["live_scores"]) == 4:
            live_deltas, live_ranks = compute_projected_league_pts(
                htbl["live_scores"],
                int(htbl.get("live_rsticks", 0)),
                rule_preset,
                int(htbl.get("live_first_dealer", 0)),
            )
        else:
            live_deltas = [0.0, 0.0, 0.0, 0.0]
            live_ranks = [1, 2, 3, 4]

        table_seats = []
        for idx, pid in enumerate(pids):
            row = st_by_id.get(pid) or {}
            if pid in saved_start_pts:
                s_pt = round(float(saved_start_pts[pid]), 1)
            elif rnd["status"] == "done":
                s_pt = round(float(row.get("total_pt", 0.0)) - float(row.get("last_pt", 0.0)), 1)
            else:
                s_pt = round(float(row.get("total_pt", 0.0)), 1)
            d_pt = round(float(live_deltas[idx]), 1) if idx < len(live_deltas) else 0.0
            g_pt = round(s_pt + d_pt, 1)
            table_seats.append({
                "seat_index": idx,
                "player_id": pid,
                "name": row.get("name", pid),
                "is_human": bool(row.get("is_human", False)),
                "engine_label": row.get("engine_label", ""),
                "style_tag": row.get("style_tag", ""),
                "rank": int(row.get("rank", 1)),
                "rank_delta": int(row.get("rank_delta", 0)),
                "total_pt": float(row.get("total_pt", 0.0)),
                "last_pt": float(row.get("last_pt", 0.0)),
                "start_pt": s_pt,
                "game_delta_pt": d_pt,
                "game_pt": g_pt,
                "live_rank": int(live_ranks[idx]) if idx < len(live_ranks) else idx + 1,
            })
        npc_status = [
            {
                "table_index": nt["table_index"],
                "status": nt["status"],
                "progress": nt.get("progress", ""),
                "progress_pct": (
                    100
                    if nt["status"] == "done"
                    else int(nt.get("progress_pct", 0))
                ),
                "result": nt.get("result"),
            }
            for nt in rnd.get("npc_tables") or []
        ]
        all_npc_done = all(nt["status"] == "done" for nt in rnd.get("npc_tables") or [])
        return {
            "league_id": league["league_id"],
            "title": league["title"],
            "status": league["status"],
            "phase_label": league["phase_label"],
            "rule_preset": league["config"]["rule_preset"],
            "rule_name": league["rule_spec"]["name"],
            "rule_short": league["rule_spec"]["short"],
            "start_score": int(league["rule_spec"]["start_score"]),
            "return_score": int(league["rule_spec"]["return_score"]),
            "round_number": round_number,
            "round_phase": rnd["phase"],
            "round_status": rnd["status"],
            "total_rounds": len(league["rounds"]),
            "total_regular_rounds": league["total_regular_rounds"],
            "kyoku_completed": int(htbl.get("kyoku_completed") or 0),
            "table_seats": table_seats,
            "human_table_result": rnd["human_table"].get("result"),
            "npc_tables": npc_status,
            "all_npc_done": all_npc_done,
            "top_standings": league["standings"][:8],
            "all_standings": league["standings"],
            "human_standing": st_by_id.get("human"),
            "champion": league.get("champion"),
        }

    def get_overview_payload(self) -> dict[str, Any]:
        return {
            "rulesets": list(LEAGUE_RULESETS.values()),
            "model_options": list_league_model_options(),
            "mortal_personas": list(MORTAL_PERSONAS.values()),
            "default_roster_8": build_default_roster(8),
            "default_roster_12": build_default_roster(12),
            "default_roster_16": build_default_roster(16),
            "active_league": self.active,
            "history": self.history[:20],
        }


league_store = LeagueStore()
