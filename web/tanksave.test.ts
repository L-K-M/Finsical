import { describe, expect, it } from "vitest";
import { BACKUP_KEY, clearUnreadable, installSave, isNewerSave, readRaw,
         SAVE_KEY, SAVE_VERSION, stashUnreadable, UNREADABLE_KEY, writeSave }
  from "./tanksave.js";
import type { StorageLike } from "./tanksave.js";

/** A localStorage-shaped fake, the tankclaim.test.ts LeaseStore pattern.
 * With `fail`, writes of the tank save itself throw the way a full
 * origin does (QuotaExceededError) — smaller sidecar writes still land. */
function fakeStore(fail = false): { store: StorageLike;
                                    data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    store: {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => {
        if (fail && k === SAVE_KEY)
          throw new DOMException("The quota has been exceeded.",
                                "QuotaExceededError");
        data.set(k, v);
      },
      removeItem: (k) => { data.delete(k); },
    },
    data,
  };
}

/** A store where every operation throws — storage blocked outright. */
function deadStore(): StorageLike {
  const boom = (): never => { throw new Error("storage off"); };
  return { getItem: boom, setItem: boom, removeItem: boom };
}

describe("writeSave", () => {
  it("writes and reports success", () => {
    const { store, data } = fakeStore();
    expect(writeSave(store, SAVE_KEY, '{"v":2}')).toBe(true);
    expect(data.get(SAVE_KEY)).toBe('{"v":2}');
  });

  it("reports failure and stores nothing when the write throws", () => {
    const { store, data } = fakeStore(true);
    expect(writeSave(store, SAVE_KEY, '{"v":2}')).toBe(false);
    expect(data.has(SAVE_KEY)).toBe(false);
  });
});

describe("readRaw", () => {
  it("reads what is there and null when absent", () => {
    const { store, data } = fakeStore();
    expect(readRaw(store, SAVE_KEY)).toBeNull();
    data.set(SAVE_KEY, "x");
    expect(readRaw(store, SAVE_KEY)).toBe("x");
  });

  it("reads null when even the read throws", () => {
    expect(readRaw(deadStore(), SAVE_KEY)).toBeNull();
  });
});

describe("unreadable sidecar", () => {
  it("stashes and clears it", () => {
    const { store, data } = fakeStore();
    stashUnreadable(store, "{corrupt");
    expect(data.get(UNREADABLE_KEY)).toBe("{corrupt");
    clearUnreadable(store);
    expect(data.has(UNREADABLE_KEY)).toBe(false);
  });

  it("never throws when the store is blocked", () => {
    const dead = deadStore();
    stashUnreadable(dead, "{corrupt"); // must not throw
    clearUnreadable(dead);             // must not throw
  });
});

describe("installSave", () => {
  it("backs the outgoing save up, then writes the new one", () => {
    const { store, data } = fakeStore();
    data.set(SAVE_KEY, '{"v":2,"old":true}');
    expect(installSave(store, '{"v":2,"new":true}')).toBe("written");
    expect(data.get(SAVE_KEY)).toBe('{"v":2,"new":true}');
    expect(data.get(BACKUP_KEY)).toBe('{"v":2,"old":true}');
  });

  it("writes no backup key when there is nothing to back up", () => {
    const { store, data } = fakeStore();
    expect(installSave(store, '{"v":2}')).toBe("written");
    expect(data.has(BACKUP_KEY)).toBe(false);
    expect(data.get(SAVE_KEY)).toBe('{"v":2}');
  });

  it("reports failure and leaves the outgoing save in place", () => {
    const { store, data } = fakeStore();
    data.set(SAVE_KEY, '{"v":2,"old":true}');
    const failing = fakeStore(true);
    failing.data.set(SAVE_KEY, '{"v":2,"old":true}');
    expect(installSave(failing.store, '{"v":2,"new":true}')).toBe("failed");
    // The old tank is still the save on disk, and still backed up.
    expect(failing.data.get(SAVE_KEY)).toBe('{"v":2,"old":true}');
    expect(failing.data.get(BACKUP_KEY)).toBe('{"v":2,"old":true}');
    expect(store.getItem(SAVE_KEY)).toBe('{"v":2,"old":true}');
  });
});

describe("newer saves", () => {
  it("names the newest save version this build writes", () => {
    expect(SAVE_VERSION).toBe(2); // parseTank in main.ts accepts 1 and 2
  });

  it("reads a numeric v above SAVE_VERSION as a newer Finsical's save", () => {
    expect(isNewerSave('{"v":3,"fish":[],"addons":[]}')).toBe(true);
    expect(isNewerSave('{"v":99,"fish":["Ann","Bob","Cy"],"futureField":1}'))
      .toBe(true);
  });

  it("reads this build's own versions and junk as not newer", () => {
    expect(isNewerSave('{"v":1,"fish":[],"addons":[]}')).toBe(false);
    expect(isNewerSave('{"v":2,"fish":[],"addons":[]}')).toBe(false);
    expect(isNewerSave(null)).toBe(false);
    expect(isNewerSave("{not json")).toBe(false);
    expect(isNewerSave("null")).toBe(false);
    expect(isNewerSave('{"fish":[]}')).toBe(false);      // no v at all
    expect(isNewerSave('{"v":"3"}')).toBe(false);          // not a number
    expect(isNewerSave('{"v":null}')).toBe(false);
    expect(isNewerSave('{"v":2.5,"fish":[]}')).toBe(true); // above 2, numeric
  });
});
