import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { createServer } from "../src/server";
import { httpsMode, keepRenewed, planHttps } from "../src/https";
import { splitPem, type TailscaleStatus } from "../src/tailscale";

// ---------- pure helpers ----------

const ts = (over: Partial<TailscaleStatus> = {}): TailscaleStatus => ({
  installed: true, running: true, version: "1.90.0", ip: "100.101.102.103",
  ips: ["100.101.102.103", "fd7a:115c:a1e0::1"], dns: "mac.tail1.ts.net", host: "mac", login: "a@b.c",
  certDomains: ["mac.tail1.ts.net"], ...over,
});

test("https mode parsing", () => {
  expect(httpsMode(undefined)).toBe("auto");
  expect(httpsMode("ON")).toBe("on");
  expect(httpsMode("off")).toBe("off");
  expect(httpsMode("talvez")).toBeNull();
});

test("planHttps: when HTTPS can run, and on which addresses", () => {
  expect(planHttps("auto", "0.0.0.0", ts())).toEqual({ domain: "mac.tail1.ts.net", hostnames: ["100.101.102.103", "fd7a:115c:a1e0::1"] });
  expect(planHttps("auto", "100.101.102.103", ts())).toEqual({ domain: "mac.tail1.ts.net", hostnames: ["100.101.102.103"] });
  const skip = (p: ReturnType<typeof planHttps>) => ("skip" in p ? p.skip : "");
  expect(skip(planHttps("off", "0.0.0.0", ts()))).toContain("desligado");
  expect(skip(planHttps("auto", "127.0.0.1", ts()))).toContain("local");
  expect(skip(planHttps("auto", "192.168.0.10", ts()))).toContain("não é da Tailscale");
  expect(skip(planHttps("auto", "0.0.0.0", ts({ certDomains: [] })))).toContain("HTTPS Certificates");
  expect(skip(planHttps("auto", "0.0.0.0", ts({ running: false })))).toContain("não está conectada");
  expect(skip(planHttps("auto", "0.0.0.0", ts({ installed: false })))).toContain("não encontrada");
});

test("splitPem separates the chain from the key", () => {
  const c = (n: string) => `-----BEGIN CERTIFICATE-----\n${n}\n-----END CERTIFICATE-----`;
  const k = "-----BEGIN EC PRIVATE KEY-----\nkk\n-----END EC PRIVATE KEY-----";
  const pair = splitPem(`${c("leaf")}\n${c("ca")}\n${k}\n`)!;
  expect(pair.cert).toContain("leaf");
  expect(pair.cert).toContain("ca");
  expect(pair.cert).not.toContain("PRIVATE");
  expect(pair.key).toContain("kk");
  expect(splitPem("no pem here")).toBeNull();
});

test("keepRenewed applies only a changed certificate", async () => {
  const seen: string[] = [];
  let n = 0;
  const answers = ["A", "A", "B", "B"];
  const stop = keepRenewed("x", { cert: "A", key: "k" }, (p) => seen.push(p.cert), 5, async () => ({ cert: answers[Math.min(n++, 3)]!, key: "k" }));
  await Bun.sleep(60);
  stop();
  expect(seen).toEqual(["B"]);
});

// ---------- the server over TLS ----------

const hasOpenssl = !!Bun.which("openssl");
let dir = "";
const pair = (name: string) => ({ cert: readFileSync(join(dir, `${name}.crt`), "utf8"), key: readFileSync(join(dir, `${name}.key`), "utf8") });

