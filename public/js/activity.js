// Tells the server whether this tab is in front of the user, so others see "ausente".
//
// A tab is idle when:
//   - it's hidden (another tab/app, screen locked, window minimised) — reported right away, or
//   - it's visible but nobody touched mouse/keyboard/screen for IDLE_INPUT_MS (laptop left open).
// The server then waits 30 s more before showing "ausente", and only if every tab/device of the
// user is idle — so quickly switching apps never flips the status.
import { out } from "./socket.js";

const IDLE_INPUT_MS = 5 * 60_000;
const INPUT_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart", "mousemove", "focus"];

let idle = false;
let lastInput = Date.now();
let timer;

const computeIdle = () => document.hidden || Date.now() - lastInput >= IDLE_INPUT_MS;

function update() {
  const now = computeIdle();
  if (now === idle) return;
  idle = now;
  out({ t: "activity", idle });
}

function armTimer() {
  clearTimeout(timer);
  if (!document.hidden) timer = setTimeout(update, IDLE_INPUT_MS + 50);
}

/** Call after (re)joining: the server assumes "active" for a new connection. */
export function reportActivity() {
  idle = false;
  if (computeIdle()) update();
}

export function initActivity() {
  let throttle = 0;
  const onInput = () => {
    lastInput = Date.now();
    if (idle) update();
    // re-arm at most every 5 s (mousemove fires a lot)
    if (lastInput - throttle > 5000) { throttle = lastInput; armTimer(); }
  };
  for (const ev of INPUT_EVENTS) addEventListener(ev, onInput, { passive: true, capture: true });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) lastInput = Date.now();
    update();
    armTimer();
  });
  // pagehide fires on iOS when the tab is backgrounded/closed; report before the socket freezes.
  addEventListener("pagehide", () => {
    if (!idle) { idle = true; out({ t: "activity", idle }); }
  });
  armTimer();
}
