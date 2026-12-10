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
const MAX_AVATAR = 160_000; // ~120 KB image as data URL; the client sends 160px JPEG/WebP (~10 KB)
const PAGE = 80;

type WsData = {
  ip: string;
  tailnet: Tailnet | null;
  user: User | null;
  device: Device | null;
  tokens: number;
  last: number;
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
  const startedAt = Date.now();
  let sockets = 0;
  let messagesTotal = (db.raw.query("SELECT count(*) AS n FROM messages").get() as { n: number }).n;

  /** userId -> deviceId -> open sockets */
  const online = new Map<string, Map<string, number>>();
  const onlineList = () => [...online].map(([u, devs]) => ({ u, d: [...devs.keys()] }));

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
  const presence = () => broadcast({ t: "presence", online: onlineList() });

  function goOnline(u: string, d: string) {
    let devs = online.get(u);
    if (!devs) online.set(u, (devs = new Map()));
    const n = devs.get(d) ?? 0;
    devs.set(d, n + 1);
    return n === 0; // a device came online
  }
  function goOffline(u: string, d: string) {
    const devs = online.get(u);
    if (!devs) return false;
    const n = (devs.get(d) ?? 1) - 1;
    if (n > 0) return void devs.set(d, n), false;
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
        const data: WsData = { ip, tailnet, user: null, device: null, tokens: rate ? rate.burst : 0, last: performance.now() };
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
        if (!allow(ws)) return fail(ws, "rate", "devagar aí 🙂");
        let m: any;
        try {
          m = JSON.parse(typeof raw === "string" ? raw : raw.toString());
        } catch {
          return fail(ws, "bad_json", "invalid json");
        }

        // First frame must be hello.
        if (!ws.data.user) {
          if (m?.t !== "hello") return fail(ws, "auth", "send hello first");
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
          const deviceCameOnline = goOnline(r.user.id, r.device.id);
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
          if (deviceCameOnline) presence();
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
            if (emit) emit({ type: "msg", msg, user: me, device: dev, at: msg.createdAt });
            return;
          }
          case "edit": {
            const id = asId(m.id);
            const text = clean(m.text, MAX_TEXT);
            if (!id || !text) return fail(ws, "bad_edit", "invalid edit");
            const r = db.edit(me.id, id, text);
            if (r === "forbidden") return fail(ws, "forbidden", "só dá pra editar suas mensagens");
            if (!r) return fail(ws, "not_found", "mensagem não existe");
            broadcast({ t: "edited", msg: r });
            if (emit) emit({ type: "edit", msg: r, user: me, device: dev, at: Date.now() });
            return;
          }
          case "delete": {
            const id = asId(m.id);
            if (!id) return;
            const r = db.delete(me.id, id);
            if (r === "forbidden") return fail(ws, "forbidden", "só dá pra apagar suas mensagens");
            if (!r) return fail(ws, "not_found", "mensagem não existe");
            broadcast({ t: "deleted", id });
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
            // Any subset of: name, avatar (data URL or null), device label.
            const name = m.name === undefined ? undefined : cleanLine(m.name, MAX_NAME);
            const avatar = m.avatar === undefined ? undefined : cleanAvatar(m.avatar);
            const label = m.device === undefined ? undefined : cleanLine(m.device, MAX_NAME);
            if (m.avatar !== undefined && avatar === undefined) return fail(ws, "bad_avatar", "imagem inválida ou grande demais");
            if (name) { db.setName(me.id, name); me.name = name; }
            if (avatar !== undefined) { db.setAvatar(me.id, avatar); me.avatar = avatar; }
            if (name || avatar !== undefined) broadcast({ t: "user", user: db.user(me.id) });
            if (label) {
              db.setDeviceLabel(dev.id, label);
              dev.label = label;
              broadcast({ t: "device", device: dev });
            }
            if (emit && (name || avatar !== undefined || label)) emit({ type: "profile", user: me, device: dev, at: Date.now() });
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
        if (user && device && goOffline(user.id, device.id)) {
          presence();
          if (emit) emit({ type: "leave", user, device, at: Date.now() });
        }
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
