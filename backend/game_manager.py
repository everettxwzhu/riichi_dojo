from __future__ import annotations

import asyncio
import json
import os
import random
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Coroutine, Optional
import riichi_engine
from riichi_engine import ActionType, MeldType, RuleConfig

from backend.engines.base import BaseSeatEngine, EngineDecision
from backend.engines.registry import create_seat_engine, get_engine_display_name, list_engines
from backend.k_session import KRulesConfig, compute_round_shugi, k_session_store
from backend.league import build_rust_rule_for_preset, extract_score_timeline, league_store
from backend.llm_protocol import build_rdmp_packet
from backend.yaku_arcade import (
    build_arcade_scenario_env,
    increment_arcade_played,
    load_yaku_collection,
    record_yaku_achievement,
)
from backend.models import (
    CoachAdvice,
    DiscardItem,
    GameConfig,
    GameSummary,
    LegalActionItem,
    MeldItem,
    RoundSummary,
    SeatView,
    TableState,
    TileItem,
    WinnerDetail,
)
from backend.tiles import (
    SEAT_WINDS,
    TILE_LABEL_ZH,
    WIND_NAMES_ZH,
    compute_discard_hints,
    compute_shanten_and_waits,
    count_visible_t34,
    dora_from_indicator,
    format_mjai_action_label,
    is_red_five,
    normalize_mjai_key,
    tid_to_mjai,
    tile_sort_key,
    tile_zh,
)

PROJECT_ROOT = Path(__file__).resolve().parents[1]
REPLAYS_DIR = PROJECT_ROOT / "data" / "replays"
REPLAYS_DIR.mkdir(parents=True, exist_ok=True)
CHECKPOINT_PATH = PROJECT_ROOT / "data" / "last_session.json"

CODENAME_STYLES: dict[str, tuple[str, list[str]]] = {
    "spirit": ("山海灵兽", ["青岚", "赤狐", "白羽", "玄鸦"]),
    "hanafuda": ("和风花札", ["松鹤", "梅莺", "樱幕", "桐凤"]),
    "stars": ("四象星宿", ["青龙", "朱雀", "白虎", "玄武"]),
    "wuxia": ("武侠江湖", ["听雪", "斩风", "孤鸿", "落星"]),
    "cyber": ("赛博霓虹", ["零号", "红莲", "银翼", "暗影"]),
    "scholar": ("文人四雅", ["清风", "明月", "寒竹", "幽兰"]),
    "izakaya": ("深夜雀馆", ["摸切侠", "立直狂", "副露王", "避四仙"]),
}
SEAT_CODENAMES = CODENAME_STYLES["spirit"][1]


def resolve_seat_codenames(style: str = "random") -> list[str]:
    if style in CODENAME_STYLES:
        return list(CODENAME_STYLES[style][1])
    chosen_key = random.choice(list(CODENAME_STYLES.keys()))
    return list(CODENAME_STYLES[chosen_key][1])

KYOKU_NUM_ZH = {1: "一", 2: "二", 3: "三", 4: "四"}
ENGINE_DISPLAY_NAMES = {
    "human": "你",
    "mortal": "Mortal",
    "akochan": "Akochan",
    "balanced": "攻守均衡",
    "efficiency": "牌效全攻",
    "tsumogiri": "摸切沙包",
}
RYUKYOKU_REASON_ZH = {
    "exhaustive_draw": "荒牌流局",
    "kyuushu_kyuuhai": "九种九牌流局",
    "suufon_renda": "四风连打流局",
    "suukaikan": "四杠散了流局",
    "suucha_riichi": "四家立直流局",
    "sanchaho": "三家和流局",
}
ACTION_TYPE_ZH = {
    ActionType.DISCARD: "打牌",
    ActionType.CHI: "吃",
    ActionType.PON: "碰",
    ActionType.DAIMINKAN: "明杠",
    ActionType.ANKAN: "暗杠",
    ActionType.KAKAN: "加杠",
    ActionType.RIICHI: "立直",
    ActionType.TSUMO: "自摸",
    ActionType.RON: "荣和",
    ActionType.KYUSHU_KYUHAI: "九种九牌",
    ActionType.PASS: "过",
}


def _action_response_priority(atype: ActionType) -> int:
    """Priority among simultaneous responses to another player's discard/kan.
    RON (3) > PON / DAIMINKAN (2) > CHI (1) > PASS (0).
    """
    if atype == ActionType.RON:
        return 3
    if atype in (ActionType.PON, ActionType.DAIMINKAN):
        return 2
    if atype == ActionType.CHI:
        return 1
    return 0


def _strip_aka_pai(p: str) -> str:
    return p[:-1] if len(p) == 3 and p[0] == "5" and p[2] == "r" else p


def _strip_aka_event(ev: dict[str, Any]) -> dict[str, Any]:
    out = dict(ev)
    if isinstance(out.get("pai"), str):
        out["pai"] = _strip_aka_pai(out["pai"])
    if isinstance(out.get("dora_marker"), str):
        out["dora_marker"] = _strip_aka_pai(out["dora_marker"])
    if isinstance(out.get("consumed"), list):
        out["consumed"] = [_strip_aka_pai(x) if isinstance(x, str) else x for x in out["consumed"]]
    if isinstance(out.get("tehais"), list):
        out["tehais"] = [
            [_strip_aka_pai(x) if isinstance(x, str) else x for x in h] if isinstance(h, list) else h
            for h in out["tehais"]
        ]
    return out


def mask_event_for_player(ev: dict[str, Any], player_id: int, *, strip_aka: bool = False) -> dict[str, Any]:
    """Produce the exact MJAI event visible to `player_id` (hiding opponent private tiles)."""
    t = ev.get("type")
    if t == "start_kyoku":
        masked = dict(ev)
        tehais = ev.get("tehais") or []
        masked["tehais"] = [
            list(tehais[p]) if p == player_id else ["?"] * len(tehais[p])
            for p in range(len(tehais))
        ]
        return _strip_aka_event(masked) if strip_aka else masked
    if t == "tsumo" and ev.get("actor") != player_id:
        return {"type": "tsumo", "actor": ev["actor"], "pai": "?"}
    return _strip_aka_event(ev) if strip_aka else ev


def format_kyoku_label(round_wind: str, kyoku_num: int) -> str:
    w = WIND_NAMES_ZH.get(round_wind, round_wind)
    n = KYOKU_NUM_ZH.get(kyoku_num, str(kyoku_num))
    return f"{w}{n}局"


def _build_rule_config(preset: str, mode: str) -> RuleConfig:
    return build_rust_rule_for_preset(preset, mode)


def _calc_tier_label(han: int, fu: int, yakuman: bool, kiriage: bool = False) -> str:
    if yakuman:
        if han >= 52:
            return "四倍役满"
        if han >= 39:
            return "三倍役满"
        return "双倍役满" if han >= 26 else "役满"
    if han >= 13:
        return "累计役满"
    if han >= 11:
        return "三倍满"
    if han >= 8:
        return "倍满"
    if han >= 6:
        return "跳满"
    if han >= 5 or (han == 4 and fu >= 40) or (han == 3 and fu >= 70):
        return "满贯"
    if kiriage and ((han == 4 and fu == 30) or (han == 3 and fu == 60)):
        return "满贯"
    return ""


def _meld_type_str(mt: Any) -> str:
    if isinstance(mt, str):
        return mt.lower()
    if mt == MeldType.Chi:
        return "chi"
    if mt == MeldType.Pon:
        return "pon"
    if mt == MeldType.Ankan:
        return "ankan"
    if mt == MeldType.Kakan:
        return "kakan"
    if mt == MeldType.Daiminkan:
        return "daiminkan"
    return str(mt).lower()


def _match_mjai_to_legal(obs: Any, mjai: dict[str, Any]) -> Any:
    """Safely map an engine's MJAI decision to a legal riichienv.Action."""
    legal = obs.legal_actions()
    if not legal:
        return None

    # 1. Native riichienv matcher
    try:
        matched = obs.select_action_from_mjai(json.dumps(mjai))
        if matched is not None:
            return matched
    except Exception:
        pass

    # 2. Normalized key matcher
    target_key = normalize_mjai_key(mjai)
    for a in legal:
        try:
            am = json.loads(a.to_mjai())
            if normalize_mjai_key(am) == target_key:
                return a
        except Exception:
            pass

    # 3. Type + tile fallback (handles aka/non-aka mismatch or kan variants)
    t = mjai.get("type", "none")
    pai = mjai.get("pai")
    for a in legal:
        try:
            am = json.loads(a.to_mjai())
            at = am.get("type")
            if t == "dahai" and at == "dahai":
                if pai and am.get("pai", "").rstrip("r") == pai.rstrip("r"):
                    return a
            elif t == "hora" and at == "hora":
                return a
            elif t == "reach" and at == "reach":
                return a
            elif t == "pon" and at == "pon":
                return a
            elif t == "chi" and at == "chi":
                return a
            elif t in ("ankan", "kakan", "daiminkan", "kan") and at in ("ankan", "kakan", "daiminkan"):
                return a
            elif t == "ryukyoku" and at == "ryukyoku":
                return a
            elif t == "none" and at == "none":
                return a
        except Exception:
            pass

    # 4. Safe last-resort fallback: pass if available, else first discard, else legal[0]
    for a in legal:
        if a.action_type == ActionType.PASS:
            return a
    for a in legal:
        if a.action_type == ActionType.DISCARD:
            return a
    return legal[0]


def _legal_action_to_item(idx: int, act: Any) -> LegalActionItem:
    raw_mjai = json.loads(act.to_mjai())
    atype = act.action_type
    tile_str = tid_to_mjai(act.tile) if act.tile is not None else raw_mjai.get("pai")
    consume_strs = [tid_to_mjai(t) for t in (act.consume_tiles or [])]
    if not consume_strs and raw_mjai.get("consumed"):
        consume_strs = list(raw_mjai["consumed"])

    zh_type = ACTION_TYPE_ZH.get(atype, str(atype))
    if atype == ActionType.DISCARD and tile_str:
        label = f"打 {TILE_LABEL_ZH.get(tile_str, tile_str)}"
    elif atype == ActionType.CHI and consume_strs:
        label = f"吃 ({'·'.join(TILE_LABEL_ZH.get(c, c) for c in consume_strs)})"
    elif atype == ActionType.PON:
        label = f"碰 {TILE_LABEL_ZH.get(tile_str or '', tile_str or '')}".strip()
    elif atype in (ActionType.ANKAN, ActionType.KAKAN, ActionType.DAIMINKAN):
        p = tile_str or (consume_strs[0] if consume_strs else "")
        label = f"{zh_type} {TILE_LABEL_ZH.get(p, p)}".strip()
    else:
        label = zh_type

    return LegalActionItem(
        index=idx,
        type=raw_mjai.get("type", str(atype).lower()),
        label=label,
        tile=tile_str,
        tile_id=act.tile,
        consume_tiles=consume_strs,
        mjai=raw_mjai,
        action_key=normalize_mjai_key(raw_mjai),
    )


