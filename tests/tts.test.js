'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Settings = require('../settings-core.js');
const Backup = require('../backup-core.js');
const Wipe = require('../data-wipe-core.js');
const core = import('../tts-core.js');
const KEY1 = 'sahte-test-anahtari-1';
const KEY2 = 'sahte-test-anahtari-2';
const PCM = Uint8Array.of(0, 0, 127, 0);

test('ses önbelleği otomatik dil ile açık Türkçe sesi birbirinden ayırır', async () => {
  const { createTtsAudioCache } = await core;
  const cache = createTtsAudioCache({ indexedDB: null });
  const key = { bookId: 'kitap-tr', chapterId: 'bölüm', model: 'm', voice: 'v', chunkHash: 'h' };
  await cache.put(key, new Blob(['auto']));
  assert.equal(await cache.get({ ...key, languageCode: 'tr-TR' }), null);
  await cache.put({ ...key, languageCode: 'tr-TR' }, new Blob(['tr-TR']));
  assert.equal(await (await cache.get(key)).text(), 'auto');
  assert.equal(await (await cache.get({ ...key, languageCode: 'tr-TR' })).text(), 'tr-TR');
});

const jsonResponse = (status, payload) => new Response(JSON.stringify(payload), { status });
const responseAudio = (data = PCM, mimeType = 'audio/L16;codec=pcm;rate=16000') =>
  jsonResponse(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType, data: Buffer.from(data).toString('base64') } }] } }] });

function memoryStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key: index => [...map.keys()][index],
    getItem: name => map.get(name) ?? null,
    setItem: (name, value) => map.set(name, String(value)),
    removeItem: name => map.delete(name),
  };
}

test('TTS varsayılanları, tercih sınırları ve izinli seçenekler', () => {
  const fields = prefs => Object.fromEntries(Object.entries(prefs).filter(([key]) => key.startsWith('tts')));
  const defaults = { ttsModel: 'gemini-3.8-flash-tts', ttsVoice: 'Kore', ttsRate: 1, ttsAutoFallback: true };
  assert.deepEqual(fields(Settings.createDefaults(false)), defaults);
  assert.deepEqual(fields(Settings.sanitizePrefs({
    ttsModel: 'gemini-3.8-flash-lite-tts', ttsVoice: ' Zephyr ', ttsRate: 5, ttsAutoFallback: false,
  })), { ttsModel: 'gemini-3.8-flash-lite-tts', ttsVoice: 'Zephyr', ttsRate: 2, ttsAutoFallback: false });
  assert.deepEqual(fields(Settings.sanitizePrefs({
    ttsModel: 'unknown', ttsVoice: '  ', ttsRate: 0, ttsAutoFallback: 'false',
  })), { ...defaults, ttsRate: 0.5 });
  assert.equal(Settings.sanitizePrefs({ ttsVoice: 'Geçersiz' }).ttsVoice, 'Kore');
});

test('eski kitap seslendirme tercihleri ve dinleme alanları olan yedek yüklenir, alanlar yok sayılır', () => {
  const data = {
    v: 1,
    prefs: { ttsEnabled: true, ttsEngine: 'device', ttsPrefetch: 3, ttsHighlightColor: 'fall', ttsWordHighlight: false, ttsVoice: 'Aoede' },
    books: [{ id: 'kitap', listenSeconds: 'bozuk' }],
    stats: [{ day: '2026-12-27', seconds: 60, listenBooks: { kitap: 12.5 } }],
  };
  assert.equal(Backup.validate(data), '');
  const prefs = Settings.sanitizePrefs(data.prefs);
  assert.equal(prefs.ttsVoice, 'Aoede');
  assert.deepEqual(Object.keys(prefs).filter(key => key.startsWith('tts')).sort(),
    ['ttsAutoFallback', 'ttsModel', 'ttsRate', 'ttsVoice']);
});

test('Gemini isteği dil kodunu yalnız verildiğinde gönderir', async () => {
  const { createGeminiTtsClient } = await core;
  const sent = [];
  const client = createGeminiTtsClient({
    getKeys: () => ({ geminiTtsKey1: KEY1 }),
    fetchImpl: (url, { body }) => { sent.push(JSON.parse(body).generationConfig.speechConfig); return responseAudio(); },
  });
  await client.synthesize({ text: 'Merhaba', languageCode: 'tr-TR' });
  await client.synthesize({ text: 'Hello' });
  assert.equal(sent[0].languageCode, 'tr-TR');
  assert.equal('languageCode' in sent[1], false);
});

