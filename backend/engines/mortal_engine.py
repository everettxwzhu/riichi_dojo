from __future__ import annotations

import asyncio
import json
import math
import shutil
import sys
import threading
import time
from pathlib import Path
from typing import Any, Optional

from backend.engines.base import BaseSeatEngine, EngineDecision
from backend.models import CandidateAdvice
from backend.tiles import TILE34_TO_MJAI, format_mjai_action_label, normalize_mjai_key

PROJECT_ROOT = Path(__file__).resolve().parents[2]
MORTAL_DIR = PROJECT_ROOT / "vendor" / "Mortal" / "mortal"
MODELS_DIR = PROJECT_ROOT / "models"
MODELS_DIR.mkdir(parents=True, exist_ok=True)

# Mortal 46-action index map (0..33 tiles, 34..36 aka 5s, 37..45 actions)
MORTAL_TILE_MAP = TILE34_TO_MJAI + ["5mr", "5pr", "5sr"]

# Curated open-source Mortal weights downloadable from Hugging Face (via hf-mirror)
MORTAL_CATALOG: list[dict[str, Any]] = [
    {
        "key": "mortal",
        "filename": "mortal.pth",
        "name": "Mortal-S42（均衡强训）",
        "style": "均衡 / 高段",
        "repo": "haor/Mortal-S42",
        "repo_file": "weights/s42-inference.pth",
        "size_hint": "42 MB",
        "description": "Mortal v4 (40块×192通道)，融合天凤与雀魂高段牌谱强化训练，攻守均衡。",
    },
    {
        "key": "mortal_v3_tenhou",
        "filename": "mortal_v3_tenhou.pth",
        "name": "Mortal v3（天凤凤凰桌·偏避四）",
        "style": "避四 / 稳健",
        "repo": "hhim8826/mortal3-b40c192",
        "repo_file": "mortal.pth",
        "size_hint": "45 MB",
        "description": "Mortal v3 经典凤凰桌权重，防守纪律严格，适合练习天凤向避四打法。",
    },
    {
        "key": "mortal_v4_298k",
        "filename": "mortal_v4_298k.pth",
        "name": "Mortal v4-298k（天凤半庄）",
        "style": "天凤半庄",
        "repo": "VoidShine/mortal-298k",
        "repo_file": "mortal_298k.pth",
        "size_hint": "131 MB",
        "description": "Mortal v4 天凤四麻半庄 298k 步检查点，中终盘收放判断出色。",
    },
    {
        "key": "mortal_v4_582k",
        "filename": "mortal_v4_582k.pth",
        "name": "Mortal v4-582k（长训强化）",
        "style": "高步数强化",
        "repo": "Yuchen1457/mortal-582500",
        "repo_file": "mortal_582500.pth",
        "size_hint": "131 MB",
        "description": "Mortal v4 582.5k 步续训权重，局面估值细腻，进攻效率更高。",
    },
]

_SHARED_LOCK = threading.Lock()
_SHARED_ENGINES: dict[str, tuple[Any, dict[str, Any]]] = {}
_SHARED_PERSONA_ENGINES: dict[tuple[str, str], tuple[Any, dict[str, Any]]] = {}
_DOWNLOAD_STATE: dict[str, dict[str, Any]] = {}

