#!/usr/bin/env bun
// End-to-end check of an installed teiachat binary, as a person would use it: start, two people chat, backup, stop.
// Usage: bun scripts/smoke.ts <path/to/teiachat[.exe]> [expected version]
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const exe = resolve(Bun.argv[2] ?? "");
const want = Bun.argv[3];
const PORT = 7871;
const base = `http://127.0.0.1:${PORT}`;
const cwd = mkdtempSync(join(tmpdir(), "teia-smoke-"));
const env = { ...process.env, TEIA_PORT: String(PORT) };

const ok = (m: string) => console.log(`  ✓ ${m}`);
function must(cond: unknown, m: string): asserts cond {
  if (!cond) throw new Error(m);
}
async function cli(...args: string[]) {
  const p = Bun.spawn([exe, ...args], { cwd, env, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out: out.trim(), err: err.trim(), code };
}
const up = () => fetch(`${base}/healthz`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false);

async function person(name: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  const inbox: any[] = [];
  ws.onmessage = (e) => inbox.push(JSON.parse(String(e.data)));
  const next = async (t: string) => {
    for (let i = 0; i < 500; i++) {
      const k = inbox.findIndex((m) => m.t === t);
      if (k > -1) return inbox.splice(k, 1)[0];
      await Bun.sleep(10);
    }
    throw new Error(`${name}: esperando "${t}"`);
  };
  await next("intro");
  ws.send(JSON.stringify({ t: "hello", name }));
  await next("welcome");
  return { ws, next };
}

let server: ReturnType<typeof Bun.spawn> | null = null;
let failed = false;
try {
  const v = await cli("--version");
  must(v.code === 0 && v.out, `--version falhou: ${v.err}`);
  must(!want || v.out === want, `versão ${v.out}, esperada ${want}`);
  ok(`teiachat ${v.out} (${process.platform}/${process.arch})`);

  server = Bun.spawn([exe, "start", "--plain", "--host", "all"], { cwd, env, stdout: "inherit", stderr: "inherit" });
  for (let i = 0; i < 100 && !(await up()); i++) await Bun.sleep(150);
  must(await up(), "o servidor não subiu");
  ok("servidor no ar");

  const html = await (await fetch(base)).text();
  const files = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]!);
  must(files.length > 3, "página inicial sem arquivos");
  for (const f of files) must((await fetch(base + f)).ok, `${f} não foi servido`);
  ok(`página e ${files.length} arquivos servidos`);

  const [a, b] = [await person("Ana"), await person("Bia")];
  a.ws.send(JSON.stringify({ t: "send", text: "olá, ação 🕸" }));
  must((await b.next("msg")).msg.text === "olá, ação 🕸", "mensagem chegou diferente");
  a.ws.close(); b.ws.close();
  ok("duas pessoas conversaram");

  const bk = await cli("db", "backup", "--json");
  must(bk.code === 0 && readdirSync(join(cwd, "data", "backups")).length, `backup falhou: ${bk.out} ${bk.err}`);
  ok("backup com o servidor rodando");

  const st = await cli("stop", "--json");
  must(st.code === 0 && !(await up()), `stop falhou: ${st.out} ${st.err}`);
  await server.exited;
  ok("teiachat stop");
} catch (e: any) {
  failed = true;
  console.error(`  ✗ ${e?.message ?? e}`);
  server?.kill();
  await server?.exited;
}
try { rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
process.exit(failed ? 1 : 0);
