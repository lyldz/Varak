'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lore-core.js');

test('matchLoreBook: Türkçe başlık ve yazar eşleştirmesi', () => {
  const books = [
    { id: 'b1', title: 'Suç ve Ceza', author: 'Fyodor Dostoyevski', status: 'ready' },
    { id: 'b2', title: 'Karamazov Kardeşler', author: 'Dostoyevski', status: 'ready' },
  ];
  const hit = L.matchLoreBook({ title: 'SUÇ VE CEZA', author: 'Dostoyevski' }, books);
  assert.equal(hit.id, 'b1');
  const byId = L.matchLoreBook({ title: 'Farklı Başlık', loreBookId: 'b2' }, books);
  assert.equal(byId.id, 'b2');
  assert.equal(L.matchLoreBook({ title: 'Bilinmeyen Kitap' }, books), null);
});

test('chapterFromLocation: TOC ve yüzde fallback hesaplaması', () => {
  const toc = [
    { href: 'ch1.xhtml' },
    { href: 'ch2.xhtml' },
    { href: 'ch3.xhtml' },
    { href: 'ch4.xhtml' },
  ];
  assert.equal(L.chapterFromLocation(toc, 'ch2.xhtml#p4', 0.5, { chapter_count: 4 }), 2);
  assert.equal(L.chapterFromLocation([], '', 0.5, { chapter_count: 10 }), 5);
  assert.equal(L.chapterFromLocation([], '', 0, { chapter_count: 10 }), 1);
});

test('formatPredicateTr: bilinen ve özel ilişkileri Türkçeleştirir', () => {
  assert.equal(L.formatPredicateTr('INTERACTS_WITH'), 'etkileşimde');
  assert.equal(L.formatPredicateTr('MEETS'), 'tanıştı');
  assert.equal(L.formatPredicateTr('TRAVELS_WITH'), 'travels with');
});

test('layoutGraph: düğümleri sınırlar içinde ve deterministic yerleştirir', () => {
  const nodes = [
    { id: 'n1', name: 'Raskolnikov', kind: 'Person' },
    { id: 'n2', name: 'Sonya', kind: 'Person' },
    { id: 'n3', name: 'Petersburg', kind: 'Place' },
  ];
  const edges = [
    { source: 'n1', target: 'n2', predicate: 'MEETS', chapter_seq: 2 },
    { source: 'n1', target: 'n3', predicate: 'LOCATED_IN', chapter_seq: 1 },
  ];
  const res = L.layoutGraph(nodes, edges, { width: 600, height: 400 });
  assert.equal(res.nodes.length, 3);
  assert.equal(res.edges.length, 2);
  for (const n of res.nodes) {
    assert.ok(n.x >= 44 && n.x <= 556);
    assert.ok(n.y >= 44 && n.y <= 356);
  }
  assert.equal(res.nodes.find(n => n.id === 'n3').meta.shape, 'square');
});

test('filterDualTimeline: iki karakterin ortak olaylarını süzer', () => {
  const items = [
    { chapter_seq: 1, other_id: 'e2', other_name: 'Sonya', summary: 'İlk karşılaşma' },
    { chapter_seq: 2, other_id: 'e3', other_name: 'Porfiri', summary: 'Sorgu' },
    { chapter_seq: 4, summary: 'Sonya ile gece konuşması' },
  ];
  const dual = L.filterDualTimeline(items, 'e2', 'Sonya');
  assert.equal(dual.length, 2);
  assert.deepEqual(dual.map(x => x.chapter_seq), [1, 4]);
});

test('worldBadge: aynı dünya adına tutarlı renk ve seri numarası üretir', () => {
  const b1 = L.worldBadge('Bill Hodges', 1);
  const b2 = L.worldBadge('bill hodges', 2);
  assert.equal(b1.label, 'Bill Hodges #1');
  assert.equal(b2.label, 'bill hodges #2');
  assert.equal(b1.color, b2.color);
  assert.equal(L.worldBadge('', 1), null);
});

test('formatPredicateTr: akrabalık (LORE v0.4.0) ve kategorisiz ilişki fiili', () => {
  assert.equal(L.formatPredicateTr('PARENT_OF'), 'ebeveyni');
  assert.equal(L.formatPredicateTr('CHILD_OF'), 'çocuğu');
  assert.equal(L.formatPredicateTr('SIBLING_OF'), 'kardeşi');
  assert.equal(L.formatPredicateTr('SPOUSE_OF'), 'eşi');
  assert.equal(L.formatPredicateTr('UNCATEGORIZED', 'RESEMBLES'), 'resembles');
  assert.equal(L.formatPredicateTr('UNCATEGORIZED'), 'ilişkili');
});

test('relGroup: ilişki türü gruplanır', () => {
  const C = require('../lore-core.js');
  assert.equal(C.relGroup('SPOUSE_OF'), 'family');
  assert.equal(C.relGroup('kills'), 'conflict');
  assert.equal(C.relGroup('LOVES'), 'love');
  assert.equal(C.relGroup('WHATEVER'), 'other');
});
