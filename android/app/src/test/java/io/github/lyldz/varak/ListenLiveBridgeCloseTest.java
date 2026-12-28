package io.github.lyldz.varak;

import org.junit.Test;

import static org.junit.Assert.assertEquals;

/** ListenLiveBridge.classifyClose saf sınıflandırma mantığının JVM birim testleri. */
public class ListenLiveBridgeCloseTest {

    @Test
    public void apiKeyNotValidOnClose1007IsClassifiedAsAuth() {
        assertEquals("auth", ListenLiveBridge.classifyClose(
            0, 1007, "API key not valid. Please pass a valid API key."));
    }

    @Test
    public void apiKeyExpiredIsClassifiedAsAuth() {
        assertEquals("auth", ListenLiveBridge.classifyClose(0, 1007, "API key expired"));
        assertEquals("auth", ListenLiveBridge.classifyClose(0, 1007, "KEY EXPIRED"));
        assertEquals("auth", ListenLiveBridge.classifyClose(0, 1008, "API_KEY_INVALID"));
        assertEquals("auth", ListenLiveBridge.classifyClose(0, 1008, "API key is not valid"));
    }

    @Test
    public void resourceExhaustedIsClassifiedAsQuota() {
        assertEquals("quota", ListenLiveBridge.classifyClose(0, 1011, "Resource exhausted"));
        assertEquals("quota", ListenLiveBridge.classifyClose(429, 1006, "Resource exhausted"));
        assertEquals("quota", ListenLiveBridge.classifyClose(0, 1011, "RESOURCE_EXHAUSTED"));
        assertEquals("quota", ListenLiveBridge.classifyClose(0, 1008, "quota exceeded"));
    }

    @Test
    public void modelNotFoundOnClose1008IsClassifiedAsNoConfig() {
        assertEquals("no-config", ListenLiveBridge.classifyClose(0, 1008, "model not found"));
        assertEquals("no-config", ListenLiveBridge.classifyClose(0, 1007, "invalid thinkingConfig"));
        assertEquals("no-config", ListenLiveBridge.classifyClose(0, 1008, "models/gemini-live-1 is not found"));
    }

    @Test
    public void existingCloseClassificationsArePreserved() {
        assertEquals("auth", ListenLiveBridge.classifyClose(401, 1006, ""));
        assertEquals("auth", ListenLiveBridge.classifyClose(403, 1006, ""));
        assertEquals("quota", ListenLiveBridge.classifyClose(429, 1006, ""));
        assertEquals("network", ListenLiveBridge.classifyClose(0, 1006, "eof"));
        assertEquals("network", ListenLiveBridge.classifyClose(0, 1007, "policy violation"));
        assertEquals("network", ListenLiveBridge.classifyClose(0, 1008, ""));
        assertEquals("quota", ListenLiveBridge.classifyClose(0, 1013, "try again later"));
    }

    @Test
    public void retryWithoutLanguageGuardOnlyAppliesOnceBeforeSetupAndNotForKeyErrors() {
        assertEquals(true, ListenLiveBridge.shouldRetryWithoutLanguage(false, false, false, 1007, 0));
        assertEquals(true, ListenLiveBridge.shouldRetryWithoutLanguage(false, false, false, 0, 400));
        assertEquals(false, ListenLiveBridge.shouldRetryWithoutLanguage(false, false, true, 1007, 0));
        assertEquals(false, ListenLiveBridge.shouldRetryWithoutLanguage(false, true, false, 1007, 0));
        assertEquals(false, ListenLiveBridge.shouldRetryWithoutLanguage(true, false, false, 1007, 0));
        assertEquals(false, ListenLiveBridge.shouldRetryWithoutLanguage(false, false, false, 1006, 0));
        assertEquals(false, ListenLiveBridge.shouldRetryWithoutLanguage(false, false, false, 0, 404));
    }
}
