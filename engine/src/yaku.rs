use serde::{Deserialize, Serialize};

use crate::agari::{GroupKind, HandDecomp, Meld, StandardDecomp, WaitType};
use crate::rule::RuleConfig;
use crate::tile::{Suit, Tile34, Tile136, Wind};

/// All 49 standard + yakuman yaku IDs matching `backend/tiles.py::YAKU_ID_TABLE`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum YakuId {
    MenzenTsumo = 1,
    Riichi = 2,
    Chankan = 3,
    RinshanKaihou = 4,
    HaiteiRaoyue = 5,
    HouteiRaoyui = 6,
    Haku = 7,
    Hatsu = 8,
    Chun = 9,
    SeatWind = 10,
    RoundWind = 11,
    Tanyao = 12,
    Iipeikou = 13,
    Pinfu = 14,
    Chanta = 15,
    Ittsu = 16,
    SanshokuDoujun = 17,
    DoubleRiichi = 18,
    SanshokuDoukou = 19,
    Sankantsu = 20,
    Toitoi = 21,
    Sanankou = 22,
    Shousangen = 23,
    Honroutou = 24,
    Chiitoitsu = 25,
    Junchan = 26,
    Honitsu = 27,
    Ryanpeikou = 28,
    Chinitsu = 29,
    Ippatsu = 30,
    Dora = 31,
    AkaDora = 32,
    UraDora = 33,
    Tenhou = 35,
    Chiihou = 36,
    Daisangen = 37,
    Suuankou = 38,
    Tsuuiisou = 39,
    Ryuuiisou = 40,
    Chinroutou = 41,
    KokushiMusou = 42,
    Shousuushii = 43,
    Suukantsu = 44,
    ChuurenPoutou = 45,
    JunseiChuurenPoutou = 47,
    SuuankouTanki = 48,
    KokushiMusou13Wait = 49,
    Daisuushii = 50,
}

impl YakuId {
    pub const fn id(self) -> u8 {
        self as u8
    }

