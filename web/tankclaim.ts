/** Single-owner lease for the tank page. Two same-origin index.html
 * tabs would both simulate, both answer every mutating bus op, and
 * both write the same localStorage save — last writer wins and saves
 * interleave. The first tab holds a lease and re-stamps it on a
 * heartbeat; a second tab sees the fresh lease and runs view-only
 * (no saves, no bus answers) until the lease lapses, then reloads to
 * claim it.
 *
 * localStorage is the lease store because BroadcastChannel can't be
 * asked "is anyone else there" synchronously, and the claim must be
 * decided before the first save runs during module eval. A page that
 * crashes never releases its lease, so the shell's recovery reload
 * would start view-only; the owner also notes its lease id in
 * sessionStorage. A native shell can take that lease back immediately.
 * Browsers wait for expiry because a new tab can copy sessionStorage. */

export const LEASE_KEY = "finsical:tank-owner";
/** A lease untouched this long is dead — its tab closed or crashed
 * before pagehide could release it. */
export const LEASE_TTL_MS = 4_000;
/** Owner re-stamp period; well under the TTL so a busy main thread
 * can miss a beat without losing the tank. */
export const LEASE_BEAT_MS = 1_500;

export interface TankLease { id: string; at: number }

/** Storage narrowed to the lease operations — injectable for tests. */
export interface LeaseStore {
  get(): string | null;
  set(v: string): void;
  clear(): void;
}

export function readLease(raw: string | null): TankLease | null {
  try {
    const l = JSON.parse(raw ?? "") as Partial<TankLease> | null;
    if (l && typeof l.id === "string" && l.id !== "" &&
        typeof l.at === "number" && Number.isFinite(l.at))
      return { id: l.id, at: l.at };
  } catch { /* corrupt — treat as absent */ }
  return null;
}

export function leaseAlive(l: TankLease | null, now: number): boolean {
  return l !== null && now - l.at < LEASE_TTL_MS;
}

/** Try to take the lease for `id`. False while another id's lease is
 * fresh; a missing or expired lease is taken over. */
export function tryClaim(s: LeaseStore, id: string,
                         now: number): boolean {
  const cur = readLease(s.get());
  if (cur !== null && cur.id !== id && leaseAlive(cur, now)) return false;
  s.set(JSON.stringify({ id, at: now }));
  return true;
}

/** Re-stamp while `id` still holds the lease. False once the record
 * names another id (a same-instant claim race) or is gone, so the
 * caller knows it lost the tank. */
export function beatLease(s: LeaseStore, id: string,
                          now: number): boolean {
  if (readLease(s.get())?.id !== id) return false;
  s.set(JSON.stringify({ id, at: now }));
  return true;
}

/** Give the lease back — the owner's pagehide — so a spectator can
 * take over on its next poll instead of waiting out the TTL. */
export function releaseLease(s: LeaseStore, id: string): void {
  if (readLease(s.get())?.id === id) s.clear();
}

/** Where the tank page notes the id of the lease it holds, in
 *  sessionStorage: that is per browsing context (a tab, one web view)
 *  and outlives a renderer crash, while the lease in localStorage is
 *  shared by every page of the origin. */
export const HELD_KEY = "finsical:tank-owner-held";

/** Storage narrowed to the held-id operations — injectable for tests. */
export interface HeldStore {
  get(): string | null;
  set(v: string): void;
  remove(): void;
}

/** Whether a page may take the tank back from `lease`, a fresh lease
 *  another id holds: only when that id is the one this browsing
 *  context's last page held. A renderer crash ends a page without its
 *  pagehide, so its lease stays fresh for the TTL while the shell
 *  reloads the page (after 0.5 s on macOS); without this the new page
 *  opens view-only, says the tank is open in another window, and
 *  reloads again once the lease lapses. */
export function takesBack(lease: TankLease, held: string | null): boolean {
  return held !== null && lease.id === held;
}

export interface TankClaim {
  /** This tab holds the lease — it may save and answer the bus.
   * Live for the owner: reads the lease, and turns false the moment
   * it is lost (before onLost runs), so a save racing the loss — the
   * pagehide of the reload onLost starts — is refused too. */
  readonly owned: boolean;
  /** Spectator poll: the owner's lease is missing or stale, so this
   * tab can reload and claim the tank. */
  ownerGone(): boolean;
}

/** Claim the tank for this tab. `onLost` fires when a same-instant
 * claim race stole the lease mid-session — the right response is a
 * reload, which re-runs the claim as a spectator. `held` is where the
 * owner notes its lease id for the page that replaces it here.
 *
 * Degrades honestly: when localStorage can't be written at all
 * (private mode), there is nothing to coordinate with — the claim
 * reports owned with no heartbeat, matching pre-guard behavior. */
