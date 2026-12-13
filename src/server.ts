import type { Server, ServerWebSocket, WebSocketHandler } from "bun";
import { GENERAL, openDb, type Channel, type Db, type Device, type Message, type User } from "./db";
import { can, roleNames, type RoleMap } from "./roles";
import { newVapid, pushSender, validSubscription, type PushSender, type Vapid } from "./push";
import { isMention, pushPayload, shouldNotify } from "./notify";
import { listAddrs } from "./net";
import { whois, selfDnsName, normalizeIp, type Tailnet } from "./tailscale";
import { ASSETS, contentType } from "./assets";

export { VERSION } from "./version";
import { VERSION } from "./version";
const ROOM = "geral";
const MAX_TEXT = 4000;
const MAX_NAME = 32;
const MAX_NOTE = 80;
const MAX_CHANNEL = 32;
const MAX_AVATAR = 160_000; // ~120 KB image as data URL; the client sends 160px JPEG/WebP (~10 KB)
const PAGE = 80;

type WsData = {
  /** The listener (HTTP or one of the HTTPS ones) this socket came in on. */
  srv: Srv;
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
type Srv = Server<WsData>;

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
  /** Also serve HTTPS (Tailscale certificate) on these addresses; plain HTTP for `domain` redirects there. */
  tls?: TlsOptions;
  /** Tailscale login of this machine: the default Anfitrião when none was set (`teiachat anfitriao set`). */
  autoHost?: string | null;
  /** Make this subject ("login:a@b.c" / "user:<id>") the Anfitrião, saved in the database (`--anfitriao`). */
  setHost?: string | null;
  /** How often to look for changes made by another process (e.g. `teiachat anfitriao set`). Default 1 s. */
  watchMs?: number;
  /** Delivers one Web Push notification. Default: real push services; injectable for tests. */
  push?: (vapid: Vapid) => PushSender;
};

/** Identifies this server to push services (RFC 8292 "sub"). Never a person's address. */
const PUSH_SUBJECT = "https://github.com/mathvll/teiachat";

export type TlsOptions = {
  cert: string;
  key: string;
  /** The name the certificate is for, e.g. "macbook-air.tail1234.ts.net". */
  domain: string;
  port: number;
  /** Addresses to listen on (normally the machine's Tailscale IPs). */
  hostnames: string[];
};

