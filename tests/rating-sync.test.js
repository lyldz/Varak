'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const S = require('../sync-core.js');

const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const ACCT = 'https://sync.example|u';
const NOW = 1_800_000_000_000;
const NONE = () => ({ deleted: new Set(), upsert: new Set() });

/* ---------- Puan eşitleme çekirdeği ---------- */

test('normalizeRating: 0.5–5 arası en çok iki ondalık; null temizler, geçersiz undefined', () => {
  for (const v of [0.5, 1, 2.5, 3.25, 4.99, 5]) assert.equal(S.normalizeRating(v), v);
  assert.equal(S.normalizeRating(null), null);
  assert.equal(S.normalizeRating(undefined), null);
  assert.equal(S.normalizeRating(''), null);
  for (const v of [0, 0.4, 5.01, -1, NaN, Infinity, '4', 4.123]) {
    assert.equal(S.normalizeRating(v), undefined, String(v));
  }
});

test('stampRating: yalnız değer değişince ratingAt ilerler; aynı değer ve geçersiz değer dokunmaz', () => {
  const b = { id: 'b1' };
  assert.equal(S.stampRating(b, 4, NOW), true);
  assert.deepEqual([b.rating, b.ratingAt], [4, NOW]);
  assert.equal(S.stampRating(b, 4, NOW + 5000), false);
  assert.equal(b.ratingAt, NOW);
  assert.equal(S.stampRating(b, 3.5, NOW + 6000), true);
  assert.equal(b.rating, 3.5);
  assert.equal(S.stampRating(b, 9, NOW + 7000), false);
  assert.equal(b.rating, 3.5);
  assert.equal(S.stampRating(b, null, NOW + 8000), true);
  assert.equal(b.rating, null);
  assert.equal(b.ratingAt, NOW + 8000);
});

test('decideRating: taban yokken yerel puan gönderilir, sunucu puanı alınır, eşitler same, çakışma ask', () => {
  const base = v => ({ id: 'b1', rating: v, ratingAt: 100, ratingBase: { a: ACCT, v, t: 100 } });
  assert.equal(S.decideRating({ id: 'b1', rating: 4 }, null, { account: ACCT }), 'push');
  assert.equal(S.decideRating({ id: 'b1', rating: 4 }, 4, { account: ACCT }), 'same');
  assert.equal(S.decideRating({ id: 'b1', rating: 4 }, 2, { account: ACCT }), 'ask');
  assert.equal(S.decideRating({ id: 'b1' }, 4, { account: ACCT }), 'pull');
  assert.equal(S.decideRating({ id: 'b1' }, null, { account: ACCT }), 'same');
  assert.equal(S.decideRating({ id: 'b1', rating: 4 }, undefined, { account: ACCT }), 'push');
  assert.equal(S.decideRating({ id: 'b1' }, undefined, { account: ACCT }), 'none');
  // Yerel değişti, sunucu tabandaki gibi: gönder
  assert.equal(S.decideRating({ ...base(3), rating: 5, ratingAt: 200 }, 3, { account: ACCT }), 'push');
  // Yerel değişmedi, sunucu değişti: al
  assert.equal(S.decideRating(base(3), 5, { account: ACCT }), 'pull');
  // Yerel temizlendi, sunucu tabandaki gibi: temizlemeyi gönder
  assert.equal(S.decideRating({ ...base(3), rating: null, ratingAt: 200 }, 3, { account: ACCT }), 'push');
  // İki taraf da değişti ve farklı: sor
  assert.equal(S.decideRating({ ...base(3), rating: 5, ratingAt: 200 }, 4, { account: ACCT }), 'ask');
  // Başka hesabın tabanı geçersizdir
  assert.equal(S.decideRating({ ...base(3), ratingBase: { a: 'baska', v: 3, t: 100 } }, 4, { account: ACCT }), 'ask');
  // Örnek kitap ve bozuk değerler güvenli no-op
  assert.equal(S.decideRating({ id: 's', isSample: true, rating: 5 }, 1, { account: ACCT }), 'none');
  assert.equal(S.decideRating({ id: 'b1', rating: 99 }, 3, { account: ACCT }), 'none');
  assert.equal(S.decideRating(base(3), NaN, { account: ACCT }), 'none');
  assert.equal(S.decideRating(base(3), 7, { account: ACCT }), 'none');
});

