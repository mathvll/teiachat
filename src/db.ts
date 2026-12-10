import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type UserRow = { id: string; name: string; color: string };

export type MessageRow = {
  id: number;
  userId: string;
  text: string;
  replyTo: number | null;
  createdAt: number;
  editedAt: number | null;
  deletedAt: number | null;
};

export type Reply = { id: number; userId: string; text: string; deleted: boolean } | null;
export type Message = MessageRow & { reply: Reply };

const COLORS = ["#f87171", "#fb923c", "#fbbf24", "#a3e635", "#34d399", "#22d3ee", "#60a5fa", "#a78bfa", "#f472b6", "#e879f9"];

const sha256 = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex");
const rid = (bytes: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("base64url");

export function openDb(path: string) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true, strict: true });

  // Tuned for a single-process chat: WAL + NORMAL sync is crash-safe and very fast.
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA temp_store = MEMORY;
    PRAGMA busy_timeout = 2000;

    CREATE TABLE IF NOT EXISTS users (
      id         TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      name       TEXT NOT NULL,
      color      TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    TEXT NOT NULL REFERENCES users(id),
      text       TEXT NOT NULL,
      reply_to   INTEGER REFERENCES messages(id),
      created_at INTEGER NOT NULL,
      edited_at  INTEGER,
      deleted_at INTEGER
    );
  `);

  const MSG_COLS = `
    m.id, m.user_id AS userId, m.text, m.reply_to AS replyTo,
    m.created_at AS createdAt, m.edited_at AS editedAt, m.deleted_at AS deletedAt,
    r.id AS rId, r.user_id AS rUserId, substr(r.text, 1, 140) AS rText, r.deleted_at AS rDeleted`;

  const q = {
    userByToken: db.query<UserRow, [string]>(`SELECT id, name, color FROM users WHERE token_hash = ?`),
    insertUser: db.query(`INSERT INTO users (id, token_hash, name, color, created_at) VALUES (?, ?, ?, ?, ?)`),
    renameUser: db.query(`UPDATE users SET name = ? WHERE id = ?`),
    allUsers: db.query<UserRow, []>(`SELECT id, name, color FROM users`),
    insertMsg: db.query<{ id: number }, [string, string, number | null, number]>(
      `INSERT INTO messages (user_id, text, reply_to, created_at) VALUES (?, ?, ?, ?) RETURNING id`,
    ),
    getMsg: db.query<any, [number]>(`SELECT ${MSG_COLS} FROM messages m LEFT JOIN messages r ON r.id = m.reply_to WHERE m.id = ?`),
    latest: db.query<any, [number]>(
      `SELECT * FROM (SELECT ${MSG_COLS} FROM messages m LEFT JOIN messages r ON r.id = m.reply_to
       ORDER BY m.id DESC LIMIT ?) ORDER BY id ASC`,
    ),
    before: db.query<any, [number, number]>(
      `SELECT * FROM (SELECT ${MSG_COLS} FROM messages m LEFT JOIN messages r ON r.id = m.reply_to
       WHERE m.id < ? ORDER BY m.id DESC LIMIT ?) ORDER BY id ASC`,
    ),
    exists: db.query<{ id: number }, [number]>(`SELECT id FROM messages WHERE id = ? AND deleted_at IS NULL`),
    owner: db.query<{ userId: string; deletedAt: number | null }, [number]>(
      `SELECT user_id AS userId, deleted_at AS deletedAt FROM messages WHERE id = ?`,
    ),
    edit: db.query(`UPDATE messages SET text = ?, edited_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL`),
    del: db.query(`UPDATE messages SET text = '', deleted_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL`),
  };

  const shape = (r: any): Message => ({
    id: r.id,
    userId: r.userId,
    text: r.text,
    replyTo: r.replyTo,
    createdAt: r.createdAt,
    editedAt: r.editedAt,
    deletedAt: r.deletedAt,
    reply: r.rId == null ? null : { id: r.rId, userId: r.rUserId, text: r.rDeleted ? "" : r.rText, deleted: r.rDeleted != null },
  });

  return {
    raw: db,

    /** Returns the user for a token, or creates a new one (with a fresh token). */
    auth(token: string | undefined, name: string): { user: UserRow; token: string } {
      if (token) {
        const u = q.userByToken.get(sha256(token));
        if (u) return { user: u, token };
      }
      const fresh = rid(24);
      const user: UserRow = { id: rid(6), name, color: COLORS[Math.floor(Math.random() * COLORS.length)]! };
      q.insertUser.run(user.id, sha256(fresh), user.name, user.color, Date.now());
      return { user, token: fresh };
    },

    rename(userId: string, name: string) {
      q.renameUser.run(name, userId);
    },

    users: () => q.allUsers.all(),

    post(userId: string, text: string, replyTo: number | null): Message {
      const parent = replyTo != null && q.exists.get(replyTo) ? replyTo : null;
      const { id } = q.insertMsg.get(userId, text, parent, Date.now())!;
      return shape(q.getMsg.get(id));
    },

    latest: (limit: number) => q.latest.all(limit).map(shape),
    before: (id: number, limit: number) => q.before.all(id, limit).map(shape),

    /** Returns the edited message, "forbidden", or null if missing/deleted. */
    edit(userId: string, id: number, text: string): Message | "forbidden" | null {
      const o = q.owner.get(id);
      if (!o || o.deletedAt != null) return null;
      if (o.userId !== userId) return "forbidden";
      q.edit.run(text, Date.now(), id, userId);
      return shape(q.getMsg.get(id));
    },

    delete(userId: string, id: number): true | "forbidden" | null {
      const o = q.owner.get(id);
      if (!o || o.deletedAt != null) return null;
      if (o.userId !== userId) return "forbidden";
      q.del.run(Date.now(), id, userId);
      return true;
    },

    close: () => db.close(),
  };
}

export type Db = ReturnType<typeof openDb>;
