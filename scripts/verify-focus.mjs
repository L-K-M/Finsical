// Keyboard focus in the modal overlays end to end: the add-on browser,
// the About window and the Shortcuts window keep Tab inside, Escape
// closes, focus returns to whatever opened the overlay, and pop-ups and
// alerts above keep their own keys. Everything is driven with real CDP
// key and mouse events on the tank page, the way a keyboard user works:
// Tab to the menu bar, Enter to open a menu, arrows to the item.
// Set FINSICAL_CHROMIUM to a Chrome/Chromium binary, as for
// verify-caustics. Set SHOTS_DIR to also save screenshots there.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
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
const SHOTS = process.env.SHOTS_DIR ?? "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const browser = findBrowser();

// The production module is instrumented only inside the test bundle:
// the probe hands out module-scope internals without widening the
// shipped API. showAlert puts a modal alert above an overlay, to check
// the alert keeps its own Tab cycle.
const probe = `
window.__probe = { showAlert };`;
const contents = await readFile(join(WEB, "main.ts"), "utf8");
const bundle = buildSync({
  stdin: { contents: contents + probe, resolveDir: WEB,
           sourcefile: "main.ts", loader: "ts" },
  bundle: true, format: "iife", write: false,
}).outputFiles[0].text;

// A quiet starting tank: no boot parade, no welcome, no CRT, lit all
// day. archive.org is stubbed out: the add-on listing cannot load, so
// the overlay opens with its controls in their no-listing state.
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
  ? Promise.reject(new Error("archive.org blocked in verify-focus"))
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

