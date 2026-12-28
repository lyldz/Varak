const test = require('node:test');
const assert = require('node:assert/strict');
const TL = require('../timeline-core.js');

// Yardımcı: UTC+3 (tz=180) için yerel tarih/saatten unix saniye üretir
const trSec = (y, m, d, hh = 0, mm = 0, ss = 0) =>
  Math.floor(Date.UTC(y, m - 1, d, hh - 3, mm, ss) / 1000);

test('parseExport: NDJSON ve JSON dizisini ayrıştırır, bozuk satırları atlar', () => {
  const ndjson = [
    JSON.stringify({ doc: 'abc123', start: trSec(2026, 12, 15, 21, 10), secs: 900, tz: 180, from: 0.36, to: 0.45, title: 'Dune' }),
    'bozuk satır {',
    '',
    JSON.stringify({ doc: 'def456', start: trSec(2026, 12, 15, 12, 0, 0), secs: 1380, tz: 180, title: 'Vakıf' }),
    JSON.stringify({ doc: 'zero', start: trSec(2026, 12, 15, 10, 0), secs: 0, tz: 180 }),
  ].join('\n');

  const list = TL.parseExport(ndjson);
  assert.strictEqual(list.length, 2);
  assert.strictEqual(list[0].doc, 'abc123');
  assert.strictEqual(list[0].from, 0.36);
  assert.strictEqual(list[0].to, 0.45);
  assert.strictEqual(list[0].estimated, false);
  // Öğlen 12:00:00 sunucu kaydı tahmini gün sayılır
  assert.strictEqual(list[1].doc, 'def456');
  assert.strictEqual(list[1].estimated, true);

  // 0..100 yüzde biçimini de normalize eder
  const arr = TL.parseExport(JSON.stringify([
    { doc: 'x', start: trSec(2026, 12, 15, 9, 30), secs: 300, tz: 180, from: 36, to: 45, title: 'Test' },
  ]));
  assert.strictEqual(arr.length, 1);
  assert.strictEqual(arr[0].from, 0.36);
  assert.strictEqual(arr[0].to, 0.45);
});

test('mergeSessions: yerel ve sunucu oturumlarını birleştirir, aynı oturumu tekilleştirir', () => {
  const books = [
    { id: 'b1', title: 'Dune', hashContent: 'abc123', hashName: 'name1', spineColor: '#a45' },
  ];
  const t0 = trSec(2026, 12, 16, 20, 0, 0);
  const local = [
    { id: 's1', bookId: 'b1', doc: 'abc123', title: 'Dune', start: t0, secs: 620, tz: 180, from: 0.36, to: 0.45 },
    // 50 sn sonra açılan ayrı yerel oturum (farklı id): silinmemeli
    { id: 's2', bookId: 'b1', doc: 'abc123', title: 'Dune', start: t0 + 50, secs: 25, tz: 180, from: 0.45, to: 0.45 },
  ];
  const remote = [
    // s1 ile aynı oturum (sunucuda 20 sn fark ve daha kısa süre, from/to boş)
    { doc: 'abc123', start: t0 + 15, secs: 600, tz: 180, title: 'Dune' },
    // Başka cihazdan gelen başka oturum (yerelde yok)
    { doc: 'abc123', start: trSec(2026, 12, 16, 9, 15), secs: 1200, tz: 180, from: 0.20, to: 0.36, title: 'Dune' },
    // Kitaplıkta olmayan kitap
    { doc: 'other99', start: trSec(2026, 12, 15, 18, 0), secs: 480, tz: 180, title: 'Harici Kitap' },
  ];

  const merged = TL.mergeSessions(local, remote, books);
  assert.strictEqual(merged.length, 4);

  const s1 = merged.find(x => x.id === 's1');
  assert.ok(s1);
  assert.strictEqual(s1.secs, 620); // max süre korunur
  assert.strictEqual(s1.from, 0.36);
  assert.strictEqual(s1.to, 0.45);
  assert.strictEqual(s1.bookId, 'b1');

  const s2 = merged.find(x => x.id === 's2');
  assert.ok(s2);

  const external = merged.find(x => x.doc === 'other99');
  assert.ok(external);
  assert.strictEqual(external.bookId, null);
  assert.strictEqual(external.title, 'Harici Kitap');
});

