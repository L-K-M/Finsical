import { describe, expect, it } from "vitest";
import { CardBox } from "./cardbox.js";

describe("CardBox", () => {
  it("measures once and serves the cache until invalidated", () => {
    const box = new CardBox();
    let reads = 0;
    const read = () => {
      reads++;
      return { w: 100 + reads, h: 50 };
    };
    expect(box.get(read)).toEqual({ w: 101, h: 50 });
    expect(box.get(read)).toEqual({ w: 101, h: 50 });
    expect(reads).toBe(1);
    box.invalidate();
    expect(box.get(read)).toEqual({ w: 102, h: 50 });
    expect(reads).toBe(2);
    expect(box.get(read)).toEqual({ w: 102, h: 50 });
    expect(reads).toBe(2);
  });

  it("re-measures after every invalidate, however often", () => {
    const box = new CardBox();
    let reads = 0;
    const read = () => ({ w: ++reads, h: 0 });
    for (let i = 1; i <= 5; i++) {
      box.invalidate();
      expect(box.get(read).w).toBe(i);
    }
    expect(reads).toBe(5);
  });
});
