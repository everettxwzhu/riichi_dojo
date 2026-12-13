from __future__ import annotations

import asyncio
import json
import os
import queue
import ssl
import threading
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, AsyncIterator, Optional

PROJECT_ROOT = Path(__file__).resolve().parents[1]
LLM_SETTINGS_PATH = PROJECT_ROOT / "data" / "llm_settings.json"

PROVIDER_PRESETS: dict[str, dict[str, Any]] = {
    "deepseek": {
        "id": "deepseek",
        "name": "DeepSeek",
        "base_url": "https://api.deepseek.com/v1",
        "default_model": "deepseek-chat",
        "suggested_models": ["deepseek-chat", "deepseek-reasoner"],
        "requires_key": True,
        "hint": "性价比最高，中文日麻战术解读非常犀利",
    },
    "gemini": {
        "id": "gemini",
        "name": "Google Gemini",
        "base_url": "https://generativelanguage.googleapis.com/v1beta/openai",
        "default_model": "gemini-2.5-flash",
        "suggested_models": ["gemini-2.5-flash", "gemini-2.5-pro"],
        "requires_key": True,
        "hint": "Google AI Studio Key 直连（OpenAI 兼容接口）",
    },
    "openai": {
        "id": "openai",
        "name": "OpenAI",
        "base_url": "https://api.openai.com/v1",
        "default_model": "gpt-4.1-mini",
        "suggested_models": ["gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini"],
        "requires_key": True,
        "hint": "官方 GPT 系列接口",
    },
    "ollama": {
        "id": "ollama",
        "name": "本地 Ollama（免费离线）",
        "base_url": "http://127.0.0.1:11434/v1",
        "default_model": "qwen2.5:14b",
        "suggested_models": ["qwen2.5:14b", "qwen2.5:7b", "deepseek-r1:14b", "gemma3:12b"],
        "requires_key": False,
        "hint": "完全本地运行，无需 API Key，需先启动 Ollama",
    },
    "custom": {
        "id": "custom",
        "name": "自定义 OpenAI 兼容接口",
        "base_url": "",
        "default_model": "",
        "suggested_models": [],
        "requires_key": True,
        "hint": "兼容 OpenRouter、硅基流动、Kimi、智谱、中转站等任意 /v1 接口",
    },
}

COACH_SYSTEM_PROMPT = """你是天凤凤凰桌十段 / 雀魂魂天级别的日本立直麻将职业教练，擅长把 Mortal / Akochan 等黑盒 AI 引擎的决策翻译成人类玩家一听就懂的实战思路。

严格遵守以下原则：
1. **绝对信任 RDMP 协议中由本地 Rust 引擎精确计算的数值**（向听数、进张枚数、待牌、宝牌数、现物/表筋/壁安全度、点数顺位），严禁自己胡乱重算或编造手牌中不存在的牌。
2. 全程使用**简体中文**，称呼准确（立直、默听、两面、坎张、边张、愚形、现物、表筋、壁、兜牌、押引、场况、顺位、素点等）。
3. 结构清晰克制、直击要害（总字数控制在 320~550 字左右，不要废话）：
   - **① 场况核心矛盾**：1-2 句话点出当前巡目、点数顺位、打点需求与他家威胁；
   - **② AI 首选背后的逻辑**：重点对比「AI 首选」与「玩家实际选择 / AI 次选」在速度（进张/好形率）、打点（宝牌/三色/平和/立直）与防守（现物/危险度）三个维度上的权衡；
   - **③ 一句话实战口诀**：提炼一条下次遇到同类局面能直接套用的判断原则。
4. 若玩家给出了追问，针对追问直接展开解答。"""

