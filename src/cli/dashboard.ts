// Full-screen live dashboard for `teia start`. Plain ANSI (no TUI framework): alternate screen,
// line-diffed repaints capped at ~10 fps, resize-aware, compact layout for narrow terminals.
import { renderUnicodeCompact } from "uqr";
import { GENERAL, type Channel, type Device, type Message, type User } from "../db";
import type { createServer, ServerEvent } from "../server";
import { pc } from "./ui";
import { CLI } from "../runtime";

export type Endpoint = { kind: "https" | "magicdns" | "tailnet" | "lan" | "local" | "custom"; url: string; iface: string };

export type DashboardOptions = {
  version: string;
  app: ReturnType<typeof createServer>;
  port: number;
  /** Best first. Read on every frame: HTTPS may join later, when Tailscale connects after the start. */
  endpoints: Endpoint[];
  subscribe: (fn: (e: ServerEvent) => void) => () => void;
  dbSize: () => number;
  awake: boolean;
  /** Short notices under the addresses (e.g. why HTTPS is off). Read on every frame, so it may grow. */
  notes?: string[];
  /** Injectable I/O for tests. */
  io?: { write: (s: string) => void; size: () => { cols: number; rows: number } };
};

// ---------- text layout helpers (ANSI-safe: style is applied after measuring/truncating) ----------
type Style = (s: string) => string;
type Seg = [text: string, style?: Style];
const graphemes = new Intl.Segmenter();

/** Exactly `width` columns: segments truncated by display width (with "…"), then padded. */
export function fit(segs: Seg[], width: number): string {
  const total = segs.reduce((n, [t]) => n + Bun.stringWidth(t), 0);
  const limit = total > width ? Math.max(0, width - 1) : width;
  let out = "";
  let w = 0;
  outer: for (const [text, style] of segs) {
    let take = "";
    for (const { segment } of graphemes.segment(text)) {
      const gw = Bun.stringWidth(segment);
      if (w + gw > limit) {
        if (take) out += style ? style(take) : take;
        break outer;
      }
      take += segment;
      w += gw;
    }
    if (take) out += style ? style(take) : take;
  }
  if (total > width && width > 0) { out += pc.dim("…"); w++; }
  return out + " ".repeat(Math.max(0, width - w));
}

const SPARK = "▁▂▃▄▅▆▇█";
export function sparkline(values: number[]): string {
  const max = Math.max(1, ...values);
  return values.map((v) => (v === 0 ? "·" : SPARK[Math.min(SPARK.length - 1, Math.round((v / max) * (SPARK.length - 1)))])).join("");
}

export const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`);
export function fmtUptime(ms: number) {
  const s = Math.floor(ms / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (d) return `${d}d ${h % 24}h`;
  if (h) return `${h}h ${String(m % 60).padStart(2, "0")}m`;
  if (m) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${s}s`;
}
const hhmm = (t: number) => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", hour12: false });
const hhmmss = (t: number) => new Date(t).toLocaleTimeString("pt-BR", { hour12: false });
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * How a message shows up in the terminal. Private channels and 1x1s never show their text there: the screen
 * may be visible to other people, and the chat's privacy should not depend on where the server runs.
 */
export function msgSummary(msg: Message, ch: Channel | null): { where: string; text: string } {
  const kind = ch?.kind ?? "public";
  const where = kind === "dm" ? "🔒 1x1" : kind === "private" ? `🔒 #${ch!.name}` : ch && ch.id !== GENERAL ? `#${ch.name}` : "";
  return { where, text: kind === "public" ? oneLine(msg.text) : "(mensagem privada)" };
}
const MOBILE = /^(iOS|iPadOS|android)$/i;
const devIcon = (os: string) => (MOBILE.test(os) ? "📱" : "💻");

/** QR as white-on-black lines so it scans in light and dark terminals. */
export function qrLines(url: string): string[] {
  return renderUnicodeCompact(url).split("\n").filter(Boolean);
}
const qrStyle: Style = (s) => `\x1b[97;40m${s}\x1b[39;49m`;

type Activity = { at: number; segs: Seg[] };

