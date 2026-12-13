use serde::{Deserialize, Serialize};

use crate::agari::{GroupKind, HandDecomp, Meld, StandardDecomp, WaitType, decompose_winning_hand};
use crate::rule::RuleConfig;
use crate::tile::{Tile136, Wind, tiles_to_counts34};
use crate::yaku::{WinConditions, YakuEntry, evaluate_local_yaku, evaluate_yaku};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScoreYakuItem {
    pub id: u8,
    pub name: String,
    pub han: u16,
    pub is_dora: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalYakuItem {
    pub id: u8,
    pub name: String,
    pub han_label: String,
    pub is_yakuman: bool,
    pub description: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScoreResult {
    pub is_win: bool,
    pub han: u16,
    pub fu: u16,
    pub yakuman: bool,
    pub yakuman_mult: u8,
    pub yaku_ids: Vec<u8>,
    pub yaku_items: Vec<ScoreYakuItem>,
    #[serde(default)]
    pub local_yaku_items: Vec<LocalYakuItem>,
    pub ron_agari: i32,
    pub tsumo_agari_ko: i32,
    pub tsumo_agari_oya: i32,
    pub base_points: i32,
}

impl ScoreResult {
    pub fn no_win() -> Self {
        Self {
            is_win: false,
            han: 0,
            fu: 0,
            yakuman: false,
            yakuman_mult: 0,
            yaku_ids: Vec::new(),
            yaku_items: Vec::new(),
            local_yaku_items: Vec::new(),
            ron_agari: 0,
            tsumo_agari_ko: 0,
            tsumo_agari_oya: 0,
            base_points: 0,
        }
    }
}

#[inline]
const fn ceil100(x: i32) -> i32 {
    ((x + 99) / 100) * 100
}

fn calc_fu_standard(
    sd: &StandardDecomp,
    is_open: bool,
    has_pinfu: bool,
    cond: &WinConditions,
    rule: &RuleConfig,
) -> u16 {
    if has_pinfu && cond.tsumo {
        return 20;
    }

    let mut fu: u16 = 20;
    if !is_open && !cond.tsumo {
        fu += 10; // Menzen Ron
    }
    if cond.tsumo && !has_pinfu {
        fu += 2; // Non-Pinfu Tsumo
    }

    // Pair fu
    let seat_w = Wind::from_u8(cond.seat_wind).to_tile34();
    let round_w = Wind::from_u8(cond.round_wind).to_tile34();
    if sd.pair.is_dragon() {
        fu += 2;
    } else if sd.pair == seat_w && sd.pair == round_w {
        fu += rule.double_wind_pair_fu;
    } else if sd.pair == seat_w || sd.pair == round_w {
        fu += 2;
    }

    // Wait fu
    if matches!(
        sd.wait,
        WaitType::Kanchan | WaitType::Penchan | WaitType::Tanki
    ) {
        fu += 2;
    }

    // Group fu (Koutsu & Kantsu)
    for idx in 0..4 {
        let g = sd.groups[idx];
        let closed = sd.is_group_closed_for_scoring(idx, cond.tsumo);
        let group_fu = match g.kind {
            GroupKind::Shuntsu(_) => 0,
            GroupKind::Koutsu(t) => {
                let base = if closed { 4 } else { 2 };
                if t.is_yaochuu() { base * 2 } else { base }
            }
            GroupKind::Kantsu(t) => {
                let base = if closed { 16 } else { 8 };
                if t.is_yaochuu() { base * 2 } else { base }
            }
        };
        fu += group_fu;
    }

    let rounded = ((fu + 9) / 10) * 10;
    // Open Pinfu-shape Ron (20 raw fu -> 30 fu minimum)
    if is_open && !cond.tsumo && rounded == 20 {
        30
    } else {
        rounded
    }
}

fn calc_basic_points(han: u16, fu: u16, yakuman_mult: u8, rule: &RuleConfig) -> i32 {
    if yakuman_mult > 0 {
        return 8000 * yakuman_mult as i32;
    }
    if han >= 13 {
        return if rule.kazoe_yakuman { 8000 } else { 6000 };
    }
    if han >= 11 {
        return 6000;
    }
    if han >= 8 {
        return 4000;
    }
    if han >= 6 {
        return 3000;
    }
    if han >= 5 {
        return 2000;
    }
    let raw = (fu as i32) * (1i32 << (2 + han));
    if raw >= 2000 {
        return 2000;
    }
    if rule.kiriage_mangan && ((han == 4 && fu == 30) || (han == 3 && fu == 60)) {
        return 2000;
    }
    raw
}

fn build_score_result(
    yaku_entries: Vec<YakuEntry>,
    han: u16,
    fu: u16,
    yakuman_mult: u8,
    is_oya: bool,
    is_tsumo: bool,
    rule: &RuleConfig,
) -> ScoreResult {
    let basic = calc_basic_points(han, fu, yakuman_mult, rule);
    let ron_agari = if is_oya {
        ceil100(basic * 6)
    } else {
        ceil100(basic * 4)
    };
    let (tsumo_ko, tsumo_oya) = if is_oya {
        let p = ceil100(basic * 2);
        (p, p)
    } else {
        (ceil100(basic), ceil100(basic * 2))
    };
    let base_points = if is_tsumo {
        if is_oya {
            tsumo_ko * 3
        } else {
            tsumo_ko * 2 + tsumo_oya
        }
    } else {
        ron_agari
    };

    let yaku_ids = yaku_entries.iter().map(|e| e.yaku.id()).collect();
    let yaku_items = yaku_entries
        .into_iter()
        .map(|e| ScoreYakuItem {
            id: e.yaku.id(),
            name: e.yaku.name_zh().to_string(),
            han: e.han,
            is_dora: e.is_dora,
        })
        .collect();

    ScoreResult {
        is_win: true,
        han,
        fu,
        yakuman: yakuman_mult > 0,
        yakuman_mult,
        yaku_ids,
        yaku_items,
        local_yaku_items: Vec::new(),
        ron_agari,
        tsumo_agari_ko: tsumo_ko,
        tsumo_agari_oya: tsumo_oya,
        base_points,
    }
}

/// Evaluate a complete winning hand with High-Point Method (高点法).
///
/// `closed_tiles_13_or_14` may either omit `win_tile` (13 tiles) or already include it (14 tiles).
pub fn evaluate_hand(
    closed_tiles_13_or_14: &[Tile136],
    melds: &[Meld],
    win_tile: Tile136,
    dora_indicators: &[Tile136],
    ura_indicators: &[Tile136],
    cond: &WinConditions,
    rule: &RuleConfig,
) -> ScoreResult {
    let need_closed = 4usize.saturating_sub(melds.len()) * 3 + 2;
    let mut closed_14: Vec<Tile136> = closed_tiles_13_or_14.to_vec();
    if closed_14.len() + 1 == need_closed {
        closed_14.push(win_tile);
    }
    if closed_14.len() != need_closed {
        return ScoreResult::no_win();
    }

    let closed_counts = tiles_to_counts34(&closed_14);
    let win_t34 = win_tile.to_34();
    let decomps = decompose_winning_hand(&closed_counts, win_t34, melds);
    if decomps.is_empty() {
        return ScoreResult::no_win();
    }

    let mut all_tiles_136 = closed_14;
    for m in melds {
        all_tiles_136.extend_from_slice(&m.tiles);
    }

    let is_open = melds.iter().any(|m| m.opened);
    let is_oya = (cond.seat_wind % 4) == 0;
    let mut best: Option<(ScoreResult, usize)> = None;

    for (d_idx, decomp) in decomps.iter().enumerate() {
        let Some(eval) = evaluate_yaku(
            decomp,
            &closed_counts,
            &all_tiles_136,
            melds,
            win_t34,
            dora_indicators,
            ura_indicators,
            cond,
            rule,
        ) else {
            continue;
        };

        let fu = if eval.yakuman_mult > 0 {
            0
        } else {
            match decomp {
                HandDecomp::Chiitoitsu { .. } => 25,
                HandDecomp::Standard(sd) => {
                    calc_fu_standard(sd, is_open, eval.has_pinfu, cond, rule)
                }
                HandDecomp::Kokushi { .. } => 0,
            }
        };

        let candidate = build_score_result(
            eval.yaku_list,
            eval.han,
            fu,
            eval.yakuman_mult,
            is_oya,
            cond.tsumo,
            rule,
        );

        let is_better = match &best {
            None => true,
            Some((prev, _)) => {
                (candidate.base_points, candidate.han, candidate.fu)
                    > (prev.base_points, prev.han, prev.fu)
            }
        };
        if is_better {
            best = Some((candidate, d_idx));
        }
    }

    match best {
        Some((mut res, best_idx)) => {
            res.local_yaku_items =
                evaluate_local_yaku(&decomps[best_idx], &closed_counts, melds, win_tile.to_34(), cond)
                    .into_iter()
                    .map(|e| LocalYakuItem {
                        id: e.yaku.id(),
                        name: e.yaku.name_zh().to_string(),
                        han_label: e.han_label.to_string(),
                        is_yakuman: e.is_yakuman,
                        description: e.yaku.description_zh().to_string(),
                    })
                    .collect();
            res
        }
        None => ScoreResult::no_win(),
    }
}

/// Fast check whether a hand has at least one valid yaku (used for Ron/Tsumo legality).
pub fn can_win_with_yaku(
    closed_tiles_13_or_14: &[Tile136],
    melds: &[Meld],
    win_tile: Tile136,
    cond: &WinConditions,
    rule: &RuleConfig,
) -> bool {
    evaluate_hand(closed_tiles_13_or_14, melds, win_tile, &[], &[], cond, rule).is_win
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agari::MeldType;
    use crate::tile::parse_hand_136;

    #[test]
    fn test_pinfu_tsumo_20fu() {
        let hand = parse_hand_136("234m567p234s67s88p").unwrap();
        let win: Tile136 = "8s".parse().unwrap();
        let cond = WinConditions {
            tsumo: true,
            seat_wind: 1,
            round_wind: 0,
            ..Default::default()
        };
        let res = evaluate_hand(
            &hand,
            &[],
            win,
            &[],
            &[],
            &cond,
            &RuleConfig::tenhou("4p-red-east"),
        );
        assert!(res.is_win);
        assert_eq!(res.fu, 20);
        // Menzen Tsumo (1) + Pinfu (1) + Tanyao (1) = 3 han 20 fu -> 700/1300
        assert_eq!(res.han, 3);
        assert_eq!((res.tsumo_agari_ko, res.tsumo_agari_oya), (700, 1300));
    }

    #[test]
    fn test_kiriage_mangan_toggle() {
        // 4 han 30 fu: Riichi + Pinfu + Tanyao + Aka5p on Ron -> 7700 (Tenhou) vs 8000 (M-League)
        let hand = parse_hand_136("234m406p234s67s88p").unwrap();
        let win: Tile136 = "8s".parse().unwrap();
        let cond = WinConditions {
            riichi: true,
            seat_wind: 1,
            round_wind: 0,
            ..Default::default()
        };
        let tenhou = evaluate_hand(
            &hand,
            &[],
            win,
            &[],
            &[],
            &cond,
            &RuleConfig::tenhou("4p-red-east"),
        );
        let mleague = evaluate_hand(
            &hand,
            &[],
            win,
            &[],
            &[],
            &cond,
            &RuleConfig::mleague("4p-red-east"),
        );
        assert_eq!((tenhou.han, tenhou.fu, tenhou.ron_agari), (4, 30, 7700));
        assert_eq!((mleague.han, mleague.fu, mleague.ron_agari), (4, 30, 8000));
    }

    #[test]
    fn test_sanankou_vs_suuankou_shanpon_ron() {
        // 111m 222p 333s 44s 55z winning on 4s:
        // Tsumo -> Suuankou (Yakuman); Ron -> Sanankou + Toitoi (4 han, NOT Suuankou!)
        let hand = parse_hand_136("111m222p333s44s55z").unwrap();
        let win: Tile136 = "4s".parse().unwrap();
        let rule = RuleConfig::tenhou("4p-red-east");
        let tsumo_res = evaluate_hand(
            &hand,
            &[],
            win,
            &[],
            &[],
            &WinConditions {
                tsumo: true,
                seat_wind: 1,
                round_wind: 0,
                ..Default::default()
            },
            &rule,
        );
        let ron_res = evaluate_hand(
            &hand,
            &[],
            win,
            &[],
            &[],
            &WinConditions {
                tsumo: false,
                seat_wind: 1,
                round_wind: 0,
                ..Default::default()
            },
            &rule,
        );
        assert!(tsumo_res.yakuman);
        assert!(!ron_res.yakuman);
        assert!(ron_res.yaku_ids.contains(&22)); // Sanankou
        assert!(ron_res.yaku_ids.contains(&21)); // Toitoi
    }

    #[test]
    fn test_open_pinfu_ron_becomes_30fu() {
        // Open Chi 234m + 567p + 234s + 67s + 88p winning on 8s -> Tanyao 1 han 30 fu (1000)
        let hand = parse_hand_136("567p234s67s88p").unwrap();
        let meld = Meld {
            meld_type: MeldType::Chi,
            tiles: parse_hand_136("234m").unwrap(),
            called_tile: Some("2m".parse().unwrap()),
            from_who: Some(0),
            opened: true,
        };
        let win: Tile136 = "8s".parse().unwrap();
        let res = evaluate_hand(
            &hand,
            &[meld],
            win,
            &[],
            &[],
            &WinConditions {
                seat_wind: 1,
                round_wind: 0,
                ..Default::default()
            },
            &RuleConfig::tenhou("4p-red-east"),
        );
        assert!(res.is_win);
        assert_eq!((res.han, res.fu, res.ron_agari), (1, 30, 1000));
    }

    #[test]
    fn test_double_wind_east_and_ryanpeikou_over_chiitoi() {
        let hand = parse_hand_136("112233m445566p9s").unwrap();
        let win: Tile136 = "9s".parse().unwrap();
        let res = evaluate_hand(
            &hand,
            &[],
            win,
            &[],
            &[],
            &WinConditions {
                seat_wind: 1,
                round_wind: 0,
                ..Default::default()
            },
            &RuleConfig::tenhou("4p-red-east"),
        );
        assert!(res.is_win);
        assert!(res.yaku_ids.contains(&28)); // Ryanpeikou chosen over Chiitoitsu!
        assert!(!res.yaku_ids.contains(&25));
    }

    #[test]
    fn test_local_yaku_display_only_and_patterns() {
        let rule = RuleConfig::tenhou("4p-red-east");
        let cond_ron = WinConditions {
            seat_wind: 1,
            round_wind: 0,
            ..Default::default()
        };

        // 1. Local yaku alone MUST NOT grant a win! (Open hand with 五门齐, no standard yaku)
        let open_m = Meld {
            meld_type: MeldType::Chi,
            tiles: parse_hand_136("123m").unwrap(),
            called_tile: Some("1m".parse().unwrap()),
            from_who: Some(0),
            opened: true,
        };
        let hand_no_std = parse_hand_136("456p789s333z5z").unwrap();
        let res_no_win = evaluate_hand(
            &hand_no_std,
            &[open_m.clone()],
            "P".parse().unwrap(),
            &[],
            &[],
            &cond_ron,
            &rule,
        );
        assert!(!res_no_win.is_win, "Local yaku Uumenchii must NOT enable winning without standard yaku");

        // Same 五门齐 hand WITH Tsumo? Still open -> use White triplet 555z + West pair 33z -> Yakuhai (1 han) + display 五门齐!
        let hand_uumen = parse_hand_136("456p789s555z3z").unwrap();
        let res_uumen = evaluate_hand(
            &hand_uumen,
            &[open_m],
            "W".parse().unwrap(),
            &[],
            &[],
            &cond_ron,
            &rule,
        );
        assert!(res_uumen.is_win);
        assert_eq!(res_uumen.han, 1); // ONLY Yakuhai counts!
        assert!(res_uumen.local_yaku_items.iter().any(|y| y.name == "五门齐"));

        // 2. 大车轮 (22334455667788p) -> scores as standard Chinitsu+Ryanpeikou+Tanyao+Pinfu (11 han Sanbaiman), NOT yakuman!
        let hand_dsh = parse_hand_136("2233445566778p").unwrap();
        let res_dsh = evaluate_hand(
            &hand_dsh,
            &[],
            "8p".parse().unwrap(),
            &[],
            &[],
            &cond_ron,
            &rule,
        );
        assert!(res_dsh.is_win);
        assert!(!res_dsh.yakuman, "Daisharin must NOT change scoring to yakuman");
        assert!(res_dsh.local_yaku_items.iter().any(|y| y.name == "大车轮" && y.is_yakuman));

        // 3. 大七星 (7 distinct honor pairs -> standard Tsuuiisou + display 大七星)
        let hand_dcs = parse_hand_136("1122334455667z").unwrap();
        let res_dcs = evaluate_hand(&hand_dcs, &[], "C".parse().unwrap(), &[], &[], &cond_ron, &rule);
        assert!(res_dcs.is_win);
        assert!(res_dcs.local_yaku_items.iter().any(|y| y.name == "大七星"));

        // 4. 四连刻 + 百万石 (999m 888m 777m 666m 55m, Tsumo -> standard Suuankou + display 四连刻 & 百万石!)
        let hand_4rk = parse_hand_136("6667778889995m").unwrap();
        let res_4rk = evaluate_hand(
            &hand_4rk,
            &[],
            "5m".parse().unwrap(),
            &[],
            &[],
            &WinConditions { tsumo: true, seat_wind: 1, round_wind: 0, ..Default::default() },
            &rule,
        );
        assert!(res_4rk.is_win);
        assert!(res_4rk.local_yaku_items.iter().any(|y| y.name == "四连刻"));
        assert!(res_4rk.local_yaku_items.iter().any(|y| y.name == "百万石"));
        assert!(!res_4rk.local_yaku_items.iter().any(|y| y.name == "三连刻")); // Superseded by 四连刻

        // 5. 红一点 (234s 666s 888s 777z 22s -> standard Honitsu+Chun+Toitoi? Wait 234s is seq -> Honitsu+Chun)
        let hand_ry = parse_hand_136("234666888s777z2s").unwrap();
        let res_ry = evaluate_hand(&hand_ry, &[], "2s".parse().unwrap(), &[], &[], &cond_ron, &rule);
        assert!(res_ry.is_win);
        assert!(res_ry.local_yaku_items.iter().any(|y| y.name == "红一点"));

        // 6. 红孔雀 (111555777999s 77z, Tsumo)
        let hand_rk = parse_hand_136("111555777999s7z").unwrap();
        let res_rk = evaluate_hand(
            &hand_rk,
            &[],
            "C".parse().unwrap(),
            &[],
            &[],
            &WinConditions { tsumo: true, seat_wind: 1, round_wind: 0, ..Default::default() },
            &rule,
        );
        assert!(res_rk.is_win);
        assert!(res_rk.local_yaku_items.iter().any(|y| y.name == "红孔雀"));

        // 7. 黑一色 (222444888p 111z 22z, Tsumo)
        let hand_ki = parse_hand_136("222444888p1112z").unwrap();
        let res_ki = evaluate_hand(
            &hand_ki,
            &[],
            "S".parse().unwrap(),
            &[],
            &[],
            &WinConditions { tsumo: true, seat_wind: 1, round_wind: 0, ..Default::default() },
            &rule,
        );
        assert!(res_ki.is_win);
        assert!(res_ki.local_yaku_items.iter().any(|y| y.name == "黑一色"));
        assert!(!res_ki.local_yaku_items.iter().any(|y| y.name == "断红")); // Suppressed under 黑一色

        // 8. 东北新干线 (123456789m 111z 44z)
        let hand_th = parse_hand_136("123456789m1114z").unwrap();
        let res_th = evaluate_hand(&hand_th, &[], "N".parse().unwrap(), &[], &[], &cond_ron, &rule);
        assert!(res_th.is_win);
        assert!(res_th.local_yaku_items.iter().any(|y| y.name == "东北新干线"));

        // 9. 金门桥 (123p 345p 567p 789p 55m)
        let hand_km = parse_hand_136("123345567789p5m").unwrap();
        let res_km = evaluate_hand(
            &hand_km,
            &[],
            "5m".parse().unwrap(),
            &[],
            &[],
            &WinConditions { tsumo: true, seat_wind: 1, round_wind: 0, ..Default::default() },
            &rule,
        );
        assert!(res_km.is_win);
        assert!(res_km.local_yaku_items.iter().any(|y| y.name == "金门桥"));

        // 10. 燕返 + 杠振 + 人和 + 石上三年 + 八连庄 + 一色三同顺
        let hand_3s = parse_hand_136("222333444m567p8s").unwrap();
        let open_chi = Meld {
            meld_type: MeldType::Chi,
            tiles: parse_hand_136("234m").unwrap(),
            called_tile: Some("2m".parse().unwrap()),
            from_who: Some(0),
            opened: true,
        };
        let hand_3s_open = parse_hand_136("223344m567p8s").unwrap();
        let res_3s = evaluate_hand(
            &hand_3s_open,
            &[open_chi],
            "8s".parse().unwrap(),
            &[],
            &[],
            &WinConditions {
                seat_wind: 0,
                round_wind: 0,
                tsubamegaeshi: true,
                kanburi: true,
                paarenchan: true,
                ..Default::default()
            },
            &rule,
        );
        let _ = hand_3s;
        assert!(res_3s.is_win);
        let names: Vec<&str> = res_3s.local_yaku_items.iter().map(|y| y.name.as_str()).collect();
        assert!(names.contains(&"一色三同顺"));
        assert!(names.contains(&"燕返"));
        assert!(names.contains(&"杠振"));
        assert!(names.contains(&"八连庄"));

        // 石上三年 (double_riichi + haitei)
        let res_3y = evaluate_hand(
            &parse_hand_136("234m456p678s23p55s").unwrap(),
            &[],
            "4p".parse().unwrap(),
            &[],
            &[],
            &WinConditions {
                tsumo: true,
                double_riichi: true,
                haitei: true,
                seat_wind: 1,
                round_wind: 0,
                ..Default::default()
            },
            &rule,
        );
        assert!(res_3y.is_win);
        assert!(res_3y.local_yaku_items.iter().any(|y| y.name == "石上三年"));
    }

    #[test]
    fn test_extended_pattern_local_yaku() {
        let rule = RuleConfig::default();
        let base_cond = WinConditions {
            tsumo: true,
            seat_wind: 0,
            round_wind: 0,
            ..Default::default()
        };

        // 1. 一色四同顺 (supersedes 一色三同顺)
        let res_4j = evaluate_hand(
            &parse_hand_136("222233334444m9p").unwrap(),
            &[],
            "9p".parse().unwrap(),
            &[],
            &[],
            &base_cond,
            &rule,
        );
        assert!(res_4j.is_win);
        assert!(res_4j.local_yaku_items.iter().any(|y| y.name == "一色四同顺" && y.is_yakuman));
        assert!(!res_4j.local_yaku_items.iter().any(|y| y.name == "一色三同顺"));

        // 2. 花龙（三色通贯）
        let res_hl = evaluate_hand(
            &parse_hand_136("123m456p789s23p55s").unwrap(),
            &[],
            "4p".parse().unwrap(),
            &[],
            &[],
            &base_cond,
            &rule,
        );
        assert!(res_hl.is_win);
        assert!(res_hl.local_yaku_items.iter().any(|y| y.name == "花龙（三色通贯）"));

        // 3. 一筒摸月 / 五筒开花 / 九筒捞鱼
        let res_1p = evaluate_hand(
            &parse_hand_136("23p456m678s234s99m").unwrap(),
            &[],
            "1p".parse().unwrap(),
            &[],
            &[],
            &WinConditions {
                tsumo: true,
                haitei: true,
                seat_wind: 0,
                round_wind: 0,
                ..Default::default()
            },
            &rule,
        );
        assert!(res_1p.local_yaku_items.iter().any(|y| y.name == "一筒摸月"));

        let res_5p = evaluate_hand(
            &parse_hand_136("34p456m678s234s99m").unwrap(),
            &[],
            "5p".parse().unwrap(),
            &[],
            &[],
            &WinConditions {
                tsumo: true,
                rinshan: true,
                seat_wind: 0,
                round_wind: 0,
                ..Default::default()
            },
            &rule,
        );
        assert!(res_5p.local_yaku_items.iter().any(|y| y.name == "五筒开花"));

        let res_9p = evaluate_hand(
            &parse_hand_136("78p456m678s234s99m").unwrap(),
            &[],
            "9p".parse().unwrap(),
            &[],
            &[],
            &WinConditions {
                tsumo: false,
                houtei: true,
                seat_wind: 0,
                round_wind: 0,
                ..Default::default()
            },
            &rule,
        );
        assert!(res_9p.local_yaku_items.iter().any(|y| y.name == "九筒捞鱼"));

        // 4. 推不倒
        let res_tbd = evaluate_hand(
            &parse_hand_136("123p444p888p222s5z").unwrap(),
            &[],
            "P".parse().unwrap(),
            &[],
            &[],
            &base_cond,
            &rule,
        );
        assert!(res_tbd.is_win);
        assert!(res_tbd.local_yaku_items.iter().any(|y| y.name == "推不倒"));

        // 5. 全大 / 全中 / 全小
        let res_zd = evaluate_hand(
            &parse_hand_136("789m789p789s777m8p").unwrap(),
            &[],
            "8p".parse().unwrap(),
            &[],
            &[],
            &base_cond,
            &rule,
        );
        assert!(res_zd.local_yaku_items.iter().any(|y| y.name == "全大"));

        let res_zc = evaluate_hand(
            &parse_hand_136("456m456p456s444m5p").unwrap(),
            &[],
            "5p".parse().unwrap(),
            &[],
            &[],
            &base_cond,
            &rule,
        );
        assert!(res_zc.local_yaku_items.iter().any(|y| y.name == "全中"));

        let res_zs = evaluate_hand(
            &parse_hand_136("123m123p123s111m2p").unwrap(),
            &[],
            "2p".parse().unwrap(),
            &[],
            &[],
            &base_cond,
            &rule,
        );
        assert!(res_zs.local_yaku_items.iter().any(|y| y.name == "全小"));

        // 6. 花鸟风月 & 风花雪月
        let res_hn = evaluate_hand(
            &parse_hand_136("111p555p111s111z9m").unwrap(),
            &[],
            "9m".parse().unwrap(),
            &[],
            &[],
            &base_cond,
            &rule,
        );
        assert!(res_hn.local_yaku_items.iter().any(|y| y.name == "花鸟风月" && y.is_yakuman));

        let res_fh = evaluate_hand(
            &parse_hand_136("111p555p111z555z9m").unwrap(),
            &[],
            "9m".parse().unwrap(),
            &[],
            &[],
            &base_cond,
            &rule,
        );
        assert!(res_fh.local_yaku_items.iter().any(|y| y.name == "风花雪月" && y.is_yakuman));

        // 7. 小车轮 / 小竹林 / 小数邻
        let res_ssr = evaluate_hand(
            &parse_hand_136("1122334455667p").unwrap(),
            &[],
            "7p".parse().unwrap(),
            &[],
            &[],
            &base_cond,
            &rule,
        );
        assert!(res_ssr.local_yaku_items.iter().any(|y| y.name == "小车轮"));
        assert!(!res_ssr.local_yaku_items.iter().any(|y| y.name == "大车轮"));

        let res_scr = evaluate_hand(
            &parse_hand_136("3344556677889s").unwrap(),
            &[],
            "9s".parse().unwrap(),
            &[],
            &[],
            &base_cond,
            &rule,
        );
        assert!(res_scr.local_yaku_items.iter().any(|y| y.name == "小竹林"));

        let res_ssu = evaluate_hand(
            &parse_hand_136("1122334455667m").unwrap(),
            &[],
            "7m".parse().unwrap(),
            &[],
            &[],
            &base_cond,
            &rule,
        );
        assert!(res_ssu.local_yaku_items.iter().any(|y| y.name == "小数邻"));

        // 8. 三色连刻
        let res_3sr = evaluate_hand(
            &parse_hand_136("333m444p555s789m2p").unwrap(),
            &[],
            "2p".parse().unwrap(),
            &[],
            &[],
            &base_cond,
            &rule,
        );
        assert!(res_3sr.local_yaku_items.iter().any(|y| y.name == "三色连刻"));

        // 9. 纯绿一色（无发）
        let res_jry = evaluate_hand(
            &parse_hand_136("223344666888s2s").unwrap(),
            &[],
            "2s".parse().unwrap(),
            &[],
            &[],
            &base_cond,
            &rule,
        );
        assert!(res_jry.is_win);
        assert!(res_jry.local_yaku_items.iter().any(|y| y.name == "纯绿一色（无发）" && y.is_yakuman));
        assert!(!res_jry.local_yaku_items.iter().any(|y| y.name == "断红"));
    }
}
