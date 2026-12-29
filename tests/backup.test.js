'use strict';
const test = require('node:test');
const assert = require('node:assert');
const B = require('../backup-core.js');

const clone = x => JSON.parse(JSON.stringify(x));
const full = () => ({
  v: 1, prefs: {}, conn: {},
  books: [{ id: 'h1', hashContent: 'h1', hashName: 'n1', filename: 'a.epub', title: 'A', author: 'Y', cfi: 'epubcfi(/6/4)', pct: 0.4, posAt: 50, last: 60, readSec: 120 }],
  saved: [{ id: 'n1', type: 'hl', bookId: 'h1', cfi: 'epubcfi(/6/4)', text: 'alıntı', note: 'not', date: 10 }, { id: 'm1', type: 'mark', bookId: 'h1', cfi: 'epubcfi(/6/4)', date: 11 }],
  stats: [{ day: '2026-01-02', sec: 100, pages: 5, books: { h1: 100 }, bookPages: { h1: 5 }, bookSpans: { h1: ['10:00', '10:30'] } }],
  sessions: [{ id: 's1', bookId: 'h1', secs: 100, from: 0.1, to: 0.4, start: 1 }],
});
// Sahte depo: tek "işlem" — ya hepsi ya hiçbiri
function fakeDb(init = {}) {
  const data = { books: [], saved: [], stats: [], sessions: [], ...clone(init) };
  const key = s => (s === 'stats' ? 'day' : 'id');
  const db = {
    data, fail: false, writes: 0,
    all: async s => clone(data[s]),
    putMany: async ops => {
      if (db.fail) throw new Error('quota');
      db.writes++;
      for (const [s, list] of Object.entries(ops)) for (const v of list) {
        const i = data[s].findIndex(x => x[key(s)] === v[key(s)]);
        if (i < 0) data[s].push(clone(v)); else data[s][i] = clone(v);
      }
    },
  };
  return db;
}
const restore = (db, data, o) => B.restore(data, db, o);

test('D2: dosya tümden doğrulanmadan hiçbir şey yazılmaz', async () => {
  const bad = full(); bad.sessions.push({ secs: 4 });
  for (const d of [bad, { ...full(), saved: 'x' }, { ...full(), books: [null] }, { ...full(), stats: [{ day: '2026-01-01', sec: 'çok' }] }, { v: 2, books: [] }, {}, [], null]) {
    assert.ok(B.validate(d), JSON.stringify(d));
    const db = fakeDb();
    await assert.rejects(restore(db, d));
    assert.equal(db.writes, 0);
  }
  assert.equal(B.validate(full()), '');
});

test('D2: yazma tek işlemde; hata olursa hiçbir depo değişmez', async () => {
  const db = fakeDb(); db.fail = true;
  await assert.rejects(restore(db, full()));
  assert.deepEqual(db.data.books, []);
  db.fail = false;
  await restore(db, full());
  assert.equal(db.writes, 1);
});

test('D2: aynı yedek iki kez yüklenince sonuç aynıdır', async () => {
  const db = fakeDb({ saved: [{ id: 'n1', type: 'hl', bookId: 'h1', text: 'alıntı', note: 'başka', date: 10 }] });
  await restore(db, full());
  const once = clone(db.data);
  const rep = await restore(db, full());
  assert.deepEqual(db.data, once);
  assert.equal(rep.written, 0);
});

test('kaldırılan dinleme alanlarını içeren eski yedek yine yüklenir', async () => {
  const data = full();
  data.books[0].listenSeconds = 42;
  data.stats[0].listenBooks = { h1: 'bozuk' };
  assert.equal(B.validate(data), '');
  const db = fakeDb();
  await restore(db, data);
  assert.equal(db.data.books[0].id, 'h1');
  assert.equal(db.data.stats[0].sec, 100);
});

