// teiachat client — vanilla JS, no build step.
const $ = (id) => document.getElementById(id);
const E = {
  list: $("list"), scroller: $("scroller"), loadMore: $("loadMore"), jump: $("jump"),
  form: $("form"), input: $("input"), sendBtn: $("sendBtn"),
  ctx: $("ctx"), ctxLabel: $("ctxLabel"), ctxCancel: $("ctxCancel"), typing: $("typing"),
  conn: $("conn"), latency: $("latency"), meBtn: $("meBtn"),
  onlineBtn: $("onlineBtn"), onlineCount: $("onlineCount"), onlinePanel: $("onlinePanel"),
  nameDlg: $("nameDlg"), nameForm: $("nameForm"), nameInput: $("nameInput"),
};

const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};

const S = {
  me: null,
  token: store.get("teia.token"),
  name: store.get("teia.name"),
  users: new Map(),
  msgs: new Map(),
  order: [],
  online: new Set(),
  hasMore: false,
  loadingMore: false,
  replyTo: null,
  editing: null,
  unread: 0,
  typers: new Map(),
};
const touch = matchMedia("(hover: none)").matches;
const GROUP_MS = 5 * 60_000;

// ---------- socket ----------
let ws, retry = 0, pingTimer;

function connect() {
  setConn("wait");
  ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws.onopen = () => {
    retry = 0;
    ws.send(JSON.stringify({ t: "hello", token: S.token, name: S.name }));
  };
  ws.onmessage = (e) => handle(JSON.parse(e.data));
  ws.onclose = () => {
    setConn("off");
    clearInterval(pingTimer);
    E.latency.textContent = "";
    setTimeout(connect, Math.min(5000, 200 * 2 ** retry++));
  };
}

const out = (o) => (ws?.readyState === 1 ? (ws.send(JSON.stringify(o)), true) : false);

function setConn(state) {
  E.conn.className = "conn " + state;
  E.conn.title = { on: "Conectado", wait: "Conectando…", off: "Desconectado — tentando de novo" }[state];
}

function handle(m) {
  switch (m.t) {
    case "welcome": {
      S.me = m.me;
      S.token = m.token; store.set("teia.token", m.token);
      S.name = m.me.name; store.set("teia.name", m.me.name);
      S.users = new Map(m.users.map((u) => [u.id, u]));
      S.msgs = new Map(m.messages.map((x) => [x.id, x]));
      S.order = m.messages.map((x) => x.id);
      S.online = new Set(m.online);
      S.hasMore = m.hasMore;
      renderAll();
      toBottom();
      setConn("on");
      E.meBtn.textContent = S.me.name;
      renderOnline();
      ping(); clearInterval(pingTimer); pingTimer = setInterval(ping, 10_000);
      break;
    }
    case "msg": {
      const x = m.msg;
      const stick = atBottom() || x.userId === S.me?.id;
      S.msgs.set(x.id, x);
      append(x);
      S.typers.delete(x.userId); renderTyping();
      if (stick) toBottom(); else E.jump.hidden = false;
      if (document.hidden && x.userId !== S.me?.id) { S.unread++; updateTitle(); }
      break;
    }
    case "edited":
      S.msgs.set(m.msg.id, m.msg);
      refresh(m.msg.id);
      break;
    case "deleted": {
      const x = S.msgs.get(m.id);
      if (x) { x.deletedAt = Date.now(); x.text = ""; refresh(x.id); }
      if (S.editing === m.id) { E.input.value = ""; clearCtx(); }
      if (S.replyTo === m.id) clearCtx();
      break;
    }
    case "history": {
      for (const x of m.messages) S.msgs.set(x.id, x);
      S.order = [...new Set([...m.messages.map((x) => x.id), ...S.order])].sort((a, b) => a - b);
      S.hasMore = m.hasMore;
      S.loadingMore = false;
      const before = E.scroller.scrollHeight;
      renderAll();
      E.scroller.scrollTop += E.scroller.scrollHeight - before;
      break;
    }
    case "user": {
      S.users.set(m.user.id, m.user);
      if (m.user.id === S.me?.id) { S.me = m.user; E.meBtn.textContent = m.user.name; }
      E.list.querySelectorAll(`.msg[data-user="${m.user.id}"]`).forEach((el) => fill(el, S.msgs.get(+el.dataset.id)));
      renderOnline();
      break;
    }
    case "presence":
      S.online = new Set(m.online);
      renderOnline();
      break;
    case "typing":
      clearTimeout(S.typers.get(m.userId));
      S.typers.set(m.userId, setTimeout(() => { S.typers.delete(m.userId); renderTyping(); }, 3500));
      renderTyping();
      break;
    case "pong":
      E.latency.textContent = `${Math.max(1, Math.round(performance.now() - m.at))} ms`;
      break;
    case "error":
      flashNote(m.msg);
      break;
  }
}

