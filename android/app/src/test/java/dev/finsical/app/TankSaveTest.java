package dev.finsical.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.ComponentCallbacks2;
import org.junit.Test;

public class TankSaveTest {
    @Test
    public void scriptAsksThePageBridgeToSave() {
        // The page's window.finsical.save writes localStorage
        // synchronously when it runs, so once this script has executed
        // the save has landed (web/main.ts).
        assertTrue(TankSave.SCRIPT.contains("window.finsical.save()"));
        // Guarded: harmless on a page that has not built the bridge.
        assertTrue(TankSave.SCRIPT.contains("window.finsical?.save"));
    }

    @Test
    public void savesOnLowMemoryAndWorse() {
        assertFalse(TankSave.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_RUNNING_MODERATE));
        assertTrue(TankSave.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW));
        assertTrue(TankSave.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL));
        assertTrue(TankSave.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_COMPLETE));
        assertTrue(TankSave.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN));
    }
}
