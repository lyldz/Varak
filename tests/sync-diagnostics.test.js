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
const ACCT = 'https://sync.example|u';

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
const readDiag = storage => {
  const raw = storage.getItem(S.DIAG_KEY);
  return raw ? JSON.parse(raw) : null;
};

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

const DIAG_START = '/* ---------- Eşitleme tanı kaydı (gizlilik korumalı) ---------- */';
function appRange(startMarker, endMarker) {
  const start = appSrc.indexOf(startMarker);
  const end = appSrc.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, `app.js bloğu bulunamadı: ${startMarker}`);
  return appSrc.slice(start, end);
}
const diagBlock = appRange(DIAG_START, "window.addEventListener('online'");
const RATING_BLOCK = appRange('/* ---------- Puan (rating): CrossPoint Sync iki yönlü eşitleme ---------- */', 'async function syncPull(manual = false)');
const SYNC_PUSH = appRange('async function syncPush(keep, force = false) {', '\n/* Not, yer imi ve okuma oturumu');
const SYNC_PULL = appRange('async function syncPull(manual = false) {', '\nasync function syncAllBooks()');
const SYNC_ALL = appRange('async function syncAllBooks() {', '\nasync function resetBookSync');
const SYNC_ANNOTATIONS = appRange('async function syncAnnotationsPull() {', '\nlet notesPull');
const SYNC_NOW = appRange('async function syncNow() {', "\n$('#syncGo').onclick");

function appWorld(extra = {}, source = '', apiCode = '') {
  const storage = extra.storage || memoryStorage();
  const ctx = {
    VarakSync: S,
    localStorage: storage,
    syncOn: () => true,
    cur: null,
    conn: { sync: '', syncUser: '', syncPass: '', opds: '' },
    INSTALLED_VERSION: '108.08',
    $: () => null,
    navigator: {},
    document: {},
    toast: () => {},
    ...extra,
  };
  vm.createContext(ctx);
  vm.runInContext(
    diagBlock +
    '\nthis.__diag = { syncDiag, syncDiagSummary, syncDiagSafe, refreshSyncDiagUi, copyPlainText, syncDiagHttpCategory, syncDiagBackend };' +
    '\n' + source + '\n' + apiCode,
    ctx,
  );
  return { ctx, storage, diag: ctx.__diag };
}

function diagWorld(extra = {}) {
  return appWorld(extra);
}

function copyWorld(options = {}) {
  const calls = { append: 0, remove: 0, focus: 0, select: 0, range: null, exec: 0, attr: null, className: null, value: null };
  const ta = {
    value: '', className: '',
    setAttribute(name, value) { calls.attr = [name, value]; },
    focus() { calls.focus++; },
    select() { calls.select++; if (options.selectThrows) throw new Error('select'); },
    setSelectionRange(a, b) { calls.range = [a, b]; },
    remove() { calls.remove++; if (options.removeThrows) throw new Error('remove'); },
  };
  const document = {
    createElement(tag) {
      assert.equal(tag, 'textarea');
      if (options.createElementThrows) throw new Error('create');
      return ta;
    },
    body: {
      appendChild(el) {
        assert.equal(el, ta);
        if (options.appendThrows) throw new Error('append');
        calls.append++;
      },
    },
    execCommand(cmd) {
      assert.equal(cmd, 'copy');
      calls.exec++;
      if (options.execThrows) throw new Error('exec');
      return options.execResult !== undefined ? options.execResult : true;
    },
  };
  const navigator = options.clipboard === undefined ? {} : { clipboard: options.clipboard };
  const w = diagWorld({ navigator, document });
  return { w, calls, ta };
}

/* ---------- Saf tanı biçimleme / gizlilik ---------- */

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
  for (const bad of [null, undefined, 'metin', 42, [], { lastError: 'x', lastOkAt: 'bozuk' }]) {
    const summary = S.formatSyncSummary(bad, { backend: 'none', appVersion: '108.08' });
    assert.match(summary, /Son başarılı eşitleme: yok/);
    assert.match(summary, /Son hata türü: yok/);
    assert.match(summary, /HTTP durum sınıfı: yok/);
    assert.match(summary, /Etkilenen kitap sayısı: 0/);
    assertNoSentinels(summary);
  }
});

