from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Optional

from backend.engines.base import BaseSeatEngine, EngineDecision
from backend.models import CandidateAdvice
from backend.tiles import format_mjai_action_label, normalize_mjai_key, tile_zh

PROJECT_ROOT = Path(__file__).resolve().parents[2]
EPSILON_DIR = PROJECT_ROOT / "vendor" / "epsilon"
EPSILON_JAR = EPSILON_DIR / "epsilon-prism-1.0-SNAPSHOT-all.jar"
EPSILON_OSX_JNI_JAR = EPSILON_DIR / "djl-torch-osx-aarch64.jar"
EPSILON_BRIDGE_CLASSES = EPSILON_DIR / "bridge_classes"
EPSILON_BRIDGE_SRC = PROJECT_ROOT / "backend" / "engines" / "java" / "EpsilonBridge.java"
EPSILON_SNAPSHOT_DIR = PROJECT_ROOT / "models" / "epsilon" / "epsilon-prism-v760"


def _resolve_java_bin() -> Optional[str]:
    """Resolve the real JDK java binary (not macOS SIP-protected /usr/bin/java shim, which strips DYLD_LIBRARY_PATH)."""
    java_home = os.environ.get("JAVA_HOME")
    if java_home:
        cand = Path(java_home) / "bin" / "java"
        if cand.exists():
            return str(cand)
    if sys.platform == "darwin":
        try:
            out = subprocess.check_output(["/usr/libexec/java_home"], text=True, stderr=subprocess.DEVNULL).strip()
            cand = Path(out) / "bin" / "java"
            if cand.exists():
                return str(cand)
        except Exception:
            pass
    return shutil.which("java")


def _resolve_torch_lib_dir() -> Optional[Path]:
    """Find libtorch directory (prefers active Python venv's torch/lib which matches compiled djl_torch.dylib)."""
    try:
        import torch

        lib_dir = Path(torch.__file__).resolve().parent / "lib"
        if (lib_dir / "libtorch_cpu.dylib").exists() or (lib_dir / "libtorch_cpu.so").exists():
            return lib_dir
    except Exception:
        pass
    djl_dir = Path.home() / ".djl.ai" / "pytorch" / "2.11.0-cpu-osx-aarch64"
    if djl_dir.exists():
        return djl_dir
    return None


def probe_epsilon() -> tuple[bool, str]:
    if not EPSILON_JAR.exists():
        return False, "缺少 vendor/epsilon/epsilon-prism-1.0-SNAPSHOT-all.jar"
    if not (EPSILON_SNAPSHOT_DIR / "m0" / "weights.bin").exists():
        return False, "缺少权重 models/epsilon/epsilon-prism-v760"
    if not (EPSILON_BRIDGE_CLASSES / "EpsilonBridge.class").exists():
        return False, "未编译 EpsilonBridge.class"
    if sys.platform == "darwin" and not EPSILON_OSX_JNI_JAR.exists():
        return False, "缺少 macOS arm64 JNI 包 djl-torch-osx-aarch64.jar"
    if _resolve_java_bin() is None:
        return False, "未检测到 Java 21+ 运行时"
    return True, "Java + PyTorch JNI 已就绪 (7.8 MB 权重 · 4860万半荘自博弈)"


class _SharedEpsilonDaemon:
    """Single shared JVM subprocess running Epsilon-Prism v760, multiplexing all sessions cleanly."""

    def __init__(self) -> None:
        self._proc: Optional[asyncio.subprocess.Process] = None
        self._io_lock: Optional[asyncio.Lock] = None
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._next_sid = 1

    def _get_lock(self) -> asyncio.Lock:
        loop = asyncio.get_running_loop()
        if self._io_lock is None or self._loop is not loop:
            # Event loop changed (e.g., separate asyncio.run() test calls); reset proc reference cleanly
            self._io_lock = asyncio.Lock()
            self._loop = loop
            self._proc = None
        return self._io_lock

    def alloc_sid(self) -> int:
        sid = self._next_sid
        self._next_sid += 1
        return sid

    async def _ensure_started(self) -> None:
        if self._proc is not None and self._proc.returncode is None:
            return
        java_bin = _resolve_java_bin()
        if not java_bin:
            raise RuntimeError("未找到可用的 Java 21+ 运行环境")
        torch_lib = _resolve_torch_lib_dir()

        cp_parts = [str(EPSILON_BRIDGE_CLASSES)]
        if EPSILON_OSX_JNI_JAR.exists():
            cp_parts.append(str(EPSILON_OSX_JNI_JAR))
        cp_parts.append(str(EPSILON_JAR))
        classpath = os.pathsep.join(cp_parts)

        env = dict(os.environ)
        if torch_lib is not None:
            env["PYTORCH_LIBRARY_PATH"] = str(torch_lib)
            if sys.platform == "darwin":
                prev = env.get("DYLD_LIBRARY_PATH", "")
                env["DYLD_LIBRARY_PATH"] = f"{torch_lib}:{prev}" if prev else str(torch_lib)
            else:
                prev = env.get("LD_LIBRARY_PATH", "")
                env["LD_LIBRARY_PATH"] = f"{torch_lib}:{prev}" if prev else str(torch_lib)

        self._proc = await asyncio.create_subprocess_exec(
            java_bin,
            "--enable-native-access=ALL-UNNAMED",
            "-Xmx1g",
            "-cp",
            classpath,
            "EpsilonBridge",
            str(EPSILON_SNAPSHOT_DIR),
            cwd=str(EPSILON_DIR),
            env=env,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
            limit=4 * 1024 * 1024,
        )
        assert self._proc.stdout is not None
        ready_line = await asyncio.wait_for(self._proc.stdout.readline(), timeout=30.0)
        if not ready_line:
            raise RuntimeError("Epsilon-Prism JVM 启动失败")
        info = json.loads(ready_line.decode("utf-8", errors="replace"))
        if not info.get("ready"):
            raise RuntimeError(f"Epsilon-Prism 初始化异常: {info}")

    async def call(self, payload: dict[str, Any], timeout: float = 20.0) -> dict[str, Any]:
        lock = self._get_lock()
        async with lock:
            await self._ensure_started()
            assert self._proc and self._proc.stdin and self._proc.stdout
            line = json.dumps(payload, separators=(",", ":")) + "\n"
            self._proc.stdin.write(line.encode("utf-8"))
            await self._proc.stdin.drain()
            raw = await asyncio.wait_for(self._proc.stdout.readline(), timeout=timeout)
            if not raw:
                self._proc = None
                raise RuntimeError("Epsilon-Prism JVM 子进程意外退出")
            return json.loads(raw.decode("utf-8", errors="replace"))

    async def shutdown(self) -> None:
        if self._proc is not None and self._proc.returncode is None:
            try:
                if self._proc.stdin and not self._proc.stdin.is_closing():
                    self._proc.stdin.write(b'{"cmd":"quit"}\n')
                    await self._proc.stdin.drain()
                    self._proc.stdin.close()
                await asyncio.wait_for(self._proc.wait(), timeout=2.0)
            except Exception:
                try:
                    self._proc.kill()
                except Exception:
                    pass
        self._proc = None


