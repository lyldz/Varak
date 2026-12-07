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

test('stripSoftHyphens: gizli heceleme tirelerini temizler', () => {
  assert.equal(L.stripSoftHyphens('Sylvie Ba\u00adude\u00adlo\u00adque'), 'Sylvie Baudeloque');
  assert.equal(L.stripSoftHyphens(''), '');
  assert.equal(L.stripSoftHyphens(null), '');
});

test('chapterFromLocation: LORE sections ile -1/+1/+2+ kayma ve Türkçe başlık eşleştirme', () => {
  // -1 kayma (Melekler ve Şeytanlar / Kayıp Sembol: seq 1 heading null)
  const angelsSecs = [
    { seq: 1, number: 1, heading: null },
    { seq: 2, number: 2, heading: '1' },
    { seq: 28, number: 28, heading: '27' },
    { seq: 29, number: 29, heading: '28' },
  ];
  const angelsToc = [
    { href: 'Text/12.html', label: '1' },
    { href: 'Text/12-26.html', label: '27' },
    { href: 'Text/12-27.html', label: '28' },
  ];
  assert.equal(L.chapterFromLocation(angelsToc, 'Text/12-27.html', 0.18, { sections: angelsSecs }), 29);

  const symbolSecs = [
    { seq: 1, number: 1, heading: null },
    { seq: 2, number: 2, heading: '1. Bölüm' },
    { seq: 135, number: 135, heading: 'Son -söz' },
  ];
  const symbolToc = [
    { href: 'ch1.xhtml', label: '1. BÖLÜM' },
    { href: 'epilogue.xhtml', label: 'SONSÖZ' },
  ];
  assert.equal(L.chapterFromLocation(symbolToc, 'ch1.xhtml', 0.02, { sections: symbolSecs }), 2);
  assert.equal(L.chapterFromLocation(symbolToc, 'epilogue.xhtml', 0.99, { sections: symbolSecs }), 135);

  // +1 kayma ve Türkçe I/ı eşleştirme (Soygun & Da Vinci Şifresi)
  const soygunSecs = [
    { seq: 1, number: 1, heading: 'Bölüm 1' },
    { seq: 5, number: 5, heading: 'Ormanda Macera' },
    { seq: 6, number: 6, heading: 'Tavşan Anlatiyor' },
  ];
  const soygunToc = [
    { href: 's0.html', label: 'Künye' },
    { href: 's1.html', label: 'BÖLÜM 1' },
    { href: 's5.html', label: 'ORMANDA MACERA' },
    { href: 's6.html', label: 'TAVŞAN ANLATIYOR' },
  ];
  assert.equal(L.chapterFromLocation(soygunToc, 's6.html', 0.25, { sections: soygunSecs }), 6);

  const davinciToc = Array.from({ length: 10 }, (_, i) => (
    i < 7 ? { href: `f${i}.html`, label: `Ön ${i}` } : { href: `c${i - 6}.html`, label: String(i - 6) }
  ));
  const davinciSecs = [
    { seq: 6, number: 6, heading: 'Önsöz' },
    { seq: 7, number: 7, heading: '1' },
  ];
  assert.equal(L.chapterFromLocation(davinciToc, 'c1.html', 0.1, { sections: davinciSecs }), 7);
});

test('chapterFromLocation: NFD Türkçe ve çoklu kısımlarda yinelenen başlıklar (Bay Mercedes)', () => {
  const sections = [
    { seq: 1, number: 1, heading: 'Künye' },
    { seq: 2, number: 2, heading: 'I\u0307ç Kapak' },
    { seq: 5, number: 5, heading: '1' },
    { seq: 47, number: 47, heading: '1' },
    { seq: 77, number: 77, heading: '1' },
    { seq: 152, number: 152, heading: '1' },
    { seq: 154, number: 154, heading: 'Yazarin Notu' },
  ];
  const toc = [
    { href: '01.html', label: 'Künye' },
    { href: '02.html', label: 'İÇ KAPAK' },
    { href: '05.html', label: '1' },
    { href: '47.html', label: '1' },
    { href: '77.html', label: '1' },
    { href: '152.html', label: '1' },
    { href: '154.html', label: 'YAZARIN NOTU' },
  ];
  assert.equal(L.chapterFromLocation(toc, '02.html', 0.01, { sections }), 2);
  assert.equal(L.chapterFromLocation(toc, '05.html', 0.03, { sections }), 5);
  assert.equal(L.chapterFromLocation(toc, '77.html', 0.55, { sections }), 77);
  assert.equal(L.chapterFromLocation(toc, '152.html', 0.96, { sections }), 152);
  assert.equal(L.chapterFromLocation(toc, '154.html', 0.99, { sections }), 154);
});

