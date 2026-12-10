import { expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setOwner } from "../scripts/set-owner";

const root = resolve(import.meta.dir, "..");
const PH = "__OWN" + "ER__";

test("set-owner fills the owner everywhere on a temp copy (and keeps the publish lock)", () => {
  const tmp = mkdtempSync(join(tmpdir(), "teia-owner-"));
  for (const f of ["install.sh", "install.ps1", "packaging", "LICENSE", "package.json", "CHANGELOG.md", ".github", ".publish-lock", "PUBLISHING.md"]) {
    cpSync(join(root, f), join(tmp, f), { recursive: true });
  }
  const r = setOwner(tmp, "example-org", "example-org");
  expect(r.changed).toEqual(expect.arrayContaining(["install.sh", "install.ps1", "packaging/homebrew/teiachat.rb", "packaging/scoop/teiachat.json", "LICENSE", "package.json", "CHANGELOG.md"]));

  for (const f of ["install.sh", "install.ps1", "packaging/homebrew/teiachat.rb", "packaging/scoop/teiachat.json", ".github/workflows/release.yml"]) {
    expect(readFileSync(join(tmp, f), "utf8")).not.toContain(PH);
  }
  expect(readFileSync(join(tmp, "install.sh"), "utf8")).toContain('REPO="example-org/teiachat"');
  // the "not configured yet" guards still look for the placeholder, not the new owner
  expect(readFileSync(join(tmp, "install.sh"), "utf8")).toContain('"__OWN""ER__"');
  expect(readFileSync(join(tmp, "LICENSE"), "utf8")).toMatch(/^Copyright \(c\) 2026 example-org$/m);
  const pkg = JSON.parse(readFileSync(join(tmp, "package.json"), "utf8"));
  expect(pkg.repository.url).toBe("git+https://github.com/example-org/teiachat.git");
  expect(pkg.author).toBe("example-org");
  expect(readFileSync(join(tmp, "CHANGELOG.md"), "utf8")).toMatch(/^\[0\.3\.0\]: https:\/\/github\.com\/example-org\/teiachat\/releases\/tag\/v0\.3\.0$/m);
  expect(existsSync(join(tmp, ".publish-lock"))).toBe(true);
});

test("set-owner rejects invalid GitHub names", () => {
  const tmp = mkdtempSync(join(tmpdir(), "teia-owner-"));
  writeFileSync(join(tmp, "x.md"), PH);
  expect(() => setOwner(tmp, "bad/name")).toThrow();
});
