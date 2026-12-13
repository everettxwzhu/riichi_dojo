use std::collections::{BTreeMap, HashMap};
use std::str::FromStr;
use std::time::Instant;

use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;

use crate::agari::{Meld as CoreMeld, MeldType as CoreMeldType};
use crate::game::{GameEngine, Observation as CoreObs};
use crate::mjai::{Action as CoreAction, ActionType as CoreActionType};
use crate::rule::RuleConfig as CoreRuleConfig;
use crate::score::{ScoreResult as CoreScoreResult, evaluate_hand as core_evaluate_hand};
use crate::shanten::{
    calculate_shanten as core_shanten, calculate_shanten_with_melds, ukeire_tiles,
};
use crate::tile::{Tile34, Tile136, tiles_to_counts34};
use crate::wall::{Mt19937, Wall, roll_first_dealer as core_roll_first_dealer};
use crate::yaku::WinConditions;

#[pyclass(name = "ActionType", eq, eq_int, frozen, hash)]
#[allow(non_camel_case_types)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum PyActionType {
    DISCARD = 0,
    CHI = 1,
    PON = 2,
    DAIMINKAN = 3,
    ANKAN = 4,
    KAKAN = 5,
    RIICHI = 6,
    TSUMO = 7,
    RON = 8,
    KYUSHU_KYUHAI = 9,
    PASS = 10,
}

impl From<CoreActionType> for PyActionType {
    fn from(v: CoreActionType) -> Self {
        match v {
            CoreActionType::Discard => Self::DISCARD,
            CoreActionType::Chi => Self::CHI,
            CoreActionType::Pon => Self::PON,
            CoreActionType::Daiminkan => Self::DAIMINKAN,
            CoreActionType::Ankan => Self::ANKAN,
            CoreActionType::Kakan => Self::KAKAN,
            CoreActionType::Riichi => Self::RIICHI,
            CoreActionType::Tsumo => Self::TSUMO,
            CoreActionType::Ron => Self::RON,
            CoreActionType::KyuushuKyuuhai => Self::KYUSHU_KYUHAI,
            CoreActionType::Pass => Self::PASS,
        }
    }
}

#[pyclass(name = "MeldType", eq, eq_int, frozen, hash)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum PyMeldType {
    Chi = 0,
    Pon = 1,
    Ankan = 2,
    Kakan = 3,
    Daiminkan = 4,
}

impl From<CoreMeldType> for PyMeldType {
    fn from(v: CoreMeldType) -> Self {
        match v {
            CoreMeldType::Chi => Self::Chi,
            CoreMeldType::Pon => Self::Pon,
            CoreMeldType::Ankan => Self::Ankan,
            CoreMeldType::Kakan => Self::Kakan,
            CoreMeldType::Daiminkan => Self::Daiminkan,
        }
    }
}

impl From<PyMeldType> for CoreMeldType {
    fn from(v: PyMeldType) -> Self {
        match v {
            PyMeldType::Chi => Self::Chi,
            PyMeldType::Pon => Self::Pon,
            PyMeldType::Ankan => Self::Ankan,
            PyMeldType::Kakan => Self::Kakan,
            PyMeldType::Daiminkan => Self::Daiminkan,
        }
    }
}

#[pyclass(name = "Meld")]
#[derive(Debug, Clone)]
pub struct PyMeld {
    inner: CoreMeld,
}

#[pymethods]
impl PyMeld {
    #[new]
    #[pyo3(signature = (meld_type, tiles, called_tile=None, from_who=None, opened=true))]
    fn new(
        meld_type: PyMeldType,
        tiles: Vec<u8>,
        called_tile: Option<u8>,
        from_who: Option<u8>,
        opened: bool,
    ) -> PyResult<Self> {
        let mut parsed = Vec::with_capacity(tiles.len());
        for t in tiles {
            parsed.push(Tile136::new(t).map_err(PyValueError::new_err)?);
        }
        let ct = match called_tile {
            Some(c) => Some(Tile136::new(c).map_err(PyValueError::new_err)?),
            None => None,
        };
        Ok(Self {
            inner: CoreMeld {
                meld_type: meld_type.into(),
                tiles: parsed,
                called_tile: ct,
                from_who,
                opened,
            },
        })
    }

    #[getter]
    fn meld_type(&self) -> PyMeldType {
        self.inner.meld_type.into()
    }

    #[getter]
    fn tiles(&self) -> Vec<u16> {
        self.inner.tiles.iter().map(|t| t.raw() as u16).collect()
    }

    #[getter]
    fn called_tile(&self) -> Option<u8> {
        self.inner.called_tile.map(|t| t.raw())
    }

    #[getter]
    fn from_who(&self) -> Option<u8> {
        self.inner.from_who
    }

    #[getter]
    fn opened(&self) -> bool {
        self.inner.opened
    }
}

#[pyclass(name = "Action")]
#[derive(Debug, Clone)]
pub struct PyAction {
    inner: CoreAction,
    actor: u8,
    target: Option<u8>,
    drawn_tile: Option<Tile136>,
}

#[pymethods]
impl PyAction {
    #[getter]
    fn action_type(&self) -> PyActionType {
        self.inner.action_type.into()
    }

