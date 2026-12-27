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

test('Gemini bölüm zamanı parça geçişi, ortadan başlatma ve iki yönlü atlamada doğru ofseti kullanır', async () => {
  const { createTtsChapterTimeline, pcm16ToWav } = await core;
  const chunks = ['a'.repeat(140), 'b'.repeat(140), 'c'.repeat(140)];
  const chapter = createTtsChapterTimeline(chunks);
  const wav = seconds => new Blob([pcm16ToWav(new Uint8Array(seconds * 48000))]);
  await chapter.measure(0, wav(10));
  await chapter.measure(1, wav(12));
  await chapter.measure(2, wav(8));
  const start = chapter.snapshot(0);
  const next = chapter.snapshot(1);
  const last = chapter.snapshot(2);
  assert.deepEqual(start, { chapterOffset: 0, chapterDuration: 30000 });
  assert.deepEqual(next, { chapterOffset: 10000, chapterDuration: 30000 });
  assert.deepEqual(last, { chapterOffset: 22000, chapterDuration: 30000 });
  assert.deepEqual(chapter.snapshot(0), start);

  const newChapter = createTtsChapterTimeline(chunks);
  assert.deepEqual(newChapter.snapshot(1), { chapterOffset: 10000, chapterDuration: 30000 });
  await newChapter.measure(1, wav(12));
  assert.equal(newChapter.snapshot(1).chapterOffset, 10000);
  assert.ok(newChapter.snapshot(1).chapterDuration > 30000);
  assert.equal(newChapter.snapshot(0).chapterOffset, 0);
});

test('önbellekteki bölüm parçaları ek sentez olmadan zaman hesabına girer', async () => {
  const { createTtsAudioCache, createTtsChapterTimeline, createTtsPrefetcher, pcm16ToWav } = await core;
  const cache = createTtsAudioCache({ indexedDB: null });
  const chunks = ['a'.repeat(140), 'b'.repeat(140)];
  const wav = seconds => new Blob([pcm16ToWav(new Uint8Array(seconds * 48000))]);
  const options = { chunks, bookId: 'kitap', chapterId: '1', cache, prefetch: 0 };
  await createTtsPrefetcher({ ...options, synthesize: async () => ({ audio: wav(12) }) }).setActiveIndex(0);
  const chapterTimeline = createTtsChapterTimeline(chunks);
  const requests = [];
  const prefetcher = createTtsPrefetcher({ ...options, chapterTimeline, synthesize: async ({ text }) => {
    requests.push(text);
    return { audio: wav(8) };
  } });
  await prefetcher.setActiveIndex(1);
  assert.deepEqual(requests, [chunks[1]]);
  assert.deepEqual(chapterTimeline.snapshot(1), { chapterOffset: 12000, chapterDuration: 20000 });
});

test('dinleme saati yalnızca aktif oynatmayı sayar ve saat sıçramasını atlar', async () => {
  const { createTtsListeningMeter } = await core;
  let time = 0;
  const deltas = [];
  const meter = createTtsListeningMeter({ now: () => time, onDelta: (target, ms) => deltas.push([target, ms]) });
  time += 1000; meter.tick(); // loading
  meter.start('A');
  time += 1200; meter.tick();
  time += 100; meter.stop();
  time += 4400; meter.tick(); // paused
  meter.start('A');
  time += 800; meter.tick();
  time -= 600; meter.tick(); // backward sample
  time += 600; meter.tick(); // no duplicate
  time += 3600000; meter.tick(); // suspended speech
  meter.stop();
  assert.deepEqual(deltas, [['A', 1200], ['A', 100], ['A', 800]]);
});

test('uzun arka plan aralığında yalnızca ilerleyen ses ve gerçek oynatma hızı sayılır', async () => {
  const { createTtsListeningMeter } = await core;
  let time = 0, position = 0, counted = 0;
  const meter = createTtsListeningMeter({ now: () => time, onDelta: (_, ms) => { counted += ms; } });
  meter.start('A', { position: () => position, rate: () => 2 });
  time += 60000; meter.tick();
  time += 60000; position += 4; meter.tick();
  meter.stop();
  time += 3000; meter.tick();
  assert.equal(counted, 2000);
});

