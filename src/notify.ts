// Who gets notified about a message, decided on the server.
//
//   - never the sender
//   - level "none" (muted) → nothing; "mentions" → only when @mentioned (or someone replied to you);
//     "all" → every message. Defaults: 1x1 and private → all, public → mentions (see db.defaultLevel).
//   - nobody who is in front of the chat right now (any tab/device not idle): the page itself plays the
//     sound and marks the conversation; push is for when you're away.
import type { NotifyLevel } from "./db";

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** "@todos" / "@all" reach everyone; "@Ana" or "@AnaPaula" reach "Ana Paula". */
export function isMention(text: string, name: string): boolean {
  const t = fold(text);
  if (/(^|[^\w@])@(todos|all|everyone)\b/.test(t)) return true;
  const n = fold(name).trim();
  if (!n) return false;
  const words = n.split(/\s+/);
  const handles = new Set([words[0]!, words.join(""), words.join("_"), words.join(".")]);
  for (const m of t.matchAll(/(?:^|[^\w@])@([\p{L}\p{N}_.]+)/gu)) {
    const h = m[1]!.replace(/[._]+$/, "");
    if (handles.has(h)) return true;
  }
  return false;
}

export function shouldNotify(level: NotifyLevel, o: { mention: boolean; reply: boolean }): boolean {
  if (level === "none") return false;
  if (level === "all") return true;
  return o.mention || o.reply;
}

/** What the notification says. Without preview, only who and where. */
export function pushPayload(o: { sender: string; channel: { id: string; kind: string; name: string | null }; text: string; preview: boolean }) {
  const where = o.channel.kind === "dm" ? "" : `${o.channel.kind === "private" ? "🔒 " : "#"}${o.channel.name}`;
  const body = o.preview ? o.text.replace(/\s+/g, " ").trim().slice(0, 180) : "Nova mensagem";
  return {
    title: where ? `${o.sender} em ${where}` : o.sender,
    body,
    tag: `teia-${o.channel.id}`,
    channelId: o.channel.id,
    url: `/?c=${encodeURIComponent(o.channel.id)}`,
  };
}
