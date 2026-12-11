import { afterAll, beforeAll, expect, test } from "bun:test";
import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";
import { createServer } from "../src/server";
import { b64u, decrypt, encrypt, newVapid, unb64u, validSubscription, vapidAuth, type PushSub } from "../src/push";
import { isMention, pushPayload, shouldNotify } from "../src/notify";
import type { Tailnet } from "../src/tailscale";

// ---------- crypto & rules ----------

test("encryption matches RFC 8291 (Appendix A)", () => {
  const out = encrypt(Buffer.from("When I grow up, I want to be a watermelon"), {
    p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
    auth: "BTBZMqHH6r4Tts7J_aSIgg",
  }, { salt: unb64u("DGv6ra1nlYgDCS1FRnbzlw"), asPrivate: unb64u("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw") });
  expect(b64u(out)).toBe("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});

test("VAPID header is a valid ES256 token for the push service origin", () => {
  const v = newVapid();
  const h = vapidAuth(v, "https://web.push.apple.com/QGxyz", "https://example.org", 1_700_000_000_000);
  const [, tok, k] = h.match(/^vapid t=([^,]+), k=(.+)$/)!;
  const [hd, cl, sg] = tok!.split(".");
  const pub = unb64u(k!);
  const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) }, format: "jwk" });
  expect(verify("sha256", Buffer.from(`${hd}.${cl}`), { key, dsaEncoding: "ieee-p1363" }, unb64u(sg!))).toBe(true);
  expect(JSON.parse(unb64u(cl!).toString())).toMatchObject({ aud: "https://web.push.apple.com", sub: "https://example.org" });
});

/** A real browser-like key pair, so tests can decrypt what the server would send. */
function browserKeys() {
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  const auth = randomBytes(16);
  return { ua, auth, keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) } };
}

