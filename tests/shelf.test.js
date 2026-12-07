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
