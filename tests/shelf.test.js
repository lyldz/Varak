const test = require('node:test');
const assert = require('node:assert/strict');
const {
  defaultSortDir,
  collectShelfFacets,
  filterShelfBooks,
  sortShelfBooks,
  groupSpineBooks,
} = require('../shelf-core.js');

const isDone = b => !!(b && (b.done === true || (b.done !== false && (b.pct || 0) >= 0.97)));
const isTranslated = b => !!(b && b.translated);

const BOOKS = [
  {
    id: '1',
    title: 'Çalıkuşu',
    author: 'Reşat Nuri Güntekin',
    series: '',
    genres: ['Klasik', 'Roman'],
    pct: 0.4,
    last: 300,
    added: 100,
    readSec: 1200,
    pages: 420,
  },
  {
    id: '2',
    title: 'İnce Memed 2',
    author: 'Yaşar Kemal',
    series: 'İnce Memed',
    seriesIndex: '2',
    genres: ['Roman'],
    pct: 0.1,
    last: 500,
    added: 200,
    readSec: 300,
    pages: 480,
  },
  {
    id: '3',
    title: 'İnce Memed 1',
    author: 'Yaşar Kemal',
    series: 'İnce Memed',
    seriesIndex: '1',
    genres: ['Roman', 'Edebiyat'],
    pct: 1,
    done: true,
    last: 400,
    added: 150,
    readSec: 3600,
    pages: 440,
  },
  {
    id: '4',
    title: 'Açlık',
    author: 'Knut Hamsun',
    series: 'Avrupa Klasikleri',
    seriesIndex: '3',
    genres: ['Klasik'],
    pct: 0,
    last: 0,
    added: 400,
    readSec: 0,
    pages: 210,
  },
  {
    id: '5',
    title: 'Kayıp Zaman',
    originTitle: 'In Search of Lost Time',
    author: 'Marcel Proust',
    series: 'Çeviri Serisi',
    seriesIndex: '1',
    genres: ['Çeviri Roman'],
    translated: true,
    pct: 0.5,
    last: 900,
    added: 500,
    readSec: 2000,
    pages: 600,
  },
];

test('defaultSortDir returns asc for text/series sorts and desc for numeric sorts', () => {
  assert.equal(defaultSortDir('title'), 'asc');
  assert.equal(defaultSortDir('author'), 'asc');
  assert.equal(defaultSortDir('series'), 'asc');
  for (const s of ['recent', 'added', 'progress', 'readTime', 'pages']) {
    assert.equal(defaultSortDir(s), 'desc', s);
  }
});

test('filterShelfBooks enforces 🌐 Çeviri isolation, structural filters, and originTitle search', () => {
  const normalAll = filterShelfBooks(BOOKS, { status: 'all', isDone, isTranslated });
  assert.deepEqual(normalAll.map(b => b.id), ['1', '2', '3', '4']);

  const trOnly = filterShelfBooks(BOOKS, { status: 'translated', isDone, isTranslated });
  assert.deepEqual(trOnly.map(b => b.id), ['5']);

  // Structural series filter isolates non-translated books when status != translated
  const seriesRes = filterShelfBooks(BOOKS, { status: 'all', series: 'İnce Memed', isDone, isTranslated });
  assert.deepEqual(seriesRes.map(b => b.id), ['2', '3']);

  // Structural genre filter
  const genreRes = filterShelfBooks(BOOKS, { status: 'all', genre: 'Klasik', isDone, isTranslated });
  assert.deepEqual(genreRes.map(b => b.id), ['1', '4']);

  // Structural author filter
  const authorRes = filterShelfBooks(BOOKS, { status: 'all', author: 'Yaşar Kemal', isDone, isTranslated });
  assert.deepEqual(authorRes.map(b => b.id), ['2', '3']);

  // Translated book cannot leak into normal status tabs even with matching originTitle query
  assert.deepEqual(
    filterShelfBooks(BOOKS, { status: 'all', query: 'Lost Time', isDone, isTranslated }),
    [],
  );
  assert.deepEqual(
    filterShelfBooks(BOOKS, { status: 'translated', query: 'lost time', isDone, isTranslated }).map(b => b.id),
    ['5'],
  );
});

