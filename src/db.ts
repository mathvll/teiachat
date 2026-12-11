import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Tailnet } from "./tailscale";

/**
 * A person. On a tailnet, one Tailscale login = one user, across all their devices.
 * `note` is the optional "recado" the user writes (e.g. "🎧 focado"); it is independent of
 * the online/away/offline status, which the server derives from open connections.
 */
export type User = { id: string; name: string; color: string; avatar: string | null; note?: string | null };
/** A user as listed to clients: plus when any of their devices was last connected. */
export type UserListing = User & { lastSeen: number | null };
/** A browser/app instance belonging to a user. Each has its own secret token. */
export type Device = { id: string; userId: string; label: string; os: string };

export type Reply = { id: number; userId: string; text: string; deleted: boolean } | null;
export type Message = {
  id: number;
  userId: string;
  deviceId: string | null;
  text: string;
  replyTo: number | null;
  createdAt: number;
  editedAt: number | null;
  deletedAt: number | null;
  reply: Reply;
};

export type JoinInput = {
  token?: string;
  tailnet?: Tailnet | null;
  name?: string;
  avatar?: string | null;
  deviceLabel?: string;
  os?: string;
  ip?: string;
};
export type JoinResult = { user: User; device: Device; token: string; merged: string | null };

const COLORS = ["#ef4444", "#f97316", "#d97706", "#65a30d", "#059669", "#0891b2", "#2563eb", "#7c3aed", "#c026d3", "#db2777"];
export const SCHEMA_VERSION = 4;

