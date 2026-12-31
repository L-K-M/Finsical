package dev.finsical.app;

import static org.junit.Assert.assertEquals;

import dev.finsical.app.LifecycleOrder.Effect;
import dev.finsical.app.LifecycleOrder.Event;
import java.util.Arrays;
import java.util.List;
import org.junit.Test;

public class LifecycleOrderTest {
    private static List<Effect> run(LifecycleOrder m, Event... events) {
        List<Effect> out = new java.util.ArrayList<>();
        for (Event e : events) out.addAll(m.handle(e));
        return out;
    }

    @Test
    public void homeButtonSavesOnPauseThenSavesAndPausesOnStop() {
        LifecycleOrder m = new LifecycleOrder();
        assertEquals(List.of(Effect.SAVE), m.handle(Event.PAUSE));
        // The one correct way out: SAVE first (the page is still
        // resumed), then PAUSE_ALL, then the panel flag clears.
        assertEquals(Arrays.asList(Effect.SAVE, Effect.PAUSE_ALL,
                                   Effect.CLEAR_PANEL_PAUSE),
                     m.handle(Event.STOP));
    }

    @Test
    public void screenOffIsTheSameAsHome() {
        LifecycleOrder m = new LifecycleOrder();
        // PAUSE -> [SAVE], STOP -> [SAVE, PAUSE_ALL, CLEAR_PANEL_PAUSE]:
        // the same order as the home button.
        assertEquals(Arrays.asList(Effect.SAVE, Effect.SAVE, Effect.PAUSE_ALL,
                                   Effect.CLEAR_PANEL_PAUSE),
                     run(m, Event.PAUSE, Event.STOP));
    }

    @Test
    public void panelOpenedThenHomePausesTankFirstThenSavesOnTheWayOut() {
        LifecycleOrder m = new LifecycleOrder();
        m.handle(Event.START);
        assertEquals(List.of(Effect.PAUSE_TANK),
                     m.handle(Event.PANELS_COVERED));
        assertEquals(List.of(Effect.SAVE), m.handle(Event.PAUSE));
        // STOP still saves before pausing all: the covered tank's
        // pause must not eat the save.
        assertEquals(Arrays.asList(Effect.SAVE, Effect.PAUSE_ALL,
                                   Effect.CLEAR_PANEL_PAUSE),
                     m.handle(Event.STOP));
    }

    @Test
    public void lowMemoryForegroundOnlySaves() {
        LifecycleOrder m = new LifecycleOrder();
        m.handle(Event.START);
        assertEquals(List.of(Effect.SAVE), m.handle(Event.TRIM_LOW));
        // Still running: nothing paused.
        assertEquals(List.of(), m.handle(Event.PANELS_UNCOVERED));
    }

    @Test
    public void swipedAwayEndsWithTheSaveBeforeAnyPause() {
        LifecycleOrder m = new LifecycleOrder();
        List<Effect> all = run(m, Event.START, Event.PAUSE, Event.STOP);
        // START -> [RESUME_ALL], PAUSE -> [SAVE], STOP -> [SAVE,
        // PAUSE_ALL, CLEAR]: every SAVE precedes every pause.
        assertEquals(Arrays.asList(Effect.RESUME_ALL, Effect.SAVE,
                                   Effect.SAVE, Effect.PAUSE_ALL,
                                   Effect.CLEAR_PANEL_PAUSE), all);
    }

    @Test
    public void rotationResumesAllBeforeReapplyingThePanelPause() {
        LifecycleOrder m = new LifecycleOrder();
        m.handle(Event.START);
        m.handle(Event.PANELS_COVERED);
        m.handle(Event.STOP);
        // Way in: RESUME_ALL first, then the still-covered tank pauses.
        assertEquals(Arrays.asList(Effect.RESUME_ALL, Effect.PAUSE_TANK),
                     m.handle(Event.START));
    }

    @Test
    public void rotationWithoutPanelsResumesAndStaysRunning() {
        LifecycleOrder m = new LifecycleOrder();
        run(m, Event.START, Event.STOP);
        assertEquals(List.of(Effect.RESUME_ALL), m.handle(Event.START));
    }

    @Test
    public void uncoveringWhileRunningResumesTheTank() {
        LifecycleOrder m = new LifecycleOrder();
        m.handle(Event.START);
        m.handle(Event.PANELS_COVERED);
        assertEquals(List.of(Effect.RESUME_TANK),
                     m.handle(Event.PANELS_UNCOVERED));
        // Idempotent: a second uncover changes nothing.
        assertEquals(List.of(), m.handle(Event.PANELS_UNCOVERED));
    }

    @Test
    public void coverageWhileStoppedIsNotHeldButReappliesOnStart() {
        LifecycleOrder m = new LifecycleOrder();
        run(m, Event.START, Event.STOP);
        // Panels open while stopped: onStop's PAUSE_ALL already covered
        // the tank, so no immediate effect and no held flag across the
        // stop — but the coverage itself still applies at the next START.
        assertEquals(List.of(), m.handle(Event.PANELS_COVERED));
        assertEquals(Arrays.asList(Effect.RESUME_ALL, Effect.PAUSE_TANK),
                     m.handle(Event.START));
    }
}
