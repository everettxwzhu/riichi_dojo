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
    // Display-only local yaku triggers (never affect standard scoring or win eligibility)
    pub renhou: bool,
    pub tsubamegaeshi: bool,
    pub kanburi: bool,
    pub paarenchan: bool,
}

/// Category 1 (hand/pattern) & Category 2 (situational) Local Yaku (古役),
/// detected for display/achievement ONLY — never used in score or eligibility math.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum LocalYakuId {
    IsshokuSanjun = 101,
    Sanrenkou = 102,
    Uumenchii = 103,
    Shiiaruraotai = 104,
    Tanhon = 105,
    Tsubamegaeshi = 106,
    Kanburi = 107,
    Beniitten = 108,
    Daisharin = 109,
    Daichikurin = 110,
    Daisuurin = 111,
    Daichisei = 112,
    Suurenkou = 113,
    Benikujaku = 114,
    Kuroiisou = 115,
    Hyakumangoku = 116,
    TouhokuShinkansen = 117,
    Kinmonkyou = 118,
    Renhou = 119,
    Ishinouenimosannen = 120,
    Paarenchan = 121,
    IsshokuYonjun = 122,
    SanShokuTsuukan = 123,
    IipinMouyue = 124,
    UupinKaihou = 125,
    ChupinRaoyui = 126,
    Tuibudao = 127,
    ZenDai = 128,
    ZenChuu = 129,
    ZenShou = 130,
    KachouFuugetsu = 131,
    FuukaSetsugetsu = 132,
    Shousharin = 133,
    Shouchikurin = 134,
    Shousuurin = 135,
    SanshokuRenkou = 136,
    JunRyuuiisou = 137,
}

impl LocalYakuId {
    pub const fn id(self) -> u8 {
        self as u8
    }

