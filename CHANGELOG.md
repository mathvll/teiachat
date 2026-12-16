# Changelog

All notable changes to teiachat are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.6.0] — 2026-12-15

### Added
- **Anfitrião**: the host of the chat, with a badge next to their name. By default it's the Tailscale login of the
  machine the server runs on, on every device of theirs. Only one at a time. Set it by hand with
  `teiachat start --anfitriao <login>`, `TEIA_ANFITRIAO`, the setup, or `teiachat anfitriao set <login|nome>`
  (works while the server runs: applied within a second); `teiachat anfitriao remove` goes back to automatic.
  Roles are a list of permissions per role, so more roles can come later.
- **Channels**: the Anfitrião creates public channels (everyone, including people who join later; the default) or
  private ones with chosen people. Names are unique ignoring case and accents. Sidebar with channels, 1x1s and
  unread dots; empty and loading states; drafts kept per conversation.
- **1x1 conversations**: tap someone in the people list to talk privately. The Anfitrião can also open a 1x1
  between two other people (they're told; the Anfitrião isn't in it).
- Private channels and 1x1s are enforced by the server (sending, history, typing and delivery only for members)
  and their text never shows in the terminal dashboard or log.
- **HTTPS on the tailnet** with the machine's Tailscale certificate (Let's Encrypt), served by teiachat itself on
  `https://<machine>.<tailnet>.ts.net:7443`, so identity still comes from `tailscale whois`. On by default when
  the tailnet has HTTPS certificates enabled (`--https auto|on|off`, `--https-port`, `TEIA_HTTPS`,
  `TEIA_HTTPS_PORT`). The certificate is renewed automatically without restarting, and the private key stays in
  memory. Browsers treat the page as a secure context.
- `teiachat doctor` shows whether HTTPS can run and until when the certificate is valid; `teiachat check` also
  tests the HTTPS route.
- **Notifications**, in three levels: in the open page (a short sound, the count in the tab title and a dot on the
  icon), a system notification when the tab is in the background, and **Web Push** when the app is closed or the
  phone is locked (iPhone/iPad: add teiachat to the Home Screen first; needs the HTTPS address). Enabled from a
  discreet one-time prompt or in the profile, per device, with a test button, an option to hide the message text
  and an option for the sound. Clicking a notification opens that conversation.
- **Per-conversation notification level** from the bell in the header: all messages, only mentions and replies,
  or nothing (muted conversations are marked in the sidebar). Defaults: 1x1s and private channels notify every
  message; public channels only `@mentions` (`@nome`, `@todos`) and replies to you. The tab count follows the
  same rule.
- teiachat can be installed as an app (web manifest and icons), which on iOS is what allows push.

### Changed
- Schema v5: existing messages move to `#geral`. **Don't run 0.5.x on a v5 database**: it ignores channels and
  would show private messages in `#geral`. To go back, restore the backup made before updating
  (`teiachat db backup` first, `teiachat db restore <file>` to go back).
- On the tailnet, a second browser on the same machine (or the same browser on the HTTPS address) reuses that
  machine's device instead of showing up as a new one. Tailscale tells the server which machine is connecting, so
  the browser can't fake it. Schema v4: a device can have several tokens (migrated automatically).
- Plain HTTP requests for the MagicDNS name redirect to HTTPS when it is on. LAN and IP access stay on HTTP.
- The dashboard and the startup banner list the HTTPS address first, and the QR code points to it.
- Schema v6: settings, push subscriptions and notification levels (migrated automatically). Same warning as v5
  about going back to an older version.

### Fixed
- **Tailscale identity and HTTPS were silently off when teiachat ran as a login service on a Mac** that only has
  Tailscale.app: started by launchd, the app's executable tried to open its window instead of answering as the
  command line. teiachat now always asks for the command-line mode (the identity part also affected 0.5.0).
- Starting before Tailscale is connected (login, reboot) no longer leaves identity and HTTPS off until a restart:
  teiachat keeps asking and turns them on as soon as Tailscale answers.
