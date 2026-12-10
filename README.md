# 🕸 teiachat

Real-time chat for your **local network** and, optionally, your **Tailscale tailnet**.
One binary, one SQLite file, zero config, no cloud.

- ⚡ **Fast** — Bun (native Apple Silicon/ARM64) + its built-in uWebSockets server and `bun:sqlite`.
  ~20 µs per message round-trip (send → SQLite write → broadcast) on loopback.
- 🏠 **LAN + tailnet** — listens on every interface by default; detects your Tailscale IP and MagicDNS name automatically.
- 💬 Reply, edit and delete your own messages · typing indicator · who's online · history with infinite scroll · links.
- 🔐 Per-device identity token (hashed in the DB), server-side ownership checks, origin check against cross-site WebSocket hijacking, per-socket rate limit.
- 📱 Separate layouts for mobile, tablet and desktop (`public/css/{mobile,tablet,desktop}.css`), bottom-sheet actions on touch, drawer sidebar.
- 🌗 Follows the device's light/dark setting; manual toggle (Auto → opposite → lock → Auto) is remembered per device.
- 📦 Web client is embedded in the binary — nothing to install on the other devices, just open the URL.

## Run

```bash
bun install
bun start                    # LAN + tailnet + localhost on :7777
bun start --host tailnet     # only reachable inside your tailnet
bun start --host local       # only this machine
bun start --port 8080 --db ~/teiachat.db
```

It prints every URL people can use:

```
  🕸  teiachat 0.2.0  ·  db: data/teiachat.db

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
| `{t:"hello", name, token?}` | join; omit `token` to create a new identity |
| `{t:"send", text, replyTo?}` | |
| `{t:"edit", id, text}` | own messages only |
| `{t:"delete", id}` | own messages only (soft delete) |
| `{t:"history", before}` | older page (80 messages) |
| `{t:"rename", name}` · `{t:"typing"}` · `{t:"ping", at}` | |

| server → client | |
|---|---|
| `welcome` | `{me, token, users, messages, hasMore, online}` |
| `msg` / `edited` | `{msg}` — includes `reply` preview |
| `deleted` | `{id}` |
| `history` · `user` · `presence` · `typing` · `pong` · `error` | |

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
src/assets.ts   list of embedded web files (add new ones here)
public/css/     tokens, base, compact (mobile+tablet), mobile, tablet, desktop
public/js/      ES modules: main, state, theme, socket, render, composer, actions
```

## Security notes

teiachat trusts the network it runs on: anyone who can reach the port can join and pick any display name.
Use `--host tailnet` to restrict access to your tailnet (Tailscale ACLs then decide who gets in).
Traffic is plain `ws://`; inside a tailnet it is already encrypted by WireGuard.

## License

MIT
