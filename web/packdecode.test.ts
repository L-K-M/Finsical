import { describe, expect, it, vi } from "vitest";
import { SpriteSheet } from "../core/data/azpack.js";
import { buildPict, rect } from "../core/data/pict.fixture.js";
import { buildRsrc, wrapAppledouble, wrapBinhex, wrapMacbinary }
  from "../core/data/resfork.fixture.js";
import { buildBmp8, buildChunkPack, cat, PAL, u16le, u32le }
  from "../core/data/fsh.fixture.js";
import { decodeDroppedPack, decodeDroppedPackSliced, defaultSliceYield,
         packTransferBuffers, rehydratePack, sliceYieldTransport }
  from "./packdecode.js";
import type { DroppedPack } from "./packdecode.js";
import { decodePackOffThread, PackDecodeCancelled,
         watchdogFor } from "./packworker.js";
import type { WorkerLike } from "./packworker.js";

/** FNV-1a over the bytes, hex — a digest without node types, so this
 *  test file stays in the web tsconfig. */
function digest(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    h1 = Math.imul(h1 ^ bytes[i]!, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ bytes[i]!, 0x811c9dc5) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

/** A canonical hash of a decoded pack: every field, with pixel buffers
 *  hashed byte for byte, so "same results byte by byte" is one string. */
function packHash(p: DroppedPack | null): string {
  if (!p) return "null";
  let h = `${p.name}${p.section}` +
    JSON.stringify(p.care ?? null) + JSON.stringify(p.layout ?? null);
  for (const [k, s] of p.sheets)
    h += k + JSON.stringify(s.meta) + `${s.img.w}x${s.img.h}` +
      JSON.stringify(s.img.palette) + digest(s.img.idx);
  for (const [k, img] of p.images)
    h += k + `${img.w}x${img.h}` + JSON.stringify(img.palette) +
      digest(img.idx);
  return digest(new TextEncoder().encode(h));
}

// --- fixtures (the same builders web/drop.test.ts uses) ----------------

function buildBmpImage(w: number, h: number): Uint8Array {
  const hdr = buildBmp8(PAL);
  const stride = ((w * 8 + 31) >> 5) * 4;
  const out = cat(hdr, new Uint8Array(stride * h).fill(1));
  const v = new DataView(out.buffer);
  v.setUint32(2, out.length, true);
  v.setInt32(18, w, true);
  v.setInt32(22, h, true);
  return out;
}

/** An RLE8 (comp=1) BMP whose pixels are absolute runs — the slow,
 *  per-pixel path of decodeBmp. */
function buildBmp8Rle(w: number, h: number, seed: number): Uint8Array {
  const pxOff = 14 + 40 + 256 * 4;
  const rows: number[] = [];
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      const n = Math.min(255, w - x);
      rows.push(0, n);
      for (let i = 0; i < n; i++) rows.push((seed + x + i + y * 7) & 255);
      x += n;
    }
    rows.push(0, 0); // EOL
  }
  rows.push(0, 1); // EOB
  const cmd = Uint8Array.from(rows);
  const out = new Uint8Array(pxOff + cmd.length);
  const v = new DataView(out.buffer);
  out[0] = 0x42; out[1] = 0x4d;
  v.setUint32(2, out.length, true);
  v.setUint32(10, pxOff, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, w, true);
  v.setInt32(22, h, true);
  v.setUint16(26, 1, true);
  v.setUint16(28, 8, true);
  v.setUint32(30, 1, true); // RLE8
  v.setUint32(34, cmd.length, true);
  v.setUint32(46, 256, true);
  for (let i = 0; i < 256; i++)
    out.set([i, (i * 3 + seed) & 255, (i * 7 + seed * 2) & 255, 0],
            14 + 40 + i * 4);
  out.set(cmd, pxOff);
  return out;
}

/** A sprite-stream chunk: ng groups x nf frames of cell x cell pixels,
 *  each frame one long color run (the per-pixel path of decodePixels). */
