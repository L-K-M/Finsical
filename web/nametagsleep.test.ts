import { describe, expect, it } from "vitest";

// The browser check also exercises this through real lighting changes.
const src = import.meta.glob<string>("./main.ts", {
  query: "?raw", import: "default", eager: true,
})["./main.ts"]!;

describe("syncNameTags includes sleeping fish", () => {
  it("keeps the sleeping fish in the tag loop", () => {
    const at = src.indexOf("function syncNameTags");
    expect(at).toBeGreaterThanOrEqual(0);
    const loop = src.indexOf("for (const f of sim.fish)", at);
    expect(loop).toBeGreaterThan(at);
    const body = src.slice(loop, loop + 700);
    expect(body).not.toMatch(/f\.state === "sleep"/);
  });

  it("keeps the Get Info card's exclusion next to it", () => {
    const at = src.indexOf("function syncNameTags");
    const loop = src.indexOf("for (const f of sim.fish)", at);
    const body = src.slice(loop, loop + 700);
    expect(body).toMatch(/f === carded/);
  });
});
