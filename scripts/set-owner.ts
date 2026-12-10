#!/usr/bin/env bun
// Fills in the repository owner once it's decided (a personal account or an organization).
//   bun scripts/set-owner.ts <github-user-or-org> [--name "Display Name"] [--root <dir>]
// Replaces the owner placeholder everywhere (installers, packaging, workflows, docs), the LICENSE copyright line,
// CHANGELOG link references and package.json metadata. It does NOT remove .publish-lock: that stays a manual,
// deliberate step (see PUBLISHING.md).
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const PLACEHOLDER = "__OWN" + "ER__"; // split so this file never rewrites itself
const SKIP_DIRS = new Set([".git", "node_modules", "releases", "dist", "data"]);
const SKIP_FILES = new Set(["bun.lock", "scripts/set-owner.ts", "test/set-owner.test.ts"]);
const TEXT = /\.(md|ts|js|json|sh|ps1|rb|ya?ml|txt|css|html)$|^(LICENSE|CLAUDE\.md|AGENTS\.md)$/;

export type SetOwnerResult = { owner: string; name: string; changed: string[] };

function walk(dir: string, root: string, out: string[] = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    const rel = relative(root, p);
    if (statSync(p).isDirectory()) { if (!SKIP_DIRS.has(e)) walk(p, root, out); }
    else if (!SKIP_FILES.has(rel) && TEXT.test(e)) out.push(p);
  }
  return out;
}

export function setOwner(rootDir: string, owner: string, name = owner): SetOwnerResult {
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner)) throw new Error(`nome de usuário/org do GitHub inválido: ${owner}`);
  const root = resolve(rootDir);
  const changed = new Set<string>();
  const repo = `https://github.com/${owner}/teiachat`;

  for (const file of walk(root, root)) {
    const before = readFileSync(file, "utf8");
    let after = before.replaceAll(PLACEHOLDER, owner);
    const rel = relative(root, file);

    if (rel === "LICENSE") after = after.replace(/^Copyright \(c\) (\d{4}) \[OWNER TO BE DECIDED[^\]]*\]/m, `Copyright (c) $1 ${name}`);

    if (rel === "CHANGELOG.md") {
      // [Unreleased]: # → compare link; [x.y.z]: # → release tag link
      const versions = [...after.matchAll(/^\[(\d+\.\d+\.\d+)\]: /gm)].map((m) => m[1]!);
      after = after.replace(/^\[Unreleased\]: #\s*$/m, `[Unreleased]: ${repo}/compare/v${versions[0] ?? "0.0.0"}...HEAD`);
      after = after.replace(/^\[(\d+\.\d+\.\d+)\]: #\s*$/gm, (_, v) => `[${v}]: ${repo}/releases/tag/v${v}`);
    }

    if (rel === "package.json") {
      const pkg = JSON.parse(after);
      pkg.author = name;
      pkg.repository = { type: "git", url: `git+${repo}.git` };
      pkg.homepage = `${repo}#readme`;
      pkg.bugs = { url: `${repo}/issues` };
      after = JSON.stringify(pkg, null, 2) + "\n";
    }

    if (after !== before) { writeFileSync(file, after); changed.add(rel); }
  }
  return { owner, name, changed: [...changed].sort() };
}

if (import.meta.main) {
  const args = Bun.argv.slice(2);
  const val = (k: string) => { const i = args.indexOf(k); return i > -1 ? args[i + 1] : undefined; };
  const owner = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--name" && args[i - 1] !== "--root");
  if (!owner) { console.error('uso: bun scripts/set-owner.ts <github-user-ou-org> [--name "Nome"]'); process.exit(2); }
  const root = val("--root") ?? resolve(import.meta.dir, "..");
  const r = setOwner(root, owner, val("--name") ?? owner);
  console.log(`✓ dono definido: ${r.owner} (${r.name}) — ${r.changed.length} arquivo(s):`);
  for (const f of r.changed) console.log(`  · ${f}`);
  console.log(`\nFalta (manual, ver PUBLISHING.md):
  1. revisar o diff:            git diff
  2. contato em SECURITY.md
  3. remover a trava:           git rm .publish-lock   (só quando quiser publicar)
  4. criar o repo e enviar:     git remote add origin https://github.com/${r.owner}/teiachat.git && git push -u origin main --tags
  5. tap do Homebrew:           criar ${r.owner}/homebrew-tap + secret HOMEBREW_TAP_TOKEN no repo teiachat`);
  if (existsSync(join(root, ".publish-lock"))) console.log("\n(.publish-lock continua presente — push e workflow de release seguem bloqueados)");
}
