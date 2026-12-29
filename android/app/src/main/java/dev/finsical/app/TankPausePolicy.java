package dev.finsical.app;

/**
 * Whether the tank's WebView should be paused while panels cover it. A
 * panel sits directly on the tank in the same window, so Android never
 * reports the tank occluded: left resumed, the page keeps simulating at
 * full rate behind the panel. But panels are centred and clamped to the
 * layer, so on a tablet, foldable or in landscape the tank stays visible
 * beside them — only when the visible panels together cover the whole
 * tank may it pause. Pausing hands the page a hidden visibilitychange,
 * which saves the tank, suspends audio and stops the rAF loop. Pure
 * decision, kept Android-free so the JVM tests cover it.
 */
final class TankPausePolicy {
    enum Action { NONE, PAUSE, RESUME }

    private TankPausePolicy() {
    }

    /**
     * The action for the current state. The tank is paused while the
     * panels cover it AND the activity is started — onStop pauses every
     * WebView itself, so coverage at that moment must not double-count.
     * {@code pausedForPanel} is the caller's flag of the pause this
     * policy ordered, so a stop can clear it without an onResume and the
     * next start recomputes cleanly.
     */
    static Action next(boolean tankCovered, boolean activityStarted,
                       boolean pausedForPanel) {
        boolean want = tankCovered && activityStarted;
        if (want == pausedForPanel) {
            return Action.NONE;
        }
        return want ? Action.PAUSE : Action.RESUME;
    }
}
