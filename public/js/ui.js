// Shared UI primitives used across the app:
// - dots(): the one loading indicator (three bouncing dots, the same one "typing" uses)
// - busy(): loading / done / error states for any control that waits on the server
// - toast(): small pill at the top, animated in and out
// - leave(): play an exit animation, then hide
// - copyText(): clipboard with a fallback for plain http on the LAN

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The shared loading indicator. `label` is read by screen readers. */
export function dots(label = "carregando") {
  const s = document.createElement("span");
  s.className = "dots";
  s.setAttribute("role", "status");
  s.setAttribute("aria-label", label);
  s.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
  return s;
}

/**
 * Put a button (or any element) in a state: "idle" | "loading" | "done" | "error".
 * Loading keeps the button's size and swaps its label for the dots, so nothing jumps.
 */
export function setState(el, state) {
  el.dataset.state = state;
  el.setAttribute("aria-busy", state === "loading" ? "true" : "false");
  let d = el.querySelector(":scope > .dots");
  if (state === "loading" && !d) el.append((d = dots()));
  if (state === "error") {
    el.classList.remove("shake");
    void el.offsetWidth;
    el.classList.add("shake");
  }
}

/**
 * Run `work` (a promise or a function returning one) with `el` showing the loading state.
 * The dots only appear if the wait is longer than `delay` ms, so fast LAN replies never flash.
 * Resolves/rejects like `work`; the element ends in "done" (briefly) or "error", then "idle".
 */
export async function busy(el, work, { delay = 180, doneMs = 700 } = {}) {
  const shown = setTimeout(() => setState(el, "loading"), delay);
  try {
    const r = await (typeof work === "function" ? work() : work);
    clearTimeout(shown);
    setState(el, "done");
    setTimeout(() => el.dataset.state === "done" && setState(el, "idle"), doneMs);
    return r;
  } catch (e) {
    clearTimeout(shown);
    setState(el, "error");
    setTimeout(() => el.dataset.state === "error" && setState(el, "idle"), 600);
    throw e;
  }
}

/**
 * Play the element's exit animation (CSS on `.leaving`, on it or its children), then hide it.
 * Resolves immediately when motion is reduced or the element isn't visible.
 * Removing the class before it ends cancels the exit (the element stays visible).
 */
export function leave(el, { cls = "leaving", remove = false, ms = 450 } = {}) {
  const finish = () => {
    el.classList.remove(cls);
    if (remove) el.remove();
    else el.hidden = true;
  };
  if (reducedMotion() || el.hidden || !el.isConnected) return Promise.resolve(finish());
  el.classList.add(cls);
  const anims = (el.getAnimations?.({ subtree: true }) ?? []).filter(
    (a) => a.effect?.getComputedTiming?.().iterations !== Infinity,
  );
  const ended = Promise.all(anims.map((a) => a.finished.catch(() => {})));
  const timeout = new Promise((r) => setTimeout(r, anims.length ? ms : 0));
  return Promise.race([ended, timeout]).then(() => {
    if (el.classList.contains(cls)) finish(); // else: cancelled
  });
}

// ---------- toast ----------
let toastEl = null, toastTimer;
/** kind: "info" | "ok" | "error" */
export function toast(text, kind = "info", ms = 2600) {
  clearTimeout(toastTimer);
  if (toastEl) toastEl.remove();
  const t = (toastEl = document.createElement("div"));
  t.className = `toast ${kind}`;
  t.setAttribute("role", kind === "error" ? "alert" : "status");
  t.textContent = text;
  document.body.append(t);
  toastTimer = setTimeout(() => leave(t, { remove: true }).then(() => toastEl === t && (toastEl = null)), ms);
}

// ---------- clipboard ----------
/** Returns true when the text made it to the clipboard. */
export async function copyText(text) {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
  }
  // The async clipboard API needs https; on plain http (LAN/tailnet) use a hidden textarea.
  // iOS only copies from a real selection range on an editable element.
  const prev = document.activeElement;
  const t = document.createElement("textarea");
  t.value = text;
  t.setAttribute("readonly", "");
  t.style.cssText = "position:fixed;top:0;left:0;opacity:0;font-size:16px;pointer-events:none";
  document.body.append(t);
  t.focus({ preventScroll: true });
  t.select();
  t.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand("copy"); } catch {}
  t.remove();
  if (prev && prev !== document.body) prev.focus?.({ preventScroll: true });
  return ok;
}

/**
 * Open a <dialog class="modal">. If the card isn't on screen once the entrance should be over (some mobile
 * browsers leave a top-layer animation stuck at its first frame), drop the motion so it's still usable.
 */
export function openModal(dlg) {
  dlg.classList.remove("leaving", "static");
  if (!dlg.open) dlg.showModal();
  setTimeout(() => {
    if (!dlg.open || dlg.classList.contains("leaving")) return;
    const r = dlg.getBoundingClientRect();
    const vh = window.visualViewport?.height ?? innerHeight;
    const onScreen = r.height > 40 && r.top < vh - 40 && r.bottom > 40 && getComputedStyle(dlg).opacity !== "0";
    if (!onScreen) dlg.classList.add("static");
  }, 650);
}

/** Close a modal with its exit animation. */
export function closeModal(dlg) {
  if (!dlg.open || dlg.classList.contains("leaving")) return;
  if (reducedMotion() || dlg.classList.contains("static")) return dlg.close();
  dlg.classList.add("leaving");
  const anims = dlg.getAnimations?.({ subtree: true }) ?? [];
  Promise.race([
    Promise.all(anims.map((a) => a.finished.catch(() => {}))),
    new Promise((r) => setTimeout(r, 400)),
  ]).then(() => {
    if (!dlg.classList.contains("leaving")) return;
    dlg.classList.remove("leaving");
    dlg.close();
  });
}