test('attachMilestones: %25, %50, %75 ve Bitti kilometre taşlarını doğru işaretler', () => {
  const books = [{ id: 'b1', title: 'Dune', hashContent: 'h1' }];
  const raw = [
    { id: '1', bookId: 'b1', doc: 'h1', start: trSec(2026, 12, 10, 20, 0), secs: 900, tz: 180, from: 0.10, to: 0.30 },
    { id: '2', bookId: 'b1', doc: 'h1', start: trSec(2026, 12, 11, 20, 0), secs: 1800, tz: 180, from: 0.30, to: 0.78 },
    { id: '3', bookId: 'b1', doc: 'h1', start: trSec(2026, 12, 12, 20, 0), secs: 900, tz: 180, from: 0.78, to: 1.0 },
    // Tekrar sona bakınca ikinci kez Bitti vermemeli
    { id: '4', bookId: 'b1', doc: 'h1', start: trSec(2026, 12, 13, 20, 0), secs: 120, tz: 180, from: 0.99, to: 1.0 },
  ];
  const merged = TL.mergeSessions(raw, [], books);
  const withMs = TL.attachMilestones(merged);

  assert.deepStrictEqual(withMs[0].milestones.map(m => m.label), ['%25']);
  assert.deepStrictEqual(withMs[1].milestones.map(m => m.label), ['%50', '%75']);
  assert.deepStrictEqual(withMs[2].milestones.map(m => m.label), ['Bitti']);
  assert.deepStrictEqual(withMs[3].milestones, []);
});

test('buildTimeline: 1 dk altı göz atmaları tek satırda gruplar, boşlukları ve gün başlıklarını kurar', () => {
  const books = [{ id: 'b1', title: 'Dune', hashContent: 'h1' }];
  const now = new Date(2026, 11, 16, 22, 0, 0); // 16 Ara 2026
  const sessions = TL.mergeSessions([
    // Bugün: sabah uzun oturum, sonra 3 saat ara, sonra 3 adet <1 dk göz atma, sonra akşam oturumu
    { id: 'a', bookId: 'b1', doc: 'h1', start: trSec(2026, 12, 16, 9, 0), secs: 1200, tz: 180, from: 0.10, to: 0.20 },
    { id: 'p1', bookId: 'b1', doc: 'h1', start: trSec(2026, 12, 16, 12, 30), secs: 15, tz: 180, from: 0.20, to: 0.20 },
    { id: 'p2', bookId: 'b1', doc: 'h1', start: trSec(2026, 12, 16, 12, 35), secs: 20, tz: 180, from: 0.20, to: 0.20 },
    { id: 'p3', bookId: 'b1', doc: 'h1', start: trSec(2026, 12, 16, 12, 40), secs: 10, tz: 180, from: 0.20, to: 0.20 },
    { id: 'b', bookId: 'b1', doc: 'h1', start: trSec(2026, 12, 16, 20, 0), secs: 900, tz: 180, from: 0.20, to: 0.30 },
  ], [
    // Dün: saati bilinmeyen tahmini öğlen kaydı (23 dk)
    { doc: 'h1', start: trSec(2026, 12, 15, 12, 0, 0), secs: 1380, tz: 180, title: 'Dune' },
    // 4 gün önce: günler arası boşluk testi
    { doc: 'h1', start: trSec(2026, 12, 11, 21, 0), secs: 600, tz: 180, from: 0.05, to: 0.10, title: 'Dune' },
  ], books);

  const tl = TL.buildTimeline(sessions, { now });
  assert.strictEqual(tl.days.length, 3);

  // 1. Gün: Bugün
  const d0 = tl.days[0];
  assert.strictEqual(d0.label, 'Bugün');
  assert.strictEqual(d0.estimatedOnly, false);
  // Öğeler (yeniden eskiye): b -> gap -> peeks(3, 45 sn) -> gap -> a
  assert.strictEqual(d0.items[0].type, 'session');
  assert.strictEqual(d0.items[0].pctText, '%20 → %30');
  assert.strictEqual(d0.items[0].timeText, '20:00');
  assert.strictEqual(d0.items[1].type, 'gap');
  assert.strictEqual(d0.items[2].type, 'peeks');
  assert.strictEqual(d0.items[2].count, 3);
  assert.strictEqual(d0.items[2].secs, 45);
  assert.strictEqual(d0.items[3].type, 'gap');
  assert.strictEqual(d0.items[4].type, 'session');
  assert.strictEqual(d0.items[4].timeText, '09:00');

  // 2. Gün: Dün (tahmini gün -> saat yazmadan tek satır)
  const d1 = tl.days[1];
  assert.strictEqual(d1.label, 'Dün');
  assert.strictEqual(d1.estimatedOnly, true);
  assert.strictEqual(d1.estimatedLine, '15 Ara · 23 dk');
  assert.strictEqual(d1.items.length, 0);
  assert.ok(d1.gapAfter);
  assert.strictEqual(d1.gapAfter.days, 4);
  assert.strictEqual(d1.gapAfter.label, '4 gün ara');

  // 3. Gün: 11 Ara
  const d2 = tl.days[2];
  assert.strictEqual(d2.estimatedOnly, false);
  assert.strictEqual(d2.gapAfter, null);
});

