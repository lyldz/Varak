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

test('chunkTimes scales with wpm and splits pause into blank when gap is on', () => {
  const s = { ...S.DEFAULTS, gap: false };
  const base = S.chunkTimes({ words: 1, pause: 'none' }, s, 210);
  assert.ok(Math.abs(base.show - 285.71) < 0.1);
  assert.equal(base.blank, 0);
  const off = S.chunkTimes({ words: 1, pause: 'sentence' }, s, 210);
  assert.ok(Math.abs(off.show - base.show * 1.5) < 0.1);
  assert.equal(off.blank, 0);
  const on = S.chunkTimes({ words: 1, pause: 'sentence' }, { ...s, gap: true }, 210);
  assert.ok(Math.abs(on.show - base.show) < 0.1);
  assert.ok(Math.abs(on.blank - base.show * 0.5) < 0.1);
  assert.ok(Math.abs(S.chunkTimes({ words: 2, pause: 'none' }, s, 210).show - base.show * 2) < 0.1);
  assert.deepEqual(S.chunkTimes({ words: 1, pause: 'media', media: true }, { ...s, mediaPause: 5 }, 210), { show: 5000, blank: 0 });
});

test('sanitizeSpeed clamps, validates and falls back', () => {
  const s = S.sanitizeSpeed({ wpmByLang: { tr: 'x', en: 5000 }, chunk: 9, size: 5, mode: 'x', stop: 'y', weight: 9, customColors: ['red', '#12ab34'] });
  assert.equal(s.wpmByLang.tr, 210);
  assert.equal(s.wpmByLang.en, 1500);
  assert.equal(s.wpmByLang.other, 170);
  assert.equal(s.chunk, 4);
  assert.equal(s.size, 16);
  assert.equal(s.mode, 'normal');
  assert.equal(s.stop, 'swipe');
  assert.equal(s.weight, 5);
  assert.deepEqual(s.customColors, ['#12ab34']);
  assert.deepEqual(S.sanitizeSpeed(null), S.DEFAULTS);
  assert.deepEqual(S.sanitizeSpeed('bozuk'), S.DEFAULTS);
  assert.deepEqual(S.sanitizeSpeed({ wpm: 999 }), S.DEFAULTS); // v1 anahtarı yok sayılır
});

test('wpmFor picks per-language speed with a fallback', () => {
  assert.equal(S.wpmFor(S.DEFAULTS, 'tr-TR'), 210);
  assert.equal(S.wpmFor(S.DEFAULTS, 'TR'), 210);
  assert.equal(S.wpmFor(S.DEFAULTS, 'de'), 170);
  assert.equal(S.wpmFor(S.DEFAULTS, ''), 170);
});

test('tokenize gives word indexes, media markers and optional emoji filter', () => {
  const t = S.tokenize('a \uFFFC b');
  assert.equal(t[1].pause, 'media');
  assert.deepEqual(t.map(x => x.wi), [0, 1, 1]); // wi = kendinden önceki kelime sayısı
  const e = S.tokenize('merhaba 😀 dünya', { emoji: false });
  assert.deepEqual(e.map(x => x.w), ['merhaba', 'dünya']);
  assert.equal(S.tokenize('a 😀 b').length, 3);
});

test('makeChunks keeps media alone, skips it when mediaPause is 0, carries wi', () => {
  const toks = S.tokenize('bir iki \uFFFC üç');
  const c = S.makeChunks(toks, 4, 16, 5);
  assert.deepEqual(c.map(x => x.text), ['bir iki', '\uFFFC', 'üç']);
  assert.equal(c[1].media, true);
  assert.equal(c[2].wi, 2);
  const z = S.makeChunks(toks, 4, 16, 0);
  assert.deepEqual(z.map(x => x.text), ['bir iki üç']);
});

test('fmtRemaining and wordsFmt', () => {
  assert.equal(S.fmtRemaining(51042, 210), '4 sa 3 dk');
  assert.equal(S.fmtRemaining(7350, 210), '35 dk');
  assert.equal(S.fmtRemaining(50, 210), '<1 dk');
  assert.equal(S.fmtRemaining(0, 210), '—');
  assert.equal(S.wordsFmt(51042), '51.0K');
  assert.equal(S.wordsFmt(812), '812');
});

test('tremorOffset stays within the level', () => {
  assert.deepEqual(S.tremorOffset(0), { x: 0, y: 0 });
  const o = S.tremorOffset(3, () => 1);
  assert.ok(Math.abs(o.x) <= 3 && Math.abs(o.y) <= 3);
  const m = S.tremorOffset(5, () => 0);
  assert.ok(Math.abs(m.x) <= 5 && Math.abs(m.y) <= 5);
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

test('langKey normalises ISO 639-2 and regional codes; wpmFor uses it', () => {
  assert.equal(S.langKey('tur'), 'tr');
  assert.equal(S.langKey('tr-TR'), 'tr');
  assert.equal(S.langKey('ENG'), 'en');
  assert.equal(S.langKey('deu'), 'de');
  assert.equal(S.langKey(''), '');
  assert.equal(S.langKey('xx'), 'xx');
  assert.equal(S.wpmFor(S.DEFAULTS, 'tur'), 210);
});

test('hPos is limited to 15-85 so the focus letter never leaves the screen', () => {
  assert.equal(S.sanitizeSpeed({ hPos: 0 }).hPos, 15);
  assert.equal(S.sanitizeSpeed({ hPos: 100 }).hPos, 85);
  assert.equal(S.sanitizeSpeed({ hPos: 40 }).hPos, 40);
});
