// Name tags off sleeping fish end to end (the syncNameTags filter in
// main.ts): with Fish Names on, every awake fish wears a tag by day;
// when night falls and the fish sleep, no tag remains; when the lamp
// comes back on and the fish wake, the tags return. Real lighting
// changes through the page's own applyLighting, real frames between.
// Set FINSICAL_CHROMIUM to a Chrome/Chromium binary, as for
// verify-caustics. FINSICAL_ROOT points at another checkout's root for
// before/after runs; SHOTS saves screenshots with the TAG prefix.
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
const TAG = process.env.TAG ?? "nametags-sleep";
const browser = findBrowser();

const probe = `
window.__probe = { sim, setNames, applyLighting,
  get namesOn() { return namesOn; } };`;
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
const origFetch = window.fetch.bind(window);
window.fetch = (url, ...a) => String(url).includes("archive.org")
  ? Promise.reject(new Error("archive.org blocked in verify-nametags-sleep"))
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
  for (const [path, body, type] of [
    ["/bundle.js", bundle, "text/javascript"],
    ["/fixture.js", fixture, "text/javascript"],
    ["/osmium.css", osmiumCss, "text/css"],
    ["/app.css", appCss, "text/css"],
  ]) {
    if (pathname === path) {
      response.setHeader("Content-Type", type);
      response.end(body); return;
    }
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

const temp = mkdtempSync(join(tmpdir(), "finsical-nametags-sleep-"));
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
  const waitFor = async (expression, ms = 30000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      try { if (await evalJs(expression)) return true; } catch {}
      if (Date.now() > deadline) return false;
      await sleep(60);
    }
  };
  const shot = async (name) => {
    if (!SHOTS) return;
    const { data } = await call("Page.captureScreenshot", { format: "png" },
                                 sessionId);
    await writeFile(join(SHOTS, `${TAG}-${name}.png`),
                    Buffer.from(data, "base64"));
  };
  const tagCount = () => evalJs(
    "document.querySelectorAll('.nametag').length");
  const states = () => evalJs("__probe.sim.fish.map((f) => f.state)");
  const allAsleep = "__probe.sim.fish.length > 0 && " +
    "__probe.sim.fish.every((f) => f.state === 'sleep' || f.state === 'dead')";
  const anyAwake = "__probe.sim.fish.some((f) => f.state !== 'sleep'" +
    " && f.state !== 'dead')";

  await call("Page.navigate", { url }, sessionId);
  await waitFor("!!(window.__probe && document.querySelector('canvas#tank'))");
  await sleep(600);
  await evalJs("__probe.setNames(true)");
  await waitFor("document.querySelectorAll('.nametag').length > 0");
  await sleep(400);

  await test("by day every fish wears a tag", async () => {
    const fish = await evalJs("__probe.sim.fish.length");
    const tags = await tagCount();
    console.log(`  fish ${fish}, tags ${tags}, states ${JSON.stringify(await states())}`);
    assert.ok(fish > 0, "no fish in the starter tank");
    assert.equal(tags, fish, "not every awake fish is tagged");
    await shot("1000x760-day");
  });

  await test("at night no sleeping fish is marked", async () => {
    await evalJs("__probe.applyLighting({ lamp: false })");
    const slept = await waitFor(allAsleep);
    console.log(`  all asleep: ${slept}, states ${JSON.stringify(await states())}`);
    assert.ok(slept, "the fish did not fall asleep within 30 s");
    await sleep(500); // let a frame sync the tags
    const tags = await tagCount();
    console.log(`  tags at night: ${tags}`);
    await shot("1000x760-night");
    assert.equal(tags, 0, "sleeping fish still wear tags");
  });

  await test("the tags come back when the fish wake", async () => {
    await evalJs("__probe.applyLighting({ lamp: true })");
    const woke = await waitFor(anyAwake);
    console.log(`  any awake: ${woke}, states ${JSON.stringify(await states())}`);
    assert.ok(woke, "no fish woke within 30 s");
    const back = await waitFor("document.querySelectorAll('.nametag').length > 0",
                               10000);
    assert.ok(back, "no tag returned after waking");
    await sleep(300);
    await shot("1000x760-woke");
  });

  await test("the same holds at 340x330", async () => {
    await call("Emulation.setDeviceMetricsOverride", {
      width: 340, height: 330, deviceScaleFactor: 1, mobile: false,
    }, sessionId);
    await sleep(300);
    await evalJs("__probe.applyLighting({ lamp: false })");
    const slept = await waitFor(allAsleep);
    assert.ok(slept, "the fish did not fall asleep at 340x330");
    await sleep(500);
    const tags = await tagCount();
    await shot("340x330-night");
    assert.equal(tags, 0, "sleeping fish still wear tags at 340x330");
    await evalJs("__probe.applyLighting({ lamp: true })");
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