const ping = () => out({ t: "ping", at: performance.now() });

// ---------- rendering ----------
const user = (id) => S.users.get(id) ?? { id, name: "?", color: "#888" };
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const hhmm = (ts) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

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

function msgEl(m, prev) {
  const el = document.createElement("div");
  el.className = "msg";
  el.dataset.id = m.id;
  el.dataset.user = m.userId;
  const head = !prev || prev.userId !== m.userId || m.createdAt - prev.createdAt > GROUP_MS || !sameDay(prev.createdAt, m.createdAt);
  if (head) el.classList.add("head");
  el.innerHTML = `<div class="avatar"></div><span class="stamp"></span><div class="meta"><span class="name"></span><span class="time"></span></div><div class="q"></div><div class="body"></div><div class="actions"></div>`;
  fill(el, m);
  return el;
}

function fill(el, m) {
  if (!m) return;
  const u = user(m.userId);
  const mine = m.userId === S.me?.id;
  const av = el.querySelector(".avatar");
  av.textContent = (u.name[0] || "?").toUpperCase();
  av.style.background = u.color;
  const nm = el.querySelector(".name");
  nm.textContent = u.name;
  nm.style.color = u.color;
  el.querySelector(".time").textContent = hhmm(m.createdAt);
  el.querySelector(".time").title = new Date(m.createdAt).toLocaleString();
  el.querySelector(".stamp").textContent = hhmm(m.createdAt);

  const q = el.querySelector(".q");
  q.textContent = "";
  if (m.reply) q.append(quoteEl(m.reply));

  const body = el.querySelector(".body");
  body.textContent = "";
  el.classList.toggle("deleted", !!m.deletedAt);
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
  b.textContent = "↪ " + user(live?.userId ?? r.userId).name;
  const s = document.createElement("span");
  s.textContent = deleted ? "mensagem apagada" : text.replace(/\s+/g, " ").slice(0, 140);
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

function renderAll() {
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

function append(m) {
  const prev = S.msgs.get(S.order[S.order.length - 1]);
  S.order.push(m.id);
  if (!prev || !sameDay(prev.createdAt, m.createdAt)) E.list.append(dayEl(m.createdAt));
  E.list.append(msgEl(m, prev));
}

function refresh(id) {
  const el = E.list.querySelector(`.msg[data-id="${id}"]`);
  if (el) fill(el, S.msgs.get(id));
  // Update quotes of messages replying to this one.
  E.list.querySelectorAll(`.quote[data-jump="${id}"]`).forEach((q) => {
    const parent = q.closest(".msg");
    fill(parent, S.msgs.get(+parent.dataset.id));
  });
}

function renderOnline() {
  E.onlineCount.textContent = S.online.size;
  E.onlinePanel.replaceChildren(
    ...[...S.online].map((id) => {
      const u = user(id);
      const d = document.createElement("div");
      const dot = document.createElement("i");
      dot.style.background = u.color;
      d.append(dot, u.name + (id === S.me?.id ? " (você)" : ""));
      return d;
    }),
  );
}

function renderTyping() {
  const names = [...S.typers.keys()].filter((id) => id !== S.me?.id).map((id) => user(id).name);
  E.typing.style.color = "";
  E.typing.textContent =
    names.length === 0 ? "" :
    names.length === 1 ? `${names[0]} está digitando…` :
    names.length <= 3 ? `${names.join(", ")} estão digitando…` : "várias pessoas digitando…";
}

let noteTimer;
function flashNote(text) {
  E.typing.textContent = text;
  E.typing.style.color = "var(--danger)";
  clearTimeout(noteTimer);
  noteTimer = setTimeout(renderTyping, 3000);
}

// ---------- scrolling ----------
const atBottom = () => E.scroller.scrollHeight - E.scroller.scrollTop - E.scroller.clientHeight < 80;
const toBottom = () => { E.scroller.scrollTop = E.scroller.scrollHeight; E.jump.hidden = true; };

E.scroller.addEventListener("scroll", () => {
  if (atBottom()) E.jump.hidden = true;
  if (E.scroller.scrollTop < 300 && S.hasMore && !S.loadingMore && S.order.length) {
    S.loadingMore = out({ t: "history", before: S.order[0] });
  }
}, { passive: true });
E.jump.onclick = toBottom;

function jumpTo(id) {
  const el = E.list.querySelector(`.msg[data-id="${id}"]`);
  if (!el) return flashNote("mensagem antiga — role pra cima pra carregar");
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
}

// ---------- message actions ----------
E.list.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-act]");
  const msg = e.target.closest(".msg");
  if (btn && msg) {
    const id = +msg.dataset.id;
    const act = btn.dataset.act;
    if (act === "reply") startReply(id);
    else if (act === "edit") startEdit(id);
    else if (act === "delete") {
      if (btn.dataset.armed) out({ t: "delete", id });
      else {
        btn.dataset.armed = "1";
        btn.textContent = "apagar?";
        setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = "🗑"; } }, 2500);
      }
    }
    return;
  }
  const q = e.target.closest(".quote");
  if (q) return jumpTo(+q.dataset.jump);
  if (touch && msg && !e.target.closest("a")) {
    const was = msg.classList.contains("active");
    E.list.querySelectorAll(".msg.active").forEach((x) => x.classList.remove("active"));
    if (!was) msg.classList.add("active");
  }
});

