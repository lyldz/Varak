const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createDefaults, sanitizePrefs, applyLegacy } = require('../settings-core.js');

const DEF = createDefaults(false);
const KEYS = Object.keys(DEF);
const BOOLS = KEYS.filter(k => typeof DEF[k] === 'boolean');
const NUMS = KEYS.filter(k => typeof DEF[k] === 'number');
const STRS = KEYS.filter(k => typeof DEF[k] === 'string');
const ARRAYS = KEYS.filter(k => Array.isArray(DEF[k]));
const NASTY = [0, -1, '', null, undefined, 'abc', [], {}, 1e12, -1e12, NaN, Infinity, -Infinity, true, false, '0'];

test('every key is classified and survives sanitize unchanged', () => {
  assert.equal(BOOLS.length + NUMS.length + STRS.length + ARRAYS.length, KEYS.length);
  assert.deepEqual(sanitizePrefs(DEF, false), DEF);
});

test('every boolean toggles true<->false and persists through JSON', () => {
  for (const k of BOOLS) {
    for (const v of [!DEF[k], DEF[k]]) {
      const out = sanitizePrefs(JSON.parse(JSON.stringify({ ...DEF, [k]: v })), false);
      assert.equal(out[k], v, k);
    }
  }
});

test('every key tolerates every nasty value without throwing or changing type', () => {
  for (const k of KEYS) {
    for (const bad of NASTY) {
      const out = sanitizePrefs({ ...DEF, [k]: bad }, false);
      assert.deepEqual(Object.keys(out).sort(), KEYS.slice().sort(), `${k}=${String(bad)}`);
      assert.equal(typeof out[k], typeof DEF[k], `${k}=${String(bad)}`);
      if (typeof out[k] === 'number') assert.ok(Number.isFinite(out[k]), `${k}=${String(bad)}`);
    }
  }
});

test('every number clamps to a stable range and both edges round-trip', () => {
  for (const k of NUMS) {
    const lo = sanitizePrefs({ ...DEF, [k]: -1e9 }, false)[k];
    const hi = sanitizePrefs({ ...DEF, [k]: 1e9 }, false)[k];
    assert.ok(lo <= hi, k);
    for (const e of [lo, hi]) assert.equal(sanitizePrefs(JSON.parse(JSON.stringify({ ...DEF, [k]: e })), false)[k], e, k);
  }
});

test('enum strings reject garbage and fall back to default', () => {
  const free = new Set(['font']); // serbest metin
  for (const k of STRS) {
    if (free.has(k)) continue;
    assert.equal(sanitizePrefs({ ...DEF, [k]: 'zzz-gecersiz' }, false)[k], DEF[k], k);
  }
});

test('missing keys (old saved prefs) fall back to old behaviour defaults', () => {
  const old = sanitizePrefs({ size: 22 }, false);
  assert.equal(old.size, 22);
  assert.deepEqual(
    [old.dailyGoalMin, old.homeView, old.statsFlushSec, old.jumpBannerMs, old.metaSaveDelayMs, old.longPressMs],
    [30, 'spine', 30, 12000, 800, 520],
  );
});

test('legacy localStorage values migrate once and never override saved prefs', () => {
  const base = { ...DEF };
  assert.equal(applyLegacy(base, {}, '45', 'cover').dailyGoalMin, 45);
  assert.equal(applyLegacy(base, {}, '45', 'cover').homeView, 'cover');
  assert.equal(applyLegacy(base, { dailyGoalMin: 20 }, '45', 'cover').dailyGoalMin, base.dailyGoalMin);
  assert.equal(applyLegacy(base, { homeView: 'spine' }, '45', 'cover').homeView, base.homeView);
  assert.equal(applyLegacy(base, {}, '9999', 'bogus').dailyGoalMin, 240);
  assert.equal(applyLegacy(base, {}, 'abc', 'bogus').homeView, base.homeView);
  assert.equal(applyLegacy(base, null, null, null).dailyGoalMin, base.dailyGoalMin);
});