MATCH_SUMMARY_SYSTEM_PROMPT = """你是天凤凤凰桌十段 / 雀魂魂天级别的日麻主教练。下面是一整场实战牌谱经由 Mortal / Akochan 逐手复盘后的统计与最关键的若干手恶手/疑问手摘要（均由本地 Rust 引擎精确核验，绝不编造不存在的牌）。

请用简体中文输出一份结构清晰、犀利实用的**整局复盘诊断报告**（约 450~700 字）：
1. **整局画像**：结合最终顺位、一致率、综合评分与恶手分布，一句话定性本局的整体风格与得失；
2. **最伤分的 2~3 个关键节点拆解**：直接点名局数与巡目（如「东三局 第9巡」），讲清玩家实战选择与 AI 推荐的本质差距（牌效 / 立直判断 / 副露节奏 / 对立直押引 / 顺位意识）；
3. **下一局立即可执行的 2 条涨分行动清单**：给出具体、可落地的实战口诀。"""


def _build_ssl_context() -> ssl.SSLContext:
    try:
        import certifi  # type: ignore

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


def _mask_key(key: str) -> str:
    k = (key or "").strip()
    if not k:
        return ""
    if len(k) <= 8:
        return "*" * len(k)
    return f"{k[:4]}…{k[-4:]}"


def _load_raw_settings() -> dict[str, Any]:
    default = {
        "provider": "deepseek",
        "base_url": PROVIDER_PRESETS["deepseek"]["base_url"],
        "model": "",
        "api_key": "",
        "temperature": 0.35,
        "cached_models": [],
    }
    if not LLM_SETTINGS_PATH.exists():
        return default
    try:
        data = json.loads(LLM_SETTINGS_PATH.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            out = dict(default)
            out.update(data)
            return out
    except Exception:
        pass
    return default


def get_public_llm_settings() -> dict[str, Any]:
    raw = _load_raw_settings()
    provider = str(raw.get("provider", "deepseek"))
    preset = PROVIDER_PRESETS.get(provider, PROVIDER_PRESETS["custom"])
    api_key = str(raw.get("api_key", "")).strip()
    base_url = str(raw.get("base_url", "")).strip()
    model = str(raw.get("model", "")).strip()
    cached_models = [str(m) for m in (raw.get("cached_models") or []) if str(m).strip()]
    # Do NOT lock/require a model at configuration time — credentials alone mark the connection ready!
    configured = bool(base_url and (api_key or not preset.get("requires_key", True)))
    return {
        "configured": configured,
        "provider": provider,
        "base_url": base_url,
        "model": model,
        "cached_models": cached_models,
        "temperature": float(raw.get("temperature", 0.35)),
        "has_api_key": bool(api_key),
        "api_key_masked": _mask_key(api_key),
        "presets": list(PROVIDER_PRESETS.values()),
    }


def _write_raw_settings(payload: dict[str, Any]) -> None:
    LLM_SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = LLM_SETTINGS_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, LLM_SETTINGS_PATH)


def save_llm_settings(
    *,
    provider: str,
    base_url: str,
    model: str = "",
    api_key: Optional[str] = None,
    clear_api_key: bool = False,
    temperature: float = 0.35,
    cached_models: Optional[list[str]] = None,
) -> dict[str, Any]:
    cur = _load_raw_settings()
    new_base = base_url.strip().rstrip("/")
    base_changed = new_base != str(cur.get("base_url", "")).strip().rstrip("/")
    new_key = (
        ""
        if clear_api_key
        else (api_key.strip() if (api_key is not None and api_key.strip()) else str(cur.get("api_key", "")))
    )
    if cached_models is not None:
        models_to_store = [str(m).strip() for m in cached_models if str(m).strip()]
    elif base_changed:
        models_to_store = []
    else:
        models_to_store = [str(m) for m in (cur.get("cached_models") or []) if str(m).strip()]

    payload = {
        "provider": provider if provider in PROVIDER_PRESETS else "custom",
        "base_url": new_base,
        "model": model.strip(),
        "api_key": new_key,
        "temperature": max(0.0, min(1.2, float(temperature))),
        "cached_models": models_to_store,
    }
    _write_raw_settings(payload)
    return get_public_llm_settings()


def set_active_llm_model(model: str) -> dict[str, Any]:
    cur = _load_raw_settings()
    cur["model"] = model.strip()
    _write_raw_settings(cur)
    return get_public_llm_settings()


def _models_list_url(base_url: str) -> str:
    b = base_url.strip().rstrip("/")
    if b.endswith("/chat/completions"):
        b = b[: -len("/chat/completions")]
    if b.endswith("/models"):
        return b
    return f"{b}/models"


