const test = require('node:test');
const assert = require('node:assert');
const A = require('../ask-core.js');

const reply = (status, json) => async (url, opts) => {
  reply.last = { url, opts, body: JSON.parse(opts.body) };
  return { ok: status >= 200 && status < 300, status, json: async () => json };
};
const okJson = text => ({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] });
const base = { key: 'sahte-anahtar', bookText: 'Ali eve geldi.', history: [], question: 'Ali kim?' };

test('istek: model, adres, anahtar yalnız başlıkta', async () => {
  const f = reply(200, okJson('Bir adam.'));
  const out = await A.ask({ ...base, fetch: f });
  assert.strictEqual(out, 'Bir adam.');
  assert.strictEqual(reply.last.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
  assert.strictEqual(reply.last.opts.method, 'POST');
  assert.strictEqual(reply.last.opts.headers['x-goog-api-key'], 'sahte-anahtar');
  assert.ok(!reply.last.url.includes('sahte-anahtar'));
  assert.ok(!reply.last.opts.body.includes('sahte-anahtar'));
  assert.deepStrictEqual(reply.last.body.generationConfig.thinkingConfig, { thinkingLevel: 'MEDIUM' });
  assert.strictEqual(reply.last.body.generationConfig.maxOutputTokens, 8192);
});

test('istek: model ayarı boşsa varsayılan, doluysa o; adres bozulamaz', () => {
  assert.ok(A.buildRequest({ ...base, model: '  ' }).url.includes('/gemini-3.5-flash-lite:'));
  assert.ok(A.buildRequest({ ...base, model: 'gemini-3.1-flash-lite' }).url.includes('/gemini-3.1-flash-lite:'));
  assert.ok(A.buildRequest({ ...base, model: '../x?key=1' }).url.includes('/models/..%2Fx%3Fkey%3D1:generateContent'));
});

test('önbellek: talimat ve kitap metni başta, sorular arasında değişmez', () => {
  const a = A.buildRequest({ ...base, chapter: '1. Bölüm' }).body;
  const b = A.buildRequest({ ...base, question: 'Ne oldu?', chapter: '2. Bölüm', history: [{ q: 'Ali kim?', a: 'Bir adam.' }] }).body;
  assert.deepStrictEqual(a.systemInstruction, b.systemInstruction);
  assert.deepStrictEqual(a.contents[0].parts[0], b.contents[0].parts[0]);
  assert.ok(a.contents[0].parts[0].text.includes('Ali eve geldi.'));
  assert.ok(!a.contents[0].parts[0].text.includes('1. Bölüm'));
  // okudukça metin yalnız sondan uzar: eski metin yeni isteğin ön eki olarak kalır
  const c = A.buildRequest({ ...base, bookText: base.bookText + ' Sonra uyudu.' }).body;
  assert.ok(c.contents[0].parts[0].text.startsWith(a.contents[0].parts[0].text));
});

test('sohbet: roller sırayla, son soru bölüm bilgisiyle en sonda', () => {
  const history = Array.from({ length: 9 }, (_, i) => ({ q: 's' + i, a: 'c' + i }));
  const { contents } = A.buildRequest({ ...base, history, chapter: 'İkinci Bölüm' }).body;
  assert.deepStrictEqual(contents.map(c => c.role), ['user', 'model', 'user', 'model', 'user', 'model', 'user', 'model', 'user', 'model', 'user', 'model', 'user']);
  assert.strictEqual(contents[0].parts[1].text, 's3'); // yalnız son 6
  const last = contents.at(-1).parts.at(-1).text;
  assert.ok(last.includes('İkinci Bölüm') && last.endsWith('Ali kim?'));
});

test('talimat: yalnız kitap, Türkçe, spoiler yok, "Kitapta bulamadım"', () => {
  const sys = A.buildRequest(base).body.systemInstruction.parts[0].text;
  for (const s of ['yalnız', 'Türkçe', 'Kitapta bulamadım', 'ilerisi']) assert.ok(sys.includes(s), s);
});

const errors = [
  ['dakikalık', 429, { error: { status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota, please check your plan and billing details.', details: [{ violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel' }] }] } }, /dakikalık/],
  ['günlük', 429, { error: { status: 'RESOURCE_EXHAUSTED', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } }, /Yarın/],
  ['günlük (yeni biçim)', 429, { error: { code: 'quota_exceeded', message: 'You have exceeded your daily quota.' } }, /Yarın/],
  ['harcama tavanı', 429, { error: { status: 'RESOURCE_EXHAUSTED', message: 'Your project has exceeded its monthly spending cap.' } }, /AI Studio/],
  ['kredi bitti', 402, { error: { code: 'payment_required', message: 'Your Prepay credit balance is depleted.' } }, /AI Studio/],
  ['faturalandırma kapalı', 400, { error: { status: 'FAILED_PRECONDITION', message: 'Billing is disabled' } }, /AI Studio/],
  ['anahtar', 400, { error: { status: 'INVALID_ARGUMENT', message: 'API key not valid.', details: [{ reason: 'API_KEY_INVALID' }] } }, /anahtarı geçersiz/],
  ['izin', 403, {}, /anahtarı geçersiz/],
  ['model', 404, {}, /modeli bulunamadı/],
  ['yoğun', 503, { error: { status: 'UNAVAILABLE', message: 'The model is overloaded.' } }, /yoğun/],
  ['bilinmeyen', 418, { error: { message: 'weird failure' } }, /Cevap alınamadı/],
  ['gövdesiz', 400, null, /Cevap alınamadı/],
];
for (const [name, status, json, re] of errors) {
  test('uyarı: ' + name, async () => {
    await assert.rejects(A.ask({ ...base, fetch: reply(status, json) }), e => {
      assert.match(e.message, re);
      assert.doesNotMatch(e.message, /\d{3}|sahte|quota|error|billing|overloaded|[A-Z]{4}_/);
      return true;
    });
  });
}

test('uyarı: internet yok ve anahtar yok', async () => {
  await assert.rejects(A.ask({ ...base, fetch: async () => { throw new TypeError('Failed to fetch'); } }), /İnternet bağlantısı yok/);
  await assert.rejects(A.ask({ ...base, key: '', fetch: reply(200, okJson('x')) }), /anahtar/i);
});

test('aktarma sunucusu: kendi adresine, kodla, yalnız varsayılan model', async () => {
  const f = reply(200, okJson('Tamam'));
  await A.ask({ ...base, key: 'sahte-kod', base: 'https://ornek.invalid/varak-sor/', model: 'gemini-baska', fetch: f });
  assert.strictEqual(reply.last.url, 'https://ornek.invalid/varak-sor/v1beta/models/gemini-3.5-flash-lite:generateContent');
  assert.strictEqual(reply.last.opts.headers.Authorization, 'Bearer sahte-kod');
  assert.strictEqual(reply.last.opts.headers['x-goog-api-key'], undefined);
  await assert.rejects(A.ask({ ...base, base: 'https://ornek.invalid', fetch: reply(401, {}) }), /Sunucu bağlantısı tanınmadı/);
});

test('tek dokunuşluk bağlantı: yalnız https ve düzgün kod', () => {
  const code = 'a'.repeat(32);
  const link = (u, k = code, s = 'varakdeneme') => `${s}://varak-sor?u=${encodeURIComponent(u)}&k=${k}`;
  assert.deepStrictEqual(A.parseLink(link('https://ornek.invalid/varak-sor/')), { base: 'https://ornek.invalid/varak-sor', code, host: 'ornek.invalid' });
  assert.ok(A.parseLink(link('https://ornek.invalid', code, 'varak')));
  for (const bad of [link('http://ornek.invalid'), link('https://a:b@ornek.invalid'), link('https://ornek.invalid?x=1'), link('https://ornek.invalid', 'kisa'),
    link('https://ornek.invalid', code, 'https'), 'varak://baska?u=https://ornek.invalid&k=' + code, 'saçma']) assert.strictEqual(A.parseLink(bad), null, bad);
});

test('iptal: AbortError olduğu gibi geçer', async () => {
  const err = Object.assign(new Error('x'), { name: 'AbortError' });
  await assert.rejects(A.ask({ ...base, fetch: async () => { throw err; } }), e => e.name === 'AbortError');
});

test('cevap: boş/engellenmiş yanıt ve yarıda kesilme', () => {
  assert.throws(() => A.parseAnswer({ promptFeedback: { blockReason: 'SAFETY' } }), /güvenlik süzgecine/);
  assert.throws(() => A.parseAnswer({ candidates: [{ finishReason: 'SAFETY' }] }), /güvenlik süzgecine/);
  assert.strictEqual(A.parseAnswer({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'Yarım' }] } }] }), 'Yarım…');
  assert.strictEqual(A.parseAnswer({ candidates: [{ content: { parts: [{ text: 'gizli', thought: true }, { text: 'Açık' }] } }] }), 'Açık');
});

