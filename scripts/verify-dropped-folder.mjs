// A dropped .azpack folder has to come back after a restart with its
// fish in their own pictures. That needs a real browser: a folder drop,
// IndexedDB and a second launch on the same origin.
// Set FINSICAL_CHROMIUM to a Chrome/Chromium binary, as for verify-caustics.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { constants as HTTP } from "node:http2";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { buildSync } from "esbuild";
import { BROWSER_TIMEOUT_MS, findBrowser, removeTemp, startBrowser }
  from "./lib/browser.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const WEB = join(ROOT, "web");
assert.equal(typeof WebSocket, "function",
             "verify:dropped-folder needs Node.js 22+");
const browser = findBrowser();

// ---- a synthetic pack: one swim ring in one plain colour ---------------
const GROUPS = 8, CELL_W = 20, CELL_H = 40;
function pngChunk(tag, data) {
  const body = Buffer.concat([Buffer.from(tag, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}
/** Every cell is the colour with a transparent (index 0) border. */
function swimRing(colour) {
  const w = CELL_W, h = CELL_H * GROUPS;
  const raw = Buffer.alloc(h * (w + 1));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const cy = y % CELL_H;
      const inside = x > 1 && x < w - 2 && cy > 1 && cy < CELL_H - 2;
      raw[y * (w + 1) + 1 + x] = inside ? 1 : 0;
    }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header.set([8, 3, 0, 0, 0], 8); // 8-bit, indexed, no interlace
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("PLTE", Buffer.from([0, 0, 0, ...colour])),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}
/** A fish pack as tools/azpack.py writes it: the tag is the original
 *  file's type, the same in every fish pack; the fish is in `names`. */
function packFolder(fish, colour) {
  const manifest = {
    format: "azpack/1", tag: "XXXX", version: 1500,
    names: [{ resId: 200, name: fish }],
    chunks: [{ file: "ELRA_0128.bin", size: 0, resId: 128, sub: null,
      sprites: { image: "sprites/ring.png", groups: GROUPS,
        framesPerGroup: 1, cellW: CELL_W, cellH: CELL_H,
        dims: Array.from({ length: GROUPS },
                         (_, g) => [g, 0, CELL_W, CELL_H]) } }],
  };
  return { "manifest.json": Buffer.from(JSON.stringify(manifest))
             .toString("base64"),
           "sprites/ring.png": swimRing(colour).toString("base64") };
}
/** A picture folder as the converter writes it: no tag, no fish. */
function pictureFolder(name, colour) {
  const w = 320, h = 200, raw = Buffer.alloc(h * (w + 1), 1);
  for (let y = 0; y < h; y++) raw[y * (w + 1)] = 0;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header.set([8, 3, 0, 0, 0], 8);
  const picture = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("PLTE", Buffer.from([0, 0, 0, ...colour])),
    pngChunk("IDAT", deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0)),
  ]);
  const manifest = { format: "azpack/1", tag: "", version: 0, names: [],
    chunks: [{ file: `chunks/${name}.bin`, size: 0, resId: 1, sub: null,
               name, image: `images/${name}.png`, w, h }] };
  return { "manifest.json": Buffer.from(JSON.stringify(manifest))
             .toString("base64"),
           [`images/${name}.png`]: picture.toString("base64") };
}
const RED = [232, 48, 40], BLUE = [44, 96, 236];
const GREEN = [24, 160, 72], YELLOW = [240, 208, 40];
const ALPHA = packFolder("Alpha", RED), BETA = packFolder("Beta", BLUE);

