// teia stop / teiachat stop — stops the teiachat server running on this machine (terminal, background or service).
import { loadConfig } from "../config";
import { exec, opt, pc, printJson, sym, type Flags } from "../ui";
import { serviceStatus, stopServiceNow } from "./service";
import { CLI } from "../../runtime";

type Health = { ok: boolean; version?: string };

async function health(port: number): Promise<Health> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1500) });
    const j: any = await r.json();
    return { ok: !!j.ok, version: j.version };
  } catch {
    return { ok: false };
  }
}

/** PIDs listening on a TCP port (macOS/Linux: lsof, then ss; Windows: netstat). */
export async function listeners(port: number): Promise<number[]> {
  const pids = new Set<number>();
  if (process.platform === "win32") {
    const r = await exec(["netstat", "-ano", "-p", "TCP"]);
    for (const line of r.stdout.split(/\r?\n/)) {
      const m = line.match(/^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)/i);
      if (m && Number(m[1]) === port) pids.add(Number(m[2]));
    }
    return [...pids];
  }
  const l = await exec(["lsof", "-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"]);
  for (const x of l.stdout.split(/\s+/)) if (/^\d+$/.test(x)) pids.add(Number(x));
  if (!pids.size && process.platform === "linux") {
    const s = await exec(["ss", "-ltnpH", `sport = :${port}`]);
    for (const m of s.stdout.matchAll(/pid=(\d+)/g)) pids.add(Number(m[1]));
  }
  pids.delete(process.pid);
  return [...pids];
}

async function waitDown(port: number, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!(await health(port)).ok) return true;
    await Bun.sleep(200);
  }
  return !(await health(port)).ok;
}

function kill(pid: number, signal: "SIGTERM" | "SIGKILL"): boolean {
  if (process.platform === "win32") {
    // Without /F taskkill only asks windows to close, and a console program has none. SQLite (WAL) survives it.
    return Bun.spawnSync(["taskkill", "/PID", String(pid), "/F"]).exitCode === 0;
  }
  try { process.kill(pid, signal); return true; } catch { return false; }
}

export async function stop(f: Flags): Promise<number> {
  const port = Number(opt(f.raw, "port") ?? loadConfig().port);
  const force = f.rest.includes("--force");
  const out = (r: Record<string, unknown>, code: number, line: string) => {
    if (f.json) printJson({ port, ...r });
    else console.log(line);
    return code;
  };

  const h = await health(port);
  const pids = await listeners(port);

  if (!h.ok) {
    if (pids.length) {
      return out({ stopped: false, reason: "not-teiachat", pids }, 1,
        `  ${sym.warn} a porta ${port} está em uso por outro programa (pid ${pids.join(", ")}) — não é o teiachat, nada foi feito`);
    }
    return out({ stopped: false, reason: "not-running" }, 0, `  ${sym.skip} nenhum teiachat rodando na porta ${port}`);
  }

  // Started at login by launchd/systemd? Killing it would just make it restart (KeepAlive) → stop the service.
  const svc = await serviceStatus().catch(() => null);
  if (svc?.running && (svc.pid == null || pids.includes(svc.pid))) {
    await stopServiceNow();
    const down = await waitDown(port, 5000);
    return out({ stopped: down, via: "service", version: h.version }, down ? 0 : 1, down
      ? `  ${sym.ok} teiachat v${h.version} parado ${pc.dim("(serviço do login — volta no próximo login; para remover: " + CLI + " service uninstall)")}`
      : `  ${sym.fail} o serviço não parou — veja ${CLI} service status`);
  }

  if (!pids.length) {
    return out({ stopped: false, reason: "pid-not-found" }, 1,
      `  ${sym.fail} o teiachat responde na porta ${port}, mas não achei o processo (lsof indisponível?)`);
  }

  for (const pid of pids) kill(pid, "SIGTERM");
  let down = await waitDown(port, 5000);
  if (!down && force) {
    for (const pid of pids) kill(pid, "SIGKILL");
    down = await waitDown(port, 2000);
  }
  return out({ stopped: down, via: "signal", pids, version: h.version }, down ? 0 : 1, down
    ? `  ${sym.ok} teiachat v${h.version} parado ${pc.dim(`(pid ${pids.join(", ")})`)}`
    : `  ${sym.fail} não parou em 5s — tente ${CLI} stop --force`);
}
