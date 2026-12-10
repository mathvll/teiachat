// Interactions around the message list: hover toolbar (mouse), bottom sheet (touch),
// jump to quoted message, infinite scroll, sidebar drawer.
import { E, S, isTouch, isCompact } from "./state.js";
import { out } from "./socket.js";
import { startReply, startEdit } from "./composer.js";
import { flashNote, atBottom, toBottom } from "./render.js";

// ---------- delete with confirm (no blocking dialogs) ----------
function armDelete(btn, label, id) {
  if (btn.dataset.armed) {
    out({ t: "delete", id });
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
  if (!el) return flashNote("mensagem antiga — role pra cima pra carregar");
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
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
  E.sheet.hidden = false;
  navigator.vibrate?.(8);
}

function closeSheet() {
  E.sheet.hidden = true;
  sheetId = null;
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); flashNote("copiado ✓"); E.typing.style.color = ""; }
  catch {
    // clipboard API needs https; fall back for plain http on the LAN
    const t = Object.assign(document.createElement("textarea"), { value: text });
    document.body.append(t); t.select(); document.execCommand("copy"); t.remove();
    flashNote("copiado ✓"); E.typing.style.color = "";
  }
}

// ---------- drawer ----------
export const openDrawer = () => isCompact() && document.body.classList.add("drawer-open");
export const closeDrawer = () => document.body.classList.remove("drawer-open");

export function initActions() {
  E.list.addEventListener("click", (e) => {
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
    if (isTouch() && !getSelection().toString()) openSheet(id);
  });

  E.sheet.addEventListener("click", (e) => {
    if (e.target.closest("[data-close-sheet]")) return closeSheet();
    const b = e.target.closest("[data-sheet]");
    if (!b || sheetId == null) return;
    const id = sheetId;
    const m = S.msgs.get(id);
    switch (b.dataset.sheet) {
      case "reply": closeSheet(); startReply(id); break;
      case "edit": closeSheet(); startEdit(id); break;
      case "copy": closeSheet(); copy(m?.text ?? ""); break;
      case "delete": if (armDelete(b, "🗑 Toque de novo para apagar", id)) closeSheet(); break;
    }
  });

  // infinite scroll + "new messages" pill
  E.scroller.addEventListener("scroll", () => {
    if (atBottom()) E.jump.hidden = true;
    if (E.scroller.scrollTop < 300 && S.hasMore && !S.loadingMore && S.order.length) {
      S.loadingMore = out({ t: "history", before: S.order[0] });
    }
  }, { passive: true });
  E.jump.onclick = toBottom;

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
