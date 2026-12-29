import { afterEach, describe, expect, it, vi } from "vitest";
import { beatLease, claimTank, LEASE_BEAT_MS, LEASE_TTL_MS,
         readLease, releaseLease, tryClaim }
  from "./tankclaim.js";
import type { LeaseStore } from "./tankclaim.js";

/** A localStorage-shaped fake: a single slot the tests can corrupt. */
function fakeStore(): { store: LeaseStore;
                        setRaw(v: string | null): void } {
  let v: string | null = null;
  return {
    store: { get: () => v, set: (x) => { v = x; },
             clear: () => { v = null; } },
    setRaw: (x) => { v = x; },
  };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("tank lease", () => {
  it("denies a second tab while the owner's lease is fresh", () => {
    const { store } = fakeStore();
    expect(tryClaim(store, "a", 1_000)).toBe(true);
    expect(tryClaim(store, "b", 1_500)).toBe(false);
    expect(readLease(store.get())?.id).toBe("a"); // owner untouched
  });

  it("hands the tank over once the lease goes stale", () => {
    const { store } = fakeStore();
    tryClaim(store, "a", 1_000);
    expect(tryClaim(store, "b", 1_000 + LEASE_TTL_MS + 1)).toBe(true);
    expect(readLease(store.get())?.id).toBe("b");
  });

  it("beats only while it still owns the lease", () => {
    const { store, setRaw } = fakeStore();
    tryClaim(store, "a", 1_000);
    expect(beatLease(store, "a", 2_000)).toBe(true);
    expect(readLease(store.get())?.at).toBe(2_000);
    // A same-instant claim race overwrote us — the next beat says so.
    setRaw(JSON.stringify({ id: "b", at: 2_500 }));
    expect(beatLease(store, "a", 3_000)).toBe(false);
    expect(readLease(store.get())?.id).toBe("b"); // don't clobber it
  });

  it("release frees only our own lease", () => {
    const { store, setRaw } = fakeStore();
    tryClaim(store, "a", 1_000);
    releaseLease(store, "b"); // a stranger can't release ours
    expect(readLease(store.get())?.id).toBe("a");
    releaseLease(store, "a");
    expect(readLease(store.get())).toBeNull();
    setRaw("not json");
    expect(readLease(store.get())).toBeNull(); // corrupt = absent
  });

  it("claimTank reports the denial and sees the owner leave", () => {
    const { store, setRaw } = fakeStore();
    tryClaim(store, "a", Date.now());
    const c = claimTank(() => {}, store);
    expect(c.owned).toBe(false);
    expect(c.ownerGone()).toBe(false);
    setRaw(JSON.stringify({ id: "a", at: Date.now() - LEASE_TTL_MS }));
    expect(c.ownerGone()).toBe(true);
  });

  it("claimTank degrades to owned when storage can't be written", () => {
    // Private mode: get always misses, set silently no-ops — nothing
    // to coordinate with, so holding the claim beats a reload loop.
    const dead: LeaseStore = { get: () => null, set: () => {},
                               clear: () => {} };
    const c = claimTank(() => {}, dead);
    expect(c.owned).toBe(true);
    expect(c.ownerGone()).toBe(false);
  });

  it("claimTank spectates when a rival's write lands mid-claim", () => {
    // Two tabs claiming in the same instant: our set() lands, then the
    // rival's overwrites before our read-back — we lost, not degraded.
    const { store, setRaw } = fakeStore();
    const racing: LeaseStore = {
      get: store.get,
      set: (v) => { store.set(v);
                    setRaw(JSON.stringify({ id: "b",
                                            at: Date.now() })); },
      clear: store.clear,
    };
    const c = claimTank(() => {}, racing);
    expect(c.owned).toBe(false);
    expect(readLease(store.get())?.id).toBe("b");
  });

  it("claimTank retakes a stale rival's lease", () => {
    vi.useFakeTimers();
    const { store, setRaw } = fakeStore();
    setRaw(JSON.stringify({ id: "b", at: Date.now() - 86_400_000 }));
    const c = claimTank(() => {}, store);
    expect(c.owned).toBe(true);
    expect(readLease(store.get())?.id).not.toBe("b");
  });

  it("claimTank spectates when a rival overwrites the retake", () => {
    vi.useFakeTimers();
    const { store, setRaw } = fakeStore();
    setRaw(JSON.stringify({ id: "b", at: Date.now() - 86_400_000 }));
    // The retake's own set() races a live rival's write — the read-back
    // must see it and yield rather than report ownership anyway.
    const racing: LeaseStore = {
      get: store.get,
      set: (v) => { store.set(v);
                    setRaw(JSON.stringify({ id: "c",
                                            at: Date.now() })); },
      clear: store.clear,
    };
    const c = claimTank(() => {}, racing);
    expect(c.owned).toBe(false);
    expect(readLease(store.get())?.id).toBe("c");
  });

  it("degrades to owned without a heartbeat when a stale lease survives our writes", () => {
    // Readable but unwritable storage still holding a stale lease:
    // tryClaim's set and the retake's set both no-op, so both read-backs
    // show the stale rival. The claim must degrade to owned without a
    // heartbeat — arming one would fail at its first beat and reload
    // the tab in a loop.
    vi.useFakeTimers();
    const stale = JSON.stringify({ id: "b", at: 0 });
    const readonly: LeaseStore = { get: () => stale,
                                   set: () => {}, clear: () => {} };
    let lost = 0;
    const c = claimTank(() => { lost++; }, readonly);
    expect(c.owned).toBe(true);
    vi.advanceTimersByTime(LEASE_BEAT_MS * 4);
    expect(lost).toBe(0); // no heartbeat armed, so no onLost, no reload loop
  });

  it("retake verify yields to a live rival that overwrites the retake", () => {
    // Reaches the retake branch's second check: the first set is
    // answered with a stale rival (so the initial claim proceeds to
    // retake), the retake's own set is answered with a live one.
    vi.useFakeTimers();
    let sets = 0;
    let v: string | null = JSON.stringify({ id: "b", at: 0 }); // stale
    const racing: LeaseStore = {
      get: () => v,
      set: () => {
        sets++;
        v = sets === 1
          ? JSON.stringify({ id: "b", at: 0 })
          : JSON.stringify({ id: "c", at: Date.now() });
      },
      clear: () => { v = null; },
    };
    const c = claimTank(() => {}, racing);
    expect(c.owned).toBe(false);
    expect(readLease(racing.get())?.id).toBe("c");
  });

  it("onLost fires when the lease is stolen mid-session", () => {
    vi.useFakeTimers();
    const { store, setRaw } = fakeStore();
    let lost = 0;
    const c = claimTank(() => { lost++; }, store);
    expect(c.owned).toBe(true);
    vi.advanceTimersByTime(LEASE_BEAT_MS); // own beat re-stamps
    expect(lost).toBe(0);
    setRaw(JSON.stringify({ id: "b", at: Date.now() }));
    vi.advanceTimersByTime(LEASE_BEAT_MS);
    expect(lost).toBe(1);
  });

  it("owned is live: false from the moment the lease is lost, before onLost", () => {
    // A tab that lost the lease must not save during its own reload —
    // saveTank asks claim.owned, so it has to read false already inside
    // onLost, and without a heartbeat having run first.
    vi.useFakeTimers();
    const { store, setRaw } = fakeStore();
    let ownedAtLost: boolean | null = null;
    const c = claimTank(() => { ownedAtLost = c.owned; }, store);
    expect(c.owned).toBe(true);
    setRaw(JSON.stringify({ id: "b", at: Date.now() })); // rival took over
    expect(c.owned).toBe(false); // live read, no beat needed
    vi.advanceTimersByTime(LEASE_BEAT_MS);
    expect(ownedAtLost).toBe(false); // false already when onLost ran
    expect(c.owned).toBe(false);
  });

  it("owned stays true through our own pagehide release", () => {
    // pagehide releases the lease; the saveTank listener registered
    // after claimTank's must still see owned=true on the way out.
    const { store, setRaw } = fakeStore();
    let pagehide: (() => void) | null = null;
    const win = { addEventListener: (t: string, fn: () => void) => {
      if (t === "pagehide") pagehide = fn;
    } };
    vi.stubGlobal("window", win);
    const c = claimTank(() => {}, store);
    expect(c.owned).toBe(true);
    pagehide!();
    expect(readLease(store.get())).toBeNull(); // released
    expect(c.owned).toBe(true); // our own release is not a loss
    vi.unstubAllGlobals();
  });

  it("owned is false on pagehide after a rival took the lease", () => {
    // A hidden tab whose heartbeat never ran is closed after a rival
    // took over: its pagehide release must not count as ownership, or
    // the saveTank listener after it writes the older tank over the
    // new owner's.
    const { store, setRaw } = fakeStore();
    let pagehide: (() => void) | null = null;
    const win = { addEventListener: (t: string, fn: () => void) => {
      if (t === "pagehide") pagehide = fn;
    } };
    vi.stubGlobal("window", win);
    const c = claimTank(() => {}, store);
    expect(c.owned).toBe(true);
    setRaw(JSON.stringify({ id: "b", at: Date.now() }));
    expect(c.owned).toBe(false);
    pagehide!();
    expect(c.owned).toBe(false);
    expect(readLease(store.get())?.id).toBe("b"); // rival untouched
    vi.unstubAllGlobals();
  });
});
