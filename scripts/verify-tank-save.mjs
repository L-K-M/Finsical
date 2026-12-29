// Browser checks for the saved-tank JSON boundary. Set FINSICAL_CHROMIUM
// to a Chrome/Chromium binary, as for verify:arrange.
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
             "verify-tank-save needs Node.js 22+");
const browser = findBrowser();

// The production module is instrumented only in this test bundle. The
// import reload is replaced so the test can inspect the write it made.
const probe = `
window.__probe = {
  parseTank, tankSnapshot, exportTank, tankFile, sim, installedAddons,
  decors, SAVE_KEY, setPaused,
  get suppressSave() { return suppressSave; },
};`;
const source = await readFile(join(WEB, "main.ts"), "utf8");
const reload = "    suppressSave = true;\n    location.reload();";
assert.ok(source.includes(reload), "import reload probe did not match");
const contents = source.replace(
  reload, "    suppressSave = true;\n    window.__reloaded = true;") + probe;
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

const temp = mkdtempSync(join(tmpdir(), "finsical-tank-save-"));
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
      if (await evalJs(expression)) return;
      if (Date.now() > deadline)
        throw new Error("timed out waiting for: " + expression);
      await sleep(25);
    }
  };
  await call("Page.navigate", { url }, sessionId);
  await waitFor("!!(window.__probe && document.querySelector('#shell image'))");
  await evalJs("__probe.setPaused(true)");

  await test("parseTank accepts v2 and valid add-ons", async () => {
    const result = await evalJs(`(() => {
      const addon = { section: 'plants', inner: 'Reed',
        url: 'https://example.test/reed.plt', copies: 1, places: [60] };
      const parsed = __probe.parseTank({ v: 2,
        fish: [{ x: 40, y: 90, name: 'Robert' }], addons: [addon] });
      return parsed && { v: parsed.v, fish: parsed.fish.length,
        addons: parsed.addons.length, url: parsed.addons[0]?.url };
    })()`);
    assert.deepEqual(result, { v: 2, fish: 1, addons: 1,
      url: "https://example.test/reed.plt" });
  });

  await test("tankSnapshot retains fish, add-ons and aquarium", async () => {
    const result = await evalJs(`(() => {
      const p = __probe;
      p.sim.addFish({ id: 99, species: 'angel', name: 'Robert',
        x: 40, y: 90, pack: 'u', entry: 'a.fsh' });
      p.installedAddons.push({ section: 'plants', inner: 'Reed',
        url: 'https://example.test/reed.plt', copies: 1, places: [60] });
      p.sim.aquarium.water.nitrate = 123;
      const s = p.tankSnapshot();
      return { name: s.fish.find(f => f.id === 99)?.name,
        addon: s.addons[0]?.url, nitrate: s.aquarium?.water.nitrate };
    })()`);
    assert.deepEqual(result, { name: "Robert",
      addon: "https://example.test/reed.plt", nitrate: 123 });
  });

  await test("exportTank serializes the complete snapshot", async () => {
    const result = await evalJs(`(async () => {
      const oldCreate = URL.createObjectURL;
      const oldRevoke = URL.revokeObjectURL;
      const oldClick = HTMLAnchorElement.prototype.click;
      let blob, name;
      URL.createObjectURL = (b) => { blob = b; return 'blob:tank-save'; };
      URL.revokeObjectURL = () => {};
      HTMLAnchorElement.prototype.click = function() { name = this.download; };
      try {
        __probe.exportTank();
        const parsed = JSON.parse(await blob.text());
        return { name, fish: parsed.fish?.length ?? 0,
          addon: parsed.addons?.[0]?.url,
          nitrate: parsed.aquarium?.water.nitrate };
      } finally {
        URL.createObjectURL = oldCreate;
        URL.revokeObjectURL = oldRevoke;
        HTMLAnchorElement.prototype.click = oldClick;
      }
    })()`);
    assert.equal(result.name, "finsical-tank.fins");
    assert.ok(result.fish >= 1, "export lost the fish roster");
    assert.equal(result.addon, "https://example.test/reed.plt");
    assert.equal(result.nitrate, 123);
  });

  await test("tank import writes the parsed tank", async () => {
    const result = await evalJs(`(async () => {
      const p = __probe;
      const addon = { section: 'plants', inner: 'Reed',
        url: 'https://example.test/reed.plt', copies: 1, places: [60] };
      const tank = { v: 2, fish: [{ x: 40, y: 90, name: 'Imported' }],
        addons: [addon] };
      const dt = new DataTransfer();
      dt.items.add(new File([JSON.stringify(tank)], 'import.fins',
                            { type: 'application/json' }));
      Object.defineProperty(p.tankFile, 'files',
                            { value: dt.files, configurable: true });
      window.__reloaded = false;
      p.tankFile.dispatchEvent(new Event('change', { bubbles: true }));
      for (let i = 0; i < 100 && !window.__reloaded; i++)
        await new Promise(r => setTimeout(r, 10));
      const saved = JSON.parse(localStorage.getItem(p.SAVE_KEY) ?? 'null');
      return { reloaded: !!window.__reloaded, suppress: p.suppressSave,
        v: saved?.v, fish: saved?.fish?.[0]?.name,
        addon: saved?.addons?.[0]?.url };
    })()`);
    assert.deepEqual(result, { reloaded: true, suppress: true, v: 2,
      fish: "Imported", addon: "https://example.test/reed.plt" });
  });

  assert.deepEqual(errors, [], "page errors");
  assert.deepEqual(failures, [], failures.join("\n"));
  assert.equal(passed.length, 4, "Missing checks");
  console.log(`${passed.length} tank save scenarios passed`);
} finally {
  await chrome?.close();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  removeTemp(temp);
}