test('applyRatingRemote: puanı uygular, tabanı kurar ve hemen ardından decide same der; geçersiz uzak dokunmaz', () => {
  const b = { id: 'b1', rating: 2, ratingAt: 50 };
  assert.equal(S.applyRatingRemote(b, 4.5, ACCT, NOW), true);
  assert.deepEqual([b.rating, b.ratingAt], [4.5, NOW]);
  assert.deepEqual(b.ratingBase, { a: ACCT, v: 4.5, t: NOW });
  assert.equal(S.decideRating(b, 4.5, { account: ACCT }), 'same');
  const snap = JSON.stringify(b);
  assert.equal(S.applyRatingRemote(b, NaN, ACCT, NOW + 1), false);
  assert.equal(S.applyRatingRemote(b, 6, ACCT, NOW + 1), false);
  assert.equal(JSON.stringify(b), snap);
});

test('ratingPayload ve ratingMapFromProgress: sözleşme güvenliği', () => {
  assert.deepEqual(S.ratingPayload(4), { rating: 4 });
  assert.deepEqual(S.ratingPayload(3.5), { rating: 3.5 });
  assert.deepEqual(S.ratingPayload(null), { rating: null });
  assert.equal(S.ratingPayload(9), null);
  assert.equal(S.ratingPayload(NaN), null);

  const map = S.ratingMapFromProgress([
    { document: 'd1', user_rating: 4.5 },
    { document: 'd2', user_rating: null },
    { document: 'd3' }, // alan yok = bilinmiyor
    { document: 'd4', user_rating: 9 }, // geçersiz
    { user_rating: 3 },
    null,
  ]);
  assert.deepEqual([...map.entries()], [['d1', 4.5], ['d2', null]]);
  assert.equal(map.has('d3'), false);
});

test('fetchAllProgress: include_history/limit/cursor ile sayfaları gezer, 404 uç yok sayılır, döngüye girmez', async () => {
  const pages = [
    { items: [{ document: 'a' }, { document: 'b' }], next: '100:b' },
    { items: [{ document: 'b' }, { document: 'c' }], next: null },
  ];
  const queries = [];
  const res = await S.fetchAllProgress(async q => {
    queries.push(q);
    const cur = new URLSearchParams(q).get('cursor');
    return { ok: true, status: 200, data: pages[cur ? 1 : 0] };
  });
  assert.equal(res.ok, true);
  assert.deepEqual(queries, ['include_history=1&limit=500', 'include_history=1&limit=500&cursor=100%3Ab']);
  assert.deepEqual(res.items.map(x => x.document), ['a', 'b', 'c']);

  let calls = 0;
  const nf = await S.fetchAllProgress(async () => ({ ok: false, status: 404 }));
  assert.deepEqual([nf.ok, nf.unsupported, nf.status], [false, true, 404]);
  const bad = await S.fetchAllProgress(async () => { calls++; return { ok: true, status: 200, data: {} }; });
  assert.equal(bad.ok, false);
  assert.ok(calls < 3);
  const loop = await S.fetchAllProgress(async () => { calls++; return { ok: true, status: 200, data: { items: [{ document: 'x' }], next: 'same' } }; }, { maxPages: 5 });
  assert.equal(loop.ok, true);
  assert.equal(calls < 10, true);
});

