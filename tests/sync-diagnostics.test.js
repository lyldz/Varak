'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const S = require('../sync-core.js');
const appSrc = read('app.js');

const SENTINELS = [
  'GIZLI_KITAP_ADI_42',
  'GIZLI_MD5_0123456789abcdef0123456789abcdef',
  'GIZLI_DOSYA_YOLU_/root/kitaplar/gizli.epub',
  'GIZLI_CFI_epubcfi(/6/4!/4/2[gizli]:5)',
  'https://gizli-sunucu.example/opds',
  'GIZLI_KULLANICI_ORNEK',
  'GIZLI_EPOSTA@example.test',
  'GIZLI_TOKEN_ABC123',
  'GIZLI_PAROLA_XYZ789',
  'GIZLI_HEADER_x-auth-key:abc',
];

function memoryStorage() {
  const data = new Map();
  return {
    data,
    get length() { return data.size; },
    key: i => [...data.keys()][i] ?? null,
    getItem: k => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { data.set(k, String(v)); },
    removeItem: k => { data.delete(k); },
  };
}

function dirtyDiag(extra = {}) {
  return {
    v: 99,
    lastOkAt: 1700000000000,
    title: SENTINELS[0],
    bookId: SENTINELS[1],
    md5: SENTINELS[1],
    filename: SENTINELS[2],
    filePath: SENTINELS[2],
    cfi: SENTINELS[3],
    progress: SENTINELS[3],
    url: SENTINELS[4],
    server: SENTINELS[4],
    username: SENTINELS[5],
    email: SENTINELS[6],
    token: SENTINELS[7],
    password: SENTINELS[8],
    header: SENTINELS[9],
    ...extra,
    lastError: {
      at: 1700000001000,
      operation: 'position',
      category: 'http',
      status: 503,
      books: 2,
      title: SENTINELS[0],
      bookId: SENTINELS[1],
      cfi: SENTINELS[3],
      url: SENTINELS[4],
      username: SENTINELS[5],
      token: SENTINELS[7],
      password: SENTINELS[8],
      header: SENTINELS[9],
      ...(extra.lastError || {}),
    },
  };
}

function assertNoSentinels(text) {
  for (const s of SENTINELS) assert.equal(text.includes(s), false, `gizli veri özete sızdı: ${s}`);
  assert.doesNotMatch(text, /gizli-sunucu|GIZLI|x-auth-key/i);
}

test('eşitleme tanı özeti zorunlu alanları yalnız gizlilik korumalı değerlerle taşır', () => {
  const out = S.formatSyncSummary(S.sanitizeSyncDiag(dirtyDiag()), { backend: 'crosspoint', appVersion: 'v108.08' });
  const lines = out.split('\n');
  assert.equal(lines[0], 'Varak eşitleme tanı özeti');
  assert.equal(lines[1], 'Uygulama sürümü: v108.08');
  assert.equal(lines[2], 'Eşitleme arka ucu: CrossPoint');
  assert.equal(lines[3], 'Son başarılı eşitleme: 2023-11-14T22:13:20.000Z');
  assert.equal(lines[4], 'Son hata türü: konum · HTTP hatası');
  assert.equal(lines[5], 'HTTP durum sınıfı: 5xx');
  assert.equal(lines[6], 'Etkilenen kitap sayısı: 2');
  assert.equal(lines.length, 7);
  assertNoSentinels(out);
});