- Switching Tailscale to another account or tailnet, or disconnecting, while teiachat runs: HTTPS and the automatic
  Anfitrião follow within seconds, without a restart, and the log says what happened. LAN and local access never stop.
- Windows: `teiachat stop` stops the server; the installer can update teiachat while it runs and no longer closes
  the PowerShell window when something fails. The README has commands that work in PowerShell and cmd.
- What you write stays in the conversation it was written in. A text that failed to send after you switched to
  another conversation, or that was in the composer when the connection dropped, could show up in the composer of
  another one (a 1x1 text in `#geral`). Drafts now also keep the reply or edit they were part of.

### Tests
- CI runs on Linux, macOS and Windows, and installs the real download with the real installer on each one, starts
  it, exchanges messages, makes a backup, stops and uninstalls (`scripts/smoke.ts`).

## [0.5.0] — 2026-12-11

### Added
- **Status "ausente"**: someone shows as away when every tab/device of theirs has been in the background (or
  untouched for 5 min) for 30 s. Comes back to online on the next interaction.
- **People list** in the sidebar now lists everyone — online, then away, then offline ("visto há 2 h") — five at a
  time with "Ver mais" / "Mostrar menos". Rows update in place and slide to their new spot when a status changes.
- **Recado**: an optional note in your profile (e.g. "🎧 focado · volto às 15h"), shown under your name. It is
  separate from the online/away/offline status. Schema v3 adds the column; existing databases migrate on start.
- **Reply button** on the top-right corner of other people's messages (always on touch, on hover with a mouse).
- **Hold a message for 1.5 s to copy it** (toast "Mensagem copiada").
- iMessage-style motion: new messages grow into place, the typing indicator is a bubble with bouncing dots after the
  last message (and turns into the message when it arrives), toasts, sheets and dialogs animate in and out.
  Everything respects "reduce motion".
- Skeleton loading for the conversation, the people list and your profile card on first load.
- One shared loader (the same three dots) for every wait on the server: sending, saving the profile, older
  messages, processing a photo. Requests now carry a `ref` that the server answers with `ok`/`error`.

### Changed
- **License: MIT → Sustainable Use License 1.0.** Personal, non-commercial and internal company use, changes and
  free non-commercial sharing stay allowed; selling teiachat or offering it commercially is not. Versions up to
  0.4.2 remain MIT.
- Profile dialog redesigned: ✕ to close (also Esc and tapping outside), "Salvar" only enabled when something
  changed, ✓ feedback before closing. On phones it opens as a bottom sheet.
- README redesigned: a logo banner with light and dark versions, a standard banner per section, a demo GIF of the
  web chat (notebook + phone) and a GIF of the terminal dashboard. Section banners are generated by
  `bun scripts/readme-art.ts` into `docs/assets/sections/`.

### Fixed
- Tapping the empty space beside a message (same row) no longer opens the message actions; only the bubble does.
- Phones no longer zoom in when focusing a profile field (every field is 16 px+ on touch screens).

## [0.4.2] — 2026-12-10

First published release with the changes listed under 0.4.1: `teiachat stop`, `teiachat menu`, correct
command names in hints, and the `service install` fix for the binary. 0.4.1 was prepared but never tagged.

## [0.4.1] — 2026-12-10 (not released separately)

### Added
- `teiachat stop` stops the server running on this machine, wherever it was started: another terminal, the
  background or the login service. A login service is stopped through launchd/systemd, otherwise it would restart.
  It never touches a program that isn't teiachat; `--force` kills a server that ignores the normal stop.
- `teiachat menu` opens the interactive menu from the installed binary (from source, `teia` alone already did).
  `help` now also shows how to get per-command details (`<command> --help`).

### Fixed
- `teiachat service install` from the installed binary wrote a launchd/systemd entry pointing at Bun and the source
  tree instead of the binary. Compiled mode is now detected the same way everywhere (`src/runtime.ts`).
- Hints and error messages name the command you're actually using: `teiachat …` for the installed binary,
  `teia …` from source. Previously the binary told you to run `teia check`.

## [0.4.0] — 2026-12-10

