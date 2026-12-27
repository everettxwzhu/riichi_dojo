from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Optional

from fastapi import FastAPI, HTTPException, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from backend.engines.mortal_engine import discover_mortal_models, download_mortal_model
from backend.engines.registry import create_seat_engine, list_engines
from backend.external_sync import (
    AMAE_DEFAULT_MODES,
    add_or_sync_majsoul_account,
    add_or_sync_tenhou_account,
    add_or_update_manual_account,
    delete_saved_account,
    import_majsoul_client_sync,
    save_career_goal,
    search_majsoul_players,
    sync_all_external_accounts,
    sync_existing_account,
    sync_tenhou_logs_for_account,
    sync_tenhou_xml_files_for_account,
    update_account_meta,
)
from backend.game_manager import GameManager, mask_event_for_player
from backend.k_session import KRulesConfig, k_session_store
from backend.league import LeagueCreateConfig, league_store
from backend.llm_client import (
    MATCH_SUMMARY_SYSTEM_PROMPT,
    fetch_llm_models,
    get_public_llm_settings,
    save_llm_settings,
    set_active_llm_model,
    stream_llm_explanation,
    test_llm_connection,
)
from backend.llm_protocol import build_rdmp_packet, format_mpsz_compact
from backend.mistake_deck import (
    add_card_from_training,
    answer_mistake_card,
    build_cards_from_replay_report,
    delete_mistake_card,
    list_mistake_cards,
    reset_mistake_card,
    upsert_mistake_cards,
)
from backend.models import GameConfig
from backend.reviewer import (
    delete_replay,
    import_mjai_jsonl,
    list_replays,
    load_replay_raw,
    reconstruct_replay_frames,
    run_ai_review,
    run_divergence_review,
)
from backend.screenshot_ocr import ocr_screenshots_base64
from backend.stats import compute_career_stats
from backend.tenhou_mjlog import import_tenhou_url_as_local_replay
from backend.training import (
    generate_chinitsu_problem,
    generate_nanikiru_problem,
    generate_score_problem,
    get_nanikiru_record,
    grade_chinitsu_answer,
    grade_nanikiru_answer,
)
from backend.yaku_arcade import get_arcade_catalog_payload

PROJECT_ROOT = Path(__file__).resolve().parents[1]
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"

game_manager = GameManager()


@asynccontextmanager
async def lifespan(app: FastAPI):
    yield
    await game_manager.close_all()
    from backend.engines.epsilon_engine import _DAEMON
    await _DAEMON.shutdown()


app = FastAPI(title="雀道 Riichi Dojo", lifespan=lifespan)

@app.middleware("http")
async def allow_cors_and_private_network(request, call_next):
    """Allow local browser bookmarklets from HTTPS Majsoul/Tenhou tabs to sync cleanly to localhost (incl. Chrome PNA)."""
    origin = request.headers.get("origin") or "*"
    if request.method == "OPTIONS":
        req_headers = request.headers.get("access-control-request-headers") or "Content-Type"
        return Response(
            status_code=204,
            headers={
                "Access-Control-Allow-Origin": origin,
                "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
                "Access-Control-Allow-Headers": req_headers,
                "Access-Control-Allow-Private-Network": "true",
                "Access-Control-Max-Age": "600",
                "Vary": "Origin, Access-Control-Request-Method, Access-Control-Request-Headers, Access-Control-Request-Private-Network",
            },
        )
    response = await call_next(request)
    response.headers["Access-Control-Allow-Origin"] = origin
    response.headers["Access-Control-Allow-Private-Network"] = "true"
    return response


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {"ok": True, "engines": [e.model_dump() for e in list_engines()]}


@app.get("/api/engines")
async def get_engines() -> list[dict[str, Any]]:
    return [e.model_dump() for e in list_engines()]


@app.get("/api/models/catalog")
async def get_models_catalog() -> list[dict[str, Any]]:
    return discover_mortal_models()


@app.post("/api/models/download/{model_key}")
async def trigger_model_download(model_key: str) -> dict[str, Any]:
    try:
        return await download_mortal_model(model_key)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.post("/api/games")
async def create_game(config: GameConfig) -> dict[str, Any]:
    session = await game_manager.create_game(config)
    return {"game_id": session.game_id, "state": session.get_state().model_dump()}


@app.get("/api/games/resumable")
async def get_resumable_game() -> dict[str, Any]:
    return {"resumable": game_manager.get_resumable_info()}


@app.post("/api/games/resume")
async def resume_last_game() -> dict[str, Any]:
    try:
        session = await game_manager.resume_last_game()
        return {"game_id": session.game_id, "state": session.get_state().model_dump()}
    except Exception as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.delete("/api/games/resumable")
async def discard_resumable_game() -> dict[str, Any]:
    game_manager.discard_resumable()
    return {"ok": True}


@app.get("/api/games/{game_id}")
async def get_game(game_id: str) -> dict[str, Any]:
    session = game_manager.get(game_id)
    if session is None:
        raise HTTPException(status_code=404, detail="对局不存在或已过期")
    return session.get_state().model_dump()


