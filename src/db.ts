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
  channelId: string;
  userId: string;
  deviceId: string | null;
  text: string;
  replyTo: number | null;
  createdAt: number;
  editedAt: number | null;
  deletedAt: number | null;
  reply: Reply;
};

/**
 * A conversation. "public" = everyone (including people who join later); "private" = only its members;
 * "dm" = exactly two people (a 1x1 is a channel too). The first public channel, "geral", always exists.
 */
export type ChannelKind = "public" | "private" | "dm";
export type Channel = {
  id: string;
  kind: ChannelKind;
  /** null for a dm (the client shows the other person). */
  name: string | null;
  /** Members of a private channel or dm; null for public (everyone). */
  members: string[] | null;
  createdBy: string | null;
  createdAt: number;
  /** Newest message id (0 = empty), so a client can tell what it hasn't read. */
  lastId: number;
};
export const GENERAL = "geral";

/** Who holds a role: a Tailscale login (works before they ever join) or a user id (LAN users). */
export type RoleSubject = string; // "login:<email>" | "user:<id>"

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
export const SCHEMA_VERSION = 6;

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
  if (version < 5) {
    // v4 → v5: channels (public/private/dm) with members, every existing message goes to "geral", and roles
    // (the Anfitrião). Older teiachat versions can't read a v5 database.
    db.transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS channels (
          id         TEXT PRIMARY KEY,
          kind       TEXT NOT NULL CHECK (kind IN ('public', 'private', 'dm')),
          name       TEXT,
          name_key   TEXT UNIQUE,
          dm_key     TEXT UNIQUE,
          created_by TEXT REFERENCES users(id),
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS channel_members (
          channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
          user_id    TEXT NOT NULL REFERENCES users(id),
          added_at   INTEGER NOT NULL,
          PRIMARY KEY (channel_id, user_id)
        );
        CREATE INDEX IF NOT EXISTS channel_members_user ON channel_members(user_id);
        INSERT OR IGNORE INTO channels (id, kind, name, name_key, created_at)
          VALUES ('${GENERAL}', 'public', 'geral', 'geral', ${Date.now()});
        ALTER TABLE messages ADD COLUMN channel_id TEXT NOT NULL DEFAULT '${GENERAL}';
        CREATE INDEX IF NOT EXISTS messages_channel ON messages(channel_id, id);
        CREATE TABLE IF NOT EXISTS roles (
          role    TEXT NOT NULL,
          subject TEXT NOT NULL,
          set_at  INTEGER NOT NULL,
          PRIMARY KEY (role, subject)
        );
        PRAGMA user_version = 5;
      `);
    })();
  }
  if (version < 6) {
    // v5 → v6: notifications. Push subscriptions per device, per-user level per channel, server settings
    // (the VAPID key pair push services use to recognize this server).
    db.transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS settings (
          key   TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS push_subs (
          endpoint   TEXT PRIMARY KEY,
          device_id  TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
          user_id    TEXT NOT NULL REFERENCES users(id),
          p256dh     TEXT NOT NULL,
          auth       TEXT NOT NULL,
          preview    INTEGER NOT NULL DEFAULT 1,
          created_at INTEGER NOT NULL,
          last_ok    INTEGER,
          fails      INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS push_subs_user ON push_subs(user_id);
        CREATE TABLE IF NOT EXISTS notify_prefs (
          user_id    TEXT NOT NULL REFERENCES users(id),
          channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
          level      TEXT NOT NULL CHECK (level IN ('all', 'mentions', 'none')),
          PRIMARY KEY (user_id, channel_id)
        );
        PRAGMA user_version = 6;
      `);
    })();
  }
}

/** How much a conversation notifies someone. */
export type NotifyLevel = "all" | "mentions" | "none";
/** Defaults: 1x1 and private channels → everything; public channels → only when you're mentioned. */
export const defaultLevel = (kind: ChannelKind): NotifyLevel => (kind === "public" ? "mentions" : "all");