test('B1: coercion nesneleri, prototip adları, atıcı getter, Symbol ve bozuk sayılar sızmaz/fırlatmaz', () => {
  const coercionOp = { [Symbol.toPrimitive]: () => 'position', secretOp: 'GIZLI_OP' };
  const coercionCat = { toString: () => 'http', secretCat: 'GIZLI_CAT' };
  const stringOp = new String('position'); stringOp.secret = 'GIZLI_STR_OP';
  const stringCat = new String('http'); stringCat.secret = 'GIZLI_STR_CAT';
  const prefix = { valueOf: () => 'http', secretVal: 'GIZLI_VAL' };

  const clean = S.sanitizeSyncDiag({
    lastOkAt: 1700000000000,
    lastError: { operation: coercionOp, category: coercionCat, status: 503, books: 1 },
  });
  assert.deepEqual(clean, { v: 1, lastOkAt: 1700000000000, lastError: { at: 0, operation: 'general', category: 'unknown', status: 503, books: 1 } });
  assert.equal(JSON.stringify(clean).includes('GIZLI'), false);

  const cleanStr = S.sanitizeSyncDiag({ lastError: { operation: stringOp, category: stringCat, status: 503, books: 1 } });
  assert.equal(cleanStr.lastError.operation, 'general');
  assert.equal(cleanStr.lastError.category, 'unknown');
  assert.equal(JSON.stringify(cleanStr).includes('GIZLI'), false);

  const cleanPrefix = S.sanitizeSyncDiag({ lastError: { operation: prefix, category: prefix, status: prefix, books: prefix, at: prefix } });
  assert.deepEqual(cleanPrefix.lastError, { at: 0, operation: 'general', category: 'unknown', status: 0, books: 0 });
  assert.equal(JSON.stringify(cleanPrefix).includes('GIZLI'), false);

  // Depolanan JSON da yalnız beyaz liste taşır.
  const storage = memoryStorage();
  const d = S.createSyncDiag({ storage, now: () => 1700000000000 });
  assert.equal(d.fail({ operation: coercionOp, category: coercionCat, status: 503, books: 1 }), true);
  const rawStored = storage.getItem(S.DIAG_KEY);
  assert.equal(rawStored.includes('GIZLI'), false);
  assert.equal(rawStored.includes('secretOp'), false);
  assert.equal(rawStored.includes('secretCat'), false);
  assert.deepEqual(JSON.parse(rawStored), {
    v: 1, lastOkAt: 0,
    lastError: { at: 1700000000000, operation: 'general', category: 'unknown', status: 503, books: 1 },
  });
  assert.deepEqual(Object.keys(JSON.parse(rawStored).lastError).sort(), ['at', 'books', 'category', 'operation', 'status']);
  const stStr = memoryStorage();
  S.createSyncDiag({ storage: stStr, now: () => 2 }).fail({ operation: stringOp, category: stringCat, status: 500, books: 1 });
  assert.deepEqual(JSON.parse(stStr.getItem(S.DIAG_KEY)).lastError, {
    at: 2, operation: 'general', category: 'unknown', status: 500, books: 1,
  });
  assert.equal(stStr.getItem(S.DIAG_KEY).includes('GIZLI'), false);
  const strSummary = S.formatSyncSummary({}, { backend: new String('crosspoint'), appVersion: new String('108.08') });
  assert.match(strSummary, /Eşitleme arka ucu: Yok/);
  assert.match(strSummary, /Uygulama sürümü: bilinmiyor/);

  // Prototip adlı değerler tablo anahtarı sayılmaz; özet/arka uç/sürüm olarak da kabul edilmez.
  for (const name of ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty']) {
    const c = S.sanitizeSyncDiag({ lastError: { operation: name, category: name, status: 500, books: 1 } });
    assert.equal(c.lastError.operation, 'general');
    assert.equal(c.lastError.category, 'unknown');
    const summary = S.formatSyncSummary(
      { lastOkAt: 0, lastError: { operation: name, category: name, status: 500, books: 1 } },
      { backend: name, appVersion: name },
    );
    assert.match(summary, /Eşitleme arka ucu: Yok/);
    assert.match(summary, /Uygulama sürümü: bilinmiyor/);
    assert.match(summary, /Son hata türü: genel · bilinmeyen/);
    assert.equal(summary.includes(name), false);
  }
  assert.equal(Object.prototype.polluted, undefined);

  // Symbol, null/NaN/Infinity, atıcı valueOf/toPrimitive ve bozuk değerler.
  const throwingValueOf = { valueOf() { throw new Error('valueOf'); } };
  const throwingPrimitive = { [Symbol.toPrimitive]() { throw new Error('primitive'); } };
  const badValues = [Symbol('GIZLI_SYM'), null, undefined, NaN, Infinity, -Infinity, throwingValueOf, throwingPrimitive];
  for (const v of badValues) {
    const c = S.sanitizeSyncDiag({ lastOkAt: v, lastError: { at: v, operation: v, category: v, status: v, books: v } });
    assert.deepEqual(c, { v: 1, lastOkAt: 0, lastError: { at: 0, operation: 'general', category: 'unknown', status: 0, books: 0 } });
    assert.doesNotThrow(() => S.formatSyncSummary({ lastOkAt: v, lastError: { operation: v, category: v, status: v, books: v } }, { backend: v, appVersion: v }));
    const st = memoryStorage();
    const diag = S.createSyncDiag({ storage: st, now: () => v });
    assert.doesNotThrow(() => diag.ok());
    assert.doesNotThrow(() => diag.fail({ operation: v, category: v, status: v, books: v }));
    assertNoSentinels(st.getItem(S.DIAG_KEY) || '');
  }
  assert.equal(S.statusClass(Symbol('x')), 'yok');

  // Atıcı getter'lar güvenli varsayılana düşer.
  const throwingRaw = { get lastOkAt() { throw new Error('lastOkAt'); }, get lastError() { throw new Error('lastError'); } };
  assert.deepEqual(S.sanitizeSyncDiag(throwingRaw), { v: 1, lastOkAt: 0, lastError: null });
  const throwingError = {
    get operation() { throw new Error('op'); },
    get category() { throw new Error('cat'); },
    get status() { throw new Error('status'); },
    get books() { throw new Error('books'); },
    get at() { throw new Error('at'); },
  };
  assert.deepEqual(S.sanitizeSyncDiag({ lastOkAt: 1, lastError: throwingError }), {
    v: 1, lastOkAt: 1, lastError: { at: 0, operation: 'general', category: 'unknown', status: 0, books: 0 },
  });
  const throwingOpts = { get backend() { throw new Error('backend'); }, get appVersion() { throw new Error('version'); } };
  const throwingSummary = S.formatSyncSummary({}, throwingOpts);
  assert.match(throwingSummary, /Eşitleme arka ucu: Yok/);
  assert.match(throwingSummary, /Uygulama sürümü: bilinmiyor/);
  assert.doesNotThrow(() => S.formatSyncSummary({}, null));
  assert.doesNotThrow(() => S.formatSyncSummary({}, 'GIZLI'));
  assert.doesNotThrow(() => S.formatSyncSummary({}, Symbol('GIZLI')));
  assert.doesNotThrow(() => S.formatSyncSummary({}, { appVersion: { get toString() { throw new Error('ts'); } } }));

  // Doğrudan API: fail(null)/ok(null) ve bozuk seçenekler fırlatmaz.
  const st2 = memoryStorage();
  const d2 = S.createSyncDiag({ storage: st2, now: () => 1 });
  assert.doesNotThrow(() => d2.fail(null));
  assert.deepEqual(readDiag(st2), { v: 1, lastOkAt: 0, lastError: { at: 1, operation: 'general', category: 'unknown', status: 0, books: 1 } });
  assert.doesNotThrow(() => d2.ok(null));
  assert.doesNotThrow(() => d2.ok({ get clearError() { throw new Error('clear'); } }));
  assert.doesNotThrow(() => d2.fail({ operation: { [Symbol.toPrimitive]() { throw new Error('op'); } }, category: Symbol('c'), status: Symbol('s'), books: Symbol('b') }));
  assertNoSentinels(st2.getItem(S.DIAG_KEY));
  assert.doesNotThrow(() => S.createSyncDiag(null));
  assert.doesNotThrow(() => S.createSyncDiag({ storage: st2, now: () => { throw new Error('now'); } }).ok());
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
  assert.equal(S.statusClass(101), 'yok');
  assert.equal(S.statusClass(199), 'yok');
  assert.equal(S.statusClass(200), '2xx');
  assert.equal(S.statusClass(401), '4xx');
  assert.equal(S.statusClass(503), '5xx');
  assert.equal(S.statusClass(599), '5xx');
  assert.equal(S.statusClass(600), 'yok');
  assert.equal(S.statusClass(0), 'yok');
  assert.equal(S.statusClass(NaN), 'yok');
});

