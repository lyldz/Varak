const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const S = require('../scrub-core.js');

const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

test('locateAtFraction: gerçek bölüm oranlarına göre uzun/kısa bölümleri doğru eşler', () => {
  // Kapak %2, Önsöz %3, Bölüm 1 %45, Bölüm 2 %50 (foliate getSectionFractions + Number.EPSILON)
  const fracs = [0, 0.02, 0.05, 0.50, 1.0].map(x => x + Number.EPSILON);
  const a = S.locateAtFraction(0.01, fracs, 4);
  assert.strictEqual(a.index, 0);
  assert.ok(Math.abs(a.fracInSec - 0.5) < 0.02);

  const b = S.locateAtFraction(0.04, fracs, 4);
  assert.strictEqual(b.index, 1);

  const c = S.locateAtFraction(0.275, fracs, 4);
  assert.strictEqual(c.index, 2);
  assert.ok(Math.abs(c.fracInSec - 0.5) < 0.02);

  const d = S.locateAtFraction(0.75, fracs, 4);
  assert.strictEqual(d.index, 3);
  assert.ok(Math.abs(d.fracInSec - 0.5) < 0.02);
});

test('locateAtFraction: sıfır boyutlu doğrusal olmayan bölümleri atlar ve sınırları korur', () => {
  const fracs = [0, 0, 0.4, 0.4, 1.0];
  assert.deepStrictEqual(S.locateAtFraction(0, fracs, 4), { index: 1, fracInSec: 0 });
  assert.deepStrictEqual(S.locateAtFraction(1, fracs, 4), { index: 3, fracInSec: 1 });
  assert.strictEqual(S.locateAtFraction(0.5, fracs, 4).index, 3);
  assert.deepStrictEqual(S.locateAtFraction(NaN, fracs, 4), { index: 1, fracInSec: 0 });
  assert.deepStrictEqual(S.locateAtFraction(0.5, [], 0), { index: -1, fracInSec: 0 });
});

test('locateAtFraction: sectionFractions yoksa eşit bölünmüş yedeğe düşer', () => {
  assert.deepStrictEqual(S.locateAtFraction(0.25, [], 4), { index: 1, fracInSec: 0 });
  assert.deepStrictEqual(S.locateAtFraction(1, null, 4), { index: 3, fracInSec: 1 });
});

test('chapterLabelAtIndex: TOC eşleşmesi, boş href koruması ve yedek ad', () => {
  const secs = [{ id: 'text/ch1.xhtml' }, { id: 'text/ch2.xhtml' }, { id: 'text/ch3.xhtml' }];
  const toc = [
    { label: 'Boş', href: '' },
    { label: 'Birinci Bölüm', href: 'OEBPS/text/ch1.xhtml#top' },
    { label: 'İkinci Bölüm', href: 'ch2.xhtml' },
  ];
  assert.strictEqual(S.chapterLabelAtIndex(0, secs, toc), 'Birinci Bölüm');
  assert.strictEqual(S.chapterLabelAtIndex(1, secs, toc), 'İkinci Bölüm');
  assert.strictEqual(S.chapterLabelAtIndex(2, secs, toc), 'Bölüm 3 / 3');
  assert.strictEqual(S.chapterLabelAtIndex(-1, secs, toc), '');
});

test('chapterTicks: gerçek bölüm sınırlarında çentik üretir, çok bölümlü kitapta ~16px aralıkla seyrekleştirir', () => {
  const fracs = [0, 0.02, 0.02, 0.45, 1.0];
  const ticks = S.chapterTicks(fracs, 4);
  assert.deepStrictEqual(ticks, [{ index: 1, pct: 0.02 }, { index: 3, pct: 0.45 }]);
  const fallback = S.chapterTicks([], 4);
  assert.strictEqual(fallback.length, 3);
  assert.strictEqual(fallback[1].pct, 0.5);

  // 150 bölümlü kitap, 360px genişlik, en az 16px aralık -> en fazla ~23 çentik
  const many = S.chapterTicks([], 150, { widthPx: 360, minPx: 16 });
  assert.ok(many.length >= 15 && many.length <= 25, 'seyrek sayı: ' + many.length);
  for (let i = 1; i < many.length; i++) {
    assert.ok(many[i].pct - many[i - 1].pct >= 16 / 360 - 1e-9);
  }
});

