"""Yaku & Yakuman Playground (役满 / 名役体验馆) — custom 136-tile wall scenarios & collection tracker."""

from __future__ import annotations

import json
import random
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Literal, Optional

import riichi_engine
from riichi_engine import RuleConfig

PROJECT_ROOT = Path(__file__).resolve().parents[1]
COLLECTION_PATH = PROJECT_ROOT / "data" / "yaku_collection.json"

ArcadeDifficulty = Literal["easy", "normal", "hard"]

DIFFICULTY_META: dict[str, dict[str, str]] = {
    "easy": {
        "id": "easy",
        "label": "轻松圆梦",
        "subtitle": "摸切沙包对手 · 极佳配牌与顺畅进张，体验爽胡快感",
        "badge": "休闲推荐",
    },
    "normal": {
        "id": "normal",
        "label": "实战微调",
        "subtitle": "攻守均衡 AI 对手 · 天胡雏形起手，真实攻防博弈",
        "badge": "进阶挑战",
    },
    "hard": {
        "id": "hard",
        "label": "挑战 Mortal",
        "subtitle": "强力 AI 全员在线 · 在顶尖压力下亲手搏出役满",
        "badge": "硬核圆梦",
    },
}

TIER_META: dict[str, dict[str, str]] = {
    "double_yakuman": {
        "id": "double_yakuman",
        "label": "传说双倍役满 & 奇迹天胡",
        "subtitle": "雀魂双倍役满规则（64,000 / 96,000 点），体验日麻最顶尖的传奇牌型",
    },
    "yakuman": {
        "id": "yakuman",
        "label": "经典役满殿堂",
        "subtitle": "32,000 / 48,000 点满额役满，支持门前冲刺或鸣牌副露速成",
    },
    "high_yaku": {
        "id": "high_yaku",
        "label": "绝美高番名役",
        "subtitle": "实战极难凑齐的美学手役与多面爆听清一色",
    },
}

YAOCHUU_ALL = ["1m", "9m", "1p", "9p", "1s", "9s", "E", "S", "W", "N", "P", "F", "C"]
TERMINALS = ["1m", "9m", "1p", "9p", "1s", "9s"]
WINDS = ["E", "S", "W", "N"]
DRAGONS = ["P", "F", "C"]
HONORS = ["E", "S", "W", "N", "P", "F", "C"]
MIDDLES = [f"{n}{s}" for s in ("m", "p", "s") for n in range(2, 9)]
GREEN_TILES = ["2s", "3s", "4s", "6s", "8s", "F"]


@dataclass(frozen=True)
class ArcadeScenarioDef:
    id: str
    title: str
    subtitle: str
    tier: Literal["double_yakuman", "yakuman", "high_yaku"]
    han_badge: str
    points_hint: str
    goal_hint: str
    tips: str
    preview_tiles: list[str]
    target_yaku: list[str]  # Matches ANY of these yaku names for unlock
    perfect_yaku: list[str] = field(default_factory=list)  # Exact dream yaku for gold star
    is_yakuman: bool = True
    allows_open: bool = False


