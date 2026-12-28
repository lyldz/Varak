const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const VarakSettings = require('../settings-core.js');

const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('index.html');
const css = read('style.css').replace(/\/\*[\s\S]*?\*\//g, '');
const app = read('app.js');

function hexToRgb(hex) {
  let h = hex.trim().replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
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
  for (const [, k, v] of block.matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;]+)/g)) vars[k] = v.trim();
  return vars;
}

test('tek elle alt başparmak erişim çubuğu (#readerDock) 5 temel eylemi net Türkçe aria-label ve ARIA semantiğiyle sunar', () => {
  const dockMatch = html.match(/<nav\b[^>]*\bid="readerDock"[^>]*>([\s\S]*?)<\/nav>/);
  assert.ok(dockMatch, '#readerDock gezinme çubuğu index.html içinde bulunmalı');
  assert.match(dockMatch[0], /\baria-label="Okuyucu hızlı erişim"/);
  assert.match(dockMatch[0], /\baria-hidden="true"/);

  const buttons = [...dockMatch[1].matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)];
  assert.equal(buttons.length, 5, '#readerDock içinde tam 5 sakin başparmak eylemi olmalı');

  const expected = [
    { id: 'dockBack', label: 'Kitaplığa dön', extra: null },
    { id: 'dockToc', label: 'İçindekiler ve yer imleri', extra: /aria-controls="mQuickNav"[^>]*aria-expanded="false"/ },
    { id: 'dockMark', label: 'Yer işareti ekle', extra: /aria-pressed="false"/ },
    { id: 'dockAa', label: 'Okuma ayarları', extra: /aria-controls="mAa"[^>]*aria-expanded="false"/ },
    { id: 'dockMore', label: 'Kitap menüsü ve okuma süresi', extra: /aria-controls="mMore"[^>]*aria-expanded="false"/ },
  ];

  expected.forEach((spec, idx) => {
    const attrs = buttons[idx][1];
    assert.match(attrs, new RegExp(`\\bid="${spec.id}"`), `sıra ${idx}: #${spec.id} bulunmalı`);
    assert.match(attrs, new RegExp(`\\baria-label="${spec.label}"`), `#${spec.id} Türkçe aria-label taşımalı`);
    if (spec.extra) assert.match(attrs, spec.extra, `#${spec.id} ARIA durum öznitelikleri eksik`);
  });

  // Okuyucu üst çubuğunda yalnız geri düğmesi ve başlık/yazar kalır; alt çubuktaki Aa, Yer imi ve Menü üstte yinelenmez
  const barHtml = html.slice(html.indexOf('<header id="bar">'), html.indexOf('</header>') + 9);
  for (const id of ['btnBackHome', 'barMid', 'barTitle', 'barAuthor']) {
    assert.ok(barHtml.includes(`id="${id}"`), `üst çubukta #${id} korunmalı`);
  }
  for (const id of ['btnAa', 'btnMark', 'btnMore']) {
    assert.ok(!barHtml.includes(`id="${id}"`), `alt çubuğa taşınan #${id} üst çubukta yinelenmemeli`);
  }
});