test('M5: sürüm biçimi yerel sürümle uyumlu ve sınırlı; boşluk/newline/aşırı segment/Infinity reddedilir', () => {
  const versionOf = v => /Uygulama sürümü: ([^\n]+)/.exec(
    S.formatSyncSummary({ lastOkAt: 0, lastError: null }, { backend: 'crosspoint', appVersion: v }),
  )[1];
  assert.equal(versionOf('108.08'), 'v108.08');
  assert.equal(versionOf('v108.08'), 'v108.08');
  assert.equal(versionOf('108.08-beta'), 'v108.08-beta');
  assert.equal(versionOf('1.0.0-rc1'), 'v1.0.0-rc1');
  assert.equal(versionOf('1.2.3.4'), 'v1.2.3.4');
  for (const bad of [
    '108.08 beta', ' 108.08', '108.08 ', '108.08\nGIZLI', '108.08\tbeta', '1.2.3.4.5',
    'Infinity', '-Infinity', 'NaN', '108.08-', '108.08-ğ', '108.08'.repeat(5), '',
  ]) assert.equal(versionOf(bad), 'bilinmiyor', `reddedilmeli: ${JSON.stringify(bad)}`);
  for (const bad of [new String('108.08'), { toString: () => '108.08' }, Symbol('108.08'), 108.08, null]) {
    assert.equal(versionOf(bad), 'bilinmiyor');
  }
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
  diag.fail(dirtyDiag().lastError);
  assert.deepEqual(diag.read().lastError, {
    at: 1700000005000, operation: 'position', category: 'http', status: 503, books: 2,
  });
  const rawStored = storage.getItem('varak.syncDiag');
  assertNoSentinels(rawStored);
  assert.deepEqual(Object.keys(JSON.parse(rawStored)).sort(), ['lastError', 'lastOkAt', 'v']);
  assert.deepEqual(Object.keys(JSON.parse(rawStored).lastError).sort(), ['at', 'books', 'category', 'operation', 'status']);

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

test('B2: bookCount ikinci hesap ayrımı, bozuk/nesne doc, session/boş doc kenar durumları', () => {
  const storage = memoryStorage();
  let account = 'A';
  const q = S.createQueue({ storage, send: async () => ({ ok: true, status: 200 }), account: () => account });
  q.put('mark', 'docA1', 'm1', { id: 'm1' });
  q.put('clip', 'docA1', 'c1', { id: 'c1' });
  q.put('mark', 'docA2', 'm2', { id: 'm2' });
  q.put('session', '', 's1', { id: 's1' });
  q.put('mark', '', 'm3', { id: 'm3' });
  q.put('mark', { toString: () => 'GIZLI_DOC', secret: 'GIZLI' }, 'm4', { id: 'm4' });
  q.put('mark', 123, 'm5', { id: 'm5' });
  assert.equal(q.size(), 7);
  assert.equal(q.bookCount(), 2);
  account = 'B';
  assert.equal(q.bookCount(), 0);
  q.put('mark', 'docB1', 'b1', { id: 'b1' });
  assert.equal(q.bookCount(), 1);
  account = 'A';
  assert.equal(q.bookCount(), 2);
  const q2 = S.createQueue({ storage: memoryStorage(), send: async () => ({ ok: true, status: 200 }), account: () => 'A' });
  q2.put('session', '', 's1', { id: 's1' });
  q2.put('mark', '', 'm1', { id: 'm1' });
  assert.equal(q2.size(), 2);
  assert.equal(q2.bookCount(), 0);
});

/* ---------- Pano kopyalama davranışı ---------- */

test('M1/B2: copyPlainText clipboard reddi/API yokluğu/execCommand hata ve textarea temizliği', async () => {
  // clipboard başarılı: yedek DOM'a dokunulmaz.
  let written = null;
  const okWorld = copyWorld({ clipboard: { writeText: async t => { written = t; } } });
  assert.equal(await okWorld.w.ctx.__diag.copyPlainText('özet metni'), true);
  assert.equal(written, 'özet metni');
  assert.equal(okWorld.calls.exec, 0);
  assert.equal(okWorld.calls.append, 0);
  assert.equal(okWorld.calls.remove, 0);

  // clipboard reject ederse execCommand yedeğine düşer.
  const denied = copyWorld({ clipboard: { writeText: async () => { throw new Error('denied'); } } });
  assert.equal(await denied.w.ctx.__diag.copyPlainText('özet metni'), true);
  assert.equal(denied.calls.append, 1);
  assert.equal(denied.calls.focus, 1);
  assert.equal(denied.calls.select, 1);
  assert.deepEqual(denied.calls.range, [0, 'özet metni'.length]);
  assert.deepEqual(denied.calls.attr, ['readonly', '']);
  assert.equal(denied.calls.exec, 1);
  assert.equal(denied.calls.remove, 1);
  assert.equal(denied.ta.value, 'özet metni');

  // API yokluğu ve writeText olmaması da yedeğe düşer.
  for (const opts of [{}, { clipboard: {} }]) {
    const w = copyWorld(opts);
    assert.equal(await w.w.ctx.__diag.copyPlainText('x'), true);
    assert.equal(w.calls.exec, 1);
    assert.equal(w.calls.remove, 1);
  }

  // execCommand false / throw ve append/select hatalarında da geçici textarea temizlenir.
  const failures = [
    { opts: { execResult: false }, message: /Kopyalanamadı/ },
    { opts: { execThrows: true }, message: /exec/ },
    { opts: { appendThrows: true }, message: /append/ },
    { opts: { selectThrows: true }, message: /select/ },
  ];
  for (const f of failures) {
    const w = copyWorld(f.opts);
    await assert.rejects(() => w.w.ctx.__diag.copyPlainText('x'), f.message);
    assert.equal(w.calls.remove, 1, `textarea temizlenmeli: ${JSON.stringify(f.opts)}`);
  }
  const createFail = copyWorld({ createElementThrows: true });
  await assert.rejects(() => createFail.w.ctx.__diag.copyPlainText('x'), /create/);
  assert.equal(createFail.calls.remove, 0);
});

/* ---------- app.js tanı bloğu + gerçek davranış testleri ---------- */

test('app.js tanı kaydı: kirli olaydan yalnız sayım/tür/statü yazar, arka uç ve sürüm özete girer', () => {
  const w = diagWorld({ conn: { sync: SENTINELS[4], syncUser: SENTINELS[5], syncPass: SENTINELS[8], opds: '' } });
  w.ctx.__diag.syncDiagSafe(dirtyDiag().lastError);
  const raw = w.storage.getItem(S.DIAG_KEY);
  assertNoSentinels(raw);
  const summary = w.ctx.__diag.syncDiagSummary();
  assertNoSentinels(summary);
  assert.match(summary, /Uygulama sürümü: v108\.08/);
  assert.match(summary, /Eşitleme arka ucu: CrossPoint/);
  assert.match(summary, /Son hata türü: konum · HTTP hatası/);
  assert.match(summary, /HTTP durum sınıfı: 5xx/);
  assert.match(summary, /Etkilenen kitap sayısı: 2/);

  w.ctx.syncOn = () => false;
  w.ctx.conn.opds = SENTINELS[4];
  const orbitSummary = w.ctx.__diag.syncDiagSummary();
  assertNoSentinels(orbitSummary);
  assert.match(orbitSummary, /Eşitleme arka ucu: BookOrbit/);
  w.ctx.conn.opds = '';
  assert.match(w.ctx.__diag.syncDiagSummary(), /Eşitleme arka ucu: Yok/);

  w.ctx.__diag.syncDiagSafe({ ok: true, clearError: true });
  const clean = w.ctx.__diag.syncDiagSummary();
  assert.match(clean, /Son başarılı eşitleme: \d{4}-\d{2}-\d{2}T/);
  assert.match(clean, /Son hata türü: yok/);
  assert.match(clean, /HTTP durum sınıfı: yok/);
  assert.match(clean, /Etkilenen kitap sayısı: 0/);
  assertNoSentinels(clean);
});

test('B2: syncPush gerçek syncDiag kaydıyla hata kaydeder, başarı son hatayı silmez, 404/405/501 unsupported', async () => {
  const book = { id: 'b1', pct: 0.4, posAt: 100, title: SENTINELS[0], hashContent: SENTINELS[1] };
  let response = { ok: false, status: 503 };
  const calls = [];
  const w = appWorld({
    cur: book,
    isSampleBook: S.isSampleBook,
    bookDirty: true,
    placeVer: 1,
    readerSession: { current: { active: true } },
    syncAccount: () => ACCT,
    buildSyncProgressRequest: () => ({ url: 'https://gizli.example/api/v1/progress', authUser: 'u', authKey: 'k', body: JSON.stringify({ document: SENTINELS[1], progress: SENTINELS[3] }) }),
    ks: async (path, opts) => { calls.push([path, opts && opts.method]); return response; },
    markSynced: async () => {},
    queueMeta: () => {},
    $: () => ({ className: '' }),
  }, SYNC_PUSH);

  assert.equal(await w.ctx.syncPush(false, true), false);
  let raw = readDiag(w.storage);
  assert.deepEqual(raw.lastError, { at: raw.lastError.at, operation: 'position', category: 'http', status: 503, books: 1 });
  assertNoSentinels(w.storage.getItem(S.DIAG_KEY));

  response = { ok: true, status: 200 };
  assert.equal(await w.ctx.syncPush(false, true), true);
  raw = readDiag(w.storage);
  assert.ok(raw.lastOkAt > 0);
  assert.equal(raw.lastError.status, 503, 'başarılı tek push önceki hatayı silmez');

  for (const status of [404, 405, 501]) {
    response = { ok: false, status };
    assert.equal(await w.ctx.syncPush(false, true), false);
    raw = readDiag(w.storage);
    assert.equal(raw.lastError.category, 'unsupported');
    assert.equal(raw.lastError.status, status);
    assert.equal(raw.lastError.books, 1);
  }
  response = { ok: false, status: 401 };
  await w.ctx.syncPush(false, true);
  assert.equal(readDiag(w.storage).lastError.category, 'auth');

  w.ctx.ks = async () => { throw new Error('offline'); };
  await w.ctx.syncPush(false, true);
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.category, 'network');
  assert.equal(raw.lastError.status, 0);
  assert.equal(raw.lastError.books, 1);
  assertNoSentinels(w.storage.getItem(S.DIAG_KEY));
});

test('B2: syncPull gerçek syncDiag kaydıyla HTTP/ağ hatasını yazar, başarıda clearError yapmaz', async () => {
  const book = { id: 'b1', pct: 0.4, posAt: 100, hashContent: SENTINELS[1] };
  const session = { active: true };
  let fn = async () => ({ ok: false, status: 500 });
  let marked = 0;
  const w = appWorld({
    cur: book,
    isSampleBook: S.isSampleBook,
    readerSession: { current: session },
    syncAccount: () => ACCT,
    syncAnnotationsPull: async () => true,
    syncSessionPush: () => {},
    syncRatingBook: async () => ({ ok: true }),
    deviceId: 'ME',
    docHash: b => b.hashContent,
    ks: async () => fn(),
    markSynced: async () => { marked++; },
    viewPct: () => 0.4,
    P: () => ({ autoSync: true }),
    $: () => ({ hidden: true, textContent: '', className: '' }),
    syncOn: () => true,
  }, SYNC_PULL);

  assert.equal(await w.ctx.syncPull(true), false);
  let raw = readDiag(w.storage);
  assert.equal(raw.lastError.operation, 'position');
  assert.equal(raw.lastError.category, 'http');
  assert.equal(raw.lastError.status, 500);
  assert.equal(raw.lastError.books, 1);
  assertNoSentinels(w.storage.getItem(S.DIAG_KEY));

  fn = async () => { throw new Error('offline'); };
  assert.equal(await w.ctx.syncPull(true), false);
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.category, 'network');
  assert.equal(raw.lastError.status, 0);

  fn = async () => ({ ok: true, status: 200, json: async () => ({ percentage: 0.4, device_id: 'OTHER', device: SENTINELS[5] }) });
  assert.equal(await w.ctx.syncPull(false), true);
  assert.ok(marked >= 1);
  raw = readDiag(w.storage);
  assert.ok(raw.lastOkAt > 0);
  assert.equal(raw.lastError.category, 'network', 'başarılı pull önceki hatayı silmez');
  assertNoSentinels(w.storage.getItem(S.DIAG_KEY));
});

