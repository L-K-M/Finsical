/**
 * Decode dropped packs away from the tank's own thread. A dedicated
 * Worker (dist/pack-decoder.worker.js, next to the page in every shell)
 * when the shell allows one — http/https pages and Android's asset
 * origin do; file:// and the native shells' custom schemes may not, so
 * the first job handshakes and a shell that can't run workers is
 * remembered and never asked again. Without a worker the same decode
 * runs sliced on the main thread (web/packdecode.ts), in pieces under
 * the frame budget. One job per call, so cancel() is just terminate()
 * plus a flag the sliced path checks between slices.
 */
import { decodeDroppedPackSliced, PackDecodeCancelled, rehydratePack }
  from "./packdecode.js";
import type { DroppedPack, SliceOptions } from "./packdecode.js";

export { PackDecodeCancelled };

/** The worker script ships next to the page in every shell; resolved
 *  against the document, so finsical://, appassets:// and plain http
 *  all find it — or fail to construct, which is the fallback's cue. */
export function workerScriptUrl(base?: string): string {
  return new URL("pack-decoder.worker.js",
                 base ?? (typeof document !== "undefined"
                   ? document.baseURI : "http://localhost/")).href;
}

/** The structural subset of Worker this module uses, so tests can hand
 *  in a fake. */
export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  addEventListener(type: "message" | "error",
                   listener: (e: MessageEvent) => void): void;
  removeEventListener(type: "message" | "error",
                      listener: (e: MessageEvent) => void): void;
}
export type WorkerFactory = (url: string) => WorkerLike;

/** How long a fresh worker gets to answer the handshake ping before the
 *  shell is declared worker-less. */
const HANDSHAKE_MS = 2000;

/** How long a worker decode may go without a word before it is
 *  declared silent, in proportion to the pack: at least 15 s, 5 s more
 *  per MB, capped at 2 min. Every progress report re-arms it, so it
 *  bounds silence, not slowness; a worker that answered the handshake
 *  and then never reports must not leave the drop pending for good —
 *  past this long it is terminated and the decode continues sliced. */
export function watchdogFor(bytes: number): number {
  return Math.min(120_000,
                  Math.max(15_000, Math.ceil(bytes / (1 << 20)) * 5_000));
}

/** Remembered per shell, so file:// or a custom-scheme shell asks once.
 *  Only the default factory reads and writes this — an injected test
 *  factory always gets a fresh chance. */
let workerSupport: "unknown" | "yes" | "no" = "unknown";

let nextId = 1;

export interface PackDecodeJob {
  readonly promise: Promise<DroppedPack | null>;
  cancel(): void;
  /** Which path is answering: "worker", "sliced", or "pending". */
  via(): "worker" | "sliced" | "pending";
}

export interface DecodeOptions {
  workerFactory?: WorkerFactory;
  slice?: SliceOptions;
  /** Test seam for the handshake timeout. */
  handshakeMs?: number;
  /** Test seam for the decode watchdog. */
  watchdogMs?: number;
}

interface WorkerResult {
  cancelled: boolean;
  ok: boolean;
  pack: DroppedPack | null;
  error: string;
  /** The worker stopped reporting and the watchdog terminated it. */
  silent: boolean;
}

function handshake(w: WorkerLike, ms: number,
                   registerCancel: (fn: () => void) => void): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const onMsg = (e: MessageEvent) => {
      if ((e.data as { kind?: string } | null)?.kind === "pong") finish(true);
    };
    const onErr = () => finish(false);
    const timer = setTimeout(() => finish(false), ms);
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      w.removeEventListener("message", onMsg);
      w.removeEventListener("error", onErr);
      resolve(ok);
    };
    registerCancel(() => finish(false));
    w.addEventListener("message", onMsg);
    w.addEventListener("error", onErr);
    w.postMessage({ kind: "ping" });
  });
}

/** Decode in the worker. The watchdog is a silence limit, not a time
 *  limit: every progress report re-arms it, so a slow but living worker
 *  is never cut off, while one that stops reporting is terminated and
 *  its job answered on the sliced path. */