test('TTS sırları tercihe yazılmaz, zararlı yedek geri yüklenmez ve silme bunları temizler', async () => {
  const raw = { ttsVoice: 'Aoede', geminiTtsKey1: KEY1, geminiTtsKey2: KEY2 };
  const prefs = Settings.sanitizePrefs(raw);
  assert.equal(prefs.ttsVoice, 'Aoede');
  assert.doesNotMatch(JSON.stringify(prefs), /sahte-test-anahtari|geminiTtsKey/);
  const data = { v: 1, conn: { geminiTtsKey1: KEY1 }, prefs };
  assert.equal(Backup.validate({ v: 1, prefs }), '');
  assert.equal(Backup.validate(data), 'Yedek sesli okuma anahtarı içeriyor');
  await assert.rejects(Backup.restore(data, {}), { message: 'Yedek sesli okuma anahtarı içeriyor' });
  assert.equal(Backup.validate({ books: [{ id: 'book', prefs: raw }] }), 'Yedek sesli okuma anahtarı içeriyor');

  const { createTtsSecretStore } = await core;
  const local = memoryStorage(), session = memoryStorage(), deleted = [];
  await createTtsSecretStore({ sessionStorage: session }).setKeys({ key1: KEY1, key2: KEY2 });
  Wipe.begin(local);
  const result = await Wipe.run({
    local, session, deleteDb: db => deleted.push(db), clearSecrets: () => true, stopNative: () => {},
  });
  assert.equal(result.ok, true);
  assert.equal(session.length, 0);
  assert.deepEqual(deleted, ['varak', 'varak-tts-audio']);
});

test('sır adaptörü Android nesnesinin mevcut alanlarını korur ve oturuma güvenli düşer', async () => {
  const { createTtsSecretStore } = await core;
  const sessionStorage = memoryStorage();
  let native = { geminiKey: 'sor-test' };
  const store = createTtsSecretStore({
    sessionStorage, readSecrets: () => JSON.stringify(native),
    writeSecrets: data => { native = data; return true; },
  });
  assert.equal(await store.setKeys({ key1: KEY1, key2: KEY2 }), 'native');
  assert.deepEqual(native, { geminiKey: 'sor-test', geminiTtsKey1: KEY1, geminiTtsKey2: KEY2 });
  assert.equal(sessionStorage.length, 0);
  const failed = createTtsSecretStore({
    sessionStorage, readSecrets: () => native, writeSecrets: () => { throw new Error(KEY1); },
  });
  assert.equal(await failed.setKeys({ key1: '', key2: ' yedek ' }), 'session');
  assert.equal(sessionStorage.getItem('varak.geminiTtsKey2'), 'yedek');
  const web = createTtsSecretStore({ sessionStorage, readSecrets: () => native, writeSecrets: () => true });
  assert.deepEqual(await web.getKeys(), { key1: '', key2: 'yedek' });
  assert.equal(await store.clear(), 'native');
  assert.equal(native.geminiKey, 'sor-test');
  assert.equal(native.geminiTtsKey1, '');
  assert.equal(native.geminiTtsKey2, '');
  assert.equal(sessionStorage.length, 0);
});

test('Türkçe cümle, kısaltma, tırnak ve paragraf sınırları korunur', async () => {
  const { splitTtsChunks } = await core;
  const source = 'Dr. Özge saat 13.30’da geldi. “Çay hazır mı?” diye sordu.\n\nÇay soğumadan hep birlikte içtiler.';
  assert.deepEqual(splitTtsChunks(source, { minChars: 12, maxChars: 31 }),
    ['Dr. Özge saat 13.30’da geldi.', '“Çay hazır mı?” diye sordu.', 'Çay soğumadan hep birlikte', 'içtiler.']);
  const paragraphs = 'Kısa bir ilk bölüm.\r\n \r\nİkinci paragraf burada. Üçüncü cümle de burada.';
  assert.deepEqual(splitTtsChunks(paragraphs, { minChars: 10, maxChars: 35 }),
    ['Kısa bir ilk bölüm.', 'İkinci paragraf burada.', 'Üçüncü cümle de burada.']);
  assert.deepEqual(splitTtsChunks(' \n  '), []);
  assert.deepEqual(splitTtsChunks('bir'), ['bir']);
  const word = 'a'.repeat(999) + '🦉' + 'ş'.repeat(1000);
  const chunks = splitTtsChunks(word);
  assert.equal(chunks.join(''), word);
  assert.ok(chunks.every(chunk => chunk.length <= 1000 && !/[\uD800-\uDBFF]$/.test(chunk)));
});

