package dev.finsical.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class PanelCoverTest {
    // rects are {left, top, right, bottom} in layer pixels.

    @Test
    public void onePanelTheSizeOfTheLayerCovers() {
        assertTrue(PanelCover.covers(390, 844,
            new int[][]{{0, 0, 390, 844}}));
    }

    @Test
    public void twoPanelsSplittingTheLayerCover() {
        assertTrue(PanelCover.covers(390, 844, new int[][]{
            {0, 0, 195, 844}, {195, 0, 390, 844}}));
        assertTrue(PanelCover.covers(390, 844, new int[][]{
            {0, 0, 390, 422}, {0, 422, 390, 844}}));
    }

    @Test
    public void fourQuadrantsCover() {
        assertTrue(PanelCover.covers(400, 400, new int[][]{
            {0, 0, 200, 200}, {200, 0, 400, 200},
            {0, 200, 200, 400}, {200, 200, 400, 400}}));
    }

    @Test
    public void overlappingPanelsWhoseUnionCovers() {
        assertTrue(PanelCover.covers(300, 300, new int[][]{
            {0, 0, 200, 300}, {100, 0, 300, 300}}));
    }

    @Test
    public void aPanelLeavingTankVisibleDoesNotCover() {
        // Phone portrait: a 390x518 panel centred on a 390x844 tank.
        assertFalse(PanelCover.covers(390, 844,
            new int[][]{{0, 163, 390, 681}}));
    }

    @Test
    public void anLShapeMissingACornerDoesNotCover() {
        assertFalse(PanelCover.covers(400, 400, new int[][]{
            {0, 0, 300, 400}, {300, 0, 400, 200}}));
    }

    @Test
    public void noPanelsDoNotCover() {
        assertFalse(PanelCover.covers(390, 844, new int[0][]));
    }

    @Test
    public void rectsOutsideTheLayerAreClamped() {
        assertFalse(PanelCover.covers(100, 100,
            new int[][]{{-50, -50, 50, 50}}));
        assertTrue(PanelCover.covers(100, 100,
            new int[][]{{-50, -50, 150, 150}}));
    }

    @Test
    public void aDegenerateLayerCountsAsCovered() {
        assertTrue(PanelCover.covers(0, 0, new int[0][]));
    }
}
