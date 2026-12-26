'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../sync-core.js');

const ACCT = 'https://sync.example|u';
const NOW = 1_800_000_000_000;
const book = (o = {}) => ({ id: 'b1', title: 'Kitap', cfi: 'epubcfi(/6/8!/4/2)', pct: 0.6, posAt: NOW, ...o });
const remote = (o = {}) => ({ percentage: 0.2, progress: 'epubcfi(/6/4!/4/2)', device_id: 'OTHER', device: 'Telefon', timestamp: NOW / 1000 - 3600, ...o });

// Sahte sunucu + sahte depo: syncAll'un gerçek akışı
function world(books, remotes, opts = {}) {
  const db = new Map(books.map(b => [b.id, { ...b }]));
  const pushed = [], asked = [], gets = [];
  return {
    db, pushed, asked, gets,
    run: () => S.syncAll({
      books: [...db.values()].map(b => ({ ...b })), account: ACCT, deviceId: 'ME', now: () => NOW,
      getRemote: async b => {
        gets.push(b.id);
        const r = remotes[b.id];
        if (r === 'net') throw new TypeError('fetch failed');
        if (typeof r === 'number') return { ok: false, status: r };
        return { ok: true, status: 200, data: r || {} };
      },
      push: async b => { pushed.push([b.id, b.pct]); return opts.push || { ok: true, status: 200 }; },
      save: async b => { db.set(b.id, b); return true; },
      ask: async b => { asked.push(b.id); return !!opts.takeRemote; },
    }),
  };
}

/* ---------- D1: konum ---------- */
test('D1: çevrimdışı okunan yeni yerel konum eski sunucu konumuyla ezilmez, sunucuya gönderilir', async () => {
  const w = world([book()], { b1: remote() });
  const res = await w.run();
  assert.equal(w.db.get('b1').pct, 0.6);
  assert.equal(w.db.get('b1').cfi, 'epubcfi(/6/8!/4/2)');
  assert.deepEqual(w.pushed, [['b1', 0.6]]);
  assert.equal(res.pushed, 1);
});

test('D1: yerel değişmemişse uzaktaki yeni konum alınır ve konum zamanı işlenir', async () => {
  const w = world([book({ pct: 0.3, syncBase: { a: ACCT, pct: 0.3, t: NOW } })], { b1: remote({ percentage: 0.5, timestamp: NOW / 1000 + 10 }) });
  const res = await w.run();
  assert.equal(w.db.get('b1').pct, 0.5);
  assert.equal(w.db.get('b1').posAt, NOW + 10000);
  assert.deepEqual(w.db.get('b1').syncBase, { a: ACCT, pct: 0.5, t: NOW + 10000 });
  assert.equal(res.pulled, 1);
});

test('D1: iki taraf da değişmiş ve uzak daha yeniyse sorulur; hayır denirse yerel aynen kalır', async () => {
  const b = book({ syncBase: { a: ACCT, pct: 0.3 } });
  const w = world([b], { b1: remote({ percentage: 0.8, timestamp: NOW / 1000 + 100 }) });
  const res = await w.run();
  assert.deepEqual(w.asked, ['b1']);
  assert.deepEqual(w.db.get('b1'), b);
  assert.deepEqual(w.pushed, []);
  assert.equal(res.kept, 1);
  const yes = world([b], { b1: remote({ percentage: 0.8, timestamp: NOW / 1000 + 100 }) }, { takeRemote: true });
  await yes.run();
  assert.equal(yes.db.get('b1').pct, 0.8);
});

test('D1: konum zamanı olmayan eski kayıt farklı konumla karşılaşınca sorulur', async () => {
  const w = world([book({ posAt: undefined })], { b1: remote() });
  await w.run();
  assert.deepEqual(w.asked, ['b1']);
  assert.equal(w.db.get('b1').pct, 0.6);
});

test('D1: CFI taşımayan uzak konum yerel CFI yi sormadan silmez', async () => {
  const w = world([book({ pct: 0.3, syncBase: { a: ACCT, pct: 0.3, t: NOW } })], { b1: remote({ percentage: 0.5, progress: '/body/DocFragment[8]/body/p[4]', timestamp: NOW / 1000 + 10 }) });
  await w.run();
  assert.deepEqual(w.asked, ['b1']);
  assert.equal(w.db.get('b1').cfi, 'epubcfi(/6/8!/4/2)');
  assert.equal(w.db.get('b1').pct, 0.3);
});