class ActionRequest(BaseModel):
    action_index: int
    step_id: Optional[int] = None


@app.post("/api/games/{game_id}/action")
async def post_action(game_id: str, req: ActionRequest) -> dict[str, Any]:
    session = game_manager.get(game_id)
    if session is None:
        raise HTTPException(status_code=404, detail="对局不存在")
    state = await session.submit_human_action(req.action_index, expected_step_id=req.step_id)
    return state.model_dump()


@app.post("/api/games/{game_id}/next-round")
async def next_round(game_id: str) -> dict[str, Any]:
    session = game_manager.get(game_id)
    if session is None:
        raise HTTPException(status_code=404, detail="对局不存在")
    state = await session.continue_next_round()
    return state.model_dump()


@app.post("/api/games/{game_id}/coach/peek")
async def peek_coach(game_id: str) -> dict[str, Any]:
    session = game_manager.get(game_id)
    if session is None:
        raise HTTPException(status_code=404, detail="对局不存在")
    advice = await session.peek_coach()
    return {"advice": advice.model_dump() if advice else None}


class CoachSettingsRequest(BaseModel):
    engine_id: Optional[str] = None
    mode: Optional[str] = None


@app.post("/api/games/{game_id}/coach/settings")
async def update_coach(game_id: str, req: CoachSettingsRequest) -> dict[str, Any]:
    session = game_manager.get(game_id)
    if session is None:
        raise HTTPException(status_code=404, detail="对局不存在")
    state = await session.update_coach_settings(engine_id=req.engine_id, mode=req.mode)
    return state.model_dump()


class TogglesRequest(BaseModel):
    auto_win: Optional[bool] = None
    no_call: Optional[bool] = None
    auto_tsumogiri: Optional[bool] = None


@app.post("/api/games/{game_id}/toggles")
async def update_toggles(game_id: str, req: TogglesRequest) -> dict[str, Any]:
    session = game_manager.get(game_id)
    if session is None:
        raise HTTPException(status_code=404, detail="对局不存在")
    toggles = {k: v for k, v in req.model_dump().items() if v is not None}
    state = await session.update_tenhou_toggles(toggles)
    return state.model_dump()


@app.post("/api/games/{game_id}/save-replay")
async def save_replay(game_id: str) -> dict[str, Any]:
    session = game_manager.get(game_id)
    if session is None:
        raise HTTPException(status_code=404, detail="对局不存在")
    replay_id = await session.save_replay_now()
    return {"replay_id": replay_id}


@app.get("/api/games/{game_id}/llm-packet")
async def get_live_llm_packet(game_id: str) -> dict[str, Any]:
    session = game_manager.get(game_id)
    if session is None:
        raise HTTPException(status_code=404, detail="对局不存在")
    return await session.build_llm_packet()


@app.websocket("/ws/games/{game_id}")
async def game_ws(websocket: WebSocket, game_id: str) -> None:
    session = game_manager.get(game_id)
    if session is None:
        await websocket.close(code=4404)
        return
    await websocket.accept()

    async def send_json(data: dict[str, Any]) -> None:
        await websocket.send_json(data)

    await session.attach_ws(send_json)
    try:
        while True:
            msg = await websocket.receive_json()
            try:
                mtype = msg.get("type")
                if mtype == "action":
                    raw_step = msg.get("step_id")
                    expected_step = int(raw_step) if raw_step is not None else None
                    await session.submit_human_action(int(msg["action_index"]), expected_step_id=expected_step)
                elif mtype == "next_round":
                    await session.continue_next_round()
                elif mtype == "coach_peek":
                    await session.peek_coach()
                elif mtype == "coach_settings":
                    await session.update_coach_settings(engine_id=msg.get("engine_id"), mode=msg.get("mode"))
                elif mtype == "toggles":
                    await session.update_tenhou_toggles(msg.get("toggles") or {})
                elif mtype == "ping":
                    await websocket.send_json({"type": "pong"})
            except WebSocketDisconnect:
                raise
            except Exception:
                import traceback
                traceback.print_exc()
    except WebSocketDisconnect:
        pass
    except Exception:
        import traceback
        traceback.print_exc()
    finally:
        session.detach_ws(send_json)


# === Replay & Post-Game AI Review APIs ===

@app.get("/api/replays")
async def get_replays() -> list[dict[str, Any]]:
    return [r.model_dump() for r in list_replays()]


@app.get("/api/replays/{replay_id}")
async def get_replay(replay_id: str) -> dict[str, Any]:
    raw = load_replay_raw(replay_id)
    if raw is None:
        raise HTTPException(status_code=404, detail="牌谱不存在")
    return reconstruct_replay_frames(raw)


@app.delete("/api/replays/{replay_id}")
async def remove_replay(replay_id: str) -> dict[str, Any]:
    if not delete_replay(replay_id):
        raise HTTPException(status_code=404, detail="牌谱不存在")
    return {"ok": True, "replay_id": replay_id}


class ImportReplayRequest(BaseModel):
    jsonl: str
    name: str = "导入牌谱"
    human_seat: int = 0


