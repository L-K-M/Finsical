import { beforeEach, describe, expect, it } from "vitest";
import * as keepscreen from "./keepscreen.js";
import { applyKeepScreenOn, inAndroidShell, KEEP_SCREEN_KEY,
         readKeepScreenOn, sanitizeKeepScreenOn } from "./keepscreen.js";

// localStorage and the Android shell's bridge don't exist in node, so
// the tests stub them on globalThis.
const store = new Map<string, string>();
let shellCalls: boolean[];
beforeEach(() => {
  store.clear();
  shellCalls = [];
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
  };
  (globalThis as Record<string, unknown>).FinsicalAndroid = {
    keepScreenOn: (on: boolean) => { shellCalls.push(on); },
  };
});

describe("sanitizeKeepScreenOn", () => {
  it("is off unless exactly true — the default stays off", () => {
    expect(sanitizeKeepScreenOn(undefined)).toBe(false);
    expect(sanitizeKeepScreenOn(null)).toBe(false);
    expect(sanitizeKeepScreenOn("true")).toBe(false);
    expect(sanitizeKeepScreenOn(1)).toBe(false);
    expect(sanitizeKeepScreenOn(false)).toBe(false);
    expect(sanitizeKeepScreenOn(true)).toBe(true);
  });
});

describe("applyKeepScreenOn", () => {
  it("persists the flag and tells the Android shell", () => {
    applyKeepScreenOn(true);
    expect(store.get(KEEP_SCREEN_KEY)).toBe("true");
    expect(shellCalls).toEqual([true]);
    applyKeepScreenOn(false);
    expect(store.get(KEEP_SCREEN_KEY)).toBe("false");
    expect(shellCalls).toEqual([true, false]);
  });

  it("persists without a shell (desktop) and does not throw", () => {
    delete (globalThis as Record<string, unknown>).FinsicalAndroid;
    expect(inAndroidShell()).toBe(false);
    applyKeepScreenOn(true);
    expect(store.get(KEEP_SCREEN_KEY)).toBe("true");
    expect(shellCalls).toEqual([]);
  });

  it("inAndroidShell reflects the bridge's presence", () => {
    expect(inAndroidShell()).toBe(true);
  });
});

// A full or forbidden localStorage throws on write (and may refuse
// reads). The tank page must still come up: boot only reads and hands
// the flag to the bridge, and the switch's write is guarded the way the
// other finsical:* preferences are (main.ts savePreference).
describe("a full or forbidden store", () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: () => { throw new DOMException("full", "QuotaExceededError"); },
      removeItem: () => { throw new DOMException("full", "QuotaExceededError"); },
    };
  });

  it("changing the switch does not throw and still tells the shell", () => {
    expect(() => applyKeepScreenOn(true)).not.toThrow();
    expect(shellCalls).toEqual([true]);
    // The refused write stored nothing.
    expect(store.has(KEEP_SCREEN_KEY)).toBe(false);
  });

  it("reading the flag does not throw and reads off", () => {
    expect(readKeepScreenOn()).toBe(false);
  });

  it("boot hands the flag to the shell and writes nothing", () => {
    expect(typeof keepscreen.applyKeepScreenOnToShell).toBe("function");
    expect(() => keepscreen.applyKeepScreenOnToShell(true)).not.toThrow();
    expect(shellCalls).toEqual([true]);
    expect(store.has(KEEP_SCREEN_KEY)).toBe(false);
  });

  it("a bridge that throws does not break the change or the boot", () => {
    (globalThis as Record<string, unknown>).FinsicalAndroid = {
      keepScreenOn: () => { throw new Error("old shell, no such method"); },
    };
    // Writes work again for this one: the store must still be written.
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    };
    expect(() => applyKeepScreenOn(true)).not.toThrow();
    expect(store.get(KEEP_SCREEN_KEY)).toBe("true");
    expect(() => keepscreen.applyKeepScreenOnToShell(false)).not.toThrow();
  });
});

// The wiring is DOM/bus plumbing, pinned by source (alert.test.ts
// pattern): the tank applies the saved flag at boot, answers the
// panel's op, and carries the flag in its state push; Preferences
// shows the switch only where the shell can act on it.
const mainSrc = import.meta.glob<string>("./main.ts", {
  query: "?raw", import: "default", eager: true,
})["./main.ts"]!.replace(/\s+/g, " ");
const prefsSrc = import.meta.glob<string>("./prefs.ts", {
  query: "?raw", import: "default", eager: true,
})["./prefs.ts"]!.replace(/\s+/g, " ");
const prefsHtml = import.meta.glob<string>("./prefs.html", {
  query: "?raw", import: "default", eager: true,
})["./prefs.html"]!.replace(/\s+/g, " ");

describe("keep-screen-on wiring", () => {
  it("the tank's boot reads the flag and hands it to the bridge, writing nothing", () => {
    expect(mainSrc).toMatch(/readKeepScreenOn\(\)/);
    expect(mainSrc).toMatch(/applyKeepScreenOnToShell\(keepScreenOn\)/);
    // The writing applyKeepScreenOn must not run at start.
    expect(mainSrc).not.toMatch(/applyKeepScreenOn\(keepScreenOn\)/);
    expect(mainSrc).toMatch(
      /m\.op === "keepScreenOn" && typeof m\.on === "boolean"/);
    expect(mainSrc).toMatch(
      /keepScreenOn: \{ available: inAndroidShell\(\), on: keepScreenOn \}/);
  });

  it("Preferences posts the switch and shows it only on Android", () => {
    expect(prefsSrc).toMatch(/bus\.post\(\{ op: "keepScreenOn", on:/);
    expect(prefsSrc).toMatch(/keepAvailable/);
    expect(prefsHtml).toContain("Keep screen on");
    expect(prefsHtml).toMatch(/id="pl-keep"/);
  });
});
