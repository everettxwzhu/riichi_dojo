from __future__ import annotations

from typing import Any, Literal, Optional
from pydantic import BaseModel, Field


class EngineInfo(BaseModel):
    id: str
    name: str
    kind: Literal["builtin", "mortal", "akochan", "mikiri", "pxr", "epsilon"]
    available: bool
    description: str
    supports_review: bool = True
    detail: str = ""


class CandidateAdvice(BaseModel):
    action_key: str
    label: str
    mjai: dict[str, Any]
    prob: float = 0.0
    q_value: Optional[float] = None
    ev: Optional[float] = None
    deal_in_prob: Optional[float] = None
    is_best: bool = False


class CoachAdvice(BaseModel):
    engine_id: str
    engine_name: str
    step_id: int
    best_action_key: str
    best_label: str
    candidates: list[CandidateAdvice] = Field(default_factory=list)
    shanten: int = 0
    note: str = ""
    elapsed_ms: int = 0


class GameConfig(BaseModel):
    mode: Literal["4p-red-east", "4p-red-half", "4p-red-single"] = "4p-red-half"
    rule_preset: Literal["tenhou", "mleague", "majsoul", "saikouisen", "jpml_a", "parlor_official"] = "tenhou"
    random_first_dealer: bool = True
    human_seat: int = 0  # 0..3, or -1 for 4-AI spectate
    seat_engines: list[str] = Field(default_factory=lambda: ["human", "mortal", "akochan", "balanced"])
    coach_engine: str = "mortal"
    coach_mode: Literal["off", "peek", "live"] = "live"
    ai_delay_ms: int = 680
    codename_style: str = "random"
    seed: Optional[str | int] = None


class TileItem(BaseModel):
    tid: int
    pai: str
    is_red: bool = False


class DiscardItem(BaseModel):
    pai: str
    tsumogiri: bool = False
    is_riichi: bool = False
    called: bool = False


class MeldItem(BaseModel):
    type: str
    tiles: list[str]
    called_tile: Optional[str] = None
    from_who: Optional[int] = None
    opened: bool = True


class LegalActionItem(BaseModel):
    index: int
    type: str
    label: str
    tile: Optional[str] = None
    tile_id: Optional[int] = None
    consume_tiles: list[str] = Field(default_factory=list)
    mjai: dict[str, Any] = Field(default_factory=dict)
    action_key: str = ""


class SeatView(BaseModel):
    seat: int
    name: str
    engine_id: str
    wind: str
    score: int
    is_oya: bool
    is_riichi: bool
    hand_count: int
    hand: list[TileItem] = Field(default_factory=list)
    drawn_tile: Optional[TileItem] = None
    discards: list[DiscardItem] = Field(default_factory=list)
    melds: list[MeldItem] = Field(default_factory=list)


class WinnerDetail(BaseModel):
    seat: int
    name: str
    is_oya: bool = False
    is_tsumo: bool
    from_seat: int
    winning_tile: str
    hand: list[str]
    melds: list[MeldItem] = Field(default_factory=list)
    han: int = 0
    fu: int = 0
    points: int = 0  # Total score gained (including honba & kyotaku)
    base_points: int = 0  # Pure hand score (ron_agari or total tsumo payment without honba/kyotaku)
    tsumo_ko: int = 0  # Each non-dealer pays (for tsumo)
    tsumo_oya: int = 0  # Dealer pays (for non-dealer tsumo; equals tsumo_ko for dealer tsumo)
    score_text: str = ""  # e.g. "8000点" / "2000 / 4000点" / "4000点 ALL"
    tier_label: str = ""  # e.g. "满贯" / "跳满" / "倍满" / "三倍满" / "役满"
    yaku: list[dict[str, Any]] = Field(default_factory=list)
    local_yaku: list[dict[str, Any]] = Field(default_factory=list)
    yakuman: bool = False
    dora_indicators: list[str] = Field(default_factory=list)
    ura_dora_indicators: list[str] = Field(default_factory=list)
    honba: int = 0
    riichi_sticks: int = 0
    is_riichi: bool = False
    round_wind: str = "E"
    seat_wind: str = "E"


