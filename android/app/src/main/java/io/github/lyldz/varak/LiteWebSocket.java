package io.github.lyldz.varak;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * Sıfır harici bağımlılıklı, saf Java RFC 6455 TLS WebSocket istemcisi.
 * URL veya query parametreleri (ör. ?key=...) hiçbir zaman loglanmaz veya hata metnine yazılmaz.
 */
final class LiteWebSocket {
    static final int OPCODE_CONT = 0x0;
    static final int OPCODE_TEXT = 0x1;
    static final int OPCODE_BINARY = 0x2;
    static final int OPCODE_CLOSE = 0x8;
    static final int OPCODE_PING = 0x9;
    static final int OPCODE_PONG = 0xA;

    private static final String WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    private static final int CONNECT_TIMEOUT_MS = 12000;
    private static final int HANDSHAKE_READ_TIMEOUT_MS = 12000;
    private static final int MAX_FRAME_BYTES = 8 * 1024 * 1024;
    private static final int MAX_MESSAGE_BYTES = 16 * 1024 * 1024;
    private static final int MAX_HEADER_LINE_BYTES = 8192;

    interface Listener {
        void onOpen();
        void onMessage(String text);
        void onClosed(int code, String reason);
        void onFailure(int httpStatus, String safeReason);
    }

    static final class Frame {
        final boolean fin;
        final int opcode;
        final byte[] payload;

        Frame(boolean fin, int opcode, byte[] payload) {
            this.fin = fin;
            this.opcode = opcode;
            this.payload = payload;
        }
    }

    static final class CloseInfo {
        final int code;
        final String reason;

        CloseInfo(int code, String reason) {
            this.code = code;
            this.reason = reason;
        }
    }

    /** RFC 6455 parçalı (fragmented) metin/ikili çerçevelerini birleştirir. */
    static final class FrameAssembler {
        private int activeOpcode = -1;
        private final ByteArrayOutputStream buffer = new ByteArrayOutputStream();

        /** Tamamlanan metin mesajını döndürür; devam bekleniyorsa null döner. */
        String accept(Frame frame) throws IOException {
            if (frame == null) return null;
            if (frame.opcode == OPCODE_TEXT || frame.opcode == OPCODE_BINARY) {
                if (activeOpcode != -1) {
                    throw new IOException("unexpected-data-frame");
                }
                if (frame.fin) {
                    return frame.opcode == OPCODE_TEXT
                        ? new String(frame.payload, StandardCharsets.UTF_8)
                        : null;
                }
                activeOpcode = frame.opcode;
                buffer.reset();
                appendBounded(frame.payload);
                return null;
            }
            if (frame.opcode == OPCODE_CONT) {
                if (activeOpcode == -1) {
                    throw new IOException("unexpected-continuation");
                }
                appendBounded(frame.payload);
                if (!frame.fin) return null;
                int completedOpcode = activeOpcode;
                byte[] all = buffer.toByteArray();
                buffer.reset();
                activeOpcode = -1;
                return completedOpcode == OPCODE_TEXT
                    ? new String(all, StandardCharsets.UTF_8)
                    : null;
            }
            return null;
        }

        private void appendBounded(byte[] chunk) throws IOException {
            if (buffer.size() + chunk.length > MAX_MESSAGE_BYTES) {
                buffer.reset();
                activeOpcode = -1;
                throw new IOException("message-too-large");
            }
            buffer.write(chunk, 0, chunk.length);
        }
    }

    private final URI uri;
    private final Listener listener;
    private final SecureRandom random = new SecureRandom();
    private final Object writeLock = new Object();
    private final AtomicBoolean closed = new AtomicBoolean(false);
    private volatile Socket socket;
    private volatile OutputStream out;
    private Thread readerThread;

    LiteWebSocket(URI uri, Listener listener) {
        this.uri = uri;
        this.listener = listener;
    }

    void connect() {
        readerThread = new Thread(this::runLoop, "varak-live-ws");
        readerThread.start();
    }

    boolean sendText(String text) {
        if (closed.get() || text == null) return false;
        byte[] payload = text.getBytes(StandardCharsets.UTF_8);
        return writeFrame(OPCODE_TEXT, payload);
    }

    void close(int code, String reason) {
        if (!closed.compareAndSet(false, true)) return;
        try {
            byte[] closePayload = encodeClosePayload(code, reason);
            writeFrameInternal(OPCODE_CLOSE, closePayload);
        } catch (IOException ignored) {
            // Soket zaten kapalı olabilir.
        }
        closeSocketQuietly();
    }

