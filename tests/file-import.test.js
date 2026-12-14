const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const I = require('../file-import-core.js');

test('karışık EPUB/PDF seçimini uzantı ve MIME ile kayıpsız ayırır', () => {
  const files = [
    { name: 'Bir.epub', type: '' },
    { name: 'Iki.pdf', type: '' },
    { name: 'uc', type: 'application/pdf' },
    { name: 'dort', type: 'application/epub+zip' },
    { name: 'not.txt', type: 'text/plain' },
  ];
  const result = I.classify(files);
  assert.deepStrictEqual(result.epubs, [files[0], files[3]]);
  assert.deepStrictEqual(result.pdfs, [files[1], files[2]]);
  assert.deepStrictEqual(result.unsupported, [files[4]]);
});

test('PDF işleri aynı anda değil, seçildikleri sırayla tamamlanır', async () => {
  const order = [];
  const result = await I.runSequential(['a.pdf', 'b.pdf', 'c.pdf'], async file => {
    order.push('başla ' + file);
    await Promise.resolve();
    order.push('bitir ' + file);
    return 'done';
  });
  assert.deepStrictEqual(order, [
    'başla a.pdf', 'bitir a.pdf', 'başla b.pdf', 'bitir b.pdf', 'başla c.pdf', 'bitir c.pdf',
  ]);
  assert.deepStrictEqual(result, { results: ['done', 'done', 'done'], remaining: [], stopped: '' });
});

test('kullanıcı iptali veya karar gerektiren PDF sonraki dosyaları başlatmaz', async () => {
  for (const stopped of ['cancelled', 'needs-action', 'busy']) {
    const seen = [];
    const result = await I.runSequential(['a.pdf', 'b.pdf', 'c.pdf'], async file => {
      seen.push(file);
    return { status: file === 'a.pdf' ? stopped : 'done' };
    });
    assert.deepStrictEqual(seen, ['a.pdf']);
  assert.deepStrictEqual(result, { results: [{ status: stopped }], remaining: ['b.pdf', 'c.pdf'], stopped });
  }
});

test('kütüphane seçimi ve sürükle-bırak tüm seçimi aynı içe aktarma yoluna verir', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const run = app.slice(app.indexOf('async function importFiles'), app.indexOf('/* ---------- Çekmece ---------- */'));
  assert.match(run, /FileImport\.classify\(files\)/);
  assert.match(run, /FileImport\.runSequential\(pdfs/);
  assert.match(run, /importFiles\(fs\)/);
  assert.doesNotMatch(run, /pdfs\[0\]/);
});

test('core, web paketi ve service worker içine ekli', () => {
  for (const file of ['scripts/build-www.js', 'sw.js', 'index.html', '.github/workflows/android.yml']) {
    assert.match(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), /file-import-core\.js/, file);
  }
});
