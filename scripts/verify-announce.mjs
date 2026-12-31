// Tank command announcements end to end (web/announce.ts): the polite
// live region speaks each command's outcome. Driven with real CDP key
// events on the tank page — every bare-key command is pressed and the
// region read back, a quick pair of commands must lose no message, an
// identical repeat must re-announce (the region clears between writes),
// and the page start must be silent (the launch restore is not a
// command). Set FINSICAL_CHROMIUM to a Chrome/Chromium binary, as for
// verify-caustics.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { constants as HTTP } from "node:http2";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { BROWSER_TIMEOUT_MS, findBrowser, removeTemp, startBrowser }
  from "./lib/browser.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const WEB = join(ROOT, "web");
const browser = findBrowser();

const probe = `
window.__probe = { sim };`;
const contents = await readFile(join(WEB, "main.ts"), "utf8");
const bundle = buildSync({
  stdin: { contents: contents + probe, resolveDir: WEB,
           sourcefile: "main.ts", loader: "ts" },
  bundle: true, format: "iife", write: false,
}).outputFiles[0].text;

const fixture = `
if (!localStorage.getItem('__fixture')) {
  localStorage.setItem('__fixture', '1');
  localStorage.setItem('finsical:machine', 'plus');
  localStorage.setItem('finsical:welcomed', 'declined');
  localStorage.setItem('finsical:starterSounds', '1');
  localStorage.setItem('finsical:boot', 'off');
  localStorage.setItem('finsical:crt', '0');
  localStorage.setItem('finsical:lighting',
    JSON.stringify({ mode: 'always', on: 8, off: 22, lamp: true }));
}
const origFetch = window.fetch.bind(window);
window.fetch = (url, ...a) => String(url).includes("archive.org")
  ? Promise.reject(new Error("archive.org blocked in drive-518"))
  : origFetch(url, ...a);
`;

const types = { ".html": "text/html", ".css": "text/css",
  ".js": "text/javascript", ".png": "image/png", ".svg": "image/svg+xml" };
const indexHtml = (await readFile(join(WEB, "index.html"), "utf8"))
  .replace('<script src="bundle.js">',
           '<script src="fixture.js"></script><script src="bundle.js">');
const osmiumCss =
  await readFile(join(ROOT, "node_modules/osmium-ui/osmium.css"));
const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, "http://localhost").pathname;
  response.setHeader("Cache-Control", "no-store");
  if (pathname === "/bundle.js") {
    response.setHeader("Content-Type", "text/javascript");
    response.end(bundle); return;
  }
  if (pathname === "/fixture.js") {
    response.setHeader("Content-Type", "text/javascript");
    response.end(fixture); return;
  }
  if (pathname === "/osmium.css") {
    response.setHeader("Content-Type", "text/css");
    response.end(osmiumCss); return;
  }
  const file = resolve(WEB, "." + (pathname === "/" ? "/index.html" : pathname));
  if (!file.startsWith(WEB + "/")) {
    response.writeHead(HTTP.HTTP_STATUS_FORBIDDEN); response.end(); return;
  }
  try {
    const data = file.endsWith("index.html")
      ? indexHtml : await readFile(file);
    response.setHeader("Content-Type",
      types[extname(file)] ?? "application/octet-stream");
    response.end(data);
  } catch { response.writeHead(HTTP.HTTP_STATUS_NOT_FOUND); response.end(); }
});

