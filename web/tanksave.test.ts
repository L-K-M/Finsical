import { describe, expect, it } from "vitest";
import { AUTOSAVE_CAP, AUTOSAVE_KEY, autosaveDue, autosaveLabel, autosaveSummary,
         autosaveWhen, autosavesInTimeOrder, BACKUP_KEY, clearUnreadable,
         installSave, isNewerSave, pushAutosave, readAutosaves, readRaw,
         SAVE_KEY, SAVE_VERSION, stashUnreadable, UNREADABLE_KEY, writeSave,
         writeSaveGivingUpRing }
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

/** A localStorage-shaped store with a character budget: keys and values
 * count together, and a write that would exceed the budget throws
 * QuotaExceededError without changing anything. removeItem always works,
 * as it does on a full origin. */
function quotaStore(quota: number): { store: StorageLike;
                                      data: Map<string, string>;
                                      usage(): number } {
  const data = new Map<string, string>();
  const size = (k: string, v: string) => k.length + v.length;
  const usage = () => {
    let n = 0;
    for (const [k, v] of data) n += size(k, v);
    return n;
  };
  return {
    store: {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => {
        const old = data.get(k);
        const next = usage() - (old === undefined ? 0 : size(k, old)) +
                     size(k, v);
        if (next > quota)
          throw new DOMException("The quota has been exceeded.",
                                "QuotaExceededError");
        data.set(k, v);
      },
      removeItem: (k) => { data.delete(k); },
    },
    data, usage,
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
  it("leaves the existing tank intact if the backup cannot be written", () => {
    const { store, data } = fakeStore();
    data.set(SAVE_KEY, "old");
    const write = store.setItem;
    store.setItem = (key, value) => {
      if (key === BACKUP_KEY) throw new Error("full");
      write(key, value);
    };
    expect(installSave(store, "new")).toBe("failed");
    expect(data.get(SAVE_KEY)).toBe("old");
  });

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

describe("autosave ring", () => {
  const tank = (n: number) =>
    JSON.stringify({ v: 2, fish: Array.from({ length: n }, () => ({})),
                     waterQuality: 0.78 });

  it("is empty when nothing was ever pushed", () => {
    const { store } = fakeStore();
    expect(readAutosaves(store)).toEqual([]);
  });

  it("appends oldest-first and reads back", () => {
    const { store } = fakeStore();
    expect(pushAutosave(store, tank(3), 1000)).toBe(true);
    expect(pushAutosave(store, tank(4), 2000)).toBe(true);
    expect(readAutosaves(store).map((a) => [a.at, a.json]))
      .toEqual([[1000, tank(3)], [2000, tank(4)]]);
  });

  it("skips a snapshot identical to the newest entry", () => {
    const { store } = fakeStore();
    pushAutosave(store, tank(3), 1000);
    expect(pushAutosave(store, tank(3), 2000)).toBe(true);
    expect(readAutosaves(store)).toHaveLength(1);
    expect(readAutosaves(store)[0]!.at).toBe(1000); // original time kept
  });

  it("drops the oldest past the cap", () => {
    const { store } = fakeStore();
    for (let i = 0; i < AUTOSAVE_CAP + 5; i++)
      expect(pushAutosave(store, tank(i), 1000 + i)).toBe(true);
    const ring = readAutosaves(store);
    expect(ring).toHaveLength(AUTOSAVE_CAP);
    expect(ring[0]!.at).toBe(1005); // the first five fell off
    expect(ring[ring.length - 1]!.at).toBe(1000 + AUTOSAVE_CAP + 4);
  });

  it("reports false and keeps the old ring on a blocked store", () => {
    const oldRing = JSON.stringify([{ at: 1, json: tank(1) }]);
    const blocked: StorageLike = {
      getItem: (k) => k === "finsical:tank:autosaves" ? oldRing : null,
      setItem: () => {
        throw new DOMException("blocked", "SecurityError");
      },
      removeItem: () => {
        throw new DOMException("blocked", "SecurityError");
      },
    };
    expect(pushAutosave(blocked, tank(2), 2)).toBe(false);
    expect(readAutosaves(blocked)).toHaveLength(1);
  });

  it("clears a stale ring when even the new snapshot does not fit", () => {
    const initial = tank(3);
    // Room for the tank and nothing beside it.
    const { store } = quotaStore(
      SAVE_KEY.length + initial.length + AUTOSAVE_KEY.length + 5);
    expect(writeSave(store, SAVE_KEY, initial)).toBe(true);
    expect(pushAutosave(store, tank(4), 2)).toBe(false);
    expect(readAutosaves(store)).toEqual([]);
  });

  it("writes the tank again after giving up the ring", () => {
    const initial = tank(3);
    const ringJson = tank(2);
    const entrySize = JSON.stringify([{ at: 1, json: ringJson }]).length;
    const quota = SAVE_KEY.length + initial.length + AUTOSAVE_KEY.length +
                  entrySize + 50;
    const { store, usage } = quotaStore(quota);
    expect(writeSave(store, SAVE_KEY, initial)).toBe(true);
    expect(pushAutosave(store, ringJson, 1)).toBe(true);
    // The bigger tank no longer fits beside the ring; the save keeps
    // its newest ring entry only if it still fits, and the tank lands.
    const bigger = tank(5);
    expect(writeSaveGivingUpRing(store, bigger)).toBe(true);
    expect(readRaw(store, SAVE_KEY)).toBe(bigger);
    const ring = readAutosaves(store);
    if (ring.length) expect(ring[ring.length - 1]!.at).toBe(1);
    expect(usage()).toBeLessThanOrEqual(quota);
  });

  it("drops the oldest entries to fit a nearly full store", () => {
    const initial = tank(3);
    const entrySize = JSON.stringify([{ at: 1, json: initial }]).length;
    const quota = SAVE_KEY.length + initial.length + AUTOSAVE_KEY.length +
                  entrySize + 100;
    const { store, usage } = quotaStore(quota);
    expect(writeSave(store, SAVE_KEY, initial)).toBe(true);
    // One ring entry fits; the next pushes must drop the oldest rather
    // than freeze the ring on the first day.
    expect(pushAutosave(store, tank(4), 2)).toBe(true);
    expect(pushAutosave(store, tank(5), 3)).toBe(true);
    expect(pushAutosave(store, tank(6), 4)).toBe(true);
    const ring = readAutosaves(store);
    expect(ring.length).toBeGreaterThan(0);
    expect(ring[ring.length - 1]!.at).toBe(4);
    expect(usage()).toBeLessThanOrEqual(quota);
  });

  it("reads [] on damaged or malformed rings, keeping the good entries", () => {
    const { store, data } = fakeStore();
    data.set("finsical:tank:autosaves", "{not json");
    expect(readAutosaves(store)).toEqual([]);
    data.set("finsical:tank:autosaves", '{"not":"an array"}');
    expect(readAutosaves(store)).toEqual([]);
    data.set("finsical:tank:autosaves",
             JSON.stringify([{ at: 1, json: tank(1) }, { at: "x" },
                             { json: tank(2) }, null, "junk",
                             { at: 2, json: tank(2) }]));
    expect(readAutosaves(store).map((a) => a.at)).toEqual([1, 2]);
  });
});

describe("autosave ring in a nearly full store", () => {
  const journal = Array.from({ length: 50 }, (_, i) => ({
    date: "2026-12-29 10:00:00",
    event: "Nemo has recovered from White Spot and is swimming again",
    fishId: i % 12,
  }));
  const snapshot = (fishCount: number, name: string, at: number) =>
    JSON.stringify({
      v: 2, tickCount: 5000, waterQuality: 1, addons: [], journal,
      savedAt: at,
      fish: Array.from({ length: fishCount }, (_, i) => ({
        id: i, species: "", name: i === 0 ? name : "Fish" + i,
        x: 60, y: 60,
      })),
    });
  const runDays = (slack: number) => {
    const initial = snapshot(12, "D1.0", 1_000_000);
    const entrySize = JSON.stringify(
      Array.from({ length: slack }, (_, i) =>
        ({ at: 1_000_000 + i, json: initial }))).length;
    const quota = SAVE_KEY.length + initial.length + AUTOSAVE_KEY.length +
                  entrySize + 100;
    const { store } = quotaStore(quota);
    expect(writeSave(store, SAVE_KEY, initial)).toBe(true);
    let lastAutosaveAt = 0;
    let at = 1_000_000;
    let refused = 0, stale = 0;
    for (let d = 1; d <= 30; d++) {
      for (let i = 0; i < 8; i++) {
        at += 5 * 60_000;
        const json = snapshot(12 + d,
          "D" + d + "." + i + "x".repeat(d), at);
        // The same order as main.ts's saveTank + autosave.
        const ok = writeSaveGivingUpRing(store, json);
        if (!ok) { refused++; continue; }
        if (autosaveDue(at, lastAutosaveAt, false, 5 * 60_000)) {
          if (pushAutosave(store, json, at)) lastAutosaveAt = at;
        }
        const ring = readAutosaves(store);
        if (ring.length && ring[ring.length - 1]!.at !== at) stale++;
      }
    }
    return { refused, stale, ring: readAutosaves(store), at };
  };

  it("saves every change for 30 days, eight saves a day, one fish more daily", () => {
    for (const slack of [7, 1]) {
      const { refused, stale, ring, at } = runDays(slack);
      expect(refused).toBe(0);
      expect(stale).toBe(0);
      if (ring.length) expect(ring[ring.length - 1]!.at).toBe(at);
    }
  });
});

describe("autosave labels", () => {
  it("summarizes a snapshot shallowly", () => {
    expect(autosaveSummary('{"v":2,"fish":[{},{},{}],"waterQuality":0.783}'))
      .toEqual({ fish: 3, water: 0.783 });
    expect(autosaveSummary('{"v":2,"fish":[],"waterQuality":9}'))
      .toEqual({ fish: 0, water: 1 }); // clamped
    expect(autosaveSummary('{"v":2}')).toBeNull();
    expect(autosaveSummary("not json")).toBeNull();
  });

  it("dates like the Mac's long form and adds the summary", () => {
    // 2026-12-29 was a Tuesday.
    const d = new Date(2026, 11, 29, 16, 12);
    expect(autosaveWhen(d.getTime(), d)).toBe("Tuesday, 4:12 PM");
    expect(autosaveLabel(d.getTime(), { fish: 14, water: 0.78 }, d))
      .toBe("Tuesday, 4:12 PM — 14 fish, water 78%");
    expect(autosaveLabel(d.getTime(), { fish: 14, water: null }, d))
      .toBe("Tuesday, 4:12 PM — 14 fish");
    expect(autosaveLabel(d.getTime(), null, d)).toBe("Tuesday, 4:12 PM");
    // The short form for alert boxes too narrow for a summary.
    expect(autosaveLabel(d.getTime(), { fish: 14, water: 0.78 }, d, true))
      .toBe("Tue, 4:12 PM");
  });
});

describe("newer saves", () => {
  it("names the newest save version this build writes", () => {
    expect(SAVE_VERSION).toBe(2); // parseTank in savedtank.ts accepts 1 and 2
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

describe("autosave throttle and order", () => {
  it("throttles a non-forced push to once per interval", () => {
    // lastAt 0 is "never pushed"; epoch milliseconds dwarf the interval.
    expect(autosaveDue(1_000_000, 0, false, 300_000)).toBe(true);
    expect(autosaveDue(1_200_000, 1_000_000, false, 300_000)).toBe(false);
    expect(autosaveDue(1_301_000, 1_000_000, false, 300_000)).toBe(true);
    expect(autosaveDue(1_999_999, 1_000_000, true, 300_000)).toBe(true);
  });

  it("counts a clock set back as the interval having passed", () => {
    // The wall clock went back an hour: the ring must not freeze until
    // wall time catches up with the last entry.
    expect(autosaveDue(1_000, 3_601_000, false, 300_000)).toBe(true);
  });

  it("sorts the ring into time order without touching the stored one", () => {
    const ring = [{ at: 3_000, json: "c" }, { at: 1_000, json: "a" },
                  { at: 2_000, json: "b" }];
    expect(autosavesInTimeOrder(ring).map((a) => a.json))
      .toEqual(["a", "b", "c"]);
    expect(ring[0]!.at).toBe(3_000); // the input is unchanged
  });
});