@app.post("/api/replays/import")
async def import_replay(req: ImportReplayRequest) -> dict[str, Any]:
    try:
        data = import_mjai_jsonl(req.jsonl, name=req.name, human_seat=req.human_seat)
        return {"replay_id": data["replay_id"]}
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"牌谱解析失败: {e}")


class ReviewRequest(BaseModel):
    engine_id: str = "mortal"
    player_id: Optional[int] = None
    auto_collect_mistakes: bool = True


@app.post("/api/replays/{replay_id}/analyze")
async def analyze_replay(replay_id: str, req: ReviewRequest) -> dict[str, Any]:
    raw = load_replay_raw(replay_id)
    if raw is None:
        raise HTTPException(status_code=404, detail="牌谱不存在")
    try:
        report = await run_ai_review(raw, engine_id=req.engine_id, player_id=req.player_id)
        data = report.model_dump()
        if req.auto_collect_mistakes:
            reconstructed = reconstruct_replay_frames(raw)
            cards = build_cards_from_replay_report(raw, reconstructed, data)
            data["collected_mistakes"] = upsert_mistake_cards(cards)
        return data
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"AI 复盘分析失败: {e}")


class CompareEnginesRequest(BaseModel):
    engine_a: str = "mortal"
    engine_b: str = "akochan"
    player_id: Optional[int] = None


@app.post("/api/replays/{replay_id}/compare")
async def compare_replay_engines(replay_id: str, req: CompareEnginesRequest) -> dict[str, Any]:
    raw = load_replay_raw(replay_id)
    if raw is None:
        raise HTTPException(status_code=404, detail="牌谱不存在")
    if req.engine_a == req.engine_b:
        raise HTTPException(status_code=400, detail="请选择两个不同的 AI 引擎进行分歧对比")
    try:
        return await run_divergence_review(
            raw,
            engine_a=req.engine_a,
            engine_b=req.engine_b,
            player_id=req.player_id,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"多引擎分歧对比失败: {e}")


class ReplayLlmPacketRequest(BaseModel):
    frame_index: int
    player_id: int = 0
    engine_id: str = "mortal"
    engine_name: Optional[str] = None
    candidates: Optional[list[dict[str, Any]]] = None
    actual_label: Optional[str] = None
    actual_action_key: Optional[str] = None
    severity: Optional[str] = None


@app.post("/api/replays/{replay_id}/llm-packet")
async def get_replay_llm_packet(replay_id: str, req: ReplayLlmPacketRequest) -> dict[str, Any]:
    raw = load_replay_raw(replay_id)
    if raw is None:
        raise HTTPException(status_code=404, detail="牌谱不存在")
    reconstructed = reconstruct_replay_frames(raw)
    frames = reconstructed.get("frames") or []
    if not (0 <= req.frame_index < len(frames)):
        raise HTTPException(status_code=400, detail="帧索引越界")
    frame = frames[req.frame_index]
    cands = req.candidates
    eng_name = req.engine_name or req.engine_id

    # If review candidates weren't supplied, evaluate this exact single frame on-the-fly with Mortal/engine!
    if not cands:
        ev_idx = int(frame["event_index"])
        events = raw.get("events") or []
        ai = create_seat_engine(req.engine_id, player_id=req.player_id, game_mode=raw.get("mode", "4p-red-east"))
        eng_name = ai.name
        try:
            # Feed events up to frame (if frame itself is player's dahai, feed strictly before it)
            end_i = ev_idx if (events[ev_idx].get("type") == "dahai" and int(events[ev_idx].get("actor", -1)) == req.player_id) else ev_idx + 1
            masked = [mask_event_for_player(e, req.player_id) for e in events[:end_i]]
            dec = await ai.feed_events(masked, need_action=True, obs=None)
            if dec and dec.candidates:
                cands = [c.model_dump() for c in dec.candidates]
        finally:
            await ai.close()

    return build_rdmp_packet(
        mode=str(raw.get("mode", "4p-red-east")),
        rule_preset=str(raw.get("rule_preset", "tenhou")),
        kyoku_label=str(frame["kyoku_label"]),
        round_wind=str(frame["round_wind"]),
        honba=int(frame["honba"]),
        riichi_sticks=int(frame["riichi_sticks"]),
        oya=int(frame["oya"]),
        remaining_tiles=int(frame["remaining_tiles"]),
        dora_indicators=list(frame["dora_indicators"]),
        players=list(frame["players"]),
        actor_seat=req.player_id,
        engine_name=eng_name,
        candidates=cands or [],
        actual_choice_label=req.actual_label,
        actual_choice_key=req.actual_action_key,
        severity=req.severity,
        source_label=f"牌谱复盘({replay_id})",
        turn_in_kyoku=int(frame.get("turn_in_kyoku", 1)),
    )


class ReplaySummaryLlmRequest(BaseModel):
    report: dict[str, Any]
    player_id: int = 0
    extra_question: Optional[str] = None
    model: Optional[str] = None


