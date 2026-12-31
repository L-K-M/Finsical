/**
 * Persistent local cache (IndexedDB). Two stores:
 *  - "packs": raw add-on/zip bytes keyed by fetch URL. archive.org
 *    entries are immutable per URL, so entries never expire.
 *  - "meta": small JSON records, timestamped — callers decide freshness
 *    and stale fallback. Cached listing pages live under "page:" keys
 *    with "pagestat:" stats and are trimmed oldest-first (pageGet/
 *    pagePut). Also holds user-supplied data (imported 'snd ' WAVs)
 *    that must NOT be LRU-evicted like the packs cache.
 * Both app webviews share one origin, so a pack fetched for the
 * panel's preview is already local when the tank page installs it —
 * and launch-time restores of installed add-ons go fully offline.
 * Every call degrades to null/no-op when IDB is unavailable
 * (private mode, old WKWebView) — callers always keep a fetch path.
 */

const DB_NAME = "finsical";
const DB_VER = 1;

let dbPromise: Promise<IDBDatabase | null> | null = null;
function openDb(): Promise<IDBDatabase | null> {
  if (!dbPromise) {
    const p: Promise<IDBDatabase | null> = new Promise((res) => {
      if (typeof indexedDB === "undefined") { res(null); return; }
      let req: IDBOpenDBRequest;
      try { req = indexedDB.open(DB_NAME, DB_VER); }
      catch { res(null); return; }
      req.onupgradeneeded = () => {
        req.result.createObjectStore("packs");
        req.result.createObjectStore("meta");
      };
      req.onsuccess = () => {
        const db = req.result;
        // The browser can close a connection itself (site data
        // cleared, WebKit's storage process lost). Forget it, so the
        // next call opens a fresh one: kept, every transaction would
        // throw for the rest of the session, and the tank and the
        // Import window run for days.
        db.onclose = () => { if (dbPromise === p) dbPromise = null; };
        // A newer version opening elsewhere waits on this connection:
        // step aside rather than block its upgrade forever.
        db.onversionchange = () => {
          db.close();
          if (dbPromise === p) dbPromise = null;
        };
        res(db);
      };
      // A failed open can be passing (WebKit's storage process still
      // coming back after it was lost), so the next call tries again
      // rather than keep the cache off for the session. Where it
      // fails for good, each call costs one failed open request, and
      // handled here, it shouldn't also log as an unhandled error.
      req.onerror = (e) => {
        e.preventDefault();
        if (dbPromise === p) dbPromise = null;
        res(null);
      };
      // A blocking tab's older version can clear any moment — don't
      // memoize this null or the cache stays off for the session.
      req.onblocked = () => {
        if (dbPromise === p) dbPromise = null;
        res(null);
        // The promise already settled; if the blocker clears and this
        // superseded request still succeeds, close — don't leak — it.
        req.onsuccess = () => {
          try { req.result.close(); } catch { /* already closed */ }
        };
      };
    });
    dbPromise = p;
  }
  return dbPromise;
}

/** A transaction on the open database, or null where there is none. A
 * connection closed under us without a close event (InvalidStateError
 * from transaction()) is dropped and reopened once; anything else
 * throws, for the caller to treat as a failed operation. */
async function transact(stores: string | string[],
                        mode: IDBTransactionMode):
    Promise<IDBTransaction | null> {
  const p = openDb();
  const d = await p;
  if (!d) return null;
  try { return d.transaction(stores, mode); }
  catch (e) {
    if (!(e instanceof DOMException && e.name === "InvalidStateError"))
      throw e;
    if (dbPromise === p) dbPromise = null;
    const again = await openDb();
    return again ? again.transaction(stores, mode) : null;
  }
}

// Best-effort: an unpersisted origin can be evicted wholesale under
// storage pressure, silently wiping the offline cache. Asked on the
// first write, not at first open — a browser that prompts for the
// grant shouldn't pop a storage permission before anything is stored.
let persistAsked = false;
function askPersist(): void {
  if (persistAsked) return;
  persistAsked = true;
  try { void navigator.storage?.persist()?.catch(() => {}); }
  catch { /* unsupported */ }
}

