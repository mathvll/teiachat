import { expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { listeners, stop } from "../src/cli/commands/stop";
import { parseFlags } from "../src/cli/ui";

const root = resolve(import.meta.dir, "..");
const up = async (port: number) => {
  try { return (await fetch(`http://127.0.0.1:${port}/healthz`)).ok; } catch { return false; }
};
async function waitUp(port: number) {
  for (let i = 0; i < 50 && !(await up(port)); i++) await Bun.sleep(100);
  return up(port);
}

test("stop: stops a teiachat started in the background", async () => {
  const port = 7861;
  const proc = Bun.spawn(["bun", join(root, "src/cli/index.ts"), "start", "--plain", "--host", "local", "--port", String(port), "--db", join(tmpdir(), `stop-${Date.now()}.db`)], { stdout: "ignore", stderr: "ignore" });
  expect(await waitUp(port)).toBe(true);
  expect((await listeners(port)).length).toBeGreaterThan(0);

  const code = await stop(parseFlags(["--port", String(port), "--json"]));
  expect(code).toBe(0);
  expect(await up(port)).toBe(false);
  await proc.exited;
}, 15000);

test("stop: nothing running is not an error", async () => {
  expect(await stop(parseFlags(["--port", "7862", "--json"]))).toBe(0);
});

test("stop: refuses to kill a program that isn't teiachat", async () => {
  // a separate process (stop() never targets its own pid)
  const other = Bun.spawn(["bun", "-e", `Bun.serve({ port: 7863, hostname: "127.0.0.1", fetch: () => new Response("not teiachat") })`], { stdout: "ignore", stderr: "ignore" });
  try {
    for (let i = 0; i < 50; i++) { try { await fetch("http://127.0.0.1:7863/"); break; } catch { await Bun.sleep(100); } }
    expect(await stop(parseFlags(["--port", "7863", "--json"]))).toBe(1);
    expect(await (await fetch("http://127.0.0.1:7863/")).text()).toBe("not teiachat"); // untouched
  } finally {
    other.kill();
  }
}, 15000);
