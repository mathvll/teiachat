// Shared terminal UI: flags, interactive detection, colors, parallel task runner, tables, JSON output.
import pc from "picocolors";

export { pc };

export type Flags = { json: boolean; yes: boolean; help: boolean; plain: boolean; rest: string[]; raw: string[] };

export function parseFlags(argv: string[]): Flags {
  const f: Flags = { json: false, yes: false, help: false, plain: false, rest: [], raw: argv };
  for (const a of argv) {
    if (a === "--json") f.json = true;
    else if (a === "--yes" || a === "-y") f.yes = true;
    else if (a === "--help" || a === "-h") f.help = true;
    else if (a === "--plain") f.plain = true;
    else f.rest.push(a);
  }
  return f;
}

/** Value of `--name <v>` or `--name=v` in argv. */
export function opt(argv: string[], name: string): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === `--${name}`) return argv[i + 1];
    if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  }
  return undefined;
}

export const isCI = () => !!(Bun.env.CI || Bun.env.GITHUB_ACTIONS);
export const isTTY = () => !!process.stdout.isTTY && !isCI();
/** Prompts and live redraws allowed? */
export const interactive = (f?: Partial<Flags>) => isTTY() && !f?.json && !f?.yes && !f?.plain && !!process.stdin.isTTY;

export const sym = { ok: pc.green("✓"), warn: pc.yellow("!"), fail: pc.red("✗"), skip: pc.dim("–"), dot: pc.dim("·") };

export function printJson(v: unknown) {
  process.stdout.write(JSON.stringify(v, null, 2) + "\n");
}

export const fmtMs = (ms: number) => (ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`);

// ---------- process helper ----------
export async function exec(cmd: string[], opts: { cwd?: string; env?: Record<string, string> } = {}) {
  const t0 = performance.now();
  try {
    const p = Bun.spawn(cmd, { cwd: opts.cwd, env: { ...process.env, ...opts.env }, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { code, stdout, stderr, ms: performance.now() - t0 };
  } catch (e: any) {
    return { code: 127, stdout: "", stderr: String(e?.message ?? e), ms: performance.now() - t0 };
  }
}

// ---------- parallel task runner ----------
export type TaskStatus = "ok" | "warn" | "fail" | "skip";
export type TaskResult = { title: string; status: TaskStatus; detail: string; ms: number };
export type Task = {
  title: string;
  /** Return a detail string (ok), or {status, detail}. Throw to fail. `update` changes the live detail. */
  run: (update: (detail: string) => void) => Promise<string | void | { status: TaskStatus; detail?: string }>;
};

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const icon = (s: TaskStatus) => ({ ok: sym.ok, warn: sym.warn, fail: sym.fail, skip: sym.skip })[s];

/**
 * Runs tasks concurrently. On a TTY shows one live line per task; otherwise prints each line when it finishes
 * (`quiet` prints nothing — for --json).
 * Never throws: failures come back as status "fail".
 */
export async function parallel(tasks: Task[], opts: { live?: boolean; quiet?: boolean } = {}): Promise<TaskResult[]> {
  const live = !opts.quiet && (opts.live ?? isTTY());
  const width = Math.max(...tasks.map((t) => t.title.length));
  const state = tasks.map((t) => ({ title: t.title, status: null as TaskStatus | null, detail: "", ms: 0, t0: performance.now() }));
  const line = (s: (typeof state)[number], frame: string) => {
    const head = s.status ? icon(s.status) : pc.cyan(frame);
    const time = s.status && s.status !== "skip" ? pc.dim(` ${fmtMs(s.ms)}`) : "";
    const detail = s.status === "fail" ? pc.red(s.detail) : pc.dim(s.detail);
    return `  ${head} ${s.title.padEnd(width)}  ${detail}${time}`;
  };

  let tick = 0;
  let drawn = false;
  const draw = () => {
    if (!live) return;
    const frame = FRAMES[tick++ % FRAMES.length]!;
    const cols = process.stdout.columns || 100;
    const lines = state.map((s) => line(s, frame)).map((l) => (Bun.stringWidth(l) > cols ? l.slice(0, cols + 20) : l));
    process.stdout.write((drawn ? `\x1b[${state.length}A` : "") + lines.map((l) => `\x1b[2K${l}`).join("\n") + "\n");
    drawn = true;
  };
  if (live) process.stdout.write("\x1b[?25l"); // hide cursor
  const timer = live ? setInterval(draw, 80) : null;
  draw();

  await Promise.all(
    tasks.map(async (t, i) => {
      const s = state[i]!;
      try {
        const r = await t.run((d) => { s.detail = d; });
        if (r && typeof r === "object") { s.status = r.status; s.detail = r.detail ?? s.detail; }
        else { s.status = "ok"; if (typeof r === "string") s.detail = r; }
      } catch (e: any) {
        s.status = "fail";
        s.detail = String(e?.message ?? e).split("\n")[0]!.slice(0, 160);
      }
      s.ms = performance.now() - s.t0;
      if (!live && !opts.quiet) console.log(line(s, ""));
    }),
  );

  if (timer) clearInterval(timer);
  draw();
  if (live) process.stdout.write("\x1b[?25h");
  return state.map((s) => ({ title: s.title, status: s.status!, detail: s.detail, ms: s.ms }));
}

// ---------- table ----------
export function table(rows: string[][], indent = "  ") {
  const widths: number[] = [];
  for (const r of rows) r.forEach((c, i) => (widths[i] = Math.max(widths[i] ?? 0, Bun.stringWidth(c))));
  for (const r of rows) {
    console.log(indent + r.map((c, i) => (i === r.length - 1 ? c : c + " ".repeat(widths[i]! - Bun.stringWidth(c)))).join("  "));
  }
}
