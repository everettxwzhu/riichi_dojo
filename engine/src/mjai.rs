use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::tile::{Tile136, Wind};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ActionType {
    Discard,
    Chi,
    Pon,
    Daiminkan,
    Ankan,
    Kakan,
    Riichi,
    Tsumo,
    Ron,
    KyuushuKyuuhai,
    Pass,
}

impl ActionType {
    pub const fn mjai_type(self) -> &'static str {
        match self {
            ActionType::Discard => "dahai",
            ActionType::Chi => "chi",
            ActionType::Pon => "pon",
            ActionType::Daiminkan => "daiminkan",
            ActionType::Ankan => "ankan",
            ActionType::Kakan => "kakan",
            ActionType::Riichi => "reach",
            ActionType::Tsumo | ActionType::Ron => "hora",
            ActionType::KyuushuKyuuhai => "ryukyoku",
            ActionType::Pass => "none",
        }
    }
}

/// A concrete legal action a player can submit.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Action {
    pub action_type: ActionType,
    pub tile: Option<Tile136>,
    pub consume_tiles: Vec<Tile136>,
}

impl Action {
    pub fn discard(tile: Tile136) -> Self {
        Self {
            action_type: ActionType::Discard,
            tile: Some(tile),
            consume_tiles: Vec::new(),
        }
    }

    pub fn riichi() -> Self {
        Self {
            action_type: ActionType::Riichi,
            tile: None,
            consume_tiles: Vec::new(),
        }
    }

    pub fn tsumo(tile: Tile136) -> Self {
        Self {
            action_type: ActionType::Tsumo,
            tile: Some(tile),
            consume_tiles: Vec::new(),
        }
    }

    pub fn ron(tile: Tile136) -> Self {
        Self {
            action_type: ActionType::Ron,
            tile: Some(tile),
            consume_tiles: Vec::new(),
        }
    }

    pub fn chi(tile: Tile136, consumed: [Tile136; 2]) -> Self {
        Self {
            action_type: ActionType::Chi,
            tile: Some(tile),
            consume_tiles: consumed.to_vec(),
        }
    }

    pub fn pon(tile: Tile136, consumed: [Tile136; 2]) -> Self {
        Self {
            action_type: ActionType::Pon,
            tile: Some(tile),
            consume_tiles: consumed.to_vec(),
        }
    }

    pub fn daiminkan(tile: Tile136, consumed: [Tile136; 3]) -> Self {
        Self {
            action_type: ActionType::Daiminkan,
            tile: Some(tile),
            consume_tiles: consumed.to_vec(),
        }
    }

    pub fn ankan(tile: Tile136, consumed: [Tile136; 4]) -> Self {
        Self {
            action_type: ActionType::Ankan,
            tile: Some(tile),
            consume_tiles: consumed.to_vec(),
        }
    }

    pub fn kakan(tile: Tile136, consumed: [Tile136; 3]) -> Self {
        Self {
            action_type: ActionType::Kakan,
            tile: Some(tile),
            consume_tiles: consumed.to_vec(),
        }
    }

    pub fn kyuushu() -> Self {
        Self {
            action_type: ActionType::KyuushuKyuuhai,
            tile: None,
            consume_tiles: Vec::new(),
        }
    }

    pub fn pass() -> Self {
        Self {
            action_type: ActionType::Pass,
            tile: None,
            consume_tiles: Vec::new(),
        }
    }

