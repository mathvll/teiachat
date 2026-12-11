// WebSocket connection + server event handling.
import { E, S, store, guessDevice } from "./state.js";
import * as R from "./render.js";
import { renderPeople } from "./people.js";
import { clearCtx, autosize } from "./composer.js";
import { openJoin, joined } from "./profile.js";
import { reportActivity } from "./activity.js";
import { onWelcome as notifyWelcome, onMessage as notifyMessage, concernsMe } from "./notify.js";
import { GENERAL, markRead, onBackgroundMessage, onChannel, onRoles, renderChannels, renderRoom, restoreChannel } from "./channels.js";

let ws, retry = 0, pingTimer, retryTimer;

export const out = (o) => (ws?.readyState === 1 ? (ws.send(JSON.stringify(o)), true) : false);
export const isOpen = () => !!ws;

// ---------- request / reply ----------
// Any frame sent with request() carries a `ref`; the server answers {t:"ok", ref} or
// {t:"error", ref, msg}. This is what drives loading/success/error states in the UI (ui.busy).
let seq = 0;
const pending = new Map(); // ref -> { res, rej, timer }

export class RequestError extends Error {
  constructor(msg, code) { super(msg); this.code = code; }
}

export function request(o, timeout = 8000) {
  return new Promise((res, rej) => {
    const ref = ++seq;
    if (!out({ ...o, ref })) return rej(new RequestError("sem conexão", "offline"));
    const timer = setTimeout(() => {
      pending.delete(ref);
      rej(new RequestError("o servidor não respondeu", "timeout"));
    }, timeout);
    pending.set(ref, { res, rej, timer });
  });
}

function settle(ref, err, value) {
  const p = pending.get(ref);
  if (!p) return false;
  pending.delete(ref);
  clearTimeout(p.timer);
  err ? p.rej(err) : p.res(value);
  return true;
}

function failAll() {
  for (const ref of [...pending.keys()]) settle(ref, new RequestError("conexão caiu", "offline"));
}

let autoJoined = false;

/** Server told us who Tailscale thinks we are; decide how to join. */
function onIntro(m) {
  S.intro = m;
  const g = guessDevice();
  if (S.token) {
    // known browser: token decides; name/device only matter if the server forgot us
    out({ t: "hello", token: S.token, name: S.name, device: g.label, os: g.os });
  } else if (m.existing) {
    // same Tailscale account already has a profile → this is just another device of theirs
    autoJoined = true;
    out({ t: "hello", os: g.os });
  } else {
    openJoin(m, (hello) => out({ t: "hello", ...hello }));
  }
}

export function connect() {
  R.setConn("wait");
  ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws.onopen = () => { retry = 0; }; // server speaks first ("intro")
  ws.onmessage = (e) => handle(JSON.parse(e.data));
  ws.onclose = () => {
    R.setConn("off");
    failAll();
    clearInterval(pingTimer);
    clearTimeout(retryTimer);
    if (S.loadingMore) { S.loadingMore = false; R.renderLoadMore(); }
    retryTimer = setTimeout(connect, Math.min(5000, 200 * 2 ** retry++));
  };
}

const ping = () => out({ t: "ping", at: performance.now() });

// Reconnect right away when a phone/laptop wakes up instead of waiting for the backoff.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && ws && ws.readyState === 3) { clearTimeout(retryTimer); retry = 0; connect(); }
});

function setPresence(list) {
  const before = new Set(S.online.keys());
  S.online = new Map(list.map((o) => [o.u, new Set(o.d)]));
  S.away = new Set(list.filter((o) => o.away).map((o) => o.u));
  // someone who just went offline was "seen" now
  for (const id of before) if (!S.online.has(id)) S.lastSeen.set(id, Date.now());
}

