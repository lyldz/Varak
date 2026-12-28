package io.github.lyldz.varak;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Locale;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.net.ssl.SSLException;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * Sıfır harici bağımlılıklı, saf Java RFC 6455 TLS WebSocket istemcisi.
 * - Tüm soket okuma/yazma/kapatma işlemleri arka plan iş parçacıklarında yürür (asla Main Thread I/O yok).
 * - URL veya query parametreleri (ör. ?key=...) hiçbir zaman loglanmaz veya hata metnine yazılmaz.
 */
final class LiteWebSocket {
    static final int OPCODE_CONT = 0x0;
    static final int OPCODE_TEXT = 0x1;
    static final int OPCODE_BINARY = 0x2;
    static final int OPCODE_CLOSE = 0x8;
    static final int OPCODE_PING = 0x9;
    static final int OPCODE_PONG = 0xA;

    private static final String WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    private static final int CONNECT_TIMEOUT_MS = 10000;
    private static final int HANDSHAKE_READ_TIMEOUT_MS = 10000;
    private static final int MAX_FRAME_BYTES = 8 * 1024 * 1024;
    private static final int MAX_MESSAGE_BYTES = 16 * 1024 * 1024;
    private static final int MAX_HEADER_LINE_BYTES = 8192;
    private static final int OUTBOUND_QUEUE_CAPACITY = 128;

    interface Listener {
        default void onStage(String stage) {}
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

    private static final class OutboundFrame {
        final int opcode;
        final byte[] payload;
        final boolean closeAfter;

        OutboundFrame(int opcode, byte[] payload, boolean closeAfter) {
            this.opcode = opcode;
            this.payload = payload;
            this.closeAfter = closeAfter;
        }
    }

    /**
     * RFC 6455 parçalı (fragmented) metin/ikili çerçevelerini birleştirir.
     * Gemini Live API (BidiGenerateContent) sunucu JSON mesajlarını BINARY (opcode 2) UTF-8
     * çerçeveleri olarak gönderdiği için hem OPCODE_TEXT (1) hem OPCODE_BINARY (2) UTF-8 çözülür.
     */
    static final class FrameAssembler {
        private int activeOpcode = -1;
        private final ByteArrayOutputStream buffer = new ByteArrayOutputStream();