# Lightweight Q-value / logit & temperature persona offsets on top of shared Mortal weights.
# Action space: 0..36 discards, 37 reach, 38..40 chi, 41 pon, 42 kan, 43 hora, 44 ryukyoku, 45 pass.
MORTAL_PERSONAS: dict[str, dict[str, Any]] = {
    "balanced": {
        "key": "balanced",
        "name": "王道均衡派",
        "tag": "均衡王道",
        "description": "标准 Mortal 最优估值，攻守兼备、纪律严明。",
        "reach_bias": 0.0,
        "chi_bias": 0.0,
        "pon_bias": 0.0,
        "kan_bias": 0.0,
        "pass_bias": 0.0,
        "ryukyoku_bias": 0.0,
        "discard_risk_prune": False,
        "boltzmann_epsilon": 0.0,
        "boltzmann_temp": 0.15,
        "top_p": 0.90,
    },
    "speed_call": {
        "key": "speed_call",
        "name": "鸣牌速攻派",
        "tag": "速攻鸣牌",
        "description": "提高吃/碰副露动作 Q 值偏移，快节奏抢和压制全场。",
        "reach_bias": 0.06,
        "chi_bias": 0.34,
        "pon_bias": 0.34,
        "kan_bias": 0.10,
        "pass_bias": -0.14,
        "ryukyoku_bias": -0.10,
        "discard_risk_prune": False,
        "boltzmann_epsilon": 0.12,
        "boltzmann_temp": 0.12,
        "top_p": 0.85,
    },
    "menzen_cannon": {
        "key": "menzen_cannon",
        "name": "门清重炮派",
        "tag": "门清重炮",
        "description": "抑制边际副露、鼓励立直并裁剪低概率风险切牌，专打高质量门前大牌。",
        "reach_bias": 0.20,
        "chi_bias": -0.42,
        "pon_bias": -0.42,
        "kan_bias": 0.0,
        "pass_bias": 0.12,
        "ryukyoku_bias": 0.05,
        "discard_risk_prune": True,
        "boltzmann_epsilon": 0.0,
        "boltzmann_temp": 0.12,
        "top_p": 0.70,
    },
    "chaos_aggro": {
        "key": "chaos_aggro",
        "name": "乱战激进派",
        "tag": "乱战强攻",
        "description": "加大采样温度并抬高立直/鸣牌倾向，强硬对攻制造乱战波动。",
        "reach_bias": 0.24,
        "chi_bias": 0.18,
        "pon_bias": 0.20,
        "kan_bias": 0.22,
        "pass_bias": -0.12,
        "ryukyoku_bias": -0.15,
        "discard_risk_prune": False,
        "boltzmann_epsilon": 0.42,
        "boltzmann_temp": 0.24,
        "top_p": 0.90,
    },
    "iron_defense": {
        "key": "iron_defense",
        "name": "铁壁避四派",
        "tag": "铁壁防守",
        "description": "压低边际进攻并严苛过滤风险舍牌，极低放铳率的龟缩防线。",
        "reach_bias": -0.16,
        "chi_bias": -0.24,
        "pon_bias": -0.24,
        "kan_bias": -0.15,
        "pass_bias": 0.22,
        "ryukyoku_bias": 0.20,
        "discard_risk_prune": True,
        "boltzmann_epsilon": 0.0,
        "boltzmann_temp": 0.10,
        "top_p": 0.65,
    },
    "dama_sniper": {
        "key": "dama_sniper",
        "name": "默听暗杀派",
        "tag": "默听猎手",
        "description": "降低立直与副露冲动，擅长门前潜伏默听狙击直击。",
        "reach_bias": -0.34,
        "chi_bias": -0.22,
        "pon_bias": -0.22,
        "kan_bias": -0.08,
        "pass_bias": 0.10,
        "ryukyoku_bias": 0.0,
        "discard_risk_prune": True,
        "boltzmann_epsilon": 0.14,
        "boltzmann_temp": 0.14,
        "top_p": 0.78,
    },
}


def split_mortal_engine_id(engine_id: str) -> tuple[str, Optional[str]]:
    """Split `mortal_v4_582k@speed_call` -> (`mortal_v4_582k`, `speed_call`)."""
    if "@" in engine_id:
        base, persona = engine_id.split("@", 1)
        if persona in MORTAL_PERSONAS:
            return base, persona
        return base, None
    return engine_id, None


def _ensure_mortal_syspath() -> None:
    p = str(MORTAL_DIR)
    if p not in sys.path:
        sys.path.insert(0, p)


def libriichi_ready() -> bool:
    return (MORTAL_DIR / "libriichi.so").exists()


def discover_mortal_models() -> list[dict[str, Any]]:
    """Discover all curated + user-dropped .pth Mortal models in models/."""
    known_by_file = {item["filename"]: item for item in MORTAL_CATALOG}
    results: list[dict[str, Any]] = []
    seen_files: set[str] = set()

    for item in MORTAL_CATALOG:
        fpath = MODELS_DIR / item["filename"]
        installed = fpath.exists() and fpath.stat().st_size > 1_000_000
        seen_files.add(item["filename"])
        dl = _DOWNLOAD_STATE.get(item["key"], {})
        results.append({
            **item,
            "engine_id": item["key"],
            "path": str(fpath),
            "installed": installed,
            "available": installed and libriichi_ready(),
            "file_size_mb": round(fpath.stat().st_size / 1024 / 1024, 1) if installed else None,
            "downloading": bool(dl.get("downloading", False)),
            "download_error": dl.get("error", ""),
        })

    # Also auto-discover any custom .pth files dropped by the user into models/
    for pth in sorted(MODELS_DIR.glob("*.pth")):
        if pth.name in seen_files or pth.stat().st_size < 1_000_000:
            continue
        stem = pth.stem
        eid = f"mortal_custom_{stem}"
        results.append({
            "key": eid,
            "engine_id": eid,
            "filename": pth.name,
            "name": f"Mortal 自定义（{stem}）",
            "style": "自定义权重",
            "repo": "",
            "repo_file": "",
            "size_hint": f"{pth.stat().st_size / 1024 / 1024:.1f} MB",
            "description": f"本地自定义权重文件 models/{pth.name}，自动识别网络结构加载。",
            "path": str(pth),
            "installed": True,
            "available": libriichi_ready(),
            "file_size_mb": round(pth.stat().st_size / 1024 / 1024, 1),
            "downloading": False,
            "download_error": "",
        })

    return results