function rw<T>(store: string, mode: IDBTransactionMode,
               run: (s: IDBObjectStore) => IDBRequest<T>
): Promise<T | null> {
  if (mode === "readwrite") askPersist();
  return transact(store, mode).catch(() => null).then((tx) => {
    if (!tx) return null;
    return new Promise<T | null>((res) => {
      try {
        const rq = run(tx.objectStore(store));
        // Settle on commit — a request "success" can still abort at
        // commit time (quota), which must not read as a stored value.
        // A read that found something counts as stored data too —
        // read-mostly sessions deserve the eviction grant the same as
        // writers (the ask still never precedes a populated store).
        // Empty enumerations prove nothing: getAll/getAllKeys resolve
        // to [] and count() to 0 on an empty store.
        tx.oncomplete = () => {
          const v = rq.result;
          const found = v != null &&
            (Array.isArray(v) ? v.length > 0 : v !== 0);
          if (mode === "readonly" && found) askPersist();
          res(v ?? null); // get-miss → null
        };
        rq.onerror = () => res(null);
        tx.onerror = tx.onabort = () => res(null);
      } catch { res(null); }
    });
  });
}

/** Dropped packs and pictures persist under a `local:` key — the
 * scheme is shared by the store (trim exemption), the importer (decode
 * path) and the tank (mint/delete), so it lives here, defined once. */
export const LOCAL_PREFIX = "local:";
export function isLocalPack(url: string): boolean {
  return url.startsWith(LOCAL_PREFIX);
}

export function packGet(url: string): Promise<Uint8Array | null> {
  const got = rw<Uint8Array>("packs", "readonly", (s) => s.get(url));
  // Refresh the stat's age on hit so eviction is least-recently-used
  // rather than first-in — also backfills entries that lack one.
  void got.then((d) => {
    if (!d) return;
    rw("meta", "readwrite", (s) =>
      s.put({ bytes: d.byteLength, at: Date.now() }, STAT_PREFIX + url))
      .catch(() => {}); // cache touches never surface errors
  });
  return got;
}

/** Whether bytes are stored under `url`: null when the store could not
 *  be asked. packGet answers null for both a miss and a failed read,
 *  so a caller about to forget something asks here first. */
export async function packHas(url: string): Promise<boolean | null> {
  const n = await rw<number>("packs", "readonly", (s) => s.count(url));
  return n === null ? null : n > 0;
}

/** Rough ceiling for the byte cache — unbounded puts could push the
 * origin over quota, after which every write fails silently. Each
 * pack's size/age is recorded in "meta" as packstat:{url} →
 * {bytes, at} so trimming can evict oldest-first across sessions. */
const PACK_BUDGET = 150 * 1024 * 1024;
const STAT_PREFIX = "packstat:";

async function trimPacks(): Promise<void> {
  try {
    const tx = await transact(["meta", "packs"], "readwrite");
    if (!tx) return;
    await new Promise<void>((res) => {
      tx.oncomplete = tx.onabort = () => res();
      // A request error still aborts the transaction (onabort resolves
      // the promise above) — it must not also bubble into window.onerror.
      tx.onerror = (e) => { e.stopPropagation(); };
      const meta = tx.objectStore("meta");
      const packs = tx.objectStore("packs");
      // Range-bound to stat keys — an unscoped getAll would
      // deserialize every cached listing page on each pack save.
      const range = IDBKeyRange.bound(STAT_PREFIX, STAT_PREFIX + "\uffff");
      const vals = meta.getAll(range);
      vals.onsuccess = () => {
        const keys = meta.getAllKeys(range);
        keys.onsuccess = () => {
          // getAll/getAllKeys both return in key order — index-aligned.
          let total = 0;
          const recs: { stat: IDBValidKey; url: string; at: number;
                        bytes: number }[] = [];
          keys.result.forEach((k, i) => {
            if (typeof k !== "string" || !k.startsWith(STAT_PREFIX))
              return;
            const v = vals.result[i] as
              { bytes?: unknown; at?: unknown } | undefined;
            const bytes = typeof v?.bytes === "number" ? v.bytes : 0;
            const at = typeof v?.at === "number" ? v.at : 0;
            const url = k.slice(STAT_PREFIX.length);
            // User-dropped packs (local:) are stored user data, not a
            // fetch cache — the only copy of the file lives here, so
            // they neither count against the budget nor ever evict.
            if (isLocalPack(url)) return;
            total += bytes;
            recs.push({ stat: k, url, at, bytes });
          });
          recs.sort((a, b) => a.at - b.at); // oldest evicts first
          for (const r of recs) {
            if (total <= PACK_BUDGET) break;
            packs.delete(r.url);
            meta.delete(r.stat);
            total -= r.bytes;
          }
        };
      };
    });
  } catch { /* trimming is best-effort */ }
}

