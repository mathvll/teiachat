import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createServer } from "../src/server";
import { isTailnetIp } from "../src/net";
import { parseWhois, type Tailnet } from "../src/tailscale";

let app: ReturnType<typeof createServer>;
let url: string;
/** Identity the fake `tailscale whois` returns for the next connection. */
let nextIdentity: Tailnet | null = null;

const ts = (login: string, host: string, os: string): Tailnet => ({
  login, displayName: login.split("@")[0]!, picture: null, node: `${host}.tail1234.ts.net`, host, os,
});

beforeAll(() => {
  app = createServer({
    port: 0, hostname: "127.0.0.1", dbPath: ":memory:", rate: false,
    identify: async () => nextIdentity,
  });
  url = `ws://127.0.0.1:${app.server.port}/ws`;
});
afterAll(() => app.stop());

type Hello = { name?: string; token?: string; device?: string; os?: string; avatar?: string | null };

/** Tiny client: queues incoming frames so tests can await the next one of a given type. */
async function client(hello: Hello = {}, identity: Tailnet | null = null, target = url) {
  nextIdentity = identity;
  const ws = new WebSocket(target);
  const inbox: any[] = [];
  const waiters: { t: string; res: (m: any) => void }[] = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data as string);
    const i = waiters.findIndex((w) => w.t === m.t);
    if (i > -1) waiters.splice(i, 1)[0]!.res(m);
    else inbox.push(m);
  };
  await new Promise((r) => (ws.onopen = r));
  const next = (t: string, ms = 1000) =>
    new Promise<any>((res, rej) => {
      const i = inbox.findIndex((m) => m.t === t);
      if (i > -1) return res(inbox.splice(i, 1)[0]);
      waiters.push({ t, res });
      setTimeout(() => rej(new Error(`timeout waiting for ${t}`)), ms);
    });
  const send = (o: object) => ws.send(JSON.stringify(o));
  const intro = await next("intro");
  send({ t: "hello", ...hello });
  const welcome = await next("welcome");
  return { ws, send, next, intro, welcome, me: welcome.me, device: welcome.device, token: welcome.token as string };
}

test("tailnet ip detection", () => {
  expect(isTailnetIp("100.101.102.103")).toBe(true);
  expect(isTailnetIp("100.63.0.1")).toBe(false);
  expect(isTailnetIp("192.168.0.10")).toBe(false);
  expect(isTailnetIp("fd7a:115c:a1e0::1")).toBe(true);
});

test("parses tailscale whois json", () => {
  const t = parseWhois({
    Node: { Name: "macbook-air.tail1234.ts.net.", Hostinfo: { OS: "macOS" } },
    UserProfile: { LoginName: "Me@Gmail.com", DisplayName: "Matheus", ProfilePicURL: "https://lh3.googleusercontent.com/a/x=s96-c" },
  });
  expect(t).toEqual({
    login: "me@gmail.com", displayName: "Matheus", picture: "https://lh3.googleusercontent.com/a/x=s96-c",
    node: "macbook-air.tail1234.ts.net", host: "macbook-air", os: "macOS",
  });
  const tagged = parseWhois({ Node: { Name: "srv.tail.ts.net.", Tags: ["tag:server"] }, UserProfile: { LoginName: "tagged-devices" } });
  expect(tagged?.login).toBeNull();
});

test("send, reply, edit, delete — broadcast to everyone", async () => {
  const a = await client({ name: "Ana" });
  const b = await client({ name: "Beto" });

  a.send({ t: "send", text: "  oi teia  " });
  const m1 = (await b.next("msg")).msg;
  await a.next("msg");
  expect(m1.text).toBe("oi teia");
  expect(m1.userId).toBe(a.me.id);
  expect(m1.deviceId).toBe(a.device.id);

  b.send({ t: "send", text: "salve", replyTo: m1.id });
  const m2 = (await a.next("msg")).msg;
  await b.next("msg");
  expect(m2.reply).toMatchObject({ id: m1.id, userId: a.me.id, text: "oi teia", deleted: false });

  a.send({ t: "edit", id: m1.id, text: "oi teia (editado)" });
  expect((await b.next("edited")).msg.text).toBe("oi teia (editado)");

  a.send({ t: "delete", id: m1.id });
  expect((await b.next("deleted")).id).toBe(m1.id);
  a.ws.close();
  b.ws.close();
});

test("cannot edit or delete someone else's message", async () => {
  const a = await client({ name: "Ana" });
  const b = await client({ name: "Beto" });
  a.send({ t: "send", text: "minha" });
  const m = (await b.next("msg")).msg;
  b.send({ t: "edit", id: m.id, text: "hackeado" });
  expect((await b.next("error")).code).toBe("forbidden");
  b.send({ t: "delete", id: m.id });
  expect((await b.next("error")).code).toBe("forbidden");
  a.ws.close();
  b.ws.close();
});

