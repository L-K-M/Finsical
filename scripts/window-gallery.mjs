// Window gallery: opens every window and pane at one viewport size and
// writes a single contact-sheet PNG. Part of the owner's toolkit for
// spotting layout regressions across windows.
//
// Usage:
//   npm run build   # first, if dist/ is stale
//   node scripts/window-gallery.mjs 1000x760 [output-dir] [--large-text]
//
// Each size is a separate run so the test-queue can schedule them as
// independent jobs. Serves dist/ locally (no network). The tank page
// is instrumented only inside the test bundle, as in verify-arrange.mjs.
// All pages share one browser context so BroadcastChannel (the bus)
// bridges them, the way sibling WKWebViews share the Swift relay.
// Set FINSICAL_CHROMIUM to a Chrome/Chromium binary.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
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
const DIST = join(ROOT, "dist");
assert.ok(existsSync(join(DIST, "index.html")),
  "dist/ not built — run npm run build first");

// ---- argument parsing ----------------------------------------------------
const sizeArg = process.argv[2];
assert.ok(sizeArg,
  "usage: window-gallery.mjs <width>x<height> [output-dir] [--large-text]");
const [width, height] = sizeArg.split("x").map(Number);
assert.ok(width > 0 && height > 0, `bad size: ${sizeArg}`);
const largeText = process.argv.includes("--large-text");
const outDir = process.argv[3] && !process.argv[3].startsWith("--")
  ? resolve(process.argv[3])
  : join(ROOT, "gallery-out");
mkdirSync(outDir, { recursive: true });

const browser = findBrowser();
assert.equal(typeof WebSocket, "function",
             "window-gallery needs Node.js 22+");

// ---- probe: expose internals for driving the tank page -------------------
const probe = `
window.__probe = {
  sim, showAlert, openInfo, closeInfo, ripples,
  get infoCard() { return infoCard; },
  fishAtPoint, tankToClient, pictureRect,
};`;
const contents = await readFile(join(WEB, "main.ts"), "utf8");
const bundle = buildSync({
  stdin: { contents: contents + probe, resolveDir: WEB,
           sourcefile: "main.ts", loader: "ts" },
  bundle: true, format: "iife", write: false,
}).outputFiles[0].text;

// ---- fixture: an invented tank ------------------------------------------
// Fish carry only the fields restoredFish reads back; everything else
// is clamped or defaulted on load.
const fixture = `
if (!localStorage.getItem('__gallery')) {
  localStorage.setItem('__gallery', '1');
  localStorage.setItem('finsical:machine', 'plus');
  localStorage.setItem('finsical:welcomed', 'declined');
  localStorage.setItem('finsical:starterSounds', '1');
  localStorage.setItem('finsical:boot', 'off');
  localStorage.setItem('finsical:crt', '0');
  localStorage.setItem('finsical:lighting',
    JSON.stringify({ mode: 'always', on: 8, off: 22, lamp: true }));
  localStorage.setItem('finsical:tank', JSON.stringify({
    v: 2,
    fish: [
      { id: 1, species: 'guppy', name: 'Barttholomew the Third',
        x: 60, y: 60, facing: 1, hunger: 0.2, scale: 1 },
      { id: 2, species: 'tetra', name: 'Sir Swims-a-Lot',
        x: 140, y: 90, facing: -1, hunger: 0.9, scale: 0.8 },
      { id: 3, species: 'molly', name: 'Puddles',
        x: 220, y: 50, facing: 1, hunger: 0.1, scale: 1.2 },
      { id: 4, species: 'platy',
        name: 'The Incredible Shrinking Fish',
        x: 280, y: 120, facing: -1, hunger: 0.5, scale: 0.6 },
    ],
    water: { changes: 3, lastChange: Date.now() - 86400000 * 5,
             temperature: 24, medicine: 0,
             filterClean: Date.now() - 86400000 * 3 },
    decor: [], food: [],
  }));
}
`;

// Large-text mode: bump every font size, the way a low-vision user's
// browser minimum font size would.
const largeTextCss = largeText
  ? `* { font-size: 18px !important; }\n` : "";

// ---- static server (serves dist/, with the probe bundle for the tank) --
const types = { ".html": "text/html", ".css": "text/css",
  ".js": "text/javascript", ".png": "image/png", ".svg": "image/svg+xml" };

