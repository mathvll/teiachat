// DOM rendering: message list, online list, header bits. No socket logic here.
import { E, S, user, initial, sameDay, hhmm, oneLine } from "./state.js";

const GROUP_MS = 5 * 60_000;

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
  el.textContent = initial(u.name);
  el.style.background = u.color;
}

function msgEl(m, prev) {
  const el = document.createElement("div");
  el.className = "msg";
  el.dataset.id = m.id;
  el.dataset.user = m.userId;
  const head = !prev || prev.userId !== m.userId || m.createdAt - prev.createdAt > GROUP_MS || !sameDay(prev.createdAt, m.createdAt);
  if (head) el.classList.add("head");
  el.innerHTML =
    `<div class="avatar"></div>` +
    `<div class="bubble"><div class="meta"><span class="name"></span><span class="time"></span></div>` +
    `<div class="q"></div><div class="body"></div></div>` +
    `<span class="stamp"></span><div class="actions"></div>`;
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
  const t = el.querySelector(".time");
  t.textContent = hhmm(m.createdAt);
  t.title = new Date(m.createdAt).toLocaleString();
  el.querySelector(".stamp").textContent = hhmm(m.createdAt);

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
  // time inside the bubble (only visible in the compact layouts)
  const bt = document.createElement("span");
  bt.className = "btime";
  bt.textContent = hhmm(m.createdAt);
  body.append(bt);

  el.querySelector(".actions").innerHTML =
    `<button data-act="reply" title="Responder">↩︎</button>` +
    (mine ? `<button data-act="edit" title="Editar">✎</button><button data-act="delete" class="danger" title="Apagar">🗑</button>` : "");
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

export function renderAll() {
  const frag = document.createDocumentFragment();
  let prev = null;
  for (const id of S.order) {
    const m = S.msgs.get(id);
    if (!prev || !sameDay(prev.createdAt, m.createdAt)) frag.append(dayEl(m.createdAt));
    frag.append(msgEl(m, prev));
    prev = m;
  }
  E.list.replaceChildren(frag);
  E.loadMore.hidden = !S.hasMore;
}

export function append(m) {
  const prev = S.msgs.get(S.order[S.order.length - 1]);
  S.order.push(m.id);
  if (!prev || !sameDay(prev.createdAt, m.createdAt)) E.list.append(dayEl(m.createdAt));
  E.list.append(msgEl(m, prev));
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
}

export function renderMe() {
  if (!S.me) return;
  for (const a of E.meAvatars) paintAvatar(a, S.me);
  for (const n of E.meNames) n.textContent = S.me.name;
  E.version.textContent = S.version ? `v${S.version}` : "";
}

export function renderOnline() {
  for (const c of E.onlineCounts) c.textContent = S.online.size;
  const ids = [...S.online].sort((a, b) => (a === S.me?.id ? -1 : b === S.me?.id ? 1 : user(a).name.localeCompare(user(b).name)));
  E.onlineList.replaceChildren(
    ...ids.map((id) => {
      const u = user(id);
      const li = document.createElement("li");
      const av = document.createElement("span");
      av.className = "avatar";
      paintAvatar(av, u);
      const name = document.createElement("span");
      name.textContent = u.name;
      li.append(av, name);
      if (id === S.me?.id) {
        const you = document.createElement("span");
        you.className = "you";
        you.textContent = "você";
        li.append(you);
      }
      return li;
    }),
  );
}

export function setConn(state) {
  const title = { on: "Conectado", wait: "Conectando…", off: "Desconectado — tentando de novo" }[state];
  for (const c of E.conns) { c.className = "conn " + state; c.title = title; }
  if (state !== "on") setLatency("");
}

export function setLatency(text) {
  for (const l of E.latencies) l.textContent = text;
}

export function renderTyping() {
  const names = [...S.typers.keys()].filter((id) => id !== S.me?.id).map((id) => user(id).name);
  E.typing.style.color = "";
  E.typing.textContent =
    names.length === 0 ? "" :
    names.length === 1 ? `${names[0]} está digitando…` :
    names.length <= 3 ? `${names.join(", ")} estão digitando…` : "várias pessoas digitando…";
}

let noteTimer;
export function flashNote(text) {
  E.typing.textContent = text;
  E.typing.style.color = "var(--danger)";
  clearTimeout(noteTimer);
  noteTimer = setTimeout(renderTyping, 3000);
}

export function updateTitle() {
  document.title = S.unread ? `(${S.unread}) teiachat` : "teiachat";
}

// ---------- scrolling ----------
export const atBottom = () => E.scroller.scrollHeight - E.scroller.scrollTop - E.scroller.clientHeight < 80;
export const toBottom = () => { E.scroller.scrollTop = E.scroller.scrollHeight; E.jump.hidden = true; };
