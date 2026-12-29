// Keyboard focus on the tank end to end (web/index.html tabindex +
// web/app.css ring): real Tab key events walk focus onto canvas#tank,
// the ring shows (also over the tube's canvas), the accessibility tree
// exposes the label that names the keys, a mouse click leaves no ring,
// and the bare keys still work while the glass holds focus. Set
// FINSICAL_CHROMIUM to a Chrome/Chromium binary, as for verify-caustics.
//
// FINSICAL_ROOT points at another checkout's root (default: this
// repo's) so the same script can photograph origin/main for the
// before/after pair; SHOTS saves screenshots into that directory with
// the TAG prefix.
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
const TAG = process.env.TAG ?? "tank-focus";
const browser = findBrowser();

const probe = `
window.__probe = { sim,
  get crtOn() { return crtOn; },
  get crtUsable() { return crt?.usable ?? false; } };`;
const contents = await readFile(join(WEB, "main.ts"), "utf8");
const bundle = buildSync({
  stdin: { contents: contents + probe, resolveDir: WEB,
           sourcefile: "main.ts", loader: "ts" },
  bundle: true, format: "iife", write: false,
}).outputFiles[0].text;

// A quiet starting tank: no boot parade, no welcome, no CRT, lit all
// day, and no archive.org anywhere near the drive.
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
  ? Promise.reject(new Error("archive.org blocked in verify-tank-focus"))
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

