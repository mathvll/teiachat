#!/usr/bin/env bun
// Serves releases/v<version>/ (plus the installers) like GitHub would, to test install.sh / install.ps1 locally.
// Usage: bun scripts/serve-release.ts <version> [port]     then  TEIACHAT_BASE_URL=http://127.0.0.1:<port>
import { basename, join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const [version, port = "8099"] = Bun.argv.slice(2);
if (!version) {
  console.error("uso: bun scripts/serve-release.ts <versão> [porta]");
  process.exit(2);
}
const dir = join(root, "releases", `v${version.replace(/^v/, "")}`);
Bun.serve({
  port: Number(port),
  hostname: "127.0.0.1",
  async fetch(req) {
    const name = basename(new URL(req.url).pathname);
    const text = /^install\.(sh|ps1)$/.test(name);
    const file = Bun.file(text ? join(root, name) : join(dir, name));
    if (!name || !(await file.exists())) return new Response("not found", { status: 404 });
    return text ? new Response(await file.text(), { headers: { "content-type": "text/plain; charset=utf-8" } }) : new Response(file);
  },
});
console.log(`http://127.0.0.1:${port} → ${dir}`);
