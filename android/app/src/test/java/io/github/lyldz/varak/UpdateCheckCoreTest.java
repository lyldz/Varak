package io.github.lyldz.varak;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** UpdateCheckCore saf güncelleme sözleşmesinin JVM birim testleri. */
public class UpdateCheckCoreTest {

    private static final String VALID_APK =
        "https://github.com/lyldz/Varak/releases/download/android-latest/Varak-v108.09.apk";

    @Test
    public void manifestRequiresVersionCodeVersionNameAndVersionSpecificApkUrl() {
        UpdateCheckCore.Manifest ok = UpdateCheckCore.manifest(311, "108.09", VALID_APK, "2026-12-30T10:00:00Z");
        assertNotNull(ok);
        assertEquals(311, ok.versionCode);
        assertEquals("108.09", ok.versionName);
        assertEquals(VALID_APK, ok.apkUrl);

        assertNull(UpdateCheckCore.manifest(0, "108.09", VALID_APK, ""));
        assertNull(UpdateCheckCore.manifest(-1, "108.09", VALID_APK, ""));
        assertNull(UpdateCheckCore.manifest(311, "", VALID_APK, ""));
        assertNull(UpdateCheckCore.manifest(311, "bozuk", VALID_APK, ""));
        assertNull(UpdateCheckCore.manifest(311, "108.09", "", ""));
        assertNull(UpdateCheckCore.manifest(311, "108.09",
            "https://example.com/Varak-v108.09.apk", ""));
        assertNull(UpdateCheckCore.manifest(311, "108.09",
            "https://github.com/lyldz/Varak/releases/download/android-latest/Varak-v108.08.apk", ""));
        assertNull(UpdateCheckCore.manifest(311, "108.09", VALID_APK + "?x=1", ""));
    }

    @Test
    public void versionNameNormalizationIsSafeCreatedAndBackwardCompatible() {
        assertEquals("108.09", UpdateCheckCore.normalizeVersionName(" v108.09 "));
        assertEquals("108.09-deneme.1", UpdateCheckCore.normalizeVersionName("108.09-deneme.1"));
        assertEquals("", UpdateCheckCore.normalizeVersionName("108"));
        assertEquals("", UpdateCheckCore.normalizeVersionName("bozuk"));
        assertEquals("", UpdateCheckCore.normalizeVersionName(null));
        assertTrue(UpdateCheckCore.isAllowedApkUrl(VALID_APK, "v108.09"));
        assertTrue(UpdateCheckCore.isAllowedApkUrl(
            "https://github.com/lyldz/Varak/releases/download/android-latest/Varak-v108.09.apk", "108.09"));
    }

    @Test
    public void versionCodeComparisonAcceptsNewerAndRejectsEqualOrOlderManifest() {
        assertTrue(UpdateCheckCore.isNewerVersion(310, 311));
        assertFalse(UpdateCheckCore.isNewerVersion(310, 310));
        assertFalse(UpdateCheckCore.isNewerVersion(310, 309));
        assertFalse(UpdateCheckCore.isNewerVersion(311, 310));
        assertFalse(UpdateCheckCore.isNewerVersion(0, 311));
        assertEquals(311, UpdateCheckCore.parseVersionCode(" 311 "));
        assertEquals(0, UpdateCheckCore.parseVersionCode("310x"));
        assertEquals(0, UpdateCheckCore.parseVersionCode("0"));
    }

    @Test
    public void notificationIsDeduplicatedPerVersionCode() {
        assertTrue(UpdateCheckCore.shouldNotify(310, 311, 0, "108.09", ""));
        assertFalse(UpdateCheckCore.shouldNotify(310, 310, 0, "108.08", ""));
        assertFalse(UpdateCheckCore.shouldNotify(310, 309, 0, "108.07", ""));
        assertFalse(UpdateCheckCore.shouldNotify(310, 311, 311, "108.09", ""));
        assertFalse(UpdateCheckCore.shouldNotify(310, 311, 312, "108.09", ""));
        assertTrue(UpdateCheckCore.shouldNotify(310, 312, 311, "108.10", ""));
        assertFalse(UpdateCheckCore.shouldNotify(311, 311, 0, "108.09", ""));
        assertFalse(UpdateCheckCore.shouldNotify(0, 311, 0, "108.09", ""));
    }

    @Test
    public void legacyVersionNameNotificationKeyPreventsDuplicateForSameRelease() {
        assertFalse(UpdateCheckCore.shouldNotify(310, 311, 0, "108.09", "108.09"));
        assertFalse(UpdateCheckCore.shouldNotify(310, 311, 0, "108.09", "v108.09"));
        assertTrue(UpdateCheckCore.shouldNotify(310, 311, 0, "108.09", "108.08"));
        assertFalse(UpdateCheckCore.shouldNotify(310, 311, 0, "108.09", "108.10"));
        assertFalse(UpdateCheckCore.shouldNotify(311, 311, 0, "108.09", "108.08"));
    }

    @Test
    public void versionNameFallbackComparatorMatchesLegacyBehavior() {
        assertTrue(UpdateCheckCore.compareVersionNames("108.09", "108.08") > 0);
        assertTrue(UpdateCheckCore.compareVersionNames("v108.09", "108.08") > 0);
        assertEquals(0, UpdateCheckCore.compareVersionNames("108.08", "108.08"));
        assertEquals(0, UpdateCheckCore.compareVersionNames("108.08-deneme.1", "108.08"));
        assertTrue(UpdateCheckCore.compareVersionNames("108.08", "108.09") < 0);
        assertTrue(UpdateCheckCore.compareVersionNames("108.10", "108.9") > 0);
    }
}
