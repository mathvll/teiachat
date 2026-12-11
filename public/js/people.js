// Sidebar people list: everyone, ordered by status (online → ausente → offline), 5 at a time.
//
// States of the component:
//   loading  → skeleton rows (static in index.html) until the first snapshot
//   list     → rows; "Ver mais (n)" when there are more than `S.peopleLimit`
//   expanded → every row shown and more than 5 → "Mostrar menos"
//
// Rows are keyed by user id and updated in place, so a status change animates the dot and
// a reorder slides rows to their new place (FLIP) instead of rebuilding the list.
import { E, S, user, device, deviceIcon, statusOf, ago, isHost, ROLE_LABEL } from "./state.js";
import { paintAvatar } from "./render.js";
import { reducedMotion, toast } from "./ui.js";
import { openDm, renderRoom } from "./channels.js";

const STEP = 5;
const RANK = { online: 0, away: 1, offline: 2 };
const LABEL = { online: "online", away: "ausente", offline: "offline" };

/** userId → <li> currently in the list */
const rows = new Map();

/** Everyone, in display order. Me first among the online; offline by most recently seen. */
export function ordered() {
  const me = S.me?.id;
  return [...S.users.keys()].sort((a, b) => {
    const sa = statusOf(a), sb = statusOf(b);
    if (sa !== sb) return RANK[sa] - RANK[sb];
    if (a === me) return -1;
    if (b === me) return 1;
    if (sa === "offline") {
      const d = (S.lastSeen.get(b) ?? 0) - (S.lastSeen.get(a) ?? 0);
      if (d) return d;
    }
    return user(a).name.localeCompare(user(b).name);
  });
}

function subline(id, st) {
  const u = user(id);
  if (u.note) return u.note;
  if (st === "online") return [...(S.online.get(id) ?? [])].map((d) => device(d).label).filter(Boolean).join(", ");
  if (st === "away") return "ausente";
  const seen = S.lastSeen.get(id);
  return seen ? `visto ${ago(seen)}` : "offline";
}

function rowEl(id) {
  const li = document.createElement("li");
  li.dataset.user = id;
  li.innerHTML =
    `<span class="avatar"></span>` +
    `<span class="who"><span class="nm-row"><span class="nm"></span><span class="role-tag" hidden></span></span><small></small></span>` +
    `<span class="devs"></span>`;
  return li;
}

function fillRow(li, id) {
  const u = user(id);
  const st = statusOf(id);
  const me = id === S.me?.id;
  li.dataset.status = st;
  li.classList.toggle("noted", !!u.note);
  paintAvatar(li.querySelector(".avatar"), u);
  li.querySelector(".nm").textContent = me ? `${u.name} (você)` : u.name;
  const tag = li.querySelector(".role-tag");
  tag.hidden = !isHost(id);
  tag.textContent = ROLE_LABEL;
  li.classList.toggle("can-dm", !me);
  const sub = subline(id, st);
  li.querySelector("small").textContent = sub;
  const devs = st === "offline" ? [] : [...(S.online.get(id) ?? [])].map(device);
  const icons = li.querySelector(".devs");
  icons.innerHTML = devs.map((d) => deviceIcon(d.os)).join("");
  icons.title = devs.map((d) => d.label).filter(Boolean).join(", ");
  li.title = `${u.name}${isHost(id) ? ` · ${ROLE_LABEL}` : ""} · ${LABEL[st]}${u.note ? ` · ${u.note}` : ""}${me ? "" : " · toque para conversar a sós"}`;
}

/** Re-render the list. Cheap: rows are reused; only moved/new ones animate. */
export function renderPeople() {
  if (!S.loaded) return;
  const list = E.people;
  if (list.getAttribute("aria-busy") === "true") {
    list.removeAttribute("aria-busy");
    list.replaceChildren(); // drop skeleton rows
  }

  const ids = ordered();
  const shown = ids.slice(0, Math.max(STEP, S.peopleLimit));
  const motion = !reducedMotion() && list.isConnected && list.offsetParent !== null;

  // FLIP, step 1: remember where each visible row is now.
  const before = new Map();
  if (motion) for (const [id, li] of rows) before.set(id, li.getBoundingClientRect().top);

  // Remove rows that are no longer shown.
  const keep = new Set(shown);
  for (const [id, li] of rows) if (!keep.has(id)) { li.remove(); rows.delete(id); }

  // Insert/reorder in place (appendChild on an existing node moves it).
  let enterIndex = 0;
  shown.forEach((id) => {
    let li = rows.get(id);
    const isNew = !li;
    if (isNew) { li = rowEl(id); rows.set(id, li); }
    fillRow(li, id);
    list.append(li);
    if (isNew && motion) {
      li.style.setProperty("--i", String(enterIndex++));
      li.classList.add("enter");
      li.addEventListener("animationend", () => li.classList.remove("enter"), { once: true });
    }
  });

  // FLIP, steps 2–3: rows that moved slide from their old spot to the new one.
  if (motion) {
    for (const [id, top] of before) {
      const li = rows.get(id);
      if (!li) continue;
      const dy = top - li.getBoundingClientRect().top;
      if (Math.abs(dy) < 1) continue;
      li.style.transition = "none";
      li.style.transform = `translateY(${dy}px)`;
      requestAnimationFrame(() => {
        li.style.transition = "";
        li.style.transform = "";
      });
    }
  }

  // "Ver mais" / "Mostrar menos"
  const rest = ids.length - shown.length;
  E.peopleMore.hidden = ids.length <= STEP;
  E.peopleMore.textContent = rest > 0 ? `Ver mais (${rest})` : "Mostrar menos";
  E.peopleMore.dataset.mode = rest > 0 ? "more" : "less";

  renderCounts();
}

/** "2 online · 1 ausente" */
export function countsText() {
  let on = 0, away = 0;
  for (const id of S.online.keys()) (S.away.has(id) ? away++ : on++);
  return away ? `${on} online · ${away} ausente${away > 1 ? "s" : ""}` : `${on} online`;
}

/** Sidebar title count; the header line depends on the open conversation (channels.js). */
export function renderCounts() {
  E.peopleCount.textContent = countsText();
  renderRoom();
}

export function initPeople() {
  // tap someone → your 1x1 with them
  E.people.addEventListener("click", (e) => {
    const li = e.target.closest("li[data-user]");
    if (!li || li.dataset.user === S.me?.id) return;
    openDm(li.dataset.user).catch((err) => toast(err.message, "error"));
  });
  E.peopleMore.addEventListener("click", () => {
    if (E.peopleMore.dataset.mode === "more") S.peopleLimit += STEP;
    else S.peopleLimit = STEP;
    renderPeople();
  });
  // "visto há 5 min" ages; refresh the text once a minute (rows are reused, nothing animates).
  setInterval(() => S.loaded && !document.hidden && renderPeople(), 60_000);
}