function setCtx(html) {
  E.ctxLabel.replaceChildren(...html);
  E.ctx.hidden = false;
  E.input.focus();
}

function startReply(id) {
  const m = S.msgs.get(id);
  if (!m || m.deletedAt) return;
  if (S.editing) { E.input.value = ""; S.editing = null; }
  S.replyTo = id;
  const b = document.createElement("b");
  b.textContent = user(m.userId).name;
  setCtx(["Respondendo ", b, ": " + m.text.replace(/\s+/g, " ").slice(0, 80)]);
}

function startEdit(id) {
  const m = S.msgs.get(id);
  if (!m || m.deletedAt || m.userId !== S.me?.id) return;
  S.replyTo = null;
  S.editing = id;
  E.input.value = m.text;
  autosize();
  const b = document.createElement("b");
  b.textContent = "Editando mensagem";
  setCtx([b, " · Esc cancela"]);
  E.input.setSelectionRange(m.text.length, m.text.length);
}

function clearCtx() {
  S.replyTo = null;
  if (S.editing) { S.editing = null; }
  E.ctx.hidden = true;
}

E.ctxCancel.onclick = () => { if (S.editing) E.input.value = ""; clearCtx(); autosize(); E.input.focus(); };

// ---------- composer ----------
function autosize() {
  E.input.style.height = "auto";
  E.input.style.height = E.input.scrollHeight + 2 + "px";
  E.sendBtn.disabled = !E.input.value.trim();
}

let lastTyping = 0;
E.input.addEventListener("input", () => {
  autosize();
  const now = Date.now();
  if (!S.editing && E.input.value && now - lastTyping > 2000) { lastTyping = now; out({ t: "typing" }); }
});

E.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !touch) {
    e.preventDefault();
    E.form.requestSubmit();
  } else if (e.key === "Escape" && (S.editing || S.replyTo)) {
    if (S.editing) E.input.value = "";
    clearCtx();
    autosize();
  } else if (e.key === "ArrowUp" && !E.input.value) {
    const lastMine = [...S.order].reverse().map((id) => S.msgs.get(id)).find((m) => m.userId === S.me?.id && !m.deletedAt);
    if (lastMine) { e.preventDefault(); startEdit(lastMine.id); }
  }
});

E.form.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = E.input.value.trim();
  if (!text) return;
  const ok = S.editing
    ? out({ t: "edit", id: S.editing, text })
    : out({ t: "send", text, replyTo: S.replyTo });
  if (!ok) return flashNote("sem conexão — a mensagem continua aqui");
  E.input.value = "";
  lastTyping = 0;
  clearCtx();
  autosize();
  E.input.focus();
});

// ---------- header / name ----------
E.onlineBtn.onclick = () => { E.onlinePanel.hidden = !E.onlinePanel.hidden; };
document.addEventListener("click", (e) => {
  if (!E.onlinePanel.hidden && !e.target.closest("#onlinePanel, #onlineBtn")) E.onlinePanel.hidden = true;
});

E.meBtn.onclick = () => {
  E.nameInput.value = S.me?.name ?? "";
  E.nameDlg.showModal();
  E.nameInput.select();
};

E.nameForm.addEventListener("submit", () => {
  const name = E.nameInput.value.trim().slice(0, 32);
  if (!name) return;
  S.name = name;
  store.set("teia.name", name);
  if (S.me) out({ t: "rename", name });
  else connect();
});

E.nameDlg.addEventListener("cancel", (e) => { if (!S.me && !ws) e.preventDefault(); });

// ---------- unread badge ----------
function updateTitle() { document.title = S.unread ? `(${S.unread}) teiachat` : "teiachat"; }
document.addEventListener("visibilitychange", () => { if (!document.hidden) { S.unread = 0; updateTitle(); } });

// ---------- boot ----------
autosize();
if (S.name) connect();
else E.nameDlg.showModal();
