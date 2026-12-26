const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const R = require('../ask-registry.js');
const L = require('../lucide-icons.js');
const A = require('../ask-core.js');
const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const keys = list => list.map(c => c.key);

const UNIVERSAL = ['kisiler', 'olaylar', 'mekanlar', 'zaman', 'iliskiler', 'kurumlar', 'nesneler', 'gizemler', 'kavramlar', 'temalar', 'alintilar', 'gercek_baglantilar'];

test('registry: 12 evrensel kategori, 20 tür, 4 çapraz etiket, 6 kart şablonu; her simge pakette', () => {
  assert.deepStrictEqual(keys(R.UNIVERSAL), UNIVERSAL);
  assert.strictEqual(Object.keys(R.GENRES).length, 20);
  assert.deepStrictEqual(Object.keys(R.TAGS), ['seri_kitap', 'coklu_zaman_pov', 'ceviri_donem', 'ekli_metin']);
  assert.strictEqual(Object.keys(R.TEMPLATES).length, 6);
  const all = [...R.UNIVERSAL, ...Object.values(R.GENRES).flatMap(g => g.categories), ...Object.values(R.TAGS).flatMap(g => g.categories)];
  assert.strictEqual(new Set(keys(all)).size, all.length, 'kategori anahtarları tekil');
  for (const c of [...all, ...Object.values(R.TEMPLATES)]) {
    assert.ok(c.title, 'başlık');
    assert.ok(L.has(c.iconKey), `pakette yok: ${c.iconKey}`);
  }
});

test('sahibin kararları: kitap dışı bilgi yok, açılışta kendiliğinden güncelleme, Kişiler 6', () => {
  assert.strictEqual(R.RULES.outsideKnowledge, false);
  assert.strictEqual(R.RULES.refresh, 'onOpen');
  assert.strictEqual(R.RULES.castLimit, 6);
  const facts = R.UNIVERSAL.find(c => c.key === 'gercek_baglantilar');
  assert.strictEqual(facts.bookTextOnly, true);
  assert.strictEqual(R.UNIVERSAL.find(c => c.key === 'kisiler').limit, 6);
  const text = 'Ali Veli Can Ece Nur Ada Efe Oya';
  const people = text.split(' ').map(name => ({ name, aliases: [], lead: true }));
  assert.strictEqual(A.pickCast(people, text).length, 6);
});

test('tür → kategori eşlemesi: evrensel + türe özel + etiket, tekrarsız', () => {
  const got = R.categoriesFor({ primaryGenre: 'polisiye_gerilim', secondaryTags: ['seri_kitap'] });
  assert.deepStrictEqual(keys(got).slice(0, 12), UNIVERSAL);
  assert.deepStrictEqual(got.filter(c => c.source === 'genre').map(c => c.title), ['Şüpheliler', 'İpuçları ve Deliller', 'Yanıltıcı İzler', 'Kurbanlar ve Bağlantılar']);
  assert.ok(got.some(c => c.source === 'tag' && c.title === 'Geri Dönen Kişiler'));
  const two = R.categoriesFor({ primaryGenre: 'romantik', secondaryTags: ['tarihi_kurgu'] });
  assert.ok(two.some(c => c.title === 'İlişki Evreleri') && two.some(c => c.title === 'Gerçek ve Kurgu'));
  assert.strictEqual(new Set(keys(two)).size, two.length);
  assert.deepStrictEqual(keys(R.categoriesFor(null)), UNIVERSAL);
});

test('bilinmeyen tür ve etiket atılır; en çok 2 etiket', () => {
  assert.deepStrictEqual(
    R.sanitizeClassification({ primaryGenre: 'korku_gotik', secondaryTags: ['uydurma', 'korku_gotik', 'seri_kitap', 'seri_kitap', '__proto__', 'romantik', 'ekli_metin'] }),
    { primaryGenre: 'korku_gotik', secondaryTags: ['seri_kitap', 'romantik'] });
  assert.deepStrictEqual(R.sanitizeClassification({ primaryGenre: 'constructor', secondaryTags: ['romantik'] }), { primaryGenre: '', secondaryTags: ['romantik'] });
  for (const bad of [null, 'x', {}, { primaryGenre: 'yok', secondaryTags: 'romantik' }, { primaryGenre: 'seri_kitap' }]) assert.strictEqual(R.sanitizeClassification(bad), null);
});

