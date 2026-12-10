# Changelog

All notable changes to teiachat are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

> Not published yet. See [PUBLISHING.md](PUBLISHING.md): the repository owner must be decided before anything is pushed or released.

## [Unreleased]

### Added
- `scripts/` holds the operational tooling:
  - `setup.sh`: installs Bun if missing, dependencies, git hooks and folders, checks Tailscale and runs the tests.
  - `start.sh`: starts the server and keeps the Mac awake with `caffeinate`.
  - `check-connection.ts` (`bun run check`): health and WebSocket check on every address, plus the Tailscale
    identity the server sees.
  - `release.ts` (`bun run release`): builds every platform's binary into `releases/v<version>/`, with zips and
    `SHA256SUMS`.
- `releases/` folder for local build output (git-ignored except its README).

### Fixed
- When Tailscale doesn't report a device's OS (seen for the local node on macOS), the browser's guess is kept
  instead of being overwritten with an empty value, so the device icon stays correct.
- Cleaner `setup.sh` output (a single pass/fail test line) and no trailing separator in `bun run check` when the OS
  is unknown.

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

[Unreleased]: #
[0.3.0]: #
[0.2.0]: #
[0.1.0]: #
