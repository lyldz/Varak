'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Settings = require('../settings-core.js');
if (!global.NodeFilter) global.NodeFilter = { SHOW_TEXT: 4 };

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const html = read('index.html');
const css = read('style.css').replace(/\/\*[\s\S]*?\*\//g, '');
const app = read('app.js');
const bridge = read('foliate-bridge.js');
const ttsJs = read('tts.js');
const ttsCore = import('../tts-core.js');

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
  assert.match(app, /data-tts-field="ttsRate" min="0\.5" max="2" step="0\.05"/);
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
  assert.match(ttsJs, /ttsHighlightColor/);
  assert.match(bridge, /draw\(drawTtsBox,/);
  assert.match(css, /--tts-para-alpha:/);
  assert.match(css, /--tts-sent-alpha:/);
  assert.match(bridge, /ttsCurrentSection\(expectedIndex\)/);
  assert.match(bridge, /ttsParagraphs\(index, doc\)/);
  assert.match(bridge, /ttsCfiForRange\(index, range\)/);
  assert.match(app, /String\(item\.type\)\.startsWith\('tts'\)/);
  assert.match(app, /window\.VarakTts\?\.onBookClose\(\)/);
  assert.match(app, /window\.VarakTts\?\.refreshHighlight\?\.\(\)/);
  assert.match(app, /if \(!scrubbing && loc\.reason !== 'anchor' && window\.VarakTts\?\.isActive\?\.\(\) && !window\.VarakTts\?\.isNavigating\?\.\(\)\)/);
  assert.match(app, /window\.VarakTts\?\.onScrubStart\?\.\(\)/);
  assert.match(app, /window\.VarakTts\?\.onScrubEnd\?\.\(\)/);
  assert.match(app, /const trusted = trustNav \|\| ttsNavigationActive\(\)/);
});