test('gizlilik kanıtı: kirli kayıt, uydurma alanlar, sentinel değerler ve uydurma seçenekler özete asla girmez', () => {
  const raw = dirtyDiag({
    lastError: {
      operation: SENTINELS[0],
      category: SENTINELS[4],
      status: SENTINELS[7],
      books: SENTINELS[8],
    },
  });
  // Ham nesne kirli; sanitize yalnız beyaz listeyi, format ise yalnız sabit etiketleri kullanır.
  const clean = S.sanitizeSyncDiag(raw);
  assert.deepEqual(Object.keys(clean).sort(), ['lastError', 'lastOkAt', 'v']);
  assert.deepEqual(Object.keys(clean.lastError).sort(), ['at', 'books', 'category', 'operation', 'status']);
  assert.equal(clean.lastError.operation, 'general');
  assert.equal(clean.lastError.category, 'unknown');
  assert.equal(clean.lastError.status, 0);
  assert.equal(clean.lastError.books, 0);
  assert.deepEqual(clean, S.sanitizeSyncDiag(clean));

  const out = S.formatSyncSummary(raw, {
    backend: SENTINELS[4],
    appVersion: `${SENTINELS[7]} ${SENTINELS[8]} ${SENTINELS[9]}`,
  });
  const out2 = S.formatSyncSummary(dirtyDiag(), { backend: 'crosspoint', appVersion: '108.08' });
  assertNoSentinels(out);
  assertNoSentinels(out2);
  assert.match(out, /Eşitleme arka ucu: Yok/);
  assert.match(out, /Uygulama sürümü: bilinmiyor/);
  assert.match(out, /Son hata türü: genel · bilinmeyen/);
  assert.match(out, /HTTP durum sınıfı: yok/);
  assert.match(out, /Etkilenen kitap sayısı: 0/);
  // Boş/bozuk kayıt da güvenli varsayılan üretir.
  for (const bad of [null, undefined, 'metin', 42, [], { lastError: 'x', lastOkAt: 'bozuk' }]) {
    const summary = S.formatSyncSummary(bad, { backend: 'none', appVersion: '108.08' });
    assert.match(summary, /Son başarılı eşitleme: yok/);
    assert.match(summary, /Son hata türü: yok/);
    assert.match(summary, /HTTP durum sınıfı: yok/);
    assert.match(summary, /Etkilenen kitap sayısı: 0/);
    assertNoSentinels(summary);
  }
});

test('hata kategorileri, arka uçlar ve HTTP durum sınıfları sabit eşlemeyle yazılır', () => {
  const cases = [
    [{ operation: 'position', category: 'auth', status: 401, books: 3 }, 'konum · kimlik doğrulama', '4xx', '3'],
    [{ operation: 'rating', category: 'network', status: 0, books: 1 }, 'puan · ağ / sunucuya ulaşılamadı', 'yok', '1'],
    [{ operation: 'annotations', category: 'unsupported', status: 501, books: 1 }, 'not/yer işareti · sunucu desteklemiyor', '5xx', '1'],
    [{ operation: 'annotations', category: 'queue', status: 0, books: 2 }, 'not/yer işareti · kuyrukta bekleyen değişiklik', 'yok', '2'],
    [{ operation: 'rating', category: 'invalid', status: 302, books: 0 }, 'puan · geçersiz veri', '3xx', '0'],
    [{ operation: '??', category: '??', status: 999, books: -5 }, 'genel · bilinmeyen', 'yok', '0'],
  ];
  for (const [err, type, cls, books] of cases) {
    const out = S.formatSyncSummary({ lastOkAt: 0, lastError: err }, { backend: 'crosspoint', appVersion: '108.08' });
    assert.ok(out.includes(`Son hata türü: ${type}`), out);
    assert.ok(out.includes(`HTTP durum sınıfı: ${cls}`), out);
    assert.ok(out.includes(`Etkilenen kitap sayısı: ${books}`), out);
  }
  for (const [backend, label] of [['crosspoint', 'CrossPoint'], ['bookorbit', 'BookOrbit'], ['none', 'Yok'], ['bilinmeyen', 'Yok']]) {
    const out = S.formatSyncSummary({ lastOkAt: 0, lastError: null }, { backend, appVersion: '108.08' });
    assert.ok(out.includes(`Eşitleme arka ucu: ${label}`), out);
  }
  assert.equal(S.statusClass(200), '2xx');
  assert.equal(S.statusClass(401), '4xx');
  assert.equal(S.statusClass(503), '5xx');
  assert.equal(S.statusClass(0), 'yok');
  assert.equal(S.statusClass(NaN), 'yok');
});