test("token keeps identity across reconnects; history persists", async () => {
  const a = await client({ name: "Carla" });
  a.send({ t: "send", text: "persistida" });
  await a.next("msg");
  a.ws.close();
  const again = await client({ token: a.token });
  expect(again.me.id).toBe(a.me.id);
  expect(again.device.id).toBe(a.device.id);
  expect(again.welcome.messages.at(-1).text).toBe("persistida");
  again.ws.close();
});

test("tailnet: one Tailscale login = one user across devices", async () => {
  const mac = await client({ name: "Matheus", device: "macbook-air" }, ts("m@gmail.com", "macbook-air", "macOS"));
  expect(mac.intro.tailnet.login).toBe("m@gmail.com");
  expect(mac.device.label).toBe("macbook-air");

  // iPhone: no token, same login → intro already knows the user, joins as the same person
  const phoneId = ts("m@gmail.com", "iphone-15", "iOS");
  nextIdentity = phoneId;
  const phone = await client({}, phoneId);
  expect(phone.intro.existing?.id).toBe(mac.me.id);
  expect(phone.me.id).toBe(mac.me.id);
  expect(phone.device.id).not.toBe(mac.device.id);
  expect(phone.device).toMatchObject({ label: "iphone-15", os: "iOS" });

  mac.send({ t: "send", text: "Olá" });
  const m1 = (await phone.next("msg")).msg;
  await mac.next("msg");
  phone.send({ t: "send", text: "olá 2" });
  const m2 = (await mac.next("msg")).msg;
  await phone.next("msg");
  expect(m1.userId).toBe(m2.userId);
  expect([m1.deviceId, m2.deviceId]).toEqual([mac.device.id, phone.device.id]);

  // the phone can edit a message sent from the mac (same user)
  phone.send({ t: "edit", id: m1.id, text: "Olá (editado no iPhone)" });
  expect((await mac.next("edited")).msg.text).toBe("Olá (editado no iPhone)");

  // someone else on the tailnet is a different user
  const other = await client({ name: "Lia" }, ts("lia@x.com", "lia-pc", "windows"));
  expect(other.me.id).not.toBe(mac.me.id);
  const p = other.welcome.online.find((o: any) => o.u === mac.me.id);
  expect(p.d.sort()).toEqual([mac.device.id, phone.device.id].sort());

  for (const c of [mac, phone, other]) c.ws.close();
});

test("a second browser (or the https:// address) on the same Tailscale machine reuses its device", async () => {
  const id = ts("reuso@x.com", "mac-reuso", "macOS");
  const first = await client({ name: "Reuso", device: "Meu notebook" }, id);
  first.send({ t: "profile", device: "Notebook do trabalho" });
  await first.next("device");

  // no token (another browser, or the same browser on another address) → same device, its own token
  const second = await client({}, id);
  expect(second.me.id).toBe(first.me.id);
  expect(second.device.id).toBe(first.device.id);
  expect(second.device.label).toBe("Notebook do trabalho");
  expect(second.token).not.toBe(first.token);

  // both tokens keep working
  for (const t of [first.token, second.token]) {
    const again = await client({ token: t }, id);
    expect(again.device.id).toBe(first.device.id);
    again.ws.close();
  }

  // another machine of the same login is still another device
  const phone = await client({}, ts("reuso@x.com", "iphone-reuso", "iOS"));
  expect(phone.me.id).toBe(first.me.id);
  expect(phone.device.id).not.toBe(first.device.id);

  // a tagged machine has no login, so nothing is reused
  const tagged = { ...ts("x@x.com", "servidor", "linux"), login: null };
  const t1 = await client({ name: "a" }, tagged);
  const t2 = await client({ name: "b" }, tagged);
  expect(t2.device.id).not.toBe(t1.device.id);
  for (const c of [first, second, phone, t1, t2]) c.ws.close();
});

test("a local (LAN) identity is merged into the Tailscale account when seen on the tailnet", async () => {
  const owner = await client({ name: "Dono" }, ts("dono@x.com", "notebook", "linux"));
  const lan = await client({ name: "Dono no LAN" }); // same person, came in via 192.168…
  lan.send({ t: "send", text: "mandei pela LAN" });
  const msg = (await lan.next("msg")).msg;
  lan.ws.close();

  const back = await client({ token: lan.token }, ts("dono@x.com", "celular", "android"));
  expect(back.me.id).toBe(owner.me.id);
  expect(back.welcome.messages.find((x: any) => x.id === msg.id).userId).toBe(owner.me.id);
  await owner.next("resync");
  owner.ws.close();
  back.ws.close();
});

