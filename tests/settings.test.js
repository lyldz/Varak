const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EINK_THEME_ENABLED, createDefaults, sanitizePrefs } = require('../settings-core.js');

const BOOL_KEYS = [
  'publisher', 'bw', 'bwAutoOnOpen', 'showTop', 'showBot', 'fullRead', 'edgeTap', 'swipe', 'textSel',
  'wakeLock', 'autoSync', 'footnotePopup', 'keyNav', 'showEta',
  'showHomeStats', 'autoResume', 'autoOpenImport', 'pdfSendOrbit', 'readingReminderOn', 'backupReminderOn',
  'ttsAutoFallback', 'listenHaptic', 'listenAutoListen',
];

test('all 77 settings are present with valid defaults', () => {
  const def = createDefaults(false);
  assert.equal(Object.keys(def).length, 77);
  assert.equal(def.paperTex, 'none');
  assert.equal(def.inkTex, 'none');
  assert.equal(def.inkStrength, 60);
  assert.equal(def.footMode, 'chapter');
  assert.equal(def.listenMode, 'economic');
  assert.equal(def.listenSttMode, 'auto');
  assert.equal(def.listenHaptic, true);
  assert.equal(def.listenAutoListen, true);
  assert.equal(sanitizePrefs({ listenMode: 'live' }, false).listenMode, 'live');
  assert.equal(sanitizePrefs({ listenMode: 'bogus' }, false).listenMode, 'economic');
  assert.equal(sanitizePrefs({ listenSttMode: 'device' }, false).listenSttMode, 'device');
  assert.equal(sanitizePrefs({ listenSttMode: 'bogus' }, false).listenSttMode, 'auto');
  assert.equal(sanitizePrefs({ listenHaptic: false, listenAutoListen: false }, false).listenHaptic, false);
  assert.equal(sanitizePrefs({ listenHaptic: false, listenAutoListen: false }, false).listenAutoListen, false);
  assert.equal(sanitizePrefs({ listenHaptic: 'yes', listenAutoListen: 0 }, false).listenHaptic, true);
  assert.equal(sanitizePrefs({ listenHaptic: 'yes', listenAutoListen: 0 }, false).listenAutoListen, true);
  assert.equal(sanitizePrefs({ footMode: 'book' }, false).footMode, 'book');
  assert.equal(sanitizePrefs({ footMode: 'page' }, false).footMode, 'page');
  assert.equal(sanitizePrefs({ footMode: 'bogus' }, false).footMode, 'chapter');
  assert.deepEqual(sanitizePrefs(def, false), def);
  assert.equal(createDefaults(true).volKeys, 'off');
});

test('reading reminder sanitizes local time and ISO weekdays', () => {
  const clean = sanitizePrefs({ readingReminderTime: '25:90', readingReminderDays: [7, 1, 1, 9, '3'] }, true);
  assert.equal(clean.readingReminderTime, '20:00');
  assert.deepEqual(clean.readingReminderDays, [1, 3, 7]);
});

test('all boolean toggles flip true <-> false and persist cleanly through JSON', () => {
  const off = { ...createDefaults(false) };
  for (const k of BOOL_KEYS) off[k] = false;
  const loadedOff = sanitizePrefs(JSON.parse(JSON.stringify(off)), false);
  for (const k of BOOL_KEYS) assert.equal(loadedOff[k], false, `expected ${k}=false`);

  const on = { ...loadedOff };
  for (const k of BOOL_KEYS) on[k] = true;
  const loadedOn = sanitizePrefs(JSON.parse(JSON.stringify(on)), false);
  for (const k of BOOL_KEYS) assert.equal(loadedOn[k], true, `expected ${k}=true`);
});

