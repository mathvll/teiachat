// DOM rendering: message list, typing bubble, header bits. No socket logic here.
import { setBadge } from "./notify.js";
import { E, S, user, device, deviceIcon, initial, sameDay, hhmm, oneLine, isHost, ROLE_LABEL } from "./state.js";
import { dots, leave, reducedMotion, toast } from "./ui.js";

export { toast };

const GROUP_MS = 5 * 60_000;
const REPLY_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M10 8.2V5.6a.8.8 0 0 0-1.36-.57L3.5 10.1a.8.8 0 0 0 0 1.14l5.14 5.07A.8.8 0 0 0 10 15.74V13.1c4.2-.1 7.03 1.03 9.36 4.31.27.38.86.15.8-.31C19.5 11.83 16.2 8.66 10 8.2Z"/></svg>`;

function dayLabel(ts) {
  const d = new Date(ts), now = new Date();
  if (sameDay(ts, now)) return "Hoje";
  if (sameDay(ts, now - 864e5)) return "Ontem";
  return d.toLocaleDateString([], { day: "2-digit", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

function dayEl(ts) {
  const d = document.createElement("div");
  d.className = "day";
  d.textContent = dayLabel(ts);
  return d;
}

export function paintAvatar(el, u) {
  el.classList.remove("sk");
  el.textContent = initial(u.name);
  el.style.backgroundColor = u.color;
  el.style.backgroundImage = u.avatar ? `url(${JSON.stringify(u.avatar)})` : "";
  el.classList.toggle("img", !!u.avatar);
}

/** Same sender, close in time, same day → one visual group. */
const grouped = (a, b) => !!a && !!b && a.userId === b.userId && b.createdAt - a.createdAt <= GROUP_MS && sameDay(a.createdAt, b.createdAt);

function msgEl(m, prev, next) {
  const el = document.createElement("div");
  el.className = "msg";
  el.dataset.id = m.id;
  el.dataset.user = m.userId;
  if (!grouped(prev, m)) el.classList.add("head");
  if (!grouped(m, next)) el.classList.add("tail");
  el.innerHTML =
    `<div class="avatar"></div>` +
    `<div class="bubble"><div class="meta"><span class="name"></span><span class="role-tag" hidden></span></div><div class="q"></div><div class="body"></div>` +
    `<button class="reply-btn" data-act="reply" title="Responder" aria-label="Responder">${REPLY_SVG}</button></div>` +
    `<div class="actions"></div>`;
  fill(el, m);
  return el;
}

export function fill(el, m) {
  if (!m) return;
  const u = user(m.userId);
  const mine = m.userId === S.me?.id;
  el.classList.toggle("mine", mine);
  el.classList.toggle("deleted", !!m.deletedAt);
  paintAvatar(el.querySelector(".avatar"), u);

  const nm = el.querySelector(".name");
  nm.textContent = u.name;
  nm.style.color = u.color;
  const tag = el.querySelector(".role-tag");
  tag.hidden = !isHost(m.userId);
  tag.textContent = ROLE_LABEL;

  const q = el.querySelector(".q");
  q.replaceChildren(...(m.reply ? [quoteEl(m.reply)] : []));

  const body = el.querySelector(".body");
  body.textContent = "";
  if (m.deletedAt) body.textContent = "mensagem apagada";
  else {
    linkify(body, m.text);
    if (m.editedAt) {
      const s = document.createElement("span");
      s.className = "edited";
      s.textContent = "(editada)";
      s.title = new Date(m.editedAt).toLocaleString();
      body.append(s);
    }
  }
  // footer: device + time
  const bt = document.createElement("span");
  bt.className = "btime";
  bt.title = new Date(m.createdAt).toLocaleString();
  const d = m.deviceId ? device(m.deviceId) : null;
  if (d?.label && !m.deletedAt) {
    const dev = document.createElement("span");
    dev.className = "dev";
    dev.innerHTML = deviceIcon(d.os);
    dev.append(" " + d.label);
    dev.title = `enviado de ${d.label}`;
    bt.append(dev);
  }
  bt.append(hhmm(m.createdAt));
  body.append(bt);

  // Other people's messages: a small reply button on the bubble's corner (every device).
  // Mine: the hover toolbar (mouse) or the bottom sheet (touch) has reply/edit/delete.
  const canReply = !mine && !m.deletedAt;
  el.classList.toggle("can-reply", canReply);
  el.querySelector(".reply-btn").hidden = !canReply;
  el.querySelector(".actions").innerHTML = mine
    ? `<button data-act="reply" title="Responder">↩︎</button><button data-act="edit" title="Editar">✎</button><button data-act="delete" class="danger" title="Apagar">🗑</button>`
    : "";
}

function quoteEl(r) {
  // Prefer the live copy (reflects later edits/deletes), fall back to the server snapshot.
  const live = S.msgs.get(r.id);
  const deleted = live ? !!live.deletedAt : r.deleted;
  const text = live ? live.text : r.text;
  const d = document.createElement("div");
  d.className = "quote";
  d.dataset.jump = r.id;
  const b = document.createElement("b");
  b.textContent = user(live?.userId ?? r.userId).name;
  const s = document.createElement("span");
  s.textContent = deleted ? "mensagem apagada" : oneLine(text, 140);
  d.append(b, s);
  return d;
}

function linkify(node, text) {
  const re = /https?:\/\/[^\s<>"']+/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    let url = m[0];
    const trail = url.match(/[.,;:!?)\]]+$/);
    if (trail) url = url.slice(0, -trail[0].length);
    node.append(text.slice(last, m.index));
    const a = document.createElement("a");
    a.href = url; a.textContent = url; a.target = "_blank"; a.rel = "noopener noreferrer";
    node.append(a);
    last = m.index + url.length;
    re.lastIndex = last;
  }
  node.append(text.slice(last));
}

/** "Este é o começo de #projetos" / "… da sua conversa com Ana", for a conversation with no messages yet. */
function emptyEl() {
  const ch = S.channels.get(S.channelId);
  const d = document.createElement("div");
  d.className = "empty-ch";
  const b = document.createElement("b");
  const s = document.createElement("span");
  if (ch?.kind === "dm") {
    const peer = ch.members.find((u) => u !== S.me?.id) ?? ch.members[0];
    b.textContent = user(peer).name;
    s.textContent = "Começo da conversa de vocês. Só vocês dois veem estas mensagens.";
  } else {
    b.textContent = `#${ch?.name ?? "geral"}`;
    s.textContent = ch?.kind === "private" ? `Canal privado: só as ${ch.members.length} pessoas dele veem estas mensagens.` : "Este é o começo do canal.";
  }
  d.append(b, s);
  return d;
}

/** A conversation is being opened: the shared loader in the middle of the list. */
export function renderLoading() {
  const d = document.createElement("div");
  d.className = "list-loading";
  d.append(dots("carregando conversa"));
  E.list.replaceChildren(d);
  E.loadMore.hidden = true;
}

/** Re-fill every visible message in place (names, role tags) without rebuilding the list. */
export function refreshAllMsgs() {
  E.list.querySelectorAll(".msg").forEach((el) => fill(el, S.msgs.get(+el.dataset.id)));
}

export function renderAll() {
  const frag = document.createDocumentFragment();
  if (!S.order.length && !S.hasMore) frag.append(emptyEl());
  const msgs = S.order.map((id) => S.msgs.get(id));
  msgs.forEach((m, i) => {
    const prev = msgs[i - 1];
    if (!prev || !sameDay(prev.createdAt, m.createdAt)) frag.append(dayEl(m.createdAt));
    frag.append(msgEl(m, prev, msgs[i + 1]));
  });
  // First real content replaces the skeleton with a short cross-fade.
  if (E.list.getAttribute("aria-busy") === "true") {
    E.list.removeAttribute("aria-busy");
    E.list.classList.add("reveal");
    E.list.addEventListener("animationend", () => E.list.classList.remove("reveal"), { once: true });
  }
  E.list.replaceChildren(frag);
  renderLoadMore();
}

/** Spinner row above the oldest message: dots while a page is loading. */
export function renderLoadMore() {
  E.loadMore.hidden = !S.hasMore;
  const loading = !!S.loadingMore;
  if (loading && !E.loadMore.firstChild) E.loadMore.append(dots("carregando mensagens antigas"));
  else if (!loading) E.loadMore.replaceChildren();
}

/** Append a live message. `animate` plays the iMessage-like entrance. */
export function append(m, { animate = true } = {}) {
  E.list.querySelector(".empty-ch, .list-loading")?.remove();
  const prev = S.msgs.get(S.order[S.order.length - 1]);
  S.order.push(m.id);
  if (!prev || !sameDay(prev.createdAt, m.createdAt)) E.list.append(dayEl(m.createdAt));
  if (grouped(prev, m)) E.list.querySelector(`.msg[data-id="${prev.id}"]`)?.classList.remove("tail");
  const el = msgEl(m, prev, null);
  if (animate && !reducedMotion()) {
    el.classList.add("enter");
    el.addEventListener("animationend", () => el.classList.remove("enter"), { once: true });
  }
  E.list.append(el);
  return el;
}

export function refresh(id) {
  const el = E.list.querySelector(`.msg[data-id="${id}"]`);
  if (el) fill(el, S.msgs.get(id));
  // messages quoting this one
  E.list.querySelectorAll(`.quote[data-jump="${id}"]`).forEach((q) => {
    const parent = q.closest(".msg");
    fill(parent, S.msgs.get(+parent.dataset.id));
  });
}

export function refreshUser(id) {
  E.list.querySelectorAll(`.msg[data-user="${id}"]`).forEach((el) => fill(el, S.msgs.get(+el.dataset.id)));
  renderTyping(true);
}

export function refreshDevice(id) {
  for (const m of S.msgs.values()) {
    if (m.deviceId !== id) continue;
    const el = E.list.querySelector(`.msg[data-id="${m.id}"]`);
    if (el) fill(el, m);
  }
}

export function renderMe() {
  if (!S.me) return;
  for (const a of E.meAvatars) paintAvatar(a, S.me);
  for (const n of E.meNames) {
    n.textContent = S.me.name;
    if (isHost(S.me.id)) {
      const t = document.createElement("span");
      t.className = "role-tag";
      t.textContent = ROLE_LABEL;
      n.append(" ", t);
    }
  }
  for (const d of E.meDevices) {
    const bits = [S.me.note || S.device?.label, "editar perfil"].filter(Boolean);
    d.textContent = bits.join(" · ");
  }
  E.version.textContent = S.version ? `v${S.version}` : "";
}

export function setConn(state) {
  const title = { on: "Conectado", wait: "Conectando…", off: "Desconectado — tentando de novo" }[state];
  for (const c of E.conns) { c.className = "conn " + state; c.title = title; }
  if (state !== "on") setLatency("");
}

export function setLatency(text) {
  for (const l of E.latencies) l.textContent = text;
}

// ---------- typing bubble ----------
/**
 * Shows who's typing as an iMessage-style bubble with bouncing dots after the last message.
 * `instant` skips the exit animation (used when their message arrives: the bubble "becomes" it).
 */
export function renderTyping(instant = false) {
  const ids = [...S.typers.keys()].filter((id) => id !== S.me?.id);
  const row = E.typing;
  if (!ids.length) {
    if (row.hidden) return;
    if (instant) { row.classList.remove("leaving"); row.hidden = true; }
    else leave(row);
    return;
  }
  const stick = atBottom();
  const names = ids.map((id) => user(id).name);
  const label =
    names.length === 1 ? `${names[0]} está digitando` :
    names.length <= 3 ? `${names.slice(0, -1).join(", ")} e ${names.at(-1)} estão digitando` : "várias pessoas digitando";

  const avs = document.createElement("div");
  avs.className = "typing-avatars";
  for (const id of ids.slice(0, 3)) {
    const a = document.createElement("span");
    a.className = "avatar";
    paintAvatar(a, user(id));
    avs.append(a);
  }
  const bubble = document.createElement("div");
  bubble.className = "typing-bubble";
  bubble.append(dots(label));
  const who = document.createElement("span");
  who.className = "typing-name";
  who.textContent = names.length <= 2 ? names.join(" e ") : `${names.length} pessoas`;
  row.replaceChildren(avs, bubble, who);
  row.setAttribute("aria-label", label);

  row.classList.remove("leaving"); // cancels an exit in progress
  const wasHidden = row.hidden;
  row.hidden = false;
  if (wasHidden && stick) toBottom(true);
}

export function updateTitle() {
  const ch = S.channels.get(S.channelId);
  const name = !ch ? "teiachat" : ch.kind === "dm" ? user(ch.members.find((u) => u !== S.me?.id) ?? ch.members[0]).name : `#${ch.name}`;
  document.title = `${S.unread ? `(${S.unread}) ` : ""}${ch ? `${name} · teiachat` : "teiachat"}`;
  setBadge(S.unread);
}

// ---------- scrolling ----------
export const atBottom = () => E.scroller.scrollHeight - E.scroller.scrollTop - E.scroller.clientHeight < 80;
export const toBottom = (smooth = false) => {
  E.scroller.scrollTo({ top: E.scroller.scrollHeight, behavior: smooth && !reducedMotion() ? "smooth" : "auto" });
  E.jump.hidden = true;
};
