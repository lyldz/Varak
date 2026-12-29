const test = require('node:test');
const assert = require('node:assert/strict');
const create = require('../listen-io.js');
const L = require('../listen-core.js');
const A = require('../ask-core.js');
const S = require('../settings-core.js');
const core = import('../tts-core.js');

const KEY = 'sahte-gizli-anahtar';
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
const json = (status, body) => new Response(JSON.stringify(body), { status });
const answer = text => json(200, { candidates: [{ content: { parts: [{ text }] } }] });
const speech = () => json(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/l16', data: 'AAAAAA==' } }] } }] });

const storage = (init = {}) => ({
  getItem: k => init[k] ?? null,
  setItem: (k, v) => { init[k] = v; },
  removeItem: k => { delete init[k]; },
});

// Üç bölümlü sahte kitap; CFI "bölüm:başlangıç:son".
function reader(texts) {
  return {
    sectionLinear: i => i >= 0 && i < texts.length,
    cfiSectionIndex: cfi => Number(cfi.split(':')[0]),
    resolveHref: href => ({ index: Number(href), anchor: null }),
    async askSection(i) {
      return {
        text: texts[i],
        offsetOfCfi: (cfi, atEnd) => Number(cfi.split(':')[atEnd ? 2 : 1]),
        offsetOfAnchor: () => 0,
      };
    },
  };
}

function world({ texts = ['Birinci bölüm metni. '.repeat(20), 'İkinci bölüm metni. '.repeat(20)], cfi = '1:0:100', warn = false,
  key = KEY, fetch, local = {}, extra = {} } = {}) {
  const listeners = {};
  const root = {
    VarakListenCore: L, VarakAskCore: A, VarakSettings: S,
    navigator: { onLine: true }, localStorage: storage(local), fetch,
    addEventListener: (type, fn) => { listeners[type] = fn; },
    VarakAskHost: {
      getFv: () => reader(texts), getCur: () => ({ id: 'kitap', title: 'Kitap' }), getView: () => ({ cfi }),
      getToc: () => texts.map((_, i) => ({ href: String(i), label: 'Bölüm ' + (i + 1) })),
      getLocation: () => ({ cfi, pct: 0.5 }), cfg: () => ({ provider: 'gemini', key, base: '', model: '', warn }),
    },
    ...extra,
  };
  return { root, net: create(root), listeners };
}

test('okunan metin ekrandaki sayfanın sonunda biter', async () => {
  const { net } = world();
  const context = await net.collectReadContext();
  assert.match(context.text, /## Bölüm 1[\s\S]*## Bölüm 2/);
  assert.equal(context.chapter, 'Bölüm 2');
  assert.equal(context.readLen, context.text.length);
  assert.ok(context.text.length < 600);
});

test('okunan yerden belirgin ileriye atlanınca metin okuma izine kısaltılır', async () => {
  const texts = ['a'.repeat(300), 'b'.repeat(20000), 'GİZLİ SON '.repeat(100)];
  const local = { 'varak.askRead2.kitap': JSON.stringify({ s: 0, o: 250 }) };
  const { net } = world({ texts, cfi: '2:0:500', warn: true, local });
  const context = await net.collectReadContext();
  assert.equal(context.clipped, true);
  assert.doesNotMatch(context.text, /GİZLİ|bbb/);
  await assert.rejects(world({ texts, cfi: '2:0:500', warn: true }).net.collectReadContext(), { code: 'no-text' });
});

test('regresyon: 40+ bölümlü kitapta %67 (KIRK BİR) kayıtlı konumda eski/eksik askRead2 yüzünden kapak-künyeye kırpılmaz', async () => {
  const titles = ['Kapak', 'Künye', 'İthaf', 'BİRİNCİ KISIM'];
  const texts = [
    'Kiracı — Freida McFadden kapak sayfası.',
    'Yayınevi künye bilgileri ve ISBN.',
    'Sevgili okurlara ithaf.',
    'Birinci Kısım: Blake evin kapısını açtı. '.repeat(20),
  ];
  for (let ch = 1; ch <= 41; ch++) {
    titles.push(ch === 41 ? 'KIRK BİR' : `Bölüm ${ch}`);
    texts.push(
      ch === 41
        ? 'Whitney Cross pembe ojeli üç parmağını masaya vurdu ve Blake hakkında gerçeği fısıldadı. '.repeat(15)
        : `Bölüm ${ch} olayları: Blake ve evdeki ipuçları ilerledi. `.repeat(20),
    );
  }
  // 42. bölüm ileride (spoiler) — kesinlikle modele girmemeli!
  titles.push('KIRK İKİ');
  texts.push('GİZLİ FİNAL SPOILERI: katilin itirafı burada. '.repeat(20));

  const idx41 = titles.indexOf('KIRK BİR'); // 44 (4 ön sayfa + 40 bölüm sonrası)
  const cfi41 = `${idx41}:0:${texts[idx41].length}`;
  // Gerçek cihaz durumu: KOSync/yeni kurulum sonrası cur.cfi Bölüm 41'de (%67),
  // ancak localStorage'daki askRead2 hâlâ 3. spine'da (Birinci Kısım eşiğinde) kalmış!
  const local = { 'varak.askRead2.kiraci': JSON.stringify({ s: 3, o: 250 }) };
  let sentBody = '';
  const { net } = world({
    texts,
    cfi: cfi41,
    warn: true,
    local,
    fetch: async (_, options) => { sentBody = options.body; return answer('Whitney Cross sahnesinde Blake ile ilgili ipucu ortaya çıktı.'); },
    extra: {
      VarakAskHost: {
        getFv: () => reader(texts),
        getCur: () => ({ id: 'kiraci', title: 'Kiracı', cfi: cfi41, pct: 0.67 }),
        getView: () => ({ cfi: cfi41, pct: 0.67 }),
        getToc: () => titles.map((label, i) => ({ href: String(i), label })),
        getLocation: () => ({ cfi: cfi41, pct: 0.67 }),
        noteSection: () => -1,
        cfg: () => ({ provider: 'gemini', key: KEY, base: '', model: '', warn: true }),
      },
    },
  });

  const ctx = await net.collectReadContext();
  assert.equal(ctx.clipped, false, 'kayıtlı cur.cfi (%67) esas alınmalı, kapak/künyeye kırpılmamalı');
  assert.equal(ctx.chapter, 'KIRK BİR');
  assert.match(ctx.text, /Whitney Cross pembe ojeli üç parmağını/);
  assert.match(ctx.text, /Bölüm 20 olayları/);
  assert.doesNotMatch(ctx.text, /GİZLİ FİNAL SPOILERI/, 'okunmayan 42. bölüm sızmamalı');

  // Modele giden istekte de aktif bölüm "KIRK BİR" ve güncel sahne metni yer almalı
  await net.askCharacter({ character: { id: 'narrator' }, question: 'leykin olayı ne?', context: ctx });
  assert.match(sentBody, /KIRK BİR/);
  assert.match(sentBody, /Whitney Cross pembe ojeli üç parmağını/);
  assert.doesNotMatch(sentBody, /GİZLİ FİNAL SPOILERI/);

  // Aynı kitapta kullanıcı gerçekten %67 (cur.cfi) konumundan %95'e (42. bölüme) atlayıp göz atarsa cur.cfi korur!
  const cfi42 = `${idx41 + 1}:0:${texts[idx41 + 1].length}`;
  const textsWithGap = [...texts.slice(0, idx41 + 1), 'A'.repeat(20000), texts[idx41 + 1]];
  const cfiAhead = `${idx41 + 2}:0:${texts[idx41 + 1].length}`;
  const peekWorld = world({
    texts: textsWithGap,
    cfi: cfiAhead,
    warn: true,
    local,
    extra: {
      VarakAskHost: {
        getFv: () => reader(textsWithGap),
        getCur: () => ({ id: 'kiraci', title: 'Kiracı', cfi: cfi41, pct: 0.67 }),
        getView: () => ({ cfi: cfiAhead, pct: 0.95 }),
        getToc: () => [...titles.slice(0, idx41 + 1), 'Ara', 'KIRK İKİ'].map((label, i) => ({ href: String(i), label })),
        getLocation: () => ({ cfi: cfiAhead, pct: 0.95 }),
        noteSection: () => -1,
        cfg: () => ({ provider: 'gemini', key: KEY, base: '', model: '', warn: true }),
      },
    },
  });
  const peekCtx = await peekWorld.net.collectReadContext();
  assert.equal(peekCtx.clipped, true, 'kayıtlı yerin belirgin ilerisine göz atarken cur.cfi sınırında korunmalı');
  assert.equal(peekCtx.chapter, 'KIRK BİR', 'kayıtlı yer olan KIRK BİR korunmalı (kapak/künyeye düşmemeli)');
  assert.doesNotMatch(peekCtx.text, /GİZLİ FİNAL SPOILERI/);
});

test('regresyon: yeni kitapta doğrudan 86. bölüme atlama -> onay öncesi spoiler korunur, confirmJump kalıcı günceller ve geri dönüşte sınır gerilemez', async () => {
  const titles = ['Kapak', 'Künye'];
  const texts = [
    'Melekler ve Şeytanlar — Dan Brown kapak.',
    'Orijinal adı: Angels & Demons. Yayın hakları Altın Kitaplar Yayınevi. Kapak düzeni ve baskı bilgileri. '.repeat(4),
  ];
  for (let ch = 1; ch <= 87; ch++) {
    titles.push(String(ch));
    texts.push(
      ch === 86
        ? 'Bölüm 86: Robert Langdon ve Maximilian Kohler Vatikan arşivindeki sırrı tartıştı. '.repeat(15)
        : ch === 87
          ? 'GİZLİ 87 SPOILER: henüz okunmayan bir sonraki bölüm. '.repeat(15)
          : `Bölüm ${ch}: CERN ve Roma arasındaki kovalamaca sürüyor. `.repeat(15),
    );
  }
  const idxKunye = 1;
  const idx20 = titles.indexOf('20');
  const idx86 = titles.indexOf('86');
  const cfiKunye = `${idxKunye}:0:${texts[idxKunye].length}`;
  const cfi20 = `${idx20}:0:${texts[idx20].length}`;
  const cfi86 = `${idx86}:0:${texts[idx86].length}`;

  const local = {
    'varak.listenCast.melekler': JSON.stringify({
      v: L.CAST_VERSION, n: 350, pct: 0.01, chapter: 'Künye',
      characters: [{ id: 'narrator', name: 'Anlatıcı', gender: 'u' }],
    }),
  };
  let curCfi = cfiKunye;
  let viewCfi = cfi86;
  let viewPct = 0.72;
  const makeWorld = () => world({
    texts,
    cfi: viewCfi,
    warn: true,
    local,
    extra: {
      VarakAskHost: {
        getFv: () => reader(texts),
        getCur: () => ({ id: 'melekler', title: 'Melekler ve Şeytanlar', cfi: curCfi, pct: 0.01 }),
        getView: () => ({ cfi: viewCfi, pct: viewPct }),
        getToc: () => titles.map((label, i) => ({ href: String(i), label })),
        getLocation: () => ({ cfi: viewCfi, pct: viewPct }),
        noteSection: () => -1,
        cfg: () => ({ provider: 'gemini', key: KEY, base: '', model: '', warn: true }),
      },
    },
  });

  // 1. Onay öncesi: 86. bölüm spoilerı sızmaz, künye sınırında kırpılır ve jump bilgisi döner
  const w1 = makeWorld();
  const before = await w1.net.collectReadContext();
  assert.equal(before.clipped, true);
  assert.equal(before.chapter, 'Künye');
  assert.doesNotMatch(before.text, /Maximilian Kohler/);
  assert.ok(before.jump, 'ileri atlama jump bilgisi dönmeli');
  assert.equal(before.jump.s, idx86);
  assert.equal(before.jump.chapter, '86');
  assert.equal(before.jump.pct, 0.72);
  assert.equal(before.jump.savedChapter, 'Künye');

  // 2. "Buradan devam et" (confirmJump): sınır kalıcı kaydedilir, eski cast önbelleği silinir ve 86. bölüm açılır
  const confirmed = await w1.net.confirmJump(before.jump);
  assert.equal(confirmed.clipped, false);
  assert.equal(confirmed.chapter, '86');
  assert.equal(confirmed.pct, 0.72);
  assert.equal(confirmed.jump, undefined);
  assert.match(confirmed.text, /Maximilian Kohler/);
  assert.doesNotMatch(confirmed.text, /GİZLİ 87 SPOILER/);
  assert.equal(local['varak.listenCast.melekler'], undefined, 'eski künye cast önbelleği temizlenmeli');
  assert.deepEqual(JSON.parse(local['varak.listenRead.melekler']), { s: idx86, o: texts[idx86].length });

  // 3. Yeniden açılış (yeni net örneği, aynı localStorage): 86. bölüm korunur, tekrar sormaz
  const reopened = await makeWorld().net.collectReadContext();
  assert.equal(reopened.clipped, false);
  assert.equal(reopened.chapter, '86');
  assert.equal(reopened.jump, undefined);

  // 4. 86 onaylandıktan sonra 20. bölüme geri dönüş: kart çıkmaz, metin 20'de biter, onaylı 86 sınırı gerilemez
  viewCfi = cfi20;
  viewPct = 0.22;
  const back20 = await makeWorld().net.collectReadContext();
  assert.equal(back20.clipped, false);
  assert.equal(back20.chapter, '20');
  assert.equal(back20.jump, undefined);
  assert.doesNotMatch(back20.text, /Maximilian Kohler/, '20. bölüme dönünce 86 spoilerı sızmamalı');
  assert.equal(JSON.parse(local['varak.listenRead.melekler']).s, idx86, 'onaylanan en ileri sınır gerilememeli');

  // 86'ya tekrar dönünce yine onay istemez
  viewCfi = cfi86;
  viewPct = 0.72;
  const back86 = await makeWorld().net.collectReadContext();
  assert.equal(back86.clipped, false);
  assert.equal(back86.jump, undefined);

  // 5. Kayıtlı yer sadece Kapak (<200 karakter) iken doğrudan 86'ya atlama: no-text hatası jump bilgisi taşır, confirmJump çözer
  const freshLocal = {};
  const coverWorld = world({
    texts,
    cfi: cfi86,
    warn: true,
    local: freshLocal,
    extra: {
      VarakAskHost: {
        getFv: () => reader(texts),
        getCur: () => ({ id: 'melekler2', title: 'Melekler ve Şeytanlar', cfi: '0:0:40', pct: 0 }),
        getView: () => ({ cfi: cfi86, pct: 0.72 }),
        getToc: () => titles.map((label, i) => ({ href: String(i), label })),
        getLocation: () => ({ cfi: cfi86, pct: 0.72 }),
        noteSection: () => -1,
        cfg: () => ({ provider: 'gemini', key: KEY, base: '', model: '', warn: true }),
      },
    },
  });
  let caughtErr = null;
  try { await coverWorld.net.collectReadContext(); } catch (e) { caughtErr = e; }
  assert.ok(caughtErr && caughtErr.code === 'no-text' && caughtErr.jump, 'kapakta no-text hatası jump bilgisini taşımalı');
  assert.equal(caughtErr.jump.chapter, '86');
  const unlocked = await coverWorld.net.confirmJump(caughtErr.jump);
  assert.equal(unlocked.clipped, false);
  assert.equal(unlocked.chapter, '86');
  assert.match(unlocked.text, /Maximilian Kohler/);
});

test('soru gerçek rota ile gider; ileri konumdaki geçmiş gönderilmez', async () => {
  let sent;
  const { net } = world({ fetch: async (url, options) => { sent = { url, ...options }; return answer('Ben de oradaydım.'); } });
  const result = await net.askCharacter({
    character: { id: 'narrator' }, question: 'Ne oldu?',
    history: [{ q: 'yakın', a: 'cevap', n: 10 }, { q: 'ileride', a: 'sır', n: 999999 }],
  });
  assert.equal(result.answer, 'Ben de oradaydım.');
  assert.match(sent.url, /generativelanguage\.googleapis\.com/);
  assert.equal(sent.headers['x-goog-api-key'], KEY);
  assert.match(sent.body, /yakın/);
  assert.doesNotMatch(sent.body, /ileride/);
});

test('kişiler cinsiyet uyumlu ses/renk ile döner; eski v1 önbelleği geçersiz sayılır, v2 önbelleği 0 API ile kullanılır', async () => {
  const book = '"Gel," dedi Krista Mars.\n"Olur," dedi Blake Porter.\n'.repeat(8);
  let castCalls = 0;
  const local = {
    // Eski v1 önbelleği (cinsiyetsiz/hatalı erkek sesiyle Krista): v2 ile geçersiz sayılmalı!
    'varak.listenCast.kitap': JSON.stringify({ v: 1, n: 999999, characters: [{ id: 'c:krista-mars', name: 'Krista Mars', voice: 'Charon' }] }),
  };
  const { net } = world({
    texts: [book], cfi: '0:0:999', local,
    fetch: async (_, { body }) => {
      if (/soru yaz/.test(body)) return answer(JSON.stringify({ questions: ['Bir neden?', 'İki neden?', 'Üç neden?'] }));
      castCalls++;
      return answer(JSON.stringify({
        list: [
          { name: 'Krista Mars', gender: 'f', questions: ['“O gece kapıyı neden kilitledin?”', 'Blake ile ne konuştun?'] },
          { name: 'Blake Porter', gender: 'm', questions: ['İşten ayrılınca ne hissettin?'] },
        ],
      }));
    },
  });
  const { characters, context } = await net.fetchCast();
  assert.equal(castCalls, 1, 'eski v1 önbelleği geçersiz sayılmalı ve yeniden çekilmeli');
  assert.deepEqual(characters.map(c => [c.id, c.color > 0]), [['narrator', false], ['c:krista-mars', true], ['c:blake-porter', true]]);
  assert.deepEqual(characters[1].qs, ['O gece kapıyı neden kilitledin?', 'Blake ile ne konuştun?'], 'cast qs yedek soruları temizlenip korunmalı');
  assert.ok(L.FEMALE_VOICES.includes(characters[1].voice), `Krista Mars kadın sesi almalı: ${characters[1].voice}`);
  assert.ok(L.MALE_VOICES.includes(characters[2].voice), `Blake Porter erkek sesi almalı: ${characters[2].voice}`);

  // İkinci çağrı aynı readLen ile v3 önbelleğinden 0 API ile döner ve qs yedeklerini korur
  const again = await net.fetchCast({ context });
  assert.equal(castCalls, 1, 'v3 cast önbelleği 0 ek API çağrısı yapmalı');
  assert.equal(again.cached, true);
  assert.deepEqual(again.characters[1].qs, ['O gece kapıyı neden kilitledin?', 'Blake ile ne konuştun?']);

  // force: true (Yenile düğmesi) önbelleği atlayıp yeniden çeker
  const forced = await net.fetchCast({ context, force: true });
  assert.equal(castCalls, 2, 'force: true önbelleği atlayıp yeniden çekmeli');
  assert.equal(forced.cached, undefined);
  assert.equal((await net.fetchQuestions({ character: characters[1], context })).questions.length, 3);
});

test('regresyon: %10 konumunda yalnız 1 karakter varken %67 konumuna ilerleyince cast yenilenip yeni karakterlerle birleşir', async () => {
  const ch1 = 'Blake Porter yeni eve taşındı. '.repeat(20);
  const ch41 = 'Krista Mars kapıda bekledi. Whitney Cross anahtarı uzattı. Stacie telefon açtı. '.repeat(25);
  const texts = [ch1, ch41];
  let stage = 0;
  let castCalls = 0;
  const local = {};
  const { net } = world({
    texts,
    cfi: '0:0:500',
    local,
    fetch: async () => {
      castCalls++;
      if (stage === 0) return answer(JSON.stringify({ list: [{ name: 'Blake Porter', lead: true, gender: 'm' }] }));
      return answer(JSON.stringify({
        list: [
          { name: 'Krista Mars', gender: 'f' },
          { name: 'Whitney Cross', gender: 'f' },
          { name: 'Stacie', gender: 'f' },
        ],
      }));
    },
    extra: {
      VarakAskHost: {
        getFv: () => reader(texts),
        getCur: () => ({ id: 'kiraci', title: 'Kiracı', cfi: stage === 0 ? '0:0:500' : `1:0:${ch41.length}`, pct: stage === 0 ? 0.1 : 0.67 }),
        getView: () => ({ cfi: stage === 0 ? '0:0:500' : `1:0:${ch41.length}`, pct: stage === 0 ? 0.1 : 0.67 }),
        getToc: () => [{ href: '0', label: 'Bölüm 1' }, { href: '1', label: 'KIRK BİR' }],
        getLocation: () => ({ cfi: stage === 0 ? '0:0:500' : `1:0:${ch41.length}`, pct: stage === 0 ? 0.1 : 0.67 }),
        noteSection: () => -1,
        cfg: () => ({ provider: 'gemini', key: KEY, base: '', model: '', warn: true }),
      },
    },
  });

  const at10 = await net.fetchCast();
  assert.equal(castCalls, 1);
  assert.deepEqual(at10.characters.map(c => c.name), ['Anlatıcı', 'Blake Porter']);

  // %67 konumuna ilerle -> önbellek yenilenir ve Blake + yeni karakterler (Krista, Whitney, Stacie) birleşir!
  stage = 1;
  const at67 = await net.fetchCast();
  assert.equal(castCalls, 2, '%10 -> %67 ilerlemesinde cast yenilenmeli');
  assert.ok(at67.characters.some(c => c.name === 'Blake Porter'));
  assert.ok(at67.characters.some(c => c.name === 'Krista Mars'));
  assert.ok(at67.characters.some(c => c.name === 'Whitney Cross'));
  assert.ok(at67.characters.some(c => c.name === 'Stacie'));
});

test('yapay zekâ hataları sınıflanır, anahtar iletiye girmez ve iptal AbortError kalır', async () => {
  const ask = (options, signal) => world(options).net.askCharacter({ question: 'Soru?', signal });
  await assert.rejects(ask({ key: '' }), { code: 'no-config' });
  await assert.rejects(ask({ extra: { navigator: { onLine: false } } }), { code: 'offline' });
  for (const [status, code] of [[401, 'auth'], [429, 'quota'], [500, 'network']]) {
    await assert.rejects(ask({ fetch: async () => json(status, { error: { message: KEY } }) }),
      error => error.code === code && !error.message.includes(KEY));
  }
  await assert.rejects(ask({ fetch: async () => { throw new Error(KEY); } }),
    error => error.code === 'offline' && !error.message.includes(KEY));
  const control = new AbortController();
  const pending = ask({ fetch: (_, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))) }, control.signal);
  await tick();
  control.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

async function speaking({ fetch, native, local, keys = { key1: 'bir', key2: 'iki' } } = {}) {
  const audios = [], revoked = [];
  class Audio {
    constructor(url) { this.url = url; audios.push(this); }
    async play() { this.playing = true; }
    pause() { this.playing = false; }
  }
  const w = world({ local, fetch, extra: {
    VarakTtsCore: await core, VarakTts: { getKeys: async () => keys }, VarakTtsNative: native, Audio,
    URL: { createObjectURL: () => 'blob:' + (audios.length + 1), revokeObjectURL: url => revoked.push(url) },
  } });
  return { ...w, audios, revoked };
}

test('web seslendirme hız, ses ve tr-TR ile yedek anahtara geçer ve bitince temizlenir', async () => {
  const sent = [];
  const { net, audios, revoked } = await speaking({
    local: { 'varak.prefs': JSON.stringify({ listenSpeed: 1.5 }) },
    fetch: async (_, { headers, body }) => {
      sent.push({ key: headers['x-goog-api-key'], speech: JSON.parse(body).generationConfig.speechConfig });
      return headers['x-goog-api-key'] === 'bir' ? json(429, { error: { message: 'rate limit' } }) : speech();
    },
  });
  const done = net.speakText({ text: '**Merhaba** okur.', voice: 'Puck' });
  await tick();
  assert.equal(audios[0].playbackRate, 1.5);
  audios[0].onended();
  assert.deepEqual(await done, { fallbackUsed: true });
  assert.deepEqual(sent.map(s => s.key), ['bir', 'iki']);
  assert.equal(sent[1].speech.languageCode, 'tr-TR');
  assert.equal(sent[1].speech.voiceConfig.prebuiltVoiceConfig.voiceName, 'Puck');
  assert.deepEqual(revoked, [audios[0].url]);
  // birincil anahtar soğurken doğrudan yedek denenir
  const again = net.speakText({ text: 'Yine.' });
  await tick();
  audios[1].onended();
  await again;
  assert.equal(sent.at(-1).key, 'iki');
});

test('önbellekli kısa klip (ara tepki / karşılama) ikinci çalmada 0 API isteği yapar ve onChunk süresi bildirir', async () => {
  let apiCalls = 0;
  const chunks = [];
  const { net, audios } = await speaking({
    fetch: async () => { apiCalls++; return speech(); },
  });
  const cacheKey = { kind: 'filler', bookId: '_shared', characterId: 'narrator', text: 'Bakıyorum hemen.' };
  const first = net.speakText({ text: 'Bakıyorum hemen.', voice: 'Kore', speed: 1, cacheKey, onChunk: info => chunks.push(info) });
  await tick();
  audios[0].onended();
  const r1 = await first;
  assert.equal(apiCalls, 1);
  assert.equal(r1.cached, false);
  assert.equal(chunks.length, 1);
  assert.ok(chunks[0].durationMs > 0);

  const second = net.speakText({ text: 'Bakıyorum hemen.', voice: 'Kore', speed: 1, cacheKey });
  await tick();
  audios[1].onended();
  const r2 = await second;
  assert.equal(apiCalls, 1, 'aynı ses+metin önbellekten 0 API ile gelmeli');
  assert.equal(r2.cached, true);
});

test('keepPlayingUntilReady ana yanıt sentezlenirken ara tepkiyi kesmez, hazır olunca temiz devralır', async () => {
  let releaseMain;
  let calls = 0;
  const { net, audios } = await speaking({
    fetch: () => {
      calls++;
      if (calls === 1) return Promise.resolve(speech());
      return new Promise(resolve => { releaseMain = () => resolve(speech()); });
    },
  });
  const filler = assert.rejects(net.speakText({ text: 'Bakıyorum hemen.' }), { name: 'AbortError' });
  await tick();
  assert.equal(audios[0].playing, true);
  const main = net.speakText({ text: 'Asıl yanıt burada.', keepPlayingUntilReady: true });
  await tick();
  // Ana yanıt henüz sentezlenirken ara tepki çalmaya devam eder
  assert.equal(audios[0].playing, true);
  releaseMain();
  await filler;
  await tick();
  assert.equal(audios[0].playing, false, 'ana yanıt hazır olunca ara tepki kesilmeli');
  assert.equal(audios[1].playing, true);
  audios[1].onended();
  await main;
});

test('uzun cevaplarda ilk cümle hızlı ilk-ses için ayrı parça olarak başlar ve ikinci parça paralel sentezlenir', async () => {
  const sentTexts = [];
  const { net, audios } = await speaking({
    fetch: async (_, { body }) => {
      sentTexts.push(JSON.parse(body).contents[0].parts[0].text);
      return speech();
    },
  });
  const longReply = 'Whitney Cross o akşam mutfakta bekliyordu ve kimseyi içeri almadı. Ardından üst kattaki odada garip bir ses duyuldu, Blake hızla merdivenlere koştu ve kapının aralık olduğunu fark etti, içerideki ışık hâlâ yanıyordu.';
  const done = net.speakText({ text: longReply });
  await tick();
  assert.equal(sentTexts.length, 2, 'ilk cümle çalarken ikinci parça paralel başlatılmalı');
  assert.equal(sentTexts[0], 'Whitney Cross o akşam mutfakta bekliyordu ve kimseyi içeri almadı.');
  audios[0].onended();
  await tick();
  audios[1].onended();
  await done;
});

test('preloadClip ara tepkiyi arka planda önbelleğe alır; sonraki speakText 0 API ile anında çalar ve 3+ parça paralel ön-hazırlanır', async () => {
  let apiCalls = 0;
  const { net, audios } = await speaking({
    fetch: async () => { apiCalls++; return speech(); },
  });
  const cacheKey = { kind: 'filler', bookId: '_shared', characterId: 'narrator', text: 'Bakıyorum hemen.' };
  const pre = await net.preloadClip({ text: 'Bakıyorum hemen.', voice: 'Kore', cacheKey });
  assert.equal(pre.preloaded, true);
  assert.equal(apiCalls, 1);
  assert.equal(audios.length, 0, 'preload ses çalmamalı');
  assert.ok(net.getCachedClipTexts('Kore').includes('Bakıyorum hemen.'), 'önbellek dizini ön-yüklenen tepkiyi bildirmeli');

  // Aynı klip tekrar preload edilince 0 API
  const pre2 = await net.preloadClip({ text: 'Bakıyorum hemen.', voice: 'Kore', cacheKey });
  assert.equal(pre2.cached, true);
  assert.equal(apiCalls, 1);

  // Ardından speakText çağrıldığında 0 ek API ile hemen çalar
  const play = net.speakText({ text: 'Bakıyorum hemen.', voice: 'Kore', cacheKey });
  await tick();
  audios[0].onended();
  const res = await play;
  assert.equal(res.cached, true);
  assert.equal(apiCalls, 1);

  // 3 parçalık uzun cevapta ilk parça çalarken 2. ve 3. parçalar paralel ön-hazırlanır
  apiCalls = 0;
  const threePart = 'Birinci kısa cümle hemen başlasın diye burada bitiyor. '
    + 'İkinci parça oldukça uzun bir açıklama cümlesi içeriyor ve buradaki olayları adım adım anlatmaya devam ediyor, karakterlerin niyetleri bu sahnede giderek daha belirgin hâle geliyor. '.repeat(2)
    + 'Üçüncü parça ise kitabın son sahnesindeki gerilimi ve karakterler arasındaki yeni çatışmayı sakin bir tonla toparlayarak anlatımı tamamlıyor. '.repeat(2);
  const done3 = net.speakText({ text: threePart });
  await tick();
  assert.ok(apiCalls >= 3, `ilk parça çalarken kalan 2 parça paralel ön-hazırlanmalı (apiCalls=${apiCalls})`);
  for (let i = 1; i < audios.length; i++) { audios[i].onended(); await tick(); }
  while (audios.some(a => a.playing)) {
    const active = audios.find(a => a.playing);
    active.onended();
    await tick();
  }
  await done3;
});

test('seslendirme durdurulunca AbortError döner; yeni oturum eskisini keser; arka planda susar', async () => {
  const { net, audios, listeners } = await speaking({ fetch: async () => speech() });
  const first = assert.rejects(net.speakText({ text: 'Bir.' }), { name: 'AbortError' });
  await tick();
  const second = assert.rejects(net.speakText({ text: 'İki.' }), { name: 'AbortError' });
  await first;
  await tick();
  assert.equal(audios[0].playing, false);
  listeners.pagehide();
  await second;
  assert.equal(audios[1].playing, false);
});

test('seslendirme hataları tts sınıflarıyla döner', async () => {
  const fail = async options => (await speaking(options)).net.speakText({ text: 'Merhaba.' });
  await assert.rejects(fail({ keys: {} }), { code: 'no-config' });
  await assert.rejects(fail({ fetch: async () => json(429, { error: { message: 'daily quota' } }) }), { code: 'tts-quota' });
  await assert.rejects(fail({ fetch: async () => { throw new Error('bir'); } }), { code: 'tts-network' });
  await assert.rejects((await speaking()).net.speakText({ text: ' ' }), { code: 'no-text' });
});

function nativeChannel(reply) {
  const sent = [], handlers = [];
  return {
    sent,
    emit: message => handlers.forEach(handler => handler({ data: JSON.stringify(message) })),
    addEventListener: (_, handler) => handlers.push(handler),
    postMessage(raw) { const message = JSON.parse(raw); sent.push(message); reply?.call(this, message); },
  };
}

test('Android seslendirme WAV köprüsünü kullanır; bitiş, kesinti ve durdurma ayrılır', async () => {
  const native = nativeChannel(function (message) { this.emit({ id: message.id, ok: true }); });
  const { net, audios } = await speaking({ native, fetch: async () => speech() });
  const done = net.speakText({ text: 'Merhaba.', speed: 2 });
  await tick();
  const play = native.sent[0];
  assert.deepEqual([play.op, play.rate, audios.length], ['play', 2, 0]);
  assert.ok(play.id > 1000000);
  assert.equal(Buffer.from(play.audio, 'base64').toString('ascii', 0, 4), 'RIFF');
  net.onNativeEvent({ type: 'ended', id: 1 });
  net.onNativeEvent({ type: 'ended', id: play.id });
  await done;

  const cut = assert.rejects(net.speakText({ text: 'Merhaba.' }), { name: 'AbortError' });
  await tick();
  net.onNativeEvent({ type: 'ended', id: native.sent.at(-1).id, interrupted: true });
  await cut;

  const stopped = assert.rejects(net.speakText({ text: 'Merhaba.' }), { name: 'AbortError' });
  await tick();
  net.stopSpeaking();
  await stopped;
  assert.equal(native.sent.at(-1).op, 'stop');
});

test('native mikrofon sonucu, ara metni, izin reddini ve iptali taşır', async () => {
  const mic = nativeChannel();
  const { net } = world({ extra: { VarakListenMic: mic } });
  assert.equal(net.isMicSupported(), true);
  const partial = [];
  const heard = net.startListening({ onPartial: text => partial.push(text) });
  let id = mic.sent.at(-1).id;
  mic.emit({ id, type: 'partial', text: 'kim' });
  net.stopListening();
  assert.deepEqual(mic.sent.at(-1), { id, op: 'stop' });
  mic.emit({ id, type: 'result', text: ' kim geldi ' });
  assert.deepEqual(await heard, { text: 'kim geldi' });
  assert.deepEqual(partial, ['kim']);

  for (const [message, expected] of [
    [{ type: 'error', code: 'mic-denied' }, { code: 'mic-denied' }],
    [{ type: 'result', text: '' }, { code: 'no-speech' }],
    [{ type: 'error', code: 'cancelled' }, { name: 'AbortError' }],
  ]) {
    const attempt = assert.rejects(net.startListening(), expected);
    mic.emit({ id: mic.sent.at(-1).id, ...message });
    await attempt;
  }

  const cancelled = assert.rejects(net.startListening(), { name: 'AbortError' });
  id = mic.sent.at(-1).id;
  net.cancelListening();
  assert.deepEqual(mic.sent.at(-1), { id, op: 'cancel' });
  await cancelled;

  const control = new AbortController();
  const aborted = assert.rejects(net.startListening({ signal: control.signal }), { name: 'AbortError' });
  control.abort();
  await aborted;
});

test('web konuşma tanıma yedeği; desteklenmiyorsa mic-unsupported', async () => {
  const none = world().net;
  assert.equal(none.isMicSupported(), false);
  await assert.rejects(none.startListening(), { code: 'mic-unsupported' });
  let current;
  class Recognition {
    start() { current = this; }
    stop() { this.onend(); }
    abort() { this.onerror({ error: 'aborted' }); this.onend(); }
  }
  const { net, listeners } = world({ extra: { webkitSpeechRecognition: Recognition } });
  const heard = net.startListening();
  assert.equal(current.lang, 'tr-TR');
  current.onresult({ results: [Object.assign([{ transcript: 'selam' }], { isFinal: true })] });
  net.stopListening();
  assert.deepEqual(await heard, { text: 'selam' });
  const denied = net.startListening();
  current.onerror({ error: 'not-allowed' });
  await assert.rejects(denied, { code: 'mic-denied' });
  const hidden = assert.rejects(net.startListening(), { name: 'AbortError' });
  listeners.pagehide();
  await hidden;
});

test('sohbet deposu host üzerinden temizlenmiş kayıtla çalışır', async () => {
  const saved = new Map();
  const { net } = world({ extra: { VarakListenHost: {
    listThreads: async bookId => [...saved.values()].filter(r => r.bookId === bookId),
    getThread: async id => saved.get(id) || null,
    saveThread: async record => (saved.set(record.id, record), true),
    deleteThread: async id => saved.delete(id),
    clearBookThreads: async () => (saved.clear(), true),
  } } });
  const record = await net.saveThread({ bookId: 'kitap', characterId: 'narrator', turns: [{ q: 'Soru?', a: 'Cevap.', n: 5 }] });
  assert.ok(record.createdAt && record.updatedAt);
  assert.equal(await net.saveThread({}), null);
  assert.equal((await net.listThreads('kitap', { query: 'cevap' })).length, 1);
  assert.equal((await net.getThread(record.id)).characterName, 'Anlatıcı');
  await net.deleteThread(record.id);
  assert.equal((await net.listThreads('kitap')).length, 0);
  assert.equal(await net.clearBookThreads('kitap'), true);
});

test('Android mikrofon köprüsü kökeni denetler; izin, tanıma sorgusu ve arka plan temizliği vardır', () => {
  const read = file => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'android/app/src/main', file), 'utf8');
  const dir = 'java/io/github/lyldz/varak/';
  const activity = read(dir + 'MainActivity.java');
  const mic = read(dir + 'ListenMicBridge.java');
  const player = read(dir + 'TtsSamplePlayer.java');
  const manifest = read('AndroidManifest.xml');
  assert.match(activity, /"VarakListenMic", trustedOrigins,[\s\S]*?!isMainFrame[\s\S]*?!trustedOrigins\.contains\(origin\)[\s\S]*?!isTrustedUrl\(view\.getUrl\(\)\)/);
  assert.match(activity, /if \(ttsSample != null\) ttsSample\.stop\(\)/);
  assert.match(activity, /onPause\(\) \{\s*if \(ttsSample != null\) ttsSample\.stop\(\);\s*if \(listenMic != null\) listenMic\.onPause\(\);/);
  assert.match(mic, /"tr-TR"/);
  assert.match(mic, /isRecognitionAvailable/);
  assert.match(mic, /EXTRA_BIASING_STRINGS/);
  assert.match(mic, /EXTRA_MAX_RESULTS/);
  assert.match(mic, /AudioRecord/);
  assert.match(mic, /VOICE_RECOGNITION/);
  assert.match(mic, /if \(!awaitingPermission && session != 0\) fail\("cancelled"\)/);
  assert.match(player, /AUDIOFOCUS_GAIN_TRANSIENT/);
  assert.doesNotMatch(mic + player, /Log\.[a-z]\(|startForeground/);
  assert.match(manifest, /android\.permission\.RECORD_AUDIO/);
  assert.match(manifest, /<queries>\s*<intent>\s*<action android:name="android\.speech\.RecognitionService"/);
  assert.doesNotMatch(manifest, /<service|FOREGROUND_SERVICE/);
});

test('v5 veritabanı app.js ya da sw.js hangisi önce açarsa açsın v6 olur, veri korunur, listenThreads kurulur', () => {
  const read = file => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', file), 'utf8');
  for (const [file, variable] of [['app.js', 'r'], ['sw.js', 'req']]) {
    const source = read(file);
    assert.ok(source.includes("indexedDB.open('varak', 6)"), file);
    const from = source.indexOf(`${variable}.onupgradeneeded = () => {`);
    const block = source.slice(source.indexOf('{', from) + 1, source.indexOf('\n    };', from));
    const stores = new Map(['books', 'files', 'saved', 'fonts', 'stats', 'sessions', 'askThreads', 'askCatalog']
      .map(name => [name, { rows: ['eski'], indexes: new Set(['bookId']) }]));
    const api = store => ({ indexNames: { contains: n => store.indexes.has(n) }, createIndex: n => store.indexes.add(n) });
    const request = {
      result: {
        objectStoreNames: { contains: name => stores.has(name) },
        createObjectStore(name) {
          assert.equal(stores.has(name), false, name + ' yeniden kurulmamalı');
          const store = { rows: [], indexes: new Set() };
          stores.set(name, store);
          return api(store);
        },
      },
      transaction: { objectStore: name => api(stores.get(name)) },
    };
    const upgrade = new Function(variable, block);
    upgrade(request);
    upgrade(request); // ikinci açan hiçbir şeyi yeniden kurmaz
    assert.deepEqual([...stores.get('listenThreads').indexes], ['bookId'], file);
    assert.deepEqual([...stores.values()].flatMap(store => store.rows), Array(8).fill('eski'), file);
  }
});

test('v107.02: Gemini Audio STT doğrudan AI Studio anahtarlarıyla audio/wav gönderir, 1->2 failover yapar, boş/iptal/offline yönetir', async () => {
  const sent = [];
  const { net } = world({
    // Sohbet DeepSeek proxy kullansa bile STT doğrudan Google AI Studio'ya gider!
    extra: {
      VarakTts: { getKeys: async () => ({ key1: 'ai-studio-1', key2: 'ai-studio-2' }), getKeysSync: () => ({ key1: 'ai-studio-1', key2: 'ai-studio-2' }) },
      VarakAskHost: {
        getFv: () => reader(['Metin']), getCur: () => ({ id: 'k', title: 'Melekler ve Şeytanlar' }), getView: () => ({ cfi: '0:0:5' }),
        getToc: () => [{ href: '0', label: '86' }], getLocation: () => ({ cfi: '0:0:5', pct: 0.5 }),
        cfg: () => ({ provider: 'deepseek', key: 'proxy-code', base: 'https://proxy.example.invalid', model: '', warn: false }),
      },
    },
    fetch: async (url, options) => {
      sent.push({ url, key: options.headers['x-goog-api-key'], body: JSON.parse(options.body) });
      if (options.headers['x-goog-api-key'] === 'ai-studio-1') {
        return json(429, { error: { message: 'rate limit per minute' } });
      }
      return answer('Vetra ile aran nasıl?');
    },
  });

  const res = await net.transcribeAudio({
    audioBase64: 'UklGRg==',
    mimeType: 'audio/wav',
    title: 'Melekler ve Şeytanlar',
    character: { id: 'c:robert-langdon', name: 'Robert Langdon' },
    hints: ['Vittoria Vetra', 'Vetra', 'Robert Langdon'],
  });
  assert.equal(res.text, 'Vetra ile aran nasıl?');
  assert.equal(res.fallbackUsed, true);
  assert.equal(sent.length, 2);
  assert.match(sent[0].url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.doesNotMatch(sent[0].url, /proxy\.example\.invalid/);
  assert.deepEqual(sent.map(s => s.key), ['ai-studio-1', 'ai-studio-2']);
  assert.deepEqual(sent[0].body.contents[0].parts[0].inlineData, { mimeType: 'audio/wav', data: 'UklGRg==' });
  assert.equal(sent[0].body.generationConfig.temperature, 0);
  assert.equal(sent[0].body.generationConfig.maxOutputTokens, 256);

  // Boş/sessizlik çıktısı -> no-speech
  const emptyNet = world({
    extra: { VarakTts: { getKeys: async () => ({ key1: 'ai-studio-1', key2: '' }) } },
    fetch: async () => answer('(sessizlik)'),
  }).net;
  await assert.rejects(emptyNet.transcribeAudio({ audioBase64: 'UklGRg==' }), { code: 'no-speech' });

  // Offline -> offline
  const offNet = world({
    extra: { navigator: { onLine: false }, VarakTts: { getKeys: async () => ({ key1: 'ai-studio-1', key2: '' }) } },
  }).net;
  await assert.rejects(offNet.transcribeAudio({ audioBase64: 'UklGRg==' }), { code: 'offline' });

  // Kullanıcı iptali -> AbortError
  const ctrl = new AbortController();
  const slowNet = world({
    extra: { VarakTts: { getKeys: async () => ({ key1: 'ai-studio-1', key2: '' }) } },
    fetch: (_, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
  }).net;
  const pending = slowNet.transcribeAudio({ audioBase64: 'UklGRg==', signal: ctrl.signal });
  await tick();
  ctrl.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

test('v108.03: Canlı mod hazır soruları AI Studio anahtarlarıyla 1->2 failover yaparak doğrudan çeker', async () => {
  const keys = { geminiTtsKey1: 'ts-1', geminiTtsKey2: 'ts-2' };
  const sent = [];
  const { net } = world({
    key: '',
    extra: { VarakTts: { getKeys: async () => keys, getKeysSync: () => keys } },
    fetch: async (url, options) => {
      sent.push({ url, key: options.headers['x-goog-api-key'], body: JSON.parse(options.body) });
      if (options.headers['x-goog-api-key'] === 'ts-1') return json(401, { error: { message: 'API key not valid' } });
      return answer(JSON.stringify({ questions: ['Vetra neden kaçtı?', 'Langdon ne fark etti?', 'Kohler ne saklıyor?'] }));
    },
  });
  const res = await net.fetchQuestions({});
  assert.equal(res.questions.length, 3);
  assert.deepEqual(sent.map(s => s.key), ['ts-1', 'ts-2']);
  assert.match(sent[0].url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(sent[0].body.generationConfig.responseMimeType, 'application/json');
  assert.ok(sent[0].body.contents[0].parts.some(p => typeof p.text === 'string' && p.text.length > 0));

  // cfg.key reddedilirse önce Varak'a Sor yolu denenir, auth hatasında AI Studio 1->2'ye düşer.
  const sent2 = [];
  const { net: net2 } = world({
    key: 'bad-ask-key',
    extra: { VarakTts: { getKeys: async () => keys } },
    fetch: async (url, options) => {
      sent2.push({ url, key: options.headers['x-goog-api-key'] });
      if (options.headers['x-goog-api-key'] === 'bad-ask-key') return json(401, { error: { message: 'API key not valid' } });
      if (options.headers['x-goog-api-key'] === 'ts-1') return json(401, { error: { message: 'API key not valid' } });
      return answer(JSON.stringify({ questions: ['Langdon neden şaşırdı?', 'Vetra ne söyledi?', 'Kohler ne planlıyor?'] }));
    },
  });
  const res2 = await net2.fetchQuestions({});
  assert.equal(res2.questions.length, 3);
  assert.deepEqual(sent2.map(s => s.key), ['bad-ask-key', 'ts-1', 'ts-2']);
});

test('v108.04: fetchCast, cfg.key yokken ya da reddedilirken VarakTts 1->2 failover ile kişileri getirir; Yenile ve Tekrar dene çalışır', async () => {
  const book = '"Gel," dedi Krista Mars.\n"Olur," dedi Blake Porter.\n"Bekle," dedi Whitney Cross.\n'.repeat(8);
  const keys = { geminiTtsKey1: 'ts-1', geminiTtsKey2: 'ts-2' };
  const castBody = list => JSON.stringify({ list });
  const listings = [
    [{ name: 'Krista Mars', gender: 'f', greet: 'Hoş geldin.', questions: ['Kapıyı neden kilitledin?'] }, { name: 'Blake Porter', gender: 'm' }],
    [{ name: 'Krista Mars', gender: 'f' }, { name: 'Whitney Cross', gender: 'f' }],
  ];
  const castWorld = (cfgKey, { failBoth = false, recover = { value: false } } = {}) => {
    const sent = [];
    const local = {};
    const state = { round: 0, failBoth };
    const w = world({
      texts: [book], cfi: '0:0:999', key: cfgKey, local,
      extra: { VarakTts: { getKeys: async () => keys, getKeysSync: () => keys } },
      fetch: async (url, options) => {
        const key = options.headers['x-goog-api-key'];
        const body = JSON.parse(options.body);
        sent.push({ url, key, body });
        if (failBoth && !recover.value) return json(401, { error: { message: 'API key not valid' } });
        if (key === 'ts-2') {
          const list = listings[Math.min(state.round++, listings.length - 1)];
          return answer(castBody(list));
        }
        return json(401, { error: { message: 'API key not valid' } });
      },
    });
    return { ...w, net: w.net, sent, local, state, recover };
  };

  // 1. cfg.key yok: doğrudan ts-1 (401) -> ts-2 (200)
  const w1 = castWorld('');
  const first = await w1.net.fetchCast();
  assert.deepEqual(first.characters.map(c => c.name), ['Anlatıcı', 'Krista Mars', 'Blake Porter']);
  assert.deepEqual(w1.sent.map(s => s.key), ['ts-1', 'ts-2']);
  assert.match(w1.sent[0].url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(w1.sent[0].body.generationConfig.responseMimeType, 'application/json');
  assert.equal(w1.sent[0].body.generationConfig.maxOutputTokens, 8192);
  assert.deepEqual(w1.sent[0].body.generationConfig.thinkingConfig, { thinkingLevel: 'MINIMAL' });
  const castPrompt = w1.sent[0].body.contents[0].parts.map(p => p?.text || '').join('\n');
  assert.doesNotMatch(castPrompt, /JSON dizi döndür/, 'çelişkili yalnız dizi talimatı kalmamalı');
  assert.match(castPrompt, /\{"list":\[\.\.\.\],"narrator":\{\.\.\.\}\}/);

  // 2. Önbellek 0 ek API; Yenile (force: true) yeniden çeker ve listeyi günceller
  const cached = await w1.net.fetchCast({ context: first.context });
  assert.equal(cached.cached, true);
  assert.equal(w1.sent.length, 2, 'önbellekten dönünce ek istek gitmemeli');
  const refreshed = await w1.net.fetchCast({ context: first.context, force: true });
  assert.equal(refreshed.cached, undefined);
  assert.deepEqual(refreshed.characters.map(c => c.name), ['Anlatıcı', 'Krista Mars', 'Whitney Cross']);
  assert.deepEqual(w1.sent.slice(2).map(s => s.key), ['ts-1', 'ts-2']);
  assert.equal(JSON.parse(w1.local['varak.listenCast.kitap']).characters.some(c => c.name === 'Whitney Cross'), true);

  // 3. cfg.key reddedilir (401): önce Varak'a Sor yolu, auth hatasında AI Studio ts-1 -> ts-2
  const w2 = castWorld('bad-cfg-key');
  const fromBadConfig = await w2.net.fetchCast();
  assert.deepEqual(fromBadConfig.characters.map(c => c.name), ['Anlatıcı', 'Krista Mars', 'Blake Porter']);
  assert.deepEqual(w2.sent.map(s => s.key), ['bad-cfg-key', 'ts-1', 'ts-2']);

  // 4. Tekrar dene: iki anahtar da reddedilince cast yazılmaz; anahtar düzelince force: true ile dolar
  const w3 = castWorld('', { failBoth: true });
  await assert.rejects(w3.net.fetchCast(), error => error.code === 'auth' && !error.message.includes('ts-1'));
  assert.equal(w3.local['varak.listenCast.kitap'], undefined, 'başarısız istekte cast önbelleğe yazılmamalı');
  w3.state.failBoth = false;
  w3.recover.value = true;
  const retried = await w3.net.fetchCast({ force: true });
  assert.deepEqual(retried.characters.map(c => c.name), ['Anlatıcı', 'Krista Mars', 'Blake Porter']);
  assert.deepEqual(w3.sent.slice(-2).map(s => s.key), ['ts-1', 'ts-2']);
});

test('v108.04: askCharacter da cfg.key yokken/reddedilirken VarakTts 1->2 failover ile yanıtlar', async () => {
  const keys = { key1: 'ts-1', key2: 'ts-2' };
  const sent = [];
  const { net } = world({
    key: 'bad-ask-key',
    extra: { VarakTts: { getKeys: async () => keys } },
    fetch: async (url, options) => {
      sent.push({ url, key: options.headers['x-goog-api-key'], body: JSON.parse(options.body) });
      if (options.headers['x-goog-api-key'] === 'ts-2') return answer('Bahçede eski bir anahtar vardı.');
      return json(401, { error: { message: 'API key not valid' } });
    },
  });
  const res = await net.askCharacter({ character: { id: 'narrator' }, question: 'Bahçede ne vardı?' });
  assert.equal(res.answer, 'Bahçede eski bir anahtar vardı.');
  assert.deepEqual(sent.map(s => s.key), ['bad-ask-key', 'ts-1', 'ts-2']);
  assert.match(sent[0].url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(sent[0].body.generationConfig.responseMimeType, undefined);
  assert.deepEqual(sent[2].body.generationConfig.thinkingConfig, { thinkingLevel: 'MINIMAL' });

  // Hiç anahtar yoksa hata kodu korunur
  await assert.rejects(world({ key: '' }).net.askCharacter({ question: 'Soru?' }), { code: 'no-config' });
});

test('v107.02: hibrit startListening audio->Gemini STT, audio-unavailable->device yedeği, n-best seçimi ve web maxAlternatives=5', async () => {
  const mic = nativeChannel();
  const events = [];
  const { net } = world({
    extra: {
      VarakListenMic: mic,
      VarakTts: { getKeys: async () => ({ key1: 'ai-1', key2: '' }), getKeysSync: () => ({ key1: 'ai-1', key2: '' }) },
    },
    fetch: async () => answer('Vetra ile aran nasıl?'),
  });
  const heard = net.startListening({
    hints: ['Vittoria Vetra', 'Vetra'],
    context: { title: 'Melekler ve Şeytanlar', chapter: '86' },
    onMode: m => events.push(['mode', m]),
    onRms: l => events.push(['rms', l]),
    onTranscribing: () => events.push(['transcribing']),
  });
  const startMsg = mic.sent.at(-1);
  assert.equal(startMsg.mode, 'audio');
  assert.deepEqual(startMsg.hints, ['Vittoria Vetra', 'Vetra']);
  mic.emit({ id: startMsg.id, type: 'rms', level: 0.42 });
  mic.emit({ id: startMsg.id, type: 'audio', mimeType: 'audio/wav', data: 'UklGRg==' });
  assert.deepEqual(await heard, { text: 'Vetra ile aran nasıl?' });
  assert.deepEqual(events, [['mode', 'audio'], ['rms', 0.42], ['transcribing']]);

  // audio-unavailable gelirse sessizce device moduna düşer ve n-best seçimi çalışır
  const fallbackModes = [];
  const fallbackHeard = net.startListening({
    hints: ['Vittoria Vetra', 'Vetra'],
    onMode: m => fallbackModes.push(m),
  });
  const firstAudioId = mic.sent.at(-1).id;
  mic.emit({ id: firstAudioId, type: 'error', code: 'audio-unavailable' });
  const deviceStart = mic.sent.at(-1);
  assert.equal(deviceStart.mode, 'device');
  mic.emit({ id: deviceStart.id, type: 'result', text: 'metre ile aran nasıl', results: ['metre ile aran nasıl', 'Vetra ile aran nasıl'], scores: [0.8, 0.75] });
  assert.deepEqual(await fallbackHeard, { text: 'Vetra ile aran nasıl', fallbackUsed: true });
  assert.deepEqual(fallbackModes, ['audio', 'device']);

  // Çevrimdışı veya anahtarsızken doğrudan device modu açılır
  const offlineMic = nativeChannel();
  const offlineNet = world({
    extra: {
      navigator: { onLine: false },
      VarakListenMic: offlineMic,
      VarakTts: { getKeys: async () => ({ key1: 'ai-1', key2: '' }), getKeysSync: () => ({ key1: 'ai-1', key2: '' }) },
    },
  }).net;
  const offHeard = offlineNet.startListening({ hints: ['Vetra'] });
  assert.equal(offlineMic.sent.at(-1).mode, 'device');
  offlineMic.emit({ id: offlineMic.sent.at(-1).id, type: 'result', text: 'Vetra kim' });
  assert.deepEqual(await offHeard, { text: 'Vetra kim' });

  // Web SpeechRecognition maxAlternatives=5 ve n-best seçimi
  let webRec;
  class WebRec {
    start() { webRec = this; }
    stop() { this.onend(); }
    abort() { this.onerror({ error: 'aborted' }); this.onend(); }
  }
  const webNet = world({ extra: { webkitSpeechRecognition: WebRec } }).net;
  const webHeard = webNet.startListening({ hints: ['Vittoria Vetra', 'Vetra'] });
  assert.equal(webRec.maxAlternatives, 5);
  webRec.onresult({
    results: [Object.assign([
      { transcript: 'metre ile aran nasıl', confidence: 0.8 },
      { transcript: 'Vetra ile aran nasıl', confidence: 0.76 },
    ], { isFinal: true })],
  });
  webRec.stop();
  assert.deepEqual(await webHeard, { text: 'Vetra ile aran nasıl' });
});

test('v107.05: MainActivity köprü kaydı ilk loadUrl öncesindedir; TtsSamplePlayer View.performHapticFeedback kullanır ve listen-io teşhis durumunu doğru raporlar', async () => {
  // 1. Android native köprüde ayrı op: 'haptic' gönderilir; play() kendi başına haptic göndermez
  const native = nativeChannel(function (message) {
    if (message.op === 'haptic') this.emit({ id: message.id, ok: true, source: 'view', reason: 'ok' });
    else this.emit({ id: message.id, ok: true });
  });
  const { net } = await speaking({ native, fetch: async () => speech() });
  assert.deepEqual(net.getHapticDiag(), { bridge: true, last: null });
  assert.equal(await net.triggerHaptic(), true);
  assert.equal(native.sent.at(-1).op, 'haptic');
  assert.deepEqual(net.getHapticDiag(), {
    bridge: true,
    last: { ok: true, source: 'view', reason: 'ok', bridge: true },
  });

  const chunks = [];
  const longReply = 'İlk cümle hemen başlasın diye burada bitiyor ve yeterince uzun. İkinci cümle ise devamında ayrı bir parça olarak okunup gidiyor, karakterlerin konuşması burada tamamlanıyor ve detayları aktarıyor.';
  const done = net.speakText({ text: longReply, onChunk: info => chunks.push(info) });
  await tick();
  // İlk parça oynarken play mesajı haptic içermez
  const firstPlay = native.sent.find(m => m.op === 'play');
  assert.ok(firstPlay && firstPlay.haptic === undefined);
  assert.equal(chunks[0]?.index, 0);
  net.onNativeEvent({ type: 'ended', id: firstPlay.id });
  await tick();
  const secondPlay = native.sent.filter(m => m.op === 'play')[1];
  if (secondPlay) {
    net.onNativeEvent({ type: 'ended', id: secondPlay.id });
  }
  await done;
  assert.equal(native.sent.filter(m => m.op === 'haptic').length, 1, 'speakText kendi başına ekstra haptic göndermemeli');

  // 2. Native köprü view_false döndürürse sistem ayarına saygı gösterilir (navigator.vibrate zorlanmaz) ve reason: view_false raporlanır
  const blockedVibrated = [];
  const blockedNative = nativeChannel(function (message) {
    this.emit({ id: message.id, ok: false, source: 'view', reason: 'view_false' });
  });
  const blockedNet = world({
    extra: {
      VarakTtsNative: blockedNative,
      navigator: { onLine: true, vibrate: ms => { blockedVibrated.push(ms); return true; } },
    },
  }).net;
  assert.equal(await blockedNet.triggerHaptic(), false);
  assert.equal(blockedNative.sent.at(-1).op, 'haptic');
  assert.deepEqual(blockedVibrated, [], 'native view_false sistem engelinde web vibrate zorlanmamalı');
  assert.deepEqual(blockedNet.getHapticDiag(), {
    bridge: true,
    last: { ok: false, source: 'view', reason: 'view_false', bridge: true },
  });

  // 3. Native köprü no_view döndürürse reason: no_view raporlanır
  const noViewNative = nativeChannel(function (message) {
    this.emit({ id: message.id, ok: false, source: 'none', reason: 'no_view' });
  });
  const noViewNet = world({ extra: { VarakTtsNative: noViewNative } }).net;
  assert.equal(await noViewNet.triggerHaptic(), false);
  assert.deepEqual(noViewNet.getHapticDiag(), {
    bridge: true,
    last: { ok: false, source: 'none', reason: 'no_view', bridge: true },
  });

  // 4. Web PWA fallback: native köprü yoksa navigator.vibrate(45) ve reason: no_bridge
  const vibrated = [];
  const webNet = world({ extra: { navigator: { onLine: true, vibrate: ms => { vibrated.push(ms); return true; } } } }).net;
  assert.deepEqual(webNet.getHapticDiag(), { bridge: false, last: null });
  assert.equal(webNet.triggerHaptic(), true);
  assert.deepEqual(vibrated, [45]);
  assert.deepEqual(webNet.getHapticDiag(), {
    bridge: false,
    last: { ok: true, source: 'web', reason: 'no_bridge', bridge: false },
  });

  // 5. MainActivity.java köprü kayıt sırası ve TtsSamplePlayer.java View.performHapticFeedback statik doğrulaması
  const fs = require('node:fs');
  const p = require('node:path');
  const mainActivity = fs.readFileSync(p.join(__dirname, '..', 'android/app/src/main/java/io/github/lyldz/varak/MainActivity.java'), 'utf8');
  const player = fs.readFileSync(p.join(__dirname, '..', 'android/app/src/main/java/io/github/lyldz/varak/TtsSamplePlayer.java'), 'utf8');

  const loadStart = mainActivity.indexOf('protected void load()');
  assert.ok(loadStart >= 0, 'MainActivity.load() override edilmeli');
  const loadBody = mainActivity
    .slice(loadStart, mainActivity.indexOf('private void installNativeBridge()', loadStart))
    .replace(/\/\/[^\n]*/g, '');
  const preInstallIdx = loadBody.indexOf('installNativeBridge(preBridgeWebView);');
  const superLoadIdx = loadBody.indexOf('super.load();');
  assert.ok(preInstallIdx >= 0 && superLoadIdx > preInstallIdx, 'köprü kaydı super.load() öncesinde yapılmalı');
  assert.match(mainActivity, /findViewById\(com\.getcapacitor\.android\.R\.id\.webview\)/);
  assert.match(mainActivity, /if \(wv == null \|\| wv == bridgedWebView\) return;/, 'çift kayıt engeli korunmalı');
  assert.match(mainActivity, /CapConfig\.loadDefault\(this\)/, 'super.load() öncesi güvenilen köken hesaplanmalı');
  assert.match(mainActivity, /if \(!isMainFrame \|\| reply == null \|\| origin == null \|\| !trustedOrigins\.contains\(origin\)/);

  assert.match(player, /"haptic"\.equals\(op\)/);
  assert.match(player, /performHapticFeedback\(constant\)/);
  assert.match(player, /Build\.VERSION_CODES\.R/);
  assert.match(player, /HapticFeedbackConstants\.CONFIRM/);
  assert.match(player, /HapticFeedbackConstants\.VIRTUAL_KEY/);
  assert.match(player, /Looper\.myLooper\(\) == Looper\.getMainLooper\(\)/);
  assert.match(player, /target == null \|\| !target\.isAttachedToWindow\(\)/);
  assert.match(player, /"no_view"/);
  assert.match(player, /"view_false"/);
  assert.doesNotMatch(player, /\bVibrator\b|VibratorManager|VibrationAttributes|VibrationEffect|USAGE_NOTIFICATION|USAGE_ALARM/,
    'sistem ayarına saygı için otomatik Vibrator/USAGE fallback kullanılmamalı');
});

test('Aşama 1: kişi ve Anlatıcı sesleri legacy kilitlenir; force, cinsiyet değişimi ve okuma ilerlemesi sesi değiştirmez', async () => {
  const book = '"Gel," dedi Krista Mars.\n"Olur," dedi Blake Porter.\n'.repeat(8);
  let round = 0;
  const local = {};
  const { net } = world({
    texts: [book], cfi: '0:0:999', local,
    fetch: async () => {
      round++;
      return answer(JSON.stringify({
        list: round === 1
          ? [{ name: 'Krista Mars', gender: 'f', greet: 'Merhaba.' }, { name: 'Blake Porter', gender: 'm' }]
          : [{ name: 'Krista Mars', gender: 'm', greet: 'Merhaba.' }, { name: 'Blake Porter', gender: 'f' }],
      }));
    },
  });
  const first = await net.fetchCast();
  const store = JSON.parse(local['varak.listenVoices.kitap']);
  assert.deepEqual(Object.keys(store.voices).sort(), ['c:blake-porter', 'c:krista-mars', 'narrator']);
  assert.equal(store.voices.narrator.voice, 'Kore');
  assert.equal(store.voices.narrator.src, 'legacy');
  assert.equal(store.voices['c:krista-mars'].src, 'legacy');
  assert.equal(store.voices['c:krista-mars'].gender, 'f');
  assert.ok(L.FEMALE_VOICES.includes(store.voices['c:krista-mars'].voice));
  assert.ok(L.MALE_VOICES.includes(store.voices['c:blake-porter'].voice));
  const kristaLegacy = store.voices['c:krista-mars'].voice;
  const blakeLegacy = store.voices['c:blake-porter'].voice;
  assert.equal(first.characters.find(c => c.id === 'c:krista-mars').voice, kristaLegacy);

  // Manuel seçim + force Yenile: model cinsiyeti ters çevirse yeni bir karakter gelse bile kilit korunur
  net.setLockedVoice('kitap', 'c:krista-mars', 'Leda', { updatedAt: 777 });
  const forced = await net.fetchCast({ context: first.context, force: true });
  assert.equal(forced.characters.find(c => c.id === 'c:krista-mars').voice, 'Leda');
  assert.equal(forced.characters.find(c => c.id === 'c:blake-porter').voice, blakeLegacy);
  const after = JSON.parse(local['varak.listenVoices.kitap']);
  assert.equal(after.voices['c:krista-mars'].src, 'manual');
  assert.equal(after.voices['c:krista-mars'].updatedAt, 777);
  assert.equal(after.voices['c:blake-porter'].src, 'legacy');
  assert.equal(after.voices['c:blake-porter'].gender, 'm');

  // Okuma işareti ilerleyince cast önbelleği silinir ama ses kilidi anahtarına dokunulmaz
  await net.confirmJump({ bookId: 'kitap', s: 1, o: 100 });
  assert.equal(local['varak.listenCast.kitap'], undefined);
  const kept = JSON.parse(local['varak.listenVoices.kitap']);
  assert.equal(kept.voices['c:krista-mars'].voice, 'Leda');
  assert.equal(kept.voices['c:krista-mars'].src, 'manual');
  assert.equal(kept.voices.narrator.voice, 'Kore');

  // Aşama 2: yalnız listen-core CAST_VERSION 4 olur; ses store sürümü ayrı kalır
  assert.equal(L.CAST_VERSION, 4);
  assert.equal(L.VOICE_STORE_VERSION, 1);
  assert.equal(round, 2);
});

test('Aşama 1: setLockedVoice/resetLockedVoice, geçersiz ses reddi, Anlatıcı kilidi ve reset sonrası legacy tohumlama', async () => {
  const book = '"Gel," dedi Krista Mars.\n'.repeat(12);
  const local = {};
  let castCalls = 0;
  const { net } = world({
    texts: [book], cfi: '0:0:999', local,
    fetch: async () => {
      castCalls++;
      return answer(JSON.stringify({ list: [{ name: 'Krista Mars', gender: 'f' }] }));
    },
  });
  await net.fetchCast();
  assert.equal(castCalls, 1);
  assert.equal(JSON.parse(local['varak.listenVoices.kitap']).voices.narrator.voice, 'Kore');

  net.setLockedVoice('kitap', 'narrator', 'Charon');
  let store = net.readVoiceStore('kitap');
  assert.deepEqual([store.voices.narrator.voice, store.voices.narrator.src], ['Charon', 'manual']);
  assert.ok(store.voices.narrator.updatedAt > 0);
  // Geçersiz ses adı yazılmaz
  net.setLockedVoice('kitap', 'c:krista-mars', 'YokBöyleSes', {});
  store = net.readVoiceStore('kitap');
  assert.equal(store.voices['c:krista-mars'].voice, L.getCharacterStyle('kitap', 'c:krista-mars', { gender: 'f' }).voice);
  // Başka karakterin manual sesi
  net.setLockedVoice('kitap', 'c:krista-mars', 'Leda');
  store = net.readVoiceStore('kitap');
  assert.deepEqual([store.voices['c:krista-mars'].voice, store.voices['c:krista-mars'].src], ['Leda', 'manual']);

  // Reset (profil/meta yok): manual kalkar, Anlatıcı genel listenVoice varsayılanına legacy olarak döner
  net.resetLockedVoice('kitap', 'narrator');
  store = net.readVoiceStore('kitap');
  assert.deepEqual([store.voices.narrator.voice, store.voices.narrator.src], ['Kore', 'legacy']);
  assert.equal(store.voices['c:krista-mars'].voice, 'Leda');
  assert.equal(store.voices['c:krista-mars'].src, 'manual');

  // Yeni fetchCast legacy Anlatıcı yanıtını (meta yok) korur, manual'e dokunmaz
  const again = await net.fetchCast({ context: { bookId: 'kitap', readLen: 999, text: book, chapter: 'Bölüm 1', pct: 0.5 }, force: true });
  assert.equal(castCalls, 2);
  store = JSON.parse(local['varak.listenVoices.kitap']);
  assert.equal(store.voices.narrator.voice, 'Kore');
  assert.equal(store.voices.narrator.src, 'legacy');
  assert.equal(store.voices['c:krista-mars'].voice, 'Leda');
  assert.equal(store.voices['c:krista-mars'].src, 'manual');
  assert.equal(again.characters.find(c => c.id === 'narrator').voice, 'Kore');
});

test('Aşama 1: uçuşan fetchCast yanıtı araya giren manual seçimi ezmez; mevcut cast önbelleği açılırken legacy tohumlanır', async () => {
  const book = '"Gel," dedi Krista Mars.\n"Olur," dedi Blake Porter.\n'.repeat(8);
  const local = {};
  const { net } = world({
    texts: [book], cfi: '0:0:999', local,
    fetch: async () => {
      // Kullanıcı AI isteği sürerken seçim yapmış gibi store'a manual yaz
      local['varak.listenVoices.kitap'] = JSON.stringify({
        v: 1,
        voices: {
          narrator: { voice: 'Puck', src: 'manual', updatedAt: 900 },
          'c:krista-mars': { voice: 'Zephyr', src: 'manual', updatedAt: 900 },
        },
      });
      return answer(JSON.stringify({ list: [{ name: 'Krista Mars', gender: 'f' }, { name: 'Blake Porter', gender: 'm' }] }));
    },
  });
  const result = await net.fetchCast();
  const store = JSON.parse(local['varak.listenVoices.kitap']);
  assert.equal(result.characters.find(c => c.id === 'c:krista-mars').voice, 'Zephyr');
  assert.equal(result.characters.find(c => c.id === 'narrator').voice, 'Puck');
  assert.equal(store.voices['c:krista-mars'].src, 'manual');
  assert.equal(store.voices.narrator.src, 'manual');
  assert.ok(store.voices['c:blake-porter'], 'eksik yeni karakter legacy kilitlenmeli');
  assert.equal(store.voices['c:blake-porter'].src, 'legacy');

  // Eski v3 cast önbelleği (ses store yokken) açılırken karakterler eski deterministik sesle legacy kilitlenir
  const oldLocal = {
    'varak.listenCast.kitap': JSON.stringify({
      v: L.CAST_VERSION, n: 350, pct: 0.5, chapter: 'Bölüm 1',
      characters: [
        { id: 'narrator', name: 'Anlatıcı', gender: 'u' },
        { id: 'c:krista-mars', name: 'Krista Mars', gender: 'f' },
      ],
    }),
  };
  let calls = 0;
  const cachedWorld = world({ texts: [book], cfi: '0:0:999', local: oldLocal, fetch: async () => { calls++; return answer('[]'); } });
  const cached = await cachedWorld.net.fetchCast({ context: { bookId: 'kitap', readLen: 350, text: book, chapter: 'Bölüm 1', pct: 0.5 } });
  assert.equal(calls, 0, 'taze cast önbelleği 0 API çağrısı kullanmalı');
  assert.equal(cached.cached, true);
  const seeded = JSON.parse(oldLocal['varak.listenVoices.kitap']);
  assert.equal(seeded.voices.narrator.voice, 'Kore');
  assert.equal(seeded.voices.narrator.src, 'legacy');
  assert.equal(seeded.voices['c:krista-mars'].voice, L.getCharacterStyle('kitap', 'c:krista-mars', { gender: 'f' }).voice);
  assert.equal(seeded.voices['c:krista-mars'].src, 'legacy');
});

test('Aşama 1: store içindeki bozuk/geçersiz ses kaydı yok sayılır ve legacy ile onarılır', async () => {
  const book = '"Gel," dedi Krista Mars.\n'.repeat(12);
  const local = {
    'varak.listenVoices.kitap': JSON.stringify({
      v: 1,
      voices: {
        narrator: { voice: 'OlmayanSes', src: 'manual', updatedAt: 10 },
        'c:krista-mars': { voice: 'Leda', src: 'manual', updatedAt: 10 },
      },
    }),
  };
  const { net } = world({ texts: [book], cfi: '0:0:999', local, fetch: async () => answer(JSON.stringify({ list: [{ name: 'Krista Mars', gender: 'f' }] })) });
  const res = await net.fetchCast();
  assert.equal(res.characters.find(c => c.id === 'c:krista-mars').voice, 'Leda');
  const store = JSON.parse(local['varak.listenVoices.kitap']);
  assert.equal(store.voices.narrator.voice, 'Kore');
  assert.equal(store.voices.narrator.src, 'legacy');
  assert.equal(store.voices['c:krista-mars'].voice, 'Leda');
  assert.equal(store.voices['c:krista-mars'].src, 'manual');
});

test('Aşama 1: CAST_VERSION uyuşmazlığı ve otomatik (force olmayan) yenileme kilitli sesi değiştirmez', async () => {
  const book = '"Gel," dedi Krista Mars.\n'.repeat(12);
  const local = {
    // Eski cast önbelleği (v1): CAST_VERSION=4 ile geçersiz sayılır → yeniden çekim yapılır
    'varak.listenCast.kitap': JSON.stringify({ v: 1, n: 999999, characters: [{ id: 'c:krista-mars', name: 'Krista Mars', voice: 'Charon' }] }),
    'varak.listenVoices.kitap': JSON.stringify({
      v: 1,
      voices: {
        narrator: { voice: 'Puck', src: 'manual', updatedAt: 50 },
        'c:krista-mars': { voice: 'Zephyr', src: 'manual', updatedAt: 50 },
      },
    }),
  };
  let castCalls = 0;
  const { net } = world({
    texts: [book], cfi: '0:0:999', local,
    fetch: async () => {
      castCalls++;
      return answer(JSON.stringify({ list: [{ name: 'Krista Mars', gender: 'm' }, { name: 'Blake Porter', gender: 'f' }] }));
    },
  });
  const first = await net.fetchCast();
  assert.equal(castCalls, 1, 'v1 önbellek geçersiz sayılıp yeniden çekilmeli');
  assert.equal(first.characters.find(c => c.id === 'c:krista-mars').voice, 'Zephyr');
  assert.equal(first.characters.find(c => c.id === 'narrator').voice, 'Puck');
  const second = await net.fetchCast({ context: { ...first.context, readLen: 20000, chapter: 'Bölüm 2', pct: 0.9 } });
  assert.equal(castCalls, 2, 'chapter/pct değişince otomatik yenileme yeni istek yapmalı');
  assert.equal(second.characters.find(c => c.id === 'c:krista-mars').voice, 'Zephyr');
  assert.equal(second.characters.find(c => c.id === 'narrator').voice, 'Puck');
  const store = JSON.parse(local['varak.listenVoices.kitap']);
  assert.equal(store.voices['c:krista-mars'].src, 'manual');
  assert.equal(store.voices['c:krista-mars'].voice, 'Zephyr');
});

test('Aşama 2: fetchCast voiceProfile/narrator meta ile otomatik kilitler; cache v4 saklar, dışarıya profil sızmaz', async () => {
  const book = '"Gel," dedi Krista Mars.\n"Olur," dedi Blake Porter.\n"Stacie!" dedi Stacie.\n'.repeat(8);
  const local = {};
  let round = 0;
  let castCalls = 0;
  const fetchCastReply = () => {
    round++;
    const list = [
      {
        name: 'Krista Mars', gender: 'f', lead: true, greet: 'Merhaba.',
        voiceProfile: round === 1
          ? { gender: 'f', age: 'genc', pitch: 'ince', tone: 'sicak', style: 'dogal' }
          : { gender: 'f', age: 'olgun', pitch: 'kalin', tone: 'net', style: 'resmi' },
      },
      {
        name: 'Blake Porter', gender: 'm',
        voiceProfile: round === 1
          ? { gender: 'm', age: 'olgun', pitch: 'kalin', tone: 'net', style: 'resmi' }
          : { gender: 'm', age: 'genc', pitch: 'orta', tone: 'enerjik', style: 'dogal' },
      },
    ];
    if (round === 3) list.push({ name: 'Stacie', gender: 'f', voiceProfile: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'neseli', style: 'dogal' } });
    const narrator = round === 1
      ? { pov: 'third-limited', gender: 'f', leadGender: 'f', voiceProfile: { gender: 'f', age: 'genc', pitch: 'orta', tone: 'sakin', style: 'hikayeci' } }
      : { pov: 'first', gender: 'm', leadGender: 'm', voiceProfile: { gender: 'm', age: 'olgun', pitch: 'kalin', tone: 'enerjik', style: 'resmi' } };
    return answer(JSON.stringify({ list, narrator }));
  };
  const { net } = world({
    texts: [book], cfi: '0:0:999', local,
    fetch: async () => { castCalls++; return fetchCastReply(); },
  });
  const first = await net.fetchCast();
  assert.equal(castCalls, 1);
  const cache = JSON.parse(local['varak.listenCast.kitap']);
  assert.equal(cache.v, 4);
  assert.deepEqual(cache.narrator, { pov: 'third-limited', gender: 'f', leadGender: 'f', voiceProfile: { gender: 'f', age: 'genc', pitch: 'orta', tone: 'sakin', style: 'hikayeci' } });
  assert.equal(cache.leadKey, 'krista mars');
  assert.deepEqual(cache.characters.find(c => c.id === 'c:krista-mars').voiceProfile, { gender: 'f', age: 'genc', pitch: 'ince', tone: 'sicak', style: 'dogal' });
  const store = JSON.parse(local['varak.listenVoices.kitap']);
  assert.equal(store.voices.narrator.src, 'auto');
  assert.deepEqual(store.voices.narrator.profile, { gender: 'f', age: 'genc', pitch: 'orta', tone: 'sakin', style: 'hikayeci' });
  assert.equal(store.voices['c:krista-mars'].src, 'auto');
  assert.deepEqual(store.voices['c:krista-mars'].profile, { gender: 'f', age: 'genc', pitch: 'ince', tone: 'sicak', style: 'dogal' });
  assert.equal(store.voices['c:blake-porter'].src, 'auto');
  assert.ok(L.FEMALE_VOICES.includes(store.voices.narrator.voice));
  assert.ok(L.FEMALE_VOICES.includes(store.voices['c:krista-mars'].voice));
  assert.ok(L.MALE_VOICES.includes(store.voices['c:blake-porter'].voice));
  const voices = new Set([store.voices.narrator.voice, store.voices['c:krista-mars'].voice, store.voices['c:blake-porter'].voice]);
  assert.equal(voices.size, 3, 'Anlatıcı ve kişiler çakışmamalı');
  for (const character of first.characters) {
    assert.equal('voiceProfile' in character, false, 'gizli profil dışarıya dönmemeli');
  }
  assert.equal(first.characters.find(c => c.id === 'c:krista-mars').voice, store.voices['c:krista-mars'].voice);

  // Taze v4 önbellek 0 API çağrısı ve aynı kilitlerle döner
  const cached = await net.fetchCast({ context: first.context });
  assert.equal(castCalls, 1);
  assert.equal(cached.cached, true);
  assert.equal(cached.characters.find(c => c.id === 'c:krista-mars').voice, store.voices['c:krista-mars'].voice);

  // force Yenile farklı profil/POV ile gelse bile auto kilitler değişmez; yeni karakter auto eklenir
  const forced = await net.fetchCast({ context: first.context, force: true });
  assert.equal(castCalls, 2);
  const after = JSON.parse(local['varak.listenVoices.kitap']);
  assert.equal(after.voices.narrator.voice, store.voices.narrator.voice);
  assert.equal(after.voices.narrator.src, 'auto');
  assert.deepEqual(after.voices.narrator.profile, store.voices.narrator.profile);
  assert.equal(after.voices['c:krista-mars'].voice, store.voices['c:krista-mars'].voice);
  assert.deepEqual(after.voices['c:krista-mars'].profile, store.voices['c:krista-mars'].profile);
  assert.equal(forced.characters.find(c => c.id === 'c:krista-mars').voice, store.voices['c:krista-mars'].voice);

  const withNew = await net.fetchCast({ context: first.context, force: true });
  assert.equal(castCalls, 3);
  const finalStore = JSON.parse(local['varak.listenVoices.kitap']);
  const stacie = withNew.characters.find(c => c.id === 'c:stacie');
  assert.ok(stacie, 'yeni karakter listede olmalı');
  assert.equal(finalStore.voices['c:stacie'].src, 'auto');
  assert.equal(finalStore.voices['c:stacie'].voice, stacie.voice);
  assert.ok(L.FEMALE_VOICES.includes(stacie.voice));
  assert.equal('voiceProfile' in stacie, false);
});

test('Aşama 2: legacy→auto yalnız profil gelince bir kez olur; profilsiz legacy ve manual kayıtlar korunur', async () => {
  const book = '"Gel," dedi Krista Mars.\n"Olur," dedi Blake Porter.\n'.repeat(8);
  const local = {
    'varak.listenVoices.kitap': JSON.stringify({
      v: 1,
      voices: {
        narrator: { voice: 'Kore', src: 'legacy', updatedAt: 1 },
        'c:krista-mars': { voice: 'Zephyr', src: 'legacy', updatedAt: 1, gender: 'f' },
        'c:blake-porter': { voice: 'Puck', src: 'legacy', updatedAt: 1, gender: 'm' },
      },
    }),
  };
  let round = 0;
  let castCalls = 0;
  const { net } = world({
    texts: [book], cfi: '0:0:999', local,
    fetch: async () => {
      castCalls++;
      round++;
      if (round === 1) {
        return answer(JSON.stringify({
          list: [
            { name: 'Krista Mars', gender: 'f', lead: true, voiceProfile: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'sicak', style: 'dogal' } },
            { name: 'Blake Porter', gender: 'm' },
          ],
        }));
      }
      return answer(JSON.stringify({
        list: [
          { name: 'Krista Mars', gender: 'f', lead: true, voiceProfile: { gender: 'f', age: 'olgun', pitch: 'kalin', tone: 'net', style: 'resmi' } },
          { name: 'Blake Porter', gender: 'm', voiceProfile: { gender: 'm', age: 'olgun', pitch: 'kalin', tone: 'bilgilendirici', style: 'hikayeci' } },
        ],
        narrator: { pov: 'third-omniscient', gender: 'm', leadGender: 'f', voiceProfile: { gender: 'm', age: 'olgun', pitch: 'kalin', tone: 'sakin', style: 'hikayeci' } },
      }));
    },
  });
  await net.fetchCast();
  let store = JSON.parse(local['varak.listenVoices.kitap']);
  assert.equal(store.voices['c:krista-mars'].src, 'auto');
  assert.deepEqual(store.voices['c:krista-mars'].profile, { gender: 'f', age: 'genc', pitch: 'ince', tone: 'sicak', style: 'dogal' });
  const kristaFirst = store.voices['c:krista-mars'].voice;
  assert.deepEqual([store.voices['c:blake-porter'].voice, store.voices['c:blake-porter'].src], ['Puck', 'legacy']);
  assert.deepEqual([store.voices.narrator.voice, store.voices.narrator.src], ['Kore', 'legacy']);

  // İkinci yanıt: Krista auto olduğu için yeni profille değişmez; Blake ve Anlatıcı legacy profille auto olur
  await net.fetchCast({ context: undefined, force: true });
  assert.equal(castCalls, 2);
  store = JSON.parse(local['varak.listenVoices.kitap']);
  assert.equal(store.voices['c:krista-mars'].voice, kristaFirst);
  assert.deepEqual(store.voices['c:krista-mars'].profile, { gender: 'f', age: 'genc', pitch: 'ince', tone: 'sicak', style: 'dogal' });
  assert.equal(store.voices['c:blake-porter'].src, 'auto');
  assert.deepEqual(store.voices['c:blake-porter'].profile, { gender: 'm', age: 'olgun', pitch: 'kalin', tone: 'bilgilendirici', style: 'hikayeci' });
  assert.ok(L.MALE_VOICES.includes(store.voices['c:blake-porter'].voice));
  assert.equal(store.voices.narrator.src, 'auto');
  assert.ok(L.MALE_VOICES.includes(store.voices.narrator.voice), 'her şeyi bilen anlatıcı model profilini izler');
  assert.notEqual(store.voices.narrator.voice, store.voices['c:blake-porter'].voice);
  const narratorFirst = store.voices.narrator.voice;

  // Elle seçim (manual) asla ezilmez; sonraki force yanıtı farklı profil gelse bile korunur
  net.setLockedVoice('kitap', 'c:krista-mars', 'Leda', { updatedAt: 500 });
  net.setLockedVoice('kitap', 'narrator', 'Charon', { updatedAt: 500 });
  await net.fetchCast({ context: undefined, force: true });
  store = JSON.parse(local['varak.listenVoices.kitap']);
  assert.deepEqual([store.voices['c:krista-mars'].voice, store.voices['c:krista-mars'].src], ['Leda', 'manual']);
  assert.deepEqual([store.voices.narrator.voice, store.voices.narrator.src], ['Charon', 'manual']);
  assert.ok(typeof narratorFirst === 'string');
});

test('Aşama 2: v3 cast önbelleği CAST_VERSION=4 ile yenilenir; varak.listenVoices kilitleri ve ask-core CAST_VERSION korunur', async () => {
  const book = '"Gel," dedi Krista Mars.\n'.repeat(12);
  const local = {
    'varak.listenCast.kitap': JSON.stringify({
      v: 3, n: 350, pct: 0.5, chapter: 'Bölüm 1',
      characters: [
        { id: 'narrator', name: 'Anlatıcı', gender: 'u' },
        { id: 'c:krista-mars', name: 'Krista Mars', gender: 'f' },
      ],
    }),
    'varak.listenVoices.kitap': JSON.stringify({
      v: 1,
      voices: {
        narrator: { voice: 'Puck', src: 'manual', updatedAt: 10 },
        'c:krista-mars': { voice: 'Zephyr', src: 'manual', updatedAt: 10, gender: 'f' },
      },
    }),
  };
  let castCalls = 0;
  const { net } = world({
    texts: [book], cfi: '0:0:999', local,
    fetch: async () => {
      castCalls++;
      return answer(JSON.stringify({
        list: [{ name: 'Krista Mars', gender: 'f', lead: true, voiceProfile: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'neseli', style: 'dogal' } }],
        narrator: { pov: 'first', gender: 'f', leadGender: 'f', voiceProfile: { gender: 'f', age: 'genc', pitch: 'orta', tone: 'sakin', style: 'hikayeci' } },
      }));
    },
  });
  const res = await net.fetchCast({ context: { bookId: 'kitap', readLen: 350, text: book, chapter: 'Bölüm 1', pct: 0.5 } });
  assert.equal(castCalls, 1, 'v3 önbellek kullanılmamalı');
  assert.equal(res.cached, undefined);
  assert.equal(JSON.parse(local['varak.listenCast.kitap']).v, 4);
  assert.equal(res.characters.find(c => c.id === 'c:krista-mars').voice, 'Zephyr', 'manual kilit korunmalı');
  assert.equal(res.characters.find(c => c.id === 'narrator').voice, 'Puck', 'manual Anlatıcı kilidi korunmalı');
  const store = JSON.parse(local['varak.listenVoices.kitap']);
  assert.deepEqual([store.voices['c:krista-mars'].voice, store.voices['c:krista-mars'].src], ['Zephyr', 'manual']);
  assert.deepEqual([store.voices.narrator.voice, store.voices.narrator.src], ['Puck', 'manual']);
  assert.equal(L.CAST_VERSION, 4);
  assert.equal(A.CAST_VERSION, 3, 'ask-core CAST_VERSION değişmemeli');
});

test('Aşama 2: resetLockedVoice profil/meta varsa deterministik auto eşleştirmeye, yoksa legacy varsayılana döner', async () => {
  const book = '"Gel," dedi Krista Mars.\n"Olur," dedi Blake Porter.\n'.repeat(8);
  const local = {};
  const profile = { gender: 'f', age: 'genc', pitch: 'ince', tone: 'sicak', style: 'dogal' };
  const blakeProfile = { gender: 'm', age: 'olgun', pitch: 'kalin', tone: 'net', style: 'resmi' };
  const narratorMeta = { pov: 'third-limited', gender: 'f', leadGender: 'f', voiceProfile: { gender: 'f', age: 'genc', pitch: 'orta', tone: 'sakin', style: 'hikayeci' } };
  const { net } = world({
    texts: [book], cfi: '0:0:999', local,
    fetch: async () => answer(JSON.stringify({
      list: [
        { name: 'Krista Mars', gender: 'f', lead: true, voiceProfile: profile },
        { name: 'Blake Porter', gender: 'm', voiceProfile: blakeProfile },
      ],
      narrator: narratorMeta,
    })),
  });
  await net.fetchCast();
  const initial = JSON.parse(local['varak.listenVoices.kitap']);
  const expectedKristaAuto = L.matchVoice(profile, {
    used: [initial.voices.narrator.voice, initial.voices['c:blake-porter'].voice],
    gender: 'f', bookId: 'kitap', id: 'c:krista-mars',
  });
  net.setLockedVoice('kitap', 'c:krista-mars', 'Leda', { updatedAt: 500 });
  let store = net.resetLockedVoice('kitap', 'c:krista-mars');
  assert.equal(store.voices['c:krista-mars'].src, 'auto');
  assert.deepEqual(store.voices['c:krista-mars'].profile, profile);
  assert.equal(store.voices['c:krista-mars'].voice, expectedKristaAuto);
  assert.deepEqual([store.voices['c:blake-porter'].voice, store.voices['c:blake-porter'].src], [initial.voices['c:blake-porter'].voice, 'auto']);
  // Tekrar reset aynı deterministik auto sonucu verir
  const again = net.resetLockedVoice('kitap', 'c:krista-mars');
  assert.equal(again.voices['c:krista-mars'].voice, expectedKristaAuto);
  const expectedNarratorAuto = L.matchVoice(narratorMeta.voiceProfile, {
    used: [again.voices['c:krista-mars'].voice, again.voices['c:blake-porter'].voice],
    gender: 'f', bookId: 'kitap', id: 'narrator', preferCalm: true,
  });

  net.setLockedVoice('kitap', 'narrator', 'Charon', { updatedAt: 500 });
  store = net.resetLockedVoice('kitap', 'narrator');
  assert.equal(store.voices.narrator.src, 'auto');
  assert.equal(store.voices.narrator.voice, expectedNarratorAuto);
  assert.deepEqual(store.voices.narrator.profile, narratorMeta.voiceProfile);
  assert.ok(L.FEMALE_VOICES.includes(store.voices.narrator.voice));
  assert.notEqual(store.voices.narrator.voice, expectedKristaAuto);
  const narratorAgain = net.resetLockedVoice('kitap', 'narrator');
  assert.equal(narratorAgain.voices.narrator.voice, expectedNarratorAuto);

  // Cast önbelleği/profil yoksa: manual kalkar, deterministik legacy / genel listenVoice varsayılanına döner
  delete local['varak.listenCast.kitap'];
  net.writeVoiceStore('kitap', {
    v: 1,
    voices: {
      narrator: { voice: 'Charon', src: 'manual', updatedAt: 600 },
      'c:krista-mars': { voice: 'Leda', src: 'manual', updatedAt: 600, gender: 'f' },
    },
  });
  store = net.resetLockedVoice('kitap', 'c:krista-mars');
  assert.equal(store.voices['c:krista-mars'].src, 'legacy');
  assert.equal(store.voices['c:krista-mars'].voice, L.getCharacterStyle('kitap', 'c:krista-mars', { gender: 'f' }).voice);
  store = net.resetLockedVoice('kitap', 'narrator');
  assert.deepEqual([store.voices.narrator.voice, store.voices.narrator.src], ['Kore', 'legacy']);
});
