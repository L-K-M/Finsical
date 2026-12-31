// Touch long-press Get Info end to end: a touch press held past
// LONG_PRESS_MS opens the Get Info card and the lift must not knock; a
// short tap knocks; a press that moves too far is cancelled. Uses CDP
// Input.dispatchTouchEvent so the browser generates real pointer
// events with pointerType: "touch".
// Set FINSICAL_CHROMIUM to a Chrome/Chromium binary, as for
// verify-arrange.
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
assert.equal(typeof WebSocket, "function",
             "verify:touch-gesture needs Node.js 22+");
const browser = findBrowser();

const probe = `
window.__probe = {
  sim, ripples, tankToClient, pictureRect, closeInfo,
  get touchGesture() { return touchGesture; },
  get infoCard() { return infoCard; },
};`;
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

const temp = mkdtempSync(join(tmpdir(), "finsical-touch-"));
const errors = [], failures = [], passed = [];
let chrome;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function test(name, run) {
  try { await run(); passed.push(name); console.log("PASS: " + name); }
  catch (error) {
    failures.push(name + ": " + error.message);
    console.log("FAIL: " + failures.at(-1));
  }
}
try {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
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
  await call("Page.navigate", { url }, sessionId);
  await waitFor("!!(window.__probe && document.querySelector('#shell image'))");

  // Freeze the placeholder fish so the press point stays on one.
  await evalJs(`(() => {
    for (const f of __probe.sim.fish) { f.cruise = 0; f.speed = 0; }
  })()`);
  await sleep(100);

  /** Client px of the first fish. */
  const fishClient = () => evalJs(`(() => {
    const p = __probe, f = p.sim.fish[0];
    return p.tankToClient(f.x, f.y, p.pictureRect());
  })()`);

  const touchStart = (x, y) =>
    call("Input.dispatchTouchEvent", {
      type: "touchStart", touchPoints: [{ x, y, id: 1 }],
    }, sessionId);
  const touchMove = (x, y) =>
    call("Input.dispatchTouchEvent", {
      type: "touchMove", touchPoints: [{ x, y, id: 1 }],
    }, sessionId);
  const touchEnd = () =>
    call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] },
         sessionId);

  // Ripples age out, so track the count and assert it does not grow.
  const rippleCount = () => evalJs("__probe.ripples.length");

  await test("a short touch tap knocks the glass", async () => {
    await evalJs("__probe.closeInfo()");
    const pt = await fishClient();
    const before = await rippleCount();
    await touchStart(pt.x, pt.y);
    await sleep(80); // well under LONG_PRESS_MS (500)
    await touchEnd();
    await sleep(150);
    const after = await rippleCount();
    assert.ok(after > before,
      `tap should knock: ripples ${before} -> ${after}`);
    assert.equal(await evalJs("!!__probe.infoCard"), false,
      "a short tap must not open Get Info");
  });

  await test("a long press opens Get Info and the lift does not knock", async () => {
    await evalJs("__probe.closeInfo()");
    await sleep(50);
    const pt = await fishClient();
    const before = await rippleCount();
    await touchStart(pt.x, pt.y);
    await sleep(700); // past LONG_PRESS_MS (500)
    const fired = await evalJs(
      "__probe.touchGesture ? __probe.touchGesture.longPressFired : null");
    assert.equal(fired, true,
      "long-press timer should have fired by 700ms");
    assert.equal(await evalJs("!!__probe.infoCard"), true,
      "long press should open Get Info");
    // No new ripple during the hold (old ones may have aged out).
    const midRipples = await rippleCount();
    assert.ok(midRipples <= before,
      `long press must not knock: ripples ${before} -> ${midRipples}`);
    // Lift the finger. This must NOT knock either.
    await touchEnd();
    await sleep(150);
    const after = await rippleCount();
    assert.ok(after <= midRipples,
      `lift after long press must not knock: ripples ${midRipples} -> ${after}`);
    await evalJs("__probe.closeInfo()");
  });

  await test("a press that moves too far is cancelled", async () => {
    await evalJs("__probe.closeInfo()");
    const pt = await fishClient();
    const before = await rippleCount();
    await touchStart(pt.x, pt.y);
    await sleep(50);
    await touchMove(pt.x + 50, pt.y + 50); // beyond MOVE_TOLERANCE_PX (10)
    await sleep(50);
    await touchEnd();
    await sleep(150);
    const after = await rippleCount();
    assert.ok(after <= before,
      `a drag must not knock: ripples ${before} -> ${after}`);
    assert.equal(await evalJs("!!__probe.infoCard"), false,
      "a drag must not open Get Info");
  });

  await test("a long press that moves too far before the timer is cancelled", async () => {
    await evalJs("__probe.closeInfo()");
    const pt = await fishClient();
    const before = await rippleCount();
    await touchStart(pt.x, pt.y);
    await sleep(50);
    await touchMove(pt.x + 50, pt.y); // beyond tolerance before 500ms
    await sleep(600); // past LONG_PRESS_MS
    assert.equal(await evalJs("!!__probe.infoCard"), false,
      "a cancelled press must not open Get Info even after 500ms");
    await touchEnd();
    await sleep(150);
    const after = await rippleCount();
    assert.ok(after <= before,
      `a cancelled press must not knock: ripples ${before} -> ${after}`);
  });

  await test("mouse pointerdown still acts immediately (no deferral)", async () => {
    await evalJs("__probe.closeInfo()");
    const pt = await fishClient();
    const before = await rippleCount();
    await call("Input.dispatchMouseEvent", {
      type: "mousePressed", x: pt.x, y: pt.y,
      button: "left", buttons: 1, clickCount: 1,
    }, sessionId);
    await sleep(80);
    const after = await rippleCount();
    assert.ok(after > before,
      `mouse press should knock immediately: ripples ${before} -> ${after}`);
    await call("Input.dispatchMouseEvent", {
      type: "mouseReleased", x: pt.x, y: pt.y,
      button: "left", buttons: 0, clickCount: 1,
    }, sessionId);
  });

  assert.deepEqual(errors, [], "page errors");
  assert.deepEqual(failures, [], failures.join("\n"));
  assert.equal(passed.length, 5, "Missing checks");
  console.log(`${passed.length} live touch-gesture scenarios passed`);
} finally {
  await chrome?.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  removeTemp(temp);
}