/** The dropped files the store holds (`local:` keys), each with when it
 * was last written or read (0 when it has no stat), so the tank can
 * sweep the ones no add-on owns. [] when the store can't be read. */
export async function localPacks(): Promise<{ url: string; at: number }[]> {
  try {
    const tx = await transact(["packs", "meta"], "readonly");
    if (!tx) return [];
    return await new Promise((res) => {
      const out: { url: string; at: number }[] = [];
      const keys = tx.objectStore("packs").getAllKeys(
        IDBKeyRange.bound(LOCAL_PREFIX, LOCAL_PREFIX + "\uffff"));
      keys.onsuccess = () => {
        const meta = tx.objectStore("meta");
        for (const k of keys.result) {
          if (typeof k !== "string" || !isLocalPack(k)) continue;
          const stat = meta.get(STAT_PREFIX + k);
          stat.onsuccess = () => {
            const at = (stat.result as { at?: unknown } | undefined)?.at;
            out.push({ url: k, at: typeof at === "number" ? at : 0 });
          };
        }
      };
      tx.oncomplete = () => res(out);
      tx.onerror = (e) => { e.stopPropagation(); };
      tx.onabort = () => res([]);
    });
  } catch { return []; }
}

export function packPut(url: string, data: Uint8Array): Promise<unknown> {
  askPersist();
  // Pack bytes and their trim stat commit in one transaction — a stat
  // orphaned by mid-write teardown would leave the pack invisible to
  // the budget and unevictable. Still fire-and-forget for callers:
  // caching must never block or fail a fetch path.
  // transact throws on a backend failure — catch, so it can't break
  // the never-fail contract.
  const put = transact(["packs", "meta"], "readwrite").catch(() => null)
    .then((tx) => tx && new Promise<unknown>((res) => {
      try {
        tx.objectStore("packs").put(data, url);
        tx.objectStore("meta").put(
          { bytes: data.byteLength, at: Date.now() }, STAT_PREFIX + url);
        tx.oncomplete = () => res(true);
        tx.onerror = (e) => { e.stopPropagation(); };
        tx.onabort = () => res(null);
      } catch { res(null); }
    }));
  void put.then((ok) => {
    if (ok == null) return; // put failed — nothing to trim
    void trimPacks().catch(() => {});
  });
  return put;
}
export function packDelete(url: string): Promise<unknown> {
  // Drop the bytes and their trim stat together — a lone stat would
  // make trimPacks() count bytes that no longer exist.
  return transact(["packs", "meta"], "readwrite").catch(() => null)
    .then((tx) => tx && new Promise<unknown>((res) => {
      try {
        tx.objectStore("packs").delete(url);
        tx.objectStore("meta").delete(STAT_PREFIX + url);
        tx.oncomplete = () => res(true);
        tx.onerror = (e) => { e.stopPropagation(); };
        tx.onabort = () => res(null);
      } catch { res(null); }
    }));
}
export function metaGet<T>(key: string): Promise<T | null> {
  return rw<T>("meta", "readonly", (s) => s.get(key));
}
export function metaPut(key: string, val: unknown): Promise<unknown> {
  return rw("meta", "readwrite", (s) => s.put(val, key));
}

// ---- cached listing pages (L-06) ---------------------------------------
// Listing HTML persists under a `page:` key with a `pagestat:` stat
// ({bytes, at}) in the same store, so the cache is trimmed like the
// packs are: oldest first, under a byte budget and a count cap. Before
// the prefix existed, pages sat under their raw URL with no stat and
// were never trimmed; pageGet migrates them on first hit.
export const PAGE_PREFIX = "page:";
const PAGE_STAT_PREFIX = "pagestat:";
/** Listing HTML is a few hundred KB per collection at most; the catalog
 *  is fixed, so these caps bound the store explicitly rather than by
 *  hope. */
const PAGE_BUDGET = 8 * 1024 * 1024;
const PAGE_MAX = 64;

/** A cached listing page's record. */
export interface StoredPage { t: number; html: string }
/** Structured-clone size estimate of a page record (UTF-16 chars). */
function pageBytes(p: StoredPage): number {
  return 16 + p.html.length * 2;
}

/** A listing stat considered for eviction. */
export interface PageStat { key: string; bytes: number; at: number }

/** The stat keys to evict so the page cache stays within `budget` bytes
 *  and `max` entries: oldest `at` first. The newest entry never evicts
 *  — trimPages runs right after the newest page was written, and an
 *  over-budget page would otherwise be dropped at once. Pure, for
 *  tests. */