test('syncRatings: push/pull/same/ask/unsupported/401 akışı ve örnek kitap yalıtımı', async () => {
  const dest = new Map();
  const pushCalls = [];
  const saved = [];
  const base = (id, rating) => ({ id, hash: 'd' + id, rating, ratingAt: 100, ratingBase: { a: ACCT, v: rating, t: 100 } });
  const world = (books, remote, opts = {}) => S.syncRatings({
    books, account: ACCT, now: () => NOW,
    remoteOf: b => remote[b.id],
    push: async b => {
      pushCalls.push([b.id, b.rating]);
      if (opts.push) return opts.push;
      dest.set(b.id, b.rating);
      return { ok: true, status: 200 };
    },
    save: async b => { saved.push(b.id); return true; },
    ask: async b => !!opts.takeRemote,
  });

  // push (yerel yeni), pull (sunucuda var), same (eşit taban), örnek atlanır
  const res = await world([
    { id: 'p', rating: 5, ratingAt: 200 },
    { id: 'u' },
    base('s', 3),
    { id: 'sample', isSample: true, rating: 1, ratingAt: 1, ratingBase: { a: ACCT, v: 1, t: 1 } },
  ], { p: null, u: 4, s: 3, sample: 2 });
  assert.deepEqual([res.pushed, res.pulled, res.same, res.kept, res.errors, res.unsupported], [1, 1, 1, 0, 0, false]);
  assert.deepEqual(pushCalls, [['p', 5]]);
  assert.deepEqual(dest.get('p'), 5);
  assert.deepEqual(saved.sort(), ['p', 's', 'u']);

  // çakışma: varsayılan yerel kalır; takeRemote ile sunucudaki alınır
  const conflict = [{ ...base('c', 3), rating: 4, ratingAt: 200 }];
  const kept = await world(conflict, { c: 5 });
  assert.deepEqual([kept.kept, kept.pushed, kept.pulled], [1, 0, 0]);
  const take = await world(conflict, { c: 5 }, { takeRemote: true });
  assert.deepEqual([take.pulled, take.pushed], [1, 0]);

  // sunucuda uç yok: hata değil, unsupported true ve erken durur
  const old = await world([
    { id: 'a', rating: 4, ratingAt: 1 },
    { id: 'b', rating: 2, ratingAt: 1 },
  ], { a: null, b: null }, { push: { ok: false, status: 404, unsupported: true } });
  assert.equal(old.unsupported, true);
  assert.equal(old.errors, 0);
  assert.equal(pushCalls.filter(([id]) => id === 'a' || id === 'b').length, 1);

  // 401: kalan kitaplar da hata sayılır
  const auth = await world([{ id: 'a', rating: 4, ratingAt: 1 }, { id: 'b', rating: 2, ratingAt: 1 }], { a: null, b: null }, { push: { ok: false, status: 401 } });
  assert.deepEqual([auth.errors, auth.reason], [2, 'auth']);
});

/* ---------- Yer işareti kimliği / BookOrbit uyumu ---------- */

test('bookmarkId: SHA-256(xpath) ilk 16 hex (CrossPoint Sync sözleşmesi)', () => {
  for (const xpath of ['/body/DocFragment[3]/body/p[12]/text().0', 'epubcfi(/6/14!/4/2/2[c01]:5)', 'şğü/İ', '']) {
    const expected = crypto.createHash('sha256').update(xpath, 'utf8').digest('hex').slice(0, 16);
    assert.equal(S.bookmarkId(xpath), expected, xpath);
    assert.match(S.bookmarkId(xpath), /^[0-9a-f]{16}$/);
  }
  assert.equal(S.sha256Hex('test'), '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08');
});

test('bookmarkPayload: sunucu sınırlarına uyar, name/vo göndermez, silmede yalnız id+deleted', () => {
  const long = 'a'.repeat(300);
  const p = S.bookmarkPayload({ id: '9f86d081884c7d65', cfi: 'epubcfi(/6/4!/4/2)', pct: 0.35, text: long, spine: 3, name: 'Kitap etiketi' });
  assert.deepEqual(p, {
    id: '9f86d081884c7d65', xpath: 'epubcfi(/6/4!/4/2)', percentage: 0.35,
    summary: 'a'.repeat(256), si: 3,
  });
  assert.ok(!('name' in p) && !('vo' in p));
  assert.equal(p.summary.length, S.MARK_SUMMARY_MAX);
  const cleared = S.bookmarkPayload({ id: 'x', cfi: 'epubcfi(/x)', pct: 0, text: '', spine: -1 });
  assert.deepEqual(cleared, { id: 'x', xpath: 'epubcfi(/x)', percentage: 0, summary: '', si: 0 });
  assert.deepEqual(S.bookmarkPayload({ id: 'x' }, true), { id: 'x', deleted: 1 });
});