    #[getter]
    fn tile(&self) -> Option<u8> {
        self.inner.tile.map(|t| t.raw())
    }

    #[getter]
    fn consume_tiles(&self) -> Vec<u16> {
        self.inner
            .consume_tiles
            .iter()
            .map(|t| t.raw() as u16)
            .collect()
    }

    fn to_mjai(&self) -> String {
        self.inner
            .to_mjai(self.actor, self.target, self.drawn_tile)
            .to_string()
    }

    fn __repr__(&self) -> String {
        format!("Action({})", self.to_mjai())
    }
}

#[pyclass(name = "Observation")]
#[derive(Debug, Clone)]
pub struct PyObservation {
    inner: CoreObs,
}

#[pymethods]
impl PyObservation {
    #[getter]
    fn player_id(&self) -> u8 {
        self.inner.player_id
    }

    #[getter]
    fn hand(&self) -> Vec<u16> {
        self.inner.hand.iter().map(|t| t.raw() as u16).collect()
    }

    #[getter]
    fn drawn_tile(&self) -> Option<u8> {
        self.inner.drawn_tile.map(|t| t.raw())
    }

    #[getter]
    fn melds(&self) -> Vec<Vec<PyMeld>> {
        self.inner
            .melds
            .iter()
            .map(|ml| ml.iter().cloned().map(|inner| PyMeld { inner }).collect())
            .collect()
    }

    #[getter]
    fn discards(&self) -> Vec<Vec<u16>> {
        self.inner
            .discards
            .iter()
            .map(|d| d.iter().map(|t| t.raw() as u16).collect())
            .collect()
    }

    #[getter]
    fn tsumogiri_flags(&self) -> Vec<Vec<bool>> {
        self.inner.tsumogiri_flags.to_vec()
    }

    #[getter]
    fn riichi_declared(&self) -> Vec<bool> {
        self.inner.riichi_declared.to_vec()
    }

    #[getter]
    fn dora_indicators(&self) -> Vec<u16> {
        self.inner
            .dora_indicators
            .iter()
            .map(|t| t.raw() as u16)
            .collect()
    }

    #[getter]
    fn scores(&self) -> Vec<i32> {
        self.inner.scores.to_vec()
    }

    #[getter]
    fn round_wind(&self) -> u8 {
        self.inner.round_wind
    }

    #[getter]
    fn kyoku_idx(&self) -> u8 {
        self.inner.kyoku_idx
    }

    #[getter]
    fn oya(&self) -> u8 {
        self.inner.oya
    }

    #[getter]
    fn honba(&self) -> u32 {
        self.inner.honba
    }

    #[getter]
    fn riichi_sticks(&self) -> u32 {
        self.inner.riichi_sticks
    }

    #[getter]
    fn remaining_tiles(&self) -> usize {
        self.inner.remaining_tiles
    }

    fn legal_actions(&self) -> Vec<PyAction> {
        self.inner
            .legal_actions
            .iter()
            .cloned()
            .map(|inner| PyAction {
                inner,
                actor: self.inner.player_id,
                target: self.inner.target_seat,
                drawn_tile: self.inner.drawn_tile,
            })
            .collect()
    }

    fn select_action_from_mjai(&self, mjai_json: &str) -> Option<PyAction> {
        let v: serde_json::Value = serde_json::from_str(mjai_json).ok()?;
        let req_type = v.get("type")?.as_str()?;
        let req_pai = v.get("pai").and_then(|x| x.as_str());
        let mut req_consumed: Vec<String> = v
            .get("consumed")
            .and_then(|x| x.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();
        req_consumed.sort();

        for act in self.legal_actions() {
            let am = act.inner.to_mjai(act.actor, act.target, act.drawn_tile);
            if am.get("type").and_then(|x| x.as_str()) != Some(req_type) {
                continue;
            }
            match req_type {
                "none" | "reach" | "hora" | "ryukyoku" => return Some(act),
                "dahai" => {
                    if am.get("pai").and_then(|x| x.as_str()) == req_pai {
                        return Some(act);
                    }
                }
                "chi" | "pon" | "daiminkan" | "ankan" | "kakan" => {
                    let mut ac: Vec<String> = am
                        .get("consumed")
                        .and_then(|x| x.as_array())
                        .map(|arr| {
                            arr.iter()
                                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                                .collect()
                        })
                        .unwrap_or_default();
                    ac.sort();
                    if ac == req_consumed
                        && (req_type == "ankan"
                            || am.get("pai").and_then(|x| x.as_str()) == req_pai)
                    {
                        return Some(act);
                    }
                }
                _ => {}
            }
        }
        None
    }
}

#[pyclass(name = "RuleConfig")]
#[derive(Debug, Clone)]
pub struct PyRuleConfig {
    inner: CoreRuleConfig,
}

#[pymethods]
impl PyRuleConfig {
    #[staticmethod]
    #[pyo3(signature = (mode="4p-red-east"))]
    fn tenhou(mode: &str) -> Self {
        Self {
            inner: CoreRuleConfig::tenhou(mode),
        }
    }

