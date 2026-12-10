#!/usr/bin/env bun
// teia — teiachat's command line. `teia` alone opens an interactive menu.
import * as p from "@clack/prompts";
import { commands } from "./commands/index";
import { interactive, parseFlags, pc } from "./ui";
import { VERSION } from "../version";

import { IS_COMPILED } from "../runtime";
export { IS_COMPILED };

function available() {
  return Object.values(commands).filter((c) => !(IS_COMPILED && c.devOnly));
}

export function help() {
  const bin = IS_COMPILED ? "teiachat" : "bun teia";
  console.log(`\n  ${pc.bold("🕸  teiachat")} ${pc.dim(VERSION)} — chat em tempo real na LAN e na tailnet\n`);
  console.log(`  ${pc.dim("uso:")} ${bin} ${pc.cyan("<comando>")} ${pc.dim("[opções]")}\n`);
  const list = available();
  const w = Math.max(...list.map((c) => c.name.length));
  for (const c of list) console.log(`    ${pc.cyan(c.name.padEnd(w))}  ${c.summary}${c.usage ? pc.dim(`  ${c.usage}`) : ""}`);
  console.log(`\n  ${pc.dim(`${IS_COMPILED ? "teiachat" : "teia"} menu → menu interativo · <comando> --help → detalhes do comando`)}`);
  console.log(`  ${pc.dim("opções globais: --json (saída p/ máquina) · --yes (sem perguntas) · --plain (sem animação) · --help")}\n`);
}

async function menu(): Promise<number> {
  p.intro(`${pc.bold("🕸  teiachat")} ${pc.dim(VERSION)}`);
  const choice = await p.select({
    message: "O que você quer fazer?",
    options: [...available().map((c) => ({ value: c.name, label: c.name, hint: c.summary })), { value: "__quit", label: "sair" }],
  });
  if (p.isCancel(choice) || choice === "__quit") { p.outro("até mais"); return 0; }
  return commands[choice as string]!.run([]);
}

export async function cli(argv: string[]): Promise<number> {
  const [name, ...rest] = argv;
  const f = parseFlags(argv);
  if (!name || name.startsWith("-")) {
    if (f.help || !interactive(f)) { help(); return 0; }
    return menu();
  }
  if (name === "help") { help(); return 0; }
  if (name === "menu") return interactive(f) ? menu() : (help(), 0);
  if (name === "version" || name === "--version" || name === "-v") { console.log(VERSION); return 0; }
  const cmd = commands[name];
  if (!cmd || (IS_COMPILED && cmd.devOnly)) {
    console.error(`${pc.red("comando desconhecido:")} ${name}`);
    help();
    return 2;
  }
  if (f.help && rest.length <= 1) {
    console.log(`\n  ${pc.cyan(cmd.name)} — ${cmd.summary}\n  ${pc.dim("uso:")} teia ${cmd.name} ${cmd.usage ?? ""}\n`);
    return 0;
  }
  return cmd.run(rest);
}

if (import.meta.main) {
  cli(Bun.argv.slice(2)).then((code) => process.exit(code), (e) => { console.error(pc.red(String(e?.stack ?? e))); process.exit(1); });
}
