import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { gen, property } from '@anomaly/tear/pbt';
import { propTest } from '@anomaly/tear/pbt/node';

const require = createRequire(import.meta.url);
const Settings = require('../settings-core.js');
const STRICT = process.env.VARAK_TEAR_STRICT === '1';

const dirtyValGen = gen.oneOf(
  gen.constant(undefined),
  gen.constant(null),
  gen.constant(false),
  gen.constant(true),
  gen.constant(''),
  gen.constant('   '),
  gen.constant(-0),
  gen.constant(-0.001),
  gen.constant(-0.004),
  gen.constant(0),
  gen.constant(NaN),
  gen.constant(Infinity),
  gen.constant(-Infinity),
  gen.int({ min: -500, max: 5000 }),
  gen.float64(),
  gen.constantFrom('play3d', 'eink', 'book2', '20:00', '99:99', 'Kore', ' Kore ', 'live', 'bogus'),
  gen.constant(['20:00']),
  gen.constant([1, true, null, '', 7, 7, 9, -1]),
  gen.constant({}),
);

const rawPrefsGen = gen.record({
  font: dirtyValGen,
  size: dirtyValGen,
  weight: dirtyValGen,
  letter: dirtyValGen,
  word: dirtyValGen,
  fx: gen.oneOf(gen.constantFrom('play3d', 'book2', 'book3', 'slide', 'bogus'), dirtyValGen),
  theme: gen.oneOf(gen.constantFrom('eink', 'cream', 'auto', 'dark', 'neon'), dirtyValGen),
  overlap: dirtyValGen,
  line: dirtyValGen,
  para: dirtyValGen,
  indent: dirtyValGen,
  maxw: dirtyValGen,
  marginL: dirtyValGen,
  marginV: dirtyValGen,
  inkStrength: dirtyValGen,
  zone: dirtyValGen,
  syncDebounceMs: dirtyValGen,
  readingReminderTime: dirtyValGen,
  readingReminderDays: dirtyValGen,
  donePct: dirtyValGen,
  dailyGoalMin: dirtyValGen,
  ttsVoice: dirtyValGen,
  ttsRate: dirtyValGen,
  listenSpeed: dirtyValGen,
  listenVoice: dirtyValGen,
  listenMode: dirtyValGen,
  listenSttMode: dirtyValGen,
  listenHaptic: dirtyValGen,
  listenAutoListen: dirtyValGen,
  bw: dirtyValGen,
  bwAutoOnOpen: dirtyValGen,
});

propTest(
  'VarakSettings.sanitizePrefs: şema, sınırlar, migrasyon (play3d/eink) ve idempotency',
  property(rawPrefsGen, gen.bool(), (raw, isNative, cx) => {
    const out = Settings.sanitizePrefs(raw, isNative);
    const def = Settings.createDefaults(isNative);
    assert.deepEqual(Object.keys(out).sort(), Object.keys(def).sort(), 'schema keys must match defaults');

    if (raw.fx === 'play3d') {
      cx.collect('mig-play3d');
      assert.equal(out.fx, 'book2', 'play3d must migrate to book2');
    }
    if (raw.theme === 'eink' && !Settings.EINK_THEME_ENABLED) {
      cx.collect('mig-eink');
      assert.equal(out.theme, 'cream', 'eink must migrate to cream when disabled');
    }

    for (const [k, v] of Object.entries(out)) {
      if (typeof v === 'number') {
        assert.ok(Number.isFinite(v), `non-finite number at ${k}: ${v}`);
      }
    }

    assert.ok(Array.isArray(out.readingReminderDays));
    for (let i = 0; i < out.readingReminderDays.length; i++) {
      const d = out.readingReminderDays[i];
      assert.ok(Number.isInteger(d) && d >= 1 && d <= 7, `invalid reminder day: ${d}`);
      if (i > 0) assert.ok(out.readingReminderDays[i - 1] < d, 'reminder days must be strictly sorted unique');
    }

    assert.ok(out.size >= 12 && out.size <= 48);
    assert.ok(out.weight >= 300 && out.weight <= 800 && out.weight % 100 === 0);
    assert.ok(out.letter >= -0.05 && out.letter <= 0.2);
    assert.ok(out.word >= -0.2 && out.word <= 0.6);
    assert.ok(out.line >= 1 && out.line <= 2.2);
    assert.ok(out.ttsRate >= 0.5 && out.ttsRate <= 2);
    assert.ok(out.listenSpeed >= 0.5 && out.listenSpeed <= 2);
    assert.equal(out.volKeys, 'off');

    cx.collect('ok');
    const hasNegZero = Object.is(out.letter, -0) || Object.is(out.word, -0);
    if (STRICT || !hasNegZero) {
      assert.deepEqual(Settings.sanitizePrefs(out, isNative), out, 'sanitizePrefs must be idempotent');
    }
  }),
);

propTest(
  'VarakSettings.sanitizePrefs: negatif sıfır (-0) sızıntısı ve katı JSON round-trip',
  property(
    gen.oneOf(gen.constant(-0), gen.constant(-0.001), gen.constant(-0.004), gen.constant(0), gen.float64()),
    gen.oneOf(gen.constant(-0), gen.constant(-0.001), gen.constant(-0.004), gen.constant(0), gen.float64()),
    (letter, word, cx) => {
      const out = Settings.sanitizePrefs({ letter, word }, false);
      const leaked = Object.is(out.letter, -0) || Object.is(out.word, -0);
      cx.collect(leaked ? 'neg-zero-leaked' : 'clean');
      if (STRICT) {
        assert.equal(Object.is(out.letter, -0), false, `letter leaked -0 for input ${letter}`);
        assert.equal(Object.is(out.word, -0), false, `word leaked -0 for input ${word}`);
        assert.deepEqual(JSON.parse(JSON.stringify(out)), out, 'strict JSON round-trip mismatch');
      }
    },
  ),
);

propTest(
  'VarakSettings.sanitizePrefs: null/boş-dize/boolean sayıya çevrilmemeli',
  property(
    gen.constantFrom(null, '', false, true, undefined, 20),
    (badNum, cx) => {
      const def = Settings.createDefaults(false);
      const out = Settings.sanitizePrefs({ size: badNum, maxw: badNum }, false);
      const coercedNum = badNum === null || badNum === '' || badNum === false || badNum === true;
      cx.collect(coercedNum ? 'coerced-num' : 'valid');
      if (STRICT && coercedNum) {
        assert.equal(out.size, def.size, `size=${JSON.stringify(badNum)} must fall back to default ${def.size}, got ${out.size}`);
        assert.equal(out.maxw, def.maxw, `maxw=${JSON.stringify(badNum)} must fall back to default ${def.maxw}, got ${out.maxw}`);
      }
    },
  ),
);

propTest(
  'VarakSettings.sanitizePrefs: readingReminderTime her zaman dize olmalı (dizi sızmamalı)',
  property(
    gen.constantFrom(['20:00'], ['08:30'], '20:00', '99:99', null, 2000),
    (badTime, cx) => {
      const out = Settings.sanitizePrefs({ readingReminderTime: badTime }, false);
      cx.collect(Array.isArray(badTime) ? 'array-time' : 'other');
      if (STRICT) {
        assert.equal(typeof out.readingReminderTime, 'string', `readingReminderTime must be string, got ${Array.isArray(out.readingReminderTime) ? 'array' : typeof out.readingReminderTime}`);
      }
    },
  ),
);
