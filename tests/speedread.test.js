const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../speedread-core.js');

test('orpIndex picks the focus letter by word length', () => {
  assert.equal(S.orpIndex('a'), 0);
  assert.equal(S.orpIndex('kitap'), 1);
  assert.equal(S.orpIndex('"merhaba,"'), 3); // baştaki tırnak atlanır: indeks ham dizgede
  assert.equal(S.orpIndex('İstanbul'), 2);
  assert.equal(S.orpIndex('uluslararasılaştırma'), 4);
});

test('tokenize marks pauses and offsets', () => {
  const t = S.tokenize('Ali geldi.\n\nSonra, o');
  assert.deepEqual(t.map(x => x.w), ['Ali', 'geldi.', 'Sonra,', 'o']);
  assert.equal(t[0].pause, 'none');
  assert.equal(t[1].pause, 'para');
  assert.equal(t[2].pause, 'punct');
  assert.equal(t[1].start, 4);
  assert.equal(t[1].end, 10);
});

test('tokenize treats a single newline as a paragraph boundary', () => {
  assert.equal(S.tokenize('bir\niki')[0].pause, 'para');
});

test('tokenize sentence pause without newline', () => {
  assert.equal(S.tokenize('Bitti. Yeni')[0].pause, 'sentence');
});

test('makeChunks groups words and splits long words', () => {
  const t = S.tokenize('bir iki üç dört');
  const c = S.makeChunks(t, 2, 16);
  assert.equal(c.length, 2);
  assert.equal(c[0].words, 2);
  assert.equal(c[0].text, 'bir iki');
  const long = S.makeChunks(S.tokenize('abcdefghijklmnopqrst'), 1, 16);
  assert.equal(long.length, 2);
  assert.equal(long[0].start, 0);
  assert.equal(long[1].end, 20);
  assert.ok(long[0].text.endsWith('-'));
});

test('chunkDelayMs scales with wpm and pauses', () => {
  const s = S.DEFAULTS;
  const base = S.chunkDelayMs({ words: 1, pause: 'none' }, s);
  assert.ok(Math.abs(base - 285.71) < 0.1);
  assert.ok(Math.abs(S.chunkDelayMs({ words: 1, pause: 'sentence' }, s) - base * 1.5) < 0.1);
  assert.ok(Math.abs(S.chunkDelayMs({ words: 2, pause: 'none' }, s) - base * 2) < 0.1);
});

test('sanitizeSpeed clamps and falls back', () => {
  const s = S.sanitizeSpeed({ wpm: 'x', chunk: 9, size: 5 });
  assert.equal(s.wpm, 210);
  assert.equal(s.chunk, 4);
  assert.equal(s.size, 16);
  assert.deepEqual(S.sanitizeSpeed(null), S.DEFAULTS);
  assert.deepEqual(S.sanitizeSpeed('bozuk'), S.DEFAULTS);
});

test('long hyphenated words split at their hyphens, no lone pieces or double hyphens', () => {
  const w = 'sosyo-ekonomik-kültürel-dönüşüm';
  const c = S.makeChunks(S.tokenize(w), 1, 16);
  assert.deepEqual(c.map(x => x.text), ['sosyo-ekonomik-', 'kültürel-dönüşüm']);
  assert.equal(c[0].start, 0);
  assert.equal(c[c.length - 1].end, w.length);
  const d = S.makeChunks(S.tokenize('abcdefghijklmnopq-rst'), 1, 16);
  assert.ok(d.every(x => !x.text.includes('--')));
  assert.equal(d[d.length - 1].end, 21);
});

test('splitting never cuts inside a surrogate pair', () => {
  const w = 'a' + '😀'.repeat(10);
  const c = S.makeChunks(S.tokenize(w), 1, 8);
  for (const x of c) assert.ok(!/^[\uDC00-\uDFFF]/.test(x.text) && !/[\uD800-\uDBFF]-?$/.test(x.text));
});

test('orpIndex ignores combining marks (decomposed i̇) and returns the base letter index', () => {
  const w = 'i̇stanbul'; // NFD "İstanbul" küçük i + nokta
  assert.equal(w[S.orpIndex(w)], 't');
  assert.equal(S.orpIndex('İstanbul'), 2);
});

test('focusEnd covers the focus letter with its combining marks and surrogate pairs', () => {
  assert.equal(S.focusEnd('i̇stanbul', 0), 2);
  assert.equal(S.focusEnd('a😀b', 1), 3);
  assert.equal(S.focusEnd('abc', 1), 2);
});