// The production module is instrumented only inside the test bundle.
const probe = `
const __bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
window.__probe = {
  get tankOwner() { return claim.owned; },
  removeAddon, remapSheetIdx, packPut,
  emptyTank, useScenery,
  addons: () => installedAddons.map((a) => [a.inner, a.url, a.section]),
  /** Species and colour of each pack fish, in order of arrival; the
   *  colour is null for a stand-in. */
  fish: () => sim.fish.filter((f) => f.pack)
    .map((f) => {
      const image = sheetOf(f)?.frame(0, 0);
      return [f.species, image ? image.palette[
        image.idx[(image.h >> 1) * image.w + (image.w >> 1)]] : null];
    }),
  backdrop: () => backdropCv ? [...backdropCv.getContext("2d")
    .getImageData(10, 10, 1, 1).data].slice(0, 3) : null,
  said: () => document.getElementById("dropmsg").textContent,
  /** A folder drop, as walkEntry reads it. */
  dropFolder: (name, files) => {
    const dirs = new Map([["", { name, files: [], dirs: [] }]]);
    const dirOf = (path) => {
      if (dirs.has(path)) return dirs.get(path);
      const cut = path.lastIndexOf("/");
      const dir = { name: path.slice(cut + 1), files: [], dirs: [] };
      dirOf(path.slice(0, Math.max(0, cut))).dirs.push(dir);
      dirs.set(path, dir);
      return dir;
    };
    for (const [path, b64] of Object.entries(files)) {
      const cut = path.lastIndexOf("/");
      dirOf(path.slice(0, Math.max(0, cut))).files
        .push(new File([__bytes(b64)], path.slice(cut + 1)));
    }
    const entryOf = (dir) => ({ isDirectory: true, name: dir.name,
      createReader: () => {
        let read = false;
        return { readEntries: (done) => {
          const batch = read ? [] : [...dir.dirs.map(entryOf),
            ...dir.files.map((f) => ({ isFile: true, name: f.name,
                                       file: (take) => take(f) }))];
          read = true;
          done(batch);
        } };
      } });
    const entry = entryOf(dirs.get(""));
    const transfer = new DataTransfer();
    transfer.items.add(new File([], name));
    DataTransferItem.prototype.webkitGetAsEntry = () => entry;
    window.dispatchEvent(new DragEvent("drop",
      { dataTransfer: transfer, bubbles: true, cancelable: true }));
  },
};`;
const contents = await readFile(join(WEB, "main.ts"), "utf8");
const bundle = buildSync({
  stdin: { contents: contents + probe, resolveDir: WEB,
           sourcefile: "main.ts", loader: "ts" },
  bundle: true, format: "iife", write: false,
}).outputFiles[0].text;

// A quiet starting state: no boot parade, no welcome, no starter sounds.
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
const indexHtml = (await readFile(join(WEB, "index.html"), "utf8"))
  .replace('<script src="bundle.js">',
           '<script src="fixture.js"></script><script src="bundle.js">');
assert.notEqual(indexHtml.indexOf("fixture.js"), -1,
                "index.html no longer loads bundle.js directly");
const osmiumCss =
  await readFile(join(ROOT, "node_modules/osmium-ui/osmium.css"));
const served = new Map([
  ["/bundle.js", ["text/javascript", bundle]],
  ["/fixture.js", ["text/javascript", fixture]],
  ["/osmium.css", ["text/css", osmiumCss]],
  ["/", ["text/html", indexHtml]],
  ["/index.html", ["text/html", indexHtml]],
]);
const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, "http://localhost").pathname;
  response.setHeader("Cache-Control", "no-store");
  const known = served.get(pathname);
  if (known) {
    response.setHeader("Content-Type", known[0]);
    response.end(known[1]); return;
  }
  const file = resolve(WEB, "." + pathname);
  if (!file.startsWith(WEB + "/")) {
    response.writeHead(HTTP.HTTP_STATUS_FORBIDDEN); response.end(); return;
  }
  try {
    const data = await readFile(file);
    response.setHeader("Content-Type",
      types[extname(file)] ?? "application/octet-stream");
    response.end(data);
  } catch { response.writeHead(HTTP.HTTP_STATUS_NOT_FOUND); response.end(); }
});

