from __future__ import annotations

from collections import Counter
from typing import Any
import riichienv
from riichienv import convert

# Standard 34-tile MJAI names
TILE34_TO_MJAI = [
    "1m", "2m", "3m", "4m", "5m", "6m", "7m", "8m", "9m",
    "1p", "2p", "3p", "4p", "5p", "6p", "7p", "8p", "9p",
    "1s", "2s", "3s", "4s", "5s", "6s", "7s", "8s", "9s",
    "E", "S", "W", "N", "P", "F", "C",
]

MJAI_TO_TILE34: dict[str, int] = {name: i for i, name in enumerate(TILE34_TO_MJAI)}
MJAI_TO_TILE34["5mr"] = 4
MJAI_TO_TILE34["5pr"] = 13
MJAI_TO_TILE34["5sr"] = 22

WIND_NAMES_ZH = {"E": "东", "S": "南", "W": "西", "N": "北"}
WIND_NAMES_JP = {"E": "東", "S": "南", "W": "西", "N": "北"}
SEAT_WINDS = ["E", "S", "W", "N"]

TILE_LABEL_ZH = {
    "1m": "1万", "2m": "2万", "3m": "3万", "4m": "4万", "5m": "5万", "5mr": "赤5万", "6m": "6万", "7m": "7万", "8m": "8万", "9m": "9万",
    "1p": "1筒", "2p": "2筒", "3p": "3筒", "4p": "4筒", "5p": "5筒", "5pr": "赤5筒", "6p": "6筒", "7p": "7筒", "8p": "8筒", "9p": "9筒",
    "1s": "1索", "2s": "2索", "3s": "3索", "4s": "4索", "5s": "5索", "5sr": "赤5索", "6s": "6索", "7s": "7索", "8s": "8索", "9s": "9索",
    "E": "东", "S": "南", "W": "西", "N": "北", "P": "白", "F": "发", "C": "中",
}

YAKU_ZH_MAP = {
    "Menzen Tsumo": "门前清自摸和",
    "Riichi": "立直",
    "Ippatsu": "一发",
    "Chankan": "抢杠",
    "Rinshan Kaihou": "岭上开花",
    "Haitei Raoyue": "海底捞月",
    "Houtei Raoyui": "河底捞鱼",
    "Pinfu": "平和",
    "Tanyao": "断幺九",
    "Iipeikou": "一杯口",
    "Yakuhai (Seat Wind)": "自风牌",
    "Yakuhai (Prevalent Wind)": "场风牌",
    "Yakuhai (Haku)": "役牌·白",
    "Yakuhai (Hatsu)": "役牌·发",
    "Yakuhai (Chun)": "役牌·中",
    "Double Riichi": "两立直",
    "Chiitoitsu": "七对子",
    "Chanta": "混全带幺九",
    "Ittsu": "一气通贯",
    "Sanshoku Doujun": "三色同顺",
    "Sanshoku Doukou": "三色同刻",
    "Sankantsu": "三杠子",
    "Toitoi": "对对和",
    "Sanankou": "三暗刻",
    "Shousangen": "小三元",
    "Honroutou": "混老头",
    "Ryanpeikou": "二杯口",
    "Junchan": "纯全带幺九",
    "Honitsu": "混一色",
    "Chinitsu": "清一色",
    "Dora": "宝牌",
    "Ura Dora": "里宝牌",
    "Aka Dora": "赤宝牌",
    "Tenhou": "天和",
    "Chiihou": "地和",
    "Daisangen": "大三元",
    "Suuankou": "四暗刻",
    "Suuankou Tanki": "四暗刻单骑",
    "Tsuuiisou": "字一色",
    "Ryuuiisou": "绿一色",
    "Chinroutou": "清老头",
    "Kokushi Musou": "国士无双",
    "Kokushi Musou 13-Wait": "国士无双十三面",
    "Shousuushii": "小四喜",
    "Daisuushii": "大四喜",
    "Suukantsu": "四杠子",
    "Chuuren Poutou": "九莲宝灯",
    "Junsei Chuuren Poutou": "纯正九莲宝灯",
}


def tid_to_mjai(tid: int) -> str:
    return convert.tid_to_mjai(tid)


def mjai_to_t34(pai: str) -> int:
    return MJAI_TO_TILE34.get(pai, -1)


def is_red_five(pai: str) -> bool:
    return pai in ("5mr", "5pr", "5sr")


def tile_sort_key(pai: str) -> tuple[int, int]:
    t34 = mjai_to_t34(pai)
    return (t34, 0 if is_red_five(pai) else 1)


def dora_from_indicator(indicator: str) -> str:
    t34 = mjai_to_t34(indicator)
    if t34 < 0:
        return "?"
    if t34 < 9:
        nxt = (t34 + 1) % 9
    elif t34 < 18:
        nxt = 9 + (t34 - 9 + 1) % 9
    elif t34 < 27:
        nxt = 18 + (t34 - 18 + 1) % 9
    elif t34 < 31:
        nxt = 27 + (t34 - 27 + 1) % 4
    else:
        nxt = 31 + (t34 - 31 + 1) % 3
    return TILE34_TO_MJAI[nxt]


