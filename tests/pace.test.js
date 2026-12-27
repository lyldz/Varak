const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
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

test('effectiveWpm uses measured book speed or 200 wpm approx fallback', () => {
  assert.equal(P.DEFAULT_WPM, 200);
  assert.deepEqual(P.effectiveWpm({ rw: 500, rs: 150 }), { wpm: 200, approx: false });
  assert.deepEqual(P.effectiveWpm({ rw: 642, rs: 180 }), { wpm: 214, approx: false });
  assert.deepEqual(P.effectiveWpm({ rw: 500, rs: 60 }), { wpm: 200, approx: true });
  assert.deepEqual(P.effectiveWpm({}), { wpm: 200, approx: true });
  assert.deepEqual(P.effectiveWpm(null), { wpm: 200, approx: true });
});

test('chapterRemainingWords computes spine chapter & book remaining words and last-chapter detection', () => {
  // 3 chapters (1000, 2400, 1600 words) + trailing 0-word colophon spine section
  const prefix = [0, 1000, 3400, 5000, 5000];
  assert.deepEqual(P.chapterRemainingWords(prefix, 0, 400), {
    chapterWords: 600,
    bookWords: 4600,
    isLastChapter: false,
  });
  assert.deepEqual(P.chapterRemainingWords(prefix, 1, 1000), {
    chapterWords: 2400,
    bookWords: 4000,
    isLastChapter: false,
  });
  // Index 2 is the last chapter with actual words (trailing section 3 has 0 words)
  assert.deepEqual(P.chapterRemainingWords(prefix, 2, 4200), {
    chapterWords: 800,
    bookWords: 800,
    isLastChapter: true,
  });
  // Clamped at chapter end
  assert.deepEqual(P.chapterRemainingWords(prefix, 0, 1200), {
    chapterWords: 0,
    bookWords: 3800,
    isLastChapter: false,
  });
  assert.equal(P.chapterRemainingWords(null, 0, 0), null);
  assert.equal(P.chapterRemainingWords([0, 0], 0, 0), null);
  assert.equal(P.chapterRemainingWords(prefix, -1, 0), null);
  assert.equal(P.chapterRemainingWords(prefix, 4, 0), null);
  assert.equal(P.chapterRemainingWords(prefix, 0, -5), null);
});

test('nextFootMode cycles chapter -> book -> page -> chapter', () => {
  assert.equal(P.nextFootMode('chapter'), 'book');
  assert.equal(P.nextFootMode('book'), 'page');
  assert.equal(P.nextFootMode('page'), 'chapter');
  assert.equal(P.nextFootMode('invalid'), 'book');
});

