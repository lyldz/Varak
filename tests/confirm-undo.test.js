'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const CU = require('../confirm-undo-core.js');
const S = require('../sync-core.js');
const Settings = require('../settings-core.js');

const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

function fakeClock() {
  let now = 0, seq = 0;
  const timers = new Map();
  return {
    now: () => now,
    set: (fn, ms) => { timers.set(++seq, { fn, at: now + ms }); return seq; },
    clear: id => timers.delete(id),
    tick(ms) {
      now += ms;
      for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (t.at <= now) {
          timers.delete(id);
          t.fn();
        }
      }
    },
  };
}

function memStorage() {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
  };
}

/* ---------- 1. Ham confirm() yasağı, erişilebilirlik ve paketleme sözleşmeleri ---------- */
test('app.js ve ask*.js dışındaki uygulama JS dosyalarında ham confirm() çağrısı 0', () => {
  const rootJs = fs.readdirSync(ROOT)
    .filter(f => f.endsWith('.js') && !f.startsWith('ask'))
    .sort();
  for (const file of rootJs) {
    const src = read(file)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    const hits = [...src.matchAll(/(?:window\.)?\bconfirm\s*\(/g)];
    assert.deepEqual(hits.map(h => h[0]), [], `${file} içinde ham confirm() bulundu`);
  }
  const app = read('app.js');
  assert.match(app, /deferredInstall\.prompt\(\)/, 'PWA deferredInstall.prompt() korunmalı');
});

test('index.html ve style.css onay sheet ve #undoBar erişilebilirlik sözleşmesini sağlar', () => {
  const html = read('index.html');
  const css = read('style.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const app = read('app.js');

  const mConfirm = html.match(/<section\b[^>]*\bid="mConfirm"[^>]*>/);
  assert.ok(mConfirm, '#mConfirm öğesi index.html içinde olmalı');
  assert.match(mConfirm[0], /\bclass="[^"]*\bmodal\b[^"]*\bsheet\b[^"]*"/);
  assert.match(mConfirm[0], /\brole="dialog"/);
  assert.match(mConfirm[0], /\baria-modal="true"/);
  assert.match(mConfirm[0], /\baria-labelledby="confirmTitle"/);
  assert.match(mConfirm[0], /\baria-describedby="confirmMsg"/);
  assert.ok(html.includes('id="confirmTitle"'));
  assert.ok(html.includes('id="confirmMsg"'));
  assert.ok(html.includes('id="confirmCancel"'));
  assert.ok(html.includes('id="confirmOk"'));
  assert.ok(html.includes('id="confirmClose"'));

  const undoBar = html.match(/<div\b[^>]*\bid="undoBar"[^>]*>/);
  assert.ok(undoBar, '#undoBar bulunmalı');
  assert.match(undoBar[0], /\baria-live="polite"/);
  const undoBtn = html.match(/<button\b[^>]*\bid="undoBtn"[^>]*>/);
  assert.ok(undoBtn, '#undoBtn bulunmalı');
  assert.match(undoBtn[0], /\baria-label="[^"]+"/);

  assert.match(css, /\.confirmBtn\{[^}]*min-height:44px;min-width:44px/);
  assert.match(css, /#undoBtn\{[^}]*min-width:44px;min-height:44px/);
  assert.match(css, /#undoBtn:focus-visible\{[^}]*outline:/);
  assert.match(css, /\.confirmBtn\.danger\{[^}]*background:var\(--err-solid\);[^}]*color:var\(--on-accent\)/);

  // Escape, geri tuşu, odak geri dönüşü ve modal kapatma bağlantıları
  assert.match(app, /if\s*\(isConfirmOpen\(\)\)\s*\{\s*settleConfirm\(false\);\s*return true;\s*\}/);
  assert.match(app, /if\s*\(isConfirmOpen\(\)\)\s*\{\s*settleConfirm\(false\);\s*return '1';\s*\}/);
  assert.match(app, /if\s*\(\$\('#mConfirm'\)\s*&&\s*Mo\.isOpen\(\$\('#mConfirm'\)\)\)\s*return\s*\$\('#mConfirm'\);/);
  assert.match(app, /m\.id === 'mConfirm' && !confirmHiding && confirmMgr\.isOpen\(\)/);
  assert.match(app, /confirmMgr\.cancelAll\(\)/);
});

test('confirm-undo-core.js tüm paket listelerinde kayıtlıdır', () => {
  for (const f of ['scripts/build-www.js', 'sw.js', '.github/workflows/android.yml', 'index.html']) {
    assert.match(read(f), /confirm-undo-core\.js/, f);
  }
});

/* ---------- 2. Onay sheet yöneticisi (Promise, sıralama, iptal/onay) ---------- */
test('createConfirmManager: onay true, vazgeç/Escape/backdrop false döner ve çift çağrıya dayanıklıdır', async () => {
  const shown = [];
  let hideCount = 0;
  const mgr = CU.createConfirmManager({
    show: spec => shown.push(spec),
    hide: () => { hideCount++; },
  });

  const p1 = mgr.ask({ title: 'Sıfırla', message: 'Emin misin?', confirmText: 'Evet', cancelText: 'Hayır', danger: true });
  assert.equal(mgr.isOpen(), true);
  assert.deepEqual(shown[0], { title: 'Sıfırla', message: 'Emin misin?', confirmText: 'Evet', cancelText: 'Hayır', danger: true });
  assert.equal(mgr.settle(true), true);
  assert.equal(mgr.settle(false), false); // çift çözüm yok sayılır
  assert.equal(await p1, true);
  assert.equal(hideCount, 1);
  assert.equal(mgr.isOpen(), false);

  const p2 = mgr.ask('Basit soru');
  assert.equal(mgr.current().title, 'Onay');
  assert.equal(mgr.current().cancelText, 'Vazgeç');
  assert.equal(mgr.current().danger, false);
  assert.equal(mgr.settle(false), true);
  assert.equal(await p2, false);
  assert.equal(hideCount, 2);
});

test('createConfirmManager: eşzamanlı istekleri sıraya alır ve cancelAll hepsini false ile kapatır', async () => {
  const shown = [];
  let hideCount = 0;
  const mgr = CU.createConfirmManager({
    show: spec => shown.push(spec.title),
    hide: () => { hideCount++; },
  });

  const p1 = mgr.ask({ title: 'Birinci', message: 'M1' });
  const p2 = mgr.ask({ title: 'İkinci', message: 'M2' });
  assert.deepEqual(shown, ['Birinci']);
  assert.equal(mgr.pendingCount(), 2);

  mgr.settle(true);
  assert.equal(await p1, true);
  assert.deepEqual(shown, ['Birinci', 'İkinci']);
  assert.equal(mgr.pendingCount(), 1);

  const p3 = mgr.ask({ title: 'Üçüncü', message: 'M3' });
  assert.equal(mgr.cancelAll(), 2);
  assert.deepEqual(await Promise.all([p2, p3]), [false, false]);
  assert.equal(mgr.isOpen(), false);
  assert.equal(hideCount, 2);
});

/* ---------- 3. Undo kuyruğu: 4 kritik işlem + ardışık güvenlik + syncQueue uyumu ---------- */
test('Undo: (0) kitap silme regresyonu — 5 sn içinde geri alınır, süre dolunca silinir', () => {
  const clock = fakeClock();
  const committed = [], undone = [];
  const q = CU.createUndoQueue({ delay: 5000, set: clock.set, clear: clock.clear });

  q.add('book:b1', {
    label: 'Silindi',
    hiddenKeys: ['book:b1'],
    commitOnReplace: true,
    commit: () => committed.push('b1'),
    undo: () => undone.push('b1'),
  });
  assert.equal(q.has('book:b1'), true);
  clock.tick(3000);
  q.undo();
  assert.equal(q.has('book:b1'), false);
  assert.deepEqual(undone, ['b1']);
  clock.tick(5000);
  assert.deepEqual(committed, []);

  // Süre bitimi kalıcı siler
  q.add('book:b2', {
    label: 'Silindi',
    hiddenKeys: ['book:b2'],
    commitOnReplace: true,
    commit: () => committed.push('b2'),
    undo: () => undone.push('b2'),
  });
  clock.tick(5000);
  assert.deepEqual(committed, ['b2']);
  assert.equal(q.has('book:b2'), false);
});

test('Undo: (a) ayarları varsayılana sıfırlama önceki tüm tercihleri eksiksiz geri yükler', () => {
  const clock = fakeClock();
  const q = CU.createUndoQueue({ delay: 5000, set: clock.set, clear: clock.clear });
  const DEF = Settings.createDefaults(false);
  const prefs = { ...DEF, theme: 'dark', font: 'lora', size: 22.5, line: 1.8, bw: true, homeView: 'spine', readingReminderDays: [1, 3, 5] };
  const snap = CU.clonePrefs(prefs);

  // Sıfırla
  Object.assign(prefs, CU.clonePrefs(DEF));
  prefs.readingReminderDays.push(7); // snap etkilenmemeli
  assert.equal(prefs.theme, DEF.theme);
  assert.equal(prefs.font, DEF.font);

  q.add('prefs:reset', {
    label: 'Ayarlar sıfırlandı',
    hideKey: false,
    commit: () => {},
    undo: () => {
      for (const k of Object.keys(prefs)) delete prefs[k];
      Object.assign(prefs, CU.clonePrefs(snap));
    },
  });

  clock.tick(2500);
  q.undo();
  assert.equal(prefs.theme, 'dark');
  assert.equal(prefs.font, 'lora');
  assert.equal(prefs.size, 22.5);
  assert.equal(prefs.line, 1.8);
  assert.equal(prefs.bw, true);
  assert.equal(prefs.homeView, 'spine');
  assert.deepEqual(prefs.readingReminderDays, [1, 3, 5]);
});

test('Undo: (b) vurgu/yer imi/not silme kaydı tüm alanlarıyla geri yükler ve syncQueue ile çelişmez', async () => {
  const clock = fakeClock();
  const storage = memStorage();
  const sent = [];
  const syncQueue = S.createQueue({
    storage,
    account: () => 'https://sync.example|u',
    send: async e => { sent.push(e); return { ok: true, status: 200 }; },
  });
  const q = CU.createUndoQueue({ delay: 5000, set: clock.set, clear: clock.clear });
  const db = new Map();

  const hl = {
    id: 'hl-1', remoteId: 'srv-hl-1', type: 'hl', bookId: 'b1',
    cfi: 'epubcfi(/6/4!/4/2/1:0,/4/2/1:14)', color: '#6ec49c',
    text: 'Önemli pasaj', note: 'Kişisel not', date: 1700000000000,
    pct: 0.35, spine: 2, mod: 1700000001000, srv: { para: 4, start_offset: 2 },
  };
  db.set(hl.id, hl);
  const snap = CU.snapshotSaved(hl);

  // Daha önce çevrimdışı kalmış bir silme varsa bile geri almada temizlenebilmeli
  syncQueue.put('clip', 'doc1', S.serverId(hl), { id: S.serverId(hl), deleted: 1 });
  assert.equal(syncQueue.pending('clip', 'doc1').deleted.has('srv-hl-1'), true);

  q.add('saved:' + hl.id, {
    label: 'Vurgu silindi',
    hiddenKeys: ['saved:' + hl.id],
    commitOnReplace: true,
    commit: () => {
      syncQueue.put('clip', 'doc1', S.serverId(snap), S.clipPayload(snap, true));
      db.delete(snap.id);
    },
    undo: () => {
      syncQueue.remove('clip', 'doc1', S.serverId(snap));
      db.set(snap.id, CU.snapshotSaved(snap));
    },
  });

  assert.equal(q.has('saved:hl-1'), true);
  // 5 sn dolmadan geri al
  clock.tick(2000);
  q.undo();

  assert.equal(q.has('saved:hl-1'), false);
  assert.equal(syncQueue.pending('clip', 'doc1').deleted.has('srv-hl-1'), false);
  assert.equal(syncQueue.size(), 0);
  assert.deepEqual(db.get('hl-1'), hl);

  // Çoklu yer işareti (hiddenKeys) tek adımda gizlenir ve geri alınır
  const m1 = { id: 'm1', type: 'mark', bookId: 'b1', cfi: 'epubcfi(/6/2!/4/2)', text: 'Sayfa 1', pct: 0.1, date: 1700000002000 };
  const m2 = { id: 'm2', type: 'mark', bookId: 'b1', cfi: 'epubcfi(/6/2!/4/4)', text: 'Sayfa 1b', pct: 0.11, date: 1700000003000 };
  db.set('m1', m1); db.set('m2', m2);

  q.add('saved-marks:m1,m2', {
    label: 'Yer işaretleri kaldırıldı',
    hiddenKeys: ['saved:m1', 'saved:m2'],
    commitOnReplace: true,
    commit: () => {
      for (const m of [m1, m2]) {
        syncQueue.put('mark', 'doc1', m.id, { id: m.id, deleted: 1 });
        db.delete(m.id);
      }
    },
    undo: () => {
      for (const m of [m1, m2]) {
        syncQueue.remove('mark', 'doc1', m.id);
        db.set(m.id, CU.snapshotSaved(m));
      }
    },
  });

  assert.equal(q.has('saved:m1'), true);
  assert.equal(q.has('saved:m2'), true);
  assert.equal(syncQueue.size(), 0); // 5 sn dolmadan kuyruğa silme yazılmaz

  clock.tick(5000); // süre dolunca kalıcı silinir ve kuyruğa yazılır
  assert.equal(db.has('m1'), false);
  assert.equal(db.has('m2'), false);
  assert.deepEqual([...syncQueue.pending('mark', 'doc1').deleted].sort(), ['m1', 'm2']);
});

test('Undo: (c) raf durumu (Bitirildi/Okunuyor) ve kategori/seri değişikliklerini önceki haline döndürür', () => {
  const book = {
    id: 'b1', title: 'Kürk Mantolu Madonna', author: 'Sabahattin Ali',
    pct: 0.42, posAt: 1700000000000, done: false, finishedAt: null,
    syncBase: { a: 'https://sync.example|u', pct: 0.42, t: 1700000000000 },
    genres: ['Roman', 'Klasik'], series: 'Türk Klasikleri', seriesIndex: '1',
  };

  // 1) Raf/durum değişikliği (Bitirildi -> pct 1 ve posAt değişir; geri alınca 0.42 ve syncBase aynen döner)
  const shelfSnap = CU.snapshotBookShelf(book);
  book.done = true;
  book.finishedAt = 1700000500000;
  book.pct = 1;
  book.posAt = 1700000500000;
  CU.restoreBookShelf(book, shelfSnap);
  assert.equal(book.done, false);
  assert.equal(book.finishedAt, null);
  assert.equal(book.pct, 0.42);
  assert.equal(book.posAt, 1700000000000);
  assert.deepEqual(book.syncBase, { a: 'https://sync.example|u', pct: 0.42, t: 1700000000000 });

  // 2) Kategori/seri değişikliği geri alınınca okuma konumu korunur
  const metaSnap = CU.snapshotBookMeta(book);
  book.genres = ['Deneme'];
  book.series = 'Başka Seri';
  book.seriesIndex = '9';
  // Arada okuma ilerlemesi güncellenmiş olsa bile ezilmemeli
  book.pct = 0.55;
  book.posAt = 1700000900000;
  CU.restoreBookMeta(book, metaSnap);
  assert.deepEqual(book.genres, ['Roman', 'Klasik']);
  assert.equal(book.series, 'Türk Klasikleri');
  assert.equal(book.seriesIndex, '1');
  assert.equal(book.pct, 0.55);
  assert.equal(book.posAt, 1700000900000);
});

test('Undo: ardışık işlemler çakışmaz, commitOnReplace eski silmeyi kesinleştirir ve flush hataları yalıtır', async () => {
  const clock = fakeClock();
  const log = [];
  const errors = [];
  const q = CU.createUndoQueue({
    delay: 5000,
    set: clock.set,
    clear: clock.clear,
    onError: e => errors.push(e.message),
  });

  q.add('book:a', { label: 'Silindi', commitOnReplace: true, commit: () => log.push('commit:book:a'), undo: () => log.push('undo:book:a') });
  clock.tick(1000);
  q.add('prefs:reset', { label: 'Ayarlar sıfırlandı', hideKey: false, commit: () => log.push('commit:prefs'), undo: () => log.push('undo:prefs') });
  clock.tick(1000);
  q.add('book:shelf:b', { label: 'Bitirildi', hideKey: false, commit: () => log.push('commit:shelf'), undo: () => log.push('undo:shelf') });

  assert.equal(q.last().key, 'book:shelf:b');
  q.undo(); // shelf geri alınır
  assert.equal(q.last().key, 'prefs:reset');
  q.undo(); // prefs geri alınır
  assert.equal(q.last().key, 'book:a');

  // book:a 3 sn daha sonra kendi zamanlayıcısında kesinleşir
  clock.tick(3000);
  assert.deepEqual(log, ['undo:shelf', 'undo:prefs', 'commit:book:a']);

  // Aynı anahtar commitOnReplace ile yenilenirse önceki silme kesinleşir
  q.add('saved:x', { label: 'Vurgu 1', commitOnReplace: true, commit: () => log.push('commit:x1'), undo: () => log.push('undo:x1') });
  q.add('saved:x', { label: 'Vurgu 2', commitOnReplace: true, commit: () => log.push('commit:x2'), undo: () => log.push('undo:x2') });
  assert.ok(log.includes('commit:x1'));

  // flush: bir commit hata atsa bile diğeri tamamlanır
  q.add('broken', { label: 'Bozuk', commit: () => { throw new Error('boom'); }, undo: () => {} });
  await q.flush();
  assert.ok(log.includes('commit:x2'));
  assert.deepEqual(errors, ['boom']);
  assert.equal(q.size(), 0);
});