test('B2/M2: syncAllBooks hata kategorisi/kalan kitap sayısı, kuyruk kitap sayısı ve tam başarı davranışı', async () => {
  const books = [
    { id: 'b1', hashContent: 'd1', pct: 0, title: SENTINELS[0] },
    { id: 'b2', hashContent: 'd2', pct: 0 },
    { id: 's', isSample: true, hashContent: 'ds' },
  ];
  let getStatus = 500;
  let waiting = 0, bookCount = 0;
  let ksHandler = null;
  const w = appWorld({
    allBooks: async () => books,
    docHash: b => b.hashContent,
    deviceId: 'ME',
    syncAccount: () => ACCT,
    flushQueue: async () => {},
    ks: async (path, opts) => {
      if (ksHandler) return ksHandler(path, opts);
      if (opts && opts.method === 'PUT') return { ok: true, status: 200 };
      return { ok: false, status: getStatus };
    },
    progressBody: () => '{}',
    DB: { get: async () => null, put: async () => {} },
    askConfirm: async () => true,
    renderBooks: async () => {},
    renderHome: async () => {},
    toast: () => {},
    syncQueue: { size: () => waiting, bookCount: () => bookCount },
    confirm: () => false,
  }, SYNC_ALL);

  assert.equal(await w.ctx.syncAllBooks(), false);
  let raw = readDiag(w.storage);
  assert.equal(raw.lastError.operation, 'position');
  assert.equal(raw.lastError.category, 'http');
  assert.equal(raw.lastError.status, 500);
  assert.equal(raw.lastError.books, 2);

  getStatus = 405;
  assert.equal(await w.ctx.syncAllBooks(), false);
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.category, 'unsupported');
  assert.equal(raw.lastError.status, 405);
  assert.equal(raw.lastError.books, 2);

  getStatus = 999;
  assert.equal(await w.ctx.syncAllBooks(), false);
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.category, 'unknown');
  assert.equal(raw.lastError.status, 0);
  assert.equal(raw.lastError.books, 2);

  getStatus = 401;
  assert.equal(await w.ctx.syncAllBooks(), false);
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.category, 'auth');
  assert.equal(raw.lastError.status, 0);
  assert.equal(raw.lastError.books, 2);

  // GET 404 = kayıt yok; kuyrukta belgesiz kayıt varken etkilenen kitap 0 değil en az 1.
  getStatus = 404;
  waiting = 2; bookCount = 0;
  assert.equal(await w.ctx.syncAllBooks(), false);
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.operation, 'annotations');
  assert.equal(raw.lastError.category, 'queue');
  assert.equal(raw.lastError.books, 1);

  waiting = 3; bookCount = 2;
  assert.equal(await w.ctx.syncAllBooks(), false);
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.books, 2);

  // Tam başarı: lastOkAt ilerler, önceki hata silinmez (clearError yalnız syncNow'da).
  books[0].title = SENTINELS[0];
  waiting = 0;
  w.ctx.__diag.syncDiag.fail({ operation: 'rating', category: 'http', status: 500, books: 1 });
  assert.equal(await w.ctx.syncAllBooks(), true);
  raw = readDiag(w.storage);
  assert.ok(raw.lastOkAt > 0);
  assert.equal(raw.lastError.operation, 'rating');
  assert.equal(raw.lastError.status, 500);
  assertNoSentinels(w.storage.getItem(S.DIAG_KEY));
});

