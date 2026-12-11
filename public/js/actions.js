// Interactions around the message list: hover toolbar (mouse), bottom sheet (touch),
// long-press to copy, jump to quoted message, infinite scroll, sidebar drawer.
import { E, S, isTouch, isCompact } from "./state.js";
import { out, request } from "./socket.js";
import { startReply, startEdit } from "./composer.js";
import { atBottom, toBottom, renderLoadMore } from "./render.js";
import { toast, copyText, leave } from "./ui.js";

/** How long to hold a message to copy it. */
const HOLD_MS = 1500;
/** Finger/mouse may drift this much (px) before a hold counts as a scroll/drag instead. */
const HOLD_SLOP = 10;

// ---------- delete with confirm (no blocking dialogs) ----------
function armDelete(btn, label, id) {
  if (btn.dataset.armed) {
    request({ t: "delete", id }).catch((e) => toast(e.message, "error"));
    return true;
  }
  btn.dataset.armed = "1";
  const old = btn.textContent;
  btn.textContent = label;
  setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = old; } }, 2500);
  return false;
}

// ---------- jump ----------
export function jumpTo(id) {
  const el = E.list.querySelector(`.msg[data-id="${id}"]`);
  if (!el) return toast("mensagem antiga — role pra cima pra carregar");
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
}

// ---------- copy ----------
async function copyMessage(id) {
  const m = S.msgs.get(id);
  if (!m || m.deletedAt) return false;
  const ok = await copyText(m.text);
  toast(ok ? "Mensagem copiada" : "não consegui copiar", ok ? "ok" : "error");
  return ok;
}

// ---------- bottom sheet ----------
let sheetId = null;

function openSheet(id) {
  const m = S.msgs.get(id);
  if (!m || m.deletedAt) return;
  sheetId = id;
  const mine = m.userId === S.me?.id;
  E.sheetPreview.textContent = m.text;
  E.sheet.querySelectorAll("[data-mine]").forEach((b) => (b.hidden = !mine));
  const del = E.sheet.querySelector('[data-sheet="delete"]');
  delete del.dataset.armed;
  del.textContent = "🗑 Apagar";
  E.sheet.classList.remove("leaving");
  E.sheet.hidden = false;
  navigator.vibrate?.(8);
}

function closeSheet() {
  sheetId = null;
  return leave(E.sheet);
}

// ---------- long press → copy ----------
// Visual: the bubble slowly sinks while held (progress), then pops when copied.
// Clipboard writes need a user gesture on iOS/http; if the copy at the threshold fails,
// it is retried on release (pointerup is a gesture).
let hold = null;
let swallowClick = false;

function cancelHold() {
  if (!hold) return;
  clearTimeout(hold.timer);
  hold.bubble.classList.remove("holding");
  hold = null;
}

function onHoldStart(e) {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  const bubble = e.target.closest(".bubble");
  if (!bubble || e.target.closest("a, button, .quote")) return;
  const id = +bubble.closest(".msg").dataset.id;
  const m = S.msgs.get(id);
  if (!m || m.deletedAt) return;
  cancelHold();
  const h = (hold = { bubble, id, x: e.clientX, y: e.clientY, fired: false, retry: false });
  bubble.classList.add("holding");
  h.timer = setTimeout(async () => {
    if (hold !== h) return;
    h.fired = true;
    bubble.classList.remove("holding");
    bubble.classList.remove("held"); void bubble.offsetWidth; bubble.classList.add("held");
    bubble.addEventListener("animationend", () => bubble.classList.remove("held"), { once: true });
    navigator.vibrate?.(12);
    const ok = await copyText(m.text);
    if (ok) toast("Mensagem copiada", "ok");
    else h.retry = true; // try again on release, inside the gesture
  }, HOLD_MS);
}

function onHoldMove(e) {
  if (hold && !hold.fired && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > HOLD_SLOP) cancelHold();
}

function onHoldEnd() {
  if (!hold) return;
  const h = hold;
  if (h.fired) {
    swallowClick = true; // the click that follows the release must not open the sheet
    setTimeout(() => (swallowClick = false), 400);
    if (h.retry) copyMessage(h.id);
  }
  cancelHold();
}

// ---------- drawer ----------
export const openDrawer = () => isCompact() && document.body.classList.add("drawer-open");
export const closeDrawer = () => document.body.classList.remove("drawer-open");

export function initActions() {
  E.list.addEventListener("click", (e) => {
    if (swallowClick) { swallowClick = false; return; }
    const msg = e.target.closest(".msg");
    if (!msg) return;
    const id = +msg.dataset.id;

    const quote = e.target.closest(".quote");
    if (quote) return jumpTo(+quote.dataset.jump);
    if (e.target.closest("a")) return;

    const btn = e.target.closest("button[data-act]");
    if (btn) {
      const act = btn.dataset.act;
      if (act === "reply") startReply(id);
      else if (act === "edit") startEdit(id);
      else if (act === "delete") armDelete(btn, "apagar?", id);
      return;
    }
    // Only a tap on the bubble itself opens the actions — not the empty space beside it.
    if (isTouch() && e.target.closest(".bubble") && !getSelection().toString()) openSheet(id);
  });

  E.list.addEventListener("pointerdown", onHoldStart);
  E.list.addEventListener("pointermove", onHoldMove, { passive: true });
  E.list.addEventListener("pointerup", onHoldEnd);
  E.list.addEventListener("pointercancel", cancelHold);
  E.list.addEventListener("pointerleave", cancelHold);
  // Android long-press opens the context menu; on touch the hold is ours.
  E.list.addEventListener("contextmenu", (e) => { if (isTouch() && e.target.closest(".bubble")) e.preventDefault(); });

  E.sheet.addEventListener("click", (e) => {
    if (e.target.closest("[data-close-sheet]")) return closeSheet();
    const b = e.target.closest("[data-sheet]");
    if (!b || sheetId == null) return;
    const id = sheetId;
    switch (b.dataset.sheet) {
      case "reply": closeSheet(); startReply(id); break;
      case "edit": closeSheet(); startEdit(id); break;
      case "copy": closeSheet(); copyMessage(id); break;
      case "delete": if (armDelete(b, "🗑 Toque de novo para apagar", id)) closeSheet(); break;
    }
  });

  // infinite scroll + "new messages" pill
  E.scroller.addEventListener("scroll", () => {
    cancelHold();
    if (atBottom()) E.jump.hidden = true;
    if (E.scroller.scrollTop < 300 && S.hasMore && !S.loadingMore && S.order.length) {
      S.loadingMore = out({ t: "history", channelId: S.channelId, before: S.order[0] });
      renderLoadMore();
    }
  }, { passive: true });
  E.jump.onclick = () => toBottom(true);

  // drawer
  document.querySelectorAll("[data-open-drawer]").forEach((b) => b.addEventListener("click", openDrawer));
  document.querySelectorAll("[data-close-drawer]").forEach((b) => b.addEventListener("click", closeDrawer));
  matchMedia("(min-width: 1024px)").addEventListener("change", closeDrawer);

  // simple swipe: from left edge opens drawer, swipe left closes it
  let sx = null, sy = 0;
  addEventListener("touchstart", (e) => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; }, { passive: true });
  addEventListener("touchend", (e) => {
    if (sx == null || !isCompact()) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - sx, dy = Math.abs(t.clientY - sy);
    if (dy < 50 && sx < 24 && dx > 60) openDrawer();
    else if (dy < 50 && dx < -60 && document.body.classList.contains("drawer-open")) closeDrawer();
    sx = null;
  }, { passive: true });

  addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!E.sheet.hidden) closeSheet();
    else closeDrawer();
  });
}
