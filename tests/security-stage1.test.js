const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Z = require('../lib/foliate/zip-guard.js');

const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('CSP script-src inline betikleri engeller, diğer direktifler korunur', () => {
  const html = read('index.html');
  const meta = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/i);
  assert.ok(meta, 'CSP meta etiketi bulunmalı');
  const directives = {};
  for (const part of meta[1].split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [name, ...values] = trimmed.split(/\s+/);
    directives[name] = values;
  }
  assert.deepEqual(directives['script-src'], ["'self'"]);
  assert.doesNotMatch(meta[1], /script-src[^;]*'unsafe-inline'/);
  assert.deepEqual(directives['object-src'], ["'none'"]);
  assert.deepEqual(directives['base-uri'], ["'self'"]);
  assert.ok(directives['default-src'].includes("'self'"));
  assert.ok(directives['default-src'].includes('blob:'));
  assert.ok(directives['style-src'].includes("'unsafe-inline'"));
  assert.ok(directives['img-src'].includes('*'));
  assert.ok(directives['img-src'].includes('blob:'));
  assert.ok(directives['font-src'].includes('blob:'));
  assert.ok(directives['media-src'].includes('*'));
  assert.ok(directives['connect-src'].includes('*'));
  assert.ok(directives['worker-src'].includes("'self'"));
  assert.ok(directives['worker-src'].includes('blob:'));
  assert.ok(directives['frame-src'].includes('blob:'));
  assert.ok(directives['frame-src'].includes('data:'));
});

test('açılış betiği harici boot.js dosyasından yüklenir, index.html inline betik/olay içermez', () => {
  const html = read('index.html');
  const boot = read('boot.js');
  assert.match(html, /<script src="boot\.js"><\/script>/);
  const inline = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attrs, body]) => !/\bsrc\s*=/i.test(attrs) && body.trim());
  assert.equal(inline.length, 0, 'index.html inline script içermemeli');
  assert.doesNotMatch(html, /\son[a-z]+\s*=\s*["']/i, 'index.html inline olay niteliği içermemeli');
  assert.match(boot, /varak\.prefs/);
  assert.doesNotMatch(boot, /<script/i);
});

test('boot.js ve zip-guard.js paketleme, service worker ve CI listelerinde', () => {
  for (const file of ['scripts/build-www.js', 'sw.js', '.github/workflows/android.yml']) {
    assert.match(read(file), /boot\.js/, file);
  }
  assert.match(read('sw.js'), /'lib\/foliate\/zip-guard\.js'/);
  assert.match(read('scripts/build-www.js'), /fs\.cpSync\(path\.join\(root, d\)/);
});

test('zip tavanları: normal EPUB geçer, 20.000 entry sınırında kalır', () => {
  const normal = [
    { filename: 'mimetype', compressedSize: 20, uncompressedSize: 20 },
    { filename: 'META-INF/container.xml', compressedSize: 250, uncompressedSize: 600 },
    { filename: 'OEBPS/text.xhtml', compressedSize: 1200, uncompressedSize: 4200 },
  ];
  const stats = Z.validateEntries(normal);
  assert.equal(stats.entryCount, 3);
  assert.equal(stats.totalUncompressed, 4820);

  const maxEntries = Array.from({ length: 20000 }, (_, i) => ({
    filename: `OEBPS/f${i}.txt`, compressedSize: 10, uncompressedSize: 20,
  }));
  assert.equal(Z.validateEntries(maxEntries).entryCount, 20000);
});

test('zip tavanları: çok entry, tek dev dosya, toplam ve sıkıştırma oranı reddedilir', () => {
  const tooMany = Array.from({ length: 20001 }, (_, i) => ({
    filename: `f${i}.txt`, compressedSize: 10, uncompressedSize: 20,
  }));
  assert.throws(() => Z.validateEntries(tooMany),
    err => err.name === 'ZipLimitError' && err.code === 'TOO_MANY_ENTRIES');

  const huge = [{ filename: 'dev.bin', compressedSize: 256 * 1024 * 1024 + 1, uncompressedSize: 256 * 1024 * 1024 + 1 }];
  assert.throws(() => Z.validateEntries(huge),
    err => err.name === 'ZipLimitError' && err.code === 'ENTRY_TOO_LARGE');

  const bigTotal = [0, 1, 2].map(i => ({
    filename: `part${i}.bin`, compressedSize: 200 * 1024 * 1024, uncompressedSize: 200 * 1024 * 1024,
  }));
  assert.throws(() => Z.validateEntries(bigTotal),
    err => err.name === 'ZipLimitError' && err.code === 'TOTAL_TOO_LARGE');

  const bomb = [{ filename: 'bomb.xhtml', compressedSize: 1024, uncompressedSize: 10 * 1024 * 1024 }];
  assert.throws(() => Z.validateEntries(bomb),
    err => err.name === 'ZipLimitError' && err.code === 'RATIO_TOO_HIGH');
});

test('gerçek açılan bayt sayacı başlıkta bildirilenden fazlasını durdurur', async () => {
  const budget = new Z.ZipBudget([
    { filename: 'ch.xhtml', compressedSize: 10, uncompressedSize: 4 },
  ]);
  const target = new WritableStream({ write() {} });
  const wrapped = budget.guardWriter(
    { writable: target, getData: () => 'ok' },
    { filename: 'ch.xhtml', uncompressedSize: 4 });
  const writer = wrapped.writable.getWriter();
  await writer.write(new Uint8Array(4));
  await assert.rejects(() => writer.write(new Uint8Array(1)),
    err => err.name === 'ZipLimitError' && err.code === 'ENTRY_TOO_LARGE');
});

test('gerçek açılan bayt sayacı toplam tavanı da uygular', async () => {
  const limits = { maxTotalSize: 5, maxEntrySize: 16, ratioMinSize: 1024 };
  const budget = new Z.ZipBudget([], limits);
  for (const name of ['a.txt', 'b.txt']) {
    const target = new WritableStream({ write() {} });
    const wrapped = budget.guardWriter(
      { writable: target, getData: () => 'ok' },
      { filename: name, uncompressedSize: 3 });
    const writer = wrapped.writable.getWriter();
    if (name === 'a.txt') await writer.write(new Uint8Array(3));
    else await assert.rejects(() => writer.write(new Uint8Array(3)),
      err => err.name === 'ZipLimitError' && err.code === 'TOTAL_TOO_LARGE');
  }
});

test('makeZipLoader ortak zip tavanlarını readBookInfo ve kitap açma yolunda uygular', () => {
  const view = read('lib/foliate/view.js');
  assert.match(view, /import '\.\/zip-guard\.js'/);
  const loader = view.slice(view.indexOf('const makeZipLoader'), view.indexOf('const getFileEntries'));
  assert.match(loader, /new ZipGuard\.ZipBudget\(entries\)/);
  assert.match(loader, /guard\.guardWriter\(writer, entry\)/);
  const bridge = read('foliate-bridge.js');
  assert.match(bridge, /import \{ makeBook \} from '\.\/lib\/foliate\/view\.js'/);
  assert.match(bridge, /async function readBookInfo[\s\S]*?makeBook\(/);
  assert.match(read('app.js'), /e\.name === 'ZipLimitError'/);
});
