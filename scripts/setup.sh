#!/usr/bin/env bash
# First-time setup: Bun, dependencies, git hooks, folders, Tailscale check, tests.
# Usage: ./scripts/setup.sh [--skip-tests]
set -euo pipefail
cd "$(dirname "$0")/.."

ok()   { printf "  \033[32m✓\033[0m %s\n" "$*"; }
warn() { printf "  \033[33m!\033[0m %s\n" "$*"; }

echo "🕸  teiachat setup"

if ! command -v bun >/dev/null 2>&1; then
  warn "Bun não encontrado — instalando"
  if command -v brew >/dev/null 2>&1; then brew install oven-sh/bun/bun
  else curl -fsSL https://bun.sh/install | bash; export PATH="$HOME/.bun/bin:$PATH"; fi
fi
ok "bun $(bun --version)"

bun install --silent
ok "dependências"

git config core.hooksPath .githooks 2>/dev/null && ok "git hooks (.githooks) ativos — push bloqueado até decidir o dono" || warn "não é um repo git"

mkdir -p data releases
ok "pastas data/ (banco) e releases/ (binários)"

TS=""
for b in tailscale /Applications/Tailscale.app/Contents/MacOS/Tailscale /opt/homebrew/bin/tailscale /usr/local/bin/tailscale; do
  if command -v "$b" >/dev/null 2>&1; then TS="$b"; break; fi
done
if [ -n "$TS" ]; then
  ip="$("$TS" ip -4 2>/dev/null | head -1 || true)"
  [ -n "$ip" ] && ok "Tailscale conectada ($ip) — identidade automática ligada" || warn "Tailscale instalada mas desconectada (tailscale up)"
else
  warn "Tailscale não encontrada — só LAN, sem identidade automática"
fi

if [ "${1:-}" != "--skip-tests" ]; then
  bunx tsc --noEmit && ok "tipos"
  res="$(bun test 2>&1 | grep -E '^ *[0-9]+ (pass|fail)' | tr -s ' ' | tr '\n' ' ')"
  case "$res" in *" 0 fail"*) ok "testes:$res" ;; *) warn "testes:$res"; bun test 2>&1 | tail -20; exit 1 ;; esac
fi

echo
echo "Pronto. Iniciar:  ./scripts/start.sh   ·   checar rede:  bun run check"