def resolve_mortal_model_path(engine_id: str) -> tuple[Path, str]:
    base_id, _ = split_mortal_engine_id(engine_id)
    for item in discover_mortal_models():
        if item["engine_id"] == base_id:
            return Path(item["path"]), item["name"]
    # Fallback to default mortal.pth
    return MODELS_DIR / "mortal.pth", "Mortal-S42（均衡强训）"


def probe_mortal(engine_id: str = "mortal") -> tuple[bool, str]:
    if not libriichi_ready():
        return False, "缺少 libriichi.so（尚未编译）"
    path, _ = resolve_mortal_model_path(engine_id)
    if not path.exists() or path.stat().st_size < 1_000_000:
        return False, f"未下载权重（可在模型管理中一键下载）"
    return True, f"已就绪 ({path.stat().st_size / 1024 / 1024:.1f} MB)"


async def download_mortal_model(key: str) -> dict[str, Any]:
    item = next((x for x in MORTAL_CATALOG if x["key"] == key), None)
    if item is None:
        raise ValueError(f"未知模型: {key}")

    dest = MODELS_DIR / item["filename"]
    if dest.exists() and dest.stat().st_size > 1_000_000:
        return {"ok": True, "already_installed": True, "key": key}

    if _DOWNLOAD_STATE.get(key, {}).get("downloading"):
        return {"ok": True, "downloading": True, "key": key}

    _DOWNLOAD_STATE[key] = {"downloading": True, "error": ""}

    def _run_download() -> None:
        import os
        from huggingface_hub import hf_hub_download

        try:
            os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")
            cached = hf_hub_download(
                repo_id=item["repo"],
                filename=item["repo_file"],
                local_dir=str(MODELS_DIR / "hf_cache"),
            )
            tmp_dest = MODELS_DIR / f".{item['filename']}.tmp"
            shutil.copy2(cached, tmp_dest)
            tmp_dest.replace(dest)
            _DOWNLOAD_STATE[key] = {"downloading": False, "error": ""}
        except Exception as e:
            _DOWNLOAD_STATE[key] = {"downloading": False, "error": str(e)}

    asyncio.create_task(asyncio.to_thread(_run_download))
    return {"ok": True, "downloading": True, "key": key}


def get_shared_mortal_engine(engine_id: str = "mortal") -> tuple[Any, dict[str, Any]]:
    path, display_name = resolve_mortal_model_path(engine_id)
    cache_key = str(path.resolve())
    with _SHARED_LOCK:
        if cache_key in _SHARED_ENGINES:
            return _SHARED_ENGINES[cache_key]

        if not path.exists():
            raise RuntimeError(f"权重文件不存在: {path}")

        _ensure_mortal_syspath()
        import torch
        import libriichi  # noqa: F401
        from model import Brain, DQN
        from engine import MortalEngine

        device = torch.device("cpu")
        state = torch.load(str(path), weights_only=False, map_location=device)

        if isinstance(state, dict) and "config" in state:
            cfg = state["config"]
            version = int(cfg["control"].get("version", 4))
            num_blocks = int(cfg["resnet"]["num_blocks"])
            conv_channels = int(cfg["resnet"]["conv_channels"])
            brain_sd = state["mortal"]
            dqn_sd = state["current_dqn"]
            tag = state.get("tag", f"v{version}-b{num_blocks}c{conv_channels}")
        elif isinstance(state, dict) and "mortal" in state and "current_dqn" in state:
            brain_sd = state["mortal"]
            dqn_sd = state["current_dqn"]
            in_ch = brain_sd["encoder.net.0.weight"].shape[1]
            conv_channels = brain_sd["encoder.net.0.weight"].shape[0]
            block_ids = set()
            for k in brain_sd.keys():
                if k.startswith("encoder.net.") and ".res_unit." in k:
                    parts = k.split(".")
                    if parts[2].isdigit():
                        block_ids.add(int(parts[2]))
            num_blocks = len(block_ids)
            version = 4 if "net.weight" in dqn_sd else (3 if in_ch > 900 else 2)
            tag = state.get("tag", f"v{version}-b{num_blocks}c{conv_channels}")
        else:
            raise RuntimeError(f"无法识别的 Mortal 权重格式: {path.name}")

        brain = Brain(version=version, num_blocks=num_blocks, conv_channels=conv_channels).eval()
        dqn = DQN(version=version).eval()
        brain.load_state_dict(brain_sd)
        dqn.load_state_dict(dqn_sd)

        engine = MortalEngine(
            brain,
            dqn,
            version=version,
            is_oracle=False,
            device=device,
            enable_amp=False,
            enable_quick_eval=False,
            enable_rule_based_agari_guard=True,
            name=engine_id,
        )
        meta = {
            "version": version,
            "num_blocks": num_blocks,
            "conv_channels": conv_channels,
            "tag": tag,
            "display_name": display_name,
        }
        _SHARED_ENGINES[cache_key] = (engine, meta)
        return engine, meta