@app.post("/api/replays/{replay_id}/llm-summary")
async def stream_replay_llm_summary(replay_id: str, req: ReplaySummaryLlmRequest) -> StreamingResponse:
    """Stream a holistic post-match coaching summary across the match's top mistakes/blunders."""
    raw = load_replay_raw(replay_id)
    if raw is None:
        raise HTTPException(status_code=404, detail="牌谱不存在")

    reconstructed = reconstruct_replay_frames(raw)
    frames_by_idx = {int(f["frame_index"]): f for f in (reconstructed.get("frames") or [])}
    rep = req.report
    pid = req.player_id
    names = raw.get("names") or ["东家", "南家", "西家", "北家"]
    final_scores = raw.get("final_scores") or [25000, 25000, 25000, 25000]
    ranks = raw.get("ranks") or [1, 2, 3, 4]
    mode_zh = {"4p-red-half": "四麻半庄战", "4p-red-east": "四麻东风战", "4p-red-single": "四麻一局战"}.get(
        str(raw.get("mode", "4p-red-half")), "四麻对局"
    )

    decisions = list(rep.get("decisions") or [])
    bad_hands = [d for d in decisions if not d.get("is_match")]
    bad_hands.sort(
        key=lambda d: (
            0 if d.get("severity") == "blunder" else (1 if d.get("severity") == "mistake" else 2),
            -float(d.get("ev_diff", 0.0)),
        )
    )
    top_bad = bad_hands[:6]

    lines = [
        f"# 整局实战复盘数据包（{mode_zh} · 共 {raw.get('kyoku_count', 1)} 局）",
        f"- 分析对象：{names[pid] if 0 <= pid < len(names) else f'座位{pid+1}'} | 终局顺位：第 {ranks[pid] if 0 <= pid < len(ranks) else '?'} 位（{final_scores[pid] if 0 <= pid < len(final_scores) else 25000} 点）",
        f"- 复盘引擎：{rep.get('engine_name', 'Mortal')}",
        f"- 整体表现：共评估 {rep.get('total_decisions', len(decisions))} 手 | 一致率 **{rep.get('match_rate', 0)}%** | 综合评分 **{rep.get('rating', 0)}** | 恶手 {rep.get('blunders_count', 0)} 手 | 疑问手 {rep.get('mistakes_count', 0)} 手",
        "",
        "## 本局最伤分的关键失误（按严重度排序）",
    ]
    if not top_bad:
        lines.append("本局与 AI 几乎完全一致，没有明显恶手！请从高阶细节角度给予肯定与精进建议。")
    else:
        for i, d in enumerate(top_bad, start=1):
            fidx = int(d.get("frame_index", 0))
            fr = frames_by_idx.get(fidx)
            hand_str = ""
            ctx_str = ""
            if fr:
                players = fr.get("players") or []
                me = next((p for p in players if int(p["seat"]) == pid), None)
                if me:
                    tiles = [t["pai"] for t in (me.get("hand") or [])]
                    if me.get("drawn_tile"):
                        tiles.append(me["drawn_tile"]["pai"])
                    hand_str = format_mpsz_compact(tiles)
                    melds = me.get("melds") or []
                    if melds:
                        hand_str += " | 副露:" + ",".join(f"{m['type']}({''.join(m['tiles'])})" for m in melds)
                opp_riichi = [
                    p["name"] for p in players if int(p["seat"]) != pid and p.get("is_riichi")
                ]
                scores_s = "/".join(str(p.get("score", 25000)) for p in players)
                ctx_str = (
                    f"四家点数[{scores_s}]，余{fr.get('remaining_tiles', '?')}枚，"
                    f"宝牌指示{','.join(fr.get('dora_indicators') or [])}"
                    + (f"，对手立直：{','.join(opp_riichi)}" if opp_riichi else "")
                )
            cands = d.get("candidates") or []
            top2 = " / ".join(
                f"{c.get('label')}({round(float(c.get('prob', 0))*100)}%)" for c in cands[:3]
            )
            sev_zh = {"blunder": "恶手", "mistake": "疑问手", "inaccuracy": "缓手"}.get(
                str(d.get("severity", "mistake")), "分歧"
            )
            lines.append(
                f"{i}. **{d.get('kyoku_label')} 第{d.get('turn_in_kyoku')}巡**【{sev_zh}，Δ={d.get('ev_diff', 0)}】\n"
                f"   - 场况：{ctx_str}\n"
                f"   - 手牌：`{hand_str}`\n"
                f"   - 实战：**{d.get('actual_label')}** vs AI 首选：**{d.get('best_label')}**（候选：{top2}）"
            )

    summary_prompt = "\n".join(lines)
    return StreamingResponse(
        stream_llm_explanation(
            rdmp_prompt=summary_prompt,
            extra_question=req.extra_question,
            system_prompt=MATCH_SUMMARY_SYSTEM_PROMPT,
            model_override=req.model,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


class TakeoverRequest(BaseModel):
    event_index: int
    human_seat: int = 0
    coach_engine: str = "mortal"
    coach_mode: str = "live"
    opponent_engine: str = "mortal"
    ai_delay_ms: int = 260


@app.post("/api/replays/{replay_id}/takeover")
async def takeover_replay(replay_id: str, req: TakeoverRequest) -> dict[str, Any]:
    raw = load_replay_raw(replay_id)
    if raw is None:
        raise HTTPException(status_code=404, detail="牌谱不存在")
    try:
        session = await game_manager.create_takeover_game(
            replay_raw=raw,
            event_index=req.event_index,
            human_seat=req.human_seat,
            coach_engine=req.coach_engine,
            coach_mode=req.coach_mode,
            opponent_engine=req.opponent_engine,
            ai_delay_ms=req.ai_delay_ms,
        )
        return {"game_id": session.game_id, "state": session.get_state().model_dump()}
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"局面接管失败: {e}")


# === Training Dojo & Career Stats APIs ===

class NanikiruCreateRequest(BaseModel):
    engine_id: str = "mortal"
    difficulty: str = "normal"
    stage: str = "all"
    focus: str = "general"  # "general" | "defense" | "call"


class NanikiruAnswerRequest(BaseModel):
    action_key: str


@app.post("/api/training/nanikiru")
async def create_nanikiru(req: NanikiruCreateRequest) -> dict[str, Any]:
    try:
        return await generate_nanikiru_problem(
            engine_id=req.engine_id,
            difficulty=req.difficulty,
            stage=req.stage,
            focus=req.focus,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"生成特训题失败: {e}")


# === Personal Mistake Deck (个人恶手错题本) APIs ===

@app.get("/api/mistakes")
async def get_mistakes(
    category: str = "all",
    only_due: bool = False,
    include_mastered: bool = True,
) -> dict[str, Any]:
    return list_mistake_cards(
        category=category,
        only_due=only_due,
        include_mastered=include_mastered,
    )


class CollectFromReplayRequest(BaseModel):
    replay_id: str
    report: dict[str, Any]
    frame_indices: Optional[list[int]] = None


@app.post("/api/mistakes/from-replay")
async def collect_mistakes_from_replay(req: CollectFromReplayRequest) -> dict[str, Any]:
    raw = load_replay_raw(req.replay_id)
    if raw is None:
        raise HTTPException(status_code=404, detail="牌谱不存在")
    reconstructed = reconstruct_replay_frames(raw)
    cards = build_cards_from_replay_report(
        raw,
        reconstructed,
        req.report,
        frame_indices=req.frame_indices,
    )
    return upsert_mistake_cards(cards)


class CollectFromTrainingRequest(BaseModel):
    problem_id: str
    actual_action_key: str
    actual_label: str
    severity: str = "mistake"
    ev_diff: float = 0.0


@app.post("/api/mistakes/from-training")
async def collect_mistake_from_training(req: CollectFromTrainingRequest) -> dict[str, Any]:
    rec = get_nanikiru_record(req.problem_id)
    if rec is None:
        raise HTTPException(status_code=404, detail="特训题目已过期，无法收藏")
    return add_card_from_training(
        problem_record=rec,
        actual_action_key=req.actual_action_key,
        actual_label=req.actual_label,
        severity=req.severity,
        ev_diff=req.ev_diff,
    )


@app.post("/api/mistakes/{card_id}/answer")
async def submit_mistake_answer(card_id: str, req: NanikiruAnswerRequest) -> dict[str, Any]:
    try:
        return answer_mistake_card(card_id, req.action_key)
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.post("/api/mistakes/{card_id}/reset")
async def reset_mistake(card_id: str) -> dict[str, Any]:
    card = reset_mistake_card(card_id)
    if card is None:
        raise HTTPException(status_code=404, detail="错题卡片不存在")
    return {"ok": True, "card": card}


@app.delete("/api/mistakes/{card_id}")
async def remove_mistake(card_id: str) -> dict[str, Any]:
    if not delete_mistake_card(card_id):
        raise HTTPException(status_code=404, detail="错题卡片不存在")
    return {"ok": True, "card_id": card_id}


# === Direct LLM Coach Explainer APIs ===

@app.get("/api/llm/settings")
async def get_llm_settings_api() -> dict[str, Any]:
    return get_public_llm_settings()


class LlmSettingsUpdateRequest(BaseModel):
    provider: str = "deepseek"
    base_url: str
    model: str = ""
    api_key: Optional[str] = None
    clear_api_key: bool = False
    temperature: float = 0.35
    cached_models: Optional[list[str]] = None


@app.post("/api/llm/settings")
async def update_llm_settings_api(req: LlmSettingsUpdateRequest) -> dict[str, Any]:
    return save_llm_settings(
        provider=req.provider,
        base_url=req.base_url,
        model=req.model,
        api_key=req.api_key,
        clear_api_key=req.clear_api_key,
        temperature=req.temperature,
        cached_models=req.cached_models,
    )


class LlmModelsFetchRequest(BaseModel):
    provider: Optional[str] = None
    base_url: Optional[str] = None
    api_key: Optional[str] = None


@app.post("/api/llm/models")
async def fetch_llm_models_api(req: LlmModelsFetchRequest) -> dict[str, Any]:
    return await fetch_llm_models(
        base_url=req.base_url,
        api_key=req.api_key,
        provider=req.provider,
    )


class LlmActiveModelRequest(BaseModel):
    model: str


@app.patch("/api/llm/model")
async def set_active_llm_model_api(req: LlmActiveModelRequest) -> dict[str, Any]:
    return set_active_llm_model(req.model)


class LlmTestRequest(BaseModel):
    model: Optional[str] = None


@app.post("/api/llm/test")
async def test_llm_settings_api(req: Optional[LlmTestRequest] = None) -> dict[str, Any]:
    return await test_llm_connection(model_override=req.model if req else None)


class LlmExplainRequest(BaseModel):
    rdmp_prompt: str
    extra_question: Optional[str] = None
    divergence_context: Optional[str] = None
    model: Optional[str] = None


@app.post("/api/llm/explain")
async def explain_with_llm(req: LlmExplainRequest) -> StreamingResponse:
    return StreamingResponse(
        stream_llm_explanation(
            rdmp_prompt=req.rdmp_prompt,
            extra_question=req.extra_question,
            divergence_context=req.divergence_context,
            model_override=req.model,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/training/nanikiru/{problem_id}/answer")
async def answer_nanikiru(problem_id: str, req: NanikiruAnswerRequest) -> dict[str, Any]:
    try:
        return grade_nanikiru_answer(problem_id, req.action_key)
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))


class ChinitsuCreateRequest(BaseModel):
    difficulty: str = "normal"


class ChinitsuAnswerRequest(BaseModel):
    selected_tiles: list[str]


@app.post("/api/training/chinitsu")
async def create_chinitsu(req: ChinitsuCreateRequest) -> dict[str, Any]:
    return generate_chinitsu_problem(difficulty=req.difficulty)


@app.post("/api/training/chinitsu/{problem_id}/answer")
async def answer_chinitsu(problem_id: str, req: ChinitsuAnswerRequest) -> dict[str, Any]:
    try:
        return grade_chinitsu_answer(problem_id, req.selected_tiles)
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))


