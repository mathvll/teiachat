import { afterAll, beforeAll, expect, test } from "bun:test";
import { createServer } from "../src/server";
import { isTailnetIp } from "../src/net";

let app: ReturnType<typeof createServer>;
let url: string;

beforeAll(() => {
  app = createServer({ port: 0, hostname: "127.0.0.1", dbPath: ":memory:", rate: false });
  url = `ws://127.0.0.1:${app.server.port}/ws`;
});
afterAll(() => app.stop());

/** Tiny client: queues incoming frames so tests can await the next one of a given type. */
async function client(name: string, token?: string) {
  const ws = new WebSocket(url);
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
  send({ t: "hello", name, token });
  const welcome = await next("welcome");
  return { ws, send, next, welcome, me: welcome.me, token: welcome.token as string };
}

test("tailnet ip detection", () => {
  expect(isTailnetIp("100.101.102.103")).toBe(true);
  expect(isTailnetIp("100.63.0.1")).toBe(false);
  expect(isTailnetIp("192.168.0.10")).toBe(false);
  expect(isTailnetIp("fd7a:115c:a1e0::1")).toBe(true);
});

test("send, reply, edit, delete — broadcast to everyone", async () => {
  const a = await client("Ana");
  const b = await client("Beto");

  a.send({ t: "send", text: "  oi teia  " });
  const m1 = (await b.next("msg")).msg;
  await a.next("msg");
  expect(m1.text).toBe("oi teia");
  expect(m1.userId).toBe(a.me.id);

  b.send({ t: "send", text: "salve", replyTo: m1.id });
  const m2 = (await a.next("msg")).msg;
  await b.next("msg");
  expect(m2.replyTo).toBe(m1.id);
  expect(m2.reply).toMatchObject({ id: m1.id, userId: a.me.id, text: "oi teia", deleted: false });

  a.send({ t: "edit", id: m1.id, text: "oi teia (editado)" });
  const ed = (await b.next("edited")).msg;
  expect(ed.text).toBe("oi teia (editado)");
  expect(ed.editedAt).toBeNumber();

  a.send({ t: "delete", id: m1.id });
  expect((await b.next("deleted")).id).toBe(m1.id);

  a.ws.close();
  b.ws.close();
});

test("cannot edit or delete someone else's message", async () => {
  const a = await client("Ana");
  const b = await client("Beto");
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
  const a = await client("Carla");
  a.send({ t: "send", text: "persistida" });
  await a.next("msg");
  a.ws.close();

  const again = await client("Carla", a.token);
  expect(again.me.id).toBe(a.me.id);
  expect(again.welcome.messages.at(-1).text).toBe("persistida");
  again.ws.close();
});

test("rejects foreign origins", async () => {
  const res = await fetch(`http://127.0.0.1:${app.server.port}/ws`, {
    headers: { origin: "https://evil.example", upgrade: "websocket", connection: "Upgrade", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", "sec-websocket-version": "13" },
  });
  expect(res.status).toBe(403);
});

test("serves the web client", async () => {
  const res = await fetch(`http://127.0.0.1:${app.server.port}/`);
  expect(res.status).toBe(200);
  expect(await res.text()).toContain("teiachat");
  for (const p of ["/css/mobile.css", "/js/main.js"]) expect((await fetch(`http://127.0.0.1:${app.server.port}${p}`)).status).toBe(200);
});

test("latency: 1000 sequential round-trips", async () => {
  const a = await client("Bench");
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
  const limited = createServer({ port: 0, hostname: "127.0.0.1", dbPath: ":memory:" });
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