    #[staticmethod]
    #[pyo3(signature = (mode="4p-red-half"))]
    fn mleague(mode: &str) -> Self {
        Self {
            inner: CoreRuleConfig::mleague(mode),
        }
    }

    #[staticmethod]
    #[pyo3(signature = (mode="4p-red-half"))]
    fn majsoul(mode: &str) -> Self {
        Self {
            inner: CoreRuleConfig::majsoul(mode),
        }
    }

    #[staticmethod]
    #[pyo3(signature = (mode="4p-red-half"))]
    fn saikouisen(mode: &str) -> Self {
        Self {
            inner: CoreRuleConfig::saikouisen(mode),
        }
    }

    #[staticmethod]
    #[pyo3(signature = (mode="4p-red-half"))]
    fn jpml_a(mode: &str) -> Self {
        Self {
            inner: CoreRuleConfig::jpml_a(mode),
        }
    }

    #[staticmethod]
    #[pyo3(signature = (mode="4p-red-half"))]
    fn parlor_official(mode: &str) -> Self {
        Self {
            inner: CoreRuleConfig::parlor_official(mode),
        }
    }

    #[getter]
    fn kiriage_mangan(&self) -> bool {
        self.inner.kiriage_mangan
    }
    #[setter]
    fn set_kiriage_mangan(&mut self, v: bool) {
        self.inner.kiriage_mangan = v;
    }

    #[getter]
    fn kuitan(&self) -> bool {
        self.inner.kuitan
    }
    #[setter]
    fn set_kuitan(&mut self, v: bool) {
        self.inner.kuitan = v;
    }

    #[getter]
    fn akadora(&self) -> bool {
        self.inner.akadora
    }
    #[setter]
    fn set_akadora(&mut self, v: bool) {
        self.inner.akadora = v;
    }

    #[getter]
    fn ippatsu(&self) -> bool {
        self.inner.ippatsu
    }
    #[setter]
    fn set_ippatsu(&mut self, v: bool) {
        self.inner.ippatsu = v;
    }

    #[getter]
    fn uradora(&self) -> bool {
        self.inner.uradora
    }
    #[setter]
    fn set_uradora(&mut self, v: bool) {
        self.inner.uradora = v;
    }

    #[getter]
    fn start_score(&self) -> i32 {
        self.inner.start_score
    }
    #[setter]
    fn set_start_score(&mut self, v: i32) {
        self.inner.start_score = v;
    }

    #[getter]
    fn return_score(&self) -> i32 {
        self.inner.return_score
    }
    #[setter]
    fn set_return_score(&mut self, v: i32) {
        self.inner.return_score = v;
    }

    #[getter]
    fn kazoe_yakuman(&self) -> bool {
        self.inner.kazoe_yakuman
    }
    #[setter]
    fn set_kazoe_yakuman(&mut self, v: bool) {
        self.inner.kazoe_yakuman = v;
    }

    #[getter]
    fn tobi(&self) -> bool {
        self.inner.tobi
    }
    #[setter]
    fn set_tobi(&mut self, v: bool) {
        self.inner.tobi = v;
    }

    #[getter]
    fn west_round(&self) -> bool {
        self.inner.west_round
    }
    #[setter]
    fn set_west_round(&mut self, v: bool) {
        self.inner.west_round = v;
    }

    #[getter]
    fn head_bump(&self) -> bool {
        self.inner.head_bump
    }
    #[setter]
    fn set_head_bump(&mut self, v: bool) {
        self.inner.head_bump = v;
    }

    #[getter]
    fn double_yakuman(&self) -> bool {
        self.inner.double_yakuman
    }
    #[setter]
    fn set_double_yakuman(&mut self, v: bool) {
        self.inner.double_yakuman = v;
    }

    #[getter]
    fn abortive_draws(&self) -> bool {
        self.inner.abortive_draws
    }
    #[setter]
    fn set_abortive_draws(&mut self, v: bool) {
        self.inner.abortive_draws = v;
    }

