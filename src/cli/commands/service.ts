// teia service — start teiachat automatically at login (launchd on macOS, systemd --user on Linux).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { projectRoot } from "../config";
import { type Flags, exec, pc, printJson, sym } from "../ui";
import { IS_COMPILED, CLI } from "../../runtime";

export const LABEL = "dev.teiachat";
const UNIT = "teiachat";
// Same detection as ../index (computed locally to avoid an import cycle).

export type ServiceSpec = {
  program: string[];
  cwd: string;
  logOut: string;
  logErr: string;
  path: string;
};

/** What the service runs: the compiled binary, or bun + the CLI from source. */
export function serviceSpec(root = projectRoot()): ServiceSpec {
  const program = IS_COMPILED
    ? [process.execPath, "start", "--plain"]
    : [process.execPath, join(root, "src", "cli", "index.ts"), "start", "--plain"];
  return {
    program,
    cwd: root,
    logOut: join(root, "data", "logs", "teiachat.log"),
    logErr: join(root, "data", "logs", "teiachat.err"),
    // launchd/systemd start with a minimal PATH; tailscale and bun must be findable.
    path: [join(homedir(), ".bun", "bin"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"),
  };
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function launchdPlist(s: ServiceSpec): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${s.program.map((a) => `    <string>${xml(a)}</string>`).join("\n")}
  </array>
  <key>WorkingDirectory</key><string>${xml(s.cwd)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>${xml(s.path)}</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${xml(s.logOut)}</string>
  <key>StandardErrorPath</key><string>${xml(s.logErr)}</string>
</dict>
</plist>
`;
}

const sq = (a: string) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `"${a.replace(/(["\\$`])/g, "\\$1")}"`);

export function systemdUnit(s: ServiceSpec): string {
  return `[Unit]
Description=teiachat — LAN & tailnet live chat
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${s.cwd}
ExecStart=${s.program.map(sq).join(" ")}
Environment=PATH=${s.path}
Restart=on-failure
RestartSec=5
StandardOutput=append:${s.logOut}
StandardError=append:${s.logErr}

[Install]
WantedBy=default.target
`;
}

const plistPath = () => join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const unitPath = () => join(homedir(), ".config", "systemd", "user", `${UNIT}.service`);
const uid = () => process.getuid?.() ?? 501;

function tail(file: string, n = 8): string[] {
  try { return readFileSync(file, "utf8").trimEnd().split("\n").slice(-n); } catch { return []; }
}

type Status = { platform: string; installed: boolean; running: boolean; pid: number | null; file: string | null; logs: string[] };

export async function serviceStatus(): Promise<Status> {
  const s = serviceSpec();
  if (process.platform === "darwin") {
    const installed = existsSync(plistPath());
    let running = false, pid: number | null = null;
    const r = await exec(["launchctl", "print", `gui/${uid()}/${LABEL}`]);
    if (r.code === 0) {
      running = /state = running/.test(r.stdout);
      pid = Number(r.stdout.match(/\bpid = (\d+)/)?.[1]) || null;
    } else {
      const l = await exec(["launchctl", "list", LABEL]);
      if (l.code === 0) { pid = Number(l.stdout.match(/"PID" = (\d+)/)?.[1]) || null; running = !!pid; }
    }
    return { platform: "macOS (launchd)", installed, running, pid, file: plistPath(), logs: tail(s.logOut) };
  }
  if (process.platform === "linux") {
    const installed = existsSync(unitPath());
    const a = await exec(["systemctl", "--user", "is-active", UNIT]);
    const pidR = await exec(["systemctl", "--user", "show", "-p", "MainPID", "--value", UNIT]);
    const pid = Number(pidR.stdout.trim()) || null;
    return { platform: "Linux (systemd --user)", installed, running: a.stdout.trim() === "active", pid, file: unitPath(), logs: tail(s.logOut) };
  }
  return { platform: process.platform, installed: false, running: false, pid: null, file: null, logs: [] };
}

/** Stop the running service now without uninstalling it (it starts again at the next login). */
export async function stopServiceNow(): Promise<void> {
  if (process.platform === "darwin") await exec(["launchctl", "bootout", `gui/${uid()}/${LABEL}`]);
  else if (process.platform === "linux") await exec(["systemctl", "--user", "stop", UNIT]);
}

async function install(): Promise<string> {
  const s = serviceSpec();
  mkdirSync(join(s.cwd, "data", "logs"), { recursive: true });
  if (process.platform === "darwin") {
    mkdirSync(join(homedir(), "Library", "LaunchAgents"), { recursive: true });
    writeFileSync(plistPath(), launchdPlist(s));
    await exec(["launchctl", "bootout", `gui/${uid()}/${LABEL}`]); // ignore "not loaded"
    let r = await exec(["launchctl", "bootstrap", `gui/${uid()}`, plistPath()]);
    if (r.code !== 0) {
      await exec(["launchctl", "unload", plistPath()]);
      r = await exec(["launchctl", "load", "-w", plistPath()]);
      if (r.code !== 0) throw new Error(`launchctl: ${(r.stderr || r.stdout).trim()}`);
    }
    return plistPath();
  }
  if (process.platform === "linux") {
    if (!Bun.which("systemctl")) throw new Error(`systemd não encontrado — rode ${CLI} start por outro gerenciador (tmux, pm2…)`);
    mkdirSync(join(homedir(), ".config", "systemd", "user"), { recursive: true });
    writeFileSync(unitPath(), systemdUnit(s));
    await exec(["systemctl", "--user", "daemon-reload"]);
    const r = await exec(["systemctl", "--user", "enable", "--now", UNIT]);
    if (r.code !== 0) {
      // roll back so a half-installed unit doesn't linger
      await exec(["systemctl", "--user", "disable", UNIT]);
      rmSync(unitPath(), { force: true });
      rmSync(join(homedir(), ".config", "systemd", "user", "default.target.wants", `${UNIT}.service`), { force: true });
      const why = /Failed to connect to bus|No medium/i.test(r.stderr) ? "systemd --user indisponível (sem sessão de usuário)" : (r.stderr || r.stdout).trim().split("\n").pop();
      throw new Error(`systemctl: ${why}`);
    }
    return unitPath();
  }
  throw new Error("windows");
}

async function uninstall(): Promise<boolean> {
  if (process.platform === "darwin") {
    const had = existsSync(plistPath());
    const r = await exec(["launchctl", "bootout", `gui/${uid()}/${LABEL}`]);
    if (r.code !== 0 && had) await exec(["launchctl", "unload", "-w", plistPath()]);
    rmSync(plistPath(), { force: true });
    return had;
  }
  if (process.platform === "linux") {
    const had = existsSync(unitPath());
    await exec(["systemctl", "--user", "disable", "--now", UNIT]);
    rmSync(unitPath(), { force: true });
    await exec(["systemctl", "--user", "daemon-reload"]);
    return had;
  }
  throw new Error("windows");
}

function windowsHelp() {
  const s = serviceSpec();
  console.log(`
  ${sym.warn} No Windows o início automático é manual (Agendador de Tarefas):

    1. Abra "Agendador de Tarefas" → "Criar Tarefa Básica…"
    2. Disparador: "Ao fazer logon"
    3. Ação: "Iniciar um programa"
         Programa:   ${s.program[0]}
         Argumentos: ${s.program.slice(1).join(" ")}
         Iniciar em: ${s.cwd}

  ${pc.dim("ou no PowerShell:")}
    $a = New-ScheduledTaskAction -Execute "${s.program[0]}" -Argument "${s.program.slice(1).join(" ")}" -WorkingDirectory "${s.cwd}"
    Register-ScheduledTask -TaskName teiachat -Action $a -Trigger (New-ScheduledTaskTrigger -AtLogOn)
`);
}

const HELP = `
  ${pc.cyan(`${CLI} service`)} ${pc.dim("<subcomando>")}  — iniciar o teiachat junto com o login

    install     instala e liga (launchd no macOS, systemd --user no Linux)
    uninstall   desliga e remove
    status      instalado? rodando? pid e últimas linhas do log
    logs [-f]   mostra o log (data/logs/teiachat.log), -f acompanha
`;

export async function serviceCmd(f: Flags): Promise<number> {
  const [sub] = f.rest;
  if (process.platform === "win32" && sub && sub !== "status") { windowsHelp(); return 0; }
  try {
    switch (sub) {
      case "install": {
        const file = await install();
        await Bun.sleep(600);
        const st = await serviceStatus();
        if (f.json) { printJson({ ok: true, ...st, file }); return 0; }
        console.log(`  ${sym.ok} serviço instalado ${pc.dim(file)}`);
        console.log(`  ${st.running ? sym.ok : sym.warn} ${st.running ? `rodando (pid ${st.pid})` : `ainda não está rodando — veja ${CLI} service logs`}`);
        return 0;
      }
      case "uninstall": {
        const had = await uninstall();
        if (f.json) printJson({ ok: true, removed: had });
        else console.log(`  ${had ? sym.ok : sym.skip} ${had ? "serviço removido" : "não estava instalado"}`);
        return 0;
      }
      case "status": {
        const st = await serviceStatus();
        if (f.json) { printJson({ ok: true, ...st }); return 0; }
        console.log(`\n  ${pc.bold("🕸  serviço")} ${pc.dim(st.platform)}`);
        console.log(`  ${st.installed ? sym.ok : sym.skip} ${st.installed ? `instalado ${pc.dim(st.file ?? "")}` : `não instalado — ${pc.cyan(`${CLI} service install`)}`}`);
        if (st.installed) console.log(`  ${st.running ? sym.ok : sym.warn} ${st.running ? `rodando (pid ${st.pid})` : "parado"}`);
        if (st.logs.length) console.log(pc.dim(`\n  últimas linhas do log:\n${st.logs.map((l) => "    " + l).join("\n")}`));
        console.log("");
        return 0;
      }
      case "logs": {
        const s = serviceSpec();
        if (!existsSync(s.logOut)) { console.log(`  ${sym.skip} sem log ainda ${pc.dim(s.logOut)}`); return 0; }
        if (f.rest.includes("-f") || f.raw.includes("--follow")) {
          const files = [s.logOut, s.logErr].filter((x) => existsSync(x));
          const proc = Bun.spawn(["tail", "-n", "40", "-f", ...files], { stdout: "inherit", stderr: "inherit" });
          return await proc.exited;
        }
        console.log(tail(s.logOut, 40).join("\n"));
        const err = tail(s.logErr, 10);
        if (err.length) console.log(pc.red(`\n--- erros ---\n${err.join("\n")}`));
        return 0;
      }
      default:
        console.log(HELP);
        return sub ? 2 : 0;
    }
  } catch (e: any) {
    if (f.json) printJson({ ok: false, error: String(e?.message ?? e) });
    else console.error(`  ${sym.fail} ${e?.message ?? e}`);
    return 1;
  }
}
