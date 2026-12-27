const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const VarakSettings = require('../settings-core.js');

const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const cssRaw = read('style.css');
const css = cssRaw.replace(/\/\*[\s\S]*?\*\//g, '');
const html = read('index.html');
const app = read('app.js');

function hexToRgb(hex) {
  let h = hex.trim().replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  assert.match(h, /^[0-9a-f]{6}$/i, `Geçersiz renk kodu: ${hex}`);
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function relativeLuminance([r, g, b]) {
  const [R, G, B] = [r, g, b].map(v => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

function contrastRatio(c1, c2) {
  const l1 = relativeLuminance(hexToRgb(c1));
  const l2 = relativeLuminance(hexToRgb(c2));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function parseCssVars(block) {
  const vars = {};
  for (const [, k, v] of block.matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;]+)/g)) {
    vars[k] = v.trim();
  }
  return vars;
}

test('aktif temaların tümünde --fg ve --mute, --bg ve --card üzerinde WCAG AA (>= 4.5:1) kontrast sağlar', () => {
  assert.equal(VarakSettings.EINK_THEME_ENABLED, false, 'E-Ink teması pasif kalmalı');
  assert.match(
    css,
    /body\[data-theme=eink\]\{--bg:#e8e7e2;--chrome:#dfded8;--fg:#1a1a18;--mute:#5b5a55;--line:#cfcec7;--card:#f0efe9;--soft:#dad9d2;--accent:#2c2c2a;--accentSoft:#dcdbd4\}/,
    'Pasif E-Ink tema renklerine dokunulmamalı'
  );

  const rootMatch = css.match(/:root\{([^}]+)\}/);
  assert.ok(rootMatch, ':root tanımı bulunmalı');
  const rootVars = parseCssVars(rootMatch[1]);
  const activeThemes = ['cream', 'white', 'sepia', 'sage', 'sky', 'dark', 'navy', 'forest', 'black'];

  for (const theme of activeThemes) {
    let vars = { ...rootVars };
    if (theme !== 'cream') {
      const m = css.match(new RegExp(`body\\[data-theme=${theme}\\]\\{([^}]+)\\}`));
      assert.ok(m, `${theme} tema kuralı bulunmalı`);
      vars = { ...vars, ...parseCssVars(m[1]) };
    }
    for (const fgKey of ['--fg', '--mute']) {
      for (const bgKey of ['--bg', '--card']) {
        const ratio = contrastRatio(vars[fgKey], vars[bgKey]);
        assert.ok(
          ratio >= 4.5,
          `${theme}: ${fgKey} (${vars[fgKey]}) / ${bgKey} (${vars[bgKey]}) kontrastı ${ratio.toFixed(2)}:1 (< 4.5:1)`
        );
      }
    }
  }
});

test('style.css içinde belgelenmiş minyatür kapak istisnaları dışında < 11px yazı boyutu yoktur', () => {
  // Bilinçli görsel istisna: 54-112px genişliğindeki üretilmiş kapak küçük önizlemeleri;
  // gerçek kitap başlığı ve yazarı kartın yanında 12-17px standart arayüz yazısıyla gösterilir.
  const ALLOWED_MINIATURE_COVER_SELECTORS = new Set([
    '.cv.gen .gt',
    '.cv.gen .ga',
  ]);

  const violations = [];
  const lines = css.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const selector = line.includes('{') ? line.split('{')[0].trim() : '';
    const fontDecls = [
      ...[...line.matchAll(/font-size\s*:\s*([^;}]+)/g)].map(m => m[1].trim()),
      ...[...line.matchAll(/\bfont\s*:[^;{}]*?\s(\d+(?:\.\d+)?)px(?=\s|\/|;|\}|$)/g)].map(m => `${m[1]}px`),
    ];
    for (const decl of fontDecls) {
      // calc(var(--askfs,17px) - 1px) gibi ifadelerdeki 1px farkı değil, gerçek boyutu denetle
      const cleaned = decl.replace(/var\([^)]*\)/g, '').replace(/calc\([^)]*\)/g, '');
      for (const [, numStr] of cleaned.matchAll(/(?:^|[\s,(])(\d+(?:\.\d+)?)px\b/g)) {
        const px = parseFloat(numStr);
        if (px < 11 && !ALLOWED_MINIATURE_COVER_SELECTORS.has(selector)) {
          violations.push(`satır ${i + 1}: ${selector || line.slice(0, 60)} -> ${decl} (${px}px)`);
        }
      }
    }
  }
  assert.deepEqual(violations, [], `11px altı yazı kuralı tespit edildi:\n${violations.join('\n')}`);
});

