// WebSocket connection + server event handling.
import { E, S, store, guessDevice } from "./state.js";
import * as R from "./render.js";
import { clearCtx, autosize } from "./composer.js";
import { openJoin } from "./profile.js";

let ws, retry = 0, pingTimer, retryTimer;

export const out = (o) => (ws?.readyState === 1 ? (ws.send(JSON.stringify(o)), true) : false);
export const isOpen = () => !!ws;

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
    clearInterval(pingTimer);
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connect, Math.min(5000, 200 * 2 ** retry++));
  };
}

const ping = () => out({ t: "ping", at: performance.now() });

// Reconnect right away when a phone/laptop wakes up instead of waiting for the backoff.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && ws && ws.readyState === 3) { clearTimeout(retryTimer); retry = 0; connect(); }
});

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
      S.msgs = new Map(m.messages.map((x) => [x.id, x]));
      S.order = m.messages.map((x) => x.id);
      S.online = new Map(m.online.map((o) => [o.u, new Set(o.d)]));
      S.hasMore = m.hasMore;
      R.renderAll();
      R.toBottom();
      R.setConn("on");
      R.renderMe();
      R.renderOnline();
      ping(); clearInterval(pingTimer); pingTimer = setInterval(ping, 10_000);
      if (autoJoined) { autoJoined = false; R.toast(`Entrou como ${m.me.name} · ${m.device.label}`); }
      break;
    }
    case "msg": {
      const x = m.msg;
      const stick = R.atBottom() || x.userId === S.me?.id;
      S.msgs.set(x.id, x);
      R.append(x);
      clearTimeout(S.typers.get(x.userId));
      S.typers.delete(x.userId);
      R.renderTyping();
      if (stick) R.toBottom(); else E.jump.hidden = false;
      if (document.hidden && x.userId !== S.me?.id) { S.unread++; R.updateTitle(); }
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
      S.order = [...new Set([...m.messages.map((x) => x.id), ...S.order])].sort((a, b) => a - b);
      S.hasMore = m.hasMore;
      S.loadingMore = false;
      const before = E.scroller.scrollHeight;
      R.renderAll();
      E.scroller.scrollTop += E.scroller.scrollHeight - before;
      break;
    }
    case "user": {
      S.users.set(m.user.id, m.user);
      if (m.user.id === S.me?.id) { S.me = m.user; R.renderMe(); }
      R.refreshUser(m.user.id);
      R.renderOnline();
      break;
    }
    case "device":
      S.devices.set(m.device.id, m.device);
      if (m.device.id === S.device?.id) { S.device = m.device; R.renderMe(); }
      R.refreshDevice(m.device.id);
      R.renderOnline();
      break;
    case "resync":
      ws.close(); // two identities were merged; reconnect for a fresh snapshot
      break;
    case "presence":
      S.online = new Map(m.online.map((o) => [o.u, new Set(o.d)]));
      R.renderOnline();
      break;
    case "typing":
      clearTimeout(S.typers.get(m.userId));
      S.typers.set(m.userId, setTimeout(() => { S.typers.delete(m.userId); R.renderTyping(); }, 3500));
      R.renderTyping();
      break;
    case "pong":
      R.setLatency(`${Math.max(1, Math.round(performance.now() - m.at))} ms`);
      break;
    case "error":
      R.flashNote(m.msg);
      break;
  }
}
