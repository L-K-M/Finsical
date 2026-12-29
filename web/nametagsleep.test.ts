import { describe, expect, it } from "vitest";

// main.ts wires the DOM at import time, so it cannot be loaded under
// vitest; the guard reads its source instead (the tanksurfaces.test.ts
// pattern). A sleeping fish must not wear a name tag: at night the
// tags would float over motionless fish. The filter lives in
// syncNameTags' fish loop, next to the Get Info card's exclusion —
// not in nametags.ts, whose sync loop #566 is reworking.
const src = import.meta.glob<string>("./main.ts", {
  query: "?raw", import: "default", eager: true,
})["./main.ts"]!;

describe("syncNameTags skips sleeping fish", () => {
  it("filters on the fish's state in the tag loop", () => {
    const at = src.indexOf("function syncNameTags");
    expect(at).toBeGreaterThanOrEqual(0);
    const loop = src.indexOf("for (const f of sim.fish)", at);
    expect(loop).toBeGreaterThan(at);
    const body = src.slice(loop, loop + 700);
    expect(body).toMatch(/f\.state === "sleep"/);
  });

  it("keeps the Get Info card's exclusion next to it", () => {
    const at = src.indexOf("function syncNameTags");
    const loop = src.indexOf("for (const f of sim.fish)", at);
    const body = src.slice(loop, loop + 700);
    expect(body).toMatch(/f === carded/);
  });
});
