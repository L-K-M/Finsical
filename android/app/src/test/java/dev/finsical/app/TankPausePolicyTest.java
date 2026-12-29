package dev.finsical.app;

import static org.junit.Assert.assertEquals;

import dev.finsical.app.TankPausePolicy.Action;
import org.junit.Test;

public class TankPausePolicyTest {
    @Test
    public void noPanelsNeverPauses() {
        assertEquals(Action.NONE, TankPausePolicy.next(0, true, false));
        assertEquals(Action.NONE, TankPausePolicy.next(0, false, false));
    }

    @Test
    public void panelOpeningWhileStartedPausesTheTank() {
        assertEquals(Action.PAUSE, TankPausePolicy.next(1, true, false));
        assertEquals(Action.PAUSE, TankPausePolicy.next(3, true, false));
    }

    @Test
    public void anotherPanelWhilePausedChangesNothing() {
        assertEquals(Action.NONE, TankPausePolicy.next(2, true, true));
    }

    @Test
    public void lastPanelClosingWhileStartedResumesTheTank() {
        assertEquals(Action.RESUME, TankPausePolicy.next(0, true, true));
    }

    @Test
    public void alreadyResumedStaysResumed() {
        assertEquals(Action.NONE, TankPausePolicy.next(0, true, false));
    }

    @Test
    public void aStoppedActivityNeverHoldsThePause() {
        // onStop pauses every WebView itself, so a panel open at that
        // moment must not count as the panel's pause.
        assertEquals(Action.NONE, TankPausePolicy.next(2, false, false));
        // And a pause held when the activity stops is released by the
        // stop, not by the policy: started=false with paused=true asks
        // for the matching onResume.
        assertEquals(Action.RESUME, TankPausePolicy.next(2, false, true));
    }
}
