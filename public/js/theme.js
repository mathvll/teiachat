// Theme: follows the device (light/dark) until the user picks one; the pick persists in localStorage.
// Toggle order: Auto → opposite of what you see → the other one → back to Auto.
import { E, store } from "./state.js";

const KEY = "teia.theme";
const mq = matchMedia("(prefers-color-scheme: dark)");
const root = document.documentElement;
const LABEL = { auto: "Auto", dark: "Escuro", light: "Claro" };
const ICON = { auto: "◐", dark: "☾", light: "☀︎" };

export function pref() {
  const v = store.get(KEY);
  return v === "light" || v === "dark" ? v : "auto";
}

const system = () => (mq.matches ? "dark" : "light");
const resolved = (p = pref()) => (p === "auto" ? system() : p);

function apply() {
  const p = pref();
  const t = resolved(p);
  root.dataset.theme = t;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(root).getPropertyValue("--surface").trim();
  for (const b of E.themeBtns) {
    const label = p === "auto" ? `Auto (${LABEL[t].toLowerCase()})` : LABEL[p];
    b.title = `Tema: ${label} — clique para trocar`;
    b.setAttribute("aria-label", b.title);
    b.textContent = b.classList.contains("chip") ? `${ICON[p]} ${label}` : ICON[p === "auto" ? t : p];
  }
}

export function cycle() {
  const p = pref();
  const now = resolved(p);
  const opposite = now === "dark" ? "light" : "dark";
  let next;
  if (p === "auto") next = opposite; // first click always changes what you see
  else if (p !== system()) next = system(); // second click: lock to the system look
  else next = "auto"; // third: back to following the device
  if (next === "auto") store.del(KEY);
  else store.set(KEY, next);
  apply();
}

export function initTheme() {
  apply();
  mq.addEventListener("change", () => pref() === "auto" && apply());
  addEventListener("storage", (e) => e.key === KEY && apply()); // sync other tabs
  for (const b of E.themeBtns) b.addEventListener("click", cycle);
  // enable color transitions only after first paint, so loading never animates
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("no-anim")));
}