def _normalize_model_id(raw_id: str) -> str:
    s = raw_id.strip()
    # Google Gemini OpenAI-compat `/v1beta/openai/models` returns `models/gemini-...`
    if s.startswith("models/"):
        s = s[len("models/") :]
    return s


async def fetch_llm_models(
    *,
    base_url: Optional[str] = None,
    api_key: Optional[str] = None,
    provider: Optional[str] = None,
) -> dict[str, Any]:
    """Fetch live model list from `{base_url}/models` (OpenAI / DeepSeek / Gemini / Ollama / custom)."""
    cur = _load_raw_settings()
    eff_provider = (provider or cur.get("provider") or "custom").strip()
    eff_base = (base_url if base_url is not None and base_url.strip() else str(cur.get("base_url", ""))).strip().rstrip("/")
    eff_key = (api_key if api_key is not None and api_key.strip() else str(cur.get("api_key", ""))).strip()
    preset = PROVIDER_PRESETS.get(eff_provider, PROVIDER_PRESETS["custom"])

    if not eff_base:
        return {"ok": False, "models": [], "error": "请先填写 API Base URL"}
    if preset.get("requires_key", True) and not eff_key:
        return {"ok": False, "models": [], "error": "请先填写 API Key"}

    def _do_fetch() -> dict[str, Any]:
        url = _models_list_url(eff_base)
        headers = {
            "Accept": "application/json",
            "User-Agent": "RiichiDojo/1.0",
        }
        if eff_key:
            headers["Authorization"] = f"Bearer {eff_key}"
        elif "127.0.0.1" in url or "localhost" in url:
            headers["Authorization"] = "Bearer ollama"

        req = urllib.request.Request(url, headers=headers, method="GET")
        ctx = _build_ssl_context() if req.full_url.startswith("https://") else None
        try:
            with urllib.request.urlopen(req, timeout=20, context=ctx) as resp:
                txt = resp.read().decode("utf-8", errors="replace")
                parsed = json.loads(txt)
        except urllib.error.HTTPError as e:
            err_body = ""
            try:
                err_body = e.read().decode("utf-8", errors="replace")[:260]
            except Exception:
                pass
            return {"ok": False, "models": [], "error": f"拉取模型失败 (HTTP {e.code}): {err_body or e.reason}"}
        except Exception as e:
            return {"ok": False, "models": [], "error": f"拉取模型失败: {e}"}

        raw_items: list[Any] = []
        if isinstance(parsed, dict):
            if isinstance(parsed.get("data"), list):
                raw_items = parsed["data"]
            elif isinstance(parsed.get("models"), list):
                raw_items = parsed["models"]
        elif isinstance(parsed, list):
            raw_items = parsed

        seen: set[str] = set()
        models: list[str] = []
        for item in raw_items:
            mid = ""
            if isinstance(item, str):
                mid = _normalize_model_id(item)
            elif isinstance(item, dict):
                mid = _normalize_model_id(str(item.get("id") or item.get("name") or ""))
            if not mid or mid in seen:
                continue
            # Filter out obvious non-chat embedding/audio/image-only models if chat models exist
            seen.add(mid)
            models.append(mid)

        # Prefer chat/reasoning models at the top while keeping full list accessible
        def _sort_key(m: str) -> tuple[int, str]:
            ml = m.lower()
            is_non_chat = any(k in ml for k in ("embedding", "whisper", "tts", "dall-e", "imagen", "moderation", "audio", "realtime", "transcribe"))
            is_fav = any(k in ml for k in ("deepseek", "gemini-2.5", "gemini-2.0", "gpt-4.1", "gpt-4o", "claude", "qwen", "o3", "o4"))
            return (2 if is_non_chat else (0 if is_fav else 1), m)

        models.sort(key=_sort_key)
        return {"ok": True, "models": models}

    res = await asyncio.to_thread(_do_fetch)
    if res.get("ok") and res.get("models"):
        # Cache fetched models if base_url matches saved config (and auto-select first if none set yet)
        if eff_base == str(cur.get("base_url", "")).strip().rstrip("/"):
            cur["cached_models"] = res["models"]
            if not str(cur.get("model", "")).strip():
                cur["model"] = res["models"][0]
            _write_raw_settings(cur)
    return res


