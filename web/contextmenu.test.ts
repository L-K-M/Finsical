import { describe, expect, it } from "vitest";

// The contextmenu guard is DOM wiring that vitest can't exercise
// directly, so pin it by source (the overview.test.ts pattern): every
// window that swallows WebKit's generic right-click menu must still
// let editable fields keep their native Cut/Copy/Paste menu.
const glob = import.meta.glob<string>("./*.ts", {
  query: "?raw", import: "default", eager: true,
});
const src = (f: string): string =>
  (glob[`./${f}`] ?? "").replace(/\s+/g, " ");

const GUARD = /contextmenu", \(e\) => \{\s*\/\/ Editable fields keep their native Cut\/Copy\/Paste menu\.\s*if \(\(e\.target as HTMLElement\)\.closest\(\s*"input, textarea, select, \[contenteditable\]"\)\) return;\s*e\.preventDefault\(\);/;

describe("contextmenu guard lets text fields keep their native menu", () => {
  for (const f of ["overview.ts", "stats.ts", "addons.ts", "prefs.ts",
                   "main.ts"]) {
    it(`${f} spares editable fields`, () => {
      expect(src(f), `${f} is missing the text-field guard`).toMatch(GUARD);
    });
  }
});