### Added
- **`teia` CLI** (`src/cli/`). `teia` alone opens an interactive menu, and `bun link` puts it on the PATH.
  - Every command also works without a terminal (`--plain`), with machine output (`--json`) and without prompts
    (`--yes`).
  - `teia setup` runs dependencies, git hooks, folders, the Tailscale check, the type check and the tests in
    parallel, with live progress. It skips `bun install` when the lockfile is unchanged, then asks which network
    to use, whether to start at login and whether to start now.
  - `teia start` runs the server with a full-screen live dashboard:
    - every URL, and a QR code of the best one (MagicDNS first)
    - online users with their devices, and an activity feed
    - msgs/min sparkline, DB size and uptime
    - shortcut keys: open, copy URL, backup, logs, quit
    It falls back to plain log lines when there is no terminal, and keeps the Mac awake with `caffeinate`.
  - `teia check` probes `/healthz` and the WebSocket on loopback, LAN, tailnet and MagicDNS in parallel, and
    shows which Tailscale identity the server sees on each route.
  - `teia doctor` checks Bun, dependencies, port, Tailscale, the macOS firewall, LAN, DB integrity and schema,
    disk space and git hooks. Every finding comes with a fix hint.
  - `teia db backup | restore | stats | list`:
    - online-safe backups (`VACUUM INTO`)
    - restore refuses while the server is running, validates the file, and takes a safety backup first
  - `teia service install | uninstall | status | logs` starts teiachat at login: a launchd LaunchAgent on macOS,
    a systemd user unit on Linux, and instructions on Windows.
  - `teia release` builds every platform in parallel into `releases/v<version>/` (tar.gz for macOS and Linux,
    zip for Windows) with `SHA256SUMS`, smoke-tests the host binary, and has a `--bump` option.
- **The compiled binary is the CLI too.** `teiachat` alone starts the dashboard, and `teiachat check`,
  `doctor`, `db` and `service` also work (`src/main.ts`).
- Server observability: `createServer({ onEvent })` emits join, leave, msg, edit, delete and profile events,
  plus `stats()`.
- **Distribution:**
  - `install.sh` (curl | sh, with checksum verification, macOS quarantine and signing handling, and
    `--uninstall`) and `install.ps1` (Windows)
  - a Homebrew formula and a Scoop manifest, with `scripts/packaging.ts` filling in the checksums
  - `.github/workflows/release.yml`: a tag `v*` builds the binaries, creates the GitHub Release and updates the
    Homebrew tap
  - `DISTRIBUTING.md` explains each channel
- `scripts/set-owner.ts` fills in the repository owner everywhere.
- `src/version.ts` is the single source of the version.

### Changed
- Repository owner decided: **mathvll** (personal GitHub account). Publishing is unblocked: `.publish-lock`
  removed, and LICENSE, package.json, installers and workflows now point to `mathvll/teiachat`.
- `scripts/setup.sh` is now only a bootstrap (installs Bun if missing, then runs `teia setup`). `start.sh` and
  the old check and release scripts are replaced by `teia` commands.
- The tooling folders (`scripts/`, `releases/`) and `data/backups/` are part of the layout.

### Fixed
- When Tailscale doesn't report a device's OS (seen for the local node on macOS), the browser's guess is kept
  instead of being overwritten with an empty value, so the device icon stays correct.

## [0.3.0] — 2026-12-10

### Added
- **Tailscale identity.** On connect the server asks the local Tailscale daemon (`tailscale whois`) who owns the
  peer IP. The browser can't spoof it. The join screen comes pre-filled with the Tailscale display name, profile
  photo and machine name, so the user only confirms.
- **Users with multiple devices.** New data model: one *user* has many *devices*, and each device has its own token.
  - On a tailnet, one Tailscale login is one user. A second device of the same login joins silently as the same
    person ("Entrou como Matheus · iphone-15").
  - Every message records the device it was sent from, shown discreetly in the bubble (icon + device name).
  - The online list groups devices under their user.
  - A local-only (LAN) identity is merged into the Tailscale account the first time the same browser shows up on
    the tailnet. Its messages move to the account and connected clients resync.
