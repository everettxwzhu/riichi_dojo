use serde::{Deserialize, Serialize};

use crate::agari::{GroupKind, HandDecomp, Meld, StandardDecomp, WaitType, decompose_winning_hand};
use crate::rule::RuleConfig;
use crate::tile::{Tile136, Wind, tiles_to_counts34};
use crate::yaku::{WinConditions, YakuEntry, evaluate_yaku};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScoreYakuItem {
    pub id: u8,
    pub name: String,
    pub han: u16,
    pub is_dora: bool,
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
    let mut best: Option<ScoreResult> = None;

    for decomp in &decomps {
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
            Some(prev) => {
                (candidate.base_points, candidate.han, candidate.fu)
                    > (prev.base_points, prev.han, prev.fu)
            }
        };
        if is_better {
            best = Some(candidate);
        }
    }

    best.unwrap_or_else(ScoreResult::no_win)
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
}