test("profile: rename, avatar, device label", async () => {
  const a = await client({ name: "Ana" });
  const b = await client({ name: "Beto" });
  const png = "data:image/png;base64,iVBORw0KGgo=";
  a.send({ t: "profile", name: "Ana Paula", avatar: png, device: "notebook da Ana" });
  const u = (await b.next("user")).user;
  expect(u).toMatchObject({ name: "Ana Paula", avatar: png });
  expect((await b.next("device")).device.label).toBe("notebook da Ana");
  a.send({ t: "profile", avatar: "https://evil.example/x.png" });
  expect((await a.next("error")).code).toBe("bad_avatar");
  a.ws.close();
  b.ws.close();
});

test("migrates a v0.1 database without losing messages or tokens", async () => {
  const path = `/tmp/teia-v1-${Date.now()}.db`;
  const old = new Database(path);
  const tokenHash = new Bun.CryptoHasher("sha256").update("tok123").digest("hex");
  old.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, color TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id), text TEXT NOT NULL,
      reply_to INTEGER REFERENCES messages(id), created_at INTEGER NOT NULL, edited_at INTEGER, deleted_at INTEGER);
    INSERT INTO users VALUES ('u1', '${tokenHash}', 'Matheus', '#123456', 1);
    INSERT INTO messages (user_id, text, created_at) VALUES ('u1', 'Opa', 2);
  `);
  old.close();

  const v2 = createServer({ port: 0, hostname: "127.0.0.1", dbPath: path, rate: false, identify: async () => null });
  const c = await client({ token: "tok123" }, null, `ws://127.0.0.1:${v2.server.port}/ws`);
  expect(c.me).toMatchObject({ id: "u1", name: "Matheus", note: null }); // v3 column added on the way
  expect(c.welcome.messages[0]).toMatchObject({ text: "Opa", userId: "u1", deviceId: "u1-d" });
  c.ws.close();
  v2.stop();
});

test("rejects foreign origins", async () => {
  const res = await fetch(`http://127.0.0.1:${app.server.port}/ws`, {
    headers: { origin: "https://evil.example", upgrade: "websocket", connection: "Upgrade", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", "sec-websocket-version": "13" },
  });
  expect(res.status).toBe(403);
});

test("serves the web client", async () => {
  const base = `http://127.0.0.1:${app.server.port}`;
  expect(await (await fetch(base + "/")).text()).toContain("teiachat");
  for (const p of ["/css/mobile.css", "/js/main.js", "/js/profile.js", "/js/ui.js", "/js/people.js", "/js/activity.js"])
    expect((await fetch(base + p)).status).toBe(200);
});

test("latency: 1000 sequential round-trips", async () => {
  const a = await client({ name: "Bench" });
  const N = 1000;
  const lat: number[] = [];
  for (let i = 0; i < N; i++) {
    const t0 = performance.now();
    a.send({ t: "send", text: `m${i}` });
    const got = await a.next("msg");
    if (got.msg.text !== `m${i}`) throw new Error("out of order");
    lat.push(performance.now() - t0);
  }
  lat.sort((x, y) => x - y);
  const p = (q: number) => lat[Math.floor(q * (N - 1))]!.toFixed(3);
  console.log(`  send→broadcast (write SQLite incl.): p50 ${p(0.5)} ms · p99 ${p(0.99)} ms`);
  expect(lat[Math.floor(N / 2)]).toBeLessThan(20);
  a.ws.close();
});

test("rate limit kicks in when enabled", async () => {
  const limited = createServer({ port: 0, hostname: "127.0.0.1", dbPath: ":memory:", identify: async () => null });
  const ws = new WebSocket(`ws://127.0.0.1:${limited.server.port}/ws`);
  await new Promise((r) => (ws.onopen = r));
  let errors = 0;
  ws.onmessage = (e) => { if (JSON.parse(e.data as string).code === "rate") errors++; };
  ws.send(JSON.stringify({ t: "hello", name: "spam" }));
  for (let i = 0; i < 40; i++) ws.send(JSON.stringify({ t: "send", text: "x" }));
  await Bun.sleep(150);
  expect(errors).toBeGreaterThan(10);
  ws.close();
  limited.stop();
});

test("empty Tailscale OS keeps the browser's guess", async () => {
  const lan = await client({ name: "Zé", os: "iOS", device: "iPhone" });
  lan.ws.close();
  const back = await client({ token: lan.token, os: "iOS" }, { ...ts("ze@x.com", "iphone-ze", ""), os: "" });
  expect(back.device.os).toBe("iOS");
  back.ws.close();
});