def get_persona_mortal_engine(engine_id: str = "mortal") -> tuple[Any, dict[str, Any]]:
    """Return a shared MortalEngine (with optional lightweight Q-value/temperature persona wrapper)."""
    base_id, persona_key = split_mortal_engine_id(engine_id)
    base_engine, base_meta = get_shared_mortal_engine(base_id)
    if not persona_key or persona_key == "balanced":
        return base_engine, base_meta

    cache_key = (base_id, persona_key)
    with _SHARED_LOCK:
        if cache_key in _SHARED_PERSONA_ENGINES:
            return _SHARED_PERSONA_ENGINES[cache_key]

        _ensure_mortal_syspath()
        import torch
        import numpy as np
        from engine import MortalEngine, sample_top_p

        p_cfg = MORTAL_PERSONAS[persona_key]

        class PersonaMortalEngine(MortalEngine):
            def __init__(self, shared_base: Any, cfg: dict[str, Any], full_name: str):
                super().__init__(
                    shared_base.brain,
                    shared_base.dqn,
                    is_oracle=False,
                    version=shared_base.version,
                    device=shared_base.device,
                    enable_amp=False,
                    enable_quick_eval=False,
                    enable_rule_based_agari_guard=True,
                    name=full_name,
                    boltzmann_epsilon=float(cfg["boltzmann_epsilon"]),
                    boltzmann_temp=float(cfg["boltzmann_temp"]),
                    top_p=float(cfg["top_p"]),
                )
                self._p_cfg = cfg

            def _react_batch(self, obs, masks, invisible_obs):
                obs_t = torch.as_tensor(np.stack(obs, axis=0), device=self.device)
                masks_t = torch.as_tensor(np.stack(masks, axis=0), device=self.device)
                phi = self.brain(obs_t)
                q_raw = self.dqn(phi, masks_t)
                q_adj = q_raw.clone()

                cfg = self._p_cfg
                # 1. Optional tail-risk discard pruning (penalize low-Q risky discards)
                if cfg.get("discard_risk_prune"):
                    disc_mask = masks_t[:, 0:37]
                    has_disc = disc_mask.any(dim=-1, keepdim=True)
                    disc_q = q_raw[:, 0:37].masked_fill(~disc_mask, -1e9)
                    max_disc = disc_q.max(dim=-1, keepdim=True).values
                    risky = has_disc & disc_mask & (q_raw[:, 0:37] < (max_disc - 0.30))
                    q_adj[:, 0:37] = torch.where(risky, q_adj[:, 0:37] - 0.45, q_adj[:, 0:37])

                # 2. Lightweight action-class Q biases (strictly masked to legal actions)
                if cfg["reach_bias"] != 0.0:
                    q_adj[:, 37] = torch.where(masks_t[:, 37], q_adj[:, 37] + cfg["reach_bias"], q_adj[:, 37])
                if cfg["chi_bias"] != 0.0:
                    q_adj[:, 38:41] = torch.where(masks_t[:, 38:41], q_adj[:, 38:41] + cfg["chi_bias"], q_adj[:, 38:41])
                if cfg["pon_bias"] != 0.0:
                    q_adj[:, 41] = torch.where(masks_t[:, 41], q_adj[:, 41] + cfg["pon_bias"], q_adj[:, 41])
                if cfg["kan_bias"] != 0.0:
                    q_adj[:, 42] = torch.where(masks_t[:, 42], q_adj[:, 42] + cfg["kan_bias"], q_adj[:, 42])
                if cfg["ryukyoku_bias"] != 0.0:
                    q_adj[:, 44] = torch.where(masks_t[:, 44], q_adj[:, 44] + cfg["ryukyoku_bias"], q_adj[:, 44])
                if cfg["pass_bias"] != 0.0:
                    can_call = masks_t[:, 38:43].any(dim=-1)
                    can_win = masks_t[:, 43]
                    pass_apply = masks_t[:, 45] & can_call & (~can_win)
                    q_adj[:, 45] = torch.where(pass_apply, q_adj[:, 45] + cfg["pass_bias"], q_adj[:, 45])

                # 3. Never miss an obvious win (hora idx=43) during temperature sampling
                can_win = masks_t[:, 43]
                if self.boltzmann_epsilon > 0:
                    batch_size = obs_t.shape[0]
                    is_greedy = torch.full((batch_size,), 1.0 - self.boltzmann_epsilon, device=self.device).bernoulli().to(torch.bool)
                    is_greedy = is_greedy | can_win
                    logits = (q_adj / max(self.boltzmann_temp, 1e-4)).masked_fill(~masks_t, -torch.inf)
                    sampled = sample_top_p(logits, self.top_p)
                    actions = torch.where(is_greedy, q_adj.masked_fill(~masks_t, -1e9).argmax(-1), sampled)
                else:
                    batch_size = obs_t.shape[0]
                    is_greedy = torch.ones(batch_size, dtype=torch.bool, device=self.device)
                    actions = q_adj.masked_fill(~masks_t, -1e9).argmax(-1)

                return actions.tolist(), q_adj.tolist(), masks_t.tolist(), is_greedy.tolist()

        p_engine = PersonaMortalEngine(base_engine, p_cfg, f"{base_id}@{persona_key}")
        p_meta = {
            **base_meta,
            "persona": persona_key,
            "persona_name": p_cfg["name"],
            "display_name": f"{base_meta.get('display_name', base_id)} · {p_cfg['name']}",
        }
        _SHARED_PERSONA_ENGINES[cache_key] = (p_engine, p_meta)
        return p_engine, p_meta


