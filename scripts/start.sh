#!/usr/bin/env bash
# Starts the server. On macOS keeps the Mac awake while it runs (caffeinate).
# Extra args go to the server, e.g.  ./scripts/start.sh --host tailnet
cd "$(dirname "$0")/.."
if command -v caffeinate >/dev/null 2>&1; then
  exec caffeinate -is bun src/server.ts "$@"
fi
exec bun src/server.ts "$@"