class GameSession:
    def __init__(
        self,
        config: GameConfig,
        *,
        prebuilt_env: Optional[tuple[Any, dict[int, Any]]] = None,
        prior_mjai_log: Optional[list[dict[str, Any]]] = None,
        player_names_override: Optional[list[str]] = None,
        game_id_override: Optional[str] = None,
        persist_checkpoint: bool = True,
        persist_replay: bool = True,
        arcade_info: Optional[dict[str, Any]] = None,
        k_session_id: Optional[str] = None,
        k_rules: Optional[KRulesConfig] = None,
        first_dealer_override: Optional[int] = None,
        league_id: Optional[str] = None,
        league_round: Optional[int] = None,
        league_player_ids: Optional[list[str]] = None,
    ):
        self.game_id = game_id_override or uuid.uuid4().hex[:10]
        self.config = config
        self._akadora: bool = bool(_build_rule_config(config.rule_preset, config.mode).akadora)
        self.persist_checkpoint = persist_checkpoint
        self.persist_replay = persist_replay
        self.arcade_info: Optional[dict[str, Any]] = dict(arcade_info) if arcade_info else None
        self.k_session_id: Optional[str] = k_session_id
        self.k_rules: Optional[KRulesConfig] = k_rules
        self._k_settled: bool = False
        self._last_tobi_winner: Optional[int] = None
        self._last_tobi_loser: Optional[int] = None
        self.league_id: Optional[str] = league_id
        self.league_round: Optional[int] = league_round
        self.league_player_ids: Optional[list[str]] = list(league_player_ids) if league_player_ids else None
        self._league_settled: bool = False
        self.created_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        if prebuilt_env is not None:
            self.env, self.obs_dict = prebuilt_env
        else:
            env_kwargs: dict[str, Any] = {
                "game_mode": config.mode,
                "seed": str(config.seed) if config.seed is not None else None,
                "rule": _build_rule_config(config.rule_preset, config.mode),
                "random_first_dealer": config.random_first_dealer,
            }
            if first_dealer_override is not None:
                env_kwargs["first_dealer"] = int(first_dealer_override) % 4
            self.env = riichi_engine.RiichiEnv(**env_kwargs)
            self.obs_dict = self.env.reset()
        self._mjai_log: list[dict[str, Any]] = list(prior_mjai_log) if prior_mjai_log else []
        self._env_log_cursor: int = 0
        self._sync_mjai_log()
        if self.league_id and self.league_round:
            league_store.init_human_table_live_snapshot(
                self.league_id,
                self.league_round,
                scores=list(self.env.scores()),
                first_dealer=int(self.env.oya),
            )
        self.step_id = 0
        self.status: str = "playing"  # playing | round_end | game_end
        self._ai_game_mode = "4p-red-half" if config.mode == "4p-red-half" else "4p-red-east"

        # Clean 4-seat codenames from chosen or random style pack
        if player_names_override and len(player_names_override) == 4:
            self.player_names = list(player_names_override)
        else:
            pack = resolve_seat_codenames(config.codename_style)
            self.player_names = [
                f"{pack[seat]}(你)" if seat == config.human_seat else pack[seat]
                for seat in range(4)
            ]

        # Seat engines & MJAI cursors
        self.seat_engines: list[Optional[BaseSeatEngine]] = [None, None, None, None]
        self.seat_cursors: list[int] = [0, 0, 0, 0]
        # Per-step cache of pre-evaluated AI actions & higher-priority override (Ron > Pon/Kan > Chi)
        self._precomputed_ai_actions: dict[int, Any] = {}
        self._pending_ai_override: Optional[dict[int, Any]] = None
        for seat in range(4):
            if seat != config.human_seat:
                eid = config.seat_engines[seat]
                try:
                    self.seat_engines[seat] = create_seat_engine(
                        eid, player_id=seat, game_mode=self._ai_game_mode, akadora=self._akadora
                    )
                except Exception:
                    self.seat_engines[seat] = create_seat_engine(
                        "balanced", player_id=seat, game_mode=self._ai_game_mode, akadora=self._akadora
                    )

        # Coach engine (lazily created & evaluated under _coach_lock, never blocking gameplay _lock!)
        self.coach_engine_id = config.coach_engine
        self.coach_mode = config.coach_mode
        self.coach: Optional[BaseSeatEngine] = None
        self._active_coach_engine_id: Optional[str] = None
        self.coach_cursor = 0
        self.current_coach_advice: Optional[CoachAdvice] = None
        self._coach_cache: dict[tuple[int, str], CoachAdvice] = {}
        self._coach_gen = 0
        self._coach_lock = asyncio.Lock()
        self._coach_task: Optional[asyncio.Task[Any]] = None

        # River / discard tracking from mjai_log (captures tsumogiri, riichi, called flags accurately)
        self.rivers: list[list[DiscardItem]] = [[], [], [], []]
        self.riichi_pending_flag: list[bool] = [False, False, False, False]
        self.kyoku_start_scores: list[int] = [25000, 25000, 25000, 25000]
        self.kyoku_riichi_spent: list[int] = [0, 0, 0, 0]
        self.mjai_parsed_idx = 0
        self.banner_seq = 0
        self.last_banner: Optional[dict[str, Any]] = None
        self._last_step_was_call = False
        self._last_broadcast_ts = time.monotonic()
        self.round_summary: Optional[RoundSummary] = None
        self.frozen_state: Optional[TableState] = None
        self.game_summary: Optional[GameSummary] = None
        self.replay_saved = False

        # Tenhou-style toggles (Chinese UI)
        self.tenhou_toggles = {"auto_win": False, "no_call": False, "auto_tsumogiri": False}

        # Sync initial kyoku events & write initial checkpoint
        self._sync_rivers_from_log()
        self._save_checkpoint()

        # Background AI driver coordination
        self._ws_send: Optional[Callable[[dict[str, Any]], Coroutine[Any, Any, None]]] = None
        self._loop_task: Optional[asyncio.Task[Any]] = None
        self._lock = asyncio.Lock()
        self._closed = False

    def _sync_mjai_log(self) -> None:
        env_len = self.env.mjai_log_len()
        if env_len > self._env_log_cursor:
            raw = self.env.mjai_log_slice_json(self._env_log_cursor)
            chunk = json.loads(raw)
            # Avoid duplicate start_game when resuming with prior_mjai_log
            if self._mjai_log and chunk and chunk[0].get("type") == "start_game":
                chunk = chunk[1:]
            self._mjai_log.extend(chunk)
            self._env_log_cursor = env_len

    def _save_checkpoint(self) -> None:
        if not self.persist_checkpoint or self.config.human_seat < 0:
            return
        if self.status == "game_end" or self.env.done():
            self._clear_checkpoint_if_mine()
            return
        try:
            rw, knum, honba, rsticks, oya = self._current_round_meta()
            payload = {
                "game_id": self.game_id,
                "saved_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                "status": self.status,
                "config": self.config.model_dump(),
                "player_names": self.player_names,
                "kyoku_label": format_kyoku_label(rw, knum),
                "round_wind_int": int(self.env.round_wind),
                "kyoku_idx": int(self.env.kyoku_idx),
                "oya": oya,
                "honba": honba,
                "riichi_sticks": rsticks,
                "first_dealer": int(self.env.first_dealer),
                "scores": list(self.env.scores()),
                "kyoku_start_scores": list(self.kyoku_start_scores),
                "remaining_tiles": int(self.env.remaining_tiles),
                "step_id": self.step_id,
                "wall_tiles": [int(t) for t in self.env.wall_tiles],
                "tenhou_toggles": dict(self.tenhou_toggles),
                "events": self._mjai_log,
            }
            tmp = CHECKPOINT_PATH.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, CHECKPOINT_PATH)
        except Exception:
            pass

    def _clear_checkpoint_if_mine(self) -> None:
        try:
            if CHECKPOINT_PATH.exists():
                cur = json.loads(CHECKPOINT_PATH.read_text(encoding="utf-8"))
                if cur.get("game_id") == self.game_id:
                    CHECKPOINT_PATH.unlink(missing_ok=True)
        except Exception:
            pass

    def _sync_rivers_from_log(self, up_to: Optional[int] = None) -> None:
        log = self._mjai_log
        end = len(log) if up_to is None else min(up_to, len(log))
        while self.mjai_parsed_idx < end:
            ev = log[self.mjai_parsed_idx]
            self.mjai_parsed_idx += 1
            t = ev.get("type")
            if t == "start_kyoku":
                self.rivers = [[], [], [], []]
                self.riichi_pending_flag = [False, False, False, False]
                self.kyoku_riichi_spent = [0, 0, 0, 0]
                if ev.get("scores"):
                    self.kyoku_start_scores = [int(x) for x in ev["scores"]]
            elif t == "reach":
                actor = ev.get("actor", 0)
                self.riichi_pending_flag[actor] = True
                self.banner_seq += 1
                self.last_banner = {"id": self.banner_seq, "seat": actor, "text": "立直", "kind": "riichi", "step_id": self.step_id}
                self._last_step_was_call = True
            elif t == "reach_accepted":
                actor = ev.get("actor", 0)
                self.kyoku_riichi_spent[actor] += 1000
            elif t == "dahai":
                actor = ev.get("actor", 0)
                is_riichi_tile = self.riichi_pending_flag[actor]
                self.riichi_pending_flag[actor] = False
                self.rivers[actor].append(
                    DiscardItem(
                        pai=ev["pai"],
                        tsumogiri=bool(ev.get("tsumogiri", False)),
                        is_riichi=is_riichi_tile,
                        called=False,
                    )
                )
            elif t in ("chi", "pon", "daiminkan"):
                actor = ev.get("actor", 0)
                target = ev.get("target")
                if target is not None and self.rivers[target]:
                    self.rivers[target][-1].called = True
                zh = {"chi": "吃", "pon": "碰", "daiminkan": "明杠"}[t]
                self.banner_seq += 1
                self.last_banner = {"id": self.banner_seq, "seat": actor, "text": zh, "kind": t, "step_id": self.step_id}
                self._last_step_was_call = True
            elif t in ("ankan", "kakan"):
                actor = ev.get("actor", 0)
                zh = {"ankan": "暗杠", "kakan": "加杠"}[t]
                self.banner_seq += 1
                self.last_banner = {"id": self.banner_seq, "seat": actor, "text": zh, "kind": t, "step_id": self.step_id}
                self._last_step_was_call = True
            elif t == "hora":
                actor = ev.get("actor", 0)
                zh = "自摸" if ev.get("tsumo") or ev.get("target") == actor else "荣和"
                self.banner_seq += 1
                self.last_banner = {"id": self.banner_seq, "seat": actor, "text": zh, "kind": "hora", "step_id": self.step_id}
                self._last_step_was_call = True

    def _disp_pai(self, pai: str) -> str:
        return pai[:-1] if (not self._akadora and pai.endswith("r")) else pai

    def _current_round_meta(self) -> tuple[str, int, int, int, int]:
        """Return (round_wind_str, kyoku_num_1_to_4, honba, riichi_sticks, oya)."""
        wind_map = {0: "E", 1: "S", 2: "W", 3: "N"}
        rw = wind_map.get(int(self.env.round_wind), "E")
        knum = int(self.env.kyoku_idx) + 1
        return rw, knum, int(self.env.honba), int(self.env.riichi_sticks), int(self.env.oya)

    def _build_table_state(self, reveal_all: bool = False) -> TableState:
        if self.status == "round_end" and self.frozen_state is not None:
            # Keep coach_mode / toggles live even while paused on round_end
            self.frozen_state.coach_engine = self.coach_engine_id
            self.frozen_state.coach_mode = self.coach_mode
            self.frozen_state.tenhou_toggles = dict(self.tenhou_toggles)
            return self.frozen_state

        rw, knum, honba, rsticks, oya = self._current_round_meta()
        kyoku_label = format_kyoku_label(rw, knum)
        dora_inds = [self._disp_pai(tid_to_mjai(t)) for t in self.env.dora_indicators]
        dora_tiles = [dora_from_indicator(ind) for ind in dora_inds]
        scores = list(self.env.scores())
        remaining = int(self.env.remaining_tiles)

        human_seat = self.config.human_seat
        human_obs = self.obs_dict.get(human_seat) if (human_seat >= 0 and self.status == "playing") else None

        players: list[SeatView] = []
        for seat in range(4):
            wind = SEAT_WINDS[(seat - oya) % 4]
            show_hand = reveal_all or seat == human_seat or human_seat < 0 or self.status != "playing"
            raw_hand = list(self.env.hands[seat])
            drawn_tid = self.env.drawn_tile if (seat == int(self.env.current_player) and len(raw_hand) % 3 == 2) else None

            hand_items: list[TileItem] = []
            drawn_item: Optional[TileItem] = None
            if show_hand:
                rem = list(raw_hand)
                if drawn_tid is not None and drawn_tid in rem:
                    rem.remove(drawn_tid)
                    dpai = self._disp_pai(tid_to_mjai(drawn_tid))
                    drawn_item = TileItem(tid=drawn_tid, pai=dpai, is_red=is_red_five(dpai))
                rem_pairs = [(tid, self._disp_pai(tid_to_mjai(tid))) for tid in rem]
                rem_pairs.sort(key=lambda x: tile_sort_key(x[1]))
                hand_items = [TileItem(tid=tid, pai=p, is_red=is_red_five(p)) for tid, p in rem_pairs]

            meld_items: list[MeldItem] = []
            for m in self.env.melds[seat]:
                mtiles = [self._disp_pai(tid_to_mjai(t)) for t in m.tiles]
                ctile = self._disp_pai(tid_to_mjai(m.called_tile)) if m.called_tile is not None else None
                meld_items.append(
                    MeldItem(
                        type=_meld_type_str(m.meld_type),
                        tiles=mtiles,
                        called_tile=ctile,
                        from_who=m.from_who,
                        opened=bool(m.opened),
                    )
                )

            disp_discards = (
                [
                    DiscardItem(
                        pai=self._disp_pai(d.pai),
                        tsumogiri=d.tsumogiri,
                        is_riichi=d.is_riichi,
                        called=d.called,
                    )
                    for d in self.rivers[seat]
                ]
                if not self._akadora
                else list(self.rivers[seat])
            )

            players.append(
                SeatView(
                    seat=seat,
                    name=self.player_names[seat],
                    engine_id="human" if seat == human_seat else self.config.seat_engines[seat],
                    wind=wind,
                    score=scores[seat],
                    is_oya=(seat == oya),
                    is_riichi=bool(self.env.riichi_declared[seat]),
                    hand_count=len(raw_hand),
                    hand=hand_items,
                    drawn_tile=drawn_item,
                    discards=disp_discards,
                    melds=meld_items,
                )
            )

        legal_items: list[LegalActionItem] = []
        discard_hints: dict[str, dict[str, Any]] = {}
        shanten = 0
        is_tenpai = False
        waits: list[dict[str, Any]] = []
        furiten_status: Optional[dict[str, Any]] = None

        if human_seat >= 0:
            my_hand_tids = list(self.env.hands[human_seat])
            my_hand_mjai = [tid_to_mjai(t) for t in my_hand_tids]
            all_disc_mjai = [[d.pai for d in r] for r in self.rivers]
            all_meld_mjai = [[m.tiles for m in p.melds] for p in players]
            visible = count_visible_t34(my_hand_mjai, all_disc_mjai, all_meld_mjai, dora_inds)

            if human_obs is not None and self._pending_ai_override is None:
                raw_legal = human_obs.legal_actions()
                legal_items = [_legal_action_to_item(i, a) for i, a in enumerate(raw_legal)]
                discard_tids = [a.tile for a in raw_legal if a.action_type == ActionType.DISCARD and a.tile is not None]
                if discard_tids and len(my_hand_tids) % 3 == 2:
                    discard_hints = compute_discard_hints(my_hand_tids, discard_tids, len(self.env.melds[human_seat]), visible)
                    # Attach Rust-verified tenpai furiten / no-yaku pre-discard warnings
                    try:
                        dw_map = json.loads(self.env.discard_tenpai_warnings_json(human_seat))
                        for pai_key, warn in dw_map.items():
                            if pai_key in discard_hints:
                                discard_hints[pai_key]["would_be_furiten"] = bool(warn.get("would_be_furiten", False))
                                discard_hints[pai_key]["furiten_tiles"] = list(warn.get("furiten_tiles") or [])
                                discard_hints[pai_key]["yaku_status"] = str(warn.get("yaku_status", "ok"))
                                discard_hints[pai_key]["no_yaku_tiles"] = list(warn.get("no_yaku_tiles") or [])
                    except Exception:
                        pass
                    # Best shanten achievable after a discard
                    if not self._akadora:
                        for k_pai, v_hint in list(discard_hints.items()):
                            if k_pai.endswith("r") and k_pai[:-1] not in discard_hints:
                                discard_hints[k_pai[:-1]] = v_hint
                    if discard_hints:
                        shanten = min(h["shanten"] for h in discard_hints.values())
                        is_tenpai = shanten == 0
                elif len(my_hand_tids) % 3 == 1:
                    shanten, waits = compute_shanten_and_waits(my_hand_tids, len(self.env.melds[human_seat]), visible)
                    is_tenpai = shanten == 0
            elif len(my_hand_tids) % 3 == 1:
                shanten, waits = compute_shanten_and_waits(my_hand_tids, len(self.env.melds[human_seat]), visible)
                is_tenpai = shanten == 0

            # Query exact Rust furiten (discard / temp / riichi) & per-wait yaku readiness
            try:
                raw_fur = json.loads(self.env.furiten_status_json(human_seat))
            except Exception:
                raw_fur = None

            if isinstance(raw_fur, dict) and raw_fur.get("is_tenpai"):
                detail_by_tile = {d["tile"]: d for d in (raw_fur.get("wait_details") or [])}
                for w in waits:
                    info = detail_by_tile.get(w["tile"])
                    if info:
                        w["ron_has_yaku"] = bool(info.get("ron_has_yaku", True))
                        w["tsumo_has_yaku"] = bool(info.get("tsumo_has_yaku", True))
                        w["in_discards"] = bool(info.get("in_discards", False))

                is_fur = bool(raw_fur.get("is_furiten", False))
                disc_fur = bool(raw_fur.get("discard_furiten", False))
                temp_fur = bool(raw_fur.get("temp_furiten", False))
                riichi_fur = bool(raw_fur.get("riichi_furiten", False))
                disc_tiles: list[str] = list(raw_fur.get("discard_furiten_tiles") or [])
                temp_tile = raw_fur.get("temp_furiten_tile")
                temp_reason = str(raw_fur.get("temp_furiten_reason") or "")
                riichi_tile = raw_fur.get("riichi_furiten_tile")

                fur_tags: list[str] = []
                fur_details: list[str] = []
                if riichi_fur:
                    fur_tags.append("立直振听")
                    rt_zh = f"（过牌 {tile_zh(riichi_tile)}）" if riichi_tile else ""
                    fur_details.append(f"立直后过牌{rt_zh}，本局永久不可荣和，仅可自摸")
                if temp_fur and not riichi_fur:
                    fur_tags.append("同巡振听")
                    tt_zh = tile_zh(temp_tile) if temp_tile else "听牌"
                    if temp_reason == "passed_ron":
                        fur_details.append(f"本巡能胡未胡（过水 {tt_zh}），下次摸牌前不可荣和")
                    elif temp_reason == "no_yaku":
                        fur_details.append(f"本巡 {tt_zh} 无役未能荣和，下次摸牌前不可荣和")
                    else:
                        fur_details.append(f"本巡错过 {tt_zh}，下次摸牌前不可荣和")
                if disc_fur:
                    fur_tags.append("舍牌振听")
                    dt_str = "、".join(tile_zh(t) for t in disc_tiles[:3])
                    fur_details.append(f"牌河曾切听牌 {dt_str}，不可荣和，仅可自摸")

                yaku_st = str(raw_fur.get("yaku_status") or "none")
                no_yaku_tiles: list[str] = list(raw_fur.get("no_yaku_wait_tiles") or [])
                yaku_label = ""
                yaku_detail = ""
                if yaku_st == "no_yaku_open":
                    yaku_label = "副露无役"
                    yaku_detail = "当前无役，荣和与自摸均无法和牌（仅海底/河底/岭上/抢杠例外）"
                elif yaku_st == "no_yaku_closed":
                    yaku_label = "门前无役"
                    yaku_detail = "当前门前无役不可荣和，需立直或自摸才可和牌"
                elif yaku_st == "katagari":
                    ny_str = "、".join(tile_zh(t) for t in no_yaku_tiles[:3])
                    yaku_label = "片听无役"
                    yaku_detail = f"{ny_str} 荣和无役（若他家打出将触发同巡振听）"

                furiten_status = {
                    "is_tenpai": True,
                    "is_furiten": is_fur,
                    "discard_furiten": disc_fur,
                    "discard_furiten_tiles": disc_tiles,
                    "temp_furiten": temp_fur,
                    "temp_furiten_tile": temp_tile,
                    "temp_furiten_reason": temp_reason,
                    "riichi_furiten": riichi_fur,
                    "riichi_furiten_tile": riichi_tile,
                    "furiten_label": "+".join(fur_tags) if fur_tags else "",
                    "furiten_detail": "；".join(fur_details),
                    "yaku_status": yaku_st,
                    "yaku_label": yaku_label,
                    "yaku_detail": yaku_detail,
                    "no_yaku_wait_tiles": no_yaku_tiles,
                }

        advice_to_send = self.current_coach_advice if self.coach_mode == "live" else None

        return TableState(
            game_id=self.game_id,
            status=self.status,  # type: ignore[arg-type]
            mode=self.config.mode,
            rule_preset=self.config.rule_preset,
            wall_hash=self.env.wall_hash,
            step_id=self.step_id,
            round_wind=rw,
            kyoku_number=knum,
            kyoku_label=kyoku_label,
            honba=honba,
            riichi_sticks=rsticks,
            oya=oya,
            remaining_tiles=remaining,
            dora_indicators=dora_inds,
            dora_tiles=dora_tiles,
            human_seat=human_seat,
            current_turn=int(self.env.current_player),
            coach_engine=self.coach_engine_id,
            coach_mode=self.coach_mode,  # type: ignore[arg-type]
            players=players,
            legal_actions=legal_items,
            discard_hints=discard_hints,
            shanten=shanten,
            is_tenpai=is_tenpai,
            waits=waits,
            furiten_status=furiten_status,
            last_banner=self.last_banner,
            round_summary=self.round_summary,
            game_summary=self.game_summary,
            coach_advice=advice_to_send,
            tenhou_toggles=dict(self.tenhou_toggles),
            arcade_info=dict(self.arcade_info) if self.arcade_info else None,
            k_session_info=(
                k_session_store.build_table_k_info(self.k_session_id)
                if self.k_session_id
                else None
            ),
            league_info=(
                league_store.build_table_league_info(self.league_id, self.league_round)
                if (self.league_id and self.league_round)
                else None
            ),
        )

    def get_state(self) -> TableState:
        return self._build_table_state()

    async def _broadcast(self) -> None:
        self._last_broadcast_ts = time.monotonic()
        if self._ws_send is not None and not self._closed:
            try:
                state = self._build_table_state()
                await self._ws_send({"type": "state", "state": state.model_dump()})
            except Exception:
                pass

    async def attach_ws(self, send_fn: Callable[[dict[str, Any]], Coroutine[Any, Any, None]]) -> None:
        async with self._lock:
            self._ws_send = send_fn
            if self._pending_ai_override is None:
                self._pending_ai_override = await self._check_higher_priority_ai_override()
            await self._broadcast()
        self._ensure_driver_running()

    def detach_ws(self, send_fn: Callable[[dict[str, Any]], Coroutine[Any, Any, None]]) -> None:
        if self._ws_send is send_fn:
            self._ws_send = None

    def _ensure_driver_running(self) -> None:
        if self._loop_task is None or self._loop_task.done():
            self._loop_task = asyncio.create_task(self._advance_until_human())

    async def _feed_seat_engine(self, seat: int, need_action: bool, obs: Any = None) -> Optional[EngineDecision]:
        eng = self.seat_engines[seat]
        if eng is None:
            return None
        log = self._mjai_log
        cursor = self.seat_cursors[seat]
        new_evs = [mask_event_for_player(ev, seat, strip_aka=(not self._akadora)) for ev in log[cursor:]]
        self.seat_cursors[seat] = len(log)
        try:
            return await eng.feed_events(new_evs, need_action=need_action, obs=obs)
        except Exception:
            # Fallback to builtin balanced for this turn if external engine errors
            fb = create_seat_engine("balanced", player_id=seat, game_mode=self._ai_game_mode)
            return await fb.feed_events(new_evs, need_action=need_action, obs=obs)

    async def _get_ai_action_for_step(self, pid: int, obs: Any) -> Any:
        """Query an AI seat at most once per step_id so its MJAI cursor is never fed duplicates."""
        if pid in self._precomputed_ai_actions:
            return self._precomputed_ai_actions[pid]
        dec = await self._feed_seat_engine(pid, need_action=True, obs=obs)
        act = _match_mjai_to_legal(obs, dec.action_mjai if dec else {"type": "none"})
        self._precomputed_ai_actions[pid] = act
        return act

    async def _check_higher_priority_ai_override(self) -> Optional[dict[int, Any]]:
        """Skip prompting human for lower-priority calls (Chi/Pon/Daiminkan) when another AI
        has a strictly higher-priority action (Ron > Pon/Daiminkan > Chi) AND chooses to take it.
        Never suppresses when human can Ron, Tsumo, Discard, or take a self-turn action.
        """
        if self.status != "playing" or self.env.done():
            return None
        human_seat = self.config.human_seat
        if human_seat < 0 or human_seat not in self.obs_dict or len(self.obs_dict) <= 1:
            return None

        human_legal = self.obs_dict[human_seat].legal_actions()
        if not human_legal:
            return None

        pass_act = next((a for a in human_legal if a.action_type == ActionType.PASS), None)
        if pass_act is None:
            return None
        non_pass_types = {a.action_type for a in human_legal if a.action_type != ActionType.PASS}
        if not non_pass_types or not non_pass_types.issubset({ActionType.CHI, ActionType.PON, ActionType.DAIMINKAN}):
            return None

        human_max_prio = max(_action_response_priority(t) for t in non_pass_types)

        higher_ai_seats: list[tuple[int, int]] = []
        for pid, obs in self.obs_dict.items():
            if pid == human_seat:
                continue
            ai_legal = obs.legal_actions()
            if not ai_legal:
                continue
            ai_max_prio = max(_action_response_priority(a.action_type) for a in ai_legal)
            if ai_max_prio > human_max_prio:
                higher_ai_seats.append((ai_max_prio, pid))

        if not higher_ai_seats:
            return None

        higher_ai_seats.sort(key=lambda x: -x[0])
        has_override = False
        for _, pid in higher_ai_seats:
            act = await self._get_ai_action_for_step(pid, self.obs_dict[pid])
            if act is not None and _action_response_priority(act.action_type) > human_max_prio:
                has_override = True

        if not has_override:
            return None

        chosen_actions: dict[int, Any] = {human_seat: pass_act}
        for pid, obs in self.obs_dict.items():
            if pid == human_seat:
                continue
            chosen_actions[pid] = await self._get_ai_action_for_step(pid, obs)
        return chosen_actions

    def _slice_events_for_fresh_coach(self, log: list[dict[str, Any]], engine_id: str) -> list[dict[str, Any]]:
        """Avoid replaying earlier completed kyokus into Monte-Carlo engines (Akochan) when coach starts mid-match."""
        if engine_id.startswith("akochan"):
            last_sk: Optional[int] = None
            for i in range(len(log) - 1, -1, -1):
                if log[i].get("type") == "start_kyoku":
                    last_sk = i
                    break
            if last_sk is not None and last_sk > 1:
                return [{"type": "start_game"}, *log[last_sk:]]
        return list(log)

    async def _ensure_coach_engine(self, engine_id: str, human_seat: int) -> Optional[BaseSeatEngine]:
        """Create or swap coach engine lazily. Caller MUST hold self._coach_lock and MUST NOT hold self._lock."""
        if self.coach is not None and self._active_coach_engine_id == engine_id:
            return self.coach
        if self.coach is not None:
            try:
                await self.coach.close()
            except Exception:
                pass
            self.coach = None
            self._active_coach_engine_id = None
            self.coach_cursor = 0

        def _build() -> tuple[str, BaseSeatEngine]:
            try:
                eng = create_seat_engine(
                    engine_id,
                    player_id=human_seat,
                    game_mode=self._ai_game_mode,
                    akadora=self._akadora,
                )
                return engine_id, eng
            except Exception:
                eng = create_seat_engine(
                    "balanced",
                    player_id=human_seat,
                    game_mode=self._ai_game_mode,
                    akadora=self._akadora,
                )
                return "balanced", eng

        actual_id, eng = await asyncio.to_thread(_build)
        self.coach = eng
        self._active_coach_engine_id = actual_id
        self.coach_cursor = 0
        return eng

    async def _compute_coach_advice(self, force: bool = False) -> Optional[CoachAdvice]:
        """Compute coach advice WITHOUT holding self._lock during engine load/inference,
        so human actions (碰/吃/杠/立直/过/打牌) are never blocked by AI Coach computation.
        """
        if self._closed:
            return None

        async with self._coach_lock:
            async with self._lock:
                human_seat = self.config.human_seat
                if self._closed or human_seat < 0 or self.status != "playing":
                    return None
                if self._pending_ai_override is not None:
                    return None
                human_obs = self.obs_dict.get(human_seat)
                if human_obs is None or not self.coach_engine_id:
                    return None
                if not force and self.coach_mode != "live":
                    return None

                snap_step = self.step_id
                snap_engine_id = self.coach_engine_id
                snap_gen = self._coach_gen
                cache_key = (snap_step, snap_engine_id)
                if cache_key in self._coach_cache:
                    cached = self._coach_cache[cache_key]
                    self.current_coach_advice = cached
                    return cached

                snap_log = list(self._mjai_log)
                snap_hand = list(self.env.hands[human_seat])
                strip_aka = not self._akadora

            coach = await self._ensure_coach_engine(snap_engine_id, human_seat)
            if coach is None:
                return None

            used_engine_id = coach.engine_id
            used_engine_name = coach.name
            decision: Optional[EngineDecision] = None

            if self.coach_cursor == 0:
                slice_raw = self._slice_events_for_fresh_coach(snap_log, used_engine_id)
                feed_evs = [mask_event_for_player(ev, human_seat, strip_aka=strip_aka) for ev in slice_raw]
            elif self.coach_cursor < len(snap_log):
                feed_evs = [
                    mask_event_for_player(ev, human_seat, strip_aka=strip_aka)
                    for ev in snap_log[self.coach_cursor :]
                ]
            else:
                feed_evs = []

            try:
                if feed_evs:
                    decision = await coach.feed_events(feed_evs, need_action=True, obs=human_obs)
                    self.coach_cursor = len(snap_log)
                else:
                    # Re-sync cleanly if cursor was already at end (never silently swap engines!)
                    await coach.close()
                    self.coach = None
                    self._active_coach_engine_id = None
                    self.coach_cursor = 0
                    coach = await self._ensure_coach_engine(snap_engine_id, human_seat)
                    if coach is not None:
                        slice_raw = self._slice_events_for_fresh_coach(snap_log, coach.engine_id)
                        full_evs = [mask_event_for_player(ev, human_seat, strip_aka=strip_aka) for ev in slice_raw]
                        decision = await coach.feed_events(full_evs, need_action=True, obs=human_obs)
                        self.coach_cursor = len(snap_log)
                        used_engine_id = coach.engine_id
                        used_engine_name = coach.name
            except asyncio.CancelledError:
                if self.coach is not None:
                    try:
                        await self.coach.close()
                    except Exception:
                        pass
                    self.coach = None
                    self._active_coach_engine_id = None
                    self.coach_cursor = 0
                raise
            except Exception:
                if self.coach is not None:
                    try:
                        await self.coach.close()
                    except Exception:
                        pass
                    self.coach = None
                    self._active_coach_engine_id = None
                    self.coach_cursor = 0
                decision = None

            if decision is None or not decision.candidates:
                # Explicit fallback — NEVER mislabel builtin advice under Mortal/Akochan's name!
                fb = create_seat_engine(
                    "balanced",
                    player_id=human_seat,
                    game_mode=self._ai_game_mode,
                    akadora=self._akadora,
                )
                decision = await fb.feed_events([], need_action=True, obs=human_obs)
                used_engine_id = "balanced"
                used_engine_name = f"{used_engine_name}（此局面由内置兜底）"

            if decision is None:
                return None

            sh = int(riichi_engine.calculate_shanten(snap_hand)) if len(snap_hand) % 3 == 1 else 0
            if len(snap_hand) % 3 == 2:
                sh = min(
                    int(riichi_engine.calculate_shanten(snap_hand[:i] + snap_hand[i + 1 :]))
                    for i in range(len(snap_hand))
                )

            best_cand = decision.candidates[0] if decision.candidates else None
            advice = CoachAdvice(
                engine_id=used_engine_id,
                engine_name=used_engine_name,
                step_id=snap_step,
                best_action_key=best_cand.action_key if best_cand else normalize_mjai_key(decision.action_mjai),
                best_label=best_cand.label if best_cand else format_mjai_action_label(decision.action_mjai),
                candidates=decision.candidates,
                shanten=sh,
                note=decision.note,
                elapsed_ms=decision.elapsed_ms,
            )

            async with self._lock:
                if self._closed or self.step_id != snap_step or self._coach_gen != snap_gen:
                    return None
                if self.status != "playing":
                    return None
                self._coach_cache[(snap_step, snap_engine_id)] = advice
                self._coach_cache[(snap_step, used_engine_id)] = advice
                if self.coach_mode == "live" or force:
                    self.current_coach_advice = advice
                return advice

    def _schedule_coach_advice(self, *, cancel_existing: bool = False) -> None:
        if self._closed or self.config.human_seat < 0 or self.coach_mode != "live":
            return
        if cancel_existing and self._coach_task is not None and not self._coach_task.done():
            self._coach_task.cancel()
            self._coach_task = None
        if self._coach_task is not None and not self._coach_task.done():
            return
        self._coach_task = asyncio.create_task(self._run_live_coach_loop())

    async def _run_live_coach_loop(self) -> None:
        try:
            for _ in range(8):
                if self._closed:
                    return
                async with self._lock:
                    human_seat = self.config.human_seat
                    if (
                        self.coach_mode != "live"
                        or self.status != "playing"
                        or human_seat < 0
                        or human_seat not in self.obs_dict
                        or self._pending_ai_override is not None
                        or self.current_coach_advice is not None
                    ):
                        return
                    target_step = self.step_id

                advice = await self._compute_coach_advice(force=False)
                async with self._lock:
                    if self._closed:
                        return
                    if advice is not None and self.step_id == target_step and self.coach_mode == "live":
                        await self._broadcast()
                        return
                    if (
                        self.coach_mode == "live"
                        and self.status == "playing"
                        and self.config.human_seat in self.obs_dict
                        and self._pending_ai_override is None
                        and self.current_coach_advice is None
                        and self.step_id != target_step
                    ):
                        continue
                    return
        except asyncio.CancelledError:
            return
        except Exception:
            import traceback
            traceback.print_exc()
        finally:
            if self._coach_task is asyncio.current_task():
                self._coach_task = None

    async def peek_coach(self) -> Optional[CoachAdvice]:
        advice = await self._compute_coach_advice(force=True)
        if advice is not None:
            async with self._lock:
                if self._ws_send is not None and not self._closed:
                    try:
                        await self._ws_send({"type": "coach", "advice": advice.model_dump()})
                    except Exception:
                        pass
        return advice

    async def build_llm_packet(self) -> dict[str, Any]:
        """Export current live decision point in RDMP v1.0 format (auto-evaluates coach if needed)."""
        async with self._lock:
            need_eval = self.current_coach_advice is None and self.status == "playing"
        if need_eval:
            await self._compute_coach_advice(force=True)
        async with self._lock:
            advice = self.current_coach_advice
            state = self._build_table_state()
            actor_seat = self.config.human_seat if self.config.human_seat >= 0 else state.current_turn
            cands = [c.model_dump() for c in advice.candidates] if advice else []
            eng_name = advice.engine_name if advice else get_engine_display_name(self.coach_engine_id)
            return build_rdmp_packet(
                mode=state.mode,
                rule_preset=state.rule_preset,
                kyoku_label=state.kyoku_label,
                round_wind=state.round_wind,
                honba=state.honba,
                riichi_sticks=state.riichi_sticks,
                oya=state.oya,
                remaining_tiles=state.remaining_tiles,
                dora_indicators=state.dora_indicators,
                players=[p.model_dump() for p in state.players],
                actor_seat=actor_seat,
                engine_name=eng_name,
                candidates=cands,
                source_label="实时对局指导",
            )

    async def update_coach_settings(self, engine_id: Optional[str] = None, mode: Optional[str] = None) -> TableState:
        should_schedule = False
        cancel_existing = False
        async with self._lock:
            if mode in ("off", "peek", "live"):
                self.coach_mode = mode
            if engine_id and engine_id != self.coach_engine_id and self.config.human_seat >= 0:
                self.coach_engine_id = engine_id
                self._coach_gen += 1
                self.current_coach_advice = None
                cancel_existing = True

            if self.coach_mode == "off":
                cancel_existing = True
                if self._coach_task is not None and not self._coach_task.done():
                    self._coach_task.cancel()
                    self._coach_task = None
            elif (
                self.coach_mode == "live"
                and self.status == "playing"
                and self.config.human_seat in self.obs_dict
                and self._pending_ai_override is None
            ):
                cache_key = (self.step_id, self.coach_engine_id)
                if cache_key in self._coach_cache:
                    self.current_coach_advice = self._coach_cache[cache_key]
                else:
                    self.current_coach_advice = None
                    should_schedule = True

            state = self._build_table_state()
            await self._broadcast()

        if should_schedule:
            self._schedule_coach_advice(cancel_existing=cancel_existing)
        return state

    async def update_tenhou_toggles(self, toggles: dict[str, bool]) -> TableState:
        async with self._lock:
            for k in ("auto_win", "no_call", "auto_tsumogiri"):
                if k in toggles:
                    self.tenhou_toggles[k] = bool(toggles[k])
            await self._broadcast()
        # If toggle can immediately resolve current human turn, trigger it
        self._ensure_driver_running()
        return self._build_table_state()

    def _check_human_auto_action(self, human_obs: Any) -> Optional[tuple[Any, bool]]:
        """Honor automatic post-Riichi tsumogiri AND Tenhou toggles: 自动和牌, 不鸣牌, 自动摸切.
        Returns (action, should_pause_briefly) or None.
        """
        legal = human_obs.legal_actions()
        if not legal:
            return None

        has_win = any(a.action_type in (ActionType.TSUMO, ActionType.RON) for a in legal)

        # 1. Auto win (自动和牌)
        if self.tenhou_toggles.get("auto_win") and has_win:
            for a in legal:
                if a.action_type in (ActionType.TSUMO, ActionType.RON):
                    return a, False

        # 2. Fix #2: Automatic post-Riichi tsumogiri! (Just like Tenhou: once in Riichi, auto-discard drawn tile
        #    unless human can Tsumo, Ron, or Ankan!)
        human_seat = self.config.human_seat
        if human_seat >= 0 and self.env.riichi_declared[human_seat]:
            has_choice = any(
                a.action_type in (ActionType.TSUMO, ActionType.RON, ActionType.ANKAN, ActionType.KAKAN)
                for a in legal
            )
            if not has_choice:
                drawn = human_obs.drawn_tile
                if drawn is not None:
                    for a in legal:
                        if a.action_type == ActionType.DISCARD and a.tile == drawn:
                            return a, True
                if len(legal) == 1 and legal[0].action_type == ActionType.DISCARD:
                    return legal[0], True
                for a in legal:
                    if a.action_type == ActionType.PASS:
                        return a, False

        # 3. No call (不鸣牌): skip chi/pon/daiminkan automatically (NEVER skip Ron!)
        if self.tenhou_toggles.get("no_call"):
            has_pass = any(a.action_type == ActionType.PASS for a in legal)
            has_discard = any(a.action_type == ActionType.DISCARD for a in legal)
            if has_pass and not has_win and not has_discard:
                for a in legal:
                    if a.action_type == ActionType.PASS:
                        return a, False

        # 4. Auto tsumogiri (自动摸切): discard drawn tile unless can win
        if self.tenhou_toggles.get("auto_tsumogiri") and not has_win:
            drawn = human_obs.drawn_tile
            if drawn is not None:
                for a in legal:
                    if a.action_type == ActionType.DISCARD and a.tile == drawn:
                        return a, True
            for a in legal:
                if a.action_type == ActionType.PASS:
                    return a, False

        return None

    def _capture_round_end(
        self,
        pre_riichi_declared: list[bool],
        end_idx: int,
    ) -> None:
        """Build rich Chinese RoundSummary directly from Rust engine's structured RoundResult."""
        self._sync_rivers_from_log(up_to=end_idx)

        raw_rr = self.env.last_round_result_json()
        rr: dict[str, Any] = json.loads(raw_rr) if raw_rr else {}

        wind_map = {0: "E", 1: "S", 2: "W", 3: "N"}
        rr_rw_str = wind_map.get(int(rr.get("round_wind", 0)), "E")
        rr_knum = int(rr.get("kyoku_idx", 0)) + 1
        rr_oya = int(rr.get("oya", 0))
        rr_honba = int(rr.get("honba", 0))
        rr_rsticks = int(rr.get("riichi_sticks", 0))
        kyoku_label = format_kyoku_label(rr_rw_str, rr_knum)
        kind = str(rr.get("kind", "ryukyoku"))
        raw_reason = str(rr.get("reason", ""))
        reason = RYUKYOKU_REASON_ZH.get(raw_reason, raw_reason) if kind == "ryukyoku" else ""

        start_scores = [int(x) for x in rr.get("start_scores", self.kyoku_start_scores)]
        riichi_spent = [int(x) for x in rr.get("riichi_spent", self.kyoku_riichi_spent)]
        deltas = [int(x) for x in rr.get("deltas", [0, 0, 0, 0])]
        scores_after = [int(x) for x in rr.get("scores_after", list(self.env.scores()))]
        net_deltas = [scores_after[i] - start_scores[i] for i in range(4)]
        tenpai_seats = [int(s) for s in rr.get("tenpai_seats", [])]
        wall_hash = str(rr.get("wall_hash", ""))
        kiriage = self.config.rule_preset in ("mleague", "saikouisen")

        winners: list[WinnerDetail] = []
        dora_inds_for_snap: list[str] = []
        for w in rr.get("winners", []):
            seat = int(w["seat"])
            is_oya = bool(w["is_oya"])
            is_tsumo = bool(w["is_tsumo"])
            from_seat = int(w["from_seat"])
            w_tile = self._disp_pai(tid_to_mjai(int(w["winning_tile"])))
            hand_strs = sorted([self._disp_pai(tid_to_mjai(int(t))) for t in w["hand"]], key=tile_sort_key)
            sc = w["score"]
            han = int(sc["han"])
            fu = int(sc["fu"])
            yakuman = bool(sc["yakuman"])
            tsumo_ko = int(sc["tsumo_agari_ko"]) if is_tsumo else 0
            tsumo_oya = int(sc["tsumo_agari_oya"]) if is_tsumo else 0
            base_points = int(sc["base_points"])
            pts = int(w["total_points"])

            if is_tsumo:
                score_text = f"{tsumo_ko}点 ALL" if is_oya else f"{tsumo_ko} / {tsumo_oya}点"
            else:
                score_text = f"{base_points}点"

            tier_label = _calc_tier_label(han, fu, yakuman, kiriage=kiriage)
            meld_items = [
                MeldItem(
                    type=_meld_type_str(m["meld_type"]),
                    tiles=[self._disp_pai(tid_to_mjai(int(t))) for t in m["tiles"]],
                    called_tile=self._disp_pai(tid_to_mjai(int(m["called_tile"])))
                    if m.get("called_tile") is not None
                    else None,
                    from_who=m.get("from_who"),
                    opened=bool(m["opened"]),
                )
                for m in w.get("melds", [])
            ]
            dora_strs = [self._disp_pai(tid_to_mjai(int(t))) for t in w.get("dora_indicators", [])]
            ura_strs = [self._disp_pai(tid_to_mjai(int(t))) for t in w.get("ura_dora_indicators", [])]
            if dora_strs and not dora_inds_for_snap:
                dora_inds_for_snap = dora_strs
            yaku_items = [
                {"name": item["name"], "han": int(item["han"]), "is_dora": bool(item["is_dora"])}
                for item in sc.get("yaku_items", [])
            ]
            local_yaku_items = [
                {
                    "id": int(item["id"]),
                    "name": str(item["name"]),
                    "han_label": str(item.get("han_label", "")),
                    "is_yakuman": bool(item.get("is_yakuman", False)),
                    "description": str(item.get("description", "")),
                }
                for item in sc.get("local_yaku_items", [])
            ]

            winners.append(
                WinnerDetail(
                    seat=seat,
                    name=self.player_names[seat],
                    is_oya=is_oya,
                    is_tsumo=is_tsumo,
                    from_seat=from_seat,
                    winning_tile=w_tile,
                    hand=hand_strs,
                    melds=meld_items,
                    han=han,
                    fu=fu,
                    points=pts,
                    base_points=base_points,
                    tsumo_ko=tsumo_ko,
                    tsumo_oya=tsumo_oya,
                    score_text=score_text,
                    tier_label=tier_label,
                    yaku=yaku_items,
                    local_yaku=local_yaku_items,
                    yakuman=yakuman,
                    dora_indicators=dora_strs,
                    ura_dora_indicators=ura_strs,
                    honba=rr_honba,
                    riichi_sticks=rr_rsticks,
                    is_riichi=bool(w.get("is_riichi", False)),
                    round_wind=rr_rw_str,
                    seat_wind=SEAT_WINDS[int(w.get("seat_wind", (seat - rr_oya) % 4))],
                )
            )

        all_hands_tids: list[list[int]] = [[int(t) for t in h] for h in rr.get("all_hands", [[], [], [], []])]
        all_melds_raw: list[list[dict[str, Any]]] = rr.get("all_melds", [[], [], [], []])
        all_hands = [
            sorted([self._disp_pai(tid_to_mjai(t)) for t in all_hands_tids[p]], key=tile_sort_key)
            for p in range(4)
        ]

        honba_deltas = [0, 0, 0, 0]
        if kind == "hora" and rr_honba > 0 and winners:
            primary = winners[0]
            if primary.is_tsumo:
                honba_each = rr_honba * 100
                for s in range(4):
                    honba_deltas[s] = rr_honba * 300 if s == primary.seat else -honba_each
            else:
                honba_deltas[primary.seat] = rr_honba * 300
                honba_deltas[primary.from_seat] = -rr_honba * 300

        shugi_summary: Optional[dict[str, Any]] = None
        if self.k_session_id and self.k_rules and kind == "hora" and winners:
            shugi_summary = compute_round_shugi(winners, self.k_rules)
            if shugi_summary is not None:
                k_session_store.add_live_shugi(self.k_session_id, shugi_summary["chip_deltas"])
            busted_seats = [s for s in range(4) if scores_after[s] < 0]
            if busted_seats:
                primary_w = winners[0]
                if not primary_w.is_tsumo and primary_w.from_seat in busted_seats:
                    self._last_tobi_loser = primary_w.from_seat
                else:
                    self._last_tobi_loser = min(busted_seats, key=lambda s: scores_after[s])
                self._last_tobi_winner = primary_w.seat

        self.round_summary = RoundSummary(
            kind=kind,  # type: ignore[arg-type]
            reason=reason,
            kyoku_label=kyoku_label,
            honba=rr_honba,
            kyotaku_total=rr_rsticks * 1000,
            start_scores=start_scores,
            riichi_spent=riichi_spent,
            honba_deltas=honba_deltas,
            deltas=deltas,
            net_deltas=net_deltas,
            scores_after=scores_after,
            winners=winners,
            tenpai_seats=tenpai_seats,
            all_hands=all_hands,
            wall_hash=wall_hash,
            shugi_summary=shugi_summary,
        )

        # Record Yaku / Yakuman encyclopedia achievements for human wins (both Arcade & Ranked!)
        if kind == "hora" and self.config.human_seat >= 0:
            human_win = next((w for w in winners if w.seat == self.config.human_seat), None)
            if human_win is not None:
                yaku_names = [str(y.get("name", "")) for y in human_win.yaku if not y.get("is_dora")]
                sc_id = str(self.arcade_info["scenario_id"]) if self.arcade_info else None
                was_unlocked = False
                if sc_id:
                    was_unlocked = sc_id in load_yaku_collection().get("unlocked", {})
                matched_ids = record_yaku_achievement(
                    yaku_names,
                    human_win.points,
                    scenario_id=sc_id,
                    is_arcade=bool(self.arcade_info),
                )
                if self.arcade_info is not None:
                    yaku_set = set(yaku_names)
                    hit_target = bool(yaku_set.intersection(self.arcade_info.get("target_yaku", [])))
                    hit_perfect = bool(yaku_set.intersection(self.arcade_info.get("perfect_yaku", [])))
                    self.arcade_info["achieved_target"] = hit_target
                    self.arcade_info["achieved_perfect"] = hit_perfect
                    self.arcade_info["achieved_yaku"] = yaku_names
                    self.arcade_info["achieved_points"] = human_win.points
                    self.arcade_info["achieved_tier"] = human_win.tier_label
                    self.arcade_info["newly_unlocked"] = bool(sc_id and (sc_id in matched_ids) and not was_unlocked)

        if self.league_id and self.league_round:
            post_scores = list(self.env.scores()) if self.env.done() else list(scores_after)
            post_rsticks = 0 if self.env.done() else int(self.env.riichi_sticks)
            league_store.update_human_table_live_scores(
                self.league_id,
                self.league_round,
                scores=post_scores,
                riichi_sticks=post_rsticks,
            )

        self.status = "round_end"
        self.frozen_state = self._build_table_state_from_snapshot(
            hands_tids=all_hands_tids,
            melds_raw=all_melds_raw,
            rw=rr_rw_str,
            knum=rr_knum,
            kyoku_label=kyoku_label,
            honba=rr_honba,
            rsticks=rr_rsticks,
            oya=rr_oya,
            dora_inds=dora_inds_for_snap
            or [self._disp_pai(tid_to_mjai(t)) for t in self.env.dora_indicators],
            riichi_flags=pre_riichi_declared,
            scores_after=scores_after,
            wall_hash=wall_hash,
        )
        if self.env.done():
            self._save_replay()

    def _build_table_state_from_snapshot(
        self,
        hands_tids: list[list[int]],
        melds_raw: list[list[dict[str, Any]]],
        rw: str,
        knum: int,
        kyoku_label: str,
        honba: int,
        rsticks: int,
        oya: int,
        dora_inds: list[str],
        riichi_flags: list[bool],
        scores_after: list[int],
        wall_hash: str,
    ) -> TableState:
        players: list[SeatView] = []
        for seat in range(4):
            pairs = sorted(
                [(tid, self._disp_pai(tid_to_mjai(tid))) for tid in hands_tids[seat]],
                key=lambda x: tile_sort_key(x[1]),
            )
            meld_items = [
                MeldItem(
                    type=_meld_type_str(m["meld_type"]),
                    tiles=[self._disp_pai(tid_to_mjai(int(t))) for t in m["tiles"]],
                    called_tile=self._disp_pai(tid_to_mjai(int(m["called_tile"])))
                    if m.get("called_tile") is not None
                    else None,
                    from_who=m.get("from_who"),
                    opened=bool(m["opened"]),
                )
                for m in melds_raw[seat]
            ]
            players.append(
                SeatView(
                    seat=seat,
                    name=self.player_names[seat],
                    engine_id="human" if seat == self.config.human_seat else self.config.seat_engines[seat],
                    wind=SEAT_WINDS[(seat - oya) % 4],
                    score=scores_after[seat],
                    is_oya=(seat == oya),
                    is_riichi=bool(riichi_flags[seat]),
                    hand_count=len(pairs),
                    hand=[TileItem(tid=tid, pai=p, is_red=is_red_five(p)) for tid, p in pairs],
                    drawn_tile=None,
                    discards=list(self.rivers[seat]),
                    melds=meld_items,
                )
            )
        return TableState(
            game_id=self.game_id,
            status="round_end",
            mode=self.config.mode,
            rule_preset=self.config.rule_preset,
            wall_hash=wall_hash,
            step_id=self.step_id,
            round_wind=rw,
            kyoku_number=knum,
            kyoku_label=kyoku_label,
            honba=honba,
            riichi_sticks=rsticks,
            oya=oya,
            remaining_tiles=0,
            dora_indicators=dora_inds,
            dora_tiles=[dora_from_indicator(ind) for ind in dora_inds],
            human_seat=self.config.human_seat,
            current_turn=-1,
            coach_engine=self.coach_engine_id,
            coach_mode=self.coach_mode,  # type: ignore[arg-type]
            players=players,
            legal_actions=[],
            discard_hints={},
            shanten=0,
            is_tenpai=False,
            waits=[],
            last_banner=self.last_banner,
            round_summary=self.round_summary,
            game_summary=None,
            coach_advice=None,
            tenhou_toggles=dict(self.tenhou_toggles),
            arcade_info=dict(self.arcade_info) if self.arcade_info else None,
            k_session_info=(
                k_session_store.build_table_k_info(self.k_session_id)
                if self.k_session_id
                else None
            ),
            league_info=(
                league_store.build_table_league_info(self.league_id, self.league_round)
                if (self.league_id and self.league_round)
                else None
            ),
        )

    def _save_replay(self) -> str:
        if not self.persist_replay:
            return ""
        if self.replay_saved:
            return self.game_id
        self.replay_saved = True
        kyoku_count = sum(1 for e in self._mjai_log if e.get("type") == "start_kyoku")
        scores = list(self.env.scores())
        ranks = [int(r) for r in self.env.ranks()] if self.env.done() else [1, 2, 3, 4]
        payload = {
            "replay_id": self.game_id,
            "created_at": self.created_at,
            "mode": self.config.mode,
            "rule_preset": self.config.rule_preset,
            "human_seat": self.config.human_seat,
            "names": self.player_names,
            "seat_engines": self.config.seat_engines,
            "final_scores": scores,
            "ranks": ranks,
            "kyoku_count": kyoku_count,
            "events": self._mjai_log,
        }
        out_path = REPLAYS_DIR / f"{self.game_id}.json"
        out_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        return self.game_id

    async def save_replay_now(self) -> str:
        """Allow saving an in-progress match for immediate review if desired."""
        kyoku_count = sum(1 for e in self._mjai_log if e.get("type") == "start_kyoku")
        scores = list(self.env.scores())
        order = sorted(range(4), key=lambda p: (-scores[p], p))
        ranks = [0, 0, 0, 0]
        for r, p in enumerate(order, start=1):
            ranks[p] = r
        payload = {
            "replay_id": self.game_id,
            "created_at": self.created_at,
            "mode": self.config.mode,
            "rule_preset": self.config.rule_preset,
            "human_seat": self.config.human_seat,
            "names": self.player_names,
            "seat_engines": self.config.seat_engines,
            "final_scores": scores,
            "ranks": ranks,
            "kyoku_count": kyoku_count,
            "events": self._mjai_log,
        }
        out_path = REPLAYS_DIR / f"{self.game_id}.json"
        out_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        return self.game_id

    async def _step_env(self, actions: dict[int, Any]) -> None:
        prev_len = len(self._mjai_log)
        pre_riichi_declared = [bool(x) for x in self.env.riichi_declared]
        self._precomputed_ai_actions.clear()
        self._pending_ai_override = None

        self.obs_dict = self.env.step(actions)
        self._sync_mjai_log()
        self.step_id += 1
        self.current_coach_advice = None
        self._coach_cache.clear()
        self._last_step_was_call = False

        new_events = self._mjai_log[prev_len:]
        end_kyoku_offset = next((i for i, e in enumerate(new_events) if e.get("type") == "end_kyoku"), None)

        if end_kyoku_offset is not None:
            self._capture_round_end(
                pre_riichi_declared=pre_riichi_declared,
                end_idx=prev_len + end_kyoku_offset + 1,
            )
            # Clear auto_tsumogiri on round end (standard Tenhou behavior!)
            self.tenhou_toggles["auto_tsumogiri"] = False
            self._save_checkpoint()
            await self._broadcast()
        else:
            self._sync_rivers_from_log()
            if self.env.done():
                self._finalize_game()
            else:
                self._pending_ai_override = await self._check_higher_priority_ai_override()
            self._save_checkpoint()
            await self._broadcast()

    def _finalize_game(self) -> None:
        self.status = "game_end"
        self.round_summary = None
        self.frozen_state = None
        self._clear_checkpoint_if_mine()
        replay_id = self._save_replay()
        final_scores = list(self.env.scores())
        final_ranks = [int(r) for r in self.env.ranks()]
        if self.k_session_id and not self._k_settled:
            self._k_settled = True
            k_session_store.record_hanchan_end(
                self.k_session_id,
                scores=final_scores,
                ranks=final_ranks,
                names=list(self.player_names),
                tobi_winner_seat=self._last_tobi_winner,
                tobi_loser_seat=self._last_tobi_loser,
            )
        if self.league_id and self.league_round and self.league_player_ids and not self._league_settled:
            self._league_settled = True
            league_store.record_human_table_result(
                self.league_id,
                self.league_round,
                table_player_ids=self.league_player_ids,
                scores=final_scores,
                ranks=final_ranks,
                replay_id=replay_id,
                mjai_log=self._mjai_log,
            )
        start_sc = int(_build_rule_config(self.config.rule_preset, self.config.mode).start_score)
        self.game_summary = GameSummary(
            game_id=self.game_id,
            replay_id=replay_id,
            scores=final_scores,
            ranks=final_ranks,
            names=list(self.player_names),
            seat_engines=list(self.config.seat_engines),
            score_timeline=extract_score_timeline(self._mjai_log, final_scores, start_score=start_sc),
        )

    async def continue_next_round(self) -> TableState:
        async with self._lock:
            if self.status != "round_end":
                return self._build_table_state()
            self.round_summary = None
            self.frozen_state = None
            self.last_banner = None
            if self.env.done():
                self._finalize_game()
                await self._broadcast()
                return self._build_table_state()

            self.status = "playing"
            # Sync rivers for the already-dealt next kyoku
            self._sync_rivers_from_log()
            self._save_checkpoint()
            await self._broadcast()
        self._ensure_driver_running()
        return self._build_table_state()

    async def submit_human_action(self, action_index: int, expected_step_id: Optional[int] = None) -> TableState:
        async with self._lock:
            if self.status != "playing" or self._pending_ai_override is not None:
                await self._broadcast()
                return self._build_table_state()
            human_seat = self.config.human_seat
            if human_seat not in self.obs_dict:
                await self._broadcast()
                return self._build_table_state()
            if expected_step_id is not None and expected_step_id != self.step_id:
                # Client clicked a stale button from an earlier step; immediately resync UI!
                await self._broadcast()
                return self._build_table_state()

            human_obs = self.obs_dict[human_seat]
            legal = human_obs.legal_actions()
            if not (0 <= action_index < len(legal)):
                await self._broadcast()
                return self._build_table_state()

            chosen_actions: dict[int, Any] = {human_seat: legal[action_index]}
            # Also collect simultaneous AI actions (reusing any pre-evaluated decisions for this step)
            for pid, obs in self.obs_dict.items():
                if pid == human_seat:
                    continue
                chosen_actions[pid] = await self._get_ai_action_for_step(pid, obs)

            await self._step_env(chosen_actions)
        self._ensure_driver_running()
        return self._build_table_state()

    async def _advance_until_human(self) -> None:
        while not self._closed:
            async with self._lock:
                if self.status != "playing" or self.env.done():
                    return

                # Relaxed, readable Tenhou metronome pacing
                base_beat = self.config.ai_delay_ms / 1000.0
                min_beat = (
                    0.0
                    if base_beat <= 0
                    else (max(base_beat * 1.8, 1.15) if self._last_step_was_call else max(base_beat, 0.55))
                )

                human_seat = self.config.human_seat
                if human_seat >= 0 and human_seat in self.obs_dict:
                    # Skip prompting human for Chi/Pon/Daiminkan when an AI chooses a higher-priority Ron/Pon/Kan
                    override = self._pending_ai_override
                    if override is None:
                        override = await self._check_higher_priority_ai_override()
                        self._pending_ai_override = override
                    if override is not None:
                        if base_beat > 0:
                            rem = min(max(base_beat * 0.65, 0.35), 0.55) - (time.monotonic() - self._last_broadcast_ts)
                            if rem > 0:
                                await asyncio.sleep(rem)
                        await self._step_env(override)
                        continue

                    # Check automatic post-Riichi tsumogiri & Tenhou convenience toggles
                    auto_res = self._check_human_auto_action(self.obs_dict[human_seat])
                    if auto_res is not None:
                        auto_act, should_pause = auto_res
                        if should_pause and base_beat > 0:
                            # Let the player clearly see their drawn tile before auto-tsumogiri
                            rem = max(base_beat * 0.8, 0.55) - (time.monotonic() - self._last_broadcast_ts)
                            if rem > 0:
                                await asyncio.sleep(rem)
                        chosen_actions: dict[int, Any] = {human_seat: auto_act}
                        for pid, obs in self.obs_dict.items():
                            if pid == human_seat:
                                continue
                            chosen_actions[pid] = await self._get_ai_action_for_step(pid, obs)
                        await self._step_env(chosen_actions)
                    else:
                        # Human's turn to think! Schedule live coach advice asynchronously
                        # so self._lock is released IMMEDIATELY and clicks on 碰/吃/杠/过/打牌 never block.
                        if self.coach_mode == "live" and self.current_coach_advice is None:
                            self._schedule_coach_advice()
                        return
                else:
                    # Pure AI turn(s): compute first, then sleep ONLY remaining metronome beat!
                    chosen_actions = {}
                    is_pure_pass_round = True
                    for pid, obs in self.obs_dict.items():
                        act = await self._get_ai_action_for_step(pid, obs)
                        chosen_actions[pid] = act
                        if act is not None and act.action_type != ActionType.PASS:
                            is_pure_pass_round = False

                    # Don't add artificial delay when all AIs merely pass on a discard (eliminates "摸牌卡顿感"!)
                    if not is_pure_pass_round and min_beat > 0:
                        elapsed = time.monotonic() - self._last_broadcast_ts
                        rem = min_beat - elapsed
                        if rem > 0:
                            await asyncio.sleep(rem)
                    await self._step_env(chosen_actions)

    async def close(self) -> None:
        self._closed = True
        if self._loop_task and not self._loop_task.done():
            self._loop_task.cancel()
        if self._coach_task and not self._coach_task.done():
            task = self._coach_task
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass
        for eng in self.seat_engines:
            if eng is not None:
                await eng.close()
        async with self._coach_lock:
            if self.coach is not None:
                await self.coach.close()
                self.coach = None
                self._active_coach_engine_id = None


