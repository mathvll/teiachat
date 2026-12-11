// Join / profile dialog: name, optional photo, "recado" (note), device name.
// On a tailnet everything comes pre-filled from Tailscale — the user just confirms.
//
// Join mode: required, can't be dismissed, the button is enabled as soon as there is a name.
// Edit mode: closes with ✕, Esc or a tap outside; "Salvar" is enabled only when something
// changed. Saving shows the shared loader, then ✓, then the dialog closes by itself.
import { renderSettings } from "./notify.js";
import { E, S, guessDevice, isTouch } from "./state.js";
import { paintAvatar } from "./render.js";
import { request } from "./socket.js";
import { busy, setState, toast, reducedMotion } from "./ui.js";

const MAX_NOTE = 80;

let mode = "join";
let onJoin = null;
let base = null;       // avatar shown when the user doesn't pick one (Tailscale photo or current)
let picked;            // undefined = untouched · data URL = new photo · null = removed
let colorSeed = "#7c3aed";
let initial = { name: "", note: "", device: "" };
let saving = false;

const currentAvatar = () => (picked !== undefined ? picked : base);
const val = (el) => el.value.trim();
const noteField = () => E.noteInput.closest(".field");

function preview() {
  paintAvatar(E.avatarPreview, { name: val(E.nameInput) || "?", color: colorSeed, avatar: currentAvatar() });
  E.avatarRemove.hidden = !currentAvatar();
}

/** What would be sent if saved now (edit mode). Empty object = nothing changed. */
function patch() {
  const p = {};
  const name = val(E.nameInput).slice(0, 32);
  const note = val(E.noteInput).slice(0, MAX_NOTE);
  const device = val(E.deviceInput).slice(0, 32);
  if (name && name !== initial.name) p.name = name;
  if (note !== initial.note) p.note = note;
  if (device && device !== initial.device) p.device = device; // empty = keep the current label
  if (picked !== undefined && picked !== base) p.avatar = picked;
  return p;
}

/** Enable/disable the main button and refresh the small helpers (counter, clear button). */
function sync() {
  const hasName = !!val(E.nameInput);
  const dirty = mode === "join" || Object.keys(patch()).length > 0;
  E.profileSubmit.disabled = saving || !hasName || !dirty;
  E.profileSubmit.title = !hasName ? "Digite um nome" : !dirty ? "Nada mudou" : "";

  const n = E.noteInput.value.length;
  E.noteClear.hidden = !n;
  E.noteCount.textContent = n >= MAX_NOTE - 20 ? `${n}/${MAX_NOTE}` : "";
}

function badge(html) {
  E.tsBadge.hidden = !html;
  E.tsBadge.innerHTML = html || "";
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function setLabel(text) {
  E.profileSubmit.querySelector(".btn-label").textContent = text;
}

function open() {
  saving = false;
  setState(E.profileSubmit, "idle");
  E.profileDlg.classList.remove("leaving");
  E.profileDlg.dataset.mode = mode;
  E.profileClose.hidden = mode === "join";
  noteField().hidden = mode === "join"; // keep the first screen short
  E.notifySection.hidden = mode === "join";
  if (mode !== "join") renderSettings();
  preview();
  sync();
  if (!E.profileDlg.open) E.profileDlg.showModal();
  ensureVisible();
  // Don't pop the keyboard on phones when just opening the profile.
  if (mode === "join" && !isTouch()) { E.nameInput.focus(); E.nameInput.select(); }
  else E.profileDlg.focus();
}

/**
 * If the card isn't on screen once the entrance should be over (some mobile browsers leave a
 * top-layer animation stuck at its first frame), drop the motion so the dialog is usable.
 */
function ensureVisible() {
  const dlg = E.profileDlg;
  dlg.classList.remove("static");
  setTimeout(() => {
    if (!dlg.open || dlg.classList.contains("leaving")) return;
    const r = dlg.getBoundingClientRect();
    const vh = window.visualViewport?.height ?? innerHeight;
    const onScreen = r.height > 40 && r.top < vh - 40 && r.bottom > 40 && getComputedStyle(dlg).opacity !== "0";
    if (!onScreen) dlg.classList.add("static");
  }, 650);
}

/** Close with the exit animation. */
export function closeProfile() {
  const dlg = E.profileDlg;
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

export function openJoin(intro, cb) {
  mode = "join";
  onJoin = cb;
  const t = intro?.tailnet;
  picked = undefined;
  base = t?.picture ?? null;
  colorSeed = "#7c3aed";
  E.profileTitle.textContent = "Bem-vindo ao teiachat";
  setLabel("Entrar");
  E.nameInput.value = t?.displayName || S.name || "";
  E.deviceInput.value = t?.host || guessDevice().label;
  E.noteInput.value = "";
  badge(t ? `🔒 Reconhecido pela Tailscale: <b>${esc(t.login ?? "dispositivo compartilhado")}</b> · ${esc(t.host)}` : "");
  open();
}

/** The server accepted the join: close the dialog if it's still waiting. */
export function joined() {
  if (mode === "join" && E.profileDlg.open) {
    saving = false;
    setState(E.profileSubmit, "done");
    closeProfile();
  }
}

export function openEdit() {
  if (!S.me) return;
  mode = "edit";
  picked = undefined;
  base = S.me.avatar;
  colorSeed = S.me.color;
  initial = { name: S.me.name, note: S.me.note ?? "", device: S.device?.label ?? "" };
  E.profileTitle.textContent = "Seu perfil";
  setLabel("Salvar");
  E.nameInput.value = initial.name;
  E.noteInput.value = initial.note;
  E.deviceInput.value = initial.device;
  badge(S.tailnetLinked ? "🔒 Conta Tailscale vinculada — seus outros dispositivos na tailnet entram como você." : "");
  document.body.classList.remove("drawer-open");
  open();
}

/** Square-crop and shrink to 160px so it travels cheaply over the socket. */
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const size = 160;
  const s = Math.min(bmp.width, bmp.height);
  const c = Object.assign(document.createElement("canvas"), { width: size, height: size });
  c.getContext("2d").drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, size, size);
  let url = c.toDataURL("image/webp", 0.85);
  if (!url.startsWith("data:image/webp")) url = c.toDataURL("image/jpeg", 0.85); // Safari can't encode webp
  return url;
}

