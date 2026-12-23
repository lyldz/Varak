const test = require('node:test');
const assert = require('node:assert');
const K = require('../ask-catalog-core.js');
const A = require('../ask-core.js');

const CHUNK = 'Langdon Vatikan arşivine girdi. Kamerlengo onu Pantheon kapısında bekliyordu. '
  + 'Vittoria şifreli mektubu cebine koydu. "Hiçbir sır sonsuza dek saklanamaz," dedi Vittoria. '
  + 'Galileo bu kitabı Roma’da saklamıştı. İsviçreli Muhafızlar kapıyı tuttu.';
const cats = K.catalogCategories({ primaryGenre: 'polisiye_gerilim', secondaryTags: [] }, false);
const rec = (name, evidence, extra = {}) => ({ name, summary: name + ' özeti', evidence, ...extra });
const raw = categories => JSON.stringify({ categories });
const keys = list => list.map(c => c.key);

test('istenen kategoriler: Kişiler ve Olaylar kendi ekranında; öyküde öyküler arası kategoriler istenmez', () => {
  assert.ok(!keys(cats).includes('kisiler') && !keys(cats).includes('olaylar'));
  assert.ok(keys(cats).includes('mekanlar') && keys(cats).includes('supheliler') && keys(cats).includes('gercek_baglantilar'));
  const story = keys(K.catalogCategories({ primaryGenre: 'oyku_seckisi' }, true));
  for (const k of ['oyku_dizini', 'ortak_temalar', 'tekrar_tipler']) assert.ok(!story.includes(k), k);
});

test('doğrulama: kanıtı metinde olmayan ve somut adı metinde geçmeyen kayıt atılır', () => {
  const got = K.parseCatalog(raw({
    mekanlar: [
      rec('Pantheon', 'Kamerlengo onu Pantheon kapısında bekliyordu.', { status: 'bekleme yeri', tags: ['Roma', 'a', 'b', 'c'] }),
      rec('Vatikan arşivi', 'Langdon Vatikan arşivine girdi.'),
      rec('Kolezyum', 'Langdon Vatikan arşivine girdi.'), // ad metinde yok
      rec('Roma', 'Langdon Roma sokaklarında koştu.'),    // kanıt metinde yok
      rec('Kapı', 'kapı'),                                 // kanıt çok kısa
      rec('Pantheon', 'Kamerlengo onu Pantheon kapısında bekliyordu.'), // tekrar
    ],
    nesneler: [rec('Şifreli mektup', 'Vittoria şifreli mektubu cebine koydu.')], // ek almış ad
    temalar: [rec('Gizlilik ve ifşa', '"Hiçbir sır sonsuza dek saklanamaz," dedi Vittoria.')],
    uydurma: [rec('X', 'Langdon Vatikan arşivine girdi.')],
    mekanlar_2: 'bozuk',
  }), CHUNK, cats);
  assert.deepStrictEqual(got.mekanlar.map(x => x.name), ['Pantheon', 'Vatikan arşivi']);
  assert.deepStrictEqual(got.mekanlar[0].tags, ['Roma', 'a', 'b']);
  assert.strictEqual(got.nesneler[0].name, 'Şifreli mektup');
  assert.strictEqual(got.temalar[0].name, 'Gizlilik ve ifşa');
  assert.ok(!('uydurma' in got));
});

test('alıntı birebir değilse atılır; gerçek bağlantılarda modelin yorumu değil kitabın cümlesi gösterilir', () => {
  const got = K.parseCatalog(raw({
    alintilar: [
      { name: 'Hiçbir sır sonsuza dek saklanamaz', summary: 'Vittoria söyler' },
      { name: 'Hiçbir sır sonsuza kadar saklanamaz', summary: 'x' },
    ],
    gercek_baglantilar: [rec('Galileo', 'Galileo bu kitabı Roma’da saklamıştı.', { summary: '1564’te Pisa’da doğan gökbilimci.', status: 'gerçek' })],
  }), CHUNK, cats);
  assert.deepStrictEqual(got.alintilar.map(x => x.name), ['Hiçbir sır sonsuza dek saklanamaz']);
  assert.strictEqual(got.gercek_baglantilar[0].summary, 'Galileo bu kitabı Roma’da saklamıştı.');
  assert.strictEqual(got.gercek_baglantilar[0].status, '');
  assert.ok(!JSON.stringify(got).includes('1564'));
});