- **Profile dialog** for joining and editing: name, optional photo (cropped to 160 px in the browser, sent inline,
  max ~120 KB) and device name.
- `intro` (server → client, first frame) and `profile` (client → server) protocol messages, plus `device` and
  `resync` events.
- Database migration from the v0.1/v0.2 schema (`PRAGMA user_version` = 2). Every existing user keeps their token
  through a migrated device.
- Open-source repository scaffolding: CHANGELOG, CONTRIBUTING, SECURITY, CODE_OF_CONDUCT, PUBLISHING, AGENTS.md
  and CLAUDE.md, GitHub issue and PR templates, a CI workflow, `.editorconfig` and `.gitattributes`. A git
  `pre-push` hook blocks publishing until the owner is decided.

### Changed
- **Messenger-style layout on every screen size.** Your messages, from any of your devices, are on the right.
  Everyone else's are on the left, with avatar and name. Consecutive bubbles are grouped, with the avatar on the
  last one. On desktop, hover actions sit beside the bubble.
- The hello frame comes after the server's `intro`. An unknown token with no Tailscale identity creates a new
  user, as before.
- `package.json` is `"private": true` so it can't be published to npm by accident.

## [0.2.0] — 2026-12-10

### Added
- **Separate layouts per device**, one stylesheet each, loaded by media query:
  - `desktop.css` (≥1024 px): fixed sidebar with channels, online people, profile, connection status and theme toggle.
  - `tablet.css` (640–1023 px): centered column, sidebar as a slide-in drawer.
  - `mobile.css` (<640 px): edge-to-edge chat bubbles, safe-area insets, ≥16 px input so iOS doesn't zoom.
  - `compact.css` holds what mobile and tablet share (the drawer).
- **Dark mode that follows the device** (`prefers-color-scheme`) and updates live when the OS switches. A manual
  toggle cycles Auto → opposite → system look locked → Auto. The choice persists in `localStorage` and syncs
  across tabs. The theme is applied before first paint, so the page doesn't flash.
- Touch devices: message actions open in a bottom sheet (reply, copy, edit, delete with a second-tap confirm).
- Swipe from the left edge to open the drawer.
- Immediate reconnect when a sleeping phone or laptop wakes up.

### Changed
- The web client is split into ES modules (`main`, `state`, `theme`, `socket`, `render`, `composer`, `actions`)
  with no build step. `src/assets.ts` embeds them in the compiled binary.
- Design tokens moved to `css/tokens.css` (light and dark palettes).

### Fixed
- The `[hidden]` attribute was overridden by `display: flex`, so the reply/edit bar stayed visible.
- The grouped-message timestamp wrapped onto two lines.

## [0.1.0] — 2026-12-09

### Added
- Real-time chat over WebSocket, served by Bun with its built-in uWebSockets server and `bun:sqlite`.
- Listens on LAN and tailnet at once (`--host all|tailnet|local|<ip>`). It prints every reachable URL, including
  the MagicDNS name.
- Reply, edit and delete (own messages only, checked on the server), typing indicator, online count, history with
  infinite scroll, links, unread counter in the tab title and latency display.
- SQLite in WAL mode with prepared statements: about 20 µs per send → write → broadcast round trip on loopback.
- Per-browser identity token, stored hashed. An origin check blocks cross-site WebSocket hijacking. Per-socket
  rate limit.
- Single-file binaries with the web client embedded (`bun run build:mac`, `build:windows`, …).
- End-to-end tests with real WebSocket clients.

[Unreleased]: https://github.com/mathvll/teiachat/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/mathvll/teiachat/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/mathvll/teiachat/compare/v0.4.2...v0.5.0
[0.4.2]: https://github.com/mathvll/teiachat/compare/v0.4.0...v0.4.2
[0.4.0]: https://github.com/mathvll/teiachat/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/mathvll/teiachat/releases/tag/v0.3.0
[0.2.0]: https://github.com/mathvll/teiachat/releases/tag/v0.2.0
[0.1.0]: https://github.com/mathvll/teiachat/releases/tag/v0.1.0
