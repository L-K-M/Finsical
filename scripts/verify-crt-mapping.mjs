// CRT pointer-mapping verification: the TypeScript mirror in web/crt.ts
// (crtClientToTank / crtTankToClient) must agree with the real shader.
// A disagreement means a click lands on a different fish than the owner
// sees. This script renders a coordinate-encoding pattern through the
// actual WebGL shader, reads the pixels back with gl.readPixels, and
// compares the decoded tank position against the mirror's prediction at
// 200 points per machine and geometry extreme. A second, solid-white
// pass measures matte coverage per point: the shader fades the rounded
// corners across the last device px while the mirror cuts at sd > 0,
// and a darkened pixel decodes toward the origin, so only fully covered
// pixels are compared — a click can only miss a fish the owner sees.
//
// Set FINSICAL_CHROMIUM to a Chrome/Chromium binary. Run through the
// review test-queue like the other verify:* scripts. CRT_MAP_SHARD=i/n
// (0-based) runs every n-th case starting at i, so the sweep can spread
// over parallel queue jobs with an output file each; unset runs all.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { BROWSER_TIMEOUT_MS, findBrowser, removeTemp, startBrowser }
  from "./lib/browser.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const WEB = join(ROOT, "web");
assert.equal(typeof WebSocket, "function",
             "verify:crt-mapping needs Node.js 22+");
const browser = findBrowser();

// The probe exposes the mapping functions and the CRT filter so the
// script can drive them without widening the shipped API. MACHINES is
// imported here because main.ts only imports machineById, not the list.
const probe = `
import { MACHINES } from "./machines.js";
window.__probe = {
  crt, applyCrtConfig, applyMachine, setCrt, setPaused,
  crtClientToTank, crtTankToClient, rasterInGlass, TANK,
  canvas, crtEl, MACHINES,
  get machine() { return machine; },
  get crtCfg() { return crtCfg; },
  get crtOn() { return crtOn; },
  get paused() { return paused; },
};`;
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
    response.writeHead(403); response.end(); return;
  }
  try {
    const data = file.endsWith("index.html")
      ? indexHtml : await readFile(file);
    response.setHeader("Content-Type",
      types[extname(file)] ?? "application/octet-stream");
    response.end(data);
  } catch { response.writeHead(404); response.end(); }
});

const temp = mkdtempSync(join(tmpdir(), "finsical-crt-map-"));
const failures = [], passed = [];
let chrome;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function test(name, run) {
  try { await run(); passed.push(name); console.log("PASS: " + name); }
  catch (error) {
    failures.push(name + ": " + error.message);
    console.log("FAIL: " + failures.at(-1));
  }
}

// Color-effects-off config: the shader becomes a pure geometry
// passthrough, so the output pixel color directly encodes the tank
// coordinates the shader sampled. Geometry pots stay adjustable.
const FLAT_CONFIG = {
  scanlines: 0, softening: 0, bloom: 0, overdrive: 0,
  misconvergence: 0, grille: 0, vignette: 0, flicker: 0, grain: 0,
  brightness: 0.5, contrast: 0.5,
  red: 0.5, green: 0.5, blue: 0.5,
  mask: "aperture",
};

