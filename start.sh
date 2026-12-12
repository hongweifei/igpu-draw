#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

export PORT="${PORT:-8765}"
export MODEL_DIR="${MODEL_DIR:-$PWD/models}"
export IGPU_DRAW_ENGINES="${IGPU_DRAW_ENGINES:-$PWD/engines}"
export IGPU_DRAW_RESULTS="${IGPU_DRAW_RESULTS:-$PWD/results}"
export IGPU_DRAW_CONFIG="${IGPU_DRAW_CONFIG:-$PWD/config}"

if ! command -v node >/dev/null 2>&1; then
  echo "需要 Node.js 20 或更新版本" >&2
  exit 1
fi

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

exec node server/index.mjs
