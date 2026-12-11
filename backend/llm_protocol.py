from __future__ import annotations

from collections import Counter
from typing import Any, Optional

import riichi_engine

from backend.tiles import (
    TILE34_TO_MJAI,
    WIND_NAMES_ZH,
    compute_discard_hints,
    compute_shanten_and_waits,
    count_visible_t34,
    dora_from_indicator,
    is_red_five,
    mjai_to_t34,
    tile_sort_key,
    tile_zh,
)

RULE_PRESET_DESC = {
    "tenhou": "天凤标准（有食断、3赤宝牌、无切上满贯、有击飞、有途中流局）",
    "mleague": "M-League 规则（有食断、3赤宝牌、有切上满贯、头跳、无击飞、无途中流局）",
    "majsoul": "雀魂规则（有食断、3赤宝牌、双倍役满开启、有击飞与西入）",
}

MODE_DESC = {
    "4p-red-east": "四麻东风战（东风场）",
    "4p-red-half": "四麻半庄战（南风场）",
    "4p-red-single": "四麻一局战",
}

SEAT_REL_ZH = {0: "自家", 1: "下家", 2: "对家", 3: "上家"}


def format_mpsz_compact(tiles_mjai: list[str]) -> str:
    """Format sorted MJAI tiles into compact MPSZ notation (e.g. `2345r6m 3478p 4678s E`)."""
    groups: dict[str, list[str]] = {"m": [], "p": [], "s": [], "z": []}
    honor_map = {"E": "东", "S": "南", "W": "西", "N": "北", "P": "白", "F": "发", "C": "中"}
    for p in sorted(tiles_mjai, key=tile_sort_key):
        if p in honor_map:
            groups["z"].append(honor_map[p])
        elif p.endswith("r") and len(p) == 3:
            groups[p[1]].append("0")
        elif len(p) == 2 and p[1] in ("m", "p", "s"):
            groups[p[1]].append(p[0])
    parts = []
    for s in ("m", "p", "s"):
        if groups[s]:
            parts.append("".join(groups[s]) + s)
    if groups["z"]:
        parts.append("".join(groups["z"]))
    return " ".join(parts)


def _compute_riichi_safety(
    players: list[dict[str, Any]],
    visible: Counter[int],
    actor_seat: int,
) -> dict[int, dict[str, Any]]:
    """Compute exact genbutsu (现物), suji (表筋), and kabe (壁) against each Riichi opponent."""
    safety_by_seat: dict[int, dict[str, Any]] = {}

    for p in players:
        s = int(p["seat"])
        if s == actor_seat or not p.get("is_riichi"):
            continue
        discards = p.get("discards") or []
        genbutsu_t34: set[int] = set()
        riichi_turn_idx = -1
        riichi_pai = ""
        for idx, d in enumerate(discards):
            t34 = mjai_to_t34(d["pai"])
            if t34 >= 0:
                genbutsu_t34.add(t34)
            if d.get("is_riichi"):
                riichi_turn_idx = idx
                riichi_pai = d["pai"]

        # Post-Riichi discards from ALL other players are also 100% genbutsu (同巡/立直后全员现物)
        if riichi_turn_idx >= 0:
            for op in players:
                os_seat = int(op["seat"])
                if os_seat == s:
                    continue
                odisc = op.get("discards") or []
                # Approximation from river length: discards strictly after riichi turn index
                start_k = riichi_turn_idx + (1 if os_seat < s else 0)
                for d in odisc[start_k:]:
                    t34 = mjai_to_t34(d["pai"])
                    if t34 >= 0:
                        genbutsu_t34.add(t34)

        # Compute full suji & half suji
        full_suji: set[int] = set()
        half_suji: set[int] = set()
        for t34 in range(27):
            if t34 in genbutsu_t34:
                continue
            suit = t34 // 9
            num = (t34 % 9) + 1
            if num in (1, 2, 3):
                if (suit * 9 + (num + 3 - 1)) in genbutsu_t34:
                    full_suji.add(t34)
            elif num in (7, 8, 9):
                if (suit * 9 + (num - 3 - 1)) in genbutsu_t34:
                    full_suji.add(t34)
            else:  # 4, 5, 6 need BOTH sides for full suji
                lo = (suit * 9 + (num - 3 - 1)) in genbutsu_t34
                hi = (suit * 9 + (num + 3 - 1)) in genbutsu_t34
                if lo and hi:
                    full_suji.add(t34)
                elif lo or hi:
                    half_suji.add(t34)

        safety_by_seat[s] = {
            "riichi_pai": riichi_pai,
            "genbutsu_t34": genbutsu_t34,
            "full_suji_t34": full_suji,
            "half_suji_t34": half_suji,
            "genbutsu": [TILE34_TO_MJAI[t] for t in sorted(genbutsu_t34)],
            "full_suji": [TILE34_TO_MJAI[t] for t in sorted(full_suji)],
        }

    # Global Kabe (壁: 4 copies visible -> blocks sequences passing through)
    kabe_notes: list[str] = []
    no_chance_t34: set[int] = set()
    for suit_idx, suit_ch in enumerate(("m", "p", "s")):
        base = suit_idx * 9
        for num in range(2, 9):
            t34 = base + num - 1
            if visible.get(t34, 0) >= 4:
                if num == 2:
                    no_chance_t34.add(base + 0)
                    kabe_notes.append(f"2{suit_ch}四枚全见(1{suit_ch}无两面)")
                elif num == 3:
                    no_chance_t34.update({base + 0, base + 1})
                    kabe_notes.append(f"3{suit_ch}四枚全见(1/2{suit_ch}壁)")
                elif num == 7:
                    no_chance_t34.update({base + 7, base + 8})
                    kabe_notes.append(f"7{suit_ch}四枚全见(8/9{suit_ch}壁)")
                elif num == 8:
                    no_chance_t34.add(base + 8)
                    kabe_notes.append(f"8{suit_ch}四枚全见(9{suit_ch}无两面)")
                else:
                    kabe_notes.append(f"{num}{suit_ch}四枚全见(绝张壁)")

    safety_by_seat[-1] = {"kabe_notes": kabe_notes, "no_chance_t34": no_chance_t34}
    return safety_by_seat


