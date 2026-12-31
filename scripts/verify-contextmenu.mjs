// Contextmenu guard end to end: dispatches real contextmenu events on
// the tank page and checks that a right-click on the tank is prevented
// (WebKit's generic menu stays away) while a right-click inside an
// editable field is not (the native Cut/Copy/Paste menu survives).
// Set FINSICAL_CHROMIUM to a Chrome/Chromium binary.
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
assert.equal(typeof WebSocket, "function", "needs Node.js 22+");
const browser = findBrowser();

const contents = await readFile(join(WEB, "main.ts"), "utf8");
const bundle = buildSync({
  stdin: { contents, resolveDir: WEB, sourcefile: "main.ts", loader: "ts" },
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
}
`;

const types = { ".html": "text/html", ".css": "text/css",
  ".js": "text/javascript", ".png": "image/png", ".svg": "image/svg+xml" };
const osmiumCss = await readFile(join(ROOT, "node_modules/osmium-ui/osmium.css"));
const indexHtml = (await readFile(join(WEB, "index.html"), "utf8"))
  .replace('<script src="bundle.js">',
           '<script src="fixture.js"></script><script src="bundle.js">');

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

const temp = mkdtempSync(join(tmpdir(), "finsical-contextmenu-"));
const errors = [], failures = [], passed = [];
let chrome;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
    width: 800, height: 600, deviceScaleFactor: 1, mobile: false,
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
      catch (e) {
        if (!/Cannot find|Execution context was destroyed/i.test(e.message))
          throw e;
      }
      if (Date.now() > deadline) throw new Error("timeout: " + expression);
      await sleep(25);
    }
  };

  await call("Page.navigate", { url }, sessionId);
  await waitFor("!!document.querySelector('#shell image')");

  // Dispatch a contextmenu event on a target and report whether the
  // page's handler prevented it. The event bubbles to window, where
  // swallowContextMenu is listening.
  const ctxMenu = (selector) => evalJs(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return { found: false };
    const ev = new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, button: 2,
    });
    el.dispatchEvent(ev);
    return { found: true, prevented: ev.defaultPrevented };
  })()`);

  await test("right-click on the tank canvas is prevented", async () => {
    const r = await ctxMenu("#tank");
    assert.equal(r.found, true, "canvas not found");
    assert.equal(r.prevented, true, "tank contextmenu should be prevented");
  });

  await test("right-click on the machine case is prevented", async () => {
    const r = await ctxMenu("#machine");
    assert.equal(r.found, true, "machine not found");
    assert.equal(r.prevented, true, "machine contextmenu should be prevented");
  });

  await test("right-click inside an input is NOT prevented", async () => {
    // Inject a text field the way the Get Info rename editor does.
    await evalJs(`(() => {
      const input = document.createElement('input');
      input.type = 'text';
      input.id = 'ctx-test-input';
      document.body.appendChild(input);
    })()`);
    const r = await ctxMenu("#ctx-test-input");
    assert.equal(r.found, true, "input not found");
    assert.equal(r.prevented, false,
                 "input contextmenu must not be prevented");
    await evalJs(`document.getElementById('ctx-test-input').remove()`);
  });

  await test("right-click inside a textarea is NOT prevented", async () => {
    await evalJs(`(() => {
      const ta = document.createElement('textarea');
      ta.id = 'ctx-test-textarea';
      document.body.appendChild(ta);
    })()`);
    const r = await ctxMenu("#ctx-test-textarea");
    assert.equal(r.found, true, "textarea not found");
    assert.equal(r.prevented, false,
                 "textarea contextmenu must not be prevented");
    await evalJs(`document.getElementById('ctx-test-textarea').remove()`);
  });

  await test("right-click on a plain div is prevented", async () => {
    await evalJs(`(() => {
      const d = document.createElement('div');
      d.id = 'ctx-test-div';
      document.body.appendChild(d);
    })()`);
    const r = await ctxMenu("#ctx-test-div");
    assert.equal(r.found, true, "div not found");
    assert.equal(r.prevented, true, "div contextmenu should be prevented");
    await evalJs(`document.getElementById('ctx-test-div').remove()`);
  });

  await test("no page exceptions during contextmenu events", async () => {
    assert.deepEqual(errors, []);
  });
} finally {
  await chrome?.close();
  removeTemp(temp);
  server.close();
}

console.log(`\n${passed.length} passed, ${failures.length} failed`);
if (failures.length) { console.log(failures.join("\n")); process.exit(1); }
