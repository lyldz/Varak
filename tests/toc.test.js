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