test('Okuyucu üst çubuğu ve mini oynatıcı: #btnTts sırası, 44px hedefler, erişilebilirlik ve token uyumu', () => {
  const htmlBar = html.slice(html.indexOf('<header id="bar">'), html.indexOf('</header>') + 9);
  assert.ok(htmlBar.indexOf('id="btnAa"') < htmlBar.indexOf('id="btnTts"'));
  assert.ok(htmlBar.indexOf('id="btnTts"') < htmlBar.indexOf('id="btnMark"'));
  const bar = html.slice(html.indexOf('<nav id="ttsBar"'), html.indexOf('</nav>', html.indexOf('<nav id="ttsBar"')) + 6);
  for (const id of ['ttsPrev', 'ttsPlay', 'ttsNext', 'ttsSpeed', 'ttsRetryBtn', 'ttsClose', 'ttsStatus']) {
    assert.ok(bar.includes(`id="${id}"`), `#${id} mini oynatıcıda olmalı`);
  }
  assert.match(bar, /id="ttsRetryBtn"[^>]*>Tekrar dene</);
  assert.match(css, /#ttsBar #ttsRetryBtn\{display:none/);
  assert.match(css, /#ttsBar\.error #ttsRetryBtn\{display:flex\}/);
  assert.match(bar, /id="ttsStatus"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(bar, /id="ttsSettings"[^>]*aria-label="Sesli okuma ayarları"/);
  assert.match(bar, /id="ttsSpeed"[^>]*aria-controls="ttsSpeedPanel" aria-expanded="false"/);
  assert.match(bar, /type="range" id="ttsSpeedRange" min="0\.5" max="2\.0" step="0\.05" value="1"/);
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

function runSecretBlock(window, local = mem()) {
  const session = mem();
  const block = app.slice(app.indexOf("const conn = loadJ('varak.conn'"), app.indexOf('let deviceId'));
  const loadJ = (key, defaults) => ({ ...defaults, ...JSON.parse(local.getItem(key) || '{}') });
  return new Function('loadJ', 'localStorage', 'sessionStorage', 'window',
    block + '\nreturn { conn, saveConn, _secretsReady, _stripTtsSecrets, session: sessionStorage };')(loadJ, local, session, window);
}

test('bağlantı ve TTS sırları aynı sırada yazılır, başarısız GET mevcut sırları korur', async () => {
  const { createTtsSecretStore } = await ttsCore;
  let stored = { opdsPass: 'önceki', geminiKey: 'sor', geminiTtsKey1: 'eski-tts' };
  let receive, failRead = false, writes = 0;
  const window = { VarakSecrets: {
    addEventListener: (_, fn) => { receive = fn; },
    postMessage(raw) {
      const req = JSON.parse(raw);
      const reply = { id: req.id, ok: !failRead, data: JSON.stringify(stored) };
      if (req.op === 'set') { writes++; stored = JSON.parse(req.data); }
      queueMicrotask(() => receive({ data: JSON.stringify(reply) }));
    },
  } };
  const state = runSecretBlock(window);
  await state._secretsReady;
  const store = createTtsSecretStore({
    sessionStorage: state.session, readSecrets: window.VarakSecretBridge.read, patchSecrets: window.VarakSecretBridge.write,
  });
  state.conn.opdsPass = 'yeni-parola';
  assert.deepEqual(await Promise.all([store.setKeys({ key1: 'yeni-tts', key2: 'yedek' }), state.saveConn()]), ['native', true]);
  assert.equal(stored.opdsPass, 'yeni-parola');
  assert.equal(stored.geminiKey, 'sor');
  assert.equal(stored.geminiTtsKey1, 'yeni-tts');
  assert.equal(stored.geminiTtsKey2, 'yedek');

  failRead = true;
  state.conn.opdsPass = 'oturum-parolası';
  assert.deepEqual(await Promise.all([state.saveConn(), store.setKeys({ key1: 'oturum-tts' })]), [false, 'session']);
  assert.equal(writes, 2);
  assert.equal(stored.opdsPass, 'yeni-parola');
  assert.equal(stored.geminiTtsKey1, 'yeni-tts');
  assert.equal(state.session.getItem('varak.geminiTtsKey1'), 'oturum-tts');

  let legacyReads = 0, legacyStored = { syncPass: 'eşitleme', geminiTtsKey2: 'eski-yedek' };
  const legacyWindow = { VarakNative: {
    getSecrets: () => ++legacyReads === 1 ? JSON.stringify(legacyStored) : null,
    setSecrets: json => { legacyStored = JSON.parse(json); return true; },
  } };
  const legacy = runSecretBlock(legacyWindow);
  await legacy._secretsReady;
  legacy.conn.syncPass = 'yeni-eşitleme';
  await Promise.all([legacy.saveConn(), legacyWindow.VarakSecretBridge.write({ geminiTtsKey1: 'yeni-birincil' })]);
  assert.equal(legacyReads, 1);
  assert.equal(legacyStored.syncPass, 'yeni-eşitleme');
  assert.equal(legacyStored.geminiTtsKey1, 'yeni-birincil');
  assert.equal(legacyStored.geminiTtsKey2, 'eski-yedek');
});

test('TTS alanları bağlantı açılışında, geri yüklemede ve yedek dışa aktarımında temizlenir', async () => {
  const local = mem({ 'varak.conn': JSON.stringify({ opds: 'https://o', geminiTtsKey1: 'sır-a', geminiTtsKey2: 'sır-b' }) });
  const state = runSecretBlock({}, local);
  await state._secretsReady;
  assert.equal(state.conn.geminiTtsKey1, undefined);
  assert.equal(state.conn.geminiTtsKey2, undefined);
  assert.deepEqual(JSON.parse(local.getItem('varak.conn')).opds, 'https://o');
  assert.doesNotMatch(local.getItem('varak.conn'), /sır-a|sır-b|geminiTtsKey/);

  Object.assign(state.conn, { geminiTtsKey1: 'sır-a', geminiTtsKey2: 'sır-b' });
  let exported;
  const handler = app.slice(app.indexOf("$('#btnBackup').onclick"), app.indexOf('/* ---------- Son yedek,'));
  const buttons = {};
  new Function('$', 'conn', '_stripTtsSecrets', 'allBooks', 'allSaved', 'gp', 'DB', 'window', 'localStorage',
    'exportTextFile', 'dayKey', 'markBackup', 'flushListening', handler)(
    () => buttons, state.conn, state._stripTtsSecrets, async () => [], async () => [], {},
    { all: async store => store === 'stats' ? [{ day: '2026-12-27', listenBooks: { kitap: 12.5 } }] : [] },
    { VarakAskCore: { askBackup: () => ({}) } }, local, (_, __, body) => { exported = body; }, () => '2026-12-27', () => {}, async () => {},
  );
  await buttons.onclick();
  assert.doesNotMatch(exported, /sır-a|sır-b|geminiTtsKey/);
  assert.deepEqual(JSON.parse(exported).stats[0].listenBooks, { kitap: 12.5 });
  let imported;
  const restore = app.slice(app.indexOf("$('#backupFile').onchange"), app.indexOf('    const okSrvUrl'));
  new Function('$', '_stripTtsSecrets', 'VarakBackup', 'toast', restore + '\n} catch {}};')(
    () => buttons, state._stripTtsSecrets, { validate: data => { imported = data; return 'stop after validation'; } }, () => {},
  );
  await buttons.onchange({ target: { files: [new Blob([JSON.stringify({
    conn: { opds: 'https://o', geminiTtsKey1: 'sır-a', geminiTtsKey2: 'sır-b' },
  })])] } });
  assert.deepEqual(imported.conn, { opds: 'https://o' });
  await state.saveConn();
  assert.doesNotMatch(local.getItem('varak.conn'), /sır-a|sır-b|geminiTtsKey/);
});

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('örtüşen TTS gezinmeleri birbiri ve yeni kitap için atlama korumasını erken kaldırmaz', async () => {
  const navigation = app.slice(app.indexOf('let ttsNavigation = null;'), app.indexOf('function setTtsSessionActive'));
  const mock = new Function('deferred',
    'const readerSession = {current: {}}; let fv, cur; const calls = [];\n' + navigation +
    '\nreturn { open() { clearTtsNavigation(); readerSession.current = {}; cur = {}; fv = { goTo() { const d = deferred(); calls.push(d); return d.promise; } }; }, calls, ttsNavigateTo, ttsNavigationActive };')(
    deferred);
  mock.open();
  const old = mock.ttsNavigateTo('a');
  const second = mock.ttsNavigateTo('b');
  mock.calls[0].resolve();
  await old;
  assert.equal(mock.ttsNavigationActive(), true);
  mock.open();
  const current = mock.ttsNavigateTo('c');
  mock.calls[1].resolve();
  await second;
  assert.equal(mock.ttsNavigationActive(), true);
  mock.calls[2].resolve();
  await current;
  assert.equal(mock.ttsNavigationActive(), false);
});

function makeFakeParagraphSection(texts, cfis = []) {
  const nodes = texts.map((text, i) => ({ nodeValue: text, __i: i }));
  const point = (node, offset) => [node.__i ?? -1, offset];
  const cmp = (a, b) => a[0] - b[0] || a[1] - b[1];
  const makeRange = (i, from = 0, to = texts[i].length) => {
    const range = {
      startContainer: nodes[i], startOffset: from, endContainer: nodes[i], endOffset: to,
      setStart(node, offset) { this.startContainer = node; this.startOffset = offset; return this; },
      setEnd(node, offset) { this.endContainer = node; this.endOffset = offset; return this; },
      isPointInRange(node, offset) {
        const p = point(node, offset);
        return cmp(p, point(this.startContainer, this.startOffset)) >= 0 &&
          cmp(p, point(this.endContainer, this.endOffset)) <= 0;
      },
      comparePoint(node, offset) {
        const p = point(node, offset);
        if (cmp(p, point(this.startContainer, this.startOffset)) < 0) return -1;
        if (cmp(p, point(this.endContainer, this.endOffset)) > 0) return 1;
        return 0;
      },
      compareBoundaryPoints(how, other) {
        const [an, ao, bn, bo] = how === 0 ? [this.startContainer, this.startOffset, other.startContainer, other.startOffset]
          : how === 1 ? [this.startContainer, this.startOffset, other.endContainer, other.endOffset]
            : how === 2 ? [this.endContainer, this.endOffset, other.startContainer, other.startOffset]
              : [this.endContainer, this.endOffset, other.endContainer, other.endOffset];
        return cmp(point(an, ao), point(bn, bo));
      },
    };
    return range;
  };
  const doc = {
    documentElement: { getAttribute: () => null },
    createTreeWalker: block => {
      let done = false;
      return { nextNode: () => (done ? null : (done = true, block.__node)) };
    },
    createRange: () => makeRange(0, 0, 0),
  };
  const blocks = texts.map((text, i) => ({
    __node: nodes[i], ownerDocument: doc, localName: 'p', textContent: text,
    querySelector: () => null, closest: () => null,
  }));
  return { doc, nodes, blocks, cfis, makeRange };
}

async function readerHarness({ read, fetch, prefs, sections, goto, native, language, documentLanguage, recordListening, visibleRange } = {}) {
  const core = await ttsCore;
  let book = { id: 'kitap' };
  let sectionIndex = 0;
  let currentVisibleRange = visibleRange || null;
  const reader = {
    ttsCurrentSection: index => index == null || index === sectionIndex ? {
      index: sectionIndex,
      doc: sections?.[sectionIndex]?.doc || { documentElement: { getAttribute: key => key === 'lang' && documentLanguage } },
      language,
    } : null,
    ttsParagraphs: index => sections ? sections[index].texts.map((text, i) => ({
      text, cfi: sections[index].cfis?.[i] || '', block: sections[index].blocks?.[i] || null,
    })) : [{ text: 'İlk paragraf.' }, { text: 'İkinci paragraf.' }],
    sectionCount: () => sections?.length ?? 1,
    sectionLinear: index => sections?.[index]?.linear !== false,
  };
  const revoked = [], media = [];
  let audioId = 0;
  const win = {
    VarakTtsHost: {
      getBook: () => book, getReader: () => reader, getPrefs: () => ({ ttsEnabled: true, ttsPrefetch: 0, ...prefs }), isReaderReady: () => true,
      recordListening,
      getVisibleRange: () => typeof currentVisibleRange === 'function' ? currentVisibleRange() : currentVisibleRange,
      async goToCfi(target) { await goto?.(target); if (typeof target === 'number') sectionIndex = target; },
    },
    VarakTtsNative: native,
    VarakSecretBridge: { read: read || (() => ({ geminiTtsKey1: 'sahte' })) },
    fetch: fetch || (() => new Response(JSON.stringify({ candidates: [{ content: { parts: [{
      inlineData: { mimeType: 'audio/l16', data: 'AAAAAA==' },
    }] } }] }))),
  };
  class Audio {
    constructor(url) { this.url = url; media.push(this); }
    play() { this.playing = true; return Promise.resolve(); }
    pause() { this.playing = false; }
  }
  new Function('Core', 'window', 'document', 'URL', 'Audio', ttsJs.replace(/^import[^\n]+\n/, ''))(
    core, win, { getElementById: () => null }, {
      createObjectURL: () => 'blob:test-' + ++audioId, revokeObjectURL: url => revoked.push(url),
    }, Audio);
  return {
    api: win.VarakTts, media, revoked,
    changeBook: id => { win.VarakTts.onBookClose(); book = { id }; },
    setVisibleRange: value => { currentVisibleRange = value || null; },
  };
}

test('oynatıcı kapatılıp aynı paragraf açıldığında Gemini sesi önbellekten gelir', async () => {
  let requests = 0;
  const { api, media } = await readerHarness({ fetch: async () => {
    requests++;
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [
      { inlineData: { mimeType: 'audio/l16', data: 'AAAAAA==' } },
    ] } }] }));
  } });
  await api.startFromVisible();
  assert.equal(api.getState().status, 'playing');
  api.stop();
  assert.equal(api.getState().status, 'idle');
  await api.startFromVisible();
  assert.equal(api.getState().status, 'playing');
  assert.equal(media.length, 2);
  assert.equal(requests, 1);
  api.stop();
});