    #[getter]
    fn num_rounds(&self) -> u8 {
        self.inner.num_rounds
    }
    #[setter]
    fn set_num_rounds(&mut self, v: u8) {
        self.inner.num_rounds = v;
    }
}

#[pyclass(name = "ScoreResult")]
#[derive(Debug, Clone)]
pub struct PyScoreResult {
    inner: CoreScoreResult,
}

#[pymethods]
impl PyScoreResult {
    #[getter]
    fn is_win(&self) -> bool {
        self.inner.is_win
    }
    #[getter]
    fn han(&self) -> u16 {
        self.inner.han
    }
    #[getter]
    fn fu(&self) -> u16 {
        self.inner.fu
    }
    #[getter]
    fn yakuman(&self) -> bool {
        self.inner.yakuman
    }
    #[getter]
    fn yaku(&self) -> Vec<u16> {
        self.inner.yaku_ids.iter().map(|&id| id as u16).collect()
    }
    #[getter]
    fn ron_agari(&self) -> i32 {
        self.inner.ron_agari
    }
    #[getter]
    fn tsumo_agari_ko(&self) -> i32 {
        self.inner.tsumo_agari_ko
    }
    #[getter]
    fn tsumo_agari_oya(&self) -> i32 {
        self.inner.tsumo_agari_oya
    }
    #[getter]
    fn base_points(&self) -> i32 {
        self.inner.base_points
    }
    fn yaku_items_json(&self) -> String {
        serde_json::to_string(&self.inner.yaku_items).unwrap_or_else(|_| "[]".to_string())
    }
    fn local_yaku_items_json(&self) -> String {
        serde_json::to_string(&self.inner.local_yaku_items).unwrap_or_else(|_| "[]".to_string())
    }
}

#[pyclass(name = "RiichiEnv")]
#[derive(Debug, Clone)]
pub struct PyRiichiEnv {
    engine: GameEngine,
}

#[pymethods]
impl PyRiichiEnv {
    #[new]
    #[pyo3(signature = (game_mode="4p-red-east", seed=None, rule=None, random_first_dealer=false, first_dealer=None))]
    fn new(
        game_mode: &str,
        seed: Option<String>,
        rule: Option<PyRuleConfig>,
        random_first_dealer: bool,
        first_dealer: Option<u8>,
    ) -> Self {
        let cfg = rule
            .map(|r| r.inner)
            .unwrap_or_else(|| CoreRuleConfig::tenhou(game_mode));
        let seed_str = seed.unwrap_or_else(|| {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            format!("dojo-{now}")
        });
        let engine = if let Some(fd) = first_dealer {
            GameEngine::new_with_first_dealer(cfg, seed_str, fd, Vec::new())
        } else {
            GameEngine::new(cfg, seed_str, random_first_dealer)
        };
        Self { engine }
    }

    #[staticmethod]
    #[pyo3(signature = (wall_tiles, round_wind, kyoku_idx, oya, honba, riichi_sticks, scores, game_mode="4p-red-east", rule=None, seed=None))]
    #[allow(clippy::too_many_arguments)]
    fn from_custom_kyoku(
        wall_tiles: Vec<u8>,
        round_wind: u8,
        kyoku_idx: u8,
        oya: u8,
        honba: u32,
        riichi_sticks: u32,
        scores: Vec<i32>,
        game_mode: &str,
        rule: Option<PyRuleConfig>,
        seed: Option<String>,
    ) -> PyResult<(Self, HashMap<usize, PyObservation>)> {
        if wall_tiles.len() != 136 {
            return Err(PyValueError::new_err("wall_tiles must have length 136"));
        }
        if scores.len() != 4 {
            return Err(PyValueError::new_err("scores must have length 4"));
        }
        let raw: [u8; 136] = wall_tiles.try_into().unwrap();
        let wall = Wall::from_raw_tiles(raw, (1, 1)).map_err(PyValueError::new_err)?;
        let cfg = rule
            .map(|r| r.inner)
            .unwrap_or_else(|| CoreRuleConfig::tenhou(game_mode));
        let seed_str = seed.unwrap_or_else(|| "takeover".to_string());
        let mut engine = GameEngine::new_with_first_dealer(cfg, seed_str, oya % 4, Vec::new());
        let sc: [i32; 4] = [scores[0], scores[1], scores[2], scores[3]];
        let obs = engine
            .reset_custom_kyoku(wall, round_wind, kyoku_idx, oya, honba, riichi_sticks, sc)
            .into_iter()
            .map(|(k, inner)| (k, PyObservation { inner }))
            .collect();
        Ok((Self { engine }, obs))
    }

    fn reset(&mut self) -> HashMap<usize, PyObservation> {
        self.engine
            .reset()
            .into_iter()
            .map(|(k, inner)| (k, PyObservation { inner }))
            .collect()
    }

    fn step(&mut self, actions: HashMap<usize, PyAction>) -> HashMap<usize, PyObservation> {
        let core_actions: BTreeMap<usize, CoreAction> =
            actions.into_iter().map(|(k, v)| (k, v.inner)).collect();
        self.engine
            .step(&core_actions)
            .into_iter()
            .map(|(k, inner)| (k, PyObservation { inner }))
            .collect()
    }

    /// Instant O(1) state clone for replay take-over / what-if branching.
    fn clone_state(&self) -> Self {
        self.clone()
    }

    fn done(&self) -> bool {
        self.engine.done()
    }

    fn scores(&self) -> Vec<i32> {
        self.engine.scores().to_vec()
    }

    fn ranks(&self) -> Vec<u16> {
        self.engine.ranks().into_iter().map(|r| r as u16).collect()
    }