def _decode_mortal_action(idx: int, chosen_mjai: dict[str, Any], last_event: Optional[dict[str, Any]], player_id: int) -> tuple[str, dict[str, Any]]:
    if 0 <= idx <= 36:
        pai = MORTAL_TILE_MAP[idx]
        m = {"type": "dahai", "actor": player_id, "pai": pai, "tsumogiri": False}
        return format_mjai_action_label(m), m
    if idx == 37:
        return "立直", {"type": "reach", "actor": player_id}
    if idx in (38, 39, 40):
        pai = (last_event or {}).get("pai", "")
        from backend.tiles import tile_zh
        label_map = {38: f"吃 {tile_zh(pai)} (左)", 39: f"吃 {tile_zh(pai)} (中)", 40: f"吃 {tile_zh(pai)} (右)"}
        m = chosen_mjai if chosen_mjai.get("type") == "chi" else {"type": "chi", "actor": player_id, "pai": pai}
        return label_map[idx], m
    if idx == 41:
        pai = (last_event or {}).get("pai", "")
        from backend.tiles import tile_zh
        m = chosen_mjai if chosen_mjai.get("type") == "pon" else {"type": "pon", "actor": player_id, "pai": pai}
        return f"碰 {tile_zh(pai)}".strip(), m
    if idx == 42:
        if chosen_mjai.get("type") in ("ankan", "kakan", "daiminkan"):
            return format_mjai_action_label(chosen_mjai), chosen_mjai
        return "杠", {"type": "kan", "actor": player_id}
    if idx == 43:
        return "和牌", {"type": "hora", "actor": player_id}
    if idx == 44:
        return "九种九牌", {"type": "ryukyoku", "actor": player_id}
    return "过", {"type": "none"}