test('küçük etkileşimli kontrollerin >= 44x44px etkin dokunma alanı CSS kuralları tanımlıdır', () => {
  const mustHaveHitArea = [
    '#selBar .hlDot::after',
    '.noteColors .hlDot::after',
    '.calBtn::after',
    '.libDirBtn::after',
    '.orbSubBackBtn::after',
    '.libIcBtn::before',
    '.libGhostBtn::after',
    '.libAddPill::after',
    '.askSaveBtn::after',
    '.askRecapBtn::after',
    '.askModeBtn::after',
    '.orbSw::before',
    '#mAsk .askTabBtn',
    '#mAa .aaFontImportBtn',
    '#mAa .aaThemeBtn.auto-theme',
    '#jcClose{',
  ];
  for (const token of mustHaveHitArea) {
    assert.ok(css.includes(token), `Dokunma hedefi kuralı eksik: ${token}`);
  }
  assert.match(css, /#jcClose\{[^}]*width:44px;height:44px/);
  assert.match(css, /#selBar \.hlDot\{[^}]*width:40px!important;height:44px!important/);
  const toolbar = html.match(/<div id="selBar" role="toolbar" aria-label="Seçim araçları" hidden>[\s\S]*?(?=<section id="mAsk")/)?.[0];
  assert.ok(toolbar);
  for (const [button] of toolbar.matchAll(/<button\b[^>]*>/g)) assert.match(button, /type="button"/);
  assert.match(css, /#mAa \.aaFontImportBtn\{[^}]*min-height:44px/);
  assert.match(css, /#mAa \.aaThemeBtn\.auto-theme\{[^}]*min-height:44px/);
});

test('index.html tüm modal/dialog öğelerinde role="dialog", aria-modal="true" ve geçerli aria-labelledby taşır', () => {
  const allIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
  const modalTags = [...html.matchAll(/<(section|div|aside)\b([^>]*?(?:class="[^"]*\b(?:modal|updSheet|imgLight)\b[^"]*"|\bid="drawer")[^>]*)>/g)];
  assert.ok(modalTags.length >= 18, `Beklenenden az dialog bulundu (${modalTags.length})`);

  for (const [, , attrs] of modalTags) {
    const id = /\bid="([^"]+)"/.exec(attrs)?.[1] || /\bclass="([^"]+)"/.exec(attrs)?.[1] || 'unknown';
    assert.match(attrs, /\brole="dialog"/, `${id}: role="dialog" eksik`);
    assert.match(attrs, /\baria-modal="true"/, `${id}: aria-modal="true" eksik`);
    const labelledBy = /\baria-labelledby="([^"]+)"/.exec(attrs)?.[1];
    const hasAriaLabel = /\baria-label="[^"]+"/.test(attrs);
    if (id === 'mImg') {
      assert.ok(hasAriaLabel || labelledBy, 'mImg erişilebilir ada sahip olmalı');
    } else {
      assert.ok(labelledBy, `${id}: aria-labelledby eksik`);
      assert.ok(allIds.has(labelledBy), `${id}: aria-labelledby="${labelledBy}" hedef öğesi index.html içinde yok`);
    }
  }
});

test('index.html içinde erişilebilir adı olmayan boş düğme yoktur', () => {
  const emptyButtons = [];
  for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
    const attrs = m[1];
    const visibleText = m[2].replace(/<[^>]+>/g, '').trim();
    const hasAria = /\baria-label="[^"]+"/.test(attrs) || /\baria-labelledby="[^"]+"/.test(attrs);
    if (!visibleText && !hasAria) emptyButtons.push(m[0]);
  }
  assert.deepEqual(emptyButtons, [], `Erişilebilir adı eksik düğmeler:\n${emptyButtons.join('\n')}`);
});

