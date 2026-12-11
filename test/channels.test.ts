import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../src/server";
import { channelKey } from "../src/db";
import { clearHost, readHost, setHost } from "../src/cli/commands/anfitriao";
import type { Tailnet } from "../src/tailscale";

let app: ReturnType<typeof createServer>;
let url = "";
let dir = "";
let dbFile = "";
let nextIdentity: Tailnet | null = null;

const ts = (login: string, host = login.split("@")[0]!): Tailnet => ({
  login, displayName: login.split("@")[0]!, picture: null, node: `${host}.tail1.ts.net`, host, os: "macOS",
});

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "teia-ch-"));
  dbFile = join(dir, "t.db");
  app = createServer({
    port: 0, hostname: "127.0.0.1", dbPath: dbFile, rate: false, watchMs: 50,
    identify: async () => nextIdentity, autoHost: "dono@x.com",
  });
  url = `ws://127.0.0.1:${app.server.port}/ws`;
});
afterAll(() => {
  app.stop();
  rmSync(dir, { recursive: true, force: true });
});

/** Joined client with a frame queue; `req` sends with a ref and resolves on ok / rejects on error. */
async function client(identity: Tailnet | null, name = identity?.displayName ?? "anon") {
  nextIdentity = identity;
  const ws = new WebSocket(url);
  const inbox: any[] = [];
  ws.onmessage = (e) => inbox.push(JSON.parse(String(e.data)));
  await new Promise((r) => (ws.onopen = r));
  const next = async (t: string, ms = 1500, where?: (m: any) => boolean) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const i = inbox.findIndex((m) => m.t === t && (!where || where(m)));
      if (i > -1) return inbox.splice(i, 1)[0];
      await Bun.sleep(5);
    }
    throw new Error(`timeout waiting for ${t} (${name})`);
  };
  /** True if a frame of this type shows up within `ms`. */
  const gets = async (t: string, ms = 150) => next(t, ms).then(() => true, () => false);
  let ref = 0;
  const req = async (o: object) => {
    const r = ++ref;
    ws.send(JSON.stringify({ ...o, ref: r }));
    const end = Date.now() + 1500;
    while (Date.now() < end) {
      const i = inbox.findIndex((m) => (m.t === "ok" || m.t === "error") && m.ref === r);
      if (i > -1) {
        const m = inbox.splice(i, 1)[0];
        if (m.t === "error") throw Object.assign(new Error(m.msg), { code: m.code });
        return m;
      }
      await Bun.sleep(5);
    }
    throw new Error("no reply");
  };
  await next("intro");
  ws.send(JSON.stringify({ t: "hello", name }));
  const welcome = await next("welcome");
  return { ws, next, gets, req, welcome, me: welcome.me, send: (o: object) => ws.send(JSON.stringify(o)) };
}

const code = (p: Promise<unknown>) => p.then(() => "ok", (e) => e.code);

test("channel names are unique ignoring case, accents and spacing", () => {
  expect(channelKey("Projétos  Novos")).toBe(channelKey("projetos-novos"));
  expect(channelKey("  ##  ")).toBe("##");
});

