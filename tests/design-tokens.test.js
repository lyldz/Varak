'use strict';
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

function parseCssVars(block) {
  const vars = {};
  for (const [, k, v] of block.matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;]+)/g)) {
    vars[k] = v.trim();
  }
  return vars;
}

test('zorunlu anlamsal tokenlar :root ve aktif 9 temada eksiksiz tanımlıdır', () => {
  assert.equal(VarakSettings.EINK_THEME_ENABLED, false, 'E-Ink teması pasif kalmalı');

  const rootMatch = css.match(/:root\{([^}]+)\}/);
  assert.ok(rootMatch, ':root bloğu bulunmalı');
  const derivedMatch = css.match(/:root,body\{([^}]+)\}/);
  assert.ok(derivedMatch, ':root,body türetilmiş token bloğu bulunmalı (body üzerinde çözülmesi için)');
  const rootVars = { ...parseCssVars(rootMatch[1]), ...parseCssVars(derivedMatch[1]) };

  const requiredRootTokens = [
    // Yüzey, arka plan, krom, kart, yükseltilmiş, input, toast, overlay, gölge
    '--bg', '--chrome', '--card', '--soft',
    '--surface-elevated', '--surface-input', '--surface-toast',
    '--overlay-scrim', '--overlay-dim', '--overlay-drop',
    '--shadow-1', '--shadow-2', '--shadow-3', '--shadow-4', '--shadow-5', '--shadow-8',
    '--shadow-sm', '--shadow-md', '--shadow-lg', '--shadow-sheet',
    // Çizgi, kenarlık, odak halkası
    '--line', '--border-subtle', '--focus-ring', '--focus-ring-soft',
    // Metin ve ters/vurgu üzeri ön planlar
    '--fg', '--mute', '--on-inverse', '--on-accent', '--on-accent-fill', '--on-lib-accent',
    // Vurgu ve anlamsal durum renkleri (ok, warn, err, seçim/vurgu)
    '--accent', '--accentSoft',
    '--ok', '--ok-dot', '--ok-text', '--ok-done', '--ok-bright', '--ok-deep',
    '--warn', '--warn-text', '--warn-gold',
    '--err', '--err-dot', '--err-text', '--err-solid', '--err-solid-hover', '--err-border', '--err-rose', '--err-hover',
    '--sel-hover', '--sel-sep', '--sel-dot-ring',
    '--hl-yellow', '--hl-green', '--hl-blue', '--hl-pink',
    // Bölüm kimliği ve raf/menü yardımcı token'ları
    '--nav-home', '--nav-lib', '--nav-orbit', '--nav-stats',
  ];

  const missingRoot = requiredRootTokens.filter(t => !(t in rootVars));
  assert.deepEqual(missingRoot, [], `:root içinde eksik anlamsal tokenlar: ${missingRoot.join(', ')}`);

  const darkSharedMatch = css.match(/body:is\(\[data-theme=dark\],\[data-theme=black\],\[data-theme=navy\],\[data-theme=forest\]\)\{([^}]+)\}/);
  assert.ok(darkSharedMatch, 'Koyu temalar ortak anlamsal token bloğu bulunmalı');
  const darkSharedVars = parseCssVars(darkSharedMatch[1]);

  const requiredDarkOverrides = [
    '--on-accent-fill', '--on-lib-accent',
    '--ok-text', '--warn-text',
    '--err', '--err-text', '--err-border',
    '--nav-home', '--nav-lib', '--nav-orbit', '--nav-stats',
  ];
  const missingDark = requiredDarkOverrides.filter(t => !(t in darkSharedVars));
  assert.deepEqual(missingDark, [], `Koyu tema ortak bloğunda eksik tokenlar: ${missingDark.join(', ')}`);

  const activeThemes = ['cream', 'white', 'sepia', 'sage', 'sky', 'dark', 'navy', 'forest', 'black'];
  const darkSet = new Set(['dark', 'navy', 'forest', 'black']);
  for (const theme of activeThemes) {
    let vars = { ...rootVars };
    if (darkSet.has(theme)) vars = { ...vars, ...darkSharedVars };
    if (theme !== 'cream') {
      const m = css.match(new RegExp(`body\\[data-theme=${theme}\\]\\{([^}]+)\\}`));
      assert.ok(m, `${theme} tema bloğu bulunmalı`);
      vars = { ...vars, ...parseCssVars(m[1]) };
    }
    for (const core of ['--bg', '--chrome', '--card', '--soft', '--fg', '--mute', '--line', '--accent', '--accentSoft']) {
      assert.ok(vars[core], `${theme} temasında ${core} tanımlı olmalı`);
    }
  }
});

