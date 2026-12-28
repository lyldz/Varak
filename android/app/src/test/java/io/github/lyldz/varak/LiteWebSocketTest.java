package io.github.lyldz.varak;

import org.junit.Test;

import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import javax.net.ssl.SSLHandshakeException;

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

    @Test
    public void binaryFrameOpcode2DecodesUtf8JsonSetupComplete() throws Exception {
        byte[] jsonBytes = "{\"setupComplete\":{}}".getBytes(StandardCharsets.UTF_8);
        ByteArrayOutputStream wire = new ByteArrayOutputStream();
        wire.write(0x80 | LiteWebSocket.OPCODE_BINARY);
        wire.write(jsonBytes.length);
        wire.write(jsonBytes);

        LiteWebSocket.Frame decoded = LiteWebSocket.decodeServerFrame(new ByteArrayInputStream(wire.toByteArray()));
        assertTrue(decoded.fin);
        assertEquals(LiteWebSocket.OPCODE_BINARY, decoded.opcode);

        LiteWebSocket.FrameAssembler assembler = new LiteWebSocket.FrameAssembler();
        assertEquals("{\"setupComplete\":{}}", assembler.accept(decoded));
    }

    @Test
    public void fragmentedBinaryFramesReassembleUtf8Json() throws Exception {
        LiteWebSocket.FrameAssembler assembler = new LiteWebSocket.FrameAssembler();
        assertNull(assembler.accept(new LiteWebSocket.Frame(false, LiteWebSocket.OPCODE_BINARY, "{\"serverContent\":".getBytes(StandardCharsets.UTF_8))));
        assertNull(assembler.accept(new LiteWebSocket.Frame(false, LiteWebSocket.OPCODE_CONT, "{\"turnComplete\":".getBytes(StandardCharsets.UTF_8))));
        String complete = assembler.accept(new LiteWebSocket.Frame(true, LiteWebSocket.OPCODE_CONT, "true}}".getBytes(StandardCharsets.UTF_8)));
        assertEquals("{\"serverContent\":{\"turnComplete\":true}}", complete);
    }

    @Test
    public void headerTokensAndTransportErrorClassificationAreSafe() {
        assertTrue(LiteWebSocket.hasHeaderToken("websocket", "websocket"));
        assertTrue(LiteWebSocket.hasHeaderToken("HTTP/2, WebSocket", "websocket"));
        assertFalse(LiteWebSocket.hasHeaderToken("h2c", "websocket"));

        assertEquals("dns", LiteWebSocket.classifyTransportFailure("dns", new UnknownHostException("secret-host")));
        assertEquals("tls", LiteWebSocket.classifyTransportFailure("tls", new SSLHandshakeException("secret?key=AIza123")));
        assertEquals("tls_timeout", LiteWebSocket.classifyTransportFailure("tls", new SocketTimeoutException("read timed out")));
        assertEquals("ws_timeout", LiteWebSocket.classifyTransportFailure("ws", new SocketTimeoutException("read timed out")));
        assertEquals("tcp", LiteWebSocket.classifyTransportFailure("tcp", new ConnectException("refused")));

        assertEquals("ws_1007", ListenLiveBridge.buildSafeErrorDetail(0, 1007, "no-config", "invalid field secret?key=AIza"));
        assertEquals("ws_1008", ListenLiveBridge.buildSafeErrorDetail(0, 1008, "network", "model not found"));
        assertEquals("quota", ListenLiveBridge.buildSafeErrorDetail(429, 1006, "quota", "RESOURCE_EXHAUSTED"));
        assertEquals("auth_http_403", ListenLiveBridge.buildSafeErrorDetail(403, 1006, "auth", "API_KEY_INVALID"));
    }

    @Test
    public void endToEndLocalServerBinarySetupCompleteAndCloseCode() throws Exception {
        final AtomicReference<String> receivedSetup = new AtomicReference<>("");
        final CountDownLatch setupDone = new CountDownLatch(1);
        final CountDownLatch closedLatch = new CountDownLatch(1);
        final List<String> stages = Collections.synchronizedList(new ArrayList<>());
        final AtomicReference<String> firstServerMsg = new AtomicReference<>("");
        final AtomicInteger closedCode = new AtomicInteger(0);
        final AtomicReference<String> closedReason = new AtomicReference<>("");

        try (ServerSocket server = new ServerSocket(0)) {
            int port = server.getLocalPort();
            Thread srvThread = new Thread(() -> {
                try (Socket client = server.accept()) {
                    client.setSoTimeout(5000);
                    BufferedInputStream in = new BufferedInputStream(client.getInputStream());
                    OutputStream out = client.getOutputStream();

                    StringBuilder headers = new StringBuilder();
                    int prev = -1;
                    int cur;
                    String secKey = "";
                    ByteArrayOutputStream lineBuf = new ByteArrayOutputStream();
                    while ((cur = in.read()) >= 0) {
                        if (cur == '\n') {
                            byte[] lb = lineBuf.toByteArray();
                            int end = (lb.length > 0 && prev == '\r') ? lb.length - 1 : lb.length;
                            String line = new String(lb, 0, end, StandardCharsets.US_ASCII);
                            lineBuf.reset();
                            if (line.isEmpty()) break;
                            headers.append(line).append("\n");
                            int colon = line.indexOf(':');
                            if (colon > 0 && "sec-websocket-key".equalsIgnoreCase(line.substring(0, colon).trim())) {
                                secKey = line.substring(colon + 1).trim();
                            }
                        } else {
                            lineBuf.write(cur);
                        }
                        prev = cur;
                    }

                    String accept = LiteWebSocket.computeAcceptKey(secKey);
                    String resp = "HTTP/1.1 101 Switching Protocols\r\n"
                        + "Upgrade: WebSocket\r\n"
                        + "Connection: Upgrade\r\n"
                        + "Sec-WebSocket-Accept: " + accept + "\r\n\r\n";
                    out.write(resp.getBytes(StandardCharsets.US_ASCII));
                    out.flush();

                    // İstemciden setup JSON metin çerçevesini oku.
                    LiteWebSocket.Frame clientFrame = LiteWebSocket.decodeServerFrame(in);
                    if (clientFrame != null) {
                        receivedSetup.set(new String(clientFrame.payload, StandardCharsets.UTF_8));
                    }

                    // Gemini Live API gibi BINARY (opcode 2) UTF-8 JSON setupComplete gönder!
                    byte[] setupCompleteJson = "{\"setupComplete\":{}}".getBytes(StandardCharsets.UTF_8);
                    out.write(0x80 | LiteWebSocket.OPCODE_BINARY);
                    out.write(setupCompleteJson.length);
                    out.write(setupCompleteJson);
                    out.flush();

                    // Ardından sunucu close 1008 çerçevesi gönder.
                    byte[] closePayload = LiteWebSocket.encodeClosePayload(1008, "model unavailable");
                    out.write(0x80 | LiteWebSocket.OPCODE_CLOSE);
                    out.write(closePayload.length);
                    out.write(closePayload);
                    out.flush();
                } catch (Throwable ignored) {}
            }, "test-ws-srv");
            srvThread.start();

            final LiteWebSocket[] holder = new LiteWebSocket[1];
            LiteWebSocket ws = new LiteWebSocket(
                URI.create("ws://127.0.0.1:" + port + "/ws/BidiGenerateContent"),
                new LiteWebSocket.Listener() {
                    @Override public void onStage(String stage) { stages.add(stage); }
                    @Override public void onOpen() {
                        holder[0].sendText("{\"setup\":{\"model\":\"models/gemini-live-1\"}}");
                    }
                    @Override public void onMessage(String text) {
                        firstServerMsg.compareAndSet("", text);
                        if (text.contains("setupComplete")) setupDone.countDown();
                    }
                    @Override public void onClosed(int code, String reason) {
                        closedCode.set(code);
                        closedReason.set(reason);
                        closedLatch.countDown();
                    }
                    @Override public void onFailure(int httpStatus, String safeReason) {
                        closedLatch.countDown();
                    }
                }
            );
            holder[0] = ws;
            ws.connect();

            assertTrue("BINARY opcode 2 setupComplete alınmalı", setupDone.await(5, TimeUnit.SECONDS));
            assertEquals("{\"setupComplete\":{}}", firstServerMsg.get());
            assertTrue(receivedSetup.get().contains("models/gemini-live-1"));
            assertTrue("Close çerçevesi alınmalı", closedLatch.await(5, TimeUnit.SECONDS));
            assertEquals(1008, closedCode.get());
            assertEquals("model unavailable", closedReason.get());
            assertTrue(stages.contains("dns"));
            assertTrue(stages.contains("ws"));
            assertTrue(stages.contains("setup"));
        }
    }
}
