// HTTPS with the machine's Tailscale certificate (Let's Encrypt, valid in every browser).
// teiachat terminates TLS itself instead of using `tailscale serve`, so it still sees each visitor's
// tailnet IP and identity keeps coming from `tailscale whois`.
import { X509Certificate } from "node:crypto";
import { isTailnetIp, listAddrs } from "./net";
import { forgetWhois, tailscaleCert, tailscaleStatus, type CertPair, type TailscaleStatus } from "./tailscale";
import type { TlsOptions } from "./server";

export type HttpsMode = "auto" | "on" | "off";
export const HTTPS_PORT = 7443;
export const HTTPS_ADMIN_URL = "https://login.tailscale.com/admin/dns";

export function httpsMode(v: unknown): HttpsMode | null {
  const s = String(v ?? "").trim().toLowerCase();
  if (s === "auto" || s === "") return "auto";
  if (["on", "true", "1", "yes", "sim"].includes(s)) return "on";
  if (["off", "false", "0", "no", "nao", "não"].includes(s)) return "off";
  return null;
}

/** `retry`: the reason may go away by itself (Tailscale still connecting), so it's worth asking again later. */
export type HttpsPlan = { domain: string; hostnames: string[] } | { skip: string; retry?: boolean };

/** Which name and addresses HTTPS would use, or why it can't run. Pure, so it's easy to test. */
export function planHttps(mode: HttpsMode, bindHost: string, ts: TailscaleStatus): HttpsPlan {
  if (mode === "off") return { skip: "desligado (--https off)" };
  if (bindHost === "127.0.0.1" || bindHost === "::1") return { skip: "o servidor está só local (--host local)" };
  if (!ts.installed) return { skip: "Tailscale não encontrada nesta máquina" };
  if (!ts.running || !ts.dns) return { skip: "Tailscale não está conectada (abra a Tailscale e entre na sua conta; o HTTPS liga sozinho)", retry: true };
  const domain = ts.dns.toLowerCase();
  if (!ts.certDomains.map((d) => d.toLowerCase()).includes(domain))
    return { skip: `certificados HTTPS estão desativados na tailnet: ative "HTTPS Certificates" em ${HTTPS_ADMIN_URL}`, retry: true };
  let hostnames: string[];
  if (bindHost === "0.0.0.0" || bindHost === "::") hostnames = ts.ips;
  else if (isTailnetIp(bindHost)) {
    if (ts.ips.length && !ts.ips.includes(bindHost)) return { skip: `o endereço ${bindHost} não é mais desta máquina: reinicie o teiachat` };
    hostnames = [bindHost];
  }
  else return { skip: `o endereço escolhido (${bindHost}) não é da Tailscale` };
  if (!hostnames.length) return { skip: "nenhum IP da Tailscale nesta máquina", retry: true };
  return { domain, hostnames };
}

export type HttpsSetup =
  | { ok: true; tls: TlsOptions; expires: Date | null }
  | { ok: false; reason: string; /** `--https on` was asked for, so this should stop the server. */ fatal: boolean; retry?: boolean };

export function certExpiry(cert: string): Date | null {
  try {
    return new Date(new X509Certificate(cert).validTo);
  } catch {
    return null;
  }
}

/** Plans and fetches the certificate. Never throws. */
export async function setupHttps(mode: HttpsMode, bindHost: string, port: number, status?: TailscaleStatus): Promise<HttpsSetup> {
  if (mode === "off") return { ok: false, reason: "desligado (--https off)", fatal: false };
  const ts = status ?? (await tailscaleStatus());
  const plan = planHttps(mode, bindHost, ts);
  if ("skip" in plan) return { ok: false, reason: plan.skip, fatal: mode === "on", retry: plan.retry };
  const got = await tailscaleCert(plan.domain);
  if ("error" in got) {
    const hint = process.platform === "linux" && /denied|permission|operator|root/i.test(got.error) ? " (rode: sudo tailscale set --operator=$USER)" : "";
    return { ok: false, reason: `não consegui o certificado da Tailscale: ${got.error}${hint}`, fatal: mode === "on", retry: true };
  }
  return { ok: true, tls: { ...got, domain: plan.domain, port, hostnames: plan.hostnames }, expires: certExpiry(got.cert) };
}

export const httpsUrl = (domain: string, port: number) => `https://${domain}${port === 443 ? "" : `:${port}`}`;

/**
 * Checks the certificate twice a day. Tailscale renews it well before it expires; when the answer
 * changes, `apply` gets the new one. Returns a function that stops the checks.
 */
