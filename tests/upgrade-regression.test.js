const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { EINK_THEME_ENABLED } = require('../settings-core');
const { icons } = require('../lucide-icons');
const { readingStreak } = require('../pace-core');
const { bulkStatusPlan } = require('../shelf-core');
const { chapterProgress } = require('../toc-core');

const read = file => readFileSync(join(__dirname, '..', file), 'utf8');
const html = read('index.html');
const app = read('app.js');
const css = read('style.css').replace(/\/\*[\s\S]*?\*\//g, '');

test('uygulama konsola log, debug veya error yazmaz', () => {
  assert.doesNotMatch(app, /\bconsole\s*(?:\.\s*(?:log|debug|error)\b|\[\s*['"](?:log|debug|error)['"]\s*\])/);
});

test('ana arayüz ham emoji kullanmaz', () => {
  // Varak'a Sor bölümü korunur. ✓ ve ✦ işaretleri emoji desenine girmez.
  const mainHtml = html.replace(/<section id="mAsk"[\s\S]*?<\/section>/, '');
  const emoji = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3↕↩]/u;
  assert.doesNotMatch(mainHtml, emoji, 'index.html');
  assert.doesNotMatch(app, emoji, 'app.js');
});

test('hareket tokenları ve canlı CSS kuralları yükseltme sınırlarını korur', () => {
  for (const name of ['--dur-3', '--dur-count']) {
    const values = [...css.matchAll(new RegExp(name + '\\s*:\\s*([^;{}]+)', 'g'))];
    assert.ok(values.length, name + ' eksik');
    for (const [, value] of values) {
      const duration = /^(\d+(?:\.\d+)?|\.\d+)(ms|s)$/.exec(value.trim());
      assert.ok(duration, name + ' süre birimi eksik');
      assert.ok(Number(duration[1]) * (duration[2] === 's' ? 1000 : 1) <= 280, name + ' 280 ms sınırını aşıyor');
    }
  }

  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = selector.trim().split(',');
    if (selectors.every(part => /#mAsk\b(?!-)/.test(part))) continue;
    assert.doesNotMatch(selector, /\.baBlur\b/, selector);
    assert.doesNotMatch(body, /(?:^|;)\s*transition(?:-property)?\s*:[^;}]*\b(?:all|box-shadow|grid-template-rows|backdrop-filter)\b/, selector);
    assert.doesNotMatch(body, /(?:^|;)\s*(?:-webkit-)?filter\s*:[^;}]*\bblur\s*\(/, selector);
    for (const [, value] of body.matchAll(/(?:^|;)\s*(?:-webkit-)?backdrop-filter\s*:\s*([^;]+)/g)) {
      assert.ok(selectors.every(part => /\[data-theme=["']?eink["']?\]/.test(part)), selector);
      assert.match(value.trim(), /^none(?:\s*!important)?$/, selector);
    }
  }
});

test('durum alanlarının her DOM kimliği tekil ve JavaScript’e bağlıdır', () => {
  const ids = [
    'readerErr', 'readerErrText', 'readerErrRetry', 'readerErrClose',
    'homeLoad', 'homeErr', 'homeErrRetry', 'libLoad', 'libErr', 'libErrRetry',
    'homeStreak', 'statsStreak', 'shelfSelectBar', 'shelfSelectCount',
    'shelfBulkTodo', 'shelfBulkReading', 'shelfBulkDone', 'shelfSelectCancel',
    'ttsRetryBtn', 'statsEmptyGuide', 'timeEmptyGuide',
  ];
  for (const id of ids) {
    assert.equal([...html.matchAll(new RegExp('\\bid="' + id + '"', 'g'))].length, 1, id);
    const source = id === 'ttsRetryBtn' ? read('tts.js') : app;
    assert.match(source, new RegExp("['\"]#?" + id + "['\"]"), id);
  }
});

test('okuma serisi, toplu durum ve bölüm ilerlemesi uygulamaya bağlıdır', () => {
  for (const feature of [readingStreak, bulkStatusPlan, chapterProgress]) {
    assert.equal(typeof feature, 'function');
  }
  assert.match(app, /\bVarakPace\.readingStreak\(/);
  assert.match(app, /\bVarakShelfCore\.bulkStatusPlan\(/);
  assert.match(app, /\bVarakTocCore\.chapterProgress\(/);

  const toolbar = html.match(/<div id="shelfSelectBar"[\s\S]*?<\/div>\s*<\/div>/)?.[0] ?? '';
  assert.deepEqual(
    [...toolbar.matchAll(/<button\b[^>]*\bid="([^"]+)"/g)].map(([, id]) => id),
    ['shelfBulkTodo', 'shelfBulkReading', 'shelfBulkDone', 'shelfSelectCancel'],
  );
  assert.deepEqual(bulkStatusPlan([{ id: 'book' }], ['book'], 'delete').changes, []);
});

test('E-Ink, tam Lucide kataloğu, Android imzası ve R8 kararları korunur', () => {
  assert.equal(EINK_THEME_ENABLED, false);
  assert.equal(Object.keys(icons).length, 2529);
  const workflow = read('.github/workflows/android.yml');
  assert.match(workflow, /\bsecrets\.ANDROID_KEYSTORE_B64\b/);
  assert.match(workflow, /\bsecrets\.ANDROID_KEYSTORE_PASSWORD\b/);
  assert.match(workflow, /^\s*KS_SHA256:\s+[0-9a-f]{64}\s*$/m);
  assert.match(workflow, /GOT=\$\(\s*sha256sum "\$CERT"[^\n]*\n\s*if \[ "\$GOT" != "\$KS_SHA256" \]/);

  const gradle = read('android/app/build.gradle');
  const release = gradle.match(/\bbuildTypes\s*\{[\s\S]*?\brelease\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(release, /^\s*minifyEnabled\s+true\s*$/m);
  assert.match(release, /^\s*shrinkResources\s+true\s*$/m);
});