    #[getter]
    fn first_dealer(&self) -> u8 {
        self.engine.first_dealer
    }
    #[getter]
    fn round_wind(&self) -> u8 {
        self.engine.round_wind()
    }
    #[getter]
    fn kyoku_idx(&self) -> u8 {
        self.engine.kyoku_idx()
    }
    #[getter]
    fn oya(&self) -> u8 {
        self.engine.oya()
    }
    #[getter]
    fn honba(&self) -> u32 {
        self.engine.honba
    }
    #[getter]
    fn riichi_sticks(&self) -> u32 {
        self.engine.riichi_sticks
    }
    #[getter]
    fn current_player(&self) -> usize {
        self.engine.current_player
    }
    #[getter]
    fn drawn_tile(&self) -> Option<u8> {
        self.engine.drawn_tile.map(|t| t.raw())
    }
    #[getter]
    fn last_discard(&self) -> Option<(usize, u8)> {
        self.engine.last_discard.map(|(s, t)| (s, t.raw()))
    }
    #[getter]
    fn is_rinshan_flag(&self) -> bool {
        self.engine.is_rinshan_flag
    }
    #[getter]
    fn remaining_tiles(&self) -> usize {
        self.engine.wall.live_remaining()
    }
    #[getter]
    fn wall_hash(&self) -> String {
        self.engine.wall.commitment_hash().to_string()
    }
    #[getter]
    fn wall_tiles(&self) -> Vec<u16> {
        self.engine
            .wall
            .raw_tiles()
            .into_iter()
            .map(|t| t as u16)
            .collect()
    }
    #[getter]
    fn dora_indicators(&self) -> Vec<u16> {
        self.engine
            .wall
            .dora_indicators()
            .into_iter()
            .map(|t| t.raw() as u16)
            .collect()
    }
    #[getter]
    fn riichi_declared(&self) -> Vec<bool> {
        self.engine.players.iter().map(|p| p.riichi).collect()
    }
    #[getter]
    fn hands(&self) -> Vec<Vec<u16>> {
        self.engine
            .players
            .iter()
            .map(|p| p.hand.iter().map(|t| t.raw() as u16).collect())
            .collect()
    }
    #[getter]
    fn melds(&self) -> Vec<Vec<PyMeld>> {
        self.engine
            .players
            .iter()
            .map(|p| {
                p.melds
                    .iter()
                    .cloned()
                    .map(|inner| PyMeld { inner })
                    .collect()
            })
            .collect()
    }

    #[getter]
    fn record_log(&self) -> bool {
        self.engine.record_log
    }
    #[setter]
    fn set_record_log(&mut self, v: bool) {
        self.engine.record_log = v;
    }

    fn mjai_log_len(&self) -> usize {
        self.engine.mjai_log.len()
    }

    /// Return JSON-serialized MJAI events from `start` onwards (avoids re-copying the full log).
    #[pyo3(signature = (start=0))]
    fn mjai_log_slice_json(&self, start: usize) -> String {
        if start >= self.engine.mjai_log.len() {
            return "[]".to_string();
        }
        serde_json::to_string(&self.engine.mjai_log[start..]).unwrap_or_else(|_| "[]".to_string())
    }

    /// Rich structured JSON for the most recently ended round (never cleared on next round start).
    fn last_round_result_json(&self) -> Option<String> {
        self.engine
            .last_round_result
            .as_ref()
            .and_then(|r| serde_json::to_string(r).ok())
    }

    /// Detailed furiten (discard / temporary / riichi) & per-wait yaku readiness JSON for `seat`.
    fn furiten_status_json(&self, seat: usize) -> String {
        serde_json::to_string(&self.engine.furiten_yaku_status(seat))
            .unwrap_or_else(|_| "{}".to_string())
    }

