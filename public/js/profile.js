// Join / profile dialog: name, optional photo, device name.
// On a tailnet everything comes pre-filled from Tailscale — the user just confirms.
import { E, S, guessDevice } from "./state.js";
import { paintAvatar, toast } from "./render.js";
import { out } from "./socket.js";

let mode = "join";
let onJoin = null;
let base = null;       // avatar shown when the user doesn't pick one (Tailscale photo or current)
let picked;            // undefined = untouched · data URL = new photo · null = removed
let colorSeed = "#7c3aed";

const currentAvatar = () => (picked !== undefined ? picked : base);

function preview() {
  paintAvatar(E.avatarPreview, { name: E.nameInput.value.trim() || "?", color: colorSeed, avatar: currentAvatar() });
  E.avatarRemove.hidden = !currentAvatar();
}

function badge(html) {
  E.tsBadge.hidden = !html;
  E.tsBadge.innerHTML = html || "";
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function openJoin(intro, cb) {
  mode = "join";
  onJoin = cb;
  const t = intro?.tailnet;
  picked = undefined;
  base = t?.picture ?? null;
  colorSeed = "#7c3aed";
  E.profileTitle.textContent = "Bem-vindo ao teiachat";
  E.profileSubmit.textContent = "Entrar";
  E.nameInput.value = t?.displayName || S.name || "";
  E.deviceInput.value = t?.host || guessDevice().label;
  badge(t ? `🔒 Reconhecido pela Tailscale: <b>${esc(t.login ?? "dispositivo compartilhado")}</b> · ${esc(t.host)}` : "");
  preview();
  E.profileDlg.showModal();
  E.nameInput.focus();
  E.nameInput.select();
}

export function openEdit() {
  if (!S.me) return;
  mode = "edit";
  picked = undefined;
  base = S.me.avatar;
  colorSeed = S.me.color;
  E.profileTitle.textContent = "Seu perfil";
  E.profileSubmit.textContent = "Salvar";
  E.nameInput.value = S.me.name;
  E.deviceInput.value = S.device?.label ?? "";
  badge(S.tailnetLinked ? "🔒 Conta Tailscale vinculada — seus outros dispositivos na tailnet entram como você." : "");
  preview();
  document.body.classList.remove("drawer-open");
  E.profileDlg.showModal();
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

export function initProfile() {
  const choose = () => E.avatarFile.click();
  E.avatarPreview.addEventListener("click", choose);
  E.avatarChoose.addEventListener("click", choose);
  E.avatarRemove.addEventListener("click", () => { picked = null; preview(); });
  E.nameInput.addEventListener("input", preview);
  E.avatarFile.addEventListener("change", async () => {
    const f = E.avatarFile.files?.[0];
    E.avatarFile.value = "";
    if (!f) return;
    try { picked = await shrink(f); preview(); }
    catch { toast("não consegui ler essa imagem"); }
  });

  // Joining is required; editing can be dismissed with Esc.
  E.profileDlg.addEventListener("cancel", (e) => { if (mode === "join") e.preventDefault(); });

  E.profileForm.addEventListener("submit", () => {
    const name = E.nameInput.value.trim().slice(0, 32);
    const device = E.deviceInput.value.trim().slice(0, 32);
    if (!name) return;
    S.name = name;
    try { localStorage.setItem("teia.name", name); } catch {}

    if (mode === "join") {
      const g = guessDevice();
      const hello = { name, device: device || g.label, os: S.intro?.tailnet?.os || g.os };
      if (picked !== undefined) hello.avatar = picked;
      onJoin?.(hello);
      return;
    }
    const patch = {};
    if (name !== S.me.name) patch.name = name;
    if (device && device !== S.device?.label) patch.device = device;
    if (picked !== undefined) patch.avatar = picked;
    if (Object.keys(patch).length) out({ t: "profile", ...patch });
  });
}