function spriteStream(cell: number, ng: number, nf: number): Uint8Array {
  // Header guard needs ln >= (cell*cell - 0x400)/64; a run record's
  // count is s16, so the frame's pixels take cell*cell/32768 real run
  // records and the rest of ln is v=0 padding.
  const ln = Math.ceil((cell * cell - 0x400) / 64) + 8;
  const stream = new Uint8Array(ln);
  let o = 0, left = cell * cell;
  while (left > 0) {
    const n = Math.min(32768, left);
    const v = -n & 0xffff;
    stream[o++] = v & 0xff; stream[o++] = (v >> 8) & 0xff; stream[o++] = 5;
    left -= n;
  }
  const parts: Uint8Array[] = [cat(u16le(ng), u16le(nf), u32le(0))];
  for (let g = 0; g < ng; g++)
    for (let f = 0; f < nf; f++) {
      parts.push(cat(u16le(cell), u16le(cell), u16le(0), u32le(ln), stream));
      if (f === nf - 1)
        parts.push(g === ng - 1 ? new Uint8Array(0) : cat(u16le(nf), u32le(0)));
      else parts.push(new Uint8Array(4));
    }
  return cat(...parts);
}

function spriteChunk(w: number, h: number, color: number): Uint8Array {
  const px = new Uint8Array(w * h).fill(color);
  const stream = cat(u16le(-w), new Uint8Array([px[0]!]));
  return cat(u16le(1), u16le(1), u32le(0),
             u16le(w), u16le(h), u16le(0), u32le(stream.length), stream);
}

type Entry = [number, string | null, number, Uint8Array];
const CLUT: [number, number, number][] = [[255, 255, 255], [40, 80, 160]];
const pict = (w: number, h: number, file = false) => buildPict({
  file, frame: rect(0, 0, h, w),
  ops: [{ kind: "indexed", depth: 8, w, h, clut: CLUT,
          px: Array.from({ length: w * h }, (_, i) => i < w ? 0 : 1) }],
});
const gravelFork = () => buildRsrc(new Map<string, Entry[]>([
  ["Grvl", [[4020, null, 0, Uint8Array.of(0, 53, 0, 52, 0, 0, 0, 0)]]],
  ["BADP", [[4020, null, 0, pict(320, 240)]]],
  ["BAPC", [[4020, null, 0, pict(500, 60)]]],
]));

const packA = buildChunkPack(buildBmp8(PAL), spriteChunk(4, 4, 1));
const packB = buildChunkPack(buildBmp8(PAL), spriteChunk(6, 3, 2));

/** Every shape a drop can hand the decoder, small enough to hash. */
const fixtures: [string, Uint8Array][] = [
  ["NeonTetra.fsh", packA],
  ["Guppy.fsh", packB],
  ["Sand.grv", buildChunkPack(buildBmpImage(320, 60))],
  ["Reeds.plt", buildChunkPack(buildBmpImage(64, 64), spriteChunk(8, 8, 3))],
  ["Chara.acc", buildChunkPack(buildBmpImage(40, 40))],
  ["Reef.azn", buildChunkPack(buildBmpImage(320, 200), spriteChunk(4, 4, 1))],
  ["ANGEL.REZ", buildChunkPack(buildBmpImage(320, 200), spriteChunk(4, 4, 1),
                               spriteChunk(5, 2, 2))],
  ["corrupt.fsh", packA.slice(0, 0x120)],
  ["empty.fsh", buildChunkPack(buildBmp8(PAL))],
  ["notes.txt", new Uint8Array([1, 2, 3])],
  ["MyBackdrop.bmp", buildBmpImage(320, 200)],
  ["Rle.bmp", buildBmp8Rle(64, 48, 7)],
  ["Tiny.bmp", buildBmpImage(64, 40)],
  ["Reef.pct", pict(320, 240, true)],
  ["Astral", pict(640, 480, true)],
  ["Back.bin", wrapMacbinary(new Uint8Array(0), pict(320, 240, true))],
  ["Back.hqx", wrapBinhex(buildRsrc(new Map<string, Entry[]>([
    ["PICT", [[128, null, 0, pict(320, 240)]]],
  ])))],
  ["._star sand", wrapAppledouble(gravelFork())],
];