test("only real push services are accepted as endpoints", () => {
  const { keys } = browserKeys();
  const ok = (endpoint: string) => !!validSubscription({ endpoint, keys });
  expect(ok("https://web.push.apple.com/QGabc")).toBe(true);
  expect(ok("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
  expect(ok("https://updates.push.services.mozilla.com/wpush/v2/x")).toBe(true);
  expect(ok("https://wns2-bn3p.notify.windows.com/w/?token=x")).toBe(true);
  expect(ok("http://fcm.googleapis.com/x")).toBe(false);
  expect(ok("https://fcm.googleapis.com:8443/x")).toBe(false);
  expect(ok("https://evil.example/fcm.googleapis.com")).toBe(false);
  expect(ok("https://192.168.0.1/x")).toBe(false);
  expect(!!validSubscription({ endpoint: "https://fcm.googleapis.com/x", keys: { ...keys, auth: "short" } })).toBe(false);
});

test("mentions and levels", () => {
  expect(isMention("oi @Ana, tudo bem?", "Ana Paula")).toBe(true);
  expect(isMention("@anapaula olha isso", "Ana Paula")).toBe(true);
  expect(isMention("fala @joão", "João")).toBe(true);
  expect(isMention("fala @joao", "João")).toBe(true);
  expect(isMention("@todos reunião às 15h", "Bruno")).toBe(true);
  expect(isMention("mande para ana@gmail.com", "Ana")).toBe(false);
  expect(isMention("@anabela", "Ana")).toBe(false);
  expect(shouldNotify("all", { mention: false, reply: false })).toBe(true);
  expect(shouldNotify("mentions", { mention: false, reply: true })).toBe(true);
  expect(shouldNotify("mentions", { mention: false, reply: false })).toBe(false);
  expect(shouldNotify("none", { mention: true, reply: true })).toBe(false);
  expect(pushPayload({ sender: "Ana", channel: { id: "x", kind: "private", name: "dir" }, text: "segredo", preview: false }))
    .toMatchObject({ title: "Ana em 🔒 dir", body: "Nova mensagem" });
});

// ---------- the server ----------

let app: ReturnType<typeof createServer>;
let url = "";
let nextIdentity: Tailnet | null = null;
const sent: { sub: PushSub; payload: any }[] = [];
let pushStatus = 201;

beforeAll(() => {
  app = createServer({
    port: 0, hostname: "127.0.0.1", dbPath: ":memory:", rate: false, autoHost: "host@x.com", awayMs: 30,
    identify: async () => nextIdentity,
    push: () => async (sub, payload) => {
      sent.push({ sub, payload });
      return { ok: pushStatus < 300, status: pushStatus, gone: pushStatus === 410 };
    },
  });
  url = `ws://127.0.0.1:${app.server.port}/ws`;
});
afterAll(() => app.stop());

const ts = (login: string): Tailnet => ({ login, displayName: login.split("@")[0]!, picture: null, node: `${login.split("@")[0]}.t.ts.net`, host: login.split("@")[0]!, os: "iOS" });

async function client(login: string) {
  nextIdentity = ts(login);
  const ws = new WebSocket(url);
  const inbox: any[] = [];
  ws.onmessage = (e) => inbox.push(JSON.parse(String(e.data)));
  await new Promise((r) => (ws.onopen = r));
  const next = async (t: string, ms = 1500) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const i = inbox.findIndex((m) => m.t === t);
      if (i > -1) return inbox.splice(i, 1)[0];
      await Bun.sleep(5);
    }
    throw new Error(`timeout ${t}`);
  };
  let ref = 0;
  const req = async (o: object) => {
    const r = ++ref;
    ws.send(JSON.stringify({ ...o, ref: r }));
    const end = Date.now() + 2000;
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
  ws.send(JSON.stringify({ t: "hello" }));
  const welcome = await next("welcome");
  return { ws, req, welcome, me: welcome.me, send: (o: object) => ws.send(JSON.stringify(o)) };
}

const flush = () => Bun.sleep(60);
const take = () => sent.splice(0);

test("push: subscribe, then only when away, by level, with or without preview", async () => {
  const ana = await client("ana@x.com");
  const bia = await client("bia@x.com");
  expect(bia.welcome.notify.vapid).toMatch(/^B[A-Za-z0-9_-]{86}$/);

  const k = browserKeys();
  const endpoint = "https://web.push.apple.com/QGbia";
  await bia.req({ t: "push.subscribe", subscription: { endpoint, keys: k.keys } });
  expect(await bia.req({ t: "push.subscribe", subscription: { endpoint: "https://evil.example/x", keys: k.keys } }).catch((e) => e.code)).toBe("bad_subscription");

  const dm = (await ana.req({ t: "dm.open", userId: bia.me.id })).channel;

  // Bia is looking at the chat → no push
  ana.send({ t: "send", channelId: dm.id, text: "está aí?" });
  await flush();
  expect(take()).toHaveLength(0);

  // Bia goes to the background → push, encrypted for her browser
  await bia.req({ t: "activity", idle: true });
  ana.send({ t: "send", channelId: dm.id, text: "olha isso" });
  await flush();
  const got = take();
  expect(got).toHaveLength(1);
  expect(got[0]!.sub.endpoint).toBe(endpoint);
  expect(got[0]!.payload).toMatchObject({ title: "ana", body: "olha isso", channelId: dm.id });
  // what a browser would actually receive decrypts to the same thing
  const wire = encrypt(Buffer.from(JSON.stringify(got[0]!.payload)), got[0]!.sub);
  expect(JSON.parse(decrypt(wire, k.ua.getPrivateKey(), k.auth).toString()).body).toBe("olha isso");

  // the sender never gets a push for their own message
  const ka = browserKeys();
  await ana.req({ t: "push.subscribe", subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/ana", keys: ka.keys } });
  await ana.req({ t: "activity", idle: true });
  ana.send({ t: "send", channelId: dm.id, text: "de novo" });
  await flush();
  expect(take().map((x) => x.sub.endpoint)).toEqual([endpoint]);

  // public channel: default is mentions only
  ana.send({ t: "send", text: "bom dia geral" });
  await flush();
  expect(take()).toHaveLength(0);
  ana.send({ t: "send", text: "@bia viu o relatório?" });
  await flush();
  expect(take().map((x) => x.payload.title)).toEqual(["ana em #geral"]);

  // turn "geral" to all, then mute the 1x1
  await bia.req({ t: "notify.set", channelId: "geral", level: "all" });
  ana.send({ t: "send", text: "qualquer coisa" });
  await flush();
  expect(take()).toHaveLength(1);
  const r = await bia.req({ t: "notify.set", channelId: dm.id, level: "none" });
  expect(r.prefs).toMatchObject({ geral: "all", [dm.id]: "none" });
  ana.send({ t: "send", channelId: dm.id, text: "silêncio" });
  await flush();
  expect(take()).toHaveLength(0);
  await bia.req({ t: "notify.set", channelId: dm.id, level: null });

  // without preview, the text never leaves the server
  await bia.req({ t: "push.subscribe", subscription: { endpoint, keys: k.keys }, preview: false });
  ana.send({ t: "send", channelId: dm.id, text: "senha 1234" });
  await flush();
  const hidden = take();
  expect(hidden[0]!.payload.body).toBe("Nova mensagem");
  expect(JSON.stringify(hidden[0]!.payload)).not.toContain("1234");

  // test button
  expect((await bia.req({ t: "push.test" })).sent).toBe(1);
  take();

  // the push service says the subscription is gone → it's removed
  pushStatus = 410;
  ana.send({ t: "send", channelId: dm.id, text: "ainda aí?" });
  await flush();
  expect(take()).toHaveLength(1);
  pushStatus = 201;
  ana.send({ t: "send", channelId: dm.id, text: "e agora?" });
  await flush();
  expect(take()).toHaveLength(0);
  expect(await bia.req({ t: "push.test" }).catch((e) => e.code)).toBe("no_subscription");

  // can't set levels for a conversation you're not in
  const caio = await client("caio@x.com");
  expect(await caio.req({ t: "notify.set", channelId: dm.id, level: "all" }).catch((e) => e.code)).toBe("forbidden");
  for (const c of [ana, bia, caio]) c.ws.close();
});
