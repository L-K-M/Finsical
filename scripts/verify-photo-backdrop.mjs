// The owner's own photo as the tank backdrop, end to end in a real
// browser: drop, replace, undo, remove, Empty Tank while a picture is
// still decoding, a full store, a header that lies about its size, and
// export and import — each with a restart. Synthetic pictures only;
// nothing is fetched. Set FINSICAL_CHROMIUM to a Chrome/Chromium
// binary, as for the other verify scripts.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { buildSync } from "esbuild";
import { BROWSER_TIMEOUT_MS, findBrowser, removeTemp, startBrowser }
  from "./lib/browser.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const WEB = join(ROOT, "web");
assert.equal(typeof WebSocket, "function",
             "verify:photo-backdrop needs Node.js 22+");
const browser = findBrowser();

const PHOTO = "local:photo-backdrop";

// ---- pictures, built here ---------------------------------------------

const be16 = (v) => [(v >> 8) & 255, v & 255];
const be32 = (v) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const ascii = (s) => [...s].map((c) => c.charCodeAt(0));

const CRC_TABLE = (() => {
  const table = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table.push(c >>> 0);
  }
  return table;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const chunk = (type, data) => {
  const body = [...ascii(type), ...data];
  return [...be32(data.length), ...body, ...be32(crc32(body))];
};
/** A solid-colour truecolour PNG. */
function png(w, h, [r, g, b]) {
  const raw = [];
  for (let y = 0; y < h; y++) {
    raw.push(0);
    for (let x = 0; x < w; x++) raw.push(r, g, b);
  }
  return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk("IHDR", [...be32(w), ...be32(h), 8, 2, 0, 0, 0]),
    ...chunk("IDAT", [...deflateSync(Buffer.from(raw))]),
    ...chunk("IEND", [])]);
}
/** A solid-colour uncompressed 8-bit BMP, the tank's own drop format
 *  for a picture add-on. */
function bmp(w, h, [r, g, b]) {
  const stride = ((w * 8 + 31) >> 5) * 4;
  const pxOff = 54 + 256 * 4;
  const out = new Uint8Array(pxOff + stride * h);
  const view = new DataView(out.buffer);
  out.set([0x42, 0x4d], 0);
  view.setUint32(2, out.length, true);
  view.setUint32(10, pxOff, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, w, true);
  view.setInt32(22, h, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 8, true);
  view.setUint32(46, 256, true);
  for (let i = 0; i < 256; i++)
    out.set(i === 1 ? [b, g, r, 0] : [0, 0, 0, 0], 54 + i * 4);
  out.fill(1, pxOff);
  return out;
}
/** A JPEG whose frame header claims w x h and sits behind filler
 *  segments `filler` bytes long: the file is not decodable, so it can
 *  only prove what the tank does before decoding. */
function jpegWithLateHeader(w, h, filler) {
  const out = [0xff, 0xd8];
  for (let left = filler; left > 0; left -= 59998) {
    const len = Math.min(59998, left);
    out.push(0xff, 0xe1, ...be16(len + 2), ...new Array(len).fill(0x41));
  }
  out.push(0xff, 0xc0, ...be16(17), 8, ...be16(h), ...be16(w), 3,
           1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 0xff, 0xd9);
  return Uint8Array.from(out);
}

const RED = [255, 0, 0], GREEN = [0, 255, 0], BLUE = [0, 0, 255],
      YELLOW = [255, 255, 0], MAGENTA = [255, 0, 255];
const FIRST = png(320, 200, RED), SECOND = png(320, 200, GREEN);
const P3 = png(320, 200, BLUE), P4 = png(320, 200, YELLOW),
      P5 = png(320, 200, MAGENTA);
const WALL = bmp(320, 200, BLUE);
/** 280 KB of filler in front of the frame header: past the 256 KB a
 *  header read used to stop at. */
const LATE_HUGE = jpegWithLateHeader(10000, 10000, 280_000);

/** Whether a backdrop pixel is the colour a photo was dropped in, give
 *  or take the dither. */
function isColor(pixel, [r, g, b]) {
  if (!pixel) return false;
  const near = (got, want) => Math.abs(got - want) <= 70;
  return near(pixel[0], r) && near(pixel[1], g) && near(pixel[2], b);
}

// ---- the tank page, instrumented --------------------------------------