def _reconstruct_takeover_env(
    replay_raw: dict[str, Any],
    event_index: int,
    human_seat: int,
    rule_preset: str = "tenhou",
) -> tuple[Any, dict[int, Any]]:
    """Reconstruct exact 136-tile kyoku wall from a replay and step Rust RiichiEnv right to `event_index`."""
    events: list[dict[str, Any]] = replay_raw.get("events") or []
    if not events:
        raise ValueError("牌谱事件为空")
    ev_idx = max(0, min(event_index, len(events) - 1))

    # Locate enclosing kyoku [start_idx .. end_idx]
    start_idx = 0
    for i in range(ev_idx, -1, -1):
        if events[i].get("type") == "start_kyoku":
            start_idx = i
            break
    end_idx = len(events) - 1
    for i in range(start_idx + 1, len(events)):
        if events[i].get("type") == "end_kyoku":
            end_idx = i
            break

    kyoku_evs = events[start_idx : end_idx + 1]
    sk = kyoku_evs[0]
    if sk.get("type") != "start_kyoku":
        raise ValueError("未找到本局开局事件")

    wind_to_int = {"E": 0, "S": 1, "W": 2, "N": 3}
    rw_int = wind_to_int.get(str(sk.get("bakaze", "E")), 0)
    knum = int(sk.get("kyoku", 1))
    honba = int(sk.get("honba", 0))
    kyotaku = int(sk.get("kyotaku", 0))
    oya = int(sk.get("oya", 0))
    scores = [int(x) for x in sk.get("scores", [25000, 25000, 25000, 25000])]
    tehais = sk.get("tehais") or [[], [], [], []]

    # Allocate exact physical tile IDs (0..135) preserving red fives cleanly
    used: set[int] = set()

    def alloc_tid(pai: str) -> int:
        if pai in ("5mr", "0m") and 16 not in used:
            used.add(16)
            return 16
        if pai in ("5pr", "0p") and 52 not in used:
            used.add(52)
            return 52
        if pai in ("5sr", "0s") and 88 not in used:
            used.add(88)
            return 88
        base = riichi_engine.mjai_to_tid(pai)
        t34 = base // 4
        order = [1, 2, 3, 0] if t34 in (4, 13, 22) else [0, 1, 2, 3]
        for c in order:
            cand = t34 * 4 + c
            if cand not in used:
                used.add(cand)
                return cand
        raise ValueError(f"牌山构造冲突: {pai} 超过 4 枚")

    wall_slots: list[Optional[int]] = [None] * 136
    # Dora indicators: slots 4, 6, 8, 10, 12
    wall_slots[4] = alloc_tid(sk.get("dora_marker", "1m"))
    dora_slot_cursor = 6

    # Initial 52 dealt tiles: slots 14..66 (4 seats x 13 tiles)
    live_cursor = 14
    for s in range(4):
        for pai in tehais[s]:
            wall_slots[live_cursor] = alloc_tid(pai)
            live_cursor += 1

    # Walk kyoku draws & kan doras to preserve the exact hidden wall future!
    rinshan_cursor = 0
    prev_was_kan = False
    for ev in kyoku_evs[1:]:
        t = ev.get("type")
        if t in ("ankan", "kakan", "daiminkan"):
            prev_was_kan = True
        elif t == "dora":
            if dora_slot_cursor <= 12:
                wall_slots[dora_slot_cursor] = alloc_tid(ev["dora_marker"])
                dora_slot_cursor += 2
        elif t == "tsumo":
            pai = ev.get("pai")
            if pai and pai != "?":
                if prev_was_kan and rinshan_cursor < 4:
                    wall_slots[rinshan_cursor] = alloc_tid(pai)
                    rinshan_cursor += 1
                    prev_was_kan = False
                elif live_cursor < 136:
                    wall_slots[live_cursor] = alloc_tid(pai)
                    live_cursor += 1
                    prev_was_kan = False
        elif t in ("dahai", "chi", "pon"):
            prev_was_kan = False

    # Fill any remaining undrawn slots deterministically from unused tids
    leftover = [t for t in range(136) if t not in used]
    rng = random.Random(f"takeover-{replay_raw.get('replay_id', '')}-{start_idx}")
    rng.shuffle(leftover)
    li = 0
    for idx in range(136):
        if wall_slots[idx] is None:
            wall_slots[idx] = leftover[li]
            li += 1

    wall_raw = [int(x) for x in wall_slots]
    rule = _build_rule_config(rule_preset, "4p-red-single")
    env, obs_dict = riichi_engine.RiichiEnv.from_custom_kyoku(
        wall_tiles=wall_raw,
        round_wind=rw_int,
        kyoku_idx=knum - 1,
        oya=oya,
        honba=honba,
        riichi_sticks=kyotaku,
        scores=scores,
        game_mode="4p-red-single",
        rule=rule,
        seed=f"whatif-{replay_raw.get('replay_id', 'r')}-{ev_idx}",
    )

    # Determine replay stop offset inside kyoku_evs:
    # If user picked a dahai/reach/chi/pon/kan/hora by human_seat, stop RIGHT BEFORE that event so user can re-decide!
    rel_target = ev_idx - start_idx
    target_ev = kyoku_evs[rel_target]
    if target_ev.get("type") in ("dahai", "reach", "chi", "pon", "daiminkan", "ankan", "kakan", "hora") and int(target_ev.get("actor", -1)) == human_seat:
        stop_before = rel_target
    else:
        stop_before = rel_target + 1

    def pass_all(cur_obs: dict[int, Any]) -> dict[int, Any]:
        acts = {}
        for s, o in cur_obs.items():
            legal = o.legal_actions()
            p_act = next((a for a in legal if a.action_type == ActionType.PASS), None)
            if p_act is not None:
                acts[s] = p_act
        return env.step(acts) if acts else cur_obs

    def is_response_phase(cur_obs: dict[int, Any]) -> bool:
        if not cur_obs:
            return False
        first_o = next(iter(cur_obs.values()))
        return any(a.action_type == ActionType.PASS for a in first_o.legal_actions())

    # Step through prefix events cleanly
    i = 1
    while i < stop_before and not env.done():
        ev = kyoku_evs[i]
        t = ev.get("type")
        if t in ("tsumo", "dora", "reach_accepted", "end_kyoku"):
            # If env is waiting in Response phase before a tsumo, everybody passed!
            if t == "tsumo" and is_response_phase(obs_dict):
                obs_dict = pass_all(obs_dict)
            i += 1
            continue

        if t in ("reach", "dahai", "ankan", "kakan"):
            actor = int(ev["actor"])
            if is_response_phase(obs_dict):
                obs_dict = pass_all(obs_dict)
            if actor in obs_dict:
                act = _match_mjai_to_legal(obs_dict[actor], ev)
                if act is not None:
                    obs_dict = env.step({actor: act})
            i += 1
            continue

        if t in ("chi", "pon", "daiminkan"):
            actor = int(ev["actor"])
            if is_response_phase(obs_dict):
                acts: dict[int, Any] = {}
                for s, o in obs_dict.items():
                    if s == actor:
                        acts[s] = _match_mjai_to_legal(o, ev)
                    else:
                        legal = o.legal_actions()
                        acts[s] = next((a for a in legal if a.action_type == ActionType.PASS), legal[0])
                obs_dict = env.step(acts)
            i += 1
            continue

        i += 1

    # If target was human_seat's own Turn action and we're sitting in a Response phase right before human's tsumo, clear the pass
    if is_response_phase(obs_dict) and human_seat not in obs_dict:
        obs_dict = pass_all(obs_dict)

    return env, obs_dict