const temp = mkdtempSync(join(tmpdir(), "finsical-tankfocus-"));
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
  const tab = () => key("Tab", "Tab", 9);
  const shot = async (name) => {
    if (!SHOTS) return;
    const { data } = await call("Page.captureScreenshot", { format: "png" },
                                 sessionId);
    await writeFile(join(SHOTS, `${TAG}-${name}.png`),
                    Buffer.from(data, "base64"));
  };
  /** Both rings' computed styles: the canvas outline (plain glass)
   *  and the aperture overlay (tube on). */
  const ring = () => evalJs(`(() => {
    const t = getComputedStyle(document.querySelector("canvas#tank"));
    const s = getComputedStyle(document.getElementById("screen"), "::before");
    return { outline: t.outlineStyle + " " + t.outlineWidth + " " +
                      t.outlineColor + " offset " + t.outlineOffset,
             aperture: { content: s.content, width: s.borderTopWidth,
                         color: s.borderTopColor, z: s.zIndex } };
  })()`);
  const active = () => evalJs(
    "document.activeElement?.id || document.activeElement?.tagName");
  /** Tab until the tank holds focus; returns the stops walked. */
  const tabToTank = async (max = 12) => {
    const stops = [];
    for (let i = 0; i < max; i++) {
      await tab();
      await sleep(60);
      const a = await active();
      stops.push(a);
      if (a === "tank") return stops;
    }
    return stops;
  };
  const size = async (w, h) => {
    await call("Emulation.setDeviceMetricsOverride", {
      width: w, height: h, deviceScaleFactor: 1, mobile: false,
    }, sessionId);
    await sleep(150);
  };
  const load = async () => {
    await call("Page.navigate", { url }, sessionId);
    await waitFor("!!(window.__probe && document.querySelector('canvas#tank'))");
    await sleep(500);
  };
  /** The tank's node in the full AX tree. */
  const axTank = async () => {
    const { nodes } = await call("Accessibility.getFullAXTree", {}, sessionId);
    return nodes.find((n) =>
      n.role?.value === "image" &&
      (n.name?.value ?? "").startsWith("Aquarium")) ?? null;
  };

  await size(1000, 760);
  await load();

  await test("Tab walks focus onto the glass", async () => {
    const stops = await tabToTank();
    console.log("  tab stops: " + JSON.stringify(stops));
    await shot("1000x760-tabbed");
    assert.equal(stops.at(-1), "tank",
      "Tab never reached canvas#tank: " + JSON.stringify(stops));
  });

  await test("the ring shows on keyboard focus", async () => {
    const r = await ring();
    console.log("  ring: " + JSON.stringify(r));
    await shot("1000x760-focused");
    assert.match(r.outline, /solid 2px rgb\(102, 102, 204\)/,
      "no canvas ring while focused: " + r.outline);
    assert.match(r.outline, /offset -3px/);
    assert.equal(r.aperture.content, "none",
      "aperture ring shows on the plain glass too");
  });

  await test("the AX tree names the keys on the focused glass", async () => {
    const node = await axTank();
    assert.ok(node, "no image node named Aquarium in the AX tree");
    const name = node.name?.value ?? "";
    console.log("  AX name: " + JSON.stringify(name));
    assert.match(name, /\bF\b/, "label names no key");
    assert.match(name, /Shortcuts/, "label points at no key list");
    const focusable = (node.properties ?? [])
      .find((p) => p.name === "focusable")?.value?.value;
    assert.equal(focusable, true, "tank node is not focusable in AX");
  });

  await test("a mouse click on the glass focuses it without a ring", async () => {
    // Move keyboard focus off the glass first: a click on an element
    // that already holds keyboard focus changes nothing, and the ring
    // correctly stays. Tab to the next stop, then click.
    await tab();
    await sleep(60);
    console.log("  focus before click: " + await active());
    const box = await evalJs(`(() => {
      const r = document.querySelector("canvas#tank").getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await call("Input.dispatchMouseEvent", {
      type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1,
    }, sessionId);
    await call("Input.dispatchMouseEvent", {
      type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1,
    }, sessionId);
    await sleep(120);
    const r = await ring();
    console.log("  ring after click: " + JSON.stringify(r));
    await shot("1000x760-clicked");
    assert.equal(await active(), "tank", "the click did not focus the glass");
    assert.match(r.outline, /^none /, "ring showed on a mouse click: " +
      r.outline);
  });

  await test("the bare keys still work while the glass holds focus", async () => {
    // Back to keyboard focus, then F: pellets must appear.
    await tabToTank();
    assert.equal(await active(), "tank");
    const before = await evalJs("__probe.sim.food.length");
    await key("f", "KeyF", 70);
    await sleep(250);
    const after = await evalJs("__probe.sim.food.length");
    console.log(`  pellets ${before} -> ${after}`);
    assert.ok(after > before, "F did not feed while the tank was focused");
  });

  await test("the ring shows over the tube's canvas too", async () => {
    await key("c", "KeyC", 67); // bare C: CRT on
    await sleep(400);
    let forced = false;
    if (!await evalJs("document.body.classList.contains('crt')")) {
      // No GL context headless: the tube cannot light, but the ring's
      // place in the stack is pure CSS — force the class the tube's
      // own path sets and check the ring still paints above #crt.
      forced = true;
      console.log("  tube unusable headless; forcing body.crt for the" +
                  " stacking check");
      await evalJs("document.body.classList.add('crt')");
      await sleep(150);
    }
    assert.equal(await evalJs("document.body.classList.contains('crt')"), true);
    await tabToTank();
    assert.equal(await active(), "tank");
    const r = await ring();
    console.log("  ring under CRT: " + JSON.stringify(r));
    await shot("crt-1000x760-focused");
    assert.notEqual(r.aperture.content, "none", "no ring with the tube on");
    assert.equal(r.aperture.width, "2px");
    assert.equal(r.aperture.color, "rgb(102, 102, 204)");
    assert.match(r.outline, /^none /, "canvas ring still on under the tube");
    if (forced) await evalJs("document.body.classList.remove('crt')");
    else { await key("c", "KeyC", 67); await sleep(300); } // tube off again
  });

  await test("the ring holds at 340x330", async () => {
    await size(340, 330);
    await load();
    const stops = await tabToTank();
    console.log("  tab stops: " + JSON.stringify(stops));
    assert.equal(stops.at(-1), "tank");
    const r = await ring();
    await shot("340x330-focused");
    assert.match(r.outline, /solid 2px rgb\(102, 102, 204\)/);
  });

  await test("the ring holds at phone size 390x844", async () => {
    await size(390, 844);
    await load();
    const stops = await tabToTank();
    assert.equal(stops.at(-1), "tank");
    const r = await ring();
    await shot("390x844-focused");
    assert.match(r.outline, /solid 2px rgb\(102, 102, 204\)/);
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