ARCADE_SCENARIOS: list[ArcadeScenarioDef] = [
    # --- Tier 1: Double Yakuman & Miracle ---
    ArcadeScenarioDef(
        id="kokushi_13",
        title="国士无双十三面",
        subtitle="13 种幺九齐聚，全场 13 面超级听牌",
        tier="double_yakuman",
        han_badge="双倍役满",
        points_hint="64,000 / 96,000",
        goal_hint="集齐 13 种幺九牌各 1 张进入十三面听，胡任意幺九牌即成双倍役满",
        tips="起手已凑齐绝大多数幺九，切掉杂牌等待第 13 种幺九进张即可进入 13 面听（注意别点错「九种九牌」流局！）",
        preview_tiles=["1m", "9m", "1p", "9p", "1s", "9s", "E", "S", "W", "N", "P", "F", "C", "C"],
        target_yaku=["国士无双十三面", "国士无双"],
        perfect_yaku=["国士无双十三面"],
        is_yakuman=True,
        allows_open=False,
    ),
    ArcadeScenarioDef(
        id="chuuren_9",
        title="纯正九莲宝灯",
        subtitle="1112345678999 门前清九面听",
        tier="double_yakuman",
        han_badge="双倍役满",
        points_hint="64,000 / 96,000",
        goal_hint="门前清凑齐同花色 1112345678999，听 1~9 全部九张牌",
        tips="每局随机切换万/筒/索花色；保持门前清不要副露，切掉异色杂牌，听满 9 面！",
        preview_tiles=["1m", "1m", "1m", "2m", "3m", "4m", "5mr", "6m", "7m", "8m", "9m", "9m", "9m", "5m"],
        target_yaku=["纯正九莲宝灯", "九莲宝灯"],
        perfect_yaku=["纯正九莲宝灯"],
        is_yakuman=True,
        allows_open=False,
    ),
    ArcadeScenarioDef(
        id="suuankou_tanki",
        title="四暗刻单骑",
        subtitle="门前四组暗刻 + 单骑雀头，荣和自摸皆为双倍役满",
        tier="double_yakuman",
        han_badge="双倍役满",
        points_hint="64,000 / 96,000",
        goal_hint="门前集齐 4 组暗刻后单骑听最后 1 张雀头牌（荣和也算双倍役满！）",
        tips="千万别碰牌！集齐第 4 组暗刻后留单骑，不论立直、默听、荣和还是自摸都是双倍役满！",
        preview_tiles=["2m", "2m", "2m", "5pr", "5p", "5p", "8s", "8s", "8s", "E", "E", "E", "C", "C"],
        target_yaku=["四暗刻单骑", "四暗刻"],
        perfect_yaku=["四暗刻单骑"],
        is_yakuman=True,
        allows_open=False,
    ),
    ArcadeScenarioDef(
        id="daisuushii",
        title="大四喜",
        subtitle="东南西北四风刻子齐发，气吞山河",
        tier="double_yakuman",
        han_badge="双倍役满",
        points_hint="64,000 / 96,000",
        goal_hint="凑齐东、南、西、北 4 组刻子（可碰可暗刻）+ 任意雀头",
        tips="开放副露，遇到他家切出的风牌直接「碰」，极速成型大四喜单骑！",
        preview_tiles=["E", "E", "E", "S", "S", "S", "W", "W", "W", "N", "N", "N", "5pr", "5p"],
        target_yaku=["大四喜", "小四喜"],
        perfect_yaku=["大四喜"],
        is_yakuman=True,
        allows_open=True,
    ),
    ArcadeScenarioDef(
        id="tenhou",
        title="天和",
        subtitle="33 万分之一概率的庄家配牌奇迹",
        tier="double_yakuman",
        han_badge="奇迹役满",
        points_hint="48,000 (16000 ALL)",
        goal_hint="作为东家庄家，开局配牌摸入第 14 张直接点击「自摸」和牌",
        tips="纯粹体验一生难遇一次的「开局即和」庄家天和动画与 16000 ALL 满额结算！",
        preview_tiles=["1m", "2m", "3m", "4p", "5pr", "6p", "7s", "8s", "9s", "2p", "3p", "4p", "C", "C"],
        target_yaku=["天和"],
        perfect_yaku=["天和"],
        is_yakuman=True,
        allows_open=False,
    ),

    # --- Tier 2: Classic Yakuman ---
    ArcadeScenarioDef(
        id="daisangen",
        title="大三元",
        subtitle="白、发、中三元刻子齐聚，最经典人气役满",
        tier="yakuman",
        han_badge="役满",
        points_hint="32,000 / 48,000",
        goal_hint="集齐白、发、中 3 组刻子（可碰可暗刻）+ 1 组面子 + 雀头",
        tips="轻松模式下他家会陆续送出三元牌，果断碰牌即可直达大三元听牌！",
        preview_tiles=["P", "P", "P", "F", "F", "F", "C", "C", "C", "4m", "5mr", "6m", "8p", "8p"],
        target_yaku=["大三元"],
        perfect_yaku=["大三元"],
        is_yakuman=True,
        allows_open=True,
    ),
    ArcadeScenarioDef(
        id="tsuuiisou",
        title="字一色",
        subtitle="全手纯字牌盛宴，有机会复合大三元 / 四喜成双倍役满",
        tier="yakuman",
        han_badge="役满 · 可复合",
        points_hint="32,000 ~ 96,000",
        goal_hint="全部 14 张牌仅由东南西北白发中组成（可碰可暗刻）",
        tips="果断切掉杂数牌、碰出字牌刻子；若随机配到三元或四风还有机会一局胡出双倍/三倍役满！",
        preview_tiles=["E", "E", "E", "S", "S", "S", "P", "P", "P", "F", "F", "F", "C", "C"],
        target_yaku=["字一色"],
        perfect_yaku=["字一色"],
        is_yakuman=True,
        allows_open=True,
    ),
    ArcadeScenarioDef(
        id="ryuuiisou",
        title="绿一色",
        subtitle="23468 索 + 发财，颜值天花板的翡翠役满",
        tier="yakuman",
        han_badge="役满",
        points_hint="32,000 / 48,000",
        goal_hint="全部由 2s、3s、4s、6s、8s、发 组成（可吃可碰）",
        tips="千万别混入 1s/5s/7s/9s！吃碰凑齐纯绿面子与雀头即可成就满屏翡翠的绿一色。",
        preview_tiles=["2s", "3s", "4s", "2s", "3s", "4s", "6s", "6s", "6s", "8s", "8s", "8s", "F", "F"],
        target_yaku=["绿一色"],
        perfect_yaku=["绿一色"],
        is_yakuman=True,
        allows_open=True,
    ),
    ArcadeScenarioDef(
        id="chinroutou",
        title="清老头",
        subtitle="纯 1、9 老头牌构筑，不含字牌的硬核役满",
        tier="yakuman",
        han_badge="役满",
        points_hint="32,000 / 48,000",
        goal_hint="全部由 1m/9m/1p/9p/1s/9s 构成 4 组刻子 + 1 对雀头（可碰）",
        tips="切掉中张杂牌，看到他家打出 1/9 老头对子果断碰牌，稳稳听牌清老头！",
        preview_tiles=["1m", "1m", "1m", "9m", "9m", "9m", "1p", "1p", "1p", "9s", "9s", "9s", "1s", "1s"],
        target_yaku=["清老头"],
        perfect_yaku=["清老头"],
        is_yakuman=True,
        allows_open=True,
    ),
    ArcadeScenarioDef(
        id="shousuushii",
        title="小四喜",
        subtitle="三组风刻 + 一对风雀头，稳健优雅的经典役满",
        tier="yakuman",
        han_badge="役满",
        points_hint="32,000 / 48,000",
        goal_hint="东、南、西、北中任意 3 组刻子 + 第 4 种风牌作雀头 + 1 组任意面子",
        tips="开放副露，碰出三组风牌刻子，保留第四种风牌作为雀头即可完成小四喜！",
        preview_tiles=["E", "E", "E", "S", "S", "S", "W", "W", "W", "N", "N", "4s", "5sr", "6s"],
        target_yaku=["小四喜", "大四喜"],
        perfect_yaku=["小四喜"],
        is_yakuman=True,
        allows_open=True,
    ),
    ArcadeScenarioDef(
        id="suukantsu",
        title="四杠子",
        subtitle="一人连开四杠！最稀有的岭上烟花役满",
        tier="yakuman",
        han_badge="役满 · 连杠爽局",
        points_hint="48,000 ~ 144,000",
        goal_hint="由你自己开出 4 组杠子（暗杠/明杠/加杠皆可）并完成雀头和牌",
        tips="点「杠」连续引爆岭上牌！轻松模式甚至能首巡连续 4 次暗杠直接岭上开花胡出三倍役满！",
        preview_tiles=["1m", "1m", "1m", "1m", "5pr", "5p", "5p", "5p", "9s", "9s", "9s", "9s", "E", "E"],
        target_yaku=["四杠子"],
        perfect_yaku=["四杠子"],
        is_yakuman=True,
        allows_open=True,
    ),
    ArcadeScenarioDef(
        id="chiihou",
        title="地和",
        subtitle="闲家第一巡无人鸣牌直接自摸，瞬息奇迹",
        tier="yakuman",
        han_badge="奇迹役满",
        points_hint="32,000 (8000 / 16000)",
        goal_hint="作为南家闲家，等待东家首打后摸入自己的第一张牌直接「自摸」",
        tips="你是南家（上家为东家）；静待上家打出第一张牌后，立即体验闲家第一巡地和自摸！",
        preview_tiles=["2m", "3m", "4m", "5p", "6p", "7p", "3s", "4s", "5sr", "7m", "8m", "9m", "P", "P"],
        target_yaku=["地和"],
        perfect_yaku=["地和"],
        is_yakuman=True,
        allows_open=False,
    ),

    # --- Tier 3: Iconic Rare High-Han Yaku ---
    ArcadeScenarioDef(
        id="ryanpeikou",
        title="二杯口",
        subtitle="门前两组完全相同的顺子，比役满还少见的美学手役",
        tier="high_yaku",
        han_badge="3 番名役 · 跳满+",
        points_hint="12,000 ~ 24,000",
        goal_hint="门前清组成两组双胞胎顺子（如 223344m + 667788p）+ 雀头",
        tips="必须门前清！留好两组对称顺子，别误打成七对子，配合平和+断幺九+立直常达倍满！",
        preview_tiles=["2m", "2m", "3m", "3m", "4m", "4m", "6p", "6p", "7p", "7p", "8p", "8p", "5sr", "5s"],
        target_yaku=["二杯口"],
        perfect_yaku=["二杯口"],
        is_yakuman=False,
        allows_open=False,
    ),
    ArcadeScenarioDef(
        id="chinitsu_multi",
        title="清一色多面爆听",
        subtitle="门前 6 番清一色，体验 6~8 面超级多面听的快感",
        tier="high_yaku",
        han_badge="6 番 · 倍满/三倍满",
        points_hint="16,000 ~ 36,000",
        goal_hint="全部由单一花色构成，开启「牌效提示」感受多面听满屏高亮的爽感",
        tips="切掉异色杂牌后立即进入超宽清一色多面听，可自由选择立直冲三倍满或默听偷袭！",
        preview_tiles=["2p", "2p", "2p", "3p", "4p", "4p", "5pr", "5p", "5p", "6p", "6p", "7p", "8p", "6p"],
        target_yaku=["清一色"],
        perfect_yaku=["清一色"],
        is_yakuman=False,
        allows_open=True,
    ),
    ArcadeScenarioDef(
        id="junchan_sanshoku",
        title="纯全带幺九 · 三色同顺",
        subtitle="两组最挑牌型的美学高番完美合体",
        tier="high_yaku",
        han_badge="5 番复合 · 跳满+",
        points_hint="12,000 ~ 24,000",
        goal_hint="每组面子与雀头都带 1 或 9（无字牌），且万/筒/索凑齐相同 123 或 789 顺子",
        tips="保持门前清可享 3 番纯全 + 2 番三色同顺，叠加立直/自摸/宝牌直冲倍满！",
        preview_tiles=["1m", "2m", "3m", "1p", "2p", "3p", "1s", "2s", "3s", "7m", "8m", "9m", "9p", "9p"],
        target_yaku=["纯全带幺九", "三色同顺"],
        perfect_yaku=["纯全带幺九"],
        is_yakuman=False,
        allows_open=False,
    ),
    ArcadeScenarioDef(
        id="sanshoku_doukou_honroutou",
        title="三色同刻 · 混老头",
        subtitle="极其罕见的 2+2+2 刻子复合大牌",
        tier="high_yaku",
        han_badge="6 番+ · 倍满/三倍满",
        points_hint="16,000 ~ 36,000",
        goal_hint="集齐万/筒/索相同 1 或 9 的三组刻子 + 字牌刻子/雀头",
        tips="可碰牌快速成型「三色同刻 + 混老头 + 对对和 + 役牌」；门前硬摸甚至可能升级四暗刻！",
        preview_tiles=["1m", "1m", "1m", "1p", "1p", "1p", "1s", "1s", "1s", "C", "C", "C", "E", "E"],
        target_yaku=["三色同刻", "混老头"],
        perfect_yaku=["三色同刻"],
        is_yakuman=False,
        allows_open=True,
    ),
]

SCENARIO_BY_ID: dict[str, ArcadeScenarioDef] = {s.id: s for s in ARCADE_SCENARIOS}
YAKUMAN_IDS: list[str] = [s.id for s in ARCADE_SCENARIOS if s.is_yakuman]


# ---------------------------------------------------------------------------
# Collection / Encyclopedia Persistence (`data/yaku_collection.json`)
# ---------------------------------------------------------------------------