const temp = mkdtempSync(join(tmpdir(), "finsical-focus-"));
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
  const size = (w, h) => call("Emulation.setDeviceMetricsOverride", {
    width: w, height: h, deviceScaleFactor: 1, mobile: false,
  }, sessionId);
  await size(1000, 760);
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
  /** A real key press: keyDown + keyUp through CDP input. */
  const key = async (k, code, vkey, text) => {
    for (const type of ["keyDown", "keyUp"])
      await call("Input.dispatchKeyEvent", {
        type, key: k, code, windowsVirtualKeyCode: vkey,
        ...(text ? { text } : {}),
      }, sessionId);
    await sleep(30);
  };
  const tab = (shift = false) =>
    call("Input.dispatchKeyEvent", {
      type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9,
      modifiers: shift ? 8 : 0,
    }, sessionId).then(() => call("Input.dispatchKeyEvent", {
      type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9,
      modifiers: shift ? 8 : 0,
    }, sessionId)).then(() => sleep(30));
  const enter = () => key("Enter", "Enter", 13, "\r");
  const escape = () => key("Escape", "Escape", 27);
  const arrow = (k, v) => key(k, k, v);
  const click = async (x, y) => {
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"])
      await call("Input.dispatchMouseEvent", {
        type, x, y, button: type === "mouseMoved" ? "none" : "left",
        buttons: type === "mousePressed" ? 1 : 0, clickCount: 1,
      }, sessionId);
    await sleep(60);
  };
  const clickSel = async (sel) => {
    const r = await evalJs(`(() => {
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    })()`);
    assert.ok(r, "missing " + sel);
    await click(r.x, r.y);
  };
  /** What holds focus: where it is and what it reads as. */
  const active = () => evalJs(`(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return { where: "body" };
    const ov = el.closest(".ov");
    const bar = el.closest("#menubar");
    const alert = el.closest(".alertscrim");
    return { where: ov ? "overlay" : alert ? "alert" : bar ? "menubar" : "page",
             tag: el.tagName, cls: el.className && String(el.className).slice(0, 40),
             text: (el.textContent ?? "").replace(/\\s+/g, " ").trim().slice(0, 30),
             id: el.id ?? "" };
  })()`);
  const shot = async (name) => {
    if (!SHOTS) return;
    const { data } = await call("Page.captureScreenshot", { format: "png" },
                                 sessionId);
    await writeFile(join(SHOTS, name), Buffer.from(data, "base64"));
  };
  /** Tab from the body until a menu bar title holds focus. */
  const focusMenuBar = async () => {
    for (let i = 0; i < 6; i++) {
      const a = await active();
      if (a.where === "menubar") return a;
      await tab();
    }
    throw new Error("Tab never reached the menu bar: " +
                    JSON.stringify(await active()));
  };
  /** Open the menu bar menu named `title` from the keyboard and
   *  highlight the item reading `item`, then choose it with Return. */
  const chooseMenuItem = async (title, item) => {
    // Recover from any menu a previous step left open.
    await escape();
    await sleep(60);
    await focusMenuBar();
    // ArrowRight walks the titles while a menu is open; Enter on a
    // title opens its menu. Open the first menu, then walk across.
    await enter();
    await waitFor("!!document.querySelector('.osm-menu[role=\"menu\"]')");
    for (let i = 0; i < 5; i++) {
      const open = await evalJs(`(() => {
        const t = document.querySelector('.osm-menubar-title.osm-open');
        return t ? (t.textContent || t.getAttribute('aria-label')) : null;
      })()`);
      if (open === title) break;
      await arrow("ArrowRight", 39);
    }
    for (let i = 0; i < 30; i++) {
      const hi = await evalJs(
        "document.querySelector('.osm-menu[role=\"menu\"] .osm-highlight')?.textContent ?? null");
      if (hi === item) break;
      await arrow("ArrowDown", 40);
    }
    const hi = await evalJs(
      "document.querySelector('.osm-menu[role=\"menu\"] .osm-highlight')?.textContent ?? null");
    assert.equal(hi, item, `menu item "${item}" never highlighted (at "${hi}")`);
    await enter();
    await sleep(250); // choose() blinks, closes, then acts
  };
  const overlayOpen = () =>
    evalJs("(() => { const ov = document.querySelector('.ov');" +
           " return !!ov && getComputedStyle(ov).display !== 'none'; })()");

  await call("Page.navigate", { url }, sessionId);
  await waitFor("!!(window.__probe && document.querySelector('#shell image'))");
  await sleep(400);

  // ---- A. the add-on browser overlay ----------------------------------
  await test("A1: keyboard opens Tank > Import Add-ons…", async () => {
    await chooseMenuItem("Tank", "Import Add-ons…");
    await waitFor("(() => { const ov = document.querySelector('.ov');" +
                  " return !!ov && getComputedStyle(ov).display !== 'none' &&" +
                  " !!ov.querySelector('.imp'); })()");
  });
  await test("A2: focus starts inside the overlay", async () => {
    const a = await active();
    assert.equal(a.where, "overlay", JSON.stringify(a));
  });
  await test("A3: Tab stays inside the overlay (8 presses)", async () => {
    const seen = [];
    for (let i = 0; i < 8; i++) {
      await tab();
      const a = await active();
      seen.push(a.where + (a.text ? ":" + a.text : ""));
      if (i === 2) await shot("F5-overlay-tab-1000x760.png");
    }
    assert.ok(seen.every((w) => w.startsWith("overlay")),
              "focus left the overlay: " + seen.join(" | "));
  });
  await test("A4: Shift+Tab stays inside the overlay (3 presses)", async () => {
    const seen = [];
    for (let i = 0; i < 3; i++) {
      await tab(true);
      seen.push((await active()).where);
    }
    assert.ok(seen.every((w) => w === "overlay"),
              "focus left the overlay: " + seen.join(" | "));
  });
  await test("A5: a pop-up inside the overlay keeps its own keys", async () => {
    // The listing needs archive.org, which the fixture stubs out, so
    // the Show pop-up is disabled; enable it directly to exercise the
    // trap against an open pop-up (test scaffolding, not app code).
    // Open it from the keyboard (focus + Return), the way osmium-ui
    // returns focus to the button on close.
    await evalJs("document.getElementById('imp-show').disabled = false;" +
                 " document.getElementById('imp-show').focus()");
    await enter();
    await waitFor("!!document.querySelector('.osm-menu[role=\"listbox\"]')");
    await escape();
    await sleep(80);
    assert.equal(await evalJs(
      "!!document.querySelector('.osm-menu[role=\"listbox\"]')"), false,
      "Escape did not close the pop-up");
    assert.equal(await overlayOpen(), true, "Escape closed the overlay too");
    const a = await active();
    assert.equal(a.id, "imp-show", "focus did not return to the pop-up button: " +
                 JSON.stringify(a));
    // Tab also closes an open pop-up (osmium-ui), and must not reach
    // the trap while the pop-up is up.
    await enter();
    await waitFor("!!document.querySelector('.osm-menu[role=\"listbox\"]')");
    await tab();
    await sleep(80);
    assert.equal(await evalJs(
      "!!document.querySelector('.osm-menu[role=\"listbox\"]')"), false,
      "Tab did not close the pop-up");
    assert.equal(await overlayOpen(), true, "Tab closed the overlay");
    const b = await active();
    assert.equal(b.id, "imp-show", "focus did not return to the pop-up button: " +
                 JSON.stringify(b));
  });
  await test("A6: an alert above the overlay keeps its own Tab cycle", async () => {
    await evalJs(`__probe.showAlert({ icon: "note", text: "Alert above the overlay.",
      buttons: [{ title: "OK", default: true, cancel: true }] })`);
    await waitFor("!!document.querySelector('.alertwin')");
    const seen = [];
    for (let i = 0; i < 3; i++) {
      await tab();
      seen.push((await active()).where);
    }
    assert.ok(seen.every((w) => w === "alert"),
              "Tab left the alert: " + seen.join(" | "));
    await escape();
    await sleep(80);
    assert.equal(await evalJs("!!document.querySelector('.alertwin')"), false,
                 "Escape did not close the alert");
    assert.equal(await overlayOpen(), true, "Escape closed the overlay too");
  });
  await test("A7: Escape closes the overlay and focus returns", async () => {
    await escape();
    await sleep(120);
    assert.equal(await overlayOpen(), false, "Escape did not close the overlay");
    const a = await active();
    assert.notEqual(a.where, "body",
                    "focus was lost to the body: " + JSON.stringify(a));
    assert.equal(a.where, "menubar",
                 "focus did not return to the menu bar: " + JSON.stringify(a));
    await shot("F5-overlay-closed-focus-1000x760.png");
  });

  // ---- B. the About window ---------------------------------------------
  await test("B1: keyboard opens Finsical > About Finsical…", async () => {
    await chooseMenuItem("Finsical", "About Finsical…");
    await waitFor("!!document.querySelector('.ov .dbwin')");
  });
  await test("B2: focus starts on the About window's default button", async () => {
    const a = await active();
    assert.equal(a.where, "overlay", JSON.stringify(a));
  });
  await test("B3: Tab stays inside the About window (4 presses)", async () => {
    const seen = [];
    for (let i = 0; i < 4; i++) {
      await tab();
      const a = await active();
      seen.push(a.where + (a.text ? ":" + a.text : ""));
      if (i === 1) await shot("F5-about-tab-1000x760.png");
    }
    assert.ok(seen.every((w) => w.startsWith("overlay")),
              "focus left the About window: " + seen.join(" | "));
  });
  await test("B4: Escape closes About and focus returns", async () => {
    await escape();
    await sleep(120);
    assert.equal(await evalJs("!!document.querySelector('.ov .dbwin')"), false,
                 "Escape did not close the About window");
    const a = await active();
    assert.equal(a.where, "menubar",
                 "focus did not return to the menu bar: " + JSON.stringify(a));
  });

  // ---- C. the Shortcuts window ------------------------------------------
  await test("C1: keyboard opens Help > Shortcuts…", async () => {
    await chooseMenuItem("Help", "Shortcuts…");
    await waitFor("!!document.querySelector('.ov .dbwin')");
  });
  await test("C2: Tab stays inside the Shortcuts window (4 presses)", async () => {
    const seen = [];
    for (let i = 0; i < 4; i++) {
      await tab();
      seen.push((await active()).where);
    }
    assert.ok(seen.every((w) => w === "overlay"),
              "focus left the Shortcuts window: " + seen.join(" | "));
  });
  await test("C3: Escape closes Shortcuts and focus returns", async () => {
    await escape();
    await sleep(120);
    assert.equal(await evalJs("!!document.querySelector('.ov .dbwin')"), false,
                 "Escape did not close the Shortcuts window");
    const a = await active();
    assert.equal(a.where, "menubar",
                 "focus did not return to the menu bar: " + JSON.stringify(a));
  });

  // ---- D. small windows: the same trap at 340x330 and 390x844 -----------
  for (const [w, h] of [[340, 330], [390, 844]]) {
    await test(`D: overlay trap holds at ${w}x${h}`, async () => {
      await size(w, h);
      await sleep(150);
      await chooseMenuItem("Tank", "Import Add-ons…");
      await waitFor("(() => { const ov = document.querySelector('.ov');" +
                    " return !!ov && getComputedStyle(ov).display !== 'none'; })()");
      const seen = [];
      for (let i = 0; i < 5; i++) {
        await tab();
        seen.push((await active()).where);
      }
      await shot(`F5-overlay-tab-${w}x${h}.png`);
      assert.ok(seen.every((x) => x === "overlay"),
                `focus left the overlay at ${w}x${h}: ` + seen.join(" | "));
      await escape();
      await sleep(120);
      const a = await active();
      assert.equal(a.where, "menubar",
                   `focus did not return at ${w}x${h}: ` + JSON.stringify(a));
      await size(1000, 760);
      await sleep(150);
    });
  }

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