test('uzunluk sınırları; bozuk ya da yarım yanıt null (tarama tamam sayılmaz)', () => {
  const long = 'kelime '.repeat(80);
  const got = K.parseCatalog(raw({ temalar: Array.from({ length: 20 }, (_, i) => rec(`Tema ${i} ` + long, 'Langdon Vatikan arşivine girdi.', { summary: long, status: long })) }), CHUNK, cats);
  assert.strictEqual(got.temalar.length, K.MAX_PER_CATEGORY);
  assert.ok(got.temalar[0].name.length <= 80 && got.temalar[0].summary.length <= 180 && got.temalar[0].status.length <= 30);
  assert.strictEqual(K.parseCatalog('{"categories": {"temalar": [{"name": "Yar', CHUNK, cats), null);
  assert.strictEqual(K.parseCatalog('{"baska": 1}', CHUNK, cats), null);
  assert.deepStrictEqual(K.parseCatalog('{"categories": {}}', CHUNK, cats), {});
});

const item = (name, extra = {}) => ({ name, aliases: [], summary: name + ' özeti', status: '', tags: [], ...extra });

test('konumu kod yazar; geri dönünce sonraki kayıt, özet, durum ve takma ad görünmez', () => {
  let c = K.mergeCatalog(K.emptyCatalog(), { mekanlar: [item('Pantheon', { summary: 'ilk', n: 999999 })] }, 10000);
  c = K.mergeCatalog(c, { mekanlar: [item('Tapınak', { aliases: ['Pantheon'], summary: 'sonra', status: 'yıkıldı' }), item('Kale')] }, 30000);
  assert.strictEqual(c.cats.mekanlar.length, 2, 'aynı varlık iki kez oluşmaz');
  const now = K.visibleCatalog(c, 30000).mekanlar;
  assert.deepStrictEqual(now.map(x => [x.name, x.summary, x.status, x.aliases]), [['Pantheon', 'sonra', 'yıkıldı', ['Tapınak']], ['Kale', 'Kale özeti', '', []]]);
  const back = K.visibleCatalog(c, 10000).mekanlar;
  assert.deepStrictEqual(back.map(x => [x.name, x.summary, x.status, x.aliases]), [['Pantheon', 'ilk', '', []]]);
  assert.deepStrictEqual(K.visibleCatalog(c, 10000 - A.SPOILER_SLACK - 1), {});
  assert.deepStrictEqual(K.visibleCatalog(c, 0), {});
  assert.ok(!K.knownNames(c, cats, 10000).includes('Kale') && !K.knownNames(c, cats, 10000).includes('Tapınak'));
  assert.ok(K.knownNames(c, cats, 30000).includes('Kale'));
});

test('eşik 2 kayıt; yoğun olan önde, taşanlar Tüm kategoriler’e; tür kategorisi eşitlikte önce', () => {
  const two = [item('a'), item('b')], three = [...two, item('c')];
  const view = { mekanlar: two, temalar: three, supheliler: two, zaman: two, kurumlar: two, nesneler: [item('tek')] };
  const { main, more } = K.layoutCatalog(view, cats);
  assert.deepStrictEqual(main.map(x => [x.key, x.count]), [['temalar', 3], ['supheliler', 2], ['mekanlar', 2], ['zaman', 2]]);
  assert.deepStrictEqual(more.map(x => x.key), ['kurumlar']);
  assert.deepStrictEqual(K.layoutCatalog({}, cats), { main: [], more: [] });
});

/* ---------- D: aşamalı güncelleme ---------- */

const done = (n, ch) => ({ ...K.emptyCatalog(), n, end: n, ch });

test('tarama planı: ilk açılışta baştan; sonra yalnız yeni bölümde ve yalnız yeni metin; geri dönünce istek yok', () => {
  assert.strictEqual(K.planScan(K.emptyCatalog(), { len: 1000, chapters: 1 }), null);
  assert.deepStrictEqual(K.planScan(K.emptyCatalog(), { len: 9000, chapters: 2 }), { from: 0, end: 9000 });
  assert.strictEqual(K.planScan(done(9000, 2), { len: 15000, chapters: 2 }), null, 'aynı bölümde yeniden istek yok');
  assert.deepStrictEqual(K.planScan(done(9000, 2), { len: 15000, chapters: 3 }), { from: 9000, end: 15000 });
  assert.strictEqual(K.planScan(done(9000, 2), { len: 9500, chapters: 3 }), null, 'yeni metin çok az');
  assert.strictEqual(K.planScan(done(9000, 2), { len: 5000, chapters: 1 }), null);
  assert.strictEqual(K.planScan(done(9000, 1), { len: 20000, chapters: 1 }), null);
  assert.deepStrictEqual(K.planScan(done(9000, 1), { len: 29000, chapters: 1 }), { from: 9000, end: 29000 }, 'başlıksız kitap');
});

