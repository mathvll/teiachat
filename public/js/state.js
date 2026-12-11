// Shared state, element refs and tiny helpers.
export const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};

export const S = {
  me: null,
  device: null,
  intro: null,
  token: store.get("teia.token"),
  name: store.get("teia.name"),
  version: "",
  users: new Map(),
  devices: new Map(),
  msgs: new Map(),
  order: [],
  online: new Map(), // userId -> Set(deviceId)
  away: new Set(), // userIds online but with every tab idle/hidden for 30 s+
  lastSeen: new Map(), // userId -> ms timestamp of their last connection
  loaded: false, // first snapshot ("welcome") arrived; until then skeletons show
  peopleLimit: 5, // sidebar people list shows this many, "Ver mais" adds 5
  hasMore: false,
  loadingMore: false,
  replyTo: null,
  editing: null,
  unread: 0,
  typers: new Map(),
  // channels
  channels: new Map(), // id -> { id, kind: public|private|dm, name, members, createdBy, lastId }
  channelId: "geral", // the open conversation; S.order/S.hasMore belong to it
  views: new Map(), // channelId -> { order, hasMore } kept while another channel is open
  read: readMarks(), // channelId -> newest message id seen
  roles: { anfitriao: null }, // role -> userId, decided by the server
  notify: { vapid: null, prefs: {} }, // server's push key; my per-conversation levels (channelId -> level)
};

function readMarks() {
  try { return JSON.parse(store.get("teia.read") || "{}") || {}; } catch { return {}; }
}

const $ = (id) => document.getElementById(id);
const all = (sel) => [...document.querySelectorAll(sel)];

export const E = {
  list: $("list"), scroller: $("scroller"), loadMore: $("loadMore"), jump: $("jump"),
  form: $("form"), input: $("input"), sendBtn: $("sendBtn"),
  ctx: $("ctx"), ctxLabel: $("ctxLabel"), ctxCancel: $("ctxCancel"), typing: $("typing"),
  channels: $("channels"), dms: $("dms"), newChannel: $("newChannel"), newDm: $("newDm"), roomName: $("roomName"),
  channelDlg: $("channelDlg"), channelForm: $("channelForm"), channelTitle: $("channelTitle"), chTabs: $("chTabs"),
  chName: $("chName"), chNameErr: $("chNameErr"), chAll: $("chAll"), chPeopleWrap: $("chPeopleWrap"), chPeople: $("chPeople"),
  chCount: $("chCount"), chToggleAll: $("chToggleAll"), dmFrom: $("dmFrom"), dmFromWrap: $("dmFromWrap"), dmTo: $("dmTo"),
  dmToLabel: $("dmToLabel"), dmNote: $("dmNote"), chSubmit: $("chSubmit"),
  people: $("people"), peopleMore: $("peopleMore"), peopleCount: $("peopleCount"), version: $("version"),
  sheet: $("sheet"), sheetPreview: $("sheetPreview"),
  profileDlg: $("profileDlg"), profileForm: $("profileForm"), profileTitle: $("profileTitle"), profileSubmit: $("profileSubmit"),
  profileClose: $("profileClose"),
  tsBadge: $("tsBadge"), avatarPreview: $("avatarPreview"), avatarChoose: $("avatarChoose"), avatarRemove: $("avatarRemove"),
  avatarFile: $("avatarFile"), nameInput: $("nameInput"), deviceInput: $("deviceInput"),
  notifySection: $("notifySection"),
  noteInput: $("noteInput"), noteCount: $("noteCount"), noteClear: $("noteClear"),
  // elements that exist in both the sidebar and the compact header
  conns: all(".conn"), latencies: all(".latency"), roomSubs: all(".room-sub-text"),
  meAvatars: all(".me-avatar"), meNames: all(".me-name"), meDevices: all(".me-device"), themeBtns: all("[data-theme-toggle]"),
};

/** Touch-first device (phones, tablets): actions open a bottom sheet instead of a hover toolbar. */
export const isTouch = () => matchMedia("(hover: none), (pointer: coarse)").matches;
/** Compact layout (mobile/tablet widths): sidebar is a drawer. */
export const isCompact = () => matchMedia("(max-width: 1023.98px)").matches;

export const user = (id) => S.users.get(id) ?? { id, name: "?", color: "#8a93a3" };
export const initial = (name) => ([...(name || "?")][0] || "?").toUpperCase();
export const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
export const hhmm = (ts) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
export const oneLine = (s, n) => s.replace(/\s+/g, " ").slice(0, n);

/** Role tags shown next to names. The server decides; the client only displays. */
export const isHost = (id) => !!id && S.roles.anfitriao === id;
export const amHost = () => isHost(S.me?.id);
export const ROLE_LABEL = "Anfitrião";

/** "online" | "away" | "offline" — decided by the server from open connections. */
export const statusOf = (id) => (!S.online.has(id) ? "offline" : S.away.has(id) ? "away" : "online");

/** "há instantes", "há 5 min", "há 3 h", "ontem", "12 dez" */
export function ago(ts) {
  if (!ts) return "";
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return "há instantes";
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400 && sameDay(ts, Date.now())) return `há ${Math.floor(s / 3600)} h`;
  if (sameDay(ts, Date.now() - 864e5)) return "ontem";
  return new Date(ts).toLocaleDateString([], { day: "numeric", month: "short" });
}

// ---------- devices ----------
const MOBILE_OS = /^(iOS|iPadOS|android)$/i;
const SVG_PHONE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 1.5h8A2.5 2.5 0 0 1 18.5 4v16a2.5 2.5 0 0 1-2.5 2.5H8A2.5 2.5 0 0 1 5.5 20V4A2.5 2.5 0 0 1 8 1.5Zm0 2a.5.5 0 0 0-.5.5v16c0 .28.22.5.5.5h8a.5.5 0 0 0 .5-.5V4a.5.5 0 0 0-.5-.5h-1.3l-.5 1h-3.4l-.5-1H8Z"/></svg>`;
const SVG_LAPTOP = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M5 4h14a1.5 1.5 0 0 1 1.5 1.5V15h-17V5.5A1.5 1.5 0 0 1 5 4Zm.5 2v7h13V6h-13ZM1.5 16.5h21v.5a2.5 2.5 0 0 1-2.5 2.5H4A2.5 2.5 0 0 1 1.5 17v-.5Z"/></svg>`;

export const deviceIcon = (os) => (MOBILE_OS.test(os || "") ? SVG_PHONE : SVG_LAPTOP);
export const device = (id) => S.devices.get(id) ?? { id, userId: null, label: "", os: "" };

/** Best guess of this device when Tailscale can't tell us (LAN access). */
export function guessDevice() {
  const ua = navigator.userAgent;
  const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  if (/iPhone/.test(ua)) return { label: "iPhone", os: "iOS" };
  if (/iPad/.test(ua) || touchMac) return { label: "iPad", os: "iPadOS" };
  if (/Android/.test(ua)) return { label: /Mobile/.test(ua) ? "Android" : "Tablet Android", os: "android" };
  if (/Windows/.test(ua)) return { label: "Windows", os: "windows" };
  if (/Macintosh|Mac OS X/.test(ua)) return { label: "Mac", os: "macOS" };
  if (/Linux/.test(ua)) return { label: "Linux", os: "linux" };
  return { label: "navegador", os: "" };
}