/** A pack heavy enough to block a thread for hundreds of ms when
 *  decoded in one go: two 50 MP sprite streams + RLE8 pictures. */
const heavyPack = buildChunkPack(
  ...[0, 1, 2, 3, 4, 5].map((i) => buildBmp8Rle(256, 256, i * 31 + 7)),
  spriteStream(1024, 8, 6),
  spriteStream(1024, 8, 6),
);

/** The longest event-loop gap while fn runs: on a single thread this is
 *  exactly how long the picture could stand still. Returns the raw ms;
 *  callers round for logging. */
async function maxLoopGapDuring(fn: () => unknown): Promise<number> {
  let last = performance.now();
  let max = 0;
  const t = setInterval(() => {
    const n = performance.now();
    max = Math.max(max, n - last);
    last = n;
  }, 1);
  try { await fn(); }
  finally {
    clearInterval(t);
    max = Math.max(max, performance.now() - last);
  }
  return max;
}

/** A Worker stand-in: answers postMessage through `reply`. */
function fakeWorker(reply: (msg: never) => unknown):
    WorkerLike & { terminated: boolean; sent: unknown[] } {
  const listeners = new Set<(e: MessageEvent) => void>();
  const w = {
    terminated: false,
    sent: [] as unknown[],
    postMessage(message: unknown) {
      w.sent.push(message);
      const r = reply(message as never);
      if (r !== undefined)
        queueMicrotask(() => {
          for (const l of listeners) l({ data: r } as MessageEvent);
        });
    },
    terminate() { w.terminated = true; },
    addEventListener(_t: "message" | "error",
                     l: (e: MessageEvent) => void) { listeners.add(l); },
    removeEventListener(_t: "message" | "error",
                        l: (e: MessageEvent) => void) { listeners.delete(l); },
  };
  return w;
}

/** A Worker stand-in for a slow but living worker: it answers the
 *  handshake, reports progress every `everyMs` while it decodes and
 *  sends `result` after `totalMs`. terminate() ends its timers, as a
 *  real terminate() ends the thread. */
function livingWorker(result: unknown, everyMs: number, totalMs: number):
    WorkerLike & { terminated: boolean } {
  // Listeners are kept per event type, as a real Worker keeps them:
  // a message must not reach an "error" listener.
  const listeners: Record<"message" | "error",
    Set<(e: MessageEvent) => void>> = {
    message: new Set(), error: new Set(),
  };
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const post = (data: unknown) => queueMicrotask(() => {
    for (const l of [...listeners.message]) l({ data } as MessageEvent);
  });
  const w = {
    terminated: false,
    postMessage(message: unknown) {
      const m = message as { kind: string; id?: number };
      if (m.kind === "ping") { post({ kind: "pong" }); return; }
      if (m.kind !== "decode") return;
      const id = m.id;
      const tick = setInterval(() => post({ kind: "progress", id }),
                               everyMs);
      const done = setTimeout(() => {
        clearInterval(tick);
        timers.delete(tick);
        timers.delete(done);
        post({ kind: "result", id, ok: true, pack: result });
      }, totalMs);
      timers.add(tick);
      timers.add(done);
    },
    terminate() {
      w.terminated = true;
      for (const t of timers) { clearInterval(t); clearTimeout(t); }
      timers.clear();
    },
    addEventListener(type: "message" | "error",
                     l: (e: MessageEvent) => void) { listeners[type].add(l); },
    removeEventListener(type: "message" | "error",
                        l: (e: MessageEvent) => void) {
      listeners[type].delete(l);
    },
  };
  return w;
}

