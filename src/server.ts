import type { ServerWebSocket } from "bun";
import { openDb, type Db, type Device, type Message, type User } from "./db";
import { listAddrs } from "./net";
import { whois, selfDnsName, normalizeIp, type Tailnet } from "./tailscale";
import { ASSETS, contentType } from "./assets";

export { VERSION } from "./version";
import { VERSION } from "./version";
const ROOM = "geral";
const MAX_TEXT = 4000;
const MAX_NAME = 32;
const MAX_NOTE = 80;
const MAX_AVATAR = 160_000; // ~120 KB image as data URL; the client sends 160px JPEG/WebP (~10 KB)
const PAGE = 80;

type WsData = {
  ip: string;
  tailnet: Tailnet | null;
  user: User | null;
  device: Device | null;
  tokens: number;
  last: number;
  /** When this tab went to the background / idle (null = in front of the user). */
  idleSince: number | null;
};
type Ws = ServerWebSocket<WsData>;

export type Options = {
  port?: number;
  hostname?: string;
  dbPath?: string;
  /** Per-socket token bucket. Default 20 burst, 8 msgs/s. `false` disables (tests/bench). */
  rate?: { burst: number; perSec: number } | false;
  /** Who is behind this IP on the tailnet. Defaults to `tailscale whois`; injectable for tests. */
  identify?: (ip: string) => Promise<Tailnet | null>;
  /** Observability hook (dashboard, logs). Called synchronously; errors are swallowed. Zero cost when unset. */
  onEvent?: (e: ServerEvent) => void;
  /** How long every tab of a user must stay idle/hidden before they show as "ausente". Default 30 s. */
  awayMs?: number;
};

type Who = { user: User; device: Device; at: number };
/** Server-side events for dashboards/logs. Not part of the wire protocol. */
export type ServerEvent =
  | ({ type: "join" } & Who)
  | ({ type: "leave" } & Who)
  | ({ type: "msg"; msg: Message } & Who)
  | ({ type: "edit"; msg: Message } & Who)
  | ({ type: "delete"; id: number } & Who)
  | ({ type: "profile" } & Who);

export type ServerStats = {
  online: { userId: string; deviceIds: string[] }[];
  /** Open WebSocket connections (joined or not). */
  sockets: number;
  messagesTotal: number;
  startedAt: number;
};

const clean = (s: unknown, max: number) =>
  typeof s === "string" ? s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "").trim().slice(0, max) : "";
const cleanLine = (s: unknown, max: number) => clean(s, max).replace(/\s+/g, " ");
const asId = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : null);
const OS_OK = /^(macOS|iOS|iPadOS|android|windows|linux|)$/;

/** Accepts small inline images only (no remote URLs from clients). `null` = remove. */
function cleanAvatar(v: unknown): string | null | undefined {
  if (v === null) return null;
  if (typeof v !== "string") return undefined;
  if (v.length > MAX_AVATAR) return undefined;
  return /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v) ? v : undefined;
}