def _restore_session_from_checkpoint(ckpt: dict[str, Any]) -> GameSession:
    """Reconstruct an unfinished GameSession from persisted `data/last_session.json`."""
    cfg = GameConfig(**ckpt["config"])
    events: list[dict[str, Any]] = ckpt.get("events") or []

    last_sk = 0
    for i in range(len(events) - 1, -1, -1):
        if events[i].get("type") == "start_kyoku":
            last_sk = i
            break
    prior_events = events[:last_sk]
    cur_kyoku_evs = events[last_sk:]

    wall_tiles = [int(t) for t in (ckpt.get("wall_tiles") or [])]
    if len(wall_tiles) != 136:
        raise ValueError("存档牌山不完整，无法恢复")

    sk = cur_kyoku_evs[0] if cur_kyoku_evs and cur_kyoku_evs[0].get("type") == "start_kyoku" else {}
    wind_to_int = {"E": 0, "S": 1, "W": 2, "N": 3}
    rw_int = wind_to_int.get(str(sk.get("bakaze", "E")), int(ckpt.get("round_wind_int", 0)))
    knum = int(sk.get("kyoku", int(ckpt.get("kyoku_idx", 0)) + 1))
    honba = int(sk.get("honba", ckpt.get("honba", 0)))
    kyotaku = int(sk.get("kyotaku", ckpt.get("riichi_sticks", 0)))
    oya = int(sk.get("oya", ckpt.get("oya", 0)))
    start_scores = [int(x) for x in sk.get("scores", ckpt.get("kyoku_start_scores", [25000, 25000, 25000, 25000]))]

    rule = _build_rule_config(cfg.rule_preset, cfg.mode)
    env, obs_dict = riichi_engine.RiichiEnv.from_custom_kyoku(
        wall_tiles=wall_tiles,
        round_wind=rw_int,
        kyoku_idx=knum - 1,
        oya=oya,
        honba=honba,
        riichi_sticks=kyotaku,
        scores=start_scores,
        game_mode=cfg.mode,
        rule=rule,
        seed=str(cfg.seed) if cfg.seed is not None else f"resume-{ckpt.get('game_id', 'x')}",
    )

    def pass_all(cur_obs: dict[int, Any]) -> dict[int, Any]:
        acts = {}
        for s, o in cur_obs.items():
            legal = o.legal_actions()
            p_act = next((a for a in legal if a.action_type == ActionType.PASS), None)
            if p_act is not None:
                acts[s] = p_act
        return env.step(acts) if acts else cur_obs

    def is_response_phase(cur_obs: dict[int, Any]) -> bool:
        if not cur_obs:
            return False
        first_o = next(iter(cur_obs.values()))
        return any(a.action_type == ActionType.PASS for a in first_o.legal_actions())

    for ev in cur_kyoku_evs[1:]:
        if env.done():
            break
        t = ev.get("type")
        if t in ("tsumo", "dora", "reach_accepted", "end_kyoku"):
            if t == "tsumo" and is_response_phase(obs_dict):
                obs_dict = pass_all(obs_dict)
            continue
        if t in ("reach", "dahai", "ankan", "kakan"):
            actor = int(ev["actor"])
            if is_response_phase(obs_dict):
                obs_dict = pass_all(obs_dict)
            if actor in obs_dict:
                act = _match_mjai_to_legal(obs_dict[actor], ev)
                if act is not None:
                    obs_dict = env.step({actor: act})
        elif t in ("chi", "pon", "daiminkan"):
            actor = int(ev["actor"])
            if is_response_phase(obs_dict):
                acts: dict[int, Any] = {}
                for s, o in obs_dict.items():
                    if s == actor:
                        acts[s] = _match_mjai_to_legal(o, ev)
                    else:
                        legal = o.legal_actions()
                        acts[s] = next((a for a in legal if a.action_type == ActionType.PASS), legal[0])
                obs_dict = env.step(acts)

    session = GameSession(
        cfg,
        prebuilt_env=(env, obs_dict),
        prior_mjai_log=prior_events,
        player_names_override=ckpt.get("player_names"),
        game_id_override=ckpt.get("game_id"),
        persist_checkpoint=True,
        persist_replay=True,
    )
    session.step_id = int(ckpt.get("step_id", 0))
    if isinstance(ckpt.get("tenhou_toggles"), dict):
        for k in ("auto_win", "no_call", "auto_tsumogiri"):
            if k in ckpt["tenhou_toggles"]:
                session.tenhou_toggles[k] = bool(ckpt["tenhou_toggles"][k])
    session._save_checkpoint()
    return session