test('D2: eski yedek yeni konumu, istatistiği, oturumu ve notu ezmez', async () => {
  const db = fakeDb({
    books: [{ id: 'h1', title: 'A', cfi: 'epubcfi(/6/10)', pct: 0.9, posAt: 500, last: 1, readSec: 999 }],
    saved: [{ id: 'n1', type: 'hl', bookId: 'h1', text: 'alıntı', note: 'yeni not', mod: 400, date: 10 }],
    stats: [{ day: '2026-01-02', sec: 300, pages: 2, books: { h1: 250, h2: 50 }, bookPages: { h1: 2 }, bookSpans: { h1: ['09:00', '09:10'] } }],
    sessions: [{ id: 's1', bookId: 'h1', secs: 400, to: 0.9 }],
  });
  const rep = await restore(db, full());
  const b = db.data.books[0];
  assert.deepEqual([b.cfi, b.pct, b.posAt, b.readSec, b.last], ['epubcfi(/6/10)', 0.9, 500, 999, 60]);
  assert.equal(db.data.saved.find(s => s.id === 'n1').note, 'yeni not');
  assert.equal(rep.conflicts, 1);
  const st = db.data.stats[0];
  assert.deepEqual([st.sec, st.pages, st.books, st.bookPages.h1, st.bookSpans.h1], [300, 5, { h1: 250, h2: 50 }, 5, ['09:00', '10:30']]);
  assert.deepEqual([db.data.sessions[0].secs, db.data.sessions[0].to], [400, 0.9]);
});

test('D2: yedek daha yeniyse alınır; hangisi yeni bilinmiyorsa iki not da görünür kalır', async () => {
  const newer = full(); newer.saved[0].mod = 900; newer.books[0].posAt = 900;
  const db = fakeDb({ books: [{ id: 'h1', cfi: 'eski', pct: 0.1, posAt: 5 }], saved: [{ id: 'n1', type: 'hl', bookId: 'h1', note: 'eski', mod: 100 }] });
  await restore(db, newer);
  assert.equal(db.data.saved[0].note, 'not');
  assert.equal(db.data.books[0].pct, 0.4);

  const tie = fakeDb({ saved: [{ id: 'n1', type: 'hl', bookId: 'h1', note: 'yerel', date: 10 }] });
  const rep = await restore(tie, full());
  assert.equal(tie.data.saved[0].note, 'yerel\n\n[Yedekteki not] not');
  assert.equal(rep.conflicts, 1);
});

test('D3: silinmeyi bekleyen not yedekten geri gelmez', async () => {
  const db = fakeDb();
  await restore(db, full(), { deleted: new Set(['n1']) });
  assert.deepEqual(db.data.saved.map(s => s.id), ['m1']);
});

test('D3: sunucu kimliğiyle silinmeyi bekleyen bağlı not yedekten geri gelmez', async () => {
  const d = full(); d.saved[0].remoteId = 'srv-1';
  const db = fakeDb();
  await restore(db, d, { deleted: new Set(['srv-1']) });
  assert.deepEqual(db.data.saved.map(s => s.id), ['m1']);
});

test('G1: temiz kurulumda kitap kaydı kurulur; aynı EPUB eklenince konum, süre, notlar yerinde kalır', async () => {
  const db = fakeDb();
  const rep = await restore(db, full());
  assert.equal(rep.booksAdded, 1);
  const shell = db.data.books[0];
  assert.equal(shell.noFile, true);
  assert.match(B.restoreMessage(rep), /EPUB dosyaları yedekte yok/);

  const imported = { id: 'h1', hashContent: 'h1', hashName: 'z', filename: 'farkli.epub', title: 'Dosya başlığı', author: 'Z', cover: 'KAPAK', coverPalette: ['#111'], spineColor: '#111', cfi: '', pct: 0, last: 0, added: 999 };
  const merged = B.attachFile(shell, imported);
  assert.deepEqual([merged.cfi, merged.pct, merged.readSec, merged.title, merged.filename, merged.cover], ['epubcfi(/6/4)', 0.4, 120, 'A', 'a.epub', 'KAPAK']);
  assert.equal(merged.noFile, undefined);
  assert.equal(db.data.saved.length, 2);
  assert.equal(db.data.stats[0].books.h1, 100);
  assert.equal(db.data.sessions.length, 1);
});