    /// Serialize this action into canonical MJAI JSON.
    pub fn to_mjai(&self, actor: u8, target: Option<u8>, drawn_tile: Option<Tile136>) -> Value {
        let consumed: Vec<String> = self.consume_tiles.iter().map(|t| t.to_string()).collect();
        match self.action_type {
            ActionType::Discard => {
                let t = self.tile.expect("discard has tile");
                let tsumogiri = drawn_tile == Some(t);
                json!({
                    "type": "dahai",
                    "actor": actor,
                    "pai": t.to_string(),
                    "tsumogiri": tsumogiri,
                })
            }
            ActionType::Riichi => json!({ "type": "reach", "actor": actor }),
            ActionType::Chi => json!({
                "type": "chi",
                "actor": actor,
                "target": target.unwrap_or((actor + 3) % 4),
                "pai": self.tile.unwrap().to_string(),
                "consumed": consumed,
            }),
            ActionType::Pon => json!({
                "type": "pon",
                "actor": actor,
                "target": target.unwrap_or(0),
                "pai": self.tile.unwrap().to_string(),
                "consumed": consumed,
            }),
            ActionType::Daiminkan => json!({
                "type": "daiminkan",
                "actor": actor,
                "target": target.unwrap_or(0),
                "pai": self.tile.unwrap().to_string(),
                "consumed": consumed,
            }),
            ActionType::Ankan => json!({
                "type": "ankan",
                "actor": actor,
                "pai": self.tile.unwrap().to_string(),
                "consumed": consumed,
            }),
            ActionType::Kakan => json!({
                "type": "kakan",
                "actor": actor,
                "pai": self.tile.unwrap().to_string(),
                "consumed": consumed,
            }),
            ActionType::Tsumo => json!({
                "type": "hora",
                "actor": actor,
                "target": actor,
                "pai": self.tile.unwrap().to_string(),
            }),
            ActionType::Ron => json!({
                "type": "hora",
                "actor": actor,
                "target": target.unwrap_or(0),
                "pai": self.tile.unwrap().to_string(),
            }),
            ActionType::KyuushuKyuuhai => json!({
                "type": "ryukyoku",
                "actor": actor,
                "reason": "kyuushu_kyuuhai",
            }),
            ActionType::Pass => json!({ "type": "none" }),
        }
    }
}

pub fn ev_start_game() -> Value {
    json!({ "type": "start_game" })
}

#[allow(clippy::too_many_arguments)]
pub fn ev_start_kyoku(
    round_wind: u8,
    kyoku: u8,
    honba: u32,
    kyotaku: u32,
    oya: u8,
    scores: [i32; 4],
    dora_marker: Tile136,
    tehais: &[Vec<Tile136>; 4],
) -> Value {
    let hands_str: Vec<Vec<String>> = tehais
        .iter()
        .map(|h| h.iter().map(|t| t.to_string()).collect())
        .collect();
    json!({
        "type": "start_kyoku",
        "bakaze": Wind::from_u8(round_wind).mjai_str(),
        "kyoku": kyoku,
        "honba": honba,
        "kyotaku": kyotaku,
        "oya": oya,
        "scores": scores,
        "dora_marker": dora_marker.to_string(),
        "tehais": hands_str,
    })
}

pub fn ev_tsumo(actor: u8, tile: Tile136) -> Value {
    json!({ "type": "tsumo", "actor": actor, "pai": tile.to_string() })
}

pub fn ev_dahai(actor: u8, tile: Tile136, tsumogiri: bool) -> Value {
    json!({ "type": "dahai", "actor": actor, "pai": tile.to_string(), "tsumogiri": tsumogiri })
}

pub fn ev_reach(actor: u8) -> Value {
    json!({ "type": "reach", "actor": actor })
}

pub fn ev_reach_accepted(actor: u8) -> Value {
    json!({ "type": "reach_accepted", "actor": actor })
}

pub fn ev_call(
    call_type: &str,
    actor: u8,
    target: Option<u8>,
    tile: Tile136,
    consumed: &[Tile136],
) -> Value {
    let c: Vec<String> = consumed.iter().map(|t| t.to_string()).collect();
    if let Some(tgt) = target {
        json!({
            "type": call_type,
            "actor": actor,
            "target": tgt,
            "pai": tile.to_string(),
            "consumed": c,
        })
    } else {
        json!({
            "type": call_type,
            "actor": actor,
            "pai": tile.to_string(),
            "consumed": c,
        })
    }
}

pub fn ev_dora(marker: Tile136) -> Value {
    json!({ "type": "dora", "dora_marker": marker.to_string() })
}

pub fn ev_hora(actor: u8, target: u8, deltas: [i32; 4], ura_markers: &[Tile136]) -> Value {
    let ura: Vec<String> = ura_markers.iter().map(|t| t.to_string()).collect();
    json!({
        "type": "hora",
        "actor": actor,
        "target": target,
        "deltas": deltas,
        "ura_markers": ura,
    })
}

pub fn ev_ryukyoku(deltas: [i32; 4], reason: &str) -> Value {
    json!({
        "type": "ryukyoku",
        "deltas": deltas,
        "reason": reason,
    })
}

pub fn ev_end_kyoku() -> Value {
    json!({ "type": "end_kyoku" })
}

pub fn ev_end_game() -> Value {
    json!({ "type": "end_game" })
}