class GameManager:
    def __init__(self) -> None:
        self.sessions: dict[str, GameSession] = {}

    async def create_game(self, config: GameConfig, *, persist_checkpoint: bool = True) -> GameSession:
        if len(self.sessions) > 6:
            oldest_id = next(iter(self.sessions))
            old = self.sessions.pop(oldest_id)
            await old.close()
        session = GameSession(config, persist_checkpoint=persist_checkpoint)
        self.sessions[session.game_id] = session
        return session

    def get_resumable_info(self) -> Optional[dict[str, Any]]:
        for sess in reversed(list(self.sessions.values())):
            if sess.persist_checkpoint and sess.config.human_seat >= 0 and sess.status != "game_end" and not sess.env.done():
                rw, knum, honba, _, _ = sess._current_round_meta()
                scores = list(sess.env.scores())
                hs = sess.config.human_seat
                return {
                    "game_id": sess.game_id,
                    "mode": sess.config.mode,
                    "rule_preset": sess.config.rule_preset,
                    "kyoku_label": format_kyoku_label(rw, knum),
                    "honba": honba,
                    "human_score": scores[hs] if 0 <= hs < 4 else scores[0],
                    "scores": scores,
                    "remaining_tiles": int(sess.env.remaining_tiles),
                    "saved_at": sess.created_at,
                    "player_names": list(sess.player_names),
                    "coach_mode": sess.coach_mode,
                    "is_live": True,
                }

        if CHECKPOINT_PATH.exists():
            try:
                ckpt = json.loads(CHECKPOINT_PATH.read_text(encoding="utf-8"))
                cfg = ckpt.get("config") or {}
                hs = int(cfg.get("human_seat", 0))
                scores = ckpt.get("scores") or [25000, 25000, 25000, 25000]
                return {
                    "game_id": ckpt.get("game_id", ""),
                    "mode": cfg.get("mode", "4p-red-half"),
                    "rule_preset": cfg.get("rule_preset", "tenhou"),
                    "kyoku_label": ckpt.get("kyoku_label", "东一局"),
                    "honba": int(ckpt.get("honba", 0)),
                    "human_score": int(scores[hs]) if 0 <= hs < 4 else int(scores[0]),
                    "scores": scores,
                    "remaining_tiles": int(ckpt.get("remaining_tiles", 70)),
                    "saved_at": ckpt.get("saved_at", ""),
                    "player_names": ckpt.get("player_names", SEAT_CODENAMES),
                    "coach_mode": cfg.get("coach_mode", "off"),
                    "is_live": False,
                }
            except Exception:
                return None
        return None

    async def resume_last_game(self) -> GameSession:
        for sess in reversed(list(self.sessions.values())):
            if sess.persist_checkpoint and sess.config.human_seat >= 0 and sess.status != "game_end" and not sess.env.done():
                return sess

        if not CHECKPOINT_PATH.exists():
            raise ValueError("没有可继续的未完成对局")
        ckpt = json.loads(CHECKPOINT_PATH.read_text(encoding="utf-8"))
        session = _restore_session_from_checkpoint(ckpt)
        self.sessions[session.game_id] = session
        return session

    def discard_resumable(self) -> None:
        CHECKPOINT_PATH.unlink(missing_ok=True)
        for gid in [
            k
            for k, s in self.sessions.items()
            if s.persist_checkpoint and s.config.human_seat >= 0 and s.status != "game_end"
        ]:
            self.sessions.pop(gid, None)

    async def create_takeover_game(
        self,
        replay_raw: dict[str, Any],
        event_index: int,
        human_seat: int = 0,
        coach_engine: str = "mortal",
        coach_mode: str = "live",
        opponent_engine: str = "mortal",
        ai_delay_ms: int = 680,
    ) -> GameSession:
        if len(self.sessions) > 6:
            oldest_id = next(iter(self.sessions))
            old = self.sessions.pop(oldest_id)
            await old.close()

        rule_preset = str(replay_raw.get("rule_preset") or "tenhou")
        if rule_preset not in ("tenhou", "mleague", "majsoul"):
            rule_preset = "tenhou"

        prebuilt = _reconstruct_takeover_env(replay_raw, event_index, human_seat, rule_preset)
        seat_engines = [
            "human" if s == human_seat else opponent_engine
            for s in range(4)
        ]
        cfg = GameConfig(
            mode="4p-red-single",
            rule_preset=rule_preset,  # type: ignore[arg-type]
            random_first_dealer=False,
            human_seat=human_seat,
            seat_engines=seat_engines,
            coach_engine=coach_engine,
            coach_mode=coach_mode,  # type: ignore[arg-type]
            ai_delay_ms=ai_delay_ms,
        )
        session = GameSession(cfg, prebuilt_env=prebuilt, persist_checkpoint=False, persist_replay=False)
        self.sessions[session.game_id] = session
        return session

    async def create_arcade_game(
        self,
        scenario_id: str,
        difficulty: str = "easy",
        ai_delay_ms: int = 520,
    ) -> GameSession:
        if len(self.sessions) > 6:
            oldest_id = next(iter(self.sessions))
            old = self.sessions.pop(oldest_id)
            await old.close()

        diff = difficulty if difficulty in ("easy", "normal", "hard") else "easy"
        env, obs_dict, arcade_info = build_arcade_scenario_env(scenario_id, difficulty=diff)  # type: ignore[arg-type]

        if diff == "easy":
            opp = ["tsumogiri", "tsumogiri", "tsumogiri"]
        elif diff == "normal":
            opp = ["balanced", "balanced", "balanced"]
        else:
            avail = [e for e in list_engines() if e.available]
            mortal = next((e.id for e in avail if e.id.startswith("mortal")), "balanced")
            ako = next((e.id for e in avail if e.id == "akochan"), mortal)
            opp = [mortal, ako, mortal]

        cfg = GameConfig(
            mode="4p-red-single",
            rule_preset="majsoul",
            random_first_dealer=False,
            human_seat=0,
            seat_engines=["human", opp[0], opp[1], opp[2]],
            coach_engine="balanced",
            coach_mode="off",
            ai_delay_ms=max(120, min(1200, int(ai_delay_ms))),
        )
        session = GameSession(
            cfg,
            prebuilt_env=(env, obs_dict),
            persist_checkpoint=False,
            persist_replay=False,
            arcade_info=arcade_info,
        )
        increment_arcade_played()
        self.sessions[session.game_id] = session
        return session

    def _resolve_k_opponents(self, tier: str) -> list[str]:
        if tier == "casual":
            return ["balanced", "efficiency", "tsumogiri"]
        if tier == "strong":
            avail = [e for e in list_engines() if e.available]
            mortal = next((e.id for e in avail if e.id.startswith("mortal")), "balanced")
            ako = next((e.id for e in avail if e.id == "akochan"), mortal)
            return [mortal, ako, mortal]
        avail = [e for e in list_engines() if e.available]
        ako = next((e.id for e in avail if e.id == "akochan_top"), None) or next(
            (e.id for e in avail if e.id == "akochan"), "efficiency"
        )
        return ["balanced", ako, "efficiency"]

    def _resolve_k_seat_engines(self, rules: KRulesConfig) -> list[str]:
        avail_ids = {e.id for e in list_engines() if e.available}
        if len(rules.seat_engines) == 4:
            resolved = ["human"]
            for s in range(1, 4):
                eid = rules.seat_engines[s]
                resolved.append(eid if eid in avail_ids else "balanced")
            return resolved
        opp = self._resolve_k_opponents(rules.opponent_tier)
        return ["human", opp[0], opp[1], opp[2]]

    async def _launch_k_hanchan(
        self,
        k_sess: dict[str, Any],
        hanchan_index: int,
    ) -> GameSession:
        if len(self.sessions) > 6:
            oldest_id = next(iter(self.sessions))
            old = self.sessions.pop(oldest_id)
            await old.close()

        rules = KRulesConfig(**k_sess["rules"])
        seat_engines = self._resolve_k_seat_engines(rules)

        # Resolve first dealer according to user choice: random / rotate (E->S->W->N) / fixed_east
        fd_mode = rules.first_dealer_mode
        if fd_mode == "rotate":
            # Seat 0 plays East on hanchan 1, South on 2, West on 3, North on 4, ...
            first_dealer_override: Optional[int] = (4 - ((hanchan_index - 1) % 4)) % 4
            rand_dealer = False
        elif fd_mode == "fixed_east" or not rules.random_first_dealer:
            first_dealer_override = 0
            rand_dealer = False
        else:
            first_dealer_override = None
            rand_dealer = True

        cfg = GameConfig(
            mode=rules.mode,
            rule_preset=rules.rule_preset,
            random_first_dealer=rand_dealer,
            human_seat=0,
            seat_engines=seat_engines,
            coach_engine="balanced",
            coach_mode="off",
            ai_delay_ms=max(120, min(1200, int(rules.ai_delay_ms))),
            codename_style=rules.codename_style,
        )
        session = GameSession(
            cfg,
            player_names_override=list(k_sess["player_names"]),
            persist_checkpoint=False,
            persist_replay=False,
            k_session_id=k_sess["session_id"],
            k_rules=rules,
            first_dealer_override=first_dealer_override,
        )
        k_session_store.attach_game(k_sess["session_id"], session.game_id, hanchan_index)
        self.sessions[session.game_id] = session
        return session

    async def create_k_session(self, rules: KRulesConfig) -> tuple[dict[str, Any], GameSession]:
        pack = resolve_seat_codenames(rules.codename_style or "random")
        names = [f"{pack[0]}(你)", pack[1], pack[2], pack[3]]
        k_sess = k_session_store.create_session(rules, names)
        game_sess = await self._launch_k_hanchan(k_sess, hanchan_index=1)
        return k_sess, game_sess

    async def start_next_k_hanchan(self, session_id: str) -> tuple[dict[str, Any], GameSession]:
        k_sess = k_session_store.active
        if not k_sess or k_sess["session_id"] != session_id:
            raise ValueError("未找到进行中的模拟打K场次")
        if k_sess.get("status") == "finished":
            raise ValueError("本节模拟打K已结束结账")
        cur_gid = k_sess.get("current_game_id")
        if cur_gid and cur_gid in self.sessions:
            existing = self.sessions[cur_gid]
            if existing.status != "game_end" and not existing.env.done():
                return k_sess, existing
        next_idx = len(k_sess.get("hanchans") or []) + 1
        rules = KRulesConfig(**k_sess["rules"])
        if next_idx > rules.total_hanchans:
            raise ValueError("本节全部半庄已完成")
        game_sess = await self._launch_k_hanchan(k_sess, hanchan_index=next_idx)
        return k_sess, game_sess

    async def start_league_round(
        self,
        league_id: str,
        round_number: Optional[int] = None,
    ) -> tuple[dict[str, Any], GameSession]:
        league = league_store.get_league(league_id)
        if not league:
            raise ValueError("未找到该职业联赛")
        if league.get("status") == "finished":
            raise ValueError("该联赛赛季已完结")

        rnum = int(round_number or league.get("current_round", 1))
        rnd = next((r for r in league["rounds"] if int(r["round_number"]) == rnum), None)
        if not rnd:
            raise ValueError(f"未找到第 {rnum} 轮赛程")
        if rnd["status"] == "done":
            raise ValueError(f"第 {rnum} 轮已完成结算")

        tbl = rnd["human_table"]
        if "human" not in tbl["player_ids"]:
            raise ValueError("你未进入本轮决定战，可点击后台模型演算决出冠军")

        # Reuse active unfinished game if player temporarily left the table
        cur_gid = league.get("current_game_id")
        if cur_gid and cur_gid in self.sessions:
            existing = self.sessions[cur_gid]
            if existing.league_id == league_id and existing.league_round == rnum and existing.status != "game_end" and not existing.env.done():
                league_store.ensure_background_npc_tables(league_id, rnum)
                return league, existing

        if len(self.sessions) > 6:
            oldest_id = next(iter(self.sessions))
            old = self.sessions.pop(oldest_id)
            await old.close()

        roster_by_id = {p["player_id"]: p for p in league["roster"]}
        pids = list(tbl["player_ids"])
        # Ensure human sits at seat 0
        if pids[0] != "human":
            pids = ["human"] + [p for p in pids if p != "human"]
            tbl["player_ids"] = pids

        names = [roster_by_id[pid]["name"] for pid in pids]
        seat_engines = [
            "human" if pid == "human" else roster_by_id[pid]["engine_id"]
            for pid in pids
        ]
        lcfg = league["config"]
        cfg = GameConfig(
            mode=lcfg["mode"],
            rule_preset=lcfg["rule_preset"],
            random_first_dealer=True,
            human_seat=0,
            seat_engines=seat_engines,
            coach_engine="mortal",
            coach_mode="off",
            ai_delay_ms=max(120, min(1200, int(lcfg.get("ai_delay_ms", 680)))),
        )
        session = GameSession(
            cfg,
            player_names_override=names,
            persist_checkpoint=False,
            persist_replay=bool(lcfg.get("save_replays", True)),
            league_id=league_id,
            league_round=rnum,
            league_player_ids=pids,
        )
        rnd["status"] = "playing"
        tbl["status"] = "playing"
        league["current_game_id"] = session.game_id
        league_store._save()

        # Kick off ALL other NPC tables in this round immediately with REAL model inference!
        league_store.ensure_background_npc_tables(league_id, rnum)

        self.sessions[session.game_id] = session
        return league, session

    def get(self, game_id: str) -> Optional[GameSession]:
        return self.sessions.get(game_id)

    async def close_league_sessions(self, league_id: str, min_round: int = 1) -> None:
        """Close & remove any active in-memory table sessions for a league at or after `min_round`."""
        to_close = [
            gid
            for gid, s in list(self.sessions.items())
            if s.league_id == league_id and (s.league_round or 0) >= min_round
        ]
        for gid in to_close:
            sess = self.sessions.pop(gid, None)
            if sess is not None:
                await sess.close()

    async def close_all(self) -> None:
        for s in list(self.sessions.values()):
            await s.close()
        self.sessions.clear()
