// Entry point of the compiled `teiachat` binary.
//   teiachat               → `start` (live dashboard) when available, else the classic server
//   teiachat <command>     → any CLI command that isn't dev-only (check, doctor, db, …)
//   teiachat --port 8080   → old server flags keep working
import { cli, help } from "./cli/index";
import { commands } from "./cli/commands/index";
import { main as serverMain } from "./server";
import { VERSION } from "./version";
import { pc } from "./cli/ui";

const argv = Bun.argv.slice(2);
const first = argv[0];

async function run(): Promise<number> {
  if (first === "--version" || first === "-v" || first === "version") {
    console.log(VERSION);
    return 0;
  }
  if (first && !first.startsWith("-")) return cli(argv);
  if (argv.includes("--help") || argv.includes("-h")) {
    help();
    console.log(`  ${pc.dim("sem comando: sobe o servidor  ·  --port <n>  --host all|tailnet|local|<ip>  --https auto|on|off  --db <arquivo>")}\n`);
    return 0;
  }
  if (commands.start) return commands.start.run(argv);
  await serverMain(); // classic server: keeps running until Ctrl+C
  return -1;
}

run().then(
  (code) => { if (code >= 0) process.exit(code); },
  (e) => { console.error(pc.red(String(e?.stack ?? e))); process.exit(1); },
);