describe.skipIf(!hasOpenssl)("HTTPS listener", () => {
  let app: ReturnType<typeof createServer>;
  let http = "";
  let hp = 0;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "teia-tls-"));
    for (const n of ["a", "b"]) {
      const r = Bun.spawnSync(["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2",
        "-subj", `/CN=cert-${n}`, "-keyout", join(dir, `${n}.key`), "-out", join(dir, `${n}.crt`)], { stderr: "pipe" });
      if (r.exitCode !== 0) throw new Error(r.stderr.toString());
    }
    app = createServer({
      port: 0, hostname: "127.0.0.1", dbPath: ":memory:", rate: false, identify: async () => null,
      tls: { ...pair("a"), domain: "teia.test", port: 0, hostnames: ["127.0.0.1"] },
    });
    http = `127.0.0.1:${app.server.port}`;
    hp = app.httpsPort()!;
  });
  afterAll(() => {
    app?.stop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const insecure = { tls: { rejectUnauthorized: false } } as any;
  const peerCN = () => new Promise<string>((res, rej) => {
    const c = tls.connect({ host: "127.0.0.1", port: hp, rejectUnauthorized: false }, () => { res(String(c.getPeerCertificate().subject.CN)); c.end(); });
    c.on("error", rej);
  });

  /** Joined chat client on ws:// or wss://, with a queue of incoming frames. */
  async function client(url: string, name: string) {
    const ws = new WebSocket(url, url.startsWith("wss") ? insecure : undefined);
    const inbox: any[] = [];
    ws.onmessage = (e) => inbox.push(JSON.parse(String(e.data)));
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    const next = async (t: string, ms = 1500) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const i = inbox.findIndex((m) => m.t === t);
        if (i > -1) return inbox.splice(i, 1)[0];
        await Bun.sleep(5);
      }
      throw new Error(`timeout waiting for ${t} (${name})`);
    };
    await next("intro");
    ws.send(JSON.stringify({ t: "hello", name }));
    const welcome = await next("welcome");
    return { ws, next, me: welcome.me, send: (o: object) => ws.send(JSON.stringify(o)) };
  }

  test("serves the app and health over HTTPS", async () => {
    expect(app.httpsError()).toBeNull();
    const r = await fetch(`https://127.0.0.1:${hp}/healthz`, insecure);
    expect((await r.json()).ok).toBe(true);
    expect(await peerCN()).toBe("cert-a");
  });

  test("plain HTTP for the certificate's name redirects to HTTPS; other names and the socket don't", async () => {
    const r = await fetch(`http://${http}/?x=1`, { headers: { host: `teia.test:${app.server.port}` }, redirect: "manual" });
    expect(r.status).toBe(307);
    expect(r.headers.get("location")).toBe(`https://teia.test:${hp}/?x=1`);
    expect((await fetch(`http://${http}/`, { redirect: "manual" })).status).toBe(200); // LAN/IP access stays on HTTP
    expect((await fetch(`http://${http}/healthz`, { headers: { host: "teia.test" }, redirect: "manual" })).status).toBe(200);
  });

  test("messages and typing cross between the HTTP and HTTPS listeners", async () => {
    const a = await client(`ws://${http}/ws`, "Ana");
    const b = await client(`wss://127.0.0.1:${hp}/ws`, "Bia");
    a.send({ t: "send", text: "oi de http" });
    expect((await b.next("msg")).msg.text).toBe("oi de http");
    expect((await a.next("msg")).msg.text).toBe("oi de http"); // the sender gets its own message back
    b.send({ t: "send", text: "oi de https" });
    expect((await a.next("msg")).msg.text).toBe("oi de https");
    b.send({ t: "typing" });
    expect((await a.next("typing")).userId).toBe(b.me.id);
    a.ws.close();
    b.ws.close();
  });

  test("a renewed certificate restarts only the HTTPS listener, on the same port", async () => {
    const a = await client(`ws://${http}/ws`, "Caio");
    const b = await client(`wss://127.0.0.1:${hp}/ws`, "Duda");
    const closed = new Promise((r) => (b.ws.onclose = r));
    app.setTls(pair("b"));
    await closed; // HTTPS tabs reconnect on their own
    expect(app.httpsPort()).toBe(hp);
    expect(await peerCN()).toBe("cert-b");
    expect(a.ws.readyState).toBe(WebSocket.OPEN); // HTTP tabs untouched
    const c = await client(`wss://127.0.0.1:${hp}/ws`, "Eva");
    a.send({ t: "send", text: "depois da troca" });
    expect((await c.next("msg")).msg.text).toBe("depois da troca");
    a.ws.close();
    c.ws.close();
  });

  test("HTTPS that can't bind is reported, HTTP keeps working", () => {
    const other = createServer({
      port: 0, hostname: "127.0.0.1", dbPath: ":memory:", rate: false, identify: async () => null,
      tls: { ...pair("a"), domain: "teia.test", port: hp, hostnames: ["127.0.0.1"] }, // port already taken
    });
    try {
      expect(other.httpsPort()).toBeNull();
      expect(other.httpsError()).toBeTruthy();
      expect(other.server.port).toBeGreaterThan(0);
    } finally {
      other.stop();
    }
  });
});
