// The Tailscale CLI wrapper and starting before Tailscale is connected.
import { afterEach, beforeAll, afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../src/server";
import { watchTailscale, type HttpsSetup, type WatchTailscale } from "../src/https";
import { tailscaleStatus, type TailscaleStatus } from "../src/tailscale";

// A stand-in for the Mac app's executable: without TAILSCALE_BE_CLI it behaves as the GUI, like under launchd.
describe.skipIf(process.platform === "win32")("CLI wrapper", () => {
  let dir = "";
  const before = Bun.env.TEIA_TAILSCALE;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "teia-ts-"));
    const fake = join(dir, "Tailscale");
    writeFileSync(fake, `#!/bin/sh
if [ "$TAILSCALE_BE_CLI" != 1 ]; then echo "The Tailscale GUI failed to start"; exit 0; fi
[ -f "${dir}/up" ] || exit 1
echo '{"Version":"1.2.3","BackendState":"Running","CertDomains":["mac.t.ts.net"],"Self":{"UserID":7,"DNSName":"mac.t.ts.net.","TailscaleIPs":["100.64.0.1"]},"User":{"7":{"LoginName":"a@b.c"}}}'
`);
    chmodSync(fake, 0o755);
    Bun.env.TEIA_TAILSCALE = fake;
  });
  afterAll(() => {
    if (before === undefined) delete Bun.env.TEIA_TAILSCALE;
    else Bun.env.TEIA_TAILSCALE = before;
    rmSync(dir, { recursive: true, force: true });
  });

  test("a failed first call isn't remembered, and the CLI mode is always forced", async () => {
    const down = await tailscaleStatus();
    expect(down).toMatchObject({ installed: true, running: false });
    writeFileSync(join(dir, "up"), "");
    expect(existsSync(join(dir, "up"))).toBe(true);
    expect(await tailscaleStatus()).toMatchObject({ running: true, login: "a@b.c", dns: "mac.t.ts.net" });
  });
});

const st = (over: Partial<TailscaleStatus> = {}): TailscaleStatus => ({
  installed: true, running: false, version: null, ip: null, ips: [], dns: null, host: null, login: null, certDomains: [], ...over,
});
const tls = { cert: "c", key: "k", domain: "mac.t.ts.net", port: 7443, hostnames: ["100.64.0.1"] };
const notYet: HttpsSetup = { ok: false, reason: "Tailscale não está conectada", fatal: false, retry: true };

describe("watchTailscale", () => {
  let stop = () => {};
  afterEach(() => stop());

  /** A pretend Tailscale whose state the test changes; `log` is what the server would be told. */
  function world(first: Partial<TailscaleStatus>, https: HttpsSetup, over: Partial<WatchTailscale> = {}) {
    const w = { ts: st(first), asked: 0, log: [] as string[] };
    stop = watchTailscale({
      mode: "auto", bindHost: "0.0.0.0", port: 7443, every: 3, first: { status: w.ts, https },
      addrs: () => w.ts.ips.join(),
      status: async () => { w.asked++; return w.ts; },
      setup: async (_m, _h, port, ts) => ({ ok: true, tls: { ...tls, port, domain: ts!.dns!, hostnames: ts!.ips }, expires: null }),
      onLogin: (l) => w.log.push(`login ${l}`), onTls: (t) => w.log.push(`tls ${t.domain}`), onTlsOff: () => w.log.push("off"),
      onNote: (n) => w.log.push(n.split(/[ :]/).slice(0, 3).join(" ")), ...over,
    });
    return w;
  }
  const on = (net: string, ip: string, login = "a@b.c") => st({ running: true, login, dns: `mac.${net}.ts.net`, ips: [ip] });
  const ready: HttpsSetup = { ok: true, tls: { ...tls, domain: "mac.t1.ts.net" }, expires: null };

  test("Tailscale connects after the server started", async () => {
    const w = world({}, notYet);
    await Bun.sleep(30);
    expect(w).toMatchObject({ asked: 0, log: [] }); // not connected: nothing to ask
    w.ts = on("t1", "100.64.0.1");
    await Bun.sleep(40);
    expect(w.log).toEqual(["login a@b.c", "tls mac.t1.ts.net"]);
  });

  test("switching to another tailnet moves HTTPS and the Anfitrião", async () => {
    const w = world(on("t1", "100.64.0.1"), ready);
    w.ts = on("t2", "100.64.9.9", "x@y.z");
    await Bun.sleep(40);
    expect(w.log).toEqual(["a tailnet mudou", "login x@y.z", "off", "tls mac.t2.ts.net"]);
  });

  test("disconnecting turns HTTPS off, reconnecting brings it back", async () => {
    const w = world(on("t1", "100.64.0.1"), ready);
    w.ts = st();
    await Bun.sleep(30);
    expect(w.log).toEqual(["Tailscale desconectou ", "off"]);
    w.ts = on("t1", "100.64.0.1");
    await Bun.sleep(40);
    expect(w.log.slice(2)).toEqual(["tls mac.t1.ts.net"]);
  });

  test("a CLI that stops answering doesn't turn HTTPS off", async () => {
    const w = world(on("t1", "100.64.0.1"), ready, { status: async () => st() });
    await Bun.sleep(150);
    expect(w.log).toEqual([]);
  });

  test("stays quiet while nothing changes", async () => {
    const w = world(on("t1", "100.64.0.1"), ready);
    await Bun.sleep(45);
    expect(w.log).toEqual([]);
    expect(w.asked).toBeLessThanOrEqual(1);
  });
});

test.skipIf(!Bun.which("openssl"))("HTTPS can be turned on while the server runs", async () => {
  const dir = mkdtempSync(join(tmpdir(), "teia-late-"));
  const [crt, key] = [join(dir, "c.crt"), join(dir, "c.key")];
  const r = Bun.spawnSync(["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=late", "-keyout", key, "-out", crt]);
  expect(r.exitCode).toBe(0);
  const app = createServer({ port: 0, hostname: "127.0.0.1", dbPath: ":memory:", identify: async () => null });
  try {
    expect(app.httpsPort()).toBeNull();
    app.enableTls({ cert: await Bun.file(crt).text(), key: await Bun.file(key).text(), domain: "teia.test", port: 0, hostnames: ["127.0.0.1"] });
    const res = await fetch(`https://127.0.0.1:${app.httpsPort()}/healthz`, { tls: { rejectUnauthorized: false } } as any);
    expect((await res.json()).ok).toBe(true);
    const red = await fetch(`http://127.0.0.1:${app.server.port}/`, { headers: { host: "teia.test" }, redirect: "manual" });
    expect(red.status).toBe(307);
    app.disableTls();
    expect(app.httpsPort()).toBeNull();
    expect((await fetch(`http://127.0.0.1:${app.server.port}/`, { headers: { host: "teia.test" }, redirect: "manual" })).status).toBe(200);
  } finally {
    app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