// Geometry extremes to test on representative machines. Each entry
// overrides FLAT_CONFIG.
const GEOMETRY_CASES = [
  { name: "neutral", cfg: { curvature: 0, zoom: 0, hsize: 0.5, vsize: 0.5,
    skew: 0.5, vskew: 0.5, perspective: 0.5, hpos: 0.5, vpos: 0.5 } },
  { name: "curvature-max", cfg: { curvature: 1, zoom: 0, hsize: 0.5,
    vsize: 0.5, skew: 0.5, vskew: 0.5, perspective: 0.5, hpos: 0.5,
    vpos: 0.5 } },
  { name: "skew-max", cfg: { curvature: 0, zoom: 0, hsize: 0.5, vsize: 0.5,
    skew: 1, vskew: 1, perspective: 0.5, hpos: 0.5, vpos: 0.5 } },
  { name: "perspective-left", cfg: { curvature: 0, zoom: 0, hsize: 0.5,
    vsize: 0.5, skew: 0.5, vskew: 0.5, perspective: 0, hpos: 0.5,
    vpos: 0.5 } },
  { name: "perspective-right", cfg: { curvature: 0, zoom: 0, hsize: 0.5,
    vsize: 0.5, skew: 0.5, vskew: 0.5, perspective: 1, hpos: 0.5,
    vpos: 0.5 } },
  { name: "position-corners", cfg: { curvature: 0, zoom: 0, hsize: 0.5,
    vsize: 0.5, skew: 0.5, vskew: 0.5, perspective: 0.5, hpos: 0, vpos: 0 } },
  { name: "size-extremes", cfg: { curvature: 0, zoom: 0, hsize: 0, vsize: 1,
    skew: 0.5, vskew: 0.5, perspective: 0.5, hpos: 0.5, vpos: 0.5 } },
  { name: "overscan-max", cfg: { curvature: 0, zoom: 1, hsize: 0.5,
    vsize: 0.5, skew: 0.5, vskew: 0.5, perspective: 0.5, hpos: 0.5,
    vpos: 0.5 } },
  { name: "all-extremes", cfg: { curvature: 0.8, zoom: 0.5, hsize: 0.8,
    vsize: 0.2, skew: 0.8, vskew: 0.2, perspective: 0.8, hpos: 0.7,
    vpos: 0.3 } },
];

// Machines to run the full geometry suite on. The rest get the neutral
// case only (their glass geometry differs, which is what we are testing).
const FULL_SUITE_MACHINES = ["plus", "performa", "aquarium", "bare"];

// 200 sample points in tank space, spread across the full 320x200.
// Includes edges and corners where the rounded matte and curvature
// have the most effect.
function samplePoints() {
  const pts = [];
  const NX = 20, NY = 10;
  for (let iy = 0; iy < NY; iy++) {
    for (let ix = 0; ix < NX; ix++) {
      // Inset by 2px from the edges to stay inside the rounded matte.
      const x = 2 + (316 * ix) / (NX - 1);
      const y = 2 + (196 * iy) / (NY - 1);
      pts.push([Math.round(x), Math.round(y)]);
    }
  }
  return pts;
}