test('ses önbelleği otomatik dil ile açık Türkçe sentezi birbirinden ayırır', async () => {
  const { createTtsAudioCache, createTtsPrefetcher } = await core;
  const cache = createTtsAudioCache({ indexedDB: null });
  const languages = [];
  const options = {
    chunks: ['86'], bookId: 'kitap-tr', chapterId: 'bölüm', cache, prefetch: 0,
    synthesize: async ({ languageCode }) => {
      languages.push(languageCode);
      return { audio: new Blob([languageCode || 'auto']) };
    },
  };
  assert.equal((await createTtsPrefetcher(options).setActiveIndex(0)).cacheHit, false);
  const turkish = { ...options, languageCode: 'tr-TR' };
  const first = await createTtsPrefetcher(turkish).setActiveIndex(0);
  assert.equal(first.cacheHit, false);
  assert.equal(await first.audio.text(), 'tr-TR');
  assert.equal((await createTtsPrefetcher(turkish).setActiveIndex(0)).cacheHit, true);
  assert.deepEqual(languages, [undefined, 'tr-TR']);
});
function fakeRange(startNode, startOffset, endNode, endOffset) {
  const point = (node, offset) => [node.__i, offset];
  const cmp = (a, b) => a[0] - b[0] || a[1] - b[1];
  return {
    startContainer: startNode, startOffset, endContainer: endNode, endOffset,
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
  };
}

test('görünür aralık ve metin seçimi TTS parçasına güvenli biçimde eşlenir', async () => {
  const { visibleTtsChunkIndex, selectionTtsChunkIndex } = await core;
  const n0 = { __i: 0 }, n1 = { __i: 1 }, n2 = { __i: 2 };
  const chunks = [
    { text: 'Birinci paragraf.', paraCfi: 'epubcfi(/6/4!/4/2)', sentCfi: 'epubcfi(/6/4!/4/2)', range: fakeRange(n0, 0, n0, 16) },
    { text: 'İkinci paragraf.', paraCfi: 'epubcfi(/6/4!/4/4)', sentCfi: 'epubcfi(/6/4!/4/4)', range: fakeRange(n1, 0, n1, 15) },
    { text: 'Üçüncü paragraf.', paraCfi: 'epubcfi(/6/4!/4/6)', sentCfi: 'epubcfi(/6/4!/4/6)', range: fakeRange(n2, 0, n2, 16) },
  ];
  assert.equal(visibleTtsChunkIndex(chunks, fakeRange(n1, 0, n2, 16)), 1);
  assert.equal(visibleTtsChunkIndex(chunks, fakeRange(n0, 4, n0, 16)), 0);
  assert.equal(visibleTtsChunkIndex(chunks, null), 0);
  assert.equal(visibleTtsChunkIndex(chunks, fakeRange({ __i: 9 }, 0, { __i: 9 }, 1)), 0);
  assert.equal(selectionTtsChunkIndex(chunks, { range: fakeRange(n2, 2, n2, 7) }), 2);
  assert.equal(selectionTtsChunkIndex(chunks, { cfi: 'epubcfi(/6/4!/4/4)', text: 'İkinci' }), 1);
  assert.equal(selectionTtsChunkIndex(chunks, { text: 'Üçüncü paragraf.' }), 2);
  assert.equal(selectionTtsChunkIndex(chunks, { text: 'bulunmayan metin' }), -1);
  assert.equal(selectionTtsChunkIndex([], { text: 'Birinci' }), -1);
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
  assert.deepEqual(fields(Settings.createDefaults(false)), {
    ttsEnabled: false, ttsEngine: 'gemini', ttsModel: 'gemini-3.8-flash-tts',
    ttsVoice: 'Kore', ttsRate: 1, ttsPrefetch: 2, ttsAutoFallback: true, ttsHighlightColor: 'sky', ttsWordHighlight: true,
  });
  assert.deepEqual(fields(Settings.sanitizePrefs({
    ttsEnabled: true, ttsEngine: 'device', ttsModel: 'gemini-3.8-flash-lite-tts',
    ttsVoice: ' Zephyr ', ttsRate: 5, ttsPrefetch: -2, ttsAutoFallback: false,
  })), {
    ttsEnabled: true, ttsEngine: 'device', ttsModel: 'gemini-3.8-flash-lite-tts',
    ttsVoice: 'Zephyr', ttsRate: 2, ttsPrefetch: 0, ttsAutoFallback: false, ttsHighlightColor: 'sky', ttsWordHighlight: true,
  });
  assert.deepEqual(fields(Settings.sanitizePrefs({
    ttsEnabled: 'true', ttsEngine: 'unknown', ttsModel: 'unknown', ttsVoice: '  ',
    ttsRate: 0, ttsPrefetch: 9, ttsAutoFallback: 'false',
  })), {
    ttsEnabled: false, ttsEngine: 'gemini', ttsModel: 'gemini-3.8-flash-tts',
    ttsVoice: 'Kore', ttsRate: 0.5, ttsPrefetch: 3, ttsAutoFallback: true, ttsHighlightColor: 'sky', ttsWordHighlight: true,
  });
  assert.equal(Settings.sanitizePrefs({ ttsVoice: 'Geçersiz', ttsPrefetch: 1.7 }).ttsVoice, 'Kore');
  assert.equal(Settings.sanitizePrefs({ ttsPrefetch: 1.7 }).ttsPrefetch, 2);
});

