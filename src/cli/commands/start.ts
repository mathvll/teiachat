// teia start — runs the server in this process; live dashboard on a terminal, plain log lines otherwise.
import { statSync } from "node:fs";
import { createServer, type ServerEvent, type TlsOptions } from "../../server";
import { listAddrs, type Addr } from "../../net";
import { selfDnsName, tailscaleStatus } from "../../tailscale";
import { subjectOf } from "../../roles";
import { httpsMode, httpsUrl, keepRenewed, setupHttps, watchTailscale } from "../../https";
import { VERSION } from "../../version";
import { loadConfig, dbPath as configDbPath } from "../config";
import { type Flags, interactive, opt, pc } from "../ui";
import { dashboard, msgSummary, type Endpoint } from "../dashboard";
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

/** Reachable URLs for a bind address, best first: HTTPS, MagicDNS, tailnet IP, LAN, local. */
export function endpoints(hostname: string, port: number, addrs: Addr[], dns: string | null, https: { domain: string; port: number } | null = null): Endpoint[] {
  const shown = hostname === "0.0.0.0" ? addrs : addrs.filter((a) => a.address === hostname);
  const rank = { tailnet: 1, lan: 2, loopback: 3 } as const;
  const list: Endpoint[] = shown
    .slice()
    .sort((a, b) => rank[a.kind] - rank[b.kind])
    .map((a) => ({ kind: a.kind === "loopback" ? "local" : a.kind, url: `http://${a.address}:${port}`, iface: a.iface }));
  if (dns && shown.some((a) => a.kind === "tailnet")) list.unshift({ kind: "magicdns", url: `http://${dns}:${port}`, iface: "MagicDNS" });
  if (!list.length) list.push({ kind: "custom", url: `http://${hostname}:${port}`, iface: "" });
  if (https) list.unshift({ kind: "https", url: httpsUrl(https.domain, https.port), iface: "certificado da Tailscale" });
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
    case "msg": {
      const s = msgSummary(e.msg, e.channel);
      return `${head}  ${s.where ? s.where + " " : ""}“${short(s.text, 80)}”`;
    }
    case "edit": return `${head}  #${e.msg.id} → “${short(msgSummary(e.msg, e.channel).text, 60)}”`;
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

  const mode = httpsMode(opt(f.raw, "https") ?? cfg.https);
  if (!mode) {
    console.error(`${pc.red("✗")} --https aceita auto, on ou off`);
    return 1;
  }
  const httpsPort = Number(opt(f.raw, "https-port") ?? cfg.httpsPort);
  const hostArg = opt(f.raw, "anfitriao") ?? Bun.env.TEIA_ANFITRIAO;
  const setHost = hostArg ? subjectOf(hostArg) : null;
  if (hostArg && !setHost) {
    console.error(`${pc.red("✗")} --anfitriao espera um login da Tailscale (ex.: voce@gmail.com) ou user:<id>. Para escolher pelo nome: ${CLI} anfitriao set <nome>`);
    return 1;
  }
  const ts = await tailscaleStatus();
  // The very first certificate can take up to a minute (Let's Encrypt); later starts answer from Tailscale's cache.
  const slow = f.json ? null : setTimeout(() => console.log(pc.dim("  obtendo o certificado HTTPS da Tailscale (a primeira vez pode levar até 1 min)…")), 1500);
  const secure = await setupHttps(mode, host.hostname, httpsPort, ts);
  if (slow) clearTimeout(slow);
  if (!secure.ok && secure.fatal) {
    console.error(`${pc.red("✗")} HTTPS: ${secure.reason}`);
    return 1;
  }

  const live = interactive(f);
  const listeners = new Set<(e: ServerEvent) => void>();
  let app: ReturnType<typeof createServer>;
  try {
    app = createServer({
      port, hostname: host.hostname, dbPath: db, tls: secure.ok ? secure.tls : undefined,
      autoHost: ts.login, setHost,
      onEvent: (e) => { for (const l of listeners) l(e); },
    });
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    console.error(`${pc.red("✗")} não consegui subir na porta ${port}: ${/in use|EADDRINUSE/i.test(msg) ? `porta em uso — o teiachat já está rodando? (${CLI} stop para parar · ${CLI} check para ver)` : msg}`);
    return 1;
  }
  const tlsBindError = app.httpsError();
  if (tlsBindError && mode === "on") {
    app.stop();
    console.error(`${pc.red("✗")} HTTPS: não consegui abrir a porta ${httpsPort}: ${/in use|EADDRINUSE/i.test(tlsBindError) ? "porta em uso" : tlsBindError}`);
    return 1;
  }
  let secureAt = secure.ok && app.httpsPort() ? { domain: secure.tls.domain, port: app.httpsPort()! } : null;
  /** Why HTTPS isn't on, when it's worth telling (not when it was switched off on purpose). */
  const httpsNote = secureAt || mode === "off" ? null
    : tlsBindError ? `HTTPS não subiu na porta ${httpsPort}: ${/in use|EADDRINUSE/i.test(tlsBindError) ? "porta em uso" : tlsBindError}`
    : !secure.ok ? `HTTPS: ${secure.reason}` : null;
  const notes: string[] = httpsNote ? [httpsNote] : [];
  const note = (text: string) => {
    notes.push(`${clock(Date.now())}  ${text}`);
    if (!live && !f.json) console.log(notes.at(-1));
  };
  const renew = (t: TlsOptions) => keepRenewed(t.domain, t, (next) => {
    try {
      app.setTls(next);
      note("certificado HTTPS renovado");
    } catch (e: any) {
      note(`falhou ao trocar o certificado HTTPS: ${String(e?.message ?? e)}`);
    }
  });
  let stopRenew = secureAt && secure.ok ? renew(secure.tls) : null;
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
    stopWatching();
    stopRenew?.();
    awake?.kill();
    app.stop();
  };

  const dns = await selfDnsName();
  const eps = endpoints(host.hostname, realPort, addrs, dns, secureAt);
  const refreshEndpoints = (dnsName: string | null) => {
    eps.splice(0, eps.length, ...endpoints(host.hostname, realPort, listAddrs(), dnsName, secureAt));
    if (f.json) console.log(JSON.stringify({ type: "https", httpsPort: secureAt?.port ?? null, endpoints: eps, at: Date.now() }));
  };
  // Tailscale may connect after us (login, reboot), drop, or switch to another tailnet: HTTPS and the Anfitrião follow.
  const stopWatching = watchTailscale({
    mode, bindHost: host.hostname, port: httpsPort, first: { status: ts, https: secure.ok && !secureAt ? { ok: false, reason: "", fatal: false } : secure },
    onNote: note,
    onTlsOff: () => {
      stopRenew?.();
      stopRenew = null;
      app.disableTls();
      secureAt = null;
      refreshEndpoints(null);
    },
    onLogin: (login) => app.setAutoHost(login),
    onTls: (t) => {
      try {
        app.enableTls(t);
      } catch (e: any) {
        return note(`HTTPS não subiu na porta ${httpsPort}: ${String(e?.message ?? e)}`);
      }
      stopRenew = renew(t);
      secureAt = { domain: t.domain, port: app.httpsPort()! };
      refreshEndpoints(t.domain);
      note(`Tailscale conectou · HTTPS em ${eps[0]!.url}`);
    },
  });

  // ---------- dashboard ----------
  if (live) {
    await dashboard({
      version: VERSION,
      app,
      port: realPort,
      endpoints: eps,
      subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
      dbSize,
      awake: !!awake,
      notes,
    });
    stop();
    return 0;
  }

  // ---------- plain / json ----------
  if (f.json) {
    console.log(JSON.stringify({ type: "ready", version: VERSION, port: realPort, httpsPort: secureAt?.port ?? null, db: dbFile, endpoints: eps, ...(httpsNote ? { httpsNote } : {}), at: Date.now() }));
    listeners.add((e) => {
      const base = { type: e.type, at: e.at, user: { id: e.user.id, name: e.user.name }, device: { id: e.device.id, label: e.device.label, os: e.device.os } };
      const extra = e.type === "msg" || e.type === "edit"
        ? { msg: { id: e.msg.id, channelId: e.msg.channelId, text: e.channel.kind === "public" ? e.msg.text : null } }
        : e.type === "delete" ? { id: e.id } : {};
      console.log(JSON.stringify({ ...base, ...extra }));
    });
  } else {
    console.log(`\n  🕸  teiachat ${VERSION}  ·  db: ${dbFile}${awake ? "  ·  Mac acordado (caffeinate)" : ""}\n`);
    const label = { https: "https  ", magicdns: "tailnet", tailnet: "tailnet", lan: "LAN    ", local: "local  ", custom: "       " } as const;
    for (const ep of eps) console.log(`  ${label[ep.kind]}  ${ep.url}   (${ep.iface}${ep.kind === "magicdns" || ep.kind === "https" ? " · identidade automática" : ""})`);
    if (httpsNote) console.log(pc.dim(`\n  ${httpsNote}`));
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
