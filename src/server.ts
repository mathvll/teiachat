import type { ServerWebSocket } from "bun";
import { openDb, type Db, type UserRow } from "./db";
import { listAddrs, tailnetDnsName } from "./net";

// Embedded into the binary by `bun build --compile`; plain paths when run with `bun`.
import indexHtml from "../public/index.html" with { type: "file" };
import appJs from "../public/app.js" with { type: "file" };
import styleCss from "../public/style.css" with { type: "file" };

export const VERSION = "0.1.0";
const ROOM = "geral";
const MAX_TEXT = 4000;
const MAX_NAME = 32;
const PAGE = 80;

type WsData = { user: UserRow | null; tokens: number; last: number };
type Ws = ServerWebSocket<WsData>;

export type Options = {
  port?: number;
  hostname?: string;
  dbPath?: string;
  /** Per-socket token bucket. Default 20 burst, 8 msgs/s. `false` disables (tests/bench). */
  rate?: { burst: number; perSec: number } | false;
};

const clean = (s: unknown, max: number) =>
  typeof s === "string" ? s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "").trim().slice(0, max) : "";
const cleanName = (s: unknown) => clean(s, MAX_NAME).replace(/\s+/g, " ") || "anon";
const asId = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : null);

export function createServer(opts: Options = {}) {
  const db: Db = openDb(opts.dbPath ?? "data/teiachat.db");
  const online = new Map<string, number>(); // userId -> open sockets
  const rate = opts.rate === undefined ? { burst: 20, perSec: 8 } : opts.rate;

  /** Token bucket — cheap protection against a runaway client. */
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
  const presence = () => broadcast({ t: "presence", online: [...online.keys()] });

  const files: Record<string, [string, string]> = {
    "/": [indexHtml as unknown as string, "text/html; charset=utf-8"],
    "/app.js": [appJs, "text/javascript; charset=utf-8"],
    "/style.css": [styleCss, "text/css; charset=utf-8"],
  };

  const server = Bun.serve<WsData>({
    port: opts.port ?? 7777,
    hostname: opts.hostname ?? "0.0.0.0",

    fetch(req, srv) {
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
        if (srv.upgrade(req, { data: { user: null, tokens: rate ? rate.burst : 0, last: performance.now() } })) return;
        return new Response("upgrade failed", { status: 400 });
      }

      if (url.pathname === "/healthz") return Response.json({ ok: true, version: VERSION, online: online.size });

      const f = files[url.pathname];
      if (f) return new Response(Bun.file(f[0]), { headers: { "content-type": f[1], "cache-control": "no-cache" } });
      return new Response("not found", { status: 404 });
    },

    websocket: {
      perMessageDeflate: false, // LAN latency > bandwidth; skip compression CPU
      maxPayloadLength: 64 * 1024,
      idleTimeout: 120,
      sendPings: true,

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
          const { user, token } = db.auth(typeof m.token === "string" ? m.token : undefined, cleanName(m.name));
          const wanted = m.name ? cleanName(m.name) : user.name;
          const renamed = wanted !== user.name;
          if (renamed) {
            db.rename(user.id, wanted);
            user.name = wanted;
          }
          ws.data.user = user;
          const isNewUser = !online.has(user.id);
          online.set(user.id, (online.get(user.id) ?? 0) + 1);

          const messages = db.latest(PAGE);
          send(ws, {
            t: "welcome",
            version: VERSION,
            me: user,
            token,
            users: db.users(),
            messages,
            hasMore: messages.length === PAGE,
            online: [...online.keys()],
          });
          ws.subscribe(ROOM);
          ws.publish(ROOM, JSON.stringify({ t: "user", user }));
          if (isNewUser) presence();
          return;
        }

        const me = ws.data.user;
        switch (m.t) {
          case "send": {
            const text = clean(m.text, MAX_TEXT);
            if (!text) return;
            broadcast({ t: "msg", msg: db.post(me.id, text, asId(m.replyTo)) });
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
            return;
          }
          case "delete": {
            const id = asId(m.id);
            if (!id) return;
            const r = db.delete(me.id, id);
            if (r === "forbidden") return fail(ws, "forbidden", "só dá pra apagar suas mensagens");
            if (!r) return fail(ws, "not_found", "mensagem não existe");
            broadcast({ t: "deleted", id });
            return;
          }
          case "history": {
            const before = asId(m.before);
            if (!before) return;
            const messages = db.before(before, PAGE);
            send(ws, { t: "history", messages, hasMore: messages.length === PAGE });
            return;
          }
          case "rename": {
            const name = cleanName(m.name);
            if (name === me.name) return;
            db.rename(me.id, name);
            me.name = name;
            broadcast({ t: "user", user: me });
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
        const u = ws.data.user;
        if (!u) return;
        const n = (online.get(u.id) ?? 1) - 1;
        if (n > 0) online.set(u.id, n);
        else {
          online.delete(u.id);
          presence();
        }
      },
    },
  });

  return {
    server,
    db,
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

async function main() {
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
    const dns = await tailnetDnsName();
    if (dns) console.log(`  tailnet  http://${dns}:${p}   (MagicDNS)`);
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
