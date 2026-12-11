from __future__ import annotations

import asyncio
import json
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Coroutine, Optional
import riichienv
from riichienv import ActionType, Conditions, HandEvaluator, MeldType, convert

from backend.engines.base import BaseSeatEngine, EngineDecision
from backend.engines.registry import create_seat_engine, get_engine_display_name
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
    build_yaku_breakdown,
    compute_discard_hints,
    compute_shanten_and_waits,
    count_visible_t34,
    dora_from_indicator,
    format_mjai_action_label,
    format_yaku_name,
    is_red_five,
    normalize_mjai_key,
    tid_to_mjai,
    tile_sort_key,
)

PROJECT_ROOT = Path(__file__).resolve().parents[1]
REPLAYS_DIR = PROJECT_ROOT / "data" / "replays"
REPLAYS_DIR.mkdir(parents=True, exist_ok=True)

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


def mask_event_for_player(ev: dict[str, Any], player_id: int) -> dict[str, Any]:
    """Produce the exact MJAI event visible to `player_id` (hiding opponent private tiles)."""
    t = ev.get("type")
    if t == "start_kyoku":
        masked = dict(ev)
        tehais = ev.get("tehais") or []
        masked["tehais"] = [
            list(tehais[p]) if p == player_id else ["?"] * len(tehais[p])
            for p in range(len(tehais))
        ]
        return masked
    if t == "tsumo" and ev.get("actor") != player_id:
        return {"type": "tsumo", "actor": ev["actor"], "pai": "?"}
    return ev


def format_kyoku_label(round_wind: str, kyoku_num: int) -> str:
    w = WIND_NAMES_ZH.get(round_wind, round_wind)
    n = KYOKU_NUM_ZH.get(kyoku_num, str(kyoku_num))
    return f"{w}{n}局"


def _calc_tier_label(han: int, fu: int, yakuman: bool) -> str:
    if yakuman:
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
    return ""


def _infer_ippatsu_and_double_riichi(log_slice: list[dict[str, Any]], actor: int) -> tuple[bool, bool]:
    """Scan current kyoku events up to win to check ippatsu and double riichi."""
    # Find last start_kyoku
    start_idx = 0
    for i in range(len(log_slice) - 1, -1, -1):
        if log_slice[i].get("type") == "start_kyoku":
            start_idx = i
            break
    kyoku_evs = log_slice[start_idx:]

    reach_idx = -1
    tsumo_before_reach = 0
    call_before_reach = False
    for i, ev in enumerate(kyoku_evs):
        t = ev.get("type")
        if t in ("chi", "pon", "daiminkan", "ankan", "kakan"):
            if reach_idx < 0:
                call_before_reach = True
        if t == "tsumo" and ev.get("actor") == actor and reach_idx < 0:
            tsumo_before_reach += 1
        if t == "reach_accepted" and ev.get("actor") == actor:
            reach_idx = i
            break

    if reach_idx < 0:
        return False, False

    is_double_riichi = (tsumo_before_reach == 1 and not call_before_reach)

    # Ippatsu is valid if no call occurred after reach_accepted and actor had at most 1 tsumo since
    ippatsu = True
    actor_tsumos_after = 0
    for ev in kyoku_evs[reach_idx + 1 :]:
        t = ev.get("type")
        if t in ("chi", "pon", "daiminkan", "ankan", "kakan"):
            ippatsu = False
            break
        if t == "tsumo" and ev.get("actor") == actor:
            actor_tsumos_after += 1
            if actor_tsumos_after > 1:
                ippatsu = False
                break
        if t == "dahai" and ev.get("actor") == actor and actor_tsumos_after >= 1:
            ippatsu = False
            break
    return ippatsu, is_double_riichi


def _evaluate_winner_hand(
    hand_tids: list[int],
    melds_raw: list[Any],
    win_tid: int,
    dora_tids: list[int],
    ura_markers: list[str],
    is_tsumo: bool,
    is_riichi: bool,
    is_ippatsu: bool,
    is_double_riichi: bool,
    is_haitei: bool,
    is_houtei: bool,
    is_rinshan: bool,
    is_chankan: bool,
    player_wind: int,
    round_wind: int,
    honba: int,
    riichi_sticks: int,
) -> Optional[Any]:
    try:
        # HandEvaluator expects 13 tiles (+ win_tid passed to calc)
        tiles_13 = list(hand_tids)
        if len(tiles_13) % 3 == 2 and win_tid in tiles_13:
            tiles_13.remove(win_tid)
        ura_tids = [convert.mjai_to_tid(u) for u in ura_markers] if ura_markers else []
        cond = Conditions(
            tsumo=is_tsumo,
            riichi=is_riichi,
            double_riichi=is_double_riichi,
            ippatsu=is_ippatsu,
            haitei=is_haitei,
            houtei=is_houtei,
            rinshan=is_rinshan,
            chankan=is_chankan,
            player_wind=player_wind,
            round_wind=round_wind,
            honba=0,
            riichi_sticks=0,
        )
        he = HandEvaluator(tiles_13, melds_raw if melds_raw else None)
        res = he.calc(win_tid, dora_indicators=dora_tids, ura_indicators=ura_tids, conditions=cond)
        if res and res.is_win:
            return res
    except Exception:
        pass
    return None