// ---------- side effects (open / copy) ----------
async function runWithStdin(cmd: string[], input?: string): Promise<boolean> {
  try {
    const p = Bun.spawn(cmd, { stdin: input != null ? "pipe" : "ignore", stdout: "ignore", stderr: "ignore" });
    if (input != null && p.stdin) { p.stdin.write(input); p.stdin.end(); }
    return (await p.exited) === 0;
  } catch {
    return false;
  }
}
async function openUrl(url: string) {
  if (process.platform === "darwin") return runWithStdin(["open", url]);
  if (process.platform === "win32") return runWithStdin(["cmd", "/c", "start", "", url]);
  return runWithStdin(["xdg-open", url]);
}
async function copyText(text: string) {
  const candidates =
    process.platform === "darwin" ? [["pbcopy"]]
    : process.platform === "win32" ? [["clip"]]
    : [["wl-copy"], ["xclip", "-selection", "clipboard"], ["xsel", "--clipboard", "--input"]];
  for (const c of candidates) if (Bun.which(c[0]!) && (await runWithStdin(c, text))) return true;
  return false;
}

// ---------- the dashboard ----------
export function dashboard(o: DashboardOptions): Promise<void> {
  const write = o.io?.write ?? ((s: string) => void process.stdout.write(s));
  const size = o.io?.size ?? (() => ({
    cols: process.stdout.columns || Number(Bun.env.COLUMNS) || 100,
    rows: process.stdout.rows || Number(Bun.env.LINES) || 30,
  }));
  const app = o.app;
  const best = () => o.endpoints[0]!;
  const localUrl = (o.endpoints.find((e) => e.kind === "local") ?? best()).url;
  let qrUrl = best().url;
  let qr = qrLines(qrUrl);

  const users = new Map<string, User>(app.db.users().map((u) => [u.id, u]));
  const devices = new Map<string, Device>(app.db.devices().map((d) => [d.id, d]));
  const activity: Activity[] = [];
  const log: string[] = [];
  const msgTimes: number[] = [];
  let latency: number | null = null;
  let view: "main" | "log" = "main";
  let flash: { text: string; until: number; bad?: boolean } | null = null;
  let dirty = true;
  let prev: string[] = [];
  let lastSize = "";

  const pushActivity = (a: Activity) => { activity.push(a); if (activity.length > 300) activity.shift(); };
  const pushLog = (s: string) => { log.push(s); if (log.length > 1000) log.shift(); };
  const say = (text: string, bad = false) => { flash = { text, until: Date.now() + 3500, bad }; dirty = true; };

  // recent history so the feed isn't empty on start
  for (const m of app.db.latest(GENERAL, 6)) {
    if (m.deletedAt) continue;
    const u = users.get(m.userId);
    const d = m.deviceId ? devices.get(m.deviceId) : null;
    pushActivity({ at: m.createdAt, segs: [[`${u?.name ?? "?"}`, pc.dim], [d ? ` (${d.label})` : "", pc.dim], [`: ${oneLine(m.text)}`, pc.dim]] });
  }

  const unsubscribe = o.subscribe((e) => {
    users.set(e.user.id, e.user);
    devices.set(e.device.id, e.device);
    const who: Seg[] = [[e.user.name, pc.bold], [` ${devIcon(e.device.os)} ${e.device.label}`, pc.dim]];
    switch (e.type) {
      case "join": pushActivity({ at: e.at, segs: [...who, [" entrou", pc.green]] }); break;
      case "leave": pushActivity({ at: e.at, segs: [...who, [" saiu", pc.dim]] }); break;
      case "msg": {
        msgTimes.push(e.at);
        const s = msgSummary(e.msg, e.channel);
        pushActivity({ at: e.at, segs: [...who, [s.where ? ` em ${s.where}` : "", pc.cyan], [": ", pc.dim], [s.text]] });
        break;
      }
      case "edit": pushActivity({ at: e.at, segs: [...who, [" editou ", pc.yellow], [`#${e.msg.id}: ${msgSummary(e.msg, e.channel).text}`, pc.dim]] }); break;
      case "delete": pushActivity({ at: e.at, segs: [...who, [" apagou ", pc.red], [`#${e.id}`, pc.dim]] }); break;
      case "profile": pushActivity({ at: e.at, segs: [...who, [" atualizou o perfil", pc.cyan]] }); break;
    }
    const sum = e.type === "msg" || e.type === "edit" ? msgSummary(e.msg, e.channel) : null;
    const extra = sum ? `  ${sum.where ? sum.where + " " : ""}“${sum.text}”` : e.type === "delete" ? `  #${e.id}` : "";
    pushLog(`${hhmmss(e.at)}  ${e.type.padEnd(7)} ${e.user.name} · ${e.device.label}${extra}`);
    dirty = true;
  });

  // ---------- pieces ----------
  const onlineRows = (): Seg[][] => {
    const st = app.stats();
    if (!st.online.length) return [[["ninguém por aqui ainda", pc.dim]]];
    return st.online.map(({ userId, deviceIds }) => {
      const u = users.get(userId) ?? app.db.user(userId) ?? { name: "?" };
      const devs = deviceIds.map((id) => devices.get(id) ?? app.db.device(id)).filter(Boolean) as Device[];
      const segs: Seg[] = [["● ", pc.green], [u.name, pc.bold], ["  "]];
      devs.forEach((d, i) => segs.push([`${i ? "  " : ""}${devIcon(d.os)} ${d.label}`, pc.dim]));
      return segs;
    });
  };

  const activityRows = (n: number): Seg[][] =>
    activity.slice(-n).map((a) => [[`${hhmm(a.at)}  `, pc.dim], ...a.segs]);

  const endpointRows = (compact: boolean): Seg[][] => {
    const label: Record<Endpoint["kind"], string> = { https: "https", magicdns: "tailnet", tailnet: "tailnet", lan: "LAN", local: "local", custom: "url" };
    const list = compact ? o.endpoints.slice(0, 2) : o.endpoints;
    const rows: Seg[][] = list.map((e, i) => [[label[e.kind].padEnd(8), pc.dim], [e.url, i === 0 ? pc.cyan : undefined], [i === 0 ? " ★" : "", pc.yellow]]);
    if (compact && o.endpoints.length > 2) rows.push([[`+${o.endpoints.length - 2} endereço(s) · janela mais larga mostra todos e o QR`, pc.dim]]);
    if (!compact) for (const n of (o.notes ?? []).slice(-2)) rows.push([[n, pc.dim]]);
    return rows;
  };

  const perMinute = () => {
    const now = Date.now();
    const buckets = new Array(20).fill(0);
    while (msgTimes.length && now - msgTimes[0]! > 20 * 60_000) msgTimes.shift();
    for (const t of msgTimes) buckets[19 - Math.min(19, Math.floor((now - t) / 60_000))]++;
    return buckets as number[];
  };

  // ---------- frame ----------
  function frame(): string[] {
    const { cols, rows } = size();
    const W = Math.max(20, cols - 1); // never write the last column (avoids auto-wrap glitches)
    const H = Math.max(8, rows);
    const st = app.stats();
    const lines: string[] = [];

    // header
    const status: Seg[] = latency == null ? [["● iniciando", pc.yellow]] : [["● online", pc.green], [` · ${latency} ms`, pc.dim]];
    const right = `uptime ${fmtUptime(Date.now() - st.startedAt)} `;
    const left: Seg[] = [[" 🕸  teiachat ", pc.bold], [o.version + "  ", pc.dim], ...status, [o.awake ? "  · Mac acordado" : "", pc.dim]];
    const leftW = Bun.stringWidth(left.map((s) => s[0]).join(""));
    lines.push(fit([...left, [" ".repeat(Math.max(1, W - leftW - right.length))], [right, pc.dim]], W));
    lines.push(pc.dim("─".repeat(W)));

    const bodyH = H - 5; // header(2) + footer(3)
    const body: string[] = [];

    if (view === "log") {
      body.push(fit([["LOG ", pc.bold], [`(${log.length} eventos · [l] volta)`, pc.dim]], W));
      const shown = log.slice(-(bodyH - 1));
      for (const l of shown) body.push(fit([[l]], W));
    } else if (W >= 96) {
      // two columns: addresses + QR | online + activity
      if (qrUrl !== best().url) qr = qrLines((qrUrl = best().url));
      const L = Math.max(46, Math.min(Math.floor(W * 0.45), Math.max(...o.endpoints.map((e) => e.url.length + 11)) + 2, qr[0] ? Bun.stringWidth(qr[0]) + 2 : 0));
      const R = W - L - 3;
      const leftCol: string[] = [fit([["ENDEREÇOS", (s) => pc.bold(pc.dim(s))]], L), ...endpointRows(false).map((r) => fit(r, L))];
      const room = bodyH - leftCol.length - 2;
      if (qr.length <= room) {
        leftCol.push(" ".repeat(L));
        for (const q of qr) leftCol.push(qrStyle(q) + " ".repeat(Math.max(0, L - Bun.stringWidth(q))));
        if (leftCol.length < bodyH) leftCol.push(fit([["escaneie com o celular ↑", pc.dim]], L));
      } else {
        leftCol.push(" ".repeat(L), fit([["(aumente a janela para ver o QR code)", pc.dim]], L));
      }
      const on = onlineRows();
      const rightCol: string[] = [fit([[`ONLINE (${st.online.length})`, (s) => pc.bold(pc.dim(s))]], R), ...on.map((r) => fit(r, R)), " ".repeat(R)];
      rightCol.push(fit([["ATIVIDADE", (s) => pc.bold(pc.dim(s))]], R));
      const feedRoom = bodyH - rightCol.length;
      const feed = activityRows(Math.max(0, feedRoom));
      for (const r of feed) rightCol.push(fit(r, R));
      if (!feed.length && feedRoom > 0) rightCol.push(fit([["sem mensagens ainda", pc.dim]], R));
      for (let i = 0; i < bodyH; i++) body.push((leftCol[i] ?? " ".repeat(L)) + pc.dim(" │ ") + (rightCol[i] ?? " ".repeat(R)));
    } else {
      // single column
      body.push(...endpointRows(true).map((r) => fit(r, W)), " ".repeat(W));
      const on = onlineRows();
      body.push(fit([[`ONLINE (${st.online.length})`, (s) => pc.bold(pc.dim(s))]], W), ...on.slice(0, 5).map((r) => fit(r, W)), " ".repeat(W));
      body.push(fit([["ATIVIDADE", (s) => pc.bold(pc.dim(s))]], W));
      for (const r of activityRows(Math.max(0, bodyH - body.length))) body.push(fit(r, W));
    }
    while (body.length < bodyH) body.push(" ".repeat(W));
    lines.push(...body.slice(0, bodyH));

    // footer
    lines.push(pc.dim("─".repeat(W)));
    lines.push(fit([
      ["msgs/min ", pc.dim], [sparkline(perMinute()), pc.cyan],
      [`  ${st.messagesTotal} msgs`, pc.dim], [` · banco ${fmtBytes(o.dbSize())}`, pc.dim],
      [` · ${st.sockets} conexão(ões)`, pc.dim], [` · porta ${o.port}`, pc.dim],
    ], W));
    const keys: Seg[] = [
      ["[o]", pc.cyan], [" abrir  "], ["[c]", pc.cyan], [" copiar URL  "], ["[b]", pc.cyan], [" backup  "],
      ["[l]", pc.cyan], [view === "log" ? " painel  " : " logs  "], ["[q]", pc.cyan], [" sair"],
    ];
    if (flash && flash.until > Date.now()) keys.push(["   " + flash.text, flash.bad ? pc.red : pc.green]);
    lines.push(fit(keys, W));
    return lines.slice(0, H);
  }

  function paint(force = false) {
    const { cols, rows } = size();
    const key = `${cols}x${rows}`;
    if (key !== lastSize) { lastSize = key; force = true; write("\x1b[2J"); }
    if (!dirty && !force) return;
    dirty = false;
    const next = frame();
    let out = "";
    next.forEach((l, i) => { if (force || prev[i] !== l) out += `\x1b[${i + 1};1H${l}\x1b[K`; });
    if (force) out += `\x1b[${next.length + 1};1H\x1b[J`;
    prev = next;
    if (out) write(out);
  }

  // ---------- actions ----------
  async function backup() {
    const { commands } = await import("./commands/index");
    const cmd = (commands as Record<string, { run: (a: string[]) => Promise<number> } | undefined>).db;
    if (!cmd) return say(`backup: em breve (${CLI} db)`);
    say("fazendo backup…");
    // capture whatever the command prints so it doesn't scribble over the dashboard
    const captured: string[] = [];
    const orig = { log: console.log, error: console.error, warn: console.warn, info: console.info, write: process.stdout.write };
    const grab = (...a: unknown[]) => { captured.push(a.map(String).join(" ")); };
    console.log = console.error = console.warn = console.info = grab;
    (process.stdout as any).write = (c: unknown) => { captured.push(String(c)); return true; };
    let code = 1;
    try { code = await cmd.run(["backup", "--plain"]); } catch (e) { captured.push(String(e)); }
    finally {
      console.log = orig.log; console.error = orig.error; console.warn = orig.warn; console.info = orig.info;
      (process.stdout as any).write = orig.write;
    }
    const last = captured.join("\n").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").split("\n").map((s) => s.trim()).filter(Boolean).pop() ?? "";
    for (const c of captured) pushLog(`${hhmmss(Date.now())}  backup  ${c.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").trim()}`);
    say(code === 0 ? `backup ok ${last}`.trim() : `backup falhou ${last}`.trim(), code !== 0);
    paint(true);
  }

  async function onKey(k: string) {
    switch (k) {
      case "o": say((await openUrl(best().url)) ? `abrindo ${best().url}` : "não consegui abrir o navegador", false); break;
      case "c": say((await copyText(best().url)) ? `copiado: ${best().url}` : "sem área de transferência — copie à mão", false); break;
      case "b": await backup(); break;
      case "l": view = view === "log" ? "main" : "log"; dirty = true; break;
    }
  }

  // ---------- lifecycle ----------
  return new Promise<void>((resolve) => {
    const stdin = process.stdin;
    const tty = !o.io && stdin.isTTY;
    write("\x1b[?1049h\x1b[?25l\x1b[2J"); // alternate screen, hide cursor
    if (tty) { stdin.setRawMode(true); stdin.resume(); }

    const ping = async () => {
      const t0 = performance.now();
      try { await fetch(`${localUrl}/healthz`, { signal: AbortSignal.timeout(2000) }); latency = Math.max(1, Math.round(performance.now() - t0)); }
      catch { latency = null; }
      dirty = true;
    };
    ping();
    const pinger = setInterval(ping, 5000);
    const ticker = setInterval(() => paint(), 100); // ≤10 fps, only when dirty or resized
    const second = setInterval(() => { dirty = true; }, 1000); // uptime/flash/sparkline
    const onResize = () => paint(true);
    process.on("SIGWINCH", onResize);
    process.stdout.on?.("resize", onResize);

    let done = false;
    const restore = () => {
      if (tty) { try { stdin.setRawMode(false); } catch {} stdin.pause(); }
      write("\x1b[?25h\x1b[?1049l");
    };
    const finish = () => {
      if (done) return;
      done = true;
      clearInterval(pinger); clearInterval(ticker); clearInterval(second);
      process.off("SIGWINCH", onResize);
      process.stdout.off?.("resize", onResize);
      stdin.off("data", onData);
      process.off("SIGINT", finish);
      process.off("SIGTERM", finish);
      process.off("exit", restore);
      unsubscribe();
      restore();
      resolve();
    };
    const onData = (buf: Buffer) => {
      for (const ch of buf.toString("utf8")) {
        if (ch === "q" || ch === "Q" || ch === "\x03") return finish();
        void onKey(ch.toLowerCase());
      }
    };
    stdin.on("data", onData);
    process.on("SIGINT", finish);
    process.on("SIGTERM", finish);
    process.on("exit", restore); // last-resort terminal restore
    paint(true);
  });
}
