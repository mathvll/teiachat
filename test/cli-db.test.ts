import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../src/server";
import { SCHEMA_VERSION } from "../src/db";
import { backup, dbCmd, restoreFile, serverUp, stats, validate, listBackups } from "../src/cli/commands/db";
import { launchdPlist, systemdUnit, type ServiceSpec } from "../src/cli/commands/service";
import { checks } from "../src/cli/commands/doctor";
import { parseFlags } from "../src/cli/ui";

const dir = mkdtempSync(join(tmpdir(), "teia-db-"));
const dbFile = join(dir, "live.db");
const PORT = 7821;
let app: ReturnType<typeof createServer>;

async function join_(name: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  const inbox: any[] = [];
  ws.onmessage = (e) => inbox.push(JSON.parse(String(e.data)));
  await new Promise((r) => (ws.onopen = r));
  while (!inbox.some((m) => m.t === "intro")) await Bun.sleep(2);
  ws.send(JSON.stringify({ t: "hello", name }));
  while (!inbox.some((m) => m.t === "welcome")) await Bun.sleep(2);
  return { ws, inbox, send: (o: object) => ws.send(JSON.stringify(o)) };
}

beforeAll(() => {
  process.env.TEIA_DB = dbFile;
  process.env.TEIA_PORT = String(PORT);
  app = createServer({ port: PORT, hostname: "127.0.0.1", dbPath: dbFile, rate: false, identify: async () => null });
});
afterAll(() => {
  try { app.stop(); } catch {}
  rmSync(dir, { recursive: true, force: true });
  delete process.env.TEIA_DB;
  delete process.env.TEIA_PORT;
});

test("backup is consistent while the server keeps writing", async () => {
  const a = await join_("Ana");
  const b = await join_("Beto");
  let writing = true;
  const writer = (async () => {
    let i = 0;
    while (writing) { a.send({ t: "send", text: `m${i++}` }); await Bun.sleep(1); }
  })();
  await Bun.sleep(80);
  const out = backup(dbFile, join(dir, "during.db"));
  await Bun.sleep(40);
  writing = false;
  await writer;

  validate(out); // integrity_check ok + teiachat tables
  const s = stats(out);
  expect(s.users).toBe(2);
  expect(s.devices).toBe(2);
  expect(s.messages).toBeGreaterThan(0);
  expect(s.schema).toBe(SCHEMA_VERSION);
  a.ws.close();
  b.ws.close();
});

test("stats counts users, devices, messages and deletions", async () => {
  const c = await join_("Carla");
  c.send({ t: "send", text: "vai sumir" });
  await Bun.sleep(50);
  const msg = c.inbox.filter((m) => m.t === "msg").at(-1).msg;
  c.send({ t: "delete", id: msg.id });
  await Bun.sleep(50);
  const s = stats(dbFile);
  expect(s.users).toBe(3);
  expect(s.devices).toBe(3);
  expect(s.deleted).toBe(1);
  expect(s.newest).not.toBeNull();
  c.ws.close();
});

test("restore refuses while the server is up, works after it stops", async () => {
  const snap = backup(dbFile, join(dir, "snap.db"));
  const before = stats(snap).messages;
  expect(await serverUp(PORT)).toBe(true);
  const refused = await dbCmd(parseFlags(["restore", snap, "--yes"]));
  expect(refused).toBe(1);

  app.stop();
  expect(await serverUp(PORT)).toBe(false);
  const code = await dbCmd(parseFlags(["restore", snap, "--yes"]));
  expect(code).toBe(0);
  expect(stats(dbFile).messages).toBe(before);
  expect(existsSync(dbFile + "-wal")).toBe(false);
});

test("restore validates the file", async () => {
  const junk = join(dir, "junk.db");
  await Bun.write(junk, "not sqlite at all");
  expect(() => restoreFile(junk, join(dir, "x.db"))).toThrow("não é um arquivo SQLite");
});

test("db list finds backups", () => {
  const list = listBackups(dir);
  expect(list.map((b) => b.name)).toContain("snap.db");
});

test("service files: launchd plist and systemd unit", () => {
  const spec: ServiceSpec = {
    program: ["/Users/m/.bun/bin/bun", "/Users/m/repos/dev/teia chat/src/cli/index.ts", "start", "--plain"],
    cwd: "/Users/m/repos/dev/teia chat",
    logOut: "/Users/m/repos/dev/teia chat/data/logs/teiachat.log",
    logErr: "/Users/m/repos/dev/teia chat/data/logs/teiachat.err",
    path: "/opt/homebrew/bin:/usr/bin:/bin",
  };
  const plist = launchdPlist(spec);
  expect(plist).toContain("<string>dev.teiachat</string>");
  expect(plist).toContain("<string>/Users/m/repos/dev/teia chat/src/cli/index.ts</string>");
  expect(plist).toContain("<key>KeepAlive</key><true/>");
  expect(plist).toContain("teiachat.err");
  const unit = systemdUnit(spec);
  expect(unit).toContain('ExecStart=/Users/m/.bun/bin/bun "/Users/m/repos/dev/teia chat/src/cli/index.ts" start --plain');
  expect(unit).toContain("WantedBy=default.target");
});

test("doctor checks run without throwing", async () => {
  const all = checks();
  for (const [name, fn] of Object.entries(all)) {
    const c = await fn();
    expect(["ok", "warn", "fail", "skip"]).toContain(c.status);
    expect(typeof c.detail).toBe("string");
    if (name === "banco") expect(c.status).toBe("ok");
  }
});