export function keepRenewed(
  domain: string,
  current: CertPair,
  apply: (next: CertPair) => void,
  every = 12 * 60 * 60_000,
  fetchCert: (domain: string) => Promise<CertPair | { error: string }> = tailscaleCert,
): () => void {
  let cert = current.cert;
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const got = await fetchCert(domain);
      if (!("error" in got) && got.cert !== cert) {
        cert = got.cert;
        apply(got);
      }
    } catch {
    } finally {
      busy = false;
    }
  }, every);
  (timer as any).unref?.();
  return () => clearInterval(timer);
}

export type WatchTailscale = {
  mode: HttpsMode;
  bindHost: string;
  port: number;
  /** What the server started with; `https.ok` only if it's really listening. */
  first: { status: TailscaleStatus; https: HttpsSetup };
  /** This machine's Tailscale login (the default Anfitrião), when it becomes known or changes. */
  onLogin: (login: string | null) => void;
  onTls: (tls: TlsOptions) => void;
  /** The addresses or the name HTTPS was using are gone. */
  onTlsOff: () => void;
  /** Something worth telling: disconnected, another tailnet… */
  onNote?: (text: string) => void;
  every?: number;
  /** This machine's tailnet addresses, joined; "" = not connected. */
  addrs?: () => string;
  status?: () => Promise<TailscaleStatus>;
  setup?: typeof setupHttps;
};

const tailnetAddrs = () => listAddrs().filter((a) => a.kind === "tailnet").map((a) => a.address).sort().join();
const suffix = (dns: string | null) => dns?.toLowerCase().split(".").slice(1).join(".") || null;

/**
 * Follows this machine's Tailscale while the server runs: connecting after teiachat started (login, reboot),
 * disconnecting, or switching to another account/tailnet. HTTPS and the default Anfitrião follow along, without a
 * restart. Normally it only compares network addresses; the CLI is asked when they change, while something is
 * missing, and every 20 ticks just in case. Returns a function that stops it.
 */
export function watchTailscale(o: WatchTailscale): () => void {
  const every = o.every ?? 15_000;
  const addrs = o.addrs ?? tailnetAddrs;
  const status = o.status ?? tailscaleStatus;
  const setup = o.setup ?? setupHttps;
  const first = o.first;
  let login = first.status.running ? first.status.login : null;
  let net = first.status.running ? suffix(first.status.dns) : null;
  let tls = first.https.ok ? first.https.tls : null;
  let settled = first.status.running && (first.https.ok || !first.https.retry);
  let seen = addrs();
  let ticks = 0;
  let certDelay = every;
  let certAfter = 0; // Let's Encrypt limits failed attempts, so those back off
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;

  const dropTls = () => {
    if (!tls) return;
    tls = null;
    o.onTlsOff();
  };

  const tick = async () => {
    const now = addrs();
    if (now !== seen) {
      if (!now) o.onNote?.("Tailscale desconectou: o acesso pela tailnet volta quando ela reconectar");
      seen = now;
      settled = false;
      certAfter = 0;
      certDelay = every;
      forgetWhois(); // another tailnet may give the same address to someone else
      if (!now) dropTls();
    }
    if (!now || (settled && ++ticks % 20)) return;
    const ts = await status();
    if (stopped || !ts.running) return;

    const nextNet = suffix(ts.dns);
    if (net && nextNet && net !== nextNet) {
      forgetWhois();
      o.onNote?.(`a tailnet mudou (${net} → ${nextNet}): é o mesmo banco, então quem entrar por ela vê os canais públicos`);
    }
    net = nextNet ?? net;
    if (ts.login !== login) o.onLogin((login = ts.login));

    if (tls && ts.dns && (tls.domain !== ts.dns.toLowerCase() || tls.hostnames.some((h) => !ts.ips.includes(h)))) dropTls();
    if (tls) return void (settled = true);
    if (Date.now() < certAfter) return;
    const got = await setup(o.mode, o.bindHost, o.port, ts);
    if (stopped) return;
    settled = got.ok || !got.retry;
    if (got.ok) {
      tls = got.tls;
      certDelay = every;
      o.onTls(got.tls);
    } else if (got.retry) {
      certAfter = Date.now() + certDelay;
      certDelay = Math.min(certDelay * 2, 15 * 60_000);
    }
  };

  const loop = () => {
    timer = setTimeout(async () => {
      try { await tick(); } catch {}
      if (!stopped) loop();
    }, every);
    (timer as any).unref?.();
  };
  loop();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