describe("decodeDroppedPackSliced", () => {
  it("is byte-identical to decodeDroppedPack on every fixture", async () => {
    for (const [name, data] of fixtures) {
      const sync = decodeDroppedPack(name, data);
      const sliced = await decodeDroppedPackSliced(name, data);
      expect(packHash(sliced), name).toBe(packHash(sync));
      // The worker wire round trip: structured clone flattens the
      // SpriteSheet instances, rehydratePack rebuilds them.
      if (sync)
        expect(packHash(rehydratePack(structuredClone(sync))), name)
          .toBe(packHash(sync));
    }
  });

  it("is byte-identical on the heavy pack too", async () => {
    const sync = decodeDroppedPack("Heavy.fsh", heavyPack);
    const sliced = await decodeDroppedPackSliced("Heavy.fsh", heavyPack);
    expect(packHash(sliced)).toBe(packHash(sync));
  });

  it("bounds the work per slice, not the wall time (ms measure the machine)", async () => {
    // A ms limit fails on a slow runner (CI measured 50.6 ms), so the
    // assertion is on work units: the decode generators yield their
    // pixel/byte count every 64k, and a pause fires once a slice holds
    // sliceWork units — one generator step more bounds any slice.
    const slices: { work: number; ms: number }[] = [];
    // The "before" numbers, measured in the same run and logged for the
    // PR description: one synchronous decode blocks the loop whole.
    const syncGap = await maxLoopGapDuring(
      () => decodeDroppedPack("Heavy.fsh", heavyPack));
    const slicedGap = await maxLoopGapDuring(
      () => decodeDroppedPackSliced("Heavy.fsh", heavyPack, {
        onSlice: (work, ms) => slices.push({ work, ms }),
      }));
    const maxWork = Math.max(...slices.map((s) => s.work));
    const totalWork = slices.reduce((n, s) => n + s.work, 0);
    console.log(`heavy pack: ${slices.length} slices, max work/slice ` +
      `${maxWork} units, max ${Math.round(Math.max(...slices.map((s) => s.ms)))} ms/slice; ` +
      `loop gap sync ${Math.round(syncGap)} ms vs sliced ${Math.round(slicedGap)} ms ` +
      `(ms are machine-dependent, work counts are not)`);
    expect(slices.length).toBeGreaterThan(50); // really sliced
    expect(maxWork).toBeLessThanOrEqual(2 * 65536 + 4096); // sliceWork + one step
    expect(totalWork).toBeGreaterThan(90_000_000); // all ~96M px accounted
  });

  it("stops between slices when cancelled", async () => {
    let slices = 0;
    await expect(decodeDroppedPackSliced("Heavy.fsh", heavyPack, {
      isCancelled: () => ++slices > 3,
    })).rejects.toBeInstanceOf(PackDecodeCancelled);
    expect(slices).toBeGreaterThan(3);
  });
});

describe("pack wire helpers", () => {
  it("collects exactly the pixel buffers for transfer", () => {
    const p = decodeDroppedPack("Guppy.fsh", packB)!;
    const bufs = packTransferBuffers(p);
    expect(bufs).toHaveLength(1); // one sheet; fish packs carry no images
    expect(bufs[0]).toBe(p.sheets.values().next().value!.img.idx.buffer);
  });
});

