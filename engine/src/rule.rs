use serde::{Deserialize, Serialize};

/// Configurable 4-player Riichi Mahjong rule set.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RuleConfig {
    /// Starting score per seat (typically 25000).
    pub start_score: i32,
    /// Target score needed to avoid West sudden death (typically 30000).
    pub return_score: i32,
    /// Number of regular rounds before sudden death: 1 = single kyoku, 4 = East-only, 8 = Hanchan.
    pub num_rounds: u8,
    /// Allow open Tanyao (喰いタン).
    pub kuitan: bool,
    /// Allow red fives (赤宝牌 5mr/5pr/5sr).
    pub akadora: bool,
    /// Round up 4-han 30-fu & 3-han 60-fu to Mangan (切上满贯, M-League rule).
    pub kiriage_mangan: bool,
    /// Allow Kazoe Yakuman (13+ han = Yakuman). If false, caps at Sanbaiman.
    pub kazoe_yakuman: bool,
    /// Allow single patterns (Suuankou Tanki, Kokushi 13, Junsei Chuuren, Daisuushii) as double yakuman.
    pub double_yakuman: bool,
    /// Fu for a double-wind pair (4 on Tenhou/modern rules, 2 on older rules).
    pub double_wind_pair_fu: u16,
    /// End game immediately if any player drops below 0 points (击飞).
    pub tobi: bool,
    /// Enter sudden-death West round if nobody reaches `return_score` after regular rounds.
    pub west_round: bool,
    /// Head-bump (头跳) on simultaneous Ron: only closest counter-clockwise player wins.
    pub head_bump: bool,
    /// Allow abortive draws (九种九牌 / 四风连打 / 四杠散了 / 四家立直 / 三家和).
    pub abortive_draws: bool,
    /// Flip kan dora immediately on Daiminkan/Kakan (false = Tenhou style, flip after discard).
    pub kan_dora_immediately: bool,
    /// Agari-yame / Tenpai-yame when dealer holds strict 1st place >= return_score on All-Last.
    pub agari_yame: bool,
}

impl RuleConfig {
    /// Standard Tenhou 4-player rules (Hanchan or East-only).
    pub fn tenhou(mode: &str) -> Self {
        let num_rounds = match mode {
            "4p-red-half" | "hanchan" => 8,
            "4p-red-single" | "single" => 1,
            _ => 4,
        };
        Self {
            start_score: 25_000,
            return_score: 30_000,
            num_rounds,
            kuitan: true,
            akadora: true,
            kiriage_mangan: false,
            kazoe_yakuman: true,
            double_yakuman: false,
            double_wind_pair_fu: 4,
            tobi: true,
            west_round: true,
            head_bump: false,
            abortive_draws: true,
            kan_dora_immediately: false,
            agari_yame: true,
        }
    }

    /// Official M-League rules (kiriage mangan, head-bump, no tobi, no abortive draws).
    pub fn mleague(mode: &str) -> Self {
        let mut r = Self::tenhou(mode);
        r.kiriage_mangan = true;
        r.head_bump = true;
        r.tobi = false;
        r.west_round = false;
        r.abortive_draws = false;
        r.agari_yame = false;
        r
    }

    /// Mahjong Soul (雀魂) rules (double yakuman enabled, kiriage mangan off, West round enabled).
    pub fn majsoul(mode: &str) -> Self {
        let mut r = Self::tenhou(mode);
        r.double_yakuman = true;
        r
    }
}

impl Default for RuleConfig {
    fn default() -> Self {
        Self::tenhou("4p-red-east")
    }
}