test('createSyncDiag: ok/fail yalnız beyaz listeyi yazar, ok({ clearError }) hatayı temizler, bozuk depo çökmez', () => {
  const storage = memoryStorage();
  let clock = 1700000000000;
  const diag = S.createSyncDiag({ storage, now: () => clock });
  assert.equal(diag.key, 'varak.syncDiag');
  assert.deepEqual(diag.read(), { v: 1, lastOkAt: 0, lastError: null });

  diag.ok();
  assert.equal(diag.read().lastOkAt, 1700000000000);
  assert.equal(diag.read().lastError, null);

  clock = 1700000005000;
  const dirty = dirtyDiag().lastError;
  diag.fail(dirty);
  assert.deepEqual(diag.read().lastError, {
    at: 1700000005000, operation: 'position', category: 'http', status: 503, books: 2,
  });
  const rawStored = storage.getItem('varak.syncDiag');
  assertNoSentinels(rawStored);
  assert.deepEqual(Object.keys(JSON.parse(rawStored)).sort(), ['lastError', 'lastOkAt', 'v']);
  assert.deepEqual(Object.keys(JSON.parse(rawStored).lastError).sort(), ['at', 'books', 'category', 'operation', 'status']);

  // Başarılı tek bir işlem son hatayı kendiliğinden silmez; tam eşitleme clearError ile temizler.
  clock = 1700000010000;
  diag.ok();
  assert.equal(diag.read().lastOkAt, 1700000010000);
  assert.equal(diag.read().lastError.category, 'http');
  diag.ok({ clearError: true });
  assert.equal(diag.read().lastError, null);
  assert.equal(diag.read().lastOkAt, 1700000010000);

  storage.setItem('varak.syncDiag', '{bozuk json');
  assert.deepEqual(diag.read(), { v: 1, lastOkAt: 0, lastError: null });
  diag.reset();
  assert.equal(storage.getItem('varak.syncDiag'), null);

  const brokenStorage = { getItem() { throw new Error('kapalı'); }, setItem() { throw new Error('kapalı'); }, removeItem() { throw new Error('kapalı'); } };
  const broken = S.createSyncDiag({ storage: brokenStorage, now: () => 123 });
  assert.equal(broken.ok(), false);
  assert.equal(broken.fail({ operation: 'position', category: 'http', status: 500, books: 1 }), false);
  assert.deepEqual(broken.read(), { v: 1, lastOkAt: 0, lastError: null });
  assert.doesNotThrow(() => broken.reset());
});

test('kuyruk bookCount yalnız kitap sayısını verir, belge kimliği/parola döndürmez', () => {
  const storage = memoryStorage();
  const q = S.createQueue({ storage, send: async () => ({ ok: true, status: 200 }), account: () => 'hesap|kullanici' });
  q.put('mark', 'GIZLI_MD5_0123456789abcdef0123456789abcdef', 'm1', { id: 'm1' });
  q.put('clip', 'GIZLI_MD5_0123456789abcdef0123456789abcdef', 'c1', { id: 'c1' });
  q.put('mark', 'GIZLI_MD5_ikinci', 'm2', { id: 'm2' });
  q.put('session', '', 's1', { id: 's1' }); // belgesiz oturum sayılmaz
  assert.equal(q.size(), 4);
  assert.equal(q.bookCount(), 2);
  assert.equal(typeof q.bookCount(), 'number');
});

