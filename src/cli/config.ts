// Per-machine settings (data/config.json, git-ignored) and project paths.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { IS_COMPILED } from "../runtime";

/** Repo root when running from source; current directory when running the compiled binary. */
export function projectRoot(): string {
  if (IS_COMPILED) return process.cwd(); // import.meta.dir would point at the build machine's checkout
  const fromSource = resolve(import.meta.dir, "../..");
  return existsSync(join(fromSource, "package.json")) ? fromSource : process.cwd();
}

export type Config = {
  host: "all" | "tailnet" | "local" | string;
  port: number;
  db: string;
};

const DEFAULTS: Config = { host: "all", port: 7777, db: "data/teiachat.db" };

export const configPath = () => join(projectRoot(), "data", "config.json");

export function loadConfig(): Config {
  let file: Partial<Config> = {};
  try { file = JSON.parse(readFileSync(configPath(), "utf8")); } catch {}
  return {
    host: (Bun.env.TEIA_HOST as Config["host"]) ?? file.host ?? DEFAULTS.host,
    port: Number(Bun.env.TEIA_PORT ?? file.port ?? DEFAULTS.port),
    db: Bun.env.TEIA_DB ?? file.db ?? DEFAULTS.db,
  };
}

export function saveConfig(patch: Partial<Config>) {
  let file: Partial<Config> = {};
  try { file = JSON.parse(readFileSync(configPath(), "utf8")); } catch {}
  const next = { ...file, ...patch };
  mkdirSync(dirname(configPath()), { recursive: true });
  writeFileSync(configPath(), JSON.stringify(next, null, 2) + "\n");
  return next;
}

/** Absolute DB path (config paths are relative to the project root). */
export const dbPath = (c = loadConfig()) => (c.db.startsWith("/") || c.db === ":memory:" ? c.db : join(projectRoot(), c.db));
