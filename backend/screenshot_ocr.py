from __future__ import annotations

import asyncio
import base64
import json
import re
import subprocess
import tempfile
from pathlib import Path
from typing import Any, Optional

from backend.rank_goals import MAJSOUL_RANKS

TOOLS_DIR = Path(__file__).resolve().parent / "tools"
SWIFT_SRC = TOOLS_DIR / "vision_ocr.swift"
OCR_BIN = TOOLS_DIR / "vision_ocr"

# Unique Majsoul 4P promotion PT thresholds -> exact RankTier
MAJSOUL_PROMO_PT_MAP: dict[int, tuple[str, str]] = {
    r.promo_pt: (r.id, r.name)
    for r in MAJSOUL_RANKS
    if r.promo_pt > 0 and r.promo_pt >= 600
}


def _ensure_ocr_binary_sync() -> Path:
    if OCR_BIN.exists() and OCR_BIN.stat().st_mtime >= SWIFT_SRC.stat().st_mtime:
        return OCR_BIN
    if not SWIFT_SRC.exists():
        raise RuntimeError("缺少 vision_ocr.swift 源码文件")
    res = subprocess.run(
        ["swiftc", "-O", str(SWIFT_SRC), "-o", str(OCR_BIN)],
        capture_output=True,
        text=True,
        timeout=60,
    )
    if res.returncode != 0:
        raise RuntimeError(f"编译 macOS Vision OCR 工具失败：{res.stderr.strip()}")
    return OCR_BIN


def _run_vision_ocr_sync(image_bytes: bytes, suffix: str = ".png") -> list[dict[str, Any]]:
    bin_path = _ensure_ocr_binary_sync()
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tf:
        tf.write(image_bytes)
        tmp_path = Path(tf.name)
    try:
        res = subprocess.run(
            [str(bin_path), str(tmp_path)],
            capture_output=True,
            text=True,
            timeout=20,
        )
        if res.returncode != 0:
            raise RuntimeError(f"Apple Vision OCR 执行失败：{res.stderr.strip()}")
        items = json.loads(res.stdout)
        return items if isinstance(items, list) else []
    finally:
        tmp_path.unlink(missing_ok=True)


_NUM_RE = re.compile(r"-?\d+(?:\.\d+)?%?")
_PT_RE = re.compile(r"(\d{1,5})\s*/\s*(\d{2,5})")


def _parse_float(token: str) -> Optional[float]:
    cleaned = token.strip().replace(",", "").replace("%", "").replace("点", "").replace("巡", "").replace("位", "")
    try:
        return float(cleaned)
    except Exception:
        return None