test('mergeRemote: BookOrbit başlık değişikliği (name) Varak yer imine yansır ve idempotent kalır', () => {
  const local = [
    { id: 'm1', type: 'mark', bookId: 'b1', cfi: 'epubcfi(/6/4)', text: 'eski başlık', pct: 0.2 },
    { id: 'm2', type: 'mark', bookId: 'b1', cfi: 'epubcfi(/6/8)', text: 'yerel', pct: 0.4 },
  ];
  const marks = [
    { id: 'm1', xpath: 'epubcfi(/6/4)', summary: 'eski başlık', name: 'Yeni başlık', percentage: 0.2, updated_at: 100 },
    { id: 'm2', xpath: 'epubcfi(/6/8)', summary: 'eski', name: 'İstenmeyen', percentage: 0.4, updated_at: 100 },
    { id: 'm3', xpath: 'epubcfi(/6/12)', summary: 'özet', name: 'BookOrbit başlığı', percentage: 0.6, updated_at: 100 },
  ];
  const res = S.mergeRemote({
    bookId: 'b1', local, clips: [], marks, pendingClips: NONE(), pendingMarks: { deleted: new Set(), upsert: new Set(['m2']) }, now: NOW,
  });
  assert.equal(res.marksChanged, true);
  const byId = new Map(res.put.map(x => [x.id, x]));
  assert.equal(byId.get('m1').text, 'Yeni başlık');
  assert.equal(byId.has('m2'), false, 'bekleyen yerel değişiklik sunucu başlığıyla ezilmez');
  assert.equal(byId.get('m3').text, 'BookOrbit başlığı', 'yeni gelen yer iminde name özetten önce gelir');
  const after = local.map(x => (byId.has(x.id) ? byId.get(x.id) : x)).concat(byId.has('m3') ? [byId.get('m3')] : []);
  const again = S.mergeRemote({
    bookId: 'b1', local: after, clips: [], marks, pendingClips: NONE(), pendingMarks: { deleted: new Set(), upsert: new Set(['m2']) }, now: NOW,
  });
  assert.deepEqual(again.put, []);
  // silme tombstone'u hâlâ yereli siler
  const del = S.mergeRemote({
    bookId: 'b1', local: after, clips: [], marks: [{ id: 'm1', deleted: 1 }], pendingClips: NONE(), pendingMarks: NONE(), now: NOW,
  });
  assert.deepEqual(del.del, ['m1']);
  assert.equal(del.marksChanged, true);
});

/* ---------- app.js puan ağ katmanı (gerçek sözleşme ile VM) ---------- */

const appSrc = read('app.js');
const ratingBlock = appSrc.slice(
  appSrc.indexOf('/* ---------- Puan (rating): CrossPoint Sync iki yönlü eşitleme ---------- */'),
  appSrc.indexOf('async function syncPull(manual = false)'),
);

function jsonResponse(status, data) {
  return { ok: status >= 200 && status < 300, status, json: async () => data };
}

function appWorld({ books = [], cur = null, ks = async () => jsonResponse(200, {}) } = {}) {
  const db = new Map(books.map(b => [b.id, { ...b }]));
  const calls = [];
  const toasts = [];
  const homeBooks = books.map(b => ({ ...b }));
  const ctx = {
    VarakSync: S,
    cur: cur || null,
    homeBooks,
    bookActTarget: null,
    Mo: { isOpen: () => false },
    $: () => null,
    $$: () => [],
    syncOn: () => true,
    syncAccount: () => ACCT,
    docHash: b => b.hashContent || b.id,
    DB: {
      get: async (_, id) => (db.has(id) ? { ...db.get(id) } : undefined),
      put: async (_, b) => { db.set(b.id, { ...b }); },
    },
    allBooks: async () => [...db.values()].map(b => ({ ...b })),
    isSampleBook: S.isSampleBook,
    queueMeta: () => {},
    toast: (...a) => toasts.push(a[0]),
    askConfirm: async () => true,
    syncDiagSafe: () => {},
    syncDiagHttpCategory: status => (status === 401 ? 'auth' : [404, 405, 501].includes(status) ? 'unsupported' : status ? 'http' : 'network'),
    ks: async (url, opts = {}) => {
      const call = { url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : undefined };
      calls.push(call);
      return ks(call.url, call, opts);
    },
  };
  vm.createContext(ctx);
  vm.runInContext(
    ratingBlock + '\nthis.api = { syncRatingPush, syncRatingBook, syncRatingsAll, setBookRating, fetchRemoteRatings, ratingIsUnsupported, resetRatingCache: () => { ratingRemoteCache = null; ratingUnsupportedAccounts.clear(); } };',
    ctx,
  );
  return { db, calls, toasts, homeBooks, ctx, api: ctx.api };
}

const progress = items => jsonResponse(200, { items, next: null });