def _classify_tile_safety(
    pai: str,
    safety_map: dict[int, dict[str, Any]],
    visible: Counter[int],
    actor_seat: int,
) -> str:
    riichi_seats = [s for s in safety_map if s >= 0]
    if not riichi_seats:
        return ""
    t34 = mjai_to_t34(pai)
    if t34 < 0:
        return ""
    no_chance = safety_map.get(-1, {}).get("no_chance_t34", set())
    tags: list[str] = []
    for rs in riichi_seats:
        rel = SEAT_REL_ZH[(rs - actor_seat) % 4]
        info = safety_map[rs]
        if t34 in info["genbutsu_t34"]:
            tags.append(f"对{rel}现物(100%安全)")
        elif t34 >= 27:
            vis = visible.get(t34, 0)
            if vis >= 3:
                tags.append(f"对{rel}字牌场见{vis}枚(极安)")
            elif vis == 2:
                tags.append(f"对{rel}字牌1枚见")
            else:
                tags.append(f"对{rel}生牌字牌")
        elif t34 in info["full_suji_t34"]:
            tags.append(f"对{rel}表筋")
        elif t34 in no_chance:
            tags.append(f"对{rel}壁牌(No-Chance)")
        elif t34 in info["half_suji_t34"]:
            tags.append(f"对{rel}片筋")
        else:
            num = (t34 % 9) + 1
            if num in (1, 9):
                tags.append(f"对{rel}无筋幺九")
            else:
                tags.append(f"对{rel}无筋中张(危险)")
    return " / ".join(tags)


def _format_river_compact(discards: list[dict[str, Any]]) -> str:
    if not discards:
        return "（空）"
    tokens = []
    for d in discards:
        tok = d["pai"]
        if d.get("is_riichi"):
            tok += "[立直]"
        if d.get("tsumogiri"):
            tok += "*"
        if d.get("called"):
            tok += "^"
        tokens.append(tok)
    return " ".join(tokens)


