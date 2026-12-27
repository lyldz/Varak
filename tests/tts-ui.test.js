'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Settings = require('../settings-core.js');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const html = read('index.html');
const css = read('style.css').replace(/\/\*[\s\S]*?\*\//g, '');
const app = read('app.js');
const bridge = read('foliate-bridge.js');
const ttsJs = read('tts.js');

function mem(init = {}) {
  const map = new Map(Object.entries(init));
  return {
    get length() { return map.size; },
    key: i => [...map.keys()][i],
    getItem: k => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
  };
}

test('Varak Atölye adlandırması: iç ID’ler korunur, BookOrbit sunucu adı netleşir', () => {
  assert.match(html, /<h1>Varak Atölye<\/h1>/);
  assert.doesNotMatch(html, /Orbit Merkezi/);
  assert.match(html, /data-p="orbit"[\s\S]*?<small>Atölye<\/small>/);
  assert.match(html, /aria-label="Varak Atölye'ye dön"/);
  assert.match(html, /placeholder="BookOrbit'te ara/);
  assert.match(html, /BookOrbit'e gönder/);
  assert.match(html, /Çevirince BookOrbit'e de gönder/);
  assert.match(html, /data-osub="orbit"[\s\S]*?<strong>BookOrbit<\/strong>/);
  assert.doesNotMatch(app, /"Orbit'e gönder"|"Orbit'te aç"|"Bu kitap Orbit'te zaten mevcut"/);
  assert.doesNotMatch(app, /'Orbit girişi başarısız|'Orbit kütüphaneleri alınamadı|'Orbit yükleme hatası/);
  assert.match(app, /Atölye > PDF Çevirici kartından/);
  assert.match(app, /İçe aktarma, Atölye ve bildirim süresi seçenekleri/);
  assert.match(html, /id="paneOrbit"/);
  assert.match(html, /id="orbSubOrbit"/);
});

test('Varak Atölye’de tam genişlik Sesli Okuma kartı ve #orbSubTts alt ekranı vardır; 0/4 sayacına girmez', () => {
  const card = html.match(/<button[^>]*class="orbHubCard orbHubWide"[^>]*data-osub="tts"[\s\S]*?<\/button>/);
  assert.ok(card, 'tam genişlik data-osub="tts" kartı bulunmalı');
  assert.match(card[0], /Sesli Okuma/);
  assert.match(card[0], /Gemini TTS · cihaz sesi/);
  assert.match(card[0], /id="orbStTts"/);
  assert.ok(html.includes('<div id="orbSubTts" class="orbSubPanel" hidden></div>'));
  assert.match(app, /tts:\s*\{\s*title:\s*'Sesli Okuma',\s*sub:\s*'Gemini TTS · cihaz sesi'/);
  assert.match(app, /else if \(id === 'tts'\) renderOrbitSubTts\(\)/);
  assert.match(app, /badge\.textContent = `● \$\{cnt\}\/4 Bağlı`/);
  const statusFn = app.slice(app.indexOf('function renderOrbitStatus()'), app.indexOf('function renderOrbitSubSync()'));
  assert.match(statusFn, /updateTtsStatusPill\(\)/);
  assert.doesNotMatch(statusFn, /tts.*cnt|cnt.*tts/i);
  assert.match(statusFn, /setPill\('#orbStOrbit'/);
  assert.match(app, /const ORB_SUB_META = \{[\s\S]*?tts: \{[\s\S]*?backup:/);
  assert.doesNotMatch(app, /orbTtsRow/);
});

test('Sesli Okuma formu varsayılanları, 30 ses, anahtarlar, Örnek Dinle ve ortak #mTtsSet modalı', () => {
  assert.equal(Settings.EINK_THEME_ENABLED, false);
  assert.equal(Settings.TTS_VOICES.length, 30);
  const d = Settings.createDefaults(false);
  assert.equal(d.ttsEnabled, false);
  assert.equal(d.ttsEngine, 'gemini');
  assert.equal(d.ttsModel, 'gemini-3.8-flash-tts');
  assert.equal(d.ttsVoice, 'Kore');
  assert.equal(d.ttsRate, 1);
  assert.equal(d.ttsPrefetch, 2);
  assert.equal(d.ttsAutoFallback, true);
  assert.match(html, /id="mTtsSet" class="modal sheet" role="dialog" aria-modal="true" aria-labelledby="ttsSetTitle"/);
  assert.match(app, /TTS_VOICES/);
  assert.match(app, /\['gemini', 'Gemini'\]/);
  assert.match(app, /\['device', 'Cihaz'\]/);
  assert.match(app, /Flash TTS/);
  assert.match(app, /Flash-Lite TTS/);
  assert.match(app, /data-tts-field="ttsRate" min="0\.5" max="2" step="0\.1"/);
  assert.match(app, /data-tts-field="ttsPrefetch" min="0" max="3" step="1"/);
  assert.match(app, /data-tts-action="sample"/);
  assert.match(app, /Örnek Dinle/);
  assert.match(app, /data-tts-key-row="1"|ttsKeyRowHtml\(prefix, 1/);
  assert.match(app, /ttsKeyRowHtml\(prefix, 2/);
  assert.match(app, /Kayıtlı değil/);
  assert.match(app, /passWrap|passEye/);
  assert.match(app, /Sesli okuma ayarları/);
  assert.match(app, /function openTtsSettings\(\)/);
  assert.match(app, /renderTtsSettings|renderOrbitSubTts/);
  assert.match(app, /SCHEMA = \{[\s\S]*?openTtsSettings\(\)/);
  assert.match(app, /\.\.\.ttsPrefs\(\)/);
  assert.doesNotMatch(app, /ttsEnabled.*not in/);
});

test('TTS sır sözleşmesi: geminiTtsKey1/2 conn/localStorage’a girmez, saveConn mevcut TTS sırlarını korur', async () => {
  assert.match(app, /geminiTtsKey1/);
  assert.match(app, /geminiTtsKey2/);
  assert.match(app, /_TTS_SECRET_KEYS/);
  assert.match(app, /window\.VarakSecretBridge/);
  assert.match(read('tts-core.js'), /SECRET_FIELDS = \['geminiTtsKey1', 'geminiTtsKey2'\]/);
  assert.match(read('tts-core.js'), /'varak\.' \+ field/);
  assert.match(ttsJs, /window\.VarakSecretBridge/);
  const block = app.slice(app.indexOf("const conn = loadJ('varak.conn'"), app.indexOf('let deviceId'));
  const localStorage = mem({ 'varak.conn': JSON.stringify({ opds: 'https://o', opdsPass: 'eski' }) });
  const sessionStorage = mem({});
  let native = JSON.stringify({ opdsPass: 'p1', geminiKey: 'g1', geminiTtsKey1: 'tts1', geminiTtsKey2: 'tts2' });
  const listeners = [];
  const window = {
    VarakSecrets: {
      addEventListener: (ev, fn) => { if (ev === 'message') listeners.push(fn); },
      postMessage: raw => {
        const req = JSON.parse(raw);
        let resp;
        if (req.op === 'get') resp = { id: req.id, ok: true, data: native };
        else if (req.op === 'set') { native = req.data; resp = { id: req.id, ok: true }; }
        queueMicrotask(() => listeners.forEach(fn => fn({ data: JSON.stringify(resp) })));
      },
    },
  };
  const loadJ = (k, d) => ({ ...d, ...JSON.parse(localStorage.getItem(k) || '{}') });
  const res = new Function('loadJ', 'localStorage', 'sessionStorage', 'window', block + '\nreturn { conn, saveConn, _secretsReady };')(loadJ, localStorage, sessionStorage, window);
  await res._secretsReady;
  await new Promise(r => setTimeout(r, 10));
  assert.equal(res.conn.geminiTtsKey1, undefined);
  assert.equal(res.conn.geminiTtsKey2, undefined);
  res.conn.opdsPass = 'p2';
  res.saveConn();
  await new Promise(r => setTimeout(r, 10));
  const stored = JSON.parse(native);
  assert.equal(stored.opdsPass, 'p2');
  assert.equal(stored.geminiKey, 'g1');
  assert.equal(stored.geminiTtsKey1, 'tts1');
  assert.equal(stored.geminiTtsKey2, 'tts2');
  assert.doesNotMatch(localStorage.getItem('varak.conn'), /tts1|tts2|p2|g1/);
});

test('TTS modülü Aşama 1 core ihraçlarını kullanır; foliate vurgu kancaları ve temizlik bağlıdır', () => {
  const coreSrc = read('tts-core.js');
  for (const name of [
    'splitTtsChunks', 'pcm16ToWav', 'createGeminiTtsClient', 'synthesizeSample',
    'createTtsSecretStore', 'createTtsAudioCache', 'createTtsPrefetcher', 'createTtsPlaybackController',
  ]) {
    assert.match(coreSrc, new RegExp('export function ' + name), `tts-core.js ${name} ihraç etmeli`);
  }
  for (const name of [
    'splitTtsChunks', 'createGeminiTtsClient', 'synthesizeSample',
    'createTtsSecretStore', 'createTtsAudioCache', 'createTtsPrefetcher', 'createTtsPlaybackController',
  ]) {
    assert.match(ttsJs, new RegExp(name), `tts.js ${name} kullanmalı`);
  }
  assert.match(ttsJs, /import \* as Core from '\.\/tts-core\.js'/);
  assert.match(ttsJs, /--tts-hl-para/);
  assert.match(ttsJs, /--tts-hl-sent/);
  assert.match(css, /--tts-hl-para:/);
  assert.match(css, /--tts-hl-sent:/);
  assert.match(bridge, /ttsCurrentSection\(\)/);
  assert.match(bridge, /ttsParagraphs\(index, doc\)/);
  assert.match(bridge, /ttsCfiForRange\(index, range\)/);
  assert.match(app, /String\(item\.type\)\.startsWith\('tts'\)/);
  assert.match(app, /window\.VarakTts\?\.onBookClose\(\)/);
  assert.match(app, /window\.VarakTts\?\.refreshHighlight\?\.\(\)/);
  assert.match(app, /if \(!scrubbing && loc\.reason !== 'anchor' && window\.VarakTts\?\.isActive\?\.\(\) && !window\.VarakTts\?\.isNavigating\?\.\(\)\)/);
  assert.match(app, /window\.VarakTts\?\.onScrubStart\?\.\(\)/);
  assert.match(app, /window\.VarakTts\?\.onScrubEnd\?\.\(\)/);
  assert.match(app, /function ttsNavigateTo\(cfi\)[\s\S]*?trustNav = true/);
});

test('Okuyucu üst çubuğu ve mini oynatıcı: #btnTts sırası, 44px hedefler, erişilebilirlik ve token uyumu', () => {
  const htmlBar = html.slice(html.indexOf('<header id="bar">'), html.indexOf('</header>') + 9);
  assert.ok(htmlBar.indexOf('id="btnAa"') < htmlBar.indexOf('id="btnTts"'));
  assert.ok(htmlBar.indexOf('id="btnTts"') < htmlBar.indexOf('id="btnMark"'));
  const bar = html.slice(html.indexOf('<nav id="ttsBar"'), html.indexOf('</nav>', html.indexOf('<nav id="ttsBar"')) + 6);
  for (const id of ['ttsPrev', 'ttsPlay', 'ttsNext', 'ttsSpeed', 'ttsClose', 'ttsStatus']) {
    assert.ok(bar.includes(`id="${id}"`), `#${id} mini oynatıcıda olmalı`);
  }
  assert.match(bar, /id="ttsStatus"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(bar, /id="ttsSettings"[^>]*aria-label="Sesli okuma ayarları"/);
  assert.match(css, /body:not\(\.hasBook\) #btnTts\{display:none\}/);
  assert.match(css, /body\.hasBook #btnTts\{[^}]*width:44px;height:44px/);
  assert.match(css, /#ttsBar button\{[^}]*min-width:44px;min-height:44px/);
  assert.match(css, /body:not\(\.ttsOn\) #ttsBar,body:not\(\.hasBook\) #ttsBar,body\.focus #ttsBar,body\.scrubbing #ttsBar/);
  assert.match(css, /body\.ttsOn #readerDock\{/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{#ttsBar/);
  assert.match(css, /#ttsBar #ttsSettings\[hidden\]\{display:none\}/);
  assert.match(css, /\.ttsKeyDel\{[^}]*width:44px;height:44px/);
  // Sabit hex eklenmedi ve yeni font boyutları >= 11px (design-tokens/a11y testleri ayrıca denetler).
  assert.doesNotMatch(css, /#ttsBar\{[^}]*#[0-9a-fA-F]{3,8}/);
});

test('Paket ve PWA kabuğu tts.js/tts-core.js içerir; Varak’a Sor ve pasif E-Ink korunur', () => {
  assert.match(read('scripts/build-www.js'), /tts-core\.js[^\n]*tts\.js/);
  assert.match(read('sw.js'), /'tts-core\.js', 'tts\.js'/);
  assert.match(css, /body\[data-theme=eink\]\{--bg:#e8e7e2;/);
  assert.match(html, /id="footAsk" class="footAsk" aria-label="Varak'a Sor"/);
  assert.doesNotMatch(html, /id="footTts"|id="dockTts"/);
});
