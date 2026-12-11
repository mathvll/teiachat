// teia anfitriao — who hosts this teiachat. Works with the server stopped or running (from another terminal):
// it writes to the database, and a running server picks the change up within a second.
import { existsSync } from "node:fs";
import { channelKey, openDb } from "../../db";
import { subjectOf } from "../../roles";
import { tailscaleStatus } from "../../tailscale";
import { dbPath, loadConfig } from "../config";
import { type Flags, opt, pc, printJson, sym } from "../ui";
import { CLI } from "../../runtime";

export type HostInfo = {
  /** Set by hand (`anfitriao set`, `start --anfitriao`, setup); wins over the automatic one. */
  manual: string | null;
  /** This machine's Tailscale login, used when nothing was set by hand. */
  auto: string | null;
  /** Who it is right now: a user who already joined, or null (nobody, or they haven't joined yet). */
  user: { id: string; name: string } | null;
};

const describe = (subject: string) => (subject.startsWith("login:") ? subject.slice(6) : subject);

export function readHost(file: string, autoLogin: string | null): HostInfo {
  const db = openDb(file);
  try {
    const manual = db.roleSubjects("anfitriao")[0]?.subject ?? null;
    const subject = manual ?? (autoLogin ? `login:${autoLogin.toLowerCase()}` : null);
    const id = subject ? db.subjectUser(subject) : null;
    const u = id ? db.user(id) : null;
    return { manual, auto: autoLogin, user: u ? { id: u.id, name: u.name } : null };
  } finally {
    db.close();
  }
}

/** Accepts a Tailscale login, "user:<id>", or the name of someone who already joined. */
export function setHost(file: string, who: string): { subject: string; name: string | null } | { error: string } {
  const db = openDb(file);
  try {
    let subject = subjectOf(who);
    if (!subject) {
      const key = channelKey(who);
      const found = db.users().filter((u) => channelKey(u.name) === key);
      if (!found.length) return { error: `ninguém chamado “${who}”. Use o login da Tailscale (ex.: voce@gmail.com) ou o nome de quem já entrou.` };
      if (found.length > 1) return { error: `há ${found.length} pessoas chamadas “${who}”: ${found.map((u) => `user:${u.id}`).join(", ")}. Use um desses.` };
      subject = `user:${found[0]!.id}`;
    }
    if (subject.startsWith("user:") && !db.user(subject.slice(5))) return { error: `usuário ${subject.slice(5)} não existe` };
    db.setOnlyRole("anfitriao", subject);
    const id = db.subjectUser(subject);
    return { subject, name: id ? db.user(id)?.name ?? null : null };
  } finally {
    db.close();
  }
}

export function clearHost(file: string) {
  const db = openDb(file);
  try {
    db.clearRole("anfitriao");
  } finally {
    db.close();
  }
}

async function running(port: number): Promise<boolean> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(800) });
    return !!((await r.json()) as any).ok;
  } catch {
    return false;
  }
}

export async function anfitriao(f: Flags): Promise<number> {
  const cfg = loadConfig();
  const file = opt(f.raw, "db") ?? dbPath(cfg);
  const [cmd = "list", ...rest] = f.rest;
  const live = await running(cfg.port);
  const applied = live ? "o servidor em execução já aplica em ~1 s" : "vale quando o servidor subir";

  if (cmd === "set") {
    const who = rest.join(" ").trim();
    if (!who) {
      console.error(`  ${sym.fail} uso: ${CLI} anfitriao set <login da Tailscale | nome | user:id>`);
      return 2;
    }
    const r = setHost(file, who);
    if ("error" in r) {
      if (f.json) printJson({ ok: false, error: r.error });
      else console.error(`  ${sym.fail} ${r.error}`);
      return 1;
    }
    if (f.json) printJson({ ok: true, subject: r.subject, name: r.name, live });
    else {
      const pend = r.name ? "" : pc.dim(" (ainda não entrou no chat; vira Anfitrião quando entrar)");
      console.log(`  ${sym.ok} Anfitrião: ${pc.bold(r.name ?? describe(r.subject))}${r.name ? pc.dim(` · ${describe(r.subject)}`) : ""}${pend}`);
      console.log(pc.dim(`    ${applied}`));
    }
    return 0;
  }

  if (cmd === "remove" || cmd === "auto") {
    clearHost(file);
    if (f.json) printJson({ ok: true, live });
    else console.log(`  ${sym.ok} escolha manual removida: o Anfitrião volta a ser o login da Tailscale desta máquina\n${pc.dim(`    ${applied}`)}`);
    return 0;
  }

  if (cmd !== "list") {
    console.error(`  ${sym.fail} subcomando desconhecido: ${cmd} (use list, set ou remove)`);
    return 2;
  }

  if (!existsSync(file)) {
    console.log(pc.dim(`  banco ainda não existe (${file}); rode ${CLI} start uma vez`));
    return 0;
  }
  const ts = await tailscaleStatus();
  const h = readHost(file, ts.login);
  if (f.json) {
    printJson({ ...h, live });
    return 0;
  }
  const who = h.user ? `${pc.bold(h.user.name)}` : pc.yellow("ninguém ainda");
  const how = h.manual
    ? `definido manualmente (${describe(h.manual)})`
    : h.auto ? `automático: login da Tailscale desta máquina (${h.auto})` : "sem escolha manual e sem Tailscale nesta máquina";
  console.log(`\n  ${pc.bold("🕸  Anfitrião")}  ${who}\n  ${pc.dim(how)}`);
  if (!h.user && (h.manual || h.auto)) console.log(pc.dim("  vira Anfitrião quando essa pessoa entrar no chat"));
  if (!h.manual && !h.auto) console.log(pc.dim(`  defina com: ${CLI} anfitriao set <login>`));
  console.log("");
  return 0;
}
