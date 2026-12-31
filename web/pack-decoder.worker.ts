/**
 * The pack-decoding Worker: npm run build bundles this file to
 * dist/pack-decoder.worker.js, shipped next to the pages in every shell
 * (macOS Resources/web, the Linux packages' share dir, Android's
 * assets). It runs web/packdecode.ts's decode off the tank's thread.
 * Deliberately free of DOM and of the sound decoders, so the MACE tables
 * ship only in bundle.js/addons.js — scripts/web-build.test.mjs checks
 * exactly that.
 *
 * Protocol (main thread side lives in web/packworker.ts):
 *   in:  { kind: "ping" }                          → out: { kind: "pong" }
 *   in:  { kind: "decode", id, name, data }        → out: { kind: "progress",
 *          id } while it decodes, then { kind: "result", id, ok: true,
 *          pack } | { kind: "result", id, ok: false, error }
 * The pixel buffers in `pack` are transferred, not copied.
 */
import { decodeDroppedPackSliced, packTransferBuffers } from "./packdecode.js";

interface WorkerScope {
  onmessage: ((e: MessageEvent) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}
declare const self: WorkerScope;

type Request =
  { kind: "ping" } |
  { kind: "decode"; id: number; name: string; data: Uint8Array };

/** How often a running decode says it is still alive. The main
 *  thread's watchdog is a silence limit (at least 15 s), so a slow but
 *  living worker has to keep re-arming it; a quarter of a second is
 *  far below that and keeps the message count small. */
const PROGRESS_MS = 250;

self.onmessage = (e: MessageEvent) => {
  const msg = e.data as Request;
  if (msg.kind === "ping") {
    self.postMessage({ kind: "pong" });
    return;
  }
  const id = msg.id;
  // The first slice reports at once, so even a decode that finishes
  // inside the first quarter of a second is seen alive.
  let last = -Infinity;
  // Decoded in slices, not in one go, so that the progress reports
  // reach the main thread while a big pack is still being read.
  void (async () => {
    try {
      const pack = await decodeDroppedPackSliced(msg.name, msg.data, {
        onSlice: () => {
          const now = performance.now();
          if (now - last < PROGRESS_MS) return;
          last = now;
          self.postMessage({ kind: "progress", id });
        },
      });
      if (pack)
        self.postMessage({ kind: "result", id, ok: true, pack },
                         packTransferBuffers(pack));
      else
        self.postMessage({ kind: "result", id, ok: true, pack: null });
    } catch (err) {
      self.postMessage({ kind: "result", id, ok: false,
        error: err instanceof Error ? err.message : String(err) });
    }
  })();
};