test("the machine's Tailscale login is the Anfitrião on every device; only it creates channels", async () => {
  const host = await client(ts("dono@x.com", "mac"));
  expect(host.welcome.roles.anfitriao).toBe(host.me.id);
  expect(host.welcome.channels.map((c: any) => c.id)).toEqual(["geral"]);
  const phone = await client(ts("dono@x.com", "iphone"));
  expect(phone.me.id).toBe(host.me.id);
  expect(phone.welcome.roles.anfitriao).toBe(host.me.id);

  const ana = await client(ts("ana@x.com"));
  expect(await code(ana.req({ t: "channel.create", name: "festa" }))).toBe("forbidden");

  // public: everyone sees it, including people who join later
  const pub = (await host.req({ t: "channel.create", name: "Projetos" })).channel;
  expect(pub).toMatchObject({ kind: "public", name: "Projetos", members: null });
  expect((await ana.next("channel")).channel.id).toBe(pub.id);
  expect(await code(host.req({ t: "channel.create", name: "projétos" }))).toBe("exists");
  const late = await client(ts("late@x.com"));
  expect(late.welcome.channels.map((c: any) => c.id)).toContain(pub.id);

  ana.send({ t: "send", channelId: pub.id, text: "oi projetos" });
  expect((await late.next("msg")).msg).toMatchObject({ channelId: pub.id, text: "oi projetos" });
  const hist = await late.req({ t: "history", channelId: pub.id });
  expect(hist).toBeTruthy();
  const page = await late.next("history");
  expect(page.channelId).toBe(pub.id);
  expect(page.messages.map((m: any) => m.text)).toEqual(["oi projetos"]);

  // geral didn't get it
  const geral = await late.req({ t: "history" }).then(() => late.next("history"));
  expect(geral.messages.some((m: any) => m.text === "oi projetos")).toBe(false);
  for (const c of [host, phone, ana, late]) c.ws.close();
});

test("private channels: only members see, read, receive or write", async () => {
  const host = await client(ts("dono@x.com", "mac"));
  const bia = await client(ts("bia@x.com"));
  const caio = await client(ts("caio@x.com"));
  const ch = (await host.req({ t: "channel.create", name: "diretoria", members: [bia.me.id] })).channel;
  expect(ch.kind).toBe("private");
  expect(ch.members.sort()).toEqual([host.me.id, bia.me.id].sort());
  expect((await bia.next("channel")).channel.id).toBe(ch.id);
  expect(await caio.gets("channel")).toBe(false);

  bia.send({ t: "send", channelId: ch.id, text: "só nós" });
  expect((await host.next("msg")).msg.text).toBe("só nós");
  expect(await caio.gets("msg")).toBe(false);
  expect(await code(caio.req({ t: "send", channelId: ch.id, text: "intruso" }))).toBe("forbidden");
  expect(await code(caio.req({ t: "history", channelId: ch.id }))).toBe("forbidden");

  // a reconnect lists it only for members
  const caio2 = await client(ts("caio@x.com"));
  expect(caio2.welcome.channels.some((c: any) => c.id === ch.id)).toBe(false);
  const bia2 = await client(ts("bia@x.com"));
  expect(bia2.welcome.channels.some((c: any) => c.id === ch.id)).toBe(true);

  expect(await code(host.req({ t: "channel.create", name: "vazio", members: [host.me.id] }))).toBe("no_members");
  for (const c of [host, bia, caio, caio2, bia2]) c.ws.close();
});

test("1x1: anyone opens one (idempotent); the Anfitrião can bridge two others without joining it", async () => {
  const host = await client(ts("dono@x.com", "mac"));
  const dani = await client(ts("dani@x.com"));
  const edu = await client(ts("edu@x.com"));
  const fe = await client(ts("fe@x.com"));

  const r1 = await dani.req({ t: "dm.open", userId: edu.me.id });
  expect(r1.created).toBe(true);
  expect(r1.channel).toMatchObject({ kind: "dm", name: null });
  expect((await edu.next("channel")).channel.id).toBe(r1.channel.id);
  const r2 = await edu.req({ t: "dm.open", userId: dani.me.id });
  expect(r2.created).toBe(false);
  expect(r2.channel.id).toBe(r1.channel.id);

  dani.send({ t: "send", channelId: r1.channel.id, text: "psiu" });
  expect((await edu.next("msg")).msg.text).toBe("psiu");
  expect(await fe.gets("msg")).toBe(false);
  expect(await host.gets("msg")).toBe(false);

  expect(await code(fe.req({ t: "dm.open", from: dani.me.id, userId: edu.me.id }))).toBe("forbidden");
  expect(await code(fe.req({ t: "dm.open", userId: fe.me.id }))).toBe("bad_dm");

  const bridge = await host.req({ t: "dm.open", from: dani.me.id, userId: fe.me.id });
  expect(bridge.channel.members.sort()).toEqual([dani.me.id, fe.me.id].sort());
  expect((await fe.next("channel")).channel.id).toBe(bridge.channel.id);
  expect(await code(host.req({ t: "send", channelId: bridge.channel.id, text: "x" }))).toBe("forbidden");

  // typing stays inside the conversation
  dani.send({ t: "typing", channelId: r1.channel.id });
  expect((await edu.next("typing")).channelId).toBe(r1.channel.id);
  expect(await fe.gets("typing")).toBe(false);
  for (const c of [host, dani, edu, fe]) c.ws.close();
});

