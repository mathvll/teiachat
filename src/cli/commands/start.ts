// teia start — runs the server in this process; live dashboard on a terminal, plain log lines otherwise.
import { statSync } from "node:fs";
import { createServer, type ServerEvent } from "../../server";
import { listAddrs, type Addr } from "../../net";
import { selfDnsName } from "../../tailscale";
import { VERSION } from "../../version";
import { loadConfig, dbPath as configDbPath } from "../config";
import { type Flags, interactive, opt, pc } from "../ui";
import { dashboard, type Endpoint } from "../dashboard";
import { CLI } from "../../runtime";

export type HostResolution = { hostname: string; error?: string };

/** Same rules as the classic `bun src/server.ts --host`: all | tailnet | local | <ip>. */
export function resolveHost(mode: string, addrs: Addr[] = listAddrs()): HostResolution {
  if (mode === "all") return { hostname: "0.0.0.0" };
  if (mode === "local") return { hostname: "127.0.0.1" };
  if (mode === "tailnet") {
    const ts = addrs.find((a) => a.kind === "tailnet");
    if (!ts) return { hostname: "", error: "Tailscale não encontrada nesta máquina (nenhum IP 100.64.0.0/10). Rode `tailscale up` ou use --host all." };
    return { hostname: ts.address };
  }
  return { hostname: mode };
}

/** Reachable URLs for a bind address, best first: MagicDNS, tailnet IP, LAN, local. */
export function endpoints(hostname: string, port: number, addrs: Addr[], dns: string | null): Endpoint[] {
  const shown = hostname === "0.0.0.0" ? addrs : addrs.filter((a) => a.address === hostname);
  const rank = { tailnet: 1, lan: 2, loopback: 3 } as const;
  const list: Endpoint[] = shown
    .slice()
    .sort((a, b) => rank[a.kind] - rank[b.kind])
    .map((a) => ({ kind: a.kind === "loopback" ? "local" : a.kind, url: `http://${a.address}:${port}`, iface: a.iface }));
  if (dns && shown.some((a) => a.kind === "tailnet")) list.unshift({ kind: "magicdns", url: `http://${dns}:${port}`, iface: "MagicDNS" });
  if (!list.length) list.push({ kind: "custom", url: `http://${hostname}:${port}`, iface: "" });
  return list;
}

/** Keeps a Mac awake while this process lives (no-op elsewhere). */
function stayAwake() {
  if (process.platform !== "darwin" || !Bun.which("caffeinate")) return null;
  try {
    return Bun.spawn(["caffeinate", "-is", "-w", String(process.pid)], { stdout: "ignore", stderr: "ignore" });
  } catch {
    return null;
  }
}

const clock = (t: number) => new Date(t).toLocaleTimeString("pt-BR", { hour12: false });
const short = (s: string, n: number) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n - 1) + "…" : one;
};

/** One plain log line per server event (non-interactive mode). */
export function plainLine(e: ServerEvent): string {
  const who = `${e.user.name} · ${e.device.label}`;
  const head = `${clock(e.at)}  ${e.type.padEnd(7)} ${who}`;
  switch (e.type) {
    case "msg": return `${head}  “${short(e.msg.text, 80)}”`;
    case "edit": return `${head}  #${e.msg.id} → “${short(e.msg.text, 60)}”`;
    case "delete": return `${head}  #${e.id}`;
    default: return head;
  }
}

export async function start(f: Flags): Promise<number> {
  const cfg = loadConfig();
  const port = Number(opt(f.raw, "port") ?? cfg.port);
  const hostMode = opt(f.raw, "host") ?? cfg.host;
  const db = opt(f.raw, "db") ?? configDbPath(cfg);
  const addrs = listAddrs();
  const host = resolveHost(hostMode, addrs);
  if (host.error) {
    console.error(`${pc.red("✗")} ${host.error}`);
    return 1;
  }

  const live = interactive(f);
  const listeners = new Set<(e: ServerEvent) => void>();
  let app: ReturnType<typeof createServer>;
  try {
    app = createServer({ port, hostname: host.hostname, dbPath: db, onEvent: (e) => { for (const l of listeners) l(e); } });
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    console.error(`${pc.red("✗")} não consegui subir na porta ${port}: ${/in use|EADDRINUSE/i.test(msg) ? `porta em uso — o teiachat já está rodando? (${CLI} stop para parar · ${CLI} check para ver)` : msg}`);
    return 1;
  }
  const awake = stayAwake();
  const realPort = app.server.port ?? port;
  const dbFile = db;
  const dbSize = () => {
    let n = 0;
    for (const ext of ["", "-wal"]) { try { n += statSync(dbFile + ext).size; } catch {} }
    return n;
  };

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    awake?.kill();
    app.stop();
  };

  // ---------- dashboard ----------
  if (live) {
    const dns = await selfDnsName();
    await dashboard({
      version: VERSION,
      app,
      port: realPort,
      endpoints: endpoints(host.hostname, realPort, addrs, dns),
      subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
      dbSize,
      awake: !!awake,
    });
    stop();
    return 0;
  }

  // ---------- plain / json ----------
  const dns = await selfDnsName();
  const eps = endpoints(host.hostname, realPort, addrs, dns);
  if (f.json) {
    console.log(JSON.stringify({ type: "ready", version: VERSION, port: realPort, db: dbFile, endpoints: eps, at: Date.now() }));
    listeners.add((e) => {
      const base = { type: e.type, at: e.at, user: { id: e.user.id, name: e.user.name }, device: { id: e.device.id, label: e.device.label, os: e.device.os } };
      const extra = e.type === "msg" || e.type === "edit" ? { msg: { id: e.msg.id, text: e.msg.text } } : e.type === "delete" ? { id: e.id } : {};
      console.log(JSON.stringify({ ...base, ...extra }));
    });
  } else {
    console.log(`\n  🕸  teiachat ${VERSION}  ·  db: ${dbFile}${awake ? "  ·  Mac acordado (caffeinate)" : ""}\n`);
    const label = { magicdns: "tailnet", tailnet: "tailnet", lan: "LAN    ", local: "local  ", custom: "       " } as const;
    for (const ep of eps) console.log(`  ${label[ep.kind]}  ${ep.url}   (${ep.iface}${ep.kind === "magicdns" ? " · identidade automática" : ""})`);
    console.log("");
    listeners.add((e) => console.log(plainLine(e)));
  }

  await new Promise<void>((resolve) => {
    const bye = () => resolve();
    process.once("SIGINT", bye);
    process.once("SIGTERM", bye);
  });
  stop();
  return 0;
}