test('snapToBookmark: yakın yer imine yapışır, uzaktakini yok sayar', () => {
  const marks = [
    { id: '1', pct: 0.25, cfi: 'epubcfi(/6/4!/4/2)' },
    { id: '2', pct: 0.62, cfi: 'epubcfi(/6/8!/4/2)' },
  ];
  const hit = S.snapToBookmark(0.262, marks, 0.018);
  assert.strictEqual(hit.pct, 0.25);
  assert.strictEqual(hit.bookmark.id, '1');

  const miss = S.snapToBookmark(0.45, marks, 0.018);
  assert.strictEqual(miss.pct, 0.45);
  assert.strictEqual(miss.bookmark, null);

  const empty = S.snapToBookmark(0.5, []);
  assert.deepStrictEqual(empty, { pct: 0.5, bookmark: null });
});

test('işaretler: bekleyen eski kitap sorgusu yeni kitabın işaretlerini değiştirmez', async () => {
  const app = read('app.js');
  const block = app.slice(app.indexOf('let scrubMarksSeq'), app.indexOf('const SCRUB_PREVIEW_MS'));
  const children = [];
  const box = {
    clientWidth: 360,
    replaceChildren() { children.length = 0; },
    append(el) { children.push(el); },
  };
  const requests = [];
  const ctx = vm.createContext({
    $: () => box, window: { innerWidth: 360 }, VarakScrub: S, tocFlat: [],
    document: { createElement: () => ({ style: { setProperty(name, value) { this[name] = value; } } }) },
    allSaved: () => new Promise(resolve => requests.push(resolve)),
    cur: { id: 'a' }, fv: { sections: [{ id: '1' }, { id: '2' }], sectionFractions: () => [0, 0.5, 1] },
  });
  vm.runInContext(block, ctx);
  const old = ctx.renderScrubMarks();
  ctx.cur = { id: 'b' };
  ctx.fv = { sections: [{ id: '1' }, { id: '2' }], sectionFractions: () => [0, 0.3, 1] };
  const current = ctx.renderScrubMarks();
  requests[1]([{ bookId: 'b', type: 'mark', pct: 0.7, text: 'Yeni' }]);
  await current;
  requests[0]([{ bookId: 'a', type: 'mark', pct: 0.2, text: 'Eski' }]);
  await old;
  assert.deepStrictEqual(children.map(el => el.style['--at']), ['30%', '70%']);
  assert.strictEqual(children[1].title, 'Yer işareti · Yeni');

  const closing = ctx.renderScrubMarks();
  ctx.cur = ctx.fv = null;
  requests[2]([{ bookId: 'b', type: 'mark', pct: 0.7 }]);
  await closing;
  assert.strictEqual(children.length, 0);
});

