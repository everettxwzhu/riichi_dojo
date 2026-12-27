from __future__ import annotations

from backend.engines.akochan_engine import AKOCHAN_PRESETS, AkochanSeatEngine, probe_akochan
from backend.engines.base import BaseSeatEngine
from backend.engines.builtin import BuiltinSeatEngine
from backend.engines.epsilon_engine import EpsilonSeatEngine, probe_epsilon
from backend.engines.mikiri_engine import MIKIRI_PRESETS, MikiriSeatEngine, probe_mikiri
from backend.engines.mortal_engine import MortalSeatEngine, discover_mortal_models, probe_mortal
from backend.engines.pxr_engine import PxrSeatEngine, probe_pxr
from backend.models import EngineInfo


def list_engines() -> list[EngineInfo]:
    items: list[EngineInfo] = []

    # 1. All discovered Mortal weights (curated + custom .pth in models/)
    for m in discover_mortal_models():
        detail = f"已就绪 ({m['file_size_mb']} MB)" if m["installed"] else ("下载中..." if m["downloading"] else f"未下载 ({m['size_hint']})")
        items.append(
            EngineInfo(
                id=m["engine_id"],
                name=m["name"],
                kind="mortal",
                available=bool(m["available"]),
                description=m["description"],
                supports_review=True,
                detail=detail,
            )
        )

    # 2. Miai / Mikiri v2613 (Pure self-play RL + native C++ Accelerate)
    for pid, preset in MIKIRI_PRESETS.items():
        mk_ok, mk_detail = probe_mikiri(pid)
        items.append(
            EngineInfo(
                id=pid,
                name=preset["name"],
                kind="mikiri",
                available=mk_ok,
                description=preset["description"],
                supports_review=True,
                detail=mk_detail,
            )
        )

    # 3. PxR-Mahjong v1.2 (Player × River Attention architecture)
    pxr_ok, pxr_detail = probe_pxr()
    items.append(
        EngineInfo(
            id="pxr_7m",
            name="PxR-7M v1.2（注意力架构）",
            kind="pxr",
            available=pxr_ok,
            description="2026 新一代 Player×River 交叉注意力网络（7M 参数，天凤特上/凤凰牌谱训练），支持实时对局、实时指导、联赛与练习场。",
            supports_review=False,
            detail=pxr_detail,
        )
    )

    # 4. Epsilon-Prism v760 (Pure self-play RL, 48.6M hanchans, Java + PyTorch JNI)
    eps_ok, eps_detail = probe_epsilon()
    items.append(
        EngineInfo(
            id="epsilon_prism",
            name="Epsilon-Prism v760（纯自博弈）",
            kind="epsilon",
            available=eps_ok,
            description="基于 4860 万半庄纯自博弈强化学习训练的开源引擎（7.8 MB 轻量权重，PRISM 顺位价值头），支持对局、指导与牌谱复盘。",
            supports_review=True,
            detail=eps_detail,
        )
    )

    # 5. Akochan presets (Avoid 4th / Balanced / Top-seeking)
    ako_ok, ako_detail = probe_akochan()
    for pid, preset in AKOCHAN_PRESETS.items():
        items.append(
            EngineInfo(
                id=pid,
                name=preset["name"],
                kind="akochan",
                available=ako_ok,
                description=preset["description"],
                supports_review=True,
                detail=ako_detail,
            )
        )

    # 6. Built-in zero-latency engines
    items.extend([
        EngineInfo(
            id="balanced",
            name="攻守均衡（内置）",
            kind="builtin",
            available=True,
            description="内置牌效 + 见立直现物/筋牌防守引擎，零延迟开箱即玩。",
            supports_review=False,
            detail="内置引擎",
        ),
        EngineInfo(
            id="efficiency",
            name="牌效全攻（内置）",
            kind="builtin",
            available=True,
            description="纯牌效进攻型对手，最大进张 + 积极立直与役牌鸣牌。",
            supports_review=False,
            detail="内置引擎",
        ),
        EngineInfo(
            id="tsumogiri",
            name="摸切沙包（内置）",
            kind="builtin",
            available=True,
            description="只摸切不进攻，适合练习牌效或测试。",
            supports_review=False,
            detail="内置引擎",
        ),
    ])
    return items


def get_engine_display_name(engine_id: str) -> str:
    if engine_id == "human":
        return "你"
    if "@" in engine_id:
        from backend.engines.mortal_engine import MORTAL_PERSONAS, split_mortal_engine_id
        base_id, p_key = split_mortal_engine_id(engine_id)
        base_name = get_engine_display_name(base_id)
        if p_key and p_key in MORTAL_PERSONAS:
            return f"{base_name} · {MORTAL_PERSONAS[p_key]['name']}"
    for e in list_engines():
        if e.id == engine_id:
            return e.name
    return engine_id


def create_seat_engine(
    engine_id: str,
    player_id: int,
    game_mode: str = "4p-red-half",
    *,
    akadora: bool = True,
    fast_base: bool = False,
) -> BaseSeatEngine:
    if engine_id.startswith("mortal"):
        ok, detail = probe_mortal(engine_id)
        if ok:
            return MortalSeatEngine(player_id=player_id, engine_id=engine_id, game_mode=game_mode)
        raise RuntimeError(f"Mortal 引擎不可用 ({engine_id}): {detail}")
    if engine_id.startswith("mikiri"):
        ok, detail = probe_mikiri(engine_id)
        if ok:
            return MikiriSeatEngine(
                player_id=player_id,
                engine_id=engine_id,
                game_mode=game_mode,
                fast_base=fast_base,
            )
        raise RuntimeError(f"Miai / Mikiri 引擎不可用 ({engine_id}): {detail}")
    if engine_id.startswith("pxr"):
        ok, detail = probe_pxr()
        if ok:
            return PxrSeatEngine(player_id=player_id, engine_id=engine_id, game_mode=game_mode)
        raise RuntimeError(f"PxR-Mahjong 引擎不可用 ({engine_id}): {detail}")
    if engine_id.startswith("epsilon"):
        ok, detail = probe_epsilon()
        if ok:
            return EpsilonSeatEngine(player_id=player_id, engine_id=engine_id, game_mode=game_mode)
        raise RuntimeError(f"Epsilon-Prism 引擎不可用 ({engine_id}): {detail}")
    if engine_id.startswith("akochan"):
        ok, detail = probe_akochan()
        if ok:
            return AkochanSeatEngine(
                player_id=player_id,
                engine_id=engine_id,
                game_mode=game_mode,
                akadora=akadora,
                fast_base=fast_base,
            )
        raise RuntimeError(f"Akochan 引擎不可用: {detail}")
    if engine_id in ("balanced", "efficiency", "tsumogiri"):
        return BuiltinSeatEngine(player_id=player_id, style=engine_id, game_mode=game_mode)
    return BuiltinSeatEngine(player_id=player_id, style="balanced", game_mode=game_mode)
