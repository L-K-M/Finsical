package dev.finsical.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;

import org.junit.Test;

public class PanelHitTestTest {
    private static List<int[]> rects(int[]... rs) {
        List<int[]> list = new ArrayList<>();
        for (int[] r : rs) {
            list.add(r);
        }
        return list;
    }

    @Test
    public void emptyMeansOutside() {
        assertTrue(PanelHitTest.outsideAll(10, 10, new ArrayList<>()));
    }

    @Test
    public void insideAnyRectIsNotOutside() {
        // A centered 380x330 panel on a 1080x2000 screen.
        List<int[]> panels = rects(new int[] {350, 835, 730, 1165});
        assertFalse(PanelHitTest.outsideAll(500, 1000, panels));
        assertFalse(PanelHitTest.outsideAll(350, 835, panels)); // top-left corner
    }

    @Test
    public void outsideEveryRect() {
        List<int[]> panels = rects(new int[] {350, 835, 730, 1165});
        assertTrue(PanelHitTest.outsideAll(349, 1000, panels)); // just left
        assertTrue(PanelHitTest.outsideAll(500, 1165, panels)); // just below
        assertTrue(PanelHitTest.outsideAll(0, 0, panels));
    }

    @Test
    public void boundsAreHalfOpenLikeViewBounds() {
        List<int[]> panels = rects(new int[] {100, 100, 200, 200});
        assertFalse(PanelHitTest.outsideAll(100, 100, panels)); // left/top inside
        assertFalse(PanelHitTest.outsideAll(199.9f, 199.9f, panels));
        assertTrue(PanelHitTest.outsideAll(200, 150, panels)); // right edge outside
        assertTrue(PanelHitTest.outsideAll(150, 200, panels)); // bottom edge outside
    }

    @Test
    public void severalPanelsAreAllConsidered() {
        List<int[]> panels = rects(new int[] {0, 0, 100, 100},
                                   new int[] {500, 500, 600, 600});
        assertFalse(PanelHitTest.outsideAll(50, 50, panels));
        assertFalse(PanelHitTest.outsideAll(550, 550, panels));
        assertTrue(PanelHitTest.outsideAll(300, 300, panels));
    }

    @Test
    public void shortRectIsSkipped() {
        List<int[]> panels = rects(new int[] {0, 0});
        assertTrue(PanelHitTest.outsideAll(10, 10, panels));
    }
}
