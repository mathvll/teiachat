// Channels: the sidebar lists (channels + 1x1s), switching the open conversation, unread marks, and the
// "new" dialog (a channel, for the Anfitrião; a 1x1, for everyone; a 1x1 between two others, Anfitrião only).
//
// The server decides who sees what and who may create what; this module only reflects it.
import { E, S, store, user, statusOf, ago, amHost, isCompact, isTouch } from "./state.js";
import * as R from "./render.js";
import { request } from "./socket.js";
import { busy, toast, openModal, closeModal } from "./ui.js";
import { closeDrawer } from "./actions.js";
import { countsText } from "./people.js";
import { stashComposer, restoreComposer } from "./composer.js";
import { levelOf, renderBell } from "./notify.js";
const BELL_OFF = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M12 3.5a5 5 0 0 0-5 5v3.9L5.4 15.5h13.2L17 12.4V8.5a5 5 0 0 0-5-5Z"/><path stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M4 4l16 16"/></svg>`;

export const GENERAL = "geral";
const LOCK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.5A4.5 4.5 0 0 0 7.5 7v2.5H7A2.5 2.5 0 0 0 4.5 12v7A2.5 2.5 0 0 0 7 21.5h10a2.5 2.5 0 0 0 2.5-2.5v-7A2.5 2.5 0 0 0 17 9.5h-.5V7A4.5 4.5 0 0 0 12 2.5Zm2.5 7h-5V7a2.5 2.5 0 0 1 5 0v2.5Z"/></svg>`;

export const current = () => S.channels.get(S.channelId);
/** The other person of a 1x1, from my point of view. */
export const peerOf = (ch) => ch?.members?.find((u) => u !== S.me?.id) ?? ch?.members?.[0];

/** What to call a conversation: "geral", "projetos", or the other person's name for a 1x1. */
export function nameOf(ch) {
  if (!ch) return "";
  return ch.kind === "dm" ? user(peerOf(ch)).name : ch.name;
}

/** How to mention a conversation in a sentence: "#geral", "conversa com Ana". */
export function labelOf(id) {
  const ch = S.channels.get(id);
  if (!ch) return "outra conversa";
  return ch.kind === "dm" ? `conversa com ${nameOf(ch)}` : `#${nameOf(ch)}`;
}

// ---------- unread ----------
const unread = (ch) => ch.id !== S.channelId && (ch.lastId || 0) > (S.read[ch.id] || 0);

export function markRead(id = S.channelId) {
  const ch = S.channels.get(id);
  if (!ch || (S.read[id] || 0) >= (ch.lastId || 0)) return;
  S.read[id] = ch.lastId || 0;
  store.set("teia.read", JSON.stringify(S.read));
}

/** First run on this browser: what's already there counts as read. */
function seedReadMarks() {
  if (Object.keys(S.read).length) return;
  for (const ch of S.channels.values()) S.read[ch.id] = ch.lastId || 0;
  store.set("teia.read", JSON.stringify(S.read));
}

// ---------- sidebar ----------
function itemEl(ch) {
  const li = document.createElement("li");
  const b = document.createElement("button");
  b.type = "button";
  b.className = "channel";
  b.dataset.ch = ch.id;
  b.classList.toggle("active", ch.id === S.channelId);
  b.classList.toggle("unread", unread(ch));
  if (ch.kind === "dm") {
    const peer = peerOf(ch);
    const av = document.createElement("span");
    av.className = "avatar ch-av";
    av.dataset.status = statusOf(peer);
    R.paintAvatar(av, user(peer));
    b.append(av);
  } else {
    const ic = document.createElement("span");
    ic.className = "ch-ic";
    if (ch.kind === "private") ic.innerHTML = LOCK;
    else ic.textContent = "#";
    b.append(ic);
  }
  const nm = document.createElement("span");
  nm.className = "ch-name";
  nm.textContent = nameOf(ch);
  const dot = document.createElement("span");
  dot.className = "ch-dot";
  dot.setAttribute("aria-hidden", "true");
  b.append(nm);
  if (levelOf(ch) === "none") {
    const m = document.createElement("span");
    m.className = "ch-muted";
    m.title = "silenciada";
    m.innerHTML = BELL_OFF;
    b.append(m);
    b.classList.add("muted-ch");
  }
  b.append(dot);
  b.title = ch.kind === "private" ? `${ch.name} · privado · ${ch.members?.length ?? 0} pessoas` : nameOf(ch);
  if (unread(ch)) b.setAttribute("aria-label", `${nameOf(ch)}, mensagens novas`);
  li.append(b);
  return li;
}

