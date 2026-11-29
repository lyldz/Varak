const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../pace-core.js');

test('accept keeps only plausible reading intervals', () => {
  assert.equal(P.accept(250, 60), true);   // 250 wpm
  assert.equal(P.accept(100, 60), true);   // 100 wpm
  assert.equal(P.accept(250, 2), false);   // çok kısa: sayfa atlama
  assert.equal(P.accept(250, 300), false); // çok uzun: ara verme
  assert.equal(P.accept(40, 60), false);   // 40 wpm: okumuyor
  assert.equal(P.accept(2000, 60), false); // 2000 wpm: göz gezdirme
  assert.equal(P.accept(-5, 10), false);   // geri gitme
  assert.equal(P.accept(0, 10), false);
  assert.equal(P.accept(NaN, 10), false);
});

test('add accumulates and creates missing fields', () => {
  const r = {};
  P.add(r, 200, 50);
  P.add(r, 100, 25);
  assert.equal(r.rw, 300);
  assert.equal(r.rs, 75);
});

test('wpmOf needs at least 120 seconds of valid samples', () => {
  assert.equal(P.wpmOf({ rw: 500, rs: 150 }), 200);
  assert.equal(P.wpmOf({ rw: 500, rs: 100 }), null);
  assert.equal(P.wpmOf({}), null);
  assert.equal(P.wpmOf(null), null);
});

test('avgDailyMin averages the last 14 days including empty ones', () => {
  const now = new Date(2026, 10, 29, 20, 0, 0); // 29 Kasım 2026
  const map = { '2026-11-29': { sec: 1800 }, '2026-11-20': { sec: 3600 }, '2026-11-15': { sec: 6000 }, '2026-11-14': { sec: 9999 } };
  // 29, 20 ve 15 Kasım son 14 günde (16..29 değil, 15 dahil: 29-14+1 = 16 → 15 dışarıda)
  assert.equal(P.avgDailyMin(map, now), (1800 + 3600) / 14 / 60);
  assert.equal(P.avgDailyMin({}, now), 0);
});

test('eta turns remaining words, speed and daily minutes into a date', () => {
  const now = new Date(2026, 10, 29, 20, 0, 0);
  const e = P.eta({ remainingWords: 6000, wpm: 200, dailyMin: 30, now });
  assert.equal(e.minutes, 30);
  assert.equal(e.days, 1);
  assert.equal(e.date.getDate(), 30);
  const long = P.eta({ remainingWords: 60000, wpm: 200, dailyMin: 30, now });
  assert.equal(long.days, 10);
  assert.equal(long.date.getMonth(), 11); // Aralık
  assert.equal(long.date.getDate(), 9);
  const low = P.eta({ remainingWords: 6000, wpm: 200, dailyMin: 3, now });
  assert.equal(low.days, null);
  assert.equal(low.date, null);
  assert.equal(P.eta({ remainingWords: 0, wpm: 200, dailyMin: 30, now }), null);
  assert.equal(P.eta({ remainingWords: 6000, wpm: null, dailyMin: 30, now }), null);
});

test('fmtDate and fmtMinutes', () => {
  const now = new Date(2026, 10, 29, 20, 0, 0);
  assert.equal(P.fmtDate(new Date(2026, 10, 29), now), 'bugün');
  assert.equal(P.fmtDate(new Date(2026, 10, 30), now), 'yarın');
  assert.equal(P.fmtDate(new Date(2026, 11, 12), now), '12 Aralık');
  assert.equal(P.fmtDate(new Date(2027, 0, 5), now), '5 Ocak 2027');
  assert.equal(P.fmtMinutes(260), '4 sa 20 dk');
  assert.equal(P.fmtMinutes(120), '2 sa');
  assert.equal(P.fmtMinutes(35), '35 dk');
  assert.equal(P.fmtMinutes(0.4), '<1 dk');
});