test('dinamik toast/durum bölgeleri aria-live="polite" ve switch kontrolleri role="switch" + aria-checked taşır', () => {
  for (const id of ['toast', 'undoBar', 'sOpdsMsg', 'sSyncMsg', 'sPdfMsg', 'sMsg', 'qMsg', 'metaMsg', 'pdfMsg', 'pdfQuota', 'syncBanner', 'brightHud', 'readerLoad', 'storageNote', 'updMsg']) {
    const m = html.match(new RegExp(`<[^>]*\\bid="${id}"[^>]*>`));
    assert.ok(m, `#${id} öğesi bulunmalı`);
    assert.match(m[0], /\baria-live="polite"/, `#${id} aria-live="polite" taşımalı`);
  }

  for (const id of ['perBook']) {
    const m = html.match(new RegExp(`<input[^>]*\\bid="${id}"[^>]*>`));
    assert.ok(m, `#${id} switch öğesi bulunmalı`);
    assert.match(m[0], /\brole="switch"/, `#${id} role="switch" taşımalı`);
    assert.match(m[0], /\baria-checked="(?:true|false)"/, `#${id} aria-checked taşımalı`);
  }
  for (const id of ['sAskWarn', 'sAskShow', 'sAskShowUsage']) {
    assert.ok(app.includes(`'${id}'`), `#${id} switch senkronizasyonu app.js içinde olmalı`);
  }

  // Dinamik switch'ler ve odak/durum semantiği app.js içinde
  assert.match(app, /i\.setAttribute\('role',\s*'switch'\)/);
  assert.match(app, /i\.setAttribute\('aria-checked',\s*String\(i\.checked\)\)/);
  assert.match(app, /id="orbSyncAutoRow"\s+role="switch"\s+aria-checked="/);
  assert.match(app, /setAttribute\('aria-current',\s*'page'\)/);
  assert.match(app, /modalLastFocus/);
  assert.match(app, /restoreDialogFocus/);
  assert.match(app, /focusDialog/);
});
test('Paket A durum yuvaları varsayılan hidden, erişilebilir ad ve 44px eylemlerle hazırdır', () => {
  const tag = id => html.match(new RegExp(`<[^>]*\\bid="${id}"[^>]*>`))?.[0] || '';

  for (const [id, role] of [['readerErr', 'alert'], ['homeLoad', 'status'], ['homeErr', 'alert'], ['libLoad', 'status'], ['libErr', 'alert']]) {
    assert.match(tag(id), /\bhidden\b/, `#${id} varsayılan hidden olmalı`);
    assert.match(tag(id), new RegExp(`\\brole="${role}"`), `#${id} role="${role}" taşımalı`);
  }
  assert.match(html, /id="readerErrText"/);
  assert.match(html, /id="readerErrRetry"[^>]*>Tekrar dene</);
  assert.match(html, /id="readerErrClose"[^>]*>Kapat</);
  assert.match(html, /id="homeErrRetry"[^>]*>Tekrar dene</);
  assert.match(html, /id="libErrRetry"[^>]*>Tekrar dene</);

  assert.match(tag('shelfSelectBar'), /\bhidden\b/);
  assert.match(tag('shelfSelectBar'), /role="toolbar"/);
  for (const id of ['shelfSelectCount', 'shelfBulkTodo', 'shelfBulkReading', 'shelfBulkDone', 'shelfSelectCancel']) assert.ok(tag(id), `#${id} bulunmalı`);
  assert.match(html, /id="shelfBulkTodo"[^>]*>Okunacak</);
  assert.match(html, /id="shelfBulkReading"[^>]*>Okunuyor</);
  assert.match(html, /id="shelfBulkDone"[^>]*>Bitirildi</);
  assert.match(html, /id="shelfSelectCancel"[^>]*>Vazgeç</);
  assert.doesNotMatch(html, /id="shelfBulkDelete"|id="shelfSelectDelete"/, 'toplu silme düğmesi eklenmemeli');

  for (const id of ['homeStreak', 'statsStreak']) assert.ok(tag(id), `#${id} bulunmalı`);
  assert.match(html, /id="statsEmptyGuide"[^>]*hidden/);
  assert.match(html, /id="timeEmptyGuide"[^>]*hidden/);
  assert.match(html, /id="ttsRetryBtn"[^>]*>Tekrar dene</);

  assert.match(css, /\.stateActs button\{[^}]*min-height:44px;min-width:44px/);
  assert.match(css, /\.shelfSelectActs button\{[^}]*min-height:44px;min-width:44px/);
  assert.match(css, /#ttsBar button\{[^}]*min-width:44px;min-height:44px/);
});

test('index.html içinde ham UI emojisi kalmaz; korunan Sor işaretleri yerinde durur', () => {
  assert.doesNotMatch(html, /🌐|🔖|↩/);
  assert.match(html, /id="btnAskSel"[^>]*>✦ Sor</);
  const askSheet = html.slice(html.indexOf('<section id="mAsk"'), html.indexOf('<div id="dropZone"'));
  assert.match(askSheet, /✦/);
});