test('L16 PCM için RIFF/WAVE alanları ve ses baytları', async () => {
  const { pcm16ToWav } = await core;
  const bytes = Buffer.from(pcm16ToWav(PCM, { sampleRate: 16000, channels: 2 }));
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.readUInt32LE(4), 40);
  assert.equal(bytes.toString('ascii', 8, 16), 'WAVEfmt ');
  assert.equal(bytes.readUInt16LE(20), 1);
  assert.equal(bytes.readUInt16LE(22), 2);
  assert.equal(bytes.readUInt32LE(24), 16000);
  assert.equal(bytes.readUInt32LE(28), 64000);
  assert.equal(bytes.readUInt16LE(32), 4);
  assert.equal(bytes.readUInt16LE(34), 16);
  assert.equal(bytes.toString('ascii', 36, 40), 'data');
  assert.equal(bytes.readUInt32LE(40), PCM.length);
  assert.deepEqual(bytes.subarray(44), Buffer.from(PCM));
  assert.throws(() => pcm16ToWav(Uint8Array.of(1)), /PCM/);
});

for (const [status, message] of [[429, 'rate limit'], [403, 'permission denied'], [401, 'unauthorized'], [400, 'Spending cap exceeded']]) {
  test('Gemini hata durumunda yedek yuva bir kez denenir (' + status + ')', async () => {
    const { createGeminiTtsClient } = await core;
    const calls = [];
    const client = createGeminiTtsClient({
      getKeys: async () => ({ key1: KEY1, key2: KEY2 }),
      fetchImpl: async (url, options) => {
        calls.push({ url, options });
        return calls.length === 1 ? jsonResponse(status, { error: { message: message + ' ' + KEY1 } }) : responseAudio();
      },
    });
    const controller = new AbortController();
    const result = await client.synthesize({ text: 'İlk satır.', voice: 'Leda', signal: controller.signal });
    assert.deepEqual(calls.map(call => call.options.headers['x-goog-api-key']), [KEY1, KEY2]);
    assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent');
    assert.equal(calls[0].options.method, 'POST');
    assert.equal(calls[0].options.redirect, 'error');
    assert.equal(calls[0].options.signal, controller.signal);
    assert.deepEqual(JSON.parse(calls[0].options.body), {
      contents: [{ parts: [{ text: 'İlk satır.' }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Leda' } } } },
    });
    assert.doesNotMatch(calls[0].url + calls[0].options.body, /sahte-test-anahtari/);
    assert.equal(result.activeSlot, 2);
    assert.equal(result.fallbackUsed, true);
    assert.match(result.fallbackNotice, /yedek Gemini/);
    assert.doesNotMatch(JSON.stringify(result), /sahte-test-anahtari/);
    assert.equal(result.audio.type, 'audio/wav');
    assert.equal(new DataView(await result.audio.arrayBuffer()).getUint32(24, true), 16000);
  });
}

test('WAV doğrudan kullanılır ve örnek okuma kısa Türkçe metin gönderir', async () => {
  const { createGeminiTtsClient, synthesizeSample, pcm16ToWav } = await core;
  const wav = pcm16ToWav(PCM);
  let sent;
  const client = createGeminiTtsClient({
    getKeys: () => ({ geminiTtsKey1: KEY1 }),
    fetchImpl: (url, { body }) => { sent = JSON.parse(body); return responseAudio(wav, 'audio/wav'); },
  });
  const result = await synthesizeSample({ client });
  assert.match(sent.contents[0].parts[0].text, /^Merhaba,/);
  assert.equal(result.activeSlot, 1);
  assert.equal(result.fallbackUsed, false);
  assert.deepEqual(new Uint8Array(await result.audio.arrayBuffer()), wav);
});

test('dakikalık 429 ve gerçek kota farklı güvenli uyarılar gösterir', async () => {
  const { createGeminiTtsClient } = await core;
  for (const [apiError, code, message] of [
    [{}, 'rate_limit', /dakikalık istek sınırı.*tekrar dene/],
    [{ message: 'Check your plan and billing details', details: [{ quotaId: 'GenerateRequestsPerMinute', retryDelay: '12s' }] },
      'rate_limit', /dakikalık istek sınırı/],
    [{ details: [{ violations: [{ quotaId: 'GenerateRequestsPerDay' }] }, { retryDelay: '12s' }] },
      'quota', /kotası veya harcama sınırı/],
    [{ message: 'Spending cap exceeded' }, 'quota', /kotası veya harcama sınırı/],
  ]) {
    const client = createGeminiTtsClient({
      getKeys: () => ({ key1: KEY1 }),
      fetchImpl: () => jsonResponse(429, { error: { status: 'RESOURCE_EXHAUSTED', ...apiError } }),
    });
    await assert.rejects(client.synthesize({ text: 'Deneme' }), { code, message });
  }
});

test('yedek anahtar bekleme süresince ilk denenir ve süre veya anahtar değişiminde birincile dönülür', async () => {
  const { createGeminiTtsClient } = await core;
  for (const [message, retryAfter, details, expectedMs] of [
    ['Rate limit', undefined, [], 60000],
    ['Daily limit', undefined, [], 600000],
    ['Rate limit', '4', [], 4000],
    ['Rate limit', new Date(7000).toUTCString(), [], 7000],
    ['Rate limit', undefined, [{ retryDelay: '1.25s' }], 1250],
    ['Rate limit', undefined, [{ retryDelay: { seconds: '2', nanos: 500000000 } }], 2500],
  ]) {
    let now = 0;
    let key2 = KEY2;
    let rejectPrimary = true;
    const calls = [];
    const client = createGeminiTtsClient({
      getKeys: () => ({ key1: KEY1, key2 }),
      now: () => now,
      fetchImpl: (_, { headers }) => {
        const key = headers['x-goog-api-key'];
        calls.push(key);
        if (key !== KEY1 || !rejectPrimary) return responseAudio();
        const headersOut = retryAfter ? { 'Retry-After': retryAfter } : {};
        return new Response(JSON.stringify({ error: { message, details } }), { status: 429, headers: headersOut });
      },
    });
    const synth = () => client.synthesize({ text: 'Paragraf' });
    assert.equal((await synth()).activeSlot, 2);
    now = expectedMs - 1;
    assert.equal((await synth()).activeSlot, 2);
    assert.deepEqual(calls, [KEY1, KEY2, KEY2]);
    now++;
    rejectPrimary = false;
    assert.equal((await synth()).activeSlot, 1);
    rejectPrimary = true;
    assert.equal((await synth()).activeSlot, 2);
    key2 = 'sahte-yeni-yedek';
    assert.equal((await synth()).activeSlot, 2);
    assert.deepEqual(calls.slice(-2), [KEY1, key2]);
    rejectPrimary = false;
    client.resetCooldown();
    assert.equal((await synth()).activeSlot, 1);
  }
});

test('eksik, geçersiz, kapalı yedek ve ağ hataları anahtar veya uzak metin sızdırmaz', async () => {
  const { createGeminiTtsClient } = await core;
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return jsonResponse(403, { error: { message: KEY1 + ' ' + KEY2, details: [{ reason: KEY1 }] } });
  };
  const isSafe = error => {
    assert.doesNotMatch(error.stack + JSON.stringify(error), /sahte-test-anahtari/);
    return true;
  };
  await assert.rejects(createGeminiTtsClient({ getKeys: () => ({}), fetchImpl }).synthesize({ text: 'Metin' }), isSafe);
  assert.equal(calls, 0);
  const client = createGeminiTtsClient({ getKeys: () => ({ key1: KEY1, key2: KEY2 }), fetchImpl });
  await assert.rejects(client.synthesize({ text: 'Metin' }), isSafe);
  assert.equal(calls, 2);
  await assert.rejects(client.synthesize({ text: 'Metin', autoFallback: false }), isSafe);
  assert.equal(calls, 3);
  const network = createGeminiTtsClient({
    getKeys: () => ({ key1: KEY1, key2: KEY2 }), fetchImpl: () => { throw new Error(KEY1); },
  });
  await assert.rejects(network.synthesize({ text: 'Metin' }), isSafe);
  const controller = new AbortController();
  const cancelled = createGeminiTtsClient({
    getKeys: () => ({ key1: KEY1, key2: KEY2 }), fetchImpl: () => {
      controller.abort(KEY1);
      return fetchImpl();
    },
  });
  await assert.rejects(cancelled.synthesize({ text: 'Metin', signal: controller.signal }),
    error => isSafe(error) && error.name === 'AbortError');
  assert.equal(calls, 4);
});

test('ses önbelleği erişim sırasına, giriş sayısına ve bayt sınırına göre tahliye eder', async () => {
  const { createTtsAudioCache } = await core;
  const cache = createTtsAudioCache({ indexedDB: null, maxEntries: 2, maxBytes: 5, now: () => 0 });
  const key = chunkHash => ({ bookId: 'b', chapterId: 'c', model: 'm', voice: 'v', chunkHash });
  const audio = text => new Blob([text], { type: 'audio/wav' });
  await cache.put(key('a'), audio('aa'));
  await cache.put(key('b'), audio('bb'));
  assert.equal(await (await cache.get(key('a'))).text(), 'aa');
  await cache.put(key('c'), audio('ccc'));
  assert.equal(await cache.get(key('b')), null);
  assert.equal(await (await cache.get(key('a'))).text(), 'aa');
  assert.equal(await (await cache.get(key('c'))).text(), 'ccc');
  await cache.put(key('d'), audio('dddd'));
  assert.equal(await cache.get(key('a')), null);
  assert.equal(await cache.get(key('c')), null);
  assert.equal(await cache.put(key('huge'), audio('123456')), false);
  await cache.clear();
  assert.equal(await cache.get(key('d')), null);
});