const probe = `
// The launch chain ends by opening the audio, after it has put the
// chosen scenery back: the restore has settled after that.
let settled = false;
const openAudio = audio.open.bind(audio);
audio.open = (...args) => { settled = true; return openAudio(...args); };
window.__probe = {
  onBusMessage, boot, exportTank,
  watchNativeExport: () => {
    window.webkit = { messageHandlers: { finsical: {} } };
    const post = bus.post;
    bus.post = (msg) => {
      if (msg.op === 'saveTank') window.__nativeExport = msg.json;
      else post(msg);
    };
  },
  settled: () => settled,
  ticks: () => sim.tickCount,
  state: () => ({
    src: backdropSrc,
    choice: { ...sceneryChoice },
    keys: [...backdropByPack.keys()],
    addons: installedAddons.map((a) => ({ section: a.section, inner: a.inner,
                                          url: a.url })),
    undo: oldBackdrop !== null,
    pixel: backdropCv ? [...backdropCv.getContext('2d')
      .getImageData(10, 10, 1, 1).data] : null,
  }),
  undo: () => undoPhotoBackdrop(),
  dropText: () => document.getElementById('dropmsg').textContent,
  alerts: () => [...document.querySelectorAll('.alerttext')]
    .map((e) => e.textContent),
};`;
const contents = await readFile(join(WEB, "main.ts"), "utf8");
const bundle = buildSync({
  stdin: { contents: contents + probe, resolveDir: WEB,
           sourcefile: "main.ts", loader: "ts" },
  bundle: true, format: "iife", write: false,
}).outputFiles[0].text;

// Runs before bundle.js in every tank window. The first window seeds a
// quiet starting state; the wrappers count decodes, hold one open,
// fail the photo's store write and keep the exported file.
const fixture = `
if (!localStorage.getItem('__fixture')) {
  localStorage.setItem('__fixture', '1');
  localStorage.setItem('finsical:machine', 'plus');
  localStorage.setItem('finsical:welcomed', 'declined');
  localStorage.setItem('finsical:starterSounds', '1');
  localStorage.setItem('finsical:boot', 'off');
  localStorage.setItem('finsical:crt', '0');
}
window.__decodeCalls = 0;
window.__holdDecode = false;
const heldDecodes = [];
/** Let a held decode go on, the oldest unless another is named. */
window.__releaseDecode = (index = 0) => {
  const [done] = heldDecodes.splice(index, 1);
  if (done) done();
};
const createBitmap = window.createImageBitmap.bind(window);
window.createImageBitmap = async (...args) => {
  window.__decodeCalls++;
  if (window.__holdDecode)
    await new Promise((done) => { heldDecodes.push(done); });
  return createBitmap(...args);
};
window.__failPhotoPut = false;
const storePut = IDBObjectStore.prototype.put;
IDBObjectStore.prototype.put = function (value, key) {
  const result = storePut.call(this, value, key);
  if (window.__failPhotoPut && typeof key === 'string' &&
      key.startsWith('local:photo')) {
    try { this.transaction.abort(); } catch (e) { /* already gone */ }
  }
  return result;
};
// A store that fails every question about the photo, as a browser whose
// storage process is still coming back does.
if (localStorage.getItem('__failPhotoRead'))
  for (const op of ['get', 'count']) {
    const ask = IDBObjectStore.prototype[op];
    IDBObjectStore.prototype[op] = function (key) {
      const result = ask.call(this, key);
      if (typeof key === 'string' && key.startsWith('local:photo'))
        this.transaction.abort();
      return result;
    };
  }
window.__exportBlob = null;
const createObjectUrl = URL.createObjectURL.bind(URL);
URL.createObjectURL = (blob) => { window.__exportBlob = blob; return createObjectUrl(blob); };
`;

const indexHtml = (await readFile(join(WEB, "index.html"), "utf8"))
  .replace('<script src="bundle.js">',
           '<script src="fixture.js"></script><script src="bundle.js">');
assert.notEqual(indexHtml.indexOf("fixture.js"), -1,
                "index.html no longer loads bundle.js directly");

const types = { ".html": "text/html", ".css": "text/css",
  ".js": "text/javascript", ".png": "image/png", ".svg": "image/svg+xml" };
const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, "http://localhost").pathname;
  response.setHeader("Cache-Control", "no-store");
  const send = (type, body) => {
    response.setHeader("Content-Type", type); response.end(body);
  };
  if (pathname === "/bundle.js") return send("text/javascript", bundle);
  if (pathname === "/fixture.js") return send("text/javascript", fixture);
  if (pathname === "/osmium.css")
    return send("text/css", await readFile(
      join(ROOT, "node_modules/osmium-ui/osmium.css")));
  const file = resolve(WEB, "." + (pathname === "/" ? "/index.html" : pathname));
  if (!file.startsWith(WEB + "/")) { response.writeHead(403); response.end(); return; }
  try {
    send(types[extname(file)] ?? "application/octet-stream",
         file.endsWith("index.html") ? indexHtml : await readFile(file));
  } catch { response.writeHead(404); response.end(); }
});

