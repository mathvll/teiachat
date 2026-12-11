// teia release — builds single-file binaries for every platform into releases/v<version>/,
// packs them (tar.gz for macOS/Linux, zip for Windows), writes SHA256SUMS and smoke-tests the host binary.
// Local only: publishing is blocked until the owner is decided (PUBLISHING.md).
import { availableParallelism } from "node:os";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { projectRoot } from "../config";
import { type Flags, exec, fmtMs, opt, parallel, pc, printJson, sym } from "../ui";

export type Target = { name: string; bunTarget: string; os: "macos" | "linux" | "windows"; arch: "arm64" | "x64"; asset: string };

export const TARGETS: Target[] = [
  { name: "mac", bunTarget: "bun-darwin-arm64", os: "macos", arch: "arm64", asset: "teiachat-macos-arm64.tar.gz" },
  { name: "mac-intel", bunTarget: "bun-darwin-x64", os: "macos", arch: "x64", asset: "teiachat-macos-x64.tar.gz" },
  { name: "linux", bunTarget: "bun-linux-x64", os: "linux", arch: "x64", asset: "teiachat-linux-x64.tar.gz" },
  { name: "linux-arm", bunTarget: "bun-linux-arm64", os: "linux", arch: "arm64", asset: "teiachat-linux-arm64.tar.gz" },
  { name: "windows", bunTarget: "bun-windows-x64", os: "windows", arch: "x64", asset: "teiachat-windows-x64.zip" },
];

export type Bump = "patch" | "minor" | "major";

/**
 * Next version, SemVer/npm style. From a pre-release (e.g. "0.6.0-dev", what `main` carries between releases)
 * a bump that the pre-release already points at just drops the suffix: 0.6.0-dev --bump minor → 0.6.0.
 */
export function bumpVersion(v: string, kind: Bump): string {
  const m = v.match(/^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/);
  if (!m) throw new Error(`versão inválida: ${v}`);
  let [maj, min, pat] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const pre = !!m[4];
  if (kind === "major") { if (!(pre && min === 0 && pat === 0)) maj++; min = 0; pat = 0; }
  else if (kind === "minor") { if (!(pre && pat === 0)) min++; pat = 0; }
  else if (!pre) pat++;
  return `${maj}.${min}.${pat}`;
}

const VERSION_RE = /export const VERSION = "([^"]+)";/;

export function readVersions(root: string) {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const src = readFileSync(join(root, "src/version.ts"), "utf8").match(VERSION_RE)?.[1];
  return { pkg: String(pkg.version), src: src ?? null };
}

