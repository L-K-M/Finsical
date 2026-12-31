package dev.finsical.app;

import static org.junit.Assert.assertEquals;

import dev.finsical.app.TankPausePolicy.Action;
import org.junit.Test;

public class TankPausePolicyTest {
    @Test
    public void panelsCoveringTheWholeTankWhileStartedPauseIt() {
        assertEquals(Action.PAUSE, TankPausePolicy.next(true, true, false));
    }

    @Test
    public void aTankVisibleBesideThePanelNeverPauses() {
        // Tablet, foldable, landscape: the centred panel leaves tank
        // visible, and the tank must keep swimming and sounding.
        assertEquals(Action.NONE, TankPausePolicy.next(false, true, false));
    }

    @Test
    public void alreadyPausedStaysPausedWithoutARepeat() {
        assertEquals(Action.NONE, TankPausePolicy.next(true, true, true));
    }

    @Test
    public void uncoveredAgainResumes() {
        assertEquals(Action.RESUME, TankPausePolicy.next(false, true, true));
    }

    @Test
    public void aStoppedActivityNeverHoldsThePause() {
        // onStop pauses every WebView itself, so coverage at that moment
        // must not double-count.
        assertEquals(Action.NONE, TankPausePolicy.next(true, false, false));
        // A pause held when the activity stops is released by the stop,
        // not by the policy: started=false with paused=true asks for the
        // matching onResume.
        assertEquals(Action.RESUME, TankPausePolicy.next(true, false, true));
    }
}