export function renderChannels() {
  if (!S.loaded) return;
  const all = [...S.channels.values()];
  const chans = all
    .filter((c) => c.kind !== "dm")
    .sort((a, b) => (a.id === GENERAL ? -1 : b.id === GENERAL ? 1 : a.name.localeCompare(b.name)));
  const dms = all
    .filter((c) => c.kind === "dm")
    .sort((a, b) => (b.lastId || 0) - (a.lastId || 0) || nameOf(a).localeCompare(nameOf(b)));
  E.channels.replaceChildren(...chans.map(itemEl));
  if (dms.length) E.dms.replaceChildren(...dms.map(itemEl));
  else {
    const hint = document.createElement("li");
    hint.className = "ch-hint";
    hint.textContent = "toque em alguém em Pessoas para conversar a sós";
    E.dms.replaceChildren(hint);
  }
  E.newChannel.hidden = !amHost();
}

/** Header: conversation name and the line under it. */
export function renderRoom() {
  const ch = current();
  if (!ch) return;
  const ic = ch.kind === "dm" ? "" : ch.kind === "private" ? `<span class="room-ic lock">${LOCK}</span>` : `<span class="room-ic">#</span>`;
  E.roomName.innerHTML = ic;
  E.roomName.append(ch.kind === "dm" ? nameOf(ch) : ` ${nameOf(ch)}`);
  let sub;
  if (ch.kind === "dm") {
    const peer = peerOf(ch);
    const st = statusOf(peer);
    sub = st === "online" ? "online" : st === "away" ? "ausente" : S.lastSeen.get(peer) ? `visto ${ago(S.lastSeen.get(peer))}` : "offline";
  } else if (ch.kind === "private") sub = `privado · ${ch.members?.length ?? 0} pessoas`;
  else sub = countsText();
  for (const el of E.roomSubs) el.textContent = sub;
  R.updateTitle();
  renderBell();
}

// ---------- switching ----------
/** `keepComposer`: the composer already belongs to `id` (going back to it after a reconnection). */
export function switchTo(id, { keepComposer = false } = {}) {
  const ch = S.channels.get(id);
  if (!ch) return;
  if (isCompact()) closeDrawer();
  if (id === S.channelId) return;

  // leave the current one as it is (messages, paging, draft)
  S.views.set(S.channelId, { order: S.order, hasMore: S.hasMore });
  if (!keepComposer) stashComposer(S.channelId);
  for (const t of S.typers.values()) clearTimeout(t);
  S.typers.clear();
  R.renderTyping(true);

  S.channelId = id;
  store.set("teia.channel", id);
  if (!keepComposer) restoreComposer(id);

  const v = S.views.get(id);
  if (v) {
    S.order = v.order;
    S.hasMore = v.hasMore;
    S.loadingMore = false;
    R.renderAll();
    R.toBottom();
  } else {
    S.order = [];
    S.hasMore = false;
    R.renderLoading();
    request({ t: "history", channelId: id }).catch((e) => toast(e.message, "error"));
  }
  markRead(id);
  renderChannels();
  renderRoom();
  if (!isTouch()) E.input.focus();
}

/** After (re)connecting: the snapshot is "geral"; go back to the conversation that was open. */
export function restoreChannel(previous) {
  seedReadMarks();
  const want = previous ?? store.get("teia.channel");
  // the snapshot already points to "geral", but the composer still holds what was written in `want`
  if (want && !S.channels.has(want)) stashComposer(want);
  renderChannels();
  renderRoom();
  if (want && want !== GENERAL && S.channels.has(want)) switchTo(want, { keepComposer: true });
  else markRead(GENERAL);
}

// ---------- server events ----------
export function onChannel(ch, fromMe) {
  const isNew = !S.channels.has(ch.id);
  S.channels.set(ch.id, ch);
  renderChannels();
  if (!isNew || fromMe) return;
  if (ch.kind === "dm") {
    const by = ch.createdBy;
    if (by && !ch.members.includes(by)) toast(`${user(by).name} criou uma conversa entre você e ${user(peerOf(ch)).name}`);
    else toast(`${user(peerOf(ch)).name} abriu uma conversa com você`);
  } else toast(`Novo canal ${ch.kind === "private" ? "privado " : ""}#${ch.name}`);
}