export function writeVersion(root: string, v: string) {
  const pkgPath = join(root, "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  pkg.version = v;
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  const vPath = join(root, "src/version.ts");
  writeFileSync(vPath, readFileSync(vPath, "utf8").replace(VERSION_RE, `export const VERSION = "${v}";`));
}

const hostTarget = () => {
  const os = process.platform === "darwin" ? "macos" : process.platform === "win32" ? "windows" : "linux";
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  return TARGETS.find((t) => t.os === os && t.arch === arch);
};

const sha256 = async (path: string) => new Bun.CryptoHasher("sha256").update(await Bun.file(path).arrayBuffer()).digest("hex");

/** Recomputes SHA256SUMS over every archive in the folder (so partial rebuilds keep the others). */
export async function writeSums(dir: string) {
  const files = readdirSync(dir).filter((f) => /^teiachat-.+\.(tar\.gz|zip)$/.test(f)).sort();
  const lines = await Promise.all(files.map(async (f) => `${await sha256(join(dir, f))}  ${f}`));
  writeFileSync(join(dir, "SHA256SUMS"), lines.join("\n") + "\n");
  return lines;
}

/** Tiny semaphore so we never compile more targets at once than the machine has cores. */
function limiter(n: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T>(fn: () => Promise<T>, waiting: () => void): Promise<T> => {
    if (active >= n) { waiting(); await new Promise<void>((r) => queue.push(r)); }
    active++;
    try { return await fn(); } finally { active--; queue.shift()?.(); }
  };
}

export async function release(f: Flags): Promise<number> {
  const root = projectRoot();
  const bump = opt(f.raw, "bump") as Bump | undefined;
  const clean = f.rest.includes("--clean");
  const names = f.rest.filter((a) => !a.startsWith("-") && a !== bump);

  // ---------- version ----------
  let { pkg, src } = readVersions(root);
  if (pkg !== src) {
    const msg = `versões diferentes: package.json ${pkg} ≠ src/version.ts ${src}`;
    if (f.json) printJson({ ok: false, error: msg }); else console.error(`  ${sym.fail} ${msg}`);
    return 1;
  }
  if (bump) {
    if (!["patch", "minor", "major"].includes(bump)) { console.error(`  ${sym.fail} --bump deve ser patch, minor ou major`); return 2; }
    const next = bumpVersion(pkg, bump);
    writeVersion(root, next);
    if (!f.json) console.log(`  ${sym.ok} versão ${pkg} → ${pc.bold(next)} ${pc.dim("(package.json + src/version.ts)")}`);
    pkg = next;
  }
  const version = pkg;

  // ---------- targets ----------
  const unknown = names.filter((n) => !TARGETS.some((t) => t.name === n));
  if (unknown.length) {
    console.error(`  ${sym.fail} alvo desconhecido: ${unknown.join(", ")} — use: ${TARGETS.map((t) => t.name).join(", ")}`);
    return 2;
  }
  const targets = names.length ? TARGETS.filter((t) => names.includes(t.name)) : TARGETS;
  const dir = join(root, "releases", `v${version}`);
  if (clean && existsSync(dir)) rmSync(dir, { recursive: true });
  mkdirSync(dir, { recursive: true });

  const host = hostTarget();
  const run = limiter(Math.max(1, availableParallelism()));
  const work = join(dir, ".build");
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });

  if (!f.json) console.log(`\n  ${pc.bold("🕸  teiachat release")} ${pc.dim(`v${version} → ${dir.replace(root + "/", "")}/`)}\n`);
  const t0 = performance.now();
  const artifacts: { target: string; file: string; bytes: number; sha256: string; smoke?: string }[] = [];

  const results = await parallel(
    targets.map((t) => ({
      title: t.name,
      run: async (u: (d: string) => void) => {
        const tdir = join(work, t.name);
        mkdirSync(tdir, { recursive: true });
        const exe = join(tdir, t.os === "windows" ? "teiachat.exe" : "teiachat");
        await run(async () => {
          u(`compilando ${t.bunTarget}…`);
          const b = await exec(
            [process.execPath, "build", join(root, "src/main.ts"), "--compile", "--minify", "--bytecode", `--target=${t.bunTarget}`, "--outfile", exe],
            { cwd: root },
          );
          if (b.code !== 0) throw new Error((b.stderr || b.stdout).trim().split("\n").pop() || "bun build falhou");
        }, () => u("na fila…"));

        let smoke: string | undefined;
        if (host && t.name === host.name) {
          u("smoke test…");
          const s = await exec([exe, "--version"]);
          if (s.code !== 0 || s.stdout.trim() !== version) throw new Error(`smoke test: esperado ${version}, veio "${(s.stdout || s.stderr).trim()}"`);
          smoke = `--version ok`;
        }

        u("empacotando…");
        const out = join(dir, t.asset);
        rmSync(out, { force: true });
        const p = t.asset.endsWith(".zip")
          ? Bun.which("zip")
            ? await exec(["zip", "-qj9", out, exe])
            : await exec(["tar", "-a", "-cf", out, "-C", tdir, "teiachat.exe"]) // bsdtar (macOS/Windows) writes zip by extension
          : await exec(["tar", "-czf", out, "-C", tdir, "teiachat"]);
        if (p.code !== 0) throw new Error(p.stderr.trim() || "falha ao empacotar");

        const bytes = Bun.file(out).size;
        artifacts.push({ target: t.name, file: t.asset, bytes, sha256: await sha256(out), smoke });
        return `${t.asset} · ${(bytes / 1e6).toFixed(1)} MB${smoke ? " · " + smoke : ""}`;
      },
    })),
    { quiet: f.json },
  );

  rmSync(work, { recursive: true, force: true });
  const sums = await writeSums(dir);
  const failed = results.filter((r) => r.status === "fail");

  if (f.json) {
    printJson({ ok: !failed.length, version, dir, ms: Math.round(performance.now() - t0), artifacts, failed, sums: join(dir, "SHA256SUMS") });
    return failed.length ? 1 : 0;
  }
  console.log(`\n  ${failed.length ? sym.fail : sym.ok} ${failed.length ? `${failed.length} alvo(s) falharam` : `${artifacts.length} binário(s) prontos`} ${pc.dim(`em ${fmtMs(performance.now() - t0)}`)}`);
  console.log(pc.dim(`  ${sums.length} entrada(s) em SHA256SUMS · próximo: bun scripts/packaging.ts (fórmula brew + manifest scoop)\n`));
  return failed.length ? 1 : 0;
}
