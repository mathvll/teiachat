// teiachat web client — entry point. Vanilla ES modules, no build step.
import { S } from "./state.js";
import { initTheme } from "./theme.js";
import { connect } from "./socket.js";
import { initComposer } from "./composer.js";
import { initActions } from "./actions.js";
import { initProfile, openEdit } from "./profile.js";
import { initPeople } from "./people.js";
import { initActivity } from "./activity.js";
import { initChannels, switchTo } from "./channels.js";
import { initNotify } from "./notify.js";
import { updateTitle } from "./render.js";

initTheme();
initComposer();
initActions();
initProfile();
initPeople();
initActivity();
initChannels();
initNotify({ open: switchTo });

document.querySelectorAll("[data-edit-name]").forEach((b) => b.addEventListener("click", openEdit));

// unread badge
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) { S.unread = 0; updateTitle(); }
});

// The server greets with an "intro" (Tailscale identity); socket.js decides between
// silent join (known token / known Tailscale account) and the join dialog.
connect();
