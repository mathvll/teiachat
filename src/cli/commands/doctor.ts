// teia doctor — full diagnosis with a one-line fix for every problem.
import { Database } from "bun:sqlite";
import { existsSync, statfsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { listAddrs } from "../../net";
import { tailscaleCert, tailscaleStatus } from "../../tailscale";
import { HTTPS_ADMIN_URL, certExpiry, planHttps } from "../../https";
import { dbPath, loadConfig, projectRoot } from "../config";
import { type Flags, type Task, type TaskStatus, exec, parallel, pc, printJson, sym } from "../ui";
import { EXPECTED_SCHEMA } from "./db";
import { CLI } from "../../runtime";

type Check = { status: TaskStatus; detail: string; fix?: string };
const okc = (detail: string): Check => ({ status: "ok", detail });
const warn = (detail: string, fix?: string): Check => ({ status: "warn", detail, fix });
const failc = (detail: string, fix?: string): Check => ({ status: "fail", detail, fix });
const info = (detail: string): Check => ({ status: "skip", detail });

const semverGte = (a: string, b: string) => {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return true;
};

export function checks(): Record<string, () => Promise<Check>> {
  const root = projectRoot();
  const cfg = loadConfig();
  const db = dbPath(cfg);
  return {
    bun: async () => {
      const v = Bun.version;
      if (!semverGte(v, "1.2.0")) return failc(`bun ${v} (mínimo 1.2)`, "bun upgrade");
      const deps = existsSync(join(root, "node_modules", "@clack", "prompts")) || !existsSync(join(root, "package.json"));
      return deps ? okc(`bun ${v}`) : warn(`bun ${v} · dependências ausentes`, "bun install");
    },

    porta: async () => {
      try {
        const r = await fetch(`http://127.0.0.1:${cfg.port}/healthz`, { signal: AbortSignal.timeout(800) });
        const j: any = await r.json().catch(() => ({}));
        if (j?.version) return okc(`${cfg.port} · teiachat v${j.version} rodando (${j.online} online)`);
        return failc(`${cfg.port} ocupada por outro programa`, `lsof -i :${cfg.port}  ou  ${CLI} start --port <outra>`);
      } catch {
        // nothing answering HTTP: free, or something non-HTTP holds it
        try {
          const s = Bun.listen({ hostname: "0.0.0.0", port: cfg.port, socket: { data() {} } });
          s.stop(true);
          return info(`${cfg.port} livre (servidor parado)`);
        } catch {
          return failc(`${cfg.port} ocupada por outro programa`, `lsof -i :${cfg.port}  ou  ${CLI} start --port <outra>`);
        }
      }
    },

    tailscale: async () => {
      const t = await tailscaleStatus();
      if (!t.installed) return warn("não instalada — só LAN, sem identidade automática", "https://tailscale.com/download");
      if (!t.running || !t.ip) return warn("instalada mas desconectada", "tailscale up");
      return okc(`${t.login ?? "?"} · ${t.host} · ${t.ip}${t.version ? ` · v${t.version}` : ""}`);
    },

    https: async () => {
      if (cfg.https === "off") return info("desligado (https: off na configuração)");
      const t = await tailscaleStatus();
      const bind = cfg.host === "all" ? "0.0.0.0" : cfg.host === "local" ? "127.0.0.1" : cfg.host === "tailnet" ? (t.ip ?? "") : cfg.host;
      const plan = planHttps(cfg.https, bind, t);
      const bad = cfg.https === "on" ? failc : warn;
      if ("skip" in plan) {
        const fix = /desativados/.test(plan.skip) ? `${HTTPS_ADMIN_URL} → ative MagicDNS e HTTPS Certificates`
          : /local/.test(plan.skip) ? `${CLI} setup  (escolha all ou tailnet)`
          : /Tailscale/.test(plan.skip) ? "tailscale up" : undefined;
        return /local|não encontrada/.test(plan.skip) ? info(plan.skip) : bad(plan.skip, fix);
      }
      const got = await tailscaleCert(plan.domain);
      if ("error" in got) return bad(`não consegui o certificado: ${got.error}`, process.platform === "linux" ? "sudo tailscale set --operator=$USER" : undefined);
      const until = certExpiry(got.cert);
      return okc(`https://${plan.domain}:${cfg.httpsPort}${until ? ` · certificado até ${until.toLocaleDateString("pt-BR")}` : ""}`);
    },

    firewall: async () => {
      if (process.platform !== "darwin") return info(`${process.platform}: verifique o firewall do sistema se a LAN não conectar`);
      const fw = "/usr/libexec/ApplicationFirewall/socketfilterfw";
      const g = await exec([fw, "--getglobalstate"]);
      if (g.code !== 0) return info("não consegui ler o estado do firewall");
      if (/disabled|State = 0/i.test(g.stdout)) return okc("desligado");
      const block = await exec([fw, "--getblockall"]);
      if (/enabled|ON/i.test(block.stdout) && !/DISABLED/i.test(block.stdout))
        return failc("ligado e bloqueando TODAS as conexões de entrada", "Ajustes → Rede → Firewall → Opções: desmarque 'Bloquear todas as conexões'");
      return warn("ligado — permita o bun/teiachat quando o macOS perguntar", "Ajustes → Rede → Firewall → Opções → adicione o bun/teiachat");
    },

    lan: async () => {
      const a = listAddrs().filter((x) => x.kind !== "loopback");
      if (!a.length) return warn("sem rede (nenhum IP além do localhost)", "conecte-se a uma rede");
      return okc(a.map((x) => `${x.address} ${pc.dim(`(${x.iface}${x.kind === "tailnet" ? ", tailnet" : ""})`)}`).join(" · "));
    },

    banco: async () => {
      if (!existsSync(db)) return info(`ainda não existe (${cfg.db}) — é criado no primeiro start`);
      const size = statSync(db).size;
      const h = new Database(db, { readonly: true });
      try {
        const ok = (h.query("PRAGMA integrity_check").get() as any)?.integrity_check;
        const v = Number((h.query("PRAGMA user_version").get() as any).user_version);
        if (ok !== "ok") return failc(`corrompido: ${ok}`, `${CLI} db list  →  ${CLI} db restore <backup>`);
        const kb = `${(size / 1024).toFixed(0)} KB`;
        if (v < EXPECTED_SCHEMA) return warn(`${kb} · schema v${v} (atual v${EXPECTED_SCHEMA})`, `migra sozinho no próximo ${CLI} start (faça ${CLI} db backup antes)`);
        if (v > EXPECTED_SCHEMA) return failc(`${kb} · schema v${v} é mais novo que este teiachat`, "atualize o teiachat");
        return okc(`${kb} · schema v${v} · íntegro`);
      } finally {
        h.close();
      }
    },

    disco: async () => {
      let dir = dirname(db);
      while (!existsSync(dir) && dir !== dirname(dir)) dir = dirname(dir);
      try {
        const s = statfsSync(dir);
        const free = s.bavail * s.bsize;
        const gb = free / 1024 ** 3;
        const txt = gb >= 1 ? `${gb.toFixed(1)} GB livres` : `${(free / 1024 ** 2).toFixed(0)} MB livres`;
        return free < 200 * 1024 ** 2 ? warn(txt, "libere espaço em disco") : okc(txt);
      } catch {
        return info("não consegui medir");
      }
    },

    "git hooks": async () => {
      if (!existsSync(join(root, ".git"))) return info("não é um repo git");
      const r = await exec(["git", "config", "core.hooksPath"], { cwd: root });
      return r.stdout.trim() === ".githooks" ? okc("ativos (.githooks)") : warn("desligados — push não está protegido", "git config core.hooksPath .githooks");
    },

    publicação: async () => {
      if (existsSync(join(root, ".publish-lock"))) return info("congelada (.publish-lock presente) — ver PUBLISHING.md");
      return existsSync(join(root, "package.json")) ? okc("liberada") : info("—");
    },
  };
}

export async function doctor(f: Flags): Promise<number> {
  const all = checks();
  const found: Record<string, Check> = {};
  if (!f.json) console.log(`\n  ${pc.bold("🕸  teiachat doctor")}\n`);

  const tasks: Task[] = Object.entries(all).map(([title, fn]) => ({
    title,
    run: async () => {
      const c = await fn().catch((e: any) => failc(String(e?.message ?? e)));
      found[title] = c;
      if (c.status === "fail") throw new Error(c.detail);
      return { status: c.status, detail: c.detail };
    },
  }));

  if (f.json) {
    await Promise.all(tasks.map((t) => t.run(() => {}).catch(() => {})));
    const list = Object.keys(all).map((k) => ({ check: k, ...found[k]! }));
    const ok = !list.some((c) => c.status === "fail");
    printJson({ ok, checks: list.map((c) => ({ ...c, detail: c.detail.replace(/\x1b\[[0-9;]*m/g, "") })) });
    return ok ? 0 : 1;
  }

  const results = await parallel(tasks);
  const hints = Object.entries(found).filter(([, c]) => c.fix && c.status !== "ok");
  if (hints.length) {
    console.log(`\n  ${pc.bold("como resolver")}`);
    for (const [k, c] of hints) console.log(`  ${c.status === "fail" ? sym.fail : sym.warn} ${k}: ${pc.cyan(c.fix!)}`);
  }
  const fails = results.filter((r) => r.status === "fail").length;
  const warns = results.filter((r) => r.status === "warn").length;
  console.log(`\n  ${fails ? sym.fail : warns ? sym.warn : sym.ok} ${fails ? `${fails} problema(s)` : warns ? `ok, com ${warns} aviso(s)` : "tudo certo"}\n`);
  return fails ? 1 : 0;
}
