import { describe, expect, it } from "vitest";

// main.ts wires the DOM at import time, so it cannot be loaded under
// vitest. This guard reads its source instead, as tanksurfaces.test.ts
// does. A throwing fitBackdrop/fitGravel must not delete the map entry
// that backs the canvas currently on screen: the fit has to run before
// the delete, so a corrupt image leaves the old picture in place.
const src = import.meta.glob<string>("./main.ts", {
  query: "?raw", import: "default", eager: true,
})["./main.ts"];

function bodyOf(fn: string): string {
  const start = src.indexOf(`function ${fn}(`);
  expect(start, `${fn} not found`).toBeGreaterThanOrEqual(0);
  // Find the matching closing brace by counting.
  let depth = 0, i = src.indexOf("{", start);
  const bodyStart = i;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) break; }
  }
  return src.slice(bodyStart, i + 1);
}

describe("scenery fit runs before the map delete", () => {
  it("pickBackdrop fits the backdrop before deleting the old entry", () => {
    const body = bodyOf("pickBackdrop");
    const fit = body.indexOf("fitBackdrop(best)");
    const del = body.indexOf("backdropByPack.delete(src)");
    expect(fit, "fitBackdrop call").toBeGreaterThanOrEqual(0);
    expect(del, "backdropByPack.delete call").toBeGreaterThanOrEqual(0);
    expect(fit, "fit must run before delete").toBeLessThan(del);
  });

  it("pickBackdrop fits the gravel before deleting the old entry", () => {
    const body = bodyOf("pickBackdrop");
    const fit = body.indexOf("fitGravel(gravel)");
    const del = body.indexOf("gravelByPack.delete(src)");
    expect(fit, "fitGravel call").toBeGreaterThanOrEqual(0);
    expect(del, "gravelByPack.delete call").toBeGreaterThanOrEqual(0);
    expect(fit, "fit must run before delete").toBeLessThan(del);
  });

  it("pickGravel fits before deleting the old entry", () => {
    const body = bodyOf("pickGravel");
    const fit = body.indexOf("fitGravel(gravel)");
    const del = body.indexOf("gravelByPack.delete(src)");
    expect(fit, "fitGravel call").toBeGreaterThanOrEqual(0);
    expect(del, "gravelByPack.delete call").toBeGreaterThanOrEqual(0);
    expect(fit, "fit must run before delete").toBeLessThan(del);
  });
});
