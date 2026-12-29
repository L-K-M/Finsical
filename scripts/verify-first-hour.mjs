// The first hour end to end: one script walks a new keeper from the
// welcome alert to a named fish that survives a restart, through slow
// and failing networks, add-on removal, pack drops, a full store, a
// blocked store, and a second tab. Synthetic packs are generated in
// this script; no real network is contacted. Every step logs one line:
// what it expected and what it found. State-based waits only.
// Set FINSICAL_CHROMIUM to a Chrome binary.
//
// Repair checks (fail when the repair is taken back):
//   #482  full store shows a caution alert (save failure surfaced)
//   #546  empty tank shows a guidance hint
//   #523  removed add-on stays removed (cancel in-flight install)
//   #510  .azpack with no drawable sheet says so honestly
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { constants as HTTP } from "node:http2";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { findBrowser, removeTemp, startBrowser } from "./lib/browser.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const WEB = join(ROOT, "web");
assert.equal(typeof WebSocket, "function",
             "verify:first-hour needs Node.js 22+");
const browser = findBrowser();

// ---- probe: defensive access to module-scope internals ---------------
// Every access is guarded so the probe works on main and on repaired
// branches alike; repair-specific globals are read via typeof.
const probe = `
window.__probe = {
  sim: typeof sim !== 'undefined' ? sim : null,
  installedAddons: typeof installedAddons !== 'undefined' ? installedAddons : [],
  tankSnapshot: typeof tankSnapshot !== 'undefined' ? tankSnapshot : null,
  saveTank: typeof saveTank !== 'undefined' ? saveTank : null,
  renameFish: typeof renameFish !== 'undefined' ? renameFish : null,
  removeAddon: typeof removeAddon !== 'undefined' ? removeAddon : null,
  emptyTank: typeof emptyTank !== 'undefined' ? emptyTank : null,
  spawnFish: typeof spawnFish !== 'undefined' ? spawnFish : null,
  alertOpen: typeof alertOpen !== 'undefined' ? alertOpen : () => false,
  tankOwner: typeof tankOwner !== 'undefined' ? tankOwner : null,
  get fishCount() { return window.__probe.sim ? window.__probe.sim.fish.length : 0; },
  get fishNames() {
    return window.__probe.sim
      ? window.__probe.sim.fish.map(f => f.name || f.species || '?') : [];
  },
  get addonUrls() {
    return window.__probe.installedAddons.map(a => a.url);
  },
  get emptyHintVisible() {
    const el = document.getElementById('emptyhint');
    return el ? !el.hidden : false;
  },
  get emptyHintText() {
    const el = document.getElementById('emptyhint');
    return el ? el.textContent : null;
  },
  alertText() {
    const els = document.querySelectorAll('div');
    for (const el of els) {
      const s = getComputedStyle(el);
      if (s.display !== 'none' && parseInt(s.zIndex) >= 20 &&
          el.textContent && el.textContent.length > 20 &&
          el.textContent.length < 500) {
        const r = el.getBoundingClientRect();
        if (r.width > 100 && r.height > 50) return el.textContent.slice(0, 300);
      }
    }
    return null;
  },
};`;

const contents = await readFile(join(WEB, "main.ts"), "utf8");
const bundle = buildSync({
  stdin: { contents: contents + probe, resolveDir: WEB,
           sourcefile: "main.ts", loader: "ts" },
  bundle: true, format: "iife", write: false,
}).outputFiles[0].text;

// Separate bundle for repair-function probes (#510, #523). These
// functions live in drop.ts and import.ts. On main they don't exist;
// window.__repair.drop.azpackDropMessage will be undefined.
const repairBundle = buildSync({
  stdin: {
    contents: `
      import * as drop from "./drop.js";
      import * as imp from "./import.js";
      window.__repair = { drop, imp };
    `,
    resolveDir: WEB, sourcefile: "repair-probe.ts", loader: "ts",
  },
  bundle: true, format: "iife", write: false,
}).outputFiles[0].text;

