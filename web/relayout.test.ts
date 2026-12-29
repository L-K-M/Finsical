import { afterEach, describe, expect, it, vi } from "vitest";
import { watchElementSize } from "./relayout.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("watchElementSize", () => {
  it("calls fn when the observed element's box changes", () => {
    let callback: (() => void) | null = null;
    const observe = vi.fn();
    class FakeRO {
      constructor(cb: () => void) { callback = cb; }
      observe = observe;
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", FakeRO);
    const fn = vi.fn();
    const el = {} as Element;
    watchElementSize(el, fn);
    expect(observe).toHaveBeenCalledWith(el);
    // ResizeObserver fires once on observe and then on every change.
    callback!();
    expect(fn).toHaveBeenCalledTimes(1);
    callback!();
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("does nothing when ResizeObserver is unavailable", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const fn = vi.fn();
    expect(() => watchElementSize({} as Element, fn)).not.toThrow();
    expect(fn).not.toHaveBeenCalled();
  });
});