    pub const fn name_zh(self) -> &'static str {
        match self {
            YakuId::MenzenTsumo => "门前清自摸和",
            YakuId::Riichi => "立直",
            YakuId::Chankan => "抢杠",
            YakuId::RinshanKaihou => "岭上开花",
            YakuId::HaiteiRaoyue => "海底捞月",
            YakuId::HouteiRaoyui => "河底捞鱼",
            YakuId::Haku => "役牌·白",
            YakuId::Hatsu => "役牌·发",
            YakuId::Chun => "役牌·中",
            YakuId::SeatWind => "自风牌",
            YakuId::RoundWind => "场风牌",
            YakuId::Tanyao => "断幺九",
            YakuId::Iipeikou => "一杯口",
            YakuId::Pinfu => "平和",
            YakuId::Chanta => "混全带幺九",
            YakuId::Ittsu => "一气通贯",
            YakuId::SanshokuDoujun => "三色同顺",
            YakuId::DoubleRiichi => "两立直",
            YakuId::SanshokuDoukou => "三色同刻",
            YakuId::Sankantsu => "三杠子",
            YakuId::Toitoi => "对对和",
            YakuId::Sanankou => "三暗刻",
            YakuId::Shousangen => "小三元",
            YakuId::Honroutou => "混老头",
            YakuId::Chiitoitsu => "七对子",
            YakuId::Junchan => "纯全带幺九",
            YakuId::Honitsu => "混一色",
            YakuId::Ryanpeikou => "二杯口",
            YakuId::Chinitsu => "清一色",
            YakuId::Ippatsu => "一发",
            YakuId::Dora => "宝牌",
            YakuId::AkaDora => "赤宝牌",
            YakuId::UraDora => "里宝牌",
            YakuId::Tenhou => "天和",
            YakuId::Chiihou => "地和",
            YakuId::Daisangen => "大三元",
            YakuId::Suuankou => "四暗刻",
            YakuId::Tsuuiisou => "字一色",
            YakuId::Ryuuiisou => "绿一色",
            YakuId::Chinroutou => "清老头",
            YakuId::KokushiMusou => "国士无双",
            YakuId::Shousuushii => "小四喜",
            YakuId::Suukantsu => "四杠子",
            YakuId::ChuurenPoutou => "九莲宝灯",
            YakuId::JunseiChuurenPoutou => "纯正九莲宝灯",
            YakuId::SuuankouTanki => "四暗刻单骑",
            YakuId::KokushiMusou13Wait => "国士无双十三面",
            YakuId::Daisuushii => "大四喜",
        }
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub struct WinConditions {
    pub tsumo: bool,
    pub riichi: bool,
    pub double_riichi: bool,
    pub ippatsu: bool,
    pub haitei: bool,
    pub houtei: bool,
    pub rinshan: bool,
    pub chankan: bool,
    pub tenhou: bool,
    pub chiihou: bool,
    pub seat_wind: u8,
    pub round_wind: u8,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct YakuEntry {
    pub yaku: YakuId,
    pub han: u16,
    pub is_dora: bool,
}

#[derive(Debug, Clone)]
pub struct YakuEval {
    pub yaku_list: Vec<YakuEntry>,
    pub han: u16,
    pub yakuman_mult: u8,
    pub has_pinfu: bool,
}

fn check_chuuren(closed_counts: &[u8; 34], win_tile: Tile34, melds: &[Meld]) -> Option<bool> {
    if !melds.is_empty() || win_tile.is_honor() {
        return None;
    }
    let suit_base = match win_tile.suit() {
        Suit::Man => 0,
        Suit::Pin => 9,
        Suit::Sou => 18,
        Suit::Honor => return None,
    };
    // Ensure zero tiles outside this single suit
    for (i, &c) in closed_counts.iter().enumerate() {
        if c > 0 && !(suit_base..suit_base + 9).contains(&i) {
            return None;
        }
    }
    let s = &closed_counts[suit_base..suit_base + 9];
    if s[0] < 3 || s[8] < 3 || s[1..8].iter().any(|&c| c < 1) {
        return None;
    }
    // Junsei (9-wait) iff removing win_tile yields exact [3,1,1,1,1,1,1,1,3]
    let pos = (win_tile.raw() as usize) - suit_base;
    let is_junsei = match pos {
        0 | 8 => s[pos] == 4,
        _ => s[pos] == 2,
    };
    Some(is_junsei)
}

fn count_all_tiles_34(closed_counts: &[u8; 34], melds: &[Meld]) -> [u8; 34] {
    let mut all = *closed_counts;
    for m in melds {
        for &t in &m.tiles {
            all[t.to_34().index()] += 1;
        }
    }
    all
}

/// Evaluate all yakuman OR standard yaku (+ dora) for a single hand decomposition.
pub fn evaluate_yaku(
    decomp: &HandDecomp,
    closed_counts: &[u8; 34],
    all_tiles_136: &[Tile136],
    melds: &[Meld],
    win_tile: Tile34,
    dora_indicators: &[Tile136],
    ura_indicators: &[Tile136],
    cond: &WinConditions,
    rule: &RuleConfig,
) -> Option<YakuEval> {
    let is_open = melds.iter().any(|m| m.opened);
    let all_counts = count_all_tiles_34(closed_counts, melds);
    let seat_wind = Wind::from_u8(cond.seat_wind);
    let round_wind = Wind::from_u8(cond.round_wind);

    // ==================== 1. YAKUMAN PASS ====================
    let mut yakuman_list: Vec<YakuEntry> = Vec::new();
    let mut yakuman_mult: u8 = 0;

    let mut add_ym = |y: YakuId, mult: u8| {
        let m = if rule.double_yakuman { mult } else { 1 };
        yakuman_mult = yakuman_mult.saturating_add(m);
        yakuman_list.push(YakuEntry {
            yaku: y,
            han: 13 * m as u16,
            is_dora: false,
        });
    };

    if cond.tenhou && cond.tsumo && !is_open {
        add_ym(YakuId::Tenhou, 1);
    }
    if cond.chiihou && cond.tsumo && !is_open {
        add_ym(YakuId::Chiihou, 1);
    }

    match decomp {
        HandDecomp::Kokushi { is_13_wait, .. } => {
            if *is_13_wait {
                add_ym(YakuId::KokushiMusou13Wait, 2);
            } else {
                add_ym(YakuId::KokushiMusou, 1);
            }
        }
        HandDecomp::Chiitoitsu { .. } => {
            if all_counts[0..27].iter().all(|&c| c == 0) {
                add_ym(YakuId::Tsuuiisou, 1);
            }
        }
        HandDecomp::Standard(sd) => {
            // Chuuren Poutou
            if let Some(is_junsei) = check_chuuren(closed_counts, win_tile, melds) {
                if is_junsei {
                    add_ym(YakuId::JunseiChuurenPoutou, 2);
                } else {
                    add_ym(YakuId::ChuurenPoutou, 1);
                }
            }

            // Suuankou / Suuankou Tanki
            let ankou_cnt = (0..4)
                .filter(|&i| {
                    sd.groups[i].kind.is_koutsu_or_kan()
                        && sd.is_group_closed_for_scoring(i, cond.tsumo)
                })
                .count();
            if ankou_cnt == 4 {
                if sd.wait == WaitType::Tanki {
                    add_ym(YakuId::SuuankouTanki, 2);
                } else {
                    add_ym(YakuId::Suuankou, 1);
                }
            }

            // Daisangen (3 dragon triplets/kans)
            let dragon_triplets = sd
                .groups
                .iter()
                .filter(|g| g.kind.is_koutsu_or_kan() && g.kind.base_tile().is_dragon())
                .count();
            if dragon_triplets == 3 {
                add_ym(YakuId::Daisangen, 1);
            }

            // Shousuushii / Daisuushii
            let wind_triplets = sd
                .groups
                .iter()
                .filter(|g| g.kind.is_koutsu_or_kan() && g.kind.base_tile().is_wind())
                .count();
            if wind_triplets == 4 {
                add_ym(YakuId::Daisuushii, 2);
            } else if wind_triplets == 3 && sd.pair.is_wind() {
                add_ym(YakuId::Shousuushii, 1);
            }

            // Tsuuiisou (all honors)
            if all_counts[0..27].iter().all(|&c| c == 0) {
                add_ym(YakuId::Tsuuiisou, 1);
            }

            // Chinroutou (all 1/9 terminals)
            if (0..34u8)
                .all(|t| all_counts[t as usize] == 0 || Tile34::from_raw_unchecked(t).is_terminal())
            {
                add_ym(YakuId::Chinroutou, 1);
            }

            // Ryuuiisou (all green tiles)
            if (0..34u8)
                .all(|t| all_counts[t as usize] == 0 || Tile34::from_raw_unchecked(t).is_green())
            {
                add_ym(YakuId::Ryuuiisou, 1);
            }

            // Suukantsu (4 kans)
            if sd.groups.iter().filter(|g| g.kind.is_kan()).count() == 4 {
                add_ym(YakuId::Suukantsu, 1);
            }
        }
    }

    if yakuman_mult > 0 {
        return Some(YakuEval {
            yaku_list: yakuman_list,
            han: 13 * yakuman_mult as u16,
            yakuman_mult,
            has_pinfu: false,
        });
    }

    // ==================== 2. STANDARD YAKU PASS ====================
    let mut yaku_list: Vec<YakuEntry> = Vec::new();
    let mut add = |y: YakuId, han: u16| {
        if han > 0 {
            yaku_list.push(YakuEntry {
                yaku: y,
                han,
                is_dora: false,
            });
        }
    };

    // Situational yaku
    if !is_open && cond.tsumo {
        add(YakuId::MenzenTsumo, 1);
    }
    if !is_open && cond.double_riichi {
        add(YakuId::DoubleRiichi, 2);
    } else if !is_open && cond.riichi {
        add(YakuId::Riichi, 1);
    }
    if !is_open && cond.ippatsu && (cond.riichi || cond.double_riichi) {
        add(YakuId::Ippatsu, 1);
    }
    if cond.chankan && !cond.tsumo {
        add(YakuId::Chankan, 1);
    }
    if cond.rinshan && cond.tsumo {
        add(YakuId::RinshanKaihou, 1);
    }
    if cond.haitei && cond.tsumo && !cond.rinshan {
        add(YakuId::HaiteiRaoyue, 1);
    }
    if cond.houtei && !cond.tsumo && !cond.chankan {
        add(YakuId::HouteiRaoyui, 1);
    }

    // Whole-hand tile class yaku (apply to both Standard and Chiitoitsu)
    let all_simples =
        (0..34u8).all(|t| all_counts[t as usize] == 0 || Tile34::from_raw_unchecked(t).is_simple());
    if all_simples && (!is_open || rule.kuitan) {
        add(YakuId::Tanyao, 1);
    }

    let all_yaochuu = (0..34u8)
        .all(|t| all_counts[t as usize] == 0 || Tile34::from_raw_unchecked(t).is_yaochuu());
    let has_honors = all_counts[27..34].iter().any(|&c| c > 0);
    let has_man = all_counts[0..9].iter().any(|&c| c > 0);
    let has_pin = all_counts[9..18].iter().any(|&c| c > 0);
    let has_sou = all_counts[18..27].iter().any(|&c| c > 0);
    let suit_count = (has_man as u8) + (has_pin as u8) + (has_sou as u8);

    if suit_count == 1 {
        if !has_honors {
            add(YakuId::Chinitsu, if is_open { 5 } else { 6 });
        } else {
            add(YakuId::Honitsu, if is_open { 2 } else { 3 });
        }
    }

    let mut has_pinfu = false;

    match decomp {
        HandDecomp::Chiitoitsu { .. } => {
            add(YakuId::Chiitoitsu, 2);
            if all_yaochuu {
                add(YakuId::Honroutou, 2);
            }
        }
        HandDecomp::Standard(sd) => {
            has_pinfu = eval_standard_yaku(
                sd,
                is_open,
                cond.tsumo,
                seat_wind,
                round_wind,
                all_yaochuu,
                has_honors,
                &mut add,
            );
        }
        HandDecomp::Kokushi { .. } => unreachable!(),
    }

    // Must have at least 1 non-dora yaku to win!
    if yaku_list.is_empty() {
        return None;
    }

    // ==================== 3. DORA / AKA / URA ====================
    let dora_targets: Vec<Tile34> = dora_indicators
        .iter()
        .map(|t| t.to_34().dora_from_indicator())
        .collect();
    let dora_cnt: u16 = dora_targets
        .iter()
        .map(|&dt| all_counts[dt.index()] as u16)
        .sum();
    if dora_cnt > 0 {
        yaku_list.push(YakuEntry {
            yaku: YakuId::Dora,
            han: dora_cnt,
            is_dora: true,
        });
    }

    if rule.akadora {
        let aka_cnt: u16 = all_tiles_136.iter().filter(|t| t.is_aka()).count() as u16;
        if aka_cnt > 0 {
            yaku_list.push(YakuEntry {
                yaku: YakuId::AkaDora,
                han: aka_cnt,
                is_dora: true,
            });
        }
    }

    if (cond.riichi || cond.double_riichi) && !ura_indicators.is_empty() {
        let ura_targets: Vec<Tile34> = ura_indicators
            .iter()
            .map(|t| t.to_34().dora_from_indicator())
            .collect();
        let ura_cnt: u16 = ura_targets
            .iter()
            .map(|&ut| all_counts[ut.index()] as u16)
            .sum();
        if ura_cnt > 0 {
            yaku_list.push(YakuEntry {
                yaku: YakuId::UraDora,
                han: ura_cnt,
                is_dora: true,
            });
        }
    }

    let total_han: u16 = yaku_list.iter().map(|e| e.han).sum();
    Some(YakuEval {
        yaku_list,
        han: total_han,
        yakuman_mult: 0,
        has_pinfu,
    })
}

#[allow(clippy::too_many_arguments)]
fn eval_standard_yaku(
    sd: &StandardDecomp,
    is_open: bool,
    is_tsumo: bool,
    seat_wind: Wind,
    round_wind: Wind,
    all_yaochuu: bool,
    has_honors: bool,
    add: &mut impl FnMut(YakuId, u16),
) -> bool {
    let shuntsu: Vec<Tile34> = sd
        .groups
        .iter()
        .filter_map(|g| match g.kind {
            GroupKind::Shuntsu(t) => Some(t),
            _ => None,
        })
        .collect();
    let triplets: Vec<Tile34> = sd
        .groups
        .iter()
        .filter_map(|g| match g.kind {
            GroupKind::Koutsu(t) | GroupKind::Kantsu(t) => Some(t),
            _ => None,
        })
        .collect();
    let kan_cnt = sd.groups.iter().filter(|g| g.kind.is_kan()).count();
    let ankou_cnt = (0..4)
        .filter(|&i| {
            sd.groups[i].kind.is_koutsu_or_kan() && sd.is_group_closed_for_scoring(i, is_tsumo)
        })
        .count();

    // Pinfu: closed, 4 shuntsu, non-yakuhai pair, Ryanmen wait
    let pair_is_yakuhai = sd.pair.is_dragon()
        || sd.pair == seat_wind.to_tile34()
        || sd.pair == round_wind.to_tile34();
    let has_pinfu =
        !is_open && shuntsu.len() == 4 && !pair_is_yakuhai && sd.wait == WaitType::Ryanmen;
    if has_pinfu {
        add(YakuId::Pinfu, 1);
    }

    // Yakuhai (Dragons, Seat Wind, Round Wind)
    for &t in &triplets {
        match t.raw() {
            31 => add(YakuId::Haku, 1),
            32 => add(YakuId::Hatsu, 1),
            33 => add(YakuId::Chun, 1),
            _ => {}
        }
        if t == seat_wind.to_tile34() {
            add(YakuId::SeatWind, 1);
        }
        if t == round_wind.to_tile34() {
            add(YakuId::RoundWind, 1);
        }
    }

    // Iipeikou / Ryanpeikou (closed only)
    if !is_open && shuntsu.len() >= 2 {
        let mut s_sorted = shuntsu.clone();
        s_sorted.sort_unstable();
        let mut pair_seq = 0;
        let mut i = 0;
        while i + 1 < s_sorted.len() {
            if s_sorted[i] == s_sorted[i + 1] {
                pair_seq += 1;
                i += 2;
            } else {
                i += 1;
            }
        }
        if pair_seq == 2 {
            add(YakuId::Ryanpeikou, 3);
        } else if pair_seq == 1 {
            add(YakuId::Iipeikou, 1);
        }
    }

    // Ittsu (123 + 456 + 789 in same suit)
    for suit_base in [0u8, 9, 18] {
        let has = |offset: u8| shuntsu.iter().any(|t| t.raw() == suit_base + offset);
        if has(0) && has(3) && has(6) {
            add(YakuId::Ittsu, if is_open { 1 } else { 2 });
            break;
        }
    }

    // Sanshoku Doujun (same sequence in Man, Pin, Sou)
    for offset in 0..7u8 {
        let has = |suit_base: u8| shuntsu.iter().any(|t| t.raw() == suit_base + offset);
        if has(0) && has(9) && has(18) {
            add(YakuId::SanshokuDoujun, if is_open { 1 } else { 2 });
            break;
        }
    }

    // Sanshoku Doukou (same triplet in Man, Pin, Sou)
    for offset in 0..9u8 {
        let has = |suit_base: u8| triplets.iter().any(|t| t.raw() == suit_base + offset);
        if has(0) && has(9) && has(18) {
            add(YakuId::SanshokuDoukou, 2);
            break;
        }
    }

    // Toitoi / Sanankou / Sankantsu
    if triplets.len() == 4 {
        add(YakuId::Toitoi, 2);
    }
    if ankou_cnt == 3 {
        add(YakuId::Sanankou, 2);
    }
    if kan_cnt == 3 {
        add(YakuId::Sankantsu, 2);
    }

    // Shousangen (2 dragon triplets + 1 dragon pair)
    let dragon_triplets = triplets.iter().filter(|t| t.is_dragon()).count();
    if dragon_triplets == 2 && sd.pair.is_dragon() {
        add(YakuId::Shousangen, 2);
    }

    // Honroutou / Junchan / Chanta
    if all_yaochuu {
        add(YakuId::Honroutou, 2);
    } else if !shuntsu.is_empty() {
        let all_groups_yaochuu =
            sd.pair.is_yaochuu() && sd.groups.iter().all(|g| g.kind.has_yaochuu());
        if all_groups_yaochuu {
            let all_terminal = sd.pair.is_terminal()
                && !has_honors
                && sd.groups.iter().all(|g| g.kind.has_terminal());
            if all_terminal {
                add(YakuId::Junchan, if is_open { 2 } else { 3 });
            } else {
                add(YakuId::Chanta, if is_open { 1 } else { 2 });
            }
        }
    }

    has_pinfu
}
