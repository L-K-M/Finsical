import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Large-text layout: a browser minimum font size raises computed
// font-sizes without raising px line-heights, row heights or fixed
// column widths, so fixed-px rows overprint each other and values are
// cut off (seen at 340x330 with an 18px minimum font: Get Info card
// rows 12px apart under 18px text, Stats field rows 17px apart,
// Keeping values overprinting their buttons). The fix scales those
// lengths with max(px, em) calibrated to land exactly on the px value
// at the default strike, so default rendering is pixel-identical and
// large text grows instead of overlapping. Layout itself needs a
// browser — the PR quotes before/after measurements — so this pins
// the rules. Lives in scripts/ because vitest stubs CSS files out of
// import.meta.glob; node:fs reads app.css directly, and scripts/ is
// outside tsconfig's include, so the node: imports need no typings.
const css = readFileSync(
  fileURLToPath(new URL("../web/app.css", import.meta.url)), "utf8");

describe("large-text row scaling in app.css", () => {
  it("scales the Get Info card's line-height with its font", () => {
    expect(css).toMatch(/\.finfo \{[^}]*line-height: max\(12px, 1\.2em\)/);
  });

  it("scales the Get Info title bar and rename field with their font", () => {
    expect(css).toMatch(/\.fintitle \{[^}]*height: max\(13px, 1\.3em\)/);
    expect(css).toMatch(/\.finname \{[^}]*height: max\(13px, 1\.3em\)/);
    expect(css).toMatch(/\.finedit \{[^}]*height: max\(13px, 1\.3em\)/);
  });

  it("lets Stats field rows grow past 17px and scales their line-height", () => {
    expect(css).toMatch(
      /\.osm-fields \{[^}]*grid-auto-rows: minmax\(17px, auto\)/);
    expect(css).toMatch(
      /\.osm-fields \{[^}]*line-height: max\(17px, 1\.7em\)/);
  });

  it("wraps Stats values instead of ellipsizing them", () => {
    expect(css).toMatch(/\.sval \{[^}]*overflow-wrap: break-word/);
    expect(css).not.toMatch(/\.sval \{[^}]*nowrap/);
    expect(css).not.toMatch(/\.sval \{[^}]*text-overflow: ellipsis/);
  });

  it("scales the Stats meter's percentage and arrow columns", () => {
    expect(css).toMatch(/\.spct \{[^}]*width: max\(31px, 3\.1em\)/);
    expect(css).toMatch(/\.strend \{[^}]*width: max\(9px, 0\.9em\)/);
  });

  it("scales the Keeping rows' label and value line-heights", () => {
    expect(css).toMatch(
      /\.skrow > \.osm-label, \.skrow > \.osm-popup-title \{[^}]*line-height: max\(16px, calc\(4em \/ 3\)\)/);
    expect(css).toMatch(/\.skval \{[^}]*line-height: max\(13px, 1\.3em\)/);
  });
});