def _chat_completions_url(base_url: str) -> str:
    b = base_url.strip().rstrip("/")
    if b.endswith("/chat/completions"):
        return b
    return f"{b}/chat/completions"


def _make_request(
    *,
    base_url: str,
    api_key: str,
    body: dict[str, Any],
) -> urllib.request.Request:
    url = _chat_completions_url(base_url)
    headers = {
        "Content-Type": "application/json",
        "Accept": "text/event-stream" if body.get("stream") else "application/json",
        "User-Agent": "RiichiDojo/1.0",
    }
    if api_key.strip():
        headers["Authorization"] = f"Bearer {api_key.strip()}"
    elif "127.0.0.1" in url or "localhost" in url:
        headers["Authorization"] = "Bearer ollama"
    data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    return urllib.request.Request(url, data=data, headers=headers, method="POST")


async def test_llm_connection(model_override: Optional[str] = None) -> dict[str, Any]:
    """Verify endpoint & API key (fetches /models if no model chosen yet, else runs a tiny chat ping)."""
    raw = _load_raw_settings()
    base_url = str(raw.get("base_url", "")).strip()
    cached = [str(m) for m in (raw.get("cached_models") or []) if str(m).strip()]
    preset = PROVIDER_PRESETS.get(str(raw.get("provider", "custom")), PROVIDER_PRESETS["custom"])
    model = (model_override or str(raw.get("model", "")) or (cached[0] if cached else "") or str(preset.get("default_model", ""))).strip()
    api_key = str(raw.get("api_key", "")).strip()

    if not base_url:
        return {"ok": False, "error": "请先填写 Base URL"}
    if preset.get("requires_key", True) and not api_key:
        return {"ok": False, "error": "请先填写 API Key"}

    # Always attempt live model fetch first if no model is chosen yet
    if not model:
        fetched = await fetch_llm_models(base_url=base_url, api_key=api_key, provider=str(raw.get("provider", "custom")))
        if not fetched.get("ok"):
            return {"ok": False, "error": fetched.get("error", "拉取模型失败")}
        models = fetched.get("models") or []
        if not models:
            return {"ok": True, "model": "", "reply": "接口连通，但未返回模型列表，请手动填写模型名"}
        model = models[0]

    def _do_ping() -> dict[str, Any]:
        req = _make_request(
            base_url=base_url,
            api_key=api_key,
            body={
                "model": model,
                "messages": [{"role": "user", "content": "请回复“连接正常”四个字。"}],
                "max_tokens": 24,
                "temperature": 0.0,
                "stream": False,
            },
        )
        ctx = _build_ssl_context() if req.full_url.startswith("https://") else None
        try:
            with urllib.request.urlopen(req, timeout=20, context=ctx) as resp:
                txt = resp.read().decode("utf-8", errors="replace")
                parsed = json.loads(txt)
                choices = parsed.get("choices") or []
                reply = ""
                if choices:
                    reply = str((choices[0].get("message") or {}).get("content") or "").strip()
                return {"ok": True, "model": model, "reply": reply or "OK"}
        except urllib.error.HTTPError as e:
            err_body = ""
            try:
                err_body = e.read().decode("utf-8", errors="replace")[:300]
            except Exception:
                pass
            return {"ok": False, "error": f"HTTP {e.code}: {err_body or e.reason}"}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    return await asyncio.to_thread(_do_ping)