def _find_value_near_label(
    items: list[dict[str, Any]],
    label_idx: int,
    *,
    expect_pct: bool = False,
    min_val: float = 0.0,
    max_val: float = 100000.0,
) -> Optional[float]:
    """Find the numeric value inline with a label, or spatially right/below it in 2D OCR coordinates."""
    lbl = items[label_idx]
    txt = str(lbl["text"])

    # 1. Check if the number is inside the SAME OCR box (after removing label keywords)
    nums_in_box = _NUM_RE.findall(txt)
    # Filter out leading rank digits like "1位率 28.5%" -> skip the "1" in "1位"
    filtered_inline: list[str] = []
    for n in nums_in_box:
        if expect_pct and n.endswith("%"):
            filtered_inline.append(n)
        elif not expect_pct and not n.endswith("%"):
            # Skip standalone rank digit 1..4 immediately before '位'
            if n in ("1", "2", "3", "4") and f"{n}位" in txt:
                continue
            filtered_inline.append(n)
    if not filtered_inline and expect_pct:
        for n in nums_in_box:
            if n in ("1", "2", "3", "4") and f"{n}位" in txt:
                continue
            filtered_inline.append(n)
    for tok in reversed(filtered_inline):
        v = _parse_float(tok)
        if v is not None and min_val <= v <= max_val:
            return v

    # 2. Search spatially to the right (same row) or directly below (same column)
    lx, ly, lw, lh = float(lbl["x"]), float(lbl["y"]), float(lbl["w"]), float(lbl["h"])
    lcx = lx + lw / 2.0
    lcy = ly + lh / 2.0
    candidates: list[tuple[float, float]] = []  # (distance, value)

    for j, it in enumerate(items):
        if j == label_idx:
            continue
        it_txt = str(it["text"]).strip()
        toks = _NUM_RE.findall(it_txt)
        if not toks:
            continue
        # Avoid grabbing another label box that happens to contain 1位/2位
        if any(k in it_txt for k in ("一位", "二位", "三位", "四位", "1位", "2位", "3位", "4位", "率", "平均", "对局", "連荘", "连庄")) and not any(t.endswith("%") for t in toks):
            continue
        ix, iy, iw, ih = float(it["x"]), float(it["y"]), float(it["w"]), float(it["h"])
        icx = ix + iw / 2.0
        icy = iy + ih / 2.0

        dx = ix - (lx + lw)
        dy = icy - lcy

        # Same horizontal row, to the right
        same_row_right = abs(dy) <= max(0.032, lh * 1.1) and -0.02 <= dx <= 0.24
        # Directly below in same column
        below_same_col = 0.005 <= (iy - (ly + lh)) <= 0.085 and abs(icx - lcx) <= max(0.08, lw * 0.9)

        if not (same_row_right or below_same_col):
            continue

        for tok in toks:
            if expect_pct and not tok.endswith("%") and "%" in it_txt:
                continue
            v = _parse_float(tok)
            if v is not None and min_val <= v <= max_val:
                dist = (dx if same_row_right else 0.15 + abs(iy - ly)) + abs(dy) * 2.0
                if expect_pct and tok.endswith("%"):
                    dist -= 0.04  # Prefer explicit % match
                candidates.append((dist, v))

    if candidates:
        candidates.sort(key=lambda x: x[0])
        return candidates[0][1]
    return None


