// Command registry. Each command module adds itself here.
import type { Flags } from "../ui";
import { parseFlags } from "../ui";
import { setup } from "./setup";
import { check } from "./check";
import { start } from "./start";
import { doctor } from "./doctor";
import { dbCmd } from "./db";
import { serviceCmd } from "./service";
import { release } from "./release";
import { stop } from "./stop";
import { anfitriao } from "./anfitriao";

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
  start: { name: "start", summary: "sobe o servidor com painel ao vivo", usage: "[--host all|tailnet|local|ip] [--port n] [--https auto|on|off] [--https-port n] [--anfitriao login] [--db path] [--plain] [--json]", run: wrap(start) },
  anfitriao: { name: "anfitriao", summary: "quem é o Anfitrião (funciona com o servidor rodando)", usage: "[list] | set <login|nome|user:id> | remove [--json]", run: wrap(anfitriao) },
  stop: { name: "stop", summary: "para o servidor que está rodando (terminal, fundo ou serviço)", usage: "[--port n] [--force] [--json]", run: wrap(stop) },
  doctor: { name: "doctor", summary: "diagnóstico completo com dica de correção", usage: "[--json]", run: wrap(doctor) },
  db: { name: "db", summary: "backup, restore, estatísticas e lista de backups", usage: "backup|restore <arq>|stats|list [--json]", run: wrap(dbCmd) },
  service: { name: "service", summary: "iniciar junto com o login (launchd/systemd)", usage: "install|uninstall|status|logs [-f]", run: wrap(serviceCmd) },
  release: { name: "release", summary: "gera binários + checksums em releases/", usage: "[mac|mac-intel|linux|linux-arm|windows…] [--bump patch|minor|major] [--clean] [--json]", devOnly: true, run: wrap(release) },
  check: { name: "check", summary: "testa LAN, tailnet e MagicDNS + identidade vista", usage: "[url…] [--port n] [--json]", run: wrap(check) },
};
