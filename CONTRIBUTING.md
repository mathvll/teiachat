# Contributing

Thanks for wanting to help!

## Setup

```bash
bun install        # also enables the repo's git hooks
bun dev            # server with reload, http://localhost:7777
bun test           # end-to-end tests (real WebSocket clients)
bun run typecheck
```

## Guidelines

- Keep the client dependency-free: vanilla ES modules in `public/js`, plain CSS in `public/css`, no build step.
  Register new files in `src/assets.ts`.
- Per-device styling goes in `mobile.css`, `tablet.css` or `desktop.css`. Shared pieces go in `base.css`, and
  colors go in `tokens.css` (both themes).
- Schema changes need a migration in `src/db.ts` (`SCHEMA_VERSION`) and a test that opens an old database.
- Add a line to `CHANGELOG.md` under `[Unreleased]`.
- Commits: short imperative subject (`add device label to bubbles`). Conventional Commits prefixes are welcome but
  not required.

## Pull requests

Describe what changed and how you tested it. Include before/after screenshots for UI changes, ideally mobile and
desktop in both themes.
