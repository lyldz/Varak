/* Güvenli yedek geri yükleme (saf mantık, testli): dosya önce tümden doğrulanır, sonra
   eldeki veriyle birleştirilip TEK işlemde yazılır. Eski yedek yeni veriyi ezmez; aynı yedek
   ikinci kez yüklenince hiçbir şey değişmez. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./listen-core.js'));
  else root.VarakBackup = factory(root.VarakListenCore);
})(typeof self !== 'undefined' ? self : globalThis, function (LC) {
  'use strict';

  const CONFLICT_TAG = '[Yedekteki not] ';
  const STORES = ['books', 'saved', 'stats', 'sessions'];
  const MAX_LISTEN_BOOKS = 500;

  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const isId = v => typeof v === 'string' && !!v;
  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const optNum = v => v === undefined || v === null || (typeof v === 'number' && Number.isFinite(v));
  const optStr = v => v === undefined || v === null || typeof v === 'string';
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const max = (a, b) => Math.max(num(a), num(b));
  const hasPos = b => !!(b && (b.posAt || num(b.pct) > 0.005));
  const stable = v => JSON.stringify(v, (k, x) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map(n => [n, x[n]])) : x));

  const daysInMonth = (y, m) => {
    if (m === 2) return (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 29 : 28;
    return [4, 6, 9, 11].includes(m) ? 30 : 31;
  };
  const isCalendarDay = s => {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [y, m, d] = s.split('-').map(Number);
    return y >= 1 && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
  };
  const CHECKS = {
    books: b => isId(b.id) && optStr(b.cfi) && ['pct', 'last', 'posAt', 'added', 'readSec', 'readPages', 'rating', 'ratingAt'].every(k => optNum(b[k])),
    saved: s => isId(s.id) && ['bookId', 'cfi', 'text', 'note', 'type'].every(k => optStr(s[k])) && optNum(s.date) && optNum(s.mod),
    stats: s => isCalendarDay(s.day) && optNum(s.sec) && optNum(s.pages)
      && ['books', 'bookPages', 'bookSpans'].every(k => s[k] === undefined || isObj(s[k])),
    sessions: s => isId(s.id) && optNum(s.secs) && optNum(s.start),
  };
  const NAMES = { books: 'kitaplar', saved: 'notlar', stats: 'istatistikler', sessions: 'oturumlar' };

  function hasTtsSecrets(data) {
    const pending = [data];
    const visited = new Set();
    while (pending.length) {
      const value = pending.pop();
      if (!value || typeof value !== 'object' || visited.has(value)) continue;
      visited.add(value);
      for (const key of Object.keys(value)) {
        if (key === 'geminiTtsKey1' || key === 'geminiTtsKey2') return true;
        if (value[key] && typeof value[key] === 'object') pending.push(value[key]);
      }
    }
    return false;
  }

  /* ---------- Dinleme ses kilitleri (varak.listenVoices.<bookId>) ---------- */
  const unsafeKey = k => k === '__proto__' || k === 'prototype' || k === 'constructor';
  const VOICE_SOURCES = ['manual', 'auto', 'legacy'];

  function validListenVoiceStore(store) {
    if (!isObj(store) || (store.v !== undefined && store.v !== 1) || !isObj(store.voices)) return false;
    for (const [id, entry] of Object.entries(store.voices)) {
      if (typeof id !== 'string' || !id.trim() || id.length > 100 || unsafeKey(id)) return false;
      if (!isObj(entry) || typeof entry.voice !== 'string' || !entry.voice.trim() || entry.voice.length > 80) return false;
      if (entry.src !== undefined && !VOICE_SOURCES.includes(entry.src)) return false;
      if (entry.updatedAt !== undefined && (!Number.isFinite(entry.updatedAt) || entry.updatedAt < 0)) return false;
      if (entry.gender !== undefined && !['f', 'm', 'u'].includes(entry.gender)) return false;
      if (entry.profile !== undefined && !isObj(entry.profile)) return false;
    }
    return true;
  }

  function validListenVoices(raw) {
    if (!isObj(raw)) return false;
    for (const [bookId, store] of Object.entries(raw)) {
      if (typeof bookId !== 'string' || !bookId.trim() || bookId.length > 200 || unsafeKey(bookId)) return false;
      if (!validListenVoiceStore(store)) return false;
    }
    return true;
  }

  function sanitizeListenVoices(raw, allowedVoices) {
    const out = {};
    if (!isObj(raw) || !LC || typeof LC.sanitizeVoiceStore !== 'function') return out;
    let count = 0;
    for (const rawBookId of Object.keys(raw)) {
      if (count >= MAX_LISTEN_BOOKS) break;
      const bookId = typeof rawBookId === 'string' ? rawBookId.trim() : '';
      if (!bookId || bookId.length > 200 || unsafeKey(bookId)) continue;
      const store = LC.sanitizeVoiceStore(raw[rawBookId], allowedVoices);
      if (store && Object.keys(store.voices).length) { out[bookId] = store; count++; }
    }
    return out;
  }

  function mergeListenVoices(localRaw, incomingRaw, allowedVoices) {
    const local = sanitizeListenVoices(localRaw, allowedVoices);
    const incoming = sanitizeListenVoices(incomingRaw, allowedVoices);
    const out = {};
    const ids = new Set([...Object.keys(local), ...Object.keys(incoming)]);
    for (const bookId of ids) {
      if (local[bookId] && incoming[bookId] && LC && typeof LC.mergeVoiceStores === 'function') {
        out[bookId] = LC.mergeVoiceStores(local[bookId], incoming[bookId], allowedVoices);
      } else if (local[bookId] || incoming[bookId]) {
        out[bookId] = local[bookId] || incoming[bookId];
      }
    }
    return out;
  }

  // '' = geçerli; değilse kullanıcıya gösterilecek neden
  function validate(d) {
    if (!isObj(d)) return 'Geçersiz yedek dosyası';
    if (d.v !== undefined && d.v !== 1) return 'Bu yedek daha yeni bir Varak sürümüyle alınmış';
    if (!['prefs', ...STORES].some(k => d[k] !== undefined)) return 'Bu dosya bir Varak yedeği değil';
    for (const k of ['prefs', 'conn', 'ask']) if (d[k] !== undefined && d[k] !== null && !isObj(d[k])) return 'Yedek bozuk: ' + k;
    if (d.listenVoices !== undefined && !validListenVoices(d.listenVoices)) return 'Yedek bozuk: dinleme sesleri';
    for (const k of STORES) {
      if (d[k] === undefined) continue;
      if (!Array.isArray(d[k]) || !d[k].every(r => isObj(r) && CHECKS[k](r))) return 'Yedek bozuk: ' + NAMES[k];
    }
    if (hasTtsSecrets(d)) return 'Yedek sesli okuma anahtarı içeriyor';
    return '';
  }

  const fillMissing = (target, from, skip = []) => {
    for (const k of Object.keys(from)) if (!skip.includes(k) && (target[k] === undefined || target[k] === null || target[k] === '')) target[k] = from[k];
    return target;
  };

  function mergeBook(mine, theirs) {
    const out = { ...mine };
    // Konum: değişim zamanı yeni olan; iki tarafta da yoksa (eski yedek) son açılış
    const timed = num(theirs.posAt) || num(mine.posAt);
    const newer = timed ? num(theirs.posAt) > num(mine.posAt) : num(theirs.last) > num(mine.last) && !(mine.cfi && !theirs.cfi);
    if (hasPos(theirs) && (!hasPos(mine) || newer)) {
      out.cfi = theirs.cfi || '';
      out.pct = Math.min(1, Math.max(0, num(theirs.pct)));
      if (theirs.posAt) out.posAt = theirs.posAt;
      if (theirs.syncBase) out.syncBase = theirs.syncBase;
    }
    // Puan: değişim zamanı (ratingAt) yeni olan; iki tarafta da yoksa dolu olan korunur
    if (theirs.rating !== undefined || theirs.ratingAt !== undefined) {
      const mt = num(mine.ratingAt), tt = num(theirs.ratingAt);
      const newer = tt || mt
        ? tt > mt
        : (mine.rating === undefined || mine.rating === null) && theirs.rating !== undefined && theirs.rating !== null;
      if (newer) {
        if (hasOwn(theirs, 'rating')) out.rating = theirs.rating;
        if (hasOwn(theirs, 'ratingAt')) out.ratingAt = theirs.ratingAt;
        if (hasOwn(theirs, 'ratingBase')) out.ratingBase = theirs.ratingBase;
        else delete out.ratingBase;
      }
    }
    for (const k of ['last', 'readSec', 'readPages']) if (max(mine[k], theirs[k]) > num(mine[k])) out[k] = max(mine[k], theirs[k]);
    return fillMissing(out, theirs, ['noFile', 'cfi', 'pct', 'posAt', 'syncBase', 'cover', 'rating', 'ratingAt', 'ratingBase']);
  }

  // Yedekten kurulan, EPUB dosyası henüz eklenmemiş kitap kaydı
  const shellBook = b => ({
    hashContent: b.id, hashName: '', filename: '', title: 'Adsız kitap', author: '', locs: '', added: 0,
    ...b, cfi: b.cfi || '', pct: Math.min(1, Math.max(0, num(b.pct))), last: num(b.last), noFile: true,
  });

  // Aynı EPUB sonradan eklenince: kayıttaki konum/süre/künye korunur, dosyadan yalnız eksikler gelir
  function attachFile(shell, imported) {
    const keepPos = hasPos(shell);
    const out = fillMissing({ ...shell }, imported, keepPos ? ['noFile', 'cfi', 'pct', 'posAt', 'syncBase'] : ['noFile']);
    if (!keepPos && hasPos(imported)) {
      out.cfi = imported.cfi || '';
      out.pct = Math.min(1, Math.max(0, num(imported.pct)));
      if (imported.posAt) out.posAt = imported.posAt;
      if (imported.syncBase) out.syncBase = imported.syncBase;
    }
    delete out.noFile;
    return out;
  }

  function mergeSaved(mine, theirs, report) {
    const a = mine.note || '', b = theirs.note || '';
    const differs = a !== b || (mine.color || '') !== (theirs.color || '');
    const out = fillMissing({ ...mine }, theirs, ['note']);
    if (!differs) return out;
    const am = num(mine.mod), bm = num(theirs.mod);
    if (bm > am) return { ...out, note: b, color: theirs.color || out.color, mod: bm };
    if (am > bm) { report.conflicts++; return out; }
    // Hangisinin yeni olduğu bilinmiyor: iki metin de görünür kalsın
    if (!a) out.note = b;
    else if (b && !a.includes(b)) { out.note = `${a}\n\n${CONFLICT_TAG}${b}`; report.conflicts++; }
    return out;
  }

  const mergeMap = (a = {}, b = {}, pick) => {
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = k in out ? pick(out[k], v) : v;
    return out;
  };
  const sumOf = m => Object.values(m || {}).reduce((n, v) => n + num(v), 0);
  const validSpan = v => Array.isArray(v) && v.length === 2 && v[0] != null && v[1] != null;
  const span = (a, b) => {
    if (!validSpan(a)) return validSpan(b) ? [...b] : a;
    if (!validSpan(b)) return a;
    return [a[0] < b[0] ? a[0] : b[0], a[1] > b[1] ? a[1] : b[1]];
  };

  function normalizeStat(rec) {
    const books = mergeMap({}, rec.books, max);
    const bookPages = mergeMap({}, rec.bookPages, max);
    return {
      ...rec,
      sec: Math.max(num(rec.sec), sumOf(books)),
      pages: Math.max(num(rec.pages), sumOf(bookPages)),
      books, bookPages,
      bookSpans: mergeMap({}, rec.bookSpans, span),
    };
  }

  function mergeStat(mine, theirs) {
    const books = mergeMap(mine.books, theirs.books, max);
    const bookPages = mergeMap(mine.bookPages, theirs.bookPages, max);
    return {
      ...mine,
      sec: Math.max(max(mine.sec, theirs.sec), sumOf(books)),
      pages: Math.max(max(mine.pages, theirs.pages), sumOf(bookPages)),
      books, bookPages, bookSpans: mergeMap(mine.bookSpans, theirs.bookSpans, span),
    };
  }

  function mergeSession(mine, theirs) {
    const longer = num(theirs.secs) > num(mine.secs);
    return fillMissing(longer ? { ...mine, secs: theirs.secs, to: theirs.to } : { ...mine }, theirs);
  }

  // db: { all(store), putMany({store: [kayıt]}) }. deleted: sunucuya silinmesi bekleyen not kimlikleri.
  async function restore(data, db, { deleted = new Set(), extra = {} } = {}) {
    const why = validate(data);
    if (why) throw new Error(why);
    const report = { booksAdded: 0, savedAdded: 0, conflicts: 0, written: 0, noFile: 0 };
    const ops = {};
    for (const store of STORES) {
      const incoming = data[store] || [];
      if (!incoming.length) continue;
      const key = store === 'stats' ? 'day' : 'id';
      const have = new Map((await db.all(store)).map(r => [r[key], r]));
      const changed = new Map();
      for (const rec of incoming) {
        const id = rec[key], mine = changed.get(id) || have.get(id);
        if (store === 'saved' && (deleted.has(id) || deleted.has(rec.remoteId))) continue;
        let next;
        if (!mine) {
          next = store === 'books' ? shellBook(rec) : store === 'stats' ? normalizeStat(rec) : { ...rec };
          if (store === 'books') report.booksAdded++;
          if (store === 'saved') report.savedAdded++;
        } else {
          next = store === 'books' ? mergeBook(mine, rec) : store === 'saved' ? mergeSaved(mine, rec, report)
            : store === 'stats' ? mergeStat(mine, rec) : mergeSession(mine, rec);
          if (stable(next) === stable(mine)) continue;
        }
        changed.set(id, next);
      }
      if (store === 'books') {
        const ids = new Set(incoming.map(r => r.id));
        report.noFile = [...ids].filter(id => (changed.get(id) || have.get(id) || {}).noFile).length;
      }
      if (changed.size) { ops[store] = [...changed.values()]; report.written += changed.size; }
    }
    for (const [store, list] of Object.entries(extra)) if (list.length) ops[store] = list;
    if (Object.keys(ops).length) await db.putMany(ops);
    return report;
  }

  function restoreMessage(r) {
    const parts = ['Yedek geri yüklendi'];
    if (r.booksAdded) parts.push(`${r.booksAdded} kitap kaydı kuruldu`);
    if (r.conflicts) parts.push(`${r.conflicts} notta çakışma: yeni olan korundu, bilinmiyorsa iki metin de notta`);
    if (r.noFile) parts.push('EPUB dosyaları yedekte yok; aynı dosyaları yeniden ekleyince konum ve notlar yerine gelir');
    return parts.join('. ') + '.';
  }

  const DAY = 86400000, STALE_DAYS = 30;
  const lastBackupText = at => (at ? 'Son yedek: ' + new Date(at).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }) : 'Henüz yedek alınmadı');
  // '' = hatırlatma yok
  function reminder({ on, lastAt, now = Date.now(), hasData }) {
    if (!on || !hasData) return '';
    if (!lastAt) return 'Henüz yedek almadın.';
    const days = Math.floor((now - lastAt) / DAY);
    return days >= STALE_DAYS ? `Son yedeğin ${days} gün önce.` : '';
  }

  return { validate, restore, restoreMessage, attachFile, reminder, lastBackupText, sanitizeListenVoices, mergeListenVoices };
});