test('hatırlatma ayarı olmayan eski yedek geçerlidir ve varsayılana (açık) döner', () => {
  const S = require('../settings-core.js');
  const old = full();
  assert.equal(B.validate(old), '');
  assert.equal(S.sanitizePrefs(old.prefs, false).backupReminderOn, true);
});

test('varak.sampleDismissed cihaz içi tercihtir: JSON yedeğine girmez, isSample kitap kaydı yedeği bozmaz', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const Sample = require('../sample-book-core.js');
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const backupClick = appSrc.match(/\$\('#btnBackup'\)\.onclick = async \(\) => \{[\s\S]*?\n\};/);
  assert.ok(backupClick, '#btnBackup dışa aktarım bloğu bulunmalı');
  assert.equal(backupClick[0].includes(Sample.DISMISSED_KEY), false, 'varak.sampleDismissed cihaz içi tercihtir, JSON yedeğine girmemeli');

  const withSample = full();
  withSample.books.push({ id: 'sample1', title: 'Kâğıdın Sessizliği', isSample: true, cfi: '', pct: 0.2, posAt: 40, last: 50 });
  assert.equal(B.validate(withSample), '');
});

test('stats.day gerçek takvim günü olmalıdır', () => {
  for (const day of ['2026-99-99', '2026-02-30', '2025-02-29', '2026-13-01', '2026-00-10', '2026-04-31']) {
    assert.ok(B.validate({ v: 1, stats: [{ day, sec: 1, pages: 1 }] }), day);
  }
  for (const day of ['2026-01-01', '2024-02-29', '2026-12-31']) {
    assert.equal(B.validate({ v: 1, stats: [{ day, sec: 1, pages: 1 }] }), '', day);
  }
});

test('stats.bookSpans birleştirmesi eksik veya geçersiz tarafı doğru korur', async () => {
  const day = '2026-01-02';
  const db = fakeDb({ stats: [{ day, sec: 0, pages: 0, books: {}, bookPages: {}, bookSpans: { b1: ['08:00', '09:00'], b2: null } }] });
  const backup = { v: 1, stats: [{ day, sec: 0, pages: 0, books: {}, bookPages: {}, bookSpans: { b1: ['10:00', '11:00'], b2: ['12:00', '13:00'] } }] };
  assert.equal(B.validate(backup), '');
  await restore(db, backup);
  assert.deepEqual(db.data.stats[0].bookSpans, { b1: ['08:00', '11:00'], b2: ['12:00', '13:00'] });
});

test('aynı yedekteki mükerrer kitap kimliği noFile sayımını şişirmez', async () => {
  const book = { id: 'h1', title: 'A', cfi: '', pct: 0, last: 0, added: 0 };
  const db = fakeDb();
  const rep = await restore(db, { v: 1, books: [book, { ...book }] });
  assert.equal(db.data.books.length, 1);
  assert.equal(rep.booksAdded, 1);
  assert.equal(rep.noFile, 1);
});

test('attachFile CFI’siz yüzde konumunu korur; yeni stats normalize edilir ve 2. geri yükleme no-op kalır', async () => {
  const shell = { id: 'b1', title: 'A', cfi: '', pct: 0.4, posAt: 100, noFile: true };
  const imported = { id: 'b1', title: 'A', cfi: 'epubcfi(/6/4)', pct: 0, posAt: 0, cover: 'KAPAK' };
  const attached = B.attachFile(shell, imported);
  assert.equal(attached.cfi, '');
  assert.equal(attached.pct, 0.4);
  assert.equal(attached.posAt, 100);
  assert.equal(attached.cover, 'KAPAK');

  const backup = {
    v: 1,
    stats: [{ day: '2026-01-01', sec: 0, pages: 0, books: { b1: 0, b2: 0 }, bookPages: { b1: 1 }, bookSpans: { b1: ['08:00', '10:00'] } }],
  };
  const db = fakeDb();
  const rep1 = await restore(db, backup);
  assert.equal(rep1.written, 1);
  assert.equal(db.data.stats[0].pages, 1);
  const snap = clone(db.data);
  const rep2 = await restore(db, backup);
  assert.deepEqual(db.data, snap);
  assert.equal(rep2.written, 0);
});