test('D1: konumu olmayan kitap uzak konumu alır; aynı cihaz kimliği olsa da 0 sunucuya yazılmaz', async () => {
  const w = world([book({ cfi: '', pct: 0, posAt: undefined })], { b1: remote({ device_id: 'ME', progress: '/body/x', percentage: 0.4 }) });
  await w.run();
  assert.equal(w.db.get('b1').pct, 0.4);
  assert.deepEqual(w.pushed, []);
});

test('D1: sunucuda bu cihazın eski yüklemesi varsa yerel gönderilir; başka hesabın tabanı sayılmaz', async () => {
  const w = world([book()], { b1: remote({ device_id: 'ME', timestamp: NOW / 1000 + 500 }) });
  await w.run();
  assert.deepEqual(w.pushed, [['b1', 0.6]]);
  assert.equal(S.decide(book({ posAt: undefined, syncBase: { a: 'baska', pct: 0.6 } }), remote(), { account: ACCT, deviceId: 'ME' }), 'ask');
});

test('D1: sunucuda kayıt yoksa sıfırlamadan sonra geri yazılmaz, yeni okuma yazılır', async () => {
  const reset = world([book({ syncBase: { a: ACCT, pct: 0.6, t: NOW } })], { b1: {} });
  await reset.run();
  assert.deepEqual(reset.pushed, []);
  const fresh = world([book()], { b1: 404 });
  const res = await fresh.run();
  assert.deepEqual(fresh.pushed, [['b1', 0.6]]);
  assert.equal(res.errors, 0);
});

test('D1: ağ, 401 ve 500 hata sayılır; "güncel ✓" denmez', async () => {
  const b2 = book({ id: 'b2' }), b3 = book({ id: 'b3' });
  const five = await world([book(), b2], { b1: 500, b2: remote({ percentage: 0.6 }) }).run();
  assert.equal(five.errors, 1);
  assert.match(S.syncMessage(five), /1 kitap eşitlenemedi.*500/);
  assert.doesNotMatch(S.syncMessage(five), /✓/);

  const auth = world([book(), b2, b3], { b1: 401 });
  const a = await auth.run();
  assert.equal(a.errors, 3);
  assert.deepEqual(auth.gets, ['b1']);
  assert.match(S.syncMessage(a), /parola/);

  const net = await world([book(), b2], { b1: 'net' }).run();
  assert.equal(net.errors, 2);
  assert.match(S.syncMessage(net), /ulaşılamadı/);
  assert.doesNotMatch(S.syncMessage(net), /✓/);

  const pf = await world([book()], { b1: remote() }, { push: { ok: false, status: 500 } }).run();
  assert.equal(pf.errors, 1);
  assert.equal(pf.pushed, 0);

  assert.match(S.syncMessage(await world([book()], { b1: remote({ percentage: 0.6 }) }).run()), /güncel ✓/);
});

test('D1: açılıp okunmamış kitabın başlangıç konumu sunucuya yazılmaz', async () => {
  const w = world([book({ cfi: 'epubcfi(/6/2!/4)', pct: 0, posAt: undefined })], { b1: remote({ device_id: 'ME', percentage: 0.4 }) });
  await w.run();
  assert.deepEqual(w.pushed, []);
  assert.equal(w.db.get('b1').pct, 0.4);
});

test('D1: konum zamanı aynıyken küçük değer oynaması yerel değişiklik sayılmaz', () => {
  const b = book({ pct: 0.302, syncBase: { a: ACCT, pct: 0.3, t: NOW } });
  assert.equal(S.decide(b, remote({ percentage: 0.5, timestamp: NOW / 1000 + 10 }), { account: ACCT, deviceId: 'ME' }), 'pull');
});

test('D1: sunucu yerelden eski bir konum döndürürse sessizce alınmaz', () => {
  const b = book({ syncBase: { a: ACCT, pct: 0.6, t: NOW } });
  assert.equal(S.decide(b, remote(), { account: ACCT, deviceId: 'ME' }), 'ask');
});