def build_rdmp_packet(
    *,
    mode: str,
    rule_preset: str,
    kyoku_label: str,
    round_wind: str,
    honba: int,
    riichi_sticks: int,
    oya: int,
    remaining_tiles: int,
    dora_indicators: list[str],
    players: list[dict[str, Any]],
    actor_seat: int,
    engine_name: str,
    candidates: list[dict[str, Any]],
    actual_choice_label: Optional[str] = None,
    actual_choice_key: Optional[str] = None,
    severity: Optional[str] = None,
    source_label: str = "实战局面",
    turn_in_kyoku: Optional[int] = None,
) -> dict[str, Any]:
    """Build RDMP v1.0 (Riichi Dojo Mahjong Protocol) dual-format LLM packet (Prompt Markdown + JSON)."""
    actor = next((p for p in players if int(p["seat"]) == actor_seat), players[0])

    # Extract hand + drawn tile
    hand_objs = actor.get("hand") or []
    hand_mjai = [h["pai"] if isinstance(h, dict) else str(h) for h in hand_objs]
    drawn_obj = actor.get("drawn_tile")
    drawn_pai = (drawn_obj["pai"] if isinstance(drawn_obj, dict) else drawn_obj) if drawn_obj else None
    full_hand_mjai = list(hand_mjai) + ([drawn_pai] if drawn_pai else [])

    # Convert to unique 136 tids for exact Rust shanten/ukeire computation
    used_tids: set[int] = set()
    full_hand_tids: list[int] = []
    for p_str in full_hand_mjai:
        base_tid = riichi_engine.mjai_to_tid(p_str)
        if base_tid not in used_tids:
            tid = base_tid
        else:
            t34 = base_tid // 4
            tid = next((t34 * 4 + c for c in range(4) if (t34 * 4 + c) not in used_tids), base_tid)
        used_tids.add(tid)
        full_hand_tids.append(tid)

    all_disc_mjai = [[d["pai"] for d in (p.get("discards") or [])] for p in players]
    all_meld_mjai = [[m["tiles"] for m in (p.get("melds") or [])] for p in players]
    visible = count_visible_t34(full_hand_mjai, all_disc_mjai, all_meld_mjai, dora_indicators)

    actor_melds = actor.get("melds") or []
    melds_count = len(actor_melds)
    dora_tiles = [dora_from_indicator(ind) for ind in dora_indicators]
    dora_t34s = [mjai_to_t34(d) for d in dora_tiles]

    # Count doras in hand + melds
    actor_all_tiles = list(full_hand_mjai)
    for m in actor_melds:
        actor_all_tiles.extend(m.get("tiles") or [])
    dora_cnt = sum(dora_t34s.count(mjai_to_t34(p)) for p in actor_all_tiles)
    aka_cnt = sum(1 for p in actor_all_tiles if is_red_five(p))

    # Compute exact shanten & per-discard hints via Rust
    discard_hints: dict[str, dict[str, Any]] = {}
    waits_13: list[dict[str, Any]] = []
    if len(full_hand_tids) % 3 == 2:
        discard_hints = compute_discard_hints(full_hand_tids, full_hand_tids, melds_count, visible)
        shanten = min((h["shanten"] for h in discard_hints.values()), default=0)
    else:
        shanten, waits_13 = compute_shanten_and_waits(full_hand_tids, melds_count, visible)

    safety_map = _compute_riichi_safety(players, visible, actor_seat)
    kabe_notes = safety_map.get(-1, {}).get("kabe_notes", [])

    # Rank order & score gaps (tie-broken by East-first seating order)
    scores = [int(p["score"]) for p in players]
    order = sorted(range(4), key=lambda i: (-scores[i], (i - oya) % 4))
    ranks = {seat_i: rank_pos + 1 for rank_pos, seat_i in enumerate(order)}
    top_score = max(scores)
    last_score = min(scores)
    turn_est = turn_in_kyoku if turn_in_kyoku is not None else max(1, len(actor.get("discards") or []) + 1)

    # Best Q-value for delta-Q calculation
    best_q = None
    for c in candidates:
        if c.get("q_value") is not None:
            best_q = float(c["q_value"])
            break

    # Build seat table lines & JSON
    seats_json: list[dict[str, Any]] = []
    seat_md_lines: list[str] = []
    river_md_lines: list[str] = []
    for rel in range(4):
        s = (actor_seat + rel) % 4
        p = next((x for x in players if int(x["seat"]) == s), None)
        if p is None:
            continue
        rel_zh = SEAT_REL_ZH[rel]
        wind_zh = WIND_NAMES_ZH.get(p.get("wind", "E"), p.get("wind", "E"))
        sc = int(p["score"])
        rk = ranks[s]
        m_strs = [f"{m['type']}({''.join(m['tiles'])})" for m in (p.get("melds") or [])]
        flags = []
        if p.get("is_oya"):
            flags.append("庄家")
        if p.get("is_riichi"):
            rp = safety_map.get(s, {}).get("riichi_pai", "")
            flags.append(f"★立直(宣言牌:{rp})" if rp else "★立直")
        if m_strs:
            flags.append("副露:" + " ".join(m_strs))
        gap_str = f"第{rk}位"
        if rel == 0:
            gap_top = sc - top_score
            gap_last = sc - last_score
            gap_str += f"，距1位 {gap_top:+d}，距4位 {gap_last:+d}"
        flag_suffix = f" | {' · '.join(flags)}" if flags else ""
        prefix = "**" if rel == 0 else ""
        seat_md_lines.append(f"- {prefix}{rel_zh}[{wind_zh}]{prefix}：{sc:,}点（{gap_str}）{flag_suffix}")

        river_str = _format_river_compact(p.get("discards") or [])
        r_head = f"- {rel_zh}[{wind_zh}]河"
        if p.get("is_riichi"):
            r_head += "（★立直）"
        river_md_lines.append(f"{r_head}：{river_str}")

        seats_json.append({
            "seat": s,
            "relation": rel_zh,
            "wind": p.get("wind", "E"),
            "score": sc,
            "rank": rk,
            "is_oya": bool(p.get("is_oya")),
            "is_riichi": bool(p.get("is_riichi")),
            "melds": p.get("melds") or [],
            "river": [
                {
                    "pai": d["pai"],
                    "tsumogiri": bool(d.get("tsumogiri")),
                    "is_riichi": bool(d.get("is_riichi")),
                    "called": bool(d.get("called")),
                }
                for d in (p.get("discards") or [])
            ],
        })

    # Candidate discard efficiency + safety breakdown (prioritize AI top candidates + actual choice + best ukeire)
    focus_pais: list[str] = []
    for c in candidates[:6]:
        m = c.get("mjai") or {}
        if m.get("type") == "dahai" and m.get("pai"):
            if m["pai"] not in focus_pais:
                focus_pais.append(m["pai"])
    if actual_choice_key and actual_choice_key.startswith("dahai:"):
        ap = actual_choice_key.split(":", 1)[1]
        if ap and ap not in focus_pais:
            focus_pais.append(ap)
    # Add top ukeire discards up to 7 entries total
    sorted_by_eff = sorted(
        discard_hints.items(),
        key=lambda kv: (kv[1]["shanten"], -kv[1]["ukeire_total"]),
    )
    for pai, _ in sorted_by_eff:
        if len(focus_pais) >= 7:
            break
        if pai not in focus_pais:
            focus_pais.append(pai)

    eff_md_lines: list[str] = []
    eff_json: list[dict[str, Any]] = []
    for pai in focus_pais:
        h = discard_hints.get(pai)
        if not h:
            continue
        sh_lbl = "听牌" if h["shanten"] == 0 else f"{h['shanten']}向听"
        waits_str = " ".join(f"{w['tile']}({w['remaining']})" for w in h["waits"][:10])
        if len(h["waits"]) > 10:
            waits_str += f" 等{len(h['waits'])}种"
        notes = []
        if is_red_five(pai):
            notes.append("切赤宝牌")
        elif mjai_to_t34(pai) in dora_t34s:
            notes.append("切宝牌")
        safe_tag = _classify_tile_safety(pai, safety_map, visible, actor_seat)
        if safe_tag:
            notes.append(safe_tag)
        note_str = f" | {'；'.join(notes)}" if notes else ""
        eff_md_lines.append(
            f"- 切 `{pai}`（{tile_zh(pai)}）→ **{sh_lbl}**，进张 **{h['ukeire_total']}枚**（{waits_str or '无'}）{note_str}"
        )
        eff_json.append({
            "discard": pai,
            "shanten": h["shanten"],
            "ukeire_total": h["ukeire_total"],
            "waits": h["waits"],
            "safety": safe_tag,
        })

    # Safety detail lines for Riichi opponents
    safety_md_lines: list[str] = []
    safety_json: dict[str, Any] = {"riichi_opponents": [], "kabe": kabe_notes}
    for rs, info in safety_map.items():
        if rs < 0:
            continue
        rel = SEAT_REL_ZH[(rs - actor_seat) % 4]
        safety_md_lines.append(
            f"- 对 **{rel}立直** 现物（100%安全）：`{' '.join(info['genbutsu']) or '无'}`"
        )
        if info["full_suji"]:
            safety_md_lines.append(f"  - 表筋（较安全）：`{' '.join(info['full_suji'])}`")
        safety_json["riichi_opponents"].append({
            "seat": rs,
            "relation": rel,
            "riichi_pai": info["riichi_pai"],
            "genbutsu": info["genbutsu"],
            "full_suji": info["full_suji"],
        })
    if kabe_notes:
        safety_md_lines.append(f"- 全场壁/绝张信息：{'；'.join(kabe_notes)}")

    # AI candidates table
    ai_md_lines: list[str] = []
    ai_json: list[dict[str, Any]] = []
    for idx, c in enumerate(candidates[:6], start=1):
        label = c.get("label") or c.get("action_key") or "?"
        prob = float(c.get("prob", 0.0)) * 100.0
        qv = c.get("q_value")
        ev = c.get("ev")
        dip = c.get("deal_in_prob")
        dq = (float(qv) - best_q) if (qv is not None and best_q is not None) else None
        is_best = idx == 1 or bool(c.get("is_best"))
        is_actual = bool(actual_choice_key and c.get("action_key") == actual_choice_key)

        metrics = [f"倾向概率 `{prob:.1f}%`"]
        if qv is not None:
            metrics.append(f"Q值 `{float(qv):+.4f}`")
        if dq is not None:
            metrics.append(f"ΔQ `{dq:+.4f}`")
        if ev is not None:
            metrics.append(f"EV `{float(ev):+.2f}`")
        if dip is not None:
            metrics.append(f"放铳率 `{float(dip) * 100:.1f}%`")

        mark = ""
        if is_best:
            mark += " ★AI最优"
        if is_actual:
            mark += " ← 玩家实际选择"
        ai_md_lines.append(f"{idx}. **{label}** — {' | '.join(metrics)}{mark}")
        ai_json.append({
            "rank": idx,
            "action_key": c.get("action_key"),
            "label": label,
            "mjai": c.get("mjai"),
            "prob": round(float(c.get("prob", 0.0)), 4),
            "q_value": round(float(qv), 4) if qv is not None else None,
            "delta_q": round(dq, 4) if dq is not None else None,
            "ev": ev,
            "is_best": is_best,
            "is_player_choice": is_actual,
        })

    # Comparison headline
    best_label = candidates[0].get("label", "") if candidates else "—"
    sev_zh = {"good": "良手", "inaccuracy": "微差", "mistake": "疑问手", "blunder": "恶手"}.get(severity or "", "")
    compare_line = ""
    if actual_choice_label:
        compare_line = f"- **重点对比**：玩家选择 **`{actual_choice_label}`** vs {engine_name} 最优 **`{best_label}`**"
        if sev_zh:
            compare_line += f"（评估：**{sev_zh}**）"

    hand_mpsz = format_mpsz_compact(hand_mjai)
    hand_display = f"`{hand_mpsz}`" + (f" + 摸牌 **`{drawn_pai}`（{tile_zh(drawn_pai)}）**" if drawn_pai else "")
    melds_display = (
        "、".join(f"{m['type']}({' '.join(m['tiles'])})" for m in actor_melds)
        if actor_melds
        else "门前清（无副露）"
    )
    sh_text = "听牌（0向听）" if shanten == 0 else ("和牌形" if shanten < 0 else f"{shanten}向听")

    prompt_parts = [
        f"# 日麻局面深度解读请求（RDMP v1.0 · {source_label}）",
        "",
        "请你作为天凤十段/魂天级别日麻教练，结合下方由**本地 Rust 引擎精确计算好的客观数据**（无需自行重新心算向听与进张枚数，请直接基于提供的数据做战略推理），深入浅出地用中文解读 **AI 黑盒决策背后的真实逻辑**。",
        "",
        "## 1. 场况与顺位压力",
        f"- 赛制与规则：{MODE_DESC.get(mode, mode)} · {RULE_PRESET_DESC.get(rule_preset, rule_preset)}",
        f"- 当前局数：**{kyoku_label}** {honba}本场 | 场供立直棒：{riichi_sticks * 1000}点 | 约第 **{turn_est}** 巡（牌山余 **{remaining_tiles}** 枚）",
        f"- 宝牌指示牌：`{' '.join(dora_indicators)}` → **宝牌：`{' '.join(dora_tiles)}`**（自家持宝牌 **{dora_cnt}** 枚 + 赤宝牌 **{aka_cnt}** 枚）",
        *seat_md_lines,
        "",
        "## 2. 自家手牌与引擎精确牌效",
        f"- 手牌：{hand_display}",
        f"- 副露：{melds_display}",
        f"- 当前向听：**{sh_text}**",
    ]
    if eff_md_lines:
        prompt_parts.append("- 关键候选切牌的精确牌效与安全度（已扣除场上所有可见牌）：")
        prompt_parts.extend(eff_md_lines)
    elif waits_13:
        w_str = " ".join(f"{w['tile']}({w['remaining']})" for w in waits_13)
        prompt_parts.append(f"- 当前有效进张/听牌：{w_str}")

    prompt_parts.extend([
        "",
        "## 3. 四家牌河与防守安全度（`*`=摸切，`[立直]`=立直宣言，`^`=被鸣）",
        *river_md_lines,
    ])
    if safety_md_lines:
        prompt_parts.extend(safety_md_lines)

    prompt_parts.extend([
        "",
        f"## 4. AI 评估结果（{engine_name}）",
    ])
    if compare_line:
        prompt_parts.append(compare_line)
    prompt_parts.extend(ai_md_lines if ai_md_lines else ["- （暂无 AI 候选分布）"])

    prompt_parts.extend([
        "",
        "## 5. 请按以下结构为我解读",
        "1. **一句话核心结论**：AI 这一手本质是在追求「速度/进张」「打点/好形」「兜牌两兼」还是「彻底弃和保顺位」？",
        "2. **牌效与手役拆解**：对比 AI 最优解与次优/玩家选择，在进张质量（两面 vs 愚形）、宝牌利用、役种（平和/断幺/三色/一色）上到底差在哪里？",
        "3. **场况与攻防权衡**：结合当前点差顺位、巡目余牌、他家立直/副露威胁与现物/筋/壁安全度，解释为什么这个风险值得冒或不值得冒？",
        "4. **可迁移实战口诀**：提炼 1 条下次遇到类似牌型能直接秒选的判断原则。",
    ])

    prompt_markdown = "\n".join(prompt_parts)

    protocol_json = {
        "schema": "rdmp/1.0",
        "source": source_label,
        "context": {
            "mode": mode,
            "rule_preset": rule_preset,
            "kyoku_label": kyoku_label,
            "round_wind": round_wind,
            "honba": honba,
            "riichi_sticks": riichi_sticks,
            "oya": oya,
            "turn": turn_est,
            "remaining_tiles": remaining_tiles,
            "dora_indicators": dora_indicators,
            "dora_tiles": dora_tiles,
        },
        "actor": {
            "seat": actor_seat,
            "hand_mjai": hand_mjai,
            "hand_mpsz": hand_mpsz,
            "drawn_tile": drawn_pai,
            "melds": actor_melds,
            "shanten": shanten,
            "dora_count": dora_cnt,
            "aka_count": aka_cnt,
            "discard_analysis": eff_json,
        },
        "table": {
            "seats": seats_json,
            "safety": safety_json,
        },
        "ai_evaluation": {
            "engine": engine_name,
            "player_choice": actual_choice_label,
            "player_choice_key": actual_choice_key,
            "severity": severity,
            "candidates": ai_json,
        },
    }

    summary = f"{kyoku_label} {honba}本场 · 第{turn_est}巡 · {engine_name} 推荐「{best_label}」"
    if actual_choice_label and actual_choice_label != best_label:
        summary += f"（对比「{actual_choice_label}」）"

    return {
        "schema": "rdmp/1.0",
        "summary": summary,
        "prompt_markdown": prompt_markdown,
        "protocol_json": protocol_json,
    }