test('app puan gönderimi: PUT /api/v1/documents/{doc}/rating gövdesi ve taban kaydı', async () => {
  const b = { id: 'b1', title: 'Kitap', hashContent: 'doc1', rating: 3.5, ratingAt: 1234 };
  const w = appWorld({
    books: [b],
    ks: async (url, call) => (call.method === 'PUT' && url === '/api/v1/documents/doc1/rating'
      ? jsonResponse(200, { document: 'doc1', user_rating: 3.5 })
      : jsonResponse(404, {})),
  });
  const res = await w.api.syncRatingPush(b);
  assert.deepEqual([res.ok, res.pushed], [true, 1]);
  assert.deepEqual(w.calls, [{ url: '/api/v1/documents/doc1/rating', method: 'PUT', body: { rating: 3.5 } }]);
  assert.deepEqual(w.db.get('b1').ratingBase, { a: ACCT, v: 3.5, t: 1234 });
  assert.equal(w.db.get('b1').rating, 3.5);

  // Temizleme null gönderir
  const c = { id: 'b2', hashContent: 'doc2', rating: null, ratingAt: 99 };
  const clear = appWorld({ books: [c], ks: async () => jsonResponse(200, { document: 'doc2', user_rating: null }) });
  await clear.api.syncRatingPush(c);
  assert.deepEqual(clear.calls.at(-1).body, { rating: null });
  assert.deepEqual(clear.db.get('b2').ratingBase, { a: ACCT, v: null, t: 99 });
});

test('app puan sunucuda desteklenmiyorsa (404/405/501): hata değil, yerel puan korunur, not gösterilir ve gereksiz tekrar denenmez', async () => {
  const b = { id: 'b1', title: 'Kitap', hashContent: 'doc1', rating: 4, ratingAt: 500 };
  const w = appWorld({
    books: [b],
    ks: async (url, call) => {
      if (url.startsWith('/api/v1/progress?')) return progress([{ document: 'doc1', user_rating: null }]);
      return jsonResponse(404, { code: 2003, message: 'Not Found' });
    },
  });
  const res = await w.api.syncRatingPush(b);
  assert.deepEqual([res.ok, res.unsupported, res.status], [false, true, 404]);
  assert.equal(w.db.get('b1').rating, 4, 'yerel puan silinmez');
  assert.equal(w.db.get('b1').ratingBase, undefined, 'desteklenmeyen sunucu taban yazmaz');
  assert.equal(w.api.ratingIsUnsupported(ACCT), true);

  const before = w.calls.length;
  const again = await w.api.syncRatingBook(b);
  assert.deepEqual([again.ok, again.unsupported], [false, true]);
  assert.equal(w.calls.length, before, 'bilinen desteklenmeyen sunucuda otomatik eşitleme tekrar denemez');
  const forced = await w.api.syncRatingBook(b, { force: true });
  assert.equal(forced.unsupported, true);
  assert.ok(w.calls.length > before, 'elle eşitleme yeniden dener');
});

test('app puan çekme: GET /api/v1/progress sayfasından user_rating alınır, açık kitaba ve kitaplığa yazılır', async () => {
  const b = { id: 'b1', title: 'Kitap', hashContent: 'doc1', pct: 0.4 };
  const cur = { ...b };
  const w = appWorld({
    books: [b], cur,
    ks: async (url, call) => {
      if (url === '/api/v1/progress?include_history=1&limit=500') return progress([{ document: 'doc1', user_rating: 4.5 }]);
      return jsonResponse(404, {});
    },
  });
  const res = await w.api.syncRatingBook(b);
  assert.deepEqual([res.ok, res.pulled, res.changed], [true, 1, true]);
  assert.equal(w.db.get('b1').rating, 4.5);
  assert.equal(w.db.get('b1').ratingBase.v, 4.5);
  assert.equal(w.ctx.cur.rating, 4.5, 'açık kitabın bellekteki kaydı da güncellenir');
  assert.equal(w.ctx.homeBooks[0].rating, 4.5);
  assert.equal(w.calls[0].url, '/api/v1/progress?include_history=1&limit=500');
  assert.equal(w.calls[0].method, 'GET');

  // Aynı önbellekle ikinci çağrı yeni GET yapmaz, same döner
  const before = w.calls.length;
  const again = await w.api.syncRatingBook(b);
  assert.deepEqual([again.ok, again.same], [true, 1]);
  assert.equal(w.calls.length, before);
});

