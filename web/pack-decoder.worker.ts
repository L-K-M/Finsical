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
 *   in:  { kind: "decode", id, name, data }        → out: { kind: "result",
 *          id, ok: true, pack } | { kind: "result", id, ok: false, error }
 * The pixel buffers in `pack` are transferred, not copied.
 */
import { decodeDroppedPack, packTransferBuffers } from "./packdecode.js";

interface WorkerScope {
  onmessage: ((e: MessageEvent) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}
declare const self: WorkerScope;

type Request =
  { kind: "ping" } |
  { kind: "decode"; id: number; name: string; data: Uint8Array };

self.onmessage = (e: MessageEvent) => {
  const msg = e.data as Request;
  if (msg.kind === "ping") {
    self.postMessage({ kind: "pong" });
    return;
  }
  const id = msg.id;
  try {
    const pack = decodeDroppedPack(msg.name, msg.data);
    if (pack)
      self.postMessage({ kind: "result", id, ok: true, pack },
                       packTransferBuffers(pack));
    else
      self.postMessage({ kind: "result", id, ok: true, pack: null });
  } catch (err) {
    self.postMessage({ kind: "result", id, ok: false,
      error: err instanceof Error ? err.message : String(err) });
  }
};
