#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
URL="http://127.0.0.1:8765"

mkdir -p "$APP_DIR/data"

if ! curl -sf "$URL/api/health" >/dev/null 2>&1; then
  cd "$APP_DIR"
  nohup "$APP_DIR/.venv/bin/uvicorn" backend.main:app --host 127.0.0.1 --port 8765 \
    > "$APP_DIR/data/server.log" 2>&1 &

  for _ in $(seq 1 30); do
    if curl -sf "$URL/api/health" >/dev/null 2>&1; then
      break
    fi
    sleep 0.5
  done
fi

open "$URL"