test('metin birleştirme: başlıklar yerinde, sınırdan sonrası yok', () => {
  const s1 = { text: 'Kapak\nBirinci metin.', marks: [{ offset: 6, label: 'Bölüm 1' }] };
  const s2 = { text: 'İkinci metin. Gizli son.', marks: [{ offset: 0, label: 'Bölüm 2' }, { offset: 14, label: 'Bölüm 3' }] };
  const out = A.joinBook([s1, s2], 14);
  assert.strictEqual(out, 'Kapak\n\n\n## Bölüm 1\nBirinci metin.\n\n\n## Bölüm 2\nİkinci metin. ');
  assert.ok(!out.includes('Gizli') && !out.includes('Bölüm 3'));
  assert.ok(A.joinBook([s1, s2], 24).startsWith(out));
  assert.strictEqual(A.joinBook([s1], 0), '');
});

test('çok uzun metin: sondan tutulur', () => {
  assert.strictEqual(A.clipBook('abc', 10), 'abc');
  assert.ok(A.clipBook('x'.repeat(50) + 'SON', 10).endsWith('SON'));
});

test('şu anki bölüm adı', () => {
  const secs = [{ marks: [{ offset: 0, label: 'Bir' }] }, { marks: [] }, { marks: [{ offset: 100, label: 'İki' }] }];
  assert.strictEqual(A.chapterAt(secs, 1, 50), 'Bir');
  assert.strictEqual(A.chapterAt(secs, 2, 40), 'Bir');
  assert.strictEqual(A.chapterAt(secs, 2, 100), 'İki');
  assert.strictEqual(A.chapterAt([{ marks: [] }], 0, 5), '');
});

test('bölüm sonu', () => {
  const marks = [{ offset: 0, label: 'Bir' }, { offset: 5000, label: 'İki' }];
  const end = o => A.isChapterEnd({ marks, len: 9000, next: 'chapter', hasTitle: true, ...o });
  assert.strictEqual(end({ start: 1000, end: 2000 }), false);
  assert.strictEqual(end({ start: 4500, end: 4990 }), true);   // sıradaki başlık hemen altta
  assert.strictEqual(end({ start: 4500, end: 5600 }), true);   // aynı sayfada yeni bölüm başlıyor
  assert.strictEqual(end({ start: 8200, end: 8990 }), true);   // dosya sonu, sırada yeni bölüm
  assert.strictEqual(end({ start: 8200, end: 8990, next: 'continues' }), false); // bölüm sonraki dosyada sürüyor
  assert.strictEqual(end({ start: 8200, end: 8990, next: 'none' }), true);
  assert.strictEqual(end({ start: 0, end: 390, marks: [], len: 400 }), false);   // kapak/künye gibi kısa sayfa
  assert.strictEqual(end({ start: 100, end: 690, marks: [{ offset: 0, label: 'İçindekiler' }], len: 700 }), false);
  assert.strictEqual(end({ start: 8200, end: 8990, hasTitle: false }), false);    // henüz bölüm başlamadı
});

test("İçindekiler'den atlayınca: ekrandaki sayfaya kadar gider, kaldığın yer sınır olmaz", () => {
  assert.strictEqual(A.useSavedPlace({ hasSaved: true, shownLinear: true, peekingNote: false }), false);
  assert.strictEqual(A.useSavedPlace({ hasSaved: true, shownLinear: true, peekingNote: true }), true);   // dipnota bakılıyor
  assert.strictEqual(A.useSavedPlace({ hasSaved: true, shownLinear: false, peekingNote: false }), true); // ek dosya
  assert.strictEqual(A.useSavedPlace({ hasSaved: false, shownLinear: false, peekingNote: true }), false);
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'ask.js'), 'utf8');
  assert.ok(!src.includes('compareCFI'), 'sınır yine "kaldığın yer"e çekilmesin');
});

test('talimat: kesin cevap yoksa bilineni söyler; bulamadım yalnız hiç bilgi yoksa', () => {
  const sys = A.buildRequest(base).body.systemInstruction.parts[0].text;
  assert.ok(sys.includes('o konuda bilineni anlat'));
  assert.ok(sys.includes('yalnız konuyla ilgili hiçbir şey yoksa'));
  assert.ok(sys.includes('2-4 cümle') && sys.includes('kitap dışı bilgiyi kullanma'));
});

test('düşünme düzeyi ayarlanır; eski modele gönderilmez', () => {
  const cfg = o => A.buildRequest({ ...base, ...o }).body.generationConfig.thinkingConfig;
  assert.deepStrictEqual(cfg({ thinking: 'HIGH' }), { thinkingLevel: 'HIGH' });
  assert.deepStrictEqual(cfg({ thinking: 'saçma' }), { thinkingLevel: 'MEDIUM' });
  assert.strictEqual(A.buildCastRequest(base).body.generationConfig.thinkingConfig.thinkingLevel, 'MEDIUM');
  assert.strictEqual(A.buildSuggestRequest({ text: 'x' }).body.generationConfig.thinkingConfig, undefined);
  assert.strictEqual(cfg({ model: 'gemini-2.5-flash-lite' }), undefined);
});

