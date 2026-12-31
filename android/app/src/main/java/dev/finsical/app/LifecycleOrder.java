package dev.finsical.app;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * The one correct order of effects for the Activity lifecycle, merged
 * from the save-on-stop draft (#572) and the panel-coverage pause draft
 * (#567), which both change onStart/onStop. Pure state machine, so the
 * JVM tests pin the order per way out:
 *
 * <ul>
 * <li>home button / screen off / swiped away: onPause -> SAVE;
 *     onStop -> SAVE, PAUSE_ALL, CLEAR_PANEL_PAUSE. The save always
 *     precedes the pause: evaluateJavascript on a paused WebView is not
 *     guaranteed to run, so saving must happen while the page is still
 *     resumed.</li>
 * <li>panel opened while running: PANELS_COVERED -> PAUSE_TANK (the
 *     page's own hidden-save fires on the visibilitychange).</li>
 * <li>low memory while foreground: TRIM_LOW -> SAVE only.</li>
 * <li>rotation: onStop as above, then onStart -> RESUME_ALL and, when
 *     panels still cover, PAUSE_TANK after it. RESUME_ALL always comes
 *     first so the onPause/onResume pairs stay balanced; the panel flag
 *     was cleared at STOP without an onResume.</li>
 * </ul>
 *
 * #567's onPanelsChanged sends the PANELS_* events; until then they are
 * part of the contract only.
 */
final class LifecycleOrder {
    enum Event { START, PAUSE, STOP, TRIM_LOW, PANELS_COVERED, PANELS_UNCOVERED }

    enum Effect { SAVE, PAUSE_ALL, RESUME_ALL, PAUSE_TANK, RESUME_TANK,
                  CLEAR_PANEL_PAUSE }

    private boolean started;
    private boolean covered;
    private boolean panelPauseHeld;

    /** The effects for one lifecycle event, in the order to apply them. */
    List<Effect> handle(Event event) {
        List<Effect> out = new ArrayList<>();
        switch (event) {
            case START:
                if (!started) {
                    started = true;
                    out.add(Effect.RESUME_ALL);
                    if (covered && !panelPauseHeld) {
                        panelPauseHeld = true;
                        out.add(Effect.PAUSE_TANK);
                    }
                }
                break;
            case PAUSE:
                out.add(Effect.SAVE);
                break;
            case STOP:
                out.add(Effect.SAVE);
                out.add(Effect.PAUSE_ALL);
                out.add(Effect.CLEAR_PANEL_PAUSE);
                started = false;
                panelPauseHeld = false;
                break;
            case TRIM_LOW:
                out.add(Effect.SAVE);
                break;
            case PANELS_COVERED:
                covered = true;
                if (started && !panelPauseHeld) {
                    panelPauseHeld = true;
                    out.add(Effect.PAUSE_TANK);
                }
                break;
            case PANELS_UNCOVERED:
                covered = false;
                if (started && panelPauseHeld) {
                    panelPauseHeld = false;
                    out.add(Effect.RESUME_TANK);
                }
                break;
        }
        return Collections.unmodifiableList(out);
    }
}