const temp = mkdtempSync(join(tmpdir(), "finsical-drive518-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [], failures = [], passed = [];
let chrome;
async function test(name, run) {
  try { await run(); passed.push(name); console.log("PASS: " + name); }
  catch (error) {
    failures.push(name + ": " + error.message);
    console.log("FAIL: " + failures.at(-1));
  }
}
try {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  chrome = startBrowser(browser, join(temp, "profile"));
  const call = await chrome.connect((message) => {
    if (message.method !== "Runtime.exceptionThrown") return;
    const d = message.params.exceptionDetails;
    errors.push(d.exception?.description ?? d.text);
  });
  const { targetId } = await call("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await call("Target.attachToTarget",
    { targetId, flatten: true });
  await call("Runtime.enable", {}, sessionId);
  await call("Emulation.setDeviceMetricsOverride", {
    width: 1000, height: 760, deviceScaleFactor: 1, mobile: false,
  }, sessionId);
  const evalJs = async (expression) => {
    const { result, exceptionDetails } = await call("Runtime.evaluate", {
      expression, returnByValue: true, awaitPromise: true,
    }, sessionId);
    if (exceptionDetails)
      throw new Error(exceptionDetails.exception?.description ??
                      exceptionDetails.text);
    return result.value;
  };
  const waitFor = async (expression) => {
    const deadline = Date.now() + BROWSER_TIMEOUT_MS;
    for (;;) {
      try { if (await evalJs(expression)) return; }
      catch (error) {
        if (!/Cannot find (?:default execution )?context|Execution context was destroyed/i
            .test(error.message)) throw error;
      }
      if (Date.now() > deadline)
        throw new Error("timed out waiting for: " + expression);
      await sleep(25);
    }
  };
  const key = async (k, code, vkey) => {
    for (const type of ["keyDown", "keyUp"])
      await call("Input.dispatchKeyEvent", {
        type, key: k, code, windowsVirtualKeyCode: vkey,
      }, sessionId);
  };
  const sayText = () => evalJs(
    "document.getElementById('say')?.textContent ?? null");
  /** Mutation log of the live region: [t, text] on every change. */
  const startLog = () => evalJs(`(() => {
    const el = document.getElementById("say");
    window.__sayLog = [];
    new MutationObserver(() => {
      window.__sayLog.push([Math.round(performance.now()),
                            el.textContent]);
    }).observe(el, { childList: true, characterData: true, subtree: true });
    return !!el;
  })()`);
  const sayLog = () => evalJs("window.__sayLog ?? []");

  // Navigate and sample the region during the whole launch.
  await call("Page.navigate", { url }, sessionId);
  const samples = [];
  for (const ms of [0, 60, 150, 400, 900, 1600]) {
    await sleep(ms === 0 ? 0 : ms - (samples.at(-1)?.ms ?? 0));
    samples.push({ ms, text: await sayText().catch(() => "<no region>") });
  }
  console.log("LAUNCH SAMPLES: " + JSON.stringify(samples));

  await waitFor("!!(window.__probe && document.querySelector('canvas#tank'))");
  await sleep(600);
  await startLog();

  await test("start of the page is silent", async () => {
    assert.ok(samples.every((s) => s.text === "" || s.text === null),
      "live region spoke during launch: " + JSON.stringify(samples));
    assert.equal(await sayText(), "", "region not empty after launch");
  });

  const drive = async (k, code, vkey, expect, waitMs = 200) => {
    await key(k, code, vkey);
    await sleep(waitMs);
    const text = await sayText();
    console.log(`  key ${k} -> region "${text}" (expected "${expect}")`);
    assert.equal(text, expect, `key ${k}`);
  };

  await test("F feeds and says so", async () => {
    await drive("f", "KeyF", 70, "Food dropped.");
  });
  await test("L toggles the lamp and says so", async () => {
    await drive("l", "KeyL", 76, "Lamp off.");
    await drive("l", "KeyL", 76, "Lamp on.");
  });
  await test("M mutes and says so", async () => {
    await drive("m", "KeyM", 77, "Sound muted.");
    await drive("m", "KeyM", 77, "Sound on.");
  });
  await test("P pauses and says so", async () => {
    await drive("p", "KeyP", 80, "Tank paused.");
    await drive("p", "KeyP", 80, "Tank running.");
  });
  await test("N toggles name tags and says so", async () => {
    await drive("n", "KeyN", 78, "Name tags on.");
    await drive("n", "KeyN", 78, "Name tags off.");
  });
  await test("J toggles the laser and says so", async () => {
    await drive("j", "KeyJ", 74, "Laser pointer on.");
    await drive("j", "KeyJ", 74, "Laser pointer off.");
  });
  await test("Z enters zen and Escape leaves, both announced", async () => {
    await drive("z", "KeyZ", 90, "Zen mode on. Press Z or Escape to leave.");
    await key("Escape", "Escape", 27);
    await sleep(200);
    const text = await sayText();
    console.log(`  Escape -> region "${text}"`);
    assert.equal(text, "Zen mode off.");
  });
  await test("two quick commands lose no message", async () => {
    await evalJs("window.__sayLog = []");
    // Lamp off then mute, 40ms apart — faster than a screen reader
    // would keep up with, but two real key events.
    await key("l", "KeyL", 76);
    await sleep(40);
    await key("m", "KeyM", 77);
    await sleep(250);
    const log = await sayLog();
    console.log("  quick-pair log: " + JSON.stringify(log));
    const texts = log.map((e) => e[1]).filter((t) => t !== "");
    assert.ok(texts.includes("Lamp off."),
      "the first of two quick commands was never written: " +
      JSON.stringify(log));
    assert.ok(texts.includes("Sound muted."),
      "the second of two quick commands was never written: " +
      JSON.stringify(log));
    // Restore state for later tests.
    await key("l", "KeyL", 76); await sleep(120);
    await key("m", "KeyM", 77); await sleep(120);
  });
  await test("an identical repeat re-announces (clear between writes)", async () => {
    // Pause, then F twice: both says read "The tank is paused." — the
    // region must clear between the writes or the repeat stays silent.
    await key("p", "KeyP", 80);
    await sleep(200);
    await evalJs("window.__sayLog = []");
    await key("f", "KeyF", 70);
    await sleep(150);
    await key("f", "KeyF", 70);
    await sleep(250);
    const log = await sayLog();
    console.log("  identical-repeat log: " + JSON.stringify(log));
    const writes = log.filter((e) => e[1] === "The tank is paused.");
    const clears = log.filter((e) => e[1] === "");
    assert.ok(writes.length >= 2,
      "the identical repeat was not re-written: " + JSON.stringify(log));
    assert.ok(clears.length >= 1,
      "the region never cleared between the identical writes: " +
      JSON.stringify(log));
    await key("p", "KeyP", 80);
    await sleep(150);
  });
  await test("C says the CRT answer either way", async () => {
    await key("c", "KeyC", 67);
    await sleep(250);
    const text = await sayText();
    console.log(`  C -> region "${text}"`);
    assert.ok(text === "CRT effect on." || text === "CRT effect off." ||
      text === "The CRT effect is not available in this browser.",
      "unexpected CRT announcement: " + JSON.stringify(text));
  });
  await test("no page errors", async () => {
    assert.deepEqual(errors, []);
  });
} finally {
  await chrome?.close();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  removeTemp(temp);
}
console.log(`\n${passed.length} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log("FAILED: " + f);
  process.exitCode = 1;
}