test('D1: konum zamanı yalnız konum gerçekten değişince ilerler', () => {
  const b = book({ posAt: 5 });
  S.stampPosition(b, { cfi: 'epubcfi(/x)', pct: 0.6001 }, NOW);
  assert.equal(b.posAt, 5);
  S.stampPosition(b, { cfi: 'epubcfi(/y)', pct: 0.61 }, NOW);
  assert.equal(b.posAt, NOW);
});

/* ---------- D3: kalıcı kuyruk ---------- */
const memStore = () => { const m = new Map(); return { m, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
function fakeServer() {
  const s = { online: true, status: 200, got: new Map(), calls: 0 };
  s.send = async e => {
    s.calls++;
    if (!s.online) throw new TypeError('offline');
    if (s.status !== 200) return { ok: false, status: s.status };
    s.got.set(`${e.kind}|${e.doc}|${e.id}`, e.payload);
    return { ok: true, status: 200 };
  };
  return s;
}
const queue = (storage, server, account = () => ACCT) => S.createQueue({ storage, send: server.send, account });

test('D3: çevrimdışı eklenen not uygulama yeniden açılınca gönderilir; yinelenen gönderim zararsız', async () => {
  const st = memStore(), srv = fakeServer();
  srv.online = false;
  const q = queue(st, srv);
  q.put('clip', 'd1', 'n1', { id: 'n1', text: 'alıntı' });
  q.put('mark', 'd1', 'm1', { id: 'm1' });
  q.put('session', 'd1', 's1', { session_id: 's1', seconds: 60 });
  await q.flush();
  assert.equal(q.size(), 3);
  assert.equal(srv.got.size, 0);

  srv.online = true;
  const again = queue(st, srv); // yeniden açılış
  await again.flush();
  await again.flush();
  assert.equal(srv.got.size, 3);
  assert.equal(again.size(), 0);
  assert.equal(srv.calls, 1 + 3);
});

test('D3: çevrimdışı silinen not eklemeyi bastırır ve geri gelmez', async () => {
  const st = memStore(), srv = fakeServer();
  srv.online = false;
  const q = queue(st, srv);
  q.put('clip', 'd1', 'n1', { id: 'n1', text: 'alıntı' });
  q.put('clip', 'd1', 'n1', { id: 'n1', deleted: 1 });
  assert.equal(q.size(), 1);
  assert.deepEqual([...q.pending('clip', 'd1').deleted], ['n1']);
  srv.online = true;
  await q.flush();
  assert.deepEqual(srv.got.get('clip|d1|n1'), { id: 'n1', deleted: 1 });
});

test('D3: gönderim sürerken yapılan değişiklik kaybolmaz', async () => {
  const st = memStore(), srv = fakeServer();
  let release;
  const send = srv.send;
  let first = true;
  srv.send = async e => { if (first) { first = false; await new Promise(r => (release = r)); } return send(e); };
  const q = queue(st, srv);
  q.put('clip', 'd1', 'n1', { id: 'n1', note: 'eski' });
  const p = q.flush();
  q.put('clip', 'd1', 'n1', { id: 'n1', note: 'yeni' });
  release();
  await p;
  await q.flush();
  assert.equal(srv.got.get('clip|d1|n1').note, 'yeni');
  assert.equal(q.size(), 0);
});

test('D3: 401 ve 500 kuyrukta tutar; başka sunucu hesabının kayıtları oraya gitmez; parola kuyruğa girmez', async () => {
  const st = memStore(), srv = fakeServer();
  let acct = ACCT;
  const q = queue(st, srv, () => acct);
  q.put('clip', 'd1', 'n1', { id: 'n1' });
  q.put('clip', 'd1', 'n2', { id: 'n2' });
  srv.status = 401;
  await q.flush();
  assert.equal(srv.calls, 1);
  assert.equal(q.size(), 2);
  srv.status = 200;
  acct = 'https://baska|u';
  await q.flush();
  assert.equal(srv.got.size, 0);
  acct = ACCT;
  await q.flush();
  assert.equal(q.size(), 0);
  q.put('clip', 'd1', 'n3', { id: 'n3' });
  assert.doesNotMatch(st.getItem(S.QUEUE_KEY), /pass|x-auth/i);
});

/* ---------- Sunucu notlarını çekme: sayfalama + bekleyen silmeler ---------- */
function pagedServer(n, size) {
  const items = Array.from({ length: n }, (_, i) => ({ id: 'r' + i, text: 't' + i, updated_at: 100 + Math.floor(i / 3) }));
  const paths = [];
  return {
    paths,
    get: async query => {
      paths.push(query);
      const since = Number(new URLSearchParams(query).get('since') || 0);
      const list = items.filter(x => x.updated_at > since);
      const page = list.slice(0, size);
      return { ok: true, status: 200, data: { items: page, more: list.length > page.length, until: page.length ? page[page.length - 1].updated_at : since } };
    },
  };
}
test('G2: 200 ve 100 sınırını aşan kayıtlar sayfa sayfa eksiksiz alınır', async () => {
  const srv = pagedServer(457, 100);
  const items = await S.fetchAllItems(srv.get);
  assert.equal(items.length, 457);
  assert.equal(new Set(items.map(i => i.id)).size, 457);
  assert.ok(srv.paths.length >= 5);
});
test('G2: ilerlemeyen sunucu döngüye sokmaz; hata bildirilir', async () => {
  let n = 0;
  await S.fetchAllItems(async () => { n++; return { ok: true, data: { items: [{ id: 'x' }], until: 1, more: true } }; });
  assert.ok(n < 5);
  await assert.rejects(S.fetchAllItems(async () => ({ ok: false, status: 500 })));
});

test('D3: çekme, bekleyen silmeyi geri getirmez ve gönderilmemiş notu ezmez', () => {
  const local = [{ id: 'n2', type: 'hl', bookId: 'b1', text: 'iki', note: 'yeni yerel' }];
  const clips = [{ id: 'n1', text: 'bir' }, { id: 'n2', text: 'iki', note: 'eski sunucu' }, { id: 'n3', text: 'üç' }];
  const marks = [{ id: 'm1', xpath: 'x' }];
  const res = S.mergeRemote({ bookId: 'b1', local, clips, marks, now: NOW,
    pendingClips: { deleted: new Set(['n1']), upsert: new Set(['n2']) }, pendingMarks: { deleted: new Set(['m1']), upsert: new Set() } });
  assert.deepEqual(res.put.map(x => x.id), ['n3']);
  assert.deepEqual(res.del, []);
});

/* ---------- G2: CFI'siz vurguyu metinden konumlandırma ---------- */
const sec = (...parts) => parts.map(([text, block]) => ({ text, block }));
const sections = [
  sec(['Uzun ve ince bir yoldayım, ', 0], ['gidiyorum ', 0], ['gündüz gece.', 1]),
  sec(['Bilmiyorum ne hal­deyim.', 0], ['gidiyorum ', 0]),
];
test('G2: tek eşleşen alıntı, düğüm ve satır sınırını aşsa da yeriyle bulunur', () => {
  const [hit] = S.locateQuotes(sections, ['yoldayım,   gidiyorum\ngündüz']);
  assert.equal(hit.section, 0);
  assert.deepEqual([hit.start, hit.end], [{ seg: 0, off: 17 }, { seg: 2, off: 6 }]);
  const [soft] = S.locateQuotes(sections, ['ne haldeyim']);
  assert.equal(soft.section, 1);
  assert.equal(soft.start.off, 'Bilmiyorum '.length);
});
test('G2: çok eşleşen, bulunmayan ya da boş alıntı konumlandırılmaz', () => {
  assert.deepEqual(S.locateQuotes(sections, ['gidiyorum', 'yok böyle', '  ']), [null, null, null]);
});

test('D1: kuyrukta bekleyen kayıt varsa "güncel ✓" denmez, sayı gösterilir', async () => {
  const res = await world([book()], { b1: remote({ percentage: 0.6 }) }).run();
  assert.match(S.syncMessage(res, 2), /2 not\/oturum gönderilemedi/);
  assert.doesNotMatch(S.syncMessage(res, 2), /✓/);
});

test('D3: not ucu olmayan düz KOReader sunucusunda kuyruk birikmez, çekme hata sayılmaz', async () => {
  const st = memStore(), srv = fakeServer();
  const q = queue(st, srv);
  q.put('clip', 'd1', 'n1', { id: 'n1' });
  srv.status = 404;
  await q.flush();
  assert.equal(q.size(), 0);
  assert.deepEqual(await S.fetchAllItems(async () => ({ ok: false, status: 404 })), []);
});