def load_yaku_collection() -> dict[str, Any]:
    if not COLLECTION_PATH.exists():
        return {"unlocked": {}, "total_arcade_games": 0}
    try:
        raw = json.loads(COLLECTION_PATH.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            return {"unlocked": {}, "total_arcade_games": 0}
        raw.setdefault("unlocked", {})
        raw.setdefault("total_arcade_games", 0)
        return raw
    except Exception:
        return {"unlocked": {}, "total_arcade_games": 0}


def save_yaku_collection(data: dict[str, Any]) -> None:
    COLLECTION_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = COLLECTION_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(COLLECTION_PATH)


def record_yaku_achievement(
    yaku_names: list[str],
    points: int,
    *,
    scenario_id: Optional[str] = None,
    is_arcade: bool = True,
) -> list[str]:
    """Record any unlocked scenario achievements based on winning yaku names.

    Works both in Arcade mode AND when the user pulls off a real Yakuman / rare Yaku
    in normal ranked play! Returns list of scenario IDs newly or re-triggered.
    """
    if not yaku_names:
        return []
    yaku_set = set(yaku_names)
    data = load_yaku_collection()
    unlocked: dict[str, Any] = data.setdefault("unlocked", {})
    matched_ids: list[str] = []

    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")

    for sc in ARCADE_SCENARIOS:
        # In normal play, unlock only if exact perfect_yaku or yakuman target matched.
        # In arcade play, match the current scenario or any yakuman bonus achieved!
        hit_perfect = bool(yaku_set.intersection(sc.perfect_yaku))
        hit_target = bool(yaku_set.intersection(sc.target_yaku))
        if not hit_target:
            continue
        if is_arcade:
            # In arcade mode, credit the active scenario + any genuine bonus Yakuman won
            if sc.id != scenario_id and not sc.is_yakuman:
                continue
        else:
            # In normal ranked matches, require exact perfect_yaku so e.g. a regular 3-han
            # Sanshoku doesn't credit Junchan+Sanshoku without Junchan.
            if not hit_perfect:
                continue

        entry = unlocked.get(sc.id) or {
            "arcade_wins": 0,
            "ranked_wins": 0,
            "perfect": False,
            "best_points": 0,
            "best_yaku": [],
            "first_unlocked_at": now_str,
            "last_unlocked_at": now_str,
        }
        if is_arcade:
            entry["arcade_wins"] = int(entry.get("arcade_wins", 0)) + 1
        else:
            entry["ranked_wins"] = int(entry.get("ranked_wins", 0)) + 1
        if hit_perfect:
            entry["perfect"] = True
        if points >= int(entry.get("best_points", 0)):
            entry["best_points"] = int(points)
            entry["best_yaku"] = list(yaku_names)
        entry["last_unlocked_at"] = now_str
        unlocked[sc.id] = entry
        matched_ids.append(sc.id)

    if matched_ids:
        save_yaku_collection(data)
    return matched_ids


def increment_arcade_played() -> None:
    data = load_yaku_collection()
    data["total_arcade_games"] = int(data.get("total_arcade_games", 0)) + 1
    save_yaku_collection(data)


def get_arcade_catalog_payload() -> dict[str, Any]:
    coll = load_yaku_collection()
    unlocked: dict[str, Any] = coll.get("unlocked", {})
    items = []
    for sc in ARCADE_SCENARIOS:
        rec = unlocked.get(sc.id)
        items.append({
            "id": sc.id,
            "title": sc.title,
            "subtitle": sc.subtitle,
            "tier": sc.tier,
            "han_badge": sc.han_badge,
            "points_hint": sc.points_hint,
            "goal_hint": sc.goal_hint,
            "tips": sc.tips,
            "preview_tiles": sc.preview_tiles,
            "target_yaku": sc.target_yaku,
            "perfect_yaku": sc.perfect_yaku,
            "is_yakuman": sc.is_yakuman,
            "allows_open": sc.allows_open,
            "unlocked": rec is not None,
            "perfect": bool(rec.get("perfect", False)) if rec else False,
            "arcade_wins": int(rec.get("arcade_wins", 0)) if rec else 0,
            "ranked_wins": int(rec.get("ranked_wins", 0)) if rec else 0,
            "best_points": int(rec.get("best_points", 0)) if rec else 0,
            "best_yaku": rec.get("best_yaku", []) if rec else [],
            "last_unlocked_at": rec.get("last_unlocked_at", "") if rec else "",
        })
    return {
        "tiers": [TIER_META["double_yakuman"], TIER_META["yakuman"], TIER_META["high_yaku"]],
        "difficulties": [DIFFICULTY_META["easy"], DIFFICULTY_META["normal"], DIFFICULTY_META["hard"]],
        "scenarios": items,
        "unlocked_count": sum(1 for it in items if it["unlocked"]),
        "total_count": len(items),
        "yakuman_unlocked_count": sum(1 for it in items if it["is_yakuman"] and it["unlocked"]),
        "yakuman_total_count": sum(1 for it in items if it["is_yakuman"]),
        "total_arcade_games": int(coll.get("total_arcade_games", 0)),
    }


# ---------------------------------------------------------------------------
# 136-Tile Custom Wall Builder
# ---------------------------------------------------------------------------

def _pai_to_t34(pai: str) -> int:
    return riichi_engine.mjai_to_tid(pai) // 4


class WallBuilder:
    """Safely constructs a valid 136-tile wall with zero duplicate tile IDs.

    Rust `Wall` layout:
      0..4        : rinshan tiles (drawn sequentially on Kan 1..4)
      4,6,8,10,12 : dora indicators
      5,7,9,11,13 : ura-dora indicators
      14..27      : seat 0 initial hand (13 tiles)
      27..40      : seat 1 initial hand (13 tiles)
      40..53      : seat 2 initial hand (13 tiles)
      53..66      : seat 3 initial hand (13 tiles)
      66..136     : live draw queue (70 draws; first draw goes to `oya`)
    """

    def __init__(self, rng: random.Random) -> None:
        self.rng = rng
        self.used: set[int] = set()
        self.slots: list[Optional[int]] = [None] * 136

    def alloc(self, pai: str) -> int:
        if pai in ("5mr", "0m") and 16 not in self.used:
            self.used.add(16)
            return 16
        if pai in ("5pr", "0p") and 52 not in self.used:
            self.used.add(52)
            return 52
        if pai in ("5sr", "0s") and 88 not in self.used:
            self.used.add(88)
            return 88

        t34 = _pai_to_t34(pai)
        # Prefer non-red copies for plain "5m"/"5p"/"5s", falling back to red 5 only if needed
        order = [1, 2, 3, 0] if t34 in (4, 13, 22) else [0, 1, 2, 3]
        for c in order:
            tid = t34 * 4 + c
            if tid not in self.used:
                self.used.add(tid)
                return tid
        raise ValueError(f"WallBuilder: tile {pai} exhausted all 4 copies")

    def remaining_copies(self, pai: str) -> int:
        t34 = _pai_to_t34(pai)
        return sum(1 for c in range(4) if (t34 * 4 + c) not in self.used)

    def try_alloc(self, pai: str) -> Optional[int]:
        if self.remaining_copies(pai) <= 0:
            return None
        return self.alloc(pai)

    def alloc_random_excluding(self, excluded_t34s: set[int], *, only_middles: bool = False) -> int:
        pool: list[int] = []
        for tid in range(136):
            if tid in self.used:
                continue
            t34 = tid // 4
            if t34 in excluded_t34s:
                continue
            if only_middles:
                if t34 >= 27 or (t34 % 9) in (0, 8):
                    continue
            pool.append(tid)
        if not pool:
            # Relax only_middles if needed
            pool = [tid for tid in range(136) if tid not in self.used and (tid // 4) not in excluded_t34s]
        if not pool:
            pool = [tid for tid in range(136) if tid not in self.used]
        tid = self.rng.choice(pool)
        self.used.add(tid)
        return tid

    def set_slot_tid(self, idx: int, tid: int) -> None:
        if not (0 <= idx < 136):
            raise ValueError(f"Wall slot out of range: {idx}")
        if self.slots[idx] is not None:
            raise ValueError(f"Wall slot {idx} already occupied")
        self.slots[idx] = tid

    def set_rinshan(self, kan_idx: int, pai: str) -> None:
        tid = self.alloc(pai)
        self.set_slot_tid(kan_idx, tid)

    def set_dora_indicator(self, dora_idx: int, pai: str) -> None:
        tid = self.try_alloc(pai)
        if tid is not None:
            self.set_slot_tid(4 + dora_idx * 2, tid)

    def set_hand(self, seat: int, pais: list[str]) -> None:
        if len(pais) != 13:
            raise ValueError(f"Seat {seat} hand must have 13 tiles, got {len(pais)}")
        base = 14 + seat * 13
        for i, pai in enumerate(pais):
            self.set_slot_tid(base + i, self.alloc(pai))

    def set_hand_tids(self, seat: int, tids: list[int]) -> None:
        if len(tids) != 13:
            raise ValueError(f"Seat {seat} hand must have 13 tiles, got {len(tids)}")
        base = 14 + seat * 13
        for i, tid in enumerate(tids):
            self.set_slot_tid(base + i, tid)

    def place_draw(self, offset: int, pai: str, *, step: int = 4) -> bool:
        """Place `pai` into live draw slot `66 + offset`; if occupied, advance by `step`."""
        tid = self.try_alloc(pai)
        if tid is None:
            return False
        pos = 66 + offset
        while pos < 136 and self.slots[pos] is not None:
            pos += step
        if pos >= 136:
            # Find any free live slot
            for p in range(66, 136):
                if self.slots[p] is None:
                    pos = p
                    break
            else:
                self.used.discard(tid)
                return False
        self.slots[pos] = tid
        return True

    def place_draw_tid(self, offset: int, tid: int, *, step: int = 4) -> bool:
        pos = 66 + offset
        while pos < 136 and self.slots[pos] is not None:
            pos += step
        if pos >= 136:
            return False
        self.slots[pos] = tid
        return True

    def finish(self) -> list[int]:
        leftover = [t for t in range(136) if t not in self.used]
        self.rng.shuffle(leftover)
        li = 0
        for idx in range(136):
            if self.slots[idx] is None:
                self.slots[idx] = leftover[li]
                li += 1
        wall = [int(x) for x in self.slots]
        assert len(wall) == 136 and len(set(wall)) == 136, "Wall integrity check failed"
        return wall


def _pick_junks(wb: WallBuilder, count: int, excluded_pais: list[str], *, only_middles: bool = True) -> list[int]:
    excl = {_pai_to_t34(p) for p in excluded_pais}
    return [wb.alloc_random_excluding(excl, only_middles=only_middles) for _ in range(count)]


def _random_clean_tenpai_hand(rng: random.Random) -> tuple[list[str], str]:
    """Generate a visually pleasing, non-yakuman 13-tile tenpai hand + winning tile (< 9 yaochuu)."""
    suits = ["m", "p", "s"]
    rng.shuffle(suits)
    s1, s2, s3 = suits

    # 3 middle sequences + 1 pair + 1 ryanmen wait (zero chance of accidentally forming yakuman or kyuushu!)
    m1 = rng.choice([2, 3, 4, 5, 6])
    m2 = rng.choice([2, 3, 4, 5, 6])
    m3 = rng.choice([2, 3, 4, 5, 6])
    wait_low = rng.choice([3, 4, 5, 6])
    pair_tile = rng.choice(["P", "F", "C", f"{rng.choice([2, 3, 7, 8])}{s1}"])

    def fmt(n: int, s: str) -> str:
        return f"5{s}r" if n == 5 else f"{n}{s}"

    hand: list[str] = [
        fmt(m1, s1), fmt(m1 + 1, s1), fmt(m1 + 2, s1),
        fmt(m2, s2), fmt(m2 + 1, s2), fmt(m2 + 2, s2),
        fmt(m3, s3), fmt(m3 + 1, s3), fmt(m3 + 2, s3),
        pair_tile, pair_tile,
        fmt(wait_low, s1), fmt(wait_low + 1, s1),
    ]
    win_n = rng.choice([wait_low - 1, wait_low + 2])
    win_tile = fmt(win_n, s1)
    # Guard against > 4 copies (extremely unlikely, but enforce!)
    counts: dict[int, int] = {}
    for p in hand + [win_tile]:
        t34 = _pai_to_t34(p)
        counts[t34] = counts.get(t34, 0) + 1
    if max(counts.values()) <= 4:
        return hand, win_tile
    # Clean deterministic fallback
    return (
        ["2m", "3m", "4m", "4p", "5pr", "6p", "6s", "7s", "8s", "3s", "4s", "C", "C"],
        "5sr",
    )


def _fmt_suit_tile(n: int, suit: str, *, prefer_red: bool = False) -> str:
    if n == 5 and prefer_red:
        return f"5{suit}r"
    return f"{n}{suit}"


# ---------------------------------------------------------------------------
# Individual Scenario Wall Generators (all 16!)
# ---------------------------------------------------------------------------

def _build_wall_kokushi_13(rng: random.Random, difficulty: ArcadeDifficulty) -> tuple[list[int], int]:
    wb = WallBuilder(rng)
    order = list(YAOCHUU_ALL)
    rng.shuffle(order)

    if difficulty == "easy":
        have = order[:12]
        missing = order[12]
        junk_tids = _pick_junks(wb, 2, YAOCHUU_ALL, only_middles=True)
        hand_tids = [wb.alloc(p) for p in have] + [junk_tids[0]]
        wb.set_hand_tids(0, hand_tids)
        # Turn 1 (draw 0): harmless middle tile -> player discards junk
        wb.place_draw_tid(0, junk_tids[1])
        # Turn 2 (draw 4): the 13th distinct yaochuu -> enters 13-way tenpai!
        wb.place_draw(4, missing)
        # Opponents & player draws right after entering 13-way tenpai: rich yaochuu!
        win_pool = list(YAOCHUU_ALL)
        rng.shuffle(win_pool)
        wb.place_draw(5, win_pool[0])   # opponent 1 turn 2
        wb.place_draw(7, win_pool[1])   # opponent 3 turn 2
        wb.place_draw(8, win_pool[2])   # player turn 3 draw -> Tsumo 13-wait!
        wb.place_draw(9, win_pool[3])
        wb.place_draw(12, win_pool[4])
        wb.place_draw(16, win_pool[5])
    else:
        have = order[:11]
        miss1, miss2 = order[11], order[12]
        junk_tids = _pick_junks(wb, 3, YAOCHUU_ALL, only_middles=True)
        hand_tids = [wb.alloc(p) for p in have] + junk_tids[:2]
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw_tid(0, junk_tids[2])
        wb.place_draw(4, miss1)
        wb.place_draw(12, miss2)
        win_pool = list(YAOCHUU_ALL)
        rng.shuffle(win_pool)
        wb.place_draw(16, win_pool[0])
        wb.place_draw(20, win_pool[1])
        wb.place_draw(24, win_pool[2])

    return wb.finish(), 0


def _build_wall_chuuren_9(rng: random.Random, difficulty: ArcadeDifficulty) -> tuple[list[int], int]:
    wb = WallBuilder(rng)
    suit = rng.choice(["m", "p", "s"])
    other_suits = [s for s in ("m", "p", "s") if s != suit]
    core = [
        f"1{suit}", f"1{suit}", f"1{suit}",
        f"2{suit}", f"3{suit}", f"4{suit}",
        f"5{suit}r",
        f"6{suit}", f"7{suit}", f"8{suit}",
        f"9{suit}", f"9{suit}", f"9{suit}",
    ]
    suit_all = [f"{n}{suit}" for n in range(1, 10)]
    junk_pool = [f"{n}{s}" for s in other_suits for n in range(2, 9)]

    if difficulty == "easy":
        # Remove 1 tile from 2..8 so the iconic 111...999 pillars are immediately visible!
        miss_idx = rng.choice([3, 4, 5, 6, 7, 8, 9])
        miss_tile = core[miss_idx]
        start_core = core[:miss_idx] + core[miss_idx + 1 :]
        j1, j2 = rng.sample(junk_pool, 2)
        wb.set_hand(0, start_core + [j1])
        wb.place_draw(0, j2)           # Turn 1 draw: discard off-suit
        wb.place_draw(4, miss_tile)    # Turn 2 draw: completes 1112345678999 -> 9-wait tenpai!
        # Deliver winning target-suit tiles right after Turn 2
        wins = [f"{n}{suit}" for n in [2, 3, 4, 5, 6, 7, 8]]
        rng.shuffle(wins)
        wb.place_draw(5, wins[0])      # opponent turn 2 discard -> Ron!
        wb.place_draw(7, wins[1])      # opponent turn 2 discard -> Ron!
        wb.place_draw(8, wins[2])      # player turn 3 draw -> Tsumo!
        wb.place_draw(12, wins[3])
        wb.place_draw(16, wins[4])
    else:
        miss_idxs = sorted(rng.sample([3, 4, 5, 6, 7, 8, 9], 2), reverse=True)
        miss1, miss2 = core[miss_idxs[0]], core[miss_idxs[1]]
        start_core = [t for i, t in enumerate(core) if i not in miss_idxs]
        j1, j2, j3 = rng.sample(junk_pool, 3)
        wb.set_hand(0, start_core + [j1, j2])
        wb.place_draw(0, j3)
        wb.place_draw(4, miss1)
        wb.place_draw(12, miss2)
        wins = [f"{n}{suit}" for n in [2, 3, 4, 5, 6, 7, 8]]
        rng.shuffle(wins)
        wb.place_draw(16, wins[0])
        wb.place_draw(20, wins[1])
        wb.place_draw(24, wins[2])

    return wb.finish(), 0


def _build_wall_suuankou_tanki(rng: random.Random, difficulty: ArcadeDifficulty) -> tuple[list[int], int]:
    wb = WallBuilder(rng)
    # Pick 6 well-separated tile types so they never form accidental sequences
    candidates = [
        "1m", "5m", "9m",
        "2p", "6p", "9p",
        "1s", "5s", "8s",
        "E", "S", "W", "P", "F", "C",
    ]
    a, b, c, d, tanki_x, tanki_y = rng.sample(candidates, 6)
    core_set = [a, b, c, d, tanki_x, tanki_y]

    def fmt_first(p: str) -> str:
        return f"{p}r" if p in ("5m", "5p", "5s") else p

    if difficulty == "easy":
        # Hand: AAA BBB CCC DD + X + Y (13 tiles).
        # Turn 1 draw (offset 0): 3rd D -> completes 4th concealed triplet!
        # Player freely chooses EITHER X or Y as their Tanki wait — BOTH X and Y are queued right after!
        hand_pais = [
            fmt_first(a), a, a,
            fmt_first(b), b, b,
            fmt_first(c), c, c,
            fmt_first(d), d,
            fmt_first(tanki_x),
            fmt_first(tanki_y),
        ]
        wb.set_hand(0, hand_pais)
        wb.place_draw(0, d)        # Turn 1 draw: 4th concealed triplet complete!
        wb.place_draw(1, tanki_x)  # opp 1 -> Ron X (if waiting on X)
        wb.place_draw(2, tanki_y)  # opp 2 -> Ron Y (if waiting on Y)
        wb.place_draw(4, tanki_x)  # player draw 2 -> Tsumo X
        wb.place_draw(5, tanki_y)  # opp 1 turn 2 -> Ron Y
        wb.place_draw(8, tanki_y)  # player draw 3 -> Tsumo Y
        wb.place_draw(9, tanki_x)
    else:
        junks = _pick_junks(wb, 1, core_set, only_middles=True)
        hand_pais = [
            fmt_first(a), a, a,
            fmt_first(b), b, b,
            fmt_first(c), c,
            fmt_first(d), d,
            fmt_first(tanki_x),
            fmt_first(tanki_y),
        ]
        hand_tids = [wb.alloc(p) for p in hand_pais] + [junks[0]]
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw(0, c)
        wb.place_draw(4, d)
        wb.place_draw(8, tanki_x)
        wb.place_draw(12, tanki_y)
        wb.place_draw(16, tanki_x)
        wb.place_draw(20, tanki_y)

    return wb.finish(), 0


def _build_wall_daisuushii(rng: random.Random, difficulty: ArcadeDifficulty) -> tuple[list[int], int]:
    wb = WallBuilder(rng)
    winds = list(WINDS)
    rng.shuffle(winds)
    w1, w2, w3, w4 = winds
    pair = rng.choice(["5mr", "5pr", "5sr", "2m", "8p", "6s"])
    pair_plain = pair.rstrip("r")
    core = WINDS + [pair_plain]

    if difficulty == "easy":
        junks = _pick_junks(wb, 2, core, only_middles=True)
        hand_tids = [wb.alloc(p) for p in [w1, w1, w1, w2, w2, w2, w3, w3, w4, w4, pair, pair_plain]] + [junks[0]]
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw_tid(0, junks[1])
        # Feed W3 & W4 right into opponents' early discards (for easy Pon/Ron!) AND player draws (for menzen!)
        wb.place_draw(1, w3)          # opp 1 turn 1 -> Pon W3!
        wb.place_draw(2, w4)          # opp 2 -> Ron W4 for 大四喜!
        wb.place_draw(4, w3)          # player turn 2 (if stayed menzen)
        wb.place_draw(5, w4)
        wb.place_draw(8, w4)          # player turn 3 (if stayed menzen)
    else:
        junks = _pick_junks(wb, 4, core, only_middles=True)
        hand_tids = [wb.alloc(p) for p in [w1, w1, w2, w2, w3, w3, w4, w4, pair, pair_plain]] + junks[:3]
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw_tid(0, junks[3])
        wb.place_draw(1, w1)
        wb.place_draw(2, w2)
        wb.place_draw(4, w3)
        wb.place_draw(6, w4)
        wb.place_draw(8, w1)
        wb.place_draw(10, w2)
        wb.place_draw(12, w3)
        wb.place_draw(16, w4)

    return wb.finish(), 0


def _build_wall_tenhou(rng: random.Random, difficulty: ArcadeDifficulty) -> tuple[list[int], int]:
    wb = WallBuilder(rng)
    hand, win_tile = _random_clean_tenpai_hand(rng)
    wb.set_hand(0, hand)
    # Seat 0 (oya=0) draws slot 66 on Turn 1 -> instant 天和 (Tenhou)!
    wb.place_draw(0, win_tile)
    return wb.finish(), 0


def _build_wall_daisangen(rng: random.Random, difficulty: ArcadeDifficulty) -> tuple[list[int], int]:
    wb = WallBuilder(rng)
    dragons = list(DRAGONS)
    rng.shuffle(dragons)
    d1, d2, d3 = dragons
    suit = rng.choice(["m", "p", "s"])
    seq_start = rng.choice([2, 3, 4, 5, 6])
    seq = [_fmt_suit_tile(seq_start + k, suit, prefer_red=True) for k in range(3)]
    other_suit = rng.choice([s for s in ("m", "p", "s") if s != suit])
    pair_n = rng.choice([2, 3, 5, 7, 8])
    pair = _fmt_suit_tile(pair_n, other_suit, prefer_red=True)
    pair_plain = f"{pair_n}{other_suit}"
    core = DRAGONS + [f"{seq_start + k}{suit}" for k in range(3)] + [pair_plain]

    if difficulty == "easy":
        junks = _pick_junks(wb, 2, core, only_middles=True)
        hand_tids = [wb.alloc(p) for p in [d1, d1, d1, d2, d2, d3, d3, *seq, pair, pair_plain]] + [junks[0]]
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw_tid(0, junks[1])
        wb.place_draw(1, d2)          # opp 1 -> Pon D2
        wb.place_draw(2, d3)          # opp 2 -> Ron D3 for 大三元!
        wb.place_draw(4, d2)          # player draw (if menzen)
        wb.place_draw(5, d3)
        wb.place_draw(8, d3)
    else:
        junks = _pick_junks(wb, 4, core, only_middles=True)
        hand_tids = [wb.alloc(p) for p in [d1, d1, d2, d2, d3, d3, *seq, pair]] + junks[:3]
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw_tid(0, junks[3])
        wb.place_draw(1, d1)
        wb.place_draw(4, d2)
        wb.place_draw(6, d3)
        wb.place_draw(8, d1)
        wb.place_draw(12, d2)
        wb.place_draw(14, pair_plain)
        wb.place_draw(16, d3)
        wb.place_draw(20, pair_plain)

    return wb.finish(), 0


def _build_wall_tsuuiisou(rng: random.Random, difficulty: ArcadeDifficulty) -> tuple[list[int], int]:
    wb = WallBuilder(rng)
    chosen = rng.sample(HONORS, 5)
    h1, h2, h3, h4, h5 = chosen

    if difficulty == "easy":
        junks = _pick_junks(wb, 2, HONORS, only_middles=True)
        hand_tids = [wb.alloc(p) for p in [h1, h1, h1, h2, h2, h2, h3, h3, h4, h4, h5, h5]] + [junks[0]]
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw_tid(0, junks[1])
        wb.place_draw(1, h3)
        wb.place_draw(2, h4)
        wb.place_draw(3, h5)
        wb.place_draw(4, h3)
        wb.place_draw(8, h4)
        wb.place_draw(12, h5)
    else:
        junks = _pick_junks(wb, 4, HONORS, only_middles=True)
        hand_tids = [wb.alloc(p) for p in [h1, h1, h2, h2, h3, h3, h4, h4, h5, h5]] + junks[:3]
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw_tid(0, junks[3])
        wb.place_draw(1, h1)
        wb.place_draw(2, h2)
        wb.place_draw(4, h3)
        wb.place_draw(6, h4)
        wb.place_draw(8, h1)
        wb.place_draw(12, h2)
        wb.place_draw(16, h3)
        wb.place_draw(20, h4)

    return wb.finish(), 0


def _build_wall_ryuuiisou(rng: random.Random, difficulty: ArcadeDifficulty) -> tuple[list[int], int]:
    wb = WallBuilder(rng)
    # Green tiles: 2s, 3s, 4s, 6s, 8s, F
    if difficulty == "easy":
        junks = _pick_junks(wb, 2, GREEN_TILES, only_middles=True)
        hand_pais = ["2s", "3s", "4s", "2s", "3s", "6s", "6s", "8s", "8s", "F", "F"]
        hand_tids = [wb.alloc(p) for p in hand_pais] + junks[:2]
        wb.set_hand_tids(0, hand_tids)
        # Turn 1 draw: 4s completes second 234s! Now 234s 234s 66s 88s FF + junk
        wb.place_draw(0, "4s")
        wb.place_draw(1, "6s")   # opp 1 -> Pon 6s!
        wb.place_draw(2, "8s")   # opp 2 -> Pon 8s!
        wb.place_draw(3, "F")    # opp 3 -> Ron F!
        wb.place_draw(4, "6s")   # player draw
        wb.place_draw(5, "8s")
        wb.place_draw(8, "F")
        wb.place_draw(12, "4s")
    else:
        junks = _pick_junks(wb, 3, GREEN_TILES, only_middles=True)
        hand_pais = ["2s", "3s", "4s", "2s", "3s", "6s", "6s", "8s", "8s", "F"]
        hand_tids = [wb.alloc(p) for p in hand_pais] + junks[:3]
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw(0, "4s")
        wb.place_draw(1, "6s")
        wb.place_draw(4, "F")
        wb.place_draw(6, "8s")
        wb.place_draw(8, "6s")
        wb.place_draw(12, "8s")
        wb.place_draw(16, "F")
        wb.place_draw(20, "4s")

    return wb.finish(), 0


def _build_wall_chinroutou(rng: random.Random, difficulty: ArcadeDifficulty) -> tuple[list[int], int]:
    wb = WallBuilder(rng)
    chosen = rng.sample(TERMINALS, 5)
    t1, t2, t3, t4, t5 = chosen

    if difficulty == "easy":
        junks = _pick_junks(wb, 2, TERMINALS, only_middles=True)
        hand_tids = [wb.alloc(p) for p in [t1, t1, t1, t2, t2, t2, t3, t3, t4, t4, t5, t5]] + [junks[0]]
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw_tid(0, junks[1])
        wb.place_draw(1, t3)
        wb.place_draw(2, t4)
        wb.place_draw(3, t5)
        wb.place_draw(4, t3)
        wb.place_draw(8, t4)
        wb.place_draw(12, t5)
    else:
        junks = _pick_junks(wb, 4, TERMINALS, only_middles=True)
        hand_tids = [wb.alloc(p) for p in [t1, t1, t2, t2, t3, t3, t4, t4, t5, t5]] + junks[:3]
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw_tid(0, junks[3])
        wb.place_draw(1, t1)
        wb.place_draw(2, t2)
        wb.place_draw(4, t3)
        wb.place_draw(6, t4)
        wb.place_draw(8, t1)
        wb.place_draw(12, t2)
        wb.place_draw(16, t3)
        wb.place_draw(20, t4)

    return wb.finish(), 0


def _build_wall_shousuushii(rng: random.Random, difficulty: ArcadeDifficulty) -> tuple[list[int], int]:
    wb = WallBuilder(rng)
    winds = list(WINDS)
    rng.shuffle(winds)
    w1, w2, w3, wp = winds
    suit = rng.choice(["m", "p", "s"])
    seq_start = rng.choice([2, 3, 4, 5, 6])
    seq = [_fmt_suit_tile(seq_start + k, suit, prefer_red=True) for k in range(3)]
    core = WINDS + [f"{seq_start + k}{suit}" for k in range(3)]

    if difficulty == "easy":
        junks = _pick_junks(wb, 2, core, only_middles=True)
        hand_tids = [wb.alloc(p) for p in [w1, w1, w1, w2, w2, w3, w3, wp, wp, *seq]] + [junks[0]]
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw_tid(0, junks[1])
        wb.place_draw(1, w2)    # opp 1 -> Pon W2
        wb.place_draw(2, w3)    # opp 2 -> Ron W3 for 小四喜!
        wb.place_draw(4, w2)
        wb.place_draw(5, w3)
        wb.place_draw(8, w3)
    else:
        junks = _pick_junks(wb, 4, core, only_middles=True)
        hand_tids = [wb.alloc(p) for p in [w1, w1, w2, w2, w3, w3, wp, *seq]] + junks[:3]
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw_tid(0, junks[3])
        wb.place_draw(1, w1)
        wb.place_draw(4, w2)
        wb.place_draw(6, w3)
        wb.place_draw(8, w1)
        wb.place_draw(12, w2)
        wb.place_draw(14, wp)
        wb.place_draw(16, w3)
        wb.place_draw(20, wp)

    return wb.finish(), 0


def _build_wall_suukantsu(rng: random.Random, difficulty: ArcadeDifficulty) -> tuple[list[int], int]:
    wb = WallBuilder(rng)
    pool = ["1m", "5m", "9m", "2p", "5p", "8p", "1s", "5s", "9s", "E", "P", "F", "C"]
    a, b, c, d, pair = rng.sample(pool, 5)
    core = [a, b, c, d, pair]

    def quad(p: str) -> list[str]:
        if p in ("5m", "5p", "5s"):
            return [f"{p}r", p, p, p]
        return [p, p, p, p]

    def triple(p: str) -> list[str]:
        if p in ("5m", "5p", "5s"):
            return [f"{p}r", p, p]
        return [p, p, p]

    def pair_one(p: str) -> str:
        return f"{p}r" if p in ("5m", "5p", "5s") else p

    if difficulty == "easy":
        # Hand: AAAA + BBBB + CCC + DD (13 tiles).
        # Draw 0 (slot 66): pair #1!
        # Rinshan[0..3]: C4, D3, D4, pair #2!
        # Chaining 4 Ankans on Turn 1 triggers 岭上开花 + 四杠子 (+ 四暗刻单骑 = 三倍役满!!),
        # AND even if player discards & splits Kans across turns, pair #3/#4 arrive in early draws!
        hand_pais = quad(a) + quad(b) + triple(c) + [pair_one(d), d]
        wb.set_hand(0, hand_pais)
        wb.set_rinshan(0, c)
        wb.set_rinshan(1, d)
        wb.set_rinshan(2, d)
        wb.set_rinshan(3, pair)
        wb.place_draw(0, pair_one(pair))
        wb.place_draw(1, pair)
        wb.place_draw(4, pair)
    else:
        # Hand: AAAA + BBB + CCC + DD + junk (13 tiles) — lets player mix Daiminkan / Ankan / Kakan!
        junks = _pick_junks(wb, 1, core, only_middles=True)
        hand_pais = quad(a) + triple(b) + triple(c) + [pair_one(d), d]
        hand_tids = [wb.alloc(p) for p in hand_pais] + junks
        wb.set_hand_tids(0, hand_tids)
        wb.set_rinshan(0, c)
        wb.set_rinshan(1, d)
        wb.set_rinshan(2, d)
        wb.set_rinshan(3, pair)
        wb.place_draw(0, pair_one(pair))
        wb.place_draw(1, b)      # opp 1 discards 4th B -> Daiminkan!
        wb.place_draw(4, pair)
        wb.place_draw(8, pair)

    return wb.finish(), 0


def _build_wall_chiihou(rng: random.Random, difficulty: ArcadeDifficulty) -> tuple[list[int], int]:
    """Human is seat 0 (South), dealer is seat 3 (East).

    Seat 3 draws slot 66 and discards safely (zero calls, zero kyuushu, zero Tenhou),
    then Seat 0 draws slot 67 -> immediate 地和 (Chiihou)!
    """
    wb = WallBuilder(rng)
    hand0, win_tile = _random_clean_tenpai_hand(rng)
    wb.set_hand(0, hand0)

    # Pick an isolated honor tile not in hand0 or win_tile for Seat 3's draw (slot 66)
    hand0_t34 = {_pai_to_t34(p) for p in hand0 + [win_tile]}
    safe_honors = [h for h in HONORS if _pai_to_t34(h) not in hand0_t34]
    safe_discard = rng.choice(safe_honors) if safe_honors else "N"
    safe_t34 = _pai_to_t34(safe_discard)

    # Place slot 66 (Seat 3's 1st draw = isolated safe honor) and slot 67 (Seat 0's 1st draw = winning tile!)
    wb.place_draw(0, safe_discard)
    wb.place_draw(1, win_tile)

    # Build safe non-winning, non-calling hands for Seats 1, 2, 3:
    # - Seat 3 holds disconnected middle tiles (< 9 terminals/honors, shanten >= 3, zero copies of safe_discard)
    # - Seats 1 & 2 hold ZERO copies of safe_discard so nobody can Pon/Chi/Ron Seat 3's discard!
    excl_for_others = {safe_t34, _pai_to_t34(win_tile)}
    # Seat 3: 13 disconnected non-winning tiles (prefer spaced middle tiles + at most 2 honors)
    seat3_tids: list[int] = []
    # Pick 13 distinct tile types from unused tiles excluding safe_t34 & win_tile so Seat 3 is guaranteed high shanten (no Tenhou!)
    used_t34_s3: set[int] = set(excl_for_others)
    # Guarantee < 8 yaochuu so Seat 3 NEVER triggers kyuushu_kyuuhai
    cand_middles = [t34 for t34 in range(27) if (t34 % 9) not in (0, 8) and t34 not in used_t34_s3]
    rng.shuffle(cand_middles)
    for t34 in cand_middles:
        if len(seat3_tids) >= 13:
            break
        # Ensure we don't accidentally create a winning hand: keep spread across suits, max 1 copy per t34
        avail = [t34 * 4 + c for c in range(4) if (t34 * 4 + c) not in wb.used]
        if avail:
            tid = avail[0]
            wb.used.add(tid)
            seat3_tids.append(tid)
            used_t34_s3.add(t34)
    # Verify seat 3 with slot 66 is NOT winning (if by freak chance shanten <= 0, swap one tile)
    slot66_tid = wb.slots[66]
    assert slot66_tid is not None
    if riichi_engine.calculate_shanten(seat3_tids) <= 0:
        # Replace last tile with a distinct honor
        for h in safe_honors:
            if h != safe_discard:
                t = wb.try_alloc(h)
                if t is not None:
                    wb.used.discard(seat3_tids[-1])
                    seat3_tids[-1] = t
                    break
    wb.set_hand_tids(3, seat3_tids)

    # Give Seats 1 and 2 hands with ZERO copies of `safe_discard` (so they cannot Pon Seat 3's discard!)
    for opp_seat in (1, 2):
        opp_tids = [wb.alloc_random_excluding({safe_t34}, only_middles=False) for _ in range(13)]
        wb.set_hand_tids(opp_seat, opp_tids)

    return wb.finish(), 3  # oya = 3!


def _build_wall_ryanpeikou(rng: random.Random, difficulty: ArcadeDifficulty) -> tuple[list[int], int]:
    wb = WallBuilder(rng)
    s1, s2, s3 = rng.sample(["m", "p", "s"], 3)
    # Use middle sequences (234..678) so it cleanly stacks 断幺九 + 平和 + 二杯口!
    a1 = rng.choice([2, 3, 4, 5, 6])
    a2 = rng.choice([2, 3, 4, 5, 6])
    p_n = rng.choice([3, 4, 5, 6, 7])

    seq1 = [_fmt_suit_tile(a1 + k, s1, prefer_red=(k == 0)) for k in range(3)]
    seq1_b = [f"{a1 + k}{s1}" for k in range(3)]
    # Make sure red 5 appears cleanly once if 5 is in seq1
    seq1 = [_fmt_suit_tile(a1 + k, s1, prefer_red=True) for k in range(3)]
    seq2 = [_fmt_suit_tile(a2 + k, s2, prefer_red=True) for k in range(3)]
    seq2_b = [f"{a2 + k}{s2}" for k in range(3)]
    pair_a = _fmt_suit_tile(p_n, s3, prefer_red=True)
    pair_b = f"{p_n}{s3}"

    # Target 14 tiles: seq1 + seq1_b + seq2 + seq2_b + pair_a + pair_b
    # Wait tile is seq1_b[2] (high end of ryanmen -> 平和 + 断幺九 + 二杯口!)
    win_tile = seq1_b[2]
    # Also avoid feeding the OTHER side of the ryanmen (a1 - 1) early so player wins on `win_tile` = 二杯口!
    excl = (
        [f"{a1 - 1}{s1}"]
        + [f"{a1 + k}{s1}" for k in range(3)]
        + [f"{a2 + k}{s2}" for k in range(3)]
        + [pair_b]
    )

    if difficulty == "easy":
        # Missing: seq2_b[2] (arrives on Turn 1 draw!) and win_tile (arrives on opp 1 / Turn 2 draw!)
        junks = _pick_junks(wb, 1, excl, only_middles=True)
        hand_pais = seq1 + seq1_b[:2] + seq2 + seq2_b[:2] + [pair_a, pair_b]
        hand_tids = [wb.alloc(p) for p in hand_pais] + junks
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw(0, seq2_b[2])  # Turn 1 draw -> discard junk -> Tenpai for 二杯口 + 平和 + 断幺!
        wb.place_draw(1, win_tile)   # opp 1 -> Ron!
        wb.place_draw(4, win_tile)   # player turn 2 -> Tsumo!
        wb.place_draw(8, win_tile)
    else:
        junks = _pick_junks(wb, 2, excl, only_middles=True)
        hand_pais = seq1 + seq1_b[:2] + seq2 + seq2_b[:1] + [pair_a, pair_b]
        hand_tids = [wb.alloc(p) for p in hand_pais] + junks
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw(0, seq2_b[1])
        wb.place_draw(4, seq2_b[2])
        wb.place_draw(8, win_tile)
        wb.place_draw(12, win_tile)

    return wb.finish(), 0


def _build_wall_chinitsu_multi(rng: random.Random, difficulty: ArcadeDifficulty) -> tuple[list[int], int]:
    wb = WallBuilder(rng)
    suit = rng.choice(["m", "p", "s"])
    other_suits = [s for s in ("m", "p", "s") if s != suit]
    junk_pool = [f"{n}{s}" for s in other_suits for n in range(2, 9)]

    # Famous 7-wait / 8-wait Chinitsu shapes!
    # Shape A: 222 3 44 555 66 7 8 -> 13 tiles, waits on 1,2,3,4,5,6,7,8,9? Let's verify exact clean 7-wait:
    # `222 345 556 678` + `4` = 222 3 44 555 66 7 8 (waits: 1,3,4,5,6,7,8,9 = 8 waits!)
    # Shape B: `222 345 678 456 7` = 222 3 44 55 66 77 8 (waits: 1,3,4,5,6,7,8,9!)
    shapes = [
        [2, 2, 2, 3, 4, 4, 5, 5, 5, 6, 6, 7, 8],
        [2, 2, 2, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8],
        [2, 3, 3, 3, 4, 5, 5, 6, 6, 6, 7, 7, 8],
    ]
    nums = list(rng.choice(shapes))
    used_red = False
    tiles: list[str] = []
    for n in nums:
        if n == 5 and not used_red:
            tiles.append(f"5{suit}r")
            used_red = True
        else:
            tiles.append(f"{n}{suit}")

    if difficulty == "easy":
        # Replace 1 tile with off-suit junk, deliver it on Turn 1 draw -> immediate 7~8 wait Chinitsu!
        miss_tile = tiles.pop(rng.randrange(len(tiles)))
        j1 = rng.choice(junk_pool)
        wb.set_hand(0, tiles + [j1])
        wb.place_draw(0, miss_tile)
        # Queue winning suit tiles right after!
        wins = [f"{n}{suit}" for n in [1, 3, 4, 6, 7, 8, 9]]
        rng.shuffle(wins)
        wb.place_draw(1, wins[0])
        wb.place_draw(4, wins[1])
        wb.place_draw(5, wins[2])
        wb.place_draw(8, wins[3])
    else:
        miss1 = tiles.pop(rng.randrange(len(tiles)))
        miss2 = tiles.pop(rng.randrange(len(tiles)))
        j1, j2 = rng.sample(junk_pool, 2)
        wb.set_hand(0, tiles + [j1, j2])
        wb.place_draw(0, miss1)
        wb.place_draw(4, miss2)
        wins = [f"{n}{suit}" for n in [1, 3, 4, 6, 7, 8, 9]]
        rng.shuffle(wins)
        wb.place_draw(8, wins[0])
        wb.place_draw(12, wins[1])
        wb.place_draw(16, wins[2])

    return wb.finish(), 0


def _build_wall_junchan_sanshoku(rng: random.Random, difficulty: ArcadeDifficulty) -> tuple[list[int], int]:
    wb = WallBuilder(rng)
    is_low = rng.choice([True, False])
    suits = ["m", "p", "s"]
    rng.shuffle(suits)
    s1, s2, s3 = suits

    if is_low:
        # 123s1 + 123s2 + 123s3 + 789s1 + 9s2 9s2
        target_14 = [
            f"1{s1}", f"2{s1}", f"3{s1}",
            f"1{s2}", f"2{s2}", f"3{s2}",
            f"1{s3}", f"2{s3}", f"3{s3}",
            f"7{s1}", f"8{s1}", f"9{s1}",
            f"9{s2}", f"9{s2}",
        ]
        # Penchan wait on `9{s1}` (unique wait so 100% pure Junchan + Sanshoku!)
        miss_draw0 = f"3{s3}"
        win_tile = f"9{s1}"
    else:
        # 789s1 + 789s2 + 789s3 + 123s1 + 1s2 1s2
        target_14 = [
            f"7{s1}", f"8{s1}", f"9{s1}",
            f"7{s2}", f"8{s2}", f"9{s2}",
            f"7{s3}", f"8{s3}", f"9{s3}",
            f"1{s1}", f"2{s1}", f"3{s1}",
            f"1{s2}", f"1{s2}",
        ]
        miss_draw0 = f"7{s3}"
        win_tile = f"1{s1}"

    rem = list(target_14)
    rem.remove(miss_draw0)
    rem.remove(win_tile)

    if difficulty == "easy":
        junks = _pick_junks(wb, 1, target_14 + [f"6{s1}", f"4{s1}"], only_middles=True)
        hand_tids = [wb.alloc(p) for p in rem] + junks
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw(0, miss_draw0)  # Turn 1 draw -> discard junk -> Tenpai on `win_tile`!
        wb.place_draw(1, win_tile)    # opp 1 -> Ron!
        wb.place_draw(4, win_tile)    # player turn 2 -> Tsumo!
        wb.place_draw(8, win_tile)
    else:
        miss_extra = rem.pop(0)
        junks = _pick_junks(wb, 2, target_14 + [f"6{s1}", f"4{s1}"], only_middles=True)
        hand_tids = [wb.alloc(p) for p in rem] + junks
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw(0, miss_extra)
        wb.place_draw(4, miss_draw0)
        wb.place_draw(8, win_tile)
        wb.place_draw(12, win_tile)

    return wb.finish(), 0


def _build_wall_sanshoku_doukou_honroutou(rng: random.Random, difficulty: ArcadeDifficulty) -> tuple[list[int], int]:
    wb = WallBuilder(rng)
    num = rng.choice(["1", "9"])
    t1, t2, t3 = f"{num}m", f"{num}p", f"{num}s"
    dragon = rng.choice(DRAGONS)
    wind = rng.choice(WINDS)
    core = [t1, t2, t3, dragon, wind]

    if difficulty == "easy":
        junks = _pick_junks(wb, 2, core, only_middles=True)
        hand_tids = [wb.alloc(p) for p in [t1, t1, t1, t2, t2, t3, t3, dragon, dragon, dragon, wind, wind]] + [junks[0]]
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw_tid(0, junks[1])
        wb.place_draw(1, t2)     # opp 1 -> Pon t2
        wb.place_draw(2, t3)     # opp 2 -> Ron t3 for 三色同刻+混老头+对对和!
        wb.place_draw(4, t2)     # player draw (if menzen)
        wb.place_draw(5, t3)
        wb.place_draw(8, t3)
    else:
        junks = _pick_junks(wb, 4, core, only_middles=True)
        hand_tids = [wb.alloc(p) for p in [t1, t1, t2, t2, t3, t3, dragon, dragon, wind, wind]] + junks[:3]
        wb.set_hand_tids(0, hand_tids)
        wb.place_draw_tid(0, junks[3])
        wb.place_draw(1, t1)
        wb.place_draw(2, dragon)
        wb.place_draw(4, t2)
        wb.place_draw(6, t3)
        wb.place_draw(8, t1)
        wb.place_draw(12, dragon)
        wb.place_draw(16, t2)
        wb.place_draw(20, t3)

    return wb.finish(), 0


_WALL_BUILDERS = {
    "kokushi_13": _build_wall_kokushi_13,
    "chuuren_9": _build_wall_chuuren_9,
    "suuankou_tanki": _build_wall_suuankou_tanki,
    "daisuushii": _build_wall_daisuushii,
    "tenhou": _build_wall_tenhou,
    "daisangen": _build_wall_daisangen,
    "tsuuiisou": _build_wall_tsuuiisou,
    "ryuuiisou": _build_wall_ryuuiisou,
    "chinroutou": _build_wall_chinroutou,
    "shousuushii": _build_wall_shousuushii,
    "suukantsu": _build_wall_suukantsu,
    "chiihou": _build_wall_chiihou,
    "ryanpeikou": _build_wall_ryanpeikou,
    "chinitsu_multi": _build_wall_chinitsu_multi,
    "junchan_sanshoku": _build_wall_junchan_sanshoku,
    "sanshoku_doukou_honroutou": _build_wall_sanshoku_doukou_honroutou,
}


def pick_random_yakuman_id(rng: Optional[random.Random] = None) -> str:
    r = rng or random.Random()
    coll = load_yaku_collection()
    unlocked = coll.get("unlocked", {})
    uncollected = [sid for sid in YAKUMAN_IDS if sid not in unlocked]
    # Strongly favor uncollected Yakuman (75%) so the mystery box helps fill your encyclopedia!
    if uncollected and r.random() < 0.75:
        return r.choice(uncollected)
    return r.choice(YAKUMAN_IDS)


def build_arcade_scenario_env(
    scenario_id: str,
    difficulty: ArcadeDifficulty = "easy",
    seed: Optional[str] = None,
) -> tuple[Any, dict[int, Any], dict[str, Any]]:
    """Build a ready-to-play 1-kyoku Rust `RiichiEnv` (with Majsoul Double Yakuman enabled!)
    plus structured `arcade_info` metadata.
    """
    is_mystery = scenario_id == "random_yakuman"
    resolved_seed = seed or f"arcade-{scenario_id}-{int(time.time() * 1000)}-{random.randint(1000, 9999)}"
    rng = random.Random(resolved_seed)

    actual_id = pick_random_yakuman_id(rng) if is_mystery else scenario_id
    if actual_id not in SCENARIO_BY_ID:
        raise ValueError(f"未知的体验剧本: {scenario_id}")
    if difficulty not in DIFFICULTY_META:
        difficulty = "easy"

    sc = SCENARIO_BY_ID[actual_id]
    wall_raw, oya = _WALL_BUILDERS[actual_id](rng, difficulty)

    # Use Majsoul rule preset so Double Yakuman (双倍役满 64000 / 96000) is active!
    rule = RuleConfig.majsoul("4p-red-single")
    env, obs_dict = riichi_engine.RiichiEnv.from_custom_kyoku(
        wall_tiles=wall_raw,
        round_wind=0,
        kyoku_idx=0,
        oya=oya,
        honba=0,
        riichi_sticks=0,
        scores=[25000, 25000, 25000, 25000],
        game_mode="4p-red-single",
        rule=rule,
        seed=resolved_seed,
    )

    arcade_info: dict[str, Any] = {
        "scenario_id": sc.id,
        "requested_id": scenario_id,
        "title": sc.title,
        "subtitle": sc.subtitle,
        "tier": sc.tier,
        "tier_label": TIER_META[sc.tier]["label"],
        "han_badge": sc.han_badge,
        "points_hint": sc.points_hint,
        "difficulty": difficulty,
        "difficulty_label": DIFFICULTY_META[difficulty]["label"],
        "goal_hint": sc.goal_hint,
        "tips": sc.tips,
        "target_yaku": list(sc.target_yaku),
        "perfect_yaku": list(sc.perfect_yaku),
        "is_yakuman": sc.is_yakuman,
        "allows_open": sc.allows_open,
        "mystery": is_mystery,
        "achieved_target": False,
        "achieved_perfect": False,
        "newly_unlocked": False,
    }
    return env, obs_dict, arcade_info