test('formatFooterStat covers Varyant A modes, wide breakpoint, and all edge cases', () => {
  const base = {
    mode: 'chapter', showEta: true, wide: false, done: false, pct: 27,
    page: { x: 123, total: 456 }, countsReady: true,
    chapterMin: 12, bookMin: 200, isLastChapter: false,
  };
  // Default narrow & wide
  assert.deepEqual(P.formatFooterStat(base), {
    text: 'Bölüm ~12 dk', pctText: '%27', showSep: true, modeUsed: 'chapter', interactive: true,
  });
  assert.equal(P.formatFooterStat({ ...base, wide: true }).text, 'Bu bölümde ~12 dk');
  // Book mode narrow, wide, and exact hour (no "~2 sa 0 dk")
  assert.equal(P.formatFooterStat({ ...base, mode: 'book' }).text, 'Kitap ~3 sa 20 dk');
  assert.equal(P.formatFooterStat({ ...base, mode: 'book', wide: true }).text, 'Kitapta ~3 sa 20 dk');
  assert.equal(P.formatFooterStat({ ...base, mode: 'book', wide: true, bookMin: 120 }).text, 'Kitapta ~2 sa');
  assert.equal(P.formatFooterStat({ ...base, mode: 'book', bookMin: 0.4 }).text, 'Kitap <1 dk');
  assert.equal(P.formatFooterStat({ ...base, mode: 'book', wide: true, bookMin: 0.4 }).text, 'Kitapta <1 dk');
  // Page mode
  assert.deepEqual(P.formatFooterStat({ ...base, mode: 'page' }), {
    text: '123 / 456', pctText: '%27', showSep: true, modeUsed: 'page', interactive: true,
  });
  // Chapter <1 dk
  assert.equal(P.formatFooterStat({ ...base, chapterMin: 0.8 }).text, 'Bölüm bitiyor');
  assert.equal(P.formatFooterStat({ ...base, wide: true, chapterMin: 0.2 }).text, 'Bölüm bitiyor');
  // Last chapter falls back to Book remaining
  assert.equal(P.formatFooterStat({ ...base, isLastChapter: true, chapterMin: 12, bookMin: 12 }).text, 'Kitap ~12 dk');
  assert.equal(P.formatFooterStat({ ...base, wide: true, isLastChapter: true, chapterMin: 12, bookMin: 12 }).text, 'Kitapta ~12 dk');
  // Book done / end
  assert.equal(P.formatFooterStat({ ...base, done: true, pct: 100 }).text, 'Kitap bitti');
  assert.equal(P.formatFooterStat({ ...base, bookMin: 0, pct: 99 }).text, 'Kitap bitti');
  assert.equal(P.formatFooterStat({ ...base, done: true, pct: 100, mode: 'page' }).text, '123 / 456');
  // Word count not finished yet -> page + pct only (no fake ETA)
  assert.deepEqual(P.formatFooterStat({ ...base, countsReady: false }), {
    text: '123 / 456', pctText: '%27', showSep: true, modeUsed: 'counting', interactive: true,
  });
  // showEta disabled -> page + pct only, non-interactive
  assert.deepEqual(P.formatFooterStat({ ...base, showEta: false }), {
    text: '123 / 456', pctText: '%27', showSep: true, modeUsed: 'page', interactive: false,
  });
  assert.deepEqual(P.formatFooterStat({ ...base, showEta: false, page: null }), {
    text: '', pctText: '%27', showSep: false, modeUsed: 'page', interactive: false,
  });
});

test('formatMoreCard covers measured, approx, insufficient daily data, counting, showEta off, and done', () => {
  // Measured speed + daily avg available
  assert.deepEqual(P.formatMoreCard({
    showEta: true, done: false, finishedDateText: '', readSecText: '1 sa 15 dk',
    page: { x: 123, total: 456 }, pct: 27, countsReady: true,
    bookMin: 200, chapterMin: 12, isLastChapter: false, wpm: 214, approx: false,
    etaDateText: '14 Ocak', statsLoaded: true,
  }), {
    label: 'Kalan okuma süresi',
    time: '3 sa 20 dk',
    chapter: 'Bu bölümde ~12 dk',
    date: 'Tahmini bitiş · 14 Ocak · 214 kel/dk',
    spent: 'Okunmuş: 1 sa 15 dk',
  });
  // Unmeasured speed (200 wpm approx) + insufficient daily avg
  assert.deepEqual(P.formatMoreCard({
    showEta: true, done: false, finishedDateText: '', readSecText: '15 dk',
    page: { x: 10, total: 200 }, pct: 5, countsReady: true,
    bookMin: 120, chapterMin: 0.5, isLastChapter: false, wpm: 200, approx: true,
    etaDateText: null, statsLoaded: true,
  }), {
    label: 'Kalan okuma süresi',
    time: '~2 sa',
    chapter: 'Bölüm bitiyor',
    date: 'Tahmini bitiş · henüz yeterli veri yok · henüz tahmini',
    spent: 'Okunmuş: 15 dk',
  });
  // Last chapter + stats not loaded yet (no fake date flash)
  const loading = P.formatMoreCard({
    showEta: true, done: false, finishedDateText: '', readSecText: '',
    page: null, pct: 92, countsReady: true,
    bookMin: 14, chapterMin: 14, isLastChapter: true, wpm: 214, approx: false,
    etaDateText: null, statsLoaded: false,
  });
  assert.equal(loading.chapter, 'Son bölüm');
  assert.equal(loading.date, '214 kel/dk');
  assert.equal(loading.spent, '');
  // Word count still running
  assert.deepEqual(P.formatMoreCard({
    showEta: true, done: false, readSecText: '5 dk', countsReady: false,
  }), {
    label: 'Kalan okuma süresi', time: 'Süre hesaplanıyor…', chapter: '', date: '', spent: 'Okunmuş: 5 dk',
  });
  // showEta disabled
  assert.deepEqual(P.formatMoreCard({
    showEta: false, done: false, readSecText: '1 sa 15 dk', page: { x: 123, total: 456 }, pct: 27,
  }), {
    label: 'Okuma ilerlemesi', time: '123 / 456 sayfa', chapter: '', date: '', spent: 'Okunmuş: 1 sa 15 dk',
  });
  // Book done preserves "Bitirildi · tarih" + Okunmuş
  assert.deepEqual(P.formatMoreCard({
    showEta: true, done: true, finishedDateText: '14 Ocak', readSecText: '4 sa 30 dk',
  }), {
    label: 'Okuma tamamlandı', time: 'Bitti ✓', chapter: '', date: 'Bitirildi · 14 Ocak', spent: 'Okunmuş: 4 sa 30 dk',
  });
});

