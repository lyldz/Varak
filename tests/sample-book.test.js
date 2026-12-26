'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const Sample = require('../sample-book-core.js');
const Sync = require('../sync-core.js');
const CU = require('../confirm-undo-core.js');
const Wipe = require('../data-wipe-core.js');
const ZipGuard = require('../lib/foliate/zip-guard.js');
const Settings = require('../settings-core.js');

const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

function memStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    get length() { return m.size; },
    key: i => [...m.keys()][i] ?? null,
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
    keys: () => [...m.keys()].sort(),
  };
}

function fakeClock() {
  let now = 0, seq = 0;
  const timers = new Map();
  return {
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

// Harici bağımlılık olmadan EPUB ZIP yerel girişlerini ayrıştırır
function parseZipEntries(buf) {
  const entries = [];
  let offset = 0;
  while (offset + 30 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const compression = buf.readUInt16LE(offset + 8);
    const compressedSize = buf.readUInt32LE(offset + 18);
    const uncompressedSize = buf.readUInt32LE(offset + 22);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const filename = buf.subarray(nameStart, nameStart + nameLen).toString('utf8');
    const dataStart = nameStart + nameLen + extraLen;
    const raw = buf.subarray(dataStart, dataStart + compressedSize);
    const data = compression === 0 ? raw : zlib.inflateRawSync(raw);
    entries.push({ filename, compression, compressedSize, uncompressedSize, directory: filename.endsWith('/'), data });
    offset = dataStart + compressedSize;
  }
  return entries;
}

/* ---------- 1. Örnek EPUB geçerlilik, boyut (< 30 KB) ve özgün Türkçe içerik ---------- */
test('assets/sample-tr.epub 30 KB altındadır, geçerli EPUB/ZIP yapısındadır ve özgün Türkçe bölümler içerir', () => {
  const epubPath = path.join(ROOT, Sample.ASSET_PATH);
  assert.ok(fs.existsSync(epubPath), `${Sample.ASSET_PATH} dosyası bulunmalı`);
  const buf = fs.readFileSync(epubPath);
  assert.ok(buf.length > 2048, `EPUB beklenenden küçük: ${buf.length} bayt`);
  assert.ok(buf.length < Sample.MAX_BYTES, `EPUB 30 KB sınırını aşıyor: ${buf.length} bayt`);

  const entries = parseZipEntries(buf);
  assert.ok(entries.length >= 10, `Yetersiz ZIP girişi: ${entries.length}`);

  // EPUB şartnamesi: mimetype ilk giriş, sıkıştırılmamış ve tam değerinde olmalı
  assert.equal(entries[0].filename, 'mimetype');
  assert.equal(entries[0].compression, 0);
  assert.equal(entries[0].data.toString('utf8'), 'application/epub+zip');

  // ZipGuard tavanlarını geçtiğini doğrula
  const guardStats = ZipGuard.validateEntries(entries);
  assert.equal(guardStats.entryCount, entries.length);

  const byName = new Map(entries.map(e => [e.filename, e.data.toString('utf8')]));
  for (const req of [
    'META-INF/container.xml',
    'OEBPS/content.opf',
    'OEBPS/nav.xhtml',
    'OEBPS/style.css',
    'OEBPS/cover.svg',
    'OEBPS/cover.xhtml',
    'OEBPS/kunye.xhtml',
    'OEBPS/bolum1.xhtml',
    'OEBPS/bolum2.xhtml',
    'OEBPS/bolum3.xhtml',
  ]) {
    assert.ok(byName.has(req), `EPUB içinde zorunlu dosya eksik: ${req}`);
  }

  assert.match(byName.get('META-INF/container.xml'), /OEBPS\/content\.opf/);
  const opf = byName.get('OEBPS/content.opf');
  assert.match(opf, /<dc:language>tr<\/dc:language>/);
  assert.match(opf, /<dc:title>Kâğıdın Sessizliği<\/dc:title>/);
  assert.match(opf, /properties="cover-image"/);
  assert.match(opf, /name="varak:sample"\s+content="1"/);

  const nav = byName.get('OEBPS/nav.xhtml');
  assert.match(nav, /epub:type="toc"/);
  for (const href of ['cover.xhtml', 'kunye.xhtml', 'bolum1.xhtml', 'bolum2.xhtml', 'bolum3.xhtml']) {
    assert.ok(nav.includes(href), `nav.xhtml içinde ${href} bağlantısı olmalı`);
  }

  // Türkçe karakterler ve anlamlı okuma uzunluğu (okuma süresi / sayfa çevirme için yeterli)
  const chapterText = ['OEBPS/bolum1.xhtml', 'OEBPS/bolum2.xhtml', 'OEBPS/bolum3.xhtml']
    .map(f => byName.get(f).replace(/<[^>]+>/g, ' '))
    .join(' ');
  const words = chapterText.trim().split(/\s+/).filter(Boolean);
  assert.ok(words.length >= 600, `Bölümler en az 600 sözcük içermeli (bulunan: ${words.length})`);
  for (const ch of ['ç', 'ğ', 'ı', 'İ', 'ö', 'ş', 'ü', 'â']) {
    assert.ok(chapterText.includes(ch), `Türkçe metin '${ch}' harfini içermeli`);
  }
  // Güvenlik: script/dış kaynak yok
  for (const [name, content] of byName) {
    if (name.endsWith('.xhtml') || name.endsWith('.svg')) {
      assert.doesNotMatch(content, /<script\b/i, `${name} içinde script olmamalı`);
    }
  }
});

/* ---------- 2. Boş kitaplık önerisi, dismissed bayrağı ve Tüm Verimi Sil ---------- */
test('boş kitaplıkta öneri görünür; kitap varken, bekleyen silmede veya dismissed iken gizlenir', () => {
  const storage = memStorage();
  assert.equal(Sample.shouldOfferSample({ books: [], storage }), true);
  assert.equal(Sample.shouldOfferSample({ books: [{ id: 'b1' }], storage }), false);
  assert.equal(Sample.shouldOfferSample({ books: [], storage, pendingSampleDelete: true }), false);

  assert.equal(Sample.isDismissed(storage), false);
  assert.equal(Sample.markDismissed(storage), true);
  assert.equal(storage.getItem(Sample.DISMISSED_KEY), '1');
  assert.equal(Sample.isDismissed(storage), true);
  assert.equal(Sample.shouldOfferSample({ books: [], storage }), false);
});

test('varak.sampleDismissed "Tüm verimi sil" ile temizlenir', async () => {
  const local = memStorage({ [Sample.DISMISSED_KEY]: '1', 'baska.uygulama': 'koru' });
  const session = memStorage();
  Wipe.begin(local);
  const res = await Wipe.run({
    local,
    session,
    deleteDb: async () => {},
    clearSecrets: async () => true,
    stopNative: () => {},
  });
  assert.equal(res.ok, true);
  assert.equal(Sample.isDismissed(local), false);
  assert.equal(local.getItem('baska.uygulama'), 'koru');
});

/* ---------- 3. Silme + 5 sn Undo (Undo'da dismissed yazılmaz, kesin silmede yazılır) ---------- */
test('örnek kitap silinip 5 sn içinde geri alınırsa dismissed yazılmaz; süre dolunca yazılır', () => {
  const clock = fakeClock();
  const storage = memStorage();
  const books = [Sample.markSampleRecord({ id: 'sample-1', title: 'Kâğıdın Sessizliği' })];
  const pendingSample = new Set();

  const queue = CU.createUndoQueue({ delay: 5000, set: clock.set, clear: clock.clear });
  const startDelete = id => {
    const b = books.find(x => x.id === id);
    const wasSample = Sample.isSampleBook(b);
    if (wasSample) pendingSample.add(id);
    queue.add('book:' + id, {
      label: 'Silindi',
      commitOnReplace: true,
      commit: () => {
        pendingSample.delete(id);
        const idx = books.findIndex(x => x.id === id);
        if (idx >= 0) books.splice(idx, 1);
        if (wasSample) Sample.markDismissed(storage);
      },
      undo: () => {
        pendingSample.delete(id);
      },
    });
  };

  // İlk silme -> 2 sn sonra Undo: kitap geri döner, dismissed HÂLÂ false
  startDelete('sample-1');
  assert.equal(Sample.isDismissed(storage), false);
  assert.equal(Sample.shouldOfferSample({ books: [], storage, pendingSampleDelete: pendingSample.size > 0 }), false);
  clock.tick(2000);
  queue.undo();
  assert.equal(books.length, 1);
  assert.equal(Sample.isDismissed(storage), false);
  assert.equal(pendingSample.size, 0);

  // İkinci silme -> 5 sn dolar -> kalıcı silinir ve dismissed = '1' yazılır
  startDelete('sample-1');
  clock.tick(5000);
  assert.equal(books.length, 0);
  assert.equal(Sample.isDismissed(storage), true);
  assert.equal(Sample.shouldOfferSample({ books, storage }), false);
});

/* ---------- 4. KOSync / BookOrbit / sync-core.js yalıtımı ---------- */
test('örnek kitap (isSample/sample) sync-core.js decide, syncAll ve syncQueue dışında kalır', async () => {
  const ACCT = 'https://sync.example|u';
  const NOW = 1_800_000_000_000;
  const sampleA = Sample.markSampleRecord({ id: 's1', title: 'Kâğıdın Sessizliği', pct: 0.4, posAt: NOW });
  const sampleB = { id: 's2', sample: true, title: 'Eski Örnek', pct: 0.3, posAt: NOW };
  const normal = { id: 'n1', title: 'Normal Kitap', cfi: 'epubcfi(/6/4)', pct: 0.6, posAt: NOW };
  const remote = { percentage: 0.2, progress: 'epubcfi(/6/2)', device_id: 'OTHER', timestamp: NOW / 1000 - 600 };

  assert.equal(Sample.canSyncBook(sampleA), false);
  assert.equal(Sample.canSyncBook(sampleB), false);
  assert.equal(Sample.canSyncBook(normal), true);
  assert.deepEqual(Sample.filterSyncableBooks([sampleA, sampleB, normal]).map(b => b.id), ['n1']);

  assert.equal(Sync.decide(sampleA, remote, { account: ACCT, deviceId: 'ME' }), 'none');
  assert.equal(Sync.decide(sampleB, remote, { account: ACCT, deviceId: 'ME' }), 'none');

  const gets = [], pushed = [], saved = [], asked = [];
  const res = await Sync.syncAll({
    books: [sampleA, sampleB, normal],
    account: ACCT,
    deviceId: 'ME',
    now: () => NOW,
    getRemote: async b => { gets.push(b.id); return { ok: true, status: 200, data: remote }; },
    push: async b => { pushed.push(b.id); return { ok: true, status: 200 }; },
    save: async b => { saved.push(b.id); return true; },
    ask: async b => { asked.push(b.id); return false; },
  });
  assert.deepEqual(gets, ['n1']);
  assert.deepEqual(pushed, ['n1']);
  assert.deepEqual(saved, ['n1']);
  assert.deepEqual(asked, []);
  assert.equal(res.pushed, 1);

  const storage = memStorage();
  const q = Sync.createQueue({ storage, account: () => ACCT, send: async () => ({ ok: true, status: 200 }) });
  assert.equal(q.put('clip', 'doc-s', 'c1', { id: 'c1', text: 'deneme' }, { isSample: true }), false);
  assert.equal(q.put('mark', 'doc-s', 'm1', { id: 'm1', isSample: true }), false);
  assert.equal(q.size(), 0);
  assert.equal(storage.getItem(Sync.QUEUE_KEY), null);
});

/* ---------- 5. Paketleme, erişilebilirlik, token ve app.js kablolama denetimleri ---------- */
test('sample-book-core.js ve assets/sample-tr.epub tüm paketleme ve CI listelerinde kayıtlıdır', () => {
  for (const file of ['scripts/build-www.js', 'sw.js', '.github/workflows/android.yml', 'index.html']) {
    assert.match(read(file), /sample-book-core\.js/, `${file} içinde sample-book-core.js eksik`);
  }
  assert.match(read('sw.js'), /assets\/sample-tr\.epub/);
  assert.match(read('scripts/build-www.js'), /'assets'/);
  assert.match(read('.github/workflows/android.yml'), /assets\/\*\*/);
});

test('app.js ve style.css örnek kitap dokunma alanı, etiket, Undo ve senkron yalıtımını uygular', () => {
  assert.equal(Settings.EINK_THEME_ENABLED, false, 'E-Ink teması pasif kalmalı');

  const app = read('app.js');
  const css = read('style.css').replace(/\/\*[\s\S]*?\*\//g, '');

  // Boş kitaplık düğmesi, otomatik açılış, etiket ve Undo/dismissed bağlantıları
  assert.match(app, /sampleBtn\.id = 'emptySampleBtn'/);
  assert.match(app, /Örnek kitapla dene/);
  assert.match(app, /sampleBtn\.setAttribute\('aria-label',\s*"Örnek Türkçe kitapla Varak'ı dene"\)/);
  assert.match(app, /await openBook\(r\.id\)/);
  assert.match(app, /window\.VarakSampleBook\.markDismissed\(localStorage\)/);
  assert.match(app, /className = 'cv-sample'/);
  assert.match(app, /className = 'sp-sample'/);
  assert.match(app, /className = 'sampleTag'/);

  // KOSync / BookOrbit korumaları
  assert.match(app, /function scheduleSync\(\)\s*\{\s*if \(!syncOn\(\) \|\| !P\(\)\.autoSync \|\| isSampleBook\(cur\)\) return;/);
  assert.match(app, /function buildSyncProgressRequest\(force = false\)\s*\{\s*if \(!syncOn\(\) \|\| !cur \|\| isSampleBook\(cur\)\) return null;/);
  assert.match(app, /async function syncPush\(keep, force = false\)\s*\{\s*if \(!syncOn\(\) \|\| !cur \|\| isSampleBook\(cur\)\) return false;/);
  assert.match(app, /async function syncPull\(manual = false\)[\s\S]{0,220}if \(isSampleBook\(cur\)\)/);
  assert.match(app, /function syncClippingPush\(item, deleted = false, book = cur\)\s*\{\s*if \(!syncOn\(\) \|\| !book \|\| !item \|\| VarakSync\.isSampleBook\(book\)\) return;/);
  assert.match(app, /function syncBookmarkPush\(item, deleted = false, book = cur\)\s*\{\s*if \(!syncOn\(\) \|\| !book \|\| !item \|\| VarakSync\.isSampleBook\(book\)\) return;/);
  assert.match(app, /async function sendBookToOrbit\(id\)[\s\S]{0,160}if \(isSampleBook\(meta\)\)/);

  // Dokunma alanı (>= 44x44px) ve :focus-visible
  assert.match(css, /\.emptyAddBtn\{[^}]*min-height:44px;min-width:44px/);
  assert.match(css, /\.emptySampleBtn\{[^}]*min-height:44px;min-width:44px/);
  assert.match(css, /\.emptyAddBtn:focus-visible,\.emptySampleBtn:focus-visible\{[^}]*outline:2px solid var\(--focus-ring\)/);
});