        /** Tamamlanan UTF-8 metin/JSON mesajını döndürür; devam bekleniyorsa null döner. */
        String accept(Frame frame) throws IOException {
            if (frame == null) return null;
            if (frame.opcode == OPCODE_TEXT || frame.opcode == OPCODE_BINARY) {
                if (activeOpcode != -1) {
                    throw new IOException("unexpected-data-frame");
                }
                if (frame.fin) {
                    return new String(frame.payload, StandardCharsets.UTF_8);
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
                byte[] all = buffer.toByteArray();
                buffer.reset();
                activeOpcode = -1;
                return new String(all, StandardCharsets.UTF_8);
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
    private final AtomicBoolean writerRunning = new AtomicBoolean(false);
    private final ArrayBlockingQueue<OutboundFrame> outbound = new ArrayBlockingQueue<>(OUTBOUND_QUEUE_CAPACITY);
    private volatile Socket socket;
    private volatile OutputStream out;
    private volatile Thread readerThread;
    private volatile Thread writerThread;

    LiteWebSocket(URI uri, Listener listener) {
        this.uri = uri;
        this.listener = listener;
    }

    void connect() {
        readerThread = new Thread(this::runLoop, "varak-live-ws-rx");
        readerThread.start();
    }

    /** Asla çağıran thread'de (Main Thread dahil) ağ I/O yapmaz; yalnız kuyruğa ekler. */
    boolean sendText(String text) {
        if (closed.get() || text == null) return false;
        byte[] payload = text.getBytes(StandardCharsets.UTF_8);
        return enqueueFrame(OPCODE_TEXT, payload, false);
    }

    /** Asla çağıran thread'de (Main Thread dahil) ağ I/O yapmaz; arka planda kapatır. */
    void close(int code, String reason) {
        if (!closed.compareAndSet(false, true)) return;
        byte[] closePayload = encodeClosePayload(code, reason);
        if (writerRunning.get()) {
            outbound.clear();
            outbound.offer(new OutboundFrame(OPCODE_CLOSE, closePayload, true));
            Thread wt = writerThread;
            if (wt != null) wt.interrupt();
        }
        // Soketi arka planda kapatarak Main Thread'de olası StrictMode/blokajı önle.
        final Socket toClose = socket;
        socket = null;
        out = null;
        if (toClose != null) {
            Thread closer = new Thread(() -> {
                try { toClose.close(); } catch (Throwable ignored) {}
            }, "varak-live-ws-close");
            closer.start();
        }
    }

    boolean isClosed() {
        return closed.get();
    }

    private boolean enqueueFrame(int opcode, byte[] payload, boolean closeAfter) {
        OutboundFrame frame = new OutboundFrame(opcode, payload != null ? payload : new byte[0], closeAfter);
        if (outbound.offer(frame)) return true;
        // Kuyruk doluysa en eski akış çerçevesini düşür (canlı ses tıkanmasın).
        outbound.poll();
        return outbound.offer(frame);
    }

    private void startWriterThread() {
        writerRunning.set(true);
        Thread wt = new Thread(this::runWriterLoop, "varak-live-ws-tx");
        writerThread = wt;
        wt.start();
    }

    private void runWriterLoop() {
        try {
            while (writerRunning.get()) {
                OutboundFrame next;
                try {
                    next = outbound.poll(100, TimeUnit.MILLISECONDS);
                } catch (InterruptedException e) {
                    if (closed.get()) {
                        next = outbound.poll();
                        if (next == null) break;
                    } else {
                        continue;
                    }
                }
                if (next == null) {
                    if (closed.get()) break;
                    continue;
                }
                try {
                    writeFrameInternal(next.opcode, next.payload);
                } catch (Throwable t) {
                    if (!next.closeAfter && !closed.get()) {
                        failOnce(0, "tx:" + safeThrowableTag(t));
                    }
                    break;
                }
                if (next.closeAfter) {
                    closeSocketQuietly();
                    break;
                }
            }
        } catch (Throwable t) {
            if (!closed.get()) failOnce(0, "tx:" + safeThrowableTag(t));
        } finally {
            writerRunning.set(false);
        }
    }

    private void runLoop() {
        int httpStatus = 0;
        String stage = "dns";
        try {
            if (uri == null) {
                failOnce(0, "invalid_uri");
                return;
            }
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
            boolean secure = "wss".equals(scheme);
            if (!secure && !"ws".equals(scheme)) {
                failOnce(0, "invalid_scheme");
                return;
            }
            String host = uri.getHost();
            if (host == null || host.isEmpty()) {
                failOnce(0, "invalid_host");
                return;
            }
            int port = uri.getPort();
            if (port <= 0) port = secure ? 443 : 80;

            notifyStage("dns");
            InetAddress resolved = InetAddress.getByName(host);
            if (closed.get()) return;

            stage = "tcp";
            Socket s;
            if (secure) {
                SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
                SSLSocket ssl = (SSLSocket) factory.createSocket();
                ssl.connect(new InetSocketAddress(resolved, port), CONNECT_TIMEOUT_MS);
                socket = ssl;
                stage = "tls";
                notifyStage("tls");
                SSLParameters params = ssl.getSSLParameters();
                params.setEndpointIdentificationAlgorithm("HTTPS");
                try {
                    Class<?> sniCls = Class.forName("javax.net.ssl.SNIHostName");
                    Object sni = sniCls.getConstructor(String.class).newInstance(host);
                    params.getClass().getMethod("setServerNames", java.util.List.class)
                        .invoke(params, java.util.Collections.singletonList(sni));
                } catch (Throwable ignored) {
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
                s.connect(new InetSocketAddress(resolved, port), CONNECT_TIMEOUT_MS);
                socket = s;
                s.setSoTimeout(HANDSHAKE_READ_TIMEOUT_MS);
            }
            if (closed.get()) {
                closeSocketQuietly();
                return;
            }
            try { s.setTcpNoDelay(true); } catch (Throwable ignored) {}

            stage = "ws";
            notifyStage("ws");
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
                failOnce(0, "ws_eof");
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
                failOnce(httpStatus, "http_" + httpStatus);
                return;
            }
            String expectedAccept = computeAcceptKey(secKey);
            if (acceptHeader == null || !expectedAccept.equals(acceptHeader)
                    || !hasHeaderToken(upgradeHeader, "websocket")) {
                failOnce(0, "ws_handshake");
                return;
            }

            s.setSoTimeout(0);
            if (closed.get()) {
                closeSocketQuietly();
                return;
            }
            stage = "setup";
            notifyStage("setup");
            startWriterThread();
            try {
                listener.onOpen();
            } catch (Throwable t) {
                failOnce(0, "open_" + safeThrowableTag(t));
                return;
            }

            stage = "rx";
            FrameAssembler assembler = new FrameAssembler();
            while (!closed.get()) {
                Frame frame = decodeServerFrame(in);
                if (frame == null) break;
                if (frame.opcode == OPCODE_PING) {
                    enqueueFrame(OPCODE_PONG, frame.payload, false);
                } else if (frame.opcode == OPCODE_PONG) {
                    // Yoksay.
                } else if (frame.opcode == OPCODE_CLOSE) {
                    CloseInfo info = parseClosePayload(frame.payload);
                    if (closed.compareAndSet(false, true)) {
                        try {
                            writeFrameInternal(OPCODE_CLOSE, encodeClosePayload(info.code, ""));
                        } catch (Throwable ignored) {}
                        stopWriterAndSocket();
                        try { listener.onClosed(info.code, info.reason); } catch (Throwable ignored) {}
                    }
                    return;
                } else {
                    String message = assembler.accept(frame);
                    if (message != null && !message.isEmpty() && !closed.get()) {
                        try {
                            listener.onMessage(message);
                        } catch (Throwable ignored) {}
                    }
                }
            }
            if (closed.compareAndSet(false, true)) {
                stopWriterAndSocket();
                try { listener.onClosed(1006, "eof"); } catch (Throwable ignored) {}
            }
        } catch (Throwable t) {
            if (!closed.get()) {
                failOnce(httpStatus, classifyTransportFailure(stage, t));
            }
        } finally {
            stopWriterAndSocket();
        }
    }

    private void notifyStage(String stage) {
        if (closed.get()) return;
        try { listener.onStage(stage); } catch (Throwable ignored) {}
    }

    private void failOnce(int httpStatus, String safeReason) {
        if (closed.compareAndSet(false, true)) {
            stopWriterAndSocket();
            try { listener.onFailure(httpStatus, safeReason); } catch (Throwable ignored) {}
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

    private void stopWriterAndSocket() {
        writerRunning.set(false);
        Thread wt = writerThread;
        if (wt != null && wt != Thread.currentThread()) {
            wt.interrupt();
        }
        closeSocketQuietly();
    }

    private void closeSocketQuietly() {
        Socket s = socket;
        socket = null;
        out = null;
        if (s != null) {
            try { s.close(); } catch (Throwable ignored) {}
        }
    }

    /* ---------- Saf, test edilebilir RFC 6455 yardımcıları ---------- */

    /** HTTP Upgrade gibi virgülle ayrılabilen başlıklarda büyük/küçük harf duyarsız token arar. */
    static boolean hasHeaderToken(String headerValue, String expectedToken) {
        if (headerValue == null || expectedToken == null || expectedToken.isEmpty()) return false;
        String[] parts = headerValue.split(",");
        for (String p : parts) {
            if (expectedToken.equalsIgnoreCase(p.trim())) return true;
        }
        return false;
    }

    /** Taşıma hatalarını kısa, güvenli (anahtar/URL sızdırmayan) aşama kodlarına çevirir. */
    static String classifyTransportFailure(String stage, Throwable t) {
        String s = (stage == null || stage.isEmpty()) ? "rx" : stage.toLowerCase(Locale.ROOT);
        if (t instanceof UnknownHostException) return "dns";
        if (t instanceof SocketTimeoutException) {
            if ("dns".equals(s)) return "dns_timeout";
            if ("tls".equals(s)) return "tls_timeout";
            if ("ws".equals(s)) return "ws_timeout";
            if ("setup".equals(s)) return "setup_timeout";
            return "tcp_timeout";
        }
        if (t instanceof SSLException) return "tls";
        if (t instanceof ConnectException) return "tcp";
        if ("dns".equals(s)) return "dns";
        if ("tls".equals(s)) return "tls";
        if ("ws".equals(s)) return "ws_handshake";
        return s + ":" + safeThrowableTag(t);
    }

    /** Exception mesajını (URL/anahtar sızıntısı riski nedeniyle) ASLA dahil etmeyen kısa ASCII tanı. */
    static String safeThrowableTag(Throwable t) {
        if (t == null) return "err";
        String cls = t.getClass().getSimpleName();
        if (cls == null || cls.isEmpty()) cls = "Throwable";
        StackTraceElement[] stack = t.getStackTrace();
        String where = "";
        if (stack != null) {
            for (StackTraceElement el : stack) {
                if (el != null && el.getClassName() != null && el.getClassName().startsWith("io.github.lyldz.varak.")) {
                    String file = el.getFileName();
                    if (file != null && file.endsWith(".java")) file = file.substring(0, file.length() - 5);
                    where = "@" + (file != null ? file : "Varak") + ":" + el.getLineNumber();
                    break;
                }
            }
        }
        String raw = (cls + where).replaceAll("[^A-Za-z0-9_.:@-]", "");
        return raw.length() > 56 ? raw.substring(0, 56) : raw;
    }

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
