// Zen desk fill (F4) end to end: entering zen hides the case, fills
// the room with the tank at a whole-number device scale, rests the
// pointer after a moment, and leaves cleanly via Escape and double
// click. Real browser, real layout; screenshots to SHOTS_DIR.
// Set FINSICAL_CHROMIUM to a Chrome/Chromium binary, SHOTS_DIR to
// save pictures. Run through the test-queue like the other verify:*.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { BROWSER_TIMEOUT_MS, findBrowser, removeTemp, startBrowser }
  from "./lib/browser.mjs";

// Mirror of web/zenfill.ts zenFillScale (node cannot import the
// bundler-style .js specifier of a .ts module); web/zenfill.test.ts
// pins the real one. Keep the two in sync.
function zenFillScale(w, h, dpr, tankW = 320, tankH = 200) {
  if (!(w > 0 && h > 0 && dpr > 0)) return 0;
  const fit = Math.min(w / tankW, h / tankH);
  const dev = Math.floor(fit * dpr);
  return dev >= 1 ? dev / dpr : fit;
}

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const WEB = join(ROOT, "web");
const SHOTS = process.env.SHOTS_DIR ?? "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const browser = findBrowser();
assert.equal(typeof WebSocket, "function",
             "verify:zen-desk needs Node.js 22+");

const probe = `
window.__probe = { setZen, setCrt, sim, TANK,
  get zen() { return zen; },
  get crtOn() { return crtOn; } };`;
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
const osmiumCss = await readFile(join(ROOT, "node_modules/osmium-ui/osmium.css"));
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
  if (!file.startsWith(WEB + "/")) { response.writeHead(403); response.end(); return; }
  try {
    const data = file.endsWith("index.html") ? indexHtml : await readFile(file);
    response.setHeader("Content-Type",
      types[extname(file)] ?? "application/octet-stream");
    response.end(data);
  } catch { response.writeHead(404); response.end(); }
});