export function createServer(opts: Options = {}) {
  const db: Db = openDb(opts.dbPath ?? "data/teiachat.db");
  const identify = opts.identify ?? whois;
  const rate = opts.rate === undefined ? { burst: 20, perSec: 8 } : opts.rate;
  const hook = opts.onEvent;
  const emit = hook
    ? (e: ServerEvent) => {
        try { hook(e); } catch {}
      }
    : null;
  const awayMs = opts.awayMs ?? 30_000;
  const startedAt = Date.now();
  let sockets = 0;
  let messagesTotal = (db.raw.query("SELECT count(*) AS n FROM messages").get() as { n: number }).n;

  /** userId -> deviceId -> open sockets */
  const online = new Map<string, Map<string, Set<Ws>>>();

  /** Away = every open tab of the user has been idle/hidden for at least `awayMs`. */
  function isAway(devs: Map<string, Set<Ws>>, now: number) {
    let latest = 0;
    for (const socks of devs.values())
      for (const s of socks) {
        if (s.data.idleSince == null) return false;
        latest = Math.max(latest, s.data.idleSince);
      }
    return now - latest >= awayMs;
  }
  const onlineList = () => {
    const now = Date.now();
    return [...online].map(([u, devs]) => ({ u, d: [...devs.keys()], away: isAway(devs, now) }));
  };

  const allow = (ws: Ws): boolean => {
    if (!rate) return true;
    const now = performance.now();
    const d = ws.data;
    d.tokens = Math.min(rate.burst, d.tokens + ((now - d.last) / 1000) * rate.perSec);
    d.last = now;
    if (d.tokens < 1) return false;
    d.tokens -= 1;
    return true;
  };

  const send = (ws: Ws, payload: object): void => void ws.send(JSON.stringify(payload));
  const fail = (ws: Ws, code: string, msg: string): void => send(ws, { t: "error", code, msg });
  const broadcast = (payload: object) => server.publish(ROOM, JSON.stringify(payload));
  /** Broadcast who is online/away, but only when it actually changed. */
  let lastPresence = "";
  const presence = () => {
    const frame = JSON.stringify({ t: "presence", online: onlineList() });
    if (frame === lastPresence) return;
    lastPresence = frame;
    server.publish(ROOM, frame);
  };
  /** Re-check presence once a tab that just went idle crosses the away threshold. */
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const recheckLater = () => {
    const t = setTimeout(() => {
      timers.delete(t);
      presence();
    }, awayMs + 25);
    timers.add(t);
  };

  function goOnline(ws: Ws, u: string, d: string) {
    let devs = online.get(u);
    if (!devs) online.set(u, (devs = new Map()));
    let socks = devs.get(d);
    if (!socks) devs.set(d, (socks = new Set()));
    socks.add(ws);
    return socks.size === 1; // a device came online
  }
  function goOffline(ws: Ws, u: string, d: string) {
    const devs = online.get(u);
    const socks = devs?.get(d);
    if (!devs || !socks?.delete(ws)) return false;
    if (socks.size) return false;
    devs.delete(d);
    if (!devs.size) online.delete(u);
    return true;
  }

  const server = Bun.serve<WsData>({
    port: opts.port ?? 7777,
    hostname: opts.hostname ?? "0.0.0.0",

    async fetch(req, srv) {
      const url = new URL(req.url);

      if (url.pathname === "/ws") {
        // Block other websites from opening a socket to us from a visitor's browser (CSWSH).
        const origin = req.headers.get("origin");
        if (origin) {
          try {
            if (new URL(origin).host !== req.headers.get("host")) return new Response("bad origin", { status: 403 });
          } catch {
            return new Response("bad origin", { status: 403 });
          }
        }
        const ip = normalizeIp(srv.requestIP(req)?.address ?? "");
        const tailnet = await identify(ip).catch(() => null);
        const data: WsData = {
          ip, tailnet, user: null, device: null, tokens: rate ? rate.burst : 0, last: performance.now(), idleSince: null,
        };
        if (srv.upgrade(req, { data })) return;
        return new Response("upgrade failed", { status: 400 });
      }

      if (url.pathname === "/healthz") return Response.json({ ok: true, version: VERSION, online: online.size });

      const f = ASSETS[url.pathname];
      if (f) return new Response(Bun.file(f), { headers: { "content-type": contentType(url.pathname), "cache-control": "no-cache" } });
      return new Response("not found", { status: 404 });
    },

    websocket: {
      perMessageDeflate: false, // LAN latency > bandwidth; skip compression CPU
      maxPayloadLength: 256 * 1024,
      idleTimeout: 120,
      sendPings: true,

      open(ws) {
        sockets++;
        // Tell the client who Tailscale says they are, so the join screen can be pre-filled
        // (or skipped when this Tailscale account already has a profile).
        const t = ws.data.tailnet;
        send(ws, {
          t: "intro",
          version: VERSION,
          tailnet: t && { login: t.login, displayName: t.displayName, picture: t.picture, host: t.host, os: t.os },
          existing: t?.login ? db.userByLogin(t.login) : null,
        });
      },

      message(ws, raw) {
        const limited = !allow(ws);
        let m: any;
        try {
          m = JSON.parse(typeof raw === "string" ? raw : raw.toString());
        } catch {
          return fail(ws, "bad_json", "invalid json");
        }

        // Requests may carry a `ref`; the reply ({t:"ok"} or {t:"error"}) echoes it so the client
        // can show loading/success/error on the exact control that started the request.
        const ref = asId(m?.ref);
        const ok = (extra?: object) => void (ref && send(ws, { t: "ok", ref, ...extra }));
        const err = (code: string, msg: string) => send(ws, { t: "error", code, msg, ...(ref ? { ref } : {}) });
        if (limited) return err("rate", "devagar aí 🙂");

        // First frame must be hello.
        if (!ws.data.user) {
          if (m?.t !== "hello") return err("auth", "send hello first");
          const r = db.join({
            token: typeof m.token === "string" ? m.token : undefined,
            tailnet: ws.data.tailnet,
            name: cleanLine(m.name, MAX_NAME) || undefined,
            avatar: m.avatar === null ? null : cleanAvatar(m.avatar),
            deviceLabel: cleanLine(m.device, MAX_NAME) || undefined,
            os: typeof m.os === "string" && OS_OK.test(m.os) ? m.os : undefined,
            ip: ws.data.ip,
          });
          ws.data.user = r.user;
          ws.data.device = r.device;
          const deviceCameOnline = goOnline(ws, r.user.id, r.device.id);
          if (emit && deviceCameOnline) emit({ type: "join", user: r.user, device: r.device, at: Date.now() });

          const messages = db.latest(PAGE);
          send(ws, {
            t: "welcome",
            version: VERSION,
            me: r.user,
            device: r.device,
            token: r.token,
            tailnet: !!ws.data.tailnet?.login,
            users: db.users(),
            devices: db.devices(),
            messages,
            hasMore: messages.length === PAGE,
            online: onlineList(),
          });
          ws.subscribe(ROOM);
          if (r.merged) {
            // Two identities became one: everyone reloads state.
            ws.publish(ROOM, JSON.stringify({ t: "resync" }));
            for (const [u] of online) if (u === r.merged) online.delete(u);
            return;
          }
          ws.publish(ROOM, JSON.stringify({ t: "user", user: r.user }));
          ws.publish(ROOM, JSON.stringify({ t: "device", device: r.device }));
          presence();
          return;
        }

        const me = ws.data.user;
        const dev = ws.data.device!;
        switch (m.t) {
          case "send": {
            const text = clean(m.text, MAX_TEXT);
            if (!text) return;
            const msg = db.post(me.id, dev.id, text, asId(m.replyTo));
            messagesTotal++;
            broadcast({ t: "msg", msg });
            ok({ id: msg.id });
            if (emit) emit({ type: "msg", msg, user: me, device: dev, at: msg.createdAt });
            return;
          }
          case "edit": {
            const id = asId(m.id);
            const text = clean(m.text, MAX_TEXT);
            if (!id || !text) return err("bad_edit", "invalid edit");
            const r = db.edit(me.id, id, text);
            if (r === "forbidden") return err("forbidden", "só dá pra editar suas mensagens");
            if (!r) return err("not_found", "mensagem não existe");
            broadcast({ t: "edited", msg: r });
            ok();
            if (emit) emit({ type: "edit", msg: r, user: me, device: dev, at: Date.now() });
            return;
          }
          case "delete": {
            const id = asId(m.id);
            if (!id) return err("bad_delete", "invalid delete");
            const r = db.delete(me.id, id);
            if (r === "forbidden") return err("forbidden", "só dá pra apagar suas mensagens");
            if (!r) return err("not_found", "mensagem não existe");
            broadcast({ t: "deleted", id });
            ok();
            if (emit) emit({ type: "delete", id, user: me, device: dev, at: Date.now() });
            return;
          }
          case "history": {
            const before = asId(m.before);
            if (!before) return;
            const messages = db.before(before, PAGE);
            send(ws, { t: "history", messages, hasMore: messages.length === PAGE });
            return;
          }
          case "profile": {
            // Any subset of: name, avatar (data URL or null), device label, note ("" or null clears it).
            const name = m.name === undefined ? undefined : cleanLine(m.name, MAX_NAME);
            const avatar = m.avatar === undefined ? undefined : cleanAvatar(m.avatar);
            const label = m.device === undefined ? undefined : cleanLine(m.device, MAX_NAME);
            const note = m.note === undefined ? undefined : cleanLine(m.note ?? "", MAX_NOTE) || null;
            if (m.avatar !== undefined && avatar === undefined) return err("bad_avatar", "imagem inválida ou grande demais");
            if (name) { db.setName(me.id, name); me.name = name; }
            if (avatar !== undefined) { db.setAvatar(me.id, avatar); me.avatar = avatar; }
            if (note !== undefined) { db.setNote(me.id, note); me.note = note; }
            if (name || avatar !== undefined || note !== undefined) broadcast({ t: "user", user: db.user(me.id) });
            if (label) {
              db.setDeviceLabel(dev.id, label);
              dev.label = label;
              broadcast({ t: "device", device: dev });
            }
            const changed = !!name || avatar !== undefined || note !== undefined || !!label;
            if (emit && changed) emit({ type: "profile", user: me, device: dev, at: Date.now() });
            ok();
            return;
          }
          case "activity": {
            // The tab went to the background / user stopped interacting (idle: true), or came back.
            const idle = m.idle === true;
            const was = ws.data.idleSince;
            ws.data.idleSince = idle ? (was ?? Date.now()) : null;
            if (idle && was == null) recheckLater();
            presence();
            ok();
            return;
          }
          case "typing":
            ws.publish(ROOM, JSON.stringify({ t: "typing", userId: me.id }));
            return;
          case "ping":
            send(ws, { t: "pong", at: m.at });
            return;
        }
      },

      close(ws) {
        const { user, device } = ws.data;
        sockets--;
        if (user && device && goOffline(ws, user.id, device.id)) {
          db.seen(device.id);
          if (emit) emit({ type: "leave", user, device, at: Date.now() });
        }
        // Even when another tab of the same device stays open, away may have changed.
        if (user) presence();
      },
    },
  });

  return {
    server,
    db,
    stats(): ServerStats {
      return {
        online: [...online].map(([userId, devs]) => ({ userId, deviceIds: [...devs.keys()] })),
        sockets,
        messagesTotal,
        startedAt,
      };
    },
    stop() {
      for (const t of timers) clearTimeout(t);
      timers.clear();
      server.stop(true);
      db.close();
    },
  };
}