const temp = mkdtempSync(join(tmpdir(), "finsical-dropped-folder-"));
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
  const { targetId } = await call("Target.createTarget",
                                  { url: "about:blank" });
  const { sessionId } = await call("Target.attachToTarget",
                                   { targetId, flatten: true });
  await call("Runtime.enable", {}, sessionId);
  const evalJs = async (expression) => {
    const { result, exceptionDetails } = await call("Runtime.evaluate", {
      expression, returnByValue: true, awaitPromise: true }, sessionId);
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
        // A poll can race the navigation; application errors fail.
        if (!/Cannot find (?:default execution )?context|Execution context was destroyed/i
            .test(error.message)) throw error;
      }
      if (Date.now() > deadline)
        throw new Error("timed out waiting for: " + expression);
      await sleep(25);
    }
  };
  // Stored folders restore after the page is up, so each test waits for
  // the pictures themselves.
  const launch = async () => {
    await evalJs("window.__probe && (window.__probe.old = true)");
    await call("Page.navigate", { url }, sessionId);
    await waitFor("!!window.__probe && !window.__probe.old && " +
                  "!!document.querySelector('#shell image')");
    assert.equal(await evalJs("__probe.tankOwner"), true);
  };
  const fish = () => evalJs("__probe.fish()");
  const addons = () => evalJs("__probe.addons()");
  const alerts = () => evalJs(
    "[...document.querySelectorAll('.alerttext')].map((e) => e.textContent)");
  /** Drop a folder and wait for the sentence that ends the drop. */
  const drop = async (folder, files) => {
    await evalJs("document.getElementById('dropmsg').textContent = ''");
    await evalJs(`__probe.dropFolder(${JSON.stringify(folder)}, ` +
                 `${JSON.stringify(files)})`);
    await waitFor("__probe.said().startsWith('Added ')");
    return evalJs("__probe.said()");
  };
  const settled = (expected) => waitFor(
    `JSON.stringify(__probe.fish()) === ${JSON.stringify(JSON.stringify(expected))}`);

  await launch();
  await test("a folder is listed and its fish named after the folder",
    async () => {
      assert.equal(await drop("NeonTetra.azpack", ALPHA), "Added NeonTetra.");
      await settled([["NeonTetra", RED]]);
      assert.deepEqual((await addons()).map(([name, , kind]) => [name, kind]),
                       [["NeonTetra", "fish"]]);
      await evalJs("__probe.emptyTank()");
      await settled([]);
    });

  await test("two packs in same-named folders keep their own pictures",
    async () => {
      await drop("out", ALPHA);
      await drop("out", BETA);
      await settled([["out", RED], ["out", BLUE]]);
      const urls = (await addons()).map(([, u]) => u);
      assert.equal(new Set(urls).size, 2, "the packs share one key");
    });

  // Another add-on that lands on a restore retry rebinds every fish.
  await test("a rebind later in the session leaves the pictures", async () => {
    await evalJs("__probe.remapSheetIdx()");
    assert.deepEqual(await fish(), [["out", RED], ["out", BLUE]]);
  });

  await test("after a restart the fish wear the same pictures", async () => {
    await launch();
    await settled([["out", RED], ["out", BLUE]]);
    assert.deepEqual(await alerts(), []);
  });

  await test("a damaged copy is named once and spares the other pack",
    async () => {
      const [, beta] = (await addons())[1];
      await evalJs(`__probe.packPut(${JSON.stringify(beta)}, ` +
                   "new Uint8Array(100))");
      await launch();
      await waitFor("!!document.querySelector('.alerttext')");
      const said = await alerts();
      assert.equal(said.length, 1, JSON.stringify(said));
      assert.match(said[0], /can't read the stored copy of out\./);
      await settled([["out", RED], ["out", null]]);
      await evalJs("document.querySelector('.alertwin button').click()");
      await waitFor("!document.querySelector('.alerttext')");
    });

  await test("dropping the folder again brings the pictures back",
    async () => {
      await drop("out", BETA);
      await settled([["out", RED], ["out", BLUE], ["out", BLUE]]);
      assert.equal((await addons()).length, 2, "a third add-on appeared");
      await launch();
      await settled([["out", RED], ["out", BLUE], ["out", BLUE]]);
      assert.deepEqual(await alerts(), []);
    });

  await test("a folder's backdrop is the choice, as after any other drop",
    async () => {
      await evalJs("__probe.emptyTank()");
      await drop("Reef", pictureFolder("reef", GREEN));
      assert.deepEqual(await evalJs("__probe.backdrop()"), GREEN);
      const [name, reef, kind] = (await addons())[0];
      assert.deepEqual([name, kind], ["Reef", "backgrounds"]);
      await evalJs(`__probe.useScenery(${JSON.stringify(reef)})`);
      await drop("Dunes", pictureFolder("dunes", YELLOW));
      assert.deepEqual(await evalJs("__probe.backdrop()"), YELLOW);
      await launch();
      await waitFor("!!__probe.backdrop()");
      await sleep(200); // the choice is applied once the launch is through
      assert.deepEqual(await evalJs("__probe.backdrop()"), YELLOW);
    });

  await test("Empty Tank while a folder is being stored wins", async () => {
    await evalJs("__probe.emptyTank()");
    await evalJs(`(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        if (String(key).startsWith("local:Late")) {
          IDBObjectStore.prototype.put = put;
          __probe.emptyTank();
          window.__emptied = true;
        }
        return put.call(this, value, key);
      };
      window.__emptied = false;
    })()`);
    await evalJs(`__probe.dropFolder("Late", ${JSON.stringify(ALPHA)})`);
    await waitFor("window.__emptied");
    await sleep(400);
    assert.deepEqual(await fish(), []);
    assert.deepEqual(await addons(), []);
    await launch();
    await sleep(400);
    assert.deepEqual(await fish(), []);
  });

  assert.deepEqual(errors, [], "page errors");
  assert.deepEqual(failures, [], failures.join("\n"));
  assert.equal(passed.length, 8, "Missing checks");
  console.log(`${passed.length} dropped-folder scenarios passed`);
} finally {
  await chrome?.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  removeTemp(temp);
}
