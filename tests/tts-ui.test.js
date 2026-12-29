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
  assert.match(card[0], /Gemini TTS · ses ve anahtarlar/);
  assert.match(card[0], /id="orbStTts"/);
  assert.ok(html.includes('<div id="orbSubTts" class="orbSubPanel" hidden></div>'));
  assert.match(app, /tts:\s*\{\s*title:\s*'Sesli Okuma',\s*sub:\s*'Gemini TTS · ses ve anahtarlar'/);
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
  assert.equal(d.ttsModel, 'gemini-3.8-flash-tts');
  assert.equal(d.ttsVoice, 'Kore');
  assert.equal(d.ttsRate, 1);
  assert.equal(d.ttsAutoFallback, true);
  assert.match(html, /id="mTtsSet" class="modal sheet" role="dialog" aria-modal="true" aria-labelledby="ttsSetTitle"/);
  assert.match(app, /TTS_VOICES/);
  assert.match(app, /Flash TTS/);
  assert.match(app, /Flash-Lite TTS/);
  assert.match(app, /data-tts-field="ttsRate" min="0\.5" max="2" step="0\.05"/);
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

test('kitap seslendirme oynatıcısı kaldırıldı; örnek dinleme ve temizlik bağlı kalır', () => {
  assert.doesNotMatch(html, /ttsBar|ttsSpeed|ttsListenTimer|btnTts|btnListenSel|Buradan dinle/);
  assert.doesNotMatch(css, /#ttsBar|#ttsSpeed|#btnTts|#btnListenSel|--tts-|\.ttsColors|\.listen/);
  assert.doesNotMatch(app + bridge, /listenBooks|ttsHighlight|ttsWordHighlight|drawTtsBox|VarakTts\?\.(start|onBook|onScrub|isActive)/);
  assert.match(app, /window\.VarakTtsHost = \{ updateOrbitStatus: \(\) => updateTtsStatusPill\(\) \};/);
  assert.match(ttsJs, /import \* as Core from '\.\/tts-core\.js'/);
  assert.match(ttsJs, /window\.VarakTts = \{ getKeys, getKeysSync, setKeys, clearKeys, playSample, stopSample, onNativeEvent \};/);
});

test('anahtar silme düğmesi 44px dokunma hedefini korur', () => {
  assert.match(css, /\.ttsKeyDel\{[^}]*width:44px;height:44px/);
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
    'exportTextFile', 'dayKey', 'markBackup', 'collectListenVoiceStores', handler)(
    () => buttons, state.conn, state._stripTtsSecrets, async () => [], async () => [], {},
    { all: async store => store === 'stats' ? [{ day: '2026-12-27', listenBooks: { kitap: 12.5 } }] : [] },
    { VarakAskCore: { askBackup: () => ({}) } }, local, (_, __, body) => { exported = body; }, () => '2026-12-27', () => {},
    () => ({}),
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
});

function sampleHarness({ native } = {}) {
  const revoked = [], media = [];
  const win = {
    VarakTtsNative: native,
    VarakSecretBridge: { read: () => ({ geminiTtsKey1: 'sahte' }) },
    fetch: async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [
      { inlineData: { mimeType: 'audio/l16', data: 'AAAAAA==' } },
    ] } }] })),
  };
  class Audio {
    constructor(url) { this.url = url; media.push(this); }
    play() { this.playing = true; return Promise.resolve(); }
    pause() { this.playing = false; }
  }
  return ttsCore.then(core => {
    new Function('Core', 'window', 'URL', 'Audio', ttsJs.replace(/^import[^\n]+\n/, ''))(
      core, win, { createObjectURL: () => 'blob:test-' + (media.length + 1), revokeObjectURL: url => revoked.push(url) }, Audio);
    return { api: win.VarakTts, media, revoked };
  });
}

const settle = () => new Promise(resolve => setTimeout(resolve, 20));

test('web örnek dinleme WAV çalar, durdurunca ObjectURL temizlenir', async () => {
  const { api, media, revoked } = await sampleHarness();
  const statuses = [];
  api.playSample({ ttsRate: 1.5, onStatus: event => statuses.push(event.status) });
  await settle();
  assert.equal(media[0].playing, true);
  assert.equal(media[0].playbackRate, 1.5);
  api.stopSample();
  assert.equal(media[0].playing, false);
  assert.deepEqual(revoked, [media[0].url]);
  assert.deepEqual(statuses, ['loading', 'playing']);
});

test('Android örnek dinleme WAV’ı köprüye verir, eski olayı yok sayar ve bitişte durdurur', async () => {
  const sent = [];
  const native = {
    addEventListener(_, listener) { this.listener = listener; },
    postMessage(raw) {
      const message = JSON.parse(raw);
      sent.push(message);
      this.listener({ data: JSON.stringify({ id: message.id, ok: true }) });
    },
  };
  const { api, media } = await sampleHarness({ native });
  const statuses = [];
  api.playSample({ onStatus: event => statuses.push(event.status) });
  await settle();
  assert.equal(media.length, 0);
  assert.equal(sent[0].op, 'play');
  assert.equal(Buffer.from(sent[0].audio, 'base64').toString('ascii', 0, 4), 'RIFF');
  api.onNativeEvent({ type: 'ended', id: sent[0].id + 100 });
  assert.equal(statuses.at(-1), 'playing');
  api.onNativeEvent({ type: 'ended', id: sent[0].id });
  assert.equal(statuses.at(-1), 'idle');
  assert.equal(sent.at(-1).op, 'stop');
});

test('Android örnek sesi köprüsü ana çerçeve ve kökeni denetler; oynatma servisi ve izinleri yoktur', () => {
  const dir = 'android/app/src/main/java/io/github/lyldz/varak/';
  const activity = read(dir + 'MainActivity.java');
  const native = read(dir + 'TtsSamplePlayer.java');
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(activity, /"VarakTtsNative", trustedOrigins,[\s\S]*?!isMainFrame[\s\S]*?!trustedOrigins\.contains\(origin\)[\s\S]*?!isTrustedUrl\(view\.getUrl\(\)\)/);
  assert.match(native, /raw\.length\(\) > MAX_BASE64 \+ 256/);
  assert.match(native, /new File\(directory, "sample\.wav"\)/);
  assert.doesNotMatch(native, /Log\.[a-z]\(/);
  assert.doesNotMatch(manifest, /FOREGROUND_SERVICE|WAKE_LOCK|TtsPlayback|TTS_SERVICE/);
  assert.match(read('wipe.js'), /op: 'wipe'/);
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

