# Publishing — BLOCKED

> **Status: do not publish.** No `git push` to a remote, no GitHub repository, no npm publish, no release
> binaries, until the decision below is made and this file says so.

## Open decision (blocker)

**Who owns teiachat?**

- [ ] **Option A:** Matheus's personal GitHub account
- [ ] **Option B:** the **example-org** organization

Everything that names the owner waits on this: the copyright line in `LICENSE`, `author` and `repository` in
`package.json`, the GitHub URL in the README and changelog links, `SECURITY.md` contacts and the CI badges.

## Guards in place

| Guard | Where |
|---|---|
| `"private": true` blocks `npm publish` | `package.json` |
| `pre-push` hook refuses every push while `.publish-lock` exists | `.githooks/pre-push` (enabled by `bun install`) |
| Copyright holder is a placeholder | `LICENSE` |
| Rule for AI agents and contributors | `AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md` |

## Checklist after the decision

1. Run `bun scripts/set-owner.ts <github-user-or-org> --name "Display Name"`. It fills the owner in `LICENSE`,
   `package.json` (author, repository, homepage, bugs), the installers, Homebrew/Scoop packaging, workflows and
   the changelog links. Review it with `git diff`.
2. Rewrite local commit authorship if needed:
   `git rebase -r --root --exec 'git commit --amend --no-edit --reset-author'`
3. Point the changelog link references (bottom of `CHANGELOG.md`) at the real repository.
4. Fill in the private security contact in `SECURITY.md`.
5. Delete `.publish-lock`, mark the decision above and change the status at the top of this file.
6. Create the GitHub repository, `git remote add origin …`, `git push -u origin main --tags`.
7. Cut the first release: `git tag v<version> && git push origin v<version>`. The release workflow builds and
   attaches every binary. See [DISTRIBUTING.md](DISTRIBUTING.md) for curl, Homebrew and Scoop.
