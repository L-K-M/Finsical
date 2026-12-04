/**
 * The app's unzip code (core/data/zip.ts over inflate.ts) in a loop,
 * for run.py to load in the Flatpak runtime's own WebKitGTK with a
 * garbage collection every few allocations. WebKitGTK 2.52.4 to 2.54.4
 * deadlock a page whose script releases a stream reader's lock while
 * a collection runs (https://bugs.webkit.org/show_bug.cgi?id=330031);
 * inflate.ts once did that for every entry, and the tank froze while
 * add-ons loaded. A deadlock shows here as rounds that stop coming.
 *
 * Each round reads every entry of a multi-entry archive, plus one whose
 * declared size is too small (the size cap cancels its stream) and one
 * with corrupt data (its stream errors): the three ways out of
 * inflateNative.
 */
import { zipSync } from "fflate";
import { InflateTooLargeError } from "../../core/data/inflate.js";
import { zipEntries, zipRead } from "../../core/data/zip.js";

const ROUNDS = 100;
/** Add-on sheets and sprite files run from a few KiB to a few hundred. */
const SIZES = [4 << 10, 24 << 10, 64 << 10, 160 << 10, 320 << 10];

type CheckMessage =
  | { start: { userAgent: string } }
  | { round: number }
  | { done: { rounds: number; reads: number; ms: number } }
  | { error: string };

function post(m: CheckMessage): void {
  const wk = (window as { webkit?: { messageHandlers?: {
    check?: { postMessage(m: CheckMessage): void } } } }).webkit;
  wk?.messageHandlers?.check?.postMessage(m);
}

/** Compressible bytes, the same on every run: short runs drawn from a
 * small alphabet, roughly like sprite data. */
function sample(size: number, seed: number): Uint8Array {
  const out = new Uint8Array(size);
  let x = seed | 1;
  for (let i = 0; i < size;) {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    const run = 1 + ((x >>> 8) & 15);
    out.fill((x >>> 16) & 31, i, Math.min(size, i + run));
    i += run;
  }
  return out;
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** A one-entry archive, with its central directory's view of the entry
 * and the entry's compressed bytes open to patching. */
function single(name: string, data: Uint8Array): {
  zip: Uint8Array; cdir: DataView; body: Uint8Array;
} {
  const zip = zipSync({ [name]: [data, { level: 6 }] });
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const cdOff = v.getUint32(zip.length - 22 + 16, true);
  const start = 30 + v.getUint16(26, true) + v.getUint16(28, true);
  const csize = v.getUint32(cdOff + 20, true);
  return { zip, cdir: new DataView(zip.buffer, zip.byteOffset + cdOff),
           body: zip.subarray(start, start + csize) };
}

async function rejects(p: Promise<unknown>, what: string,
                       check: (e: unknown) => boolean): Promise<void> {
  try { await p; }
  catch (e) {
    if (check(e)) return;
    throw new Error(`${what}: wrong error: ${String(e)}`);
  }
  throw new Error(`${what}: read without an error`);
}

async function main(): Promise<void> {
  // The check means nothing on the fflate fallback, which has no
  // stream reader at all.
  if (typeof DecompressionStream !== "function")
    throw new Error("no DecompressionStream: the native path is not run");
  new DecompressionStream("deflate-raw");
  post({ start: { userAgent: navigator.userAgent } });

  const files: Record<string, Uint8Array> = {};
  SIZES.forEach((size, i) => { files[`entry${i}.bin`] = sample(size, i + 1); });
  const archive = zipSync(Object.fromEntries(Object.entries(files)
    .map(([name, data]) => [name, [data, { level: 6 }]])));

  // The central directory claims one byte less than the entry inflates
  // to: zipRead caps inflate at the claimed size.
  const capped = single("capped.bin", sample(64 << 10, 99));
  capped.cdir.setUint32(24, capped.cdir.getUint32(24, true) - 1, true);
  // BFINAL set, BTYPE 3: a reserved block type, which no inflater takes.
  const corrupt = single("corrupt.bin", sample(64 << 10, 98));
  corrupt.body[0] = 0x07;

  const t0 = performance.now();
  let reads = 0;
  for (let round = 1; round <= ROUNDS; round++) {
    for (const e of zipEntries(archive)) {
      const want = files[e.name];
      if (!want) throw new Error(`unexpected entry ${e.name}`);
      if (!equal(await zipRead(archive, e), want))
        throw new Error(`${e.name}: wrong bytes`);
      reads++;
    }
    const [cappedEntry] = zipEntries(capped.zip);
    const [corruptEntry] = zipEntries(corrupt.zip);
    if (!cappedEntry || !corruptEntry) throw new Error("missing entry");
    await rejects(zipRead(capped.zip, cappedEntry), "capped entry",
                  (e) => e instanceof Error &&
                         e.cause instanceof InflateTooLargeError);
    await rejects(zipRead(corrupt.zip, corruptEntry), "corrupt entry",
                  (e) => e instanceof Error);
    reads += 2;
    post({ round });
  }
  post({ done: { rounds: ROUNDS, reads,
                 ms: Math.round(performance.now() - t0) } });
}

main().catch((e: unknown) => {
  post({ error: e instanceof Error ? e.stack ?? e.message : String(e) });
});