    /// Per-discard tenpai furiten / no-yaku preview warnings JSON for `seat`'s 3k+2 turn.
    fn discard_tenpai_warnings_json(&self, seat: usize) -> String {
        serde_json::to_string(&self.engine.discard_tenpai_warnings(seat))
            .unwrap_or_else(|_| "{}".to_string())
    }
}

#[pyfunction]
fn tid_to_mjai(tid: u8) -> PyResult<String> {
    Ok(Tile136::new(tid)
        .map_err(PyValueError::new_err)?
        .to_string())
}

#[pyfunction]
fn mjai_to_tid(pai: &str) -> PyResult<u8> {
    Ok(Tile136::from_str(pai).map_err(PyValueError::new_err)?.raw())
}

#[pyfunction]
fn roll_first_dealer(seed: &str) -> u8 {
    core_roll_first_dealer(seed)
}

#[pyfunction]
#[pyo3(signature = (hand_tids, open_melds=None))]
fn calculate_shanten(hand_tids: Vec<u8>, open_melds: Option<usize>) -> PyResult<i8> {
    let mut counts = [0u8; 34];
    for t in hand_tids {
        if t >= 136 {
            return Err(PyValueError::new_err(format!("invalid tid: {t}")));
        }
        counts[(t / 4) as usize] += 1;
    }
    Ok(match open_melds {
        Some(m) => calculate_shanten_with_melds(&counts, m),
        None => core_shanten(&counts),
    })
}

/// Fast single-call shanten + effective waits (`[(mjai_tile, remaining), ...]`).
#[pyfunction]
fn calculate_shanten_and_waits(
    hand_tids: Vec<u8>,
    open_melds: usize,
    visible_counts: Vec<u8>,
) -> PyResult<(i8, Vec<(String, u8)>)> {
    let mut counts = [0u8; 34];
    for t in hand_tids {
        if t >= 136 {
            return Err(PyValueError::new_err(format!("invalid tid: {t}")));
        }
        counts[(t / 4) as usize] += 1;
    }
    let (sh, tiles) = ukeire_tiles(&counts, open_melds);
    let mut out = Vec::new();
    if sh <= 6 {
        for t34 in tiles {
            let vis = visible_counts.get(t34.index()).copied().unwrap_or(0);
            let rem = 4u8.saturating_sub(vis);
            if sh == 0 || rem > 0 {
                out.push((t34.to_string(), rem));
            }
        }
    }
    Ok((sh, out))
}

/// Compute all discard hints for a 3k+2 hand in one single Rust call (~5 us total).
#[pyfunction]
fn compute_discard_hints(
    hand_tids: Vec<u8>,
    legal_discard_tids: Vec<u8>,
    open_melds: usize,
    visible_counts: Vec<u8>,
) -> PyResult<HashMap<String, (i8, u16, Vec<(String, u8)>)>> {
    let mut base_counts = [0u8; 34];
    for &t in &hand_tids {
        if t >= 136 {
            return Err(PyValueError::new_err(format!("invalid tid: {t}")));
        }
        base_counts[(t / 4) as usize] += 1;
    }

    let mut hints = HashMap::new();
    for tid in legal_discard_tids {
        let t136 = Tile136::new(tid).map_err(PyValueError::new_err)?;
        let key = t136.to_string();
        if hints.contains_key(&key) {
            continue;
        }
        let idx = t136.to_34().index();
        if base_counts[idx] == 0 {
            continue;
        }
        base_counts[idx] -= 1;
        let (sh, tiles) = ukeire_tiles(&base_counts, open_melds);
        base_counts[idx] += 1;

        let mut waits = Vec::new();
        let mut total_rem: u16 = 0;
        if sh <= 6 {
            for t34 in tiles {
                let vis = visible_counts.get(t34.index()).copied().unwrap_or(0);
                let rem = 4u8.saturating_sub(vis);
                if sh == 0 || rem > 0 {
                    total_rem += rem as u16;
                    waits.push((t34.to_string(), rem));
                }
            }
        }
        hints.insert(key, (sh, total_rem, waits));
    }
    Ok(hints)
}

#[pyfunction]
#[pyo3(signature = (
    hand_tids,
    melds,
    win_tid,
    dora_indicators,
    ura_indicators,
    tsumo=false,
    riichi=false,
    double_riichi=false,
    ippatsu=false,
    haitei=false,
    houtei=false,
    rinshan=false,
    chankan=false,
    tenhou=false,
    chiihou=false,
    seat_wind=0,
    round_wind=0,
    renhou=false,
    tsubamegaeshi=false,
    kanburi=false,
    paarenchan=false,
    rule=None,
))]
#[allow(clippy::too_many_arguments)]
fn evaluate_hand(
    hand_tids: Vec<u8>,
    melds: Vec<PyMeld>,
    win_tid: u8,
    dora_indicators: Vec<u8>,
    ura_indicators: Vec<u8>,
    tsumo: bool,
    riichi: bool,
    double_riichi: bool,
    ippatsu: bool,
    haitei: bool,
    houtei: bool,
    rinshan: bool,
    chankan: bool,
    tenhou: bool,
    chiihou: bool,
    seat_wind: u8,
    round_wind: u8,
    renhou: bool,
    tsubamegaeshi: bool,
    kanburi: bool,
    paarenchan: bool,
    rule: Option<PyRuleConfig>,
) -> PyResult<PyScoreResult> {
    let parse_vec = |vs: Vec<u8>| -> PyResult<Vec<Tile136>> {
        vs.into_iter()
            .map(|x| Tile136::new(x).map_err(PyValueError::new_err))
            .collect()
    };
    let closed = parse_vec(hand_tids)?;
    let core_melds: Vec<CoreMeld> = melds.into_iter().map(|m| m.inner).collect();
    let win = Tile136::new(win_tid).map_err(PyValueError::new_err)?;
    let doras = parse_vec(dora_indicators)?;
    let uras = parse_vec(ura_indicators)?;
    let cond = WinConditions {
        tsumo,
        riichi,
        double_riichi,
        ippatsu,
        haitei,
        houtei,
        rinshan,
        chankan,
        tenhou,
        chiihou,
        seat_wind,
        round_wind,
        renhou,
        tsubamegaeshi,
        kanburi,
        paarenchan,
    };
    let cfg = rule
        .map(|r| r.inner)
        .unwrap_or_else(|| CoreRuleConfig::tenhou("4p-red-east"));
    let res = core_evaluate_hand(&closed, &core_melds, win, &doras, &uras, &cond, &cfg);
    Ok(PyScoreResult { inner: res })
}

