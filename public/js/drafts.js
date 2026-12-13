// Drafts per conversation: what is in the composer (text, and the message being answered or edited) belongs to
// the conversation it was written in, and must never show up in another one.

/** channelId -> { text, replyTo, editing } */
const drafts = new Map();

/** Keep the composer of a conversation that is being left. */
export function saveDraft(id, { text = "", replyTo = null, editing = null }) {
  if (text || replyTo || editing) drafts.set(id, { text, replyTo, editing });
  else drafts.delete(id);
}

/** Get a conversation's draft back, to put in the composer. */
export function takeDraft(id) {
  const d = drafts.get(id) ?? { text: "", replyTo: null, editing: null };
  drafts.delete(id);
  return d;
}

/**
 * A text that failed to send goes back to its conversation, which isn't the open one. If something newer was
 * left there, keep both. An edit never mixes with a new message: the new message wins, because the original of
 * the edited one is still in the conversation. Returns whether the failed text was kept.
 */
export function returnDraft(id, failed) {
  const cur = drafts.get(id);
  if (!cur || cur.editing) {
    saveDraft(id, failed);
    return true;
  }
  if (failed.editing) return false;
  saveDraft(id, {
    text: [failed.text, cur.text].filter(Boolean).join("\n\n"),
    replyTo: failed.replyTo ?? cur.replyTo,
  });
  return true;
}
