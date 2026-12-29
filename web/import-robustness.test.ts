import { describe, expect, it } from "vitest";

// Import robustness guards, pinned by source (the overview.test.ts
// pattern) since they are DOM wiring vitest cannot exercise directly.
const glob = import.meta.glob<string>("./*.ts", {
  query: "?raw", import: "default", eager: true,
});
const src = (f: string): string =>
  (glob[`./${f}`] ?? "").replace(/\s+/g, " ");

describe("Import Tank in a view-only tab says so", () => {
  it("main.ts importTank checks tankOwner before opening the picker", () => {
    const s = src("main.ts");
    expect(s).toMatch(
      /function importTank\(\): void \{\s*\/\/ A view-only tab can't import[^}]*if \(!tankOwner\) \{\s*showAlert\(/,
    );
  });

  it("main.ts importTank shows a view-only message", () => {
    expect(src("main.ts")).toMatch(/view only\. Import a/);
    expect(src("main.ts")).toMatch(/tank from the window that owns it/);
  });
});

describe("Add-ons sound drop is capped", () => {
  it("addons.ts caps sound records at DROP_SOUNDS_MAX", () => {
    const s = src("addons.ts");
    expect(s).toMatch(/DROP_SOUNDS_MAX = 64/);
    expect(s).toMatch(/allRecs\.slice\(0, DROP_SOUNDS_MAX\)/);
  });

  it("addons.ts reports skipped sounds in the drop result", () => {
    const s = src("addons.ts");
    expect(s).toMatch(/sndSkipped/);
    expect(s).toMatch(/per drop is plenty/);
  });

  it("addons.ts shows a caution when sounds were skipped", () => {
    expect(src("addons.ts")).toMatch(/unsaved \|\| sndSkipped \? "caution"/);
  });
});