describe("decodePackOffThread", () => {
  it("answers from a worker and rehydrates real SpriteSheets", async () => {
    const fake = fakeWorker((msg: { kind: string; id?: number;
                                     name?: string; data?: Uint8Array }) => {
      if (msg.kind === "ping") return { kind: "pong" };
      if (msg.kind === "decode") {
        const pack = decodeDroppedPack(msg.name!, msg.data!);
        return { kind: "result", id: msg.id, ok: true,
                 pack: pack ? structuredClone(pack) : null };
      }
    });
    const job = decodePackOffThread("Guppy.fsh", packB,
                                   { workerFactory: () => fake });
    const p = await job.promise;
    expect(job.via()).toBe("worker");
    expect(fake.terminated).toBe(true); // per-call worker, cleaned up
    expect(p).not.toBeNull();
    expect(p!.sheets.values().next().value).toBeInstanceOf(SpriteSheet);
    expect(packHash(p)).toBe(packHash(decodeDroppedPack("Guppy.fsh", packB)));
  });

  it("falls back to sliced decode when the worker cannot be built",
     async () => {
       const job = decodePackOffThread("Guppy.fsh", packB, {
         workerFactory: () => { throw new Error("SecurityError"); },
       });
       const p = await job.promise;
       expect(job.via()).toBe("sliced");
       expect(packHash(p))
         .toBe(packHash(decodeDroppedPack("Guppy.fsh", packB)));
     });

  it("falls back when the worker never answers the handshake", async () => {
    const silent = fakeWorker(() => undefined);
    const job = decodePackOffThread("Guppy.fsh", packB, {
      workerFactory: () => silent, handshakeMs: 30,
    });
    const p = await job.promise;
    expect(job.via()).toBe("sliced");
    expect(silent.terminated).toBe(true);
    expect(packHash(p))
      .toBe(packHash(decodeDroppedPack("Guppy.fsh", packB)));
  });

  it("cancels an in-flight worker decode by terminating it", async () => {
    const fake = fakeWorker((msg: { kind: string }) =>
      msg.kind === "ping" ? { kind: "pong" } : undefined);
    const job = decodePackOffThread("Guppy.fsh", packB,
                                   { workerFactory: () => fake });
    await new Promise((r) => setTimeout(r, 20)); // handshake done
    expect(job.via()).toBe("worker");
    job.cancel();
    await expect(job.promise).rejects.toBeInstanceOf(PackDecodeCancelled);
    expect(fake.terminated).toBe(true);
  });

  it("a worker that answers the ping then goes silent is watchdogged and falls back to sliced", async () => {
    // G2: the decode has no timeout today, so this hangs forever; with
    // the watchdog it must terminate the worker and answer on the
    // sliced path with the same bytes.
    const fake = fakeWorker((msg: { kind: string }) =>
      msg.kind === "ping" ? { kind: "pong" } : undefined);
    const job = decodePackOffThread("Guppy.fsh", packB, {
      workerFactory: () => fake, watchdogMs: 30,
    });
    const p = await job.promise;
    expect(job.via()).toBe("sliced");
    expect(fake.terminated).toBe(true);
    expect(packHash(p)).toBe(packHash(decodeDroppedPack("Guppy.fsh", packB)));
  });

  it("a slow but living worker is not cut off: progress re-arms the watchdog", async () => {
    // G2: the watchdog bounds silence, not slowness. A worker that
    // keeps reporting must finish on the worker path even when the
    // whole decode takes several times the silence limit.
    const pack = decodeDroppedPack("Guppy.fsh", packB);
    const fake = livingWorker(structuredClone(pack), 5, 800);
    const job = decodePackOffThread("Guppy.fsh", packB, {
      workerFactory: () => fake, watchdogMs: 250,
    });
    const p = await job.promise;
    expect(job.via()).toBe("worker");
    expect(packHash(p)).toBe(packHash(pack));
  }, 10_000);

  it("watchdogFor is proportional to the pack: at least 15 s, 5 s per MB, capped at 2 min", () => {
    expect(watchdogFor(1)).toBe(15_000);
    expect(watchdogFor(1 << 20)).toBe(15_000);
    expect(watchdogFor(4 * 1024 * 1024)).toBe(20_000);
    expect(watchdogFor(4.2 * 1024 * 1024)).toBe(25_000);
    expect(watchdogFor(23 * 1024 * 1024)).toBe(115_000);
    expect(watchdogFor(100 * 1024 * 1024)).toBe(120_000); // capped
  });
});