function handle(m) {
  switch (m.t) {
    case "intro":
      onIntro(m);
      break;
    case "welcome": {
      S.me = m.me;
      S.device = m.device;
      S.tailnetLinked = m.tailnet;
      S.devices = new Map(m.devices.map((d) => [d.id, d]));
      S.version = m.version;
      S.token = m.token; store.set("teia.token", m.token);
      S.name = m.me.name; store.set("teia.name", m.me.name);
      S.users = new Map(m.users.map((u) => [u.id, u]));
      S.lastSeen = new Map(m.users.filter((u) => u.lastSeen).map((u) => [u.id, u.lastSeen]));
      const previous = S.loaded ? S.channelId : null;
      S.roles = m.roles ?? { anfitriao: null };
      S.channels = new Map((m.channels ?? []).map((c) => [c.id, c]));
      S.views = new Map();
      S.channelId = m.channelId ?? GENERAL;
      S.msgs = new Map(m.messages.map((x) => [x.id, x]));
      S.order = m.messages.map((x) => x.id);
      setPresence(m.online);
      S.hasMore = m.hasMore;
      S.loadingMore = false;
      S.loaded = true;
      R.renderAll();
      R.toBottom();
      R.setConn("on");
      R.renderMe();
      renderPeople();
      restoreChannel(previous);
      notifyWelcome(m.notify);
      reportActivity();
      joined();
      ping(); clearInterval(pingTimer); pingTimer = setInterval(ping, 10_000);
      if (autoJoined) { autoJoined = false; R.toast(`Entrou como ${m.me.name} · ${m.device.label}`, "ok"); }
      break;
    }
    case "msg": {
      const x = m.msg;
      notifyMessage(x);
      if ((x.channelId ?? GENERAL) !== S.channelId) {
        S.msgs.set(x.id, x);
        onBackgroundMessage(x);
        if (document.hidden && concernsMe(x)) { S.unread++; R.updateTitle(); }
        break;
      }
      const ch = S.channels.get(S.channelId);
      if (ch) ch.lastId = Math.max(ch.lastId || 0, x.id);
      if (!document.hidden) markRead();
      const stick = R.atBottom() || x.userId === S.me?.id;
      S.msgs.set(x.id, x);
      // Their typing bubble turns into the message: drop it without an exit animation.
      if (S.typers.has(x.userId)) {
        clearTimeout(S.typers.get(x.userId));
        S.typers.delete(x.userId);
        R.renderTyping(true);
      }
      R.append(x);
      if (stick) R.toBottom(true); else E.jump.hidden = false;
      if (document.hidden && concernsMe(x)) { S.unread++; R.updateTitle(); }
      break;
    }
    case "edited":
      S.msgs.set(m.msg.id, m.msg);
      R.refresh(m.msg.id);
      break;
    case "deleted": {
      const x = S.msgs.get(m.id);
      if (x) { x.deletedAt = Date.now(); x.text = ""; R.refresh(x.id); }
      if (S.editing === m.id) { E.input.value = ""; clearCtx(); autosize(); }
      if (S.replyTo === m.id) clearCtx();
      break;
    }
    case "history": {
      for (const x of m.messages) S.msgs.set(x.id, x);
      const id = m.channelId ?? GENERAL;
      if (id !== S.channelId) {
        // arrived after switching away: keep it for when that conversation opens again
        if (!m.older) S.views.set(id, { order: m.messages.map((x) => x.id), hasMore: m.hasMore });
        break;
      }
      if (!m.older) {
        S.order = m.messages.map((x) => x.id);
        S.hasMore = m.hasMore;
        S.loadingMore = false;
        R.renderAll();
        R.toBottom();
        break;
      }
      S.order = [...new Set([...m.messages.map((x) => x.id), ...S.order])].sort((a, b) => a - b);
      S.hasMore = m.hasMore;
      S.loadingMore = false;
      const before = E.scroller.scrollHeight;
      R.renderAll();
      E.scroller.scrollTop += E.scroller.scrollHeight - before;
      break;
    }
    case "user": {
      const isNew = S.loaded && !S.users.has(m.user.id);
      S.users.set(m.user.id, { ...S.users.get(m.user.id), ...m.user });
      if (m.user.id === S.me?.id) { S.me = m.user; R.renderMe(); }
      R.refreshUser(m.user.id);
      renderPeople();
      renderChannels();
      renderRoom();
      if (isNew && m.user.id !== S.me?.id) R.toast(`${m.user.name} entrou na teia 👋`);
      break;
    }
    case "device":
      S.devices.set(m.device.id, m.device);
      if (m.device.id === S.device?.id) { S.device = m.device; R.renderMe(); }
      R.refreshDevice(m.device.id);
      renderPeople();
      break;
    case "resync":
      ws.close(); // two identities were merged; reconnect for a fresh snapshot
      break;
    case "presence":
      setPresence(m.online);
      renderPeople();
      renderChannels();
      break;
    case "channel":
      onChannel(m.channel, m.channel.createdBy === S.me?.id);
      break;
    case "roles":
      onRoles(m.roles);
      R.refreshAllMsgs();
      R.renderMe();
      renderPeople();
      break;
    case "typing":
      if ((m.channelId ?? GENERAL) !== S.channelId) break;
      clearTimeout(S.typers.get(m.userId));
      S.typers.set(m.userId, setTimeout(() => { S.typers.delete(m.userId); R.renderTyping(); }, 3500));
      R.renderTyping();
      break;
    case "pong":
      R.setLatency(`${Math.max(1, Math.round(performance.now() - m.at))} ms`);
      break;
    case "ok":
      settle(m.ref, null, m);
      break;
    case "error":
      // A reply to request(): the caller shows the error where it happened.
      if (m.ref && settle(m.ref, new RequestError(m.msg, m.code))) break;
      R.toast(m.msg, "error");
      break;
  }
}
