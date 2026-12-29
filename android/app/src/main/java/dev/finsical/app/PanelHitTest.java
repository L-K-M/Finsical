package dev.finsical.app;

import java.util.List;

/**
 * The hit test behind {@link PanelLayer}'s drag routing: whether a drag
 * point lies outside every visible panel. Plain Java, so it is unit tested
 * on the JVM.
 */
final class PanelHitTest {
    private PanelHitTest() {}

    /**
     * Whether (x, y) is outside every rect. Each rect is
     * {left, top, right, bottom}; the test is half-open, like the bounds
     * checks in ViewGroup's own touch and drag dispatch.
     */
    static boolean outsideAll(float x, float y, List<int[]> rects) {
        for (int[] r : rects) {
            if (r.length < 4) {
                continue;
            }
            if (x >= r[0] && x < r[2] && y >= r[1] && y < r[3]) {
                return false;
            }
        }
        return true;
    }
}