test('B2/M4: syncAnnotationsPull deterministik auth önceliği, bozuk JSON/items invalid, ağ hatası network', async () => {
  const session = { signal: undefined, get active() { return true; } };
  let impl = null;
  const w = appWorld({
    cur: { id: 'a', hashContent: 'doc' },
    readerSession: { current: session },
    docHash: b => b.hashContent,
    syncAccount: () => 'account',
    syncQueue: { pending: () => ({ deleted: new Set(), upsert: new Set() }) },
    flushQueue: async () => {},
    deletedThisRun: new Set(),
    DB: { all: async () => [], put: async () => {}, del: async () => {} },
    $: () => ({ hidden: true }),
    fv: null,
    locReady: false,
    renderSaved: () => {},
    renderSavedView: () => {},
    renderScrubMarks: async () => {},
    anchorHighlights: async () => {},
    ks: async url => impl(url),
  }, SYNC_ANNOTATIONS);

  // 401 + 500 yarışı: hangisi önce dönerse dönsün auth seçilir.
  for (const swap of [false, true]) {
    impl = async url => {
      const isClip = url.includes('/clippings/');
      if (swap) return isClip ? Promise.resolve({ ok: false, status: 401 }) : Promise.resolve({ ok: false, status: 500 });
      return isClip ? Promise.resolve({ ok: false, status: 500 }) : Promise.resolve({ ok: false, status: 401 });
    };
    assert.equal(await w.ctx.syncAnnotationsPull(), false);
    const raw = readDiag(w.storage);
    assert.equal(raw.lastError.operation, 'annotations');
    assert.equal(raw.lastError.category, 'auth');
    assert.equal(raw.lastError.status, 401);
    assert.equal(raw.lastError.books, 1);
  }

  // HTTP 200 + bozuk JSON => invalid (network değil).
  w.ctx.__diag.syncDiag.reset();
  impl = async url => (url.includes('/clippings/')
    ? { ok: true, status: 200, json: async () => { throw new Error('bad json'); } }
    : { ok: true, status: 200, json: async () => ({ items: [], more: false, until: 100 }) });
  assert.equal(await w.ctx.syncAnnotationsPull(), false);
  let raw = readDiag(w.storage);
  assert.equal(raw.lastError.category, 'invalid');
  assert.equal(raw.lastError.status, 0);

  // HTTP 200 + items dizi değil => invalid.
  w.ctx.__diag.syncDiag.reset();
  impl = async url => (url.includes('/marks/') || url.includes('/bookmarks/')
    ? { ok: true, status: 200, json: async () => ({ items: {}, more: false, until: 100 }) }
    : { ok: true, status: 200, json: async () => ({ items: [], more: false, until: 100 }) });
  assert.equal(await w.ctx.syncAnnotationsPull(), false);
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.category, 'invalid');

  // Ağ istisnası => network.
  w.ctx.__diag.syncDiag.reset();
  impl = async () => { throw new Error('Failed to fetch'); };
  assert.equal(await w.ctx.syncAnnotationsPull(), false);
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.category, 'network');
  assert.equal(raw.lastError.status, 0);

  // Başarılı çekim: lastOkAt ilerler, önceki hata korunur.
  w.ctx.__diag.syncDiag.fail({ operation: 'rating', category: 'http', status: 500, books: 1 });
  impl = async () => ({ ok: true, status: 200, json: async () => ({ items: [], more: false, until: 100 }) });
  assert.equal(await w.ctx.syncAnnotationsPull(), true);
  raw = readDiag(w.storage);
  assert.ok(raw.lastOkAt > 0);
  assert.equal(raw.lastError.operation, 'rating');
  assert.equal(raw.lastError.status, 500);
});

