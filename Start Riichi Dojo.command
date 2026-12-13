#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"
URL="http://127.0.0.1:8765"
PID_FILE="$PROJECT_DIR/data/server.pid"
LOG_FILE="$PROJECT_DIR/data/server.log"

mkdir -p "$PROJECT_DIR/data"

if curl -sf "$URL/api/engines" >/dev/null 2>&1; then
  echo "雀道 Riichi Dojo 已在运行，正在打开浏览器..."
  open "$URL"
  exit 0
fi

if [ ! -x "$PROJECT_DIR/.venv/bin/uvicorn" ]; then
  echo "未找到 .venv/bin/uvicorn，请先在项目目录执行 setup.sh 初始化环境。"
  exit 1
fi

echo "正在后台启动 雀道 Riichi Dojo ($URL)..."
cd "$PROJECT_DIR"
nohup "$PROJECT_DIR/.venv/bin/uvicorn" backend.main:app --host 127.0.0.1 --port 8765 >>"$LOG_FILE" 2>&1 </dev/null &
SERVER_PID=$!
echo "$SERVER_PID" > "$PID_FILE"

for _ in $(seq 1 30); do
  if curl -sf "$URL/api/engines" >/dev/null 2>&1; then
    echo "启动成功 (PID $SERVER_PID)，正在打开浏览器..."
    open "$URL"
    exit 0
  fi
  sleep 0.3
done

echo "启动超时，请查看日志：$LOG_FILE"
tail -n 20 "$LOG_FILE" || true
exit 1
