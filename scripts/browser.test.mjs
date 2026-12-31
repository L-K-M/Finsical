import { afterEach, describe, expect, it } from "vitest";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startBrowser } from "./lib/browser.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const directories = [];

afterEach(() => {
  for (const dir of directories.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

async function waitForPid(profile) {
  const file = join(profile, "pid");
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const pid = Number(readFileSync(file, "utf8"));
      if (Number.isInteger(pid) && pid > 0) return pid;
    } catch { /* The fake browser is still starting. */ }
    await sleep(10);
  }
  throw new Error("The fake browser did not write its PID");
}

async function waitForDeath(pid) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try { process.kill(pid, 0); }
    catch (error) {
      if (error.code === "ESRCH") return;
    }
    await sleep(10);
  }
  throw new Error(`The fake browser ${pid} did not exit`);
}

describe("browser shutdown", () => {
  it("returns after Chrome was already killed by a signal", async () => {
    const dir = mkdtempSync(join(tmpdir(), "finsical-browser-"));
    directories.push(dir);
    const profile = join(dir, "profile");
    const fake = join(dir, "fake-browser.mjs");
    writeFileSync(fake, `#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
const prefix = "--user-data-dir=";
const profile = process.argv.find(arg => arg.startsWith(prefix)).slice(prefix.length);
mkdirSync(profile, { recursive: true });
writeFileSync(profile + "/pid", String(process.pid));
console.error("DevTools listening on ws://127.0.0.1:1/devtools/browser/fake");
setInterval(() => {}, 1000);
`);
    chmodSync(fake, 0o755);

    const browser = startBrowser(fake, profile);
    let pid;
    try {
      pid = await waitForPid(profile);
      process.kill(pid, "SIGKILL");
      await waitForDeath(pid);
      // Let Node deliver the child's exit event before close() starts.
      await sleep(50);

      // The old implementation leaves its five-second kill timer behind.
      // Stub only that timer so a failing regression cannot hold the suite.
      const originalSetTimeout = globalThis.setTimeout;
      let closing;
      globalThis.setTimeout = () => ({});
      try { closing = browser.close(); }
      finally { globalThis.setTimeout = originalSetTimeout; }

      const outcome = await Promise.race([
        closing.then(() => "closed"),
        sleep(250).then(() => "timeout"),
      ]);
      expect(outcome).toBe("closed");
    } finally {
      if (pid) {
        try { process.kill(pid, "SIGKILL"); } catch { /* Already gone. */ }
      }
    }
  }, 5000);
});