def _meld_type_str(mt: Any) -> str:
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
    def __init__(self, config: GameConfig):
        self.game_id = uuid.uuid4().hex[:10]
        self.config = config
        self.created_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        self.env = riichienv.RiichiEnv(
            game_mode=config.mode,
            seed=config.seed,
            rule=riichienv.GameRule.default_tenhou(),
        )
        self.obs_dict = self.env.reset()
        self.step_id = 0
        self.status: str = "playing"  # playing | round_end | game_end

        # Player labels
        self.player_names: list[str] = []
        counts: dict[str, int] = {}
        for seat in range(4):
            eid = "human" if seat == config.human_seat else config.seat_engines[seat]
            base_name = get_engine_display_name(eid)
            if eid == "human":
                self.player_names.append("你")
            else:
                # Shorten parentheses for clean Tenhou seat plate
                short = base_name.split("（")[0].strip()
                counts[short] = counts.get(short, 0) + 1
                total_same = sum(1 for s in range(4) if s != config.human_seat and config.seat_engines[s] == eid)
                suffix = f" {counts[short]}" if total_same > 1 else ""
                self.player_names.append(f"{short}{suffix}")

        # Seat engines & MJAI cursors
        self.seat_engines: list[Optional[BaseSeatEngine]] = [None, None, None, None]
        self.seat_cursors: list[int] = [0, 0, 0, 0]
        for seat in range(4):
            if seat != config.human_seat:
                eid = config.seat_engines[seat]
                try:
                    self.seat_engines[seat] = create_seat_engine(eid, player_id=seat, game_mode=config.mode)
                except Exception:
                    self.seat_engines[seat] = create_seat_engine("balanced", player_id=seat, game_mode=config.mode)

        # Coach engine
        self.coach_engine_id = config.coach_engine
        self.coach_mode = config.coach_mode
        self.coach: Optional[BaseSeatEngine] = None
        self.coach_cursor = 0
        self.current_coach_advice: Optional[CoachAdvice] = None
        self._coach_cache: dict[tuple[int, str], CoachAdvice] = {}
        if config.human_seat >= 0 and self.coach_engine_id:
            try:
                self.coach = create_seat_engine(self.coach_engine_id, player_id=config.human_seat, game_mode=config.mode)
            except Exception:
                self.coach_engine_id = "balanced"
                self.coach = create_seat_engine("balanced", player_id=config.human_seat, game_mode=config.mode)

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

        # Sync initial kyoku events
        self._sync_rivers_from_log()

        # Background AI driver coordination
        self._ws_send: Optional[Callable[[dict[str, Any]], Coroutine[Any, Any, None]]] = None
        self._loop_task: Optional[asyncio.Task[Any]] = None
        self._lock = asyncio.Lock()
        self._closed = False

    def _sync_rivers_from_log(self, up_to: Optional[int] = None) -> None:
        log = self.env.mjai_log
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
        dora_inds = [tid_to_mjai(t) for t in self.env.dora_indicators]
        dora_tiles = [dora_from_indicator(ind) for ind in dora_inds]
        scores = list(self.env.scores())
        remaining = max(0, len(self.env.wall) - 14)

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
                    dpai = tid_to_mjai(drawn_tid)
                    drawn_item = TileItem(tid=drawn_tid, pai=dpai, is_red=is_red_five(dpai))
                rem_pairs = [(tid, tid_to_mjai(tid)) for tid in rem]
                rem_pairs.sort(key=lambda x: tile_sort_key(x[1]))
                hand_items = [TileItem(tid=tid, pai=p, is_red=is_red_five(p)) for tid, p in rem_pairs]

            meld_items: list[MeldItem] = []
            for m in self.env.melds[seat]:
                mtiles = [tid_to_mjai(t) for t in m.tiles]
                ctile = tid_to_mjai(m.called_tile) if m.called_tile is not None else None
                meld_items.append(
                    MeldItem(
                        type=_meld_type_str(m.meld_type),
                        tiles=mtiles,
                        called_tile=ctile,
                        from_who=m.from_who,
                        opened=bool(m.opened),
                    )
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
                    discards=list(self.rivers[seat]),
                    melds=meld_items,
                )
            )

        legal_items: list[LegalActionItem] = []
        discard_hints: dict[str, dict[str, Any]] = {}
        shanten = 0
        is_tenpai = False
        waits: list[dict[str, Any]] = []

        if human_seat >= 0:
            my_hand_tids = list(self.env.hands[human_seat])
            my_hand_mjai = [tid_to_mjai(t) for t in my_hand_tids]
            all_disc_mjai = [[d.pai for d in r] for r in self.rivers]
            all_meld_mjai = [[m.tiles for m in p.melds] for p in players]
            visible = count_visible_t34(my_hand_mjai, all_disc_mjai, all_meld_mjai, dora_inds)

            if human_obs is not None:
                raw_legal = human_obs.legal_actions()
                legal_items = [_legal_action_to_item(i, a) for i, a in enumerate(raw_legal)]
                discard_tids = [a.tile for a in raw_legal if a.action_type == ActionType.DISCARD and a.tile is not None]
                if discard_tids and len(my_hand_tids) % 3 == 2:
                    discard_hints = compute_discard_hints(my_hand_tids, discard_tids, len(self.env.melds[human_seat]), visible)
                    # Best shanten achievable after a discard
                    if discard_hints:
                        shanten = min(h["shanten"] for h in discard_hints.values())
                        is_tenpai = shanten == 0
                elif len(my_hand_tids) % 3 == 1:
                    shanten, waits = compute_shanten_and_waits(my_hand_tids, len(self.env.melds[human_seat]), visible)
                    is_tenpai = shanten == 0
            elif len(my_hand_tids) % 3 == 1:
                shanten, waits = compute_shanten_and_waits(my_hand_tids, len(self.env.melds[human_seat]), visible)
                is_tenpai = shanten == 0

        advice_to_send = self.current_coach_advice if self.coach_mode == "live" else None

        return TableState(
            game_id=self.game_id,
            status=self.status,  # type: ignore[arg-type]
            mode=self.config.mode,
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
            last_banner=self.last_banner,
            round_summary=self.round_summary,
            game_summary=self.game_summary,
            coach_advice=advice_to_send,
            tenhou_toggles=dict(self.tenhou_toggles),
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
        self._ws_send = send_fn
        await self._broadcast()
        self._ensure_driver_running()

    def _ensure_driver_running(self) -> None:
        if self._loop_task is None or self._loop_task.done():
            self._loop_task = asyncio.create_task(self._advance_until_human())

    async def _feed_seat_engine(self, seat: int, need_action: bool, obs: Any = None) -> Optional[EngineDecision]:
        eng = self.seat_engines[seat]
        if eng is None:
            return None
        log = self.env.mjai_log
        cursor = self.seat_cursors[seat]
        new_evs = [mask_event_for_player(ev, seat) for ev in log[cursor:]]
        self.seat_cursors[seat] = len(log)
        try:
            return await eng.feed_events(new_evs, need_action=need_action, obs=obs)
        except Exception:
            # Fallback to builtin balanced for this turn if external engine errors
            fb = create_seat_engine("balanced", player_id=seat, game_mode=self.config.mode)
            return await fb.feed_events(new_evs, need_action=need_action, obs=obs)

    async def _compute_coach_advice(self, force: bool = False) -> Optional[CoachAdvice]:
        human_seat = self.config.human_seat
        if human_seat < 0 or self.status != "playing":
            return None
        human_obs = self.obs_dict.get(human_seat)
        if human_obs is None or self.coach is None:
            return None
        if not force and self.coach_mode != "live":
            return None

        # Fix #1: Return exact cached advice if this (step_id, engine_id) was already computed!
        cache_key = (self.step_id, self.coach.engine_id)
        if cache_key in self._coach_cache:
            cached = self._coach_cache[cache_key]
            self.current_coach_advice = cached
            return cached

        log = self.env.mjai_log
        new_evs = [mask_event_for_player(ev, human_seat) for ev in log[self.coach_cursor :]]
        self.coach_cursor = len(log)

        used_engine_id = self.coach.engine_id
        used_engine_name = self.coach.name
        decision: Optional[EngineDecision] = None

        try:
            if new_evs:
                decision = await self.coach.feed_events(new_evs, need_action=True, obs=human_obs)
            else:
                # Re-sync from start of match cleanly if cursor was already at end (never silently swap engines!)
                await self.coach.close()
                self.coach = create_seat_engine(self.coach_engine_id, player_id=human_seat, game_mode=self.config.mode)
                full_evs = [mask_event_for_player(ev, human_seat) for ev in log]
                decision = await self.coach.feed_events(full_evs, need_action=True, obs=human_obs)
                used_engine_id = self.coach.engine_id
                used_engine_name = self.coach.name
        except Exception:
            decision = None

        if decision is None or not decision.candidates:
            # Explicit fallback — NEVER mislabel builtin advice under Mortal/Akochan's name!
            fb = create_seat_engine("balanced", player_id=human_seat, game_mode=self.config.mode)
            decision = await fb.feed_events([], need_action=True, obs=human_obs)
            used_engine_id = "balanced"
            used_engine_name = f"{self.coach.name}（此局面由内置兜底）"

        if decision is None:
            return None

        my_hand = list(self.env.hands[human_seat])
        sh = int(riichienv.calculate_shanten(my_hand)) if len(my_hand) % 3 == 1 else 0
        if len(my_hand) % 3 == 2:
            sh = min(int(riichienv.calculate_shanten(my_hand[:i] + my_hand[i + 1 :])) for i in range(len(my_hand)))

        best_cand = decision.candidates[0] if decision.candidates else None
        advice = CoachAdvice(
            engine_id=used_engine_id,
            engine_name=used_engine_name,
            step_id=self.step_id,
            best_action_key=best_cand.action_key if best_cand else normalize_mjai_key(decision.action_mjai),
            best_label=best_cand.label if best_cand else format_mjai_action_label(decision.action_mjai),
            candidates=decision.candidates,
            shanten=sh,
            note=decision.note,
            elapsed_ms=decision.elapsed_ms,
        )
        self.current_coach_advice = advice
        self._coach_cache[cache_key] = advice
        return advice

    async def peek_coach(self) -> Optional[CoachAdvice]:
        async with self._lock:
            advice = await self._compute_coach_advice(force=True)
            if advice is not None and self._ws_send is not None:
                await self._ws_send({"type": "coach", "advice": advice.model_dump()})
            return advice

    async def update_coach_settings(self, engine_id: Optional[str] = None, mode: Optional[str] = None) -> TableState:
        async with self._lock:
            if mode in ("off", "peek", "live"):
                self.coach_mode = mode
            if engine_id and engine_id != self.coach_engine_id and self.config.human_seat >= 0:
                if self.coach is not None:
                    await self.coach.close()
                self.coach_engine_id = engine_id
                try:
                    self.coach = create_seat_engine(engine_id, player_id=self.config.human_seat, game_mode=self.config.mode)
                except Exception:
                    self.coach_engine_id = "balanced"
                    self.coach = create_seat_engine("balanced", player_id=self.config.human_seat, game_mode=self.config.mode)
                # Reset cursor so new coach replays current kyoku/game events from scratch cleanly
                self.coach_cursor = 0
                self.current_coach_advice = None

            if self.coach_mode == "live" and self.status == "playing" and self.config.human_seat in self.obs_dict:
                await self._compute_coach_advice(force=True)
            await self._broadcast()
            return self._build_table_state()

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
        pre_hands: list[list[int]],
        pre_melds: list[list[Any]],
        pre_kyoku_label: str,
        pre_scores: list[int],
        pre_ctx: dict[str, Any],
        end_idx: int,
        new_events: list[dict[str, Any]],
    ) -> None:
        """Build rich Chinese RoundSummary (with exact han/fu/yaku/points via HandEvaluator) and freeze snapshot."""
        self._sync_rivers_from_log(up_to=end_idx)

        horas = [e for e in new_events if e.get("type") == "hora"]
        ryukyokus = [e for e in new_events if e.get("type") == "ryukyoku"]

        last_ev_before_win = None
        last_dahai_pai = ""
        for ev in reversed(self.env.mjai_log[:end_idx]):
            if ev.get("type") in ("dahai", "kakan", "ankan", "tsumo"):
                last_ev_before_win = ev
                last_dahai_pai = ev.get("pai", "")
                break

        pre_oya: int = pre_ctx["oya"]
        pre_rw_int: int = pre_ctx["round_wind_int"]
        pre_rw_str: str = pre_ctx["round_wind_str"]
        pre_honba: int = pre_ctx["honba"]
        pre_rsticks: int = pre_ctx["riichi_sticks"]
        pre_dora_tids: list[int] = pre_ctx["dora_tids"]
        pre_dora_strs = [tid_to_mjai(t) for t in pre_dora_tids]
        pre_riichi_flags: list[bool] = pre_ctx["riichi_declared"]
        pre_is_rinshan: bool = pre_ctx["is_rinshan"]
        pre_remaining: int = pre_ctx["remaining"]

        deltas = [0, 0, 0, 0]
        winners: list[WinnerDetail] = []
        tenpai_seats: list[int] = []
        reason = ""
        kind = "hora" if horas else "ryukyoku"

        if horas:
            win_results = self.env.win_results or {}
            for h_ev in horas:
                ev_deltas = h_ev.get("deltas") or [0, 0, 0, 0]
                for i in range(4):
                    deltas[i] += int(ev_deltas[i])
                actor = int(h_ev["actor"])
                target = int(h_ev.get("target", actor))
                is_tsumo = bool(h_ev.get("tsumo", actor == target))
                ura = list(h_ev.get("ura_markers") or [])
                is_oya = (actor == pre_oya)
                p_wind_int = (actor - pre_oya) % 4
                p_wind_str = SEAT_WINDS[p_wind_int]
                is_riichi = bool(pre_riichi_flags[actor])

                hand_strs = sorted([tid_to_mjai(t) for t in pre_hands[actor]], key=tile_sort_key)
                w_tile = last_dahai_pai
                win_tid: Optional[int] = None
                if is_tsumo and pre_hands[actor]:
                    for ev in reversed(self.env.mjai_log[:end_idx]):
                        if ev.get("type") == "tsumo" and ev.get("actor") == actor:
                            w_tile = ev.get("pai", w_tile)
                            break
                    if pre_ctx.get("drawn_tile") is not None:
                        win_tid = int(pre_ctx["drawn_tile"])
                    if w_tile in hand_strs:
                        hand_strs.remove(w_tile)
                else:
                    ld = pre_ctx.get("last_discard")
                    if ld is not None:
                        win_tid = int(ld[1]) if isinstance(ld, (tuple, list)) else int(ld)

                if win_tid is None and w_tile:
                    try:
                        win_tid = int(convert.mjai_to_tid(w_tile))
                    except Exception:
                        win_tid = None

                # Evaluate exact han / fu / yaku / base points using HandEvaluator
                wr = win_results.get(actor) if isinstance(win_results, dict) else None
                if wr is None and win_tid is not None:
                    is_ippatsu, is_dbl_riichi = _infer_ippatsu_and_double_riichi(
                        self.env.mjai_log[:end_idx], actor
                    ) if is_riichi else (False, False)
                    is_chankan = (not is_tsumo) and (last_ev_before_win is not None and last_ev_before_win.get("type") == "kakan")
                    is_haitei = is_tsumo and pre_remaining == 0 and not pre_is_rinshan
                    is_houtei = (not is_tsumo) and pre_remaining == 0 and not is_chankan
                    wr = _evaluate_winner_hand(
                        hand_tids=pre_hands[actor],
                        melds_raw=pre_melds[actor],
                        win_tid=win_tid,
                        dora_tids=pre_dora_tids,
                        ura_markers=ura if is_riichi else [],
                        is_tsumo=is_tsumo,
                        is_riichi=is_riichi,
                        is_ippatsu=is_ippatsu,
                        is_double_riichi=is_dbl_riichi,
                        is_haitei=is_haitei,
                        is_houtei=is_houtei,
                        is_rinshan=is_tsumo and pre_is_rinshan,
                        is_chankan=is_chankan,
                        player_wind=p_wind_int,
                        round_wind=pre_rw_int,
                        honba=pre_honba,
                        riichi_sticks=pre_rsticks,
                    )

                han = int(getattr(wr, "han", 0)) if wr else 0
                fu = int(getattr(wr, "fu", 0)) if wr else 0
                yakuman = bool(getattr(wr, "yakuman", False)) if wr else False
                pts = int(ev_deltas[actor])

                tsumo_ko = 0
                tsumo_oya = 0
                base_points = 0
                score_text = ""
                if wr:
                    if is_tsumo:
                        tsumo_ko = int(getattr(wr, "tsumo_agari_ko", 0))
                        if is_oya:
                            tsumo_oya = tsumo_ko
                            base_points = tsumo_ko * 3
                            score_text = f"{tsumo_ko}点 ALL"
                        else:
                            tsumo_oya = int(getattr(wr, "tsumo_agari_oya", 0))
                            base_points = tsumo_ko * 2 + tsumo_oya
                            score_text = f"{tsumo_ko} / {tsumo_oya}点"
                    else:
                        base_points = int(getattr(wr, "ron_agari", 0))
                        score_text = f"{base_points}点"
                else:
                    base_points = max(0, pts - pre_honba * 300 - pre_rsticks * 1000)
                    score_text = f"{base_points}点"

                tier_label = _calc_tier_label(han, fu, yakuman)
                meld_items = [
                    MeldItem(
                        type=_meld_type_str(m.meld_type),
                        tiles=[tid_to_mjai(t) for t in m.tiles],
                        called_tile=tid_to_mjai(m.called_tile) if m.called_tile is not None else None,
                        from_who=m.from_who,
                        opened=bool(m.opened),
                    )
                    for m in pre_melds[actor]
                ]
                is_open_hand = any(m.opened for m in meld_items)
                all_win_tiles = list(hand_strs) + ([w_tile] if w_tile else [])
                for mi in meld_items:
                    all_win_tiles.extend(mi.tiles)

                yaku_items: list[dict[str, Any]] = []
                if wr and getattr(wr, "yaku", None):
                    yaku_items = build_yaku_breakdown(
                        yaku_ids=[int(y) for y in wr.yaku],
                        all_tiles_mjai=all_win_tiles,
                        dora_indicators=pre_dora_strs,
                        ura_indicators=ura if is_riichi else [],
                        is_open=is_open_hand,
                    )

                winners.append(
                    WinnerDetail(
                        seat=actor,
                        name=self.player_names[actor],
                        is_oya=is_oya,
                        is_tsumo=is_tsumo,
                        from_seat=target,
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
                        yakuman=yakuman,
                        dora_indicators=pre_dora_strs,
                        ura_dora_indicators=ura if is_riichi else [],
                        honba=pre_honba,
                        riichi_sticks=pre_rsticks,
                        is_riichi=is_riichi,
                        round_wind=pre_rw_str,
                        seat_wind=p_wind_str,
                    )
                )
        elif ryukyokus:
            r_ev = ryukyokus[0]
            deltas = [int(x) for x in (r_ev.get("deltas") or [0, 0, 0, 0])]
            raw_reason = str(r_ev.get("reason", "exhaustive_draw"))
            reason = RYUKYOKU_REASON_ZH.get(raw_reason, "流局")
            for p in range(4):
                if deltas[p] > 0:
                    tenpai_seats.append(p)
                elif len(pre_hands[p]) % 3 == 1:
                    try:
                        if riichienv.calculate_shanten(pre_hands[p]) == 0:
                            tenpai_seats.append(p)
                    except Exception:
                        pass
            tenpai_seats = sorted(set(tenpai_seats))

        scores_after = [pre_scores[i] + deltas[i] for i in range(4)]
        # Also read exact post-round scores from next start_kyoku or env.scores()
        if self.env.done():
            scores_after = list(self.env.scores())
        else:
            for e in new_events:
                if e.get("type") == "start_kyoku" and e.get("scores"):
                    scores_after = [int(x) for x in e["scores"]]
                    break

        all_hands = [
            sorted([tid_to_mjai(t) for t in pre_hands[p]], key=tile_sort_key)
            for p in range(4)
        ]

        start_scores = list(self.kyoku_start_scores)
        riichi_spent = list(self.kyoku_riichi_spent)
        net_deltas = [scores_after[i] - start_scores[i] for i in range(4)]

        self.round_summary = RoundSummary(
            kind=kind,  # type: ignore[arg-type]
            reason=reason,
            kyoku_label=pre_kyoku_label,
            honba=pre_honba,
            kyotaku_total=pre_rsticks * 1000,
            start_scores=start_scores,
            riichi_spent=riichi_spent,
            deltas=deltas,
            net_deltas=net_deltas,
            scores_after=scores_after,
            winners=winners,
            tenpai_seats=tenpai_seats,
            all_hands=all_hands,
        )

        # Build frozen state reflecting end of that round with all hands visible
        self.status = "round_end"
        # Temporarily build snapshot using pre-round hands & melds
        frozen = self._build_table_state_from_snapshot(pre_hands, pre_melds, pre_kyoku_label, scores_after)
        self.frozen_state = frozen
        # Advance river parser past next start_kyoku only when user clicks continue_next_round!
        if self.env.done():
            self._save_replay()

    def _build_table_state_from_snapshot(
        self,
        hands_tids: list[list[int]],
        melds_raw: list[list[Any]],
        kyoku_label: str,
        scores_after: list[int],
    ) -> TableState:
        rw, knum, honba, rsticks, oya = self._current_round_meta()
        dora_inds = [tid_to_mjai(t) for t in self.env.dora_indicators]
        players: list[SeatView] = []
        for seat in range(4):
            pairs = sorted([(tid, tid_to_mjai(tid)) for tid in hands_tids[seat]], key=lambda x: tile_sort_key(x[1]))
            meld_items = [
                MeldItem(
                    type=_meld_type_str(m.meld_type),
                    tiles=[tid_to_mjai(t) for t in m.tiles],
                    called_tile=tid_to_mjai(m.called_tile) if m.called_tile is not None else None,
                    from_who=m.from_who,
                    opened=bool(m.opened),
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
                    is_riichi=bool(self.env.riichi_declared[seat]),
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
        )

    def _save_replay(self) -> str:
        if self.replay_saved:
            return self.game_id
        self.replay_saved = True
        kyoku_count = sum(1 for e in self.env.mjai_log if e.get("type") == "start_kyoku")
        scores = list(self.env.scores())
        ranks = list(self.env.ranks()) if self.env.done() else [1, 2, 3, 4]
        payload = {
            "replay_id": self.game_id,
            "created_at": self.created_at,
            "mode": self.config.mode,
            "human_seat": self.config.human_seat,
            "names": self.player_names,
            "seat_engines": self.config.seat_engines,
            "final_scores": scores,
            "ranks": ranks,
            "kyoku_count": kyoku_count,
            "events": self.env.mjai_log,
        }
        out_path = REPLAYS_DIR / f"{self.game_id}.json"
        out_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        return self.game_id

    async def save_replay_now(self) -> str:
        """Allow saving an in-progress match for immediate review if desired."""
        kyoku_count = sum(1 for e in self.env.mjai_log if e.get("type") == "start_kyoku")
        scores = list(self.env.scores())
        # Compute provisional ranks from scores
        order = sorted(range(4), key=lambda p: (-scores[p], p))
        ranks = [0, 0, 0, 0]
        for r, p in enumerate(order, start=1):
            ranks[p] = r
        payload = {
            "replay_id": self.game_id,
            "created_at": self.created_at,
            "mode": self.config.mode,
            "human_seat": self.config.human_seat,
            "names": self.player_names,
            "seat_engines": self.config.seat_engines,
            "final_scores": scores,
            "ranks": ranks,
            "kyoku_count": kyoku_count,
            "events": self.env.mjai_log,
        }
        out_path = REPLAYS_DIR / f"{self.game_id}.json"
        out_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        return self.game_id

    async def _step_env(self, actions: dict[int, Any]) -> None:
        prev_len = len(self.env.mjai_log)
        pre_hands = [list(h) for h in self.env.hands]
        pre_melds = [list(m) for m in self.env.melds]
        rw, knum, pre_honba, pre_rsticks, pre_oya = self._current_round_meta()
        pre_kyoku_label = format_kyoku_label(rw, knum)
        pre_scores = list(self.env.scores())
        pre_ctx = {
            "oya": pre_oya,
            "round_wind_int": int(self.env.round_wind),
            "round_wind_str": rw,
            "honba": pre_honba,
            "riichi_sticks": pre_rsticks,
            "dora_tids": list(self.env.dora_indicators),
            "riichi_declared": [bool(x) for x in self.env.riichi_declared],
            "is_rinshan": bool(self.env.is_rinshan_flag),
            "remaining": max(0, len(self.env.wall) - 14),
            "drawn_tile": self.env.drawn_tile,
            "last_discard": self.env.last_discard,
        }

        self.obs_dict = self.env.step(actions)
        self.step_id += 1
        self.current_coach_advice = None
        self._coach_cache.clear()
        self._last_step_was_call = False

        new_events = self.env.mjai_log[prev_len:]
        end_kyoku_offset = next((i for i, e in enumerate(new_events) if e.get("type") == "end_kyoku"), None)

        if end_kyoku_offset is not None:
            self._capture_round_end(
                pre_hands=pre_hands,
                pre_melds=pre_melds,
                pre_kyoku_label=pre_kyoku_label,
                pre_scores=pre_scores,
                pre_ctx=pre_ctx,
                end_idx=prev_len + end_kyoku_offset + 1,
                new_events=new_events,
            )
            # Clear auto_tsumogiri on round end (standard Tenhou behavior!)
            self.tenhou_toggles["auto_tsumogiri"] = False
            await self._broadcast()
        else:
            self._sync_rivers_from_log()
            if self.env.done():
                self._finalize_game()
            await self._broadcast()

    def _finalize_game(self) -> None:
        self.status = "game_end"
        self.round_summary = None
        self.frozen_state = None
        replay_id = self._save_replay()
        self.game_summary = GameSummary(
            game_id=self.game_id,
            replay_id=replay_id,
            scores=list(self.env.scores()),
            ranks=list(self.env.ranks()),
            names=list(self.player_names),
            seat_engines=list(self.config.seat_engines),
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
            await self._broadcast()
        self._ensure_driver_running()
        return self._build_table_state()

    async def submit_human_action(self, action_index: int) -> TableState:
        async with self._lock:
            if self.status != "playing":
                return self._build_table_state()
            human_seat = self.config.human_seat
            if human_seat not in self.obs_dict:
                return self._build_table_state()

            human_obs = self.obs_dict[human_seat]
            legal = human_obs.legal_actions()
            if not (0 <= action_index < len(legal)):
                return self._build_table_state()

            chosen_actions: dict[int, Any] = {human_seat: legal[action_index]}
            # Also collect simultaneous AI actions (e.g. multiple players reacting to a discard)
            for pid, obs in self.obs_dict.items():
                if pid == human_seat:
                    continue
                dec = await self._feed_seat_engine(pid, need_action=True, obs=obs)
                chosen_actions[pid] = _match_mjai_to_legal(obs, dec.action_mjai if dec else {"type": "none"})

            await self._step_env(chosen_actions)
        self._ensure_driver_running()
        return self._build_table_state()

    async def _advance_until_human(self) -> None:
        while not self._closed:
            async with self._lock:
                if self.status != "playing" or self.env.done():
                    return

                # Uniform Tenhou metronome pacing (absorbs compute time variance between Mortal & Akochan!)
                base_beat = self.config.ai_delay_ms / 1000.0
                min_beat = 0.0 if base_beat <= 0 else (max(base_beat * 2.2, 0.72) if self._last_step_was_call else max(base_beat, 0.28))

                human_seat = self.config.human_seat
                if human_seat >= 0 and human_seat in self.obs_dict:
                    # Check automatic post-Riichi tsumogiri & Tenhou convenience toggles
                    auto_res = self._check_human_auto_action(self.obs_dict[human_seat])
                    if auto_res is not None:
                        auto_act, should_pause = auto_res
                        if should_pause and base_beat > 0:
                            # Let the player visibly see their drawn tile for ~340ms before auto-tsumogiri
                            rem = max(base_beat, 0.34) - (time.monotonic() - self._last_broadcast_ts)
                            if rem > 0:
                                await asyncio.sleep(rem)
                        chosen_actions: dict[int, Any] = {human_seat: auto_act}
                        for pid, obs in self.obs_dict.items():
                            if pid == human_seat:
                                continue
                            dec = await self._feed_seat_engine(pid, need_action=True, obs=obs)
                            chosen_actions[pid] = _match_mjai_to_legal(obs, dec.action_mjai if dec else {"type": "none"})
                        await self._step_env(chosen_actions)
                    else:
                        # Human's turn to think! Compute live coach advice if enabled.
                        if self.coach_mode == "live" and self.current_coach_advice is None:
                            await self._compute_coach_advice(force=False)
                            await self._broadcast()
                        return
                else:
                    # Pure AI turn(s): compute first, then sleep ONLY remaining metronome beat!
                    chosen_actions = {}
                    is_pure_pass_round = True
                    for pid, obs in self.obs_dict.items():
                        dec = await self._feed_seat_engine(pid, need_action=True, obs=obs)
                        act = _match_mjai_to_legal(obs, dec.action_mjai if dec else {"type": "none"})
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
        for eng in self.seat_engines:
            if eng is not None:
                await eng.close()
        if self.coach is not None:
            await self.coach.close()


class GameManager:
    def __init__(self) -> None:
        self.sessions: dict[str, GameSession] = {}

    async def create_game(self, config: GameConfig) -> GameSession:
        # Clean up old sessions if too many (keep solo local memory tiny)
        if len(self.sessions) > 6:
            oldest_id = next(iter(self.sessions))
            old = self.sessions.pop(oldest_id)
            await old.close()
        session = GameSession(config)
        self.sessions[session.game_id] = session
        return session

    def get(self, game_id: str) -> Optional[GameSession]:
        return self.sessions.get(game_id)

    async def close_all(self) -> None:
        for s in list(self.sessions.values()):
            await s.close()
        self.sessions.clear()