/** A message for a conversation that isn't open: remember it and mark the channel as unread. */
export function onBackgroundMessage(x) {
  const ch = S.channels.get(x.channelId);
  if (!ch) return;
  ch.lastId = Math.max(ch.lastId || 0, x.id);
  const v = S.views.get(x.channelId);
  if (v && !v.order.includes(x.id)) v.order.push(x.id);
  renderChannels();
}

export function onRoles(roles) {
  S.roles = roles;
  renderChannels();
}

// ---------- 1x1 ----------
/** Open (or create) the 1x1 with someone. `from` set = a bridge between two other people (Anfitrião). */
export async function openDm(userId, from) {
  if (!userId || userId === S.me?.id && !from) return;
  if (!from) {
    const existing = [...S.channels.values()].find((c) => c.kind === "dm" && c.members.includes(userId) && c.members.includes(S.me.id));
    if (existing) return switchTo(existing.id);
  }
  const r = await request({ t: "dm.open", userId, ...(from ? { from } : {}) });
  const ch = r.channel;
  if (ch.members.includes(S.me.id)) {
    S.channels.set(ch.id, S.channels.get(ch.id) ?? ch);
    renderChannels();
    switchTo(ch.id);
  } else {
    toast(r.created ? `Conversa criada entre ${user(ch.members[0]).name} e ${user(ch.members[1]).name}` : "Essas duas pessoas já têm uma conversa", "ok");
  }
}

// ---------- "new" dialog ----------
const D = { tab: "channel", selected: new Set(), from: null, to: null, saving: false };
const others = () => [...S.users.values()].filter((u) => u.id !== S.me?.id).sort((a, b) => a.name.localeCompare(b.name));

function personRow(u, { checked, radio }) {
  const li = document.createElement("li");
  const b = document.createElement("button");
  b.type = "button";
  b.className = "person-opt";
  b.dataset.user = u.id;
  b.setAttribute("role", radio ? "radio" : "checkbox");
  b.setAttribute("aria-checked", String(!!checked));
  const av = document.createElement("span");
  av.className = "avatar";
  R.paintAvatar(av, u);
  av.dataset.status = statusOf(u.id);
  const nm = document.createElement("span");
  nm.className = "nm";
  nm.textContent = u.id === S.me?.id ? "Você" : u.name;
  const mark = document.createElement("span");
  mark.className = "mark";
  mark.setAttribute("aria-hidden", "true");
  b.append(av, nm, mark);
  li.append(b);
  return li;
}

function renderPicker() {
  // channel pane
  E.chPeopleWrap.hidden = E.chAll.checked;
  const list = others();
  E.chPeople.replaceChildren(...list.map((u) => personRow(u, { checked: D.selected.has(u.id) })));
  E.chCount.textContent = `${D.selected.size} de ${list.length} marcadas`;
  E.chToggleAll.textContent = D.selected.size === list.length ? "Desmarcar todos" : "Marcar todos";
  if (!list.length) E.chCount.textContent = "ninguém mais entrou ainda";

  // 1x1 pane
  const host = amHost();
  E.dmFromWrap.hidden = !host;
  const me = S.me && S.users.get(S.me.id);
  if (host) E.dmFrom.replaceChildren(...[me, ...others()].filter(Boolean).map((u) => personRow(u, { checked: D.from === u.id, radio: true })));
  E.dmToLabel.textContent = D.from === S.me?.id ? "Com quem?" : `E ${user(D.from).name} com quem?`;
  const toList = [...S.users.values()].filter((u) => u.id !== D.from && (D.from !== S.me?.id || u.id !== S.me?.id)).sort((a, b) => a.name.localeCompare(b.name));
  E.dmTo.replaceChildren(...toList.map((u) => personRow(u, { checked: D.to === u.id, radio: true })));
  if (!toList.length) {
    const li = document.createElement("li");
    li.className = "ch-hint";
    li.textContent = "ninguém mais entrou ainda";
    E.dmTo.replaceChildren(li);
  }
  E.dmNote.textContent = D.from !== S.me?.id ? "Ponte: só as duas pessoas veem a conversa. Você não participa." : "";
  sync();
}

function sync() {
  let ok, label;
  if (D.tab === "channel") {
    ok = !!E.chName.value.trim() && (E.chAll.checked || D.selected.size > 0);
    label = E.chAll.checked ? "Criar canal" : "Criar canal privado";
  } else {
    ok = !!D.to;
    label = D.from === S.me?.id ? "Abrir conversa" : "Criar ponte";
  }
  E.chSubmit.querySelector(".btn-label").textContent = label;
  if (!D.saving) E.chSubmit.disabled = !ok;
}