test('chapterFromLocation: #fragment TOC öğeleri, tocItem ve fallback', () => {
  const sections = [
    { seq: 1, number: 1, heading: null },
    { seq: 2, number: 2, heading: 'Birinci Kısım' },
    { seq: 3, number: 3, heading: 'İkinci Kısım' },
  ];
  const toc = [
    { href: 'book.xhtml#p1', label: 'Birinci Kısım' },
    { href: 'book.xhtml#p2', label: 'İkinci Kısım' },
  ];
  assert.equal(L.chapterFromLocation(toc, 'book.xhtml#p2', 0.6, { sections }), 3);
  assert.equal(
    L.chapterFromLocation(toc, 'book.xhtml', 0.6, { sections }, { href: 'book.xhtml#p2', label: 'İkinci Kısım' }),
    3
  );
  // Başlık eşleşmeyip href TOC dışında kaldığında yüzde fallback
  assert.equal(L.chapterFromLocation(toc, 'front.xhtml', 0.01, { sections }), 1);
  // sections yokken mevcut chapter_count davranışı korunur
  assert.equal(L.chapterFromLocation(toc, 'book.xhtml#p2', 0.6, { chapter_count: 2 }), 2);
});

test('formatChapterLabel: LORE bölüm sırası yerine kullanıcıya kitap bölüm adını gösterir', () => {
  const sections = [
    { seq: 1, number: 1, heading: null },
    { seq: 2, number: 2, heading: '1. Bölüm' },
    { seq: 6, number: 6, heading: 'Ormanda Macera' },
    { seq: 29, number: 29, heading: '28' },
  ];
  assert.equal(L.formatChapterLabel(sections, 29), 'Bölüm 28');
  assert.equal(L.formatChapterLabel(sections, 29, { short: true }), 'Böl. 28');
  assert.equal(L.formatChapterLabel(sections, 2), '1. Bölüm');
  assert.equal(L.formatChapterLabel(sections, 6), 'Ormanda Macera');
  assert.equal(L.formatChapterLabel(sections, 1), 'Bölüm 1');
  assert.equal(L.formatChapterLabel(null, 29), 'Bölüm 29');
});

test('layoutGraph: ilişki kenarlarında book_id bilgisini korur', () => {
  const nodes = [
    { id: 'n1', name: 'Sylvie', kind: 'Character' },
    { id: 'n2', name: 'Kohler', kind: 'Character' },
  ];
  const edges = [
    { source: 'n1', target: 'n2', predicate: 'INTERACTS_WITH', chapter_seq: 29, chunk_id: '804045fef9e9310a:29:0', book_id: '804045fef9e9310a' },
  ];
  const res = L.layoutGraph(nodes, edges, { width: 500, height: 400 });
  assert.equal(res.edges.length, 1);
  assert.equal(res.edges[0].book_id, '804045fef9e9310a');
  assert.equal(res.edges[0].chapter_seq, 29);
});

test('formatChapterLabel: seq 29 için gerçek kitap bölümü 28 etiketini üretir', () => {
  const secs = [
    { seq: 1, number: 1, heading: null },
    { seq: 29, number: 29, heading: '28' },
  ];
  assert.equal(L.formatChapterLabel(secs, 29, { short: true }), 'Böl. 28');
  assert.equal(L.formatChapterLabel(secs, 29, { short: false }), 'Bölüm 28');
});
