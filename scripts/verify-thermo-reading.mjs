// The thermometer strip's reading without a mouse end to end
// (web/thermoread.ts + the wiring in main.ts): bare T speaks the
// reading through the one live region and shows it in the one tooltip,
// a touch long press on the strip does the same, a short tap still
// knocks, a drifted press does nothing, a quick pair of commands loses
// no message, and the strip switched off says where its switch is.
// Set FINSICAL_CHROMIUM to a Chrome/Chromium binary, as for
// verify-caustics. FINSICAL_ROOT points at another checkout's root for
// before/after runs; SHOTS saves screenshots with the TAG prefix.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { constants as HTTP } from "node:http2";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { BROWSER_TIMEOUT_MS, findBrowser, removeTemp, startBrowser }
  from "./lib/browser.mjs";

const ROOT = process.env.FINSICAL_ROOT ??
  dirname(dirname(fileURLToPath(import.meta.url)));
const WEB = join(ROOT, "web");
const SHOTS = process.env.SHOTS ?? "";
const TAG = process.env.TAG ?? "thermo-reading";
const browser = findBrowser();

const probe = `
let __tapCount = 0;
const __origTap = sim.tap.bind(sim);
sim.tap = (...a) => { __tapCount++; return __origTap(...a); };
window.__probe = { sim, applyEffects, tankToClient, pictureRect,
  THERMO_X, THERMO_Y, THERMO_W, THERMO_H,
  get paused() { return paused; },
  get tapCount() { return __tapCount; } };`;
const contents = await readFile(join(WEB, "main.ts"), "utf8");
const bundle = buildSync({
  stdin: { contents: contents + probe, resolveDir: WEB,
           sourcefile: "main.ts", loader: "ts" },
  bundle: true, format: "iife", write: false,
}).outputFiles[0].text;

// A quiet starting tank: no boot parade, no welcome, no CRT, lit all
// day, effects at their defaults (the strip is on), no archive.org.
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
  ? Promise.reject(new Error("archive.org blocked in verify-thermo-reading"))
  : origFetch(url, ...a);
