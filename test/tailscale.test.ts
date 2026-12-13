// The Tailscale CLI wrapper and starting before Tailscale is connected.
import { afterEach, beforeAll, afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../src/server";
import { waitForTailscale, type HttpsSetup } from "../src/https";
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

describe("waitForTailscale", () => {
  let stop = () => {};
  afterEach(() => stop());

  test("hands over login and certificate once Tailscale connects, then stops asking", async () => {
    let asked = 0;
    const got: string[] = [];
    stop = waitForTailscale({
      mode: "auto", bindHost: "0.0.0.0", port: 7443, every: 5, first: { status: st(), https: notYet },
      status: async () => (++asked < 3 ? st() : st({ running: true, login: "a@b.c" })),
      setup: async () => ({ ok: true, tls, expires: null }),
      onLogin: (l) => got.push(l), onTls: (t) => got.push(t.domain),
    });
    await Bun.sleep(120);
    expect(got).toEqual(["a@b.c", "mac.t.ts.net"]);
    expect(asked).toBe(3);
  });

  test("does nothing when it can't ever help", async () => {
    let asked = 0;
    const status = async () => { asked++; return st(); };
    const base = { mode: "auto" as const, bindHost: "0.0.0.0", port: 7443, every: 2, status, onLogin: () => {}, onTls: () => {} };
    const a = waitForTailscale({ ...base, first: { status: st({ installed: false }), https: { ok: false, reason: "não encontrada", fatal: false } } });
    const b = waitForTailscale({ ...base, first: { status: st({ running: true }), https: { ok: true, tls, expires: null } } });
    await Bun.sleep(30);
    a(); b();
    expect(asked).toBe(0);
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
  } finally {
    app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