test('alt erişim kontrolleri >= 44x44px etkin dokunma alanı, :focus-visible ve okuma alanını örtmeyen gizleme kuralları taşır', () => {
  assert.match(css, /#readerDock button\{[^}]*min-width:44px;min-height:46px/);
  assert.match(css, /#readerDock button:focus-visible\{[^}]*outline:2px solid var\(--accent\)/);
  assert.match(css, /#readerDock small\{[^}]*font-size:11px/);
  assert.match(css, /#footTitle\{[^}]*height:44px;min-width:44px/);
  assert.match(css, /#footStat\{[^}]*min-width:44px/);
  assert.match(css, /button\.item\{[^}]*min-height:44px/);
  assert.match(css, /button\.item:focus-visible\{[^}]*outline:2px solid var\(--accent\)/);

  // Normal okumada (chromeOff), odak modunda ve kaydırma önizlemesinde gizlenir; okuma alanı daraltılmaz
  assert.ok(css.includes('body:not(.hasBook) #readerDock,body.focus #readerDock,body.chromeOff #readerDock{opacity:0;transform:translateY(18px);pointer-events:none;visibility:hidden;'));
  assert.ok(css.includes('body.scrubbing #readerDock{opacity:0;pointer-events:none}'));
  assert.ok(css.includes('body.hasBook:not(.chromeOff):not(.focus) #jumpCard{bottom:calc(max(var(--sab),var(--native-safe-bottom,0px)) + 126px)}'));
  assert.ok(css.includes('body.hasBook:not(.chromeOff):not(.focus) #undoBar{bottom:calc(max(var(--sab),var(--native-safe-bottom,0px)) + 128px)}') || css.includes(',body.hasBook:not(.chromeOff):not(.focus) #undoBar{bottom:calc(max(var(--sab),var(--native-safe-bottom,0px)) + 128px)}'));
  assert.ok(css.includes('body.hasBook:not(.noBot):not(.focus) #reader{padding-bottom:calc(max(var(--sab),var(--native-safe-bottom,0px)) - var(--sab) + 48px + max(8px,var(--pb)))}'));
});

test('v105.02 alt panel, Varak\'a Sor tutamacı ve pasif E-Ink korunur; #readerDock aktif temalarda WCAG AA sağlar', () => {
  assert.equal(VarakSettings.EINK_THEME_ENABLED, false, 'E-Ink pasif kalmalı');

  const footHtml = html.slice(html.indexOf('<footer id="foot">'), html.indexOf('</footer>') + 9);
  assert.ok(footHtml.includes('id="footTitle"') && footHtml.includes('id="footStat"') && footHtml.includes('id="footSep"') && footHtml.includes('id="footPct"'));
  assert.ok(footHtml.includes('id="footAsk"') && footHtml.includes('class="footAsk"') && footHtml.includes('aria-label="Varak\'a Sor"'));
  assert.ok(footHtml.indexOf('id="footPct"') < footHtml.indexOf('id="footAsk"'));

  const rootVars = parseCssVars(css.match(/:root\{([^}]+)\}/)[1]);
  const activeThemes = ['cream', 'white', 'sepia', 'sage', 'sky', 'dark', 'navy', 'forest', 'black'];
  for (const theme of activeThemes) {
    let vars = { ...rootVars };
    if (theme !== 'cream') {
      const m = css.match(new RegExp(`body\\[data-theme=${theme}\\]\\{([^}]+)\\}`));
      vars = { ...vars, ...parseCssVars(m[1]) };
    }
    assert.ok(contrastRatio(vars['--fg'], vars['--card']) >= 4.5, `${theme}: --fg/--card >= 4.5`);
    assert.ok(contrastRatio(vars['--mute'], vars['--card']) >= 4.5, `${theme}: --mute/--card >= 4.5`);
    assert.ok(contrastRatio(vars['--accent'], vars['--card']) >= 4.5, `${theme}: --accent/--card >= 4.5`);
    assert.ok(contrastRatio(vars['--fg'], vars['--accentSoft']) >= 4.5, `${theme}: --fg/--accentSoft >= 4.5`);
  }
});

test('app.js alt başparmak eylem bağlamalarını, krom/focus senkronizasyonunu ve klavye bölüm düğmelerini yönetir', () => {
  for (const needle of [
    'function syncReaderChrome()',
    "dock.setAttribute('aria-hidden', String(!visible))",
    'dock.inert = !visible',
    "if ($('#dockBack')) $('#dockBack').onclick",
    "if ($('#dockToc')) $('#dockToc').onclick",
    "if ($('#dockMark')) $('#dockMark').onclick = togglePageBookmark",
    "if ($('#dockAa')) $('#dockAa').onclick = () => openAaModal()",
    "if ($('#dockMore')) $('#dockMore').onclick = () => openMoreMenu()",
    'const syncReaderDockControls =',
    "dm.setAttribute('aria-pressed', marked ? 'true' : 'false')",
    "dm.setAttribute('aria-label', marked ? 'Yer işaretini kaldır' : 'Yer işareti ekle')",
    "if (isAct) el.setAttribute('aria-current', 'location')",
    "e.target.closest('#bar,#foot,#readerDock,.modal,#drawer,#selBar,button,input,a')",
    "document.body.classList.add('scrubbing')",
    "document.body.classList.remove('scrubbing')",
    'restoreDialogFocus(target)',
  ]) {
    assert.ok(app.includes(needle), `app.js içinde beklenen bağlama eksik: ${needle}`);
  }
});