const temp = mkdtempSync(join(tmpdir(), "finsical-zen-desk-"));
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
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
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
      try { if (await evalJs(expression)) return; } catch {}
      if (Date.now() > deadline) throw new Error("timeout: " + expression);
      await sleep(25);
    }
  };
  const size = (w, h, dpr) => call("Emulation.setDeviceMetricsOverride", {
    width: w, height: h, deviceScaleFactor: dpr, mobile: false,
  }, sessionId);
  const shot = async (name) => {
    if (!SHOTS) return;
    await sleep(250);
    const { data } = await call("Page.captureScreenshot",
      { format: "png" }, sessionId);
    writeFileSync(join(SHOTS, name), Buffer.from(data, "base64"));
    console.log("  shot " + name);
  };
  /** The glass box and case visibility, in CSS px. */
  const geo = () => evalJs(`(() => {
    const scr = document.getElementById('screen').getBoundingClientRect();
    const cv = document.getElementById('tank').getBoundingClientRect();
    const crt = document.getElementById('crt').getBoundingClientRect();
    const shellBack = document.getElementById('shell-back');
    const back = document.getElementById('screenback');
    return { screen: [scr.left, scr.top, scr.width, scr.height].map(Math.round),
      canvas: [cv.left, cv.top, cv.width, cv.height].map(Math.round),
      crt: [crt.left, crt.top, crt.width, crt.height].map(Math.round),
      shellDisplay: getComputedStyle(document.getElementById('shell')).display,
      shellBackDisplay: shellBack ? getComputedStyle(shellBack).display : "none",
      backDisplay: back ? getComputedStyle(back).display : "none",
      zen: document.body.classList.contains('zen'),
      idle: document.body.classList.contains('zen-idle'),
      cursor: getComputedStyle(document.getElementById('tank')).cursor,
      dpr: window.devicePixelRatio };
  })()`);
  const key = async (k, code, vk) => {
    for (const type of ["rawKeyDown", "keyUp"])
      await call("Input.dispatchKeyEvent", {
        type, key: k, code, windowsVirtualKeyCode: vk,
      }, sessionId);
    await sleep(120);
  };

  await size(1000, 760, 1);
  await call("Page.navigate", { url }, sessionId);
  await waitFor("!!(window.__probe && window.__probe.sim.fish.length > 0)");
  await sleep(600);

  await test("normal layout shows the case", async () => {
    const g = await geo();
    assert.equal(g.shellDisplay !== "none", true, "case hidden before zen");
    assert.equal(g.shellBackDisplay !== "none", true, "rear case hidden before zen");
    assert.equal(g.zen, false);
  });

  await test("zen hides the case and fills 1000x760 at 3x", async () => {
    await evalJs("window.__probe.setZen(true)");
    await sleep(300);
    const g = await geo();
    assert.equal(g.zen, true);
    assert.equal(g.shellDisplay, "none", "case still visible in zen");
    assert.equal(g.shellBackDisplay, "none", "rear case still visible in zen");
    assert.equal(g.backDisplay, "none", "backplate still visible in zen");
    const s = zenFillScale(1000, 760, 1);
    assert.equal(s, 3, "scale math changed");
    const [x, y, w, h] = g.screen;
    assert.equal(w, 320 * s, `glass width ${w} != ${320 * s}`);
    assert.equal(h, 200 * s, `glass height ${h} != ${200 * s}`);
    assert.equal(x, Math.round((1000 - 320 * s) / 2), "not centered horizontally");
    assert.equal(y, Math.round((760 - 200 * s) / 2), "not centered vertically");
    // The canvas fills the glass exactly. The CRT canvas is
    // display:none while the tube is off (app.css: canvas#crt),
    // so it measures zero here; the tube test below asserts its span.
    assert.deepEqual(g.canvas, g.screen, "canvas does not fill the glass");
    assert.deepEqual(g.crt, [0, 0, 0, 0],
      "CRT canvas visible while the tube is off");
    console.log(`  [1000x760] glass ${w}x${h} at ${x},${y} (scale ${s})`);
    await shot("f4-zen-fill-1000x760.png");
  });

  await test("the tube still runs over the filled glass", async () => {
    await evalJs("window.__probe.setCrt(true)");
    await sleep(900); // warm-up
    const g = await geo();
    assert.equal(await evalJs("window.__probe.crtOn"), true);
    assert.deepEqual(g.crt, g.screen, "CRT canvas left the glass");
    await shot("f4-zen-fill-crt-1000x760.png");
    await evalJs("window.__probe.setCrt(false)");
    await sleep(400); // collapse
  });

  await test("the pointer rests after a moment and wakes on move", async () => {
    // Wake the pointer first: the tests above took long enough that
    // the idle timer started on entering zen may already have fired.
    await call("Input.dispatchMouseEvent", {
      type: "mouseMoved", x: 500, y: 400, button: "none", buttons: 0,
    }, sessionId);
    await sleep(150);
    let g = await geo();
    assert.equal(g.idle, false, "idle too early");
    await sleep(2700); // ZEN_IDLE_MS is 2500
    g = await geo();
    assert.equal(g.idle, true, "cursor did not rest after the idle delay");
    assert.equal(g.cursor, "none", `cursor is ${g.cursor}, not none`);
    await call("Input.dispatchMouseEvent", {
      type: "mouseMoved", x: 500, y: 400, button: "none", buttons: 0,
    }, sessionId);
    await sleep(150);
    g = await geo();
    assert.equal(g.idle, false, "cursor did not wake on move");
    assert.notEqual(g.cursor, "none", "cursor still hidden after move");
  });

  await test("1920x1080 fills at 5x", async () => {
    await size(1920, 1080, 1);
    await sleep(400);
    const g = await geo();
    const s = zenFillScale(1920, 1080, 1);
    assert.equal(s, 5);
    assert.deepEqual(g.screen,
      [Math.round((1920 - 320 * s) / 2), Math.round((1080 - 200 * s) / 2),
       320 * s, 200 * s]);
    console.log(`  [1920x1080] glass ${g.screen[2]}x${g.screen[3]}`);
    await shot("f4-zen-fill-1920x1080.png");
  });

  await test("a 390x844 phone at dpr 2 fills at 1 CSS px per tank px", async () => {
    await size(390, 844, 2);
    await sleep(400);
    const g = await geo();
    assert.equal(g.dpr, 2);
    const s = zenFillScale(390, 844, 2);
    assert.equal(s, 1);
    assert.deepEqual(g.screen,
      [Math.round((390 - 320) / 2), Math.round((844 - 200) / 2), 320, 200]);
    await shot("f4-zen-fill-390x844.png");
  });

  await test("Escape leaves zen and restores the case", async () => {
    await size(1000, 760, 1);
    await sleep(300);
    await key("Escape", "Escape", 27);
    const g = await geo();
    assert.equal(g.zen, false, "Escape did not leave zen");
    assert.equal(g.shellDisplay !== "none", true, "case did not come back");
    assert.equal(g.idle, false, "idle class survived the exit");
    await shot("f4-zen-exit-1000x760.png");
  });

  await test("a double click leaves zen too", async () => {
    await evalJs("window.__probe.setZen(true)");
    await sleep(250);
    assert.equal((await geo()).zen, true);
    await call("Input.dispatchMouseEvent", {
      type: "mousePressed", x: 500, y: 400, button: "left",
      buttons: 1, clickCount: 2,
    }, sessionId);
    await call("Input.dispatchMouseEvent", {
      type: "mouseReleased", x: 500, y: 400, button: "left",
      buttons: 0, clickCount: 2,
    }, sessionId);
    await sleep(200);
    assert.equal((await geo()).zen, false, "double click did not leave zen");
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
