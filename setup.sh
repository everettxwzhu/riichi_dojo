#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

echo "=== 1. 初始化 Python 虚拟环境 (.venv) ==="
if [ ! -d ".venv" ]; then
  uv venv --python 3.12 .venv
fi
source .venv/bin/activate
uv pip install -r requirements.txt

echo "=== 1.5 编译自研 Rust 四麻规则引擎 (engine/) ==="
(cd engine && env -u CONDA_PREFIX VIRTUAL_ENV="$ROOT/.venv" "$ROOT/.venv/bin/maturin" develop --release)

echo "=== 2. 安装并打包前端 (Vite + React) ==="
(cd frontend && npm install --no-audit --no-fund && npm run build)

echo "=== 3. 拉取并编译 Mortal (libriichi.so) ==="
mkdir -p vendor models data/replays
if [ ! -d "vendor/Mortal" ]; then
  git clone --depth 1 https://github.com/Equim-chan/Mortal.git vendor/Mortal
fi
(
  cd vendor/Mortal
  PYO3_PYTHON="$ROOT/.venv/bin/python" cargo build -p libriichi --lib --release
  if [ -f target/release/libriichi.dylib ]; then
    cp target/release/libriichi.dylib mortal/libriichi.so
  elif [ -f target/release/libriichi.so ]; then
    cp target/release/libriichi.so mortal/libriichi.so
  fi
)

echo "=== 4. 下载默认 Mortal-S42 权重（若尚未存在） ==="
if [ ! -f "models/mortal.pth" ]; then
  HF_ENDPOINT="${HF_ENDPOINT:-https://hf-mirror.com}" .venv/bin/python - <<'EOF'
import shutil
from huggingface_hub import hf_hub_download
p = hf_hub_download(repo_id="haor/Mortal-S42", filename="weights/s42-inference.pth", local_dir="models/hf_cache")
shutil.copy2(p, "models/mortal.pth")
print("已下载 models/mortal.pth")
EOF
fi

echo "=== 5. 可选：编译 Akochan (macOS arm64 需要 brew install boost libomp llvm) ==="
if [ ! -d "vendor/akochan" ]; then
  echo "提示：如需接入 Akochan，请手动 clone https://github.com/critter-mj/akochan.git 至 vendor/akochan 并编译。"
fi

echo "=== 全部就绪！运行 ./start.sh 启动服务 ==="