test('collectShelfFacets respects 🌐 Çeviri isolation', () => {
  const normalFacets = collectShelfFacets(BOOKS, { status: 'all', isTranslated });
  assert.deepEqual(normalFacets.series, ['Avrupa Klasikleri', 'İnce Memed']);
  assert.deepEqual(normalFacets.genres, ['Edebiyat', 'Klasik', 'Roman']);
  assert.ok(!normalFacets.series.includes('Çeviri Serisi'));

  const trFacets = collectShelfFacets(BOOKS, { status: 'translated', isTranslated });
  assert.deepEqual(trFacets.series, ['Çeviri Serisi']);
  assert.deepEqual(trFacets.genres, ['Çeviri Roman']);
});

test('sortShelfBooks supports all 8 sort criteria in both asc and desc directions', () => {
  const normal = filterShelfBooks(BOOKS, { status: 'all', isDone, isTranslated });

  assert.deepEqual(sortShelfBooks(normal, { sort: 'recent', dir: 'desc', isDone }).map(b => b.id), ['2', '4', '3', '1']);
  assert.deepEqual(sortShelfBooks(normal, { sort: 'recent', dir: 'asc', isDone }).map(b => b.id), ['1', '4', '3', '2']);

  assert.deepEqual(sortShelfBooks(normal, { sort: 'added', dir: 'desc', isDone }).map(b => b.id), ['4', '2', '3', '1']);
  assert.deepEqual(sortShelfBooks(normal, { sort: 'added', dir: 'asc', isDone }).map(b => b.id), ['1', '3', '2', '4']);

  assert.deepEqual(sortShelfBooks(normal, { sort: 'title', dir: 'asc', isDone }).map(b => b.id), ['4', '1', '3', '2']);
  assert.deepEqual(sortShelfBooks(normal, { sort: 'title', dir: 'desc', isDone }).map(b => b.id), ['2', '3', '1', '4']);

  assert.deepEqual(sortShelfBooks(normal, { sort: 'author', dir: 'asc', isDone }).map(b => b.id), ['4', '1', '3', '2']);
  assert.deepEqual(sortShelfBooks(normal, { sort: 'author', dir: 'desc', isDone }).map(b => b.id), ['2', '3', '1', '4']);

  assert.deepEqual(sortShelfBooks(normal, { sort: 'progress', dir: 'desc', isDone }).map(b => b.id), ['3', '1', '2', '4']);
  assert.deepEqual(sortShelfBooks(normal, { sort: 'progress', dir: 'asc', isDone }).map(b => b.id), ['4', '2', '1', '3']);

  assert.deepEqual(sortShelfBooks(normal, { sort: 'readTime', dir: 'desc', isDone }).map(b => b.id), ['3', '1', '2', '4']);
  assert.deepEqual(sortShelfBooks(normal, { sort: 'readTime', dir: 'asc', isDone }).map(b => b.id), ['4', '2', '1', '3']);

  assert.deepEqual(sortShelfBooks(normal, { sort: 'pages', dir: 'desc', isDone }).map(b => b.id), ['2', '3', '1', '4']);
  assert.deepEqual(sortShelfBooks(normal, { sort: 'pages', dir: 'asc', isDone }).map(b => b.id), ['4', '1', '3', '2']);

  // Series sort: non-series book ('1') always remains at the bottom in both asc & desc
  assert.deepEqual(sortShelfBooks(normal, { sort: 'series', dir: 'asc', isDone }).map(b => b.id), ['4', '3', '2', '1']);
  assert.deepEqual(sortShelfBooks(normal, { sort: 'series', dir: 'desc', isDone }).map(b => b.id), ['2', '3', '4', '1']);
});

