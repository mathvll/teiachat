import { afterAll, beforeAll, expect, test } from "bun:test";
import { createServer, type ServerEvent } from "../src/server";
import { endpoints, plainLine, resolveHost } from "../src/cli/commands/start";
import { fit, sparkline, fmtUptime, qrLines, dashboard } from "../src/cli/dashboard";
import type { Addr } from "../src/net";

const events: ServerEvent[] = [];
let app: ReturnType<typeof createServer>;
let url: string;

beforeAll(() => {
  app = createServer({ port: 0, hostname: "127.0.0.1", dbPath: ":memory:", rate: false, identify: async () => null, onEvent: (e) => events.push(e) });
  url = `ws://127.0.0.1:${app.server.port}/ws`;
});
afterAll(() => app.stop());

async function join(name: string, extra: object = {}) {
  const ws = new WebSocket(url);
  const inbox: any[] = [];
  ws.onmessage = (e) => inbox.push(JSON.parse(String(e.data)));
  await new Promise((r) => (ws.onopen = r));
  const until = async (t: string) => {
    for (let i = 0; i < 200; i++) {
      const k = inbox.findIndex((m) => m.t === t);
      if (k > -1) return inbox.splice(k, 1)[0];
      await Bun.sleep(5);
    }
    throw new Error(`timeout ${t}`);
  };
  await until("intro");
  ws.send(JSON.stringify({ t: "hello", name, ...extra }));
  const welcome = await until("welcome");
  return { ws, until, send: (o: object) => ws.send(JSON.stringify(o)), me: welcome.me, device: welcome.device };
}
const waitFor = async (pred: () => boolean) => {
  for (let i = 0; i < 200 && !pred(); i++) await Bun.sleep(5);
  expect(pred()).toBe(true);
};

test("events: join, msg, edit, delete, profile, leave carry user + device", async () => {
  const a = await join("Ana", { device: "notebook", os: "macOS" });
  await waitFor(() => events.some((e) => e.type === "join"));
  const j = events.find((e) => e.type === "join")!;
  expect(j.user.name).toBe("Ana");
  expect(j.device).toMatchObject({ label: "notebook", os: "macOS" });

  a.send({ t: "send", text: "oi teia" });
  const m = (await a.until("msg")).msg;
  await waitFor(() => events.some((e) => e.type === "msg"));
  const ev = events.find((e) => e.type === "msg") as Extract<ServerEvent, { type: "msg" }>;
  expect(ev.msg).toMatchObject({ id: m.id, text: "oi teia" });
  expect(ev.device.id).toBe(a.device.id);

  a.send({ t: "edit", id: m.id, text: "oi teia!" });
  await waitFor(() => events.some((e) => e.type === "edit"));
  expect((events.find((e) => e.type === "edit") as any).msg.text).toBe("oi teia!");

  a.send({ t: "delete", id: m.id });
  await waitFor(() => events.some((e) => e.type === "delete"));
  expect((events.find((e) => e.type === "delete") as any).id).toBe(m.id);

  a.send({ t: "profile", name: "Ana Paula" });
  await waitFor(() => events.some((e) => e.type === "profile"));
  expect(events.find((e) => e.type === "profile")!.user.name).toBe("Ana Paula");

  a.ws.close();
  await waitFor(() => events.some((e) => e.type === "leave"));
  expect(events.find((e) => e.type === "leave")!.device.id).toBe(a.device.id);
});

test("stats: online users/devices, sockets, messagesTotal", async () => {
  await waitFor(() => app.stats().sockets === 0);
  const before = app.stats().messagesTotal;
  const a = await join("Bia");
  const b = await join("Caio");
  a.send({ t: "send", text: "1" });
  a.send({ t: "send", text: "2" });
  await a.until("msg");
  await a.until("msg");
  const st = app.stats();
  expect(st.sockets).toBe(2);
  expect(st.messagesTotal).toBe(before + 2);
  expect(st.online.map((o) => o.userId).sort()).toEqual([a.me.id, b.me.id].sort());
  expect(st.online.find((o) => o.userId === a.me.id)!.deviceIds).toEqual([a.device.id]);
  expect(st.startedAt).toBeLessThanOrEqual(Date.now());
  a.ws.close();
  b.ws.close();
  await waitFor(() => app.stats().sockets === 0 && app.stats().online.length === 0);
});