// ---------- CLI ----------

function arg(name: string): string | undefined {
  const i = Bun.argv.indexOf(`--${name}`);
  return i > -1 ? Bun.argv[i + 1] : undefined;
}

export async function main() {
  if (Bun.argv.includes("--help") || Bun.argv.includes("-h")) {
    console.log(`teiachat ${VERSION} — LAN & tailnet live chat

  --port <n>      porta (env TEIA_PORT, padrão 7777)
  --host <h>      onde escutar (env TEIA_HOST, padrão "all")
                    all      → 0.0.0.0 (LAN + tailnet + localhost)
                    tailnet  → só o IP da Tailscale
                    local    → só 127.0.0.1
                    <ip>     → um IP específico
  --db <path>     arquivo SQLite (env TEIA_DB, padrão ./data/teiachat.db)`);
    return;
  }

  const port = Number(arg("port") ?? Bun.env.TEIA_PORT ?? 7777);
  const hostMode = arg("host") ?? Bun.env.TEIA_HOST ?? "all";
  const dbPath = arg("db") ?? Bun.env.TEIA_DB ?? "data/teiachat.db";
  const addrs = listAddrs();

  let hostname = hostMode;
  if (hostMode === "all") hostname = "0.0.0.0";
  else if (hostMode === "local") hostname = "127.0.0.1";
  else if (hostMode === "tailnet") {
    const ts = addrs.find((a) => a.kind === "tailnet");
    if (!ts) {
      console.error("✗ Tailscale não encontrada nesta máquina (nenhum IP 100.64.0.0/10). Rode `tailscale up` ou use --host all.");
      process.exit(1);
    }
    hostname = ts.address;
  }

  const app = createServer({ port, hostname, dbPath });
  const p = app.server.port;
  const show = hostname === "0.0.0.0" ? addrs : addrs.filter((a) => a.address === hostname);
  const label = { loopback: "local  ", lan: "LAN    ", tailnet: "tailnet" } as const;

  console.log(`\n  🕸  teiachat ${VERSION}  ·  db: ${dbPath}\n`);
  for (const a of show) console.log(`  ${label[a.kind]}  http://${a.address}:${p}   (${a.iface})`);
  if (show.some((a) => a.kind === "tailnet")) {
    const dns = await selfDnsName();
    if (dns) console.log(`  tailnet  http://${dns}:${p}   (MagicDNS · identidade automática)`);
  }
  console.log("");

  const bye = () => {
    app.stop();
    process.exit(0);
  };
  process.on("SIGINT", bye);
  process.on("SIGTERM", bye);
}

if (import.meta.main) main();