test('settings are editable in app.js apart from the TTS form and legacy volume-key preference', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const separateSettings = new Set([
    'ttsEnabled', 'ttsEngine', 'ttsModel', 'ttsVoice', 'ttsRate', 'ttsPrefetch', 'ttsAutoFallback', 'ttsHighlightColor', 'ttsWordHighlight',
    'volKeys',
    'listenSpeed', 'listenVoice', 'listenMode', 'listenSttMode', 'listenHaptic', 'listenAutoListen', // Varak Dinle penceresinden değişir
  ]);
  const missing = KEYS.filter(k => !separateSettings.has(k) && !new RegExp(`k: '${k}'`).test(src));
  assert.deepEqual(missing, [], `Ayar ekranında olmayan anahtarlar: ${missing.join(', ')}`);
});


test('passwords are excluded from localStorage and android backup rules exist', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.match(src, /_saveConnSecrets/);
  assert.match(src, /const \{ opdsPass, syncPass, pdfPass, \.\.\.safeConn \} = conn;/);
  const manifest = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  assert.match(manifest, /android:dataExtractionRules="@xml\/data_extraction_rules"/);
  assert.match(manifest, /android:fullBackupContent="@xml\/backup_rules"/);
  const b1 = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'res', 'xml', 'backup_rules.xml'), 'utf8');
  const b2 = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'res', 'xml', 'data_extraction_rules.xml'), 'utf8');
  assert.match(b1, /varak_secrets\.xml/);
  assert.match(b2, /varak_secrets\.xml/);
});

test('cihazda kalan eski adres/anahtar açılışta silinir, diğer şifreler kalır', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const block = src.slice(src.indexOf("const conn = loadJ('varak.conn'"), src.indexOf('let deviceId'));
  const mem = init => {
    const m = new Map(Object.entries(init));
    return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
  };
  const localStorage = mem({ 'varak.conn': JSON.stringify({ opds: 'https://o', lore: 'https://eski' }), 'varak.loreDepth': 'auto' });
  let secrets = JSON.stringify({ opdsPass: 'p1', loreToken: 't', geminiKey: 'g' });
  const window = { VarakNative: { getSecrets: () => secrets, setSecrets: s => { secrets = s; return true; } } };
  const loadJ = (k, d) => ({ ...d, ...JSON.parse(localStorage.getItem(k) || '{}') });
  await new Function('loadJ', 'localStorage', 'sessionStorage', 'window', block + '\nreturn _secretsReady;')(loadJ, localStorage, mem({}), window);
  const all = secrets + localStorage.getItem('varak.conn');
  assert.doesNotMatch(all, /lore/i);
  assert.equal(localStorage.getItem('varak.loreDepth'), null);
  assert.deepEqual(JSON.parse(secrets), { opdsPass: 'p1', syncPass: '', pdfPass: '', geminiKey: 'g', askCode: '' });
  assert.equal(JSON.parse(localStorage.getItem('varak.conn')).opds, 'https://o');
});

test('Android güvenli depo başarısızsa parolalar localStorage yerine sessionStorage tutulur', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const block = src.slice(src.indexOf("const conn = loadJ('varak.conn'"), src.indexOf('let deviceId'));
  const mem = init => {
    const m = new Map(Object.entries(init));
    return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
  };
  const localStorage = mem({ 'varak.conn': JSON.stringify({ opds: 'https://o', opdsPass: 'secret1', geminiKey: 'gk1' }) });
  const sessionStorage = mem({});
  const window = { VarakNative: { getSecrets: () => '{}', setSecrets: () => false } };
  const loadJ = (k, d) => ({ ...d, ...JSON.parse(localStorage.getItem(k) || '{}') });
  await new Function('loadJ', 'localStorage', 'sessionStorage', 'window', block + '\nreturn _secretsReady;')(loadJ, localStorage, sessionStorage, window);
  assert.doesNotMatch(localStorage.getItem('varak.conn'), /secret1|gk1/);
  assert.equal(sessionStorage.getItem('varak.opdsPass'), 'secret1');
  assert.equal(sessionStorage.getItem('varak.geminiKey'), 'gk1');
});

test('güvenlik sertleştirmeleri: allowBackup false, file_paths daraltılmış, CSP mevcut', () => {
  const manifest = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  assert.match(manifest, /android:allowBackup="false"/);
  const fp = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'res', 'xml', 'file_paths.xml'), 'utf8');
  assert.doesNotMatch(fp, /external-path/);
  assert.match(fp, /path="updates\/"/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  assert.match(html, /object-src 'none'/);
});
