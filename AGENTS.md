# Instructions for AI agents and automation

These rules apply to every agent working in this repository: Claude, Codex, Copilot, Gemini, scripts and CI.

## Publishing

The owner was decided on 2026-12-10: **mathvll**, Matheus's personal GitHub account. Publishing is allowed
only when the maintainer asks for it explicitly:
- never push, tag, release or publish on your own initiative, and never change the owner
- the repository is `github.com/mathvll/teiachat`. Releases are cut by pushing a `vX.Y.Z` tag (see
  DISTRIBUTING.md).
- re-creating `.publish-lock` blocks pushes again (`pre-push` hook) and the release workflow.

## Project notes

- Runtime: **Bun ≥ 1.2**. `bun start` runs the server, `bun test` runs the e2e tests, `bun run typecheck` checks
  types, and `bun run build:mac` builds the single binary.
- Server: `src/server.ts` (HTTP + WebSocket), `src/db.ts` (SQLite schema, migrations, queries),
  `src/tailscale.ts` (`tailscale whois` identity) and `src/assets.ts` (the list of embedded web files: register
  new files in `public/` here).
- Client: `public/js/*.js` are vanilla ES modules with no build step. `public/css/` has `tokens`, `base`, then
  `compact`, `mobile`, `tablet` and `desktop`, each loaded by media query.
- Schema changes: bump `SCHEMA_VERSION` in `src/db.ts` and add a migration step. Never break an existing
  `data/teiachat.db`.
- Each user-visible change gets a line in `CHANGELOG.md` under `[Unreleased]`, and each release bumps the
  version in `package.json` and `src/server.ts`.
- Identity from Tailscale is decided on the server from the peer IP. Never trust identity fields sent by the
  client.
