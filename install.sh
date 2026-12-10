#!/bin/sh
# teiachat installer (macOS + Linux)
#
#   curl -fsSL https://raw.githubusercontent.com/__OWNER__/teiachat/main/install.sh | sh
#   curl -fsSL …/install.sh | sh -s -- --uninstall
#
# Env:  TEIACHAT_VERSION=0.4.0        pin a version (default: latest release)
#       TEIACHAT_INSTALL_DIR=/path    where to put the binary (default: ~/.local/bin)
#       TEIACHAT_BASE_URL=http://…    download assets + SHA256SUMS from here instead of GitHub (mirrors/tests)
set -eu

REPO="__OWNER__/teiachat"
VERSION="${TEIACHAT_VERSION:-latest}"
INSTALL_DIR="${TEIACHAT_INSTALL_DIR:-$HOME/.local/bin}"
BASE_URL="${TEIACHAT_BASE_URL:-}"

if [ -t 1 ]; then G='\033[32m' R='\033[31m' N='\033[0m'; else G='' R='' N=''; fi
say()  { printf '  %s\n' "$*"; }
ok()   { printf "  ${G}✓${N} %s\n" "$*"; }
die()  { printf "  ${R}✗${N} %s\n" "$*" >&2; exit 1; }

if [ "${1:-}" = "--uninstall" ]; then
  if [ -e "$INSTALL_DIR/teiachat" ]; then rm -f "$INSTALL_DIR/teiachat"; ok "removido $INSTALL_DIR/teiachat"
  else say "nada para remover em $INSTALL_DIR"; fi
  say "seus dados (data/teiachat.db) ficam onde você rodou o teiachat — apague manualmente se quiser"
  exit 0
fi

# ---------- platform ----------
case "$(uname -s)" in
  Darwin) os=macos ;;
  Linux)  os=linux ;;
  *) die "sistema não suportado: $(uname -s) — no Windows use install.ps1" ;;
esac
case "$(uname -m)" in
  arm64|aarch64) arch=arm64 ;;
  x86_64|amd64)  arch=x64 ;;
  *) die "arquitetura não suportada: $(uname -m)" ;;
esac
# Apple Silicon running a shell under Rosetta still gets the native binary
if [ "$os" = macos ] && [ "$arch" = x64 ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then arch=arm64; fi
asset="teiachat-$os-$arch.tar.gz"

# ---------- source ----------
if [ -n "$BASE_URL" ]; then
  base="${BASE_URL%/}"
else
  case "$REPO" in "__OWN""ER__"/*) die "instalador ainda não configurado (dono do repositório pendente) — use TEIACHAT_BASE_URL" ;; esac
  if [ "$VERSION" = latest ]; then base="https://github.com/$REPO/releases/latest/download"
  else base="https://github.com/$REPO/releases/download/v${VERSION#v}"; fi
fi

if command -v curl >/dev/null 2>&1; then fetch() { curl -fsSL --retry 2 -o "$2" "$1"; }
elif command -v wget >/dev/null 2>&1; then fetch() { wget -q -O "$2" "$1"; }
else die "precisa de curl ou wget"; fi

if command -v sha256sum >/dev/null 2>&1; then sum() { sha256sum "$1" | awk '{print $1}'; }
elif command -v shasum >/dev/null 2>&1; then sum() { shasum -a 256 "$1" | awk '{print $1}'; }
else die "precisa de sha256sum ou shasum"; fi

tmp="$(mktemp -d 2>/dev/null || mktemp -d -t teiachat)"
trap 'rm -rf "$tmp"' EXIT INT TERM

say "🕸  teiachat · $os/$arch · ${VERSION}"
fetch "$base/$asset" "$tmp/$asset"        || die "falha ao baixar $base/$asset"
fetch "$base/SHA256SUMS" "$tmp/SHA256SUMS" || die "falha ao baixar SHA256SUMS"

expected="$(awk -v f="$asset" '$2 == f {print $1}' "$tmp/SHA256SUMS")"
[ -n "$expected" ] || die "$asset não está em SHA256SUMS"
actual="$(sum "$tmp/$asset")"
[ "$expected" = "$actual" ] || die "checksum não confere (esperado $expected, veio $actual)"
ok "download verificado (sha256)"

tar -xzf "$tmp/$asset" -C "$tmp"
[ -f "$tmp/teiachat" ] || die "arquivo teiachat não encontrado dentro de $asset"
mkdir -p "$INSTALL_DIR"
cp "$tmp/teiachat" "$INSTALL_DIR/teiachat.new"
chmod 755 "$INSTALL_DIR/teiachat.new"
mv -f "$INSTALL_DIR/teiachat.new" "$INSTALL_DIR/teiachat"

if [ "$os" = macos ]; then
  xattr -d com.apple.quarantine "$INSTALL_DIR/teiachat" 2>/dev/null || true
  if command -v codesign >/dev/null 2>&1 && ! codesign -v "$INSTALL_DIR/teiachat" 2>/dev/null; then
    codesign -s - --force "$INSTALL_DIR/teiachat" >/dev/null 2>&1 || true
  fi
fi

v="$("$INSTALL_DIR/teiachat" --version 2>/dev/null || true)"
[ -n "$v" ] || die "binário instalado mas não executou — veja $INSTALL_DIR/teiachat"
ok "teiachat $v instalado em $INSTALL_DIR/teiachat"

case ":$PATH:" in
  *":$INSTALL_DIR:"*) say "rode: teiachat" ;;
  *)
    rc="$HOME/.profile"
    case "${SHELL:-}" in */zsh) rc="$HOME/.zshrc" ;; */bash) rc="$HOME/.bashrc" ;; esac
    say "adicione ao PATH:  echo 'export PATH=\"$INSTALL_DIR:\$PATH\"' >> $rc && exec \$SHELL"
    say "ou rode direto:    $INSTALL_DIR/teiachat"
    ;;
esac