    pub const fn name_zh(self) -> &'static str {
        match self {
            LocalYakuId::IsshokuSanjun => "一色三同顺",
            LocalYakuId::Sanrenkou => "三连刻",
            LocalYakuId::Uumenchii => "五门齐",
            LocalYakuId::Shiiaruraotai => "十二落抬",
            LocalYakuId::Tanhon => "断红",
            LocalYakuId::Tsubamegaeshi => "燕返",
            LocalYakuId::Kanburi => "杠振",
            LocalYakuId::Beniitten => "红一点",
            LocalYakuId::Daisharin => "大车轮",
            LocalYakuId::Daichikurin => "大竹林",
            LocalYakuId::Daisuurin => "大数邻",
            LocalYakuId::Daichisei => "大七星",
            LocalYakuId::Suurenkou => "四连刻",
            LocalYakuId::Benikujaku => "红孔雀",
            LocalYakuId::Kuroiisou => "黑一色",
            LocalYakuId::Hyakumangoku => "百万石",
            LocalYakuId::TouhokuShinkansen => "东北新干线",
            LocalYakuId::Kinmonkyou => "金门桥",
            LocalYakuId::Renhou => "人和",
            LocalYakuId::Ishinouenimosannen => "石上三年",
            LocalYakuId::Paarenchan => "八连庄",
            LocalYakuId::IsshokuYonjun => "一色四同顺",
            LocalYakuId::SanShokuTsuukan => "花龙（三色通贯）",
            LocalYakuId::IipinMouyue => "一筒摸月",
            LocalYakuId::UupinKaihou => "五筒开花",
            LocalYakuId::ChupinRaoyui => "九筒捞鱼",
            LocalYakuId::Tuibudao => "推不倒",
            LocalYakuId::ZenDai => "全大",
            LocalYakuId::ZenChuu => "全中",
            LocalYakuId::ZenShou => "全小",
            LocalYakuId::KachouFuugetsu => "花鸟风月",
            LocalYakuId::FuukaSetsugetsu => "风花雪月",
            LocalYakuId::Shousharin => "小车轮",
            LocalYakuId::Shouchikurin => "小竹林",
            LocalYakuId::Shousuurin => "小数邻",
            LocalYakuId::SanshokuRenkou => "三色连刻",
            LocalYakuId::JunRyuuiisou => "纯绿一色（无发）",
        }
    }

    pub const fn is_yakuman(self) -> bool {
        matches!(
            self,
            LocalYakuId::Beniitten
                | LocalYakuId::Daisharin
                | LocalYakuId::Daichikurin
                | LocalYakuId::Daisuurin
                | LocalYakuId::Daichisei
                | LocalYakuId::Suurenkou
                | LocalYakuId::Benikujaku
                | LocalYakuId::Kuroiisou
                | LocalYakuId::Hyakumangoku
                | LocalYakuId::TouhokuShinkansen
                | LocalYakuId::Kinmonkyou
                | LocalYakuId::Renhou
                | LocalYakuId::Ishinouenimosannen
                | LocalYakuId::Paarenchan
                | LocalYakuId::IsshokuYonjun
                | LocalYakuId::KachouFuugetsu
                | LocalYakuId::FuukaSetsugetsu
                | LocalYakuId::JunRyuuiisou
        )
    }

    pub const fn description_zh(self) -> &'static str {
        match self {
            LocalYakuId::IsshokuSanjun => "同花色三组完全相同的顺子",
            LocalYakuId::Sanrenkou => "同花色连续三组刻子/杠子",
            LocalYakuId::Uumenchii => "手牌齐聚万、筒、索、风、三元五类牌",
            LocalYakuId::Shiiaruraotai => "四组明副露后单骑和牌",
            LocalYakuId::Tanhon => "全手不含任何带红颜料的牌",
            LocalYakuId::Tsubamegaeshi => "荣和他人立直宣言牌",
            LocalYakuId::Kanburi => "荣和他人开杠后的岭上舍牌",
            LocalYakuId::Beniitten => "仅由 23468 索与红中组成",
            LocalYakuId::Daisharin => "门前清 22334455667788 筒",
            LocalYakuId::Daichikurin => "门前清 22334455667788 索",
            LocalYakuId::Daisuurin => "门前清 22334455667788 万",
            LocalYakuId::Daichisei => "门前清七种字牌各一对（字一色七对子）",
            LocalYakuId::Suurenkou => "同花色连续四组刻子/杠子",
            LocalYakuId::Benikujaku => "仅由 1579 索与红中组成",
            LocalYakuId::Kuroiisou => "仅由 248 筒与风牌组成",
            LocalYakuId::Hyakumangoku => "万子清一色且牌面数字总和 ≥ 100",
            LocalYakuId::TouhokuShinkansen => "一气通贯 + 东与北构成剩余刻子与雀头",
            LocalYakuId::Kinmonkyou => "同花色 123 + 345 + 567 + 789 四组顺子",
            LocalYakuId::Renhou => "闲家第一巡无人鸣牌荣和",
            LocalYakuId::Ishinouenimosannen => "两立直状态下海底捞月或河底捞鱼",
            LocalYakuId::Paarenchan => "庄家连续和牌八次及以上",
            LocalYakuId::IsshokuYonjun => "同花色四组完全相同的顺子",
            LocalYakuId::SanShokuTsuukan => "万、筒、索三花色分别凑齐 123、456、789",
            LocalYakuId::IipinMouyue => "用 1 筒达成海底捞月",
            LocalYakuId::UupinKaihou => "用 5 筒达成岭上开花",
            LocalYakuId::ChupinRaoyui => "用 9 筒达成河底捞鱼",
            LocalYakuId::Tuibudao => "全手仅由 1234589 筒、245689 索、白 等上下对称牌组成",
            LocalYakuId::ZenDai => "全手仅由数牌 7、8、9 组成",
            LocalYakuId::ZenChuu => "全手仅由数牌 4、5、6 组成",
            LocalYakuId::ZenShou => "全手仅由数牌 1、2、3 组成",
            LocalYakuId::KachouFuugetsu => "5筒(花)、1索(鸟)、东(风)、1筒(月) 四组刻子/杠子 + 任意雀头",
            LocalYakuId::FuukaSetsugetsu => "东(风)、5筒(花)、白(雪)、1筒(月) 四组刻子/杠子 + 任意雀头",
            LocalYakuId::Shousharin => "门前清 1~7 筒或 3~9 筒七连对",
            LocalYakuId::Shouchikurin => "门前清 1~7 索或 3~9 索七连对",
            LocalYakuId::Shousuurin => "门前清 1~7 万或 3~9 万七连对",
            LocalYakuId::SanshokuRenkou => "万、筒、索三花色组成连续数字的三组刻子/杠子",
            LocalYakuId::JunRyuuiisou => "不含绿发，仅由 23468 索组成的纯粹绿一色",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalYakuEntry {
    pub yaku: LocalYakuId,
    pub han_label: &'static str,
    pub is_yakuman: bool,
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
    if rule.ippatsu && !is_open && cond.ippatsu && (cond.riichi || cond.double_riichi) {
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

    if rule.uradora && (cond.riichi || cond.double_riichi) && !ura_indicators.is_empty() {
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

/// Detect all Category 1 (pattern) & Category 2 (situational) Local Yaku (古役)
/// on an already-validated winning hand decomposition.
/// Purely informational — NEVER affects win eligibility, han, fu, or points!
pub fn evaluate_local_yaku(
    decomp: &HandDecomp,
    closed_counts: &[u8; 34],
    melds: &[Meld],
    win_tile: Tile34,
    cond: &WinConditions,
) -> Vec<LocalYakuEntry> {
    let mut out: Vec<LocalYakuEntry> = Vec::new();
    let is_open = melds.iter().any(|m| m.opened);
    let all_counts = count_all_tiles_34(closed_counts, melds);

    let mut push = |y: LocalYakuId, han_label: &'static str| {
        if !out.iter().any(|e| e.yaku == y) {
            out.push(LocalYakuEntry {
                yaku: y,
                han_label,
                is_yakuman: y.is_yakuman(),
            });
        }
    };

    // ==================== Category 2: Situational Local Yaku ====================
    if cond.renhou && !cond.tsumo && !cond.chankan {
        push(LocalYakuId::Renhou, "古役满");
    }
    if cond.double_riichi && (cond.haitei || cond.houtei) {
        push(LocalYakuId::Ishinouenimosannen, "古役满");
    }
    if cond.paarenchan {
        push(LocalYakuId::Paarenchan, "古役满");
    }
    if cond.tsubamegaeshi && !cond.tsumo && !cond.chankan {
        push(LocalYakuId::Tsubamegaeshi, "古役 1番");
    }
    if cond.kanburi && !cond.tsumo && !cond.chankan {
        push(LocalYakuId::Kanburi, "古役 1番");
    }
    // Winning-tile special situational local yaku: 一筒摸月 / 五筒开花 / 九筒捞鱼
    if cond.haitei && cond.tsumo && win_tile.raw() == 9 {
        push(LocalYakuId::IipinMouyue, "古役 5番");
    }
    if cond.rinshan && cond.tsumo && win_tile.raw() == 13 {
        push(LocalYakuId::UupinKaihou, "古役 5番");
    }
    if cond.houtei && !cond.tsumo && win_tile.raw() == 17 {
        push(LocalYakuId::ChupinRaoyui, "古役 5番");
    }

    // ==================== Category 1A: Tile-Set Local Yakuman & Patterns ====================
    // Daisharin / Daichikurin / Daisuurin (closed 2..8 pairs) & Shousharin / Shouchikurin / Shousuurin (closed 1..7 or 3..9 pairs)
    if melds.is_empty() && !is_open {
        let is_7_consec_pairs = |base: usize, start_off: usize| -> bool {
            (0..34).all(|i| {
                if i >= base + start_off && i < base + start_off + 7 {
                    all_counts[i] == 2
                } else {
                    all_counts[i] == 0
                }
            })
        };
        if is_7_consec_pairs(9, 1) {
            push(LocalYakuId::Daisharin, "古役满");
        } else if is_7_consec_pairs(18, 1) {
            push(LocalYakuId::Daichikurin, "古役满");
        } else if is_7_consec_pairs(0, 1) {
            push(LocalYakuId::Daisuurin, "古役满");
        } else if is_7_consec_pairs(9, 0) || is_7_consec_pairs(9, 2) {
            push(LocalYakuId::Shousharin, "古役 6番");
        } else if is_7_consec_pairs(18, 0) || is_7_consec_pairs(18, 2) {
            push(LocalYakuId::Shouchikurin, "古役 6番");
        } else if is_7_consec_pairs(0, 0) || is_7_consec_pairs(0, 2) {
            push(LocalYakuId::Shousuurin, "古役 6番");
        }
        // Daichisei (7 distinct honor pairs, closed)
        if all_counts[0..27].iter().all(|&c| c == 0)
            && all_counts[27..34].iter().all(|&c| c == 2)
        {
            push(LocalYakuId::Daichisei, "古双倍役满");
        }
    }

    // JunRyuuiisou (纯绿一色·无发): strictly 2s(19), 3s(20), 4s(21), 6s(23), 8s(25) with zero Hatsu(32)
    let is_jun_ryuuiisou = all_counts[32] == 0
        && (0..34).all(|t| all_counts[t] == 0 || matches!(t, 19 | 20 | 21 | 23 | 25));
    if is_jun_ryuuiisou {
        push(LocalYakuId::JunRyuuiisou, "古双倍役满");
    }

    // Tuibudao (推不倒): only point-symmetric tiles 1234589p(9,10,11,12,13,16,17), 245689s(19,21,22,23,25,26), Haku(31)
    let is_tuibudao = (0..34).all(|t| {
        all_counts[t] == 0
            || matches!(t, 9 | 10 | 11 | 12 | 13 | 16 | 17 | 19 | 21 | 22 | 23 | 25 | 26 | 31)
    });
    if is_tuibudao {
        push(LocalYakuId::Tuibudao, "古役 2番");
    }

    // ZenDai (全大 789) / ZenChuu (全中 456) / ZenShou (全小 123)
    if all_counts[27..34].iter().all(|&c| c == 0) {
        if (0..27).all(|t| all_counts[t] == 0 || (t % 9) >= 6) {
            push(LocalYakuId::ZenDai, "古役 2番");
        } else if (0..27).all(|t| all_counts[t] == 0 || ((t % 9) >= 3 && (t % 9) <= 5)) {
            push(LocalYakuId::ZenChuu, "古役 2番");
        } else if (0..27).all(|t| all_counts[t] == 0 || (t % 9) <= 2) {
            push(LocalYakuId::ZenShou, "古役 2番");
        }
    }

    // Beniitten (红一点): only 2s(19), 3s(20), 4s(21), 6s(23), 8s(25), Chun(33), MUST contain Chun
    let is_beniitten = all_counts[33] > 0
        && (0..34).all(|t| all_counts[t] == 0 || matches!(t, 19 | 20 | 21 | 23 | 25 | 33));
    if is_beniitten {
        push(LocalYakuId::Beniitten, "古役满");
    }

    // Benikujaku (红孔雀): only 1s(18), 5s(22), 7s(24), 9s(26), Chun(33), MUST contain both Sou & Chun
    let has_sou = all_counts[18..27].iter().any(|&c| c > 0);
    let is_benikujaku = all_counts[33] > 0
        && has_sou
        && (0..34).all(|t| all_counts[t] == 0 || matches!(t, 18 | 22 | 24 | 26 | 33));
    if is_benikujaku {
        push(LocalYakuId::Benikujaku, "古役满");
    }

    // Kuroiisou (黑一色): only 2p(10), 4p(12), 8p(16), E(27), S(28), W(29), N(30), MUST contain both Pin & Wind
    let has_pin = all_counts[9..18].iter().any(|&c| c > 0);
    let has_wind = all_counts[27..31].iter().any(|&c| c > 0);
    let is_kuroiisou = has_pin
        && has_wind
        && (0..34).all(|t| all_counts[t] == 0 || matches!(t, 10 | 12 | 16 | 27 | 28 | 29 | 30));
    if is_kuroiisou {
        push(LocalYakuId::Kuroiisou, "古役满");
    }

    // Shiiaruraotai (十二落抬): 4 open melds (Chi/Pon/Daiminkan/Kakan, excluding closed Ankan)
    if melds.len() == 4 && melds.iter().all(|m| m.opened) {
        push(LocalYakuId::Shiiaruraotai, "古役 1番");
    }

    // Uumenchii (五门齐): all 5 categories present (Man, Pin, Sou, Wind, Dragon) — exclude Kokushi
    if !matches!(decomp, HandDecomp::Kokushi { .. }) {
        let has_man = all_counts[0..9].iter().any(|&c| c > 0);
        let has_dragon = all_counts[31..34].iter().any(|&c| c > 0);
        if has_man && has_pin && has_sou && has_wind && has_dragon {
            push(LocalYakuId::Uumenchii, "古役 2番");
        }
    }

    // ==================== Category 1B: Standard-Decomp Local Yaku ====================
    if let HandDecomp::Standard(sd) = decomp {
        let mut shuntsu: Vec<Tile34> = Vec::with_capacity(4);
        let mut triplets: Vec<Tile34> = Vec::with_capacity(4);
        for g in &sd.groups {
            match g.kind {
                GroupKind::Shuntsu(base) => shuntsu.push(base),
                GroupKind::Koutsu(t) | GroupKind::Kantsu(t) => triplets.push(t),
            }
        }

        // Isshoku Yonjun (一色四同顺) supersedes Isshoku Sanjun (一色三同顺)
        if shuntsu.len() >= 3 {
            let mut s_sorted = shuntsu.clone();
            s_sorted.sort_unstable();
            let is_yonjun = s_sorted.len() == 4
                && s_sorted[0] == s_sorted[1]
                && s_sorted[1] == s_sorted[2]
                && s_sorted[2] == s_sorted[3];
            if is_yonjun {
                push(LocalYakuId::IsshokuYonjun, "古役满");
            } else {
                let has_triple_seq = s_sorted.windows(3).any(|w| w[0] == w[1] && w[1] == w[2]);
                if has_triple_seq {
                    push(
                        LocalYakuId::IsshokuSanjun,
                        if is_open { "古役 2番" } else { "古役 3番" },
                    );
                }
            }
        }

        // SanShokuTsuukan (花龙 / 三色通贯): 123 + 456 + 789 across the 3 distinct suits
        if shuntsu.len() >= 3 {
            const SUIT_PERMS: [(u8, u8, u8); 6] = [
                (0, 9, 18),
                (0, 18, 9),
                (9, 0, 18),
                (9, 18, 0),
                (18, 0, 9),
                (18, 9, 0),
            ];
            let has_kairyuu = SUIT_PERMS.iter().any(|&(a, b, c)| {
                shuntsu.iter().any(|t| t.raw() == a)
                    && shuntsu.iter().any(|t| t.raw() == b + 3)
                    && shuntsu.iter().any(|t| t.raw() == c + 6)
            });
            if has_kairyuu {
                push(
                    LocalYakuId::SanShokuTsuukan,
                    if is_open { "古役 1番" } else { "古役 2番" },
                );
            }
        }

        // Suurenkou (四连刻) & Sanrenkou (三连刻): 4 or 3 consecutive suited triplets/kans
        let mut is_suurenkou = false;
        if triplets.len() >= 3 {
            for suit_base in [0u8, 9, 18] {
                let mut mask = 0u16;
                for &t in &triplets {
                    if t.raw() >= suit_base && t.raw() < suit_base + 9 {
                        mask |= 1u16 << (t.raw() - suit_base);
                    }
                }
                if (0..=5u8).any(|start| ((mask >> start) & 0b1111) == 0b1111) {
                    is_suurenkou = true;
                    break;
                }
            }
            if is_suurenkou {
                push(LocalYakuId::Suurenkou, "古役满");
            } else {
                let mut is_sanrenkou = false;
                for suit_base in [0u8, 9, 18] {
                    let mut mask = 0u16;
                    for &t in &triplets {
                        if t.raw() >= suit_base && t.raw() < suit_base + 9 {
                            mask |= 1u16 << (t.raw() - suit_base);
                        }
                    }
                    if (0..=6u8).any(|start| ((mask >> start) & 0b111) == 0b111) {
                        is_sanrenkou = true;
                        break;
                    }
                }
                if is_sanrenkou {
                    push(LocalYakuId::Sanrenkou, "古役 2番");
                }
            }

            // SanshokuRenkou (三色连刻): 3 consecutive numbers across the 3 distinct suits
            const SUIT_PERMS: [(u8, u8, u8); 6] = [
                (0, 9, 18),
                (0, 18, 9),
                (9, 0, 18),
                (9, 18, 0),
                (18, 0, 9),
                (18, 9, 0),
            ];
            let has_sanshoku_renkou = (0..=6u8).any(|n| {
                SUIT_PERMS.iter().any(|&(a, b, c)| {
                    triplets.iter().any(|t| t.raw() == a + n)
                        && triplets.iter().any(|t| t.raw() == b + n + 1)
                        && triplets.iter().any(|t| t.raw() == c + n + 2)
                })
            });
            if has_sanshoku_renkou {
                push(LocalYakuId::SanshokuRenkou, "古役 2番");
            }
        }

        // KachouFuugetsu (花鸟风月): 4 triplets/kans of 1p(9), 5p(13), 1s(18), East(27) + any pair
        // FuukaSetsugetsu (风花雪月): 4 triplets/kans of 1p(9), 5p(13), East(27), Haku(31) + any pair
        if triplets.len() == 4 {
            let mut t_raws: Vec<u8> = triplets.iter().map(|t| t.raw()).collect();
            t_raws.sort_unstable();
            if t_raws == vec![9, 13, 18, 27] {
                push(LocalYakuId::KachouFuugetsu, "古役满");
            } else if t_raws == vec![9, 13, 27, 31] {
                push(LocalYakuId::FuukaSetsugetsu, "古役满");
            }
        }

        // Hyakumangoku (百万石): pure Manzu + logical 14-tile face value sum >= 100
        if all_counts[9..34].iter().all(|&c| c == 0) {
            let mut total_val: u32 = sd.pair.number().unwrap_or(0) as u32 * 2;
            for g in &sd.groups {
                total_val += match g.kind {
                    GroupKind::Shuntsu(b) => {
                        let n = b.number().unwrap_or(0) as u32;
                        n + (n + 1) + (n + 2)
                    }
                    GroupKind::Koutsu(t) | GroupKind::Kantsu(t) => {
                        t.number().unwrap_or(0) as u32 * 3
                    }
                };
            }
            if total_val >= 100 {
                push(LocalYakuId::Hyakumangoku, "古役满");
            }
        }

        // Touhoku Shinkansen (东北新干线): Ittsu + East & North as remaining triplet/kan and pair
        let has_ittsu = [0u8, 9, 18].iter().any(|&suit_base| {
            let has_off = |off: u8| shuntsu.iter().any(|t| t.raw() == suit_base + off);
            has_off(0) && has_off(3) && has_off(6)
        });
        if has_ittsu && triplets.len() == 1 {
            let trip_raw = triplets[0].raw();
            let pair_raw = sd.pair.raw();
            if (trip_raw == 27 && pair_raw == 30) || (trip_raw == 30 && pair_raw == 27) {
                push(LocalYakuId::TouhokuShinkansen, "古役满");
            }
        }

        // Kinmonkyou (金门桥): 4 sequences of 123 + 345 + 567 + 789 in one suit
        if shuntsu.len() == 4 {
            let is_kinmon = [0u8, 9, 18].iter().any(|&suit_base| {
                let mut s_raws: Vec<u8> = shuntsu.iter().map(|t| t.raw()).collect();
                s_raws.sort_unstable();
                s_raws == vec![suit_base, suit_base + 2, suit_base + 4, suit_base + 6]
            });
            if is_kinmon {
                push(LocalYakuId::Kinmonkyou, "古役满");
            }
        }
    }

    // Tanhon (断红): zero red-ink tiles (only 248p, 23468s, E, S, W, N, P, F)
    // Suppress when Ryuuiisou or Kuroiisou already covers a strictly narrower subset.
    let is_ryuuiisou =
        (0..34u8).all(|t| all_counts[t as usize] == 0 || Tile34::from_raw_unchecked(t).is_green());
    if !is_ryuuiisou && !is_kuroiisou {
        let is_tanhon = (0..34).all(|t| {
            all_counts[t] == 0
                || matches!(
                    t,
                    10 | 12 | 16 | 19 | 20 | 21 | 23 | 25 | 27 | 28 | 29 | 30 | 31 | 32
                )
        });
        if is_tanhon {
            push(LocalYakuId::Tanhon, "古役 2番");
        }
    }

    // Show local yakuman badges before regular local yaku
    out.sort_by_key(|e| (!e.is_yakuman, e.yaku.id()));
    out
}