test('groupSpineBooks groups series only for series/recent sorts and preserves exact order otherwise', () => {
  const list = [BOOKS[1], BOOKS[0], BOOKS[2]]; // #2, non-series, #1
  assert.deepEqual(groupSpineBooks(list, 'recent').map(b => b.id), ['3', '2', '1']);
  assert.deepEqual(groupSpineBooks(list, 'series').map(b => b.id), ['3', '2', '1']);

  for (const s of ['title', 'author', 'progress', 'added', 'readTime', 'pages']) {
    assert.deepEqual(groupSpineBooks(list, s).map(b => b.id), ['2', '1', '3'], s);
  }
});

/* ---------- Ana sayfa kitaplığı ---------- */
const { homeShelves, swapToFront, nextInSeries, weekStacks, spineLook } = require('../shelf-core.js');
const ids = l => l.map(b => b.id);
const HB = [
  { id: 'okunan', last: 900, pct: 0.4, added: 1 },
  { id: 'okunan2', last: 800, pct: 0.1, added: 2 },
  { id: 'biten', last: 950, pct: 1, added: 3 },
  { id: 'yeni', last: 0, pct: 0, added: 700 },
  { id: 'eski', last: 0, pct: 0, added: 100 },
];

test('homeShelves: öne son okunan bitmemiş kitap gelir, bitenler sona kalır', () => {
  const s = homeShelves(HB, { isDone, top: 2, bottom: 5 });
  assert.equal(s.front.id, 'okunan');
  assert.deepEqual(ids(s.top), ['okunan2', 'yeni']);
  assert.deepEqual(ids(s.bottom), ['eski', 'biten']);
});

test('homeShelves: kapasite aşılmaz; boş ve tek kitaplık kitaplık çalışır', () => {
  const s = homeShelves(HB, { isDone, top: 1, bottom: 1 });
  assert.equal(s.top.length + s.bottom.length, 2);
  assert.equal(homeShelves([], { isDone }).front, null);
  const one = homeShelves([{ id: 'x', pct: 1, last: 5 }], { isDone });
  assert.equal(one.front.id, 'x');
  assert.deepEqual([one.top, one.bottom], [[], []]);
});

test('swapToFront: öndeki, seçilenin yerine geçer; hiçbir kitap kaybolmaz', () => {
  const s = homeShelves(HB, { isDone, top: 2, bottom: 5 });
  const a = swapToFront(s, ['eski']);
  assert.equal(a.front.id, 'eski');
  assert.deepEqual(ids(a.bottom), ['okunan', 'biten']);
  const b = swapToFront(s, ['eski', 'yeni', 'silinmis']);
  assert.equal(b.front.id, 'yeni');
  assert.deepEqual(ids(b.top), ['okunan2', 'eski']);
  assert.deepEqual(ids(s.bottom), ['eski', 'biten']);
});

test('nextInSeries: bitirilen serinin sıradaki okunmamış kitabı', () => {
  const S = (id, series, seriesIndex, pct, last = 0) => ({ id, series, seriesIndex, pct, last });
  const list = [
    S('h1', 'Hizmetçi', '1', 1, 50), S('h3', 'hizmetçi', '3', 0), S('h25', 'Hizmetçi', '2.5', 0),
    S('d1', 'Dune', 1, 1, 90), S('d2', 'Dune', 2, 0.3, 95), S('d3', 'Dune', 3, 0),
    S('v1', 'Vakıf', 1, 0), S('x', '', '', 1),
  ];
  assert.deepEqual(ids(nextInSeries(list, { isDone })), ['h25']);
});

test('weekStacks: az okunan gün görünür, yoğun gün taşmaz', () => {
  assert.deepEqual(weekStacks([0, 30, 14 * 60]), { unit: 3, counts: [0, 1, 5] });
  const big = weekStacks([4 * 3600, 600, 0]);
  assert.ok(Math.max(...big.counts) <= 7);
  assert.equal(big.counts[2], 0);
  assert.deepEqual(weekStacks([0, 0]).counts, [0, 0]);
});

test('spineLook: kalın kitap daha geniş, görünüm kararlı', () => {
  assert.ok(spineLook({ id: 'a', pages: 900 }).width > spineLook({ id: 'a', pages: 200 }).width);
  assert.deepEqual(spineLook({ id: 'a' }), spineLook({ id: 'a' }));
});

