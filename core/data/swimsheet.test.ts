import { describe, expect, it } from "vitest";
import { bodySize, hasDrawableFrame, paintedHalfExtents, pickDrawableSheet, pickSwimSheet }
  from "./swimsheet.js";
import { SpriteSheet } from "./azpack.js";

function sheet(groups: number, cellW: number, cellH: number): SpriteSheet {
  // Metadata only: pickSwimSheet never reads pixels.
  return { meta: { groups, framesPerGroup: 8, cellW, cellH } } as SpriteSheet;
}

describe("pickSwimSheet", () => {
  it("picks the adult ring over the shared fry ring", () => {
    // clownfish.fsh / comet.fsh: the adult family first, then the baby
    // family, whose 9x31 ring several unrelated species share.
    const adult = sheet(8, 50, 100);
    const pack = [adult, sheet(6, 50, 100), sheet(2, 50, 100),
                  sheet(2, 50, 100), sheet(8, 9, 31), sheet(6, 20, 31),
                  sheet(2, 10, 25), sheet(2, 10, 32)];
    expect(pickSwimSheet(pack)).toBe(adult);
  });

  it("finds the adult when the baby family comes first", () => {
    // DS01.rez (disc addon): baby family, then the adult one.
    const adult = sheet(8, 180, 176);
    const pack = [sheet(8, 40, 48), sheet(6, 40, 48), sheet(2, 40, 48),
                  sheet(2, 40, 48), adult, sheet(2, 180, 176),
                  sheet(6, 180, 176), sheet(2, 180, 176)];
    expect(pickSwimSheet(pack)).toBe(adult);
  });

  it("prefers more pose groups over a bigger cell", () => {
    // Angels: the 2-group dying sheet is a little larger than the ring.
    const ring = sheet(8, 173, 126);
    expect(pickSwimSheet([sheet(2, 180, 122), ring, sheet(6, 165, 138)]))
      .toBe(ring);
  });

  it("keeps pack order among equal rings", () => {
    // GP*.REZ strain sets: many equal adult rings; the first is the
    // pack's own.
    const first = sheet(8, 94, 130);
    expect(pickSwimSheet([sheet(8, 30, 40), first, sheet(8, 94, 130)]))
      .toBe(first);
  });

  it("returns null for a pack without sheets", () => {
    expect(pickSwimSheet([])).toBeNull();
  });
});

/** A 2-group, 2-frame sheet of blank cellW x cellH cells; `paint`
 * marks opaque pixels at cell-local (x, y) in one group's frame. */
function paintable(cellW: number, cellH: number, dims = 4) {
  const idx = new Uint8Array(cellW * 2 * cellH * 2);
  const pal = [[0, 0, 0], [255, 255, 255]] as [number, number, number][];
  const sh = new SpriteSheet({
    image: "t.png", groups: 2, framesPerGroup: 2, cellW, cellH,
    dims: Array.from({ length: dims }, (_, i) =>
      [(i / 2) | 0, i % 2, cellW, cellH] as [number, number, number, number]),
  }, { w: cellW * 2, h: cellH * 2, palette: pal, idx });
  const paint = (g: number, f: number, x: number, y: number) => {
    idx[(g * cellH + y) * cellW * 2 + f * cellW + x] = 1;
  };
  return { sh, paint };
}

describe("bodySize", () => {
  it("measures the opaque art, not the padded cell", () => {
    // Frames hold the fish on its side: rows run along its length.
    const { sh, paint } = paintable(20, 30);
    paint(1, 0, 5, 4);   // one frame spans x 5..9 and y 4..20
    paint(1, 0, 9, 20);
    paint(1, 1, 7, 25);  // the other swings the tail further
    paint(0, 0, 0, 0);   // another pose group doesn't count
    expect(bodySize(sh, 1)).toEqual({ length: 22, height: 5 });
  });

  it("skips a truncated pack's missing cell", () => {
    const { sh, paint } = paintable(20, 30, 3); // group 1 frame 1 absent
    paint(1, 0, 2, 3);
    expect(bodySize(sh, 1)).toEqual({ length: 1, height: 1 });
  });

  it("rejects a pose group the sheet doesn't have", () => {
    expect(() => bodySize(paintable(20, 30).sh, 2)).toThrow(RangeError);
    expect(() => bodySize(paintable(20, 30).sh, -1)).toThrow(RangeError);
  });

  it("falls back to the cell when nothing is painted", () => {
    expect(bodySize(paintable(20, 30).sh, 0))
      .toEqual({ length: 30, height: 20 });
  });
});

describe("hasDrawableFrame", () => {
  it("finds one opaque pixel anywhere on the sheet", () => {
    const { sh, paint } = paintable(20, 30);
    paint(1, 1, 19, 29); // the very last cell's last corner
    expect(hasDrawableFrame(sh)).toBe(true);
  });

  it("rejects a sheet whose cells are all blank", () => {
    expect(hasDrawableFrame(paintable(20, 30).sh)).toBe(false);
  });

  it("rejects a sheet whose frames can't decode", () => {
    // dims shorter than the grid: every frame() throws a RangeError.
    const { sh } = paintable(20, 30, 0);
    expect(hasDrawableFrame(sh)).toBe(false);
  });
});