class ScoreQuizCreateRequest(BaseModel):
    rule_preset: str = "tenhou"


@app.post("/api/training/score")
async def create_score_quiz(req: ScoreQuizCreateRequest) -> dict[str, Any]:
    try:
        return generate_score_problem(rule_preset=req.rule_preset)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"生成番符题失败: {e}")


class CareerGoalUpdateRequest(BaseModel):
    platform: str = "majsoul"  # "tenhou" | "majsoul"
    current_rank_id: str = "ms_adept_3"
    target_rank_id: str = "ms_expert_1"
    current_pt: int = 500


class MajsoulBindRequest(BaseModel):
    account_id: int
    nickname: str = ""
    label: str = ""
    modes: str = AMAE_DEFAULT_MODES


class TenhouBindRequest(BaseModel):
    tenhou_name: str
    label: str = ""
    min_level: int = 0
    play_length: int = 0  # 0=all, 1=east, 2=hanchan
    manual_hand_overlay: Optional[dict[str, Any]] = None


class ManualAccountRequest(BaseModel):
    id: Optional[str] = None
    source_type: str = "manual"
    platform: str = "majsoul"
    nickname: str
    label: str = ""
    level_label: str = ""
    rank_id: str = ""
    current_pt: Optional[int] = None
    rank1: int = 0
    rank2: int = 0
    rank3: int = 0
    rank4: int = 0
    rank1_rate: float = 0.0
    rank2_rate: float = 0.0
    rank3_rate: float = 0.0
    rank4_rate: float = 0.0
    total_matches: int = 0
    total_kyokus: int = 0
    avg_rank: float = 0.0
    win_rate: float = 0.0
    deal_in_rate: float = 0.0
    riichi_rate: float = 0.0
    call_rate: float = 0.0
    tsumo_share: float = 0.0
    avg_win_points: int = 0
    avg_deal_in_points: int = 0
    avg_win_turn: float = 0.0
    draw_tenpai_rate: float = 0.0
    riichi_win_rate: float = 0.0
    bust_rate: float = 0.0
    sync_goal: bool = False