const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, "http://localhost").pathname;
  response.setHeader("Cache-Control", "no-store");
  if (pathname === "/bundle.js") {
    // The tank page gets the probe-instrumented bundle.
    response.setHeader("Content-Type", "text/javascript");
    response.end(bundle); return;
  }
  if (pathname === "/fixture.js") {
    response.setHeader("Content-Type", "text/javascript");
    response.end(fixture); return;
  }
  const file = resolve(DIST, "." + (pathname === "/" ? "/index.html" : pathname));
  if (!file.startsWith(DIST + "/")) {
    response.writeHead(HTTP.HTTP_STATUS_FORBIDDEN); response.end(); return;
  }
  try {
    let data = await readFile(file);
    if (file.endsWith(".html")) {
      let html = data.toString("utf8");
      // Inject fixture before every app bundle.
      for (const b of ["bundle.js", "overview.js", "addons.js",
                        "prefs.js", "stats.js"]) {
        html = html.replace(`<script src="${b}">`,
          `<script src="fixture.js"></script><script src="${b}">`);
      }
      if (largeText) {
        html = html.replace("</head>",
          `<style>${largeTextCss}</style></head>`);
      }
      data = html;
    }
    response.setHeader("Content-Type",
      types[extname(file)] ?? "application/octet-stream");
    response.end(data);
  } catch {
    response.writeHead(HTTP.HTTP_STATUS_NOT_FOUND); response.end();
  }
});

// ---- browser -------------------------------------------------------------
const temp = mkdtempSync(join(tmpdir(), "finsical-gallery-"));
let chrome;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shots = [];