export function claimTank(onLost: () => void,
                          storage: LeaseStore = {
    get: () => { try { return localStorage.getItem(LEASE_KEY); }
                 catch { return null; } },
    set: (v) => { try { localStorage.setItem(LEASE_KEY, v); }
                 catch { /* storage off */ } },
    clear: () => { try { localStorage.removeItem(LEASE_KEY); }
                   catch { /* storage off */ } },
  }, held: HeldStore = {
    get: () => { try { return sessionStorage.getItem(HELD_KEY); }
                 catch { return null; } },
    set: (v) => { try { sessionStorage.setItem(HELD_KEY, v); }
                 catch { /* storage off */ } },
    remove: () => { try { sessionStorage.removeItem(HELD_KEY); }
                    catch { /* storage off */ } },
  }, context: "browser" | "shell" = "browser"): TankClaim {
  const id = `t${Date.now().toString(36)}${Math.random().toString(36)
    .slice(2)}`;
  const spectate = (): TankClaim => ({
    owned: false,
    ownerGone: () => !leaseAlive(readLease(storage.get()), Date.now()),
  });
  if (!tryClaim(storage, id, Date.now())) {
    // Someone else's fresh lease: this context's own dead page's (a
    // crash recovery: takesBack) or a live owner's. Our own we write
    // over; the read-back below then verifies it like any claim.
    const rival = readLease(storage.get());
    // A browser can copy sessionStorage into another live tab. Only a
    // shell with one tank web view can use the held id as proof of a crash.
    if (context !== "shell" || !rival || !takesBack(rival, held.get()))
      return spectate();
    storage.set(JSON.stringify({ id, at: Date.now() }));
  }
  // Null read-back = unwritable store (private mode): nothing to
  // coordinate with, hold the claim without a heartbeat. A different
  // id = a rival's claim landed between our write and this read —
  // fresh rival: we lost the race and spectate; stale rival: retake.
  const back = readLease(storage.get());
  if (back === null) return { owned: true, ownerGone: () => false };
  if (back.id !== id) {
    if (leaseAlive(back, Date.now())) return spectate();
    storage.set(JSON.stringify({ id, at: Date.now() }));
    // Verify the retake like the initial claim: a live rival that
    // overwrote it wins, or two stale-claim observers would both
    // "retake" and run as dual owners until the first beat.
    const retaken = readLease(storage.get());
    if (retaken !== null && retaken.id !== id &&
        leaseAlive(retaken, Date.now()))
      return spectate();
    // The read-back still doesn't name us and no live rival does:
    // our writes aren't landing (a readable but unwritable store
    // still holding a stale lease). Degrade like the null read-back
    // above — owned without a heartbeat — rather than arm a beat
    // that fails at once and reloads the tab in a loop.
    if (retaken === null || retaken.id !== id)
      return { owned: true, ownerGone: () => false };
  }
  // Owned: the next page of this context may take the lease back.
  held.set(id);
  // The owner's claim: `owned` is live — it reads the lease, so it
  // turns false the moment a rival takes over, even before the next
  // beat notices. `lost` covers the window after the beat/pageshow
  // fired onLost; `releasing` keeps our own pagehide release from
  // reading as a loss (main.ts's saveTank listens on the same event,
  // after ours).
  let lost = false;
  let releasing = false;
  const claim: TankClaim = {
    get owned() {
      return !lost && (releasing || readLease(storage.get())?.id === id);
    },
    ownerGone: () => false,
  };
  const beat = setInterval(() => {
    if (beatLease(storage, id, Date.now())) return;
    clearInterval(beat);
    lost = true; // before onLost: the reload's pagehide save must not write
    onLost();
  }, LEASE_BEAT_MS);
  // Node tests drive the pure functions; the pagehide/pageshow pair
  // is browser-only.
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", () => {
      clearInterval(beat);
      // Our own release is not a loss — but only while the lease
      // still names this tab. A tab whose hidden heartbeat never ran
      // has already lost it: leaving releasing false keeps `owned`
      // false for the saveTank listener that follows, so its older
      // tank can't overwrite the new owner's.
      if (readLease(storage.get())?.id === id) releasing = true;
      releaseLease(storage, id);
      // A lease released in the ordinary way is nobody's to take back.
      held.remove();
    });
    // A pagehide into the bfcache released the lease and stopped the
    // heartbeat — on restore someone else may own the tank now, so
    // re-run the claim from scratch (onLost reloads in main.ts).
    window.addEventListener("pageshow", (e) => {
      if (e.persisted) { lost = true; onLost(); }
    });
  }
  return claim;
}