test('eşitlenen yer imleri yalnız açık kitapta alt çubuğu yeniler', async () => {
  const app = read('app.js');
  const block = app.slice(app.indexOf('async function syncAnnotationsPull()'), app.indexOf('let pendingSyncTarget'));
  const saved = new Map();
  let items = [], renders = 0;
  const controller = new AbortController();
  const session = { signal: controller.signal, get active() { return !controller.signal.aborted; } };
  const ctx = vm.createContext({
    cur: { id: 'a' }, fv: {}, readerSession: { current: session }, syncOn: () => true, docHash: () => 'doc', syncAccount: () => 'account',
    ks: async url => ({ ok: true, json: async () => ({ items: url.includes('/bookmarks/') ? items : [] }) }),
    DB: {
      all: async () => [...saved.values()],
      put: async (_, item) => saved.set(item.id, item),
      del: async (_, id) => saved.delete(id),
    },
    $: () => ({ hidden: true }), renderSaved() {},
    renderScrubMarks: async () => { renders++; },
    VarakSync: require('../sync-core.js'), syncQueue: { pending: () => ({ deleted: new Set(), upsert: new Set() }) },
    syncDiagSafe() {}, syncDiagHttpCategory: () => 'http',
    flushQueue: async () => {}, deletedThisRun: new Set(), locReady: true, allSaved: async () => [...saved.values()],
  });
  vm.runInContext(block, ctx);
  items = [{ id: 'm', percentage: 0.4 }];
  await ctx.syncAnnotationsPull();
  assert.strictEqual(saved.get('m').pct, 0.4);
  assert.strictEqual(renders, 1);
  await ctx.syncAnnotationsPull();
  assert.strictEqual(renders, 1);
  items = [{ id: 'm', deleted: 1 }];
  await ctx.syncAnnotationsPull();
  assert.strictEqual(saved.has('m'), false);
  assert.strictEqual(renders, 2);

  ctx.ks = async url => {
    controller.abort();
    ctx.cur = { id: 'b' };
    return { ok: true, json: async () => ({ items: url.includes('/bookmarks/') ? [{ id: 'n', percentage: 0.8 }] : [] }) };
  };
  await ctx.syncAnnotationsPull();
  assert.strictEqual(saved.has('n'), false);
  assert.strictEqual(renders, 2);
});