test("no hook = no events, still works", async () => {
  const quiet = createServer({ port: 0, hostname: "127.0.0.1", dbPath: ":memory:", identify: async () => null });
  expect(quiet.stats()).toMatchObject({ sockets: 0, messagesTotal: 0, online: [] });
  quiet.stop();
});

test("host resolution and endpoint ordering", () => {
  const addrs: Addr[] = [
    { iface: "lo0", address: "127.0.0.1", kind: "loopback" },
    { iface: "en0", address: "192.168.1.5", kind: "lan" },
    { iface: "utun1", address: "100.101.102.103", kind: "tailnet" },
  ];
  expect(resolveHost("all", addrs).hostname).toBe("0.0.0.0");
  expect(resolveHost("tailnet", addrs).hostname).toBe("100.101.102.103");
  expect(resolveHost("tailnet", addrs.slice(0, 2)).error).toBeTruthy();
  const eps = endpoints("0.0.0.0", 7777, addrs, "mac.tail1.ts.net");
  expect(eps.map((e) => e.kind)).toEqual(["magicdns", "tailnet", "lan", "local"]);
  expect(endpoints("127.0.0.1", 7777, addrs, "mac.tail1.ts.net").map((e) => e.kind)).toEqual(["local"]);
});

const geral = { id: "geral", kind: "public" as const, name: "geral", members: null, createdBy: null, createdAt: 0, lastId: 0 };

test("plain log line", () => {
  const user = { id: "u", name: "Matheus", color: "#000", avatar: null };
  const device = { id: "d", userId: "u", label: "iphone-15", os: "iOS" };
  const line = plainLine({ type: "msg", user, device, at: Date.now(), channel: geral, msg: { id: 1, channelId: "geral", userId: "u", deviceId: "d", text: "olá\nmundo", replyTo: null, createdAt: 0, editedAt: null, deletedAt: null, reply: null } });
  expect(line).toContain("msg");
  expect(line).toContain("Matheus · iphone-15");
  expect(line).toContain("“olá mundo”");
  // private conversations never print their text
  const dm = { ...geral, id: "d1", kind: "dm" as const, name: null, members: ["u", "v"] };
  const secret = plainLine({ type: "msg", user, device, at: Date.now(), channel: dm, msg: { id: 2, channelId: "d1", userId: "u", deviceId: "d", text: "segredo", replyTo: null, createdAt: 0, editedAt: null, deletedAt: null, reply: null } });
  expect(secret).not.toContain("segredo");
  expect(secret).toContain("1x1");
});

test("layout helpers", () => {
  const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");
  expect(Bun.stringWidth(strip(fit([["abc"]], 6)))).toBe(6);
  expect(strip(fit([["abcdefgh"]], 5))).toBe("abcd…");
  expect(Bun.stringWidth(strip(fit([["📱 iphone"]], 6)))).toBe(6);
  expect(sparkline([0, 1, 2, 4])).toHaveLength(4);
  expect(fmtUptime(3_725_000)).toBe("1h 02m");
  expect(qrLines("http://x.ts.net:7777").length).toBeGreaterThan(8);
});

test("dashboard renders a frame and reacts to events (injected I/O)", async () => {
  const frames: string[] = [];
  let listener: ((e: ServerEvent) => void) | null = null;
  const done = dashboard({
    version: "0.0.0-test",
    app,
    port: app.server.port!,
    endpoints: [{ kind: "local", url: `http://127.0.0.1:${app.server.port}`, iface: "lo" }],
    subscribe: (fn) => { listener = fn; return () => { listener = null; }; },
    dbSize: () => 4096,
    awake: false,
    io: { write: (s) => frames.push(s), size: () => ({ cols: 110, rows: 32 }) },
  });
  const user = { id: "x", name: "Zed", color: "#000", avatar: null };
  const device = { id: "dz", userId: "x", label: "pixel", os: "android" };
  listener!({ type: "msg", user, device, at: Date.now(), channel: geral, msg: { id: 99, channelId: "geral", userId: "x", deviceId: "dz", text: "teste do painel", replyTo: null, createdAt: Date.now(), editedAt: null, deletedAt: null, reply: null } });
  await Bun.sleep(250);
  const screen = frames.join("").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
  expect(screen).toContain("teiachat");
  expect(screen).toContain("ENDEREÇOS");
  expect(screen).toContain("ATIVIDADE");
  expect(screen).toContain("teste do painel");
  expect(screen).toContain("[q] sair");
  process.emit("SIGTERM" as any);
  await done;
});