describe("slice yield (G3)", () => {
  it("yields through a MessageChannel macrotask, not a clamped setTimeout", async () => {
    // setTimeout(0) is clamped to ~4 ms once nested in Chrome, which
    // made the sliced path ~15x slower than the worker (4.6 s vs 0.3 s
    // on the heavy pack). A MessageChannel post is unclamped.
    expect(sliceYieldTransport()).toBe("messagechannel");
    const order: string[] = [];
    void Promise.resolve().then(() => order.push("micro"));
    await defaultSliceYield();
    order.push("after-yield");
    expect(order).toEqual(["micro", "after-yield"]); // a real macrotask yield
  });

  it("keeps two yields waiting at once apart", async () => {
    // One post is answered by one message, in post order. A single
    // onmessage handler replaced by each yield would answer the newest
    // caller twice and leave the older one pending for ever.
    const order: number[] = [];
    await Promise.all([
      defaultSliceYield().then(() => order.push(1)),
      defaultSliceYield().then(() => order.push(2)),
    ]);
    expect(order).toEqual([1, 2]);
  }, 2000);

  it("sliced decode with the default yield stays byte-identical and really sliced", async () => {
    const slices: number[] = [];
    const sliced = await decodeDroppedPackSliced("Heavy.fsh", heavyPack, {
      onSlice: (work) => slices.push(work),
    });
    expect(packHash(sliced))
      .toBe(packHash(decodeDroppedPack("Heavy.fsh", heavyPack)));
    expect(slices.length).toBeGreaterThan(50);
  });
});

describe("the worker entry itself", () => {
  it("decodes in slices, reports progress and answers with the same bytes", async () => {
    // The real script (web/pack-decoder.worker.ts), driven through a
    // stand-in scope: the page's watchdog needs those progress
    // reports, and the answer must be the same pack the page decodes.
    const posted: { data: unknown; transfer?: Transferable[] | undefined }[] = [];
    const scope = {
      onmessage: null as ((e: MessageEvent) => void) | null,
      postMessage(message: unknown, transfer?: Transferable[]) {
        posted.push({ data: message, transfer });
      },
    };
    const globals = globalThis as { self?: unknown };
    const had = Object.prototype.hasOwnProperty.call(globals, "self");
    const before = globals.self;
    globals.self = scope;
    try {
      vi.resetModules();
      await import("./pack-decoder.worker.js");
      const onmessage = scope.onmessage;
      expect(typeof onmessage).toBe("function");
      onmessage!({ data: { kind: "ping" } } as MessageEvent);
      expect(posted[0]?.data).toEqual({ kind: "pong" });
      posted.length = 0;
      onmessage!({ data: { kind: "decode", id: 7, name: "Heavy.fsh",
                           data: heavyPack } } as MessageEvent);
      const kind = (p: { data: unknown }) =>
        (p.data as { kind?: string }).kind;
      const deadline = Date.now() + 30_000;
      while (!posted.some((p) => kind(p) === "result")) {
        if (Date.now() > deadline)
          throw new Error("the worker entry never answered");
        await new Promise((r) => setTimeout(r, 20));
      }
      const progress = posted.filter((p) => kind(p) === "progress");
      expect(progress.length).toBeGreaterThan(0);
      expect(progress.every((p) => (p.data as { id?: number }).id === 7))
        .toBe(true);
      const answer = posted.find((p) => kind(p) === "result")!;
      const result = answer.data as { id: number; ok: boolean;
                                     pack: DroppedPack | null };
      expect(result.id).toBe(7);
      expect(result.ok).toBe(true);
      // The pixel buffers travel in the transfer list, not by copy.
      expect(answer.transfer?.length)
        .toBe(packTransferBuffers(result.pack).length);
      expect(packHash(rehydratePack(result.pack!)))
        .toBe(packHash(decodeDroppedPack("Heavy.fsh", heavyPack)));
    } finally {
      if (had) globals.self = before;
      else delete globals.self;
    }
  }, 60_000);
});
