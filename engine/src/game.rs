use std::collections::{BTreeMap, VecDeque};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::agari::{GroupKind, HandDecomp, Meld, MeldType, decompose_winning_hand};
use crate::mjai::{
    Action, ActionType, ev_call, ev_dahai, ev_dora, ev_end_game, ev_end_kyoku, ev_hora, ev_reach,
    ev_reach_accepted, ev_ryukyoku, ev_start_game, ev_start_kyoku, ev_tsumo,
};
use crate::rule::RuleConfig;
use crate::score::{ScoreResult, can_win_with_yaku, evaluate_hand};
use crate::shanten::{calculate_shanten_with_melds, tenpai_waits, tenpai_waits_mask};
use crate::tile::{Tile34, Tile136, tiles_to_counts34};
use crate::wall::{Wall, roll_first_dealer};
use crate::yaku::WinConditions;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscardRecord {
    pub tile: Tile136,
    pub tsumogiri: bool,
    pub is_riichi: bool,
    pub called: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct WaitYakuDetail {
    pub tile: String,
    pub ron_has_yaku: bool,
    pub tsumo_has_yaku: bool,
    pub in_discards: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct FuritenYakuStatus {
    pub is_tenpai: bool,
    pub is_furiten: bool,
    pub discard_furiten: bool,
    pub discard_furiten_tiles: Vec<String>,
    pub temp_furiten: bool,
    pub temp_furiten_tile: Option<String>,
    pub temp_furiten_reason: String,
    pub riichi_furiten: bool,
    pub riichi_furiten_tile: Option<String>,
    pub yaku_status: String,
    pub no_yaku_wait_tiles: Vec<String>,
    pub wait_details: Vec<WaitYakuDetail>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DiscardTenpaiWarning {
    pub would_be_furiten: bool,
    pub furiten_tiles: Vec<String>,
    pub yaku_status: String,
    pub no_yaku_tiles: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct PlayerState {
    pub hand: Vec<Tile136>,
    pub melds: Vec<Meld>,
    pub discards: Vec<DiscardRecord>,
    pub score: i32,
    pub riichi: bool,
    pub double_riichi: bool,
    pub ippatsu: bool,
    pub temp_furiten: bool,
    pub temp_furiten_tile: Option<Tile34>,
    /// 0 = none, 1 = passed_ron (能胡不胡/过水), 2 = no_yaku (无役未和), 3 = already_furiten
    pub temp_furiten_reason: u8,
    pub riichi_furiten: bool,
    pub riichi_furiten_tile: Option<Tile34>,
    pub kuikae_forbidden: Vec<Tile34>,
    pub first_turn_uninterrupted: bool,
    /// Bitmask of Tile34 (bits 0..34) that complete this player's 3k+1 hand.
    pub waits_mask: u64,
    /// Bitmask of Tile34 (bits 0..34) ever discarded by this player this round.
    pub discarded_mask: u64,
}

impl PlayerState {
    fn new(score: i32) -> Self {
        Self {
            hand: Vec::with_capacity(14),
            melds: Vec::new(),
            discards: Vec::new(),
            score,
            riichi: false,
            double_riichi: false,
            ippatsu: false,
            temp_furiten: false,
            temp_furiten_tile: None,
            temp_furiten_reason: 0,
            riichi_furiten: false,
            riichi_furiten_tile: None,
            kuikae_forbidden: Vec::new(),
            first_turn_uninterrupted: true,
            waits_mask: 0,
            discarded_mask: 0,
        }
    }

    #[inline]
    fn clear_temp_furiten(&mut self) {
        self.temp_furiten = false;
        self.temp_furiten_tile = None;
        self.temp_furiten_reason = 0;
    }

    fn reset_round(&mut self, initial_hand: [Tile136; 13]) {
        self.hand.clear();
        self.hand.extend_from_slice(&initial_hand);
        self.hand.sort_unstable();
        self.melds.clear();
        self.discards.clear();
        self.riichi = false;
        self.double_riichi = false;
        self.ippatsu = false;
        self.clear_temp_furiten();
        self.riichi_furiten = false;
        self.riichi_furiten_tile = None;
        self.kuikae_forbidden.clear();
        self.first_turn_uninterrupted = true;
        self.discarded_mask = 0;
        self.refresh_waits();
    }

    #[inline]
    fn refresh_waits(&mut self) {
        let counts = tiles_to_counts34(&self.hand);
        self.waits_mask = tenpai_waits_mask(&counts, self.melds.len());
    }

    #[inline]
    pub fn is_open(&self) -> bool {
        self.melds.iter().any(|m| m.opened)
    }

    fn remove_tile(&mut self, tile: Tile136) -> bool {
        if let Some(pos) = self.hand.iter().position(|&t| t == tile) {
            self.hand.remove(pos);
            true
        } else {
            false
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ResponseKind {
    Discard { from: usize, tile: Tile136 },
    Kakan { from: usize, tile: Tile136 },
    Ankan { from: usize, tile: Tile136 },
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Phase {
    Turn { actor: usize },
    RiichiDiscard { actor: usize },
    Response { kind: ResponseKind },
    GameOver,
}

/// Complete, structured detail for a single winner (never wiped on round transition).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WinDetail {
    pub seat: u8,
    pub is_oya: bool,
    pub is_tsumo: bool,
    pub from_seat: u8,
    pub winning_tile: Tile136,
    pub hand: Vec<Tile136>,
    pub melds: Vec<Meld>,
    pub score: ScoreResult,
    pub total_points: i32,
    pub dora_indicators: Vec<Tile136>,
    pub ura_dora_indicators: Vec<Tile136>,
    pub is_riichi: bool,
    pub round_wind: u8,
    pub seat_wind: u8,
}

/// Rich round-end summary captured right before advancing to the next round.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoundResult {
    pub kind: String,
    pub reason: String,
    pub round_wind: u8,
    pub kyoku_idx: u8,
    pub oya: u8,
    pub honba: u32,
    pub riichi_sticks: u32,
    pub start_scores: [i32; 4],
    pub riichi_spent: [i32; 4],
    pub deltas: [i32; 4],
    pub scores_after: [i32; 4],
    pub winners: Vec<WinDetail>,
    pub tenpai_seats: Vec<u8>,
    pub all_hands: [Vec<Tile136>; 4],
    pub all_melds: [Vec<Meld>; 4],
    pub wall_tiles: Vec<u8>,
    pub wall_hash: String,
}

/// Snapshot view exposed to a single decision-making seat.
#[derive(Debug, Clone)]
pub struct Observation {
    pub player_id: u8,
    pub legal_actions: Vec<Action>,
    pub hand: Vec<Tile136>,
    pub drawn_tile: Option<Tile136>,
    pub melds: [Vec<Meld>; 4],
    pub discards: [Vec<Tile136>; 4],
    pub tsumogiri_flags: [Vec<bool>; 4],
    pub riichi_declared: [bool; 4],
    pub dora_indicators: Vec<Tile136>,
    pub scores: [i32; 4],
    pub round_wind: u8,
    pub kyoku_idx: u8,
    pub oya: u8,
    pub honba: u32,
    pub riichi_sticks: u32,
    pub remaining_tiles: usize,
    pub target_seat: Option<u8>,
}

/// Complete 4-player Riichi Mahjong rules engine.
#[derive(Debug, Clone)]
pub struct GameEngine {
    pub rule: RuleConfig,
    pub seed: String,
    pub first_dealer: u8,
    pub players: [PlayerState; 4],
    pub wall: Wall,
    pub round_seq: u8,
    pub kyoku_counter: u32,
    pub honba: u32,
    pub riichi_sticks: u32,
    pub current_player: usize,
    pub drawn_tile: Option<Tile136>,
    pub last_discard: Option<(usize, Tile136)>,
    pub is_rinshan_flag: bool,
    pub record_log: bool,
    pub mjai_log: Vec<Value>,
    pub last_round_result: Option<RoundResult>,

    phase: Phase,
    pending_riichi_seat: Option<usize>,
    pending_kan_dora: u8,
    kan_owners: Vec<usize>,
    any_call_occurred: bool,
    first_four_discards: Vec<Tile34>,
    last_discard_is_riichi: bool,
    last_discard_after_kan: bool,
    dealer_win_streak: u32,
    kyoku_start_scores: [i32; 4],
    kyoku_riichi_spent: [i32; 4],
    preset_walls: VecDeque<Wall>,
    cached_legal: [Vec<Action>; 4],
}

impl GameEngine {
    pub fn new(rule: RuleConfig, seed: String, random_first_dealer: bool) -> Self {
        let first_dealer = if random_first_dealer {
            roll_first_dealer(&seed)
        } else {
            0
        };
        Self::new_with_first_dealer(rule, seed, first_dealer, Vec::new())
    }

    pub fn new_with_first_dealer(
        rule: RuleConfig,
        seed: String,
        first_dealer: u8,
        preset_walls: Vec<Wall>,
    ) -> Self {
        let s = rule.start_score;
        let first_dealer = first_dealer % 4;
        let wall = Wall::from_seed(&seed, 0);
        Self {
            rule,
            seed,
            first_dealer,
            players: [
                PlayerState::new(s),
                PlayerState::new(s),
                PlayerState::new(s),
                PlayerState::new(s),
            ],
            wall,
            round_seq: 0,
            kyoku_counter: 0,
            honba: 0,
            riichi_sticks: 0,
            current_player: first_dealer as usize,
            drawn_tile: None,
            last_discard: None,
            is_rinshan_flag: false,
            record_log: true,
            mjai_log: Vec::new(),
            last_round_result: None,
            phase: Phase::Turn {
                actor: first_dealer as usize,
            },
            pending_riichi_seat: None,
            pending_kan_dora: 0,
            kan_owners: Vec::new(),
            any_call_occurred: false,
            first_four_discards: Vec::new(),
            last_discard_is_riichi: false,
            last_discard_after_kan: false,
            dealer_win_streak: 0,
            kyoku_start_scores: [s; 4],
            kyoku_riichi_spent: [0; 4],
            preset_walls: VecDeque::from(preset_walls),
            cached_legal: Default::default(),
        }
    }

    #[inline]
    fn log_event(&mut self, ev: impl FnOnce() -> Value) {
        if self.record_log {
            self.mjai_log.push(ev());
        }
    }

    #[inline]
    pub fn cached_legal(&self) -> &[Vec<Action>; 4] {
        &self.cached_legal
    }

    pub fn reset_fast(&mut self) {
        let s = self.rule.start_score;
        for p in &mut self.players {
            *p = PlayerState::new(s);
        }
        self.round_seq = 0;
        self.kyoku_counter = 0;
        self.honba = 0;
        self.riichi_sticks = 0;
        self.dealer_win_streak = 0;
        self.mjai_log.clear();
        self.last_round_result = None;
        self.log_event(ev_start_game);
        self.start_kyoku();
    }

    pub fn reset(&mut self) -> BTreeMap<usize, Observation> {
        self.reset_fast();
        self.build_observations()
    }

    /// Start directly at a specific kyoku state using a reconstructed 136-tile wall
    /// (powers Replay "What-If" Takeover from any frame!).
    #[allow(clippy::too_many_arguments)]
    pub fn reset_custom_kyoku(
        &mut self,
        wall: Wall,
        round_wind: u8,
        kyoku_idx: u8,
        oya: u8,
        honba: u32,
        riichi_sticks: u32,
        scores: [i32; 4],
    ) -> BTreeMap<usize, Observation> {
        for seat in 0..4 {
            self.players[seat] = PlayerState::new(scores[seat]);
        }
        self.round_seq = (round_wind % 4) * 4 + (kyoku_idx % 4);
        // Align first_dealer so that `(first_dealer + round_seq) % 4 == oya % 4`
        self.first_dealer = ((oya % 4) + 4 - (self.round_seq % 4)) % 4;
        self.kyoku_counter = 0;
        self.honba = honba;
        self.riichi_sticks = riichi_sticks;
        self.dealer_win_streak = 0;
        self.mjai_log.clear();
        self.last_round_result = None;
        self.preset_walls.clear();
        self.preset_walls.push_back(wall);
        self.log_event(ev_start_game);
        self.start_kyoku();
        self.build_observations()
    }

    #[inline]
    pub fn done(&self) -> bool {
        self.phase == Phase::GameOver
    }

    #[inline]
    pub fn round_wind(&self) -> u8 {
        self.round_seq / 4
    }

    #[inline]
    pub fn kyoku_idx(&self) -> u8 {
        self.round_seq % 4
    }

    #[inline]
    pub fn oya(&self) -> u8 {
        (self.first_dealer + self.round_seq) % 4
    }

    #[inline]
    pub fn seat_wind(&self, seat: usize) -> u8 {
        ((seat as u8) + 4 - self.oya()) % 4
    }

    pub fn scores(&self) -> [i32; 4] {
        [
            self.players[0].score,
            self.players[1].score,
            self.players[2].score,
            self.players[3].score,
        ]
    }

    /// 1-indexed final ranks (tie-broken by seating order starting from `first_dealer`).
    pub fn ranks(&self) -> [u8; 4] {
        let sc = self.scores();
        let mut order: [usize; 4] = [0, 1, 2, 3];
        order.sort_by_key(|&seat| {
            let tie = (seat + 4 - self.first_dealer as usize) % 4;
            (-sc[seat], tie)
        });
        let mut out = [0u8; 4];
        for (idx, &seat) in order.iter().enumerate() {
            out[seat] = (idx + 1) as u8;
        }
        out
    }

    fn start_kyoku(&mut self) {
        self.wall = self
            .preset_walls
            .pop_front()
            .unwrap_or_else(|| Wall::from_seed(&self.seed, self.kyoku_counter));
        self.kyoku_counter += 1;

        let hands = self
            .wall
            .deal_hands()
            .expect("fresh wall has 122 live tiles");
        for seat in 0..4 {
            self.players[seat].reset_round(hands[seat]);
        }

        let oya = self.oya() as usize;
        self.current_player = oya;
        self.drawn_tile = None;
        self.last_discard = None;
        self.is_rinshan_flag = false;
        self.pending_riichi_seat = None;
        self.pending_kan_dora = 0;
        self.kan_owners.clear();
        self.any_call_occurred = false;
        self.last_discard_is_riichi = false;
        self.last_discard_after_kan = false;
        self.first_four_discards.clear();
        self.kyoku_start_scores = self.scores();
        self.kyoku_riichi_spent = [0; 4];

        if self.record_log {
            let dora0 = self.wall.dora_indicators()[0];
            let tehais: [Vec<Tile136>; 4] = std::array::from_fn(|s| self.players[s].hand.clone());
            self.mjai_log.push(ev_start_kyoku(
                self.round_wind(),
                self.kyoku_idx() + 1,
                self.honba,
                self.riichi_sticks,
                oya as u8,
                self.kyoku_start_scores,
                dora0,
                &tehais,
            ));
        }

        self.draw_for(oya, false);
    }

    fn draw_for(&mut self, seat: usize, is_rinshan: bool) {
        let drawn = if is_rinshan {
            self.wall.draw_rinshan()
        } else {
            self.wall.draw()
        };

        let Some(tile) = drawn else {
            self.finish_exhaustive_draw();
            return;
        };

        self.current_player = seat;
        self.drawn_tile = Some(tile);
        self.is_rinshan_flag = is_rinshan;
        self.players[seat].clear_temp_furiten();
        self.players[seat].hand.push(tile);
        self.players[seat].hand.sort_unstable();
        self.log_event(|| ev_tsumo(seat as u8, tile));

        self.phase = Phase::Turn { actor: seat };
        self.recompute_legal_actions();
    }

    fn flush_pending_kan_dora(&mut self) {
        while self.pending_kan_dora > 0 {
            self.pending_kan_dora -= 1;
            if let Some(ind) = self.wall.reveal_new_dora() {
                self.log_event(|| ev_dora(ind));
            }
        }
    }

    /// Zero-allocation step for pure Rust simulations / MCTS / RL rollouts.
    pub fn step_fast(&mut self, actions: &[Option<Action>; 4]) {
        if self.done() {
            return;
        }
        match self.phase.clone() {
            Phase::Turn { actor } => {
                let act = self.pick_legal_or_default(actor, actions[actor].as_ref());
                self.apply_turn_action(actor, act);
            }
            Phase::RiichiDiscard { actor } => {
                let act = self.pick_legal_or_default(actor, actions[actor].as_ref());
                self.apply_discard(actor, act.tile.expect("riichi discard has tile"));
            }
            Phase::Response { kind } => {
                self.apply_response_actions(kind, actions);
            }
            Phase::GameOver => {}
        }
    }

    /// Advance the game by one decision step given the acting seat(s)' chosen actions.
    pub fn step(&mut self, actions: &BTreeMap<usize, Action>) -> BTreeMap<usize, Observation> {
        if self.done() {
            return BTreeMap::new();
        }
        let mut arr: [Option<Action>; 4] = Default::default();
        for (&seat, act) in actions {
            if seat < 4 {
                arr[seat] = Some(act.clone());
            }
        }
        self.step_fast(&arr);
        self.build_observations()
    }

    fn pick_legal_or_default(&self, seat: usize, submitted: Option<&Action>) -> Action {
        let legal = &self.cached_legal[seat];
        if let Some(a) = submitted {
            if legal.contains(a) {
                return a.clone();
            }
        }
        legal
            .iter()
            .find(|a| a.action_type == ActionType::Pass)
            .or_else(|| legal.first())
            .cloned()
            .unwrap_or_else(Action::pass)
    }

    fn apply_turn_action(&mut self, actor: usize, act: Action) {
        match act.action_type {
            ActionType::Tsumo => {
                let win_tile = act.tile.or(self.drawn_tile).expect("tsumo tile");
                self.resolve_tsumo(actor, win_tile);
            }
            ActionType::KyuushuKyuuhai => {
                self.finish_abortive_draw("kyuushu_kyuuhai");
            }
            ActionType::Riichi => {
                self.log_event(|| ev_reach(actor as u8));
                self.pending_riichi_seat = Some(actor);
                self.phase = Phase::RiichiDiscard { actor };
                self.recompute_legal_actions();
            }
            ActionType::Ankan => {
                let tile = act.tile.expect("ankan tile");
                self.apply_ankan(actor, tile, &act.consume_tiles);
            }
            ActionType::Kakan => {
                let tile = act.tile.expect("kakan tile");
                self.apply_kakan(actor, tile);
            }
            ActionType::Discard => {
                let tile = act.tile.expect("discard tile");
                self.apply_discard(actor, tile);
            }
            _ => {
                // Safe fallback: discard drawn tile or last tile in hand
                let t = self.drawn_tile.unwrap_or(self.players[actor].hand[0]);
                self.apply_discard(actor, t);
            }
        }
    }

    fn apply_discard(&mut self, actor: usize, tile: Tile136) {
        let tsumogiri = self.drawn_tile == Some(tile);
        let is_riichi_tile = self.pending_riichi_seat == Some(actor);

        // If player passed on a winning draw while in Riichi -> permanent Riichi furiten (O(1) bit check)
        if self.players[actor].riichi {
            if let Some(dt) = self.drawn_tile {
                if (self.players[actor].waits_mask & (1u64 << dt.to_34().raw())) != 0 {
                    self.players[actor].riichi_furiten = true;
                    if self.players[actor].riichi_furiten_tile.is_none() {
                        self.players[actor].riichi_furiten_tile = Some(dt.to_34());
                    }
                }
            }
        }

        self.players[actor].remove_tile(tile);
        self.players[actor].discarded_mask |= 1u64 << tile.to_34().raw();
        // Skip recomputing waits on post-Riichi tsumogiri: 13-tile hand is completely unchanged!
        if !(self.players[actor].riichi && tsumogiri) {
            self.players[actor].refresh_waits();
        }
        self.players[actor].clear_temp_furiten();
        self.players[actor].kuikae_forbidden.clear();
        self.players[actor].ippatsu = false;
        self.players[actor].first_turn_uninterrupted = false;

        self.players[actor].discards.push(DiscardRecord {
            tile,
            tsumogiri,
            is_riichi: is_riichi_tile,
            called: false,
        });
        self.last_discard = Some((actor, tile));
        self.drawn_tile = None;
        self.last_discard_is_riichi = is_riichi_tile;
        self.last_discard_after_kan = self.is_rinshan_flag;
        self.is_rinshan_flag = false;

        self.log_event(|| ev_dahai(actor as u8, tile, tsumogiri));

        if !self.any_call_occurred && self.first_four_discards.len() < 4 {
            self.first_four_discards.push(tile.to_34());
        }

        self.enter_response_or_advance(ResponseKind::Discard { from: actor, tile });
    }

    fn apply_ankan(&mut self, actor: usize, tile: Tile136, consumed: &[Tile136]) {
        self.flush_pending_kan_dora();
        for &c in consumed {
            self.players[actor].remove_tile(c);
        }
        let mut tiles = consumed.to_vec();
        tiles.sort_unstable();
        self.players[actor].melds.push(Meld {
            meld_type: MeldType::Ankan,
            tiles: tiles.clone(),
            called_tile: None,
            from_who: None,
            opened: false,
        });
        self.drawn_tile = None;
        self.clear_all_ippatsu_and_first_turn();
        self.kan_owners.push(actor);
        self.log_event(|| ev_call("ankan", actor as u8, None, tile, &tiles));

        // Check Kokushi Chankan before flipping Ankan dora and drawing Rinshan
        self.enter_response_or_advance(ResponseKind::Ankan { from: actor, tile });
    }

    fn apply_kakan(&mut self, actor: usize, tile: Tile136) {
        self.flush_pending_kan_dora();
        self.players[actor].remove_tile(tile);
        let t34 = tile.to_34();
        let mut consumed = Vec::new();
        for m in &mut self.players[actor].melds {
            if m.meld_type == MeldType::Pon && m.tiles[0].to_34() == t34 {
                consumed = m.tiles.clone();
                m.meld_type = MeldType::Kakan;
                m.tiles.push(tile);
                m.tiles.sort_unstable();
                break;
            }
        }
        self.drawn_tile = None;
        self.clear_all_ippatsu_and_first_turn();
        self.kan_owners.push(actor);
        self.log_event(|| ev_call("kakan", actor as u8, None, tile, &consumed));

        // Check Chankan (抢杠) before drawing Rinshan!
        self.enter_response_or_advance(ResponseKind::Kakan { from: actor, tile });
    }

    fn clear_all_ippatsu_and_first_turn(&mut self) {
        self.any_call_occurred = true;
        for p in &mut self.players {
            p.ippatsu = false;
            p.first_turn_uninterrupted = false;
        }
    }

    fn enter_response_or_advance(&mut self, kind: ResponseKind) {
        // Track temp/riichi furiten for any player whose wait matches the discarded/kakan'd tile,
        // even if they have no yaku or choose to pass!
        self.phase = Phase::Response { kind };
        self.recompute_legal_actions();

        let any_reactor = self.cached_legal.iter().any(|l| !l.is_empty());
        if any_reactor {
            return;
        }
        self.finish_no_response(kind);
    }

    fn apply_response_actions(&mut self, kind: ResponseKind, actions: &[Option<Action>; 4]) {
        let (from, tile) = match kind {
            ResponseKind::Discard { from, tile }
            | ResponseKind::Kakan { from, tile }
            | ResponseKind::Ankan { from, tile } => (from, tile),
        };

        let mut chosen: [Option<Action>; 4] = Default::default();
        for seat in 0..4 {
            if !self.cached_legal[seat].is_empty() {
                let act = self.pick_legal_or_default(seat, actions[seat].as_ref());
                // Passing on a possible Ron triggers temp_furiten (and riichi_furiten if in Riichi!)
                let could_ron = self.cached_legal[seat]
                    .iter()
                    .any(|a| a.action_type == ActionType::Ron);
                if could_ron && act.action_type != ActionType::Ron {
                    self.players[seat].temp_furiten = true;
                    self.players[seat].temp_furiten_tile = Some(tile.to_34());
                    self.players[seat].temp_furiten_reason = 1;
                    if self.players[seat].riichi {
                        self.players[seat].riichi_furiten = true;
                        if self.players[seat].riichi_furiten_tile.is_none() {
                            self.players[seat].riichi_furiten_tile = Some(tile.to_34());
                        }
                    }
                }
                chosen[seat] = Some(act);
            }
        }

        // Priority 1: Ron (ordered counter-clockwise from discarder)
        let mut ron_seats: Vec<usize> = Vec::new();
        for offset in 1..4 {
            let seat = (from + offset) % 4;
            if let Some(act) = &chosen[seat] {
                if act.action_type == ActionType::Ron {
                    ron_seats.push(seat);
                }
            }
        }

        if !ron_seats.is_empty() {
            if ron_seats.len() == 3 && self.rule.abortive_draws && !self.rule.head_bump {
                self.finish_abortive_draw("sanchaho");
                return;
            }
            if self.rule.head_bump {
                ron_seats.truncate(1);
            }
            let is_chankan = matches!(
                kind,
                ResponseKind::Kakan { .. } | ResponseKind::Ankan { .. }
            );
            self.resolve_rons(from, tile, &ron_seats, is_chankan);
            return;
        }

        // No Ron occurred! Update missed-win furiten for non-ronnable waiting hands (no-yaku or already furiten waits)
        for seat in 0..4 {
            if seat == from {
                continue;
            }
            if self.is_waiting_on(seat, tile.to_34()) {
                let p = &mut self.players[seat];
                if !p.temp_furiten {
                    let already_fur = p.riichi_furiten || (p.waits_mask & p.discarded_mask) != 0;
                    p.temp_furiten = true;
                    p.temp_furiten_tile = Some(tile.to_34());
                    p.temp_furiten_reason = if already_fur { 3 } else { 2 };
                }
                if p.riichi {
                    p.riichi_furiten = true;
                    if p.riichi_furiten_tile.is_none() {
                        p.riichi_furiten_tile = Some(tile.to_34());
                    }
                }
            }
        }

        // If this was Kakan/Ankan and nobody Chankan'd -> flip dora (if applicable) & draw Rinshan!
        if matches!(
            kind,
            ResponseKind::Kakan { .. } | ResponseKind::Ankan { .. }
        ) {
            self.finish_no_response(kind);
            return;
        }

        // Finalize pending Riichi declaration (stick paid now that nobody Ronned!)
        if let Some(r_seat) = self.pending_riichi_seat.take() {
            self.finalize_riichi_accepted(r_seat);
            if self.rule.abortive_draws && self.players.iter().all(|p| p.riichi) {
                self.finish_abortive_draw("suucha_riichi");
                return;
            }
        }

        // Flush any delayed kan dora from the preceding Rinshan discard
        self.flush_pending_kan_dora();

        // Check Four Kans abortive draw (Suukaikan): 4 kans across >= 2 distinct players
        if self.rule.abortive_draws && self.kan_owners.len() >= 4 {
            let first = self.kan_owners[0];
            if self.kan_owners.iter().any(|&o| o != first) {
                self.finish_abortive_draw("suukaikan");
                return;
            }
        }

        // Check Four Winds abortive draw (Suufon Renda)
        if self.rule.abortive_draws
            && !self.any_call_occurred
            && self.first_four_discards.len() == 4
            && self.first_four_discards[0].is_wind()
            && self
                .first_four_discards
                .iter()
                .all(|&w| w == self.first_four_discards[0])
        {
            self.finish_abortive_draw("suufon_renda");
            return;
        }

        // Priority 2: Pon / Daiminkan
        for offset in 1..4 {
            let seat = (from + offset) % 4;
            if let Some(act) = &chosen[seat] {
                if matches!(act.action_type, ActionType::Pon | ActionType::Daiminkan) {
                    self.execute_open_call(seat, from, tile, act.clone());
                    return;
                }
            }
        }

        // Priority 3: Chi (only shimocha)
        let shimo = (from + 1) % 4;
        if let Some(act) = &chosen[shimo] {
            if act.action_type == ActionType::Chi {
                self.execute_open_call(shimo, from, tile, act.clone());
                return;
            }
        }

        // Nobody called -> advance to next player's draw!
        self.draw_for(shimo, false);
    }

    fn finish_no_response(&mut self, kind: ResponseKind) {
        match kind {
            ResponseKind::Ankan { from, .. } => {
                if let Some(ind) = self.wall.reveal_new_dora() {
                    self.log_event(|| ev_dora(ind));
                }
                self.draw_for(from, true);
            }
            ResponseKind::Kakan { from, .. } => {
                if self.rule.kan_dora_immediately {
                    if let Some(ind) = self.wall.reveal_new_dora() {
                        self.log_event(|| ev_dora(ind));
                    }
                } else {
                    self.pending_kan_dora += 1;
                }
                self.draw_for(from, true);
            }
            ResponseKind::Discard { from, tile } => {
                // Missed-win furiten for no-yaku or already-furiten waits
                for seat in 0..4 {
                    if seat != from && self.is_waiting_on(seat, tile.to_34()) {
                        let p = &mut self.players[seat];
                        if !p.temp_furiten {
                            let already_fur =
                                p.riichi_furiten || (p.waits_mask & p.discarded_mask) != 0;
                            p.temp_furiten = true;
                            p.temp_furiten_tile = Some(tile.to_34());
                            p.temp_furiten_reason = if already_fur { 3 } else { 2 };
                        }
                        if p.riichi {
                            p.riichi_furiten = true;
                            if p.riichi_furiten_tile.is_none() {
                                p.riichi_furiten_tile = Some(tile.to_34());
                            }
                        }
                    }
                }
                if let Some(r_seat) = self.pending_riichi_seat.take() {
                    self.finalize_riichi_accepted(r_seat);
                    if self.rule.abortive_draws && self.players.iter().all(|p| p.riichi) {
                        self.finish_abortive_draw("suucha_riichi");
                        return;
                    }
                }
                self.flush_pending_kan_dora();
                if self.rule.abortive_draws && self.kan_owners.len() >= 4 {
                    let first = self.kan_owners[0];
                    if self.kan_owners.iter().any(|&o| o != first) {
                        self.finish_abortive_draw("suukaikan");
                        return;
                    }
                }
                if self.rule.abortive_draws
                    && !self.any_call_occurred
                    && self.first_four_discards.len() == 4
                    && self.first_four_discards[0].is_wind()
                    && self
                        .first_four_discards
                        .iter()
                        .all(|&w| w == self.first_four_discards[0])
                {
                    self.finish_abortive_draw("suufon_renda");
                    return;
                }
                self.draw_for((from + 1) % 4, false);
            }
        }
    }

    fn finalize_riichi_accepted(&mut self, seat: usize) {
        self.players[seat].score -= 1000;
        self.kyoku_riichi_spent[seat] += 1000;
        self.riichi_sticks += 1;
        self.players[seat].riichi = true;
        self.players[seat].ippatsu = self.rule.ippatsu;
        // Double riichi if declared on player's very first uninterrupted turn
        let is_double = !self.any_call_occurred && self.players[seat].discards.len() == 1;
        self.players[seat].double_riichi = is_double;
        self.log_event(|| ev_reach_accepted(seat as u8));
    }

    fn execute_open_call(&mut self, actor: usize, from: usize, tile: Tile136, act: Action) {
        if let Some(last) = self.players[from].discards.last_mut() {
            last.called = true;
        }
        for &c in &act.consume_tiles {
            self.players[actor].remove_tile(c);
        }
        let mut tiles = act.consume_tiles.clone();
        tiles.push(tile);
        tiles.sort_unstable();

        let meld_type = match act.action_type {
            ActionType::Chi => MeldType::Chi,
            ActionType::Pon => MeldType::Pon,
            ActionType::Daiminkan => MeldType::Daiminkan,
            _ => unreachable!(),
        };

        self.players[actor].melds.push(Meld {
            meld_type,
            tiles,
            called_tile: Some(tile),
            from_who: Some(from as u8),
            opened: true,
        });
        self.clear_all_ippatsu_and_first_turn();
        self.players[actor].clear_temp_furiten();

        self.log_event(|| {
            ev_call(
                meld_type.as_str(),
                actor as u8,
                Some(from as u8),
                tile,
                &act.consume_tiles,
            )
        });

        if meld_type == MeldType::Daiminkan {
            self.kan_owners.push(actor);
            if self.rule.kan_dora_immediately {
                if let Some(ind) = self.wall.reveal_new_dora() {
                    self.log_event(|| ev_dora(ind));
                }
            } else {
                self.pending_kan_dora += 1;
            }
            self.draw_for(actor, true);
            return;
        }

        // Set Kuikae restrictions for Chi / Pon
        self.players[actor].kuikae_forbidden.clear();
        let called34 = tile.to_34();
        self.players[actor].kuikae_forbidden.push(called34);
        if meld_type == MeldType::Chi {
            let mut c34 = [
                act.consume_tiles[0].to_34().raw(),
                act.consume_tiles[1].to_34().raw(),
            ];
            c34.sort_unstable();
            // Suji Kuikae: e.g. called 4m with 56m -> cannot discard 7m; called 4m with 23m -> cannot discard 1m
            if c34[1] == c34[0] + 1 {
                if called34.raw() + 1 == c34[0] && (c34[1] % 9) < 8 {
                    self.players[actor]
                        .kuikae_forbidden
                        .push(Tile34::from_raw_unchecked(c34[1] + 1));
                } else if c34[1] + 1 == called34.raw() && (c34[0] % 9) > 0 {
                    self.players[actor]
                        .kuikae_forbidden
                        .push(Tile34::from_raw_unchecked(c34[0] - 1));
                }
            }
        }

        self.current_player = actor;
        self.drawn_tile = None;
        self.is_rinshan_flag = false;
        self.phase = Phase::Turn { actor };
        self.recompute_legal_actions();
    }

    // ==================== WIN & DRAW RESOLUTION ====================

    fn build_win_conditions(&self, seat: usize, is_tsumo: bool, is_chankan: bool) -> WinConditions {
        let p = &self.players[seat];
        let oya = self.oya() as usize;
        let is_first =
            p.first_turn_uninterrupted && p.discards.is_empty() && !self.any_call_occurred;
        WinConditions {
            tsumo: is_tsumo,
            riichi: p.riichi && !p.double_riichi,
            double_riichi: p.double_riichi,
            ippatsu: p.ippatsu,
            haitei: is_tsumo && self.wall.live_remaining() == 0 && !self.is_rinshan_flag,
            houtei: !is_tsumo && self.wall.live_remaining() == 0 && !is_chankan,
            rinshan: is_tsumo && self.is_rinshan_flag,
            chankan: is_chankan,
            tenhou: is_tsumo && is_first && seat == oya,
            chiihou: is_tsumo && is_first && seat != oya,
            seat_wind: self.seat_wind(seat),
            round_wind: self.round_wind(),
            renhou: !is_tsumo && !is_chankan && is_first && seat != oya,
            tsubamegaeshi: !is_tsumo && !is_chankan && self.last_discard_is_riichi,
            kanburi: !is_tsumo && !is_chankan && self.last_discard_after_kan,
            paarenchan: seat == oya && self.dealer_win_streak >= 7,
        }
    }

    fn resolve_tsumo(&mut self, actor: usize, win_tile: Tile136) {
        let dora_inds = self.wall.dora_indicators();
        let ura_inds = if self.rule.uradora && self.players[actor].riichi {
            self.wall.ura_dora_indicators()
        } else {
            Vec::new()
        };
        let cond = self.build_win_conditions(actor, true, false);
        let score_res = evaluate_hand(
            &self.players[actor].hand,
            &self.players[actor].melds,
            win_tile,
            &dora_inds,
            &ura_inds,
            &cond,
            &self.rule,
        );

        let oya = self.oya() as usize;
        let is_oya = actor == oya;
        let honba_each = (self.honba as i32) * 100;
        let kyotaku_bonus = (self.riichi_sticks as i32) * 1000;

        let mut deltas = [0i32; 4];
        let mut gained = kyotaku_bonus;
        for seat in 0..4 {
            if seat == actor {
                continue;
            }
            let pay = if is_oya {
                score_res.tsumo_agari_ko + honba_each
            } else if seat == oya {
                score_res.tsumo_agari_oya + honba_each
            } else {
                score_res.tsumo_agari_ko + honba_each
            };
            deltas[seat] = -pay;
            gained += pay;
        }
        deltas[actor] = gained;

        for s in 0..4 {
            self.players[s].score += deltas[s];
        }

        self.log_event(|| ev_hora(actor as u8, actor as u8, deltas, &ura_inds));

        let mut hand_without_win = self.players[actor].hand.clone();
        if let Some(pos) = hand_without_win.iter().position(|&t| t == win_tile) {
            hand_without_win.remove(pos);
        }

        let detail = WinDetail {
            seat: actor as u8,
            is_oya,
            is_tsumo: true,
            from_seat: actor as u8,
            winning_tile: win_tile,
            hand: hand_without_win,
            melds: self.players[actor].melds.clone(),
            score: score_res,
            total_points: gained,
            dora_indicators: dora_inds,
            ura_dora_indicators: ura_inds,
            is_riichi: self.players[actor].riichi,
            round_wind: self.round_wind(),
            seat_wind: self.seat_wind(actor),
        };

        self.finish_round_with_wins(vec![detail], deltas, is_oya);
    }

    fn resolve_rons(
        &mut self,
        from: usize,
        win_tile: Tile136,
        ron_seats: &[usize],
        is_chankan: bool,
    ) {
        let dora_inds = self.wall.dora_indicators();
        let oya = self.oya() as usize;
        let mut total_deltas = [0i32; 4];
        let mut winners = Vec::new();
        let mut oya_won = false;

        for (idx, &actor) in ron_seats.iter().enumerate() {
            let ura_inds = if self.rule.uradora && self.players[actor].riichi {
                self.wall.ura_dora_indicators()
            } else {
                Vec::new()
            };
            let cond = self.build_win_conditions(actor, false, is_chankan);
            let score_res = evaluate_hand(
                &self.players[actor].hand,
                &self.players[actor].melds,
                win_tile,
                &dora_inds,
                &ura_inds,
                &cond,
                &self.rule,
            );

            // Closest counter-clockwise winner collects honba + kyotaku (standard Tenhou rule)
            let honba_bonus = if idx == 0 {
                (self.honba as i32) * 300
            } else {
                0
            };
            let kyotaku_bonus = if idx == 0 {
                (self.riichi_sticks as i32) * 1000
            } else {
                0
            };

            let pay = score_res.ron_agari + honba_bonus;
            let gained = pay + kyotaku_bonus;
            let mut ev_deltas = [0i32; 4];
            ev_deltas[from] = -pay;
            ev_deltas[actor] = gained;

            for s in 0..4 {
                total_deltas[s] += ev_deltas[s];
                self.players[s].score += ev_deltas[s];
            }

            self.log_event(|| ev_hora(actor as u8, from as u8, ev_deltas, &ura_inds));

            if actor == oya {
                oya_won = true;
            }
            winners.push(WinDetail {
                seat: actor as u8,
                is_oya: actor == oya,
                is_tsumo: false,
                from_seat: from as u8,
                winning_tile: win_tile,
                hand: self.players[actor].hand.clone(),
                melds: self.players[actor].melds.clone(),
                score: score_res,
                total_points: gained,
                dora_indicators: dora_inds.clone(),
                ura_dora_indicators: ura_inds,
                is_riichi: self.players[actor].riichi,
                round_wind: self.round_wind(),
                seat_wind: self.seat_wind(actor),
            });
        }

        self.finish_round_with_wins(winners, total_deltas, oya_won);
    }

    fn finish_round_with_wins(&mut self, winners: Vec<WinDetail>, deltas: [i32; 4], oya_won: bool) {
        let prev_honba = self.honba;
        let prev_rsticks = self.riichi_sticks;
        self.riichi_sticks = 0;
        if oya_won {
            self.dealer_win_streak += 1;
        } else {
            self.dealer_win_streak = 0;
        }

        self.record_round_result(
            "hora",
            "",
            prev_honba,
            prev_rsticks,
            deltas,
            winners,
            Vec::new(),
        );
        self.log_event(ev_end_kyoku);

        self.advance_after_round(oya_won, false);
    }

    fn finish_exhaustive_draw(&mut self) {
        let mut tenpai_seats = Vec::new();
        for seat in 0..4 {
            if self.players[seat].waits_mask != 0 {
                tenpai_seats.push(seat as u8);
            }
        }

        let mut deltas = [0i32; 4];
        match tenpai_seats.len() {
            1 => {
                for s in 0..4 {
                    deltas[s] = if tenpai_seats.contains(&(s as u8)) {
                        3000
                    } else {
                        -1000
                    };
                }
            }
            2 => {
                for s in 0..4 {
                    deltas[s] = if tenpai_seats.contains(&(s as u8)) {
                        1500
                    } else {
                        -1500
                    };
                }
            }
            3 => {
                for s in 0..4 {
                    deltas[s] = if tenpai_seats.contains(&(s as u8)) {
                        1000
                    } else {
                        -3000
                    };
                }
            }
            _ => {}
        }

        for s in 0..4 {
            self.players[s].score += deltas[s];
        }

        self.log_event(|| ev_ryukyoku(deltas, "exhaustive_draw"));
        let oya_tenpai = tenpai_seats.contains(&self.oya());
        self.dealer_win_streak = 0;

        self.record_round_result(
            "ryukyoku",
            "exhaustive_draw",
            self.honba,
            self.riichi_sticks,
            deltas,
            Vec::new(),
            tenpai_seats,
        );
        self.log_event(ev_end_kyoku);

        self.advance_after_round(oya_tenpai, true);
    }

    fn finish_abortive_draw(&mut self, reason: &str) {
        let deltas = [0i32; 4];
        self.dealer_win_streak = 0;
        self.log_event(|| ev_ryukyoku(deltas, reason));
        self.record_round_result(
            "ryukyoku",
            reason,
            self.honba,
            self.riichi_sticks,
            deltas,
            Vec::new(),
            Vec::new(),
        );
        self.log_event(ev_end_kyoku);

        // Abortive draws always increment honba and keep the same dealer (unless single-kyoku)
        self.advance_after_round(true, true);
    }

    #[allow(clippy::too_many_arguments)]
    fn record_round_result(
        &mut self,
        kind: &str,
        reason: &str,
        honba: u32,
        riichi_sticks: u32,
        deltas: [i32; 4],
        winners: Vec<WinDetail>,
        tenpai_seats: Vec<u8>,
    ) {
        if !self.record_log {
            return;
        }
        self.last_round_result = Some(RoundResult {
            kind: kind.to_string(),
            reason: reason.to_string(),
            round_wind: self.round_wind(),
            kyoku_idx: self.kyoku_idx(),
            oya: self.oya(),
            honba,
            riichi_sticks,
            start_scores: self.kyoku_start_scores,
            riichi_spent: self.kyoku_riichi_spent,
            deltas,
            scores_after: self.scores(),
            winners,
            tenpai_seats,
            all_hands: std::array::from_fn(|s| self.players[s].hand.clone()),
            all_melds: std::array::from_fn(|s| self.players[s].melds.clone()),
            wall_tiles: self.wall.raw_tiles().to_vec(),
            wall_hash: self.wall.commitment_hash().to_string(),
        });
    }

    fn advance_after_round(&mut self, dealer_stays: bool, is_draw: bool) {
        let scores = self.scores();
        let oya = self.oya() as usize;

        // 1. Tobi (bankruptcy)
        if self.rule.tobi && scores.iter().any(|&s| s < 0) {
            self.finalize_match();
            return;
        }

        // 2. Single-kyoku mode ends after 1 round
        if self.rule.num_rounds == 1 {
            self.finalize_match();
            return;
        }

        let in_final_or_west = (self.round_seq + 1) >= self.rule.num_rounds;
        let max_score = *scores.iter().max().unwrap_or(&0);
        let oya_is_top = self.ranks()[oya] == 1 && scores[oya] >= self.rule.return_score;

        // 3. Sudden death West round termination
        if self.round_seq >= self.rule.num_rounds && max_score >= self.rule.return_score {
            if !dealer_stays || (self.rule.agari_yame && oya_is_top) {
                self.finalize_match();
                return;
            }
        }

        // 4. All-Last Agari-yame / Tenpai-yame
        if in_final_or_west && dealer_stays && self.rule.agari_yame && oya_is_top {
            self.finalize_match();
            return;
        }

        if dealer_stays {
            self.honba += 1;
            self.start_kyoku();
            return;
        }

        // Dealer rotates!
        if in_final_or_west {
            let max_total_rounds = if self.rule.west_round {
                self.rule.num_rounds + 4
            } else {
                self.rule.num_rounds
            };
            if max_score >= self.rule.return_score || (self.round_seq + 1) >= max_total_rounds {
                self.finalize_match();
                return;
            }
        }

        self.round_seq += 1;
        self.honba = if is_draw { self.honba + 1 } else { 0 };
        self.start_kyoku();
    }

    fn finalize_match(&mut self) {
        // Award any leftover kyotaku riichi sticks to 1st place (Tenhou rule)
        if self.riichi_sticks > 0 {
            let ranks = self.ranks();
            if let Some(top_seat) = ranks.iter().position(|&r| r == 1) {
                self.players[top_seat].score += (self.riichi_sticks as i32) * 1000;
            }
            self.riichi_sticks = 0;
        }
        self.log_event(ev_end_game);
        self.phase = Phase::GameOver;
        self.cached_legal = Default::default();
    }

    // ==================== LEGAL ACTION GENERATION ====================

    fn recompute_legal_actions(&mut self) {
        self.cached_legal = Default::default();
        match self.phase.clone() {
            Phase::Turn { actor } => {
                self.cached_legal[actor] = self.compute_turn_legal(actor);
            }
            Phase::RiichiDiscard { actor } => {
                self.cached_legal[actor] = self.compute_riichi_discards(actor);
            }
            Phase::Response { kind } => {
                for seat in 0..4 {
                    self.cached_legal[seat] = self.compute_response_legal(seat, kind);
                }
            }
            Phase::GameOver => {}
        }
    }

    fn compute_turn_legal(&self, actor: usize) -> Vec<Action> {
        let p = &self.players[actor];
        let mut actions = Vec::with_capacity(18);
        let has_drawn = self.drawn_tile.is_some();

        // Compute 34-tile histogram and 14-tile shanten ONCE for the whole turn!
        let counts = tiles_to_counts34(&p.hand);
        let sh_14 = if has_drawn {
            calculate_shanten_with_melds(&counts, p.melds.len())
        } else {
            8
        };

        // 1. Tsumo: short-circuit via sh_14 == -1 (skips evaluate_hand on ~99.5% of draws!)
        if let Some(dt) = self.drawn_tile {
            if sh_14 == -1 {
                let cond = self.build_win_conditions(actor, true, false);
                if can_win_with_yaku(&p.hand, &p.melds, dt, &cond, &self.rule) {
                    actions.push(Action::tsumo(dt));
                }
            }
        }

        // 2. Kyuushu Kyuuhai (9+ distinct yaochuu tiles on uninterrupted first turn)
        if self.rule.abortive_draws
            && p.first_turn_uninterrupted
            && p.discards.is_empty()
            && !self.any_call_occurred
            && has_drawn
        {
            let distinct_yaochuu = Tile34::YAOCHUU
                .iter()
                .filter(|&&i| counts[i as usize] >= 1)
                .count();
            if distinct_yaochuu >= 9 {
                actions.push(Action::kyuushu());
            }
        }

        // 3. Riichi: short-circuit via sh_14 <= 0 (skips all 14 discard checks on ~90% of turns!)
        if !p.riichi
            && !p.is_open()
            && p.score >= 1000
            && self.wall.live_remaining() >= 4
            && has_drawn
            && sh_14 <= 0
            && has_any_riichi_discard(&counts, p.melds.len())
        {
            actions.push(Action::riichi());
        }

        // 4. Ankan & Kakan (require < 4 total kans and live_remaining > 0 and just drew)
        if has_drawn && self.kan_owners.len() < 4 && self.wall.live_remaining() > 0 {
            for t34_raw in 0..34u8 {
                if counts[t34_raw as usize] == 4 {
                    let t34 = Tile34::from_raw_unchecked(t34_raw);
                    if p.riichi && !self.can_ankan_in_riichi(actor, t34) {
                        continue;
                    }
                    let quad: Vec<Tile136> = p
                        .hand
                        .iter()
                        .copied()
                        .filter(|t| t.to_34() == t34)
                        .collect();
                    if quad.len() == 4 {
                        actions.push(Action::ankan(quad[0], [quad[0], quad[1], quad[2], quad[3]]));
                    }
                }
            }

            if !p.riichi {
                for m in &p.melds {
                    if m.meld_type == MeldType::Pon {
                        let pon_t34 = m.tiles[0].to_34();
                        if let Some(&fourth) = p.hand.iter().find(|t| t.to_34() == pon_t34) {
                            actions
                                .push(Action::kakan(fourth, [m.tiles[0], m.tiles[1], m.tiles[2]]));
                        }
                    }
                }
            }
        }

        // 5. Discards
        if p.riichi {
            if let Some(dt) = self.drawn_tile {
                actions.push(Action::discard(dt));
            }
        } else {
            let start_len = actions.len();
            for &t in &p.hand {
                if !p.kuikae_forbidden.contains(&t.to_34()) {
                    actions.push(Action::discard(t));
                }
            }
            if actions.len() == start_len {
                for &t in &p.hand {
                    actions.push(Action::discard(t));
                }
            }
        }

        actions
    }

    fn compute_riichi_discards(&self, actor: usize) -> Vec<Action> {
        let p = &self.players[actor];
        let mut counts = tiles_to_counts34(&p.hand);
        let mut ok_mask = 0u64;
        for t in 0..34u8 {
            if counts[t as usize] == 0 {
                continue;
            }
            counts[t as usize] -= 1;
            if tenpai_waits_mask(&counts, p.melds.len()) != 0 {
                ok_mask |= 1u64 << t;
            }
            counts[t as usize] += 1;
        }
        p.hand
            .iter()
            .copied()
            .filter(|t| (ok_mask & (1u64 << t.to_34().raw())) != 0)
            .map(Action::discard)
            .collect()
    }

    /// Strict Riichi Ankan check: must be the drawn tile, wait set must not change,
    /// and the tile cannot participate in a sequence or pair in any winning decomposition.
    fn can_ankan_in_riichi(&self, actor: usize, ankan_t34: Tile34) -> bool {
        let p = &self.players[actor];
        let Some(dt) = self.drawn_tile else {
            return false;
        };
        if dt.to_34() != ankan_t34 {
            return false;
        }

        let mut before = tiles_to_counts34(&p.hand);
        before[ankan_t34.index()] -= 1; // 13-tile hand before draw
        let waits_before = tenpai_waits(&before, p.melds.len());
        if waits_before.is_empty() {
            return false;
        }

        // After Ankan: remove all 4 copies, open_melds + 1
        let mut after = tiles_to_counts34(&p.hand);
        after[ankan_t34.index()] = 0;
        let waits_after = tenpai_waits(&after, p.melds.len() + 1);
        if waits_before != waits_after {
            return false;
        }

        // Ensure ankan_t34 is never used in a pair or Shuntsu for any wait (no okuri-kan)
        for &w in &waits_before {
            let mut c14 = before;
            c14[w.index()] += 1;
            let decomps = decompose_winning_hand(&c14, w, &p.melds);
            for d in decomps {
                match d {
                    HandDecomp::Standard(sd) => {
                        if sd.pair == ankan_t34 {
                            return false;
                        }
                        if sd.groups.iter().any(|g| {
                            matches!(g.kind, GroupKind::Shuntsu(_))
                                && g.kind.contains_tile(ankan_t34)
                        }) {
                            return false;
                        }
                    }
                    _ => return false,
                }
            }
        }
        true
    }

    #[inline]
    fn is_waiting_on(&self, seat: usize, target: Tile34) -> bool {
        (self.players[seat].waits_mask & (1u64 << target.raw())) != 0
    }

    #[inline]
    fn is_furiten(&self, seat: usize) -> bool {
        let p = &self.players[seat];
        p.temp_furiten || p.riichi_furiten || (p.waits_mask & p.discarded_mask) != 0
    }

    fn base_win_conditions(&self, seat: usize, is_tsumo: bool) -> WinConditions {
        let p = &self.players[seat];
        WinConditions {
            tsumo: is_tsumo,
            riichi: p.riichi && !p.double_riichi,
            double_riichi: p.double_riichi,
            ippatsu: p.ippatsu,
            haitei: false,
            houtei: false,
            rinshan: false,
            chankan: false,
            tenhou: false,
            chiihou: false,
            seat_wind: self.seat_wind(seat),
            round_wind: self.round_wind(),
            ..Default::default()
        }
    }

    /// Detailed furiten & yaku readiness report for UI display (Tenhou-style furiten + no-yaku alerts).
    pub fn furiten_yaku_status(&self, seat: usize) -> FuritenYakuStatus {
        let empty = FuritenYakuStatus {
            is_tenpai: false,
            is_furiten: false,
            discard_furiten: false,
            discard_furiten_tiles: Vec::new(),
            temp_furiten: false,
            temp_furiten_tile: None,
            temp_furiten_reason: String::new(),
            riichi_furiten: false,
            riichi_furiten_tile: None,
            yaku_status: "none".to_string(),
            no_yaku_wait_tiles: Vec::new(),
            wait_details: Vec::new(),
        };
        if seat >= 4 {
            return empty;
        }
        let p = &self.players[seat];
        // Active tenpai state when holding 3k+1 tiles, or when in Riichi (holding drawn tile before auto-tsumogiri)
        let evaluate_current = p.hand.len() % 3 == 1 || p.riichi;
        if !evaluate_current || p.waits_mask == 0 {
            return empty;
        }

        let mut hand13 = p.hand.clone();
        if hand13.len() % 3 == 2 {
            if let Some(dt) = self.drawn_tile {
                if let Some(pos) = hand13.iter().position(|&t| t == dt) {
                    hand13.remove(pos);
                }
            } else {
                hand13.pop();
            }
        }

        let ron_cond = self.base_win_conditions(seat, false);
        let tsumo_cond = self.base_win_conditions(seat, true);
        let mut wait_details = Vec::new();
        let mut discard_furiten_tiles = Vec::new();
        let mut no_yaku_wait_tiles = Vec::new();
        let mut ron_ok_count = 0usize;

        for raw in 0u8..34 {
            if (p.waits_mask & (1u64 << raw)) == 0 {
                continue;
            }
            let t34 = Tile34::from_raw_unchecked(raw);
            let rep = Tile136::from_raw_unchecked(raw * 4 + 1); // non-red representative
            let ron_ok = can_win_with_yaku(&hand13, &p.melds, rep, &ron_cond, &self.rule);
            let tsumo_ok = can_win_with_yaku(&hand13, &p.melds, rep, &tsumo_cond, &self.rule);
            let in_disc = (p.discarded_mask & (1u64 << raw)) != 0;
            let label = t34.to_string();
            if in_disc {
                discard_furiten_tiles.push(label.clone());
            }
            if ron_ok {
                ron_ok_count += 1;
            } else {
                no_yaku_wait_tiles.push(label.clone());
            }
            wait_details.push(WaitYakuDetail {
                tile: label,
                ron_has_yaku: ron_ok,
                tsumo_has_yaku: tsumo_ok,
                in_discards: in_disc,
            });
        }

        let discard_furiten = !discard_furiten_tiles.is_empty();
        let temp_furiten = p.temp_furiten;
        let riichi_furiten = p.riichi_furiten;
        let is_furiten = discard_furiten || temp_furiten || riichi_furiten;

        let temp_reason = match p.temp_furiten_reason {
            1 => "passed_ron",
            2 => "no_yaku",
            3 => "already_furiten",
            _ => "",
        }
        .to_string();

        let yaku_status = if wait_details.is_empty() {
            "none"
        } else if ron_ok_count == wait_details.len() {
            "ok"
        } else if ron_ok_count > 0 {
            "katagari"
        } else if p.is_open() {
            "no_yaku_open"
        } else {
            "no_yaku_closed"
        }
        .to_string();

        FuritenYakuStatus {
            is_tenpai: true,
            is_furiten,
            discard_furiten,
            discard_furiten_tiles,
            temp_furiten,
            temp_furiten_tile: p.temp_furiten_tile.map(|t| t.to_string()),
            temp_furiten_reason: temp_reason,
            riichi_furiten,
            riichi_furiten_tile: p.riichi_furiten_tile.map(|t| t.to_string()),
            yaku_status,
            no_yaku_wait_tiles,
            wait_details,
        }
    }

    /// Preview furiten & no-yaku warnings for each legal discard on `seat`'s 3k+2 turn.
    pub fn discard_tenpai_warnings(&self, seat: usize) -> BTreeMap<String, DiscardTenpaiWarning> {
        let mut out = BTreeMap::new();
        if seat >= 4 {
            return out;
        }
        let p = &self.players[seat];
        if p.hand.len() % 3 != 2 || p.riichi {
            return out;
        }
        let ron_cond = self.base_win_conditions(seat, false);
        let mut seen_keys = std::collections::HashSet::new();
        for act in &self.cached_legal[seat] {
            if act.action_type != ActionType::Discard {
                continue;
            }
            let Some(dt) = act.tile else { continue };
            let key = dt.to_string();
            if !seen_keys.insert(key.clone()) {
                continue;
            }
            let mut hand13 = p.hand.clone();
            if let Some(pos) = hand13.iter().position(|&t| t == dt) {
                hand13.remove(pos);
            } else {
                continue;
            }
            let counts13 = tiles_to_counts34(&hand13);
            let wmask = tenpai_waits_mask(&counts13, p.melds.len());
            if wmask == 0 {
                continue;
            }
            let new_disc_mask = p.discarded_mask | (1u64 << dt.to_34().raw());
            let mut furiten_tiles = Vec::new();
            let mut no_yaku_tiles = Vec::new();
            let mut ron_ok_count = 0usize;
            let mut total_waits = 0usize;

            for raw in 0u8..34 {
                if (wmask & (1u64 << raw)) == 0 {
                    continue;
                }
                total_waits += 1;
                let t34 = Tile34::from_raw_unchecked(raw);
                let rep = Tile136::from_raw_unchecked(raw * 4 + 1);
                if (new_disc_mask & (1u64 << raw)) != 0 {
                    furiten_tiles.push(t34.to_string());
                }
                if can_win_with_yaku(&hand13, &p.melds, rep, &ron_cond, &self.rule) {
                    ron_ok_count += 1;
                } else {
                    no_yaku_tiles.push(t34.to_string());
                }
            }
            let would_be_furiten = !furiten_tiles.is_empty() || p.riichi_furiten;
            let yaku_status = if ron_ok_count == total_waits {
                "ok"
            } else if ron_ok_count > 0 {
                "katagari"
            } else if p.is_open() {
                "no_yaku_open"
            } else {
                "no_yaku_closed"
            }
            .to_string();

            out.insert(
                key,
                DiscardTenpaiWarning {
                    would_be_furiten,
                    furiten_tiles,
                    yaku_status,
                    no_yaku_tiles,
                },
            );
        }
        out
    }

    fn compute_response_legal(&self, seat: usize, kind: ResponseKind) -> Vec<Action> {
        let (from, tile) = match kind {
            ResponseKind::Discard { from, tile }
            | ResponseKind::Kakan { from, tile }
            | ResponseKind::Ankan { from, tile } => (from, tile),
        };
        if seat == from {
            return Vec::new();
        }

        let p = &self.players[seat];
        let mut actions = Vec::new();

        // 1. Ron (O(1) waits_mask + furiten short-circuit skips ~99.7% of all discards!)
        let is_chankan = matches!(
            kind,
            ResponseKind::Kakan { .. } | ResponseKind::Ankan { .. }
        );
        if self.is_waiting_on(seat, tile.to_34()) && !self.is_furiten(seat) {
            let cond = self.build_win_conditions(seat, false, is_chankan);
            if matches!(kind, ResponseKind::Ankan { .. }) {
                let mut c14 = tiles_to_counts34(&p.hand);
                c14[tile.to_34().index()] += 1;
                let is_kokushi = p.melds.is_empty()
                    && decompose_winning_hand(&c14, tile.to_34(), &[])
                        .iter()
                        .any(|d| matches!(d, HandDecomp::Kokushi { .. }));
                if is_kokushi {
                    actions.push(Action::ron(tile));
                }
            } else if can_win_with_yaku(&p.hand, &p.melds, tile, &cond, &self.rule) {
                actions.push(Action::ron(tile));
            }
        }

        // Kakan/Ankan responses only allow Ron + Pass
        if matches!(
            kind,
            ResponseKind::Kakan { .. } | ResponseKind::Ankan { .. }
        ) {
            if !actions.is_empty() {
                actions.push(Action::pass());
            }
            return actions;
        }

        // Open calls (Pon / Daiminkan / Chi) forbidden if in Riichi or last live tile already gone
        if !p.riichi && self.wall.live_remaining() > 0 {
            let t34 = tile.to_34();
            let matching: Vec<Tile136> = p
                .hand
                .iter()
                .copied()
                .filter(|t| t.to_34() == t34)
                .collect();

            // 2. Pon (deduplicate red-5 vs non-red-5 combos cleanly)
            if matching.len() >= 2 {
                let mut combos: Vec<[Tile136; 2]> = Vec::new();
                // Always include plain-first and aka-included variants if distinct
                let aka_opt = matching.iter().copied().find(|t| t.is_aka());
                let normals: Vec<Tile136> =
                    matching.iter().copied().filter(|t| !t.is_aka()).collect();
                if let Some(aka) = aka_opt {
                    if let Some(&n0) = normals.first() {
                        combos.push([aka, n0]);
                    }
                }
                if normals.len() >= 2 {
                    combos.push([normals[0], normals[1]]);
                }
                for c in combos {
                    actions.push(Action::pon(tile, c));
                }
            }

            // 3. Daiminkan
            if matching.len() == 3 && self.kan_owners.len() < 4 {
                actions.push(Action::daiminkan(
                    tile,
                    [matching[0], matching[1], matching[2]],
                ));
            }

            // 4. Chi (only shimocha & suited tile)
            let is_shimo = seat == (from + 1) % 4;
            if is_shimo && !t34.is_honor() {
                let num = t34.number().unwrap();
                let base = t34.raw();
                let patterns: &[(i8, i8)] = &[(-2, -1), (-1, 1), (1, 2)];
                for &(d1, d2) in patterns {
                    let n1 = num as i8 + d1;
                    let n2 = num as i8 + d2;
                    if !(1..=9).contains(&n1) || !(1..=9).contains(&n2) {
                        continue;
                    }
                    let t1 = Tile34::from_raw_unchecked((base as i8 + d1) as u8);
                    let t2 = Tile34::from_raw_unchecked((base as i8 + d2) as u8);
                    let cands1 = unique_aka_variants(&p.hand, t1);
                    let cands2 = unique_aka_variants(&p.hand, t2);
                    for &a1 in &cands1 {
                        for &a2 in &cands2 {
                            // Ensure at least one legal discard remains after Kuikae
                            let mut rem_count = 0;
                            for &h in &p.hand {
                                if h == a1 || h == a2 {
                                    continue;
                                }
                                let h34 = h.to_34();
                                let forbidden_suji = if d1 == -2 && d2 == -1 && num >= 4 {
                                    Some(Tile34::from_raw_unchecked(base - 3))
                                } else if d1 == 1 && d2 == 2 && num <= 6 {
                                    Some(Tile34::from_raw_unchecked(base + 3))
                                } else {
                                    None
                                };
                                if h34 != t34 && Some(h34) != forbidden_suji {
                                    rem_count += 1;
                                }
                            }
                            if rem_count > 0 {
                                actions.push(Action::chi(tile, [a1, a2]));
                            }
                        }
                    }
                }
            }
        }

        if !actions.is_empty() {
            actions.push(Action::pass());
        }
        actions
    }

    pub fn build_observations(&self) -> BTreeMap<usize, Observation> {
        let mut map = BTreeMap::new();
        if self.done() {
            return map;
        }

        let active_seats: Vec<usize> = (0..4)
            .filter(|&s| !self.cached_legal[s].is_empty())
            .collect();
        if active_seats.is_empty() {
            return map;
        }

        let melds: [Vec<Meld>; 4] = std::array::from_fn(|s| self.players[s].melds.clone());
        let discards: [Vec<Tile136>; 4] =
            std::array::from_fn(|s| self.players[s].discards.iter().map(|d| d.tile).collect());
        let tsumogiri_flags: [Vec<bool>; 4] = std::array::from_fn(|s| {
            self.players[s]
                .discards
                .iter()
                .map(|d| d.tsumogiri)
                .collect()
        });
        let riichi_declared: [bool; 4] = std::array::from_fn(|s| self.players[s].riichi);
        let dora_indicators = self.wall.dora_indicators();
        let scores = self.scores();
        let target_seat = match self.phase {
            Phase::Response {
                kind:
                    ResponseKind::Discard { from, .. }
                    | ResponseKind::Kakan { from, .. }
                    | ResponseKind::Ankan { from, .. },
            } => Some(from as u8),
            _ => None,
        };

        if active_seats.len() == 1 {
            let seat = active_seats[0];
            map.insert(
                seat,
                Observation {
                    player_id: seat as u8,
                    legal_actions: self.cached_legal[seat].clone(),
                    hand: self.players[seat].hand.clone(),
                    drawn_tile: if seat == self.current_player {
                        self.drawn_tile
                    } else {
                        None
                    },
                    melds,
                    discards,
                    tsumogiri_flags,
                    riichi_declared,
                    dora_indicators,
                    scores,
                    round_wind: self.round_wind(),
                    kyoku_idx: self.kyoku_idx(),
                    oya: self.oya(),
                    honba: self.honba,
                    riichi_sticks: self.riichi_sticks,
                    remaining_tiles: self.wall.live_remaining(),
                    target_seat,
                },
            );
            return map;
        }

        for seat in active_seats {
            map.insert(
                seat,
                Observation {
                    player_id: seat as u8,
                    legal_actions: self.cached_legal[seat].clone(),
                    hand: self.players[seat].hand.clone(),
                    drawn_tile: if seat == self.current_player {
                        self.drawn_tile
                    } else {
                        None
                    },
                    melds: melds.clone(),
                    discards: discards.clone(),
                    tsumogiri_flags: tsumogiri_flags.clone(),
                    riichi_declared,
                    dora_indicators: dora_indicators.clone(),
                    scores,
                    round_wind: self.round_wind(),
                    kyoku_idx: self.kyoku_idx(),
                    oya: self.oya(),
                    honba: self.honba,
                    riichi_sticks: self.riichi_sticks,
                    remaining_tiles: self.wall.live_remaining(),
                    target_seat,
                },
            );
        }
        map
    }
}

/// Fast zero-allocation check whether any single discard from a 3k+2 hand leaves tenpai.
#[inline]
fn has_any_riichi_discard(counts: &[u8; 34], open_melds: usize) -> bool {
    let mut c = *counts;
    for t in 0..34 {
        if c[t] == 0 {
            continue;
        }
        c[t] -= 1;
        let ok = tenpai_waits_mask(&c, open_melds) != 0;
        c[t] += 1;
        if ok {
            return true;
        }
    }
    false
}

/// Return at most 2 representative physical tiles for `t34` in `hand`: [aka (if any), one non-aka (if any)].
fn unique_aka_variants(hand: &[Tile136], t34: Tile34) -> Vec<Tile136> {
    let mut out = Vec::with_capacity(2);
    let mut seen_aka = false;
    let mut seen_normal = false;
    for &t in hand {
        if t.to_34() != t34 {
            continue;
        }
        if t.is_aka() && !seen_aka {
            out.push(t);
            seen_aka = true;
        } else if !t.is_aka() && !seen_normal {
            out.push(t);
            seen_normal = true;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_full_hanchan_random_play_zero_panics_and_score_conservation() {
        for seed_i in 0..20 {
            let mut env = GameEngine::new(
                RuleConfig::tenhou("4p-red-half"),
                format!("stress-seed-{seed_i}"),
                true,
            );
            let mut obs = env.reset();
            let mut steps = 0usize;
            while !env.done() {
                let mut acts = BTreeMap::new();
                for (&seat, o) in &obs {
                    // Always win or riichi if available, else discard drawn tile or pass
                    let pick = o
                        .legal_actions
                        .iter()
                        .find(|a| matches!(a.action_type, ActionType::Tsumo | ActionType::Ron))
                        .or_else(|| {
                            o.legal_actions
                                .iter()
                                .find(|a| a.action_type == ActionType::Riichi)
                        })
                        .or_else(|| {
                            o.legal_actions
                                .iter()
                                .find(|a| a.action_type == ActionType::Pass)
                        })
                        .or_else(|| {
                            o.drawn_tile.and_then(|dt| {
                                o.legal_actions.iter().find(|a| {
                                    a.action_type == ActionType::Discard && a.tile == Some(dt)
                                })
                            })
                        })
                        .unwrap_or(&o.legal_actions[0]);
                    acts.insert(seat, pick.clone());
                }
                obs = env.step(&acts);
                steps += 1;
                assert!(steps < 5000, "game did not terminate within 5000 steps");
            }
            // Score conservation: total score across 4 seats MUST equal 100,000!
            let total: i32 = env.scores().iter().sum();
            assert_eq!(total, 100_000, "score conservation broken on seed {seed_i}");
            assert!(env.last_round_result.is_some());
        }
    }

    #[test]
    fn test_random_first_dealer_varies_across_seeds() {
        let dealers: Vec<u8> = (0..32)
            .map(|i| {
                GameEngine::new(RuleConfig::tenhou("4p-red-east"), format!("seat-{i}"), true)
                    .first_dealer
            })
            .collect();
        for seat in 0..4u8 {
            assert!(dealers.contains(&seat), "dealer {seat} never rolled");
        }
    }

    #[test]
    fn test_furiten_and_no_yaku_status_reporting() {
        let mut env = GameEngine::new(
            RuleConfig::tenhou("4p-red-east"),
            "fur-test".to_string(),
            false,
        );
        env.reset();

        // Seat 1: open katagari (片听无役) — 23m 456p 456s 77s + open 234s waiting on 1m(no yaku) / 4m(Tanyao!)
        env.players[1].hand = vec![
            Tile136::from_raw_unchecked(1 * 4 + 1), // 2m
            Tile136::from_raw_unchecked(2 * 4 + 1), // 3m
            Tile136::from_raw_unchecked(12 * 4 + 1), // 4p
            Tile136::from_raw_unchecked(13 * 4 + 1), // 5p
            Tile136::from_raw_unchecked(14 * 4 + 1), // 6p
            Tile136::from_raw_unchecked(21 * 4 + 1), // 4s
            Tile136::from_raw_unchecked(22 * 4 + 1), // 5s
            Tile136::from_raw_unchecked(23 * 4 + 1), // 6s
            Tile136::from_raw_unchecked(24 * 4 + 1), // 7s
            Tile136::from_raw_unchecked(24 * 4 + 2), // 7s
        ];
        env.players[1].melds = vec![Meld {
            meld_type: MeldType::Chi,
            tiles: vec![
                Tile136::from_raw_unchecked(19 * 4 + 1), // 2s
                Tile136::from_raw_unchecked(20 * 4 + 1), // 3s
                Tile136::from_raw_unchecked(21 * 4 + 2), // 4s
            ],
            called_tile: Some(Tile136::from_raw_unchecked(19 * 4 + 1)),
            from_who: Some(0),
            opened: true,
        }];
        env.players[1].discarded_mask = 0;
        env.players[1].refresh_waits();

        let st = env.furiten_yaku_status(1);
        assert!(st.is_tenpai);
        assert!(!st.is_furiten);
        assert_eq!(st.yaku_status, "katagari");
        assert_eq!(st.no_yaku_wait_tiles, vec!["1m".to_string()]);

        // Simulate discard furiten on 4m
        env.players[1].discarded_mask |= 1u64 << 3; // 4m
        let st2 = env.furiten_yaku_status(1);
        assert!(st2.is_furiten && st2.discard_furiten);
        assert_eq!(st2.discard_furiten_tiles, vec!["4m".to_string()]);

        // Simulate open no-yaku hand (123m 456p 789s 11z + open 234p waiting on 1z — Wait: seat 1 is South, 1z is East (round wind!), use 3z West instead!)
        env.players[1].hand = vec![
            Tile136::from_raw_unchecked(0 * 4 + 1),  // 1m
            Tile136::from_raw_unchecked(1 * 4 + 1),  // 2m
            Tile136::from_raw_unchecked(2 * 4 + 1),  // 3m
            Tile136::from_raw_unchecked(12 * 4 + 1), // 4p
            Tile136::from_raw_unchecked(13 * 4 + 1), // 5p
            Tile136::from_raw_unchecked(14 * 4 + 1), // 6p
            Tile136::from_raw_unchecked(24 * 4 + 1), // 7s
            Tile136::from_raw_unchecked(25 * 4 + 1), // 8s
            Tile136::from_raw_unchecked(26 * 4 + 1), // 9s
            Tile136::from_raw_unchecked(29 * 4 + 1), // W (3z) tanki
        ];
        env.players[1].discarded_mask = 0;
        env.players[1].refresh_waits();
        let st3 = env.furiten_yaku_status(1);
        assert!(st3.is_tenpai);
        assert_eq!(st3.yaku_status, "no_yaku_open");
        assert_eq!(st3.no_yaku_wait_tiles, vec!["W".to_string()]);

        // Simulate temp furiten from no_yaku
        env.players[1].temp_furiten = true;
        env.players[1].temp_furiten_tile = Some(Tile34::from_raw_unchecked(29));
        env.players[1].temp_furiten_reason = 2;
        let st4 = env.furiten_yaku_status(1);
        assert!(st4.is_furiten && st4.temp_furiten);
        assert_eq!(st4.temp_furiten_reason, "no_yaku");
        assert_eq!(st4.temp_furiten_tile.as_deref(), Some("W"));
    }
}