test('style.css içinde tema/token blokları ve belgelenen istisnalar dışında sabit hex yoktur', () => {
  // Top-level CSS kurallarını ayır; tema/token tanımları ile belgelenmiş korunan istisnaları (pasif eink, #mAsk/.footAsk/.askQ) ayıkla.
  const blocks = [];
  let depth = 0;
  let start = 0;
  let inStr = null;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (inStr) {
      if (ch === '\\') { i++; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") { inStr = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        blocks.push(css.slice(start, i + 1).trim());
        start = i + 1;
      }
    }
  }

  const isAllowedBlock = (header) => {
    // 1. Kök ve tema token blokları
    if (header === ':root' || header === ':root,body') return true;
    if (/^body\[data-theme=(?:cream|white|sepia|sage|sky|dark|navy|forest|black|eink)\]$/.test(header)) return true;
    if (header === 'body:is([data-theme=dark],[data-theme=black],[data-theme=navy],[data-theme=forest])') return true;
    // 2. Pasif E-Ink istisnası (dokunulmaz)
    if (header.includes('data-theme=eink') || header.includes('data-theme="eink"')) return true;
    // 3. Sahip kararıyla dokunulmayan "Varak'a Sor" (#mAsk / .footAsk / .askQ) istisnası (#mAskSet hariç)
    if (/(?:^|[\s,])#mAsk(?![A-Za-z0-9_-])/.test(header) || header.includes('.footAsk') || header === '.askQ') return true;
    return false;
  };

  const violations = [];
  for (const block of blocks) {
    const braceIdx = block.indexOf('{');
    if (braceIdx === -1) continue;
    const header = block.slice(0, braceIdx).trim().replace(/\s+/g, ' ');
    if (isAllowedBlock(header)) continue;
    const body = block.slice(braceIdx + 1, -1);
    // url(...) veri görsellerini (ör. SVG data URI) ayıkla
    const bodyNoUrls = body.replace(/url\((['"]?)[\s\S]*?\1\)/g, 'url()');
    const hexes = [...bodyNoUrls.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map(m => m[0]);
    if (hexes.length) {
      violations.push(`${header} -> ${hexes.join(', ')}`);
    }
  }

  assert.deepEqual(
    violations,
    [],
    `style.css içinde token dışı sabit hex bulundu:\n${violations.join('\n')}`
  );
});

test('seçim menüsü ve hız paneli temanın kart yüzeyini kullanır', () => {
  for (const selector of ['#selBar', '#ttsSpeedPanel']) {
    assert.match(css, new RegExp(selector + '\\{[^}]*background:var\\(--card\\);[^}]*border:1px solid var\\(--line\\);box-shadow:var\\(--shadow-md\\)'));
  }
  assert.match(css, /:root,body\{[^}]*--sel-hover:color-mix\(in srgb,var\(--fg\)/);
  assert.doesNotMatch(css, /#selBar button(?:\{|:hover)/);
});

test('index.html içinde <svg> dışı inline sabit hex yoktur ve vurgu noktaları token sınıflarını kullanır', () => {
  // <svg>...</svg> bloklarını çıkar (belgelenen SVG illüstrasyon istisnası)
  const htmlNoSvg = html.replace(/<svg\b[\s\S]*?<\/svg>/gi, '<svg></svg>');

  // Inline style="..." içinde sabit hex yasak
  const inlineStyleViolations = [];
  for (const m of htmlNoSvg.matchAll(/<([a-zA-Z0-9-]+)\b([^>]*?\bstyle="([^"]*)"[^>]*)>/g)) {
    const hexes = [...m[3].matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map(x => x[0]);
    if (hexes.length) {
      inlineStyleViolations.push(`<${m[1]} style="${m[3]}"> -> ${hexes.join(', ')}`);
    }
  }
  assert.deepEqual(
    inlineStyleViolations,
    [],
    `index.html içinde <svg> dışı inline style sabit hex bulundu:\n${inlineStyleViolations.join('\n')}`
  );

  // <style> bloğu veya style/color/bgcolor niteliği dışında kalan tüm hex kullanımları yalnızca
  // belgelenmiş <meta name="theme-color"> ve kullanıcı vurgu veri özniteliği data-c olabilir.
  const otherHexViolations = [];
  for (const m of htmlNoSvg.matchAll(/<([a-zA-Z0-9-]+)\b([^>]*)>/g)) {
    const tag = m[1].toLowerCase();
    const attrs = m[2];
    if (tag === 'meta' && /\bname="theme-color"/.test(attrs)) continue;
    const attrsWithoutDataC = attrs.replace(/\bdata-c="#[0-9a-fA-F]{6}"/g, '');
    const hexes = [...attrsWithoutDataC.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map(x => x[0]);
    if (hexes.length) {
      otherHexViolations.push(`<${tag} ${attrs.slice(0, 80)}> -> ${hexes.join(', ')}`);
    }
  }
  assert.deepEqual(
    otherHexViolations,
    [],
    `index.html içinde belgelenmemiş sabit hex niteliği bulundu:\n${otherHexViolations.join('\n')}`
  );

  // Vurgu düğmelerinin token sınıflarını ve veri özniteliklerini koruduğunu doğrula
  for (const [cls, hex] of [
    ['hl-yellow', '#e0b84a'],
    ['hl-green', '#6bb577'],
    ['hl-blue', '#639cd9'],
    ['hl-pink', '#d9789b'],
  ]) {
    const re = new RegExp(`class="[^"]*\\bhlDot\\b[^"]*\\b${cls}\\b[^"]*"[^>]*data-c="${hex}"`, 'g');
    const matches = [...html.matchAll(re)];
    assert.equal(matches.length, 2, `${cls} (${hex}) hem #noteColors hem #selBar içinde yer almalı`);
  }
});

test('docs/DESIGN.md mevcuttur ve 9 aktif tema, pasif E-Ink, istisnalar ile katkı kurallarını içerir', () => {
  const docPath = path.join(ROOT, 'docs', 'DESIGN.md');
  assert.ok(fs.existsSync(docPath), 'docs/DESIGN.md dosyası bulunmalı');
  const doc = fs.readFileSync(docPath, 'utf8');

  for (const theme of ['cream', 'white', 'sepia', 'sage', 'sky', 'dark', 'navy', 'forest', 'black', 'auto', 'eink']) {
    assert.match(doc, new RegExp(`\`${theme}\``), `docs/DESIGN.md içinde \`${theme}\` teması belgelenmeli`);
  }
  assert.match(doc, /EINK_THEME_ENABLED\s*=\s*false/, 'Pasif E-Ink bayrağı belgelenmeli');
  assert.match(doc, /cover-palette\.js/, 'Kapak paletleri istisnası belgelenmeli');
  assert.match(doc, /#e0b84a/, 'Kullanıcı vurgu renkleri istisnası belgelenmeli');
  assert.match(doc, /paper-ink-core\.js/, 'Kâğıt/mürekkep dokuları istisnası belgelenmeli');
  assert.match(doc, /SVG/i, 'SVG görsel istisnası belgelenmeli');
  assert.match(doc, /4\.5:1/, 'WCAG AA 4.5:1 kontrast kuralı belgelenmeli');
  assert.match(doc, /11px/, '11px yazı tabanı kuralı belgelenmeli');
  assert.match(doc, /44×44px|44x44px/, '44×44px dokunma alanı kuralı belgelenmeli');
  assert.match(doc, /www\//, 'www/ senkron kuralı belgelenmeli');
  assert.match(doc, /sw\.js/, 'sw.js önbellek revizyon kuralı belgelenmeli');
});
test('anti-slop: renkli nav/marka gradyanları ve mor tonlar kaldırıldı, tek vurgu yüzeyi kullanılır', () => {
  assert.doesNotMatch(css, /--tile-violet-tint|--tile-blue-tint|--brand-orbit-2|--brand-sync-1|--brand-pdf-1|--brand-backup-1|--brand-ask-1/);
  assert.doesNotMatch(css, /#6e4b9e|#b998eb/i);
  assert.doesNotMatch(css, /\.orbIc(?:Orbit|Sync|Pdf|Backup|Ask|Tts)\{/);
  assert.match(css, /\.orbHubIc\{[^}]*background:var\(--accent\);color:var\(--on-accent\)/);
  for (const name of ['--nav-home', '--nav-lib', '--nav-orbit', '--nav-stats']) {
    assert.match(css, new RegExp(name + ':var\\(--accent\\)'));
  }
  assert.match(css, /\.icTile\.blue\{background:var\(--accentSoft\);color:var\(--accent\)\}/);
  assert.match(css, /\.icTile\.violet\{background:var\(--soft\);color:var\(--mute\)\}/);
});

test('sayaç, süre ve yüzde alanları tabular-nums taşır', () => {
  for (const sel of ['#foot', '#footStat', '#footPct', '#footPage', '#homeMeta', '#libCount', '#homeStreak', '#statsStreak', '#shelfSelectCount']) {
    assert.match(css, new RegExp(sel + '[^{}]*\\{[^}]*font-variant-numeric:tabular-nums'), sel);
  }
});