test('simge: geçerli ad kullanılır; uydurma, boş ve __proto__ yedeğe, o da yoksa shapes’e düşer', () => {
  assert.strictEqual(R.resolveIcon('skull', 'users'), 'skull');
  for (const bad of ['yok-boyle-simge', '', null, undefined, '__proto__', 'constructor', 'toString', 5, '<svg onload=x>']) {
    assert.strictEqual(R.resolveIcon(bad, 'users'), 'users', String(bad));
    assert.strictEqual(R.resolveIcon(bad, 'yok'), 'shapes');
  }
  assert.strictEqual(R.groupIcon({ iconKey: 'skull', base: 'kisiler' }), 'skull');
  assert.strictEqual(R.groupIcon({ iconKey: 'uydurma', archetype: 'mekan', base: 'fikir' }), R.TEMPLATES.mekan.iconKey);
  assert.strictEqual(R.groupIcon({ icon: '🧠', base: 'fikir' }), 'lightbulb');
  assert.strictEqual(R.groupIcon({ base: 'gizem', archetype: '__proto__' }), 'search');
  const svg = R.iconSvg('skull');
  assert.ok(svg.startsWith('<svg class="i askLucide" data-n="skull" viewBox="0 0 24 24"'));
  assert.ok(svg.includes(L.icons.skull));
  assert.ok(R.iconSvg('<img src=x>').includes('data-n="shapes"'));
});

