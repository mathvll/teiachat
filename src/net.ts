import { networkInterfaces } from "node:os";
import { existsSync } from "node:fs";

export type Addr = { iface: string; address: string; kind: "lan" | "tailnet" | "loopback" };

/** Tailscale hands out IPv4 from 100.64.0.0/10 (CGNAT) and IPv6 from fd7a:115c:a1e0::/48. */
export function isTailnetIp(ip: string): boolean {
  if (ip.toLowerCase().startsWith("fd7a:115c:a1e0:")) return true;
  const p = ip.split(".").map(Number);
  return p.length === 4 && p[0] === 100 && p[1]! >= 64 && p[1]! <= 127;
}

export function listAddrs(): Addr[] {
  const out: Addr[] = [];
  for (const [iface, list] of Object.entries(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== "IPv4") continue; // keep the printed list short; IPv6 still works when bound to ::
      out.push({
        iface,
        address: a.address,
        kind: a.internal ? "loopback" : isTailnetIp(a.address) ? "tailnet" : "lan",
      });
    }
  }
  return out;
}

const TAILSCALE_BINS = ["tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/usr/local/bin/tailscale", "/opt/homebrew/bin/tailscale"];

/** Best-effort MagicDNS name (e.g. "macbook.tail1234.ts.net"). Never throws. */
export async function tailnetDnsName(): Promise<string | null> {
  for (const bin of TAILSCALE_BINS) {
    if (bin.startsWith("/") && !existsSync(bin)) continue;
    try {
      const p = Bun.spawn([bin, "status", "--json", "--self", "--peers=false"], { stdout: "pipe", stderr: "ignore" });
      const timer = setTimeout(() => p.kill(), 1500);
      const txt = await new Response(p.stdout).text();
      clearTimeout(timer);
      const name: string | undefined = JSON.parse(txt)?.Self?.DNSName;
      if (name) return name.replace(/\.$/, "");
    } catch {}
  }
  return null;
}