function ratingWorld({ books = [], cur = null, ks = null, extra = {} } = {}) {
  const db = new Map(books.map(b => [b.id, { ...b }]));
  const storage = memoryStorage();
  const ctx = {
    VarakSync: S,
    localStorage: storage,
    syncOn: () => true,
    conn: { sync: '', syncUser: '', syncPass: '', opds: '' },
    INSTALLED_VERSION: '108.08',
    $: () => null,
    navigator: {},
    document: {},
    toast: () => {},
    cur: cur || null,
    homeBooks: books.map(b => ({ ...b })),
    bookActTarget: null,
    Mo: { isOpen: () => false },
    $$: () => [],
    syncAccount: () => ACCT,
    docHash: b => b.hashContent || '',
    DB: {
      get: async (_, id) => (db.has(id) ? { ...db.get(id) } : undefined),
      put: async (_, b) => { db.set(b.id, { ...b }); },
    },
    allBooks: async () => [...db.values()].map(b => ({ ...b })),
    isSampleBook: S.isSampleBook,
    queueMeta: () => {},
    askConfirm: async () => true,
    ...extra,
  };
  ctx.ks = async (url, opts = {}) => {
    const call = { url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : undefined };
    return ks ? ks(call.url, call, opts) : { ok: true, status: 200, json: async () => ({ items: [], next: null }) };
  };
  vm.createContext(ctx);
  vm.runInContext(
    diagBlock +
    '\nthis.__diag = { syncDiag, syncDiagSummary, syncDiagSafe, refreshSyncDiagUi, copyPlainText, syncDiagHttpCategory, syncDiagBackend };' +
    '\n' + RATING_BLOCK +
    '\nthis.api = { syncRatingPush, syncRatingBook, syncRatingsAll, setBookRating, fetchRemoteRatings, ratingIsUnsupported, resetRatingCache: () => { ratingRemoteCache = null; ratingUnsupportedAccounts.clear(); } };',
    ctx,
  );
  return { ctx, storage, db, api: ctx.api, diag: ctx.__diag };
}

test('B2/M3: syncRatingPush invalid/http/unsupported/auth kayıtları ve başarıda clearError olmaması', async () => {
  const book = { id: 'b1', title: SENTINELS[0], hashContent: 'doc1', rating: 4, ratingAt: 10 };
  let response = { ok: false, status: 500 };
  let putBody = null;
  const w = ratingWorld({
    books: [book],
    ks: async (url, call) => {
      if (call.method === 'PUT') { putBody = call.body; return response; }
      return { ok: false, status: 404 };
    },
  });

  const failRes = await w.api.syncRatingPush(book);
  assert.deepEqual([failRes.ok, failRes.status, failRes.auth], [false, 500, false]);
  let raw = readDiag(w.storage);
  assert.equal(raw.lastError.operation, 'rating');
  assert.equal(raw.lastError.category, 'http');
  assert.equal(raw.lastError.status, 500);
  assert.equal(raw.lastError.books, 1);
  assertNoSentinels(w.storage.getItem(S.DIAG_KEY));

  response = { ok: false, status: 404 };
  assert.equal((await w.api.syncRatingPush(book)).unsupported, true);
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.category, 'unsupported');
  assert.equal(raw.lastError.status, 404);

  response = { ok: false, status: 401 };
  assert.equal((await w.api.syncRatingPush(book)).auth, true);
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.category, 'auth');
  assert.equal(raw.lastError.status, 401);

  response = { ok: true, status: 200, json: async () => ({ document: 'doc1', user_rating: 4 }) };
  assert.equal((await w.api.syncRatingPush(book)).ok, true);
  raw = readDiag(w.storage);
  assert.ok(raw.lastOkAt > 0);
  assert.equal(raw.lastError.category, 'auth', 'başarılı puan gönderimi önceki hatayı silmez');
  assert.deepEqual(putBody, { rating: 4 });

  // Geçersiz yerel payload: invalid kategorisi, sessiz dönüş yok.
  const bad = { id: 'b2', title: SENTINELS[0], hashContent: '', rating: 4, ratingAt: 10 };
  const badRes = await w.api.syncRatingPush(bad);
  assert.deepEqual([badRes.ok, badRes.invalid], [false, true]);
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.operation, 'rating');
  assert.equal(raw.lastError.category, 'invalid');
  assert.equal(raw.lastError.status, 0);
  assert.equal(raw.lastError.books, 1);
  assertNoSentinels(w.storage.getItem(S.DIAG_KEY));

  // invalid, toplu yolda da invalid kalır (network'e düşmez).
  const bulk = ratingWorld({
    books: [{ id: 'b1', hashContent: 'doc1', rating: 4, ratingAt: 10 }],
    cur: { id: 'b1', rating: 4, ratingAt: 10 }, // cur'da hash yok => iterasyonda invalid payload
    ks: async (url, call) => (call.method === 'GET'
      ? { ok: true, status: 200, json: async () => ({ items: [], next: null }) }
      : { ok: true, status: 200, json: async () => ({}) }),
  });
  const bulkRes = await bulk.api.syncRatingsAll({ force: true });
  assert.equal(bulkRes.ok, false);
  raw = readDiag(bulk.storage);
  assert.equal(raw.lastError.category, 'invalid');
  assert.equal(raw.lastError.status, 0);
  assert.equal(raw.lastError.books, 1);
});

test('B2/M3: syncRatingBook başlangıç hatası ve toplu puan etkilenen kitap sayıları', async () => {
  const book = { id: 'b1', hashContent: 'doc1', rating: 4, ratingAt: 10 };
  let getResponse = { ok: false, status: 500 };
  const w = ratingWorld({
    books: [book],
    ks: async (url, call) => {
      if (call.method === 'PUT') return { ok: true, status: 200, json: async () => ({}) };
      return getResponse;
    },
  });
  const r1 = await w.api.syncRatingBook(book, { force: true });
  assert.deepEqual([r1.ok, r1.status], [false, 500]);
  let raw = readDiag(w.storage);
  assert.equal(raw.lastError.operation, 'rating');
  assert.equal(raw.lastError.category, 'http');
  assert.equal(raw.lastError.status, 500);
  assert.equal(raw.lastError.books, 1);

  getResponse = { ok: false, status: 401 };
  const r2 = await w.api.syncRatingBook(book, { force: true });
  assert.equal(r2.ok, false);
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.category, 'auth');
  assert.equal(raw.lastError.status, 401);
  assert.equal(raw.lastError.books, 1);

  // Başarılı aynı puan: lastOkAt ilerler, önceki hata korunur.
  const sameBook = { id: 'b1', hashContent: 'doc1', rating: 4, ratingAt: 10, ratingBase: { a: ACCT, v: 4, t: 10 } };
  getResponse = { ok: true, status: 200, json: async () => ({ items: [{ document: 'doc1', user_rating: 4 }], next: null }) };
  w.db.set('b1', sameBook);
  const r3 = await w.api.syncRatingBook(sameBook, { force: true });
  assert.deepEqual([r3.ok, r3.same], [true, 1]);
  raw = readDiag(w.storage);
  assert.ok(raw.lastOkAt > 0);
  assert.equal(raw.lastError.category, 'auth');

  // Tekil akışta geçersiz yerel payload da invalid kaydeder (toplu yolla tutarlı).
  const invalidW = ratingWorld({
    books: [{ id: 'b1', hashContent: 'doc1', rating: 4, ratingAt: 10 }],
    cur: { id: 'b1', rating: 4, ratingAt: 10 },
    ks: async (url, call) => (call.method === 'GET'
      ? { ok: true, status: 200, json: async () => ({ items: [], next: null }) }
      : { ok: true, status: 200, json: async () => ({}) }),
  });
  const invalidRes = await invalidW.api.syncRatingBook(
    { id: 'b1', hashContent: 'doc1', rating: 4, ratingAt: 10 }, { force: true },
  );
  assert.equal(invalidRes.ok, false);
  assert.equal(invalidRes.invalid, true);
  const invalidRaw = readDiag(invalidW.storage);
  assert.equal(invalidRaw.lastError.operation, 'rating');
  assert.equal(invalidRaw.lastError.category, 'invalid');
  assert.equal(invalidRaw.lastError.status, 0);
  assert.equal(invalidRaw.lastError.books, 1);

  // Başlangıç GET hatası: etkilenen kitap = yerelde puanı olanlar (2), puanı olmayan/örnek hariç.
  const rated = ratingWorld({
    books: [
      { id: 'b1', hashContent: 'd1', rating: 4, ratingAt: 10 },
      { id: 'b2', hashContent: 'd2', rating: 2, ratingAt: 10 },
      { id: 'b3', hashContent: 'd3' },
      { id: 's', isSample: true, hashContent: 'ds', rating: 5 },
    ],
    ks: async (url, call) => (call.method === 'GET'
      ? { ok: false, status: 500 }
      : { ok: true, status: 200, json: async () => ({}) }),
  });
  const startFail = await rated.api.syncRatingsAll({ force: true });
  assert.deepEqual([startFail.ok, startFail.status], [false, 500]);
  raw = readDiag(rated.storage);
  assert.equal(raw.lastError.operation, 'rating');
  assert.equal(raw.lastError.category, 'http');
  assert.equal(raw.lastError.status, 500);
  assert.equal(raw.lastError.books, 2);

  // 404/405/501 unsupported başlangıç hatası da desteklenmiyor + kitaplık sayısı.
  const unsupportedStart = ratingWorld({
    books: [{ id: 'b1', hashContent: 'd1', rating: 4, ratingAt: 10 }],
    ks: async () => ({ ok: false, status: 404 }),
  });
  const us = await unsupportedStart.api.syncRatingsAll({ force: true });
  assert.equal(us.unsupported, true);
  raw = readDiag(unsupportedStart.storage);
  assert.equal(raw.lastError.category, 'unsupported');
  assert.equal(raw.lastError.status, 404);
  assert.equal(raw.lastError.books, 1);
});