test('pace.js updates position before resolving onRelocate, notifies listeners, and survives visibilitychange', async () => {
  const paceSrc = fs.readFileSync(path.join(__dirname, '..', 'pace.js'), 'utf8');
  const lsMap = new Map();
  let vis = 'visible';
  const docListeners = {};
  const winEvents = [];
  let locCfi = 'cfi:0:200';
  const secWords = [1000, 2000, 1500];
  const fv = {
    sectionCount: () => secWords.length,
    currentLocation: () => ({ start: { cfi: locCfi } }),
    cfiSectionIndex: cfi => Number(String(cfi).split(':')[1]),
    paceCount: async () => secWords.slice(),
    paceText: async () => ({
      text: '',
      offsetOfCfi: cfi => Number(String(cfi).split(':')[2]),
      wordsBefore: off => off,
    }),
  };
  const cur = { id: 'b1', words: 0, pct: 0 };
  const ctx = {
    window: null,
    VarakPace: P,
    cur,
    fv,
    stat: {},
    statDirty: false,
    loadToday: async () => {},
    queueMeta: () => {},
    Event: class Event { constructor(t) { this.type = t; } },
    localStorage: {
      getItem: k => lsMap.get(k) ?? null,
      setItem: (k, v) => lsMap.set(k, String(v)),
      removeItem: k => lsMap.delete(k),
    },
    document: {
      get visibilityState() { return vis; },
      addEventListener: (ev, fn) => { docListeners[ev] = fn; },
    },
    dispatchEvent: ev => { winEvents.push(ev.type); },
    Date,
    Math,
    Array,
    Number,
    JSON,
    Set,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(paceSrc, ctx);

  let updateCalls = 0;
  ctx.Pace.onUpdate(() => { updateCalls++; });
  ctx.Pace.onBookOpen();
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));

  // After seed completes, chapter 0 has 1000 - 200 = 800 words left -> 4 min @ 200 wpm approx
  const ch0 = ctx.Pace.chapterRemaining(cur);
  assert.equal(ch0.words, 800);
  assert.equal(ch0.minutes, 4);
  assert.equal(ch0.bookWords, 4300);
  assert.equal(ch0.isLastChapter, false);
  assert.equal(ch0.approx, true);
  assert.ok(updateCalls >= 1 && winEvents.includes('varak-pace-update'));

  // Jump to last chapter (index 2, word offset 500): onRelocate resolves AFTER st.pos is updated
  locCfi = 'cfi:2:500';
  await ctx.Pace.onRelocate({ start: { cfi: locCfi } });
  const ch2 = ctx.Pace.chapterRemaining(cur);
  assert.equal(ch2.words, 1000);
  assert.equal(ch2.bookWords, 1000);
  assert.equal(ch2.minutes, 5);
  assert.equal(ch2.isLastChapter, true);

  // visibilitychange hides page: WPM interval resets, but st.pos stays valid for remaining time
  vis = 'hidden';
  docListeners.visibilitychange();
  const afterHide = ctx.Pace.chapterRemaining(cur);
  assert.equal(afterHide.words, 1000);
  assert.equal(ctx.Pace.remainingWords(cur), 1000);

  // Scrubber remaining time at fraction 0.5 of 4500 words = 2250 words / 200 wpm = 11.25 min
  assert.equal(ctx.Pace.remainingMinAtFraction(cur, 0.5), 11.25);
});