function setTab(tab) {
  D.tab = tab;
  for (const b of E.chTabs.querySelectorAll("[data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  for (const p of E.channelForm.querySelectorAll("[data-pane]")) p.hidden = p.dataset.pane !== tab;
  E.channelTitle.textContent = tab === "channel" ? "Novo canal" : "Nova conversa";
  E.chNameErr.textContent = "";
  sync();
  if (tab === "channel" && !isTouch()) E.chName.focus();
}

export function openNew(tab = amHost() ? "channel" : "dm") {
  if (!S.loaded) return;
  D.saving = false;
  D.selected = new Set(others().map((u) => u.id)); // "todos" is the default
  D.from = S.me?.id ?? null;
  D.to = null;
  E.chName.value = "";
  E.chAll.checked = true;
  E.chNameErr.textContent = "";
  E.chTabs.hidden = !amHost(); // everyone else can only open a 1x1
  renderPicker();
  setTab(amHost() ? tab : "dm");
  if (isCompact()) closeDrawer();
  openModal(E.channelDlg);
  if (!(tab === "channel" && amHost() && !isTouch())) E.channelDlg.focus();
}

async function submit() {
  if (E.chSubmit.disabled || D.saving) return;
  D.saving = true;
  E.chNameErr.textContent = "";
  try {
    if (D.tab === "channel") {
      const frame = { t: "channel.create", name: E.chName.value.trim(), ...(E.chAll.checked ? {} : { members: [...D.selected] }) };
      const r = await busy(E.chSubmit, request(frame), { doneMs: 350 });
      onChannel(r.channel, true);
      closeModal(E.channelDlg);
      switchTo(r.channel.id);
    } else {
      await busy(E.chSubmit, openDm(D.to, D.from === S.me?.id ? undefined : D.from), { doneMs: 350 });
      closeModal(E.channelDlg);
    }
  } catch (e) {
    if (e.code === "exists" || e.code === "bad_name") {
      E.chNameErr.textContent = e.message;
      E.chName.focus();
    } else toast(e.message, "error");
  } finally {
    D.saving = false;
    sync();
  }
}

export function initChannels() {
  document.addEventListener("teia:notify-prefs", renderChannels);
  const onList = (e) => {
    const b = e.target.closest("[data-ch]");
    if (b) switchTo(b.dataset.ch);
  };
  E.channels.addEventListener("click", onList);
  E.dms.addEventListener("click", onList);
  E.newChannel.addEventListener("click", () => openNew("channel"));
  E.newDm.addEventListener("click", () => openNew("dm"));

  E.chTabs.addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]");
    if (b) setTab(b.dataset.tab);
  });
  E.chName.addEventListener("input", () => { E.chNameErr.textContent = ""; sync(); });
  E.chAll.addEventListener("change", () => {
    if (!E.chAll.checked && !D.selected.size) D.selected = new Set(others().map((u) => u.id));
    renderPicker();
  });
  E.chToggleAll.addEventListener("click", () => {
    const list = others();
    D.selected = D.selected.size === list.length ? new Set() : new Set(list.map((u) => u.id));
    renderPicker();
  });
  E.chPeople.addEventListener("click", (e) => {
    const b = e.target.closest("[data-user]");
    if (!b) return;
    const id = b.dataset.user;
    D.selected.has(id) ? D.selected.delete(id) : D.selected.add(id);
    renderPicker();
  });
  E.dmFrom.addEventListener("click", (e) => {
    const b = e.target.closest("[data-user]");
    if (!b) return;
    D.from = b.dataset.user;
    if (D.to === D.from) D.to = null;
    renderPicker();
  });
  E.dmTo.addEventListener("click", (e) => {
    const b = e.target.closest("[data-user]");
    if (!b) return;
    D.to = b.dataset.user;
    renderPicker();
  });

  E.channelForm.addEventListener("submit", (e) => { e.preventDefault(); submit(); });
  E.channelDlg.addEventListener("click", (e) => {
    if (e.target.closest("[data-close-channel]") || e.target === E.channelDlg) closeModal(E.channelDlg);
  });
  E.channelDlg.addEventListener("cancel", (e) => { e.preventDefault(); closeModal(E.channelDlg); });

  // reading: the open conversation counts as read while the tab is visible
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { markRead(); renderChannels(); renderRoom(); } });
}