try {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  chrome = startBrowser(browser, join(temp, "profile"));
  const call = await chrome.connect(() => {});

  // All pages share one browser context so BroadcastChannel (the bus)
  // bridges them, the way sibling WKWebViews share the Swift relay.
  const { browserContextId } = await call("Target.createBrowserContext");

  const openPage = async (path) => {
    const { targetId } = await call("Target.createTarget", {
      url: "about:blank", browserContextId,
    });
    const { sessionId } = await call("Target.attachToTarget",
      { targetId, flatten: true });
    await call("Runtime.enable", {}, sessionId);
    await call("Emulation.setDeviceMetricsOverride", {
      width, height, deviceScaleFactor: 1, mobile: false,
    }, sessionId);
    await call("Page.navigate", { url: base + path }, sessionId);
    return sessionId;
  };

  const evalJs = async (expression, sessionId) => {
    const { result, exceptionDetails } = await call("Runtime.evaluate", {
      expression, returnByValue: true, awaitPromise: true,
    }, sessionId);
    if (exceptionDetails)
      throw new Error(exceptionDetails.exception?.description ??
                      exceptionDetails.text);
    return result.value;
  };

  const waitFor = async (expression, sessionId) => {
    const deadline = Date.now() + BROWSER_TIMEOUT_MS;
    for (;;) {
      try { if (await evalJs(expression, sessionId)) return; }
      catch (e) {
        if (!/Cannot find|Execution context was destroyed/i
            .test(e.message)) throw e;
      }
      if (Date.now() > deadline)
        throw new Error("timeout: " + expression);
      await sleep(25);
    }
  };

  const shot = async (name, sessionId) => {
    const { data } = await call("Page.captureScreenshot",
      { format: "png" }, sessionId);
    shots.push({ name, data });
    console.log(`  ${name}`);
  };

  const closePage = (sessionId) =>
    call("Target.detachFromTarget", { sessionId });

  // ---- tank window (kept open as the bus state provider) ------------------
  console.log("Tank:");
  const tankSession = await openPage("/");
  await waitFor("!!window.__probe && document.readyState === 'complete'",
    tankSession);
  await sleep(400);
  await shot("01-tank", tankSession);

  // Get Info on the first fish.
  await evalJs(`(() => {
    const p = __probe, f = p.sim.fish[0];
    if (f) p.openInfo(f);
  })()`, tankSession);
  await sleep(150);
  await shot("02-tank-getinfo", tankSession);
  await evalJs("__probe.closeInfo()", tankSession);

  // Alert: one line.
  await evalJs(`__probe.showAlert({ icon: 'note',
    text: 'The water is fine.', buttons: [{ title: 'OK' }] })`, tankSession);
  await sleep(150);
  await shot("03-alert-one-line", tankSession);
  await evalJs(`document.querySelector('.alertbuttons button')?.click()`,
    tankSession);
  await sleep(100);

  // Alert: twelve lines.
  await evalJs(`__probe.showAlert({ icon: 'caution',
    text: 'Line one of a longer notice.\\nLine two.\\nLine three.\\nLine four.\\nLine five.\\nLine six.\\nLine seven.\\nLine eight.\\nLine nine.\\nLine ten.\\nLine eleven.\\nLine twelve.',
    buttons: [{ title: 'OK' }, { title: 'Cancel' }] })`, tankSession);
  await sleep(150);
  await shot("04-alert-twelve-lines", tankSession);
  await evalJs(`document.querySelector('.alertbuttons button')?.click()`,
    tankSession);
  await sleep(100);

  // Alert: a list.
  await evalJs(`__probe.showAlert({ icon: 'note',
    text: 'The following fish need attention:\\n• Barttholomew the Third — hungry\\n• Sir Swims-a-Lot — sick\\n• Puddles — hungry\\n• The Incredible Shrinking Fish — sick',
    buttons: [{ title: 'OK' }] })`, tankSession);
  await sleep(150);
  await shot("05-alert-list", tankSession);
  await evalJs(`document.querySelector('.alertbuttons button')?.click()`,
    tankSession);

  // ---- sub-windows (tank stays open as the bus state provider) -----------
  // Each client window posts {op:'hello'} and the tank answers with a
  // state push within ~750 ms. Wait for the window's own content to
  // appear rather than a fixed sleep.

  console.log("Overview:");
  {
    const s = await openPage("/overview.html");
    await waitFor("document.readyState === 'complete'", s);
    await sleep(1000); // state push arrives within ~750 ms of hello
    await shot("06-overview", s);
    await closePage(s);
  }

  console.log("Tank Stats:");
  {
    const s = await openPage("/stats.html");
    await waitFor("document.readyState === 'complete'", s);
    await sleep(800); // wait for state push
    await shot("07-stats-general", s);
    await evalJs("document.getElementById('stab-water').click()", s);
    await sleep(100);
    await shot("08-stats-water", s);
    await evalJs("document.getElementById('stab-keeping').click()", s);
    await sleep(100);
    await shot("09-stats-keeping", s);
    await closePage(s);
  }

  console.log("Preferences:");
  const panes = ["machine", "monitor", "picture", "effects", "lighting", "sound"];
  {
    const s = await openPage("/prefs.html");
    await waitFor("document.readyState === 'complete'", s);
    await sleep(800); // wait for state push
    for (let i = 0; i < panes.length; i++) {
      const pane = panes[i];
      await evalJs(`document.getElementById('tab-${pane}')?.click()`, s);
      await sleep(100);
      await shot(`10-prefs-${String(i + 1).padStart(2, "0")}-${pane}`, s);
    }
    await closePage(s);
  }

  console.log("Import Add-ons:");
  {
    const s = await openPage("/addons.html");
    await waitFor("document.readyState === 'complete'", s);
    await sleep(800); // wait for state push
    await shot("11-addons", s);
    await closePage(s);
  }

  // Done with the tank page.
  await closePage(tankSession);

  // ---- contact sheet ------------------------------------------------------------
  console.log("Composing contact sheet...");
  const cols = 4;
  const rows = Math.ceil(shots.length / cols);
  const cellW = Math.min(width, 480);
  const cellH = Math.min(height, 360);
  const labelH = 22;
  const pad = 4;
  const sheetHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 0; background: #999; font: 11px sans-serif; }
    .grid { display: grid; grid-template-columns: repeat(${cols}, ${cellW}px);
            gap: ${pad}px; padding: ${pad}px; }
    .cell { background: #fff; }
    .cell img { width: ${cellW}px; height: ${cellH}px; object-fit: contain;
                display: block; image-rendering: pixelated; }
    .label { padding: 2px 4px; font-weight: bold; height: ${labelH}px;
             box-sizing: border-box; overflow: hidden; white-space: nowrap; }
  </style></head><body><div class="grid">` +
    shots.map((s) =>
      `<div class="cell"><div class="label">${s.name}</div>` +
      `<img src="data:image/png;base64,${s.data}"></div>`).join("") +
    `</div></body></html>`;

  {
    // Serve the sheet from its own tiny server, then screenshot it.
    const sheetServer = createServer((req, res) => {
      res.setHeader("Content-Type", "text/html");
      res.end(sheetHtml);
    });
    await new Promise((r) => sheetServer.listen(0, "127.0.0.1", r));
    const sheetPort = sheetServer.address().port;

    const { targetId } = await call("Target.createTarget",
      { url: `http://127.0.0.1:${sheetPort}/` });
    const { sessionId: s } = await call("Target.attachToTarget",
      { targetId, flatten: true });
    await call("Runtime.enable", {}, s);
    const sheetW = cols * cellW + (cols + 1) * pad;
    const sheetH = rows * (cellH + labelH) + (rows + 1) * pad;
    await call("Emulation.setDeviceMetricsOverride", {
      width: sheetW, height: sheetH, deviceScaleFactor: 1, mobile: false,
    }, s);
    await sleep(500);
    const { data } = await call("Page.captureScreenshot", {
      format: "png", captureBeyondViewport: true,
    }, s);
    const out = join(outDir,
      `gallery-${width}x${height}${largeText ? "-large" : ""}.png`);
    writeFileSync(out, Buffer.from(data, "base64"));
    console.log(`Wrote ${out}`);
    sheetServer.close();
    await call("Target.detachFromTarget", { sessionId: s });
  }

  console.log(`Done: ${shots.length} shots at ${width}x${height}`);
} finally {
  await chrome?.close();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  removeTemp(temp);
}
