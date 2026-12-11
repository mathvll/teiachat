// teia check — is the server reachable on every route, how fast, and which identity does it see?
import { listAddrs } from "../../net";
import { whois, selfDnsName } from "../../tailscale";
import { httpsUrl } from "../../https";
import { loadConfig } from "../config";
import { type Flags, opt, parallel, pc, printJson, table, sym, fmtMs } from "../ui";
import { CLI } from "../../runtime";

export type Probe = {
  label: string;
  url: string;
  ok: boolean;
  httpMs?: number;
  wsMs?: number;
  version?: string;
  online?: number;
  identity?: { login: string | null; host: string; os: string } | null;
  error?: string;
};

async function health(url: string) {
  const t0 = performance.now();
  const r = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(2000) });
  const j: any = await r.json();
  return { ms: performance.now() - t0, version: String(j.version), online: Number(j.online) };
}

/** Opens the socket and waits for the server's `intro` — never joins, creates nothing. */
function intro(url: string): Promise<{ ms: number; tailnet: any }> {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const ws = new WebSocket(url.replace(/^http/, "ws") + "/ws");
    const timer = setTimeout(() => { ws.close(); reject(new Error("ws timeout")); }, 3000);
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data));
      if (m.t !== "intro") return;
      clearTimeout(timer);
      ws.close();
      resolve({ ms: performance.now() - t0, tailnet: m.tailnet });
    };
    ws.onerror = () => { clearTimeout(timer); reject(new Error("ws falhou")); };
  });
}

export async function probe(label: string, url: string): Promise<Probe> {
  try {
    const h = await health(url);
    const w = await intro(url);
    const t = w.tailnet;
    return { label, url, ok: true, httpMs: h.ms, wsMs: w.ms, version: h.version, online: h.online,
      identity: t ? { login: t.login, host: t.host, os: t.os } : null };
  } catch (e: any) {
    const raw = String(e?.message ?? e);
    const msg = e?.name === "TimeoutError" || /timeout/i.test(raw) ? "timeout" : /ECONNREFUSED|ConnectionRefused/.test(raw + e?.code) ? "recusado — servidor parado?" : raw.split(".")[0]!;
    return { label, url, ok: false, error: msg };
  }
}

export async function targets(argv: string[], port = loadConfig().port, httpsPort: number | null = loadConfig().https === "off" ? null : loadConfig().httpsPort) {
  const urls = argv.filter((a) => a.startsWith("http"));
  if (urls.length) return urls.map((u) => ({ label: "custom", url: u.replace(/\/$/, "") }));
  const list: { label: string; url: string }[] = listAddrs().map((a) => ({ label: a.kind, url: `http://${a.address}:${port}` }));
  const dns = await selfDnsName();
  if (dns) list.push({ label: "magicdns", url: `http://${dns}:${port}` });
  if (dns && httpsPort) list.push({ label: "https", url: httpsUrl(dns, httpsPort) });
  return list;
}

const ident = (i: Probe["identity"]) => (i ? [i.login ?? "(nó com tag)", i.host, i.os].filter(Boolean).join(" · ") : "—");

export async function check(f: Flags): Promise<number> {
  const cfg = loadConfig();
  const port = Number(opt(f.raw, "port") ?? cfg.port);
  const list = await targets(f.rest, port, cfg.https === "off" ? null : Number(opt(f.raw, "https-port") ?? cfg.httpsPort));
  const self = listAddrs().find((a) => a.kind === "tailnet");

  if (f.json) {
    const [me, probes] = await Promise.all([self ? whois(self.address) : null, Promise.all(list.map((t) => probe(t.label, t.url)))]);
    printJson({ tailscale: me, probes, ok: probes.every((p) => p.ok) });
    return probes.every((p) => p.ok) ? 0 : 1;
  }

  console.log(`\n  ${pc.bold("🕸  teiachat check")}  ${pc.dim(`porta ${port}`)}\n`);
  const results: Probe[] = [];
  await parallel([
    {
      title: "tailscale",
      run: async () => {
        if (!self) return { status: "warn", detail: "não conectada nesta máquina" };
        const me = await whois(self.address);
        return me ? `${me.login ?? "(nó com tag)"} em ${me.host} (${self.address})` : { status: "warn", detail: `IP ${self.address}, mas whois não respondeu` };
      },
    },
    ...list.map((t) => ({
      title: t.label,
      run: async () => {
        const p = await probe(t.label, t.url);
        // HTTPS on "auto" is optional: off means "not available here", not a broken route.
        if (!p.ok && t.label === "https" && loadConfig().https !== "on")
          return { status: "warn" as const, detail: `${t.url} · ${p.error} · rode ${CLI} doctor para ver por quê` };
        results.push(p);
        if (!p.ok) throw new Error(`${t.url} · ${p.error}`);
        return `${t.url} · http ${fmtMs(p.httpMs!)} · ws ${fmtMs(p.wsMs!)}`;
      },
    })),
  ]);

  const ok = results.filter((r) => r.ok);
  if (ok.length) {
    console.log(`\n  ${pc.dim("identidade que o servidor vê em cada rota")}`);
    table(ok.map((r) => [pc.dim(r.label), ident(r.identity)]), "    ");
    console.log(pc.dim(`\n  v${ok[0]!.version} · ${ok[0]!.online} online`));
  }
  const bad = results.length - ok.length;
  console.log(bad ? `\n  ${sym.fail} ${bad} rota(s) com problema — o servidor está rodando? (${pc.cyan(`${CLI} start`)})\n` : `\n  ${sym.ok} tudo certo\n`);
  return bad ? 1 : 0;
}
