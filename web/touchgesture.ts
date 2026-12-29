/**
 * Touch long-press gesture detection for Get Info.
 *
 * On touch screens there is no Alt key, so a long press on the water
 * opens the Get Info card the way Option-click does with a mouse. The
 * gesture must not trigger the knock on the glass: a short tap still
 * knocks, a long press opens the card instead, and a press that moves
 * too far is cancelled (it was a drag or a scroll, not a tap).
 *
 * The decision logic lives here as pure functions so vitest can test
 * it without a DOM. web/main.ts wires the pointer events to these
 * functions.
 */

/** How long a press must be held to count as a long press. */
export const LONG_PRESS_MS = 500;

/** How far the pointer may drift before the press is cancelled. */
export const MOVE_TOLERANCE_PX = 10;

export type TouchPhase = "down" | "move" | "up" | "timeout";
export type TouchDecision = "pending" | "tap" | "long-press" | "cancelled";

export interface TouchGesture {
  readonly startX: number;
  readonly startY: number;
  readonly startTime: number;
  /** True once the long-press timer has fired and Get Info opened. */
  readonly longPressFired: boolean;
}

/** Start tracking a new touch press. */
export function touchStart(x: number, y: number, now: number): TouchGesture {
  return { startX: x, startY: y, startTime: now, longPressFired: false };
}

export interface TouchResult {
  readonly decision: TouchDecision;
  readonly next: TouchGesture;
}

/**
 * Decide what a touch event means for an in-flight gesture. Pure:
 * same inputs always give the same output.
 *
 * - "move" or "up" beyond the tolerance cancels the gesture (a drag,
 *   not a tap).
 * - "timeout" at or past LONG_PRESS_MS fires the long press once.
 * - "up" before the timer fires is a tap (the normal knock/feed).
 * - "up" after the long press fired is cancelled (Get Info already
 *   opened; the lift must not also knock).
 */
export function touchDecision(
  g: TouchGesture,
  phase: TouchPhase,
  x: number,
  y: number,
  now: number,
): TouchResult {
  const dx = x - g.startX;
  const dy = y - g.startY;
  if (Math.sqrt(dx * dx + dy * dy) > MOVE_TOLERANCE_PX)
    return { decision: "cancelled", next: g };

  if (phase === "timeout") {
    if (!g.longPressFired && now - g.startTime >= LONG_PRESS_MS)
      return { decision: "long-press",
               next: { ...g, longPressFired: true } };
    return { decision: "pending", next: g };
  }

  if (phase === "up") {
    if (g.longPressFired) return { decision: "cancelled", next: g };
    return { decision: "tap", next: g };
  }

  return { decision: "pending", next: g };
}
