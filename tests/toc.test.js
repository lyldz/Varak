const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { flattenToc } = require('../toc-core.js');

test('içindekiler sırasını, derinliğini ve bağlantılarını koruyarak düzleştirir', () => {
  const items = [
    { label: '  Birinci  ', href: 'one.xhtml', subitems: [
      { label: ' Alt ', href: 'one.xhtml#part', subitems: [{ label: 'Derin' }] },
    ] },
    { href: 'two.xhtml', subitems: null },
  ];
  assert.deepEqual(flattenToc(items), [
    { label: 'Birinci', href: 'one.xhtml', d: 0 },
    { label: 'Alt', href: 'one.xhtml#part', d: 1 },
    { label: 'Derin', href: '', d: 2 },
    { label: '', href: 'two.xhtml', d: 0 },
  ]);
});

test('boş içindekileri ve verilen başlangıç derinliğini korur', () => {
  assert.deepEqual(flattenToc(null), []);
  assert.deepEqual(flattenToc([]), []);
  assert.deepEqual(flattenToc([{ label: ' Bölüm ' }], 3), [{ label: 'Bölüm', href: '', d: 3 }]);
});

test('içindekiler modülü uygulama ve paketleme noktalarına kayıtlıdır', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const html = read('index.html');
  assert.ok(html.includes('src="toc-core.js?v=1"'));
  assert.ok(html.indexOf('src="toc-core.js?v=1"') < html.indexOf('src="app.js?'));
  assert.ok(read('app.js').includes('window.VarakTocCore.flattenToc(fv.toc || [])'));
  for (const file of ['scripts/build-www.js', 'sw.js', '.github/workflows/android.yml']) {
    assert.ok(read(file).includes("'toc-core.js'"), file);
  }
});

const { chapterProgress } = require('../toc-core.js');

test('chapterProgress etkin bölümü ve bölüm içi yüzdeyi hesaplar', () => {
  const toc = [
    { label: 'Birinci', href: 'one.xhtml', d: 0 },
    { label: 'Alt', href: 'one.xhtml#part', d: 1 },
    { label: 'İkinci', href: 'two.xhtml', d: 0 },
  ];
  const secFracs = [0, 0.4, 1];
  const hit = chapterProgress(toc, {
    start: { href: 'two.xhtml', index: 1 },
    fraction: 0.52,
  }, { sectionIndex: 1, sectionFractions: secFracs });
  assert.equal(hit.index, 2);
  assert.equal(hit.item.label, 'İkinci');
  assert.equal(hit.ratio, 0.2);
  assert.equal(hit.pct, 20);

  // Tam href eşleşmesi (alt başlık) taban href'ten önce gelir
  const sub = chapterProgress(toc, { start: { href: 'one.xhtml#part' }, fraction: 0.2 }, { sectionFractions: secFracs, sectionIndex: 0 });
  assert.equal(sub.index, 1);
  assert.equal(sub.item.label, 'Alt');
  assert.equal(sub.pct, 50);

  // Doğrudan bölüm oranı, sınırlar ve eksik eşleşme
  assert.equal(chapterProgress(toc, { tocHref: 'two.xhtml' }, { chapterFraction: 1.4 }).pct, 100);
  assert.equal(chapterProgress(toc, { tocHref: 'yok.xhtml' }, { chapterFraction: -0.2 }).index, -1);
  const empty = chapterProgress(null, null);
  assert.equal(empty.index, -1);
  assert.equal(empty.pct, 0);
});

test('app.js içindekilerde etkin bölüm ve ilerleme yüzdesini işaretler', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.ok(app.includes('VarakTocCore.chapterProgress'));
  assert.ok(app.includes("aria-current', 'location'"));
  assert.ok(app.includes("' act active'"));
  assert.ok(app.includes("pct.textContent = '%' + info.pct"));
  assert.ok(app.includes('tabular-nums'));
});
