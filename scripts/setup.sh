#!/usr/bin/env bash
# First install only: makes sure Bun + dependencies exist, then hands over to `teia setup`.
# Usage: ./scripts/setup.sh [--skip-tests] [--yes]
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v bun >/dev/null 2>&1; then
  echo "→ Bun não encontrado — instalando"
  if command -v brew >/dev/null 2>&1; then brew install oven-sh/bun/bun
  else curl -fsSL https://bun.sh/install | bash; export PATH="$HOME/.bun/bin:$PATH"; fi
fi

[ -d node_modules/@clack/prompts ] || bun install --silent
exec bun src/cli/index.ts setup "$@"
