// Command registry. Each command module adds itself here.
import type { Flags } from "../ui";
import { parseFlags } from "../ui";
import { setup } from "./setup";
import { check } from "./check";
import { start } from "./start";

export type Command = {
  name: string;
  summary: string;
  usage?: string;
  /** Only available when running from the source repo (not inside the compiled binary). */
  devOnly?: boolean;
  run: (argv: string[]) => Promise<number>;
};

const wrap = (fn: (f: Flags) => Promise<number>) => (argv: string[]) => fn(parseFlags(argv));

export const commands: Record<string, Command> = {
  setup: { name: "setup", summary: "instala e verifica tudo (paralelo, com cache)", usage: "[--skip-tests] [--json]", devOnly: true, run: wrap(setup) },
  start: { name: "start", summary: "sobe o servidor com painel ao vivo", usage: "[--host all|tailnet|local|ip] [--port n] [--db path] [--plain] [--json]", run: wrap(start) },
  check: { name: "check", summary: "testa LAN, tailnet e MagicDNS + identidade vista", usage: "[url…] [--port n] [--json]", run: wrap(check) },
};
