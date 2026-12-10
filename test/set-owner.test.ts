import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setOwner } from "../scripts/set-owner";

const PH = "__OWN" + "ER__";

/** Minimal pre-decision fixture (the real repo already has its owner filled in). */
function fixture() {
  const tmp = mkdtempSync(join(tmpdir(), "teia-owner-"));
  const w = (f: string, s: string) => { mkdirSync(join(tmp, f, ".."), { recursive: true }); writeFileSync(join(tmp, f), s); };
  w("install.sh", `REPO="${PH}/teiachat"\ncase "$REPO" in "__OWN""ER__"/*) exit 1 ;; esac\n`);
  w("install.ps1", `$Repo = "${PH}/teiachat"\n`);
  w("packaging/homebrew/teiachat.rb", `homepage "https://github.com/${PH}/teiachat"\n`);
  w("packaging/scoop/teiachat.json", `{ "homepage": "https://github.com/${PH}/teiachat" }\n`);
  w(".github/workflows/release.yml", `repo: ${PH}/homebrew-tap\n`);
  w("LICENSE", `MIT License\n\nCopyright (c) 2026 [OWNER TO BE DECIDED: personal or organization — see PUBLISHING.md]\n`);
  w("package.json", JSON.stringify({ name: "teiachat", version: "0.4.0", private: true }, null, 2));
  w("CHANGELOG.md", `## [0.4.0]\n## [0.3.0]\n\n[Unreleased]: #\n[0.4.0]: #\n[0.3.0]: #\n`);
  w(".publish-lock", "locked\n");
  return tmp;
}

test("set-owner fills the owner everywhere (and keeps the publish lock)", () => {
  const tmp = fixture();
  const r = setOwner(tmp, "example-org", "example-org");
  expect(r.changed).toEqual(expect.arrayContaining(["install.sh", "install.ps1", "packaging/homebrew/teiachat.rb", "packaging/scoop/teiachat.json", "LICENSE", "package.json", "CHANGELOG.md", ".github/workflows/release.yml"]));
  for (const f of ["install.ps1", "packaging/homebrew/teiachat.rb", "packaging/scoop/teiachat.json", ".github/workflows/release.yml"]) {
    expect(readFileSync(join(tmp, f), "utf8")).not.toContain(PH);
  }
  const sh = readFileSync(join(tmp, "install.sh"), "utf8");
  expect(sh).toContain('REPO="example-org/teiachat"');
  expect(sh).toContain('"__OWN""ER__"'); // the "not configured" guard keeps matching only the placeholder
  expect(readFileSync(join(tmp, "LICENSE"), "utf8")).toMatch(/^Copyright \(c\) 2026 example-org$/m);
  const pkg = JSON.parse(readFileSync(join(tmp, "package.json"), "utf8"));
  expect(pkg.repository.url).toBe("git+https://github.com/example-org/teiachat.git");
  expect(pkg.author).toBe("example-org");
  const cl = readFileSync(join(tmp, "CHANGELOG.md"), "utf8");
  expect(cl).toMatch(/^\[Unreleased\]: https:\/\/github\.com\/example-org\/teiachat\/compare\/v0\.4\.0\.\.\.HEAD$/m);
  expect(cl).toMatch(/^\[0\.3\.0\]: https:\/\/github\.com\/example-org\/teiachat\/releases\/tag\/v0\.3\.0$/m);
  expect(existsSync(join(tmp, ".publish-lock"))).toBe(true);
});

test("set-owner rejects invalid GitHub names", () => {
  const tmp = mkdtempSync(join(tmpdir(), "teia-owner-"));
  writeFileSync(join(tmp, "x.md"), PH);
  expect(() => setOwner(tmp, "bad/name")).toThrow();
});
