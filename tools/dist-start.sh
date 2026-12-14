#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

export MODEL_DIR="${MODEL_DIR:-$PWD/models}"
export IGPU_DRAW_ENGINES="${IGPU_DRAW_ENGINES:-$PWD/engines}"
export IGPU_DRAW_DATA="${IGPU_DRAW_DATA:-$PWD/data}"

NODE=./node
if [ ! -x "$NODE" ]; then
  NODE=node
fi
if ! command -v "$NODE" >/dev/null 2>&1; then
  echo "Node.js 24 or newer is required. Install Node.js or use the portable build." >&2
  exit 1
fi

PORT="${PORT:-$("$NODE" tools/env-port.mjs)}"
export PORT

open_browser() {
  if [ "$(uname -s)" = "Darwin" ]; then
    open "http://127.0.0.1:${PORT}/"
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "http://127.0.0.1:${PORT}/"
  fi
}

if command -v curl >/dev/null 2>&1; then
  (
    for _ in $(seq 1 120); do
      if curl -fsS "http://127.0.0.1:${PORT}/" >/dev/null 2>&1; then
        open_browser
        break
      fi
      sleep 0.5
    done
  ) &
fi

exec "$NODE" server/index.mjs