class RoundSummary(BaseModel):
    kind: Literal["hora", "ryukyoku"]
    reason: str = ""
    kyoku_label: str = ""
    honba: int = 0
    kyotaku_total: int = 0
    start_scores: list[int] = Field(default_factory=lambda: [25000, 25000, 25000, 25000])
    riichi_spent: list[int] = Field(default_factory=lambda: [0, 0, 0, 0])
    honba_deltas: list[int] = Field(default_factory=lambda: [0, 0, 0, 0])  # Per-seat honba transfer (+300*h / -100*h / -300*h)
    deltas: list[int] = Field(default_factory=lambda: [0, 0, 0, 0])  # Win/draw transfer deltas
    net_deltas: list[int] = Field(default_factory=lambda: [0, 0, 0, 0])  # Full kyoku net delta (incl. -1000 riichi stick)
    scores_after: list[int] = Field(default_factory=lambda: [25000, 25000, 25000, 25000])
    winners: list[WinnerDetail] = Field(default_factory=list)
    tenpai_seats: list[int] = Field(default_factory=list)
    all_hands: list[list[str]] = Field(default_factory=list)
    wall_hash: str = ""
    shugi_summary: Optional[dict[str, Any]] = None


class GameSummary(BaseModel):
    game_id: str
    replay_id: str
    scores: list[int]
    ranks: list[int]
    names: list[str]
    seat_engines: list[str]
    score_timeline: list[dict[str, Any]] = Field(default_factory=list)


class TableState(BaseModel):
    game_id: str
    status: Literal["playing", "round_end", "game_end"]
    mode: str
    rule_preset: str = "tenhou"
    wall_hash: str = ""
    step_id: int
    round_wind: str
    kyoku_number: int
    kyoku_label: str
    honba: int
    riichi_sticks: int
    oya: int
    remaining_tiles: int
    dora_indicators: list[str]
    dora_tiles: list[str]
    human_seat: int
    current_turn: int
    coach_engine: str
    coach_mode: Literal["off", "peek", "live"]
    players: list[SeatView]
    legal_actions: list[LegalActionItem] = Field(default_factory=list)
    discard_hints: dict[str, dict[str, Any]] = Field(default_factory=dict)
    shanten: int = 0
    is_tenpai: bool = False
    waits: list[dict[str, Any]] = Field(default_factory=list)
    furiten_status: Optional[dict[str, Any]] = None
    last_banner: Optional[dict[str, Any]] = None
    round_summary: Optional[RoundSummary] = None
    game_summary: Optional[GameSummary] = None
    coach_advice: Optional[CoachAdvice] = None
    tenhou_toggles: dict[str, bool] = Field(default_factory=lambda: {"auto_win": False, "no_call": False, "auto_tsumogiri": False})
    arcade_info: Optional[dict[str, Any]] = None
    k_session_info: Optional[dict[str, Any]] = None
    league_info: Optional[dict[str, Any]] = None


class ReplayMeta(BaseModel):
    replay_id: str
    created_at: str
    mode: str
    human_seat: int
    names: list[str]
    seat_engines: list[str]
    final_scores: list[int]
    ranks: list[int]
    event_count: int
    kyoku_count: int


class ReviewDecisionPoint(BaseModel):
    frame_index: int
    kyoku_index: int
    kyoku_label: str
    turn_in_kyoku: int
    player_id: int
    actual_action_key: str
    actual_label: str
    actual_mjai: dict[str, Any]
    best_action_key: str
    best_label: str
    is_match: bool
    ev_diff: float = 0.0
    severity: Literal["good", "inaccuracy", "mistake", "blunder"] = "good"
    candidates: list[CandidateAdvice] = Field(default_factory=list)


class ReviewReport(BaseModel):
    replay_id: str
    engine_id: str
    engine_name: str
    player_id: int
    total_decisions: int
    matched_decisions: int
    match_rate: float
    mistakes_count: int
    blunders_count: int
    rating: float
    decisions: list[ReviewDecisionPoint] = Field(default_factory=list)