test('paket: lucide-static 1.95.0 tam gömülü; kısa liste ~350 ad ve hepsi pakette', () => {
  assert.strictEqual(L.version, '1.95.0');
  assert.ok(Object.keys(L.icons).length > 1500);
  for (const [name, inner] of Object.entries(L.icons)) assert.ok(/^(<(path|circle|rect|line|polyline|polygon|ellipse)( [a-z0-9-]+="[^"<>]*")*\/>)+$/.test(inner), name);
  assert.ok(R.ICON_CHOICES.length >= 300 && R.ICON_CHOICES.length <= 420, String(R.ICON_CHOICES.length));
  assert.strictEqual(new Set(R.ICON_CHOICES).size, R.ICON_CHOICES.length);
  assert.deepStrictEqual(R.ICON_CHOICES.filter(n => !L.has(n)), []);
  assert.strictEqual(JSON.parse(read('package.json')).devDependencies['lucide-static'], '1.95.0');
  const notices = read('THIRD_PARTY_NOTICES.md');
  assert.match(notices, /lucide-static/);
  assert.match(notices, /ISC License/);
  assert.match(notices, /Copyright \(c\) 2013-present Cole Bemis/);
});

test('yeni dosyalar uygulamaya, çevrimdışı önbelleğe ve APK’ya girer; yükleme sırası doğru', () => {
  const html = read('index.html');
  const at = f => html.indexOf(`<script src="${f}`);
  assert.ok(at('lucide-icons.js') > 0 && at('lucide-icons.js') < at('ask-registry.js') && at('ask-registry.js') < at('ask-core.js'));
  for (const f of ['lucide-icons.js', 'ask-registry.js']) {
    assert.ok(read('sw.js').includes(`'${f}'`), f);
    assert.ok(read('scripts/build-www.js').includes(`'${f}'`), f);
  }
});

/* ---------- Grup isteğinin içinde tür algılama ve simge ---------- */

test('grup isteği: tür, etiket, şablon ve simge listesini ister; kitap dışı bilgiyi yasaklar', () => {
  const opts = { provider: 'gemini', bookText: 'Okunan metin.', story: false, group: { title: 'Kavramlar' } };
  const text = A.buildGroupsRequest(opts).body.contents[0].parts.map(p => p.text).join('\n');
  for (const part of ['bookClassification', 'primaryGenre', 'secondaryTags', 'polisiye_gerilim', 'siir_antoloji', 'ekli_metin', 'iconKey', 'archetype', 'supheli', 'skull']) assert.ok(text.includes(part), part);
  assert.ok(!text.includes('tek emoji'));
  for (const req of [A.buildGroupsRequest(opts), A.buildGroupQuestionsRequest(opts)]) {
    assert.ok(req.body.contents[0].parts.map(p => p.text).join('\n').includes(R.REAL_WORLD_RULE));
  }
});

test('grup yanıtı: simge adı ve şablon doğrulanır; tür ayrıca okunur', () => {
  const raw = JSON.stringify({
    bookClassification: { primaryGenre: 'polisiye_gerilim', secondaryTags: ['seri_kitap', 'yok'] },
    groups: [
      { title: 'Şifreler', desc: 'd', iconKey: 'key-round', archetype: 'lore', base: 'gizem' },
      { title: 'İkili', desc: 'd', iconKey: 'uydurma', archetype: 'ikili', base: 'kisiler' },
      { title: 'Şehir', desc: 'd', iconKey: '__proto__', archetype: 'yok', base: 'mekan' },
      { title: 'Sırlar', desc: 'd', iconKey: 'skull', base: 'fikir' },
    ],
  });
  const groups = A.parseGroups(raw);
  assert.deepStrictEqual(groups.map(g => g.iconKey), ['key-round', R.TEMPLATES.ikili.iconKey, 'map-pin', 'skull']);
  assert.deepStrictEqual(groups.map(g => g.archetype), ['lore', 'ikili', undefined, undefined]);
  assert.deepStrictEqual(A.parseClassification(raw), { primaryGenre: 'polisiye_gerilim', secondaryTags: ['seri_kitap'] });
  assert.strictEqual(A.parseClassification('{"groups": []}'), null);
  assert.strictEqual(A.parseClassification('bozuk'), null);
});

test('eski askGrp kaydı okunur: emoji grubun base simgesine eşlenir, sürüm değişmez', () => {
  const old = { v: 1, g: { novel: { list: [{ title: 'Kavramlar', desc: 'd', icon: '🧠', base: 'fikir' }, { title: 'İpuçları', desc: 'd', icon: '🔬', base: 'gizem' }], n: 6000, ch: 1 } }, q: { k: { q: ['Bir soru mu bu?'], n: 6000 } } };
  const got = A.sanitizeAiStore(old);
  assert.strictEqual(got.v, 1);
  assert.deepStrictEqual(got.g.novel.list.map(g => [g.title, g.iconKey]), [['Kavramlar', 'lightbulb'], ['İpuçları', 'search']]);
  assert.ok(!('cls' in got.g.novel));
  assert.deepStrictEqual(got.q.k.q, ['Bir soru mu bu?']);
  const withCls = A.sanitizeAiStore({ v: 1, g: { novel: { ...old.g.novel, cls: { primaryGenre: 'romantik', secondaryTags: ['x'] } } }, q: {} });
  assert.deepStrictEqual(withCls.g.novel.cls, { primaryGenre: 'romantik', secondaryTags: [] });
  assert.deepStrictEqual(A.sanitizeAiStore(withCls).g.novel.cls, withCls.g.novel.cls);
});

/* ---------- Yedek: kayıtlı sorular ve sohbet geçmişi ---------- */

const memStore = init => {
  const m = new Map(Object.entries(init || {}));
  return { m, get length() { return m.size; }, key: i => [...m.keys()][i] ?? null, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};
const thread = (turns, extra = {}) => ({ id: 'b1|varak', bookId: 'b1', threadKey: 'varak', kind: 'varak', displayName: 'Varak', updatedAt: 10, turns, ...extra });
const turn = (q, at) => ({ q, a: q + ' cevabı', n: 5, at });

test('yedek: kayıtlı sorular ve sohbetler dosyaya girer; başka anahtar (API, önbellek) girmez', () => {
  const ls = memStore({
    'varak.askFav': JSON.stringify(['Kimler vardı?']),
    'varak.askFavBook.b1': JSON.stringify([{ q: 'Ali nerede?', n: 100, s: '' }]),
    'varak.askFavBook.b2': '[]',
    'varak.askGrp.b1': '{"v":1}',
    'varak.conn': '{"geminiKey":"gizli"}',
  });
  const data = A.askBackup(ls, [thread([turn('Soru?', 1)]), { bookId: '' }, thread([], { id: 'b3|varak', bookId: 'b3' })]);
  assert.deepStrictEqual(data.favs, ['Kimler vardı?']);
  assert.deepStrictEqual(data.bookFavs, { b1: [{ q: 'Ali nerede?', n: 100, s: '' }] });
  assert.deepStrictEqual(data.threads.map(t => t.id), ['b1|varak']);
  assert.ok(!JSON.stringify(data).includes('gizli'));
});

test('geri yükleme: mevcutla birleşir, tekrar oluşmaz; eski yedek ve bozuk alanlar zararsız', () => {
  const ls = memStore({
    'varak.askFav': JSON.stringify(['A?']),
    'varak.askFavBook.b1': JSON.stringify([{ q: 'Yerel soru?', n: 5, s: '' }]),
  });
  const data = { v: 1, favs: ['A?', 'B?', 7, null], bookFavs: { b1: [{ q: 'Yerel soru?', n: 5, s: '' }, { q: 'Yedek soru?', n: 9, s: '' }, { q: 3 }], b2: 'bozuk' }, threads: [] };
  A.restoreAskFavs(ls, data);
  A.restoreAskFavs(ls, data);
  assert.deepStrictEqual(JSON.parse(ls.getItem('varak.askFav')), ['A?', 'B?']);
  assert.deepStrictEqual(JSON.parse(ls.getItem('varak.askFavBook.b1')).map(f => f.q), ['Yerel soru?', 'Yedek soru?']);
  assert.strictEqual(ls.getItem('varak.askFavBook.b2'), null);
  const before = [...ls.m];
  for (const old of [undefined, null, 'x', {}]) A.restoreAskFavs(ls, old);
  assert.deepStrictEqual([...ls.m], before);

  const mine = thread([turn('Bir?', 1), turn('Üç?', 3)], { updatedAt: 3 });
  const theirs = thread([turn('Bir?', 1), turn('İki?', 2)], { updatedAt: 2 });
  const merged = A.mergeThread(mine, theirs);
  assert.deepStrictEqual(merged.turns.map(t => t.q), ['Bir?', 'İki?', 'Üç?']);
  assert.strictEqual(merged.updatedAt, 3);
  assert.deepStrictEqual(A.mergeThread(merged, theirs).turns.length, 3);
  assert.deepStrictEqual(A.mergeThread(undefined, theirs).turns.map(t => t.q), ['Bir?', 'İki?']);
  assert.strictEqual(A.mergeThread(mine, { bookId: '' }), null);
  assert.strictEqual(A.mergeThread(undefined, thread([])), null);
});

test('app.js yedeği askBackup ile yazar ve geri yükler; yedek penceresi bunu söyler', () => {
  const app = read('app.js');
  const out = app.slice(app.indexOf("$('#btnBackup').onclick"), app.indexOf("$('#btnRestore').onclick"));
  assert.ok(out.includes("askBackup(localStorage, await DB.all('askThreads'))") && out.includes('ask:'));
  const back = app.slice(app.indexOf("$('#backupFile').onchange"), app.indexOf("window.addEventListener('beforeinstallprompt'"));
  for (const part of ['restoreAskFavs(localStorage, d.ask)', 'mergeThread(', 'extra: { askThreads: threads }', 'VarakAsk.onRestore']) assert.ok(back.includes(part), part);
  assert.match(read('index.html'), /Yedeklenenler<\/div>\s*<p>[^<]*sohbet geçmişi[^<]*kayıtlı sorular/);
});
