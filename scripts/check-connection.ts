#!/usr/bin/env bun
// Connection check: is the server reachable on each address, how fast, and does Tailscale identity work?
// Usage: bun scripts/check-connection.ts [http://host:port ...]     (default: every local address, port 7777)
import { listAddrs } from "../src/net";
import { whois, selfDnsName } from "../src/tailscale";

const port = Number(Bun.env.TEIA_PORT ?? 7777);
const args = Bun.argv.slice(2).filter((a) => a.startsWith("http"));

async function targets(): Promise<{ label: string; url: string }[]> {
  if (args.length) return args.map((url) => ({ label: "custom", url: url.replace(/\/$/, "") }));
  const list: { label: string; url: string }[] = listAddrs().map((a) => ({ label: a.kind as string, url: `http://${a.address}:${port}` }));
  const dns = await selfDnsName();
  if (dns) list.push({ label: "magicdns", url: `http://${dns}:${port}` });
  return list;
}

async function health(url: string) {
  const t0 = performance.now();
  try {
    const r = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(2000) });
    const j: any = await r.json();
    return { ok: r.ok, ms: performance.now() - t0, version: j.version as string, online: j.online as number };
  } catch (e: any) {
    return { ok: false, ms: performance.now() - t0, error: e?.name === "TimeoutError" ? "timeout" : (e?.code ?? e?.message ?? "erro") };
  }
}

/** Opens the socket, waits for the server's `intro` (does not join, creates nothing), then closes. */
function socket(url: string): Promise<{ ok: boolean; ms: number; identity?: string; error?: string }> {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const ws = new WebSocket(url.replace(/^http/, "ws") + "/ws");
    const done = (v: any) => { clearTimeout(timer); try { ws.close(); } catch {} resolve({ ms: performance.now() - t0, ...v }); };
    const timer = setTimeout(() => done({ ok: false, error: "timeout" }), 3000);
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data));
      if (m.t !== "intro") return;
      const t = m.tailnet;
      done({ ok: true, identity: t ? [t.login ?? "(sem usuário)", t.host, t.os].filter(Boolean).join(" · ") : "— (sem Tailscale nesta rota)" });
    };
    ws.onerror = () => done({ ok: false, error: "falhou" });
  });
}

const pad = (s: string, n: number) => (s.length >= n ? s : s + " ".repeat(n - s.length));
console.log(`\n🕸  teiachat · teste de conexão\n`);

const self = listAddrs().find((a) => a.kind === "tailnet");
if (self) {
  const me = await whois(self.address);
  console.log(me ? `Tailscale: ${me.login ?? "(nó com tag)"} em ${me.host} (${self.address})` : `Tailscale: IP ${self.address}, mas 'tailscale whois' não respondeu`);
} else console.log("Tailscale: não conectada nesta máquina");
console.log("");

let failures = 0;
for (const { label, url } of await targets()) {
  const h = await health(url);
  const w = h.ok ? await socket(url) : { ok: false, ms: 0, error: "—" };
  if (!h.ok || !w.ok) failures++;
  const status = h.ok && w.ok ? "✓" : "✗";
  const info = h.ok
    ? `http ${h.ms.toFixed(1)}ms · ws ${w.ok ? w.ms.toFixed(1) + "ms" : w.error} · v${h.version} · ${h.online} online`
    : `sem resposta (${h.error})`;
  console.log(`${status} ${pad(label, 9)} ${pad(url, 44)} ${info}`);
  if (w.ok && w.identity) console.log(`  ${" ".repeat(9)} identidade vista pelo servidor: ${w.identity}`);
}
console.log(failures ? `\n${failures} rota(s) com problema. O servidor está rodando? (./scripts/start.sh)` : "\nTudo certo.");
process.exit(failures ? 1 : 0);
