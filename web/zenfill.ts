/** Zen desk fill (F4): the tank alone, filling the window.
 *
 * Zen mode already hides every piece of chrome; this module computes
 * the one number the desk picture needs — the scale — so the tank
 * fills the window at the largest WHOLE number of device pixels per
 * tank pixel that fits. Whole device pixels keep the pixel art crisp
 * on any display, including fractional devicePixelRatio screens; the
 * leftover room letterboxes onto the black backplate, centered.
 *
 * Below 1x there is no whole number to snap to, so the scale falls
 * back to the fractional fit: a smooth downscale beats a ragged
 * pixelated one in a window smaller than the tank. */

import { TANK_SIZE } from "../core/tuning.js";

/** CSS pixels per tank pixel for the zen desk fill.
 *
 * `w`/`h` are the room's CSS pixels (the menubar is hidden in zen, so
 * the room is the window), `dpr` the device pixel ratio. Returns 0
 * for a degenerate room; callers guard empty boxes before calling. */
export function zenFillScale(w: number, h: number, dpr: number): number {
  if (!(w > 0 && h > 0 && dpr > 0)) return 0;
  const fit = Math.min(w / TANK_SIZE.width, h / TANK_SIZE.height);
  const dev = Math.floor(fit * dpr);
  return dev >= 1 ? dev / dpr : fit;
}
