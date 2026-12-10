// Command registry. Each command module adds itself here.
import type { Flags } from "../ui";
import { parseFlags } from "../ui";
import { setup } from "./setup";
import { check } from "./check";
import { release } from "./release";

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
  release: { name: "release", summary: "gera binários + checksums em releases/", usage: "[mac|mac-intel|linux|linux-arm|windows…] [--bump patch|minor|major] [--clean] [--json]", devOnly: true, run: wrap(release) },
  check: { name: "check", summary: "testa LAN, tailnet e MagicDNS + identidade vista", usage: "[url…] [--port n] [--json]", run: wrap(check) },
};
