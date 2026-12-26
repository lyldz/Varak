/* Kararlılık korumaları:
   1. foliate-js/paginator.js yükleme öncesi ResizeObserver yarış hatalarını dar kapsamla süzer.
   2. PWA kapanırken/gizlenirken okuma konumunu Service Worker'a devretmek için yükü doğrular. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakSwGuard = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const MESSAGE_TYPE = 'VARAK_SAVE_POSITION';
  const MAX_BOOK_ID_LEN = 128;
  const MAX_CFI_LEN = 2048;
  const MAX_PAGES = 1000000;
  const MAX_SYNC_URL_LEN = 512;
  const MAX_AUTH_USER_LEN = 256;
  const MAX_SYNC_BODY_LEN = 4096;

  const HARMLESS_FOLIATE_MESSAGES = new Set([
    "Cannot destructure property 'style' of 'el' as it is null",
    "Cannot read properties of null (reading 'documentElement')",
  ]);

  const FOLIATE_PAGINATOR_RE = /(?:^|[\/\\])(?:lib[\/\\])?foliate(?:-js)?[\/\\]paginator\.js(?:[?#:)\s]|$)/i;
  const MD5_HEX_RE = /^[0-9a-f]{32}$/i;
  const ALLOWED_SYNC_PATHS = ['/syncs/progress', '/api/v1/progress'];

  function normalizeErrorMessage(raw) {
    if (typeof raw !== 'string') return '';
    return raw
      .trim()
      .replace(/^(?:Uncaught\s+)?TypeError:\s*/, '')
      .replace(/\.$/, '')
      .trim();
  }

  function firstStackFrame(stack) {
    if (typeof stack !== 'string' || !stack) return '';
    const lines = stack.split(/\r?\n/);
    for (const line of lines) {
      const t = line.trim();
      if (!t) continue;
      if (t.startsWith('at ') || t.includes('@') || /\.m?js\b/i.test(t)) return t;
    }
    return '';
  }

  function isHarmlessFoliateRace(input) {
    if (!input || typeof input !== 'object') return false;

    const isRejection = 'reason' in input && input.reason !== undefined;
    const errObj = isRejection ? input.reason : input.error;
    const rawMsg = (errObj && typeof errObj === 'object' && typeof errObj.message === 'string')
      ? errObj.message
      : (typeof errObj === 'string' ? errObj : (typeof input.message === 'string' ? input.message : ''));

    const normalized = normalizeErrorMessage(rawMsg);
    if (!HARMLESS_FOLIATE_MESSAGES.has(normalized)) return false;

    const filename = typeof input.filename === 'string' ? input.filename.trim() : '';
    if (filename) return FOLIATE_PAGINATOR_RE.test(filename);

    const stack = (errObj && typeof errObj === 'object' && typeof errObj.stack === 'string')
      ? errObj.stack
      : (typeof input.stack === 'string' ? input.stack : '');
    const frame = firstStackFrame(stack);
    return !!frame && FOLIATE_PAGINATOR_RE.test(frame);
  }

  function sanitizePosition(raw, now) {
    if (!raw || typeof raw !== 'object') return null;

    const bookId = typeof raw.bookId === 'string' ? raw.bookId.trim() : '';
    if (!bookId || bookId.length > MAX_BOOK_ID_LEN) return null;

    let cfi = '';
    if (raw.cfi != null) {
      if (typeof raw.cfi !== 'string' || raw.cfi.length > MAX_CFI_LEN) return null;
      cfi = raw.cfi;
    }

    if (typeof raw.pct !== 'number' || !Number.isFinite(raw.pct)) return null;
    const pct = Math.min(1, Math.max(0, raw.pct));

    const fallbackNow = typeof now === 'number' && Number.isFinite(now) && now > 0 ? Math.trunc(now) : Date.now();
    const last = (typeof raw.last === 'number' && Number.isFinite(raw.last) && raw.last > 0)
      ? Math.trunc(raw.last)
      : fallbackNow;
    if (!Number.isFinite(last) || last <= 0) return null;

    let pages = 0;
    if (typeof raw.pages === 'number' && Number.isFinite(raw.pages) && raw.pages > 0) {
      pages = Math.min(MAX_PAGES, Math.trunc(raw.pages));
    }

    const posAt = typeof raw.posAt === 'number' && Number.isFinite(raw.posAt) && raw.posAt > 0 ? Math.trunc(raw.posAt) : 0;
    return { bookId, cfi, pct, last, pages, ...(posAt ? { posAt } : {}) };
  }

  function sanitizeKosync(raw) {
    if (!raw || typeof raw !== 'object') return null;

    const urlStr = typeof raw.url === 'string' ? raw.url.trim() : '';
    if (!urlStr || urlStr.length > MAX_SYNC_URL_LEN) return null;

    let parsed;
    try { parsed = new URL(urlStr); } catch { return null; }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    if (!ALLOWED_SYNC_PATHS.some(p => parsed.pathname.endsWith(p))) return null;

    const authUser = typeof raw.authUser === 'string' ? raw.authUser.trim() : '';
    if (!authUser || authUser.length > MAX_AUTH_USER_LEN || /[\r\n]/.test(authUser)) return null;

    const authKey = typeof raw.authKey === 'string' ? raw.authKey.trim() : '';
    if (!MD5_HEX_RE.test(authKey)) return null;

    const body = typeof raw.body === 'string' ? raw.body : '';
    if (!body || body.length > MAX_SYNC_BODY_LEN) return null;

    let decoded;
    try { decoded = JSON.parse(body); } catch { return null; }
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return null;
    if (typeof decoded.document !== 'string' || !decoded.document.trim()) return null;
    if (typeof decoded.percentage !== 'number' || !Number.isFinite(decoded.percentage)) return null;

    return { url: parsed.href, authUser, authKey, body };
  }

  function validatePositionMessage(msg, now) {
    if (!msg || typeof msg !== 'object' || msg.type !== MESSAGE_TYPE) return null;
    const position = sanitizePosition(msg.position, now);
    if (!position) return null;
    const kosync = msg.kosync != null ? sanitizeKosync(msg.kosync) : null;
    return { type: MESSAGE_TYPE, position, kosync };
  }

  function buildPositionMessage(cur, kosync, now) {
    if (!cur || typeof cur !== 'object') return null;
    const fallbackNow = typeof now === 'number' && Number.isFinite(now) && now > 0 ? Math.trunc(now) : Date.now();
    return validatePositionMessage({
      type: MESSAGE_TYPE,
      position: {
        bookId: cur.id,
        cfi: typeof cur.cfi === 'string' ? cur.cfi : '',
        pct: typeof cur.pct === 'number' ? cur.pct : 0,
        last: typeof cur.last === 'number' && cur.last > 0 ? cur.last : fallbackNow,
        pages: typeof cur.pages === 'number' && cur.pages > 0 ? cur.pages : 0,
        posAt: cur.posAt,
      },
      kosync: kosync || null,
    }, fallbackNow);
  }

  function handoverPosition(controller, cur, kosync, now) {
    if (!controller || typeof controller.postMessage !== 'function') {
      return { posted: false, syncHandedOff: false };
    }
    const msg = buildPositionMessage(cur, kosync, now);
    if (!msg) return { posted: false, syncHandedOff: false };
    try {
      controller.postMessage(msg);
      return { posted: true, syncHandedOff: !!msg.kosync };
    } catch {
      return { posted: false, syncHandedOff: false };
    }
  }

  function shouldApplyPosition(existing, incoming) {
    if (!existing || !incoming || existing.id !== incoming.bookId) return false;
    const prevLast = typeof existing.last === 'number' && Number.isFinite(existing.last) ? existing.last : 0;
    return incoming.last >= prevLast;
  }

  function mergePositionRecord(existing, incoming) {
    const next = {
      ...existing,
      cfi: incoming.cfi,
      pct: incoming.pct,
      last: incoming.last,
    };
    if (incoming.pages > 0) next.pages = incoming.pages;
    if (incoming.posAt > 0) next.posAt = incoming.posAt;
    return next;
  }

  return {
    MESSAGE_TYPE,
    MAX_BOOK_ID_LEN,
    MAX_CFI_LEN,
    MAX_PAGES,
    MAX_SYNC_URL_LEN,
    MAX_AUTH_USER_LEN,
    MAX_SYNC_BODY_LEN,
    HARMLESS_FOLIATE_MESSAGES: [...HARMLESS_FOLIATE_MESSAGES],
    isHarmlessFoliateRace,
    sanitizePosition,
    sanitizeKosync,
    validatePositionMessage,
    buildPositionMessage,
    handoverPosition,
    shouldApplyPosition,
    mergePositionRecord,
  };
});