test('Aşama 1: yedekte listenVoices doğrulaması, sanitizasyonu ve eski yedek uyumu', () => {
  const S = require('../settings-core.js');
  const old = full();
  assert.equal(B.validate(old), '', 'listenVoices alanı olmayan eski yedek geçerli kalmalı');

  const good = full();
  good.listenVoices = {
    h1: {
      v: 1,
      voices: {
        narrator: { voice: 'Charon', src: 'manual', updatedAt: 50, gender: 'm', profile: { tone: 'sakin' } },
        'c:a': { voice: 'Leda', src: 'legacy', updatedAt: 10, gender: 'f' },
      },
    },
  };
  assert.equal(B.validate(good), '');
  for (const bad of [
    null, [], 'x', { h1: null }, { h1: { voices: [] } }, { h1: { v: 2, voices: {} } },
    { h1: { voices: { x: { voice: 5 } } } }, { h1: { voices: { x: { voice: 'Puck', src: 'bad' } } } },
    { h1: { voices: { x: { voice: 'Puck', gender: 'x' } } } }, { h1: { voices: { x: { voice: 'Puck', updatedAt: 'x' } } } },
    { h1: { voices: { x: { voice: 'Puck', profile: [] } } } }, { '': { voices: {} } }, { ['a'.repeat(201)]: { voices: {} } },
  ]) {
    const d = full();
    d.listenVoices = bad;
    assert.ok(B.validate(d), `geçersiz listenVoices reddedilmeli: ${JSON.stringify(bad)}`);
  }

  const sanitized = B.sanitizeListenVoices({
    h1: { v: 1, voices: { narrator: { voice: 'Puck', src: 'manual' }, x: { voice: 'OlmayanSes', src: 'manual' } } },
    boş: { v: 1, voices: { x: { voice: 'OlmayanSes', src: 'manual' } } },
  }, S.TTS_VOICES);
  assert.deepEqual(Object.keys(sanitized), ['h1']);
  assert.deepEqual(Object.keys(sanitized.h1.voices), ['narrator']);
});

test('Aşama 1: mergeListenVoices çakışma birleştirmesi (manual > auto > legacy, yeni manual) idempotent ve yedek yereli ezmez', () => {
  const S = require('../settings-core.js');
  const local = {
    b1: {
      v: 1,
      voices: {
        narrator: { voice: 'Charon', src: 'manual', updatedAt: 100 },
        'c:a': { voice: 'Leda', src: 'legacy', updatedAt: 5, gender: 'f' },
        'c:c': { voice: 'Kore', src: 'auto', updatedAt: 9, profile: { gender: 'f', age: 'orta', tone: 'sakin' } },
      },
    },
  };
  const incoming = {
    b1: {
      v: 1,
      voices: {
        narrator: { voice: 'Puck', src: 'manual', updatedAt: 50 },
        'c:a': { voice: 'Fenrir', src: 'auto', updatedAt: 99, profile: { gender: 'f', age: 'genc', tone: 'sicak', bad: 'x' } },
        'c:b': { voice: 'Orus', src: 'manual', updatedAt: 1 },
        'c:c': { voice: 'Aoede', src: 'legacy', updatedAt: 2 },
        'c:bad': { voice: 'OlmayanSes', src: 'manual', updatedAt: 2 },
      },
    },
    b2: { v: 1, voices: { narrator: { voice: 'Schedar', src: 'legacy', updatedAt: 3 } } },
  };
  const merged = B.mergeListenVoices(local, incoming, S.TTS_VOICES);
  assert.equal(merged.b1.voices.narrator.voice, 'Charon', 'yereldeki daha yeni manual korunmalı');
  assert.equal(merged.b1.voices['c:a'].voice, 'Fenrir', 'auto, legacy kaydı ezmeli');
  assert.equal(merged.b1.voices['c:a'].gender, 'f');
  assert.deepEqual(merged.b1.voices['c:a'].profile, { gender: 'f', age: 'genc', tone: 'sicak' });
  assert.equal(merged.b1.voices['c:b'].voice, 'Orus');
  assert.equal(merged.b1.voices['c:c'].voice, 'Kore', 'yereldeki auto, yedekteki legacy ile ezilmemeli');
  assert.deepEqual(merged.b1.voices['c:c'].profile, { gender: 'f', age: 'orta', tone: 'sakin' });
  assert.equal(merged.b1.voices['c:bad'], undefined);
  assert.equal(merged.b2.voices.narrator.voice, 'Schedar');
  assert.deepEqual(B.mergeListenVoices(merged, incoming, S.TTS_VOICES), merged, 'aynı yedek ikinci kez uygulanınca değişmemeli');

  const newer = {
    b1: { v: 1, voices: { narrator: { voice: 'Fenrir', src: 'manual', updatedAt: 200 } } },
  };
  const next = B.mergeListenVoices(merged, newer, S.TTS_VOICES);
  assert.equal(next.b1.voices.narrator.voice, 'Fenrir', 'daha yeni manual yedek kazanmalı');
  assert.equal(next.b1.voices['c:a'].voice, 'Fenrir', 'diğer yerel kilitler korunmalı');
});

