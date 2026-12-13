use serde::{Deserialize, Serialize};

fn default_true() -> bool {
    true
}

/// Configurable 4-player Riichi Mahjong rule set.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RuleConfig {
    /// Starting score per seat (typically 25000, or 30000 in Saikouisen / JPML).
    pub start_score: i32,
    /// Target score needed to avoid West sudden death (typically 30000).
    pub return_score: i32,
    /// Number of regular rounds before sudden death: 1 = single kyoku, 4 = East-only, 8 = Hanchan.
    pub num_rounds: u8,
    /// Allow open Tanyao (喰いタン).
    pub kuitan: bool,
    /// Allow red fives (赤宝牌 5mr/5pr/5sr).
    pub akadora: bool,
    /// Allow Ippatsu (一发). False in JPML Official / Formula A-rule.
    #[serde(default = "default_true")]
    pub ippatsu: bool,
    /// Allow Ura Dora (里宝牌). False in JPML Official / Formula A-rule.
    #[serde(default = "default_true")]
    pub uradora: bool,
    /// Round up 4-han 30-fu & 3-han 60-fu to Mangan (切上满贯, M-League & Saikouisen).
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
            ippatsu: true,
            uradora: true,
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

    /// Official M-League rules (25k/30k, red 5s, kiriage mangan, head-bump, no tobi, no abortive draws).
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

    /// Saikouisen (最高位战规则): 30k/30k, no red 5s, ippatsu & uradora ON, kiriage mangan ON,
    /// no kazoe yakuman, no tobi, no West round, no abortive draws, multi-ron allowed.
    pub fn saikouisen(mode: &str) -> Self {
        let mut r = Self::tenhou(mode);
        r.start_score = 30_000;
        r.return_score = 30_000;
        r.akadora = false;
        r.ippatsu = true;
        r.uradora = true;
        r.kiriage_mangan = true;
        r.kazoe_yakuman = false;
        r.double_yakuman = false;
        r.tobi = false;
        r.west_round = false;
        r.head_bump = false;
        r.abortive_draws = false;
        r.agari_yame = false;
        r
    }

    /// JPML Official / Formula A-Rule (日本职业麻将联盟 · 公式规则 / 凤凰战):
    /// 30k/30k, no red 5s, NO ippatsu, NO uradora, no kiriage mangan, no kazoe yakuman,
    /// head-bump ON, no tobi, no West round, no abortive draws.
    pub fn jpml_a(mode: &str) -> Self {
        let mut r = Self::saikouisen(mode);
        r.ippatsu = false;
        r.uradora = false;
        r.kiriage_mangan = false;
        r.head_bump = true;
        r
    }

    /// National Parlor Official Rules (全国雀庄公式战规则 / 全雀公):
    /// 25k/30k, 3 red 5s, ippatsu & uradora ON, kazoe yakuman ON, tobi ON,
    /// abortive draws ON, no West round, multi-ron allowed, agari-yame ON.
    pub fn parlor_official(mode: &str) -> Self {
        let mut r = Self::tenhou(mode);
        r.start_score = 25_000;
        r.return_score = 30_000;
        r.akadora = true;
        r.ippatsu = true;
        r.uradora = true;
        r.kiriage_mangan = false;
        r.kazoe_yakuman = true;
        r.double_yakuman = false;
        r.tobi = true;
        r.west_round = false;
        r.head_bump = false;
        r.abortive_draws = true;
        r.agari_yame = true;
        r
    }
}

impl Default for RuleConfig {
    fn default() -> Self {
        Self::tenhou("4p-red-east")
    }
}
