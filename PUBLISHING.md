# Publishing

> **Status: unblocked.** The owner was decided on 2026-12-10: **mathvll** (Matheus's personal GitHub account).
> `.publish-lock` was removed and `scripts/set-owner.ts mathvll` applied.

## First publication (one time)

1. Create the empty public repository **github.com/mathvll/teiachat**: no README, no license, no .gitignore.
2. Push: `git remote add origin https://github.com/mathvll/teiachat.git && git push -u origin main --tags`
3. Homebrew: create **github.com/mathvll/homebrew-tap**, an empty public repo. Then add a fine-grained token
   with write access to that repo as the secret `HOMEBREW_TAP_TOKEN` in the teiachat repo.
4. Optional, Scoop: create **github.com/mathvll/scoop-bucket** and copy `teiachat.json` from the release.
5. Release: `git tag v0.4.0 && git push origin v0.4.0`. The workflow builds every binary, creates the GitHub
   Release and updates the tap.

See [DISTRIBUTING.md](DISTRIBUTING.md) for how each channel works and how to cut later releases.

## Guards that remain

- `"private": true` in package.json keeps npm publishing off. It's only needed for the optional `bunx` channel.
- The `pre-push` hook re-blocks pushes if `.publish-lock` is ever re-created, for example to freeze a release.
