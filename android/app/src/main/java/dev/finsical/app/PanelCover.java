package dev.finsical.app;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.TreeSet;

/**
 * Whether a set of panel rectangles covers the whole layer (the tank's
 * area). Panels are centred and clamped to the layer, so on a phone one
 * panel can cover everything while on a tablet or in landscape it leaves
 * tank visible beside it — and only full coverage may pause the tank.
 * Pure Java, so it is unit tested on the JVM.
 */
final class PanelCover {
    private PanelCover() {
    }

    /**
     * @param width  layer width in px
     * @param height layer height in px
     * @param rects  panel rects as {left, top, right, bottom}, layer coords
     * @return true when the rects' union covers [0,0,width,height]
     */
    static boolean covers(int width, int height, int[][] rects) {
        if (width <= 0 || height <= 0) {
            return true; // a degenerate layer hides nothing
        }
        long target = (long) width * (long) height;
        // Clamp to the layer, drop empties.
        List<int[]> rs = new ArrayList<>();
        for (int[] r : rects) {
            int l = Math.max(0, Math.min(r[0], width));
            int t = Math.max(0, Math.min(r[1], height));
            int rr = Math.max(0, Math.min(r[2], width));
            int b = Math.max(0, Math.min(r[3], height));
            if (l < rr && t < b) {
                rs.add(new int[]{l, t, rr, b});
            }
        }
        // Union area by coordinate compression: sum over x-strips the
        // covered y-length. Panels are few, so this is cheap and exact.
        TreeSet<Integer> xs = new TreeSet<>();
        xs.add(0);
        xs.add(width);
        for (int[] r : rs) {
            xs.add(r[0]);
            xs.add(r[2]);
        }
        Integer[] x = xs.toArray(new Integer[0]);
        long area = 0;
        for (int i = 0; i + 1 < x.length; i++) {
            int x0 = x[i];
            int x1 = x[i + 1];
            if (x1 <= x0) {
                continue;
            }
            List<int[]> ys = new ArrayList<>();
            for (int[] r : rs) {
                if (r[0] <= x0 && r[2] >= x1) {
                    ys.add(new int[]{r[1], r[3]});
                }
            }
            ys.sort(Comparator.comparingInt(a -> a[0]));
            long len = 0;
            int curB = -1;
            for (int[] y : ys) {
                if (y[0] >= curB) {
                    len += y[1] - y[0];
                    curB = y[1];
                } else if (y[1] > curB) {
                    len += y[1] - curB;
                    curB = y[1];
                }
            }
            area += (long) (x1 - x0) * len;
            if (area >= target) {
                return true;
            }
        }
        return area >= target;
    }
}