test('yedekten gelen takip rengi yalnızca dört geçerli değerden biri olabilir', () => {
  for (const color of ['sky', 'fall', 'yellow', 'green', 'unknown', '__proto__', null]) {
    const data = JSON.parse(JSON.stringify({ v: 1, prefs: { ttsHighlightColor: color } }));
    assert.equal(Backup.validate(data), '');
    const expected = ['sky', 'fall', 'yellow', 'green'].includes(color) ? color : 'sky';
    assert.equal(Settings.sanitizePrefs(data.prefs).ttsHighlightColor, expected);
  }
});

test('kelime vurgusu eski yedeklerde açık, geçerli boolean değerler yedekten geri yüklenir', () => {
  for (const value of [undefined, false, true, 'false', 0, null]) {
    const prefs = { ttsWordHighlight: value };
    const data = JSON.parse(JSON.stringify({ v: 1, prefs }));
    assert.equal(Backup.validate(data), '');
    assert.equal(Settings.sanitizePrefs(data.prefs).ttsWordHighlight, value !== false);
  }
  assert.equal(Settings.createDefaults().ttsWordHighlight, true);
});

test('yaklaşık kelime konumu uzunluk, noktalama ve oynatma hızını izler', async () => {
  const { ttsWords, ttsWordAtPosition } = await core;
  const text = 'Bir! İki, Üçü uzundur';
  const words = ttsWords(text);
  assert.deepEqual(words.map(({ start, end }) => text.slice(start, end)), ['Bir', 'İki', 'Üçü', 'uzundur']);
  assert.deepEqual(words.map(word => word.until), [9, 15, 19, 27]);
  const at = (elapsed, rate) => ttsWordAtPosition(words, elapsed * rate, 27);
  assert.equal(at(5, 0.5), words[0]);
  assert.equal(at(5, 1), words[0]);
  assert.equal(at(5, 2), words[1]);
  assert.equal(at(15, 1), words[2]);
  assert.equal(at(27, 1), null);
  assert.equal(ttsWordAtPosition(words, 1, Infinity), null);
});

test('kelime saati durdurulan ve değiştirilen oynatmaların karelerini yoksayar', async () => {
  const { createTtsWordClock } = await core;
  const pending = [];
  const cancelled = [];
  const ticks = [];
  const clock = createTtsWordClock(run => pending.push(run) - 1, id => cancelled.push(id));
  clock.start(() => ticks.push('eski'));
  clock.start(() => ticks.push('yeni'));
  pending[0]();
  pending[1]();
  clock.stop();
  pending[2]();
  assert.deepEqual(ticks, ['eski', 'yeni', 'yeni']);
  assert.deepEqual(cancelled, [0, 2]);
  assert.equal(pending.length, 3);
});