test('app.js tanı kaydı: kirli olaydan yalnız sayım/tür/statü yazar, arka uç ve sürüm özete girer', () => {
  const start = appSrc.indexOf('/* ---------- Eşitleme tanı kaydı (gizlilik korumalı) ---------- */');
  const end = appSrc.indexOf("window.addEventListener('online'", start);
  assert.ok(start > 0 && end > start, 'app.js tanı bloğu bulunamadı');
  const block = appSrc.slice(start, end);
  const storage = memoryStorage();
  let syncConfigured = true;
  const ctx = {
    VarakSync: S,
    localStorage: storage,
    syncOn: () => syncConfigured,
    conn: { sync: SENTINELS[4], syncUser: SENTINELS[5], syncPass: SENTINELS[8], opds: '' },
    INSTALLED_VERSION: '108.08',
    $: () => null,
    navigator: {},
    document: {},
  };
  vm.createContext(ctx);
  vm.runInContext(block + '\nthis.api = { syncDiag, syncDiagBackend, syncDiagSummary, syncDiagSafe, refreshSyncDiagUi };', ctx);

  ctx.api.syncDiagSafe(dirtyDiag().lastError);
  const raw = storage.getItem(S.DIAG_KEY);
  assertNoSentinels(raw);
  const summary = ctx.api.syncDiagSummary();
  assertNoSentinels(summary);
  assert.match(summary, /Uygulama sürümü: v108\.08/);
  assert.match(summary, /Eşitleme arka ucu: CrossPoint/);
  assert.match(summary, /Son hata türü: konum · HTTP hatası/);
  assert.match(summary, /HTTP durum sınıfı: 5xx/);
  assert.match(summary, /Etkilenen kitap sayısı: 2/);

  syncConfigured = false;
  ctx.conn.opds = SENTINELS[4];
  const orbitSummary = ctx.api.syncDiagSummary();
  assertNoSentinels(orbitSummary);
  assert.match(orbitSummary, /Eşitleme arka ucu: BookOrbit/);
  ctx.conn.opds = '';
  assert.match(ctx.api.syncDiagSummary(), /Eşitleme arka ucu: Yok/);

  ctx.api.syncDiagSafe({ ok: true, clearError: true });
  const clean = ctx.api.syncDiagSummary();
  assert.match(clean, /Son başarılı eşitleme: \d{4}-\d{2}-\d{2}T/);
  assert.match(clean, /Son hata türü: yok/);
  assert.match(clean, /HTTP durum sınıfı: yok/);
  assert.match(clean, /Etkilenen kitap sayısı: 0/);
  assertNoSentinels(clean);
});

test('app.js sözleşmesi: tanı ekranı, kopyalama düğmesi ve zorunlu olay kayıtları bağlıdır', () => {
  assert.match(appSrc, /const syncDiag = VarakSync\.createSyncDiag\(\{ storage: localStorage \}\);/);
  assert.match(appSrc, /VarakSync\.formatSyncSummary\(syncDiag\.read\(\), \{ backend: syncDiagBackend\(\), appVersion: version \}\)/);
  assert.match(appSrc, /const syncDiagBackend = \(\) => \(syncOn\(\) \? 'crosspoint' : conn\.opds \? 'bookorbit' : 'none'\);/);
  assert.match(appSrc, /id="orbDiagText" class="orbDiagText">\$\{escHtml\(diagText\)\}<\/pre>/);
  assert.match(appSrc, /id="orbDiagCopy" class="orbPrimaryBtn orbDiagCopy">Özeti Kopyala<\/button>/);
  assert.match(appSrc, /Kitap adı, kimlik, konum, sunucu ve hesap bilgisi içermez\./);
  assert.match(appSrc, /await copyPlainText\(syncDiagSummary\(\)\);/);
  assert.match(appSrc, /navigator\.clipboard\.writeText\(text\)/);
  assert.match(appSrc, /document\.execCommand\('copy'\)/);
  for (const operation of ['position', 'rating', 'annotations']) {
    assert.ok(appSrc.includes(`operation: '${operation}'`), `${operation} tanı kaydı bağlı olmalı`);
  }
  assert.match(appSrc, /syncDiagSafe\(\{ ok: true, clearError: true \}\);/);
  // Özet ekranı mevcut sunucu/kullanıcı adı/kitap alanlarını tanı bloğuna koymaz.
  assert.doesNotMatch(appSrc, /formatSyncSummary\([^)]*(conn\.sync|conn\.syncUser|conn\.opds|\.title|\.cfi|bookId|syncPass)/);
  const css = read('style.css');
  assert.match(css, /\.orbDiagText\{[^}]*font-size:11\.5px/);
  assert.match(css, /\.orbDiagText\{[^}]*background:var\(--soft\)[^}]*\}/);
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /\.orbDiag(?:Text|Head|Copy)[^{]*\{[^}]*#[0-9a-fA-F]{3,8}/);
});