test('B2/M3: syncRatingsAll auth kesintisinde kalan kitapları, unsupported dalında önceki hataları sayar', async () => {
  const five = Array.from({ length: 5 }, (_, i) => ({ id: `b${i}`, hashContent: `d${i}`, rating: 4, ratingAt: 10 }));
  const authW = ratingWorld({
    books: five,
    ks: async (url, call) => (call.method === 'GET'
      ? { ok: true, status: 200, json: async () => ({ items: [], next: null }) }
      : { ok: false, status: 401 }),
  });
  const authRes = await authW.api.syncRatingsAll({ force: true });
  assert.equal(authRes.ok, false);
  assert.equal(authRes.errors, 5);
  let raw = readDiag(authW.storage);
  assert.equal(raw.lastError.operation, 'rating');
  assert.equal(raw.lastError.category, 'auth');
  assert.equal(raw.lastError.status, 401);
  assert.equal(raw.lastError.books, 5);

  const four = Array.from({ length: 4 }, (_, i) => ({ id: `u${i}`, hashContent: `u${i}`, rating: 3, ratingAt: 10 }));
  let putNo = 0;
  const unsupportedW = ratingWorld({
    books: four,
    ks: async (url, call) => {
      if (call.method === 'GET') return { ok: true, status: 200, json: async () => ({ items: [], next: null }) };
      putNo++;
      return putNo <= 2
        ? { ok: false, status: 500 }
        : { ok: false, status: 404 };
    },
  });
  const unsRes = await unsupportedW.api.syncRatingsAll({ force: true });
  assert.equal(unsRes.ok, false);
  assert.equal(unsRes.unsupported, true);
  assert.equal(unsRes.errors, 3, 'önceki 2 hata + unsupported olan 1 kitap etkilenen sayısına eklenir');
  raw = readDiag(unsupportedW.storage);
  assert.equal(raw.lastError.operation, 'rating');
  assert.equal(raw.lastError.category, 'unsupported');
  assert.equal(raw.lastError.status, 404);
  assert.equal(raw.lastError.books, 3, '2 önceki hata + unsupported olan 1 kitap');

  // Başarılı toplu eşitleme: lastOkAt ilerler, önceki hata silinmez.
  const okW = ratingWorld({
    books: [{ id: 'o1', hashContent: 'o1', rating: 4, ratingAt: 10 }],
    ks: async (url, call) => (call.method === 'GET'
      ? { ok: true, status: 200, json: async () => ({ items: [], next: null }) }
      : { ok: true, status: 200, json: async () => ({ document: 'o1', user_rating: 4 }) }),
  });
  okW.diag.syncDiag.fail({ operation: 'position', category: 'http', status: 500, books: 2 });
  const okRes = await okW.api.syncRatingsAll({ force: true });
  assert.deepEqual([okRes.ok, okRes.pushed], [true, 1]);
  raw = readDiag(okW.storage);
  assert.ok(raw.lastOkAt > 0);
  assert.equal(raw.lastError.operation, 'position');
  assert.equal(raw.lastError.status, 500);
});

function syncNowWorld(extra = {}) {
  const storage = extra.storage || memoryStorage();
  const session = { active: true };
  const w = appWorld({
    localStorage: storage,
    cur: null,
    isSampleBook: S.isSampleBook,
    readerSession: { current: session },
    askRatingConflict: async () => true,
    syncQueue: { size: () => 0, bookCount: () => 0 },
    flushQueue: async () => {},
    renderOrbitSubSync: () => {},
    syncAllBooks: async () => true,
    syncRatingsAll: async () => ({ ok: true }),
    syncPull: async () => true,
    syncRatingBook: async () => ({ ok: true }),
    ...extra,
    storage,
  }, 'var notesPull = Promise.resolve(true); var orbitSub = null;\n' + SYNC_NOW, 'this.setNotes = v => { notesPull = Promise.resolve(v); };');
  return w;
}