test('dakikalık sınır: kaç saniye bekleneceği söylenir (ücretsiz katman yanıtı)', async () => {
  const json = { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota, please check your plan and billing details. * Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_input_token_count, limit: 250000, model: gemini-3.5-flash-lite\nPlease retry in 55.89s.' } };
  await assert.rejects(A.ask({ ...base, fetch: reply(429, json) }), e => /Dakikalık sınır doldu\. Yaklaşık 56 saniye/.test(e.message));
});

test('geçmiş: hata, "bulamadım" ve ilerideki cevaplar gönderilmez', () => {
  const turns = [{ q: '1', a: 'Kitapta bulamadım.', n: 5 }, { q: '2', err: 'x', n: 5 }, { q: '3', a: 'Vittoria bir fizikçi.', n: 5 }, { q: '4', a: 'İleriden', n: 50 }];
  assert.deepStrictEqual(A.usableHistory(turns, 10).map(t => t.q), ['3']);
});

test('kitap kişisi: rol son soruda; talimat ve metin (önbellek) aynı kalır', () => {
  const a = A.buildRequest(base).body, b = A.buildRequest({ ...base, who: 'Vittoria\n"x"' }).body;
  assert.deepStrictEqual(a.systemInstruction, b.systemInstruction);
  assert.deepStrictEqual(a.contents[0].parts[0], b.contents[0].parts[0]);
  assert.ok(b.contents.at(-1).parts.at(-1).text.startsWith('ROL: Vittoria x\n'));
  const sys = a.systemInstruction.parts[0].text;
  assert.ok(sys.includes('birinci ağızdan') && sys.includes('henüz açıklanmamış') && sys.includes('Sonrasında olacakları bilme'));
});

const person = (name, extra = {}) => ({ name, greet: 'Merhaba.', questions: ['a?', 'b?', 'c?', 'd?'], ...extra });
const chapterText = (n, lines) => `\n\n## Bölüm ${n}\n` + lines.join('\n');
const rep = (s, n) => Array.from({ length: n }, () => s);
const story = chapterText(1, [...rep('Kohler "Gel" dedi.', 4), ...rep('Güvenlik görevlisi Rocher "Dur" dedi.', 7), ...rep('Vittoria Vetra "Baba" dedi.', 4), ...rep('Leonardo Vetra ölmüştü.', 10), 'Pilot "İndik" dedi.'])
  + chapterText(2, [...rep('Maximilian Kohler\'in sesi geldi: "Hayır."', 3), ...rep('Bay Kohler sustu.', 3), ...rep('Vittoria "Gidelim" dedi.', 4), ...rep('Leonardo için ağladılar.', 9)]);

test('kişi listesi: tek istekte; yalnız metinde öne çıkanlar, aynı kişi tek, ölen en sonda', async () => {
  const json = JSON.stringify([person('Maximilian Kohler'), person('Kohler'), person('Bay Kohler'), person('Vittoria Vetra'), person('Leonardo Vetra', { dead: true }), person('Rocher'), person('Pilot'), person('Hayali Biri'), { greet: 'adsız' }]);
  const f = reply(200, okJson('```json\n' + json + '\n```'));
  const list = await A.cast({ fetch: f, key: 'sahte-anahtar', bookText: story });
  // Rocher tek bölümde ve az, pilot bir kez, "Hayali Biri" metinde yok; ölü Leonardo konuşmasa da çok anılıyor ama en sonda
  assert.deepStrictEqual(list.map(p => p.name), ['Maximilian Kohler', 'Vittoria Vetra', 'Leonardo Vetra']);
  assert.deepStrictEqual(list[0], { name: 'Maximilian Kohler', greet: 'Merhaba.', qs: ['a?', 'b?', 'c?'] });
  assert.strictEqual(reply.last.body.generationConfig.responseMimeType, 'application/json');
  assert.deepStrictEqual(reply.last.body.contents[0].parts[0], A.buildRequest({ ...base, bookText: story }).body.contents[0].parts[0]);
  assert.ok(reply.last.body.contents[0].parts[1].text.includes('henüz açıklanmamış'));
});

test('kişi listesi: anlatıcı/baş kişi adı az geçse de ilk sırada; değişen anlatıcılar (2. kısım) birlikte üstte', () => {
  const text = chapterText(1, ['"Buraya gel," dedim. Nina bana baktı. Millie diye seslendi.', ...rep('Nina "Tamam" dedi.', 8), ...rep('Andrew "Olur" dedi.', 12), ...rep('Enzo "Selam" dedi.', 3)])
    + chapterText(2, ['"Şimdi sıra bende," dedim. Andrew kapıyı açtı.', ...rep('Andrew "Bekle" dedi.', 10), ...rep('Enzo "Dikkat et" dedi.', 4)]);
  const raw = [
    person('Andrew'),
    person('Millie', { lead: true }),
    person('Nina', { lead: true }),
    person('Enzo'),
  ];
  // Millie adı yalnız 1 kez geçti ve konuşma tırnağında değil; yine de lead olduğu için ilk sırada.
  // İkinci kısımda anlatıcı değiştiği için Nina da lead; ikisi birlikte Andrew ve Enzo'nun önünde.
  const list = A.pickCast(raw, text);
  assert.deepStrictEqual(list.map(p => p.name), ['Millie', 'Nina', 'Andrew', 'Enzo']);
});

test('kişi listesi: model sırası korunur (geçiş sayısı yalnız alt sınır); ölenler yer kalırsa en sonda', () => {
  const text = chapterText(1, [...rep('AzGecen "Gel" dedi.', 4), ...rep('CokGecen "Git" dedi.', 20), ...rep('OlenKisi "Veda" dedi.', 12)])
    + chapterText(2, [...rep('AzGecen "Evet" dedi.', 4), ...rep('CokGecen "Hayır" dedi.', 20), ...rep('OlenKisi öldü.', 10)]);
  // Model AzGecen'i CokGecen'den daha önemli buldu: geçiş sayısı az olsa da alt sınırı geçtiği için önde kalır
  const list = A.pickCast([person('OlenKisi', { dead: true }), person('AzGecen'), person('CokGecen')], text);
  assert.deepStrictEqual(list.map(p => p.name), ['AzGecen', 'CokGecen', 'OlenKisi']);

  // 6 yaşayan kişi varken ölene yer kalmaz
  const names = ['Ayşe', 'Banu', 'Cem', 'Derya', 'Emre', 'Figen'];
  const fullText = names.map(n => rep(`${n} "Evet" dedi.`, 8).join('\n')).join('\n') + '\n' + rep('Ölü "Elveda" dedi.', 15).join('\n');
  const full = A.pickCast([person('Ölü', { dead: true }), ...names.map(n => person(n))], fullText);
  assert.strictEqual(full.length, 6);
  assert.ok(!full.some(p => p.name === 'Ölü'));
});

test('kişi listesi: yalnız adı anılan yaşayan kişi ve metinde bulunmayan yazım atılır (temizlenmiş karşılaştırma)', () => {
  const text = chapterText(1, [
    ...rep('Millie "Merhaba" dedi.', 5),
    ...rep('Dr. Raskol­nikov’un sesi: "Dur."', 5),
    ...rep('SadeceAnilan hakkında konuştular.', 15),
  ]) + chapterText(2, [
    ...rep('Millie "Tamam" dedi.', 4),
    ...rep('Dr. Raskolnikov "Gel" dedi.', 4),
    ...rep('SadeceAnilan yine anıldı.', 15),
  ]);
  const list = A.pickCast([
    person('Wilhelmina Calloway', { aliases: ['Millie'] }), // metinde bu yazım yok -> atılır
    person('Millie'),
    person('Dr. Raskolnikov'), // yumuşak tire + noktalama + kesme temizlenmiş karşılaştırmada eşleşir
    person('SadeceAnilan'), // hiç konuşmuyor, yaşayan -> atılır
    person('Katerina'), // metinde yok -> atılır
  ], text);
  assert.deepStrictEqual(list.map(p => p.name), ['Millie', 'Dr. Raskolnikov']);
});

test('kişi listesi: lakaplı kişi en fazla 1 ve konuşuyorsa; sohbette kimliği açılmaz', () => {
  const text = chapterText(1, [
    ...rep('Suikastçı "Kimse kıpırdamasın" dedi.', 5),
    ...rep('Gölge "Bekle" dedi.', 5),
    ...rep('SessizLakap karanlıkta duruyordu.', 15),
  ]) + chapterText(2, [
    ...rep('Suikastçı "Gel" dedi.', 5),
    ...rep('Gölge "Gidiyoruz" dedi.', 5),
    ...rep('SessizLakap yine göründü.', 15),
  ]);
  const list = A.pickCast([
    person('SessizLakap', { nick: true }), // konuşmuyor -> atılır
    person('Suikastçı', { nick: true }),
    person('Gölge', { nick: true }), // ikinci lakaplı -> en fazla 1 kuralıyla atılır
  ], text);
  assert.deepStrictEqual(list.map(p => ({ name: p.name, nick: p.nick })), [{ name: 'Suikastçı', nick: true }]);

  // Sohbet isteğinde lakaplı kişi için kimlik koruma hatırlatması gider
  const req = A.buildRequest({ ...base, who: 'Suikastçı', nick: true, question: 'Gerçek adın ne?' }).body;
  const sys = req.systemInstruction.parts[0].text;
  const q = req.contents.at(-1).parts.at(-1).text;
  assert.ok(sys.includes('yalnız lakabıyla') && sys.includes('gerçek kimliğini asla açma'));
  assert.ok(q.includes('Gerçek adın ve kimliğin henüz açıklanmadı'));
});

test('kişi listesi önbelleği: v:2 yerine yeni sürüm (v:3) kullanılır', () => {
  assert.ok(A.CAST_VERSION >= 3);
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'ask.js'), 'utf8');
  assert.ok(src.includes('c.v === C.CAST_VERSION') && src.includes('v: C.CAST_VERSION'));
  assert.ok(!src.includes('c.v === 2') && !src.includes('{ v: 2'));
});

test('kişi listesi: en fazla 6; boş liste hata değil; bozuk yanıt sade uyarı', () => {
  const names = ['Ayşe', 'Banu', 'Cem', 'Derya', 'Emre', 'Figen', 'Gül', 'Hakan'];
  const text = names.map(n => rep(`${n} "Evet" dedi.`, 8).join('\n')).join('\n');
  assert.strictEqual(A.pickCast(names.map(n => ({ name: n, aliases: [], qs: [] })), text).length, 6);
  assert.deepStrictEqual(A.pickCast([], text), []);
  assert.deepStrictEqual(A.parseCast('[]'), []);
  for (const bad of ['olmadı', '{"a":1}', '[{"name":']) assert.throws(() => A.parseCast(bad), /Kişiler çıkarılamadı/);
});

test('cevap üslubu: emin ve doğrudan; spoiler ve kitap dışı bilgi yasağı durur, rolde de', () => {
  const s = A.buildRequest({ ...base, bookText: 'metin' }).body.systemInstruction.parts[0].text;
  for (const part of ['"metne göre"', 'henüz belli değil', 'tek cümleyle cevap', 'rolde de geçerli', 'kitap dışı bilgiyi kullanma', 'ilerisi hakkında hiçbir şey söyleme']) assert.ok(s.includes(part), part);
  assert.ok(!s.includes('çıkarım olduğunu belli ederek'));
});

