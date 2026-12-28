package io.github.lyldz.varak;

import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public class LiteWebSocketTest {

    @Test
    public void computeAcceptKeyMatchesRfc6455Vector() {
        assertEquals(
            "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=",
            LiteWebSocket.computeAcceptKey("dGhlIHNhbXBsZSBub25jZQ==")
        );
    }

    @Test
    public void encodeAndDecodeShortMaskedTextFrame() throws Exception {
        byte[] payload = "Merhaba Varak!".getBytes(StandardCharsets.UTF_8);
        byte[] mask = new byte[] { 0x12, 0x34, 0x56, 0x78 };
        byte[] encoded = LiteWebSocket.encodeClientFrame(LiteWebSocket.OPCODE_TEXT, payload, mask);

        assertEquals((byte) 0x81, encoded[0]);
        assertEquals((byte) (0x80 | payload.length), encoded[1]);
        assertEquals(2 + 4 + payload.length, encoded.length);

        LiteWebSocket.Frame decoded = LiteWebSocket.decodeServerFrame(new ByteArrayInputStream(encoded));
        assertTrue(decoded.fin);
        assertEquals(LiteWebSocket.OPCODE_TEXT, decoded.opcode);
        assertArrayEquals(payload, decoded.payload);
    }

    @Test
    public void encodeAndDecode16BitLengthFrame() throws Exception {
        byte[] payload = new byte[1024];
        Arrays.fill(payload, (byte) 'A');
        byte[] mask = new byte[] { 0x0A, 0x0B, 0x0C, 0x0D };
        byte[] encoded = LiteWebSocket.encodeClientFrame(LiteWebSocket.OPCODE_TEXT, payload, mask);

        assertEquals((byte) (0x80 | 126), encoded[1]);
        assertEquals(4 + 4 + payload.length, encoded.length);

        LiteWebSocket.Frame decoded = LiteWebSocket.decodeServerFrame(new ByteArrayInputStream(encoded));
        assertTrue(decoded.fin);
        assertEquals(LiteWebSocket.OPCODE_TEXT, decoded.opcode);
        assertArrayEquals(payload, decoded.payload);
    }

    @Test
    public void encodeAndDecode64BitLengthFrame() throws Exception {
        byte[] payload = new byte[70000];
        for (int i = 0; i < payload.length; i++) payload[i] = (byte) ('a' + (i % 26));
        byte[] mask = new byte[] { 0x7F, 0x11, 0x22, 0x33 };
        byte[] encoded = LiteWebSocket.encodeClientFrame(LiteWebSocket.OPCODE_TEXT, payload, mask);

        assertEquals((byte) (0x80 | 127), encoded[1]);
        assertEquals(10 + 4 + payload.length, encoded.length);

        LiteWebSocket.Frame decoded = LiteWebSocket.decodeServerFrame(new ByteArrayInputStream(encoded));
        assertTrue(decoded.fin);
        assertEquals(LiteWebSocket.OPCODE_TEXT, decoded.opcode);
        assertArrayEquals(payload, decoded.payload);
    }

    @Test
    public void fragmentedTextFramesReassembleInOrder() throws Exception {
        LiteWebSocket.FrameAssembler assembler = new LiteWebSocket.FrameAssembler();
        assertNull(assembler.accept(new LiteWebSocket.Frame(false, LiteWebSocket.OPCODE_TEXT, "Merha".getBytes(StandardCharsets.UTF_8))));
        assertNull(assembler.accept(new LiteWebSocket.Frame(false, LiteWebSocket.OPCODE_CONT, "ba ".getBytes(StandardCharsets.UTF_8))));
        String complete = assembler.accept(new LiteWebSocket.Frame(true, LiteWebSocket.OPCODE_CONT, "Dünya!".getBytes(StandardCharsets.UTF_8)));
        assertEquals("Merhaba Dünya!", complete);
    }

    @Test
    public void pingPongAndCloseFramesDecodeCleanly() throws Exception {
        byte[] pingData = "ping-42".getBytes(StandardCharsets.UTF_8);
        ByteArrayOutputStream serverPing = new ByteArrayOutputStream();
        serverPing.write(0x80 | LiteWebSocket.OPCODE_PING);
        serverPing.write(pingData.length);
        serverPing.write(pingData);
        LiteWebSocket.Frame ping = LiteWebSocket.decodeServerFrame(new ByteArrayInputStream(serverPing.toByteArray()));
        assertTrue(ping.fin);
        assertEquals(LiteWebSocket.OPCODE_PING, ping.opcode);
        assertArrayEquals(pingData, ping.payload);

        byte[] mask = new byte[] { 1, 2, 3, 4 };
        byte[] pongBytes = LiteWebSocket.encodeClientFrame(LiteWebSocket.OPCODE_PONG, ping.payload, mask);
        LiteWebSocket.Frame pong = LiteWebSocket.decodeServerFrame(new ByteArrayInputStream(pongBytes));
        assertTrue(pong.fin);
        assertEquals(LiteWebSocket.OPCODE_PONG, pong.opcode);
        assertArrayEquals(pingData, pong.payload);

        byte[] closePayload = LiteWebSocket.encodeClosePayload(1011, "RESOURCE_EXHAUSTED");
        LiteWebSocket.CloseInfo info = LiteWebSocket.parseClosePayload(closePayload);
        assertEquals(1011, info.code);
        assertEquals("RESOURCE_EXHAUSTED", info.reason);
        assertFalse(info.reason.isEmpty());
    }

    @Test
    public void safeThrowableTagNeverLeaksUrlOrApiKey() {
        RuntimeException ex = new RuntimeException(
            "Failed wss://generativelanguage.googleapis.com/ws/BidiGenerateContent?key=AIzaSUPERSECRET12345"
        );
        String tag = LiteWebSocket.safeThrowableTag(ex);
        assertTrue(tag.startsWith("RuntimeException@LiteWebSocketTest:"));
        assertFalse(tag.contains("AIza"));
        assertFalse(tag.contains("key="));
        assertFalse(tag.contains("googleapis"));
    }

    @Test
    public void sendTextAndCloseBeforeConnectAreNonBlockingAndSafe() {
        LiteWebSocket ws = new LiteWebSocket(null, new LiteWebSocket.Listener() {
            @Override public void onOpen() {}
            @Override public void onMessage(String text) {}
            @Override public void onClosed(int code, String reason) {}
            @Override public void onFailure(int httpStatus, String safeReason) {}
        });
        assertTrue(ws.sendText("{\"setup\":{}}"));
        ws.close(1000, "done");
        assertTrue(ws.isClosed());
        assertFalse(ws.sendText("{\"afterClose\":true}"));
    }
}
