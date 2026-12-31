import { describe, expect, it } from "vitest";
import { fitThenReplace } from "./sceneryfit.js";

describe("fitThenReplace", () => {
  it("replaces the entry when the fit succeeds", () => {
    const map = new Map([["pack", "old-canvas"]]);
    fitThenReplace(map, "pack", "image", (img) => `fitted:${img}`);
    expect(map.get("pack")).toBe("fitted:image");
  });

  it("leaves the old entry when the fit throws", () => {
    const map = new Map([["pack", "old-canvas"]]);
    expect(() =>
      fitThenReplace(map, "pack", "image", () => {
        throw new Error("corrupt image data");
      }),
    ).toThrow("corrupt image data");
    // The old entry — and the canvas on screen referencing it — survives.
    expect(map.get("pack")).toBe("old-canvas");
    expect(map.size).toBe(1);
  });

  it("reinserts existing keys at the end (delete-then-set order)", () => {
    const map = new Map([["a", 1], ["b", 2], ["c", 3]]);
    fitThenReplace(map, "a", "img", () => 99);
    expect([...map.keys()]).toEqual(["b", "c", "a"]);
    expect(map.get("a")).toBe(99);
  });

  it("inserts new keys at the end", () => {
    const map = new Map([["a", 1]]);
    fitThenReplace(map, "b", "img", () => 2);
    expect([...map.keys()]).toEqual(["a", "b"]);
  });

  it("does not touch the map when the fit throws on a new key", () => {
    const map = new Map([["a", 1]]);
    expect(() =>
      fitThenReplace(map, "b", "img", () => { throw new Error("bad"); }),
    ).toThrow("bad");
    expect([...map.keys()]).toEqual(["a"]);
  });
});
