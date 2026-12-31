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
// reloads are replaced so the test can inspect the writes they follow.
const probe = `
window.__probe = {
  parseTank, tankSnapshot, exportTank, tankFile, sim, installedAddons,
  decors, SAVE_KEY, setPaused, revertTank,
  get suppressSave() { return suppressSave; },
};`;
const source = await readFile(join(WEB, "main.ts"), "utf8");
const contents = source.replaceAll("location.reload();", "window.__reloaded = true;") + probe;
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
        window.__exported = blob;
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

  await test("ten revert choices and Cancel are reachable on a short screen", async () => {
    await call("Emulation.setDeviceMetricsOverride",
      { width: 360, height: 280, deviceScaleFactor: 1, mobile: false }, sessionId);
    try {
      const result = await evalJs(`(() => {
        const json = JSON.stringify(__probe.tankSnapshot());
        const rows = Array.from({length: 10}, (_, i) => ({at: Date.now() - i * 1000, json}));
        localStorage.setItem("finsical:tank:autosaves", JSON.stringify(rows));
        __probe.revertTank();
        const row = document.querySelector(".alertbuttons");
        const buttons = [...row.querySelectorAll("button")];
        const visible = buttons.every(b => {
          b.focus();
          b.scrollIntoView({ block: "nearest", inline: "nearest" });
          const r = b.getBoundingClientRect();
          return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth;
        });
        buttons.at(-1).click();
        return [buttons.length, visible];
      })()`);
      assert.deepEqual(result, [11, true]);
    } finally {
      await call("Emulation.clearDeviceMetricsOverride", {}, sessionId);
    }
  });

  await test("invalid and oversized files leave the tank alone", async () => {
    const errors = await evalJs(`(async () => {
      const p = __probe, before = localStorage.getItem(p.SAVE_KEY);
      const messages = [];
      for (const text of ["{", '{"v":3,"fish":[],"addons":[]}',
                          '{"v":2,"fish":[]}', "x".repeat(5_000_001)]) {
        const file = new File([text], 'wrong.fins');
        Object.defineProperty(p.tankFile, 'files', { value: [file], configurable: true });
        p.tankFile.dispatchEvent(new Event('change'));
        for (let i = 0; i < 100 && !document.querySelector('.alerttext'); i++)
          await new Promise(r => setTimeout(r, 10));
        messages.push(document.querySelector('.alerttext')?.textContent);
        document.querySelector('.alertbuttons .osm-default')?.click();
      }
      return [messages, !p.suppressSave && localStorage.getItem(p.SAVE_KEY) === before];
    })()`);
    assert.equal(errors[1], true);
    assert.match(errors[0][0], /couldn't be read/);
    assert.match(errors[0][1], /isn't a Finsical tank/);
    assert.match(errors[0][2], /isn't a Finsical tank/);
    assert.match(errors[0][3], /too big/);
  });

  await test("an import that loses its lease during the read cannot replace a save", async () => {
    const stayed = await evalJs(`(async () => {
      const key = "finsical:tank-owner";
      const held = localStorage.getItem(key);
      const input = __probe.tankFile;
      const file = new File(["{}"], "new.fins");
      file.text = async () => {
        localStorage.setItem(key, JSON.stringify({id: "other", at: Date.now()}));
        localStorage.setItem(__probe.SAVE_KEY, "other tank");
        return JSON.stringify(__probe.tankSnapshot());
      };
      Object.defineProperty(input, "files", {value: [file], configurable: true});
      try {
        input.dispatchEvent(new Event("change"));
        await Promise.resolve();
        return localStorage.getItem(__probe.SAVE_KEY) === "other tank" && !__probe.suppressSave;
      } finally {
        localStorage.setItem(key, held);
        localStorage.setItem(__probe.SAVE_KEY, JSON.stringify(__probe.tankSnapshot()));
      }
    })()`);
    assert.ok(stayed);
  });

  await test("canceling an import without a recovery copy preserves the tank and history", async () => {
    const result = await evalJs(`(async () => {
      const p = __probe;
      const key = p.SAVE_KEY + ":autosaves";
      // Make the live snapshot different from the last recovery copy.
      p.sim.aquarium.water.nitrate = 37;
      localStorage.setItem(key, JSON.stringify([{ at: 1, json: await window.__exported.text() }]));
      const before = localStorage.getItem(p.SAVE_KEY);
      const history = localStorage.getItem(key);
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(k, v) {
        if (k === key) throw new DOMException("full", "QuotaExceededError");
        return original.call(this, k, v);
      };
      try {
        const file = new File([window.__exported], 'import.fins');
        Object.defineProperty(p.tankFile, 'files', { value: [file], configurable: true });
        p.tankFile.dispatchEvent(new Event('change'));
        for (let i = 0; i < 100 && !p.suppressSave && !document.querySelector('.alerttext'); i++)
          await new Promise(r => setTimeout(r, 10));
        const message = document.querySelector('.alerttext')?.textContent;
        const cancel = document.querySelector('.alertbuttons .osm-default');
        cancel?.click();
        return { message, button: cancel?.textContent,
          stayed: !p.suppressSave && localStorage.getItem(p.SAVE_KEY) === before,
          kept: !!history && localStorage.getItem(key) === history };
      } finally {
        Storage.prototype.setItem = original;
      }
    })()`);
    assert.deepEqual(result, {
      message: "Finsical couldn't keep a copy of the tank as it was: storage is full or blocked.",
      button: "Cancel", stayed: true, kept: true,
    });
  });

  await test("exported tank round trips through the file picker", async () => {
    const result = await evalJs(`(async () => {
      const p = __probe;
      const tank = JSON.parse(await window.__exported.text());
      p.sim.aquarium.water.nitrate = 42;
      const dt = new DataTransfer();
      dt.items.add(new File([window.__exported], 'import.fins',
                            { type: 'application/json' }));
      Object.defineProperty(p.tankFile, 'files',
                            { value: dt.files, configurable: true });
      window.__reloaded = false;
      p.tankFile.dispatchEvent(new Event('change', { bubbles: true }));
      for (let i = 0; i < 100 && !window.__reloaded; i++)
        await new Promise(r => setTimeout(r, 10));
      const saved = JSON.parse(localStorage.getItem(p.SAVE_KEY) ?? 'null');
      return { reloaded: !!window.__reloaded, suppress: p.suppressSave,
        v: saved?.v, fish: JSON.stringify(saved?.fish) === JSON.stringify(tank.fish),
        nitrate: saved?.aquarium.water.nitrate,
        addon: saved?.addons?.[0]?.url };
    })()`);
    assert.deepEqual(result, { reloaded: true, suppress: true, v: 2,
      fish: true, nitrate: 123, addon: "https://example.test/reed.plt" });
  });

  await test("a repeated empty start keeps earlier recovery copies and newer saves", async () => {
    const crash = (await readFile(join(WEB, "crashed.html"), "utf8"))
      .replaceAll('location.href = "index.html"', 'window.restarted = true');
    const result = await evalJs(`(async () => {
      const key = __probe.SAVE_KEY;
      localStorage.setItem(key, "crashed");
      localStorage.setItem(key + ".unreadable", "newer");
      localStorage.setItem(key + ".crash-recovery", "first");
      const frame = document.createElement("iframe");
      frame.srcdoc = ${JSON.stringify(crash)};
      await new Promise(resolve => { frame.onload = resolve; document.body.append(frame); });
      const w = frame.contentWindow;
      w.webkit = {messageHandlers: {finsical: {postMessage: m => w.exportOp = m.op}}};
      w.document.getElementById("export").click();
      w.document.getElementById("empty").click();
      const actual = [w.exportOp, w.restarted, localStorage.getItem(key),
        localStorage.getItem(key + ".crash-recovery"),
        localStorage.getItem(key + ".crash-recovery.1"),
        localStorage.getItem(key + ".unreadable")];
      frame.remove();
      return actual;
    })()`);
    assert.deepEqual(result, ["exportSavedTank", true, null, "first", "crashed", "newer"]);
  });

  assert.deepEqual(errors, [], "page errors");
  assert.deepEqual(failures, [], failures.join("\n"));
  assert.equal(passed.length, 9, "Missing checks");
  console.log(`${passed.length} tank save scenarios passed`);
} finally {
  await chrome?.close();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  removeTemp(temp);
}
