// A death that happens inside runLife's catch-up (a long frame after the
// tank was hidden or asleep) must be in the diary BEFORE the pagehide
// save lands, or a quit at that moment loses the entry forever: the
// swimmer's "dead" transition is only journaled by the NEXT frame's
// tickSim. This script poisons nothing and waits for nothing: it starves
// the stand-in fish, runs one 3-hour runLife (one catch-up chunk), fires
// pagehide, and reads the journal back from localStorage.
// Set FINSICAL_CHROMIUM to a Chrome binary.
import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { findBrowser, removeTemp, startBrowser } from "./lib/browser.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const WEB = join(ROOT, "web");
const browser = findBrowser();
const probe = `
window.__probe = {
  sim: typeof sim !== 'undefined' ? sim : null,
  hooks: {
    runLife: typeof runLife !== 'undefined' ? runLife : null,
    tickSim: typeof tickSim !== 'undefined' ? tickSim : null,
    saveTank: typeof saveTank !== 'undefined' ? saveTank : null,
    journal: () => (typeof journal !== 'undefined' ? journal.map(e => e.event) : null),
  },
  get fishCount() { return window.__probe.sim ? window.__probe.sim.fish.length : -1; },
};
window.__realNow = Date.now.bind(Date);
window.__now = null;
Date.now = () => window.__now ?? window.__realNow();
`;
const contents = await readFile(join(WEB, "main.ts"), "utf8");
const bundle = buildSync({ stdin: { contents: contents + probe, resolveDir: WEB,
  sourcefile: "main.ts", loader: "ts" }, bundle: true, format: "iife", write: false }).outputFiles[0].text;
const fixture = `
try {
  localStorage.setItem('finsical:machine', 'plus');
  localStorage.setItem('finsical:boot', 'off');
  localStorage.setItem('finsical:crt', '0');
  localStorage.setItem('finsical:lighting', JSON.stringify({ mode: 'always', on: 8, off: 22, lamp: true }));
  localStorage.setItem('finsical:welcomed', 'declined');
  localStorage.setItem('finsical:starterSounds', '1');
} catch (e) {}
`;
const indexHtml = (await readFile(join(WEB, "index.html"), "utf8"));
const server = createServer(async (req, res) => {
  const p = new URL(req.url, "http://localhost").pathname;
  res.setHeader("Cache-Control", "no-store");
  if (p === "/bundle.js") { res.setHeader("Content-Type", "text/javascript"); res.end(bundle); return; }
  try {
    const f = join(WEB, "." + (p === "/" ? "/index.html" : p));
    const data = f.endsWith("index.html") ? indexHtml : await readFile(f);
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const temp = mkdtempSync(join(tmpdir(), "zz-death-"));
const chrome = startBrowser(browser, join(temp, "profile"));
const call = await chrome.connect((m) => {
  if (m.method === "Runtime.exceptionThrown")
    console.log("PAGE-ERR:", (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 200));
});
const { targetId } = await call("Target.createTarget", { url: "about:blank" });
const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true });
await call("Runtime.enable", {}, sessionId);
await call("Page.enable", {}, sessionId);
await call("Page.addScriptToEvaluateOnNewDocument", { source: fixture }, sessionId);
await call("Page.navigate", { url: baseUrl + "/" }, sessionId);
const evalJs = async (expression) => {
  const { result, exceptionDetails } = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
  if (exceptionDetails) throw new Error((exceptionDetails.exception?.description ?? exceptionDetails.text).slice(0, 300));
  return result.value;
};
const waitFor = async (expr, what, timeout = 8000) => {
  const dl = Date.now() + timeout;
  for (;;) {
    try { if (await evalJs(expr)) return; } catch (e) {
      if (!/context was destroyed/i.test(e.message)) throw e;
    }
    if (Date.now() > dl) throw new Error("timeout: " + what);
    await new Promise((r) => setTimeout(r, 50));
  }
};
await waitFor("!!window.__probe", "probe");
await waitFor("window.__probe.fishCount > 0", "fish");
console.log("fish:", await evalJs("window.__probe.fishCount"));

// Poison the tank, then let one frame's catch-up run: 1 h of tank time
// in a single runLife (the "night with the lid closed" catch-up).
const killed = await evalJs(`(() => {
  const p = window.__probe, a = p.sim.aquarium;
  const before = p.fishCount;
  for (const f of p.sim.fish) { f.life.health = 1; f.life.ate = 0; f.life.vitality = 0; } // one hit from death
  window.__now = window.__realNow() + 3 * 3600_000; // three hours later (one catch-up chunk)
  p.hooks.runLife(); // advanceLife + collectEvents, as frame() does
  return { before, minutesAfter: a.minutes,
           aquariumEvents: a.events.map(e => e.kind),
           dead: p.sim.fish.filter(f => f.state === 'dead').length,
           pendingDead: p.sim.events.filter(e => e.type === 'dead').length,
           healthAfter: p.sim.fish.map(f => f.life ? f.life.health : null),
           journal: p.hooks.journal() };
})()`);
console.log("after runLife:", JSON.stringify(killed));

// The lid closes right here: pagehide saves before any tickSim runs.
await evalJs("window.dispatchEvent(new Event('pagehide'))");
const savedJournal = await evalJs(`(() => {
  const raw = localStorage.getItem('finsical:tank');
  const s = raw ? JSON.parse(raw) : null;
  return s && s.journal ? s.journal.map(e => e.event) : [];
})()`);
const savedDeaths = (savedJournal ?? []).filter((e) => /died/i.test(e)).length;
console.log("journal in memory after runLife:", JSON.stringify(killed.journal));
console.log("journal in localStorage after pagehide:", JSON.stringify(savedJournal));
console.log("RESULT deaths-in-save-after-pagehide:", savedDeaths,
  "(fish dead:", killed.dead, ", dead events pending in sim:", killed.pendingDead + ")");

// What the next frame's tickSim would have added (too late for the save):
await evalJs("window.__probe.hooks.tickSim()");
console.log("journal in memory after tickSim:", JSON.stringify(await evalJs("window.__probe.hooks.journal()")));

const ok = killed.dead > 0 && savedDeaths > 0;
console.log(ok ? "PASS: death journaled before the pagehide save"
               : "FAIL: death missing from the pagehide save (journaled only at next tickSim)");
await chrome.close(); server.closeAllConnections();
await new Promise((r) => server.close(r)); removeTemp(temp);
process.exit(ok ? 0 : 1);