_DAEMON = _SharedEpsilonDaemon()


def _sanitize_for_epsilon(ev: dict[str, Any]) -> dict[str, Any]:
    t = ev.get("type")
    if t == "start_game":
        return {"type": "start_game"}
    return ev


class EpsilonSeatEngine(BaseSeatEngine):
    """Epsilon-Prism v760 (48.6M self-play hanchans) backed by a shared single-JVM bridge."""

    def __init__(
        self,
        player_id: int,
        engine_id: str = "epsilon_prism",
        game_mode: str = "4p-red-half",
    ):
        super().__init__(player_id, game_mode)
        self.engine_id = "epsilon_prism"
        self.name = "Epsilon-Prism v760（纯自博弈）"
        self._sid = _DAEMON.alloc_sid()
        self._opened = False
        self._closed = False
        self._last_decision: Optional[EngineDecision] = None

    async def _ensure_open(self) -> None:
        if not self._opened:
            res = await _DAEMON.call({"cmd": "open", "sid": self._sid, "seat": self.player_id})
            if not res.get("ok"):
                raise RuntimeError(res.get("error") or "Epsilon-Prism open session failed")
            self._opened = True

    async def feed_events(
        self,
        events: list[dict[str, Any]],
        need_action: bool = False,
        obs: Any = None,
    ) -> Optional[EngineDecision]:
        if self._closed:
            return None
        t0 = time.perf_counter()
        if not events:
            if need_action and self._last_decision is not None:
                return self._last_decision
            return None

        await self._ensure_open()
        clean_evs = [_sanitize_for_epsilon(ev) for ev in events]
        res = await _DAEMON.call(
            {
                "cmd": "feed",
                "sid": self._sid,
                "events": clean_evs,
                "need_action": bool(need_action),
            }
        )
        if not res.get("ok"):
            raise RuntimeError(res.get("error") or "Epsilon-Prism feed failed")

        if not need_action:
            return None

        reply = dict(res.get("reply") or {"type": "none"})
        raw_cands = res.get("candidates") or []
        candidates: list[CandidateAdvice] = []
        seen_keys: set[str] = set()
        for item in raw_cands:
            mj = dict(item.get("mjai") or {"type": "none"})
            riichi_pai = item.get("riichi_pai")
            if mj.get("type") == "reach" and riichi_pai:
                label = f"立直 → 打 {tile_zh(str(riichi_pai))}"
                key = "reach"
                dedup = label
            else:
                label = format_mjai_action_label(mj)
                key = normalize_mjai_key(mj)
                dedup = key
            if dedup in seen_keys:
                continue
            seen_keys.add(dedup)
            val = item.get("value")
            # Scale PRISM rank-value [-1..+2/3] slightly or display raw Q/Value to 3 decimals
            q_val = round(float(val), 4) if val is not None else None
            candidates.append(
                CandidateAdvice(
                    action_key=key,
                    label=label,
                    mjai=mj,
                    prob=round(max(0.0, min(1.0, float(item.get("prob") or 0.0))), 4),
                    q_value=q_val,
                    is_best=(len(candidates) == 0),
                )
            )
            if len(candidates) >= 8:
                break

        dec = EngineDecision(
            action_mjai=reply,
            candidates=candidates,
            note="Epsilon-Prism v760 · 纯自博弈价值评估",
            elapsed_ms=int(res.get("elapsed_ms") or ((time.perf_counter() - t0) * 1000)),
        )
        self._last_decision = dec
        return dec

    async def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        if self._opened:
            self._opened = False
            try:
                await _DAEMON.call({"cmd": "close", "sid": self._sid}, timeout=3.0)
            except Exception:
                pass
