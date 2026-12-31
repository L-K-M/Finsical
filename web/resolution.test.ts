import { describe, expect, it } from "vitest";
import { watchDevicePixelRatio } from "./resolution.js";

/** A MediaQueryList stub that records its query and can be fired. */
class FakeMql {
  readonly listeners: (() => void)[] = [];
  constructor(readonly query: string) {}
  addEventListener(_type: string, fn: () => void): void {
    this.listeners.push(fn);
  }
  removeEventListener(_type: string, fn: () => void): void {
    const i = this.listeners.indexOf(fn);
    if (i >= 0) this.listeners.splice(i, 1);
  }
  fire(): void {
    for (const fn of [...this.listeners]) fn();
  }
}

describe("watchDevicePixelRatio", () => {
  it("re-arms the resolution query and notifies on every change", () => {
    const made: FakeMql[] = [];
    let dpr = 1;
    const fakeMatchMedia = (q: string): MediaQueryList => {
      const m = new FakeMql(q);
      made.push(m);
      return m as unknown as MediaQueryList;
    };
    let calls = 0;
    watchDevicePixelRatio(() => { calls++; }, fakeMatchMedia, () => dpr);
    expect(made.length).toBe(1);
    expect(made[0]!.query).toBe("(resolution: 1dppx)");

    // The ratio changes under a window whose CSS size stays put: the
    // old query stops matching and fires, and the watch re-arms for
    // the new ratio before notifying.
    dpr = 2;
    made[0]!.fire();
    expect(calls).toBe(1);
    expect(made.length).toBe(2);
    expect(made[1]!.query).toBe("(resolution: 2dppx)");

    // A later change fires the re-armed query, not the stale one.
    dpr = 1.5;
    made[1]!.fire();
    expect(calls).toBe(2);
    expect(made[2]!.query).toBe("(resolution: 1.5dppx)");
    // The first query must not still be listening.
    made[0]!.fire();
    expect(calls).toBe(2);
  });

  it("falls back to 1 when devicePixelRatio is undefined", () => {
    const made: FakeMql[] = [];
    const fakeMatchMedia = (q: string): MediaQueryList => {
      const m = new FakeMql(q);
      made.push(m);
      return m as unknown as MediaQueryList;
    };
    watchDevicePixelRatio(() => {}, fakeMatchMedia, () => undefined as unknown as number);
    expect(made[0]!.query).toBe("(resolution: 1dppx)");
  });
});
