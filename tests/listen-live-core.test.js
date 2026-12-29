'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Live = require('../listen-live-core.js');
const Settings = require('../settings-core.js');

test('varsayılan konuşma modu Ekonomik ve listenMode sadece economic|live kabul eder', () => {
  const def = Settings.createDefaults(true);
  assert.equal(def.listenMode, 'economic');
  assert.equal(Settings.sanitizePrefs({}).listenMode, 'economic');
  assert.equal(Settings.sanitizePrefs({ listenMode: 'live' }).listenMode, 'live');
  assert.equal(Settings.sanitizePrefs({ listenMode: 'invalid' }).listenMode, 'economic');
});

test('buildLiveSetup: gemini-live-1, 30 ses, transcription, VAD, compression ve thinkingLevel MINIMAL', () => {
  const { setup } = Live.buildLiveSetup({
    voice: 'Aoede',
    systemPrompt: 'Anlatıcı talimatı',
  });
  assert.equal(setup.model, 'models/gemini-live-1');
  assert.deepEqual(setup.generationConfig.responseModalities, ['AUDIO']);
  assert.equal(setup.generationConfig.speechConfig.languageCode, 'tr-TR');
  assert.equal(setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Aoede');
  assert.deepEqual(setup.generationConfig.thinkingConfig, { thinkingLevel: 'MINIMAL' });
  assert.deepEqual(setup.inputAudioTranscription, {});
  assert.deepEqual(setup.outputAudioTranscription, {});
  assert.equal(setup.realtimeInputConfig.automaticActivityDetection.disabled, false);
  assert.equal(setup.realtimeInputConfig.automaticActivityDetection.prefixPaddingMs, 240);
  assert.equal(setup.realtimeInputConfig.automaticActivityDetection.silenceDurationMs, 750);
  assert.equal(setup.contextWindowCompression.triggerTokens, 20000);
  assert.equal(setup.contextWindowCompression.slidingWindow.targetTokens, 12000);
  assert.deepEqual(setup.sessionResumption, {});
  assert.equal(setup.systemInstruction.parts[0].text, 'Anlatıcı talimatı');

  // Geçersiz ses varsayılan Kore'ye düşer; includeThinking=false thinkingConfig çıkarır.
  const noThink = Live.buildLiveSetup({ voice: 'BilinmeyenSes', includeThinking: false, resumptionHandle: 'h-123' });
  assert.equal(noThink.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Kore');
  assert.equal('thinkingConfig' in noThink.setup.generationConfig, false);
  assert.deepEqual(noThink.setup.sessionResumption, { handle: 'h-123' });
});

test('buildLiveContext: 16.000 karakter tavanı ve katı readLen spoiler kilidi', () => {
  const secretSpoiler = 'SPOILER_SON_BOLUM_KATIL_X';
  const readPart = 'Başlangıç bölümü metni. '.repeat(250) + 'Aktif sahne metni. '.repeat(900);
  const fullText = readPart + ' ' + secretSpoiler;
  const ctx = {
    title: 'Melekler ve Şeytanlar',
    chapter: '42. Bölüm',
    pct: 0.48,
    text: fullText,
    readLen: readPart.length,
  };
  const cast = [
    { id: 'narrator', name: 'Anlatıcı' },
    { id: 'c:langdon', name: 'Robert Langdon', aliases: ['Langdon'] },
    { id: 'c:vetra', name: 'Vittoria Vetra', aliases: ['Vetra'] },
  ];

  const out = Live.buildLiveContext(ctx, cast);
  assert.ok(out.length <= Live.MAX_CONTEXT_CHARS, `Bağlam 16000 karakteri aşmamalı: ${out.length}`);
  assert.ok(!out.includes(secretSpoiler), 'readLen sonrasındaki spoiler metni asla sızmamalı');
  assert.ok(out.includes('Melekler ve Şeytanlar'));
  assert.ok(out.includes('Robert Langdon (Langdon)'));
  assert.ok(out.includes('Vittoria Vetra (Vetra)'));
  assert.ok(out.includes('Aktif sahne metni.'));
});

test('buildLiveSystemPrompt: Anlatıcı 3. şahıs ve karakter 1. şahıs/lakap kuralları', () => {
  const narr = Live.buildLiveSystemPrompt({
    bookTitle: 'Körlük',
    who: 'narrator',
    character: { id: 'narrator', name: 'Anlatıcı' },
    contextText: 'Okunan parça.',
  });
  assert.match(narr, /3\. şahıs/);
  assert.match(narr, /SONRASI KESİNLİKLE YASAK/);
  assert.match(narr, /sorulan soruya doğrudan ve somut cevap ver/);
  assert.match(narr, /slogan, genel geçer edebiyat veya boş dolgu cümleleriyle dolanma/);
  assert.match(narr, /Görevin\/rolün\/fonksiyonun nedir/);
  assert.match(narr, /Anlatıcı'da 3\. şahısla/);
  assert.match(narr, /somut unvanını, görevini, aldığı sorumluluğu ve şu anki eylemini açıkça söyle/);
  assert.match(narr, /ses benzerliğinden dolayı hafif bozuk ya da anlamsız gelirse/);
  assert.match(narr, /asıl soruyu çıkarıp doğrudan ona cevap ver/);
  assert.match(narr, /tek kısa cümleyle soruyu tekrar etmesini iste, asla uydurma yapma/);

  const ch = Live.buildLiveSystemPrompt({
    bookTitle: 'Körlük',
    who: 'c:gizli',
    character: { id: 'c:gizli', name: 'Gölge', nick: true },
    contextText: 'Okunan parça.',
  });
  assert.match(ch, /"Gölge" kişisisin/);
  assert.match(ch, /Gerçek adın ve kimliğin henüz açıklanmadı/);
  assert.match(ch, /sorulan soruya doğrudan ve somut cevap ver/);
  assert.match(ch, /Görevin\/rolün\/fonksiyonun nedir/);
  assert.match(ch, /Anlatıcı'da 3\. şahısla/);
  assert.match(ch, /ses benzerliğinden dolayı hafif bozuk ya da anlamsız gelirse/);
});

test('estimateLiveCost ve formatLiveStatus: usageMetadata ve PCM tahmini doğru hesaplanır', () => {
  const fromUsage = Live.estimateLiveCost({
    usage: { promptTokens: 20000, cachedTokens: 15000, responseTokens: 1000 },
  });
  assert.equal(fromUsage.source, 'usage');
  assert.ok(fromUsage.usd > 0.01 && fromUsage.usd < 0.03);

  const fromBytes = Live.estimateLiveCost({
    elapsedMs: 102000,
    inputBytes: 32000 * 60,
    outputBytes: 48000 * 40,
  });
  assert.equal(fromBytes.source, 'estimate');
  assert.ok(fromBytes.usd > 0.01 && fromBytes.usd < 0.04);

  assert.equal(Live.formatLiveStatus({ elapsedMs: 102000, costUsd: 0.04, state: 'listening' }), 'Canlı · 01:42 · ~$0,04');
  assert.equal(Live.formatLiveStatus({ elapsedMs: 5000, costUsd: 0, state: 'connecting' }), 'Bağlanıyor… · 00:05 · ~$0,00');
  assert.equal(Live.formatLiveStatus({ elapsedMs: 3000, costUsd: 0, state: 'connecting', stage: 'tls' }), 'Bağlanıyor (tls) · 00:03 · ~$0,00');
  assert.equal(Live.formatLiveStatus({ elapsedMs: 4000, costUsd: 0, state: 'connecting', stage: 'setup' }), 'Bağlanıyor (setup) · 00:04 · ~$0,00');
  assert.equal(Live.SILENCE_SLEEP_MS, 40000);
  assert.equal(Live.SETUP_TIMEOUT_MS, 12000);
  assert.deepEqual(Live.LIVE_MODEL_FALLBACKS, [
    'gemini-live-1',
    'gemini-3.1-flash-live-preview',
    'gemini-2.5-flash-native-audio-preview-12-2025',
  ]);
});

test('classifyLiveCloseCode ve nextLiveState: kota, yetki, normal kapanış ve durum geçişleri', () => {
  assert.equal(Live.classifyLiveCloseCode(1000, 'normal'), '');
  assert.equal(Live.classifyLiveCloseCode(401, 'API_KEY_INVALID'), 'auth');
  assert.equal(Live.classifyLiveCloseCode(1008, 'models/gemini-live-1 is not found'), 'no-config');
  assert.equal(Live.classifyLiveCloseCode(1007, 'invalid thinkingConfig'), 'no-config');
  assert.equal(Live.classifyLiveCloseCode(1008, 'API_KEY_INVALID'), 'auth');
  assert.equal(Live.classifyLiveCloseCode(1011, 'RESOURCE_EXHAUSTED'), 'quota');
  assert.equal(Live.classifyLiveCloseCode(429, 'rate limit'), 'quota');
  assert.equal(Live.classifyLiveCloseCode(1006, 'eof'), 'network');

  assert.equal(Live.nextLiveState('idle', 'connect'), 'connecting');
  assert.equal(Live.nextLiveState('connecting', 'ready'), 'listening');
  assert.equal(Live.nextLiveState('listening', 'speak'), 'speaking');
  assert.equal(Live.nextLiveState('speaking', 'interrupt'), 'listening');
  assert.equal(Live.nextLiveState('listening', 'sleep'), 'idle');
  assert.equal(Live.nextLiveState('speaking', 'fail'), 'error');
});

test('buildRefreshRecap: 8 dk tazeleme için son 4 turu özetler', () => {
  const turns = Array.from({ length: 6 }, (_, i) => ({ q: `Soru ${i + 1}`, a: `Yanıt ${i + 1}` }));
  const recap = Live.buildRefreshRecap(turns, 4);
  assert.ok(!recap.includes('Soru 1'));
  assert.ok(recap.includes('Soru 3'));
  assert.ok(recap.includes('Yanıt 6'));
});

test('VarakListenLiveClient: aşama göstergesi (dns->tls->setup->listening) ve setup_timeout güvenli hata akışı', () => {
  const clientFactory = require('../listen-live.js');
  const posted = [];
  let bridgeListener = null;
  const mockRoot = {
    VarakListenLiveCore: Live,
    VarakListenLive: {
      addEventListener(ev, fn) { if (ev === 'message') bridgeListener = fn; },
      postMessage(raw) { posted.push(JSON.parse(raw)); },
    },
    document: { addEventListener() {}, visibilityState: 'visible' },
    addEventListener() {},
  };
  const client = clientFactory(mockRoot);
  const metrics = [];
  const states = [];
  const errors = [];

  assert.equal(client.connect({
    context: { title: 'Test', text: 'Metin', readLen: 5 },
    cast: [],
    who: 'narrator',
    voice: 'Kore',
    callbacks: {
      onMetrics(m) { metrics.push(m.label); },
      onState(s, r) { states.push([s, r]); },
      onError(c, d) { errors.push([c, d]); },
    },
  }), true);

  assert.equal(posted.length, 1);
  const id = posted[0].id;
  bridgeListener({ data: JSON.stringify({ id, type: 'state', state: 'connecting', reason: 'tls' }) });
  bridgeListener({ data: JSON.stringify({ id, type: 'state', state: 'connecting', reason: 'setup' }) });
  bridgeListener({ data: JSON.stringify({ id, type: 'state', state: 'listening' }) });

  assert.ok(metrics.some(l => l.startsWith('Bağlanıyor (tls) · ')));
  assert.ok(metrics.some(l => l.startsWith('Bağlanıyor (setup) · ')));
  assert.ok(metrics.some(l => l.startsWith('Canlı · ')));
  assert.deepEqual(states[states.length - 1], ['listening', '']);

  // Hata iletiminde ws_1008 kısa kodu korunur ve oturum temizlenir.
  bridgeListener({ data: JSON.stringify({ id, type: 'error', code: 'network', detail: 'ws_1008' }) });
  assert.deepEqual(errors, [['network', 'ws_1008']]);
  assert.equal(client.isActive(), false);
});

test('estimateLiveCost sonsuz/negatif girdilerde sonlu negatif-olmayan maliyet döndürür', () => {
  assert.equal(Live.estimateLiveCost({ usage: { responseTokens: Infinity } }).usd, 0);
  const c = Live.estimateLiveCost({
    elapsedMs: Infinity,
    inputBytes: Infinity,
    outputBytes: -Infinity,
    usage: { promptTokens: Infinity, cachedTokens: Infinity, responseTokens: -Infinity },
  });
  assert.ok(Number.isFinite(c.usd) && c.usd >= 0 && !Object.is(c.usd, -0));
});

test('buildLiveContext negatif readLen spoiler sızdırmaz', () => {
  const out = Live.buildLiveContext({ title: 'Kitap', text: 'GIZLI_SON_BOLUM_SPOILER_999 devamı.', readLen: -1 }, []);
  assert.equal(out.includes('GIZLI_SON_BOLUM_SPOILER_999'), false);
});

test('VarakListenLiveClient: onMetrics içinde disconnect edilirse connect mesajı gönderilmez; transkript parçaları birleşir', () => {
  const clientFactory = require('../listen-live.js');
  const posted = [];
  const transcripts = [];
  let bridgeListener = null;
  const mockRoot = {
    VarakListenLiveCore: Live,
    VarakListenLive: {
      addEventListener(ev, fn) { if (ev === 'message') bridgeListener = fn; },
      postMessage(raw) { posted.push(JSON.parse(raw)); },
    },
    document: { addEventListener() {}, visibilityState: 'visible' },
    addEventListener() {},
  };
  const client = clientFactory(mockRoot);
  let first = true;
  const ok = client.connect({
    context: { title: 'Test', text: 'Metin', readLen: 5 },
    cast: [],
    who: 'narrator',
    voice: 'Kore',
    callbacks: {
      onMetrics() { if (first) { first = false; client.disconnect('test'); } },
    },
  });
  assert.equal(ok, false);
  assert.equal(posted.some(m => m.op === 'connect'), false);
  assert.equal(client.isActive(), false);

  assert.equal(client.connect({
    context: { title: 'Test', text: 'Metin', readLen: 5 },
    cast: [],
    who: 'narrator',
    voice: 'Kore',
    callbacks: { onTranscript(t) { transcripts.push(t); } },
  }), true);
  const id = posted.find(m => m.op === 'connect').id;
  bridgeListener({ data: JSON.stringify({ id, type: 'transcript', role: 'model', text: 'Merhaba' }) });
  bridgeListener({ data: JSON.stringify({ id, type: 'transcript', role: 'model', text: ' dünya' }) });
  bridgeListener({ data: JSON.stringify({ id, type: 'transcript', role: 'model', text: '!' }) });
  assert.equal(transcripts[transcripts.length - 1].text, 'Merhaba dünya!');
  client.disconnect('test');
});

test('cleanLiveTranscript: lang:Turkish etiketini temizler, normal Türkçe cümle ve noktalamayı bozmaz', () => {
  assert.equal(Live.cleanLiveTranscript('lang:Turkish langırt'), 'langırt');
  assert.equal(Live.cleanLiveTranscript('lang:Turkish '), '');
  assert.equal(Live.cleanLiveTranscript('lang:Turkish'), '');
  assert.equal(Live.cleanLiveTranscript('Merhaba dünya!'), 'Merhaba dünya!');
  assert.equal(Live.cleanLiveTranscript('  Merhaba   dünya!\nNasılsın?  '), 'Merhaba dünya! Nasılsın?');
  assert.equal(Live.cleanLiveTranscript('Merhaba lang:Turkish dünya!'), 'Merhaba dünya!');
  assert.equal(Live.cleanLiveTranscript('lang:Turkish, merhaba'), ', merhaba');

  const clientFactory = require('../listen-live.js');
  const posted = [];
  const transcripts = [];
  let bridgeListener = null;
  const mockRoot = {
    VarakListenLiveCore: Live,
    VarakListenLive: {
      addEventListener(ev, fn) { if (ev === 'message') bridgeListener = fn; },
      postMessage(raw) { posted.push(JSON.parse(raw)); },
    },
    document: { addEventListener() {}, visibilityState: 'visible' },
    addEventListener() {},
  };
  const client = clientFactory(mockRoot);
  assert.equal(client.connect({
    context: { title: 'Test', text: 'Metin', readLen: 5 },
    cast: [], who: 'narrator', voice: 'Kore',
    callbacks: { onTranscript(t) { transcripts.push(t); } },
  }), true);
  const id = posted.find(m => m.op === 'connect').id;
  bridgeListener({ data: JSON.stringify({ id, type: 'transcript', role: 'user', text: 'lang:Turkish ' }) });
  assert.equal(transcripts.length, 0, 'temizlendikten sonra boş kalan kullanıcı metni balon olarak gönderilmemeli');
  bridgeListener({ data: JSON.stringify({ id, type: 'transcript', role: 'user', text: 'Merhaba' }) });
  bridgeListener({ data: JSON.stringify({ id, type: 'transcript', role: 'user', text: ' dünya' }) });
  bridgeListener({ data: JSON.stringify({ id, type: 'transcript', role: 'user', text: '!' }) });
  assert.equal(transcripts[transcripts.length - 1].text, 'Merhaba dünya!');
  client.disconnect('test');
});

test('VarakListenLiveClient: interrupted yalnız kesilen model yanıtını kapatır, userBuf korunur ve sayaç artar', () => {
  const clientFactory = require('../listen-live.js');
  const posted = [];
  const transcripts = [];
  const turns = [];
  const metrics = [];
  let interruptedCalls = 0;
  let bridgeListener = null;
  const mockRoot = {
    VarakListenLiveCore: Live,
    VarakListenLive: {
      addEventListener(ev, fn) { if (ev === 'message') bridgeListener = fn; },
      postMessage(raw) { posted.push(JSON.parse(raw)); },
    },
    document: { addEventListener() {}, visibilityState: 'visible' },
    addEventListener() {},
  };
  const client = clientFactory(mockRoot);
  assert.equal(client.connect({
    context: { title: 'Test', text: 'Metin', readLen: 5 },
    cast: [], who: 'narrator', voice: 'Kore',
    callbacks: {
      onTranscript(t) { transcripts.push(t); },
      onTurnComplete(t) { turns.push(t); },
      onMetrics(m) { metrics.push(m); },
      onInterrupted() { interruptedCalls++; },
    },
  }), true);
  const id = posted.find(m => m.op === 'connect').id;
  bridgeListener({ data: JSON.stringify({ id, type: 'transcript', role: 'user', text: 'Merhaba nasılsın' }) });
  bridgeListener({ data: JSON.stringify({ id, type: 'transcript', role: 'model', text: 'Yarım cümle' }) });
  bridgeListener({ data: JSON.stringify({ id, type: 'interrupted' }) });
  assert.equal(interruptedCalls, 1);
  assert.deepEqual(turns, [{ q: '', a: 'Yarım cümle', interrupted: true }]);
  assert.equal(metrics.at(-1).interrupted, 1);

  // userBuf korunur: kesinti sonrası yeni kullanıcı sözü öncekiyle birleşmeye devam eder.
  bridgeListener({ data: JSON.stringify({ id, type: 'transcript', role: 'user', text: ' yeni soru' }) });
  assert.equal(transcripts.at(-1).text, 'Merhaba nasılsın yeni soru');
  client.disconnect('test');
});

test('formatLiveStatus kısa model etiketi ve formatUsdTr küçük pozitif maliyet', () => {
  assert.equal(Live.shortModelLabel('gemini-live-1'), 'live-1');
  assert.equal(Live.shortModelLabel('models/gemini-live-1'), 'live-1');
  assert.equal(Live.shortModelLabel('gemini-3.1-flash-live-preview'), '3.1-flash');
  assert.equal(Live.shortModelLabel('gemini-2.5-flash-native-audio-preview-12-2025'), '2.5-audio');
  assert.equal(Live.formatLiveStatus({ elapsedMs: 102000, costUsd: 0.04, state: 'listening', model: 'gemini-live-1' }), 'Canlı · live-1 · 01:42 · ~$0,04');
  assert.equal(Live.formatLiveStatus({ elapsedMs: 102000, costUsd: 0.04, state: 'listening', model: 'gemini-3.1-flash-live-preview' }), 'Canlı · 3.1-flash · 01:42 · ~$0,04');
  assert.equal(Live.formatLiveStatus({ elapsedMs: 102000, costUsd: 0.04, state: 'listening', model: 'gemini-2.5-flash-native-audio-preview-12-2025' }), 'Canlı · 2.5-audio · 01:42 · ~$0,04');
  assert.equal(Live.formatUsdTr(0), '~$0,00');
  assert.equal(Live.formatUsdTr(0.004), '<$0,01');
  assert.equal(Live.formatUsdTr(0.04), '~$0,04');
  assert.equal(Live.formatLiveStatus({ elapsedMs: 5000, costUsd: 0.004, state: 'listening' }), 'Canlı · 00:05 · <$0,01');
});

test('VarakListenLiveClient: kümülatif usage tekrarı çift sayılmaz, ses token ayrımı ve activeModel aktarılır', () => {
  const clientFactory = require('../listen-live.js');
  const posted = [];
  const metrics = [];
  let bridgeListener = null;
  const mockRoot = {
    VarakListenLiveCore: Live,
    VarakListenLive: {
      addEventListener(ev, fn) { if (ev === 'message') bridgeListener = fn; },
      postMessage(raw) { posted.push(JSON.parse(raw)); },
    },
    document: { addEventListener() {}, visibilityState: 'visible' },
    addEventListener() {},
  };
  const client = clientFactory(mockRoot);
  assert.equal(client.connect({
    context: { title: 'Test', text: 'Metin', readLen: 5 },
    cast: [], who: 'narrator', voice: 'Kore',
    callbacks: { onMetrics(m) { metrics.push(m); } },
  }), true);
  const id = posted.find(m => m.op === 'connect').id;
  bridgeListener({ data: JSON.stringify({ id, type: 'state', state: 'listening', activeModel: 'models/gemini-live-1' }) });
  assert.equal(metrics.at(-1).activeModel, 'gemini-live-1');
  assert.match(metrics.at(-1).label, /Canlı · live-1 · /);

  bridgeListener({ data: JSON.stringify({ id, type: 'usage', promptTokens: 20000, cachedTokens: 15000, responseTokens: 1000, audioInputTokens: 100, audioOutputTokens: 800 }) });
  const first = metrics.at(-1).costUsd;
  bridgeListener({ data: JSON.stringify({ id, type: 'usage', promptTokens: 20000, cachedTokens: 15000, responseTokens: 1000, audioInputTokens: 100, audioOutputTokens: 800 }) });
  assert.equal(metrics.at(-1).costUsd, first, 'aynı kümülatif usage tekrarı maliyeti artırmamalı');
  bridgeListener({ data: JSON.stringify({ id, type: 'usage', promptTokens: 21000, cachedTokens: 15000, responseTokens: 1200, audioInputTokens: 150, audioOutputTokens: 950 }) });
  const expected = Live.estimateLiveCost({
    usage: { promptTokens: 21000, cachedTokens: 15000, responseTokens: 1200, audioInputTokens: 150, audioOutputTokens: 950 },
  }).usd;
  assert.ok(Math.abs(metrics.at(-1).costUsd - expected) < 1e-12, 'kümülatif fark doğru hesaplanmalı');
  client.disconnect('test');
});