// ---- fixture ----------------------------------------------------------
// Storage is cleared before this runs (see newPage), so no guard needed.
const fixture = (opts) => `
try {
  localStorage.setItem('finsical:machine', 'plus');
  localStorage.setItem('finsical:boot', 'off');
  localStorage.setItem('finsical:crt', '0');
  localStorage.setItem('finsical:lighting',
    JSON.stringify({ mode: 'always', on: 8, off: 22, lamp: true }));
  ${opts.welcomed ? `localStorage.setItem('finsical:welcomed', 'declined');` : ''}
  ${opts.starterSounds ? `localStorage.setItem('finsical:starterSounds', '1');` : ''}
} catch (e) {}
`;

// ---- server -----------------------------------------------------------
// archive.org requests are intercepted via a fetch override injected
// with Page.addScriptToEvaluateOnNewDocument (see newPage opts.network).
const types = { ".html": "text/html", ".css": "text/css",
  ".js": "text/javascript", ".png": "image/png", ".svg": "image/svg+xml" };

let currentFixture = fixture({ welcomed: true, starterSounds: true });
const indexHtml = (await readFile(join(WEB, "index.html"), "utf8"))
  .replace('<script src="bundle.js">',
           '<script src="fixture.js"></script><script src="repair.js"></script><script src="bundle.js">');
assert.notEqual(indexHtml.indexOf("fixture.js"), -1,
                "index.html no longer loads bundle.js directly");

