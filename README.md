# 🕸 teiachat


Real-time chat for your **local network** and, optionally, your **Tailscale tailnet**.
One binary, one SQLite file, zero config, no cloud.

- ⚡ **Fast** — Bun (native Apple Silicon/ARM64) + its built-in uWebSockets server and `bun:sqlite`.
  ~20 µs per message round-trip (send → SQLite write → broadcast) on loopback.
- 🏠 **LAN + tailnet** — listens on every interface by default; detects your Tailscale IP and MagicDNS name automatically.
- 🔒 **Tailscale identity**: the server asks Tailscale who is connecting (`tailscale whois`), so the join screen is pre-filled (name, photo, device) and can't be spoofed.
- 📱💻 **One person, many devices**: on a tailnet, one Tailscale login = one user. Your messages from any device stay on *your* side; others see one person with a discreet device tag per message.
- 💬 Messenger-style bubbles (you on the right, others on the left) · reply, edit and delete your own messages · typing indicator · who's online · history with infinite scroll · links.
- 🔐 Per-device identity token (hashed in the DB), server-side ownership checks, origin check against cross-site WebSocket hijacking, per-socket rate limit.
- 📱 Separate layouts for mobile, tablet and desktop (`public/css/{mobile,tablet,desktop}.css`), bottom-sheet actions on touch, drawer sidebar.
- 🌗 Follows the device's light/dark setting; manual toggle (Auto → opposite → lock → Auto) is remembered per device.
- 📦 Web client is embedded in the binary — nothing to install on the other devices, just open the URL.

## Install

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/mathvll/teiachat/main/install.sh | sh
brew install mathvll/tap/teiachat          # Homebrew
```

```powershell
# Windows 10/11
irm https://raw.githubusercontent.com/mathvll/teiachat/main/install.ps1 | iex
```

Then run `teiachat`. It starts the server with a live dashboard and a QR code for your phone.
Other platforms and options: [DISTRIBUTING.md](DISTRIBUTING.md).

## The `teia` CLI

| Command | |
|---|---|
| `teia` | interactive menu |
| `teia start` | server + live dashboard (URLs, QR code, online users and devices, activity, msgs/min) |
| `teia check` | probes LAN / tailnet / MagicDNS and shows the identity the server sees |
| `teia doctor` | full diagnosis with fix hints |
| `teia db backup\|restore\|stats\|list` | online-safe backups and DB statistics |
| `teia service install\|status\|logs\|uninstall` | start at login (launchd / systemd) |
| `teia setup` · `teia release` | dev only: setup from source, build release binaries |

All commands accept `--json` (machine output), `--yes` (no prompts) and `--plain` (no animation). The installed
binary uses the same commands: `teiachat check`, `teiachat doctor`, and so on.

## Folder layout

```
teiachat/
├── src/          server (Bun): HTTP + WebSocket, SQLite, Tailscale identity
├── public/       web client (vanilla JS + CSS per device)
├── test/         automated tests (bun test)
├── scripts/      setup.sh (bootstrap) · packaging.ts · set-owner.ts
├── src/cli/      teia CLI: setup, start (dashboard), check, doctor, db, service, release
├── packaging/    Homebrew formula · Scoop manifest
├── install.sh    curl installer (install.ps1 for Windows)
├── data/         SQLite database + backups/ (git-ignored)
└── releases/     built binaries per version (git-ignored)
```

## Run

```bash
./scripts/setup.sh           # first time (installs Bun if needed, then `teia setup`)
teia start                   # LAN + tailnet + localhost on :7777, live dashboard
teia check                   # is it reachable on LAN/tailnet? which identity does it see?
```

Or directly:

```bash
bun start                    # LAN + tailnet + localhost on :7777
bun start --host tailnet     # only reachable inside your tailnet
bun start --host local       # only this machine
bun start --port 8080 --db ~/teiachat.db
```

It prints every URL people can use:

```
  🕸  teiachat 0.3.0  ·  db: data/teiachat.db

  local    http://127.0.0.1:7777   (lo0)
  LAN      http://192.168.0.12:7777   (en0)
  tailnet  http://100.101.7.33:7777   (utun4)
  tailnet  http://macbook.tail1234.ts.net:7777   (MagicDNS)
