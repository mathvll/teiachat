# Distributing teiachat

> Owner: **mathvll**. Channels go live after the first push and the first `v*` tag (see PUBLISHING.md).

teiachat ships as **one self-contained binary per platform** (Bun `--compile`, web client embedded). Each channel
below delivers that binary — they differ only in how users find and update it.

| Channel | User runs | Platforms | Updates |
|---|---|---|---|
| GitHub Releases | download from the release page | all | manual |
| curl installer | `curl -fsSL https://raw.githubusercontent.com/mathvll/teiachat/main/install.sh \| sh` | macOS, Linux | re-run the command |
| PowerShell installer | `irm https://raw.githubusercontent.com/mathvll/teiachat/main/install.ps1 \| iex` | Windows 10/11 | re-run the command |
| Homebrew tap | `brew install mathvll/tap/teiachat` | macOS, Linux | `brew upgrade` |
| Scoop bucket | `scoop bucket add teiachat https://github.com/mathvll/scoop-bucket` then `scoop install teiachat` | Windows | `scoop update` |
| winget (later) | `winget install teiachat` | Windows | `winget upgrade` |
| npm / bunx (optional) | `bunx teiachat` | anywhere with Bun | automatic |

## How each channel works

**GitHub Releases** — the source of truth. A release for tag `vX.Y.Z` holds:
`teiachat-macos-arm64.tar.gz`, `teiachat-macos-x64.tar.gz`, `teiachat-linux-x64.tar.gz`, `teiachat-linux-arm64.tar.gz`,
`teiachat-windows-x64.zip`, `SHA256SUMS`, plus the filled `teiachat.rb` / `teiachat.json` and both installers.
Every other channel downloads from here.

**curl installer (`install.sh`)** — POSIX `sh`. Detects OS/arch (including Apple Silicon under Rosetta), downloads
the matching archive from `releases/latest/download/…` (or `TEIACHAT_VERSION`), verifies it against `SHA256SUMS`,
installs to `~/.local/bin` (or `TEIACHAT_INSTALL_DIR`), and on macOS clears the quarantine flag and ad-hoc signs the
binary so Gatekeeper doesn't block it. `--uninstall` removes it. `TEIACHAT_BASE_URL` points it at any mirror
(used in tests).

**PowerShell installer (`install.ps1`)** — same flow for Windows: verifies SHA256, installs to
`%LOCALAPPDATA%\teiachat\bin`, adds that folder to the user `PATH`, unblocks the file. `-Uninstall` removes it.

**Homebrew** — Homebrew only installs from *taps* (git repos of formulas) unless a formula is accepted into
homebrew-core (needs a notable, stable project). So we publish our own tap: a repo named
`mathvll/homebrew-tap` with `Formula/teiachat.rb`. `brew install mathvll/tap/teiachat` finds it by that naming
convention. The formula points at the release archives and pins their sha256.
`scripts/packaging.ts` fills version + hashes into `releases/vX.Y.Z/packaging/teiachat.rb`; the release workflow
commits it to the tap when the `HOMEBREW_TAP_TOKEN` secret exists.

**Scoop** — Windows' equivalent of a tap is a *bucket* (a git repo of JSON manifests). Create
`mathvll/scoop-bucket` and put `teiachat.json` (filled by `scripts/packaging.ts`) at its root. The manifest has
`checkver`/`autoupdate`, so Scoop's tooling can bump it automatically from new GitHub releases.

**winget (later)** — Microsoft's catalog. Submissions are PRs to `microsoft/winget-pkgs` (tools like `wingetcreate`
generate them from a release URL). Worth doing once the project is public and stable; a review takes days.

**npm / bunx (optional)** — publishing the package (`"private": true` would have to go) gives `bunx teiachat`.
It requires Bun on the user's machine, so the binary channels above are the primary path.

## Once the owner is decided

```bash
bun scripts/set-owner.ts <github-user-or-org> --name "Display Name"   # fills the owner placeholder, LICENSE, package.json, changelog links
git diff                                                               # review
```

Then follow [PUBLISHING.md](PUBLISHING.md) (security contact, remove `.publish-lock`, create the repo, push).
For Homebrew/Scoop also create the two small repos:

1. `mathvll/homebrew-tap` (public, empty `Formula/` folder is fine).
2. `mathvll/scoop-bucket` (public).
3. A fine-grained GitHub token with *Contents: read & write* on the tap repo → save it as the secret
   `HOMEBREW_TAP_TOKEN` in the teiachat repo (Settings → Secrets and variables → Actions).

## Cutting a release

```bash
bun teia release --bump minor mac       # bumps package.json + src/version.ts, quick local build to smoke-test
git commit -am "release v0.5.0"         # also move CHANGELOG [Unreleased] → [0.5.0]
git tag v0.5.0
git push origin main --tags             # the tag triggers .github/workflows/release.yml
```

Between releases `main` carries the next version with a `-dev` suffix (e.g. `0.6.0-dev`), so a local build is never
mistaken for a published one. `--bump` finishes it: `0.6.0-dev --bump minor` → `0.6.0` (and `--bump patch` →
`0.6.0` too). After tagging, set the next `-dev` version in `package.json` and `src/version.ts`.

The workflow refuses to run while `.publish-lock` exists or the owner placeholder is still present. It checks that
the tag matches `package.json`, runs typecheck + tests, builds all five targets, generates `SHA256SUMS`, the brew
formula and the scoop manifest, creates the GitHub Release with everything attached, and updates the tap.

For Scoop, copy `teiachat.json` from the release into the bucket repo (or let `autoupdate` handle it).

### Test versions (release candidates)

A tag with a suffix (`v0.6.0-rc.1`, with the same version in `package.json` and `src/version.ts`) publishes a
GitHub **pre-release**: the installers, Homebrew and "latest" ignore it. Install it by asking for the version:
`TEIACHAT_VERSION=0.6.0-rc.1` (see the README).

## Local builds

```bash
bun teia release                  # all targets → releases/vX.Y.Z/ (+ SHA256SUMS, host binary smoke-tested)
bun teia release mac windows      # subset
bun scripts/packaging.ts          # fill brew/scoop files from SHA256SUMS → releases/vX.Y.Z/packaging/
```

Test the installer against your local build:

```bash
(cd releases/v0.4.0 && python3 -m http.server 8000) &
TEIACHAT_BASE_URL=http://127.0.0.1:8000 TEIACHAT_INSTALL_DIR=/tmp/teia-bin sh install.sh
```

## Signing (future)

The macOS binaries are ad-hoc signed by the installer, which is enough for `curl | sh` and Homebrew. A
double-clickable download without warnings needs an Apple Developer ID certificate + notarization; Windows
SmartScreen warnings go away with an Authenticode certificate. Both cost money and can come later.
