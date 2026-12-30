/* Eşitleme güvenliği (saf mantık, testli):
   konum kararı, "tümünü senkronla" akışı, not/yer imi/oturum için kalıcı kuyruk,
   sunucu notlarını sayfa sayfa alıp birleştirme ve CFI'siz alıntıyı metinden bulma. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakSync = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const SAME = 0.005; // iki konumun "aynı yer" sayıldığı fark
  const MOVE = 0.0005; // yerel konumun gerçekten değiştiği fark (yeniden dizilim sayılmaz)
  const QUEUE_KEY = 'varak.syncQueue';
  const PAGE_LIMIT = 100; // CrossPoint Sync üst sınırı
  const MAX_PAGES = 200;

  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const isCfi = s => typeof s === 'string' && s.startsWith('epubcfi(');
  const isSample = b => Boolean(b && typeof b === 'object' && (b.isSample === true || b.sample === true));
  // Yalnız açılıp okunmamış kitabın başlangıç CFI'si "konum" sayılmaz.
  const hasPos = b => !!(b && (b.posAt || num(b.pct) > SAME));

  /* ---------- Konum ---------- */
  // Konum değişim zamanı "son açılış"tan (last) ayrı tutulur.
  function stampPosition(book, view, now) {
    if (book && view && Math.abs(num(view.pct) - num(book.pct)) > MOVE) book.posAt = now;
  }
  // Sunucuyla en son anlaşılan konum: yerelin o günden beri değişip değişmediği buradan anlaşılır.
  const setBase = (book, account, pct = book.pct, at = book.posAt) => { book.syncBase = { a: account, pct: num(pct), t: num(at) }; };

  // 'same' | 'none' | 'push' | 'pull' | 'ask'
  function decide(book, remote, { account, deviceId }) {
    if (isSample(book)) return 'none';
    const base = book.syncBase && book.syncBase.a === account ? book.syncBase : null;
    const local = num(book.pct);
    const changed = base ? num(book.posAt) !== num(base.t) : hasPos(book);
    if (!remote || typeof remote.percentage !== 'number') return hasPos(book) && changed ? 'push' : 'none';
    if (!Number.isFinite(remote.percentage) || remote.percentage < 0 || remote.percentage > 1) return 'none';
    if (Math.abs(remote.percentage - local) <= SAME) return 'same';
    if (!hasPos(book)) return 'pull';
    if (remote.device_id === deviceId) return 'push'; // sunucudaki, bu cihazın eski yüklemesi
    // Yerel değişmemiş: yalnız sunucudaki gerçekten daha yeniyse kendiliğinden alınır
    const older = !!(book.posAt && remote.timestamp && book.posAt > remote.timestamp * 1000);
    // CFI'siz uzak konum (KOReader/CrossPoint) burada çakışma değildir: yerel zaten sunucuya işlenmişti
    if (base && !changed) return older ? 'ask' : 'pull';
    if (base && Math.abs(remote.percentage - num(base.pct)) <= SAME) return 'push';
    if (older) return 'push';
    return 'ask';
  }

  function applyRemote(book, remote, account, now) {
    if (!book || !remote) return false;
    const pct = remote.percentage;
    if (typeof pct !== 'number' || !Number.isFinite(pct) || pct < 0 || pct > 1) return false;
    const at = remote.timestamp ? remote.timestamp * 1000 : now;
    book.pct = pct;
    if (book.cfi && !isCfi(remote.progress)) book.cfiPrev = book.cfi; // yerini yüzde alan CFI kayıtta durur
    book.cfi = isCfi(remote.progress) ? remote.progress : '';
    book.posAt = at;
    book.last = Math.max(num(book.last), at);
    setBase(book, account);
    return true;
  }

  // getRemote(b) -> {ok,status,data}; push(b) -> {ok,status}; save(b, eskiPosAt) -> bool; ask(b, remote) -> true: uzaktakini al
  async function syncAll({ books, account, deviceId, getRemote, push, save, ask, now = Date.now }) {
    const res = { pulled: 0, approx: 0, pushed: 0, same: 0, kept: 0, errors: 0, reason: '' };
    const fail = (reason, n = 1) => { res.errors += n; res.reason = reason; };
    const remaining = from => {
      let n = 0;
      for (let j = from; j < books.length; j++) if (!isSample(books[j])) n++;
      return n;
    };
    for (let i = 0; i < books.length; i++) {
      if (isSample(books[i])) continue;
      const b = { ...books[i] }, seen = b.posAt;
      try {
        const r = await getRemote(b);
        if (r.status === 401) { fail('auth', remaining(i)); break; }
        if (!r.ok && r.status !== 404) { fail(r.status); continue; }
        const remote = r.ok ? r.data : null;
        let action = decide(b, remote, { account, deviceId });
        if (action === 'ask') action = (await ask(b, remote)) ? 'pull' : 'keep';
        if (action === 'keep') res.kept++;
        else if (action === 'pull') {
          applyRemote(b, remote, account, now());
          if (await save(b, seen)) { res.pulled++; if (!b.cfi) res.approx++; }
        } else if (action === 'push') {
          const p = await push(b);
          if (p.status === 401) { fail('auth', remaining(i)); break; }
          if (!p.ok) { fail(p.status); continue; }
          setBase(b, account);
          await save(b, seen);
          res.pushed++;
        } else if (action === 'same') {
          setBase(b, account);
          await save(b, seen);
          res.same++;
        }
      } catch {
        fail('net', remaining(i)); // ulaşılamayan sunucuda kalanları tek tek bekletme
        break;
      }
    }
    return res;
  }

  // waiting: kuyrukta gönderilemeden bekleyen not/yer imi/oturum sayısı
  function syncMessage(res, waiting = 0) {
    const done = [];
    if (res.pulled) done.push(`${res.pulled} konum alındı` + (res.approx ? ` (${res.approx} tanesi yüzde olarak)` : ''));
    if (res.pushed) done.push(`${res.pushed} konum gönderildi`);
    const kept = res.kept ? [`${res.kept} kitapta konum farklı, değiştirilmedi`] : [];
    if (waiting) kept.push(`${waiting} not/oturum gönderilemedi, kuyrukta`);
    if (res.errors) {
      const why = res.reason === 'auth' ? 'kullanıcı adı/parola reddedildi' : res.reason === 'net' ? 'sunucuya ulaşılamadı' : `sunucu hatası ${res.reason}`;
      return [`${res.errors} kitap eşitlenemedi (${why})`, ...done, ...kept].join(' · ');
    }
    if (kept.length) return [...done, ...kept].join(' · ');
    return done.length ? done.join(' · ') + ' ✓' : 'Tüm kitaplar güncel ✓';
  }

  /* ---------- Kalıcı gönderim kuyruğu ---------- */
  // Kayıtta yalnız sunucu+kullanıcı etiketi ve gönderilecek veri durur; parola girmez.
  function createQueue({ storage, send, account, key = QUEUE_KEY }) {
    let busy = null, seq = 0;
    const read = () => { try { const l = JSON.parse(storage.getItem(key) || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } };
    const write = list => { try { if (list.length) storage.setItem(key, JSON.stringify(list)); else storage.removeItem(key); return true; } catch { return false; } };
    const mine = () => { const a = account(); return read().filter(e => e.a === a); };

    function put(kind, doc, id, payload, opts) {
      if ((opts && opts.isSample) || isSample(payload)) return false;
      const a = account();
      const rest = read().filter(e => !(e.a === a && e.kind === kind && e.doc === doc && e.id === id));
      rest.push({ a, kind, doc, id, payload, v: `${Date.now().toString(36)}-${++seq}-${Math.random().toString(36).slice(2, 8)}` });
      return write(rest);
    }

    function remove(kind, doc, id) {
      const a = account();
      const list = read();
      const rest = list.filter(e => !(e.a === a && e.kind === kind && e.doc === doc && e.id === id));
      if (rest.length === list.length) return false;
      return write(rest);
    }

    // Aynı kimlikle yeniden gönderim sunucuda zararsızdır; yanıt gelmeden kayıt silinmez.
    function flush(keepalive) {
      if (busy) return busy;
      let done = false;
      const run = (async () => {
        const tried = new Set();
        try {
          for (;;) {
            const e = mine().find(x => !tried.has(x.v));
            if (!e) break;
            tried.add(e.v);
            let r;
            try { r = await send(e, keepalive); } catch { break; }
            // 404/405/501: sunucuda bu uç yok (düz KOReader); kayıt cihazda zaten duruyor, kuyrukta birikmesin
            if (r.ok || [404, 405, 501].includes(r.status)) write(read().filter(x => x.v !== e.v));
            else if (r.status === 401) break;
          }
        } finally {
          done = true;
          busy = null;
        }
      })();
      if (!done) busy = run;
      return run;
    }

    const isDelete = e => !!(e.payload && e.payload.deleted);
    function pending(kind, doc) {
      const list = mine().filter(e => e.kind === kind && e.doc === doc);
      return { deleted: new Set(list.filter(isDelete).map(e => e.id)), upsert: new Set(list.filter(e => !isDelete(e)).map(e => e.id)) };
    }

    return {
      put, remove, flush, pending,
      size: () => mine().length,
      bookCount: () => new Set(mine().map(e => (e && typeof e.doc === 'string' ? e.doc : '')).filter(Boolean)).size,
      deletedIds: () => new Set(mine().filter(isDelete).map(e => e.id)),
    };
  }

  /* ---------- Sunucu notları ---------- */
  // get(query) -> {ok,status,data:{items,more,until}}; `since` ile sayfa sayfa hepsini alır.
  async function fetchAllItems(get) {
    const byId = new Map();
    let since = 0;
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await get(`since=${since}&limit=${PAGE_LIMIT}`);
      if (r.status === 404) break; // sunucuda bu uç yok
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = r.data || {};
      const before = byId.size;
      for (const it of Array.isArray(data.items) ? data.items : []) if (it && it.id) byId.set(it.id, it);
      const until = num(data.until);
      if (!data.more || byId.size === before || until <= since) break;
      since = until - 1 > since ? until - 1 : until; // aynı saniyeye düşen kayıtlar sayfa sınırında kaybolmasın
    }
    return [...byId.values()];
  }

  /* Vurgunun sunucudaki kimliği. crosspoint-sync 1–64 karakterlik her kimliği kabul eder; CrossPoint de
     vurguda sunucudan gelen kimliği saklayıp silmede onu kullanır. */
  const serverId = s => s.remoteId || s.id;
  const NOTE_BYTES = 4096; // sunucu sınırı: aşan metin reddedilir, aşan not silinmiş sayılır
  const bytes = s => new TextEncoder().encode(s).length;
  function clipText(s) {
    s = String(s || '');
    if (bytes(s) <= NOTE_BYTES) return s;
    let out = '', n = 0;
    for (const ch of s) { n += bytes(ch); if (n > NOTE_BYTES) break; out += ch; }
    return out;
  }
  // Sunucunun tuttuğu yerleşim alanları; gönderimde geri yollanmazsa sunucu sıfırlar, cihaz vurgunun yerini kaybeder.
  const LAYOUT = ['start_page', 'end_page', 'pages', 'start_word', 'end_word', 'words', 'para', 'chapter', 'layout_signature', 'start_offset', 'end_offset', 'source_order'];
  const layoutOf = it => Object.fromEntries(LAYOUT.filter(k => it[k] !== undefined && it[k] !== null).map(k => [k, it[k]]));

  function clipPayload(item, deleted = false, now = Date.now()) {
    if (deleted) return { id: serverId(item), deleted: 1 };
    return {
      ...(item.srv || {}),
      id: serverId(item), spine: item.spine || 0, text: clipText(item.text), note: clipText(item.note) || null,
      color: item.color || '#e0b84a', created_at: Math.floor((item.date || now) / 1000),
    };
  }

  /* ---------- Yer işareti yükü (CrossPoint Sync /bookmarks sözleşmesi) ---------- */
  // Sunucu xpath'i en fazla 512, summary'i 256 karakter kabul eder; name/vo gönderilmezse
  // sunucudaki etiket ve görünür metin ofseti korunur (BookOrbit başlığı silinmez).
  const MARK_XPATH_MAX = 512;
  const MARK_SUMMARY_MAX = 256;
  function bookmarkPayload(item, deleted = false) {
    if (deleted) return { id: item.id, deleted: 1 };
    const spine = Number.isInteger(item.spine) && item.spine >= 0 && item.spine <= 65535 ? item.spine : 0;
    return {
      id: item.id,
      xpath: String(item.cfi || ''),
      percentage: num(item.pct),
      summary: String(item.text || '').slice(0, MARK_SUMMARY_MAX),
      si: spine,
    };
  }

  /* CrossPoint Sync / CrossPoint cihazı yer işareti kimliği: xpath'in SHA-256'sının ilk 16 hex'i. */
  const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  function sha256Hex(input) {
    const text = String(input ?? '');
    const enc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
    const bytes = enc ? enc.encode(text) : Buffer.from(text, 'utf8');
    const len = bytes.length;
    const total = ((len + 9 + 63) >> 6) << 6;
    const buf = new Uint8Array(total);
    buf.set(bytes);
    buf[len] = 0x80;
    const view = new DataView(buf.buffer);
    const bits = len * 8;
    view.setUint32(total - 8, Math.floor(bits / 0x100000000));
    view.setUint32(total - 4, bits >>> 0);
    const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const w = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7];
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (k + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        k = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
      h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + k) >>> 0;
    }
    return [...h].map(x => x.toString(16).padStart(8, '0')).join('');
  }
  const bookmarkId = xpath => sha256Hex(xpath).slice(0, 16);

  /* ---------- Puan (rating) eşitleme ---------- */
  // crosspoint-sync PUT /api/v1/documents/{document}/rating: 0.5–5 (en çok 2 ondalık) ya da null.
  const RATING_MIN = 0.5;
  const RATING_MAX = 5;
  const RATING_CACHE_MS = 30000;
  function normalizeRating(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
    if (v < RATING_MIN || v > RATING_MAX) return undefined;
    // 4.02 * 100 gibi kayan nokta gürültüsünü tolere et
    if (Math.abs(Math.round(v * 100) - v * 100) > 1e-7) return undefined;
    return Math.round(v * 100) / 100;
  }
  function stampRating(book, value, now) {
    if (!book || typeof book !== 'object') return false;
    const v = normalizeRating(value);
    if (v === undefined) return false;
    const prev = normalizeRating(book.rating);
    if ((prev === undefined ? null : prev) === v) return false;
    book.rating = v;
    book.ratingAt = num(now) || Date.now();
    return true;
  }
  function setRatingBase(book, account, value = book.rating, at = book.ratingAt) {
    if (!book) return;
    const v = normalizeRating(value);
    book.ratingBase = { a: account, v: v === undefined ? null : v, t: num(at) };
  }
  // 'same' | 'none' | 'push' | 'pull' | 'ask'. remote: undefined = sunucu bilgi vermedi,
  // null = sunucuda puan yok (silinmiş), sayı = puan.
  function decideRating(book, remote, { account } = {}) {
    if (isSample(book)) return 'none';
    const local = normalizeRating(book && book.rating);
    if (local === undefined) return 'none';
    const base = book && book.ratingBase && book.ratingBase.a === account ? book.ratingBase : null;
    const baseVal = base ? (normalizeRating(base.v) === undefined ? null : normalizeRating(base.v)) : undefined;
    const localChanged = base ? local !== baseVal : local !== null;
    if (remote === undefined) return localChanged && local !== null ? 'push' : 'none';
    const r = normalizeRating(remote);
    if (r === undefined) return 'none';
    if (local === r) return 'same';
    const remoteChanged = base ? r !== baseVal : r !== null;
    if (localChanged && remoteChanged) return 'ask';
    if (localChanged) return 'push';
    if (remoteChanged) return 'pull';
    return 'same';
  }
  function applyRatingRemote(book, remote, account, now) {
    if (!book) return false;
    const r = normalizeRating(remote);
    if (r === undefined) return false;
    book.rating = r;
    book.ratingAt = num(now) || Date.now();
    setRatingBase(book, account, r, book.ratingAt);
    return true;
  }
  function ratingPayload(value) {
    const v = normalizeRating(value);
    return v === undefined ? null : { rating: v };
  }
  // GET /api/v1/progress yanıtındaki user_rating alanlarını belge -> puan eşler.
  // Alanı hiç taşımayan kayıtlar (eski sunucu) "bilinmiyor" sayılır, null ise "puansız"dır.
  function ratingMapFromProgress(items) {
    const map = new Map();
    for (const it of Array.isArray(items) ? items : []) {
      if (!it || typeof it !== 'object' || typeof it.document !== 'string' || !it.document) continue;
      if (!Object.prototype.hasOwnProperty.call(it, 'user_rating')) continue;
      const v = normalizeRating(it.user_rating);
      if (v === undefined) continue;
      map.set(it.document, v);
    }
    return map;
  }
  // GET /api/v1/progress?include_history=1&limit=500; next cursor'ıyla tüm sayfaları alır.
  async function fetchAllProgress(get, { limit = 500, maxPages = 100 } = {}) {
    const byDoc = new Map();
    let cursor = null;
    for (let page = 0; page < maxPages; page++) {
      const q = `include_history=1&limit=${limit}` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');
      const r = await get(q);
      if (!r || !r.ok) {
        if (r && [404, 405, 501].includes(r.status)) return { ok: false, unsupported: true, status: r.status, items: [] };
        return { ok: false, unsupported: false, status: (r && r.status) || 0, items: [] };
      }
      const data = r.data || {};
      if (!Array.isArray(data.items)) return { ok: false, unsupported: false, status: 0, items: [] };
      for (const it of data.items) if (it && typeof it.document === 'string' && it.document) byDoc.set(it.document, it);
      const next = typeof data.next === 'string' && data.next ? data.next : null;
      if (!next || next === cursor) break;
      cursor = next;
    }
    return { ok: true, unsupported: false, status: 200, items: [...byDoc.values()] };
  }
  // Toplu puan eşitleme: konumdaki syncAll ile aynı karar/ask/save akışı.
  async function syncRatings({ books, account, remoteOf, push, save, ask, now = Date.now }) {
    const res = { pulled: 0, pushed: 0, same: 0, kept: 0, errors: 0, unsupported: false, reason: '' };
    const remaining = from => {
      let n = 0;
      for (let j = from; j < books.length; j++) if (!isSample(books[j])) n++;
      return n;
    };
    for (let i = 0; i < books.length; i++) {
      const orig = books[i];
      if (isSample(orig)) continue;
      const b = { ...orig };
      try {
        const remote = remoteOf ? await remoteOf(orig) : undefined;
        let action = decideRating(b, remote, { account });
        if (action === 'ask') action = (await ask(b, remote)) ? 'pull' : 'keep';
        if (action === 'keep' || action === 'none') res.kept++;
        else if (action === 'pull') {
          if (!applyRatingRemote(b, remote, account, now())) { res.errors++; res.reason = 'invalid'; continue; }
          if (await save(b)) res.pulled++; else res.errors++;
        } else if (action === 'push') {
          const p = await push(b);
          if (p && p.unsupported) { res.unsupported = true; res.reason = 'unsupported'; break; }
          if (p && p.status === 401) { res.errors += remaining(i); res.reason = 'auth'; break; }
          if (!p || !p.ok) { res.errors++; res.reason = String((p && p.status) || 'net'); continue; }
          setRatingBase(b, account, b.rating, b.ratingAt);
          await save(b);
          res.pushed++;
        } else if (action === 'same') {
          setRatingBase(b, account, b.rating, b.ratingAt);
          await save(b);
          res.same++;
        }
      } catch {
        res.errors += remaining(i);
        res.reason = 'net';
        break;
      }
    }
    return res;
  }

  // Bekleyen (henüz gönderilmemiş) silme geri gelmez, bekleyen değişiklik ezilmez.
  function mergeRemote({ bookId, local, clips, marks, pendingClips, pendingMarks, now }) {
    const byId = new Map(local.map(s => [s.id, s]));
    const byServer = new Map(local.filter(s => s.type !== 'ask' && s.type !== 'mark').map(s => [serverId(s), s]));
    const onServer = new Set((clips || []).map(c => c.id));
    // Metinle eşleme yalnız sunucuda kendi karşılığı olmayan kayda yapılır ve kimlik bağlanır
    const byText = new Map(local.filter(s => s.type !== 'ask' && s.type !== 'mark' && s.text && !s.remoteId && !onServer.has(s.id) && !pendingClips.upsert.has(s.id))
      .map(s => [clipText(s.text), s]));
    const deleting = new Set();
    for (const it of clips || []) {
      if (!it || !it.deleted || pendingClips.deleted.has(it.id)) continue;
      const ex = byServer.get(it.id);
      if (ex && !pendingClips.upsert.has(it.id)) deleting.add(ex.id);
    }
    for (const it of marks || []) {
      if (!it || !it.deleted || pendingMarks.deleted.has(it.id)) continue;
      if (byId.has(it.id) && !pendingMarks.upsert.has(it.id)) deleting.add(it.id);
    }
    const put = [], del = [];
    let marksChanged = false;
    const secs = v => v || Math.floor(now / 1000);
    for (const it of clips || []) {
      if (pendingClips.deleted.has(it.id)) continue;
      let ex = byServer.get(it.id);
      if (it.deleted) {
        if (ex && !pendingClips.upsert.has(it.id)) del.push(ex.id);
        continue;
      }
      if (!ex && it.text) { ex = byText.get(it.text); byText.delete(it.text); }
      const srv = layoutOf(it);
      if (ex) {
        const next = { ...ex };
        let changed = false;
        if (ex.id !== it.id && ex.remoteId !== it.id) { next.remoteId = it.id; changed = true; }
        if (!pendingClips.upsert.has(it.id)) {
          if (Object.keys(srv).length && JSON.stringify(ex.srv) !== JSON.stringify(srv)) { next.srv = srv; changed = true; }
          const note = it.note || '', mine = ex.note || '';
          // Sunucuya kısaltılarak gitmiş uzun yerel not geri gelince ezilmez
          if (note !== mine && !(bytes(mine) > NOTE_BYTES && mine.startsWith(note))) { next.note = note; next.mod = secs(it.updated_at) * 1000; changed = true; }
        }
        if (changed) put.push(next);
      } else if (it.text && (!byId.has(it.id) || deleting.has(it.id))) {
        put.push({ id: it.id, type: 'hl', bookId, cfi: '', text: it.text, note: it.note || '', color: it.color || '#e0b84a', spine: it.spine || it.spine_index || 0, date: secs(it.created_at || it.updated_at) * 1000, ...(Object.keys(srv).length ? { srv } : {}) });
      }
    }
    for (const it of marks || []) {
      if (pendingMarks.deleted.has(it.id)) continue;
      if (it.deleted) {
        if (byId.has(it.id) && !pendingMarks.upsert.has(it.id)) { del.push(it.id); marksChanged = true; }
        continue;
      }
      const ex = byId.get(it.id);
      if (!ex) {
        put.push({ id: it.id, type: 'mark', bookId, cfi: it.xpath || '', text: it.name || it.summary || 'Yer işareti', pct: it.percentage || 0, spine: it.si || 0, date: secs(it.updated_at) * 1000 });
        marksChanged = true;
      } else if (!pendingMarks.upsert.has(it.id) && typeof it.name === 'string' && it.name && it.name !== ex.text) {
        // BookOrbit'te değişen başlık CrossPoint'te `name` alanına düşer; Varak'ta da görünsün.
        put.push({ ...ex, text: it.name });
        marksChanged = true;
      }
    }
    return { put, del, marksChanged };
  }

  /* ---------- CFI'siz alıntıyı metinde bulma ---------- */
  const normQuote = s => String(s || '').replace(/\u00AD/g, '').replace(/\s+/g, ' ').trim();

  // segments: [{text, block}] (bölümün metin düğümleri). Bütün kitapta TEK eşleşen alıntının yeri döner.
  function createLocator(quotes) {
    const wanted = quotes.map(normQuote);
    const count = wanted.map(() => 0), hits = wanted.map(() => null);
    return {
      add(section, segments) {
        let text = '';
        const segAt = [], offAt = [];
        let block;
        segments.forEach((s, seg) => {
          const raw = s.text || '';
          if (text && s.block !== block && !text.endsWith(' ')) { text += ' '; segAt.push(seg); offAt.push(0); }
          block = s.block;
          for (let off = 0; off < raw.length; off++) {
            let ch = raw[off];
            if (ch === '\u00AD') continue;
            if (/\s/.test(ch)) { if (!text || text.endsWith(' ')) continue; ch = ' '; }
            text += ch; segAt.push(seg); offAt.push(off);
          }
        });
        wanted.forEach((q, i) => {
          if (!q) return;
          for (let at = text.indexOf(q); at >= 0 && count[i] < 2; at = text.indexOf(q, at + 1)) {
            const end = at + q.length - 1;
            count[i]++;
            hits[i] = { section, start: { seg: segAt[at], off: offAt[at] }, end: { seg: segAt[end], off: offAt[end] + 1 } };
          }
        });
      },
      results: () => hits.map((h, i) => (count[i] === 1 ? h : null)),
    };
  }
  function locateQuotes(sections, quotes) {
    const l = createLocator(quotes);
    sections.forEach((s, i) => l.add(i, s));
    return l.results();
  }

  /* ---------- Eşitleme tanı özeti (gizlilik korumalı) ---------- */
  // Paylaşılabilecek kısa özet yalnız aşağıdaki sabit alanları taşır. Kitap adı/kimliği,
  // konum/CFI, sunucu adresi, kullanıcı/parola/anahtar ve header bilgisi hiçbir zaman yazılmaz.
  const DIAG_KEY = 'varak.syncDiag';
  const DIAG_VERSION = 1;
  const DIAG_CATEGORIES = Object.freeze({
    auth: 'kimlik doğrulama',
    network: 'ağ / sunucuya ulaşılamadı',
    http: 'HTTP hatası',
    unsupported: 'sunucu desteklemiyor',
    invalid: 'geçersiz veri',
    queue: 'kuyrukta bekleyen değişiklik',
    unknown: 'bilinmeyen',
  });
  const DIAG_OPERATIONS = Object.freeze({
    position: 'konum',
    rating: 'puan',
    annotations: 'not/yer işareti',
    general: 'genel',
  });
  const DIAG_BACKENDS = Object.freeze({ crosspoint: 'CrossPoint', bookorbit: 'BookOrbit', none: 'Yok' });
  const DIAG_VERSION_RE = /^\d{1,6}(?:\.\d{1,6}){1,3}(?:-[a-z0-9][a-z0-9.-]{0,15})?$/i;
  const EMPTY_DIAG = () => ({ v: DIAG_VERSION, lastOkAt: 0, lastError: null });
  const safeGet = (obj, key) => {
    try { return obj == null ? undefined : obj[key]; }
    catch { return undefined; }
  };
  const hasKey = (table, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key);
  const diagFinite = v => {
    try {
      if (typeof v !== 'number') return NaN;
      return Number.isFinite(v) ? v : NaN;
    } catch { return NaN; }
  };
  const diagCount = v => {
    const n = diagFinite(v);
    return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 1_000_000) : 0;
  };
  const diagStatus = v => {
    const n = diagFinite(v);
    return Number.isFinite(n) && n >= 100 && n <= 599 ? Math.floor(n) : 0;
  };
  const diagTime = v => {
    const n = diagFinite(v);
    return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 8_640_000_000_000_000) : 0;
  };
  function statusClass(status) {
    const n = diagStatus(status);
    if (!n || n < 200) return 'yok';
    return `${Math.floor(n / 100)}xx`;
  }
  function sanitizeSyncDiag(raw) {
    let lastOkAt = 0, source = null;
    try {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY_DIAG();
      lastOkAt = diagTime(safeGet(raw, 'lastOkAt'));
      const err = safeGet(raw, 'lastError');
      source = err && typeof err === 'object' && !Array.isArray(err) ? err : null;
    } catch { return EMPTY_DIAG(); }
    if (!source) return { v: DIAG_VERSION, lastOkAt, lastError: null };
    let operation = 'general', category = 'unknown', at = 0, status = 0, books = 0;
    try {
      const rawOperation = safeGet(source, 'operation');
      const rawCategory = safeGet(source, 'category');
      if (hasKey(DIAG_OPERATIONS, rawOperation)) operation = rawOperation;
      if (hasKey(DIAG_CATEGORIES, rawCategory)) category = rawCategory;
      at = diagTime(safeGet(source, 'at'));
      status = diagStatus(safeGet(source, 'status'));
      books = diagCount(safeGet(source, 'books'));
    } catch {}
    return { v: DIAG_VERSION, lastOkAt, lastError: { at, operation, category, status, books } };
  }
  function formatSyncSummary(raw, options) {
    let d;
    try { d = sanitizeSyncDiag(raw); }
    catch { d = EMPTY_DIAG(); }
    let backendLabel = DIAG_BACKENDS.none;
    let version = '';
    try {
      const opts = options && typeof options === 'object' && !Array.isArray(options) ? options : {};
      const rawBackend = safeGet(opts, 'backend');
      if (hasKey(DIAG_BACKENDS, rawBackend)) backendLabel = DIAG_BACKENDS[rawBackend];
      const rawVersion = safeGet(opts, 'appVersion');
      if (typeof rawVersion === 'string') {
        const clean = rawVersion[0] === 'v' || rawVersion[0] === 'V' ? rawVersion.slice(1) : rawVersion;
        if (clean.length <= 32 && DIAG_VERSION_RE.test(clean)) version = clean;
      }
    } catch {}
    try {
      let okAt = 'yok';
      if (d.lastOkAt) {
        try { okAt = new Date(d.lastOkAt).toISOString(); } catch { okAt = 'yok'; }
      }
      const err = d.lastError;
      const errorType = err ? `${DIAG_OPERATIONS[err.operation]} · ${DIAG_CATEGORIES[err.category]}` : 'yok';
      return [
        'Varak eşitleme tanı özeti',
        `Uygulama sürümü: ${version ? 'v' + version : 'bilinmiyor'}`,
        `Eşitleme arka ucu: ${backendLabel}`,
        `Son başarılı eşitleme: ${okAt}`,
        `Son hata türü: ${errorType}`,
        `HTTP durum sınıfı: ${err ? statusClass(err.status) : 'yok'}`,
        `Etkilenen kitap sayısı: ${err ? err.books : 0}`,
      ].join('\n');
    } catch {
      return [
        'Varak eşitleme tanı özeti',
        'Uygulama sürümü: bilinmiyor',
        'Eşitleme arka ucu: Yok',
        'Son başarılı eşitleme: yok',
        'Son hata türü: yok',
        'HTTP durum sınıfı: yok',
        'Etkilenen kitap sayısı: 0',
      ].join('\n');
    }
  }
  function createSyncDiag(options) {
    const cfg = options && typeof options === 'object' && !Array.isArray(options) ? options : {};
    const storage = safeGet(cfg, 'storage');
    const rawKey = safeGet(cfg, 'key');
    const key = typeof rawKey === 'string' && rawKey ? rawKey : DIAG_KEY;
    const rawNow = safeGet(cfg, 'now');
    const now = typeof rawNow === 'function' ? rawNow : Date.now;
    const nowMs = () => { try { return diagTime(now()); } catch { return 0; } };
    const read = () => {
      try { return sanitizeSyncDiag(JSON.parse(storage.getItem(key) || 'null')); }
      catch { return EMPTY_DIAG(); }
    };
    const write = value => {
      try { storage.setItem(key, JSON.stringify(sanitizeSyncDiag(value))); return true; }
      catch { return false; }
    };
    return {
      key,
      read,
      ok(opts) {
        const clearError = safeGet(opts, 'clearError') === true;
        const prev = read();
        return write({ ...prev, lastOkAt: nowMs(), lastError: clearError ? null : prev.lastError });
      },
      fail(ev) {
        const src = ev && typeof ev === 'object' && !Array.isArray(ev) ? ev : {};
        const operation = safeGet(src, 'operation');
        const category = safeGet(src, 'category');
        const status = safeGet(src, 'status');
        const books = safeGet(src, 'books');
        const prev = read();
        return write({
          ...prev,
          lastError: {
            at: nowMs(),
            operation: operation === undefined ? 'general' : operation,
            category: category === undefined ? 'unknown' : category,
            status: status === undefined ? 0 : status,
            books: books === undefined ? 1 : books,
          },
        });
      },
      reset() { try { if (storage && typeof storage.removeItem === 'function') storage.removeItem(key); } catch {} },
    };
  }

  return {
    SAME, MOVE, QUEUE_KEY, isSampleBook: isSample, hasPos, stampPosition, setBase, decide, applyRemote, syncAll, syncMessage,
    createQueue, fetchAllItems, mergeRemote, serverId, clipPayload, createLocator, locateQuotes,
    MARK_XPATH_MAX, MARK_SUMMARY_MAX, bookmarkPayload, sha256Hex, bookmarkId,
    RATING_MIN, RATING_MAX, RATING_CACHE_MS, normalizeRating, stampRating, setRatingBase, decideRating, applyRatingRemote,
    ratingPayload, ratingMapFromProgress, fetchAllProgress, syncRatings,
    DIAG_KEY, DIAG_CATEGORIES, DIAG_OPERATIONS, DIAG_BACKENDS, statusClass, sanitizeSyncDiag,
    formatSyncSummary, createSyncDiag,
  };
});