describe("pickDrawableSheet", () => {
  it("returns null when the picked sheet can't draw", () => {
    const pack = [paintable(50, 100).sh];
    expect(pickSwimSheet(pack)).toBe(pack[0]);
    expect(pickDrawableSheet(pack)).toBeNull();
  });

  it("returns the picked sheet when it can draw", () => {
    const { sh, paint } = paintable(50, 100);
    paint(0, 0, 5, 5);
    expect(pickDrawableSheet([sh])).toBe(sh);
  });

  it("falls past a blank top pick to a drawable sheet", () => {
    // The bigger sheet wins pickSwimSheet but paints nothing; the
    // smaller drawable one must take the slot, not sink the pack.
    const blank = paintable(50, 100).sh;
    const { sh, paint } = paintable(20, 30);
    paint(0, 0, 1, 1);
    expect(pickSwimSheet([blank, sh])).toBe(blank);
    expect(pickDrawableSheet([blank, sh])).toBe(sh);
  });
});

/** A groups x frames grid of cellW x cellH cells (or the given per-frame
 * dims); `paint` marks opaque pixels at frame-local (x, y). */
function grid(groups: number, frames: number, cellW: number, cellH: number,
              dims?: [number, number, number, number][]) {
  const d = dims ?? Array.from({ length: groups * frames }, (_, i) =>
    [(i / frames) | 0, i % frames, cellW, cellH] as [number, number, number, number]);
  const idx = new Uint8Array(frames * cellW * groups * cellH);
  const pal = [[0, 0, 0], [255, 255, 255]] as [number, number, number][];
  const sh = new SpriteSheet(
    { image: "t.png", groups, framesPerGroup: frames, cellW, cellH, dims: d },
    { w: frames * cellW, h: groups * cellH, palette: pal, idx });
  const paint = (g: number, f: number, x: number, y: number) => {
    idx[(g * cellH + y) * frames * cellW + f * cellW + x] = 1;
  };
  return { sh, paint };
}

describe("paintedHalfExtents", () => {
  it("measures the painted box, not the padded cell", () => {
    // A 2-group sheet draws group 0 only (fishPose: ng < 4). Group 0's
    // frames paint x 5..9, y 4..25 (the tail swings to y 25 in frame 1);
    // group 1's far corners must not count.
    const { sh, paint } = grid(2, 2, 20, 30);
    paint(0, 0, 5, 4); paint(0, 0, 9, 20);
    paint(0, 1, 7, 25);
    paint(1, 0, 0, 0); paint(1, 0, 19, 29);
    // Drawn (rotateCW): x = 29-y, y = x, centre (15, 10). Frame 0 spans
    // drawn x 9..26 -> halfW max(6, 11) = 11; frame 1's tail pixel at
    // y 25 -> drawn x 4 -> 11 from the centre. Height: x 5..9 -> 5.
    expect(paintedHalfExtents(sh)).toEqual({ halfW: 11, halfH: 5 });
  });

  it("unions the whole pose ring of a roll-capable sheet", () => {
    // 4 groups = a ring: a turn steps through every group, so the
    // opposite profile (group 2) counts even though rest draws group 0.
    const { sh, paint } = grid(4, 1, 20, 30);
    paint(0, 0, 8, 12); paint(0, 0, 12, 18);   // group 0: drawn x 11..18
    paint(2, 0, 8, 2); paint(2, 0, 12, 27);    // group 2: drawn x 2..28
    expect(paintedHalfExtents(sh).halfW).toBe(13);
  });

  it("measures to the farthest painted edge, so off-centre art cannot clip", () => {
    // A body hugging the cell's end: drawn x 0..4 against centre 15.
    // The extents must reach the farthest edge (15), not half the
    // body's length (2), or the nose would cross the glass.
    const { sh, paint } = grid(2, 1, 20, 30);
    paint(0, 0, 10, 26); paint(0, 0, 14, 29);
    expect(paintedHalfExtents(sh).halfW).toBe(15);
  });

  it("falls back to the cell halves when nothing is painted", () => {
    expect(paintedHalfExtents(grid(2, 2, 20, 30).sh))
      .toEqual({ halfW: 15, halfH: 10 });
  });

  it("skips a truncated pack's missing cells and measures frame-local", () => {
    // Only group 0 frame 0 exists, a 10x15 frame inside the 20x30 cell;
    // it draws centred on its own centre (7.5, 5), not the cell's.
    const dims: [number, number, number, number][] = [[0, 0, 10, 15]];
    const { sh, paint } = grid(2, 2, 20, 30, dims);
    paint(0, 0, 2, 3); paint(0, 0, 4, 12);
    // Drawn x = 14-y: 2..12 against centre 7.5 -> max(5.5, 4.5) = 5.5.
    // Drawn y = x: 2..5 against centre 5 -> max(3, 0) = 3.
    expect(paintedHalfExtents(sh)).toEqual({ halfW: 5.5, halfH: 3 });
  });
});