test('gecikmiş Android dinleme raporu eski kitaba yazılır ve aynı toplam iki kez sayılmaz', async () => {
  const calls = [], credits = [];
  let reply, api;
  const native = {
    addEventListener: (_, fn) => { reply = fn; },
    postMessage(raw) {
      const request = JSON.parse(raw);
      calls.push(request);
      queueMicrotask(() => {
        reply({ data: JSON.stringify({ id: request.id, ok: true }) });
        if (request.op === 'speak') api.onNativeEvent({ type: 'playing', session: request.session, track: request.track });
      });
    },
  };
  const harness = await readerHarness({ native, prefs: { ttsEngine: 'device' }, recordListening: (id, ms) => credits.push([id, ms]) });
  api = harness.api;
  const report = (track, listenedMs, terminal = false) => api.onNativeEvent({
    type: 'listening', session: track.session, track: track.track, listenedMs, at: Date.now(), terminal,
  });
  await api.startFromVisible();
  const old = calls.find(c => c.op === 'speak');
  report(old, 1000);
  report(old, 1000);
  harness.changeBook('ikinci');
  await api.startFromVisible();
  const next = calls.findLast(c => c.op === 'speak');
  report(old, 2100, true);
  report(old, 2200, true);
  report(next, 700);
  assert.deepEqual(credits, [['kitap', 1000], ['kitap', 1100], ['ikinci', 700]]);
  api.onBookClose();
});