export function planPageEvict(stats: readonly PageStat[],
                              budget: number, max: number): string[] {
  const sorted = [...stats].sort((a, b) => a.at - b.at);
  let total = 0;
  for (const s of stats) total += s.bytes;
  const drop: string[] = [];
  // All but the newest are candidates, oldest first.
  for (const s of sorted.slice(0, -1)) {
    if (total <= budget && stats.length - drop.length <= max) break;
    drop.push(s.key);
    total -= s.bytes;
  }
  return drop;
}

/** Read a cached listing page, refreshing its stat's age on hit so
 *  eviction is least-recently-used. Legacy raw-URL entries (written
 *  before the page: prefix) are migrated on first hit. */
export function pageGet(page: string): Promise<StoredPage | null> {
  const key = PAGE_PREFIX + page;
  const got = rw<StoredPage>("meta", "readonly", (s) => s.get(key));
  void got.then((d) => {
    if (d) {
      rw("meta", "readwrite", (s) =>
        s.put({ bytes: pageBytes(d), at: Date.now() },
              PAGE_STAT_PREFIX + page)).catch(() => {});
      return;
    }
    // Legacy: the page sat under its raw URL with no stat.
    rw<StoredPage>("meta", "readonly", (s) => s.get(page)).then((old) => {
      if (!old || typeof old.html !== "string") return;
      void transact("meta", "readwrite").then((tx) => {
        if (!tx) return;
        try {
          const m = tx.objectStore("meta");
          m.put(old, key);
          m.put({ bytes: pageBytes(old), at: Date.now() },
                PAGE_STAT_PREFIX + page);
          m.delete(page); // raw URL key goes — it is now under page:
        } catch { /* best-effort */ }
      });
    }).catch(() => {});
  });
  return got;
}

/** Store a listing page with its stat in one transaction, then trim
 *  the page cache. Fire-and-forget for callers, like packPut. */
export function pagePut(page: string, rec: StoredPage): Promise<unknown> {
  askPersist();
  const key = PAGE_PREFIX + page;
  const put = transact("meta", "readwrite").catch(() => null)
    .then((tx) => tx && new Promise<unknown>((res) => {
      try {
        const m = tx.objectStore("meta");
        m.put(rec, key);
        m.put({ bytes: pageBytes(rec), at: Date.now() },
              PAGE_STAT_PREFIX + page);
        tx.oncomplete = () => res(true);
        tx.onerror = (e) => { e.stopPropagation(); };
        tx.onabort = () => res(null);
      } catch { res(null); }
    }));
  void put.then((ok) => {
    if (ok == null) return;
    void trimPages().catch(() => {});
  });
  return put;
}

/** Evict cached listing pages oldest-first until the cache is within
 *  PAGE_BUDGET bytes and PAGE_MAX entries. Best-effort, like
 *  trimPacks. */
async function trimPages(): Promise<void> {
  try {
    const tx = await transact("meta", "readwrite");
    if (!tx) return;
    await new Promise<void>((res) => {
      tx.oncomplete = tx.onabort = () => res();
      tx.onerror = (e) => { e.stopPropagation(); };
      const meta = tx.objectStore("meta");
      // Range-bound to stat keys — an unscoped getAll would
      // deserialize every page body on each trim.
      const range = IDBKeyRange.bound(PAGE_STAT_PREFIX,
                                     PAGE_STAT_PREFIX + "\uffff");
      const vals = meta.getAll(range);
      vals.onsuccess = () => {
        const keys = meta.getAllKeys(range);
        keys.onsuccess = () => {
          const stats: PageStat[] = [];
          keys.result.forEach((k, i) => {
            if (typeof k !== "string" || !k.startsWith(PAGE_STAT_PREFIX))
              return;
            const v = vals.result[i] as
              { bytes?: unknown; at?: unknown } | undefined;
            stats.push({ key: k.slice(PAGE_STAT_PREFIX.length),
                         bytes: typeof v?.bytes === "number" ? v.bytes : 0,
                         at: typeof v?.at === "number" ? v.at : 0 });
          });
          for (const k of planPageEvict(stats, PAGE_BUDGET, PAGE_MAX)) {
            meta.delete(PAGE_PREFIX + k);
            meta.delete(PAGE_STAT_PREFIX + k);
          }
        };
      };
    });
  } catch { /* trimming is best-effort */ }
}