test('yer imi iyileştirmeleri: dolu ikon, sağ üst şerit, 8px bayrak ve hızlı panel sözleşmesi', () => {
  const css = read('style.css');
  const html = read('index.html');
  const app = read('app.js');

  assert.match(css, /button\.ib\.on svg\.i\[data-n=bookmark\][^{]*\{[^}]*fill:var\(--accent\)/);
  assert.match(html, /id="pageDogEar"/);
  assert.match(css, /#pageDogEar\{[^}]*pointer-events:none;[^}]*animation:dogEarIn/);
  assert.match(css, /body\[data-theme=eink\] #pageDogEar,html\.bw #pageDogEar\{animation:none;filter:none\}/);
  assert.match(css, /#scrubMarks i\.bookmark\{[^}]*width:8px;height:12px/);
  assert.match(html, /id="scrubTipMark"/);
  assert.match(html, /<button type="button" id="footTitle"/);
  assert.match(html, /<button type="button" id="footStat" class="fr"/);
  assert.match(html, /id="footSep"/);
  assert.match(app, /sepHidden:/);
  assert.match(app, /Pace\.remainingMinAtFraction/);
  assert.match(html, /id="mQuickNav"/);
  assert.match(html, /data-qn="toc"[^>]*>Bölümler/);
  assert.match(html, /data-qn="marks"[^>]*>Yer imleri/);
  assert.match(app, /function setPageMarked\(/);
  assert.match(app, /async function openQuickNav\(/);
  assert.match(app, /VarakScrub\.snapToBookmark\(/);
});

test('estimatePage: geçerli aralıkta tahmini sayfa üretir', () => {
  assert.deepStrictEqual(S.estimatePage(0, 1273), { page: 1, total: 1273 });
  assert.deepStrictEqual(S.estimatePage(0.675, 1273), { page: 859, total: 1273 });
  assert.deepStrictEqual(S.estimatePage(1, 1273), { page: 1273, total: 1273 });
  assert.strictEqual(S.estimatePage(0.5, 0), null);
});

test('extractSnippet: yumuşak tire temizler, kelime sınırında keser ve üç nokta ekler', () => {
  assert.strictEqual(S.extractSnippet('   ', 0.5, 100), '');
  assert.strictEqual(S.extractSnippet('Kı\u00ADsa\n  metin.', 0.5, 100), 'Kısa metin.');

  const long = Array.from({ length: 60 }, (_, i) => `kelime${i + 1}`).join(' ');
  const start = S.extractSnippet(long, 0, 120);
  assert.ok(!start.startsWith('…'));
  assert.ok(start.endsWith('…'));
  assert.ok(start.length <= 122);

  const mid = S.extractSnippet(long, 0.5, 120);
  assert.ok(mid.startsWith('…'));
  assert.ok(mid.endsWith('…'));

  const end = S.extractSnippet(long, 1, 120);
  assert.ok(end.startsWith('…'));
  assert.ok(!end.endsWith('…'));
});

test('createLRU: en eski kullanılmayanı atar, okunanı tazeler', () => {
  const c = S.createLRU(3);
  c.set(1, 'a'); c.set(2, 'b'); c.set(3, 'c');
  assert.strictEqual(c.get(1), 'a'); // 1 tazelendi, en eski artık 2
  c.set(4, 'd');
  assert.strictEqual(c.has(2), false);
  assert.strictEqual(c.get(1), 'a');
  assert.strictEqual(c.size(), 3);
  c.clear();
  assert.strictEqual(c.size(), 0);
});

test('scrub-core.js tüm paket, SW, HTML ve CI listelerinde kayıtlı', () => {
  for (const f of ['index.html', 'scripts/build-www.js', 'sw.js', '.github/workflows/android.yml']) {
    assert.match(read(f), /scrub-core\.js/, f);
  }
});

test('yazı boyutları, kart boyutu, mini sayfa önizlemesi ve su damlası toast CSS sözleşmesi', () => {
  const css = read('style.css');
  assert.match(css, /#jumpBack\{[^}]*font-size:16px;font-weight:600/);
  assert.match(css, /#toast\{[^}]*font-size:16px;font-weight:600/);
  assert.match(css, /#undoBar\{[^}]*font-size:16px/);
  assert.match(css, /\.updTopBadge\{[^}]*font-size:14px/);
  assert.match(css, /#jcBack\{[^}]*font-size:20px/);
  assert.match(css, /#jumpCard\.mini #jcBack\{[^}]*font-size:16px/);
  assert.match(css, /#jcHint\{[^}]*font-size:13\.5px/);
  // #jumpCard dış boyutu değişmedi
  assert.match(css, /#jumpCard\{[^}]*max-width:420px;[^}]*padding:18px 18px 14px/);
  // #scrubber dokunma alanı ~30px
  assert.match(css, /#scrubber\{[^}]*height:30px/);
  // Mini kitap sayfası önizlemesi + sabit iskelet gövdesi + E-Ink uyumu
  assert.match(css, /#scrubTip\{[^}]*background:var\(--bg\);color:var\(--fg\)/);
  assert.match(css, /\.spBody\{height:104px/);
  assert.match(css, /#scrubTipText\{[^}]*font-family:var\(--scrub-font,var\(--disp\)\)/);
  assert.match(css, /body\[data-theme=eink\] #scrubTip\{box-shadow:none;border:2px solid var\(--fg\)\}/);
  // Su damlası güncelleme toast animasyonu: yatay kayma olmadan dikey merkezli + E-Ink devre dışı
  assert.match(css, /#toast\{[^}]*left:0;right:0;margin-inline:auto;width:fit-content;[^}]*transform-origin:center center/);
  assert.doesNotMatch(css.match(/#toast\{[^}]*\}/)[0], /translateX\(-50%\)/);
  assert.match(css, /@keyframes toastDrop\{[\s\S]*?transform:translateY\(-52px\) scale\(/);
  assert.match(css, /#toast\.drop\{animation:toastDrop 680ms/);
  assert.match(css, /body\[data-theme=eink\] #toast\.drop/);
  // Eski güncelleme toast'ı kaldırıldı: durum artık Kitaplık'ta sayfa akışındaki bantta
  const app = read('app.js');
  assert.match(app, /SCRUB_PREVIEW_MS = 500/);
  assert.match(app, /UpdateCore\.buildUpdateView\(/);
  assert.match(read('index.html'), /id="updBand"/);
  assert.doesNotMatch(app, /toast\(`Varak güncel \(v\$\{INSTALLED_VERSION\}\) ✓`/);
});