def parse_stats_from_ocr_items(items: list[dict[str, Any]], platform_hint: str = "majsoul") -> dict[str, Any]:
    """Parse Majsoul or Tenhou profile/stats screenshot OCR items into structured career fields."""
    full_text = "\n".join(str(it.get("text", "")) for it in items)

    # Auto-detect platform
    platform = platform_hint
    if any(k in full_text for k in ("天鳳", "天凤", "鳳凰", "特上", "上級", "対戦数")):
        platform = "tenhou"
    elif any(k in full_text for k in ("段位场", "友人场", "更改昵称", "雀士", "雀杰", "雀豪", "雀圣", "魂天", "精选和牌", "风格属性")):
        platform = "majsoul"

    parsed: dict[str, Any] = {
        "platform": platform,
        "nickname": "",
        "level_label": "",
        "rank_id": "",
        "current_pt": None,
        "promo_pt": None,
        "total_matches": None,
        "rank1_rate": None,
        "rank2_rate": None,
        "rank3_rate": None,
        "rank4_rate": None,
        "rank1": None,
        "rank2": None,
        "rank3": None,
        "rank4": None,
        "avg_rank": None,
        "win_rate": None,
        "deal_in_rate": None,
        "riichi_rate": None,
        "call_rate": None,
        "tsumo_share": None,
        "avg_win_points": None,
        "avg_deal_in_points": None,
        "draw_tenpai_rate": None,
        "riichi_win_rate": None,
        "bust_rate": None,
        "avg_win_turn": None,
        "raw_lines": [str(it.get("text", "")) for it in items],
    }

    # 1. Detect PT ratio (e.g., "522/1000") -> uniquely infers Majsoul rank!
    for it in items:
        m = _PT_RE.search(str(it["text"]))
        if m:
            cur_pt, promo_pt = int(m.group(1)), int(m.group(2))
            if promo_pt in MAJSOUL_PROMO_PT_MAP:
                rid, rname = MAJSOUL_PROMO_PT_MAP[promo_pt]
                parsed["current_pt"] = cur_pt
                parsed["promo_pt"] = promo_pt
                parsed["rank_id"] = rid
                parsed["level_label"] = rname
                break
            elif promo_pt in (20, 80, 200, 400, 800, 1200, 1600, 2000, 2400, 2800, 3200, 3600, 4000):
                parsed["current_pt"] = cur_pt
                parsed["promo_pt"] = promo_pt

    # 2. Detect Majsoul nickname (sits directly left of "更改昵称" or "変更" on the same row)
    for idx, it in enumerate(items):
        t = str(it["text"])
        if any(k in t for k in ("更改昵称", "修改昵称", "ニックネーム")):
            ly = float(it["y"])
            lx = float(it["x"])
            left_cands = [
                other for j, other in enumerate(items)
                if j != idx and abs(float(other["y"]) - ly) <= 0.045 and float(other["x"]) < lx - 0.02
            ]
            if left_cands:
                # Pick closest box to the left
                left_cands.sort(key=lambda o: lx - float(o["x"]))
                parsed["nickname"] = str(left_cands[0]["text"]).strip()
            break

    # Explicit rank keywords in text
    rank_keywords = [
        ("魂天", "ms_celestial"),
        ("雀圣3", "ms_saint_3"), ("雀圣2", "ms_saint_2"), ("雀圣1", "ms_saint_1"),
        ("雀豪3", "ms_master_3"), ("雀豪2", "ms_master_2"), ("雀豪1", "ms_master_1"),
        ("雀杰3", "ms_expert_3"), ("雀杰2", "ms_expert_2"), ("雀杰1", "ms_expert_1"),
        ("雀士3", "ms_adept_3"), ("雀士2", "ms_adept_2"), ("雀士1", "ms_adept_1"),
        ("初心3", "ms_novice_3"), ("初心2", "ms_novice_2"), ("初心1", "ms_novice_1"),
    ]
    if not parsed["level_label"]:
        compact = full_text.replace(" ", "")
        for kw, rid in rank_keywords:
            if kw in compact:
                parsed["level_label"] = kw
                parsed["rank_id"] = rid
                break

    # 3. Match statistical metrics via label keywords + 2D spatial lookup
    metric_specs: list[tuple[str, tuple[str, ...], bool, float, float]] = [
        ("total_matches", ("总对局数", "对局数", "总场数", "総対局数", "対戦数", "对局总数"), False, 1, 50000),
        ("avg_rank", ("平均顺位", "平均順位", "均顺"), False, 1.0, 4.0),
        ("rank1_rate", ("一位率", "1位率", "一位占比"), True, 0.0, 100.0),
        ("rank2_rate", ("二位率", "2位率", "二位占比"), True, 0.0, 100.0),
        ("rank3_rate", ("三位率", "3位率", "三位占比"), True, 0.0, 100.0),
        ("rank4_rate", ("四位率", "4位率", "四位占比"), True, 0.0, 100.0),
        ("win_rate", ("和牌率", "和了率", "胡牌率"), True, 1.0, 60.0),
        ("deal_in_rate", ("放铳率", "放銃率", "点炮率"), True, 0.5, 50.0),
        ("riichi_rate", ("立直率", "リーチ率"), True, 0.5, 60.0),
        ("call_rate", ("副露率", "鸣牌率"), True, 0.0, 80.0),
        ("tsumo_share", ("自摸率", "ツモ率"), True, 0.0, 100.0),
        ("riichi_win_rate", ("立直和牌率", "立直和了率", "立直后和牌率"), True, 0.0, 100.0),
        ("draw_tenpai_rate", ("流局听牌率", "流听率", "流局聴牌率"), True, 0.0, 100.0),
        ("bust_rate", ("被飞率", "击飞率", "飛び率"), True, 0.0, 60.0),
        ("avg_win_points", ("平均打点", "和牌平均打点", "平均和牌打点", "平均和了打点"), False, 1000, 32000),
        ("avg_deal_in_points", ("平均铳点", "放铳平均打点", "平均放铳失点", "平均放銃打点"), False, 1000, 32000),
        ("avg_win_turn", ("平均和牌巡数", "和了巡数", "平均和了巡目", "和牌巡数"), False, 4.0, 18.0),
    ]

    for field, keywords, expect_pct, vmin, vmax in metric_specs:
        for idx, it in enumerate(items):
            t_clean = str(it["text"]).replace(" ", "")
            if any(kw in t_clean for kw in keywords):
                # Avoid matching "立直和牌率" when scanning for "和牌率" or "立直率"
                if field in ("win_rate", "riichi_rate") and ("立直和" in t_clean or "副露和" in t_clean):
                    continue
                if field == "avg_win_points" and ("铳" in t_clean or "銃" in t_clean):
                    continue
                val = _find_value_near_label(items, idx, expect_pct=expect_pct, min_val=vmin, max_val=vmax)
                if val is not None:
                    parsed[field] = int(round(val)) if field in ("total_matches", "avg_win_points", "avg_deal_in_points") else round(val, 2)
                    break

    # Derive 1/2/3/4 counts if total_matches + rank rates are recognized
    tm = parsed.get("total_matches")
    rates = [parsed.get("rank1_rate"), parsed.get("rank2_rate"), parsed.get("rank3_rate"), parsed.get("rank4_rate")]
    if tm and all(r is not None for r in rates):
        raw_c = [tm * float(r) / 100.0 for r in rates]
        ints = [int(round(x)) for x in raw_c]
        diff = tm - sum(ints)
        if diff != 0:
            bi = max(range(4), key=lambda i: raw_c[i])
            ints[bi] = max(0, ints[bi] + diff)
        parsed["rank1"], parsed["rank2"], parsed["rank3"], parsed["rank4"] = ints

    return parsed