class ScreenshotOcrRequest(BaseModel):
    images: list[str]
    platform_hint: str = "majsoul"


class AccountPatchRequest(BaseModel):
    enabled: Optional[bool] = None
    label: Optional[str] = None
    manual_hand_overlay: Optional[dict[str, Any]] = None


@app.get("/api/stats")
async def get_career_stats(
    scope: str = "all",
    include_local: bool = True,
    account_ids: Optional[str] = None,
) -> dict[str, Any]:
    ids_list = [x.strip() for x in account_ids.split(",") if x.strip()] if account_ids else None
    return compute_career_stats(scope=scope, include_local=include_local, account_ids=ids_list)


@app.put("/api/stats/goal")
async def update_career_goal(req: CareerGoalUpdateRequest) -> dict[str, Any]:
    saved = save_career_goal(req.model_dump())
    return {"goal": saved, "stats": compute_career_stats()}


@app.get("/api/stats/majsoul/search")
async def search_majsoul(q: str = "") -> dict[str, Any]:
    try:
        items = await search_majsoul_players(q)
        return {"items": items}
    except Exception as e:
        raise HTTPException(status_code=502, detail=str(e))


@app.post("/api/stats/accounts/majsoul")
async def bind_majsoul_account(req: MajsoulBindRequest) -> dict[str, Any]:
    try:
        acc = await add_or_sync_majsoul_account(
            account_id=req.account_id,
            nickname=req.nickname,
            label=req.label,
            modes=req.modes,
        )
        return {"account": acc}
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=str(e))