test('alt düğme yalnız logo: bildirim simgesiyle aynı çizim, etiketli; hareket E-Ink, arka plan ve açık sohbette durur', () => {
  const read = p => require('fs').readFileSync(require('path').join(__dirname, '..', p), 'utf8');
  const btn = read('index.html').match(/<button[^>]*id="askBtn"[^>]*>([\s\S]*?)<\/button>/);
  assert.ok(btn[0].includes('aria-label="Varak\'a sor"'));
  assert.strictEqual(btn[1].replace(/<[^>]+>/g, '').trim(), '');
  const icon = read('android/app/src/main/res/drawable/ic_stat_varak.xml');
  for (const [, d] of icon.matchAll(/pathData="([^"]+)"/g)) assert.ok(btn[1].includes(d));
  const css = read('style.css');
  assert.ok(css.includes('body:not([data-theme=eink]) :is(#askBtn,#footAsk) svg{animation:askBeat 2.4s ease-in-out 3}')); // üç atış, sonra durur
  assert.ok(/prefers-reduced-motion:no-preference\)\{\s*body[^\n]*#askBtn,#footAsk\) svg\{animation/.test(css));
  assert.ok(css.includes('body:is(.bg,:has(#mAsk:not([hidden]))) :is(#askBtn,#footAsk) svg{animation-play-state:paused'));
});

test('alt çubuk açıkken logo çubuğun içinde; yüzen düğme gizli, çubuk ayrılan boşluğa sığar', () => {
  const read = p => require('fs').readFileSync(require('path').join(__dirname, '..', p), 'utf8');
  const html = read('index.html'), css = read('style.css');
  const foot = html.slice(html.indexOf('<footer id="foot">'), html.indexOf('</footer>'));
  assert.ok(foot.indexOf('footTitle') < foot.indexOf('id="footAsk"') && foot.indexOf('id="footAsk"') < foot.indexOf('footPage'));
  assert.ok(css.includes('body:not(.chromeOff):not(.noBot):not(.focus) #askBar{visibility:hidden}'));
  const footH = +css.match(/body\.askOn #foot\{height:calc\(var\(--sab\) \+ (\d+)px\)/)[1];
  const room = 6 + +css.match(/body\.hasBook\.askOn\.fullRead #reader\{padding-bottom:calc\(max\(6px,var\(--pb\)\) \+ (\d+)px\)/)[1]; // en dar durum: tam ekran okuma
  assert.ok(footH <= room, footH + ' <= ' + room);
});

test('başlık altı tek satır: sayı olan bölüm adı "35. bölüm" olur', () => {
  assert.strictEqual(A.subLine('35', 25300), '35. bölüm · 25 bin kelime okundu');
  assert.strictEqual(A.subLine('Giriş', 400), 'Giriş · 400 kelime okundu');
  assert.strictEqual(A.subLine('', 1200), '1 bin kelime okundu');
});

test('büyük istekler sırayla: ikincisi birincisi bitmeden başlamaz; sırada iptal edilen gönderilmez', async () => {
  const one = A.queue(), log = [];
  let free;
  const first = one(() => { log.push('kişiler'); return new Promise(r => (free = r)); });
  const ctl = new AbortController();
  const dropped = one(async () => log.push('iptal'), ctl.signal);
  const second = one(async () => { log.push('soru'); return 'cevap'; });
  ctl.abort();
  await assert.rejects(dropped, { name: 'AbortError' }); // beklemeden
  await new Promise(r => setImmediate(r));
  assert.deepStrictEqual(log, ['kişiler']);
  free();
  await first;
  assert.strictEqual(await second, 'cevap');
  assert.deepStrictEqual(log, ['kişiler', 'soru']);
  await assert.rejects(one(async () => { throw new Error('kota'); }), /kota/);
  assert.strictEqual(await one(async () => 'sürer'), 'sürer'); // hata sırayı tıkamaz
});

test('okuyarak ilerleme: hemen devamı okunmuş sayılır; küçük ya da büyük her atlama sayılmaz', () => {
  const sec = len => ({ text: 'a'.repeat(len), marks: [] });
  assert.ok(A.gapAhead([sec(9000)], 2000, 2000) <= A.SLACK_AHEAD);            // sonraki sayfa
  assert.ok(A.gapAhead([sec(9000), sec(9000)], 9000, 0) <= A.SLACK_AHEAD);     // sonraki bölümün ilk sayfası
  assert.ok(A.gapAhead([sec(9000), sec(9000)], 2000, 0) > A.SLACK_AHEAD);      // bölümün ortasından sonrakine atlama
  assert.ok(A.gapAhead([sec(9000), sec(9000), sec(9000)], 9000, 0) > A.SLACK_AHEAD); // bir bölüm atlandı
  assert.ok(A.gapAhead([sec(90000)], 0, 10000) > A.SLACK_AHEAD);
});

test('boş ya da engellenmiş cevap sade cümle olur; yarım cevap belli edilir', () => {
  assert.throws(() => A.parseAnswer({ candidates: [{ finishReason: 'RECITATION' }] }), /telif/);
  assert.throws(() => A.parseAnswer({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }), /güvenlik/);
  assert.throws(() => A.parseAnswer({ candidates: [{ content: {}, finishReason: 'STOP' }] }), /cevap vermedi/);
  assert.strictEqual(A.parseAnswer({ candidates: [{ content: { parts: [{ text: 'Yarım' }] }, finishReason: 'RECITATION' }] }), 'Yarım…');
  assert.strictEqual(A.parseAnswer({ candidates: [{ content: { parts: [{ text: 'Tam.' }] }, finishReason: 'STOP' }] }), 'Tam.');
});

test('bekleme cümleleri: 30 tane, hepsi bitmeden tekrar yok, art arda aynısı yok; kişide kısa ad', () => {
  assert.strictEqual(new Set(A.WAITS).size, 30);
  for (const rnd of [Math.random, () => 0, () => 0.999]) {
    const next = A.deck(A.WAITS, rnd), seen = Array.from({ length: 90 }, next);
    for (const k of [0, 30, 60]) assert.strictEqual(new Set(seen.slice(k, k + 30)).size, 30);
    seen.forEach((s, i) => i && assert.notStrictEqual(s, seen[i - 1]));
  }
  assert.strictEqual(A.shortName('Vittoria Vetra'), 'Vittoria');
  assert.strictEqual(A.shortName('Kardinal Mortati'), 'Mortati');
  assert.strictEqual(A.shortName('Bay Kohler'), 'Kohler');
});

// KALICI KURAL (sahibi): her kitap kişisi yalnız kendi ağzından, "ben" diye konuşur. Bu testi kaldırma ya da gevşetme.
test('kişi rolü: hep birinci ağız, anlatıcı ağzı yok; rol yokken kimsenin yerine geçilmez', () => {
  const role = A.buildRequest({ ...base, bookText: 'metin', who: 'Vittoria Vetra', question: 'Neden gittin?' }).body;
  const sys = role.systemInstruction.parts[0].text, q = role.contents.at(-1).parts.at(-1).text;
  for (const part of ['ilk sözcükten son sözcüğe birinci ağızdan', 'adınla söz etme', 'anlatıcı cümlelerini kopyalama', 'satırı yoksa hiçbir kitap kişisinin yerine geçip']) assert.ok(sys.includes(part), part);
  assert.ok(q.startsWith('ROL: Vittoria Vetra\n(Sen Vittoria Vetra kişisisin.') && q.endsWith('Neden gittin?'));
  assert.ok(!A.buildRequest({ ...base, bookText: 'metin' }).body.contents.at(-1).parts.at(-1).text.includes('Sen '));
});

test('spoiler uyarısı: ayarda aç/kapa (varsayılan açık); uyarı başlığın altında, sohbetin dışında', () => {
  const read = p => require('fs').readFileSync(require('path').join(__dirname, '..', p), 'utf8');
  const html = read('index.html'), app = read('app.js'), ask = read('ask.js');
  assert.ok(html.indexOf('id="askSub"') < html.indexOf('id="askWarn"') && html.indexOf('id="askWarn"') < html.indexOf('id="askThread"'));
  assert.ok(/<input type="checkbox" id="sAskWarn">/.test(html) && html.includes('<b>Spoiler uyarısı</b>'));
  assert.ok(app.includes('askNoWarn: false') && app.includes('warn = !conn.askNoWarn'));
  assert.ok(ask.includes('if (!host().cfg().warn) return { ctx };'));
});

test('seçimden soru', () => {
  assert.strictEqual(A.selQuestion('  Raskol­nikov, '), '“Raskolnikov” kim?');
  assert.strictEqual(A.selQuestion('Sofya Semyonovna'), '“Sofya Semyonovna” kim?');
  assert.ok(A.selQuestion('o gün köprünün üstünde olanları kimse unutmadı').startsWith('Şu kısmı açıklar mısın:'));
  assert.strictEqual(A.selQuestion('   '), '');
});

test('cevap biçimi: HTML kaçışlı, kalın ve madde', () => {
  assert.strictEqual(A.mdLite('<img src=x>'), '<p>&lt;img src=x&gt;</p>');
  assert.strictEqual(A.mdLite('**Ali** geldi.\n\n- bir\n* iki'), '<p><b>Ali</b> geldi.</p><ul><li>bir</li><li>iki</li></ul>');
});

test('bölüme özel sorular: yalnız verilen bölüm metni gider, en çok 3 soru', async () => {
  const f = reply(200, okJson('İşte sorular:\n1. Ali neden eve döndü?\n- **Veli kimdi?**\nKapıyı kim açtı?\nSonra ne oldu?'));
  const qs = await A.suggest({ fetch: f, key: 'sahte-anahtar', text: 'Bölüm metni.' });
  assert.deepStrictEqual(qs, ['Ali neden eve döndü?', 'Veli kimdi?', 'Kapıyı kim açtı?']);
  assert.deepStrictEqual(reply.last.body.contents, [{ role: 'user', parts: [{ text: 'Bölüm metni.' }] }]);
  assert.ok(reply.last.body.systemInstruction.parts[0].text.includes('sonrasını ima etme'));
  assert.ok(!reply.last.opts.body.includes('sahte-anahtar'));
});

test('bölümün okunan kısmı: başlıktan okunan yere kadar', () => {
  const secs = [{ text: 'Önceki. Bölüm iki başı.', marks: [{ offset: 0, label: 'Bir' }, { offset: 8, label: 'İki' }] }, { text: 'Devamı okundu. Gizli.', marks: [] }];
  const from = A.chapterStart(secs, 1, 5);
  assert.deepStrictEqual(from, { sec: 0, offset: 8, label: 'İki' });
  assert.strictEqual(A.chapterSlice(secs, from, 14), 'Bölüm iki başı.\nDevamı okundu.');
  assert.strictEqual(A.chapterSlice(secs.slice(0, 1), from, 13), 'Bölüm');
  assert.strictEqual(A.chapterStart([{ marks: [] }], 0, 3), null);
});

test('öykü kitabı algılama: künye, başlık, tanıtım ve roman koruması', () => {
  // Negatif koruma: roman türü varken öykü türü yoksa başlık/tanıtım öyküye çevirmez
  assert.deepStrictEqual(A.detectStoryBook({ title: 'Bütün Öyküleri', genres: ['Roman'], description: 'Birbirinden bağımsız öyküler' }), { story: false, reason: 'genre-novel' });
  assert.deepStrictEqual(A.detectStoryBook({ title: 'X', genres: ['Novel'] }), { story: false, reason: 'genre-novel' });
  assert.deepStrictEqual(A.detectStoryBook({ title: 'X', genres: ['Novella'] }), { story: false, reason: 'genre-novel' });
  assert.deepStrictEqual(A.detectStoryBook({ title: 'X', genres: ['Nehir Roman'] }), { story: false, reason: 'genre-novel' });
  // Roman + Öykü birlikteyse öykü kazanır
  assert.deepStrictEqual(A.detectStoryBook({ title: 'X', genres: ['Roman', 'Öykü'] }), { story: true, reason: 'genre' });
  // Künye eşleşmeleri (yumuşak tire ve Türkçe büyük/küçük harf dahil)
  for (const g of ['Öy\u00ADkü', 'Hikâye', 'Türk Edebiyatı / Hikaye', 'Short Stories', 'Antoloji', 'Masal']) {
    assert.deepStrictEqual(A.detectStoryBook({ genres: [g] }), { story: true, reason: 'genre' }, g);
  }
  // Başlık eşleşmeleri
  for (const title of ['Bütün Öyküleri', 'Seçme Öyküler', 'Toplu Öyküler', 'İstanbul Hikâyeleri', 'Modern Antoloji', 'Anadolu Masalları', 'Short Stories']) {
    assert.deepStrictEqual(A.detectStoryBook({ title }), { story: true, reason: 'title' }, title);
  }
  // Tanıtım eşleşmeleri
  assert.deepStrictEqual(A.detectStoryBook({ title: 'Lokanta', description: 'Yazarın bu öykü kitabında birbirinden bağımsız hayatlar yer alıyor.' }), { story: true, reason: 'description' });
  assert.deepStrictEqual(A.detectStoryBook({ title: 'Seçki', description: 'Unutulmaz hikâyelerden oluşan bir derleme.' }), { story: true, reason: 'description' });
  assert.deepStrictEqual(A.detectStoryBook({ title: 'Book', description: 'A moving story collection.' }), { story: true, reason: 'description' });
  // Roman tanıtımlarındaki tekil "hayat hikayesi" / "öyküsü" yakalanmaz
  assert.deepStrictEqual(A.detectStoryBook({ title: 'Sefiller', description: 'Bu roman bir adamın zorlu hayat hikayesini anlatır.' }), { story: false, reason: 'default' });
  assert.deepStrictEqual(A.detectStoryBook({ title: 'Yol', description: 'Bir çocuğun büyüme öyküsü.' }), { story: false, reason: 'default' });
  assert.deepStrictEqual(A.detectStoryBook(null), { story: false, reason: 'default' });
});

test('öykü modu isteği: SYSTEM_STORY, öykü başlığı, rol yok ve önbellek ön eki sabit', () => {
  const a = A.buildRequest({ ...base, story: true, chapter: 'Hoşça Kal Lokantası', who: 'Ali', nick: true }).body;
  const b = A.buildRequest({ ...base, story: true, chapter: 'Hoşça Kal Lokantası', question: 'Tema ne?', history: [{ q: 'Ali kim?', a: 'Bir konuk.' }] }).body;
  assert.deepStrictEqual(a.systemInstruction, b.systemInstruction);
  assert.deepStrictEqual(a.contents[0].parts[0], b.contents[0].parts[0]);
  const sys = a.systemInstruction.parts[0].text;
  assert.ok(sys.includes('tek bir bağımsız öykü') && sys.includes('başka öykülerden') && sys.includes('Hiçbir öykü kişisinin yerine geçip'));
  assert.ok(a.contents[0].parts[0].text.startsWith('ÖYKÜ METNİ (okurun bu öyküde okuduğu yere kadar):\n'));
  const last = a.contents.at(-1).parts.at(-1).text;
  assert.ok(last.includes('(Okur şu an "Hoşça Kal Lokantası" öyküsünde.)\n'));
  assert.ok(!last.includes('ROL:'));
});

test('öykü modu önerileri: SUGGEST_STORY kullanılır, merakı açık kalan kuralı yok', async () => {
  const req = A.buildSuggestRequest({ text: 'Öykü metni.', story: true }).body;
  const sys = req.systemInstruction.parts[0].text;
  assert.ok(sys.includes('dönüm noktası') && sys.includes('tema') && sys.includes('sonun bıraktığı anlam'));
  assert.ok(!sys.includes('henüz çözülmemiş, merakı açık kalan'));
  const f = reply(200, okJson('1. Olay nasıl kırıldı?\n2. Ana tema ne?\n3. Son ne hissettiriyor?'));
  const qs = await A.suggest({ fetch: f, key: 'sahte-anahtar', text: 'Öykü metni.', story: true });
  assert.deepStrictEqual(qs, ['Olay nasıl kırıldı?', 'Ana tema ne?', 'Son ne hissettiriyor?']);
  assert.ok(reply.last.body.systemInstruction.parts[0].text.includes('tek bir bağımsız öykünün'));
});

test('seçimden soru: öykü modunda kısa seçim öyküdeki yeri sorar', () => {
  assert.strictEqual(A.selQuestion('  Raskol­nikov, ', { story: true }), '“Raskolnikov” bu öyküdeki yeri ne?');
  assert.strictEqual(A.selQuestion('Hoşça Kal Lokantası', { story: true }), '“Hoşça Kal Lokantası” bu öyküdeki yeri ne?');
  assert.strictEqual(A.selQuestion('Raskolnikov', { story: false }), '“Raskolnikov” kim?');
  assert.ok(A.selQuestion('o gün lokantanın kapısında bekleyenlerin yüzündeki ifade unutulmazdı', { story: true }).startsWith('Şu kısmı açıklar mısın:'));
});

test('öykü modu arayüz ve akış bağları: düğme sırası, stiller ve depolama anahtarları', () => {
  const read = p => require('fs').readFileSync(require('path').join(__dirname, '..', p), 'utf8');
  const html = read('index.html'), css = read('style.css'), ask = read('ask.js');
  assert.ok(html.indexOf('id="askSub"') < html.indexOf('class="askMeta"') && html.indexOf('id="askMode"') < html.indexOf('id="askWarn"'));
  assert.ok(css.includes('.askMeta{') && css.includes('.askModeBtn{'));
  for (const s of ['varak.askMode.', 'varak.askStoryRead.', 'STORY_RECAP', 'STORY_THEME', 'isFarStory', 'storyBounds', "isStory(cur)", "'s:'"]) {
    assert.ok(ask.includes(s), s);
  }
});

/* ---------- DeepSeek (opsiyonel ikinci sağlayıcı) testleri ---------- */
const dsJson = (content, extra = {}) => ({
  id: 'cmpl-test',
  model: 'deepseek-flash',
  choices: [{ index: 0, message: { role: 'assistant', content, ...(extra.reasoning ? { reasoning_content: extra.reasoning } : {}) }, finish_reason: extra.finish || 'stop' }],
  ...(extra.usage ? { usage: extra.usage } : {}),
});

test('sağlayıcı geçişi: varsayılan Gemini kalır, bilinmeyen değer Gemini olur, DeepSeek tanınır', () => {
  assert.strictEqual(A.DEFAULT_PROVIDER, 'gemini');
  assert.strictEqual(A.normalizeProvider(), 'gemini');
  assert.strictEqual(A.normalizeProvider(''), 'gemini');
  assert.strictEqual(A.normalizeProvider('bilinmeyen'), 'gemini');
  assert.strictEqual(A.normalizeProvider('deepseek'), 'deepseek');
  assert.strictEqual(A.normalizeProvider(' DeepSeek '), 'deepseek');
  // Sağlayıcı verilmezse mevcut Gemini yolu aynen korunur
  const gem = A.buildRequest(base);
  assert.ok(gem.url.includes('generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent'));
  assert.ok(Array.isArray(gem.body.contents));
  // DeepSeek seçilince OpenAI uyumlu uç nokta kullanılır
  const ds = A.buildRequest({ ...base, provider: 'deepseek' });
  assert.strictEqual(ds.url, 'https://api.deepseek.com/v1/chat/completions');
  assert.strictEqual(ds.body.model, 'deepseek-flash');
  assert.ok(Array.isArray(ds.body.messages));
});

test('DeepSeek doğrudan istek: adres, model, Bearer başlığı, anahtar gövdede/URLde yok', async () => {
  let seenUsage = null;
  const usage = { prompt_tokens: 1200, prompt_cache_hit_tokens: 1024, prompt_cache_miss_tokens: 176, completion_tokens: 45, total_tokens: 1245 };
  const f = reply(200, dsJson('Bir adam.', { usage }));
  const out = await A.ask({ ...base, provider: 'deepseek', key: 'sahte-ds-anahtar', fetch: f, onUsage: u => { seenUsage = u; } });
  assert.strictEqual(out, 'Bir adam.');
  assert.strictEqual(reply.last.url, 'https://api.deepseek.com/v1/chat/completions');
  assert.strictEqual(reply.last.opts.method, 'POST');
  assert.strictEqual(reply.last.opts.headers.Authorization, 'Bearer sahte-ds-anahtar');
  assert.strictEqual(reply.last.opts.headers['x-goog-api-key'], undefined);
  assert.ok(!reply.last.url.includes('sahte-ds-anahtar'));
  assert.ok(!reply.last.opts.body.includes('sahte-ds-anahtar'));
  assert.strictEqual(reply.last.body.model, 'deepseek-flash');
  assert.strictEqual(reply.last.body.max_tokens, 8192);
  assert.deepStrictEqual(seenUsage, { promptTokens: 1200, cacheHit: 1024, cacheMiss: 176, completionTokens: 45, reasoningTokens: 0, totalTokens: 1245 });

  // Doğrudan modda özel model adı geçerli
  const custom = A.buildRequest({ ...base, provider: 'deepseek', model: 'deepseek-v4-pro' });
  assert.strictEqual(custom.body.model, 'deepseek-v4-pro');
  assert.strictEqual(custom.body.reasoning_effort, 'low');
  // Eski/özel model adında reasoning_effort gönderilmez
  const other = A.buildRequest({ ...base, provider: 'deepseek', model: 'deepseek-chat' });
  assert.strictEqual(other.body.model, 'deepseek-chat');
  assert.strictEqual(other.body.reasoning_effort, undefined);
});

test('DeepSeek proxy modu: aynı sunucu adresinde /v1/chat/completions, Bearer bağlantı kodu, varsayılan model', async () => {
  const f = reply(200, dsJson('Tamam.'));
  const out = await A.ask({ ...base, provider: 'deepseek', key: 'sahte-kod', base: 'https://ornek.invalid/varak-sor/', model: 'baska-model', fetch: f });
  assert.strictEqual(out, 'Tamam.');
  assert.strictEqual(reply.last.url, 'https://ornek.invalid/varak-sor/v1/chat/completions');
  assert.strictEqual(reply.last.opts.headers.Authorization, 'Bearer sahte-kod');
  assert.strictEqual(reply.last.opts.headers['x-goog-api-key'], undefined);
  assert.strictEqual(reply.last.body.model, 'deepseek-flash');
  await assert.rejects(A.ask({ ...base, provider: 'deepseek', base: 'https://ornek.invalid', key: 'sahte-kod', fetch: reply(401, {}) }), e => {
    assert.match(e.message, /bağlantı kodu/);
    assert.match(e.message, /sunucudaki DeepSeek anahtarı/);
    return true;
  });
});

test('DeepSeek önbellek sırası: sabit talimat -> kitap metni -> geçmiş -> soru korunur', () => {
  const a = A.buildRequest({ ...base, provider: 'deepseek', chapter: '1. Bölüm' }).body;
  const b = A.buildRequest({ ...base, provider: 'deepseek', question: 'Ne oldu?', chapter: '2. Bölüm', history: [{ q: 'Ali kim?', a: 'Bir adam.' }] }).body;
  assert.deepStrictEqual(a.messages[0], b.messages[0]);
  assert.strictEqual(a.messages[0].role, 'system');
  const bookPrefix = 'KİTAP METNİ (okurun okuduğu yere kadar):\nAli eve geldi.\n\n';
  assert.ok(a.messages[1].content.startsWith(bookPrefix));
  assert.ok(b.messages[1].content.startsWith(bookPrefix));
  assert.deepStrictEqual(b.messages.map(m => m.role), ['system', 'user', 'assistant', 'user']);
  assert.ok(b.messages.at(-1).content.includes('2. Bölüm') && b.messages.at(-1).content.endsWith('Ne oldu?'));
  // Okudukça metin sondan uzar: eski metin yeni isteğin ön eki kalır
  const c = A.buildRequest({ ...base, provider: 'deepseek', bookText: base.bookText + ' Sonra uyudu.' }).body;
  assert.ok(c.messages[1].content.startsWith('KİTAP METNİ (okurun okuduğu yere kadar):\nAli eve geldi.'));
  // Geçmiş en fazla son 6 tur
  const history = Array.from({ length: 9 }, (_, i) => ({ q: 's' + i, a: 'c' + i }));
  const longReq = A.buildRequest({ ...base, provider: 'deepseek', history }).body;
  assert.strictEqual(longReq.messages.length, 1 + 6 * 2 + 1);
  assert.ok(longReq.messages[1].content.endsWith('s3'));
});

test('DeepSeek düşünme düzeyi: MINIMAL->none, LOW/varsayılan->low, HIGH->high', () => {
  const eff = thinking => A.buildRequest({ ...base, provider: 'deepseek', thinking }).body.reasoning_effort;
  assert.strictEqual(eff('MINIMAL'), 'none');
  assert.strictEqual(eff('LOW'), 'low');
  assert.strictEqual(eff(''), 'low');
  assert.strictEqual(eff('MEDIUM'), 'low');
  assert.strictEqual(eff('HIGH'), 'high');
});

test('DeepSeek öykü modu, kişi sohbeti ("hep ben") ve kişi listesi / öneriler çalışır', async () => {
  // Öykü modu
  const st = A.buildRequest({ ...base, provider: 'deepseek', story: true, chapter: 'Lokanta', who: 'Ali', nick: true }).body;
  assert.ok(st.messages[0].content.includes('tek bir bağımsız öykü'));
  assert.ok(st.messages[1].content.startsWith('ÖYKÜ METNİ (okurun bu öyküde okuduğu yere kadar):\n'));
  assert.ok(!st.messages.at(-1).content.includes('ROL:'));

  // Kişi rolü ("hep ben" kuralı + önbellek ön eki sabit)
  const normal = A.buildRequest({ ...base, provider: 'deepseek' }).body;
  const role = A.buildRequest({ ...base, provider: 'deepseek', who: 'Vittoria Vetra', nick: true, question: 'Neden gittin?' }).body;
  assert.deepStrictEqual(normal.messages[0], role.messages[0]);
  const last = role.messages.at(-1).content;
  assert.ok(last.includes('ROL: Vittoria Vetra\n(Sen Vittoria Vetra kişisisin.'));
  assert.ok(last.includes('Gerçek adın ve kimliğin henüz açıklanmadı'));

  // Kişi listesi (json_object sarmalayıcı desteği)
  const castPayload = JSON.stringify({ list: [person('Maximilian Kohler'), person('Vittoria Vetra')] });
  const cf = reply(200, dsJson(castPayload));
  const list = await A.cast({ fetch: cf, provider: 'deepseek', key: 'sahte-ds-anahtar', bookText: story });
  assert.deepStrictEqual(list.map(p => p.name), ['Maximilian Kohler', 'Vittoria Vetra']);
  assert.deepStrictEqual(reply.last.body.response_format, { type: 'json_object' });
  assert.strictEqual(reply.last.body.messages[0].content, normal.messages[0].content);

  // Öneriler
  const sf = reply(200, dsJson('1. Ali neden döndü?\n2. Veli kim?\n3. Kapı niye açıktı?'));
  const qs = await A.suggest({ fetch: sf, provider: 'deepseek', key: 'sahte-ds-anahtar', text: 'Öykü metni.', story: true });
  assert.deepStrictEqual(qs, ['Ali neden döndü?', 'Veli kim?', 'Kapı niye açıktı?']);
  assert.strictEqual(reply.last.body.reasoning_effort, 'none');
});

test('DeepSeek yanıt ayrıştırma: reasoning_content gizli, yarıda kesilme ve boş/engelli yanıt', () => {
  assert.strictEqual(A.parseAnswer(dsJson('Açık cevap.', { reasoning: 'gizli düşünce' }), 'deepseek'), 'Açık cevap.');
  assert.strictEqual(A.parseAnswer(dsJson('Yarım kaldı', { finish: 'length' }), 'deepseek'), 'Yarım kaldı…');
  assert.throws(() => A.parseAnswer(dsJson('', { finish: 'content_filter' }), 'deepseek'), /güvenlik süzgecine/);
  assert.throws(() => A.parseAnswer(dsJson('   ', { finish: 'length' }), 'deepseek'), /Cevap yarım kaldı/);
  assert.throws(() => A.parseAnswer({ choices: [] }, 'deepseek'), /DeepSeek bu soruya cevap vermedi/);
});

test('DeepSeek usage ve önbellek token ayrıştırma güvenli çalışır', () => {
  const u1 = A.parseUsage({
    usage: { prompt_tokens: 61234, prompt_cache_hit_tokens: 58880, prompt_cache_miss_tokens: 2354, completion_tokens: 412, total_tokens: 61646 },
  }, 'deepseek');
  assert.deepStrictEqual(u1, { promptTokens: 61234, cacheHit: 58880, cacheMiss: 2354, completionTokens: 412, reasoningTokens: 0, totalTokens: 61646 });
  assert.ok(A.formatUsage(u1).includes('isabet') && A.formatUsage(u1).includes('412'));
  assert.ok(!A.formatUsage(u1).includes('Düşünme'));

  // prompt_tokens_details.cached_tokens yedeği
  const u2 = A.parseUsage({
    usage: { prompt_tokens: 500, completion_tokens: 60, prompt_tokens_details: { cached_tokens: 320 } },
  }, 'deepseek');
  assert.deepStrictEqual(u2, { promptTokens: 500, cacheHit: 320, cacheMiss: 180, completionTokens: 60, reasoningTokens: 0, totalTokens: 560 });

  // Cache hit 0 iken temiz özet
  const u3 = A.parseUsage({ usage: { prompt_tokens: 200, prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: 200, completion_tokens: 30 } }, 'deepseek');
  assert.ok(A.formatUsage(u3).startsWith('Girdi:') && A.formatUsage(u3).includes('30'));

  // Eksik veya bozuk alanlarda patlamaz
  for (const bad of [null, undefined, {}, { usage: null }, { usage: 'x' }, { usage: { prompt_tokens: -5, completion_tokens: NaN } }]) {
    assert.strictEqual(A.parseUsage(bad, 'deepseek'), null);
  }
  assert.strictEqual(A.formatUsage(null), '');
});

const dsErrors = [
  ['bakiye yetersiz (402)', 402, { error: { type: 'insufficient_balance', message: 'Insufficient Balance' } }, /bakiyesi yetersiz/],
  ['geçersiz anahtar (401)', 401, { error: { type: 'authentication_error', message: 'Authentication Fails, Your api key is invalid' } }, /DeepSeek API anahtarı geçersiz/],
  ['dakikalık sınır (429)', 429, { error: { type: 'rate_limit_error', message: 'Rate limit reached' } }, /dakikalık/],
  ['dakikalık süre (429)', 429, { error: { type: 'rate_limit_error', message: 'Please retry in 18.2s' } }, /Yaklaşık 19 saniye/],
  ['model bulunamadı (404)', 404, { error: { code: 'model_not_found', message: 'Model does not exist' } }, /modeli bulunamadı/],
  ['sunucu yoğun (503)', 503, { error: { message: 'Server Overloaded' } }, /DeepSeek şu an çok yoğun/],
  ['bilinmeyen (422)', 422, { error: { message: 'Invalid parameters' } }, /Cevap alınamadı/],
];
for (const [name, status, json, re] of dsErrors) {
  test('DeepSeek uyarı: ' + name, async () => {
    await assert.rejects(A.ask({ ...base, provider: 'deepseek', key: 'sahte-ds-anahtar', fetch: reply(status, json) }), e => {
      assert.match(e.message, re);
      assert.doesNotMatch(e.message, /\d{3}|sahte|authentication_error|insufficient_balance|Overloaded/);
      return true;
    });
  });
}

test('DeepSeek uyarı: anahtar boş ve internet yok', async () => {
  await assert.rejects(A.ask({ ...base, provider: 'deepseek', key: '', fetch: reply(200, dsJson('x')) }), /DeepSeek API anahtar/);
  await assert.rejects(A.ask({ ...base, provider: 'deepseek', key: 'sahte', fetch: async () => { throw new TypeError('Failed to fetch'); } }), /İnternet bağlantısı yok/);
});

test('DeepSeek ayar arayüzü ve gizli anahtar koruması: Gemini varsayılan, anahtar yedeğe/localStoragea girmez', () => {
  const read = p => require('fs').readFileSync(require('path').join(__dirname, '..', p), 'utf8');
  const html = read('index.html'), app = read('app.js'), ask = read('ask.js'), css = read('style.css');
  assert.ok(html.includes('id="sAskProvider"') && html.includes('<option value="gemini">Gemini (varsayılan)</option>') && html.includes('<option value="deepseek">DeepSeek</option>'));
  assert.ok(html.includes('id="sAskProxy"') && html.includes('API anahtarı sunucu üzerinden yönetilir; telefona girilmez. Sağlayıcıyı değiştirmen yeterli.'));
  assert.ok(html.includes('id="sAskDirect"') && html.includes('Sunucu bağlantısı yoksa kendi API anahtarını burada girebilirsin.'));
  assert.ok(html.includes('id="sDeepseekKey"') && html.includes('id="sDeepseekModel"'));
  assert.ok(app.includes("askProvider: 'gemini'") && app.includes('deepseekKey: \'\'') && app.includes('deepseekModel: \'\''));
  assert.ok(app.includes('deepseekKey: conn.deepseekKey') && app.includes('geminiKey, deepseekKey, askCode, askUrl'));
  assert.ok(ask.includes('provider: cfg.provider') && ask.includes('onUsage:') && ask.includes('askUsage'));
  assert.ok(css.includes('.askUsage{') && css.includes('.askProxyBox{'));
});

test('DeepSeek düşünme bütçesi: boş içerik + reasoning_content + length ayrı hata verir; cast/suggest minimal effort ve geniş max_tokens kullanır', () => {
  // reasoning_content doluyken content boş ve finish_reason length -> düşünme bütçesi uyarısı
  assert.throws(
    () => A.parseAnswer(dsJson('', { reasoning: 'Çok uzun düşündüm...', finish: 'length' }), 'deepseek'),
    e => /düşünme bütçesini doldurdu/.test(e.message) && !/Cevap yarım kaldı/.test(e.message)
  );
  // reasoning_content gizli olsa bile reasoning_tokens > 0 + length -> düşünme bütçesi uyarısı
  assert.throws(
    () => A.parseAnswer(dsJson('  ', { finish: 'length', usage: { completion_tokens: 8192, completion_tokens_details: { reasoning_tokens: 8192 } } }), 'deepseek'),
    /düşünme bütçesini doldurdu/
  );
  // İçerik varsa length hâlâ kesilmiş yanıt olarak döner
  assert.strictEqual(A.parseAnswer(dsJson('Kısa yanıt', { reasoning: 'düşünce', finish: 'length' }), 'deepseek'), 'Kısa yanıt…');

  // buildSuggestRequest & buildCastRequest: DeepSeek için reasoning_effort: none ve yeterli max_tokens
  const dsSug = A.buildSuggestRequest({ provider: 'deepseek', text: 'Bölüm metni.' }).body;
  assert.strictEqual(dsSug.reasoning_effort, 'none');
  assert.ok(dsSug.max_tokens >= 1500 && dsSug.max_tokens <= 8192);

  const dsCast = A.buildCastRequest({ provider: 'deepseek', thinking: 'HIGH', bookText: 'Metin.' }).body;
  assert.strictEqual(dsCast.reasoning_effort, 'none');
  assert.strictEqual(dsCast.max_tokens, 8192);
  assert.deepStrictEqual(dsCast.response_format, { type: 'json_object' });

  // Gemini varsayılanları bozulmaz
  const gemSug = A.buildSuggestRequest({ text: 'Bölüm metni.' }).body;
  assert.strictEqual(gemSug.generationConfig.maxOutputTokens, 800);
  assert.strictEqual(A.buildCastRequest(base).body.generationConfig.thinkingConfig.thinkingLevel, 'MEDIUM');
});

test('DeepSeek usage: completion_tokens_details.reasoning_tokens ayrıştırılır ve >0 iken ayrı gösterilir', () => {
  const uHit = A.parseUsage({
    usage: {
      prompt_tokens: 10000,
      prompt_cache_hit_tokens: 8000,
      prompt_cache_miss_tokens: 2000,
      completion_tokens: 650,
      completion_tokens_details: { reasoning_tokens: 420 },
      total_tokens: 10650,
    },
  }, 'deepseek');
  assert.strictEqual(uHit.reasoningTokens, 420);
  const fHit = A.formatUsage(uHit);
  assert.ok(fHit.includes('isabet') && fHit.includes('Yanıt: 650 token') && fHit.includes('Düşünme: 420 token'), fHit);

  const uNoHit = A.parseUsage({
    usage: {
      prompt_tokens: 400,
      completion_tokens: 150,
      completion_tokens_details: { reasoning_tokens: 95 },
    },
  }, 'deepseek');
  assert.strictEqual(uNoHit.reasoningTokens, 95);
  const fNoHit = A.formatUsage(uNoHit);
  assert.ok(fNoHit.startsWith('Girdi: 400') && fNoHit.includes('Düşünme: 95 token'), fNoHit);

  // reasoning_tokens: 0 iken Düşünme bölümü görünmez
  const uZero = A.parseUsage({
    usage: { prompt_tokens: 400, completion_tokens: 50, completion_tokens_details: { reasoning_tokens: 0 } },
  }, 'deepseek');
  assert.strictEqual(uZero.reasoningTokens, 0);
  assert.ok(!A.formatUsage(uZero).includes('Düşünme'));
});

test('DeepSeek bağlam sınırı: DEEPSEEK_MAX_CHARS uygulanır, Gemini MAX_CHARS korunur ve 400 context/model/param hataları ayrışır', async () => {
  assert.strictEqual(A.MAX_CHARS, 2500000);
  assert.ok(A.DEEPSEEK_MAX_CHARS > 50000 && A.DEEPSEEK_MAX_CHARS < A.MAX_CHARS);

  const longText = 'A'.repeat(A.DEEPSEEK_MAX_CHARS + 5000) + 'SON_KISIM';
  const dsClipped = A.clipBook(longText, 'deepseek');
  assert.strictEqual(dsClipped.length, A.DEEPSEEK_MAX_CHARS);
  assert.ok(dsClipped.endsWith('SON_KISIM'));
  // Gemini sınırı bozulmaz
  assert.strictEqual(A.clipBook(longText, 'gemini').length, longText.length);
  assert.strictEqual(A.clipBook(longText).length, longText.length);
  // buildRequest DeepSeek için otomatik kırpar
  const dsReq = A.buildRequest({ ...base, provider: 'deepseek', bookText: longText }).body;
  assert.ok(dsReq.messages[1].content.length < longText.length);
  assert.ok(dsReq.messages[1].content.includes('SON_KISIM'));

  // 400 context_length_exceeded / maximum context length
  await assert.rejects(
    A.ask({ ...base, provider: 'deepseek', key: 'sahte', fetch: reply(400, { error: { code: 'context_length_exceeded', message: 'This model maximum context length is 131072 tokens.' } }) }),
    /uzunluk sınırını aştı/
  );
  await assert.rejects(
    A.ask({ ...base, provider: 'deepseek', key: 'sahte', fetch: reply(400, { error: { type: 'invalid_request_error', message: 'maximum context length exceeded' } }) }),
    /uzunluk sınırını aştı/
  );
  // 400 model hatası
  await assert.rejects(
    A.ask({ ...base, provider: 'deepseek', key: 'sahte', fetch: reply(400, { error: { type: 'invalid_request_error', message: 'Invalid model name' } }) }),
    /modeli bulunamadı/
  );
  // 400 parametre hatası (generic other yerine açık mesaj)
  await assert.rejects(
    A.ask({ ...base, provider: 'deepseek', key: 'sahte', fetch: reply(400, { error: { type: 'invalid_request_error', message: "Unknown parameter: 'reasoning_effort'" } }) }),
    /desteklenmeyen bir ayar/
  );
});

test('zaman aşımı (TimeoutError) ve 503 load balancer sınıflandırması doğru çalışır', async () => {
  // fetch TimeoutError -> çevrimdışı değil zaman aşımı
  const timeoutErr = Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' });
  await assert.rejects(
    A.ask({ ...base, provider: 'deepseek', key: 'sahte', fetch: async () => { throw timeoutErr; } }),
    e => /zaman aşımına uğradı/.test(e.message) && !/İnternet bağlantısı yok/.test(e.message)
  );
  await assert.rejects(
    A.ask({ ...base, fetch: async () => { throw timeoutErr; } }),
    /zaman aşımına uğradı/
  );
  // res.json() sırasında TimeoutError -> yine zaman aşımı
  await assert.rejects(
    A.ask({ ...base, provider: 'deepseek', key: 'sahte', fetch: async () => ({ ok: true, status: 200, json: async () => { throw timeoutErr; } }) }),
    /zaman aşımına uğradı/
  );

  // 503 "load balancer" yanıtı asla bakiye (billing) hatası sayılmaz -> yoğun (busy)
  await assert.rejects(
    A.ask({ ...base, provider: 'deepseek', key: 'sahte', fetch: reply(503, { error: { message: 'Upstream load balancer unavailable' } }) }),
    e => /DeepSeek şu an çok yoğun/.test(e.message) && !/bakiye/i.test(e.message)
  );
  await assert.rejects(
    A.ask({ ...base, provider: 'deepseek', key: 'sahte', fetch: reply(502, { error: { message: 'Bad gateway: load balancer timeout' } }) }),
    /DeepSeek şu an çok yoğun/
  );
  // 400 içinde çıplak "load balancer" da bakiye sayılmaz
  await assert.rejects(
    A.ask({ ...base, provider: 'deepseek', key: 'sahte', fetch: reply(400, { error: { message: 'load balancer rejected request' } }) }),
    e => !/bakiye/i.test(e.message)
  );
  // Gerçek bakiye hatası hâlâ yakalanır
  await assert.rejects(
    A.ask({ ...base, provider: 'deepseek', key: 'sahte', fetch: reply(400, { error: { message: 'Insufficient balance in account' } }) }),
    /bakiyesi yetersiz/
  );
});

test('tur bazlı sağlayıcı takibi: Gemini/DeepSeek geçişi eski turların kullanım satırını gizlemez veya bozmaz', () => {
  const dsTurn = {
    q: 'Soru 1',
    a: 'Cevap 1',
    provider: 'deepseek',
    usage: { promptTokens: 5000, cacheHit: 4000, cacheMiss: 1000, completionTokens: 200, reasoningTokens: 50, totalTokens: 5200 },
  };
  const gemTurn = {
    q: 'Soru 2',
    a: 'Cevap 2',
    provider: 'gemini',
    usage: { promptTokens: 5000, cacheHit: 0, cacheMiss: 5000, completionTokens: 200, totalTokens: 5200 },
  };
  const legacyTurn = {
    q: 'Soru 3',
    a: 'Cevap 3',
    usage: { promptTokens: 5000, cacheHit: 4000, cacheMiss: 1000, completionTokens: 200, totalTokens: 5200 },
  };
  const dsRow = A.formatTurnUsage(dsTurn);
  assert.ok(dsRow.includes('isabet') && dsRow.includes('Düşünme: 50 token'), dsRow);
  assert.strictEqual(A.formatTurnUsage(gemTurn), '');
  assert.strictEqual(A.formatTurnUsage(legacyTurn), '');
  assert.strictEqual(A.formatTurnUsage(null), '');

  // ask.js bağlantıları: turn.provider kaydedilir, C.formatTurnUsage(t) ile gösterilir, C.clipBook sağlayıcı alır ve TimeoutError işlenir
  const askSrc = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'ask.js'), 'utf8');
  assert.ok(askSrc.includes('provider: C.normalizeProvider(cfg.provider)'));
  assert.ok(askSrc.includes('C.formatTurnUsage(t)'));
  assert.ok(!askSrc.includes("cfg.provider === 'deepseek' && C.formatUsage"));
  assert.ok(askSrc.includes('C.clipBook(ctx.text, cfg.provider)'));
  assert.ok(askSrc.includes("e.name === 'TimeoutError'"));
  // Anahtar veya sunucu bağlantısı yokken her iki seçeneği de gösteren metin ve düğme
  assert.ok(askSrc.includes('sunucu bağlantısını kurman veya ayarlardan kendi DeepSeek API anahtarını girmen gerekiyor.'));
  assert.ok(askSrc.includes('sunucu bağlantısını kurman veya ayarlardan kendi Gemini API anahtarını girmen gerekiyor.'));
  assert.ok(askSrc.includes("'Bağlan / Ayarlar'"));
});
