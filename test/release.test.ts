import { expect, test } from "bun:test";
import { bumpVersion } from "../src/cli/commands/release";

test("bumpVersion: plain versions", () => {
  expect(bumpVersion("0.5.0", "patch")).toBe("0.5.1");
  expect(bumpVersion("0.5.0", "minor")).toBe("0.6.0");
  expect(bumpVersion("0.5.3", "major")).toBe("1.0.0");
});

test("bumpVersion: a pre-release finishes the version it points at", () => {
  expect(bumpVersion("0.6.0-dev", "minor")).toBe("0.6.0");
  expect(bumpVersion("0.6.0-dev", "patch")).toBe("0.6.0");
  expect(bumpVersion("0.6.0-dev", "major")).toBe("1.0.0");
  expect(bumpVersion("1.0.0-beta.2", "major")).toBe("1.0.0");
  expect(bumpVersion("0.6.1-dev", "minor")).toBe("0.7.0");
  expect(() => bumpVersion("seis", "patch")).toThrow();
});