function decodeInWorker(w: WorkerLike, name: string, data: Uint8Array,
    registerCancel: (fn: () => void) => void,
    watchdogMs: number): Promise<WorkerResult> {
  return new Promise((resolve) => {
    const id = nextId++;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const arm = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        try { w.terminate(); } catch { /* already gone */ }
        finish({ cancelled: false, ok: false, pack: null,
                 error: "worker went silent", silent: true });
      }, watchdogMs);
    };
    const onMsg = (e: MessageEvent) => {
      const m = e.data as { kind?: string; id?: number; ok?: boolean;
        pack?: DroppedPack | null; error?: string } | null;
      if (m?.id !== id) return;
      if (m.kind === "progress") { arm(); return; }
      if (m.kind !== "result") return;
      finish({ cancelled: false, ok: m.ok ?? false,
               pack: m.pack ?? null, error: m.error ?? "decode failed",
               silent: false });
    };
    const onErr = () => finish({ cancelled: false, ok: false, pack: null,
                                 error: "worker error", silent: false });
    const finish = (r: WorkerResult) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      w.removeEventListener("message", onMsg);
      w.removeEventListener("error", onErr);
      resolve(r);
    };
    registerCancel(() =>
      finish({ cancelled: true, ok: false, pack: null, error: "",
               silent: false }));
    w.addEventListener("message", onMsg);
    w.addEventListener("error", onErr);
    arm();
    // Transfer a copy: the caller keeps `data` to store the pack under.
    const copy = data.slice();
    w.postMessage({ kind: "decode", id, name, data: copy }, [copy.buffer]);
  });
}

/** Decode one dropped file off the main thread when the shell allows a
 *  worker, else sliced on it. Same results as decodeDroppedPack either
 *  way (web/packdecode.test.ts hashes every fixture through both). */
export function decodePackOffThread(name: string, data: Uint8Array,
                                    opts: DecodeOptions = {}): PackDecodeJob {
  const injected = !!opts.workerFactory;
  const factory = opts.workerFactory ?? ((url: string) => new Worker(url));
  let worker: WorkerLike | null = null;
  let cancelled = false;
  let via: "worker" | "sliced" | "pending" = "pending";
  // Cancel hooks for whichever stage the job is in; a hook deregisters
  // itself by clearing the slot when it fires.
  let cancelHook: (() => void) | null = null;
  const registerCancel = (fn: () => void) => { cancelHook = fn; };
  const cancel = () => {
    cancelled = true;
    cancelHook?.();
    cancelHook = null;
    try { worker?.terminate(); } catch { /* already gone */ }
  };
  const promise = (async (): Promise<DroppedPack | null> => {
    if (injected || workerSupport !== "no") {
      let w: WorkerLike | null = null;
      try {
        w = factory(workerScriptUrl());
        worker = w;
        if (await handshake(w, opts.handshakeMs ?? HANDSHAKE_MS, registerCancel)) {
          if (!injected) workerSupport = "yes";
          via = "worker";
          // Watchdog in proportion to the pack's size, re-armed by
          // every progress report: a worker that answered the handshake
          // and then never reports is terminated and the decode
          // continues sliced, not pending forever.
          const res = await decodeInWorker(w, name, data, registerCancel,
            opts.watchdogMs ?? watchdogFor(data.byteLength));
          if (res.cancelled) throw new PackDecodeCancelled();
          if (res.ok) return res.pack ? rehydratePack(res.pack) : null;
          if (!res.silent) throw new Error(res.error);
          // silent: fall through to the sliced path below; the shell
          // still runs workers, so workerSupport stays "yes".
        } else {
          if (cancelled) throw new PackDecodeCancelled();
          if (!injected) workerSupport = "no";
        }
      } catch (e) {
        if (e instanceof PackDecodeCancelled) throw e;
        if (!injected) workerSupport = "no";
      } finally {
        cancelHook = null;
        if (w && worker === w) worker = null;
        try { w?.terminate(); } catch { /* already gone */ }
      }
    }
    if (cancelled) throw new PackDecodeCancelled();
    via = "sliced";
    return decodeDroppedPackSliced(name, data,
      { ...opts.slice, isCancelled: () => cancelled });
  })();
  return { promise, cancel, via: () => via };
}
