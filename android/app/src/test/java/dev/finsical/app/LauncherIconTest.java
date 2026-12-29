package dev.finsical.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.Test;

/**
 * The adaptive icon must carry a monochrome layer for API 33+ themed
 * launchers (otherwise lint's MonochromeLauncherIcon fires and themed
 * launchers fall back to the color icon). The layer is a single-color
 * silhouette generated at build time from the icon art, so these tests
 * read the resources and the generating task as files. Run from the
 * module directory (android/app), as AGP does for unit tests.
 */
public class LauncherIconTest {
    private static final Path RES = Path.of("src/main/res");
    private static final Path BUILD_SCRIPT = Path.of("../build.gradle.kts");

    private static String read(Path path) throws IOException {
        return Files.readString(path);
    }

    @Test
    public void adaptiveIconDeclaresAMonochromeLayer() throws IOException {
        String xml = read(RES.resolve("mipmap-anydpi-v26/ic_launcher.xml"));
        assertTrue("ic_launcher.xml must declare a <monochrome> layer",
                xml.contains("<monochrome"));
        assertTrue("the layer must reference @drawable/ic_launcher_monochrome",
                xml.contains("@drawable/ic_launcher_monochrome"));
        assertFalse("the MonochromeLauncherIcon lint ignore must go once the layer exists",
                xml.contains("MonochromeLauncherIcon"));
    }

    @Test
    public void monochromeLayerDrawableExistsAndInsetsLikeTheForeground() throws IOException {
        Path mono = RES.resolve("drawable/ic_launcher_monochrome.xml");
        assertTrue("res/drawable/ic_launcher_monochrome.xml must exist", Files.isRegularFile(mono));
        String xml = read(mono);
        assertTrue("the monochrome art must be generated into drawable-nodpi",
                xml.contains("@drawable/ic_launcher_monochrome_art"));
        assertTrue("the monochrome layer must use the same 18dp inset as the foreground",
                xml.contains("18dp"));
    }

    @Test
    public void theIconTaskGeneratesTheMonochromeSilhouette() throws IOException {
        String kts = read(BUILD_SCRIPT);
        assertTrue("generateLauncherIcons must emit ic_launcher_monochrome_art.png",
                kts.contains("ic_launcher_monochrome_art.png"));
        assertTrue("the task must derive the silhouette from the art (a monochrome() function)",
                kts.contains("fun monochrome("));
        assertTrue("the silhouette must be solid white (the launcher tints it)",
                kts.contains("TYPE_INT_ARGB"));
    }
}
