// Roles and what each one allows. A new role (e.g. a moderator) is one more entry here plus whatever checks
// its new permissions; nothing else in the schema changes (roles live in the `roles` table by name).
//
// The server is the only one that decides roles. A client never says what it is: it gets told.

export const ROLES = {
  /**
   * The host of this teiachat: by default the Tailscale login of the machine the server runs on. There is
   * always at most one; setting another one replaces it (`teiachat anfitriao set`).
   */
  anfitriao: {
    label: "Anfitrião",
    single: true,
    can: ["channel.create", "dm.bridge"],
  },
} as const;

export type Role = keyof typeof ROLES;
export type Permission = (typeof ROLES)[Role]["can"][number];
/** role → user id holding it (null = nobody / not joined yet). Sent to every client. */
export type RoleMap = Record<Role, string | null>;

export const roleNames = Object.keys(ROLES) as Role[];

export function rolesOf(map: RoleMap, userId: string): Role[] {
  return roleNames.filter((r) => map[r] === userId);
}

export function can(map: RoleMap, userId: string, p: Permission): boolean {
  return rolesOf(map, userId).some((r) => (ROLES[r].can as readonly string[]).includes(p));
}

/**
 * What the CLI accepts as "who": a Tailscale login (has "@"), "user:<id>", or "login:<email>".
 * Names are resolved by the caller (they're not unique).
 */
export function subjectOf(input: string): string | null {
  const s = input.trim();
  if (/^(user|login):.+/.test(s)) return s.startsWith("login:") ? `login:${s.slice(6).toLowerCase()}` : s;
  if (/^[^\s@]+@[^\s@]+$/.test(s)) return `login:${s.toLowerCase()}`;
  return null;
}