// User-imported 'snd ' sets, WAV-wrapped, keyed under one record.
// Stored as structured-cloned bytes — no base64 overhead — and merged
// by resource name so a second dropped fork extends rather than
// replaces. Not part of the pack LRU: this is user data, not cache.
const SNDS_KEY = "snds";
// Generous ceiling — a full 25-sound original set is ~2MB. Without a
// cap, repeated drops of large forks pin unbounded permanent storage.
const SNDS_CAP = 64 * 1024 * 1024;
export interface StoredSnd { name: string; wav: Uint8Array }
export function sndsGet(): Promise<StoredSnd[] | null> {
  return metaGet<StoredSnd[]>(SNDS_KEY);
}
// Merge stored records with incoming ones under the byte cap. Incoming
// records are budgeted first so a fresh drop isn't evicted by stale
// stored ones; an incoming record always replaces its stored namesake.
export function capSnds(cur: StoredSnd[] | null, records: StoredSnd[],
                        cap = SNDS_CAP): { out: StoredSnd[];
                                           dropped: number } {
  const m = new Map((cur ?? []).map((r) => [r.name, r]));
  for (const r of records) m.set(r.name, r);
  let used = 0;
  const fresh = new Map(records.map((r) => [r.name, r]));
  const out = [...fresh.values()]
    .concat([...m.values()].filter((r) => !fresh.has(r.name)))
    // Only budget what's kept — an oversized record is skipped, not
    // allowed to starve smaller records behind it.
    .filter((r) => used + r.wav.byteLength <= cap &&
                  (used += r.wav.byteLength, true));
  return { out, dropped: m.size - out.length };
}

/** One transaction owns the read and edit: IndexedDB serializes it
 * against edits from other windows too. Keep the put inside onsuccess,
 * without an await that could let the transaction become inactive.
 * The transaction comes from transact(), so a connection the browser
 * closed under the store reopens here the same as everywhere else.
 * Unlike cache misses, failures reject; success means the edit committed. */
function mutateSnds(update: (cur: StoredSnd[] | null) => StoredSnd[] | null):
    Promise<boolean | null> {
  return transact("meta", "readwrite").then((tx) => {
    if (!tx) throw new Error("IndexedDB unavailable");
    return new Promise<boolean | null>((resolve, reject) => {
      try {
        const store = tx.objectStore("meta");
        const read = store.get(SNDS_KEY);
        let changed: true | null = null;
        let failure: unknown;
        tx.oncomplete = () => resolve(changed);
        tx.onabort = () => reject(failure ?? tx.error ??
                                  new Error("snd store transaction aborted"));
        // Let request errors abort the transaction, but not bubble into
        // window.onerror: callers handle the rejection after the abort.
        tx.onerror = (e) => e.stopPropagation();
        read.onerror = (e) => {
          e.stopPropagation();
          failure = read.error;
        };
        read.onsuccess = () => {
          try {
            const out = update(read.result ?? null);
            if (out === null) return;

            const write = store.put(out, SNDS_KEY);
            changed = true;
            askPersist();
            write.onerror = (e) => {
              e.stopPropagation();
              failure = write.error;
            };
          } catch (e) {
            failure = e;
            tx.abort();
          }
        };
      } catch (e) { reject(e); }
    });
  });
}

/** The capped merge policy sndsMerge applies inside its transaction. */
function mergeSnds(cur: StoredSnd[] | null, records: StoredSnd[]): StoredSnd[] {
  const { out, dropped } = capSnds(cur, records);
  if (dropped)
    console.warn(`snd store over ${SNDS_CAP >> 20}MB cap; dropped`,
                 dropped, "records");
  return out;
}

// Serialize merges: read-modify-write means two overlapping calls can
// lose records when both read the same baseline before either writes.
let sndsChain: Promise<unknown> = Promise.resolve();
export function sndsMerge(records: StoredSnd[]): Promise<unknown> {
  const run = sndsChain.then(() =>
    mutateSnds((cur) => mergeSnds(cur, records)));
  sndsChain = run.catch(() => {}); // a failed merge mustn't poison the chain
  return run;
}

/** Drop records by name — add-on uninstall. Serialized with merges so a
 * removal can't be overwritten by a merge that read the old baseline. */
export function sndsRemove(names: Iterable<string>): Promise<unknown> {
  const drop = new Set(names);
  if (!drop.size) return Promise.resolve(null);
  const run = sndsChain.then(() => mutateSnds((cur) => {
    if (!cur?.length) return null;
    const out = cur.filter((r) => !drop.has(r.name));
    return out.length === cur.length ? null : out;
  }));
  sndsChain = run.catch(() => {});
  return run;
}