# Complete 49-yaku map keyed by riichienv yaku_id -> (Chinese Name, closed_han, open_han)
YAKU_ID_TABLE: dict[int, tuple[str, int, int]] = {
    1: ("门前清自摸和", 1, 0),
    2: ("立直", 1, 0),
    3: ("抢杠", 1, 1),
    4: ("岭上开花", 1, 1),
    5: ("海底捞月", 1, 1),
    6: ("河底捞鱼", 1, 1),
    7: ("役牌·白", 1, 1),
    8: ("役牌·发", 1, 1),
    9: ("役牌·中", 1, 1),
    10: ("自风牌", 1, 1),
    11: ("场风牌", 1, 1),
    12: ("断幺九", 1, 1),
    13: ("一杯口", 1, 0),
    14: ("平和", 1, 0),
    15: ("混全带幺九", 2, 1),
    16: ("一气通贯", 2, 1),
    17: ("三色同顺", 2, 1),
    18: ("两立直", 2, 0),
    19: ("三色同刻", 2, 2),
    20: ("三杠子", 2, 2),
    21: ("对对和", 2, 2),
    22: ("三暗刻", 2, 2),
    23: ("小三元", 2, 2),
    24: ("混老头", 2, 2),
    25: ("七对子", 2, 0),
    26: ("纯全带幺九", 3, 2),
    27: ("混一色", 3, 2),
    28: ("二杯口", 3, 0),
    29: ("清一色", 6, 5),
    30: ("一发", 1, 0),
    31: ("宝牌", 1, 1),
    32: ("赤宝牌", 1, 1),
    33: ("里宝牌", 1, 1),
    34: ("拔北宝牌", 1, 1),
    35: ("天和", 13, 0),
    36: ("地和", 13, 0),
    37: ("大三元", 13, 13),
    38: ("四暗刻", 13, 0),
    39: ("字一色", 13, 13),
    40: ("绿一色", 13, 13),
    41: ("清老头", 13, 13),
    42: ("国士无双", 13, 0),
    43: ("小四喜", 13, 13),
    44: ("四杠子", 13, 13),
    45: ("九莲宝灯", 13, 0),
    47: ("纯正九莲宝灯", 26, 0),
    48: ("四暗刻单骑", 26, 0),
    49: ("国士无双十三面", 26, 0),
    50: ("大四喜", 26, 26),
}


def format_yaku_name(yaku_id: int) -> tuple[str, str]:
    if yaku_id in YAKU_ID_TABLE:
        zh = YAKU_ID_TABLE[yaku_id][0]
        return zh, zh
    try:
        y = riichienv.get_yaku_by_id(yaku_id)
        zh = YAKU_ZH_MAP.get(y.name_en, y.name)
        return zh, y.name
    except Exception:
        return f"役({yaku_id})", f"Yaku({yaku_id})"


def build_yaku_breakdown(
    yaku_ids: list[int],
    all_tiles_mjai: list[str],
    dora_indicators: list[str],
    ura_indicators: list[str],
    is_open: bool,
) -> list[dict[str, Any]]:
    """Build exact Chinese yaku list with individual han counts (including exact Dora/Aka/Ura counts)."""
    dora_targets = [mjai_to_t34(dora_from_indicator(ind)) for ind in dora_indicators]
    ura_targets = [mjai_to_t34(dora_from_indicator(ind)) for ind in ura_indicators]
    t34s = [mjai_to_t34(p) for p in all_tiles_mjai]

    dora_cnt = sum(t34s.count(dt) for dt in dora_targets if dt >= 0)
    aka_cnt = sum(1 for p in all_tiles_mjai if is_red_five(p))
    ura_cnt = sum(t34s.count(ut) for ut in ura_targets if ut >= 0)

    items: list[dict[str, Any]] = []
    dora_items: list[dict[str, Any]] = []
    for yid in yaku_ids:
        entry = YAKU_ID_TABLE.get(yid)
        if entry:
            name, c_han, o_han = entry
            han_val = o_han if is_open else c_han
        else:
            name, _ = format_yaku_name(yid)
            han_val = 1

        if yid == 31:
            if dora_cnt > 0:
                dora_items.append({"name": "宝牌", "han": dora_cnt, "is_dora": True})
        elif yid == 32:
            if aka_cnt > 0:
                dora_items.append({"name": "赤宝牌", "han": aka_cnt, "is_dora": True})
        elif yid == 33:
            if ura_cnt > 0:
                dora_items.append({"name": "里宝牌", "han": ura_cnt, "is_dora": True})
        else:
            items.append({"name": name, "han": han_val, "is_dora": False})

    # Place regular yaku first, then dora/aka/ura cleanly at the bottom (Tenhou order)
    return items + dora_items


