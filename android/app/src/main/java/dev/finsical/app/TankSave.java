package dev.finsical.app;

import android.content.ComponentCallbacks2;

/**
 * Saving the tank from the Activity lifecycle. The desktop shells ask
 * the page to save on quit; Android relied on the page's own
 * visibilitychange-hidden save, which is a queued task a process kill
 * in the background can beat — losing everything since the page's last
 * 60 s interval save. Calling the script from onPause/onStop runs the
 * save while the process is still alive. Pure parts kept Android-free
 * where possible so the JVM tests cover them.
 */
final class TankSave {
    private TankSave() {
    }

    /** Asks the page bridge to save now. window.finsical.save writes
     *  localStorage synchronously when it runs (web/main.ts), so once
     *  this has executed the save has landed. The guard keeps the call
     *  harmless on a page that has not built the bridge yet. */
    static final String SCRIPT =
        "window.finsical?.save ? window.finsical.save() : undefined";

    /** Whether a trim-memory level should trigger a save: the system may
     *  end the process soon after a low-memory trim. Constants are
     *  inlined at compile time, so this runs on the JVM too. */
    static boolean onTrimMemory(int level) {
        return level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW;
    }
}