test('B2/M6: syncNow başarısızlıkta hatayı korur, tam başarıda clearError yapar, skipped/kuyruk başarı sayılmaz', async () => {
  // 1) Kitap kapalı: konum hatası (syncAllBooks false) sonrası hata silinmez, lastSyncAt yazılmaz.
  let w = syncNowWorld({
    cur: null,
    syncAllBooks: async () => {
      w.diag.syncDiagSafe({ operation: 'position', category: 'http', status: 500, books: 2 });
      return false;
    },
    syncRatingsAll: async () => ({ ok: true }),
  });
  await w.ctx.syncNow();
  let raw = readDiag(w.storage);
  assert.equal(raw.lastError.operation, 'position');
  assert.equal(raw.lastError.category, 'http');
  assert.equal(raw.lastError.status, 500);
  assert.equal(raw.lastError.books, 2);
  assert.equal(w.storage.getItem('varak.lastSyncAt'), null);

  // 2) Tam başarı: clearError çalışır, lastSyncAt yazılır.
  w = syncNowWorld({ cur: null, syncAllBooks: async () => true, syncRatingsAll: async () => ({ ok: true }) });
  w.diag.syncDiag.fail({ operation: 'position', category: 'http', status: 500, books: 2 });
  await w.ctx.syncNow();
  raw = readDiag(w.storage);
  assert.ok(raw.lastOkAt > 0);
  assert.equal(raw.lastError, null);
  assert.ok(w.storage.getItem('varak.lastSyncAt'));

  // 3) Puan eşitleme desteklenmiyor: hata temizlenmez.
  w = syncNowWorld({
    cur: null,
    syncAllBooks: async () => true,
    syncRatingsAll: async () => {
      w.diag.syncDiagSafe({ operation: 'rating', category: 'unsupported', status: 404, books: 1 });
      return { ok: false, unsupported: true, status: 404 };
    },
  });
  w.diag.syncDiag.fail({ operation: 'position', category: 'http', status: 500, books: 2 });
  await w.ctx.syncNow();
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.category, 'unsupported');
  assert.notEqual(raw.lastError, null);

  // 4) { ok:false, skipped:true } başarı sayılmaz; clearError/lastSyncAt yok.
  w = syncNowWorld({ cur: null, syncAllBooks: async () => true, syncRatingsAll: async () => ({ ok: false, skipped: true }) });
  w.diag.syncDiag.fail({ operation: 'position', category: 'http', status: 500, books: 2 });
  await w.ctx.syncNow();
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.operation, 'position');
  assert.equal(raw.lastError.status, 500);
  assert.equal(w.storage.getItem('varak.lastSyncAt'), null);

  // 5) Açık kitap tam başarı: clearError, lastOkAt, lastSyncAt.
  w = syncNowWorld({ cur: { id: 'b1' } });
  w.ctx.setNotes(true);
  w.diag.syncDiag.fail({ operation: 'position', category: 'http', status: 500, books: 2 });
  await w.ctx.syncNow();
  raw = readDiag(w.storage);
  assert.ok(raw.lastOkAt > 0);
  assert.equal(raw.lastError, null);
  assert.ok(w.storage.getItem('varak.lastSyncAt'));

  // 6) Kuyrukta bekleyen kayıt: hata kaydedilir, clearError yok, etkilenen kitap en az 1.
  w = syncNowWorld({ cur: { id: 'b1' }, syncQueue: { size: () => 2, bookCount: () => 0 } });
  w.ctx.setNotes(true);
  await w.ctx.syncNow();
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.operation, 'annotations');
  assert.equal(raw.lastError.category, 'queue');
  assert.equal(raw.lastError.books, 1);
  assert.equal(w.storage.getItem('varak.lastSyncAt'), null);

  // 7) { ok:false, skipped:true } açık kitapta da başarı sayılmaz.
  w = syncNowWorld({ cur: { id: 'b1' }, syncRatingBook: async () => ({ ok: false, skipped: true }) });
  w.ctx.setNotes(true);
  w.diag.syncDiag.fail({ operation: 'position', category: 'http', status: 500, books: 2 });
  await w.ctx.syncNow();
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.operation, 'rating');
  assert.equal(raw.lastError.category, 'unknown');
  assert.equal(w.storage.getItem('varak.lastSyncAt'), null);

  // 8) Açık kitapta puan hatası: hata silinmez, lastSyncAt yazılmaz.
  w = syncNowWorld({
    cur: { id: 'b1' },
    syncRatingBook: async () => {
      w.diag.syncDiagSafe({ operation: 'rating', category: 'http', status: 500, books: 1 });
      return { ok: false, status: 500 };
    },
  });
  w.ctx.setNotes(true);
  await w.ctx.syncNow();
  raw = readDiag(w.storage);
  assert.equal(raw.lastError.operation, 'rating');
  assert.equal(raw.lastError.category, 'http');
  assert.equal(raw.lastError.status, 500);
  assert.equal(w.storage.getItem('varak.lastSyncAt'), null);
});

test('app.js sözleşmesi: tanı ekranı, tabindex, kopyalama düğmesi ve zorunlu olay kayıtları bağlıdır', () => {
  assert.match(appSrc, /const syncDiag = VarakSync\.createSyncDiag\(\{ storage: localStorage \}\);/);
  assert.match(appSrc, /VarakSync\.formatSyncSummary\(syncDiag\.read\(\), \{ backend: syncDiagBackend\(\), appVersion: version \}\)/);
  assert.match(appSrc, /const syncDiagBackend = \(\) => \(syncOn\(\) \? 'crosspoint' : conn\.opds \? 'bookorbit' : 'none'\);/);
  assert.match(appSrc, /id="orbDiagText" class="orbDiagText" tabindex="0">\$\{escHtml\(diagText\)\}<\/pre>/);
  assert.match(appSrc, /id="orbDiagCopy" class="orbPrimaryBtn orbDiagCopy">Özeti Kopyala<\/button>/);
  assert.match(appSrc, /Kitap adı, kimlik, konum, sunucu ve hesap bilgisi içermez\./);
  assert.match(appSrc, /await copyPlainText\(syncDiagSummary\(\)\);/);
  assert.match(appSrc, /navigator\.clipboard\.writeText\(value\)/);
  assert.match(appSrc, /document\.execCommand\('copy'\)/);
  for (const operation of ['position', 'rating', 'annotations']) {
    assert.ok(appSrc.includes(`operation: '${operation}'`), `${operation} tanı kaydı bağlı olmalı`);
  }
  assert.match(appSrc, /syncDiagSafe\(\{ ok: true, clearError: true \}\);/);
  assert.doesNotMatch(appSrc, /formatSyncSummary\([^)]*(conn\.sync|conn\.syncUser|conn\.opds|\.title|\.cfi|bookId|syncPass)/);
  const css = read('style.css');
  assert.match(css, /\.orbDiagText\{[^}]*font-size:11\.5px/);
  assert.match(css, /\.orbDiagText\{[^}]*background:var\(--soft\)[^}]*\}/);
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /\.orbDiag(?:Text|Head|Copy)[^{]*\{[^}]*#[0-9a-fA-F]{3,8}/);
  assert.match(read('PROJE_REHBERI.md'), /`sw\.js`, `manifest\.json`, `version\.json` \| PWA Service Worker \(`varak-v108-08-pwa3`\)/);
});
