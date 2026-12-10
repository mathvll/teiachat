// Shared state, element refs and tiny helpers.
export const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};

export const S = {
  me: null,
  token: store.get("teia.token"),
  name: store.get("teia.name"),
  version: "",
  users: new Map(),
  msgs: new Map(),
  order: [],
  online: new Set(),
  hasMore: false,
  loadingMore: false,
  replyTo: null,
  editing: null,
  unread: 0,
  typers: new Map(),
};

const $ = (id) => document.getElementById(id);
const all = (sel) => [...document.querySelectorAll(sel)];

export const E = {
  list: $("list"), scroller: $("scroller"), loadMore: $("loadMore"), jump: $("jump"),
  form: $("form"), input: $("input"), sendBtn: $("sendBtn"),
  ctx: $("ctx"), ctxLabel: $("ctxLabel"), ctxCancel: $("ctxCancel"), typing: $("typing"),
  onlineList: $("onlineList"), version: $("version"),
  sheet: $("sheet"), sheetPreview: $("sheetPreview"),
  nameDlg: $("nameDlg"), nameForm: $("nameForm"), nameInput: $("nameInput"),
  // elements that exist in both the sidebar and the compact header
  conns: all(".conn"), latencies: all(".latency"), onlineCounts: all(".online-count"),
  meAvatars: all(".me-avatar"), meNames: all(".me-name"), themeBtns: all("[data-theme-toggle]"),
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