async function save() {
  const name = val(E.nameInput).slice(0, 32);
  if (!name || saving) return;

  if (mode === "join") {
    const device = val(E.deviceInput).slice(0, 32);
    const g = guessDevice();
    const hello = { name, device: device || g.label, os: S.intro?.tailnet?.os || g.os };
    if (picked !== undefined) hello.avatar = picked;
    S.name = name;
    try { localStorage.setItem("teia.name", name); } catch {}
    saving = true;
    sync();
    setState(E.profileSubmit, "loading"); // until "welcome" arrives → joined()
    onJoin?.(hello);
    return;
  }

  const p = patch();
  if (!Object.keys(p).length) return closeProfile();
  saving = true;
  sync();
  try {
    await busy(E.profileSubmit, request({ t: "profile", ...p }), { delay: 120, doneMs: 900 });
    if (p.name) { S.name = p.name; try { localStorage.setItem("teia.name", p.name); } catch {} }
    setTimeout(closeProfile, 420); // let the ✓ register
  } catch (e) {
    toast(e.message || "não deu pra salvar", "error");
  } finally {
    saving = false;
    sync();
  }
}

export function initProfile() {
  const choose = () => E.avatarFile.click();
  E.avatarPreview.addEventListener("click", choose);
  E.avatarChoose.addEventListener("click", choose);
  E.avatarRemove.addEventListener("click", () => { picked = null; preview(); sync(); });
  E.avatarFile.addEventListener("change", async () => {
    const f = E.avatarFile.files?.[0];
    E.avatarFile.value = "";
    if (!f) return;
    try {
      picked = await busy(E.avatarPreview, () => shrink(f), { delay: 80, doneMs: 0 });
      preview();
      sync();
    } catch { toast("não consegui ler essa imagem", "error"); }
  });
  for (const el of [E.nameInput, E.noteInput, E.deviceInput]) el.addEventListener("input", sync);
  E.nameInput.addEventListener("input", preview);
  E.noteClear.addEventListener("click", () => { E.noteInput.value = ""; sync(); E.noteInput.focus(); });

  E.profileClose.addEventListener("click", closeProfile);
  // Esc: joining is required; editing closes (animated).
  E.profileDlg.addEventListener("cancel", (e) => {
    e.preventDefault();
    if (mode === "edit") closeProfile();
  });
  // Tap on the backdrop (outside the card) closes in edit mode.
  E.profileDlg.addEventListener("click", (e) => {
    if (mode !== "edit" || e.target !== E.profileDlg) return;
    const r = E.profileDlg.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) closeProfile();
  });

  E.profileForm.addEventListener("submit", (e) => {
    e.preventDefault(); // we close it ourselves, after the server answers
    save();
  });
}