test("Anfitrião changed from another process (CLI) while running: one at a time, applied live", async () => {
  const host = await client(ts("dono@x.com", "mac"));
  const gabi = await client(ts("gabi@x.com"));

  // another terminal: teiachat anfitriao set gabi@x.com
  expect(setHost(dbFile, "gabi@x.com")).toMatchObject({ subject: "login:gabi@x.com", name: "gabi" });
  expect((await gabi.next("roles", 1500)).roles.anfitriao).toBe(gabi.me.id);
  expect(await code(host.req({ t: "channel.create", name: "nao-pode" }))).toBe("forbidden");
  expect((await gabi.req({ t: "channel.create", name: "da-gabi" })).channel.name).toBe("da-gabi");
  expect(readHost(dbFile, "dono@x.com")).toMatchObject({ manual: "login:gabi@x.com", user: { id: gabi.me.id } });

  // by name, replacing gabi
  expect(setHost(dbFile, "dono")).toMatchObject({ subject: `user:${host.me.id}` });
  expect((await gabi.next("roles", 1500)).roles.anfitriao).toBe(host.me.id);

  // someone who never joined: pending until they arrive
  setHost(dbFile, "novo@x.com");
  const roleIs = (id: string | null) => (m: any) => m.roles.anfitriao === id;
  expect((await host.next("roles", 1500, roleIs(null))).roles.anfitriao).toBeNull();
  const novo = await client(ts("novo@x.com"));
  expect(novo.welcome.roles.anfitriao).toBe(novo.me.id);
  expect((await host.next("roles", 1500, roleIs(novo.me.id))).roles.anfitriao).toBe(novo.me.id);

  // back to automatic (this machine's login)
  clearHost(dbFile);
  expect((await host.next("roles", 1500, roleIs(host.me.id))).roles.anfitriao).toBe(host.me.id);

  expect(setHost(dbFile, "ninguem com esse nome")).toHaveProperty("error");
  for (const c of [host, gabi, novo]) c.ws.close();
});

test("migration v4 → v5 puts every existing message in geral", () => {
  const f = join(dir, "v4.db");
  const v = createServer({ port: 0, hostname: "127.0.0.1", dbPath: f, rate: false, identify: async () => null });
  v.stop();
  // roll it back to a v4 shape with a message, then reopen
  const raw = new Database(f);
  raw.exec(`DROP TABLE roles; DROP TABLE channel_members; DROP TABLE channels; DROP INDEX messages_channel;
    ALTER TABLE messages DROP COLUMN channel_id;
    INSERT INTO users (id, name, color, created_at) VALUES ('u1', 'Velho', '#000', 1);
    INSERT INTO messages (user_id, text, created_at) VALUES ('u1', 'antiga', 1);
    PRAGMA user_version = 4;`);
  raw.close();
  const again = createServer({ port: 0, hostname: "127.0.0.1", dbPath: f, rate: false, identify: async () => null });
  try {
    expect(again.db.latest("geral", 10).map((m) => m.text)).toEqual(["antiga"]);
    expect(again.db.channelsFor("u1").map((c) => c.id)).toEqual(["geral"]);
  } finally {
    again.stop();
  }
});