test('app.js wires onRelocated order, Varyant A footer button, and More card cleanly', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const reloc = app.slice(app.indexOf('async function onRelocated(loc)'), app.indexOf('function queueMeta()'));
  assert.ok(reloc.includes('await Pace.onRelocate(loc)'), 'onRelocated must await Pace.onRelocate');
  assert.ok(reloc.indexOf('await Pace.onRelocate(loc)') < reloc.indexOf('paintFootStat(loc)'), 'Pace.onRelocate must update position before painting footer ETA');
  assert.doesNotMatch(reloc, /Math\.floor\(remMin \/ 60\) sa/, 'manual "~H sa 0 dk" formatting bug must be gone');
  assert.doesNotMatch(reloc, /0\.7/, '0.7 min/page fallback must not remain in onRelocated');
  const more = app.slice(app.indexOf('async function paintMoreEta(book)'), app.indexOf('function openMoreMenu()'));
  assert.doesNotMatch(more, /0\.7/, '0.7 min/page fallback must not remain in paintMoreEta');
  assert.ok(more.includes('VarakPace.formatMoreCard'), 'paintMoreEta uses VarakPace.formatMoreCard');
  assert.ok(app.includes("if ($('#footStat'))") && app.includes('VarakPace.nextFootMode'));
  assert.ok(app.includes("window.addEventListener('varak-pace-update'"));
});

test('readingStreak counts consecutive goal-met days and preserves streak when today is unfinished', () => {
  const now = new Date(2026, 10, 29, 20, 0, 0);
  const map = {
    '2026-11-29': { sec: 1800 }, // bugün hedef tamam (30 dk)
    '2026-11-28': { sec: 2000 },
    '2026-11-27': { sec: 1800 },
    '2026-11-26': { sec: 900 },  // eksik: seri burada biter
    '2026-11-25': { sec: 1800 },
  };
  assert.equal(P.readingStreak(map, now, 30), 3);
  // Bugün henüz hedefe ulaşmadı: dünkü seri bozulmaz
  assert.equal(P.readingStreak({ ...map, '2026-11-29': { sec: 600 } }, now, 30), 2);
  // Hiç hedef yok, bugün de eksik
  assert.equal(P.readingStreak({ '2026-11-28': { sec: 600 } }, now, 30), 0);
  assert.equal(P.readingStreak({}, now, 30), 0);
  assert.equal(P.readingStreak(null, now, 30), 0);
  assert.equal(P.readingStreak(map, now, 0), 0);
  // Ay ve yıl sınırı boyunca ardışık günler
  const nye = new Date(2027, 0, 1, 12, 0, 0);
  assert.equal(P.readingStreak({
    '2027-01-01': { sec: 1800 }, '2026-12-31': { sec: 1800 },
    '2026-12-30': { sec: 1800 }, '2026-12-29': { sec: 60 },
  }, nye, 30), 3);
});

test('app.js wires readingStreak, streak labels, cleanup and motion-safe scrolling', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.ok(app.includes('VarakPace.readingStreak('));
  assert.ok(app.includes('#homeStreak') && app.includes('#statsStreak'));
  assert.ok(app.includes('Seri: ${n} gün') && app.includes('Bugün başlayın'));
  assert.ok(!/console\.(log|debug|error|warn)/.test(app), 'app.js log çağrıları temizlenmeli');
  assert.ok(app.includes('behavior: motionOn ? \'smooth\' : \'auto\''));
  assert.ok(app.includes('p.curlDurationMs || 300') && app.includes("fx === 'flip' ? 280"));
});