test('yarım kalan tarama kaldığı yerden sürer; iki kez geçersiz yanıt alan yer aynı bölümde denenmez', () => {
  const half = { ...K.emptyCatalog(), n: 180000, end: 500000, ch: 4 };
  assert.deepStrictEqual(K.planScan(half, { len: 500000, chapters: 4 }), { from: 180000, end: 500000 });
  assert.deepStrictEqual(K.planScan(half, { len: 300000, chapters: 3 }), { from: 180000, end: 300000 });
  assert.strictEqual(K.planScan(half, { len: 100000, chapters: 2 }), null);
  let bad = K.markFailed(K.emptyCatalog(), { from: 0, chapters: 2 });
  assert.ok(K.planScan(bad, { len: 9000, chapters: 2 }), 'bir kez daha denenir');
  bad = K.markFailed(bad, { from: 0, chapters: 2 });
  assert.strictEqual(K.planScan(bad, { len: 9000, chapters: 2 }), null);
  assert.ok(K.planScan(bad, { len: 9000, chapters: 3 }));
});

test('parçalama: DeepSeek 180 binlik parçalar, Gemini tek parça; parçalar metni boşluksuz kaplar', () => {
  const text = ('satır '.repeat(100) + '\n').repeat(800); // ~480 bin
  let from = 0;
  const parts = [];
  while (from < text.length) { const to = K.chunkEnd(text, from, text.length, 'deepseek'); parts.push(text.slice(from, to)); from = to; }
  assert.strictEqual(parts.join(''), text);
  assert.strictEqual(parts.length, 3);
  assert.ok(parts.every(p => p.length <= 180000));
  assert.strictEqual(K.chunkCount(0, text.length, 'deepseek'), 3);
  assert.strictEqual(K.chunkEnd(text, 0, text.length, 'gemini'), text.length);
});

test('istek: yalnız yeni parça gider; bilinen adlar, kanıt kuralı, kitap dışı bilgi yasağı ve JSON çıktı', () => {
  const opts = { provider: 'deepseek', bookText: 'YENİ PARÇA metni.', categories: cats, known: 'mekanlar: Pantheon', from: 5000, story: false };
  const req = K.buildCatalogRequest(opts);
  const user = req.body.messages[1].content;
  assert.ok(user.startsWith('KİTAP METNİ') && user.includes('YENİ PARÇA metni.'));
  for (const part of ['KİTAP BÖLÜMLERİ', 'mekanlar: Pantheon', 'evidence', A.registry.REAL_WORLD_RULE, 'mekanlar =', 'supheliler =', 'yeni okunan parça']) assert.ok(user.includes(part), part);
  assert.ok(!user.includes('kisiler ='));
  assert.strictEqual(req.body.max_tokens, 8192);
  assert.deepStrictEqual(req.body.response_format, { type: 'json_object' });
  const gem = K.buildCatalogRequest({ ...opts, provider: 'gemini', from: 0, known: '' });
  assert.strictEqual(gem.body.generationConfig.responseMimeType, 'application/json');
});

test('saklı katalog okunur; bozuk kayıt boş sayılır', () => {
  const c = K.mergeCatalog(K.emptyCatalog(), { mekanlar: [item('Pantheon')] }, 100);
  assert.deepStrictEqual(K.sanitizeCatalog(JSON.parse(JSON.stringify(c))), c);
  for (const bad of [null, 'x', { v: 9 }, { v: 1, cats: 'x' }]) assert.deepStrictEqual(K.sanitizeCatalog(bad).cats, {});
  const dirty = {
    v: 1, n: 100, end: 100, ch: 1,
    cats: {
      mekanlar: [
        { name: 'Bozuk', firstSeen: 10, aliases: [null, { a: '' }, { a: 'B', n: 10 }], facts: [null, 'bad', { n: 20, summary: 'ok', status: 'açık', tags: ['a', 42] }] },
        { name: 'BosFact', firstSeen: 1, aliases: [], facts: [null] },
      ],
    },
  };
  const clean = K.sanitizeCatalog(dirty);
  assert.equal(clean.cats.mekanlar.length, 1);
  assert.deepStrictEqual(clean.cats.mekanlar[0].aliases, [{ a: 'B', n: 10 }]);
  assert.deepStrictEqual(clean.cats.mekanlar[0].facts, [{ n: 20, summary: 'ok', status: 'açık', tags: ['a'] }]);
  const vis = K.visibleCatalog(clean, 100);
  assert.equal(vis.mekanlar[0].name, 'Bozuk');
});
