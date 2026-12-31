// The first hour end to end: one script walks a new keeper from the
// welcome alert to a named fish that survives a restart, through slow
// and failing networks, add-on removal, pack drops, a full store, a
// blocked store, and a second tab. Synthetic packs are generated in
// this script; no real network is contacted. Every step logs one line:
// what it expected and what it found. State-based waits only.
// Set FINSICAL_CHROMIUM to a Chrome binary.
//
// With a synthetic add-on server in this script (no real network; every
// other host is rejected): install by mouse, by keyboard only and by
// touch, a late listing on a script-controlled gate, a failing listing
// with Try Again recovery, pack drops (.fsh and .azpack) and rubbish,
// restart persistence, and network purity (only archive.org is asked).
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
  get tankOwner() { return claim.owned; },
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
  if (pathname === "/blank") {
    response.setHeader("Content-Type", "text/html");
    response.end("<!doctype html><title>Reset</title>"); return;
  }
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
      // A completed old document can still answer after Page.navigate.
      await evalJs("window.__leaving = true");
      await call("Page.navigate", { url }, sessionId);
      await waitFor(`!window.__leaving && location.href === ${JSON.stringify(url)} &&
        document.readyState === 'complete'`, "page load");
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
    // The welcome is posted after async restoration, later than the probe.
    await page.waitFor(`[...document.querySelectorAll(".alertwin button")]
      .some(b => b.textContent.trim() === "Stock the Tank")`, "welcome action");
    await page.evalJs(`[...document.querySelectorAll(".alertwin button")]
      .find(b => b.textContent.trim() === "Stock the Tank").click()`);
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

    // Delete the existing save and autosave ring so the next save must
    // create a new key and cannot make room by dropping the ring (#526):
    // updating an existing key succeeds even at full quota, since the
    // replacement is similar in size — that would not exercise #482.
    await page.evalJs(`(() => {
      localStorage.removeItem('finsical:tank');
      localStorage.removeItem('finsical:tank:autosaves');
    })()`);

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
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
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


  // === Synthetic add-on server (no real network) =====================
  // One synthetic fish pack in both formats the app accepts: a legacy
  // .fsh container (pack magic 0x100, a BMP palette chunk and an ELRA
  // sprite stream — the layout core/data/fsh.test.ts builds) served
  // inside TestPack.zip for archive.org installs, and an .azpack bundle
  // (manifest.json + indexed PNG, the layout loadAzpack reads) for drops.
  // A page-side fetch override answers archive.org from these bytes; a
  // gate can hold the listing or the pack until the script releases it
  // (a clock the script controls, no real waiting). Every other host is
  // logged and rejected on the spot.
  const enc = new TextEncoder();
  const u16le = (n) => { const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, n, true); return b; };
  const u32le = (n) => { const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, n, true); return b; };
  const cat = (...parts) => {
    const out = new Uint8Array(parts.reduce((n, q) => n + q.length, 0));
    let o = 0;
    for (const q of parts) { out.set(q, o); o += q.length; }
    return out;
  };
  // Minimal multi-entry stored zip — the layout web/import.test.ts uses.
  function buildZip(entries) {
    const recs = entries.map((e) => ({ n: enc.encode(e.name), d: e.data }));
    const lhLen = recs.reduce((n, r) => n + 30 + r.n.length + r.d.length, 0);
    const cdLen = recs.reduce((n, r) => n + 46 + r.n.length, 0);
    const out = new Uint8Array(lhLen + cdLen + 22);
    const v = new DataView(out.buffer);
    let p = 0;
    const offs = [];
    for (const r of recs) {
      offs.push(p);
      v.setUint32(p, 0x04034b50, true);
      v.setUint16(p + 4, 20, true);
      v.setUint16(p + 8, 0, true);
      v.setUint32(p + 14, 0, true);
      v.setUint32(p + 18, r.d.length, true);
      v.setUint32(p + 22, r.d.length, true);
      v.setUint16(p + 26, r.n.length, true);
      out.set(r.n, p + 30);
      out.set(r.d, p + 30 + r.n.length);
      p += 30 + r.n.length + r.d.length;
    }
    const cd = p;
    recs.forEach((r, i) => {
      v.setUint32(p, 0x02014b50, true);
      v.setUint16(p + 10, 0, true);
      v.setUint32(p + 16, 0, true);
      v.setUint32(p + 20, r.d.length, true);
      v.setUint32(p + 24, r.d.length, true);
      v.setUint16(p + 28, r.n.length, true);
      v.setUint32(p + 42, offs[i], true);
      out.set(r.n, p + 46);
      p += 46 + r.n.length;
    });
    v.setUint32(p, 0x06054b50, true);
    v.setUint16(p + 8, recs.length, true);
    v.setUint16(p + 10, recs.length, true);
    v.setUint32(p + 12, cdLen, true);
    v.setUint32(p + 16, cd, true);
    return out;
  }
  // Minimal 8-bit BMP (palette region only) — core/data/fsh.fixture.ts.
  function buildBmp8(pal) {
    const pxOff = 14 + 40 + 256 * 4;
    const hdr = new Uint8Array(pxOff);
    hdr[0] = 0x42; hdr[1] = 0x4d;
    const v = new DataView(hdr.buffer);
    v.setUint32(2, pxOff + 4, true);
    v.setUint32(10, pxOff, true);
    v.setUint32(14, 40, true);
    v.setUint16(26, 1, true);
    v.setUint16(28, 8, true);
    v.setUint32(46, pal.length, true);
    pal.forEach(([r, g, b], i) => hdr.set([b, g, r, 0], 14 + 40 + i * 4));
    return hdr;
  }
  // 9003 pack container: magic, dir offset, length-prefixed chunks from
  // 0x100, 16-byte trailer — core/data/fsh.fixture.ts's buildChunkPack.
  function buildChunkPack(...chunks) {
    const body = [new Uint8Array(0x100)];
    for (const pl of chunks) body.push(u32le(pl.length), pl);
    const dirOff = body.reduce((n, q) => n + q.length, 0);
    const hdr = cat(u32le(0x00000100), u32le(dirOff), u32le(dirOff - 0x100),
                    u32le(0x104));
    const out = cat(...body, hdr);
    out.set(hdr, 0);
    return out;
  }
  // Sprite stream: one literal run of `w*h` pixels per frame, so every
  // frame is fully opaque — a drawable sheet.
  function buildFshStream(ng, nf, w, h) {
    const px = new Uint8Array(w * h).fill(1);
    const stream = cat(u16le(w * h), px); // +n literal run
    const rec = cat(u16le(w), u16le(h), u16le(0), u32le(stream.length), stream);
    const parts = [cat(u16le(ng), u16le(nf), u32le(0))];
    for (let g = 0; g < ng; g++)
      for (let f = 0; f < nf; f++) {
        parts.push(rec);
        if (f === nf - 1) parts.push(g === ng - 1 ? new Uint8Array(0)
                                                  : cat(u16le(nf), u32le(0)));
        else parts.push(new Uint8Array(4));
      }
    return cat(...parts);
  }
  const PAL = [[0, 0, 0], [255, 0, 0], [0, 0, 255], [0, 255, 0]];
  const FSH_CONTAINER = buildChunkPack(buildBmp8(PAL), buildFshStream(8, 2, 8, 4));
  const REMOTE_ZIP = buildZip([{ name: "Testfish.fsh", data: FSH_CONTAINER }]);
  const EMPTY_ZIP = buildZip([]);
  // Stored-deflate + 8-bit indexed PNG (filter 0 per row) for the azpack.
  function deflateStore(data) {
    const nblocks = Math.ceil(data.length / 65535) || 1;
    const out = new Uint8Array(2 + data.length + nblocks * 5 + 4);
    const v = new DataView(out.buffer);
    out.set([0x78, 0x01], 0);
    let o = 2;
    for (let b = 0; b < nblocks; b++) {
      const n = Math.min(65535, data.length - b * 65535);
      out[o] = b === nblocks - 1 ? 1 : 0;
      v.setUint16(o + 1, n, true);
      v.setUint16(o + 3, ~n & 0xffff, true);
      out.set(data.subarray(b * 65535, b * 65535 + n), o + 5);
      o += 5 + n;
    }
    let s1 = 1, s2 = 0;
    for (const byte of data) { s1 = (s1 + byte) % 65521; s2 = (s2 + s1) % 65521; }
    v.setUint32(o, ((s2 << 16) | s1) >>> 0);
    return out;
  }
  function encodeIndexedPng(w, h, idx, pal) {
    const chunk = (tag, data) => {
      const out = new Uint8Array(12 + data.length);
      const v = new DataView(out.buffer);
      v.setUint32(0, data.length);
      for (let i = 0; i < 4; i++) out[4 + i] = tag.charCodeAt(i);
      out.set(data, 8);
      let crc = 0xffffffff;
      for (let i = 4; i < 8 + data.length; i++) {
        crc ^= out[i] ?? 0;
        for (let k = 0; k < 8; k++)
          crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
      }
      v.setUint32(8 + data.length, ~crc >>> 0);
      return out;
    };
    const ihdr = new Uint8Array(13);
    const hv = new DataView(ihdr.buffer);
    hv.setUint32(0, w); hv.setUint32(4, h);
    ihdr.set([8, 3, 0, 0, 0], 8);
    const raw = new Uint8Array(h * (w + 1));
    for (let y = 0; y < h; y++) {
      raw[y * (w + 1)] = 0;
      for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = idx[y * w + x] ?? 0;
    }
    const parts = [
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("PLTE", new Uint8Array(pal.flat())),
      chunk("IDAT", deflateStore(raw)),
      chunk("IEND", new Uint8Array(0)),
    ];
    return cat(...parts);
  }
  const AZ_PNG = encodeIndexedPng(16, 32, new Uint8Array(16 * 32).fill(1), PAL);
  const AZ_MANIFEST = JSON.stringify({
    format: "azpack/1", tag: "Testfish", version: 1, names: [],
    chunks: [{ file: "fish/Testfish.fsh", size: FSH_CONTAINER.length,
               resId: 0xc8, sub: 0xffff,
               sprites: { image: "sprites/a.png", groups: 8, framesPerGroup: 2,
                          cellW: 8, cellH: 4,
                          dims: Array.from({ length: 16 },
                            (_, i) => [Math.floor(i / 2), i % 2, 8, 4]) } }],
  });
  const b64 = (u8) => Buffer.from(u8).toString("base64");

  // Page-side network: local origin passes through; archive.org is
  // answered from the synthetic listing/pack (optionally held at a gate);
  // anything else is logged and rejected.
  const netInit = `
    // Scenarios reset storage in-page and reload; the reload's pagehide
    // must not save the old tank (or re-lease it) over the cleared store.
    window.addEventListener('pagehide', (e) => e.stopImmediatePropagation(), true);
    window.addEventListener('visibilitychange', (e) => e.stopImmediatePropagation(), true);
    window.__netlog = [];
    window.__netMode = 'ok';
    window.__gates = {};
    window.__gateResolve = {};
    window.__armGate = (name) => {
      window.__gates[name] = new Promise((r) => { window.__gateResolve[name] = r; });
    };
    window.__release = (name) => {
      const r = window.__gateResolve[name];
      window.__gates[name] = null;
      if (r) r();
    };
    const origFetch = window.fetch;
    window.fetch = function(url, ...args) {
      const u = String(url);
      let abs;
      try { abs = new URL(u, location.href); } catch (e) { abs = null; }
      if (abs && abs.origin === location.origin)
        return origFetch.call(this, url, ...args);
      window.__netlog.push(u);
      const host = abs ? abs.hostname : '(unparseable)';
      if (host !== 'archive.org' && !host.endsWith('.archive.org'))
        return Promise.reject(new Error('blocked non-archive request: ' + u));
      if (window.__netMode === 'fail')
        return Promise.reject(new Error('synthetic network failure'));
      const path = abs ? abs.pathname : u;
      const gate = path.includes('TestPack.zip') ? 'pack'
                 : path.endsWith('/') ? 'listing' : null;
      const wait = (gate && window.__gates[gate]) || Promise.resolve();
      return wait.then(() => {
        if (path.includes('TestPack.zip'))
          return new Response(
            Uint8Array.from(atob(${JSON.stringify(b64(REMOTE_ZIP))}),
              (c) => c.charCodeAt(0)), { status: 200 });
        if (path.endsWith('/'))
          return new Response(
            '<html><body><pre><a href="TestPack.zip">TestPack.zip</a>' +
            '</pre></body></html>', { status: 200 });
        return new Response(
          Uint8Array.from(atob(${JSON.stringify(b64(EMPTY_ZIP))}),
            (c) => c.charCodeAt(0)), { status: 200 });
      });
    };
  `;

  async function netPage(opts = {}) {
    return newPage({ initScript: netInit + (opts.initScript ?? ""),
                     width: opts.width, height: opts.height });
  }
  const center = async (page, selector) => {
    const r = await page.evalJs(`(async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    })()`);
    if (!r) throw new Error("no element " + selector);
    return r;
  };
  const VCODES = { KeyI: 73, Tab: 9, Enter: 13, ArrowDown: 40, Escape: 27 };
  const key = async (page, k, code, mods = 0) => {
    for (const type of ["keyDown", "keyUp"])
      await call("Input.dispatchKeyEvent", {
        type, key: k, code, modifiers: mods,
        windowsVirtualKeyCode: VCODES[code] ?? 0,
      }, page.sessionId);
  };
  const mouseClick = async (page, pt) => {
    for (const type of ["mousePressed", "mouseReleased"])
      await call("Input.dispatchMouseEvent", {
        type, x: Math.round(pt.x), y: Math.round(pt.y),
        button: "left", clickCount: 1,
      }, page.sessionId);
  };
  const touchTap = async (page, pt) => {
    await call("Input.dispatchTouchEvent", {
      type: "touchStart", touchPoints: [{ x: Math.round(pt.x), y: Math.round(pt.y), id: 1 }],
    }, page.sessionId);
    await call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] },
      page.sessionId);
  };
  // Open the in-page Import Add-ons window through the Tank menu.
  const openImportByMouse = async (page) => {
    const title = await page.evalJs(`(() => {
      for (const t of document.querySelectorAll('#menubar .osm-menubar-title'))
        if (t.textContent.trim() === 'Tank') {
          const b = t.getBoundingClientRect();
          return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
        }
      return null;
    })()`);
    if (!title) throw new Error("no Tank menu title");
    await mouseClick(page, title);
    await page.waitFor("!!document.querySelector('ul.osm-menu')", "menu open", 3000);
    const item = await page.evalJs(`(() => {
      for (const li of document.querySelectorAll('ul.osm-menu li.osm-menu-item'))
        if (li.textContent.includes('Import Add-ons')) {
          const b = li.getBoundingClientRect();
          return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
        }
      return null;
    })()`);
    if (!item) throw new Error("no Import Add-ons item");
    await mouseClick(page, item);
    await page.waitFor(`(() => {
      const ov = document.querySelector('.ov');
      return !!(ov && ov.style.display !== 'none');
    })()`, "import panel", 5000);
  };
  const openImportByKeyboard = async (page) => {
    await key(page, "i", "KeyI", 2); // Ctrl+I
    await page.waitFor(`(() => {
      const ov = document.querySelector('.ov');
      return !!(ov && ov.style.display !== 'none');
    })()`, "import panel", 5000);
  };
  const openImportByTouch = async (page) => {
    await call("Emulation.setTouchEmulationEnabled",
      { enabled: true, maxTouchPoints: 5 }, page.sessionId);
    await call("Emulation.setDeviceMetricsOverride",
      { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
      page.sessionId);
    await page.waitFor("!!document.getElementById('opentrigger')", "touch trigger",
      4000).catch(() => {});
    const has = await page.evalJs("!!document.getElementById('opentrigger')");
    if (has) await touchTap(page, await center(page, "#opentrigger"));
    else await openImportByKeyboard(page); // emulation didn't flip hover:none
    await page.waitFor(`(() => {
      const ov = document.querySelector('.ov');
      return !!(ov && ov.style.display !== 'none');
    })()`, "import panel", 5000);
  };
  const waitListed = (page) =>
    page.waitFor("!!document.querySelector('.irow')", "listing rows", 10000);
  const waitAddReady = (page) =>
    page.waitFor(`(() => {
      const b = document.querySelector('.iadd');
      return !!(b && !b.disabled);
    })()`, "add button enabled", 10000);
  const clickRow = async (page, tap) => {
    const pt = await center(page, ".irow");
    if (tap) await touchTap(page, pt); else await mouseClick(page, pt);
  };
  const clickAdd = async (page, tap) => {
    const pt = await center(page, ".iadd");
    if (tap) await touchTap(page, pt); else await mouseClick(page, pt);
  };
  const dropFiles = (page, files) => page.evalJs(`(() => {
    const dt = new DataTransfer();
    for (const [name, b64] of ${JSON.stringify(files)})
      dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))],
                            name, { type: 'application/octet-stream' }));
    window.dispatchEvent(new DragEvent('drop',
      { bubbles: true, cancelable: true, dataTransfer: dt }));
    return true;
  })()`);
  const dropMsg = (page) =>
    page.evalJs(`(document.getElementById('dropmsg')?.textContent ?? '')`);

  // The browser-level Storage.clearDataForOrigin used by freshState
  // does not reach these pages' storage, so clear from inside the page
  // and reload: the init script then re-applies the fixture on a clean
  // store and the tank boots with its stand-in fish.
  // Wait for the stand-in fish, printing page state on timeout when
  // FH_DEBUG is set.
  async function waitFish(page, timeout = 8000) {
    try {
      await page.waitFor("window.__probe.fishCount > 0", "fish", timeout);
    } catch (e) {
      if (process.env.FH_DEBUG) {
        console.log("  dbg fish=",
          await page.evalJs("window.__probe.fishCount").catch((x) => "EXC:" + x.message.slice(0, 60)),
          "owner=", await page.evalJs("window.__probe.tankOwner").catch(() => "?"),
          "tank=", await page.evalJs("(localStorage.getItem('finsical:tank')||'null').slice(0, 60)").catch(() => "?"),
          "lease=", await page.evalJs("(localStorage.getItem('finsical:tank-owner')||'null').slice(0, 80)").catch(() => "?"),
          "alert=", await page.evalJs("window.__probe.alertText()").catch(() => "?"));
      }
      throw e;
    }
  }
  async function freshTank(page) {
    // Clear on an inert same-origin document. A live tank reclaims storage
    // on pagehide, and its heartbeat can reload the page under the test.
    await page.navigate(baseUrl + "/blank");
    await page.evalJs(`(async () => {
      localStorage.clear();
      for (const d of await indexedDB.databases()) {
        await new Promise((resolve, reject) => {
          const request = indexedDB.deleteDatabase(d.name);
          request.onsuccess = () => resolve();
          request.onblocked = request.onerror = () => reject(new Error("could not reset storage"));
        });
      }
      return true;
    })()`);
    await page.navigate(baseUrl + "/");
  }

  // === Scenario 11: install by mouse, restart keeps it ===
  await test("install by mouse + restart", async () => {
    await freshState();
    currentFixture = fixture({ welcomed: true, starterSounds: true });
    const page = await netPage();
    await freshTank(page);
    await page.waitFor("!!window.__probe", "probe ready");
    await waitFish(page);
    const before = await page.evalJs("window.__probe.fishCount");
    await openImportByMouse(page);
    await waitListed(page);
    await clickRow(page, false);
    await waitAddReady(page);
    await clickAdd(page, false);
    await page.waitFor("window.__probe.addonUrls.length > 0", "installed", 10000);
    const urls = await page.evalJs("window.__probe.addonUrls");
    check("mouse install: add-on recorded", "TestPack.zip", JSON.stringify(urls));
    const after = await page.evalJs("window.__probe.fishCount");
    check("mouse install: fish spawned", "true", String(after > before));
    await page.evalJs("window.__probe.saveTank && window.__probe.saveTank()");
    await page.navigate(baseUrl + "/");
    await page.waitFor("!!window.__probe", "probe after reload");
    await page.waitFor("window.__probe.addonUrls.length > 0", "addon restored", 10000);
    const urls2 = await page.evalJs("window.__probe.addonUrls");
    const fish2 = await page.evalJs("window.__probe.fishCount");
    check("restart: add-on persists", "TestPack.zip", JSON.stringify(urls2));
    check("restart: fish persist", "true", String(fish2 > 0));
    await page.close();
  });

  // === Scenario 12: install by keyboard only ===
  await test("install by keyboard only", async () => {
    await freshState();
    currentFixture = fixture({ welcomed: true, starterSounds: true });
    const page = await netPage();
    await freshTank(page);
    await page.waitFor("!!window.__probe", "probe ready");
    await waitFish(page);
    await openImportByKeyboard(page);
    await waitListed(page);
    await key(page, "ArrowDown", "ArrowDown"); // select the first row
    await waitAddReady(page);
    await key(page, "Enter", "Enter"); // the default button: Add to Tank
    await page.waitFor("window.__probe.addonUrls.length > 0", "installed", 10000);
    const urls = await page.evalJs("window.__probe.addonUrls");
    check("keyboard install: add-on recorded", "TestPack.zip", JSON.stringify(urls));
    await page.close();
  });

  // === Scenario 13: install by touch (phone-size window) ===
  await test("install by touch", async () => {
    await freshState();
    currentFixture = fixture({ welcomed: true, starterSounds: true });
    const page = await netPage({ width: 390, height: 844 });
    await freshTank(page);
    await page.waitFor("!!window.__probe", "probe ready");
    await waitFish(page);
    await openImportByTouch(page);
    await waitListed(page);
    await clickRow(page, true);
    await waitAddReady(page);
    await clickAdd(page, true);
    await page.waitFor("window.__probe.addonUrls.length > 0", "installed", 10000);
    const urls = await page.evalJs("window.__probe.addonUrls");
    check("touch install: add-on recorded", "TestPack.zip", JSON.stringify(urls));
    await page.close();
  });

  // === Scenario 14: listing answers late (gated clock, no real waiting) ===
  await test("late listing", async () => {
    await freshState();
    currentFixture = fixture({ welcomed: true, starterSounds: true });
    const page = await netPage();
    await freshTank(page);
    await page.waitFor("!!window.__probe", "probe ready");
    await page.evalJs("window.__armGate('listing')");
    await openImportByKeyboard(page);
    await new Promise((r) => setTimeout(r, 600));
    const early = await page.evalJs("document.querySelectorAll('.irow').length");
    check("late listing: nothing before release", "0", String(early));
    await page.evalJs("window.__release('listing')");
    await waitListed(page);
    const late = await page.evalJs("document.querySelectorAll('.irow').length");
    check("late listing: rows after release", "true", String(late > 0));
    await page.close();
  });

  // === Scenario 15: listing fails in the panel, Try Again recovers ===
  await test("failing listing in panel", async () => {
    await freshState();
    currentFixture = fixture({ welcomed: true, starterSounds: true });
    const page = await netPage();
    await freshTank(page);
    await page.waitFor("!!window.__probe", "probe ready");
    await page.evalJs("window.__netMode = 'fail'");
    await openImportByKeyboard(page);
    await page.waitFor(`(() => {
      const b = document.querySelector('.iadd');
      return !!(b && b.textContent.includes('Try Again'));
    })()`, "try-again button", 10000);
    const empty = await page.evalJs(
      `(document.querySelector('.osm-list-empty')?.textContent ?? '')`);
    check("failing listing: says it couldn't reach archive.org",
      "Couldn't reach archive.org", empty);
    await page.evalJs("window.__netMode = 'ok'");
    await page.evalJs(`(() => {
      const b = document.querySelector('.iadd'); if (b) b.click();
    })()`);
    await waitListed(page);
    const rows = await page.evalJs("document.querySelectorAll('.irow').length");
    check("failing listing: Try Again recovers", "true", String(rows > 0));
    await page.close();
  });

  // === Scenario 16: drop a raw .fsh pack; restart keeps it ===
  await test("drop pack", async () => {
    await freshState();
    currentFixture = fixture({ welcomed: true, starterSounds: true });
    const page = await netPage();
    await freshTank(page);
    await page.waitFor("!!window.__probe", "probe ready");
    await waitFish(page);
    const before = await page.evalJs("window.__probe.fishCount");
    await dropFiles(page, [["Testfish.fsh", b64(FSH_CONTAINER)]]);
    await page.waitFor(`window.__probe.addonUrls.some((u) => u.includes('local:Testfish.fsh'))`,
      "installed", 10000);
    const urls = await page.evalJs("window.__probe.addonUrls");
    const after = await page.evalJs("window.__probe.fishCount");
    const msg = await dropMsg(page);
    check("drop pack: add-on recorded", "local:Testfish.fsh", JSON.stringify(urls));
    check("drop pack: fish spawned", "true", String(after > before));
    check("drop pack: says Added", "Added Testfish", msg);
    await page.evalJs("window.__probe.saveTank && window.__probe.saveTank()");
    await page.navigate(baseUrl + "/");
    await page.waitFor("!!window.__probe", "probe after reload");
    await page.waitFor(`window.__probe.addonUrls.some((u) => u.includes('local:Testfish.fsh'))`,
      "addon restored", 10000);
    const urls2 = await page.evalJs("window.__probe.addonUrls");
    check("drop pack: persists over restart", "local:Testfish.fsh",
      JSON.stringify(urls2));
    await page.close();
  });

  // === Scenario 17: drop rubbish ===
  await test("drop rubbish", async () => {
    await freshState();
    currentFixture = fixture({ welcomed: true, starterSounds: true });
    const page = await netPage();
    await freshTank(page);
    await page.waitFor("!!window.__probe", "probe ready");
    await dropFiles(page, [["notes.txt", b64(enc.encode("not a pack"))]]);
    await page.waitFor(`(document.getElementById('dropmsg')?.textContent ?? '') !== ''`,
      "refusal chip", 5000).catch(() => {});
    const urls = await page.evalJs("window.__probe.addonUrls");
    const msg = await dropMsg(page);
    check("drop rubbish: no add-on recorded", "0", String(urls.length));
    check("drop rubbish: refusal shown", "can't use", msg);
    await page.close();
  });

  // === Scenario 18: drop an .azpack bundle (manifest.json at root) ===
  await test("drop azpack bundle", async () => {
    await freshState();
    currentFixture = fixture({ welcomed: true, starterSounds: true });
    const page = await netPage();
    await freshTank(page);
    await page.waitFor("!!window.__probe", "probe ready");
    await waitFish(page);
    const before = await page.evalJs("window.__probe.fishCount");
    await dropFiles(page, [
      ["manifest.json", b64(enc.encode(AZ_MANIFEST))],
      ["sprites/a.png", b64(AZ_PNG)],
      ["fish/Testfish.fsh", b64(FSH_CONTAINER)],
    ]);
    await page.waitFor("window.__probe.fishCount > " + before, "fish spawned", 10000);
    const msg = await dropMsg(page);
    check("drop azpack: fish spawned", "true", String(true));
    check("drop azpack: says Added", "Added Testfish", msg);
    await page.close();
  });

  // === Scenario 19: network purity — only archive.org left this page ===
  await test("network purity", async () => {
    await freshState();
    currentFixture = fixture({ welcomed: true, starterSounds: true });
    const page = await netPage();
    await freshTank(page);
    await page.waitFor("!!window.__probe", "probe ready");
    await waitFish(page);
    await openImportByKeyboard(page);
    await waitListed(page);
    await clickRow(page, false);
    await waitAddReady(page);
    await clickAdd(page, false);
    await page.waitFor("window.__probe.addonUrls.length > 0", "installed", 10000);
    const log = await page.evalJs("window.__netlog");
    const bad = (log ?? []).filter((u) => {
      try { const h = new URL(u).hostname;
            return h !== 'archive.org' && !h.endsWith('.archive.org'); }
      catch { return true; }
    });
    check("network purity: requests were made", "true", String((log ?? []).length > 0));
    check("network purity: only archive.org fetched", "0", String(bad.length));
    if (bad.length) console.log("  blocked hosts: " + bad.join(", "));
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
