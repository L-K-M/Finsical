import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const readme = read("README.md");
const release = read(".github/workflows/release.yml");
const deb = read("linux/build-deb.sh");

describe("README owner instructions", () => {
  it("uses the macOS archive name produced by the release workflow", () => {
    const match = release.match(
      /release\/Finsical-\$VERSION-([^"\n]+\.zip)/);
    expect(match).not.toBeNull();
    expect(readme).toContain(`Finsical-<version>-${match[1]}`);
  });

  it("names the Debian package's installed launcher directory", () => {
    const match = deb.match(/readonly BIN_DIR=([^\n]+)/);
    expect(match).not.toBeNull();
    expect(readme).toContain(`/${match[1]}/finsical`);
  });
});