test('medya alt başlığında yazar ve bölüm doğru biçimlenir', async () => {
  const { formatTtsMediaSubtitle } = await core;
  assert.equal(formatTtsMediaSubtitle(' Dan Brown ', '84'), 'Dan Brown · Bölüm 84');
  assert.equal(formatTtsMediaSubtitle('Dan Brown', 'Bölüm 84'), 'Dan Brown · Bölüm 84');
  assert.equal(formatTtsMediaSubtitle('Dan Brown', 'Başlangıç'), 'Dan Brown · Bölüm Başlangıç');
  assert.equal(formatTtsMediaSubtitle('Dan Brown', 'BÖLÜM: Başlangıç'), 'Dan Brown · BÖLÜM: Başlangıç');
  assert.equal(formatTtsMediaSubtitle('', ' 84 '), 'Bölüm 84');
  assert.equal(formatTtsMediaSubtitle('Dan Brown'), 'Dan Brown');
  assert.equal(formatTtsMediaSubtitle(), 'Varak');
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

test('ön tampon hızlı atlamada eski işi iptal eder, pencereyi doldurur ve önbelleği okur', async () => {
  const { createTtsPrefetcher, createTtsAudioCache } = await core;
  const calls = [];
  const cache = createTtsAudioCache({ indexedDB: null });
  let started, finishAbort;
  const didStart = new Promise(resolve => { started = resolve; });
  const options = {
    chunks: ['sıfır', 'bir', 'iki', 'üç', 'dört'], prefetch: 1, cache, bookId: 'b', chapterId: 'c',
    synthesize({ text, signal }) {
      calls.push({ text, signal });
      if (text === 'sıfır') {
        started();
        return new Promise((_, reject) => { finishAbort = () => reject(signal.reason); });
      }
      return Promise.resolve({ audio: new Blob([text]), activeSlot: 1, fallbackUsed: false });
    },
  };
  const prefetcher = createTtsPrefetcher(options);
  const pending = prefetcher.setActiveIndex(0);
  await didStart;
  const next = prefetcher.setActiveIndex(3);
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(calls.length, 1);
  finishAbort();
  assert.equal(await (await next).audio.text(), 'üç');
  assert.equal(await (await prefetcher.setActiveIndex(4)).audio.text(), 'dört');
  assert.deepEqual(calls.map(call => call.text), ['sıfır', 'üç', 'dört']);
  const cached = await createTtsPrefetcher({ ...options, prefetch: 0 }).setActiveIndex(4);
  assert.equal(cached.cacheHit, true);
  assert.equal(await cached.audio.text(), 'dört');
  prefetcher.cancel();
});

test('oynatma iki motoru aynı durum sözleşmesiyle sürer ve eski olayları yok sayar', async () => {
  const { createTtsPlaybackController } = await core;
  const events = [];
  let geminiCallbacks, deviceCallbacks;
  const controller = createTtsPlaybackController({
    onStateChange: state => events.push(state.status),
    gemini: {
      play(callbacks) { geminiCallbacks = callbacks; return { fallbackUsed: true }; },
      pause() {}, resume() {}, stop() {},
    },
    device: { play(callbacks) { deviceCallbacks = callbacks; } },
  });
  assert.equal(controller.getState().status, 'idle');
  assert.match((await controller.play()).fallbackNotice, /yedek/);
  assert.equal((await controller.pause()).status, 'paused');
  assert.equal((await controller.resume()).status, 'playing');
  assert.equal(controller.setEngine('device').status, 'idle');
  assert.ok(geminiCallbacks.signal.aborted);
  await controller.play();
  geminiCallbacks.onError(KEY1);
  assert.equal(controller.getState().status, 'playing');
  deviceCallbacks.onError(KEY2);
  assert.equal(controller.getState().status, 'error');
  assert.doesNotMatch(controller.getState().error, /sahte-test-anahtari/);
  assert.equal(controller.stop().fallbackNotice, '');
  assert.ok(events.includes('loading'));
});