def count_visible_t34(
    hand_mjai: list[str],
    all_discards: list[list[str]],
    all_melds: list[list[list[str]]],
    dora_indicators: list[str],
) -> Counter[int]:
    cnt: Counter[int] = Counter()
    for p in hand_mjai:
        t = mjai_to_t34(p)
        if t >= 0:
            cnt[t] += 1
    for river in all_discards:
        for p in river:
            t = mjai_to_t34(p)
            if t >= 0:
                cnt[t] += 1
    for mlist in all_melds:
        for tiles in mlist:
            for p in tiles:
                t = mjai_to_t34(p)
                if t >= 0:
                    cnt[t] += 1
    for p in dora_indicators:
        t = mjai_to_t34(p)
        if t >= 0:
            cnt[t] += 1
    return cnt


def compute_shanten_and_waits(
    hand_tids: list[int],
    melds_count: int,
    visible_counts: Counter[int],
) -> tuple[int, list[dict[str, Any]]]:
    """Compute shanten for a 3k+1 hand (e.g. 13, 10, 7, 4, 1 tiles) and wait/ukeire tiles."""
    if not hand_tids:
        return 8, []
    try:
        shanten = int(riichienv.calculate_shanten(hand_tids))
    except Exception:
        return 8, []

    waits: list[dict[str, Any]] = []
    if shanten <= 6:
        # Check which of 34 tile types decrease shanten (or win if shanten == 0)
        for t34 in range(34):
            rem = max(0, 4 - visible_counts.get(t34, 0))
            if shanten == 0:
                # Test win by adding tile t34*4
                test_hand = hand_tids + [t34 * 4]
                if riichienv.calculate_shanten(test_hand) == -1:
                    waits.append({"tile": TILE34_TO_MJAI[t34], "remaining": rem})
            else:
                if rem == 0:
                    continue
                test_hand = hand_tids + [t34 * 4]
                if riichienv.calculate_shanten(test_hand) < shanten:
                    waits.append({"tile": TILE34_TO_MJAI[t34], "remaining": rem})
    return shanten, waits


def compute_discard_hints(
    hand_tids: list[int],
    legal_discard_tids: list[int],
    melds_count: int,
    visible_counts: Counter[int],
) -> dict[str, dict[str, Any]]:
    """For each discardable tile in a 3k+2 hand, compute resulting shanten, waits, and ukeire."""
    hints: dict[str, dict[str, Any]] = {}
    seen_mjai: set[str] = set()
    for tid in legal_discard_tids:
        pai = tid_to_mjai(tid)
        if pai in seen_mjai:
            continue
        seen_mjai.add(pai)
        idx = -1
        for i, h in enumerate(hand_tids):
            if h == tid:
                idx = i
                break
        if idx < 0:
            continue
        rem_hand = hand_tids[:idx] + hand_tids[idx + 1 :]
        shanten, waits = compute_shanten_and_waits(rem_hand, melds_count, visible_counts)
        total_rem = sum(w["remaining"] for w in waits)
        hints[pai] = {
            "shanten": shanten,
            "is_tenpai": shanten == 0,
            "waits": waits,
            "ukeire_total": total_rem,
        }
    return hints


def tile_zh(pai: str) -> str:
    return TILE_LABEL_ZH.get(pai, pai)


def format_mjai_action_label(mjai: dict[str, Any]) -> str:
    t = mjai.get("type", "none")
    pai = mjai.get("pai", "")
    consumed = mjai.get("consumed", [])
    if t == "dahai":
        return f"打 {tile_zh(pai)}"
    if t == "reach":
        return "立直"
    if t == "hora":
        return "和牌"
    if t == "tsumo":
        return "自摸"
    if t == "ron":
        return "荣和"
    if t == "pon":
        return f"碰 {tile_zh(pai)}"
    if t == "chi":
        c = "·".join(tile_zh(x) for x in consumed)
        return f"吃 {tile_zh(pai)} ({c})" if c else f"吃 {tile_zh(pai)}"
    if t in ("ankan", "kakan", "daiminkan"):
        label = {"ankan": "暗杠", "kakan": "加杠", "daiminkan": "明杠"}[t]
        p = pai or (consumed[0] if consumed else "")
        return f"{label} {tile_zh(p)}".strip()
    if t == "ryukyoku":
        return "九种九牌"
    if t == "none":
        return "过"
    return t


def normalize_mjai_key(mjai: dict[str, Any]) -> str:
    """Canonical key for comparing two MJAI actions (ignoring actor/target/tsumogiri)."""
    t = mjai.get("type", "none")
    if t == "dahai":
        return f"dahai:{mjai.get('pai', '')}"
    if t in ("chi", "pon", "daiminkan", "ankan", "kakan"):
        c = ",".join(sorted(mjai.get("consumed", []), key=tile_sort_key))
        return f"{t}:{mjai.get('pai', '')}:{c}"
    if t in ("reach", "hora", "ryukyoku", "none"):
        return t
    return f"{t}:{mjai.get('pai', '')}"
