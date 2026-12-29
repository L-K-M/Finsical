import { describe, expect, it } from "vitest";
import { createDropQueue, reportsUnusableFiles } from "./dropqueue.js";

describe("createDropQueue", () => {
  it("runs two quick drops one after the other: both, in order", async () => {
    // A second drop must not cancel the first one's reads and decodes
    // (which lost the first pack); it waits for them.
    const events: string[] = [];
    const queue = createDropQueue();
    let releaseFirst = () => {};
    const first = queue(async () => {
      events.push("first start");
      await new Promise<void>((resolve) => { releaseFirst = resolve; });
      events.push("first end");
    });
    const second = queue(async () => { events.push("second start"); });
    await new Promise((r) => setTimeout(r, 0));
    expect(events).toEqual(["first start"]); // the second is still waiting
    releaseFirst();
    await Promise.all([first, second]);
    expect(events).toEqual(["first start", "first end", "second start"]);
  });

  it("does not stall the next drop when one fails", async () => {
    const events: string[] = [];
    const queue = createDropQueue();
    const failed = queue(async () => { throw new Error("damaged"); });
    const second = queue(async () => { events.push("second"); });
    await expect(failed).rejects.toThrow("damaged");
    await second;
    expect(events).toEqual(["second"]);
  });
});

describe("reportsUnusableFiles", () => {
  it("says nothing about a decode Empty Tank cancelled", () => {
    expect(reportsUnusableFiles(0, 1)).toBe(false);
  });

  it("still blames files nothing was imported from", () => {
    expect(reportsUnusableFiles(0, 0)).toBe(true);
  });

  it("leaves the word to a drop that has notes of its own", () => {
    expect(reportsUnusableFiles(1, 0)).toBe(false);
    expect(reportsUnusableFiles(1, 1)).toBe(false);
  });
});