const sha256 = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex");
const rid = (bytes: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("base64url");
const pickColor = () => COLORS[Math.floor(Math.random() * COLORS.length)]!;

function migrate(db: Database) {
  const version = (db.query("PRAGMA user_version").get() as any).user_version as number;
  if (version >= SCHEMA_VERSION) return;
  if (version < 2) migrateV2(db);
  if (version < 3) {
    // v2 → v3: the user's "recado" (free-text note shown in the people list).
    db.transaction(() => {
      db.exec(`ALTER TABLE users ADD COLUMN note TEXT; PRAGMA user_version = 3;`);
    })();
  }
  if (version < 4) {
    // v3 → v4: a device can have several tokens (one per browser on the same machine, or per site: the
    // http:// and https:// addresses keep separate storage). devices.token_hash stays as the first token,
    // so an older teiachat still recognizes it.
    db.transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS device_tokens (
          token_hash TEXT PRIMARY KEY,
          device_id  TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS device_tokens_device ON device_tokens(device_id);
        INSERT OR IGNORE INTO device_tokens (token_hash, device_id, created_at) SELECT token_hash, id, created_at FROM devices;
        CREATE INDEX IF NOT EXISTS devices_node ON devices(user_id, ts_node);
        PRAGMA user_version = 4;
      `);
    })();
  }
}

function migrateV2(db: Database) {
  const hasUsers = !!db.query(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'`).get();
  const legacy = hasUsers && (db.query(`PRAGMA table_info(users)`).all() as any[]).some((c) => c.name === "token_hash");

  db.exec("PRAGMA foreign_keys = OFF");
  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS users_v2 (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        color      TEXT NOT NULL,
        avatar     TEXT,
        ts_login   TEXT UNIQUE,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS devices (
        id         TEXT PRIMARY KEY,
        user_id    TEXT NOT NULL REFERENCES users(id),
        token_hash TEXT NOT NULL UNIQUE,
        label      TEXT NOT NULL,
        os         TEXT NOT NULL DEFAULT '',
        ts_node    TEXT,
        last_ip    TEXT,
        last_seen  INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS devices_user ON devices(user_id);
    `);

    if (legacy) {
      // v1 → v2: every old user becomes a user with one device that keeps the old token.
      db.exec(`
        INSERT INTO users_v2 (id, name, color, created_at) SELECT id, name, color, created_at FROM users;
        INSERT INTO devices (id, user_id, token_hash, label, created_at)
          SELECT id || '-d', id, token_hash, 'navegador', created_at FROM users;
        ALTER TABLE messages ADD COLUMN device_id TEXT REFERENCES devices(id);
        UPDATE messages SET device_id = user_id || '-d';
        DROP TABLE users;
      `);
    } else if (hasUsers) {
      db.exec(`DROP TABLE users`); // empty pre-release table, nothing to keep
    }
    db.exec(`ALTER TABLE users_v2 RENAME TO users`);

    db.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id    TEXT NOT NULL REFERENCES users(id),
        device_id  TEXT REFERENCES devices(id),
        text       TEXT NOT NULL,
        reply_to   INTEGER REFERENCES messages(id),
        created_at INTEGER NOT NULL,
        edited_at  INTEGER,
        deleted_at INTEGER
      );
      PRAGMA user_version = 2;
    `);
  })();
  db.exec("PRAGMA foreign_keys = ON");
}

export function openDb(path: string) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true, strict: true });

  // WAL + NORMAL sync: crash-safe and very fast for a single-process server.
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
    PRAGMA busy_timeout = 2000;
  `);
  migrate(db);
  db.exec("PRAGMA foreign_keys = ON");

  const USER_COLS = `id, name, color, avatar, note`;
  const DEV_COLS = `id, user_id AS userId, label, os`;
  const MSG_COLS = `
    m.id, m.user_id AS userId, m.device_id AS deviceId, m.text, m.reply_to AS replyTo,
    m.created_at AS createdAt, m.edited_at AS editedAt, m.deleted_at AS deletedAt,
    r.id AS rId, r.user_id AS rUserId, substr(r.text, 1, 140) AS rText, r.deleted_at AS rDeleted`;

  const q = {
    userById: db.query<User & { tsLogin: string | null }, [string]>(`SELECT ${USER_COLS}, ts_login AS tsLogin FROM users WHERE id = ?`),
    userByLogin: db.query<User, [string]>(`SELECT ${USER_COLS} FROM users WHERE ts_login = ?`),
    insertUser: db.query(`INSERT INTO users (id, name, color, avatar, ts_login, created_at) VALUES (?, ?, ?, ?, ?, ?)`),
    setLogin: db.query(`UPDATE users SET ts_login = ? WHERE id = ?`),
    setName: db.query(`UPDATE users SET name = ? WHERE id = ?`),
    setAvatar: db.query(`UPDATE users SET avatar = ? WHERE id = ?`),
    setNote: db.query(`UPDATE users SET note = ? WHERE id = ?`),
    allUsers: db.query<UserListing, []>(
      `SELECT ${USER_COLS}, (SELECT max(last_seen) FROM devices d WHERE d.user_id = users.id) AS lastSeen FROM users`,
    ),

    devByToken: db.query<Device & { tsNode: string | null }, [string]>(
      `SELECT ${DEV_COLS}, ts_node AS tsNode FROM devices WHERE id = (SELECT device_id FROM device_tokens WHERE token_hash = ?)`,
    ),
    /** This user's device on this Tailscale machine (the most recently used, if there are several). */
    devByNode: db.query<Device, [string, string]>(
      `SELECT ${DEV_COLS} FROM devices WHERE user_id = ? AND ts_node = ? ORDER BY last_seen DESC LIMIT 1`,
    ),
    insertToken: db.query(`INSERT INTO device_tokens (token_hash, device_id, created_at) VALUES (?, ?, ?)`),
    devById: db.query<Device, [string]>(`SELECT ${DEV_COLS} FROM devices WHERE id = ?`),
    insertDev: db.query(
      `INSERT INTO devices (id, user_id, token_hash, label, os, ts_node, last_ip, last_seen, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    touchDev: db.query(`UPDATE devices SET last_ip = ?, last_seen = ? WHERE id = ?`),
    seenDev: db.query(`UPDATE devices SET last_seen = ? WHERE id = ?`),
    adoptNode: db.query(`UPDATE devices SET ts_node = ?, os = ?, label = CASE WHEN label = 'navegador' THEN ? ELSE label END WHERE id = ?`),
    setDevLabel: db.query(`UPDATE devices SET label = ? WHERE id = ?`),
    setDevOs: db.query(`UPDATE devices SET os = ? WHERE id = ?`),
    allDevices: db.query<Device, []>(`SELECT ${DEV_COLS} FROM devices`),

    mergeMsgs: db.query(`UPDATE messages SET user_id = ? WHERE user_id = ?`),
    mergeDevs: db.query(`UPDATE devices SET user_id = ? WHERE user_id = ?`),
    dropUser: db.query(`DELETE FROM users WHERE id = ?`),

    insertMsg: db.query<{ id: number }, [string, string | null, string, number | null, number]>(
      `INSERT INTO messages (user_id, device_id, text, reply_to, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id`,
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
    deviceId: r.deviceId,
    text: r.text,
    replyTo: r.replyTo,
    createdAt: r.createdAt,
    editedAt: r.editedAt,
    deletedAt: r.deletedAt,
    reply: r.rId == null ? null : { id: r.rId, userId: r.rUserId, text: r.rDeleted ? "" : r.rText, deleted: r.rDeleted != null },
  });

  const publicUser = (u: User): User => ({ id: u.id, name: u.name, color: u.color, avatar: u.avatar, note: u.note ?? null });
  const publicDev = (d: Device): Device => ({ id: d.id, userId: d.userId, label: d.label, os: d.os });

  function createUser(name: string, avatar: string | null, login: string | null): User {
    const u: User = { id: rid(6), name, color: pickColor(), avatar, note: null };
    q.insertUser.run(u.id, u.name, u.color, u.avatar, login, Date.now());
    return u;
  }

  function createDevice(userId: string, label: string, os: string, node: string | null, ip: string | null) {
    const token = rid(24);
    const d: Device = { id: rid(6), userId, label, os };
    const hash = sha256(token);
    q.insertDev.run(d.id, userId, hash, label, os, node, ip, Date.now(), Date.now());
    q.insertToken.run(hash, d.id, Date.now());
    return { device: d, token };
  }

  /** A new browser on a machine this user already uses: same device, one more token. */
  function addToken(device: Device, ip: string | null) {
    const token = rid(24);
    q.insertToken.run(sha256(token), device.id, Date.now());
    q.touchDev.run(ip, Date.now(), device.id);
    return token;
  }

  return {
    raw: db,

    /**
     * Resolve who is connecting.
     * - valid token → that device (and its user); a tailnet login links/merges the user.
     * - no token + tailnet login → existing user for that login; their device on that machine if they have one
     *   (one more token for it), otherwise a new device. No user yet → a new user.
     * - no token, no tailnet → brand-new user + device.
     */
    join: db.transaction((o: JoinInput): JoinResult => {
      const login = o.tailnet?.login ?? null;
      const ip = o.ip ?? null;
      let merged: string | null = null;

      const known = o.token ? q.devByToken.get(sha256(o.token)) : null;
      if (known) {
        let user = q.userById.get(known.userId)!;
        if (login && user.tsLogin !== login) {
          const owner = q.userByLogin.get(login);
          if (!owner && !user.tsLogin) {
            q.setLogin.run(login, user.id); // first time seen on the tailnet: link
          } else if (owner && !user.tsLogin) {
            // A local-only identity used from this Tailscale account → fold it into the account.
            q.mergeMsgs.run(owner.id, user.id);
            q.mergeDevs.run(owner.id, user.id);
            q.dropUser.run(user.id);
            merged = user.id;
            user = { ...owner, tsLogin: login };
            known.userId = owner.id;
          }
        }
        if (o.tailnet && !known.tsNode) {
          // Tailscale doesn't always report the OS (e.g. for the local node) → keep the browser's guess
          const os = o.tailnet.os || o.os || known.os;
          q.adoptNode.run(o.tailnet.node, os, o.tailnet.host, known.id);
          if (known.label === "navegador") known.label = o.tailnet.host;
          known.os = os;
        } else if (!known.os && o.os) {
          q.setDevOs.run(o.os, known.id);
          known.os = o.os;
        }
        q.touchDev.run(ip, Date.now(), known.id);
        return { user: publicUser(user), device: publicDev(known), token: o.token!, merged };
      }

      let user = login ? q.userByLogin.get(login) : null;
      // Tailscale says which machine this is (the browser can't fake it), so a second browser or the https://
      // address on the same machine reuses that device instead of becoming a new one.
      const node = o.tailnet?.node;
      const same = user && node ? q.devByNode.get(user.id, node) : null;
      if (user && same) return { user: publicUser(user), device: publicDev(same), token: addToken(same, ip), merged };
      if (!user) user = createUser(o.name || o.tailnet?.displayName || "anon", o.avatar !== undefined ? o.avatar : (o.tailnet?.picture ?? null), login);
      const { device, token } = createDevice(
        user.id,
        o.deviceLabel || o.tailnet?.host || "navegador",
        o.tailnet?.os || o.os || "",
        o.tailnet?.node ?? null,
        ip,
      );
      return { user: publicUser(user), device, token, merged };
    }),

    userByLogin: (login: string) => {
      const u = q.userByLogin.get(login);
      return u ? publicUser(u) : null;
    },
    user: (id: string) => {
      const u = q.userById.get(id);
      return u ? publicUser(u) : null;
    },
    device: (id: string) => q.devById.get(id),
    setName: (userId: string, name: string) => void q.setName.run(name, userId),
    setAvatar: (userId: string, avatar: string | null) => void q.setAvatar.run(avatar, userId),
    setNote: (userId: string, note: string | null) => void q.setNote.run(note, userId),
    setDeviceLabel: (deviceId: string, label: string) => void q.setDevLabel.run(label, deviceId),
    /** Remember when a device was last connected (shown as "visto há …" for offline users). */
    seen: (deviceId: string, at = Date.now()) => void q.seenDev.run(at, deviceId),

    users: (): UserListing[] => q.allUsers.all().map((u) => ({ ...publicUser(u), lastSeen: u.lastSeen ?? null })),
    devices: () => q.allDevices.all().map(publicDev),

    post(userId: string, deviceId: string | null, text: string, replyTo: number | null): Message {
      const parent = replyTo != null && q.exists.get(replyTo) ? replyTo : null;
      const { id } = q.insertMsg.get(userId, deviceId, text, parent, Date.now())!;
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
