# scripts

| Script | What it does |
|---|---|
| `./scripts/setup.sh` | First run: installs Bun if missing, deps, git hooks, creates `data/` + `releases/`, checks Tailscale, runs tests (`--skip-tests` to skip). |
| `./scripts/start.sh` | Starts the server; on macOS keeps the Mac awake (`caffeinate`). Extra args go to the server (`--host tailnet`). |
| `bun run check` | Connection test: `/healthz` + WebSocket on every local address (LAN, tailnet, MagicDNS) and which Tailscale identity the server sees. Pass URLs to test another host. |
| `bun run release [mac windows …]` | Builds binaries into `releases/v<version>/` with zips and `SHA256SUMS`. Local only — see `PUBLISHING.md`. |
