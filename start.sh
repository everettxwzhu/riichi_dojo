#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

PORT="${PORT:-8765}"

if [ ! -d "frontend/dist" ]; then
  echo "正在打包前端..."
  (cd frontend && npm run build)
fi

echo "=========================================="
echo "  雀道 Riichi Dojo 已启动"
echo "  浏览器访问: http://127.0.0.1:${PORT}"
echo "=========================================="

exec .venv/bin/uvicorn backend.main:app --host 127.0.0.1 --port "$PORT"
