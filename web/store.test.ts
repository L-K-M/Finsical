import { describe, expect, it } from "vitest";
import { capSnds, planPageEvict, type StoredSnd } from "./store.js";

const rec = (name: string, n: number): StoredSnd =>
  ({ name, wav: new Uint8Array(n) });

describe("capSnds", () => {
  it("extends the stored set by name", () => {
    const { out, dropped } = capSnds([rec("a", 4), rec("b", 4)],
                                     [rec("c", 4)], 100);
    expect(out.map((r) => r.name)).toEqual(["c", "a", "b"]);
    expect(dropped).toBe(0);
  });

  it("replaces a stored namesake with the incoming record", () => {
    const old = rec("a", 4);
    const { out } = capSnds([old], [rec("a", 8)], 100);
    expect(out).toHaveLength(1);
    expect(out[0]!.wav).toHaveLength(8);
  });

  it("budgets incoming records before stored ones", () => {
    // Store is near the cap; the fresh drop must survive while the
    // oldest stored records get trimmed — not the reverse.
    const cur = [rec("old1", 60), rec("old2", 30)];
    const { out, dropped } = capSnds(cur, [rec("new", 50)], 100);
    expect(out.map((r) => r.name)).toEqual(["new", "old2"]);
    expect(dropped).toBe(1);
  });

  it("keeps everything under the cap in drop order", () => {
    const { out, dropped } = capSnds(null,
      [rec("x", 10), rec("y", 20)], 100);
    expect(out.map((r) => r.name)).toEqual(["x", "y"]);
    expect(dropped).toBe(0);
  });

  it("keeps a record that exactly fills the cap", () => {
    const { out, dropped } = capSnds(null, [rec("exact", 100)], 100);
    expect(out.map((r) => r.name)).toEqual(["exact"]);
    expect(dropped).toBe(0);
  });
});

describe("planPageEvict (L-06)", () => {
  const st = (key: string, bytes: number, at: number) =>
    ({ key, bytes, at });

  it("drops oldest-first until both the byte budget and count cap hold", () => {
    const stats = [st("page:a", 10, 3), st("page:b", 10, 1),
                   st("page:c", 10, 2)];
    // 30 bytes / 3 entries, budget 15, cap 2: b (oldest) and c go.
    expect(planPageEvict(stats, 15, 2)).toEqual(["page:b", "page:c"]);
    // Under both limits: nothing drops.
    expect(planPageEvict(stats, 30, 3)).toEqual([]);
  });

  it("the count cap alone can force eviction under the byte budget", () => {
    const stats = [st("page:a", 1, 1), st("page:b", 1, 2),
                   st("page:c", 1, 3)];
    expect(planPageEvict(stats, 100, 2)).toEqual(["page:a"]);
  });

  it("an entry larger than the budget alone still evicts when oldest", () => {
    const stats = [st("page:big", 1000, 1), st("page:small", 10, 2)];
    expect(planPageEvict(stats, 50, 64)).toEqual(["page:big"]);
    // ...but the newest entry never evicts, even alone over budget —
    // trimPages runs right after the newest page was written.
    expect(planPageEvict([st("page:only", 1000, 1)], 50, 64))
      .toEqual([]);
  });
});