test('app puan yerel değişiklik + sunucu eski taban: push; çakışmada ask sonucu uygulanır', async () => {
  const local = { id: 'b1', title: 'Kitap', hashContent: 'doc1', rating: 5, ratingAt: 300, ratingBase: { a: ACCT, v: 3, t: 100 } };
  const pushed = [];
  const w = appWorld({
    books: [local],
    ks: async (url, call) => {
      if (url.startsWith('/api/v1/progress?')) return progress([{ document: 'doc1', user_rating: 3 }]);
      if (call.method === 'PUT') { pushed.push(call.body); return jsonResponse(200, { document: 'doc1', user_rating: 5 }); }
      return jsonResponse(404, {});
    },
  });
  const res = await w.api.syncRatingBook(local);
  assert.deepEqual([res.ok, res.pushed], [true, 1]);
  assert.deepEqual(pushed, [{ rating: 5 }]);
  assert.equal(w.db.get('b1').ratingBase.v, 5);

  const conflict = { id: 'b1', title: 'Kitap', hashContent: 'doc1', rating: 5, ratingAt: 300, ratingBase: { a: ACCT, v: 3, t: 100 } };
  const asks = [];
  const w2 = appWorld({
    books: [conflict],
    ks: async url => (url.startsWith('/api/v1/progress?') ? progress([{ document: 'doc1', user_rating: 4 }]) : jsonResponse(404, {})),
  });
  const kept = await w2.api.syncRatingBook(conflict, { ask: async (b, remote) => { asks.push([b.id, remote]); return false; } });
  assert.deepEqual([kept.kept, w2.db.get('b1').rating], [1, 5]);
  assert.deepEqual(asks, [['b1', 4]]);
  const taken = await w2.api.syncRatingBook(conflict, { ask: async () => true });
  assert.deepEqual([taken.pulled, w2.db.get('b1').rating, w2.db.get('b1').ratingBase.v], [1, 4, 4]);
});

test('app toplu puan eşitleme: örnek kitap atlanır, sayaçlar doğru, desteklenmeyen sunucuda sessiz kalır', async () => {
  const w = appWorld({
    books: [
      { id: 'pull', hashContent: 'd1' },
      { id: 'push', hashContent: 'd2', rating: 4, ratingAt: 10 },
      { id: 'same', hashContent: 'd3', rating: 2, ratingAt: 20, ratingBase: { a: ACCT, v: 2, t: 20 } },
      { id: 'sample', isSample: true, hashContent: 'd4' },
    ],
    ks: async (url, call) => {
      if (url.startsWith('/api/v1/progress?')) return progress([
        { document: 'd1', user_rating: 5 },
        { document: 'd2', user_rating: null },
        { document: 'd3', user_rating: 2 },
        { document: 'd4', user_rating: 1 },
      ]);
      if (call.method === 'PUT') return jsonResponse(200, { document: 'd2', user_rating: 4 });
      return jsonResponse(404, {});
    },
  });
  const res = await w.api.syncRatingsAll({ force: true });
  assert.deepEqual([res.ok, res.pulled, res.pushed, res.same, res.errors], [true, 1, 1, 1, 0]);
  assert.equal(w.db.get('pull').rating, 5);
  assert.equal(w.db.get('push').ratingBase.v, 4);
  assert.equal(w.db.get('sample').rating, undefined, 'örnek kitap puanı değişmez');
  assert.equal(w.calls.some(c => c.url.includes('d4')), false);
  assert.deepEqual(w.calls.filter(c => c.method === 'PUT').map(c => [c.url, c.body]), [['/api/v1/documents/d2/rating', { rating: 4 }]]);

  const old = appWorld({
    books: [{ id: 'push', hashContent: 'd2', rating: 4, ratingAt: 10 }],
    ks: async (url, call) => (url.startsWith('/api/v1/progress?') ? progress([{ document: 'd2', user_rating: null }]) : jsonResponse(404, {})),
  });
  const oldRes = await old.api.syncRatingsAll({ force: true });
  assert.deepEqual([oldRes.ok, oldRes.unsupported, oldRes.errors], [false, true, 1]);
  assert.equal(old.db.get('push').rating, 4);
});

