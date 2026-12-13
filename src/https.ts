// HTTPS with the machine's Tailscale certificate (Let's Encrypt, valid in every browser).
// teiachat terminates TLS itself instead of using `tailscale serve`, so it still sees each visitor's
// tailnet IP and identity keeps coming from `tailscale whois`.
import { X509Certificate } from "node:crypto";
import { isTailnetIp } from "./net";
import { tailscaleCert, tailscaleStatus, type CertPair, type TailscaleStatus } from "./tailscale";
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
  if (!ts.running || !ts.dns) return { skip: "Tailscale não está conectada", retry: true };
  const domain = ts.dns.toLowerCase();
  if (!ts.certDomains.map((d) => d.toLowerCase()).includes(domain))
    return { skip: `certificados HTTPS estão desativados na tailnet: ative "HTTPS Certificates" em ${HTTPS_ADMIN_URL}`, retry: true };
  let hostnames: string[];
  if (bindHost === "0.0.0.0" || bindHost === "::") hostnames = ts.ips;
  else if (isTailnetIp(bindHost)) hostnames = [bindHost];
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

export type LateTailscale = {
  mode: HttpsMode;
  bindHost: string;
  port: number;
  /** What the server started with. */
  first: { status: TailscaleStatus; https: HttpsSetup };
  /** This machine's Tailscale login, once known (the default Anfitrião). */
  onLogin: (login: string) => void;
  onTls: (tls: TlsOptions) => void;
  every?: number;
  status?: () => Promise<TailscaleStatus>;
  setup?: typeof setupHttps;
};

/**
 * teiachat can start before Tailscale is connected (at login, after a reboot). Keeps asking until Tailscale
 * answers, then hands over the login and the certificate so nobody has to restart the server. Does nothing when
 * the first attempt already got everything or can't ever work. Returns a function that stops it.
 */
export function waitForTailscale(o: LateTailscale): () => void {
  const every = o.every ?? 15_000;
  const status = o.status ?? tailscaleStatus;
  const setup = o.setup ?? setupHttps;
  let needLogin = o.first.status.installed && !o.first.status.running;
  let needTls = !o.first.https.ok && !!o.first.https.retry;
  let delay = every;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const schedule = () => {
    if (stopped || (!needLogin && !needTls)) return;
    timer = setTimeout(tick, delay);
  };
  const tick = async () => {
    try {
      const ts = await status();
      if (stopped) return;
      if (ts.running && needLogin) {
        needLogin = false;
        if (ts.login) o.onLogin(ts.login);
      }
      if (ts.running && needTls) {
        const got = await setup(o.mode, o.bindHost, o.port, ts);
        if (stopped) return;
        if (got.ok) {
          needTls = false;
          o.onTls(got.tls);
        } else if (!got.retry) needTls = false;
        else delay = Math.min(delay * 2, 15 * 60_000); // Let's Encrypt limits failed attempts
      }
    } catch {}
    schedule();
  };
  schedule();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
