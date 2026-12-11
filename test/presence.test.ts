// Presence (online / ausente / offline), the "recado" note, last seen, and request acks (ref → ok/error).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createServer } from "../src/server";

const AWAY_MS = 60;
let app: ReturnType<typeof createServer>;
let url: string;

beforeAll(() => {
  app = createServer({ port: 0, hostname: "127.0.0.1", dbPath: ":memory:", rate: false, identify: async () => null, awayMs: AWAY_MS });
  url = `ws://127.0.0.1:${app.server.port}/ws`;
});
afterAll(() => app.stop());

async function client(hello: Record<string, unknown> = {}) {
  const ws = new WebSocket(url);
  const inbox: any[] = [];
  const waiters: { ok: (m: any) => boolean; res: (m: any) => void }[] = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data as string);
    const i = waiters.findIndex((w) => w.ok(m));
    if (i > -1) waiters.splice(i, 1)[0]!.res(m);
    else inbox.push(m);
  };
  await new Promise((r) => (ws.onopen = r));
  /** Next frame of type `t` that also passes `where` (frames that don't match stay queued). */
  const next = (t: string, where: (m: any) => boolean = () => true, ms = 1500) =>
    new Promise<any>((res, rej) => {
      const ok = (m: any) => m.t === t && where(m);
      const i = inbox.findIndex(ok);
      if (i > -1) return res(inbox.splice(i, 1)[0]);
      waiters.push({ ok, res });
      setTimeout(() => rej(new Error(`timeout waiting for ${t}`)), ms);
    });
  const send = (o: object) => ws.send(JSON.stringify(o));
  await next("intro");
  send({ t: "hello", ...hello });
  const welcome = await next("welcome");
  return { ws, send, next, welcome, me: welcome.me, token: welcome.token as string };
}

const awayOf = (frame: any, id: string) => frame.online.find((o: any) => o.u === id)?.away;

test("requests with a ref get an ok or an error with the same ref", async () => {
  const a = await client({ name: "Ana" });
  const b = await client({ name: "Beto" });
  a.send({ t: "send", text: "oi", ref: 7 });
  const ok = await a.next("ok", (m) => m.ref === 7);
  const msg = (await a.next("msg")).msg;
  expect(ok.id).toBe(msg.id);

  b.send({ t: "edit", id: msg.id, text: "não é meu", ref: 8 });
  const err = await b.next("error", (m) => m.ref === 8);
  expect(err.code).toBe("forbidden");

  a.send({ t: "profile", name: "Ana B", ref: 9 });
  await a.next("ok", (m) => m.ref === 9);
  a.ws.close();
  b.ws.close();
});

test("note (recado): set, shown to everyone, cleared with an empty string", async () => {
  const a = await client({ name: "Nina" });
  const b = await client({ name: "Otto" });
  a.send({ t: "profile", note: "  🎧   focado\nvolto às 15h  " });
  expect((await b.next("user", (m) => m.user.id === a.me.id)).user.note).toBe("🎧 focado volto às 15h");

  const c = await client({ name: "Pia" });
  expect(c.welcome.users.find((u: any) => u.id === a.me.id).note).toBe("🎧 focado volto às 15h");

  a.send({ t: "profile", note: "" });
  expect((await b.next("user", (m) => m.user.id === a.me.id && m.user.note === null)).user.note).toBeNull();

  a.send({ t: "profile", note: "x".repeat(200) });
  expect((await b.next("user", (m) => m.user.id === a.me.id && !!m.user.note)).user.note.length).toBe(80);
  for (const x of [a, b, c]) x.ws.close();
});

test("away: only after every tab of the user is idle for awayMs; back on activity", async () => {
  const watcher = await client({ name: "Watcher" });
  const tab1 = await client({ name: "Rui" });
  const tab2 = await client({ token: tab1.token }); // same device, second tab
  expect(tab2.me.id).toBe(tab1.me.id);
  const rui = tab1.me.id;

  // one tab idle → still online
  tab1.send({ t: "activity", idle: true });
  await Bun.sleep(AWAY_MS * 2);
  tab2.send({ t: "ping", at: 0 });
  await tab2.next("pong");
  expect(awayOf(await watcher.next("presence", () => true).catch(() => ({ online: [] })), rui)).not.toBe(true);

  // both idle → away once the threshold passes
  tab2.send({ t: "activity", idle: true });
  const away = await watcher.next("presence", (m) => awayOf(m, rui) === true);
  expect(awayOf(away, rui)).toBe(true);

  // any activity → online again, right away
  tab1.send({ t: "activity", idle: false });
  const back = await watcher.next("presence", (m) => awayOf(m, rui) === false);
  expect(awayOf(back, rui)).toBe(false);

  for (const x of [watcher, tab1, tab2]) x.ws.close();
});

test("last seen is recorded when a user's last connection closes", async () => {
  const gone = await client({ name: "Sumido" });
  const before = Date.now();
  gone.ws.close();
  await Bun.sleep(50);
  const c = await client({ name: "Curioso" });
  const u = c.welcome.users.find((x: any) => x.id === gone.me.id);
  expect(u.lastSeen).toBeGreaterThanOrEqual(before - 5);
  expect(c.welcome.online.some((o: any) => o.u === gone.me.id)).toBe(false);
  c.ws.close();
});