test('dinleme özeti yerel günlere göre bugün, 7 gün, 30 gün ve kitap toplamlarını hesaplar', () => {
  const source = name => app.split('\n').find(line => line.startsWith('const ' + name + ' ='));
  const summarize = new Function(source('dayKey') + '\n' + source('safeListenSec') + '\n'
    + app.slice(app.indexOf('function summarizeListening('), app.indexOf('async function statSummary()'))
    + '\nreturn summarizeListening;')();
  const summary = summarize({
    '2026-03-02': { listenBooks: { alpha: 10.5, beta: 20, corrupt: -1, invalid: '99' }, sec: 999 },
    '2026-03-01': { listenBooks: { beta: 30 } },
    '2026-02-27': { sec: 800 },
    '2026-02-24': { listenBooks: { alpha: 40 } },
    '2026-02-23': { listenBooks: { beta: 50 } },
    '2026-02-01': { listenBooks: { deleted: 60 } },
    '2026-01-31': { listenBooks: { alpha: 70 } },
  }, new Date(2026, 2, 2, 0, 1));
  assert.equal(summary.listenToday, 30.5);
  assert.equal(summary.listenWeek, 100.5);
  assert.equal(summary.listenMonth, 210.5);
  assert.equal(summary.listenTotal, 280.5);
  assert.deepEqual(summary.listenByBook, new Map([['alpha', 120.5], ['beta', 100], ['deleted', 60]]));
  assert.deepEqual(summary.listenDays.map(({ k, sec, today }) => [k, sec, today]), [
    ['2026-02-24', 40, false], ['2026-02-25', 0, false], ['2026-02-26', 0, false],
    ['2026-02-27', 0, false], ['2026-02-28', 0, false], ['2026-03-01', 30, false], ['2026-03-02', 30.5, true],
  ]);
  assert.ok(summary.listenDays.every(({ wd }) => wd.length > 0));
  const empty = summarize({}, new Date(2026, 2, 2, 23, 59));
  assert.equal(empty.listenTotal, 0);
  assert.equal(empty.listenWeek, 0);
  assert.equal(empty.listenMonth, 0);
  assert.equal(empty.listenToday, 0);
  assert.equal(empty.listenByBook.size, 0);
  assert.ok(empty.listenDays.every(({ sec }) => sec === 0));
});

test('günlük dinleme birikimi gece yarısını ve kitapları ayırır, okuma kaydı ve tam silmeyle uyumlu kalır', async () => {
  const rows = new Map();
  const begin = new Date(2026, 11, 27, 23, 59, 59, 0);
  const end = new Date(begin.getTime() + 3000);
  const dayNumber = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
  const original = { day: dayNumber(begin), sec: 30, pages: 2, listenBooks: { 'kitap-a': 40 } };
  rows.set(original.day, original);
  const stats = app.slice(app.indexOf('async function flushStats()'), app.indexOf("document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') statsRows = null; });"));
  const runtime = new Function('DB', 'dayKey', 'setTimeout', 'clearTimeout',
    'let stat = null, statDirty = false, statsRows = null, wiping = false;\n' + stats +
    '\nreturn { recordListening, flushListening, flushStats, setReading(value) { stat = value; statDirty = true; }, startWipe() { wiping = true; } };')(
    { updateStats: async (days, merge) => { for (const day of days) rows.set(day, merge(day, rows.get(day))); } },
    dayNumber, () => 1, () => {},
  );
  runtime.recordListening('kitap-a', 3000, +end);
  runtime.recordListening('kitap-b', 1000, +end);
  runtime.setReading({ ...original, sec: 35, listenBooks: {} }); // stale reading snapshot
  await runtime.flushListening();
  await runtime.flushStats();
  assert.deepEqual(rows.get(dayNumber(begin)), { ...original, sec: 35, listenBooks: { 'kitap-a': 41 } });
  assert.deepEqual(rows.get(dayNumber(end)).listenBooks, { 'kitap-a': 2, 'kitap-b': 1 });

  runtime.recordListening('kitap-b', 500, +end);
  runtime.startWipe();
  const Wipe = require('../data-wipe-core.js');
  const local = mem(), session = mem();
  Wipe.begin(local);
  const result = await Wipe.run({
    local, session, stopNative: () => true, clearSecrets: () => true,
    deleteDb: name => { if (name === 'varak') rows.clear(); },
  });
  assert.equal(result.ok, true);
  assert.equal(await runtime.flushListening(), false);
  assert.equal(rows.size, 0);
});

test('kısa bölüm numarası sonraki metinle sentezlenir ve yalnız Türkçe kitapta dil kodu gönderilir', async () => {
  for (const [language, paragraph, expected] of [
    [['tr'], 'İstanbul’da yağmur başladı.', 'tr-TR'],
    [['en-US'], 'The rain started over the city.', undefined],
    [undefined, 'Anlatıcı, gölgelerin arasından geçti.', undefined],
  ]) {
    const requests = [];
    const { api } = await readerHarness({
      language, sections: [{ texts: ['86', paragraph] }],
      // A rendering language override must not change the book's synthesis language.
      documentLanguage: 'tr', prefs: { lang: 'tr' },
      fetch: (_, { body }) => {
        requests.push(JSON.parse(body));
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{
          inlineData: { mimeType: 'audio/l16', data: 'AAAAAA==' },
        }] } }] }));
      },
    });
    assert.equal(await api.startFromVisible(), true);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].contents[0].parts[0].text, '86\n\n' + paragraph);
    const speech = requests[0].generationConfig.speechConfig;
    assert.equal(speech.languageCode, expected);
    if (!expected) assert.equal('languageCode' in speech, false);
    api.onBookClose();
  }
});