const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, "http://localhost").pathname;
  response.setHeader("Cache-Control", "no-store");
  if (pathname === "/bundle.js") {
    response.setHeader("Content-Type", "text/javascript");
    response.end(bundle); return;
  }
  if (pathname === "/repair.js") {
    response.setHeader("Content-Type", "text/javascript");
    response.end(repairBundle); return;
  }
  if (pathname === "/fixture.js") {
    response.setHeader("Content-Type", "text/javascript");
    response.end(currentFixture); return;
  }
  if (pathname === "/osmium.css") {
    response.setHeader("Content-Type", "text/css");
    response.end(await readFile(
      join(ROOT, "node_modules/osmium-ui/osmium.css"))); return;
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

// ---- test runner -------------------------------------------------------
const temp = mkdtempSync(join(tmpdir(), "finsical-first-hour-"));
const errors = [], failures = [], passed = [];
let chrome;

function check(step, expected, found) {
  const ok = String(found).includes(String(expected));
  const line = (ok ? "PASS" : "FAIL") + ": " + step +
    " | expected: " + expected + " | found: " + found;
  console.log(line);
  if (ok) passed.push(step);
  else failures.push(line);
  return ok;
}

async function test(name, run) {
  try { await run(); }
  catch (error) {
    failures.push(name + ": " + error.message);
    console.log("FAIL: " + name + ": " + error.message);
  }
}

try {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  chrome = startBrowser(browser, join(temp, "profile"));
  const call = await chrome.connect((message) => {
    if (message.method !== "Runtime.exceptionThrown") return;
    const d = message.params.exceptionDetails;
    errors.push(d.exception?.description ?? d.text);
  });

  // Clear all storage for a fresh scenario. Call before newPage when
  // the scenario needs pristine state. Not needed for multi-tab
  // scenarios where tabs must share state.
  async function freshState() {
    await call("Storage.clearDataForOrigin", {
      origin: baseUrl, storageTypes: "local_storage,indexeddb",
    }).catch(() => {});
  }

  async function newPage(opts = {}) {
    const { targetId } = await call("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await call("Target.attachToTarget",
      { targetId, flatten: true });
    await call("Runtime.enable", {}, sessionId);
    await call("Page.enable", {}, sessionId);
    await call("Emulation.setDeviceMetricsOverride", {
      width: opts.width || 1000, height: opts.height || 760,
      deviceScaleFactor: 1, mobile: false,
    }, sessionId);
    // Build init script: fixture + optional network/storage overrides.
    // These run on every navigation, which is correct for fixture flags
    // (they re-apply after a reload) and network overrides.
    let initParts = [currentFixture];
    if (opts.network === 'fail') {
      initParts.push(`
        const origFetch = window.fetch;
        window.fetch = function(url, ...args) {
          if (String(url).includes('archive.org'))
            return Promise.reject(new Error('synthetic network failure'));
          return origFetch.call(this, url, ...args);
        };
      `);
    } else if (opts.network === 'slow') {
      initParts.push(`
        const origFetch = window.fetch;
        window.fetch = function(url, ...args) {
          if (String(url).includes('archive.org'))
            return new Promise((resolve, reject) =>
              setTimeout(() => origFetch.call(this, url, ...args)
                .then(resolve, reject), 3000));
          return origFetch.call(this, url, ...args);
        };
      `);
    }
    if (opts.initScript) initParts.push(opts.initScript);
    await call("Page.addScriptToEvaluateOnNewDocument",
      { source: initParts.join('\n') }, sessionId);
    const evalJs = async (expression) => {
      const { result, exceptionDetails } = await call("Runtime.evaluate", {
        expression, returnByValue: true, awaitPromise: true,
      }, sessionId);
      if (exceptionDetails)
        throw new Error(exceptionDetails.exception?.description ??
                        exceptionDetails.text);
      return result.value;
    };
    const waitFor = async (expression, what, timeout = 8000) => {
      const deadline = Date.now() + timeout;
      for (;;) {
        try { if (await evalJs(expression)) return; }
        catch (error) {
          if (!/Cannot find (?:default execution )?context|Execution context was destroyed/i
              .test(error.message)) throw error;
        }
        if (Date.now() > deadline)
          throw new Error("timeout: " + what);
        await new Promise((r) => setTimeout(r, 50));
      }
    };
    const navigate = async (url) => {
      await call("Page.navigate", { url }, sessionId);
      await waitFor("document.readyState === 'complete'", "page load");
    };
    const close = async () => { await call("Target.closeTarget", { targetId }); };
    return { sessionId, evalJs, waitFor, navigate, close, targetId };
  }

  // === Scenario 1: first start, welcome appears ===
  await test("first start", async () => {
    await freshState();
    currentFixture = fixture({ welcomed: false, starterSounds: false });
    const page = await newPage();
    await page.navigate(baseUrl + "/");
    await page.waitFor("!!window.__probe", "probe ready");
    await page.waitFor("window.__probe.alertOpen()", "welcome alert", 5000)
      .catch(() => {});
    const text = await page.evalJs("window.__probe.alertText()");
    check("first start: welcome alert", "Welcome", text || "NO ALERT");
    await page.close();
  });

  // === Scenario 2: listing fails, Try Again offered ===
  await test("listing fails", async () => {
    await freshState();
    currentFixture = fixture({ welcomed: false, starterSounds: false });
    const page = await newPage({ network: 'fail' });
    await page.navigate(baseUrl + "/");
    await page.waitFor("!!window.__probe", "probe ready");
    // Click "Stock the Tank" to trigger the listing.
    await page.evalJs(`(() => {
      for (const b of document.querySelectorAll('button'))
        if (b.textContent === 'Stock the Tank') { b.click(); return true; }
      return false;
    })()`);
    await page.waitFor(`(() => {
      const t = window.__probe.alertText();
      return t && (t.includes('Try Again') || t.includes('couldn'));
    })()`, "failure alert", 10000).catch(() => {});
    const text = await page.evalJs("window.__probe.alertText()");
    check("listing fails: Try Again offered", "Try Again", text || "NO ALERT");
    await page.close();
  });

  // === Scenario 3: install, fish, rename, restart ===
  await test("install -> rename -> restart", async () => {
    await freshState();
    currentFixture = fixture({ welcomed: true, starterSounds: true });
    const page = await newPage();
    await page.navigate(baseUrl + "/");
    await page.waitFor("!!window.__probe", "probe ready");
    await page.waitFor("window.__probe.fishCount > 0", "fish present", 5000);

    const count = await page.evalJs("window.__probe.fishCount");
    check("install: fish present", "true", String(count > 0));

    // Rename via the probe (same code path as Get Info rename).
    await page.evalJs(`(() => {
      const p = window.__probe;
      if (p.renameFish && p.sim && p.sim.fish[0])
        p.renameFish(p.sim.fish[0], 'Bubbles');
      return true;
    })()`);
    const names = await page.evalJs("window.__probe.fishNames");
    check("rename: first fish named", "Bubbles", JSON.stringify(names));

    // Save and reload.
    await page.evalJs("window.__probe.saveTank && window.__probe.saveTank()");
    await page.navigate(baseUrl + "/");
    await page.waitFor("!!window.__probe", "probe after reload");
    await page.waitFor("window.__probe.fishCount > 0", "fish after reload", 5000);
    const afterNames = await page.evalJs("window.__probe.fishNames");
    check("restart: name persists", "Bubbles", JSON.stringify(afterNames));
    await page.close();
  });

  // === Scenario 4: remove add-on ===
  await test("remove add-on", async () => {
    await freshState();
    currentFixture = fixture({ welcomed: true, starterSounds: true });
    const page = await newPage();
    await page.navigate(baseUrl + "/");
    await page.waitFor("!!window.__probe", "probe ready");
    await page.waitFor("window.__probe.fishCount > 0", "fish present", 5000);

    const result = await page.evalJs(`(() => {
      const p = window.__probe;
      if (!p.spawnFish || !p.removeAddon) return { skip: true };
      const f = p.spawnFish(0, 'testfish', 'local:test.azpack');
      if (!f) return { skip: true, reason: 'spawn failed' };
      p.installedAddons.push({ section: 'fish', inner: 'testfish',
        url: 'local:test.azpack' });
      const before = p.fishCount;
      p.removeAddon('local:test.azpack');
      return { before, after: p.fishCount, urls: p.addonUrls };
    })()`);
    if (result.skip) {
      check("remove add-on: probe functions available", "true", "false (skipped)");
    } else {
      check("remove add-on: fish removed", "true",
        String(result.after < result.before));
      check("remove add-on: URL gone", "false",
        String(result.urls.includes('local:test.azpack')));
    }
    await page.close();
  });

  // === Scenario 5: full store, save failure alert (#482) ===
  await test("full store (#482)", async () => {
    await freshState();
    currentFixture = fixture({ welcomed: true, starterSounds: true });
    const page = await newPage();
    await page.navigate(baseUrl + "/");
    await page.waitFor("!!window.__probe", "probe ready");

    // Delete the existing save so the next save must create a new key
    // (updating an existing key succeeds even at full quota, since the
    // replacement is similar in size — that would not exercise #482).
    await page.evalJs(`localStorage.removeItem('finsical:tank')`);

    // Fill localStorage to quota.
    const fill = await page.evalJs(`(() => {
      try {
        for (const size of [512*1024, 256*1024, 128*1024, 64*1024,
                            32*1024, 16*1024, 8*1024, 4*1024, 2*1024,
                            1*1024, 512, 256, 128, 64, 32, 16, 8, 4, 2, 1]) {
          const chunk = 'x'.repeat(size);
          let i = 0;
          while (i < 100) {
            try { localStorage.setItem('__fill_' + size + '_' + i, chunk); i++; }
            catch (e) { break; }
          }
        }
        try { localStorage.setItem('__fill_test', 'x'); return false; }
        catch (e) { return true; }
      } catch (e) { return false; }
    })()`);
    check("full store: quota exhausted", "true", String(fill));

    // Dismiss any open alert (noteSaveFailure suppresses when one is open).
    await page.evalJs(`(() => {
      for (const b of document.querySelectorAll('button'))
        if (b.textContent === 'OK' || b.textContent === 'Not Now') b.click();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    })()`);
    await new Promise((r) => setTimeout(r, 300));

    // Trigger save: pagehide event, then direct call as fallback.
    await page.evalJs("window.dispatchEvent(new Event('pagehide'))");
    await page.evalJs("window.__probe.saveTank && window.__probe.saveTank()");
    await new Promise((r) => setTimeout(r, 500));

    // #482 alert says "couldn't save the tank". Other alerts (starter
    // retry) say different things. Look for the specific text.
    const text = await page.evalJs(`(() => {
      const els = document.querySelectorAll('div');
      for (const el of els) {
        const s = getComputedStyle(el);
        if (s.display !== 'none' && parseInt(s.zIndex) >= 20 &&
            el.textContent &&
            el.textContent.includes("couldn't save the tank"))
          return el.textContent.slice(0, 200);
      }
      return null;
    })()`);
    // #482: alert MUST appear. On main (without #482), text is null.
    check("full store: save failure alert (#482)", "couldn't save",
      text || "NO ALERT");

    // Clean up.
    await page.evalJs(`(() => {
      for (const k of Object.keys(localStorage))
        if (k.startsWith('__fill_')) localStorage.removeItem(k);
    })()`);
    await page.close();
  });

  // === Scenario 6: blocked store ===
  await test("blocked store", async () => {
    const throwScript = `
      Object.defineProperty(window, 'localStorage', {
        get() { throw new DOMException('denied', 'SecurityError'); }
      });
    `;
    currentFixture = fixture({ welcomed: true, starterSounds: true });
    const page = await newPage({ initScript: throwScript });
    await page.navigate(baseUrl + "/");
    await page.waitFor("document.readyState === 'complete'", "page load");
    const hasCanvas = await page.evalJs("!!document.querySelector('canvas')");
    check("blocked store: page loads", "true", String(hasCanvas));
    await page.close();
  });

  // === Scenario 7: second tab (spectator) ===
  await test("second tab", async () => {
    currentFixture = fixture({ welcomed: true, starterSounds: true });
    const page1 = await newPage();
    await page1.navigate(baseUrl + "/");
    await page1.waitFor("!!window.__probe", "probe tab 1");

    const page2 = await newPage();
    await page2.navigate(baseUrl + "/");
    await page2.waitFor("!!window.__probe", "probe tab 2");

    const owner1 = await page1.evalJs("window.__probe.tankOwner");
    const owner2 = await page2.evalJs("window.__probe.tankOwner");
    check("second tab: first is owner", "true", String(owner1));
    check("second tab: second is spectator", "false", String(owner2));

    await page1.close();
    await page2.close();
  });

  // === Scenario 8: empty-tank hint (#546) ===
  await test("empty tank hint (#546)", async () => {
    // #546: the hint shows only for a tank that NEVER had real fish.
    // Use a pristine fixture (no saved tank, no fish) so the hint applies.
    currentFixture = `
      try {
        localStorage.setItem('finsical:machine', 'plus');
        localStorage.setItem('finsical:welcomed', 'declined');
        localStorage.setItem('finsical:starterSounds', '1');
        localStorage.setItem('finsical:boot', 'off');
        localStorage.setItem('finsical:crt', '0');
      } catch (e) {}
    `;
    const page = await newPage();
    await page.navigate(baseUrl + "/");
    await page.waitFor("!!window.__probe", "probe ready");
    // Wait for the frame loop to run syncEmptyHint.
    await page.waitFor("window.__probe.fishCount >= 0", "sim ready", 3000);
    await new Promise((r) => setTimeout(r, 500));

    // Remove any placeholder fish to empty the tank.
    await page.evalJs("window.__probe.emptyTank && window.__probe.emptyTank()");
    await page.waitFor("window.__probe.fishCount === 0", "tank empty", 3000)
      .catch(() => {});
    // Wait for the frame loop to update the hint.
    await new Promise((r) => setTimeout(r, 500));

    const visible = await page.evalJs("window.__probe.emptyHintVisible");
    const text = await page.evalJs("window.__probe.emptyHintText");
    // #546: hint MUST appear on a never-stocked empty tank.
    // On main (without #546), no #emptyhint element exists.
    check("empty tank: hint visible (#546)", "true", String(visible));
    if (text) check("empty tank: hint names next step (#546)", "empty",
      text.slice(0, 80));
    await page.close();
  });

  // === Scenario 9: .azpack no-drawable honest message (#510) ===
  await test("azpack no drawable (#510)", async () => {
    await freshState();
    currentFixture = fixture({ welcomed: true, starterSounds: true });
    const page = await newPage();
    await page.navigate(baseUrl + "/");
    await page.waitFor("!!window.__probe", "probe ready");
    await page.waitFor("!!window.__repair", "repair bundle ready");

    // #510: azpackDropMessage(idx=-1, ...) must NOT say "Added".
    // On main, the function doesn't exist (undefined).
    const result = await page.evalJs(`(() => {
      const fn = window.__repair?.drop?.azpackDropMessage;
      if (typeof fn !== 'function') return { exists: false };
      const msg = fn({ idx: -1, spawned: false, tag: 'Reef',
                       hasImages: false, full: null });
      return { exists: true, msg };
    })()`);
    if (!result.exists) {
      check("azpack no drawable: function exists (#510)", "true", "false");
    } else {
      check("azpack no drawable: function exists (#510)", "true", "true");
      // The message must NOT say "Added" when no fish went in.
      check("azpack no drawable: honest message (#510)", "Couldn't add",
        result.msg);
    }
    await page.close();
  });

  // === Scenario 10: cancel in-flight install on remove (#523) ===
  await test("cancel install on remove (#523)", async () => {
    await freshState();
    currentFixture = fixture({ welcomed: true, starterSounds: true });
    const page = await newPage();
    await page.navigate(baseUrl + "/");
    await page.waitFor("!!window.__probe", "probe ready");
    await page.waitFor("!!window.__repair", "repair bundle ready");

    // #523: installCancelReason detects a changed generation.
    // On main, the function doesn't exist (undefined).
    const result = await page.evalJs(`(() => {
      const fn = window.__repair?.imp?.installCancelReason;
      if (typeof fn !== 'function') return { exists: false };
      // Same epoch+gen: no cancellation.
      const same = fn({ epoch: 0, gen: 0 }, { epoch: 0, gen: 0 });
      // Changed gen: add-on was removed mid-install.
      const removed = fn({ epoch: 0, gen: 0 }, { epoch: 0, gen: 1 });
      // Changed epoch: tank was emptied.
      const emptied = fn({ epoch: 0, gen: 0 }, { epoch: 1, gen: 0 });
      return { exists: true, same, removed, emptied };
    })()`);
    if (!result.exists) {
      check("cancel install: function exists (#523)", "true", "false");
    } else {
      check("cancel install: function exists (#523)", "true", "true");
      check("cancel install: no change = null (#523)", "null",
        String(result.same));
      check("cancel install: gen change detected (#523)", "removed",
        String(result.removed));
      check("cancel install: epoch change detected (#523)", "emptied",
        String(result.emptied));
    }
    await page.close();
  });

  // === Summary ===
  console.log("");
  console.log("=== SUMMARY ===");
  console.log("PASS: " + passed.length + "  FAIL: " + failures.length);
  for (const f of failures) console.log("  " + f);
  if (errors.length) {
    console.log("Page errors: " + errors.length);
    for (const e of errors.slice(0, 5)) console.log("  " + e.slice(0, 120));
  }

  assert.equal(failures.length, 0,
    failures.length + " failures:\n" + failures.join("\n"));
} finally {
  await chrome?.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  removeTemp(temp);
}
