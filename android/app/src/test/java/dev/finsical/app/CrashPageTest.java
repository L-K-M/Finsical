package dev.finsical.app;

import static org.junit.Assert.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.Test;

/**
 * Pins the crash page's words for the Android shell: the page is served
 * from the APK's bundled web root (web/crashed.html). All three shells
 * (macOS, Android, Linux) serve this one page, so the owner reads the
 * same words on every system.
 */
public class CrashPageTest {
    private static String crashPage() throws Exception {
        // Unit tests run with the module dir (android/app) as working dir.
        return Files.readString(Path.of("../../web/crashed.html"),
                                StandardCharsets.UTF_8);
    }

    @Test
    public void hasTheSharedWording() throws Exception {
        String html = crashPage();
        assertTrue(html.contains("Finsical"));
        assertTrue(html.contains("The tank keeps stopping, so Finsical no " +
                                 "longer restarts it by itself."));
        assertTrue(html.contains("The last saved tank is still here."));
        assertTrue(html.contains("No saved tank was found."));
        assertTrue(html.contains("Try Again"));
        assertTrue(html.contains("Export Saved Tank…"));
        assertTrue(html.contains("Start with an Empty Tank"));
        assertTrue(html.contains(".crash-recovery"));
        assertTrue(!html.contains("nothing was lost"));
    }
}
