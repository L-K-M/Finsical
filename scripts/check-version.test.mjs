import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const checker = join(root, "scripts/check-version.mjs");
const fixtures = [];

function makeFixture(readmeVersion) {
  const dir = mkdtempSync(join(tmpdir(), "finsical-version-"));
  fixtures.push(dir);
  mkdirSync(join(dir, "scripts"));
  mkdirSync(join(dir, "macos"));
  cpSync(checker, join(dir, "scripts/check-version.mjs"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version: "0.10.0" }));
  writeFileSync(join(dir, "macos/Info.plist"), `
<key>CFBundleShortVersionString</key>
<string>0.10.0</string>
`);
  writeFileSync(join(dir, "README.md"),
    `Latest release: v<!-- version -->${readmeVersion}<!-- /version -->`);
  return dir;
}

function runChecker(dir) {
  return spawnSync(process.execPath, [join(dir, "scripts/check-version.mjs")],
    { encoding: "utf8" });
}

afterEach(() => {
  for (const dir of fixtures.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe("release version check", () => {
  it("accepts whitespace inside the README version markers", () => {
    const result = runChecker(makeFixture(" 0.10.0 "));
    expect(result.status, result.stderr).toBe(0);
  });

  it("still rejects a mismatched README version", () => {
    const result = runChecker(makeFixture("0.9.0"));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Versions must agree");
  });
});
