// teia db — backup (online, consistent), restore (safe), stats, list.
import * as p from "@clack/prompts";
import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { dbPath, loadConfig } from "../config";
import { type Flags, interactive, opt, pc, printJson, sym, table } from "../ui";
import { CLI } from "../../runtime";
import { SCHEMA_VERSION } from "../../db";

/** The schema this build writes (src/db.ts). */
export const EXPECTED_SCHEMA = SCHEMA_VERSION;

/** Backups live next to the database: <db dir>/backups (data/backups by default). */
export const backupsDir = () => join(dirname(dbPath()), "backups");
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
const kb = (n: number) => (n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** Consistent online copy via `VACUUM INTO` — safe while the server is writing (WAL). Returns the new path. */
export function backup(src: string, out?: string): string {
  if (!existsSync(src)) throw new Error(`banco não encontrado: ${src}`);
  const target = resolve(out ?? join(backupsDir(), `teiachat-${stamp()}.db`));
  if (existsSync(target)) throw new Error(`já existe: ${target}`);
  mkdirSync(dirname(target), { recursive: true });
  const db = new Database(src, { readonly: true });
  try {
    db.exec("PRAGMA busy_timeout = 3000");
    db.query("VACUUM INTO ?").run(target);
  } finally {
    db.close();
  }
  return target;
}

/** Throws unless `file` looks like a teiachat database. */
export function validate(file: string) {
  if (!existsSync(file)) throw new Error(`arquivo não encontrado: ${file}`);
  let db: Database | null = null;
  try {
    db = new Database(file, { readonly: true });
    const tables = new Set(db.query<{ name: string }, []>(`SELECT name FROM sqlite_master WHERE type='table'`).all().map((r) => r.name));
    for (const t of ["users", "messages"]) if (!tables.has(t)) throw new Error(`não é um banco do teiachat (falta a tabela ${t})`);
    const ok = (db.query("PRAGMA integrity_check").get() as any)?.integrity_check;
    if (ok !== "ok") throw new Error(`banco corrompido: ${ok}`);
  } catch (e: any) {
    if (/file is not a database|not a database/i.test(String(e?.message))) throw new Error("não é um arquivo SQLite");
    throw e;
  } finally {
    db?.close();
  }
}

export type Stats = {
  path: string;
  sizeBytes: number;
  schema: number;
  users: number;
  devices: number | null;
  messages: number;
  deleted: number;
  oldest: string | null;
  newest: string | null;
};

export function stats(file: string): Stats {
  if (!existsSync(file)) throw new Error(`banco não encontrado: ${file}`);
  const db = new Database(file, { readonly: true });
  try {
    const n = (sql: string) => Number((db.query(sql).get() as any)?.n ?? 0);
    const hasDevices = !!db.query(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='devices'`).get();
    const range = db.query(`SELECT min(created_at) AS a, max(created_at) AS b FROM messages`).get() as any;
    const size = ["", "-wal"].reduce((s, ext) => s + (existsSync(file + ext) ? statSync(file + ext).size : 0), 0);
    return {
      path: file,
      sizeBytes: size,
      schema: Number((db.query("PRAGMA user_version").get() as any).user_version),
      users: n(`SELECT count(*) AS n FROM users`),
      devices: hasDevices ? n(`SELECT count(*) AS n FROM devices`) : null,
      messages: n(`SELECT count(*) AS n FROM messages`),
      deleted: n(`SELECT count(*) AS n FROM messages WHERE deleted_at IS NOT NULL`),
      oldest: range?.a ? new Date(range.a).toISOString() : null,
      newest: range?.b ? new Date(range.b).toISOString() : null,
    };
  } finally {
    db.close();
  }
}

export function listBackups(dir = backupsDir()) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".db"))
    .map((f) => {
      const s = statSync(join(dir, f));
      return { file: join(dir, f), name: f, sizeBytes: s.size, modified: s.mtime.toISOString() };
    })
    .sort((a, b) => b.modified.localeCompare(a.modified));
}

/** True if a teiachat server answers on this port. */
export async function serverUp(port: number): Promise<boolean> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(800) });
    return r.ok && !!((await r.json()) as any)?.version;
  } catch {
    return false;
  }
}

/** Replaces the live DB with `file` after validating it and taking a safety backup. Returns the safety backup path. */
export function restoreFile(file: string, target: string): string | null {
  validate(file);
  const safety = existsSync(target) ? backup(target, join(backupsDir(), `pre-restore-${stamp()}.db`)) : null;
  mkdirSync(dirname(target), { recursive: true });
  for (const ext of ["-wal", "-shm"]) rmSync(target + ext, { force: true });
  copyFileSync(file, target);
  return safety;
}

const HELP = `
  ${pc.cyan(`${CLI} db`)} ${pc.dim("<subcomando>")}

    backup [--out arquivo]       cópia consistente (funciona com o servidor rodando)
    restore <arquivo> [--force]  substitui o banco (faz backup de segurança antes)
    stats                        números do banco
    list                         backups em data/backups/

  ${pc.dim("todas aceitam --json · banco: config/TEIA_DB (" + loadConfig().db + ")")}
`;

export async function dbCmd(f: Flags): Promise<number> {
  const [sub, ...args] = f.rest;
  const file = dbPath();
  const fail = (e: any) => {
    if (f.json) printJson({ ok: false, error: String(e?.message ?? e) });
    else console.error(`  ${sym.fail} ${e?.message ?? e}`);
    return 1;
  };

  try {
    switch (sub) {
      case "backup": {
        const out = backup(file, opt(f.raw, "out"));
        const size = statSync(out).size;
        if (f.json) printJson({ ok: true, file: out, sizeBytes: size });
        else console.log(`  ${sym.ok} backup criado ${pc.dim(out)} ${pc.dim(`(${kb(size)})`)}`);
        return 0;
      }

      case "restore": {
        const src = args.find((a) => !a.startsWith("-") && a !== opt(f.raw, "out"));
        if (!src) throw new Error(`informe o arquivo: ${CLI} db restore <arquivo>`);
        const from = resolve(src);
        validate(from);
        const force = f.raw.includes("--force");
        const { port } = loadConfig();
        if (!force && (await serverUp(port))) {
          throw new Error(`o servidor está rodando na porta ${port} — pare-o antes (ou use --force)`);
        }
        if (interactive(f)) {
          const s = stats(from);
          const ok = await p.confirm({
            message: `Substituir ${basename(file)} por ${basename(from)} (${s.messages} mensagens, ${s.users} usuários)? Um backup de segurança será feito.`,
            initialValue: false,
          });
          if (p.isCancel(ok) || !ok) { console.log(`  ${sym.skip} cancelado`); return 1; }
        } else if (!f.yes && !f.json) {
          throw new Error("confirme com --yes (sem terminal interativo)");
        }
        const safety = restoreFile(from, file);
        if (f.json) printJson({ ok: true, restored: from, target: file, safetyBackup: safety });
        else {
          console.log(`  ${sym.ok} restaurado ${pc.dim(from)} → ${pc.dim(file)}`);
          if (safety) console.log(`  ${pc.dim("backup de segurança:")} ${pc.dim(safety)}`);
        }
        return 0;
      }

      case "stats": {
        const s = stats(file);
        if (f.json) { printJson({ ok: true, ...s }); return 0; }
        const d = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "—");
        console.log(`\n  ${pc.bold("🕸  banco")} ${pc.dim(s.path)}\n`);
        table([
          [pc.dim("tamanho"), kb(s.sizeBytes)],
          [pc.dim("schema"), `v${s.schema}${s.schema === EXPECTED_SCHEMA ? "" : pc.yellow(` (esperado v${EXPECTED_SCHEMA} — migra ao iniciar)`)}`],
          [pc.dim("usuários"), String(s.users)],
          [pc.dim("dispositivos"), s.devices == null ? "—" : String(s.devices)],
          [pc.dim("mensagens"), `${s.messages}${s.deleted ? pc.dim(` (${s.deleted} apagadas)`) : ""}`],
          [pc.dim("primeira"), d(s.oldest)],
          [pc.dim("última"), d(s.newest)],
        ]);
        console.log("");
        return 0;
      }

      case "list": {
        const list = listBackups();
        if (f.json) { printJson({ ok: true, dir: backupsDir(), backups: list }); return 0; }
        if (!list.length) { console.log(`  ${sym.skip} nenhum backup em ${pc.dim(backupsDir())}`); return 0; }
        console.log("");
        table(list.map((b) => [b.name, pc.dim(kb(b.sizeBytes)), pc.dim(new Date(b.modified).toLocaleString())]));
        console.log(pc.dim(`\n  ${list.length} backup(s) em ${backupsDir()}\n`));
        return 0;
      }

      default:
        console.log(HELP);
        return sub ? 2 : 0;
    }
  } catch (e) {
    return fail(e);
  }
}