/** Channel names are unique ignoring case, accents and extra spaces: "Projetos" = "projétos ". */
export function channelKey(name: string): string {
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[\s_-]+/g, "-").replace(/^-|-$/g, "");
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
    m.id, m.channel_id AS channelId, m.user_id AS userId, m.device_id AS deviceId, m.text, m.reply_to AS replyTo,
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

    insertMsg: db.query<{ id: number }, [string, string, string | null, string, number | null, number]>(
      `INSERT INTO messages (channel_id, user_id, device_id, text, reply_to, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
    ),
    getMsg: db.query<any, [number]>(`SELECT ${MSG_COLS} FROM messages m LEFT JOIN messages r ON r.id = m.reply_to WHERE m.id = ?`),
    latest: db.query<any, [string, number]>(
      `SELECT * FROM (SELECT ${MSG_COLS} FROM messages m LEFT JOIN messages r ON r.id = m.reply_to
       WHERE m.channel_id = ? ORDER BY m.id DESC LIMIT ?) ORDER BY id ASC`,
    ),
    before: db.query<any, [string, number, number]>(
      `SELECT * FROM (SELECT ${MSG_COLS} FROM messages m LEFT JOIN messages r ON r.id = m.reply_to
       WHERE m.channel_id = ? AND m.id < ? ORDER BY m.id DESC LIMIT ?) ORDER BY id ASC`,
    ),
    exists: db.query<{ id: number }, [number, string]>(`SELECT id FROM messages WHERE id = ? AND channel_id = ? AND deleted_at IS NULL`),
    owner: db.query<{ userId: string; deletedAt: number | null; channelId: string }, [number]>(
      `SELECT user_id AS userId, deleted_at AS deletedAt, channel_id AS channelId FROM messages WHERE id = ?`,
    ),

    // channels
    channelById: db.query<any, [string]>(`SELECT id, kind, name, created_by AS createdBy, created_at AS createdAt FROM channels WHERE id = ?`),
    channelsFor: db.query<any, [string]>(
      `SELECT c.id, c.kind, c.name, c.created_by AS createdBy, c.created_at AS createdAt,
              coalesce((SELECT max(id) FROM messages m WHERE m.channel_id = c.id), 0) AS lastId
       FROM channels c
       WHERE c.kind = 'public' OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = ?)
       ORDER BY c.created_at, c.id`,
    ),
    lastId: db.query<{ n: number }, [string]>(`SELECT coalesce(max(id), 0) AS n FROM messages WHERE channel_id = ?`),
    members: db.query<{ userId: string }, [string]>(`SELECT user_id AS userId FROM channel_members WHERE channel_id = ? ORDER BY added_at, user_id`),
    isMember: db.query<{ x: number }, [string, string]>(`SELECT 1 AS x FROM channel_members WHERE channel_id = ? AND user_id = ?`),
    channelByKey: db.query<{ id: string }, [string]>(`SELECT id FROM channels WHERE name_key = ?`),
    channelByDm: db.query<{ id: string }, [string]>(`SELECT id FROM channels WHERE dm_key = ?`),
    insertChannel: db.query(`INSERT INTO channels (id, kind, name, name_key, dm_key, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`),
    insertMember: db.query(`INSERT OR IGNORE INTO channel_members (channel_id, user_id, added_at) VALUES (?, ?, ?)`),
    dmsOf: db.query<{ id: string; dmKey: string }, [string]>(
      `SELECT c.id, c.dm_key AS dmKey FROM channels c JOIN channel_members cm ON cm.channel_id = c.id WHERE c.kind = 'dm' AND cm.user_id = ?`,
    ),

    // notifications
    getSetting: db.query<{ value: string }, [string]>(`SELECT value FROM settings WHERE key = ?`),
    putSetting: db.query(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`),
    upsertSub: db.query(
      `INSERT INTO push_subs (endpoint, device_id, user_id, p256dh, auth, preview, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET device_id = excluded.device_id, user_id = excluded.user_id,
         p256dh = excluded.p256dh, auth = excluded.auth, preview = excluded.preview, fails = 0`,
    ),
    dropSub: db.query(`DELETE FROM push_subs WHERE endpoint = ?`),
    dropSubOf: db.query(`DELETE FROM push_subs WHERE endpoint = ? AND device_id = ?`),
    subsOfUser: db.query<{ endpoint: string; p256dh: string; auth: string; preview: number; deviceId: string }, [string]>(
      `SELECT endpoint, p256dh, auth, preview, device_id AS deviceId FROM push_subs WHERE user_id = ?`,
    ),
    subsOfDevice: db.query<{ endpoint: string; p256dh: string; auth: string; preview: number }, [string]>(
      `SELECT endpoint, p256dh, auth, preview FROM push_subs WHERE device_id = ?`,
    ),
    subOk: db.query(`UPDATE push_subs SET last_ok = ?, fails = 0 WHERE endpoint = ?`),
    subFail: db.query(`UPDATE push_subs SET fails = fails + 1 WHERE endpoint = ?`),
    prefsOf: db.query<{ channelId: string; level: NotifyLevel }, [string]>(`SELECT channel_id AS channelId, level FROM notify_prefs WHERE user_id = ?`),
    prefGet: db.query<{ level: NotifyLevel }, [string, string]>(`SELECT level FROM notify_prefs WHERE user_id = ? AND channel_id = ?`),
    prefSet: db.query(`INSERT OR REPLACE INTO notify_prefs (user_id, channel_id, level) VALUES (?, ?, ?)`),
    prefDel: db.query(`DELETE FROM notify_prefs WHERE user_id = ? AND channel_id = ?`),

    // roles
    roleSubjects: db.query<{ subject: string; setAt: number }, [string]>(`SELECT subject, set_at AS setAt FROM roles WHERE role = ? ORDER BY set_at DESC`),
    clearRole: db.query(`DELETE FROM roles WHERE role = ?`),
    insertRole: db.query(`INSERT OR REPLACE INTO roles (role, subject, set_at) VALUES (?, ?, ?)`),
    renameSubject: db.query(`UPDATE OR REPLACE roles SET subject = ? WHERE subject = ?`),
    edit: db.query(`UPDATE messages SET text = ?, edited_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL`),
    del: db.query(`UPDATE messages SET text = '', deleted_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL`),
  };

  const shape = (r: any): Message => ({
    id: r.id,
    channelId: r.channelId,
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

  const dmKey = (a: string, b: string) => [a, b].sort().join("|");

  /** `old` is being folded into `into`: their channels and 1x1s follow. */
  function mergeChannels(into: string, old: string) {
    for (const dm of q.dmsOf.all(old)) {
      const other = dm.dmKey.split("|").find((x) => x !== old) ?? old;
      const key = dmKey(into, other);
      const existing = q.channelByDm.get(key);
      if (existing && existing.id !== dm.id) {
        // both already talked to that person: one conversation remains, with every message
        db.run(`UPDATE messages SET channel_id = ? WHERE channel_id = ?`, [existing.id, dm.id]);
        db.run(`DELETE FROM channels WHERE id = ?`, [dm.id]);
      } else {
        db.run(`UPDATE channels SET dm_key = ? WHERE id = ?`, [key, dm.id]);
      }
    }
    db.run(`UPDATE push_subs SET user_id = ? WHERE user_id = ?`, [into, old]);
    db.run(`UPDATE OR IGNORE notify_prefs SET user_id = ? WHERE user_id = ?`, [into, old]);
    db.run(`DELETE FROM notify_prefs WHERE user_id = ?`, [old]);
    db.run(`UPDATE OR IGNORE channel_members SET user_id = ? WHERE user_id = ?`, [into, old]);
    db.run(`DELETE FROM channel_members WHERE user_id = ?`, [old]);
    q.renameSubject.run(`user:${into}`, `user:${old}`);
  }

  function channelOut(row: any): Channel {
    return {
      id: row.id,
      kind: row.kind,
      name: row.name ?? null,
      members: row.kind === "public" ? null : q.members.all(row.id).map((m) => m.userId),
      createdBy: row.createdBy ?? null,
      createdAt: row.createdAt,
      lastId: row.lastId ?? q.lastId.get(row.id)!.n,
    };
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
            mergeChannels(owner.id, user.id);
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

    post(channelId: string, userId: string, deviceId: string | null, text: string, replyTo: number | null): Message {
      // a reply only points at a message of the same channel
      const parent = replyTo != null && q.exists.get(replyTo, channelId) ? replyTo : null;
      const { id } = q.insertMsg.get(channelId, userId, deviceId, text, parent, Date.now())!;
      return shape(q.getMsg.get(id));
    },

    latest: (channelId: string, limit: number) => q.latest.all(channelId, limit).map(shape),
    before: (channelId: string, id: number, limit: number) => q.before.all(channelId, id, limit).map(shape),

    // ---------- channels ----------
    channel(id: string): Channel | null {
      const row = q.channelById.get(id);
      return row ? channelOut(row) : null;
    },
    /** Every channel this user can see: all public ones plus the private ones and 1x1s they're in. */
    channelsFor: (userId: string): Channel[] => q.channelsFor.all(userId).map(channelOut),
    canSee(userId: string, channelId: string): boolean {
      const c = q.channelById.get(channelId);
      return !!c && (c.kind === "public" || !!q.isMember.get(channelId, userId));
    },
    /** Creates a public or private channel. Throws "exists" when the name (ignoring case/accents) is taken. */
    createChannel: db.transaction((o: { kind: "public" | "private"; name: string; by: string; members?: string[] }): Channel => {
      const key = channelKey(o.name);
      if (!key) throw new Error("bad_name");
      if (q.channelByKey.get(key)) throw new Error("exists");
      const id = rid(6);
      const now = Date.now();
      q.insertChannel.run(id, o.kind, o.name, key, null, o.by, now);
      if (o.kind === "private") {
        for (const u of new Set([o.by, ...(o.members ?? [])])) if (q.userById.get(u)) q.insertMember.run(id, u, now);
      }
      return channelOut({ ...q.channelById.get(id), lastId: 0 });
    }),
    /** The 1x1 between two people: the existing one, or a new one. `created` tells which. */
    openDm: db.transaction((a: string, b: string, by: string): { channel: Channel; created: boolean } => {
      const key = dmKey(a, b);
      const found = q.channelByDm.get(key);
      if (found) return { channel: channelOut(q.channelById.get(found.id)), created: false };
      const id = rid(6);
      const now = Date.now();
      q.insertChannel.run(id, "dm", null, null, key, by, now);
      q.insertMember.run(id, a, now);
      q.insertMember.run(id, b, now);
      return { channel: channelOut({ ...q.channelById.get(id), lastId: 0 }), created: true };
    }),

    // ---------- notifications ----------
    setting: (key: string) => q.getSetting.get(key)?.value ?? null,
    setSetting: (key: string, value: string) => void q.putSetting.run(key, value),
    /** One subscription per browser (endpoint); re-subscribing moves it to this device. */
    savePushSub(deviceId: string, userId: string, sub: { endpoint: string; p256dh: string; auth: string }, preview: boolean) {
      q.upsertSub.run(sub.endpoint, deviceId, userId, sub.p256dh, sub.auth, preview ? 1 : 0, Date.now());
    },
    /** Removes a subscription; with `deviceId`, only if it belongs to that device. */
    dropPushSub: (endpoint: string, deviceId?: string) => void (deviceId ? q.dropSubOf.run(endpoint, deviceId) : q.dropSub.run(endpoint)),
    pushSubsOfUser: (userId: string) => q.subsOfUser.all(userId),
    pushSubsOfDevice: (deviceId: string) => q.subsOfDevice.all(deviceId),
    pushOk: (endpoint: string) => void q.subOk.run(Date.now(), endpoint),
    pushFailed: (endpoint: string) => void q.subFail.run(endpoint),
    /** This user's levels that differ from the default, per channel. */
    notifyPrefs: (userId: string): Record<string, NotifyLevel> => Object.fromEntries(q.prefsOf.all(userId).map((p) => [p.channelId, p.level])),
    notifyLevel(userId: string, channel: Channel): NotifyLevel {
      return q.prefGet.get(userId, channel.id)?.level ?? defaultLevel(channel.kind);
    },
    /** null = back to the default for that kind of channel. */
    setNotifyLevel(userId: string, channelId: string, level: NotifyLevel | null) {
      if (level) q.prefSet.run(userId, channelId, level);
      else q.prefDel.run(userId, channelId);
    },

    // ---------- roles ----------
    /** Who holds a role, newest first (subjects like "login:a@b.c" or "user:<id>"). */
    roleSubjects: (role: string) => q.roleSubjects.all(role),
    /** Gives a role to exactly one subject (replaces whoever had it). */
    setOnlyRole: db.transaction((role: string, subject: RoleSubject) => {
      q.clearRole.run(role);
      q.insertRole.run(role, subject, Date.now());
    }),
    clearRole: (role: string) => void q.clearRole.run(role),
    /** The user a subject points at, if they have joined. */
    subjectUser(subject: RoleSubject): string | null {
      if (subject.startsWith("user:")) return q.userById.get(subject.slice(5))?.id ?? null;
      if (subject.startsWith("login:")) return q.userByLogin.get(subject.slice(6).toLowerCase())?.id ?? null;
      return null;
    },

    /** Returns the edited message, "forbidden", or null if missing/deleted. */
    edit(userId: string, id: number, text: string): Message | "forbidden" | null {
      const o = q.owner.get(id);
      if (!o || o.deletedAt != null) return null;
      if (o.userId !== userId) return "forbidden";
      q.edit.run(text, Date.now(), id, userId);
      return shape(q.getMsg.get(id));
    },

    /** Returns the message's channel, "forbidden", or null if missing/deleted. */
    delete(userId: string, id: number): { channelId: string } | "forbidden" | null {
      const o = q.owner.get(id);
      if (!o || o.deletedAt != null) return null;
      if (o.userId !== userId) return "forbidden";
      q.del.run(Date.now(), id, userId);
      return { channelId: o.channelId };
    },

    close: () => db.close(),
  };
}

export type Db = ReturnType<typeof openDb>;