```

| flag | env | default | |
|---|---|---|---|
| `--port` | `TEIA_PORT` | `7777` | |
| `--host` | `TEIA_HOST` | `all` | `all` (0.0.0.0), `tailnet`, `local`, or an IP |
| `--db` | `TEIA_DB` | `data/teiachat.db` | SQLite file (WAL mode) |

## Single binary

```bash
bun run build:mac        # dist/teiachat-macos-arm64  (M1/M2/M3/M4)
bun run build            # current platform
bun run build:linux | build:linux-arm | build:windows | build:mac-intel
```

Copy the file anywhere and run it — HTML/CSS/JS are inside.

### Keep it running on macOS (launchd)

`~/Library/LaunchAgents/dev.teiachat.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>dev.teiachat</string>
  <key>ProgramArguments</key><array>
    <string>/usr/local/bin/teiachat</string>
    <string>--db</string><string>/Users/YOU/.teiachat/chat.db</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>
```

```bash
launchctl load ~/Library/LaunchAgents/dev.teiachat.plist
```

macOS will ask once to allow incoming connections — accept it, or LAN devices can't connect.

## Protocol

JSON over `ws://host:port/ws`. First frame must be `hello`.

| client → server | |
|---|---|
| `{t:"hello", token?, name?, avatar?, device?, os?}` | join (after `intro`); omit `token` for a new device |
| `{t:"profile", name?, avatar?, device?}` | update profile / this device's name |
| `{t:"send", text, replyTo?}` | |
| `{t:"edit", id, text}` | own messages only |
| `{t:"delete", id}` | own messages only (soft delete) |
| `{t:"history", before}` | older page (80 messages) |
| `{t:"typing"}` · `{t:"ping", at}` | |

| server → client | |
|---|---|
| `intro` | first frame: `{tailnet: {login, displayName, picture, host, os} \| null, existing}` |
| `welcome` | `{me, device, token, users, devices, messages, hasMore, online: [{u, d:[deviceIds]}]}` |
| `msg` / `edited` | `{msg}` — includes `reply` preview |
| `deleted` | `{id}` |
| `history` · `user` · `device` · `presence` · `typing` · `resync` · `pong` · `error` | |

## Develop

```bash
bun dev          # watch mode
bun test         # end-to-end tests with real WebSocket clients
bun run typecheck
```

```
src/server.ts   HTTP + WebSocket server, CLI
src/db.ts       SQLite schema + prepared statements
src/net.ts      LAN/tailnet interface detection
src/tailscale.ts  identity via `tailscale whois` (cached)
src/assets.ts   list of embedded web files (add new ones here)
public/css/     tokens, base, compact (mobile+tablet), mobile, tablet, desktop
public/js/      ES modules: main, state, theme, socket, render, composer, actions, profile
```

## Identity: LAN vs tailnet

| Access via | Who you are | Join screen |
|---|---|---|
| tailnet IP / MagicDNS | your Tailscale login (from `tailscale whois`) | pre-filled; a 2nd device of the same login joins silently |
| LAN / localhost without Tailscale | a per-browser token | type a name (device guessed from the browser) |

A LAN identity is merged into your Tailscale account the first time the same browser connects through the tailnet.
Tip: share the MagicDNS URL so everyone gets automatic identity.

## Security

See [SECURITY.md](SECURITY.md). Short version: use `--host tailnet` + Tailscale ACLs to control access; on a plain LAN anyone who reaches the port can join.

## Changelog

[CHANGELOG.md](CHANGELOG.md)

## License

MIT © Matheus (@mathvll)