`;

const types = { ".html": "text/html", ".css": "text/css",
  ".js": "text/javascript", ".png": "image/png", ".svg": "image/svg+xml" };
const indexHtml = (await readFile(join(WEB, "index.html"), "utf8"))
  .replace('<script src="bundle.js">',
           '<script src="fixture.js"></script><script src="bundle.js">');
assert.notEqual(indexHtml.indexOf("fixture.js"), -1,
                "index.html no longer loads bundle.js directly");
const osmiumCss =
  await readFile(join(ROOT, "node_modules/osmium-ui/osmium.css"));
const appCss = await readFile(join(WEB, "app.css"), "utf8");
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
  if (pathname === "/app.css") {
    response.setHeader("Content-Type", "text/css");
    response.end(appCss); return;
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

const temp = mkdtempSync(join(tmpdir(), "finsical-thermoread-"));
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
  await call("Page.enable", {}, sessionId);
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
  const startLog = () => evalJs(`(() => {
    const el = document.getElementById("say");
    window.__sayLog = [];
    new MutationObserver(() => {
      window.__sayLog.push(el.textContent);
    }).observe(el, { childList: true, characterData: true, subtree: true });
    return !!el;
  })()`);
  const sayLog = () => evalJs("window.__sayLog ?? []");
  const tip = () => evalJs(`(() => {
    const t = document.getElementById("fishtip");
    return { shown: t.style.display !== "none", text: t.textContent };
  })()`);
  const shot = async (name) => {
    if (!SHOTS) return;
    const { data } = await call("Page.captureScreenshot", { format: "png" },
                                 sessionId);
    await writeFile(join(SHOTS, `${TAG}-${name}.png`),
                    Buffer.from(data, "base64"));
  };
  /** The strip's centre in client px. */
  const stripClient = () => evalJs(`(() => {
    const p = __probe;
    const c = p.tankToClient(p.THERMO_X + p.THERMO_W / 2,
                             p.THERMO_Y + p.THERMO_H / 2, p.pictureRect());
    return { x: c.x, y: c.y };
  })()`);
  const touch = (type, x, y) => call("Input.dispatchTouchEvent", {
    type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }],
  }, sessionId);

  await call("Page.navigate", { url }, sessionId);
  await waitFor("!!(window.__probe && document.querySelector('canvas#tank'))");
  await sleep(600);
  await startLog();

  await test("bare T speaks the reading with the ideal range in words",
    async () => {
      await key("t", "KeyT", 84);
      await sleep(250);
      const text = await sayText();
      console.log("  say: " + JSON.stringify(text));
      await shot("1000x760-key");
      assert.match(text ?? "", /Water \d+\.\d °C/);
      assert.match(text ?? "", /Ideal for your fish: \d+ to \d+ °C/);
      const t = await tip();
      assert.equal(t.shown, true, "no tip shown for a sighted user");
      assert.equal(t.text, text);
    });

  await test("an identical repeat re-announces", async () => {
    await key("t", "KeyT", 84);
    await sleep(250);
    const log = await sayLog();
    const readings = log.filter((m) => /Ideal for your fish/.test(m));
    console.log("  log: " + JSON.stringify(log));
    assert.ok(readings.length >= 2,
      "the repeat was not announced: " + JSON.stringify(log));
  });

  await test("a quick pair of commands loses no message", async () => {
    await evalJs("window.__sayLog = []");
    await key("l", "KeyL", 76); // lamp off
    await sleep(60); // a fast human pair: separate tasks, so the region
    await key("t", "KeyT", 84); // speaks both (same-task says coalesce)
    await sleep(300);
    const log = await sayLog();
    console.log("  log: " + JSON.stringify(log));
    assert.ok(log.some((m) => /Lamp off/.test(m)), "lamp message lost");
    assert.ok(log.some((m) => /Ideal for your fish/.test(m)),
      "reading lost behind the lamp message");
    await key("l", "KeyL", 76); // lamp back on
    await sleep(200);
  });

  await test("a long press on the strip reads it", async () => {
    await call("Emulation.setTouchEmulationEnabled",
      { enabled: true, maxTouchPoints: 5 }, sessionId);
    await evalJs("window.__sayLog = []");
    const c = await stripClient();
    await touch("touchStart", c.x, c.y);
    await sleep(700); // past THERMO_PRESS_MS
    await touch("touchEnd", c.x, c.y);
    await sleep(250);
    const log = await sayLog();
    console.log("  log: " + JSON.stringify(log));
    assert.ok(log.some((m) => /Ideal for your fish/.test(m)),
      "long press spoke nothing: " + JSON.stringify(log));
    const t = await tip();
    await shot("1000x760-longpress");
    assert.equal(t.shown, true);
  });

  await test("a short tap on the strip still knocks, and says nothing",
    async () => {
      await evalJs("window.__sayLog = []");
      const before = await evalJs("__probe.tapCount");
      const c = await stripClient();
      await touch("touchStart", c.x, c.y);
      await sleep(120); // well under THERMO_PRESS_MS
      await touch("touchEnd", c.x, c.y);
      await sleep(250);
      const after = await evalJs("__probe.tapCount");
      const log = await sayLog();
      console.log(`  taps ${before} -> ${after}, log ${JSON.stringify(log)}`);
      assert.ok(after > before, "the tap did not knock");
      assert.ok(!log.some((m) => /Ideal for your fish/.test(m)),
        "the tap spoke a reading");
    });

  await test("a press that drifts is a drag: no reading, no knock",
    async () => {
      await evalJs("window.__sayLog = []");
      const before = await evalJs("__probe.tapCount");
      const c = await stripClient();
      await touch("touchStart", c.x, c.y);
      await sleep(80);
      await touch("touchMove", c.x - 40, c.y + 30);
      await sleep(700);
      await touch("touchEnd", c.x - 40, c.y + 30);
      await sleep(250);
      const after = await evalJs("__probe.tapCount");
      const log = await sayLog();
      console.log(`  taps ${before} -> ${after}, log ${JSON.stringify(log)}`);
      assert.equal(after, before, "the drag knocked");
      assert.ok(!log.some((m) => /Ideal for your fish/.test(m)),
        "the drag spoke a reading");
    });

  await test("the reading works while the tank is paused", async () => {
    await call("Emulation.setTouchEmulationEnabled",
      { enabled: false }, sessionId);
    await key("p", "KeyP", 80);
    await sleep(200);
    try {
      assert.equal(await evalJs("__probe.paused"), true);
      await evalJs("window.__sayLog = []");
      await key("t", "KeyT", 84);
      await sleep(250);
      const log = await sayLog();
      console.log("  log: " + JSON.stringify(log));
      assert.ok(log.some((m) => /Ideal for your fish/.test(m)),
        "no reading while paused");
    } finally {
      await key("p", "KeyP", 80);
      await sleep(200);
    }
  });

  await test("the strip switched off says where its switch is",
    async () => {
      await evalJs("__probe.applyEffects({ thermometer: false })");
      await sleep(150);
      await evalJs("window.__sayLog = []");
      await key("t", "KeyT", 84);
      await sleep(250);
      const text = await sayText();
      console.log("  say: " + JSON.stringify(text));
      assert.match(text ?? "", /thermometer strip is off/i);
      assert.match(text ?? "", /Preferences/);
      await evalJs("__probe.applyEffects({ thermometer: true })");
      await sleep(150);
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
for (const f of failures) console.log("FAILED: " + f);
process.exit(failures.length ? 1 : 0);