    boolean isClosed() {
        return closed.get();
    }

    private void runLoop() {
        int httpStatus = 0;
        try {
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
            boolean secure = "wss".equals(scheme);
            if (!secure && !"ws".equals(scheme)) {
                failOnce(0, "invalid-scheme");
                return;
            }
            String host = uri.getHost();
            if (host == null || host.isEmpty()) {
                failOnce(0, "invalid-host");
                return;
            }
            int port = uri.getPort();
            if (port <= 0) port = secure ? 443 : 80;

            Socket s;
            if (secure) {
                SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
                SSLSocket ssl = (SSLSocket) factory.createSocket();
                ssl.connect(new InetSocketAddress(host, port), CONNECT_TIMEOUT_MS);
                SSLParameters params = ssl.getSSLParameters();
                params.setEndpointIdentificationAlgorithm("HTTPS");
                try {
                    Class<?> sniCls = Class.forName("javax.net.ssl.SNIHostName");
                    Object sni = sniCls.getConstructor(String.class).newInstance(host);
                    params.getClass().getMethod("setServerNames", java.util.List.class)
                        .invoke(params, java.util.Collections.singletonList(sni));
                } catch (Throwable ignored) {
                    // API 23 veya IP adresinde Conscrypt setHostname yedeği dene.
                    try {
                        ssl.getClass().getMethod("setHostname", String.class).invoke(ssl, host);
                    } catch (Throwable ignored2) {}
                }
                ssl.setSSLParameters(params);
                ssl.setSoTimeout(HANDSHAKE_READ_TIMEOUT_MS);
                ssl.startHandshake();
                s = ssl;
            } else {
                s = new Socket();
                s.connect(new InetSocketAddress(host, port), CONNECT_TIMEOUT_MS);
                s.setSoTimeout(HANDSHAKE_READ_TIMEOUT_MS);
            }
            socket = s;
            s.setTcpNoDelay(true);

            BufferedInputStream in = new BufferedInputStream(s.getInputStream(), 16384);
            BufferedOutputStream bos = new BufferedOutputStream(s.getOutputStream(), 16384);
            out = bos;

            byte[] keyBytes = new byte[16];
            random.nextBytes(keyBytes);
            String secKey = base64Encode(keyBytes);

            String rawPath = uri.getRawPath();
            if (rawPath == null || rawPath.isEmpty()) rawPath = "/";
            String rawQuery = uri.getRawQuery();
            String requestTarget = (rawQuery != null && !rawQuery.isEmpty()) ? (rawPath + "?" + rawQuery) : rawPath;
            String hostHeader = ((secure && port == 443) || (!secure && port == 80)) ? host : (host + ":" + port);

            String req = "GET " + requestTarget + " HTTP/1.1\r\n"
                + "Host: " + hostHeader + "\r\n"
                + "Upgrade: websocket\r\n"
                + "Connection: Upgrade\r\n"
                + "Sec-WebSocket-Key: " + secKey + "\r\n"
                + "Sec-WebSocket-Version: 13\r\n\r\n";
            synchronized (writeLock) {
                bos.write(req.getBytes(StandardCharsets.US_ASCII));
                bos.flush();
            }

            String statusLine = readAsciiLine(in);
            if (statusLine == null) {
                failOnce(0, "eof-handshake");
                return;
            }
            httpStatus = parseHttpStatus(statusLine);
            String acceptHeader = null;
            String upgradeHeader = null;
            String line;
            while ((line = readAsciiLine(in)) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon <= 0) continue;
                String name = line.substring(0, colon).trim().toLowerCase(Locale.ROOT);
                String val = line.substring(colon + 1).trim();
                if ("sec-websocket-accept".equals(name)) acceptHeader = val;
                else if ("upgrade".equals(name)) upgradeHeader = val;
            }
            if (httpStatus != 101) {
                failOnce(httpStatus, "http-" + httpStatus);
                return;
            }
            String expectedAccept = computeAcceptKey(secKey);
            if (acceptHeader == null || !expectedAccept.equals(acceptHeader)
                    || upgradeHeader == null || !"websocket".equalsIgnoreCase(upgradeHeader)) {
                failOnce(0, "bad-handshake");
                return;
            }

            // Bağlantı kuruldu: okuma zaman aşımını kaldır (canlı uzun oturum).
            s.setSoTimeout(0);
            if (closed.get()) {
                closeSocketQuietly();
                return;
            }
            listener.onOpen();

            FrameAssembler assembler = new FrameAssembler();
            while (!closed.get()) {
                Frame frame = decodeServerFrame(in);
                if (frame == null) break;
                if (frame.opcode == OPCODE_PING) {
                    writeFrame(OPCODE_PONG, frame.payload);
                } else if (frame.opcode == OPCODE_PONG) {
                    // Yoksay.
                } else if (frame.opcode == OPCODE_CLOSE) {
                    CloseInfo info = parseClosePayload(frame.payload);
                    if (closed.compareAndSet(false, true)) {
                        try {
                            writeFrameInternal(OPCODE_CLOSE, encodeClosePayload(info.code, ""));
                        } catch (IOException ignored) {}
                        closeSocketQuietly();
                        listener.onClosed(info.code, info.reason);
                    }
                    return;
                } else {
                    String message = assembler.accept(frame);
                    if (message != null && !closed.get()) {
                        listener.onMessage(message);
                    }
                }
            }
            if (closed.compareAndSet(false, true)) {
                closeSocketQuietly();
                listener.onClosed(1006, "eof");
            }
        } catch (IOException e) {
            if (!closed.get()) {
                failOnce(httpStatus, "io-error");
            }
        } catch (RuntimeException e) {
            if (!closed.get()) {
                failOnce(httpStatus, "runtime-error");
            }
        } finally {
            closeSocketQuietly();
        }
    }

    private void failOnce(int httpStatus, String safeReason) {
        if (closed.compareAndSet(false, true)) {
            closeSocketQuietly();
            listener.onFailure(httpStatus, safeReason);
        }
    }

    private boolean writeFrame(int opcode, byte[] payload) {
        if (closed.get()) return false;
        try {
            writeFrameInternal(opcode, payload);
            return true;
        } catch (IOException e) {
            failOnce(0, "write-error");
            return false;
        }
    }

    private void writeFrameInternal(int opcode, byte[] payload) throws IOException {
        OutputStream target = out;
        if (target == null) throw new IOException("not-connected");
        byte[] mask = new byte[4];
        random.nextBytes(mask);
        byte[] encoded = encodeClientFrame(opcode, payload != null ? payload : new byte[0], mask);
        synchronized (writeLock) {
            target.write(encoded);
            target.flush();
        }
    }

    private void closeSocketQuietly() {
        Socket s = socket;
        socket = null;
        out = null;
        if (s != null) {
            try { s.close(); } catch (IOException ignored) {}
        }
    }

    /* ---------- Saf, test edilebilir RFC 6455 yardımcıları ---------- */

    static String computeAcceptKey(String secWebSocketKey) {
        try {
            MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
            byte[] digest = sha1.digest((secWebSocketKey + WS_GUID).getBytes(StandardCharsets.US_ASCII));
            return base64Encode(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-1 unavailable", e);
        }
    }

    private static final char[] B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();

    /** API 23+ Android ve saf JVM JUnit için harici bağımlılıksız RFC 4648 Base64 kodlayıcı. */
    static String base64Encode(byte[] data) {
        if (data == null || data.length == 0) return "";
        StringBuilder sb = new StringBuilder(((data.length + 2) / 3) * 4);
        int i = 0;
        while (i < data.length) {
            int b0 = data[i++] & 0xFF;
            int b1 = i < data.length ? (data[i++] & 0xFF) : -1;
            int b2 = i < data.length ? (data[i++] & 0xFF) : -1;
            sb.append(B64[b0 >>> 2]);
            sb.append(B64[((b0 & 0x03) << 4) | (b1 >= 0 ? (b1 >>> 4) : 0)]);
            sb.append(b1 >= 0 ? B64[((b1 & 0x0F) << 2) | (b2 >= 0 ? (b2 >>> 6) : 0)] : '=');
            sb.append(b2 >= 0 ? B64[b2 & 0x3F] : '=');
        }
        return sb.toString();
    }

    static int parseHttpStatus(String statusLine) {
        if (statusLine == null) return 0;
        String[] parts = statusLine.trim().split("\\s+");
        if (parts.length < 2) return 0;
        try {
            return Integer.parseInt(parts[1]);
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    /** İstemciden sunucuya giden maskeli RFC 6455 çerçevesini üretir (FIN=1, MASK=1). */
    static byte[] encodeClientFrame(int opcode, byte[] payload, byte[] maskKey) {
        byte[] data = payload != null ? payload : new byte[0];
        if (maskKey == null || maskKey.length != 4) {
            throw new IllegalArgumentException("maskKey must be 4 bytes");
        }
        int len = data.length;
        int headerLen = 2 + (len < 126 ? 0 : (len <= 0xFFFF ? 2 : 8)) + 4;
        byte[] frame = new byte[headerLen + len];
        frame[0] = (byte) (0x80 | (opcode & 0x0F));
        int pos = 2;
        if (len < 126) {
            frame[1] = (byte) (0x80 | len);
        } else if (len <= 0xFFFF) {
            frame[1] = (byte) (0x80 | 126);
            frame[2] = (byte) ((len >> 8) & 0xFF);
            frame[3] = (byte) (len & 0xFF);
            pos = 4;
        } else {
            frame[1] = (byte) (0x80 | 127);
            long l = len;
            for (int i = 0; i < 8; i++) {
                frame[2 + i] = (byte) ((l >>> (56 - i * 8)) & 0xFF);
            }
            pos = 10;
        }
        System.arraycopy(maskKey, 0, frame, pos, 4);
        pos += 4;
        for (int i = 0; i < len; i++) {
            frame[pos + i] = (byte) (data[i] ^ maskKey[i & 3]);
        }
        return frame;
    }

    /** Sunucudan gelen RFC 6455 çerçevesini (7/16/64-bit uzunluk, maskeli/maskesiz) okur. */
    static Frame decodeServerFrame(InputStream in) throws IOException {
        int b0 = in.read();
        if (b0 < 0) return null;
        int b1 = in.read();
        if (b1 < 0) throw new EOFException("truncated-header");

        boolean fin = (b0 & 0x80) != 0;
        int opcode = b0 & 0x0F;
        boolean masked = (b1 & 0x80) != 0;
        long len = b1 & 0x7F;
        if (len == 126) {
            byte[] ext = readExact(in, 2);
            len = ((ext[0] & 0xFF) << 8) | (ext[1] & 0xFF);
        } else if (len == 127) {
            byte[] ext = readExact(in, 8);
            if ((ext[0] & 0x80) != 0) throw new IOException("negative-frame-length");
            len = 0;
            for (int i = 0; i < 8; i++) {
                len = (len << 8) | (ext[i] & 0xFFL);
            }
        }
        if (len < 0 || len > MAX_FRAME_BYTES) {
            throw new IOException("frame-too-large");
        }
        byte[] mask = masked ? readExact(in, 4) : null;
        byte[] payload = readExact(in, (int) len);
        if (mask != null) {
            for (int i = 0; i < payload.length; i++) {
                payload[i] = (byte) (payload[i] ^ mask[i & 3]);
            }
        }
        return new Frame(fin, opcode, payload);
    }

    static byte[] encodeClosePayload(int code, String reason) {
        byte[] reasonBytes = reason != null && !reason.isEmpty()
            ? reason.getBytes(StandardCharsets.UTF_8)
            : new byte[0];
        int rLen = Math.min(reasonBytes.length, 123);
        byte[] out = new byte[2 + rLen];
        out[0] = (byte) ((code >> 8) & 0xFF);
        out[1] = (byte) (code & 0xFF);
        if (rLen > 0) System.arraycopy(reasonBytes, 0, out, 2, rLen);
        return out;
    }

    static CloseInfo parseClosePayload(byte[] payload) {
        if (payload == null || payload.length < 2) {
            return new CloseInfo(1005, "");
        }
        int code = ((payload[0] & 0xFF) << 8) | (payload[1] & 0xFF);
        String reason = payload.length > 2
            ? new String(payload, 2, payload.length - 2, StandardCharsets.UTF_8)
            : "";
        return new CloseInfo(code, reason);
    }

    private static byte[] readExact(InputStream in, int length) throws IOException {
        byte[] buf = new byte[length];
        int offset = 0;
        while (offset < length) {
            int n = in.read(buf, offset, length - offset);
            if (n < 0) throw new EOFException("truncated-frame");
            offset += n;
        }
        return buf;
    }

    private static String readAsciiLine(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream(128);
        int prev = -1;
        int cur;
        while ((cur = in.read()) >= 0) {
            if (cur == '\n') {
                byte[] bytes = bos.toByteArray();
                int end = (bytes.length > 0 && prev == '\r') ? bytes.length - 1 : bytes.length;
                return new String(bytes, 0, end, StandardCharsets.US_ASCII);
            }
            if (bos.size() >= MAX_HEADER_LINE_BYTES) {
                throw new IOException("header-line-too-long");
            }
            bos.write(cur);
            prev = cur;
        }
        if (bos.size() == 0) return null;
        return new String(bos.toByteArray(), StandardCharsets.US_ASCII);
    }
}
