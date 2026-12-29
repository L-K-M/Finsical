package dev.finsical.app;

/**
 * Whether the tank's WebView should be paused while panels cover it. A
 * panel sits directly on the tank in the same window, so Android never
 * reports the tank occluded: left resumed, the page keeps simulating at
 * full rate behind the panel. Pausing hands the page a hidden
 * visibilitychange, which saves the tank, suspends audio and stops the
 * rAF loop. Pure decision, kept Android-free so the JVM tests cover it.
 */
final class TankPausePolicy {
    enum Action { NONE, PAUSE, RESUME }

    private TankPausePolicy() {
    }

    /**
     * The action for the current state. The tank is paused while at
     * least one panel is visible AND the activity is started — onStop
     * pauses every WebView itself, so a panel open at that moment must
     * not double-count. {@code pausedForPanel} is the caller's flag of
     * the pause this policy ordered, so a stop can clear it without an
     * onResume and the next start recomputes cleanly.
     */
    static Action next(int visiblePanels, boolean activityStarted,
                       boolean pausedForPanel) {
        boolean want = visiblePanels > 0 && activityStarted;
        if (want == pausedForPanel) {
            return Action.NONE;
        }
        return want ? Action.PAUSE : Action.RESUME;
    }
}