test('Aşama 1: yedek dışa aktarımı listenVoices içerir, listenThreads içermez; geri yükleme mergeListenVoices kullanır', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const backupClick = app.match(/\$\('#btnBackup'\)\.onclick = async \(\) => \{[\s\S]*?\n\};/);
  assert.ok(backupClick, '#btnBackup bloğu bulunmalı');
  assert.match(backupClick[0], /listenVoices: collectListenVoiceStores\(\)/);
  assert.doesNotMatch(backupClick[0], /listenThreads/, 'Dinle sohbetleri yedeğe girmemeli');
  assert.match(app, /function collectListenVoiceStores\(\) \{[\s\S]*?varak\.listenVoices\./);
  const restoreBlock = app.slice(app.indexOf("$('#backupFile').onchange"), app.indexOf("window.addEventListener('beforeinstallprompt'"));
  assert.match(restoreBlock, /mergeListenVoices\(collectListenVoiceStores\(\), d\.listenVoices/);
  assert.match(restoreBlock, /d\.listenVoices/);
});

test('Aşama 1: deleteBookNow kalıcı silmede listen ses/cast/okuma localStorage anahtarlarını temizler', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const start = app.indexOf('async function deleteBookNow(');
  const end = app.indexOf('\nasync function removeBook(', start);
  assert.ok(start > 0 && end > start, 'deleteBookNow gövdesi bulunmalı');
  const src = app.slice(start, end).trim();
  const removed = [];
  const localStorage = { removeItem: k => removed.push(k), setItem() {} };
  const env = {
    pendingSampleDeletes: new Set(),
    DB: { del: async () => {}, all: async () => [], byIndex: async () => [] },
    coverCache: new Map(),
    window: { Pace: { onBookDeleted() {} }, VarakAsk: { onBookDeleted() {} }, VarakListen: { onBookClose() {} } },
    Pace: { onBookDeleted() {} },
    VarakAsk: { onBookDeleted() {} }, VarakListen: { onBookClose() {} },
    localStorage, isSampleBook: () => false, cur: null, refreshBooks() {}, console, Set, Map, Boolean, JSON,
  };
  vm.createContext(env);
  vm.runInContext(`${src}\nglobalThis.__deleteBookNow = deleteBookNow;`, env);
  await env.__deleteBookNow('kitap-x', { wasSample: true });
  for (const prefix of ['varak.listenVoices.', 'varak.listenCast.', 'varak.listenRead.', 'varak.listenStoryRead.']) {
    assert.ok(removed.includes(prefix + 'kitap-x'), `${prefix}kitap-x temizlenmeli: ${JSON.stringify(removed)}`);
  }
});
