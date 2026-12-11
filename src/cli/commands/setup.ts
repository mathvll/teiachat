// teia setup — dependencies, hooks, folders, Tailscale, types and tests in parallel; then a few questions.
import * as p from "@clack/prompts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tailscaleStatus } from "../../tailscale";
import { projectRoot, loadConfig, saveConfig, configPath } from "../config";
import { type Flags, exec, interactive, parallel, pc, printJson, sym, fmtMs } from "../ui";
import { commands } from "./index";
import { dbPath } from "../config";
import { readHost, setHost, clearHost } from "./anfitriao";

const sha = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex");

export async function setup(f: Flags): Promise<number> {
  const root = projectRoot();
  const skipTests = f.rest.includes("--skip-tests");
  const t0 = performance.now();
  if (!f.json) console.log(`\n  ${pc.bold("🕸  teiachat setup")}\n`);

  const results = await parallel(
    [
      {
        title: "dependências",
        run: async (u) => {
          // Skip `bun install` when package.json + bun.lock didn't change since the last successful run.
          const lock = ["package.json", "bun.lock"].map((x) => { try { return readFileSync(join(root, x), "utf8"); } catch { return ""; } }).join("\n");
          const stamp = join(root, "node_modules", ".teia-deps");
          const want = sha(lock);
          if (existsSync(stamp) && readFileSync(stamp, "utf8") === want) return { status: "ok", detail: "em cache" };
          u("bun install…");
          const r = await exec(["bun", "install"], { cwd: root });
          if (r.code !== 0) throw new Error(r.stderr.trim() || "bun install falhou");
          writeFileSync(stamp, want);
          return "instaladas";
        },
      },
      {
        title: "git hooks",
        run: async () => {
          const r = await exec(["git", "config", "core.hooksPath", ".githooks"], { cwd: root });
          return r.code === 0 ? "push bloqueado até decidir o dono" : { status: "skip", detail: "não é um repo git" };
        },
      },
      {
        title: "comando teia",
        run: async () => {
          // `bun link` registers this repo's bin entries globally → `teia` works from any folder.
          const r = await exec(["bun", "link"], { cwd: root });
          if (r.code !== 0) return { status: "warn", detail: "use bun teia (bun link falhou)" };
          return Bun.which("teia") ? "teia disponível no terminal" : { status: "warn", detail: "adicione ~/.bun/bin ao PATH" };
        },
      },
      {
        title: "pastas",
        run: async () => {
          for (const d of ["data", "data/backups", "releases"]) mkdirSync(join(root, d), { recursive: true });
          return "data/ · data/backups/ · releases/";
        },
      },
      {
        title: "tailscale",
        run: async () => {
          const s = await tailscaleStatus();
          if (!s.installed) return { status: "warn", detail: "não encontrada — só LAN, sem identidade automática" };
          if (!s.running || !s.ip) return { status: "warn", detail: "instalada mas desconectada (tailscale up)" };
          return `${s.login ?? "?"} · ${s.host} (${s.ip})`;
        },
      },
      {
        title: "tipos",
        run: async () => {
          const r = await exec(["bun", "x", "tsc", "--noEmit"], { cwd: root });
          if (r.code !== 0) throw new Error((r.stdout || r.stderr).trim().split("\n")[0]);
          return "ok";
        },
      },
      {
        title: "testes",
        run: async (u) => {
          if (skipTests) return { status: "skip", detail: "--skip-tests" };
          u("bun test…");
          const r = await exec(["bun", "test"], { cwd: root });
          const out = r.stdout + r.stderr;
          const pass = out.match(/(\d+) pass/)?.[1] ?? "?";
          const fail = Number(out.match(/(\d+) fail/)?.[1] ?? (r.code ? 1 : 0));
          if (fail) throw new Error(`${fail} falha(s) — rode bun test`);
          return `${pass} passando`;
        },
      },
    ],
    { quiet: f.json },
  );

  const failed = results.filter((r) => r.status === "fail");
  if (f.json) {
    printJson({ ok: !failed.length, ms: Math.round(performance.now() - t0), steps: results });
    return failed.length ? 1 : 0;
  }
  console.log(`\n  ${failed.length ? sym.fail : sym.ok} ${failed.length ? `${failed.length} etapa(s) falharam` : "setup concluído"} ${pc.dim(`em ${fmtMs(performance.now() - t0)}`)}`);
  if (failed.length) return 1;

  if (!interactive(f)) {
    console.log(pc.dim(`\n  próximo: ${pc.cyan("teia start")}\n`));
    return 0;
  }

  // ---------- a few questions (only on a real terminal) ----------
  console.log("");
  const cfg = loadConfig();
  const host = await p.select({
    message: "Quem pode acessar o chat?",
    initialValue: cfg.host,
    options: [
      { value: "all", label: "LAN + tailnet", hint: "padrão — Wi-Fi local e Tailscale" },
      { value: "tailnet", label: "Só a tailnet", hint: "mais seguro; identidade automática para todos" },
      { value: "local", label: "Só este computador", hint: "127.0.0.1" },
    ],
  });
  if (p.isCancel(host)) return 0;
  saveConfig({ host: String(host) });
  p.log.success(`salvo em ${pc.dim(configPath().replace(root + "/", ""))}`);

  // Anfitrião: the machine's Tailscale login by default; on a shared/tagged server pick someone else.
  {
    const ts = await tailscaleStatus();
    const file = dbPath(loadConfig());
    const cur = readHost(file, ts.login);
    const now = cur.manual ? cur.manual.replace(/^login:/, "") : null;
    const pick = await p.select({
      message: "Quem é o Anfitrião (cria canais)?",
      initialValue: now ? "keep" : "auto",
      options: [
        ...(now ? [{ value: "keep", label: `Manter ${cur.user?.name ?? now}`, hint: "definido manualmente" }] : []),
        { value: "auto", label: ts.login ? `Login desta máquina (${ts.login})` : "Automático", hint: ts.login ? "padrão" : "sem Tailscale aqui: ninguém até você escolher" },
        { value: "other", label: "Outra pessoa…", hint: "login da Tailscale ou nome de quem já entrou" },
      ],
    });
    if (p.isCancel(pick)) return 0;
    if (pick === "auto") clearHost(file);
    else if (pick === "other") {
      const who = await p.text({ message: "Login da Tailscale (ex.: voce@gmail.com) ou nome", validate: (v) => (v?.trim() ? undefined : "obrigatório") });
      if (p.isCancel(who)) return 0;
      const r = setHost(file, String(who));
      if ("error" in r) p.log.warn(r.error);
      else p.log.success(`Anfitrião: ${r.name ?? r.subject.replace(/^login:/, "")}`);
    }
  }

  if (process.platform === "darwin" && commands.service) {
    const auto = await p.confirm({ message: "Iniciar o teiachat junto com o Mac (login)?", initialValue: false });
    if (!p.isCancel(auto) && auto) await commands.service.run(["install"]);
  }

  const now = await p.confirm({ message: "Iniciar agora?", initialValue: true });
  if (p.isCancel(now) || !now) {
    p.outro(`quando quiser: ${pc.cyan("teia start")}`);
    return 0;
  }
  return commands.start ? commands.start.run([]) : 0;
}
