import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync }
  from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { describe, it } from "vitest";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(SCRIPT_DIR);
const ROOT_LINE =
  "const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));";
const CSS_PATH = 'join(ROOT, "node_modules/osmium-ui/osmium.css")';

/** Run a verify script with its browser boundary replaced by a stub.
 * The output lives beside the scripts so its external esbuild import
 * resolves exactly as it does for the real script. */
async function runScript(name, source, stubs, env = {}) {
  const result = await build({
    stdin: { contents: source, resolveDir: SCRIPT_DIR,
             sourcefile: name, loader: "js" },
    bundle: true, write: false, platform: "node", format: "esm",
    external: ["esbuild"],
    plugins: [{
      name: "verify-script-stubs",
      setup(build) {
        for (const [filter, namespace, contents] of stubs) {
          build.onResolve({ filter }, () => ({ path: namespace,
                                               namespace }));
          build.onLoad({ filter: /.*/, namespace }, () =>
            ({ contents, loader: "js" }));
        }
      },
    }],
  });
  const dir = mkdtempSync(join(SCRIPT_DIR, ".verify-scripts-test-"));
  try {
    const output = join(dir, "run.mjs");
    writeFileSync(output, result.outputFiles[0].text);
    try {
      const stdout = execFileSync(process.execPath, [output], {
        encoding: "utf8", env: { ...process.env, ...env },
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { status: 0, output: stdout };
    } catch (error) {
      return { status: error.status ?? 1,
               output: `${error.stdout ?? ""}${error.stderr ?? ""}${
                 error.message}` };
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function sourceFor(name) {
  let source = readFileSync(join(SCRIPT_DIR, name), "utf8");
  assert.ok(source.includes(ROOT_LINE), `${name}: ROOT line changed`);
  source = source.replace(ROOT_LINE, `const ROOT = ${JSON.stringify(ROOT)};`);
  return source;
}

const browserStub = `
import { rmSync } from "node:fs";
export const BROWSER_TIMEOUT_MS = 30_000;
export function findBrowser() { return "unused"; }
export function startBrowser() { throw new Error("BROWSER_STARTED"); }
export function removeTemp(dir) {
  rmSync(dir, { recursive: true, force: true });
}
`;

describe("verify script startup and cleanup", () => {
  for (const name of ["verify-pr-integration.mjs",
                      "verify-mac-scenery.mjs"]) {
    it(`${name} reports a missing stylesheet before browser startup`, async () => {
      let source = sourceFor(name);
      assert.ok(source.includes(CSS_PATH), `${name}: stylesheet path changed`);
      source = source.replaceAll(CSS_PATH,
                                 'join(ROOT, "missing-osmium.css")');
      const result = await runScript(name, source, [[
        /^\.\/lib\/browser\.mjs$/, "browser-stub", browserStub,
      ]]);
      assert.notEqual(result.status, 0, result.output);
      assert.match(result.output, /ENOENT/, result.output);
      assert.match(result.output, /missing-osmium\.css/, result.output);
      assert.doesNotMatch(result.output, /BROWSER_STARTED/, result.output);
    });
  }

  it("verify-caustics.mjs uses the shared temp cleanup", async () => {
    const markerDir = mkdtempSync(join(tmpdir(), "finsical-caustics-test-"));
    const marker = join(markerDir, "removeTemp-called");
    try {
      const childProcessStub = `
export function execFileSync() {
  return '<pre id="results">{"passed":["synthetic canvas check"],' +
    '"failures":[]}</pre>';
}
`;
      const cleanupStub = `
import { rmSync, writeFileSync } from "node:fs";
export function findBrowser() { return "unused"; }
export function removeTemp(dir) {
  if (process.env.VERIFY_CAUSTICS_MARKER)
    writeFileSync(process.env.VERIFY_CAUSTICS_MARKER, "called");
  rmSync(dir, { recursive: true, force: true });
}
`;
      const result = await runScript("verify-caustics.mjs", sourceFor(
        "verify-caustics.mjs"), [
        [/^node:child_process$/, "child-process-stub", childProcessStub],
        [/^\.\/lib\/browser\.mjs$/, "browser-stub", cleanupStub],
      ], { VERIFY_CAUSTICS_MARKER: marker });
      assert.equal(result.status, 0, result.output);
      assert.ok(existsSync(marker),
                "the script bypassed removeTemp during cleanup");
    } finally {
      rmSync(markerDir, { recursive: true, force: true });
    }
  });
});