try {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  chrome = startBrowser(browser, join(temp, "profile"));
  const call = await chrome.connect((message) => {
    if (message.method !== "Runtime.exceptionThrown") return;
    const d = message.params.exceptionDetails;
    failures.push("page exception: " +
      (d.exception?.description ?? d.text));
  });
  const { targetId } = await call("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await call("Target.attachToTarget",
    { targetId, flatten: true });
  await call("Runtime.enable", {}, sessionId);
  await call("Page.enable", {}, sessionId);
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

  await call("Page.navigate", { url }, sessionId);
  await waitFor("!!(window.__probe && document.querySelector('#shell image'))");

  // Pause the sim so the frame loop stops overwriting the 2D canvas,
  // then enable CRT once. Warm-up runs once; config and machine changes
  // after that do not re-trigger it.
  await evalJs(`(() => {
    const p = window.__probe;
    p.setPaused(true);
    p.applyCrtConfig(${JSON.stringify({ ...FLAT_CONFIG,
      curvature: 0, zoom: 0, hsize: 0.5, vsize: 0.5, skew: 0.5,
      vskew: 0.5, perspective: 0.5, hpos: 0.5, vpos: 0.5 })});
    p.setCrt(true);
    return true;
  })()`);
  // Wait out the 450ms warm-up plus margin.
  await sleep(700);
  assert.equal(await evalJs("window.__probe.crtOn"), true, "CRT did not enable");
  assert.equal(await evalJs("window.__probe.crt.usable"), true, "CRT not usable");

  const points = samplePoints();
  assert.equal(points.length, 200, "expected 200 sample points");

  // Run one machine+config combination: apply, settle, draw pattern,
  // render, read all 200 points, compare against the mirror.
  const runCase = async (machineId, caseName, cfg) => {
    const fullCfg = { ...FLAT_CONFIG, ...cfg };
    // Apply machine (async image decode) and config.
    await evalJs(`(() => {
      const p = window.__probe;
      const m = p.MACHINES.find(x => x.id === ${JSON.stringify(machineId)});
      if (!m) throw new Error('unknown machine');
      p.applyMachine(m);
      p.applyCrtConfig(${JSON.stringify(fullCfg)});
      return true;
    })()`);
    // Wait for the machine swap to commit (image decode + degauss).
    await waitFor(
      `window.__probe.machine.id === ${JSON.stringify(machineId)}`);
    // Degauss runs 900ms on a machine change; wait it out so the wobble
    // does not corrupt the pixel readback.
    await sleep(1000);

    const result = await evalJs(`(() => {
      const p = window.__probe;
      const ctx = p.canvas.getContext('2d');
      const gl = p.crtEl.getContext('webgl');
      if (!gl) return { error: 'no webgl context' };

      const rect = p.crtEl.getBoundingClientRect();
      const box = p.rasterInGlass(p.machine);
      const dpr = window.devicePixelRatio || 1;
      const pts = ${JSON.stringify(points)};

      // Buffer position of each sample point, per the mirror. Points
      // outside the canvas buffer cannot be read back at all.
      const targets = [];
      let outside = 0;
      for (const [tx, ty] of pts) {
        const client = p.crtTankToClient(tx, ty, rect, box, p.crtCfg, p.TANK);
        const bufX = Math.round((client.x - rect.left) * dpr);
        const bufY = Math.round((rect.height - (client.y - rect.top)) * dpr);
        if (bufX < 0 || bufX >= p.crtEl.width ||
            bufY < 0 || bufY >= p.crtEl.height) { outside++; continue; }
        targets.push({ tx, ty, bufX, bufY });
      }

      // Render the current 2D canvas through the shader and read every
      // target back, all in this same task (without
      // preserveDrawingBuffer the drawing buffer ends with the task).
      const readFrame = () => {
        p.crt.render();
        return targets.map((t) => {
          const px = new Uint8Array(4);
          gl.readPixels(t.bufX, t.bufY, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          return [px[0], px[1], px[2]];
        });
      };

      // Pass 1: the coordinate-encoding pattern, R=x, G=y, B=0.
      const img = ctx.createImageData(320, 200);
      for (let y = 0; y < 200; y++) {
        for (let x = 0; x < 320; x++) {
          const i = (y * 320 + x) * 4;
          img.data[i] = Math.round(x / 319 * 255);
          img.data[i + 1] = Math.round(y / 199 * 255);
          img.data[i + 2] = 0;
          img.data[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      const coords = readFrame();

      // Pass 2: a solid white frame. The flat config makes every gain
      // neutral, so a fully covered pixel reads back 255 while the
      // rounded-corner matte fade (c *= edge in FRAG) reads darker.
      // The mirror cuts at sd > 0 but the shader fades coverage across
      // the last device px, so a point inside that fade decodes pulled
      // toward the origin — a darkening, not a mapping disagreement.
      // No fish is visible in the fade, so those points are skipped
      // rather than failed; only fully covered pixels test the mapping.
      const white = ctx.createImageData(320, 200);
      for (let i = 0; i < white.data.length; i += 4) {
        white.data[i] = 255; white.data[i + 1] = 255;
        white.data[i + 2] = 255; white.data[i + 3] = 255;
      }
      ctx.putImageData(white, 0, 0);
      const coverage = readFrame();

      const errors = [];
      let maxErrX = 0, maxErrY = 0, sumErr = 0, matteSkip = 0, tested = 0;
      for (let k = 0; k < targets.length; k++) {
        const t = targets[k];
        const cov = Math.max(coverage[k][0], coverage[k][1], coverage[k][2]);
        if (cov < 254) { matteSkip++; continue; }
        const decodedX = Math.round(coords[k][0] / 255 * 319);
        const decodedY = Math.round(coords[k][1] / 255 * 199);
        const errX = Math.abs(decodedX - t.tx);
        const errY = Math.abs(decodedY - t.ty);
        const err = Math.max(errX, errY);
        tested++;
        if (errX > maxErrX) maxErrX = errX;
        if (errY > maxErrY) maxErrY = errY;
        sumErr += err;
        if (err > 12) errors.push({ tank: [t.tx, t.ty],
          decoded: [decodedX, decodedY], err, coverage: cov });
      }
      return {
        tested, skipped: outside + matteSkip, outside, matteSkip,
        maxErrX, maxErrY,
        meanErr: sumErr / Math.max(1, tested),
        outliers: errors.slice(0, 5),
        outlierCount: errors.length,
      };
    })()`);

    if (result.error) throw new Error(result.error);
    // Tolerance: sharp-bilinear filtering blends adjacent texels and the
    // 255-level coordinate encoding rounds, so errors up to ~12 tank px
    // are expected at edges and under strong curvature. Anything beyond
    // that at a fully covered pixel means the mirror and the shader
    // disagree; matte-faded pixels were already skipped by coverage.
    const TOLERANCE = 12;
    if (result.maxErrX > TOLERANCE || result.maxErrY > TOLERANCE) {
      throw new Error(
        `max error (${result.maxErrX}, ${result.maxErrY}) exceeds ` +
        `${TOLERANCE}px; outliers: ${JSON.stringify(result.outliers)}`);
    }
    return result;
  };

  // The whole sweep as one case list: every machine at neutral
  // geometry, then the geometry extremes on representative machines.
  const machineIds = await evalJs(
    "window.__probe.MACHINES.map(m => m.id)");
  const cases = [
    ...machineIds.map((id) => ({ id, name: "neutral",
      cfg: GEOMETRY_CASES[0].cfg })),
    ...FULL_SUITE_MACHINES.flatMap((id) =>
      GEOMETRY_CASES.slice(1).map((gc) => ({ id, name: gc.name,
        cfg: gc.cfg }))),
  ];
  // CRT_MAP_SHARD=i/n (0-based) runs every n-th case starting at i, so
  // the sweep can spread over parallel queue jobs; each shard prints
  // its own summary. Unset runs the whole list in one process.
  let selected = cases;
  const shard = process.env.CRT_MAP_SHARD;
  if (shard) {
    const m = /^(\d+)\/(\d+)$/.exec(shard);
    if (!m)
      throw new Error("CRT_MAP_SHARD must look like i/n, got: " + shard);
    const index = Number(m[1]), count = Number(m[2]);
    if (index >= count || count < 1)
      throw new Error("CRT_MAP_SHARD index out of range: " + shard);
    selected = cases.filter((_, k) => k % count === index);
  }
  console.log(`cases: ${selected.length} of ${cases.length}` +
    (shard ? ` (shard ${shard})` : ""));
  for (const c of selected) {
    await test(`machine ${c.id} ${c.name}`, async () => {
      const r = await runCase(c.id, c.name, c.cfg);
      console.log(`  ${c.id}/${c.name}: tested=${r.tested} ` +
        `skipped=${r.skipped} (outside=${r.outside} matte=${r.matteSkip}) ` +
        `maxErr=(${r.maxErrX},${r.maxErrY}) ` +
        `meanErr=${r.meanErr.toFixed(2)}`);
    });
  }
} finally {
  server.close();
  if (chrome) await chrome.close();
  removeTemp(temp);
}

console.log(`\n${passed.length} passed, ${failures.length} failed`);
if (failures.length) {
  console.log("Failures:");
  for (const f of failures) console.log("  " + f);
  process.exit(1);
}