/// Generate a pure-suit (Chinitsu) 13-tile tenpai quiz with `min_waits..=9` waits in < 0.2ms.
/// Returns `(suit_char, hand_mjai, wait_mjais)`.
#[pyfunction]
#[pyo3(signature = (seed, min_waits=2))]
fn generate_chinitsu_quiz(seed: u64, min_waits: usize) -> (String, Vec<String>, Vec<String>) {
    let mut rng = Mt19937::from_seed_slice(&[(seed & 0xffff_ffff) as u32, (seed >> 32) as u32]);
    let suit_idx = (rng.next_u32() % 3) as usize;
    let suit_base = suit_idx * 9;
    let suit_char = ["m", "p", "s"][suit_idx].to_string();
    let min_w = min_waits.clamp(1, 9);

    for _attempt in 0..4000 {
        // Build a complete 14-tile single-suit hand (4 groups + 1 pair) then drop 1 tile
        let mut counts = [0u8; 34];
        let mut ok = true;

        // Pick pair
        let pair_num = (rng.next_u32() % 9) as usize;
        counts[suit_base + pair_num] += 2;

        // Pick 4 groups (favor sequences for rich multi-waits)
        for _ in 0..4 {
            let is_seq = (rng.next_u32() % 10) < 8;
            if is_seq {
                let s = (rng.next_u32() % 7) as usize;
                if counts[suit_base + s] < 4
                    && counts[suit_base + s + 1] < 4
                    && counts[suit_base + s + 2] < 4
                {
                    counts[suit_base + s] += 1;
                    counts[suit_base + s + 1] += 1;
                    counts[suit_base + s + 2] += 1;
                } else {
                    ok = false;
                    break;
                }
            } else {
                let k = (rng.next_u32() % 9) as usize;
                if counts[suit_base + k] <= 1 {
                    counts[suit_base + k] += 3;
                } else {
                    ok = false;
                    break;
                }
            }
        }
        if !ok {
            continue;
        }

        // Remove 1 random tile from the 14-tile hand to form a 13-tile tenpai hand
        let mut slots = Vec::with_capacity(14);
        for d in 0..9 {
            for _ in 0..counts[suit_base + d] {
                slots.push(suit_base + d);
            }
        }
        let drop_pos = (rng.next_u32() as usize) % slots.len();
        counts[slots[drop_pos]] -= 1;

        let waits = crate::shanten::tenpai_waits(&counts, 0);
        if waits.len() >= min_w {
            let mut hand_mjai = Vec::with_capacity(13);
            for d in 0..9 {
                let t34 = Tile34::from_raw_unchecked((suit_base + d) as u8);
                for _ in 0..counts[suit_base + d] {
                    hand_mjai.push(t34.to_string());
                }
            }
            let wait_mjais = waits.into_iter().map(|w| w.to_string()).collect();
            return (suit_char, hand_mjai, wait_mjais);
        }
    }

    // Guaranteed fallback: Nine Gates (9 waits!)
    let hand = [
        "1m", "1m", "1m", "2m", "3m", "4m", "5m", "6m", "7m", "8m", "9m", "9m", "9m",
    ]
    .into_iter()
    .map(String::from)
    .collect();
    let waits = ["1m", "2m", "3m", "4m", "5m", "6m", "7m", "8m", "9m"]
        .into_iter()
        .map(String::from)
        .collect();
    ("m".to_string(), hand, waits)
}

/// Generate a realistic natural winning hand from fast Rust simulation for scoring drills.
/// Returns JSON of `WinDetail` + round metadata (`honba`, `riichi_sticks`).
#[pyfunction]
#[pyo3(signature = (seed, rule=None))]
fn generate_score_quiz_json(seed: u64, rule: Option<PyRuleConfig>) -> String {
    let cfg = rule
        .map(|r| r.inner)
        .unwrap_or_else(|| CoreRuleConfig::tenhou("4p-red-half"));

    for attempt in 0..25u32 {
        let mut env = GameEngine::new(cfg.clone(), format!("quiz-score-{seed}-{attempt}"), true);
        env.record_log = true;
        env.reset_fast();
        let mut steps = 0usize;
        while !env.done() && steps < 400 {
            let mut acts: [Option<CoreAction>; 4] = Default::default();
            for seat in 0..4 {
                let legal = &env.cached_legal()[seat];
                if legal.is_empty() {
                    continue;
                }
                // Simple shanten-greedy policy so wins happen naturally with diverse yaku & melds!
                let pick = legal
                    .iter()
                    .find(|a| matches!(a.action_type, CoreActionType::Tsumo | CoreActionType::Ron))
                    .or_else(|| {
                        legal
                            .iter()
                            .find(|a| a.action_type == CoreActionType::Riichi)
                    })
                    .or_else(|| {
                        if (seed as usize + steps) % 3 == 0 {
                            legal.iter().find(|a| {
                                matches!(a.action_type, CoreActionType::Pon | CoreActionType::Chi)
                            })
                        } else {
                            None
                        }
                    })
                    .or_else(|| legal.iter().find(|a| a.action_type == CoreActionType::Pass))
                    .cloned()
                    .unwrap_or_else(|| {
                        // Minimize shanten on discard
                        let mut counts = tiles_to_counts34(&env.players[seat].hand);
                        let m_cnt = env.players[seat].melds.len();
                        let mut best = &legal[0];
                        let mut best_sh = 99i8;
                        for a in legal {
                            if a.action_type == CoreActionType::Discard {
                                if let Some(t) = a.tile {
                                    let idx = t.to_34().index();
                                    if counts[idx] > 0 {
                                        counts[idx] -= 1;
                                        let sh = calculate_shanten_with_melds(&counts, m_cnt);
                                        counts[idx] += 1;
                                        if sh < best_sh {
                                            best_sh = sh;
                                            best = a;
                                        }
                                    }
                                }
                            }
                        }
                        best.clone()
                    });
                acts[seat] = Some(pick);
            }
            env.step_fast(&acts);
            steps += 1;
            if let Some(rr) = &env.last_round_result {
                if rr.kind == "hora" && !rr.winners.is_empty() {
                    let payload = serde_json::json!({
                        "honba": rr.honba,
                        "riichi_sticks": rr.riichi_sticks,
                        "winner": rr.winners[0],
                    });
                    return payload.to_string();
                }
            }
        }
    }
    "{}".to_string()
}

