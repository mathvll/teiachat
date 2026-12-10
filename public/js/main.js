// teiachat web client — entry point. Vanilla ES modules, no build step.
import { E, S, store } from "./state.js";
import { initTheme } from "./theme.js";
import { connect, out, isOpen } from "./socket.js";
import { initComposer } from "./composer.js";
import { initActions, closeDrawer } from "./actions.js";
import { updateTitle } from "./render.js";

initTheme();
initComposer();
initActions();

// ---------- name ----------
function askName() {
  E.nameInput.value = S.me?.name ?? S.name ?? "";
  closeDrawer();
  E.nameDlg.showModal();
  E.nameInput.select();
}
document.querySelectorAll("[data-edit-name]").forEach((b) => b.addEventListener("click", askName));

E.nameForm.addEventListener("submit", () => {
  const name = E.nameInput.value.trim().slice(0, 32);
  if (!name) return;
  S.name = name;
  store.set("teia.name", name);
  if (S.me) out({ t: "rename", name });
  else if (!isOpen()) connect();
});
E.nameDlg.addEventListener("cancel", (e) => { if (!isOpen()) e.preventDefault(); });

// ---------- unread badge ----------
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) { S.unread = 0; updateTitle(); }
});

// ---------- boot ----------
if (S.name) connect();
else askName();