def _parse_mortal_candidates(
    reaction_obj: dict[str, Any],
    last_event: Optional[dict[str, Any]],
    player_id: int,
) -> list[CandidateAdvice]:
    meta = reaction_obj.get("meta") or {}
    q_values = meta.get("q_values")
    mask_bits = meta.get("mask_bits")

    clean_chosen = {k: v for k, v in reaction_obj.items() if k != "meta"}
    if not q_values or not mask_bits:
        return [
            CandidateAdvice(
                action_key=normalize_mjai_key(clean_chosen),
                label=format_mjai_action_label(clean_chosen),
                mjai=clean_chosen,
                prob=1.0,
                is_best=True,
            )
        ]

    action_indices = [i for i in range(46) if (mask_bits >> i) & 1]
    pairs = list(zip(action_indices, q_values))
    if not pairs:
        return []

    max_q = max(q for _, q in pairs)
    temp = 0.25
    exps = [math.exp(max(-40.0, (q - max_q) / temp)) for _, q in pairs]
    total = sum(exps) or 1.0
    probs = [e / total for e in exps]

    ranked = sorted(zip(pairs, probs), key=lambda x: x[0][1], reverse=True)
    chosen_key = normalize_mjai_key(clean_chosen)

    candidates: list[CandidateAdvice] = []
    for rank_i, ((act_idx, q), pr) in enumerate(ranked[:8]):
        label, mjai = _decode_mortal_action(act_idx, clean_chosen, last_event, player_id)
        key = normalize_mjai_key(mjai)
        if rank_i == 0 and chosen_key.split(":")[0] == key.split(":")[0]:
            mjai = clean_chosen
            key = chosen_key
            label = format_mjai_action_label(clean_chosen)
        candidates.append(
            CandidateAdvice(
                action_key=key,
                label=label,
                mjai=mjai,
                prob=round(pr, 4),
                q_value=round(float(q), 4),
                is_best=(rank_i == 0),
            )
        )
    return candidates


def _sanitize_for_libriichi(ev: dict[str, Any]) -> dict[str, Any]:
    t = ev.get("type")
    if t == "start_game":
        return {"type": "start_game"}
    if t == "ryukyoku":
        return {"type": "ryukyoku"}
    if t == "hora":
        return {"type": "hora", "actor": ev["actor"], "target": ev.get("target", ev["actor"])}
    return ev


class MortalSeatEngine(BaseSeatEngine):
    def __init__(self, player_id: int, engine_id: str = "mortal", game_mode: str = "4p-red-half"):
        super().__init__(player_id, game_mode)
        self.engine_id = engine_id
        self._engine, self._meta = get_persona_mortal_engine(engine_id)
        self.name = self._meta.get("display_name", f"Mortal ({engine_id})")
        _ensure_mortal_syspath()
        from libriichi.mjai import Bot
        self._bot = Bot(self._engine, player_id)
        self._lock = threading.Lock()
        self._last_event: Optional[dict[str, Any]] = None
        self._last_decision: Optional[EngineDecision] = None

    def _feed_sync(self, events: list[dict[str, Any]], need_action: bool) -> Optional[EngineDecision]:
        t0 = time.perf_counter()
        if not events:
            if need_action and self._last_decision is not None:
                return self._last_decision
            return None
        last_reaction_str: Optional[str] = None
        with self._lock:
            n = len(events)
            for idx, ev in enumerate(events):
                self._last_event = ev
                clean_ev = _sanitize_for_libriichi(ev)
                is_last = idx == n - 1
                can_act = need_action and is_last
                line = json.dumps(clean_ev, separators=(",", ":"))
                res = self._bot.react(line, can_act=can_act)
                if can_act and res:
                    last_reaction_str = res

        if not need_action:
            return None

        if not last_reaction_str:
            return EngineDecision(
                action_mjai={"type": "none"},
                candidates=[],
                note="无可执行动作",
                elapsed_ms=int((time.perf_counter() - t0) * 1000),
            )

        obj = json.loads(last_reaction_str)
        clean_action = {k: v for k, v in obj.items() if k != "meta"}
        candidates = _parse_mortal_candidates(obj, self._last_event, self.player_id)
        meta = obj.get("meta") or {}
        sh = meta.get("shanten")
        furiten = meta.get("at_furiten")
        note_parts = [self._meta.get("tag", "Mortal")]
        if sh is not None:
            note_parts.append(f"{sh}向听" if sh > 0 else "听牌")
        if furiten:
            note_parts.append("振听注意")
        dec = EngineDecision(
            action_mjai=clean_action,
            candidates=candidates,
            note=" · ".join(note_parts),
            elapsed_ms=int((time.perf_counter() - t0) * 1000),
        )
        self._last_decision = dec
        return dec

    async def feed_events(
        self,
        events: list[dict[str, Any]],
        need_action: bool = False,
        obs: Any = None,
    ) -> Optional[EngineDecision]:
        return await asyncio.to_thread(self._feed_sync, events, need_action)