def merge_ocr_results(results: list[dict[str, Any]]) -> dict[str, Any]:
    """Merge OCR outputs across 1 or more screenshots (e.g. Profile Overview + Detailed Stats tab)."""
    if not results:
        return {}
    merged = dict(results[0])
    all_lines: list[str] = []
    for res in results:
        all_lines.extend(res.get("raw_lines") or [])
        for k, v in res.items():
            if k == "raw_lines":
                continue
            if v is not None and v != "" and (merged.get(k) is None or merged.get(k) == ""):
                merged[k] = v
    # Recompute rank1..4 counts if combined across images
    tm = merged.get("total_matches")
    rates = [merged.get("rank1_rate"), merged.get("rank2_rate"), merged.get("rank3_rate"), merged.get("rank4_rate")]
    if tm and all(r is not None for r in rates) and not merged.get("rank1"):
        raw_c = [tm * float(r) / 100.0 for r in rates]
        ints = [int(round(x)) for x in raw_c]
        diff = tm - sum(ints)
        if diff != 0:
            bi = max(range(4), key=lambda i: raw_c[i])
            ints[bi] = max(0, ints[bi] + diff)
        merged["rank1"], merged["rank2"], merged["rank3"], merged["rank4"] = ints
    merged["raw_lines"] = all_lines
    return merged


async def ocr_screenshots_base64(images_b64: list[str], platform_hint: str = "majsoul") -> dict[str, Any]:
    """Run native macOS Apple Vision OCR on 1..N base64 screenshots and return merged structured career fields."""
    if not images_b64:
        raise ValueError("请先粘贴或上传至少一张战绩截图")
    results: list[dict[str, Any]] = []
    for data_url in images_b64[:4]:
        s = data_url.strip()
        suffix = ".png"
        if "," in s and s.startswith("data:"):
            header, b64_part = s.split(",", 1)
            if "jpeg" in header or "jpg" in header:
                suffix = ".jpg"
            elif "webp" in header:
                suffix = ".webp"
            s = b64_part
        img_bytes = base64.b64decode(s)
        items = await asyncio.to_thread(_run_vision_ocr_sync, img_bytes, suffix)
        results.append(parse_stats_from_ocr_items(items, platform_hint=platform_hint))
    return merge_ocr_results(results)