@app.post("/api/stats/accounts/tenhou")
async def bind_tenhou_account(req: TenhouBindRequest) -> dict[str, Any]:
    try:
        acc = await add_or_sync_tenhou_account(
            tenhou_name=req.tenhou_name,
            label=req.label,
            min_level=req.min_level,
            play_length=req.play_length,
            manual_hand_overlay=req.manual_hand_overlay,
        )
        return {"account": acc}
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=str(e))


class TenhouLogImportRequest(BaseModel):
    tenhou_name: str
    log_urls: list[str] | str
    label: str = ""


class ReplayTenhouImportRequest(BaseModel):
    url: str
    player_name: Optional[str] = None


@app.post("/api/replays/import-tenhou")
async def import_tenhou_replay(req: ReplayTenhouImportRequest) -> dict[str, Any]:
    try:
        payload = await import_tenhou_url_as_local_replay(req.url, player_name=req.player_name)
        return {"replay_id": payload["replay_id"], "meta": {k: v for k, v in payload.items() if k != "events"}}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"导入天凤牌谱失败: {e}")


class TenhouXmlUploadRequest(BaseModel):
    tenhou_name: str
    xml_files: list[dict[str, str]]  # [{ "filename": "...", "content": "<mjloggm ...>" }]
    label: str = ""


@app.post("/api/stats/accounts/tenhou-mjlog-files")
async def upload_tenhou_mjlog_files(req: TenhouXmlUploadRequest) -> dict[str, Any]:
    try:
        acc = await sync_tenhou_xml_files_for_account(
            tenhou_name=req.tenhou_name,
            xml_files=req.xml_files,
            label=req.label,
        )
        return {"account": acc}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/stats/accounts/tenhou-logs")
async def bind_tenhou_logs(req: TenhouLogImportRequest) -> dict[str, Any]:
    try:
        acc = await sync_tenhou_logs_for_account(
            tenhou_name=req.tenhou_name,
            raw_logs=req.log_urls,
            label=req.label,
        )
        return {"account": acc}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=str(e))


@app.post("/api/stats/accounts/majsoul-client-sync")
async def sync_majsoul_from_web_client(payload: dict[str, Any]) -> dict[str, Any]:
    try:
        acc = import_majsoul_client_sync(payload)
        return {"account": acc}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"解析雀魂网页同步数据失败: {e}")


@app.post("/api/stats/ocr-screenshot")
async def ocr_stats_screenshot(req: ScreenshotOcrRequest) -> dict[str, Any]:
    try:
        parsed = await ocr_screenshots_base64(req.images, platform_hint=req.platform_hint)
        return {"parsed": parsed}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"截图 OCR 识别失败: {e}")


@app.post("/api/stats/accounts/manual")
async def save_manual_account(req: ManualAccountRequest) -> dict[str, Any]:
    acc = add_or_update_manual_account(req.model_dump())
    if req.sync_goal and req.rank_id:
        from backend.rank_goals import MAJSOUL_RANKS, TENHOU_RANKS
        plat = "tenhou" if req.platform == "tenhou" else "majsoul"
        lst = TENHOU_RANKS if plat == "tenhou" else MAJSOUL_RANKS
        cur = next((r for r in lst if r.id == req.rank_id), None)
        if cur:
            nxt = next((r for r in lst if r.order > cur.order), lst[-1])
            save_career_goal({
                "platform": plat,
                "current_rank_id": cur.id,
                "target_rank_id": nxt.id,
                "current_pt": req.current_pt if req.current_pt is not None else cur.init_pt,
            })
    return {"account": acc}


@app.post("/api/stats/accounts/sync-all")
async def sync_all_accounts() -> dict[str, Any]:
    return await sync_all_external_accounts()


@app.post("/api/stats/accounts/{account_id}/sync")
async def sync_one_account(account_id: str) -> dict[str, Any]:
    try:
        acc = await sync_existing_account(account_id)
        return {"account": acc}
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=str(e))


@app.patch("/api/stats/accounts/{account_id}")
async def patch_account(account_id: str, req: AccountPatchRequest) -> dict[str, Any]:
    try:
        acc = update_account_meta(account_id, req.model_dump(exclude_none=True))
        return {"account": acc}
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.delete("/api/stats/accounts/{account_id}")
async def remove_account(account_id: str) -> dict[str, Any]:
    ok = delete_saved_account(account_id)
    if not ok:
        raise HTTPException(status_code=404, detail="未找到该账号")
    return {"deleted": True, "account_id": account_id}


# --- Yaku & Yakuman Playground (役满 / 名役体验馆) ---

class ArcadeStartRequest(BaseModel):
    scenario_id: str
    difficulty: str = "easy"
    ai_delay_ms: int = 520


@app.get("/api/arcade/scenarios")
async def get_arcade_scenarios() -> dict[str, Any]:
    return get_arcade_catalog_payload()