type Who = { user: User; device: Device; at: number };
/** Server-side events for dashboards/logs. Not part of the wire protocol. */
export type ServerEvent =
  | ({ type: "join" } & Who)
  | ({ type: "leave" } & Who)
  | ({ type: "msg"; msg: Message; channel: Channel } & Who)
  | ({ type: "edit"; msg: Message; channel: Channel } & Who)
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
  /** Every listener: plain HTTP plus the HTTPS ones. A room lives per listener, so fan out to all. */
  const listeners = (): Srv[] => [server, ...secure];
  const publishAll = (frame: string) => { for (const s of listeners()) s.publish(ROOM, frame); };
  /** Everyone in the room except `ws` itself. */
  const others = (ws: Ws, frame: string) => {
    ws.publish(ROOM, frame);
    for (const s of listeners()) if (s !== ws.data.srv) s.publish(ROOM, frame);
  };
  const broadcast = (payload: object) => publishAll(JSON.stringify(payload));

  /** Sends to everyone who can see the channel: the whole room for public ones, the members' sockets otherwise. */
  const deliver = (ch: Channel | null, payload: object, except?: Ws) => {
    if (!ch) return;
    const frame = JSON.stringify(payload);
    if (ch.kind === "public") {
      if (except) others(except, frame);
      else publishAll(frame);
      return;
    }
    for (const u of ch.members ?? [])
      for (const socks of online.get(u)?.values() ?? [])
        for (const s of socks) if (s !== except) s.send(frame);
  };
  const channelOf = (m: any): string => (typeof m?.channelId === "string" && m.channelId ? m.channelId : GENERAL);

  // ---------- notifications ----------
  // The VAPID key pair is created once and kept in the database, so subscriptions survive restarts.
  let vapid: Vapid;
  try {
    vapid = JSON.parse(db.setting("vapid") ?? "");
    if (!vapid?.publicKey || !vapid.privateJwk?.d) throw new Error();
  } catch {
    vapid = newVapid();
    db.setSetting("vapid", JSON.stringify(vapid));
  }
  const sendPush: PushSender = (opts.push ?? ((v) => pushSender(v, PUSH_SUBJECT)))(vapid);
  /** In front of the chat on any tab/device right now. */
  const activeNow = (userId: string) => {
    for (const socks of online.get(userId)?.values() ?? []) for (const s of socks) if (s.data.idleSince == null) return true;
    return false;
  };
  async function deliverPush(sub: { endpoint: string; p256dh: string; auth: string }, payload: object) {
    const r = await sendPush(sub, payload);
    if (r.ok) db.pushOk(sub.endpoint);
    else if (r.gone) db.dropPushSub(sub.endpoint);
    else db.pushFailed(sub.endpoint);
    return r.ok;
  }
  /** Push a new message to everyone it concerns who isn't looking at the chat (fire and forget). */
  function notifyMessage(ch: Channel, msg: Message, sender: User) {
    const audience = ch.kind === "public" ? db.users().map((u) => u.id) : (ch.members ?? []);
    for (const uid of audience) {
      if (uid === sender.id || activeNow(uid)) continue;
      const subs = db.pushSubsOfUser(uid);
      if (!subs.length) continue;
      const u = db.user(uid);
      if (!u) continue;
      const mention = isMention(msg.text, u.name);
      const reply = msg.reply?.userId === uid;
      if (!shouldNotify(db.notifyLevel(uid, ch), { mention, reply })) continue;
      for (const sub of subs) {
        const payload = pushPayload({ sender: sender.name, channel: ch, text: msg.text, preview: !!sub.preview });
        void deliverPush(sub, payload);
      }
    }
  }

  // ---------- roles ----------
  /** Manual choice (roles table) wins; otherwise the Anfitrião is this machine's Tailscale login. */
  if (opts.setHost) db.setOnlyRole("anfitriao", opts.setHost);
  let autoHost = opts.autoHost ?? null;
  const computeRoles = (): RoleMap => {
    const subs = db.roleSubjects("anfitriao");
    const anfitriao = subs.length ? db.subjectUser(subs[0]!.subject) : autoHost ? db.subjectUser(`login:${autoHost.toLowerCase()}`) : null;
    return { anfitriao };
  };
  let roles: RoleMap = computeRoles();
  /** Recompute; tell everyone when it changed. */
  const refreshRoles = () => {
    const next = computeRoles();
    if (roleNames.every((r) => next[r] === roles[r])) return;
    roles = next;
    broadcast({ t: "roles", roles });
  };

  // Another process (another terminal) changed the database → pick it up. `data_version` only moves on
  // commits from other connections, so this costs one tiny query per tick.
  const version = () => (db.raw.query("PRAGMA data_version").get() as { data_version: number }).data_version;
  let seenVersion = version();
  const watcher = setInterval(() => {
    const v = version();
    if (v === seenVersion) return;
    seenVersion = v;
    refreshRoles();
  }, opts.watchMs ?? 1000);
  /** Broadcast who is online/away, but only when it actually changed. */
  let lastPresence = "";
  const presence = () => {
    const frame = JSON.stringify({ t: "presence", online: onlineList() });
    if (frame === lastPresence) return;
    lastPresence = frame;
    publishAll(frame);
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

  let tls = opts.tls ?? null;
  /** On plain HTTP, the certificate's name is sent to HTTPS (the socket path stays, for tabs already open). */
  const upgradeToHttps = (req: Request, url: URL, srv: Srv): Response | null => {
    if (!tls || secure.includes(srv) || url.pathname === "/ws" || url.pathname === "/healthz") return null;
    const host = (req.headers.get("host") ?? "").replace(/:\d+$/, "").replace(/\.$/, "").toLowerCase();
    if (host !== tls.domain.toLowerCase()) return null;
    const port = secure[0]?.port ?? tls.port;
    return new Response(null, { status: 307, headers: { location: `https://${tls.domain}${port === 443 ? "" : `:${port}`}${url.pathname}${url.search}` } });
  };

  async function fetch(req: Request, srv: Srv): Promise<Response | undefined> {
    const url = new URL(req.url);
    const redirect = upgradeToHttps(req, url, srv);
    if (redirect) return redirect;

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
        srv, ip, tailnet, user: null, device: null, tokens: rate ? rate.burst : 0, last: performance.now(), idleSince: null,
      };
      if (srv.upgrade(req, { data })) return;
      return new Response("upgrade failed", { status: 400 });
    }

    if (url.pathname === "/healthz") return Response.json({ ok: true, version: VERSION, online: online.size });

    const f = ASSETS[url.pathname];
    if (f) return new Response(Bun.file(f), { headers: { "content-type": contentType(url.pathname), "cache-control": "no-cache" } });
    return new Response("not found", { status: 404 });
  }

  const websocket: WebSocketHandler<WsData> = {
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

        refreshRoles(); // a pending Anfitrião (set by login before joining) may have just arrived
        const messages = db.latest(GENERAL, PAGE);
        send(ws, {
          t: "welcome",
          version: VERSION,
          me: r.user,
          device: r.device,
          token: r.token,
          tailnet: !!ws.data.tailnet?.login,
          users: db.users(),
          devices: db.devices(),
          channels: db.channelsFor(r.user.id),
          channelId: GENERAL,
          roles,
          notify: { vapid: vapid.publicKey, prefs: db.notifyPrefs(r.user.id) },
          messages,
          hasMore: messages.length === PAGE,
          online: onlineList(),
        });
        ws.subscribe(ROOM);
        if (r.merged) {
          // Two identities became one: everyone reloads state.
          others(ws, JSON.stringify({ t: "resync" }));
          for (const [u] of online) if (u === r.merged) online.delete(u);
          return;
        }
        others(ws, JSON.stringify({ t: "user", user: r.user }));
        others(ws, JSON.stringify({ t: "device", device: r.device }));
        presence();
        return;
      }

      const me = ws.data.user;
      const dev = ws.data.device!;
      switch (m.t) {
        case "send": {
          const text = clean(m.text, MAX_TEXT);
          if (!text) return;
          const channelId = channelOf(m);
          if (!db.canSee(me.id, channelId)) return err("forbidden", "você não está nesta conversa");
          const msg = db.post(channelId, me.id, dev.id, text, asId(m.replyTo));
          const ch = db.channel(channelId)!;
          messagesTotal++;
          deliver(ch, { t: "msg", msg });
          ok({ id: msg.id });
          if (emit) emit({ type: "msg", msg, channel: ch, user: me, device: dev, at: msg.createdAt });
          notifyMessage(ch, msg, me);
          return;
        }
        case "edit": {
          const id = asId(m.id);
          const text = clean(m.text, MAX_TEXT);
          if (!id || !text) return err("bad_edit", "invalid edit");
          const r = db.edit(me.id, id, text);
          if (r === "forbidden") return err("forbidden", "só dá pra editar suas mensagens");
          if (!r) return err("not_found", "mensagem não existe");
          const ch = db.channel(r.channelId)!;
          deliver(ch, { t: "edited", msg: r });
          ok();
          if (emit) emit({ type: "edit", msg: r, channel: ch, user: me, device: dev, at: Date.now() });
          return;
        }
        case "delete": {
          const id = asId(m.id);
          if (!id) return err("bad_delete", "invalid delete");
          const r = db.delete(me.id, id);
          if (r === "forbidden") return err("forbidden", "só dá pra apagar suas mensagens");
          if (!r) return err("not_found", "mensagem não existe");
          deliver(db.channel(r.channelId), { t: "deleted", id, channelId: r.channelId });
          ok();
          if (emit) emit({ type: "delete", id, user: me, device: dev, at: Date.now() });
          return;
        }
        case "history": {
          // No `before` → the latest page (opening a channel); with `before` → older messages.
          const channelId = channelOf(m);
          if (!db.canSee(me.id, channelId)) return err("forbidden", "você não está nesta conversa");
          const before = asId(m.before);
          const messages = before ? db.before(channelId, before, PAGE) : db.latest(channelId, PAGE);
          send(ws, { t: "history", channelId, older: !!before, messages, hasMore: messages.length === PAGE });
          ok();
          return;
        }
        case "channel.create": {
          // Only the Anfitrião. members "all" (default) → public, everyone including future people;
          // a list → private, just them (the creator is always in).
          if (!can(roles, me.id, "channel.create")) return err("forbidden", "só o Anfitrião cria canais");
          const name = cleanLine(m.name, MAX_CHANNEL).replace(/^#+/, "").trim();
          if (!name) return err("bad_name", "dê um nome ao canal");
          const list = Array.isArray(m.members) ? [...new Set(m.members.filter((x: unknown) => typeof x === "string"))] as string[] : null;
          if (list && !list.some((u) => u !== me.id)) return err("no_members", "escolha pelo menos uma pessoa");
          let ch: Channel;
          try {
            ch = list ? db.createChannel({ kind: "private", name, by: me.id, members: list }) : db.createChannel({ kind: "public", name, by: me.id });
          } catch (e: any) {
            if (e?.message === "exists") return err("exists", `já existe um canal chamado “${name}”`);
            if (e?.message === "bad_name") return err("bad_name", "use letras ou números no nome");
            throw e;
          }
          deliver(ch, { t: "channel", channel: ch });
          ok({ channel: ch });
          return;
        }
        case "dm.open": {
          // Anyone opens a 1x1 with someone; the Anfitrião can also open one between two other people.
          const b = typeof m.userId === "string" ? m.userId : "";
          const a = typeof m.from === "string" && m.from ? m.from : me.id;
          if (!b || a === b) return err("bad_dm", "escolha outra pessoa");
          if (!db.user(a) || !db.user(b)) return err("not_found", "pessoa não encontrada");
          if (a !== me.id && b !== me.id && !can(roles, me.id, "dm.bridge")) return err("forbidden", "só o Anfitrião cria conversa entre outras pessoas");
          const { channel, created } = db.openDm(a, b, me.id);
          if (created) deliver(channel, { t: "channel", channel });
          ok({ channel, created });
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
        case "push.subscribe": {
          // This browser's push subscription (from PushManager.subscribe with our VAPID key).
          const sub = validSubscription(m.subscription);
          if (!sub) return err("bad_subscription", "inscrição de notificação inválida");
          db.savePushSub(dev.id, me.id, sub, m.preview !== false);
          ok();
          return;
        }
        case "push.unsubscribe": {
          if (typeof m.endpoint === "string") db.dropPushSub(m.endpoint, dev.id);
          ok();
          return;
        }
        case "push.test": {
          // "Testar": a notification to this device's browsers, right now.
          const subs = db.pushSubsOfDevice(dev.id).filter((x) => typeof m.endpoint !== "string" || x.endpoint === m.endpoint);
          if (!subs.length) return err("no_subscription", "este aparelho não está inscrito");
          void Promise.all(subs.map((sub) =>
            deliverPush(sub, { title: "teiachat", body: "As notificações estão funcionando 🎉", tag: "teia-test", channelId: GENERAL, url: "/" })))
            .then((results) => {
              const sent = results.filter(Boolean).length;
              if (sent) ok({ sent });
              else err("push_failed", "o serviço de notificações não aceitou o envio");
            });
          return;
        }
        case "notify.set": {
          // How much a conversation notifies me: all | mentions | none, or null = default.
          const channelId = channelOf(m);
          if (!db.canSee(me.id, channelId)) return err("forbidden", "você não está nesta conversa");
          const level = m.level === null ? null : ["all", "mentions", "none"].includes(m.level) ? m.level : undefined;
          if (level === undefined) return err("bad_level", "nível inválido");
          db.setNotifyLevel(me.id, channelId, level);
          ok({ prefs: db.notifyPrefs(me.id) });
          return;
        }
        case "typing": {
          const channelId = channelOf(m);
          if (!db.canSee(me.id, channelId)) return;
          deliver(db.channel(channelId), { t: "typing", userId: me.id, channelId }, ws);
          return;
        }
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
  };

  const server = Bun.serve<WsData>({ port: opts.port ?? 7777, hostname: opts.hostname ?? "0.0.0.0", fetch, websocket });

  /** HTTPS listeners, one per address, all on the same port. Empty when HTTPS is off or failed. */
  let secure: Srv[] = [];
  let httpsError: string | null = null;
  function listenSecure(t: TlsOptions): Srv[] {
    const out: Srv[] = [];
    let port = t.port;
    let first: unknown = null;
    for (const hostname of t.hostnames) {
      try {
        const s = Bun.serve<WsData>({ port, hostname, tls: { cert: t.cert, key: t.key }, fetch, websocket });
        out.push(s);
        port = s.port ?? port; // keep every address on one port, even when asked for 0
      } catch (e) {
        first ??= e;
      }
    }
    if (!out.length) throw first ?? new Error("nenhum endereço para o HTTPS");
    return out;
  }
  if (tls) {
    try {
      secure = listenSecure(tls);
    } catch (e: any) {
      httpsError = String(e?.message ?? e);
    }
  }

  return {
    server,
    db,
    /** Port of the HTTPS listeners, or null when HTTPS isn't running. */
    httpsPort: (): number | null => secure[0]?.port ?? null,
    /** Why HTTPS isn't running although it was asked for (bind failed), else null. */
    httpsError: () => httpsError,
    /**
     * New certificate (renewal). Bun can't swap TLS on a live listener, so the HTTPS listeners restart on the
     * same port; their tabs reconnect on their own. Throws if the new listeners can't start.
     */
    setTls(next: { cert: string; key: string }) {
      if (!tls) return;
      const t: TlsOptions = { ...tls, ...next, port: secure[0]?.port ?? tls.port };
      for (const s of secure) s.stop(true);
      secure = [];
      tls = t;
      try {
        secure = listenSecure(t);
        httpsError = null;
      } catch (e: any) {
        httpsError = String(e?.message ?? e);
        throw e;
      }
    },
    /** Turn HTTPS on after the start (Tailscale connected late). Throws if it can't listen. */
    enableTls(t: TlsOptions) {
      if (secure.length) return;
      try {
        secure = listenSecure(t);
        tls = t;
        httpsError = null;
      } catch (e: any) {
        httpsError = String(e?.message ?? e);
        throw e;
      }
    },
    /** Turn HTTPS off (this machine left that tailnet); plain HTTP stops redirecting to it. */
    disableTls() {
      for (const s of secure) s.stop(true);
      secure = [];
      tls = null;
    },
    /** This machine's Tailscale login, learned or changed after the start: the default Anfitrião. */
    setAutoHost(login: string | null) {
      autoHost = login;
      refreshRoles();
    },
    stats(): ServerStats {
      return {
        online: [...online].map(([userId, devs]) => ({ userId, deviceIds: [...devs.keys()] })),
        sockets,
        messagesTotal,
        startedAt,
      };
    },
    /** Current role holders (role → user id). */
    roles: () => roles,
    stop() {
      clearInterval(watcher);
      for (const t of timers) clearTimeout(t);
      timers.clear();
      for (const s of secure) s.stop(true);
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
  --db <path>     arquivo SQLite (env TEIA_DB, padrão ./data/teiachat.db)
  --https <m>     HTTPS com o certificado da Tailscale (env TEIA_HTTPS): auto (padrão), on, off
  --https-port <n>  porta do HTTPS (env TEIA_HTTPS_PORT, padrão 7443)
  --anfitriao <login>  define o Anfitrião (env TEIA_ANFITRIAO; padrão: login da Tailscale desta máquina)`);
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

  const { httpsMode, setupHttps, httpsUrl, keepRenewed, watchTailscale } = await import("./https");
  const { tailscaleStatus } = await import("./tailscale");
  const mode = httpsMode(arg("https") ?? Bun.env.TEIA_HTTPS);
  if (!mode) {
    console.error("✗ --https aceita auto, on ou off");
    process.exit(1);
  }
  const httpsPort = Number(arg("https-port") ?? Bun.env.TEIA_HTTPS_PORT ?? 7443);
  const ts = await tailscaleStatus();
  const secure = await setupHttps(mode, hostname, httpsPort, ts);
  if (!secure.ok && secure.fatal) {
    console.error(`✗ HTTPS: ${secure.reason}`);
    process.exit(1);
  }
  const { subjectOf } = await import("./roles");
  const hostArg = arg("anfitriao") ?? Bun.env.TEIA_ANFITRIAO;
  const app = createServer({
    port, hostname, dbPath, tls: secure.ok ? secure.tls : undefined,
    autoHost: ts.login, setHost: hostArg ? subjectOf(hostArg) : null,
  });
  const p = app.server.port;
  const sp = app.httpsPort();
  const renew = (t: TlsOptions) => keepRenewed(t.domain, t, (next) => {
    try { app.setTls(next); console.log("  certificado HTTPS renovado"); } catch (e) { console.error("✗ falhou ao trocar o certificado HTTPS:", e); }
  });
  let stopRenew = secure.ok && sp ? renew(secure.tls) : null;
  const stopWatching = watchTailscale({
    mode, bindHost: hostname, port: httpsPort, first: { status: ts, https: secure.ok && !sp ? { ok: false, reason: "", fatal: false } : secure },
    onNote: (text) => console.log(`  ${text}`),
    onTlsOff: () => { stopRenew?.(); stopRenew = null; app.disableTls(); },
    onLogin: (login) => app.setAutoHost(login),
    onTls: (t) => {
      try {
        app.enableTls(t);
        stopRenew = renew(t);
        console.log(`  https    ${httpsUrl(t.domain, app.httpsPort() ?? t.port)}   (Tailscale conectou)`);
      } catch (e: any) { console.error(`  HTTPS não subiu: ${e?.message ?? e}`); }
    },
  });
  const show = hostname === "0.0.0.0" ? addrs : addrs.filter((a) => a.address === hostname);
  const label = { loopback: "local  ", lan: "LAN    ", tailnet: "tailnet" } as const;

  console.log(`\n  🕸  teiachat ${VERSION}  ·  db: ${dbPath}\n`);
  if (secure.ok && sp) console.log(`  https    ${httpsUrl(secure.tls.domain, sp)}   (certificado da Tailscale · identidade automática)`);
  for (const a of show) console.log(`  ${label[a.kind]}  http://${a.address}:${p}   (${a.iface})`);
  if (show.some((a) => a.kind === "tailnet")) {
    const dns = await selfDnsName();
    if (dns) console.log(`  tailnet  http://${dns}:${p}   (MagicDNS · identidade automática)`);
  }
  if (!secure.ok && mode !== "off") console.log(`\n  HTTPS: ${secure.reason}`);
  else if (secure.ok && !sp) console.log(`\n  HTTPS não subiu: ${app.httpsError()}`);
  console.log("");

  const bye = () => {
    stopWatching();
    stopRenew?.();
    app.stop();
    process.exit(0);
  };
  process.on("SIGINT", bye);
  process.on("SIGTERM", bye);
}

if (import.meta.main) main();
