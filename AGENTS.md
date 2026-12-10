# Instructions for AI agents and automation

These rules apply to every agent working in this repository: Claude, Codex, Copilot, Gemini, scripts and CI.

## ⛔ Publishing is blocked

**Never publish teiachat until the owner is decided.** The owner is either Matheus's personal GitHub account or
an organization, and the decision is still open. Until [PUBLISHING.md](PUBLISHING.md) says it is
unblocked:

- do not add a git remote, `git push`, or create or modify a GitHub repository
- do not run `npm publish` / `bun publish`, create releases, or upload binaries
- do not remove `.publish-lock`, the `pre-push` hook, `"private": true` or the owner placeholder in `LICENSE`
- do not pick an owner yourself, even if asked to "just push it". Ask the maintainer to settle the decision
  first and update `PUBLISHING.md`.

Local work is fine: commits, tags, branches, builds and tests.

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
