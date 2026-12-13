// Composer: send, reply, edit, keyboard shortcuts.
import { E, S, user, oneLine, isTouch } from "./state.js";
import { out, request } from "./socket.js";
import { busy, toast } from "./ui.js";
import { saveDraft, takeDraft, returnDraft } from "./drafts.js";
import { labelOf } from "./channels.js";

export function autosize() {
  E.input.style.height = "auto";
  E.input.style.height = Math.min(E.input.scrollHeight, innerHeight * 0.4) + "px";
  E.sendBtn.disabled = !E.input.value.trim() || E.sendBtn.dataset.state === "loading";
}

function setCtx(nodes) {
  E.ctxLabel.replaceChildren(...nodes);
  E.ctx.hidden = false;
  E.input.focus();
}

export function startReply(id) {
  const m = S.msgs.get(id);
  if (!m || m.deletedAt) return;
  if (S.editing) { E.input.value = ""; S.editing = null; autosize(); }
  S.replyTo = id;
  const b = document.createElement("b");
  b.textContent = user(m.userId).name;
  setCtx(["Respondendo ", b, ": " + oneLine(m.text, 80)]);
}

export function startEdit(id) {
  const m = S.msgs.get(id);
  if (!m || m.deletedAt || m.userId !== S.me?.id) return;
  S.replyTo = null;
  S.editing = id;
  E.input.value = m.text;
  autosize();
  const b = document.createElement("b");
  b.textContent = "Editando mensagem";
  setCtx([b, isTouch() ? "" : " · Esc cancela"]);
  E.input.setSelectionRange(m.text.length, m.text.length);
}

export function clearCtx() {
  S.replyTo = null;
  S.editing = null;
  E.ctx.hidden = true;
}

/** Put the composer away as the draft of conversation `id`, leaving it empty. */
export function stashComposer(id) {
  saveDraft(id, { text: E.input.value, replyTo: S.replyTo, editing: S.editing });
  E.input.value = "";
  clearCtx();
  autosize();
}

/** Bring back the draft of conversation `id`, with the reply or edit it was part of. */
export function restoreComposer(id) {
  const d = takeDraft(id);
  if (d.editing) {
    startEdit(d.editing);
    // the message is gone: its edited text must not become a new message
    if (S.editing !== d.editing) d.text = "";
  } else if (d.replyTo) startReply(d.replyTo);
  E.input.value = d.text;
  autosize();
}

function cancel() {
  if (S.editing) E.input.value = "";
  clearCtx();
  autosize();
}

function setPlaceholder() {
  E.input.placeholder = isTouch()
    ? "Mensagem"
    : "Mensagem…   Enter envia · Shift+Enter quebra linha · ↑ edita a última";
}

export function initComposer() {
  setPlaceholder();
  matchMedia("(hover: none), (pointer: coarse)").addEventListener("change", setPlaceholder);
  autosize();

  E.ctxCancel.onclick = () => { cancel(); E.input.focus(); };

  let lastTyping = 0;
  E.input.addEventListener("input", () => {
    autosize();
    const now = Date.now();
    if (!S.editing && E.input.value && now - lastTyping > 2000) { lastTyping = now; out({ t: "typing", channelId: S.channelId }); }
  });

  E.input.addEventListener("keydown", (e) => {
    // On touch keyboards Enter makes a new line; the send button sends.
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !isTouch()) {
      e.preventDefault();
      E.form.requestSubmit();
    } else if (e.key === "Escape" && (S.editing || S.replyTo)) {
      cancel();
    } else if (e.key === "ArrowUp" && !E.input.value) {
      const lastMine = [...S.order].reverse().map((id) => S.msgs.get(id)).find((m) => m.userId === S.me?.id && !m.deletedAt);
      if (lastMine) { e.preventDefault(); startEdit(lastMine.id); }
    }
  });

  E.form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = E.input.value.trim();
    if (!text) return;
    const editing = S.editing, replyTo = S.replyTo, channelId = S.channelId;
    const frame = editing ? { t: "edit", id: editing, text } : { t: "send", channelId, text, replyTo };
    // Clear right away (feels instant); the button shows the shared loader only if the
    // server takes a moment, and the text comes back if it never confirms.
    const pending = request(frame);
    E.input.value = "";
    lastTyping = 0;
    clearCtx();
    autosize();
    E.input.focus();
    try {
      await busy(E.sendBtn, pending, { delay: 250, doneMs: 0 });
    } catch (err) {
      if (channelId !== S.channelId) {
        // another conversation is open now: the text waits where it was written
        const kept = returnDraft(channelId, { text, replyTo, editing });
        const where = labelOf(channelId);
        toast(`${err.message} — ${kept ? `o texto ficou em ${where}` : `a edição em ${where} não foi salva`}`, "error", 5000);
        return;
      }
      if (!E.input.value) {
        if (editing) startEdit(editing);
        else if (replyTo) startReply(replyTo);
        E.input.value = text;
      }
      toast(err.code === "offline" ? "sem conexão — a mensagem continua aqui" : err.message, "error");
    } finally {
      autosize();
    }
  });
}
