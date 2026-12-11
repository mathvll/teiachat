// Notifications, in three levels:
//
//   1. in the page: a short sound, the count in the tab title and a dot on the favicon
//   2. this tab in the background: a system notification shown by the page itself
//   3. app closed / phone locked: Web Push — the server sends it through the browser's push service
//      (Apple, Google, Mozilla, Microsoft), encrypted end to end to this browser
//
// What notifies is the same rule as the server's (src/notify.ts): never my own messages; per
// conversation "all" | "mentions" (mentions and replies to me) | "none". Defaults: 1x1 and private
// channels → all, public channels → mentions. The permission is only asked from a click.
import { E, S, store, user } from "./state.js";
import { request } from "./socket.js";
import { toast, busy } from "./ui.js";

const LEVELS = { all: "Todas as mensagens", mentions: "Só menções e respostas", none: "Nada (silenciado)" };
const BELL = {
  all: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.5a6 6 0 0 0-6 6v3.6L4.3 15a1 1 0 0 0 .9 1.5h13.6a1 1 0 0 0 .9-1.5L18 12.1V8.5a6 6 0 0 0-6-6Zm-2.6 15.5a2.7 2.7 0 0 0 5.2 0Z"/></svg>`,
  mentions: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M12 3.5a5 5 0 0 0-5 5v3.9L5.4 15.5h13.2L17 12.4V8.5a5 5 0 0 0-5-5Z"/><path fill="currentColor" d="M9.4 18a2.7 2.7 0 0 0 5.2 0Z"/></svg>`,
  none: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M12 3.5a5 5 0 0 0-5 5v3.9L5.4 15.5h13.2L17 12.4V8.5a5 5 0 0 0-5-5Z"/><path fill="currentColor" d="M9.4 18a2.7 2.7 0 0 0 5.2 0Z"/><path stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M4 4l16 16"/></svg>`,
};

// ---------- what this browser can do ----------
const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const canNotify = () => "Notification" in window;
const canPush = () => isSecureContext && "serviceWorker" in navigator && "PushManager" in window;

/** Why this browser can't get notifications right now, in the user's words; null = it can. */
export function blocker() {
  if (!isSecureContext) return "https";
  if (isIOS && !standalone()) return "ios-install";
  if (!canNotify()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  return null;
}

const prefs = {
  sound: () => store.get("teia.sound") !== "off",
  preview: () => store.get("teia.preview") !== "off",
};

// ---------- the rule ----------
const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function isMention(text, name) {
  const t = fold(text);
  if (/(^|[^\w@])@(todos|all|everyone)\b/.test(t)) return true;
  const n = fold(name).trim();
  if (!n) return false;
  const words = n.split(/\s+/);
  const handles = new Set([words[0], words.join(""), words.join("_"), words.join(".")]);
  for (const m of t.matchAll(/(?:^|[^\w@])@([\p{L}\p{N}_.]+)/gu)) if (handles.has(m[1].replace(/[._]+$/, ""))) return true;
  return false;
}

export const defaultLevel = (ch) => (ch?.kind === "public" ? "mentions" : "all");
export const levelOf = (ch) => (ch && S.notify.prefs[ch.id]) || defaultLevel(ch);

export function concernsMe(x) {
  if (!S.me || x.userId === S.me.id) return false;
  const ch = S.channels.get(x.channelId ?? "geral");
  const level = levelOf(ch);
  if (level === "none") return false;
  if (level === "all") return true;
  return isMention(x.text, S.me.name) || (x.reply && x.reply.userId === S.me.id);
}

// ---------- level 1: sound + badge ----------
let audio;
function ping() {
  if (!prefs.sound()) return;
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === "suspended") audio.resume();
    const t = audio.currentTime;
    for (const [f, at] of [[880, 0], [1320, 0.09]]) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + at);
      g.gain.exponentialRampToValueAtTime(0.12, t + at + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.22);
      o.connect(g).connect(audio.destination);
      o.start(t + at);
      o.stop(t + at + 0.25);
    }
  } catch {}
}
// Browsers only allow sound after the user touched the page once.
const unlock = () => { try { audio ??= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch {} };

let favicon, faviconBase;
/** Dot on the tab icon and the app badge on the home screen / dock. */
export function setBadge(n) {
  favicon ??= document.querySelector("link[rel=icon]");
  faviconBase ??= favicon?.href;
  if (favicon) {
    if (!n) favicon.href = faviconBase;
    else {
      const c = document.createElement("canvas");
      c.width = c.height = 64;
      const g = c.getContext("2d");
      g.font = "52px serif";
      g.textBaseline = "top";
      g.fillText("🕸", 2, 6);
      g.fillStyle = "#dc3b3b";
      g.beginPath();
      g.arc(48, 16, 14, 0, Math.PI * 2);
      g.fill();
      favicon.href = c.toDataURL("image/png");
    }
  }
  try { n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.(); } catch {}
}

// ---------- level 2/3: system notifications ----------
let reg = null; // ServiceWorkerRegistration
let sub = null; // this browser's PushSubscription, if any

async function registration() {
  if (!canPush()) return null;
  if (reg) return reg;
  // subscribe/showNotification need an *active* worker: wait for it after registering
  const ok = await navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => null);
  if (ok) reg = await navigator.serviceWorker.ready;
  return reg;
}

const b64uBytes = (s) => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};
const sameKey = (buf, key) => {
  if (!buf) return false;
  const a = new Uint8Array(buf), b = b64uBytes(key);
  return a.length === b.length && a.every((x, i) => x === b[i]);
};

async function sendSubscription() {
  if (!sub) return;
  await request({ t: "push.subscribe", subscription: sub.toJSON(), preview: prefs.preview() });
}

/** After every (re)join: tell the server about the subscription we already have (it may have been
 *  merged, cleaned, or the server's key may have changed). */
async function resync() {
  if (!canPush() || !canNotify() || Notification.permission !== "granted") return;
  const r = await registration();
  if (!r) return;
  sub = await r.pushManager.getSubscription();
  if (sub && S.notify.vapid && !sameKey(sub.options?.applicationServerKey, S.notify.vapid)) {
    await sub.unsubscribe().catch(() => {});
    sub = null;
  }
  if (!sub && store.get("teia.push") !== "off") sub = await subscribe(r).catch((e) => (console.warn("push subscribe:", e), null));
  await sendSubscription().catch(() => {});
  renderSettings();
}

/** Subscribe with the server's key; the push service can hang (no network to it), so give up after 20 s. */
function subscribe(r) {
  return Promise.race([
    r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(S.notify.vapid) }),
    new Promise((_, rej) => setTimeout(() => rej(new Error("o serviço de notificações não respondeu")), 20_000)),
  ]);
}

/** "Ativar": ask permission (must come from a click) and subscribe this browser. */
export async function enable() {
  const why = blocker();
  if (why) return explain(why);
  const perm = await Notification.requestPermission();
  if (perm !== "granted") {
    renderSettings();
    return toast(perm === "denied" ? "Notificações bloqueadas nas configurações do navegador" : "Tudo bem, fica para depois");
  }
  store.set("teia.push", "on");
  hideBanner();
  const r = await registration();
  if (r && S.notify.vapid) {
    try {
      sub = (await r.pushManager.getSubscription()) ?? (await subscribe(r));
      await sendSubscription();
    } catch (e) {
      toast(`Não consegui inscrever este aparelho: ${e.message}`, "error");
    }
  }
  renderSettings();
  toast(sub ? "Notificações ativadas neste aparelho" : "Notificações ativadas enquanto o teiachat estiver aberto", "ok");
}

export async function disable() {
  store.set("teia.push", "off");
  if (sub) {
    const endpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => {});
    sub = null;
    await request({ t: "push.unsubscribe", endpoint }).catch(() => {});
  }
  renderSettings();
  toast("Notificações desativadas neste aparelho");
}

const enabledHere = () => canNotify() && Notification.permission === "granted" && store.get("teia.push") !== "off";

/** Level 2: the tab is in the background and this browser has no push (push would duplicate it). */
async function localNotification(x) {
  if (!enabledHere() || sub) return;
  const ch = S.channels.get(x.channelId ?? "geral");
  const who = user(x.userId).name;
  const where = !ch || ch.kind === "dm" ? "" : `${ch.kind === "private" ? "🔒 " : "#"}${ch.name}`;
  const title = where ? `${who} em ${where}` : who;
  const body = prefs.preview() ? x.text.replace(/\s+/g, " ").slice(0, 180) : "Nova mensagem";
  const opts = { body, tag: `teia-${ch?.id ?? "geral"}`, renotify: true, icon: "/icon-192.png", data: { channelId: ch?.id ?? null } };
  try {
    const r = await registration();
    if (r) return r.showNotification(title, opts);
    const n = new Notification(title, opts);
    n.onclick = () => { focus(); openChannel(ch?.id); n.close(); };
  } catch {}
}

// ---------- incoming messages ----------
/** Called by socket.js for every new message. */
export function onMessage(x) {
  if (!concernsMe(x)) return;
  const elsewhere = (x.channelId ?? "geral") !== S.channelId;
  if (document.hidden) {
    ping();
    localNotification(x);
  } else if (elsewhere) ping();
}

let openChannel = () => {};

// ---------- settings (profile dialog) ----------
function explain(why) {
  const msg = {
    https: "Notificações precisam do endereço https:// do teiachat (o da Tailscale).",
    "ios-install": "No iPhone/iPad: toque em Compartilhar → “Adicionar à Tela de Início” e abra o teiachat por lá.",
    unsupported: "Este navegador não suporta notificações.",
    denied: "As notificações estão bloqueadas para este site. Libere nas configurações do navegador.",
  }[why];
  toast(msg);
}

function statusText() {
  const why = blocker();
  if (why === "https") return "Abra pelo endereço https:// para ativar.";
  if (why === "ios-install") return "No iPhone, adicione à Tela de Início (Compartilhar → Adicionar à Tela de Início) e abra por lá.";
  if (why === "unsupported") return "Este navegador não suporta notificações.";
  if (why === "denied") return "Bloqueadas nas configurações do navegador.";
  if (!enabledHere()) return "Desativadas neste aparelho.";
  return sub ? "Ativadas — chegam mesmo com o app fechado." : "Ativadas enquanto o teiachat estiver aberto.";
}

export function renderSettings() {
  const box = document.getElementById("notifySection");
  if (!box) return;
  const on = enabledHere();
  const why = blocker();
  box.querySelector("#ntStatus").textContent = statusText();
  const toggle = box.querySelector("#ntToggle");
  toggle.querySelector(".btn-label").textContent = on ? "Desativar" : "Ativar";
  toggle.hidden = why === "https" || why === "unsupported" || why === "ios-install";
  toggle.disabled = why === "denied";
  box.querySelector("#ntTest").hidden = !sub;
  box.querySelector("#ntPreview").checked = prefs.preview();
  box.querySelector("#ntSound").checked = prefs.sound();
}

// ---------- per conversation (bell in the header) ----------
export function renderBell() {
  const btn = document.getElementById("bellBtn");
  const ch = S.channels.get(S.channelId);
  if (!btn || !ch) return;
  const lv = levelOf(ch);
  btn.innerHTML = BELL[lv];
  btn.dataset.level = lv;
  btn.title = `Notificações desta conversa: ${LEVELS[lv]}`;
  btn.setAttribute("aria-label", btn.title);
}

function openBellMenu() {
  const menu = document.getElementById("bellMenu");
  const ch = S.channels.get(S.channelId);
  if (!ch) return;
  if (!menu.hidden) return closeBellMenu();
  const def = defaultLevel(ch);
  const lv = levelOf(ch);
  menu.replaceChildren(
    ...Object.entries(LEVELS).map(([k, label]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", String(k === lv));
      b.innerHTML = `${BELL[k]}<span>${label}${k === def ? ' <small class="muted">padrão</small>' : ""}</span>`;
      b.addEventListener("click", () => setLevel(ch.id, k === def ? null : k));
      return b;
    }),
  );
  if (!enabledHere()) {
    const hint = document.createElement("button");
    hint.type = "button";
    hint.className = "bell-hint";
    hint.textContent = "🔔 Ativar notificações neste aparelho…";
    hint.addEventListener("click", () => { closeBellMenu(); enable(); });
    menu.append(hint);
  }
  menu.hidden = false;
  setTimeout(() => addEventListener("pointerdown", outside, true));
}

function outside(e) {
  if (!e.target.closest("#bellMenu, #bellBtn")) closeBellMenu();
}
function closeBellMenu() {
  document.getElementById("bellMenu").hidden = true;
  removeEventListener("pointerdown", outside, true);
}

async function setLevel(channelId, level) {
  closeBellMenu();
  const before = { ...S.notify.prefs };
  if (level) S.notify.prefs[channelId] = level;
  else delete S.notify.prefs[channelId];
  renderBell();
  document.dispatchEvent(new Event("teia:notify-prefs"));
  try {
    const r = await request({ t: "notify.set", channelId, level });
    S.notify.prefs = r.prefs ?? S.notify.prefs;
  } catch (e) {
    S.notify.prefs = before;
    toast(e.message, "error");
  }
  renderBell();
  document.dispatchEvent(new Event("teia:notify-prefs"));
}

// ---------- one-time banner ----------
function showBanner() {
  const el = document.getElementById("notifyBanner");
  if (!el || store.get("teia.notifyAsk") === "no" || store.get("teia.push") === "off") return;
  const why = blocker();
  if (why === "https" || why === "unsupported" || why === "denied") return;
  if (!why && Notification.permission === "granted") return;
  el.querySelector(".nb-text").textContent = why === "ios-install"
    ? "Para receber notificações no iPhone, adicione o teiachat à Tela de Início (Compartilhar → Adicionar à Tela de Início)."
    : "Receber notificações de mensagens novas neste aparelho?";
  el.querySelector("#nbYes").hidden = why === "ios-install";
  el.hidden = false;
}
function hideBanner() {
  const el = document.getElementById("notifyBanner");
  if (el) el.hidden = true;
}

// ---------- wiring ----------
/** From the welcome frame. */
export function onWelcome(n) {
  S.notify = { vapid: n?.vapid ?? null, prefs: n?.prefs ?? {} };
  renderBell();
  resync();
  setTimeout(showBanner, 1500);
  // ?c=<channel> from a notification that opened a new window
  const c = new URLSearchParams(location.search).get("c");
  if (c) {
    history.replaceState(null, "", location.pathname);
    if (S.channels.has(c)) openChannel(c);
  }
}

/** Close notifications of the conversation that's on screen; clear the badge when nothing's unread. */
async function clearShown() {
  if (document.hidden) return;
  try {
    const r = reg ?? (canPush() ? await navigator.serviceWorker.getRegistration() : null);
    for (const n of (await r?.getNotifications({ tag: `teia-${S.channelId}` })) ?? []) n.close();
    if (!S.unread && !(await r?.getNotifications())?.length) navigator.clearAppBadge?.();
  } catch {}
}

export function initNotify({ open }) {
  openChannel = open;
  addEventListener("pointerdown", unlock, { once: true, capture: true });
  addEventListener("keydown", unlock, { once: true, capture: true });
  document.addEventListener("visibilitychange", clearShown);
  document.addEventListener("teia:channel", () => { renderBell(); clearShown(); });
  if (canPush()) {
    navigator.serviceWorker.addEventListener("message", (e) => {
      if (e.data?.t === "open" && e.data.channelId) openChannel(e.data.channelId);
    });
  }

  document.getElementById("bellBtn")?.addEventListener("click", openBellMenu);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeBellMenu(); });

  document.getElementById("nbYes")?.addEventListener("click", () => enable());
  document.getElementById("nbNo")?.addEventListener("click", () => { store.set("teia.notifyAsk", "no"); hideBanner(); });

  const box = document.getElementById("notifySection");
  if (box) {
    box.querySelector("#ntToggle").addEventListener("click", () => (enabledHere() ? disable() : enable()));
    box.querySelector("#ntTest").addEventListener("click", (e) => {
      const btn = e.currentTarget;
      busy(btn, async () => {
        const r = await request({ t: "push.test", endpoint: sub?.endpoint }, 15000);
        toast("Enviada — deve aparecer em instantes", "ok");
        return r;
      }).catch((err) => toast(err.message, "error"));
    });
    box.querySelector("#ntPreview").addEventListener("change", (e) => {
      store.set("teia.preview", e.target.checked ? "on" : "off");
      sendSubscription().catch((err) => toast(err.message, "error"));
    });
    box.querySelector("#ntSound").addEventListener("change", (e) => {
      store.set("teia.sound", e.target.checked ? "on" : "off");
      if (e.target.checked) ping();
    });
  }
}
