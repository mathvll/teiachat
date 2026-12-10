// Tailscale integration: who is behind a tailnet IP? Uses the local `tailscale` CLI (LocalAPI under the hood),
// so identity comes from Tailscale itself and can't be spoofed by the browser.
import { existsSync } from "node:fs";
import { isTailnetIp, listAddrs } from "./net";

export type Tailnet = {
  /** Tailscale account (e.g. "you@gmail.com"); null for tagged/shared nodes without a user. */
  login: string | null;
  displayName: string;
  picture: string | null;
  /** Full MagicDNS node name, e.g. "macbook-air.tail1234.ts.net" — stable per machine. */
  node: string;
  /** Short machine name, e.g. "macbook-air". */
  host: string;
  /** "macOS" | "iOS" | "android" | "windows" | "linux" | … */
  os: string;
};

const CANDIDATES = ["tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/usr/local/bin/tailscale", "/opt/homebrew/bin/tailscale"];
let bin: string | null | undefined; // undefined = not probed yet, null = not available

async function run(args: string[], ms = 2500): Promise<string | null> {
  if (bin === null) return null;
  const list = bin ? [bin] : CANDIDATES;
  for (const b of list) {
    if (b.startsWith("/") && !existsSync(b)) continue;
    try {
      const p = Bun.spawn([b, ...args], { stdout: "pipe", stderr: "ignore" });
      const timer = setTimeout(() => p.kill(), ms);
      const out = await new Response(p.stdout).text();
      clearTimeout(timer);
      if ((await p.exited) === 0 && out.trim()) {
        bin = b;
        return out;
      }
      if (bin) return null; // known binary, just no answer for this query
    } catch {}
  }
  if (bin === undefined) bin = null;
  return null;
}

const cache = new Map<string, { v: Tailnet | null; at: number }>();
const TTL_HIT = 5 * 60_000;
const TTL_MISS = 30_000;

export function normalizeIp(ip: string): string {
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip;
}

/** Identity of whoever connects from `ip`. Loopback is treated as this machine. Never throws. */
export async function whois(rawIp: string): Promise<Tailnet | null> {
  let ip = normalizeIp(rawIp);
  if (ip === "127.0.0.1" || ip === "::1") {
    const self = listAddrs().find((a) => a.kind === "tailnet");
    if (!self) return null;
    ip = self.address;
  }
  if (!isTailnetIp(ip)) return null;

  const hit = cache.get(ip);
  if (hit && Date.now() - hit.at < (hit.v ? TTL_HIT : TTL_MISS)) return hit.v;

  let v: Tailnet | null = null;
  const out = await run(["whois", "--json", ip]);
  if (out) {
    try {
      v = parseWhois(JSON.parse(out));
    } catch {}
  }
  cache.set(ip, { v, at: Date.now() });
  return v;
}

export function parseWhois(j: any): Tailnet | null {
  const node = String(j?.Node?.Name ?? "").replace(/\.$/, "");
  if (!node) return null;
  const up = j?.UserProfile ?? {};
  const rawLogin: string = up.LoginName ?? "";
  const tagged = !rawLogin || rawLogin === "tagged-devices" || (j?.Node?.Tags?.length ?? 0) > 0;
  return {
    login: tagged ? null : rawLogin.toLowerCase(),
    displayName: (tagged ? "" : up.DisplayName) || rawLogin.split("@")[0] || node.split(".")[0]!,
    picture: !tagged && /^https:\/\/[^\s"'()<>]+$/.test(up.ProfilePicURL ?? "") ? up.ProfilePicURL : null,
    node,
    host: node.split(".")[0]!,
    os: String(j?.Node?.Hostinfo?.OS ?? ""),
  };
}

/** Best-effort MagicDNS name of this machine (for the startup banner). */
export async function selfDnsName(): Promise<string | null> {
  const out = await run(["status", "--json", "--self", "--peers=false"], 1500);
  try {
    return (JSON.parse(out ?? "")?.Self?.DNSName ?? "").replace(/\.$/, "") || null;
  } catch {
    return null;
  }
}

export type TailscaleStatus = {
  installed: boolean;
  running: boolean;
  version: string | null;
  ip: string | null;
  dns: string | null;
  host: string | null;
  login: string | null;
};

/** Local Tailscale state for setup/doctor/dashboard. Never throws. */
export async function tailscaleStatus(): Promise<TailscaleStatus> {
  const s: TailscaleStatus = { installed: false, running: false, version: null, ip: null, dns: null, host: null, login: null };
  const out = await run(["status", "--json", "--peers=false"], 2500);
  s.installed = bin != null;
  if (!out) return s;
  try {
    const j = JSON.parse(out);
    s.version = String(j.Version ?? "").split("-")[0] || null;
    s.running = j.BackendState === "Running";
    s.ip = j.Self?.TailscaleIPs?.find((x: string) => x.includes(".")) ?? null;
    s.dns = String(j.Self?.DNSName ?? "").replace(/\.$/, "") || null;
    s.host = s.dns?.split(".")[0] ?? null;
    const uid = j.Self?.UserID;
    s.login = (uid != null && j.User?.[uid]?.LoginName) || null;
  } catch {}
  return s;
}
