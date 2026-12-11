from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Optional

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from backend.engines.mortal_engine import discover_mortal_models, download_mortal_model
from backend.engines.registry import list_engines
from backend.game_manager import GameManager
from backend.models import GameConfig
from backend.reviewer import delete_replay, import_mjai_jsonl, list_replays, load_replay_raw, reconstruct_replay_frames, run_ai_review

PROJECT_ROOT = Path(__file__).resolve().parents[1]
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"

game_manager = GameManager()


@asynccontextmanager
async def lifespan(app: FastAPI):
    yield
    await game_manager.close_all()


app = FastAPI(title="雀道 Riichi Dojo", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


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


@app.get("/api/games/{game_id}")
async def get_game(game_id: str) -> dict[str, Any]:
    session = game_manager.get(game_id)
    if session is None:
        raise HTTPException(status_code=404, detail="对局不存在或已过期")
    return session.get_state().model_dump()


class ActionRequest(BaseModel):
    action_index: int


@app.post("/api/games/{game_id}/action")
async def post_action(game_id: str, req: ActionRequest) -> dict[str, Any]:
    session = game_manager.get(game_id)
    if session is None:
        raise HTTPException(status_code=404, detail="对局不存在")
    state = await session.submit_human_action(req.action_index)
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
            mtype = msg.get("type")
            if mtype == "action":
                await session.submit_human_action(int(msg["action_index"]))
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
        pass
    except Exception:
        pass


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


@app.post("/api/replays/{replay_id}/analyze")
async def analyze_replay(replay_id: str, req: ReviewRequest) -> dict[str, Any]:
    raw = load_replay_raw(replay_id)
    if raw is None:
        raise HTTPException(status_code=404, detail="牌谱不存在")
    try:
        report = await run_ai_review(raw, engine_id=req.engine_id, player_id=req.player_id)
        return report.model_dump()
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"AI 复盘分析失败: {e}")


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
        return FileResponse(str(FRONTEND_DIST / "index.html"))
