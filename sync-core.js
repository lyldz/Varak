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
      if (!byId.has(it.id)) {
        put.push({ id: it.id, type: 'mark', bookId, cfi: it.xpath || '', text: it.summary || it.name || 'Yer işareti', pct: it.percentage || 0, spine: it.si || 0, date: secs(it.updated_at) * 1000 });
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

  return {
    SAME, MOVE, QUEUE_KEY, isSampleBook: isSample, hasPos, stampPosition, setBase, decide, applyRemote, syncAll, syncMessage,
    createQueue, fetchAllItems, mergeRemote, serverId, clipPayload, createLocator, locateQuotes,
  };
});