test('ortak ses seçici Türkçe tonları gösterir ve kayıt değerlerini korur', () => {
  const form = app.slice(app.indexOf('const TTS_VOICE_TONES'), app.indexOf('function bindTtsForm'));
  const render = new Function('window', 'escHtml', 'ttsKeyRowHtml', form + '\nreturn ttsFormHtml;')(
    { VarakSettings: Settings }, text => text, () => '',
  );
  for (const prefix of ['ttsSub', 'ttsModal']) {
    const html = render(prefix, Settings.createDefaults(false));
    const options = [...html.matchAll(/<option value="([^"]+)"(?: selected)?>([^<]+)<\/option>/g)];
    assert.deepEqual(options.map(([, value]) => value), Settings.TTS_VOICES);
    assert.ok(options.every(([, voice, label]) => label.startsWith(voice + ' — ') && label.length > voice.length + 3));
    assert.match(html, /<option value="Kore" selected>Kore — Net, kararlı<\/option>/);
  }
});

test('Android ses tuşları eski ayar ve TTS durumu ne olursa olsun sayfa çevirmez', () => {
  const native = read('android/app/src/main/java/io/github/lyldz/varak/MainActivity.java');
  assert.doesNotMatch(native, /KEYCODE_VOLUME_|volMode/);
  assert.doesNotMatch(app, /k: 'volKeys'|setVolKeys\(|varakVol|varak\.mig102/);
  for (const mode of ['up', 'down', 'off']) {
    assert.equal(Settings.sanitizePrefs({ volKeys: mode }, true).volKeys, 'off');
  }
  const session = app.slice(app.indexOf('function setTtsSessionActive(on)'), app.indexOf('window.VarakTtsHost'));
  const streams = [];
  const window = { VarakNative: { setTtsVolumeActive: on => streams.push(on) } };
  const classes = new Set();
  const document = { body: { classList: {
    contains: name => classes.has(name),
    toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
  } } };
  const setTtsSessionActive = new Function('window', 'document', 'syncReaderChrome', 'fv',
    session + '\nreturn setTtsSessionActive;')(window, document, () => {}, null);
  setTtsSessionActive(true);
  setTtsSessionActive(false);
  assert.deepEqual(streams, [true, false]);
});

test('kapanış bekleyen başlangıcı geçersiz kılar ve bölüm değişimi devam eden isteği iptal eder', async () => {
  const reading = deferred();
  let sent = 0;
  const first = await readerHarness({ read: () => reading.promise, fetch: () => { sent++; } });
  const start = first.api.startFromVisible();
  first.api.onBookClose();
  reading.resolve({ geminiTtsKey1: 'sahte' });
  assert.equal(await start, false);
  assert.equal(sent, 0);
  assert.equal(first.api.isActive(), false);

  const requested = deferred();
  const second = await readerHarness({
    fetch: (_, { signal }) => {
      requested.resolve(signal);
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    },
  });
  const loading = second.api.startFromVisible();
  const signal = await requested.promise;
  second.api.onUserRelocate(1);
  assert.equal(signal.aborted, true);
  second.api.onBookClose();
  assert.equal(await loading, false);
});

test('örnek ve okuyucu oynatması karşılıklı durur ve eski ObjectURL temizlenir', async () => {
  const { api, media, revoked } = await readerHarness();
  assert.equal(await api.startFromVisible(), true);
  assert.equal(media[0].playing, true);
  api.playSample();
  assert.equal(media[0].playing, false);
  assert.deepEqual(revoked, [media[0].url]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(media[1].playing, true);

  assert.equal(await api.startFromVisible(), true);
  assert.equal(media[1].playing, false);
  assert.equal(media[2].playing, true);
  assert.ok(revoked.includes(media[1].url));
  api.onBookClose();
  assert.ok(revoked.includes(media[2].url));

  const requested = deferred();
  let attempt = 0;
  const pending = await readerHarness({
    fetch: (_, { signal }) => {
      if (++attempt > 1) return new Response(null, { status: 400 });
      requested.resolve(signal);
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    },
  });
  pending.api.playSample();
  const signal = await requested.promise;
  const starting = pending.api.startFromVisible();
  assert.equal(signal.aborted, true);
  await starting;
  pending.api.onBookClose();
});

test('aynı CFI üzerinde geçici TTS vurgusu kullanıcı notunu değiştirmez', () => {
  const definitions = bridge.slice(bridge.indexOf('const ttsAnnotationKey'), bridge.indexOf('// Okuma hızı'));
  const methods = bridge.slice(bridge.indexOf('    addAnnotation(cfi'), bridge.indexOf('    sectionCount()'));
  const annotations = new Map(), drawn = new Map();
  const view = { addAnnotation: ann => drawn.set(ann.value, ann), deleteAnnotation: ann => drawn.delete(ann.value) };
  const api = new Function('annotations', 'view', definitions + '\nreturn ({' + methods + '});')(annotations, view);
  const cfi = 'epubcfi(/6/2!/4/2)';
  api.addAnnotation(cfi, 'black', { type: 'highlight' });
  api.addAnnotation(cfi, 'red', { type: 'tts-para' });
  api.addAnnotation(cfi, 'red', { type: 'tts-sent' });
  assert.equal(drawn.size, 3);
  for (const ann of drawn.values()) assert.equal(ann.cfi, cfi);
  api.removeAnnotation(cfi, 'tts-sent');
  api.removeAnnotation(cfi, 'tts-para');
  assert.deepEqual([...drawn.keys()], [cfi]);
  assert.equal(annotations.get(cfi).item.type, 'highlight');
});

const turn = () => new Promise(resolve => setImmediate(resolve));
async function until(predicate) {
  for (let i = 0; !predicate() && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(predicate(), true);
}

test('bölüm bittiğinde boş ve lineer olmayan bölümler atlanır, önceki ve kitap sonu temiz çalışır', async () => {
  const visited = [];
  const { api, media, revoked } = await readerHarness({
    sections: [{ texts: ['Bir.'] }, { texts: ['Atla.'], linear: false }, { texts: [] }, { texts: ['Dört.'] }],
    goto: index => visited.push(index),
  });
  assert.equal(await api.startFromVisible(), true);
  media[0].onended();
  await until(() => media[1]?.playing === true);
  assert.deepEqual(visited, [2, 3]);
  assert.ok(revoked.includes(media[0].url));
  await api.prev();
  assert.deepEqual(visited, [2, 3, 2, 0]);
  assert.equal(media[2].playing, true);
  await api.next();
  assert.equal(media[3].playing, true);
  media[3].onended();
  assert.equal(api.isActive(), false);
  assert.equal(api.getState().status, 'idle');
  assert.ok(revoked.includes(media[3].url));
});

test('kitap kapanırken tamamlanan bölüm gezintisi eski oynatmayı yeniden başlatmaz', async () => {
  const waiting = deferred(), entered = deferred();
  const { api, media } = await readerHarness({
    sections: [{ texts: ['Bir.'] }, { texts: ['İki.'] }],
    goto: () => { entered.resolve(); return waiting.promise; },
  });
  await api.startFromVisible();
  media[0].onended();
  await entered.promise;
  api.onBookClose();
  waiting.resolve();
  await turn();
  assert.equal(api.isActive(), false);
  assert.equal(media.length, 1);
});

test('Android köprüsü WAV ve cihaz metnini taşır, native olayları ve eski oturumları ayırır', async () => {
  for (const engine of ['gemini', 'device']) {
    const calls = [];
    let listener, api;
    const native = {
      addEventListener: (_, fn) => { listener = fn; },
      postMessage(raw) {
        const request = JSON.parse(raw);
        calls.push(request);
        queueMicrotask(() => {
          listener({ data: JSON.stringify({ id: request.id, ok: true }) });
          if (request.op === 'wav' || request.op === 'speak') {
            api.onNativeEvent({ type: 'playing', session: request.session, track: request.track });
          }
        });
      },
    };
    const harness = await readerHarness({ prefs: { ttsEngine: engine }, native });
    api = harness.api;
    assert.equal(await api.startFromVisible(), true);
    assert.equal(harness.media.length, 0);
    const open = calls.find(call => call.op === 'open');
    const meta = calls.find(call => call.op === 'meta');
    const track = calls.find(call => call.op === 'wav' || call.op === 'speak');
    assert.equal(open.op, 'open');
    assert.equal(meta.title, '');
    assert.equal(meta.artist, 'Varak');
    assert.equal(meta.cover, '');
    assert.equal(track.op, engine === 'device' ? 'speak' : 'wav');
    assert.equal(track.rate, 1);
    if (engine === 'device') assert.equal(track.text, 'İlk paragraf.');
    else assert.equal(Buffer.from(track.audio, 'base64').subarray(0, 4).toString(), 'RIFF');
    assert.doesNotMatch(JSON.stringify(calls), /geminiTtsKey|sahte/);
    api.onNativeEvent({ type: 'paused', session: track.session, track: track.track });
    assert.equal(api.getState().status, 'paused');
    api.onNativeEvent({ type: 'playing', session: track.session, track: track.track });
    assert.equal(api.getState().status, 'playing');
    api.onNativeEvent({ type: 'ended', session: track.session, track: track.track });
    await until(() => calls.filter(call => call.op === track.op).length === 2);
    const next = calls.findLast(call => call.op === track.op);
    assert.notEqual(next.track, track.track);
    api.onBookClose();
    assert.equal(calls.at(-1).op, 'close');
    api.onNativeEvent({ type: 'playing', session: track.session, track: next.track });
    assert.equal(api.getState().status, 'idle');
    await turn();
  }
});

test('Android TTS köprüsü ana çerçeve ve kökeni denetler, dosya adını kendisi üretir', () => {
  const dir = 'android/app/src/main/java/io/github/lyldz/varak/';
  const activity = read(dir + 'MainActivity.java');
  const native = read(dir + 'TtsPlaybackBridge.java');
  const service = read(dir + 'TtsPlaybackService.java');
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(activity, /"VarakTtsNative", trustedOrigins,[\s\S]*?!isMainFrame[\s\S]*?!trustedOrigins\.contains\(origin\)[\s\S]*?!isTrustedUrl\(view\.getUrl\(\)\)/);
  assert.match(native, /raw\.length\(\) > MAX_BASE64 \+ 256/);
  assert.match(service, /File\.createTempFile\("clip-", "\.wav", dir\)/);
  assert.doesNotMatch(native + service, /putExtra\(|Log\.[a-z]\(/);
  assert.match(manifest, /android:exported="false" android:foregroundServiceType="mediaPlayback"/);
  assert.match(manifest, /android\.permission\.FOREGROUND_SERVICE_MEDIA_PLAYBACK/);
  assert.match(service, /ServiceInfo\.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK/);
  assert.match(read('wipe.js'), /op: 'wipe'/);
});


const ttsAudioResponse = () => new Response(JSON.stringify({
  candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/l16', data: 'AAAAAA==' } }] } }],
}));

test('#btnTts görünür sayfanın ilk parçasından başlar, görünür konum yoksa index 0a düşer', async () => {
  const texts = ['Birinci paragraf.', 'İkinci paragraf.', 'Üçüncü paragraf.'];
  const section = makeFakeParagraphSection(texts);
  const spoken = [];
  const harness = await readerHarness({
    sections: [{ texts, blocks: section.blocks, doc: section.doc }],
    fetch: (_, { body }) => { spoken.push(JSON.parse(body).contents[0].parts[0].text); return ttsAudioResponse(); },
  });
  harness.setVisibleRange(section.makeRange(1, 0, texts[1].length));
  assert.equal(await harness.api.toggle(), true);
  assert.match(spoken[0], /^İkinci paragraf\./);
  const count = spoken.length;
  await harness.api.toggle();
  assert.equal(harness.api.getState().status, 'paused');
  await harness.api.toggle();
  assert.equal(harness.api.getState().status, 'playing');
  assert.equal(spoken.length, count, 'Aktif oturumda ikinci dokunuş yeniden başlatmamalı');
  harness.api.onBookClose();

  const fallback = [];
  const noVisible = await readerHarness({
    sections: [{ texts, blocks: section.blocks, doc: section.doc }],
    fetch: (_, { body }) => { fallback.push(JSON.parse(body).contents[0].parts[0].text); return ttsAudioResponse(); },
  });
  assert.equal(await noVisible.api.toggle(), true);
  assert.match(fallback[0], /^Birinci paragraf\./);
  noVisible.api.onBookClose();
});

test('seçim menüsünde Buradan dinle vardır ve seçili CFI/paragraftan başlatır', async () => {
  const selBarStart = html.indexOf('<div id="selBar"');
  const selBar = html.slice(selBarStart, html.indexOf('<section id="mAsk"', selBarStart));
  assert.match(selBar, /id="btnListenSel"[^>]*aria-label="Buradan dinle"[^>]*><span data-ic="headphones"[^>]*><\/span>Dinle</);
  assert.match(css, /#selBar\{[^}]*flex-wrap:wrap[^}]*width:max-content;max-width:calc\(100vw - 16px\)/);

  const texts = ['Birinci paragraf.', 'İkinci paragraf.', 'Üçüncü paragraf.'];
  const cfis = ['epubcfi(/6/4!/4/2)', 'epubcfi(/6/4!/4/4)', 'epubcfi(/6/4!/4/6)'];
  const section = makeFakeParagraphSection(texts, cfis);
  const spoken = [];
  const harness = await readerHarness({
    sections: [{ texts, cfis, blocks: section.blocks, doc: section.doc }],
    fetch: (_, { body }) => { spoken.push(JSON.parse(body).contents[0].parts[0].text); return ttsAudioResponse(); },
  });
  harness.setVisibleRange(section.makeRange(0, 0, texts[0].length));
  assert.equal(await harness.api.startFromSelection({
    cfi: cfis[1], text: 'İkinci paragraf.', range: section.makeRange(1, 0, texts[1].length),
  }), true);
  assert.match(spoken[0], /^İkinci paragraf\./);
  assert.equal(await harness.api.startFromSelection({ cfi: cfis[2], text: 'Üçüncü paragraf.' }), true);
  assert.match(spoken[1], /^Üçüncü paragraf\./);
  harness.api.onBookClose();

  const block = app.slice(app.indexOf('function listenFromSelection()'), app.indexOf('async function renderSaved()'));
  const selBarEl = { hidden: false };
  let removed = 0, started = null;
  const win = { VarakTts: { startFromSelection: payload => { started = payload; } } };
  const mock = new Function('$', 'window', 'initial', `let pendingSel = initial; ${block}; return { listenFromSelection };`)(
    id => id === '#btnListenSel' ? {} : selBarEl,
    win,
    {
      cfiRange: cfis[1], text: 'İkinci paragraf.', range: { fake: true },
      win: { getSelection: () => ({ removeAllRanges: () => { removed++; } }) },
    },
  );
  assert.equal(mock.listenFromSelection(), true);
  assert.equal(selBarEl.hidden, true);
  assert.equal(removed, 1);
  assert.equal(started.cfi, cfis[1]);
  assert.equal(started.text, 'İkinci paragraf.');
});

test('açık oynatma varken Buradan dinle eski isteği iptal eder ve yeni parçadan temiz başlar', async () => {
  const texts = ['Birinci paragraf.', 'İkinci paragraf.', 'Üçüncü paragraf.'];
  const cfis = ['epubcfi(/6/4!/4/2)', 'epubcfi(/6/4!/4/4)', 'epubcfi(/6/4!/4/6)'];
  const section = makeFakeParagraphSection(texts, cfis);
  const calls = [];
  const requested = deferred();
  let attempt = 0;
  const harness = await readerHarness({
    sections: [{ texts, cfis, blocks: section.blocks, doc: section.doc }],
    fetch: (_, { body, signal }) => {
      calls.push({ text: JSON.parse(body).contents[0].parts[0].text, signal });
      if (++attempt === 1) {
        return new Promise((resolve, reject) => {
          requested.resolve();
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      }
      return Promise.resolve(ttsAudioResponse());
    },
  });
  const first = harness.api.startFromVisible();
  await requested.promise;
  const second = harness.api.startFromSelection({
    cfi: cfis[2], text: 'Üçüncü paragraf.', range: section.makeRange(2, 0, texts[2].length),
  });
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(await first, false);
  assert.equal(await second, true);
  assert.match(calls[1].text, /^Üçüncü paragraf\./);
  assert.equal(harness.media.length, 1);
  assert.equal(harness.media[0].playing, true);

  assert.equal(await harness.api.startFromSelection({
    cfi: cfis[1], text: 'İkinci paragraf.', range: section.makeRange(1, 0, texts[1].length),
  }), true);
  assert.match(calls[2].text, /^İkinci paragraf\./);
  assert.equal(harness.media[0].playing, false);
  assert.ok(harness.revoked.includes(harness.media[0].url));
  assert.equal(harness.media[1].playing, true);
  harness.api.onBookClose();
});

test('seçim menüsü, dokunuşlar ve diğer seçim düğmeleri korunur', () => {
  const selBarStart = html.indexOf('<div id="selBar"');
  const selBar = html.slice(selBarStart, html.indexOf('<section id="mAsk"', selBarStart));
  for (const [cls, hex] of [['hl-yellow', '#e0b84a'], ['hl-green', '#6bb577'], ['hl-blue', '#639cd9'], ['hl-pink', '#d9789b']]) {
    assert.match(selBar, new RegExp('class="[^"]*hlDot[^"]*' + cls + '[^"]*"[^>]*data-c="' + hex + '"'));
  }
  assert.match(selBar, /id="btnNoteSel"[^>]*>Not</);
  assert.match(selBar, /id="btnAskSel"[^>]*>✦ Sor</);
  assert.match(app, /\$\('#btnNoteSel'\)\.onclick = \(\) => saveSelection/);
  assert.match(app, /\$\('#selBar \.hlDot'\)\.forEach\(b => \(b\.onclick = \(\) => saveSelection/);
  assert.match(app, /function saveSelection\(color, askNote\)/);
  assert.match(app, /takeSelection: \(\) => \{/);
  assert.match(app, /if \(P\(\)\.edgeTap && r < zn\) turn\('p'\)/);
  assert.match(app, /else if \(P\(\)\.edgeTap && r > 1 - zn\) turn\('n'\)/);
  assert.match(app, /document\.body\.classList\.toggle\('chromeOff'\)/);
  assert.match(app, /if \(String\(win && win\.getSelection\(\)\)\.length\) return;/);
  assert.match(read('ask.js'), /\$\('#btnAskSel'\)\.onclick/);
  assert.match(css, /#selBar button:not\(\.hlDot\)\{[^}]*min-height:44px/);
});


test('div paragrafları ve gövde yedeği metin düğümleriyle aynı kaynaktan eşlenir', () => {
  assert.match(bridge, /const PARAS = '[^']*figcaption,div'/);
  assert.match(bridge, /const text = \(block\.textContent \|\| ''\)\.replace\(/);
  assert.doesNotMatch(bridge, /block === doc\.body \? block\.innerText/);
});

test('kilit ekranı medya oturumu kitap, bölüm, süre ve ilerleme bilgisini taşır', () => {
  const service = read('android/app/src/main/java/io/github/lyldz/varak/TtsPlaybackService.java');
  const native = read('android/app/src/main/java/io/github/lyldz/varak/TtsPlaybackBridge.java');
  assert.match(service, /METADATA_KEY_TITLE/);
  assert.match(service, /METADATA_KEY_DISPLAY_SUBTITLE/);
  assert.match(service, /METADATA_KEY_ALBUM_ART, artwork\(\)/);
  assert.match(service, /METADATA_KEY_DISPLAY_ICON, artwork\(\)/);
  assert.match(service, /METADATA_KEY_DURATION/);
  assert.match(service, /chapterOffset \+ trackPositionMs\(\)/);
  assert.match(service, /setState\(state, position, playing \? rate : 0f\)/);
  assert.doesNotMatch(service, /ACTION_SEEK_TO|onSeekTo/);
  assert.match(service, /setContentTitle\(title\)\.setContentText\(text\)\.setLargeIcon\(artwork\(\)\)/);
  assert.match(service, /BitmapFactory\.decodeByteArray/);
  assert.match(service, /options\.inSampleSize/);
  assert.match(service, /player\.getDuration\(\)/);
  assert.match(native, /case "meta":\s+ok = service\.setMeta\(data\.optString\("title"\), data\.optString\("artist"\),/);
  assert.match(ttsJs, /nativeCall\(owner, 'meta', fields\)/);
  assert.match(app, /getChapterTitle: \(\) => \{/);
  assert.match(ttsJs, /artist: Core\.formatTtsMediaSubtitle\(/);
});

test('TTS hata durumunda #ttsRetryBtn son parçadan yeniden dener; hız paneli ve renkli takip korunur', async () => {
  assert.match(ttsJs, /on\('ttsRetryBtn', 'click'/);
  assert.match(ttsJs, /async function retryLast\(\)/);
  assert.match(ttsJs, /const idx = activeIndex >= 0 && activeIndex < playlist\.length \? activeIndex : 0/);
  assert.match(ttsJs, /await playIndex\(idx, true\)/);
  assert.match(ttsJs, /bar\.classList\.toggle\('error', status === 'error'\)/);
  assert.match(ttsJs, /retry: retryLast/);
  // PR #125 hız paneli ve PR #126 renkli takip kutusu/cache sözleşmeleri bozulmadı
  assert.match(css, /#ttsSpeedPanel\{/);
  assert.match(ttsJs, /ttsHighlightColor/);
  assert.match(ttsJs, /audioCache/);

  let attempts = 0;
  const harness = await readerHarness({
    fetch: () => {
      attempts++;
      if (attempts === 1) return new Response('hata', { status: 500 });
      return ttsAudioResponse();
    },
  });
  await harness.api.startFromVisible();
  assert.equal(harness.api.getState().status, 'error');
  assert.equal(harness.api.getState().status === 'error', true);
  assert.equal(await harness.api.retry(), true);
  assert.equal(harness.api.getState().status, 'playing');
  assert.equal(attempts, 2);
  assert.equal(harness.media.length, 1);
  assert.equal(harness.media[0].playing, true);
  harness.api.onBookClose();
});