test('listBooks ve bookDailyChart doğru özet üretir', () => {
  const books = [
    { id: 'b1', title: 'Dune', hashContent: 'h1' },
    { id: 'b2', title: 'Vakıf', hashContent: 'h2' },
  ];
  const now = new Date(2026, 11, 16, 22, 0, 0);
  const sessions = TL.mergeSessions([
    { id: '1', bookId: 'b1', doc: 'h1', start: trSec(2026, 12, 16, 20, 0), secs: 600, tz: 180 },
    { id: '2', bookId: 'b1', doc: 'h1', start: trSec(2026, 12, 14, 20, 0), secs: 1200, tz: 180 },
    { id: '3', bookId: 'b2', doc: 'h2', start: trSec(2026, 12, 15, 20, 0), secs: 300, tz: 180 },
  ], [], books);

  const list = TL.listBooks(sessions);
  assert.strictEqual(list.length, 2);
  assert.strictEqual(list[0].bookId, 'b1'); // en son okunan
  assert.strictEqual(list[0].secs, 1800);

  const chart = TL.bookDailyChart(sessions.filter(s => s.bookId === 'b1'), now, 7);
  assert.strictEqual(chart.length, 7);
  assert.strictEqual(chart[6].today, true);
  assert.strictEqual(chart[6].sec, 600);
  assert.strictEqual(chart[4].sec, 1200);
  assert.strictEqual(chart[5].sec, 0);
});

test('timeline-core.js tüm paket, SW, HTML, CI ve yedekleme noktalarında kayıtlı', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '..');

  const buildWww = fs.readFileSync(path.join(root, 'scripts/build-www.js'), 'utf8');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const wf = fs.readFileSync(path.join(root, '.github/workflows/android.yml'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');

  assert.match(buildWww, /'timeline-core\.js'/);
  assert.match(sw, /'timeline-core\.js'/);
  assert.match(sw, /indexedDB\.open\('varak', [3-9]\d*\)/);
  assert.match(sw, /\['sessions', 'id'\]/);
  assert.match(html, /<script src="timeline-core\.js\?v=\d+"><\/script>/);
  assert.match(html, /id="baTimeline"/);
  assert.match(wf, /'timeline-core\.js'/);
  assert.match(app, /indexedDB\.open\('varak', [3-9]\d*\)/);
  assert.match(app, /\['sessions', 'id'\]/);
  assert.match(app, /sessions:\s*await DB\.all\('sessions'\)/);
  assert.match(app, /VarakBackup\.restore\(d, DB/);
  assert.match(fs.readFileSync(path.join(root, 'backup-core.js'), 'utf8'), /STORES = \[[^\]]*'sessions'/);
  assert.match(app, /\/api\/v1\/stats\/sessions\/export\?tz=/);
  assert.match(app, /\['time', 'Zaman'\]/);
});

test('fmtGap 60 dk ve 24 sa sınırlarını taşır', () => {
  assert.equal(TL.fmtGap(3570), '1 sa ara');
  assert.equal(TL.fmtGap(3599), '1 sa ara');
  assert.equal(TL.fmtGap(86370), '1 gün ara');
  assert.equal(TL.fmtGap(86399), '1 gün ara');
});

test('mergeSessions aynı kimlikli oturumu 90 sn üstü farkta da tekilleştirir', () => {
  const merged = TL.mergeSessions(
    [{ id: 'sess-dup', bookId: 'b1', start: 1700000000, secs: 10 }],
    [{ id: 'sess-dup', bookId: 'b1', start: 1700000091, secs: 10 }],
    [{ id: 'b1', title: 'Kitap' }],
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].secs, 10);
});
