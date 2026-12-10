#!/usr/bin/env bun
// Builds single-file binaries for every platform into releases/v<version>/ (+ zips and SHA256SUMS).
// Usage: bun scripts/release.ts [mac|mac-intel|windows|linux|linux-arm ...]   (default: all)
// Local only — publishing is blocked until the owner is decided (PUBLISHING.md).
import { mkdirSync, rmSync, existsSync } from "node:fs";
import pkg from "../package.json";

const TARGETS: Record<string, { target: string; file: string }> = {
  mac: { target: "bun-darwin-arm64", file: "teiachat-macos-arm64" },
  "mac-intel": { target: "bun-darwin-x64", file: "teiachat-macos-x64" },
  windows: { target: "bun-windows-x64", file: "teiachat-windows-x64.exe" },
  linux: { target: "bun-linux-x64", file: "teiachat-linux-x64" },
  "linux-arm": { target: "bun-linux-arm64", file: "teiachat-linux-arm64" },
};

const wanted = Bun.argv.slice(2).length ? Bun.argv.slice(2) : Object.keys(TARGETS);
const dir = `releases/v${pkg.version}`;
if (existsSync(dir)) rmSync(dir, { recursive: true });
mkdirSync(dir, { recursive: true });

const hasZip = !!Bun.which("zip");
const sums: string[] = [];

for (const name of wanted) {
  const t = TARGETS[name];
  if (!t) { console.error(`alvo desconhecido: ${name} (use: ${Object.keys(TARGETS).join(", ")})`); process.exit(1); }
  const out = `${dir}/${t.file}`;
  const p = Bun.spawnSync(["bun", "build", "src/server.ts", "--compile", "--minify", "--bytecode", `--target=${t.target}`, "--outfile", out], { stdout: "ignore", stderr: "pipe" });
  if (p.exitCode !== 0) { console.error(`✗ ${name}\n${p.stderr}`); process.exit(1); }

  let artifact = out;
  if (hasZip) {
    // zip keeps the executable bit; the binary is named plain "teiachat(.exe)" inside
    const inner = t.file.endsWith(".exe") ? "teiachat.exe" : "teiachat";
    const tmp = `${dir}/.${name}`;
    mkdirSync(tmp);
    Bun.spawnSync(["mv", out, `${tmp}/${inner}`]);
    artifact = `${dir}/${t.file.replace(/\.exe$/, "")}.zip`;
    Bun.spawnSync(["zip", "-qj9", artifact, `${tmp}/${inner}`]);
    rmSync(tmp, { recursive: true });
  }
  const hash = new Bun.CryptoHasher("sha256").update(await Bun.file(artifact).arrayBuffer()).digest("hex");
  sums.push(`${hash}  ${artifact.split("/").pop()}`);
  console.log(`✓ ${name.padEnd(10)} ${artifact}  (${(Bun.file(artifact).size / 1e6).toFixed(1)} MB)`);
}

await Bun.write(`${dir}/SHA256SUMS`, sums.join("\n") + "\n");
console.log(`\n${dir}/SHA256SUMS`);