@app.post("/api/arcade/start")
async def start_arcade_game(req: ArcadeStartRequest) -> dict[str, Any]:
    try:
        sess = await game_manager.create_arcade_game(
            scenario_id=req.scenario_id,
            difficulty=req.difficulty,
            ai_delay_ms=req.ai_delay_ms,
        )
        return {
            "game_id": sess.game_id,
            "arcade_info": sess.arcade_info,
            "state": sess.get_state().model_dump(),
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"启动役满体验剧本失败: {e}")


# --- Virtual Parlor K-Rate Session (模拟雀庄 · 打K 体验场) ---

@app.get("/api/k-session/state")
async def get_k_session_state() -> dict[str, Any]:
    return k_session_store.get_overview_payload()


@app.post("/api/k-session/start")
async def start_k_session(rules: KRulesConfig) -> dict[str, Any]:
    try:
        k_sess, game_sess = await game_manager.create_k_session(rules)
        return {
            "session": k_sess,
            "game_id": game_sess.game_id,
            "state": game_sess.get_state().model_dump(),
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"开启模拟打K场次失败: {e}")


@app.post("/api/k-session/{session_id}/next-hanchan")
async def next_k_hanchan(session_id: str) -> dict[str, Any]:
    try:
        k_sess, game_sess = await game_manager.start_next_k_hanchan(session_id)
        return {
            "session": k_sess,
            "game_id": game_sess.game_id,
            "state": game_sess.get_state().model_dump(),
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"开启下一半庄失败: {e}")


@app.post("/api/k-session/{session_id}/finish")
async def finish_k_session(session_id: str) -> dict[str, Any]:
    finished = k_session_store.finish_session(session_id)
    if finished is None:
        raise HTTPException(status_code=404, detail="未找到进行中的打K场次")
    return {"session": finished}


@app.delete("/api/k-session/history/{session_id}")
async def delete_k_session_history(session_id: str) -> dict[str, Any]:
    ok = k_session_store.delete_history(session_id)
    if not ok:
        raise HTTPException(status_code=404, detail="未找到该打K历史记录")
    return {"ok": True, "session_id": session_id}


# --- Pro Mahjong League (雀道职业个人联赛) ---

@app.get("/api/league/state")
async def get_league_state() -> dict[str, Any]:
    return league_store.get_overview_payload()


@app.post("/api/league/create")
async def create_league(cfg: LeagueCreateConfig) -> dict[str, Any]:
    try:
        league = league_store.create_league(cfg)
        return {"league": league}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"创建职业联赛失败: {e}")


@app.post("/api/league/{league_id}/start-round")
async def start_league_round(league_id: str) -> dict[str, Any]:
    try:
        league, sess = await game_manager.start_league_round(league_id)
        return {
            "league": league,
            "game_id": sess.game_id,
            "state": sess.get_state().model_dump(),
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"开启联赛对局失败: {e}")


@app.get("/api/league/{league_id}/round-status/{round_number}")
async def get_league_round_status(league_id: str, round_number: int) -> dict[str, Any]:
    league_store.ensure_background_npc_tables(league_id, round_number)
    info = league_store.build_table_league_info(league_id, round_number)
    if info is None:
        raise HTTPException(status_code=404, detail="未找到该联赛轮次")
    return {"league_info": info}


@app.post("/api/league/{league_id}/sim-finals-round/{round_number}")
async def sim_league_finals_round(league_id: str, round_number: int) -> dict[str, Any]:
    try:
        league = await league_store.simulate_ai_only_finals_round(league_id, round_number)
        return {"league": league}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"演算决定战失败: {e}")


class LeagueResetRoundRequest(BaseModel):
    round_number: int


@app.post("/api/league/{league_id}/reset-to-round")
async def reset_league_to_round(league_id: str, req: LeagueResetRoundRequest) -> dict[str, Any]:
    try:
        await game_manager.close_league_sessions(league_id, min_round=req.round_number)
        league = await league_store.reset_to_round(league_id, req.round_number)
        return {"league": league}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"重置联赛轮次失败: {e}")


@app.post("/api/league/{league_id}/finish")
async def finish_league_early(league_id: str) -> dict[str, Any]:
    if not league_store.active or league_store.active["league_id"] != league_id:
        raise HTTPException(status_code=404, detail="未找到进行中的联赛")
    archived = league_store.abandon_or_archive_active()
    return {"league": archived}


@app.delete("/api/league/history/{league_id}")
async def delete_league_history(league_id: str) -> dict[str, Any]:
    ok = league_store.delete_history(league_id)
    if not ok:
        raise HTTPException(status_code=404, detail="未找到该历史联赛")
    return {"ok": True, "league_id": league_id}


# Serve built React app in production mode
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        target = FRONTEND_DIST / full_path
        if full_path and target.exists() and target.is_file():
            return FileResponse(str(target))
        return FileResponse(
            str(FRONTEND_DIST / "index.html"),
            headers={
                "Cache-Control": "no-store, no-cache, must-revalidate",
                "Pragma": "no-cache",
            },
        )