// ---- the run ------------------------------------------------------------

const temp = mkdtempSync(join(tmpdir(), "finsical-photo-backdrop-"));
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

  const evalJs = async (expression, sessionId) => {
    const { result, exceptionDetails } = await call("Runtime.evaluate", {
      expression, returnByValue: true, awaitPromise: true,
    }, sessionId);
    if (exceptionDetails)
      throw new Error(exceptionDetails.exception?.description ??
                      exceptionDetails.text);
    return result.value;
  };
  const waitFor = async (expression, sessionId) => {
    const deadline = Date.now() + BROWSER_TIMEOUT_MS;
    for (;;) {
      try { if (await evalJs(expression, sessionId)) return; }
      catch (error) {
        if (!/Cannot find (?:default execution )?context|Execution context was destroyed/i
            .test(error.message)) throw error;
      }
      if (Date.now() > deadline)
        throw new Error("timed out waiting for: " + expression);
      await sleep(25);
    }
  };
  /** A tank of its own, in a profile of its own: nothing carries over
   *  from one test to the next. */
  const openTank = async () => {
    const { browserContextId } = await call("Target.createBrowserContext");
    const { targetId } = await call("Target.createTarget", {
      url: "about:blank", browserContextId });
    const { sessionId } = await call("Target.attachToTarget",
      { targetId, flatten: true });
    await call("Runtime.enable", {}, sessionId);
    await call("Page.navigate", { url }, sessionId);
    await waitFor("!!window.__probe && __probe.settled()", sessionId);
    return sessionId;
  };
  const reload = async (sessionId) => {
    await call("Page.reload", {}, sessionId);
    await sleep(100);
    await waitFor("!!window.__probe && __probe.settled()", sessionId);
  };
  const state = (sessionId) => evalJs("__probe.state()", sessionId);
  const mutate = (op, u, sessionId) => evalJs(
    `__probe.onBusMessage({ op: '${op}', url: ${JSON.stringify(u)},
                            boot: __probe.boot })`, sessionId);
  const emptyTank = (sessionId) => evalJs(
    `__probe.onBusMessage({ op: 'emptyTank', boot: __probe.boot })`,
    sessionId);
  /** Drop files on the page's window, as the Finder would. */
  const drop = (files, sessionId) => evalJs(`(() => {
    const dt = new DataTransfer();
    for (const [name, bytes] of ${JSON.stringify(files)})
      dt.items.add(new File([new Uint8Array(bytes)], name));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt,
      bubbles: true, cancelable: true }));
  })()`, sessionId);
  const dropPhoto = async (name, bytes, sessionId) => {
    await drop([[name, [...bytes]]], sessionId);
    await waitFor(`__probe.dropText().includes(${JSON.stringify(name)})`,
                  sessionId);
  };
  /** The bytes stored under `key`, 0 when none. */
  const stored = (key, sessionId) => evalJs(`(async () => {
    const dbs = await indexedDB.databases();
    if (!dbs.some((d) => d.name === 'finsical')) return 0;
    return new Promise((done, fail) => {
      const open = indexedDB.open('finsical');
      open.onerror = () => fail(open.error);
      open.onsuccess = () => {
        try {
          const get = open.result.transaction('packs').objectStore('packs')
            .get(${JSON.stringify(key)});
          get.onsuccess = () => { done(get.result ? get.result.byteLength : 0);
                                  open.result.close(); };
          get.onerror = () => fail(get.error);
        } catch (error) { fail(error); }
      };
    });
  })()`, sessionId);
  const waitStored = async (key, sessionId, want) => {
    const deadline = Date.now() + BROWSER_TIMEOUT_MS;
    while (await stored(key, sessionId) !== want) {
      if (Date.now() > deadline)
        throw new Error(`timed out waiting for ${key} to hold ${want} bytes`);
      await sleep(25);
    }
  };
  /** The tank must hold no trace of a photo: nothing showing, nothing
   *  listed, nothing chosen, no art in the map, no bytes in the store. */
  const assertNoPhoto = async (sessionId, what) => {
    const s = await state(sessionId);
    assert.notEqual(s.src, PHOTO, `${what}: the photo is showing`);
    assert.ok(!s.keys.includes(PHOTO), `${what}: the photo's art is in the map`);
    assert.ok(!s.addons.some((a) => a.url === PHOTO),
              `${what}: the photo is listed`);
    assert.notEqual(s.choice.backdrop, PHOTO, `${what}: the photo is chosen`);
    await waitStored(PHOTO, sessionId, 0);
    return s;
  };

  await test("a two-frame GIF keeps just its first frame", async () => {
    // One pixel, red then green. Each LZW block is clear, pixel, end.
    const frame = (code) => [
      33, 249, 4, 0, 5, 0, 0, 0, 44, 0, 0, 0, 0, 1, 0, 1, 0, 0,
      2, 2, code, 1, 0,
    ];
    const gif = [...Buffer.from("GIF89a"), 1, 0, 1, 0, 128, 0, 0,
                 ...RED, ...GREEN, ...frame(68), ...frame(76), 59];
    const tank = await openTank();
    await dropPhoto("colors.gif", gif, tank);
    assert.match(await evalJs("__probe.dropText()", tank), /first frame/i);
    await sleep(250);
    assert.ok(isColor((await state(tank)).pixel, RED));
  });

  await test("a frame header beyond 256 KB is refused before decoding",
    async () => {
      const tank = await openTank();
      await evalJs("window.__decodeCalls = 0", tank);
      await dropPhoto("late-huge.jpg", LATE_HUGE, tank);
      assert.equal(await evalJs("window.__decodeCalls", tank), 0,
                   "the picture reached the decoder");
      assert.match(await evalJs("__probe.dropText()", tank),
                   /over 40 megapixels/);
      await assertNoPhoto(tank, "refused");
    });

  await test("a readable frame header beyond 256 KB still becomes the backdrop",
    async () => {
      const tank = await openTank();
      await evalJs("window.__decodeCalls = 0", tank);
      // A real JPEG from the browser's own encoder, behind 280 KB of
      // filler segments: its frame header is past a 256 KB read.
      await evalJs(`(async () => {
        const cv = document.createElement('canvas');
        cv.width = 320; cv.height = 200;
        const c = cv.getContext('2d');
        c.fillStyle = 'rgb(0, 255, 0)'; c.fillRect(0, 0, 320, 200);
        const blob = await new Promise((done) => cv.toBlob(done, 'image/jpeg', 0.95));
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const filler = [];
        for (let i = 0; i < 5; i++)
          filler.push(0xFF, 0xE1, 0xEA, 0x60, ...new Array(59998).fill(0x41));
        const out = new Uint8Array(bytes.length + filler.length);
        out.set(bytes.subarray(0, 2), 0);
        out.set(filler, 2);
        out.set(bytes.subarray(2), 2 + filler.length);
        const dt = new DataTransfer();
        dt.items.add(new File([out], 'late-small.jpg', { type: 'image/jpeg' }));
        window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt,
          bubbles: true, cancelable: true }));
      })()`, tank);
      await waitFor(`__probe.dropText().includes("late-small.jpg")`, tank);
      assert.equal(await evalJs("window.__decodeCalls", tank), 1);
      const s = await state(tank);
      assert.equal(s.src, PHOTO);
      assert.ok(isColor(s.pixel, GREEN), `pixel ${s.pixel}`);
    });

  await test("a second photo waits for the first and survives a restart",
    async () => {
      const tank = await openTank();
      await evalJs("window.__decodeCalls = 0; window.__holdDecode = true;", tank);
      await drop([["first.png", [...FIRST]]], tank);
      await waitFor("window.__decodeCalls === 1", tank);
      await drop([["second.png", [...SECOND]]], tank);
      await sleep(150);
      assert.equal(await evalJs("window.__decodeCalls", tank), 1);
      await evalJs("window.__releaseDecode()", tank);
      await waitFor("window.__decodeCalls === 2", tank);
      assert.ok(isColor((await state(tank)).pixel, RED));
      await evalJs("window.__releaseDecode()", tank);
      await waitFor('__probe.dropText().includes("second.png")', tank);
      for (const when of ["now", "after a restart"]) {
        const s = await state(tank);
        assert.ok(isColor(s.pixel, GREEN), `${when}: pixel ${s.pixel}`);
        assert.deepEqual(s.addons.filter((a) => a.url === PHOTO)
          .map((a) => a.inner), ["second.png"], when);
        if (when === "now") await reload(tank);
      }
    });

  await test("Empty Tank while a photo is decoding wins, and stays won",
    async () => {
      const tank = await openTank();
      await evalJs("window.__decodeCalls = 0; window.__holdDecode = true;",
                   tank);
      await drop([["first.png", [...FIRST]]], tank);
      await waitFor("window.__decodeCalls === 1", tank);
      await emptyTank(tank);
      await evalJs("window.__holdDecode = false; window.__releaseDecode();",
                   tank);
      await waitFor(`__probe.dropText().includes("first.png")`, tank);
      assert.ok(!/Added/.test(await evalJs("__probe.dropText()", tank)),
                "the emptied tank was told a photo was added");
      await assertNoPhoto(tank, "emptied");
      await reload(tank);
      await assertNoPhoto(tank, "emptied, after a restart");
    });

  await test("Remove, then Undo, leaves the photo out", async () => {
    const tank = await openTank();
    await dropPhoto("first.png", FIRST, tank);
    await waitFor(`__probe.state().src === ${JSON.stringify(PHOTO)}`, tank);
    await dropPhoto("second.png", SECOND, tank);
    await mutate("removeAddon", PHOTO, tank);
    await waitFor(`!__probe.state().addons.some(a => a.url === ${JSON.stringify(PHOTO)})`,
                  tank);
    assert.equal(await evalJs("__probe.undo()", tank), false,
                 "an undo was offered for a removed photo");
    await assertNoPhoto(tank, "removed");
    await reload(tank);
    await assertNoPhoto(tank, "removed, after a restart");
  });

  await test("an undone photo cannot return when other scenery is removed",
    async () => {
      const tank = await openTank();
      await dropPhoto("first.png", FIRST, tank);
      await waitFor(`__probe.state().src === ${JSON.stringify(PHOTO)}`, tank);
      assert.equal(await evalJs("__probe.undo()", tank), true);
      await assertNoPhoto(tank, "undone");
      await drop([["wall.bmp", [...WALL]]], tank);
      await waitFor(`__probe.state().src === "local:wall.bmp"`, tank);
      await mutate("removeAddon", "local:wall.bmp", tank);
      await waitFor(`!__probe.state().addons.some(a => a.url === "local:wall.bmp")`,
                    tank);
      const s = await assertNoPhoto(tank, "after the wall left");
      assert.ok(!isColor(s.pixel, RED), "the undone photo came back");
      await reload(tank);
      await assertNoPhoto(tank, "after the wall left, after a restart");
    });

  await test("undo between two photos leaves the first in the map",
    async () => {
      const tank = await openTank();
      await dropPhoto("first.png", FIRST, tank);
      await waitFor(`__probe.state().src === ${JSON.stringify(PHOTO)}`, tank);
      await dropPhoto("second.png", SECOND, tank);
      await waitFor(`__probe.state().src === ${JSON.stringify(PHOTO)}`, tank);
      assert.equal(await evalJs("__probe.undo()", tank), true);
      let s = await state(tank);
      assert.ok(isColor(s.pixel, RED), `after the undo: ${s.pixel}`);
      const first = await stored(PHOTO, tank);
      assert.ok(first > 0, "the first photo's bytes are gone");
      await drop([["wall.bmp", [...WALL]]], tank);
      await waitFor(`__probe.state().src === "local:wall.bmp"`, tank);
      await mutate("removeAddon", "local:wall.bmp", tank);
      await waitFor(`__probe.state().src === ${JSON.stringify(PHOTO)}`, tank);
      s = await state(tank);
      assert.ok(isColor(s.pixel, RED), `after the wall left: ${s.pixel}`);
      assert.equal(await stored(PHOTO, tank), first,
                   "the store holds other bytes than the first photo");
      await reload(tank);
      s = await state(tank);
      assert.equal(s.src, PHOTO);
      assert.ok(isColor(s.pixel, RED), `after a restart: ${s.pixel}`);
    });

  await test("a replacement photo takes its own name, and undo restores the previous one",
    async () => {
      const tank = await openTank();
      await drop([["p1.png", [...P5]], ["p2.png", [...P3]],
                  ["p3.png", [...SECOND]], ["p4.png", [...P4]],
                  ["p5.png", [...P5]]], tank);
      await waitFor(`__probe.dropText().includes("p5.png")`, tank);
      const text = await evalJs("__probe.dropText()", tank);
      assert.equal(text.match(/Added/g)?.length, 1,
                   `one note for the whole drop, got: ${text}`);
      assert.match(text, /the last of 5 pictures/);
      const photo = (s) => s.addons.find((a) => a.url === PHOTO);
      let s = await state(tank);
      assert.equal(photo(s).inner, "p5.png");
      assert.ok(isColor(s.pixel, MAGENTA), `p5: ${s.pixel}`);
      assert.equal(await evalJs("__probe.undo()", tank), true);
      s = await state(tank);
      assert.equal(photo(s).inner, "p4.png");
      assert.ok(isColor(s.pixel, YELLOW), `p4: ${s.pixel}`);
      await reload(tank);
      s = await state(tank);
      assert.equal(photo(s).inner, "p4.png");
      assert.ok(isColor(s.pixel, YELLOW), `p4 after a restart: ${s.pixel}`);
    });

  await test("a full store adds nothing, says so once, and saves no choice",
    async () => {
      const tank = await openTank();
      const before = await state(tank);
      await evalJs("window.__failPhotoPut = true", tank);
      await dropPhoto("first.png", FIRST, tank);
      const text = await evalJs("__probe.dropText()", tank);
      assert.ok(!/Added/.test(text), `the drop said: ${text}`);
      assert.match(text, /couldn't save/);
      assert.deepEqual(await evalJs("__probe.alerts()", tank), [],
                       "a second message said the same thing");
      const s = await state(tank);
      assert.deepEqual(
        { src: s.src, choice: s.choice, keys: s.keys, addons: s.addons },
        { src: before.src, choice: before.choice, keys: before.keys,
          addons: before.addons });
      await waitStored(PHOTO, tank, 0);
      await evalJs("window.__failPhotoPut = false", tank);
      await reload(tank);
      await assertNoPhoto(tank, "after a restart");
    });

  await test("a full store keeps the earlier photo", async () => {
    const tank = await openTank();
    await dropPhoto("first.png", FIRST, tank);
    await waitFor(`__probe.state().src === ${JSON.stringify(PHOTO)}`, tank);
    const first = await stored(PHOTO, tank);
    await evalJs("window.__failPhotoPut = true", tank);
    await dropPhoto("second.png", SECOND, tank);
    const text = await evalJs("__probe.dropText()", tank);
    assert.ok(!/Added/.test(text), `the drop said: ${text}`);
    assert.deepEqual(await evalJs("__probe.alerts()", tank), []);
    const s = await state(tank);
    assert.equal(s.addons.find((a) => a.url === PHOTO).inner, "first.png");
    assert.ok(isColor(s.pixel, RED), `the tank shows ${s.pixel}`);
    assert.equal(await stored(PHOTO, tank), first);
    await evalJs("window.__failPhotoPut = false", tank);
    await reload(tank);
    const after = await state(tank);
    assert.equal(after.src, PHOTO);
    assert.equal(after.addons.find((a) => a.url === PHOTO).inner, "first.png");
    assert.ok(isColor(after.pixel, RED), `after a restart: ${after.pixel}`);
  });

  await test("an undo that can't be stored keeps the newer photo",
    async () => {
      const tank = await openTank();
      const photo = (s) => s.addons.find((a) => a.url === PHOTO)?.inner;
      await dropPhoto("first.png", FIRST, tank);
      await dropPhoto("second.png", SECOND, tank);
      const second = await stored(PHOTO, tank);
      await evalJs("window.__failPhotoPut = true", tank);
      assert.equal(await evalJs("__probe.undo()", tank), false);
      let s = await state(tank);
      assert.ok(isColor(s.pixel, GREEN), `the tank shows ${s.pixel}`);
      assert.equal(photo(s), "second.png");
      assert.equal(await stored(PHOTO, tank), second);
      // The sentence is written in the next frame.
      await waitFor("__probe.dropText() !== ''", tank);
      const text = await evalJs("__probe.dropText()", tank);
      assert.match(text, /couldn't save first\.png .* second\.png stays/);
      await evalJs("window.__failPhotoPut = false", tank);

      // The undo is still on offer, and works once there is room.
      assert.equal(await evalJs("__probe.undo()", tank), true);
      s = await state(tank);
      assert.ok(isColor(s.pixel, RED), `after the second try: ${s.pixel}`);
      assert.equal(photo(s), "first.png");
      await reload(tank);
      s = await state(tank);
      assert.ok(isColor(s.pixel, RED), `after a restart: ${s.pixel}`);
      assert.equal(photo(s), "first.png");
    });

  await test("a restart after a failed undo shows the newer photo",
    async () => {
      const tank = await openTank();
      await dropPhoto("first.png", FIRST, tank);
      await dropPhoto("second.png", SECOND, tank);
      await evalJs("window.__failPhotoPut = true", tank);
      assert.equal(await evalJs("__probe.undo()", tank), false);
      await reload(tank);
      const s = await state(tank);
      assert.ok(isColor(s.pixel, GREEN), `after a restart: ${s.pixel}`);
      assert.equal(s.addons.find((a) => a.url === PHOTO).inner, "second.png");
    });

  await test("taking the photo away in the middle of an undo wins",
    async () => {
      const tank = await openTank();
      await dropPhoto("first.png", FIRST, tank);
      await dropPhoto("second.png", SECOND, tank);
      assert.equal(await evalJs(`(() => {
        const undone = __probe.undo();
        __probe.onBusMessage({ op: 'removeAddon', url: ${JSON.stringify(PHOTO)},
                               boot: __probe.boot });
        return undone;
      })()`, tank), false);
      await waitStored(PHOTO, tank, 0);
      await assertNoPhoto(tank, "removed during the undo");
      await reload(tank);
      await assertNoPhoto(tank, "removed during the undo, restarted");
    });

  await test("a failed replacement leaves the earlier drop's undo alone",
    async () => {
      const tank = await openTank();
      await dropPhoto("first.png", FIRST, tank);
      await waitFor(`__probe.state().src === ${JSON.stringify(PHOTO)}`, tank);
      await evalJs("window.__failPhotoPut = true", tank);
      await dropPhoto("second.png", SECOND, tank);
      await evalJs("window.__failPhotoPut = false", tank);
      assert.equal(await evalJs("__probe.undo()", tank), true);
      await assertNoPhoto(tank, "undone after the failed drop");
    });

  /** Hand a .fins file to the tank's own import input. */
  const importFile = (file, sessionId) => evalJs(`(() => {
    const input = document.querySelector('input[type=file]');
    const dt = new DataTransfer();
    dt.items.add(new File([${JSON.stringify(JSON.stringify(file))}],
                          'tank.fins', { type: 'application/json' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
  })()`, sessionId);
  /** The sentence an import leaves arrives with the tank it launches. */
  const waitImportNote = async (sessionId) => {
    let alerts = [];
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline && !alerts.length) {
      alerts = await evalJs("window.__probe ? __probe.alerts() : []", sessionId)
        .catch(() => []);
      if (!alerts.length) await sleep(100);
    }
    return alerts;
  };

  const exportWithPhoto = async (tank) => {
    await evalJs("window.__exportBlob = null; __probe.exportTank()", tank);
    const alerts = await evalJs("__probe.alerts()", tank);
    assert.match(alerts[0], /photo stays on this device/i);
    await evalJs("document.querySelector('.alertbuttons button').click()", tank);
    assert.equal(await evalJs("window.__exportBlob", tank), null);
    assert.equal((await state(tank)).src, PHOTO);
    await evalJs("__probe.exportTank()", tank);
    await evalJs("document.querySelector('.alertbuttons .osm-default').click()", tank);
    const json = await evalJs("window.__exportBlob.text()", tank);
    assert.ok(!json.includes(PHOTO) && !json.includes("first.png"));
    return JSON.parse(json);
  };

  await test("a native export asks before sending the shell a photo-free tank",
    async () => {
      const tank = await openTank();
      await dropPhoto("private.png", FIRST, tank);
      await evalJs("__probe.watchNativeExport(); __probe.exportTank()", tank);
      assert.equal(await evalJs("!!window.__nativeExport", tank), false);
      assert.match((await evalJs("__probe.alerts()", tank))[0], /photo stays/i);
      await evalJs("document.querySelector('.alertbuttons .osm-default').click()", tank);
      const json = await evalJs("window.__nativeExport", tank);
      assert.ok(JSON.parse(json).fish.length);
      assert.ok(!json.includes(PHOTO) && !json.includes("private.png"));
      assert.equal((await state(tank)).src, PHOTO);
    });

  await test("a tank file carries no photo, and an import that names one says so",
    async () => {
      const tank = await openTank();
      await dropPhoto("first.png", FIRST, tank);
      await waitFor(`__probe.state().src === ${JSON.stringify(PHOTO)}`, tank);
      const file = await exportWithPhoto(tank);
      assert.ok(!file.addons.some((a) => a.url === PHOTO),
                "the file lists a photo it does not carry");
      assert.notEqual(file.scenery?.backdrop, PHOTO,
                      "the file chooses a photo it does not carry");
      // A file from a build that named the photo: the import must not
      // take it for a picture the tank can show.
      const named = { ...file,
        addons: [...file.addons,
                 { section: "backgrounds", inner: "first.png", url: PHOTO }],
        scenery: { ...file.scenery, backdrop: PHOTO } };
      const fresh = await openTank();
      await importFile(named, fresh);
      const alerts = await waitImportNote(fresh);
      assert.equal(alerts.length, 1, `alerts: ${JSON.stringify(alerts)}`);
      assert.match(alerts[0], /Photos aren't part of a tank file/);
      await waitFor("!!window.__probe && __probe.settled()", fresh);
      await assertNoPhoto(fresh, "imported");
      await reload(fresh);
      await assertNoPhoto(fresh, "imported, after a restart");
    });

  await test("importing over a tank with a photo says the photo is gone",
    async () => {
      const tank = await openTank();
      await dropPhoto("first.png", FIRST, tank);
      await waitFor(`__probe.state().src === ${JSON.stringify(PHOTO)}`, tank);
      const file = await exportWithPhoto(tank);
      // An unmistakable clock value proves the reloaded simulation
      // actually used the file even if the old tank looked identical.
      file.tickCount = 7_654_321;
      await importFile(file, tank);
      const alerts = await waitImportNote(tank);
      assert.equal(alerts.length, 1, `alerts: ${JSON.stringify(alerts)}`);
      assert.match(alerts[0], /Photos aren't part of a tank file/);
      await waitFor("!!window.__probe && __probe.settled()", tank);
      await assertNoPhoto(tank, "imported over");
      assert.ok(await evalJs("__probe.ticks()", tank) >= file.tickCount);
    });

  await test("add, replace, undo, remove, undo: one owner, restart after each",
    async () => {
      const tank = await openTank();
      const photo = async () => (await state(tank)).addons
        .find((a) => a.url === PHOTO);

      await dropPhoto("first.png", FIRST, tank);
      let s = await state(tank);
      assert.equal(s.src, PHOTO);
      assert.equal((await photo()).inner, "first.png");
      await reload(tank);
      s = await state(tank);
      assert.equal(s.src, PHOTO);
      assert.ok(isColor(s.pixel, RED), `added: ${s.pixel}`);

      await dropPhoto("second.png", SECOND, tank);
      s = await state(tank);
      assert.equal((await photo()).inner, "second.png");
      assert.ok(isColor(s.pixel, GREEN), `replaced: ${s.pixel}`);

      assert.equal(await evalJs("__probe.undo()", tank), true);
      s = await state(tank);
      assert.equal((await photo()).inner, "first.png");
      assert.ok(isColor(s.pixel, RED), `undone: ${s.pixel}`);
      await reload(tank);
      s = await state(tank);
      assert.equal((await photo()).inner, "first.png");
      assert.ok(isColor(s.pixel, RED), `undone, restarted: ${s.pixel}`);

      await mutate("removeAddon", PHOTO, tank);
      await waitFor(`!__probe.state().addons.some(a => a.url === ${JSON.stringify(PHOTO)})`,
                    tank);
      await assertNoPhoto(tank, "removed");
      await reload(tank);
      await assertNoPhoto(tank, "removed, restarted");

      assert.equal(await evalJs("__probe.undo()", tank), false);
      await assertNoPhoto(tank, "undone after removal");
      await reload(tank);
      await assertNoPhoto(tank, "undone after removal, restarted");
    });

  await test("a save that lists a photo the store does not hold is repaired",
    async () => {
      const tank = await openTank();
      await dropPhoto("first.png", FIRST, tank);
      await waitFor(`__probe.state().src === ${JSON.stringify(PHOTO)}`, tank);
      // The record and the choice stay in the save; the bytes go.
      await evalJs(`(async () => {
        const open = indexedDB.open('finsical');
        await new Promise((done, fail) => {
          open.onerror = () => fail(open.error);
          open.onsuccess = () => {
            const tx = open.result.transaction('packs', 'readwrite');
            tx.objectStore('packs').delete(${JSON.stringify(PHOTO)});
            tx.oncomplete = () => { open.result.close(); done(); };
            tx.onerror = () => fail(tx.error);
          };
        });
      })()`, tank);
      await reload(tank);
      await assertNoPhoto(tank, "a record without bytes");
    });

  await test("a launch that cannot read the store keeps the photo for the next one",
    async () => {
      const tank = await openTank();
      await dropPhoto("first.png", FIRST, tank);
      await waitFor(`__probe.state().src === ${JSON.stringify(PHOTO)}`, tank);
      const bytes = await stored(PHOTO, tank);
      await evalJs("localStorage.setItem('__failPhotoRead', '1')", tank);
      await reload(tank);
      assert.notEqual((await state(tank)).src, PHOTO,
                      "the store was read after all");
      await evalJs("localStorage.removeItem('__failPhotoRead')", tank);
      for (const when of ["the next launch", "the one after"]) {
        await reload(tank);
        const s = await state(tank);
        assert.equal(s.src, PHOTO, `${when}: the photo is gone`);
        assert.ok(isColor(s.pixel, RED), `${when}: pixel ${s.pixel}`);
        assert.equal(await stored(PHOTO, tank), bytes, when);
      }
    });
} finally {
  await chrome?.close();
  await new Promise((r) => server.close(r));
  removeTemp(temp);
}

console.log(`\n${passed.length} passed, ${failures.length} failed`);
if (errors.length) {
  console.log("page exceptions:");
  for (const e of errors) console.log("  " + e);
}
if (failures.length || errors.length) process.exitCode = 1;
