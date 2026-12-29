'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('index.html');
const listenCssRaw = read('listen.css');
const listenCss = listenCssRaw.replace(/\/\*[\s\S]*?\*\//g, '');
const styleCss = read('style.css').replace(/\/\*[\s\S]*?\*\//g, '');
const listenJs = read('listen.js');

function topBlocks(css) {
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
  return blocks;
}
const blocks = topBlocks(listenCss);
function block(selector) {
  const header = selector.replace(/\s+/g, ' ').trim();
  const found = blocks.find(b => b.slice(0, b.indexOf('{')).trim().replace(/\s+/g, ' ') === header);
  assert.ok(found, `CSS bloğu bulunamadı: ${selector}`);
  return found.slice(found.indexOf('{') + 1, -1);
}
function section(htmlText, id) {
  const start = htmlText.indexOf(`<section id="${id}"`);
  assert.ok(start >= 0, `#${id} bulunmalı`);
  const end = htmlText.indexOf('</section>', start);
  assert.ok(end >= 0, `#${id} kapanışı bulunmalı`);
  return htmlText.slice(start, end + '</section>'.length);
}
function footButton(htmlText, id) {
  const start = htmlText.indexOf(`<button type="button" id="${id}"`);
  assert.ok(start >= 0, `#${id} bulunmalı`);
  const end = htmlText.indexOf('</button>', start);
  assert.ok(end >= 0, `#${id} kapanışı bulunmalı`);
  return htmlText.slice(start, end + '</button>'.length);
}
function baseHtml() {
  try {
    return execFileSync('git', ['show', 'ed78fe7:index.html'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}
const sha256 = text => crypto.createHash('sha256').update(text).digest('hex');

test('index.html: kulaklık düğmesi, #mListen iskeleti, stiller ve script sırası', () => {
  assert.match(html, /<link rel="stylesheet" href="style\.css\?v=\d+">\s*<link rel="stylesheet" href="listen\.css\?v=1">/);

  const foot = html.slice(html.indexOf('<footer id="foot">'), html.indexOf('</footer>') + '</footer>'.length);
  const askBtn = footButton(html, 'footAsk');
  const listenBtn = footButton(html, 'footListen');
  const askEnd = foot.indexOf(askBtn) + askBtn.length;
  const listenStart = foot.indexOf(listenBtn);
  assert.ok(askEnd <= listenStart, '#footListen, #footAsk kapanışından hemen sonra gelmeli');
  assert.ok(listenStart + listenBtn.length <= foot.indexOf('</footer>'), '#footListen </footer> öncesinde olmalı');
  assert.match(listenBtn, /id="footListen"/);
  assert.match(listenBtn, /class="footListen"/);
  assert.match(listenBtn, /aria-label="Varak Dinle"/);
  assert.match(listenBtn, /title="Varak Dinle"/);
  assert.match(listenBtn, /aria-controls="mListen"/);
  assert.match(listenBtn, /aria-haspopup="dialog"/);
  assert.match(listenBtn, /<svg[^>]*viewBox="0 0 24 24"[^>]*width="18"[^>]*height="18"/);
  assert.match(listenBtn, /fill="none"/);
  assert.match(listenBtn, /stroke="currentColor"/);
  assert.match(listenBtn, /stroke-width="1\.9"/);
  assert.match(listenBtn, /stroke-linecap="round"/);
  assert.match(listenBtn, /stroke-linejoin="round"/);
  assert.doesNotMatch(listenBtn, /data-ic=/, 'inline SVG kullanılmalı, icons.js harnessine bağlanmamalı');
  assert.doesNotMatch(listenBtn, /headphones/, 'silinen icons.js ikonuna referans olmamalı');

  assert.match(html, /<section id="mListen" class="modal sheet" role="dialog" aria-modal="true" aria-labelledby="listenTitle" hidden>/);
  const modal = section(html, 'mListen');
  assert.match(modal, /<h2 id="listenTitle" class="srOnly">Varak Dinle<\/h2>/);
  for (const id of [
    'listenTop', 'listenPerson', 'listenPersonName', 'listenQuestionsToggle', 'listenMore', 'listenClose',
    'listenCastSheet', 'listenCastRefresh', 'listenCastList', 'listenCastRetry',
    'listenMain', 'listenWelcome', 'listenOrb', 'listenStateText', 'listenOrbHint', 'listenJumpCard', 'listenJumpText', 'listenJumpConfirm', 'listenJumpStay', 'listenGreet', 'listenCastSearchNote', 'listenQuestions',
    'listenThread', 'listenTextPane', 'listenChatTab', 'listenHistTab', 'listenHistSearch', 'listenHistList', 'listenHistEmpty',
    'listenError', 'listenErrPrimary', 'listenErrRetry', 'listenErrSecondary',
    'listenBottom', 'listenVoiceBar', 'listenVoiceHint', 'listenTextToggle',
    'listenTextBar', 'listenVoiceBack', 'listenForm', 'listenIn', 'listenSend',
    'listenMenu', 'listenClearRow', 'listenClearCancel', 'listenClearConfirm', 'listenVoiceRow', 'listenSpeedRow', 'listenAutoListenRow', 'listenAutoListenVal', 'listenHapticRow', 'listenHapticVal', 'listenHapticDiag', 'listenSttAuto', 'listenSttDevice',
    'listenVoicePicker', 'listenVoiceTitle', 'listenVoiceReset', 'listenVoiceList', 'listenSpeedPicker', 'listenSpeedMinus', 'listenSpeedVal', 'listenSpeedPlus', 'listenSpeedRange',
  ]) {
    assert.ok(modal.includes(`id="${id}"`), `#mListen içinde #${id} bulunmalı`);
  }
  assert.ok(!modal.includes('id="listenMic"'), '#listenMic alt geniş tuşu kaldırılmış olmalı');
  assert.ok(!modal.includes('id="listenMicHint"'), '#listenMicHint kaldırılmış olmalı');
  assert.match(modal, /<button type="button" id="listenOrb" class="listenOrb" data-state="idle" aria-label="Dinlemek için dokun" aria-pressed="false">/);
  assert.match(modal, /id="listenAutoListenRow"[^>]*aria-pressed="true"[^>]*><span>Otomatik dinleme<\/span>/);
  assert.match(modal, /id="listenHapticRow"[^>]*aria-pressed="true"[^>]*><span>Titreşim<\/span>/);
  assert.match(modal, /id="listenHapticRow"[\s\S]*?<\/button>\s*<p id="listenHapticDiag" class="listenHapticDiag" aria-live="polite">/);
  assert.match(modal, /id="listenQuestionsToggle"[^>]*aria-controls="listenQuestions"[^>]*aria-expanded="true"/);
  assert.match(modal, /id="listenTextToggle"[^>]*aria-label="Yazılı sohbet"/);
  assert.match(modal, /id="listenVoiceBack"[^>]*aria-label="Sesli sohbete dön"/);
  assert.match(modal, /id="listenSend"[^>]*aria-label="Gönder"/);
  assert.match(modal, /id="listenCastList"[^>]*role="listbox"/);
  assert.match(modal, /id="listenCastSearchNote"[^>]*role="status"[^>]*hidden>Kişiler aranıyor…<\/p>/);
  assert.match(modal, /<p>Kişiler aranıyor…<\/p>/);
  assert.match(modal, /id="listenError"[^>]*role="alert"/);
  assert.match(modal, /id="listenVoiceReset"[^>]*hidden[^>]*>Otomatik sese dön<\/button>/);
  assert.match(modal, /id="listenVoiceTitle">Ses seç<\/b>/);
  assert.match(modal, /id="listenSpeedRange"[^>]*type="range"[^>]*min="0\.5"[^>]*max="2"[^>]*step="0\.1"/);
  assert.match(modal, /id="listenClearConfirm"[^>]*>Temizle</);
  assert.match(modal, /id="listenClearCancel"[^>]*>Vazgeç</);

  const askCoreIdx = html.indexOf('<script src="ask-core.js?v=2"></script>');
  const listenCoreIdx = html.indexOf('<script src="listen-core.js?v=1"></script>');
  const askCatalogIdx = html.indexOf('<script src="ask-catalog-core.js?v=1"></script>');
  const askJsIdx = html.indexOf('<script src="ask.js?v=2"></script>');
  const ttsIdx = html.indexOf('<script type="module" src="tts.js?v=1"></script>');
  const ioIdx = html.indexOf('<script src="listen-io.js?v=1"></script>');
  const uiIdx = html.indexOf('<script src="listen.js?v=1"></script>');
  assert.ok(askCoreIdx >= 0 && listenCoreIdx > askCoreIdx && listenCoreIdx < askCatalogIdx, 'listen-core.js ask-core.js sonrasında yüklenmeli');
  assert.ok(askJsIdx >= 0 && ttsIdx > askJsIdx && ioIdx > ttsIdx && uiIdx > ioIdx, 'listen-io.js + listen.js ask.js/tts.js sonrasında yüklenmeli');
});

test('#footListen CSS görünürlük kuralı askOn kullanmaz; boyut, odak ve hareket azaltma kuralları tamdır', () => {
  const footCss = block('#footListen');
  for (const piece of [
    'position:relative', 'z-index:3', 'flex:none', 'width:44px', 'height:44px', 'min-width:44px', 'min-height:44px',
    'margin:0', 'padding:0', 'border:0', 'border-radius:12px', 'background:none', 'box-shadow:none', 'color:#000',
    'opacity:1', 'display:grid', 'place-items:center', 'cursor:pointer', 'touch-action:manipulation',
    '-webkit-tap-highlight-color:transparent', 'transition:opacity var(--dur-1) var(--ease-out)',
  ]) assert.ok(footCss.includes(piece), `#footListen içinde eksik: ${piece}`);
  assert.ok(listenCss.includes('body[data-theme=dark] #footListen,body[data-theme=black] #footListen,body[data-theme=navy] #footListen,body[data-theme=forest] #footListen{color:#fff}'));
  const svgCss = block('#footListen svg');
  assert.match(svgCss, /width:18px;height:18px;fill:none;stroke:currentColor/);
  assert.match(listenCss, /#footListen:active\{opacity:\.65\}/);
  assert.match(listenCss, /#footListen:focus-visible\{outline:2px solid currentColor;outline-offset:-4px\}/);
  assert.ok(listenCss.includes('body:not(.hasBook) #footListen,body.listenSheetOpen #footListen,body.askSheetOpen #footListen{display:none}'));
  assert.doesNotMatch(listenCss, /#footListen[^{}]*askOn/, '#footListen görünürlüğü askOn sınıfına bağlanmamalı');
  assert.doesNotMatch(listenCss, /body:not\(\.askOn\)/);
  assert.match(listenCss, /@media \(max-width:380px\)\{[^}]*#foot\{gap:6px\}/);
  assert.match(listenCss, /@media \(prefers-reduced-motion:reduce\)\{[^}]*#footListen\{transition:none\}/);
});

test("Varak'a Sor yüzeyleri (#footAsk, #mAsk, #mAskSet) temel sürümle birebir aynıdır", () => {
  // Sığ klonlarda (ör. android.yml fetch-depth: 1) da birebir değişmezliği doğrula.
  assert.equal(sha256(footButton(html, 'footAsk')), 'c96358d1f40071a621cdd4ccf82834546d3d3a3fe469128bd535d21f38037482', '#footAsk HTML bloğu değişmemeli');
  assert.equal(sha256(section(html, 'mAsk')), 'd3693c5bdd96d85e323673b198535526c7c433a1d41d7d03f79957225d294c56', '#mAsk HTML bloğu değişmemeli');
  assert.equal(sha256(section(html, 'mAskSet')), 'b39b07928ea6c781113e93ed1c84ea8fddd307478e632653118bb0ae8e9b3a37', '#mAskSet HTML bloğu değişmemeli');
  const base = baseHtml();
  if (base) {
    assert.equal(footButton(html, 'footAsk'), footButton(base, 'footAsk'), '#footAsk HTML bloğu değişmemeli');
    assert.equal(section(html, 'mAsk'), section(base, 'mAsk'), '#mAsk HTML bloğu değişmemeli');
    assert.equal(section(html, 'mAskSet'), section(base, 'mAskSet'), '#mAskSet HTML bloğu değişmemeli');
  }
  assert.ok(!html.includes('id="footAsk"') || html.indexOf('id="footAsk"') < html.indexOf('id="footListen"'), '#footAsk, #footListen öncesinde kalmalı');
});

test('dokunma hedefleri: üst bar ≥44 px, ana alt düğmeler 48 px, liste/soru satırları ≥44 px', () => {
  const topBtns = block('#listenMore,#listenClose');
  assert.match(topBtns, /width:44px;height:44px;min-width:44px;min-height:44px/);
  const qToggle = block('#listenQuestionsToggle');
  assert.match(qToggle, /min-width:44px;min-height:44px;height:44px/);
  const person = block('#listenPerson');
  assert.match(person, /min-height:44px;min-width:44px/);
  const mainBtns = block('#listenTextToggle,#listenVoiceBack,#listenSend,.listenMainBtn');
  assert.match(mainBtns, /width:48px;height:48px;min-width:48px;min-height:48px/);
  assert.ok(!listenCss.includes('#listenMic'), '#listenMic CSS kuralı kaldırılmış olmalı');
  assert.match(block('.listenOrb'), /cursor:pointer/);
  assert.match(block('#listenOrb:focus-visible'), /outline:2px solid var\(--fg\)/);
  assert.match(block('.listenWord'), /color:var\(--listen-mut\)/);
  assert.match(block('.listenWord[data-spoken="true"]'), /color:var\(--fg\)/);
  const speedBtns = block('#listenSpeedMinus,#listenSpeedPlus,.listenSpeedBtn');
  assert.match(speedBtns, /width:48px;height:44px|width:48px;height:48px/);
  assert.match(speedBtns, /width:48px;height:48px;min-width:48px;min-height:48px/);
  for (const sel of ['#listenPerson', '#listenMore', '#listenClose']) {
    assert.ok(listenCss.includes(sel), sel);
  }
  for (const [sel, min] of [
    ['.listenQ', 44], ['.listenCastRow', 56], ['.listenVoiceRow', 48], ['.listenRowBtn', 48], ['.listenSttBtn', 44],
    ['.listenHistRow', 44], ['.listenTab', 44], ['.listenContinue', 44], ['.listenSubClose,.listenRetryBtn', 44],
    ['.listenRowSmall', 44], ['.listenSpeedRange', 0],
  ]) {
    if (min === 0) continue;
    const body = block(sel);
    assert.match(body, new RegExp(`min-height:${min}px`), `${sel} en az ${min}px olmalı`);
  }
  assert.match(block('#listenError'), /flex:none/);
  assert.match(block('.listenErrActs button'), /min-height:44px;min-width:44px/);
  assert.match(block('.listenJumpConfirm,.listenJumpStay'), /min-height:44px;min-width:44px/);
  assert.match(block('.listenJumpConfirm,.listenJumpStay'), /font-variant-numeric:tabular-nums/);
  assert.match(block('.listenJumpText'), /font-variant-numeric:tabular-nums/);
});

test('hareket azaltma, süre sınırı ve yasaklı efektler (box-shadow geçişi, blur, backdrop-filter)', () => {
  const reduceBlocks = [...listenCss.matchAll(/@media \(prefers-reduced-motion:reduce\)\{([\s\S]*?)\n\}/g)].map(m => m[1]);
  assert.ok(reduceBlocks.length > 0, 'prefers-reduced-motion:reduce bloğu bulunmalı');
  const reduceBody = reduceBlocks.join('\n');
  assert.match(reduceBody, /animation:none!important;transition:none!important/);
  assert.ok(listenCss.includes('#footListen{transition:none') || listenCss.includes('#footListen{transition:none!important}'));

  for (const m of listenCss.matchAll(/box-shadow\s*:\s*([^;}]+)/g)) {
    assert.equal(m[1].trim(), 'none', `listen.css içinde box-shadow yalnız none olmalı: ${m[1]}`);
  }
  assert.doesNotMatch(listenCss, /(?:^|[;{])\s*(?:-webkit-)?backdrop-filter\s*:/);
  assert.doesNotMatch(listenCss, /filter\s*:\s*blur/);
  assert.doesNotMatch(listenCss, /transition[^;}]*box-shadow/);

  const allowedLong = new Set([1600, 1200, 900]);
  const seenLong = new Set();
  const durations = [];
  for (const m of listenCss.matchAll(/\b(?:transition|animation)(?:-duration|-delay)?\s*:\s*([^;}]+)/g)) {
    const value = m[1];
    for (const t of value.matchAll(/(\d*\.?\d+)(ms|s)\b/g)) {
      const num = parseFloat(t[1]);
      const ms = t[2] === 's' ? num * 1000 : num;
      durations.push(ms);
      if (ms > 300) {
        assert.ok(allowedLong.has(ms), `listen.css süresi 300 ms üstü: ${t[0]} (${value.trim()})`);
        seenLong.add(ms);
      }
    }
    for (const v of value.matchAll(/var\(--dur-\d+\)/g)) {
      const token = styleCss.match(new RegExp(`${v[0].slice(4, -1)}\\s*:\\s*(\\d+)ms`));
      assert.ok(token, `${v[0]} token değeri bulunmalı`);
      assert.ok(Number(token[1]) <= 300, `${v[0]} ≤300 ms olmalı`);
    }
  }
  assert.ok(durations.length > 0, 'transition/animation süreleri parse edilmeli');
  assert.deepEqual([...seenLong].sort((a, b) => b - a), [1600, 1200, 900], 'sürekli döngü istisnaları listening 1.6s, speaking 1.2s, thinking .9s listelenmeli');
  assert.match(listenCss, /@keyframes listenOrbListening\{/);
  assert.match(listenCss, /@keyframes listenOrbSpeaking\{/);
  assert.match(listenCss, /@keyframes listenDotPulse\{/);
  assert.match(listenCss, /animation:listenOrbListening 1\.6s/);
  assert.match(listenCss, /animation:listenOrbSpeaking 1\.2s/);
  assert.match(listenCss, /animation:listenDotPulse 900ms/);
  assert.match(listenCss, /animation-delay:150ms/);
});

test('yeni HTML/JS metinlerinde süs emoji yok ve tabular-nums kuralları tanımlı', () => {
  const modal = section(html, 'mListen') + footButton(html, 'footListen');
  assert.doesNotMatch(modal, /\p{Extended_Pictographic}/u, 'mListen/footListen HTML içinde pictorial emoji olmamalı');
  assert.doesNotMatch(listenJs, /\p{Extended_Pictographic}/u, 'listen.js içinde pictorial emoji olmamalı');
  const tabular = block('#listenStateText');
  assert.match(tabular, /font-variant-numeric:tabular-nums/);
  const speedVal = block('#listenSpeedVal');
  assert.match(speedVal, /font-variant-numeric:tabular-nums/);
  const speedRange = block('#listenSpeedRange');
  assert.match(speedRange, /font-variant-numeric:tabular-nums/);
  const histMeta = block('.listenHistMeta');
  assert.match(histMeta, /font-variant-numeric:tabular-nums/);
  const hapticDiag = block('.listenHapticDiag');
  assert.match(hapticDiag, /font-variant-numeric:tabular-nums/);
  assert.match(hapticDiag, /white-space:nowrap/);
  assert.match(listenCss, /#listenSpeedVal/);
  assert.match(listenCss, /#listenSpeedRange/);
});

test('listen.css: pastel hex’ler yalnız #mListen token bloğunda; koyu temada color-mix kullanılır; güvenlik sözleşmesi', () => {
  const tokenBlock = block('#mListen');
  const pastel = ['#e8d3b7', '#c9a77f', '#b4c7d4', '#89a4b6', '#b9cdb6', '#8aa889', '#b2bab4', '#838f87', '#d0c8a8', '#a29a73', '#c2adb6', '#937b87', '#d6b8a6', '#ac8872', '#adc6c1', '#7f9d97'];
  for (let i = 0; i < 8; i++) {
    assert.ok(tokenBlock.includes(`--sp-${i}a:${pastel[i * 2]}`), `--sp-${i}a tokenı`);
    assert.ok(tokenBlock.includes(`--sp-${i}b:${pastel[i * 2 + 1]}`), `--sp-${i}b tokenı`);
  }
  assert.match(tokenBlock, /--listen-mut:color-mix\(in srgb,var\(--mute\) 78%,var\(--fg\)\)/);

  for (const b of blocks) {
    const header = b.slice(0, b.indexOf('{')).trim().replace(/\s+/g, ' ');
    if (header === '#mListen') continue;
    const body = b.slice(b.indexOf('{') + 1, -1);
    const hexes = [...body.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map(m => m[0].toLowerCase());
    for (const hex of hexes) {
      assert.ok(hex === '#000' || hex === '#fff', `${header} bloğunda token dışı hex bulundu: ${hex}`);
      assert.ok(!pastel.includes(hex), `${header} bloğunda pastel hex tekrar etmemeli: ${hex}`);
    }
  }

  const darkMatch = listenCss.match(/body:is\(\[data-theme=dark\],\[data-theme=black\],\[data-theme=navy\],\[data-theme=forest\]\) #mListen\{([\s\S]*?)\}/);
  assert.ok(darkMatch, 'koyu tema #mListen token bloğu bulunmalı');
  const darkBody = darkMatch[1];
  for (let i = 0; i < 8; i++) {
    for (const suffix of ['a', 'b']) {
      assert.match(darkBody, new RegExp(`--sp-${i}${suffix}:color-mix\\(in srgb,var\\(--sp-${i}${suffix}-s\\) 76%,var\\(--bg\\)\\)`), `--sp-${i}${suffix} koyu tema color-mix`);
    }
  }
  assert.match(listenCss, /background:radial-gradient\(circle at 34% 28%,var\(--sp-a,var\(--sp-0a\)\) 0%,var\(--sp-b,var\(--sp-0b\)\) 100%\)/);
  assert.match(listenCss, /\.listenOrb\{[^}]*width:clamp\(128px,38vw,176px\);aspect-ratio:1;border-radius:50%/);

  assert.match(listenCss, /#listenStateText\{[^}]*color:var\(--fg\)/);
  assert.match(listenCss, /#listenError\{[^}]*color:var\(--err-text\)/);
  assert.match(listenCss, /\.listenQ\{[^}]*background:color-mix\(in srgb,var\(--soft\) 82%,var\(--card\)\)/);
  assert.match(block('.listenQ'), /color:var\(--fg\)/);
  assert.match(listenCss, /\[aria-selected="true"\]\{[^}]*color:var\(--fg\)[^}]*border-left-color:var\(--accent\)/);

  assert.ok(!listenJs.includes('console.'), 'listen.js konsola yazmamalı');
  assert.ok(!/webkitSpeechRecognition|SpeechRecognition/.test(listenJs), 'listen.js Web Speech API kullanmamalı');
  for (const fn of ['isMicSupported', 'startListening', 'stopListening', 'cancelListening', 'stopSpeaking', 'askCharacter', 'speakText', 'fetchCast', 'fetchQuestions', 'getPrefs', 'setPrefs']) {
    assert.ok(listenJs.includes(fn), `listen.js ${fn} sözleşmesini kullanmalı`);
  }
  assert.match(listenJs, /window\.VarakListen\s*=\s*\{\s*open,\s*close,\s*onSheetClose,\s*onBookClose,\s*onLocationChange\s*\}/);
  assert.match(listenJs, /function open\(\)[\s\S]*openModal\('#mListen'\)/);
  assert.match(listenJs, /classList\.add\('listenSheetOpen'\)/);
  assert.match(listenJs, /textContent/g);

  const androidYml = read('.github/workflows/android.yml');
  for (const f of ['listen.css', 'listen-core.js', 'listen-io.js', 'listen.js']) {
    assert.ok(androidYml.includes(`'${f}'`), `.github/workflows/android.yml paths içinde ${f} olmalı`);
  }
  const designDoc = read('docs/DESIGN.md');
  assert.match(designDoc, /listen\.css/, 'docs/DESIGN.md §3 içinde listen.css istisnası belgelenmeli');
});

test('kontrast: 9 aktif temada --listen-mut ve metin yüzeyleri WCAG AA ≥4.5:1', () => {
  function hexToRgb(hex) {
    let h = String(hex).trim().replace('#', '');
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    assert.match(h, /^[0-9a-f]{6}$/i, `Geçersiz renk: ${hex}`);
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function luminance(rgb) {
    const [r, g, b] = rgb.map(v => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function ratio(a, b) {
    const l1 = luminance(hexToRgb(a));
    const l2 = luminance(hexToRgb(b));
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function mix(a, b, weightA) {
    const A = hexToRgb(a);
    const B = hexToRgb(b);
    const c = A.map((v, i) => Math.round(v * (weightA / 100) + B[i] * (1 - weightA / 100)));
    return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
  }
  function vars(text) {
    const out = {};
    for (const [, k, v] of text.matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;]+)/g)) out[k] = v.trim();
    return out;
  }
  const root = vars(styleCss.match(/:root\{([^}]+)\}/)[1]);
  const darkShared = vars(styleCss.match(/body:is\(\[data-theme=dark\],\[data-theme=black\],\[data-theme=navy\],\[data-theme=forest\]\)\{([^}]+)\}/)[1]);
  const themes = ['cream', 'white', 'sepia', 'sage', 'sky', 'dark', 'navy', 'forest', 'black'];
  const darkSet = new Set(['dark', 'navy', 'forest', 'black']);
  for (const theme of themes) {
    let v = { ...root };
    if (darkSet.has(theme)) v = { ...v, ...darkShared };
    if (theme !== 'cream') {
      const m = styleCss.match(new RegExp(`body\\[data-theme=${theme}\\]\\{([^}]+)\\}`));
      assert.ok(m, `${theme} tema bloğu bulunmalı`);
      v = { ...v, ...vars(m[1]) };
    }
    for (const key of ['--bg', '--card', '--soft', '--fg', '--mute', '--err-text']) {
      assert.ok(v[key], `${theme} temasında ${key} tanımlı olmalı`);
    }
    const listenMut = mix(v['--mute'], v['--fg'], 78);
    for (const surfKey of ['--bg', '--card', '--soft']) {
      const r = ratio(listenMut, v[surfKey]);
      assert.ok(r >= 4.5, `${theme}: --listen-mut (${listenMut}) / ${surfKey} (${v[surfKey]}) = ${r.toFixed(2)} (< 4.5)`);
    }
    const qSurf = mix(v['--soft'], v['--card'], 82);
    const qRatio = ratio(v['--fg'], qSurf);
    assert.ok(qRatio >= 4.5, `${theme}: soru balonu --fg / (soft 82% + card) = ${qRatio.toFixed(2)} (< 4.5)`);
    for (const surfKey of ['--bg', '--card']) {
      const er = ratio(v['--err-text'], v[surfKey]);
      assert.ok(er >= 4.5, `${theme}: --err-text / ${surfKey} = ${er.toFixed(2)} (< 4.5)`);
    }
  }
});

function runListenOpenWithQuestionError({ mode, error, key = 'test-anahtar', listenAutoListen = false }) {
  class FakeEl {
    constructor(tag = 'div') {
      this.tagName = String(tag).toUpperCase();
      this._text = '';
      this.children = [];
      this.hidden = false;
      this.dataset = {};
      this.attributes = {};
      this.style = { setProperty() {} };
      this.classList = { add() {}, remove() {} };
      this.onclick = null;
    }
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
    set textContent(v) { this._text = String(v == null ? '' : v); this.children = []; }
    appendChild(child) { this.children.push(child); return child; }
    setAttribute(k, v) {
      this.attributes[k] = String(v);
      if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v);
    }
    getAttribute(k) { return Object.hasOwn(this.attributes, k) ? this.attributes[k] : null; }
    addEventListener() {}
    removeEventListener() {}
    focus() {}
    contains() { return false; }
    closest() { return null; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    scrollIntoView() {}
  }
  const els = new Map();
  const el = id => {
    if (!els.has(id)) els.set(id, new FakeEl(id));
    return els.get(id);
  };
  const document = {
    body: new FakeEl('body'),
    visibilityState: 'visible',
    activeElement: null,
    getElementById: el,
    createElement: tag => new FakeEl(tag),
    createTextNode: text => { const n = new FakeEl('#text'); n.textContent = text; return n; },
    addEventListener() {},
  };
  const storage = new Map();
  const localStorage = {
    getItem(k) { return storage.has(k) ? storage.get(k) : null; },
    setItem(k, v) { storage.set(k, String(v)); },
  };
  let questionCalls = 0;
  let liveCallbacks = null;
  const window = {
    document,
    matchMedia: () => ({ matches: false }),
    addEventListener() {},
    VarakTts: { getKeysSync: () => ({ key1: 'test-anahtar', key2: '' }) },
    VarakListenLiveClient: {
      isSupported: () => true,
      connect(opts) { liveCallbacks = opts; return true; },
      disconnect() {},
    },
    VarakListenCore: {
      NARRATOR_ID: 'narrator',
      DEFAULT_SPEED: 1,
      clampSpeed: v => Math.max(0.5, Math.min(2, Math.round(Number(v) * 10) / 10)),
      createSessionThreadId: (b, w) => `${b}|${w}|test`,
      getCharacterStyle: () => ({ color: 1, voice: 'Kore' }),
      voiceMeta: name => ({ label: `Kadin · ${name}` }),
      classifyError: err => {
        if (!err) return 'network';
        if (err.name === 'AbortError') return '';
        if (err.status === 401 || err.status === 403) return 'auth';
        if (err.kind) return err.kind;
        if (err.code) return err.code;
        return 'network';
      },
      nextState: (cur, event) => {
        if (event === 'fail') return 'error';
        if (event === 'stop' || event === 'cancel') return 'idle';
        if (event === 'listen') return 'listening';
        if (event === 'ask') return 'thinking';
        if (event === 'speak') return 'speaking';
        return cur;
      },
      sanitizeThread: t => t,
      searchThreads: (items, q) => items.filter(t => JSON.stringify(t).includes(q)),
    },
    VarakListenHost: {
      getCur: () => ({ id: 'book-1', title: 'Test Kitabı' }),
      cfg: () => ({ key, base: '' }),
      getPrefs: () => ({ listenMode: mode, listenVoice: 'Kore', listenSpeed: 1, listenHaptic: true, listenAutoListen }),
      setPrefs() {},
      openModal() {},
      hideModal() {},
      toast() {},
      openSettings() {},
    },
    VarakListenNet: {
      collectReadContext: async () => ({ bookId: 'book-1', readLen: 500, text: 'Okunan metin.', chapter: 'Bölüm 1' }),
      fetchQuestions: async () => { questionCalls++; if (error) throw error; return { questions: [] }; },
    },
  };
  const sandbox = { window, document, localStorage, AbortController, setTimeout, clearTimeout, console, Math, Date, JSON, Promise };
  vm.createContext(sandbox);
  vm.runInContext(listenJs, sandbox, { filename: 'listen.js' });
  return { window, document, el, getQuestionCalls: () => questionCalls, getLiveCallbacks: () => liveCallbacks };
}

test('Canlı mod açıkken hazır sorular auth/no-config hatası verince hata kutusu açılmaz, soru notu çıkar', async () => {
  for (const error of [
    Object.assign(new Error('API key not valid.'), { status: 401 }),
    Object.assign(new Error('Anahtar yok'), { code: 'no-config' }),
  ]) {
    const env = runListenOpenWithQuestionError({ mode: 'live', error });
    await env.window.VarakListen.open();
    await new Promise(r => setTimeout(r, 0));
    assert.equal(env.getQuestionCalls(), 1, 'fetchQuestions bir kez çağrılmalı');
    assert.equal(env.el('listenError').hidden, true, 'Canlı modda hata kutusu açılmamalı');
    assert.equal(env.el('listenErrTitle').textContent, '', 'Hata başlığı yazılmamalı');
    assert.equal(env.el('listenOrb').dataset.state, 'idle', 'Canlı oturum/orb hata durumuna düşmemeli');
    const qBox = env.el('listenQuestions');
    assert.equal(qBox.children.length, 1, 'Soru alanında tek not olmalı');
    const note = qBox.children[0];
    assert.equal(note.className, 'listenQNote');
    assert.match(note.textContent, /^Hazır sorular yüklenemedi\./);
    assert.equal(note.children.length, 1, 'Notta Tekrar dene düğmesi olmalı');
    assert.equal(note.children[0].textContent, 'Tekrar dene');
  }
});

test('Canlı mod dışında hazır sorular auth hatası verince mevcut ERR.auth hata kutusu açılır', async () => {
  const env = runListenOpenWithQuestionError({
    mode: 'economic',
    error: Object.assign(new Error('API key not valid.'), { status: 401 }),
  });
  await env.window.VarakListen.open();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(env.getQuestionCalls(), 1);
  assert.equal(env.el('listenError').hidden, false, 'Ekonomik modda hata kutusu açılmalı');
  assert.equal(env.el('listenErrTitle').textContent, 'Bağlantı reddedildi');
  assert.equal(env.el('listenErrText').textContent, 'Bağlantı reddedildi. Ayarlardaki bağlantı kodunu kontrol et.');
  assert.equal(env.el('listenOrb').dataset.state, 'error');
});

test('Canlı mod kesilen yanıt turns kaydına (kesildi) işareti ekler ve teşhis sayacı #listenMenu datasette tutulur', async () => {
  const env = runListenOpenWithQuestionError({ mode: 'live', listenAutoListen: true });
  await env.window.VarakListen.open();
  await new Promise(r => setTimeout(r, 0));
  const cb = env.getLiveCallbacks();
  assert.ok(cb, 'Canlı oturum başlatılmalı');
  cb.callbacks.onState('listening', '');
  cb.callbacks.onTranscript({ role: 'user', text: 'Merhaba' });
  cb.callbacks.onTranscript({ role: 'model', text: 'Yarım cümle' });
  cb.callbacks.onInterrupted();
  cb.callbacks.onTurnComplete({ q: '', a: 'Yarım cümle', interrupted: true });
  const thread = env.el('listenThread');
  assert.match(thread.textContent, /Yarım cümle… \(kesildi\)/);
  cb.callbacks.onTurnComplete({ q: '', a: 'Yarım...', interrupted: true });
  assert.match(thread.textContent, /Yarım\.\.\. \(kesildi\)/);
  assert.doesNotMatch(thread.textContent, /\.\.\.… \(kesildi\)/);
  const before = thread.children.length;
  cb.callbacks.onTurnComplete({ q: '', a: '', interrupted: true });
  assert.equal(thread.children.length, before, 'boş kesilen yanıt için işaret veya yeni tur eklenmemeli');
  cb.callbacks.onMetrics({ label: 'Canlı · live-1 · 00:05 · <$0,01', interrupted: 2, activeModel: 'gemini-live-1' });
  assert.equal(env.el('listenMenu').dataset.liveInterrupted, '2');
});

test('v108.08: açılışta cast bekleme süresi 5500 ms ve zaman aşımı güvenli iptal/fallback akışı korunur', () => {
  assert.match(listenJs, /const CAST_OPEN_WAIT_MS = 5500;/);
  assert.match(listenJs, /if \(timedOut\) \{\s*state\.castSeq\+\+;\s*abortKey\('castAbort'\);/);
  assert.match(listenJs, /setCastSearching\(false\);\s*showCastState\(''\);/);
});
