#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

if [ ! -f "$DIR/out/main/index.js" ]; then
  echo "Building English Listening Studio..."
  npm run build
fi

nohup "$DIR/node_modules/.bin/electron" "$DIR" >/dev/null 2>&1 &
disown || true