test('spineInk: her zeminde okunur (4,5:1)', () => {
  const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'cover-palette.js'), 'utf8'), ctx);
  const { spineInk, contrastRatio } = ctx.window.VarakCoverPalette;
  for (const bg of ['#000000', '#1d4f7c', '#8a5a2b', '#c4636a', '#d0a03c', '#d9d6cf', '#ffffff']) {
    for (const pal of [[], [bg, '#ff0000', '#00ff88'], [bg, '#777777', '#777777']]) {
      const c = spineInk(bg, pal);
      assert.ok(contrastRatio(c, bg) >= 4.4, `${bg} ${c} ${contrastRatio(c, bg)}`);
    }
  }
});

/* ---------- Kitaplıkta çoklu seçim ---------- */
const { toggle, selectAll, clear, bulkStatusPlan } = require('../shelf-core.js');

test('seçim yardımcıları toggle/selectAll/clear saftır ve girişi bozmaz', () => {
  const a = ['1'];
  assert.deepEqual(toggle(a, '2'), ['1', '2']);
  assert.deepEqual(a, ['1']);
  assert.deepEqual(toggle(['1', '2'], '1'), ['2']);
  const s = toggle(new Set(['1']), '2');
  assert.ok(s instanceof Set && s.has('1') && s.has('2'));
  assert.deepEqual(selectAll(['1', '1', '2', null, '']), ['1', '2']);
  assert.deepEqual(selectAll(['9'], ['1', '2']), ['1', '2']);
  assert.deepEqual(clear(['1', '2']), []);
  assert.equal(clear(new Set(['1'])).size, 0);
});

test('bulkStatusPlan üç durumu doğru planlar, seçilmeyenlere dokunmaz, silme içermez', () => {
  const now = 5000;
  const books = [
    { id: '1', title: 'A', done: true, pct: 1, finishedAt: 100 },
    { id: '2', title: 'B', done: false, pct: 0.4 },
    { id: '3', title: 'C', done: false, pct: 0 },
  ];
  const done = bulkStatusPlan(books, ['2', '3'], 'done', now);
  assert.equal(done.count, 2);
  assert.deepEqual(done.changes, [
    { id: '2', patch: { done: true, pct: 1, finishedAt: now } },
    { id: '3', patch: { done: true, pct: 1, finishedAt: now } },
  ]);
  const reading = bulkStatusPlan(books, ['1', '3'], 'reading', now);
  assert.deepEqual(reading.changes, [
    { id: '1', patch: { done: false, finishedAt: null } },
    { id: '3', patch: { done: false, finishedAt: null } },
  ]);
  const todo = bulkStatusPlan(books, ['1', '2'], 'unread', now);
  assert.equal(todo.status, 'todo');
  assert.deepEqual(todo.changes, [
    { id: '1', patch: { done: false, pct: 0, finishedAt: null } },
    { id: '2', patch: { done: false, pct: 0, finishedAt: null } },
  ]);
  // Argüman sırası esnek: (ids, books, status)
  assert.equal(bulkStatusPlan(['2'], books, 'todo', now).count, 1);
  assert.equal(bulkStatusPlan(books, ['2'], 'bilinmeyen', now).count, 0);
  assert.ok(done.changes.every(c => !('delete' in c.patch)));
});

test('app.js shelf selection DOM kontratları, toplu durum ve undo bağlantısı', () => {
  const fs = require('node:fs'), path = require('node:path');
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  for (const id of ['shelfSelectBar', 'shelfSelectCount', 'shelfBulkTodo', 'shelfBulkReading', 'shelfBulkDone', 'shelfSelectCancel']) {
    assert.ok(app.includes(id), id);
  }
  assert.ok(app.includes('VarakShelfCore.bulkStatusPlan'));
  assert.ok(app.includes('book:shelf:bulk:'));
  assert.ok(!/bulkDelete|toplu sil/i.test(app));
});