test('setBookRating: yerel kayıt, örnek yalıtımı ve sunucu desteklenmiyor uyarısı', async () => {
  const b = { id: 'b1', title: 'Kitap', hashContent: 'doc1' };
  const w = appWorld({ books: [b], ks: async () => jsonResponse(404, {}) });
  await w.api.setBookRating(b, 3.5);
  assert.equal(w.db.get('b1').rating, 3.5);
  assert.equal(w.db.get('b1').ratingAt > 0, true);
  assert.equal(w.api.ratingIsUnsupported(ACCT), true);
  assert.ok(w.toasts.some(t => /Puan kaydedildi/.test(t)));
  assert.ok(w.toasts.some(t => /desteklemiyor/.test(t)));
  const before = JSON.stringify(w.db.get('b1'));
  const sample = { id: 'sample', isSample: true, hashContent: 'doc2' };
  await w.api.setBookRating(sample, 5);
  assert.equal(w.db.has('sample'), false);
  assert.equal(JSON.stringify(w.db.get('b1')), before);
});

/* ---------- UI / yedek sözleşmesi ---------- */

test('kitap detayında puan arayüzü ve erişilebilirlik sözleşmesi', () => {
  const html = read('index.html');
  const css = read('style.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const app = read('app.js');
  const block = html.slice(html.indexOf('id="baRating"'), html.indexOf('class="baQuickGrid"'));
  assert.match(block, /id="baRating"/);
  assert.equal((block.match(/class="baStar"/g) || []).length, 5, '5 yıldız düğmesi olmalı');
  assert.match(block, /id="baRatingClear"/);
  assert.match(block, /id="baRatingNote"/);
  assert.equal((block.match(/aria-label="[1-5] yıldız"/g) || []).length, 5);
  assert.match(css, /\.baStar\{[^}]*width:44px;height:44px/);
  assert.match(css, /\.baStar:focus-visible\{[^}]*outline:2px solid var\(--focus-ring\)/);
  assert.match(css, /\.baStarOn\{[^}]*color:var\(--accent\)/);
  assert.match(app, /renderBookRating\(b\);\n  openModal\('#mBookAct'\)/);
  assert.match(app, /#baStars'\)\.onclick = e =>/);
  assert.match(app, /setBookRating\(bookActTarget, null\)/);
  assert.match(html, /KOSync \/ CrossPoint:<\/b>[\s\S]*puanlar/);
  assert.match(app, /VarakSync\.bookmarkId\(loc\.start\.cfi\)/);
  assert.match(app, /VarakSync\.bookmarkPayload\(item, deleted\)/);
  assert.match(app, /\/api\/v1\/documents\/' \+ encodeURIComponent\(doc\) \+ '\/rating'/);
});

test('yedek geri yüklemede puan: yeni ratingAt kazanır, eski yedek yeni puanı ezmez', async () => {
  const B = require('../backup-core.js');
  const clone = x => JSON.parse(JSON.stringify(x));
  const fakeDb = init => {
    const data = { books: clone((init && init.books) || []), saved: [], stats: [], sessions: [] };
    return { data, all: async s => clone(data[s]), putMany: async ops => { for (const [s, list] of Object.entries(ops)) for (const v of list) { const i = data[s].findIndex(x => x.id === v.id); if (i < 0) data[s].push(clone(v)); else data[s][i] = clone(v); } } };
  };
  const db = fakeDb({ books: [{ id: 'b1', title: 'A', cfi: '', pct: 0, last: 0, added: 0, rating: 3, ratingAt: 100, ratingBase: { a: ACCT, v: 3, t: 100 } }] });
  await B.restore({ v: 1, books: [{ id: 'b1', title: 'A', rating: 5, ratingAt: 300, ratingBase: { a: ACCT, v: 5, t: 300 } }] }, db);
  assert.deepEqual([db.data.books[0].rating, db.data.books[0].ratingBase.v], [5, 5]);
  await B.restore({ v: 1, books: [{ id: 'b1', title: 'A', rating: 2, ratingAt: 200 }] }, db);
  assert.equal(db.data.books[0].rating, 5, 'daha eski yedekteki puan yeniyi ezmez');
  const fresh = fakeDb();
  await B.restore({ v: 1, books: [{ id: 'b2', title: 'B', rating: 4.5, ratingAt: 200, ratingBase: { a: ACCT, v: 4.5, t: 200 } }] }, fresh);
  assert.equal(fresh.data.books[0].rating, 4.5, 'yeni cihaza yedekten puan gelir');
});