test('black-and-white auto-start agrees with first paint and preserves existing preferences', () => {
  const startup = fs.readFileSync(path.join(__dirname, '..', 'boot.js'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const initialization = app.match(/const gp = window\.VarakSettings\.sanitizePrefs[^\n]*\nif \(gp\.bwAutoOnOpen\) gp\.bw = true;/)[0];
  for (const [prefs, expected] of [
    [{}, false], [{ bw: true }, true], [{ bw: false, bwAutoOnOpen: true }, true],
    [{ bw: true, bwAutoOnOpen: false }, true], [{ bw: false, bwAutoOnOpen: false }, false],
    [{ bw: false, bwAutoOnOpen: 'true' }, false],
  ]) {
    let firstPaint = false;
    vm.runInNewContext(startup, {
      localStorage: { getItem: () => JSON.stringify(prefs) },
      document: { body: { dataset: {} }, documentElement: { classList: { add: () => { firstPaint = true; } } } },
      matchMedia: () => ({ matches: false }),
    });
    const active = vm.runInNewContext(`${initialization}\ngp.bw`, {
      window: { VarakSettings: { sanitizePrefs } }, loadJ: () => prefs, DEF: createDefaults(false),
    });
    assert.equal(firstPaint, expected);
    assert.equal(active, expected);
  }
});

test('black-and-white settings persist globally while editing book-specific preferences', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const setPref = app.match(/function setPref\(k, v, live\) \{[\s\S]*?\n\}/)[0];
  const globalKeys = app.match(/const GLOBAL_KEYS = new Set\([^\n]+/)[0];
  const gp = createDefaults(false);
  const bookPrefs = { ...gp, bw: true, bwAutoOnOpen: true };
  let saved;
  const context = {
    gp, cur: { prefs: bookPrefs }, P: () => bookPrefs,
    window: { VarakSettings: { sanitizePrefs } },
    localStorage: { setItem: (key, value) => { if (key === 'varak.prefs') saved = JSON.parse(value); } },
    savePrefs() {}, applyLayout() {}, restyleAll() {}, paintPreview() {},
    REBUILD: new Set(), RELAYOUT: new Set(), RERENDER_AA: new Set(),
  };
  vm.runInNewContext(`${globalKeys}\n${setPref}\nsetPref('bwAutoOnOpen', true); setPref('bw', false);`, context);
  assert.equal(saved.bwAutoOnOpen, true);
  assert.equal(saved.bw, false);
  assert.match(app, /const checkPrefs = \['bw', 'bwAutoOnOpen'\]\.includes\(it\.k\) \? gp : p;/);
  assert.match(app, /i\.checked = !!checkPrefs\[it\.k\]/);
  assert.match(app, /defTag\(it, checkPrefs\)/);
});

test('all custom numeric and enum settings round-trip through JSON backup', () => {
  const custom = {
    ...createDefaults(true),
    font: 'literata', size: 28, weight: 600, kerning: 'none', ligatures: 'all',
    letter: 0.08, word: 0.24, view: 'spread', fx: 'fade', overlap: 96, pageDir: 'rtl',
    align: 'justify', line: 1.85, para: 60, indent: 1.5, maxw: 920, marginL: 40, marginV: 24,
    hyphens: 'none', lang: 'tr', dir: 'ltr', theme: 'navy', paperTex: 'laid', inkTex: 'press', inkStrength: 80, nightImg: 'dim', zone: 38,
    volKeys: 'up', syncDebounceMs: 12000, hlColor: '#6bb577', curlDurationMs: 750,
    toastMs: 4500, idleTimeoutSec: 300, streakMinSec: 600, donePct: 90, homeSort: 'title', homeSortDir: 'asc',
  };
  const roundTripped = sanitizePrefs(JSON.parse(JSON.stringify(custom)), true);
  assert.deepEqual(roundTripped, { ...custom, volKeys: 'off' });
  for (const s of ['recent', 'added', 'title', 'author', 'progress', 'series', 'readTime', 'pages']) {
    assert.equal(sanitizePrefs({ homeSort: s }, false).homeSort, s);
  }
  assert.equal(sanitizePrefs({ homeSortDir: 'asc' }, false).homeSortDir, 'asc');
  assert.equal(sanitizePrefs({ homeSortDir: 'desc' }, false).homeSortDir, 'desc');
});

test('extreme, zero, empty, NaN, and invalid values never crash and clamp/fallback safely', () => {
  const bad = {
    font: '   ', size: 0, weight: -999, kerning: 'invalid', ligatures: '',
    letter: NaN, word: Infinity, view: '3d', fx: 'flip', overlap: -50, pageDir: 'up',
    align: 'weird', line: 0, para: 99999, indent: -5, maxw: 10, marginL: 999, marginV: -1,
    hyphens: 'bad', lang: 'xx', dir: 'zz', publisher: 'yes', theme: 'neon', paperTex: 'plaster', inkTex: 'wet', inkStrength: 999, nightImg: 'x',
    showTop: 1, showBot: null, edgeTap: '', swipe: 0, zone: 99, volKeys: 'bad', textSel: 'no',
    wakeLock: null, autoSync: 0, syncDebounceMs: 0, footnotePopup: 'x', keyNav: 1,
    showEta: null, showHomeStats: 'y', autoResume: 1, autoOpenImport: null,
    hlColor: '#000000', curlDurationMs: 0, toastMs: -100, idleTimeoutSec: 0,
    streakMinSec: 999999, donePct: 0, homeSort: 'random', homeSortDir: 'sideways', pdfSendOrbit: 'true',
  };
  const safe = sanitizePrefs(bad, false);
  const def = createDefaults(false);
  assert.equal(safe.font, def.font);
  assert.equal(safe.size, 12);
  assert.equal(safe.weight, 300);
  assert.equal(safe.fx, 'slide'); // removed legacy effects fall back safely to slide
  assert.equal(sanitizePrefs({ theme: 'eink', fx: 'cover' }, false).theme, EINK_THEME_ENABLED ? 'eink' : 'cream');
  assert.equal(sanitizePrefs({ theme: 'eink', fx: 'cover' }, false).fx, 'slide');
  assert.equal(sanitizePrefs({ fx: 'curl' }, false).fx, 'slide');
  assert.equal(safe.line, 1);
  assert.equal(safe.para, 150);
  assert.equal(safe.maxw, 400);
  assert.equal(safe.marginL, 100);
  assert.equal(safe.marginV, 0);
  assert.equal(safe.zone, def.zone);
  assert.equal(safe.syncDebounceMs, 1000);
  assert.equal(safe.curlDurationMs, 150);
  assert.equal(safe.toastMs, 1000);
  assert.equal(safe.idleTimeoutSec, 30);
  assert.equal(safe.streakMinSec, 3600);
  assert.equal(safe.donePct, 80);
  assert.equal(safe.hlColor, def.hlColor);
  assert.equal(safe.homeSort, def.homeSort);
  assert.equal(safe.homeSortDir, def.homeSortDir);
  assert.equal(safe.publisher, def.publisher);
  assert.equal(safe.wakeLock, def.wakeLock);
});

test('fx "book2" (Kitap 2) is a valid page-turn effect and survives sanitizing', () => {
  assert.equal(sanitizePrefs({ fx: 'book2' }, false).fx, 'book2');
  assert.equal(sanitizePrefs({ fx: 'book' }, false).fx, 'book');
});

test('fx "book3" (Kitap 3D) is a valid page-turn effect and survives sanitizing', () => {
  assert.equal(sanitizePrefs({ fx: 'book3' }, false).fx, 'book3');
});

test('fx "play3d" migrates cleanly to "book2"', () => {
  assert.equal(sanitizePrefs({ fx: 'play3d' }, false).fx, 'book2');
});

test('E-Ink teması pasifken gizlenir, kayıtlı eink ayarı cream temasına geçer ve kurallar korunur', () => {
  assert.equal(EINK_THEME_ENABLED, false);
  assert.equal(sanitizePrefs({ theme: 'eink' }, false).theme, 'cream');
  assert.equal(sanitizePrefs({ theme: 'neon' }, false).theme, 'auto');

  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.match(appSrc, /\['eink',\s*'E-Kâğıt'/);
  assert.match(appSrc, /\.filter\(\(\[val\]\) => EINK_THEME_ENABLED \|\| val !== 'eink'\)/);
  assert.match(appSrc, /if \(!EINK_THEME_ENABLED && t === 'eink'\) return 'cream'/);

  const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  assert.match(cssSrc, /body\[data-theme=eink\]/);
  const motionSrc = fs.readFileSync(path.join(__dirname, '..', 'motion.js'), 'utf8');
  assert.match(motionSrc, /dataset\.theme === 'eink'/);
});

test('readingReminderDays boolean ve sayı dışı değerleri kabul etmez, geçerli sayısal günleri tutar', () => {
  const clean = sanitizePrefs({ readingReminderDays: [true, false, null, '', ' ', '3', 2, 1.5, 'abc', [4], {}, 7] }, false);
  assert.deepEqual(clean.readingReminderDays, [2, 3, 7]);
});

test('null/boş/boolean sayılar varsayılana döner, geçerli sayısal dizeler ve güvenli alanlar korunur', () => {
  const def = createDefaults(false);
  for (const bad of [null, '', '   ', false, true, [], {}]) {
    const out = sanitizePrefs({ size: bad, maxw: bad, letter: bad, word: bad }, false);
    assert.equal(out.size, def.size, JSON.stringify(bad));
    assert.equal(out.maxw, def.maxw, JSON.stringify(bad));
    assert.equal(out.letter, def.letter, JSON.stringify(bad));
    assert.equal(out.word, def.word, JSON.stringify(bad));
  }
  assert.equal(sanitizePrefs({ size: '22', maxw: '700' }, false).size, 22);
  assert.equal(sanitizePrefs({ readingReminderTime: ['20:00'] }, false).readingReminderTime, '20:00');
  const neg = sanitizePrefs({ letter: -0, word: -0.001 }, false);
  assert.equal(Object.is(neg.letter, -0), false);
  assert.equal(Object.is(neg.word, -0), false);
  assert.deepEqual(JSON.parse(JSON.stringify(neg)), neg);
});
