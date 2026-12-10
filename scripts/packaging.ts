#!/usr/bin/env bun
// Fills version + sha256 from releases/v<ver>/SHA256SUMS into the Homebrew formula and the Scoop manifest.
// Output: releases/v<ver>/packaging/teiachat.rb and teiachat.json
// Usage: bun scripts/packaging.ts [version] [--strict]     (--strict: fail if any checksum is missing — used in CI)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const args = Bun.argv.slice(2);
const strict = args.includes("--strict");
const version = (args.find((a) => !a.startsWith("-")) ?? JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version).replace(/^v/, "");
const dir = join(root, "releases", `v${version}`);
const sumsPath = join(dir, "SHA256SUMS");
if (!existsSync(sumsPath)) {
  console.error(`✗ ${sumsPath} não existe — rode antes: bun teia release`);
  process.exit(1);
}

export function parseSums(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const m = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (m) out[m[2]!] = m[1]!.toLowerCase();
  }
  return out;
}

const sums = parseSums(readFileSync(sumsPath, "utf8"));
const KEYS: Record<string, string> = {
  __SHA256_MACOS_ARM64__: "teiachat-macos-arm64.tar.gz",
  __SHA256_MACOS_X64__: "teiachat-macos-x64.tar.gz",
  __SHA256_LINUX_ARM64__: "teiachat-linux-arm64.tar.gz",
  __SHA256_LINUX_X64__: "teiachat-linux-x64.tar.gz",
  __SHA256_WINDOWS_X64__: "teiachat-windows-x64.zip",
};

const missing: string[] = [];
const fill = (tpl: string) => {
  let s = tpl.replaceAll("__VERSION__", version);
  for (const [key, asset] of Object.entries(KEYS)) {
    if (!s.includes(key)) continue;
    const h = sums[asset];
    if (h) s = s.replaceAll(key, h);
    else missing.push(asset);
  }
  return s;
};

const outDir = join(dir, "packaging");
mkdirSync(outDir, { recursive: true });
const files = [
  ["packaging/homebrew/teiachat.rb", "teiachat.rb"],
  ["packaging/scoop/teiachat.json", "teiachat.json"],
] as const;
for (const [src, name] of files) writeFileSync(join(outDir, name), fill(readFileSync(join(root, src), "utf8")));

const uniqMissing = [...new Set(missing)];
for (const [, name] of files) console.log(`✓ ${join(outDir, name).replace(root + "/", "")}`);
if (uniqMissing.length) console.log(`! sem checksum (alvo não compilado): ${uniqMissing.join(", ")}`);
if (readFileSync(join(outDir, "teiachat.rb"), "utf8").includes("__OWN" + "ER__")) console.log("! dono ainda é __OWN" + "ER__ — rode scripts/set-owner.ts antes de publicar");
if (strict && uniqMissing.length) process.exit(1);