async def stream_llm_explanation(
    *,
    rdmp_prompt: str,
    extra_question: Optional[str] = None,
    divergence_context: Optional[str] = None,
    system_prompt: Optional[str] = None,
    model_override: Optional[str] = None,
) -> AsyncIterator[str]:
    """Stream SSE `data: {...}\\n\\n` frames from the configured OpenAI-compatible LLM."""
    raw = _load_raw_settings()
    base_url = str(raw.get("base_url", "")).strip()
    cached = [str(m) for m in (raw.get("cached_models") or []) if str(m).strip()]
    preset = PROVIDER_PRESETS.get(str(raw.get("provider", "custom")), PROVIDER_PRESETS["custom"])
    model = (
        (model_override or "").strip()
        or str(raw.get("model", "")).strip()
        or (cached[0] if cached else "")
        or str(preset.get("default_model", "")).strip()
    )
    api_key = str(raw.get("api_key", "")).strip()
    temperature = float(raw.get("temperature", 0.35))

    if not base_url or (preset.get("requires_key", True) and not api_key):
        yield f"data: {json.dumps({'type': 'error', 'error': '尚未配置 LLM 接口或 API Key，请先点击「配置 LLM 教练」完成设置。'}, ensure_ascii=False)}\n\n"
        return
    if not model:
        # Auto-fetch available models if user saved Base URL + Key without pre-selecting a model!
        fetched = await fetch_llm_models(base_url=base_url, api_key=api_key, provider=str(raw.get("provider", "custom")))
        if fetched.get("ok") and fetched.get("models"):
            model = fetched["models"][0]
        else:
            yield f"data: {json.dumps({'type': 'error', 'error': '尚未选择模型，且自动拉取模型列表失败，请点击「刷新模型」手动选择。'}, ensure_ascii=False)}\n\n"
            return

    user_parts = [rdmp_prompt.strip()]
    if divergence_context and divergence_context.strip():
        user_parts.append(f"\n---\n【多引擎分歧补充信息】\n{divergence_context.strip()}")
    if extra_question and extra_question.strip():
        user_parts.append(f"\n---\n【玩家追问】\n{extra_question.strip()}")
    user_content = "\n".join(user_parts)
    sys_msg = system_prompt or COACH_SYSTEM_PROMPT

    q: queue.Queue[Optional[dict[str, Any]]] = queue.Queue()

    def _worker() -> None:
        req = _make_request(
            base_url=base_url,
            api_key=api_key,
            body={
                "model": model,
                "messages": [
                    {"role": "system", "content": sys_msg},
                    {"role": "user", "content": user_content},
                ],
                "temperature": temperature,
                "stream": True,
            },
        )
        ctx = _build_ssl_context() if req.full_url.startswith("https://") else None
        try:
            q.put({"type": "meta", "model": model, "provider": raw.get("provider", "custom")})
            with urllib.request.urlopen(req, timeout=90, context=ctx) as resp:
                for raw_line in resp:
                    line = raw_line.decode("utf-8", errors="replace").strip()
                    if not line:
                        continue
                    if not line.startswith("data:"):
                        # Handle non-streaming JSON response if provider ignored stream=True
                        if line.startswith("{"):
                            try:
                                obj = json.loads(line)
                                choices = obj.get("choices") or []
                                if choices:
                                    msg = choices[0].get("message") or {}
                                    if msg.get("content"):
                                        q.put({"type": "delta", "text": str(msg["content"])})
                            except Exception:
                                pass
                        continue
                    data_str = line[5:].strip()
                    if data_str == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data_str)
                    except Exception:
                        continue
                    choices = chunk.get("choices") or []
                    if not choices:
                        continue
                    delta = choices[0].get("delta") or {}
                    rc = delta.get("reasoning_content")
                    if rc:
                        q.put({"type": "reasoning", "text": str(rc)})
                    txt = delta.get("content")
                    if txt:
                        q.put({"type": "delta", "text": str(txt)})
            q.put({"type": "done"})
        except urllib.error.HTTPError as e:
            err_body = ""
            try:
                err_body = e.read().decode("utf-8", errors="replace")[:320]
            except Exception:
                pass
            q.put({"type": "error", "error": f"LLM 请求失败 (HTTP {e.code}): {err_body or e.reason}"})
        except Exception as e:
            q.put({"type": "error", "error": f"LLM 连接错误: {e}"})
        finally:
            q.put(None)

    threading.Thread(target=_worker, daemon=True).start()

    while True:
        item = await asyncio.to_thread(q.get)
        if item is None:
            break
        yield f"data: {json.dumps(item, ensure_ascii=False)}\n\n"