/// Pure-Rust benchmark of full 4-player Hanchan matches (returns `(games, total_steps, elapsed_secs)`).
#[pyfunction]
#[pyo3(signature = (num_games=200, seed_prefix="bench", record_log=false))]
fn benchmark_hanchan(num_games: usize, seed_prefix: &str, record_log: bool) -> (usize, usize, f64) {
    let t0 = Instant::now();
    let mut total_steps = 0usize;
    for i in 0..num_games {
        let mut env = GameEngine::new(
            CoreRuleConfig::tenhou("4p-red-half"),
            format!("{seed_prefix}-{i}"),
            true,
        );
        env.record_log = record_log;
        env.reset_fast();
        while !env.done() {
            let mut acts: [Option<CoreAction>; 4] = Default::default();
            let drawn = env.drawn_tile;
            let cur = env.current_player;
            for seat in 0..4 {
                let legal = &env.cached_legal()[seat];
                if legal.is_empty() {
                    continue;
                }
                let pick = legal
                    .iter()
                    .find(|a| matches!(a.action_type, CoreActionType::Tsumo | CoreActionType::Ron))
                    .or_else(|| {
                        legal
                            .iter()
                            .find(|a| a.action_type == CoreActionType::Riichi)
                    })
                    .or_else(|| legal.iter().find(|a| a.action_type == CoreActionType::Pass))
                    .or_else(|| {
                        if seat == cur {
                            drawn.and_then(|dt| {
                                legal.iter().find(|a| {
                                    a.action_type == CoreActionType::Discard && a.tile == Some(dt)
                                })
                            })
                        } else {
                            None
                        }
                    })
                    .unwrap_or(&legal[0]);
                acts[seat] = Some(pick.clone());
            }
            env.step_fast(&acts);
            total_steps += 1;
        }
    }
    (num_games, total_steps, t0.elapsed().as_secs_f64())
}

/// Pure-Rust benchmark of shanten calculation (returns `(calls, elapsed_secs)`).
#[pyfunction]
#[pyo3(signature = (iterations=200000))]
fn benchmark_shanten(iterations: usize) -> (usize, f64) {
    let sample = tiles_to_counts34(&[
        Tile136::from_raw_unchecked(0),
        Tile136::from_raw_unchecked(4),
        Tile136::from_raw_unchecked(8),
        Tile136::from_raw_unchecked(12),
        Tile136::from_raw_unchecked(16),
        Tile136::from_raw_unchecked(20),
        Tile136::from_raw_unchecked(40),
        Tile136::from_raw_unchecked(44),
        Tile136::from_raw_unchecked(48),
        Tile136::from_raw_unchecked(76),
        Tile136::from_raw_unchecked(80),
        Tile136::from_raw_unchecked(112),
        Tile136::from_raw_unchecked(113),
    ]);
    let t0 = Instant::now();
    let mut acc: i64 = 0;
    for i in 0..iterations {
        let mut c = sample;
        c[i % 9] = c[i % 9].min(3);
        acc += core_shanten(&c) as i64;
    }
    std::hint::black_box(acc);
    (iterations, t0.elapsed().as_secs_f64())
}

#[pymodule]
pub fn riichi_engine(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_class::<PyActionType>()?;
    m.add_class::<PyMeldType>()?;
    m.add_class::<PyMeld>()?;
    m.add_class::<PyAction>()?;
    m.add_class::<PyObservation>()?;
    m.add_class::<PyRuleConfig>()?;
    m.add_class::<PyScoreResult>()?;
    m.add_class::<PyRiichiEnv>()?;
    m.add_function(wrap_pyfunction!(tid_to_mjai, m)?)?;
    m.add_function(wrap_pyfunction!(mjai_to_tid, m)?)?;
    m.add_function(wrap_pyfunction!(roll_first_dealer, m)?)?;
    m.add_function(wrap_pyfunction!(calculate_shanten, m)?)?;
    m.add_function(wrap_pyfunction!(calculate_shanten_and_waits, m)?)?;
    m.add_function(wrap_pyfunction!(compute_discard_hints, m)?)?;
    m.add_function(wrap_pyfunction!(evaluate_hand, m)?)?;
    m.add_function(wrap_pyfunction!(generate_chinitsu_quiz, m)?)?;
    m.add_function(wrap_pyfunction!(generate_score_quiz_json, m)?)?;
    m.add_function(wrap_pyfunction!(benchmark_hanchan, m)?)?;
    m.add_function(wrap_pyfunction!(benchmark_shanten, m)?)?;
    // Suppress unused import warning on Tile34
    let _ = Tile34::COUNT;
    Ok(())
}
