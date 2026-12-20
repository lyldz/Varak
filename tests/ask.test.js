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
  assert.strictEqual(A.selQuestion('  Raskol­nikov, '), '“Raskolnikov” kim ya da ne?');
  assert.strictEqual(A.selQuestion('Sofya Semyonovna'), '“Sofya Semyonovna” kim ya da ne?');
  assert.strictEqual(A.selQuestion('kırmızı kapı'), '“kırmızı kapı” kim ya da ne?');
  assert.strictEqual(A.selQuestion('antimadde'), '“antimadde” kim ya da ne?');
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
  assert.strictEqual(A.selQuestion('Raskolnikov', { story: false }), '“Raskolnikov” kim ya da ne?');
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

/* ---------- UX quick-win testleri ---------- */

test('DeepSeek kısaltma şeffaflığı: clipInfo, clipNote ve subLine sınır bilgisini doğru üretir', () => {
  const shortLen = A.DEEPSEEK_MAX_CHARS - 10;
  const exactLen = A.DEEPSEEK_MAX_CHARS;
  const overLen = A.DEEPSEEK_MAX_CHARS + 54321;

  // DeepSeek sınır altında veya eşitken kısaltma yok
  const under = A.clipInfo(shortLen, 'deepseek');
  assert.deepStrictEqual(under, { provider: 'deepseek', total: shortLen, limit: A.DEEPSEEK_MAX_CHARS, sent: shortLen, clipped: false });
  assert.strictEqual(A.clipInfo(exactLen, 'deepseek').clipped, false);
  assert.strictEqual(A.clipNote(shortLen, 'deepseek'), '');
  assert.strictEqual(A.subLine('12', 18000, under), '12. bölüm · 18 bin kelime okundu');

  // DeepSeek 200 bin karakteri aşınca kısaltma bilgisi, alt başlık ve tek seferlik not üretilir
  const over = A.clipInfo('x'.repeat(overLen), 'deepseek');
  assert.deepStrictEqual(over, { provider: 'deepseek', total: overLen, limit: A.DEEPSEEK_MAX_CHARS, sent: A.DEEPSEEK_MAX_CHARS, clipped: true });
  const sub = A.subLine('35', 45000, over);
  assert.strictEqual(sub, '35. bölüm · 45 bin kelime okundu · son ~200 bin karakter gönderilir');
  const note = A.clipNote(overLen, 'deepseek');
  assert.ok(note.includes('DeepSeek') && note.includes('~200 bin karakter') && note.includes('kısaltılır'), note);

  // Aynı uzunlukta Gemini kısaltılmaz
  const gem = A.clipInfo(overLen, 'gemini');
  assert.strictEqual(gem.clipped, false);
  assert.strictEqual(gem.limit, A.MAX_CHARS);
  assert.strictEqual(A.clipNote(overLen, 'gemini'), '');
  assert.strictEqual(A.subLine('35', 45000, gem), '35. bölüm · 45 bin kelime okundu');
});

test('meta satırı: sağlayıcı ve sunucu/doğrudan bağlantı yolu Gemini ve DeepSeek için her zaman gösterilir', () => {
  assert.strictEqual(A.metaLine({ warn: true, provider: 'gemini', base: 'https://ornek.invalid' }), 'Spoiler uyarısı: açık · Gemini · sunucu');
  assert.strictEqual(A.metaLine({ warn: true, provider: 'gemini', base: '' }), 'Spoiler uyarısı: açık · Gemini · doğrudan');
  assert.strictEqual(A.metaLine({ warn: false, provider: 'gemini', base: '' }), 'Spoiler uyarısı: kapalı · Gemini · doğrudan');
  assert.strictEqual(A.metaLine({ warn: true, provider: 'deepseek', base: 'https://ornek.invalid' }), 'Spoiler uyarısı: açık · DeepSeek · sunucu');
  assert.strictEqual(A.metaLine({ warn: false, provider: 'deepseek', base: '' }), 'Spoiler uyarısı: kapalı · DeepSeek · doğrudan');
  assert.strictEqual(A.metaLine(), 'Spoiler uyarısı: açık · Gemini · doğrudan');

  // Arayüz sözleşmesi: #askSpoil tıklanabilir düğme, taşmada üç nokta, dokununca ayarları açar
  const fs = require('node:fs'), path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  const ask = fs.readFileSync(path.join(__dirname, '..', 'ask.js'), 'utf8');
  assert.ok(/<button[^>]*id="askSpoil"[^>]*>/.test(html));
  assert.ok(css.includes('#askSpoil{') && css.includes('text-overflow:ellipsis'));
  assert.ok(ask.includes('C.metaLine(cfg)') && ask.includes("$('#askSpoil').onclick"));
});

test('öykü modu open(): collect() çözülene kadar önceki öykü sohbeti görünmez, hazırlık durumu gösterilir', async () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const makeEl = (tag, id = '') => {
    const node = {
      tagName: String(tag || 'div').toUpperCase(),
      id,
      className: '',
      hidden: false,
      disabled: false,
      title: '',
      value: '',
      _text: '',
      children: [],
      style: { setProperty() {} },
      classList: {
        _s: new Set(),
        toggle(c, on) { if (on === undefined) { if (this._s.has(c)) this._s.delete(c); else this._s.add(c); } else if (on) this._s.add(c); else this._s.delete(c); },
        remove(c) { this._s.delete(c); },
      },
      attributes: {},
      setAttribute(k, v) { this.attributes[k] = String(v); },
      get textContent() { return this.children.length ? this.children.map(c => c.textContent).join(' ') : this._text; },
      set textContent(v) { this._text = String(v ?? ''); this.children = []; },
      get innerHTML() { return this._html || ''; },
      set innerHTML(v) { this._html = String(v ?? ''); this.children = []; this._text = ''; },
      get lastElementChild() { return this.children[this.children.length - 1] || null; },
      append(...nodes) { this.children.push(...nodes); },
      cloneNode() { return makeEl(this.tagName); },
      querySelectorAll(sel) {
        if (sel === '.askQ') return this.children.filter(c => c.className === 'askQ');
        return [];
      },
      querySelector() { return null; },
      getBoundingClientRect() { return { top: 0, bottom: 20 }; },
      clientHeight: 400,
      scrollTop: 0,
      blur() {},
    };
    return node;
  };

  const ids = [
    'mAsk', 'askName', 'askSub', 'askSpoil', 'askMode', 'askWarn', 'askClipNote', 'askOffline',
    'askWho', 'askWhoNote', 'askThread', 'askSugs', 'askForm', 'askIn', 'askGo',
    'askClear', 'askSmall', 'askBig', 'sAskSize', 'sAskSmall', 'sAskBig', 'sAskClearAll',
    'askBtn', 'footAsk', 'askRecap', 'askPeople', 'askSoFar', 'askChips', 'askBar', 'btnAskSel',
  ];
  const els = new Map(ids.map(id => [id, makeEl('div', id)]));
  const svg = makeEl('svg');
  const store = new Map();
  const curBook = { id: 'book-story-1', title: 'Bütün Öyküleri', cfi: 'cfi-a' };
  let activeSecIdx = 0;
  let pendingSectionResolve = null;
  let settingsOpened = 0;

  const secTexts = [
    'Öykü A başı. ' + 'Kelime '.repeat(400),
    'Öykü B başı. ' + 'Sözcük '.repeat(400),
  ];
  const fv = {
    resolveHref: href => (href === 'a.xhtml' ? { index: 0, anchor: () => null } : { index: 1, anchor: () => null }),
    sectionLinear: () => true,
    sectionCount: () => 2,
    currentLocation: () => ({ start: { cfi: activeSecIdx === 0 ? 'cfi-a' : 'cfi-b' } }),
    cfiSectionIndex: cfi => (cfi === 'cfi-b' ? 1 : 0),
    askSection: async i => {
      if (pendingSectionResolve) {
        await new Promise(r => { pendingSectionResolve = r; });
      }
      const text = secTexts[i];
      return {
        text,
        offsetOfAnchor: () => 0,
        offsetOfCfi: (_cfi, isEnd) => (isEnd ? text.length : 0),
      };
    },
  };

  const cfg = { provider: 'deepseek', key: 'sahte-kod', base: 'https://ornek.invalid', model: '', think: '', show: true, warn: false };
  const doc = {
    hidden: false,
    activeElement: { blur() {} },
    body: makeEl('body'),
    querySelector: sel => {
      if (sel === '#askBtn svg') return svg;
      if (sel.startsWith('#')) return els.get(sel.slice(1)) || null;
      return null;
    },
    createElement: tag => makeEl(tag),
    addEventListener() {},
  };

  const sandbox = {
    window: null,
    document: doc,
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    },
    AbortController,
    AbortSignal,
    DOMException,
    setTimeout,
    clearTimeout,
    Promise,
  };
  sandbox.window = sandbox;
  sandbox.VarakAskCore = A;
  sandbox.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => dsJson('Öykü A cevabı.'),
  });
  sandbox.VarakAskHost = {
    getCur: () => curBook,
    getFv: () => fv,
    getView: () => ({ cfi: activeSecIdx === 0 ? 'cfi-a' : 'cfi-b' }),
    getToc: () => [{ href: 'a.xhtml', label: 'Öykü A' }, { href: 'b.xhtml', label: 'Öykü B' }],
    noteSection: () => -1,
    cfg: () => cfg,
    openModal() {},
    openSettings: () => { settingsOpened++; },
    reshot() {},
    toast() {},
    takeSelection: () => '',
  };

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ask.js'), 'utf8'), sandbox);

  // 1) Öykü A'da sohbet aç ve soru sor
  await sandbox.VarakAsk.open('Öykü A sorusu?');
  // Cevap tamamlanmasını bekle
  for (let i = 0; i < 10 && !els.get('askThread').textContent.includes('Öykü A cevabı.'); i++) {
    await new Promise(r => setImmediate(r));
  }
  assert.ok(els.get('askThread').textContent.includes('Öykü A sorusu?'));
  assert.strictEqual(els.get('askSpoil').textContent, 'Spoiler uyarısı: kapalı · DeepSeek · sunucu');

  // #askSpoil tıklanınca ayarlar açılır
  els.get('askSpoil').onclick();
  assert.strictEqual(settingsOpened, 1);

  // 2) Aynı kitapta Öykü B'ye geç ve collect() askıdayken open() çağır
  activeSecIdx = 1;
  pendingSectionResolve = () => {}; // askSection() beklesin
  const openPromise = sandbox.VarakAsk.open();

  // collect() henüz çözülmeden: Öykü A mesajları ASLA parlamaz, hazırlık durumu görünür
  const threadWhileLoading = els.get('askThread').textContent;
  assert.ok(!threadWhileLoading.includes('Öykü A sorusu?'), 'Eski öykü sorusu parlamamalı: ' + threadWhileLoading);
  assert.ok(!threadWhileLoading.includes('Öykü A cevabı.'), 'Eski öykü cevabı parlamamalı: ' + threadWhileLoading);
  assert.ok(threadWhileLoading.includes('Öykü hazırlanıyor'), threadWhileLoading);
  assert.strictEqual(els.get('askGo').disabled, true);
  assert.strictEqual(els.get('askSugs').hidden, true);

  // collect() çözülünce Öykü B'nin kendi boş durumu görünür
  const release = pendingSectionResolve;
  pendingSectionResolve = null;
  release();
  await openPromise;
  const threadAfter = els.get('askThread').textContent;
  assert.ok(!threadAfter.includes('Öykü A sorusu?'));
  assert.ok(!threadAfter.includes('Öykü hazırlanıyor'));
  assert.strictEqual(els.get('askGo').disabled, false);
  assert.strictEqual(els.get('askSugs').hidden, false);

  // 3) Öykü A'ya geri dönülünce Öykü A'nın sohbeti korunmuş olur
  activeSecIdx = 0;
  await sandbox.VarakAsk.open();
  assert.ok(els.get('askThread').textContent.includes('Öykü A sorusu?'));
});

test('ayarlarda "Bağlantıyı kaldır" (#sAskUnlink): Vazgeç bağlantıyı silmez, Kaydet ile uygulanır ve geri alınabilir', () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');

  // HTML/CSS sözleşmesi
  assert.ok(htmlSrc.includes('id="sAskUnlinkHint"') && htmlSrc.includes('id="sAskUndoUnlink"'));
  assert.ok(cssSrc.includes('#sAskUnlinkHint[hidden]'));

  // app.js içinde ilgili bloğu doğrudan çalıştırarak davranışı doğrula
  const start = appSrc.indexOf('const ASK_FIELDS =');
  const end = appSrc.indexOf("$('#sTestSync').onclick");
  assert.ok(start > 0 && end > start, 'app.js ask ayar bloğu bulunamadı');
  const snippet = appSrc.slice(start, end)
    // sadece Ask ayarlarına odaklan (connTabs/sSave yan bağımlılıklarını etkilemeden)
    .replace(/function setConnTab[\s\S]*?openAskSettings\(\)/, 'function openAskSettings()');

  const els = new Map();
  const make = (extra = {}) => ({ hidden: false, checked: true, value: '', type: 'password', textContent: '', ...extra });
  for (const id of ['sAskProvider', 'sGeminiKey', 'sAskModel', 'sDeepseekKey', 'sDeepseekModel', 'sAskThink', 'sAskGemini', 'sAskDeepseek', 'sAskCalloutTxt', 'sAskProxy', 'sAskDirect', 'sAskUnlink', 'sAskUnlinkHint', 'sAskUndoUnlink', 'sAskShow', 'sAskWarn', 'orbAskCard', 'sAskSave']) {
    els.set(id, make());
  }

  let saved = 0, orbitRefreshed = 0, modalsClosed = 0, lastToast = '';
  const conn = {
    askUrl: 'https://ornek.invalid/varak-sor',
    askCode: 'gizli-kod-12345678901234567890',
    askProvider: 'gemini',
    askOff: false,
    askNoWarn: false,
    geminiKey: '', askModel: '', deepseekKey: '', deepseekModel: '', askThink: '',
  };

  const ctx = vm.createContext({
    window: { VarakAskCore: A },
    document: { createElement: () => make() },
    $: s => (s.startsWith('#') ? els.get(s.slice(1)) || null : null),
    $$: () => [],
    conn,
    cur: null,
    closeDrawer() {},
    openModal() {},
    closeModals: () => { modalsClosed++; },
    saveConn: () => { saved++; },
    renderOrbitStatus: () => { orbitRefreshed++; },
    applyLayout() {},
    reflow() {},
    toast: m => { lastToast = m; },
  });
  vm.runInContext(snippet, ctx);

  // 1) Ayarları aç -> proxy kutusu görünür, kaldırma uyarısı gizli
  ctx.openAskSettings();
  assert.strictEqual(els.get('sAskProxy').hidden, false);
  assert.strictEqual(els.get('sAskDirect').hidden, true);
  assert.strictEqual(els.get('sAskUnlinkHint').hidden, true);

  // 2) "Bağlantıyı kaldır" tıkla -> conn.askUrl / askCode HEMEN SİLİNMEZ, saveConn çağrılmaz
  els.get('sAskUnlink').onclick();
  assert.strictEqual(conn.askUrl, 'https://ornek.invalid/varak-sor');
  assert.strictEqual(conn.askCode, 'gizli-kod-12345678901234567890');
  assert.strictEqual(saved, 0);
  assert.strictEqual(orbitRefreshed, 0);
  assert.strictEqual(els.get('sAskProxy').hidden, true);
  assert.strictEqual(els.get('sAskDirect').hidden, false);
  assert.strictEqual(els.get('sAskUnlinkHint').hidden, false);

  // 3) "Geri al" tıkla -> proxy kutusu geri gelir
  els.get('sAskUndoUnlink').onclick();
  assert.strictEqual(els.get('sAskProxy').hidden, false);
  assert.strictEqual(els.get('sAskDirect').hidden, true);
  assert.strictEqual(els.get('sAskUnlinkHint').hidden, true);

  // 4) Tekrar "Bağlantıyı kaldır" deyip Kaydet'e basmadan Vazgeç (modalı kapatıp yeniden aç) -> bağlantı korunur
  els.get('sAskUnlink').onclick();
  ctx.openAskSettings();
  assert.strictEqual(conn.askUrl, 'https://ornek.invalid/varak-sor');
  assert.strictEqual(conn.askCode, 'gizli-kod-12345678901234567890');
  assert.strictEqual(els.get('sAskProxy').hidden, false);
  assert.strictEqual(els.get('sAskUnlinkHint').hidden, true);

  // 5) "Bağlantıyı kaldır" + "Kaydet" -> bağlantı şimdi temizlenir ve kaydedilir
  els.get('sAskUnlink').onclick();
  els.get('sAskSave').onclick();
  assert.strictEqual(conn.askUrl, '');
  assert.strictEqual(conn.askCode, '');
  assert.strictEqual(saved, 1);
  assert.strictEqual(orbitRefreshed, 1);
  assert.strictEqual(modalsClosed, 1);
  assert.strictEqual(lastToast, 'Sunucu bağlantısı kaldırıldı');
});

test('düşünme düzeyi seçenekleri: DeepSeek için açık etiketler, Gemini korunur ve geçişte normalize edilir', () => {
  const gemOpts = A.thinkingOptions('gemini');
  assert.deepStrictEqual(gemOpts.map(o => [o.value, o.label]), [
    ['', 'Orta (önerilen)'],
    ['MINIMAL', 'En az, en hızlı'],
    ['LOW', 'Az'],
    ['HIGH', 'Çok, en yavaş'],
  ]);
  const dsOpts = A.thinkingOptions('deepseek');
  assert.deepStrictEqual(dsOpts.map(o => [o.value, o.label]), [
    ['LOW', 'Düşük (low)'],
    ['MINIMAL', 'En az / hızlı (none)'],
    ['HIGH', 'Yüksek (high)'],
  ]);
  // Normalize: Gemini "" -> DeepSeek LOW; geçersiz değerler güvenli varsayılana döner
  assert.strictEqual(A.normalizeThinking('', 'deepseek'), 'LOW');
  assert.strictEqual(A.normalizeThinking('MEDIUM', 'deepseek'), 'LOW');
  assert.strictEqual(A.normalizeThinking('MINIMAL', 'deepseek'), 'MINIMAL');
  assert.strictEqual(A.normalizeThinking('HIGH', 'deepseek'), 'HIGH');
  assert.strictEqual(A.normalizeThinking('', 'gemini'), '');
  assert.strictEqual(A.normalizeThinking('LOW', 'gemini'), 'LOW');
  assert.strictEqual(A.normalizeThinking('SAÇMA', 'gemini'), '');

  // app.js syncAskProviderUI DeepSeek'e geçince #sAskThink seçeneklerini ve seçili değeri günceller
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const start = appSrc.indexOf('const ASK_FIELDS =');
  const end = appSrc.indexOf("$('#sTestSync').onclick");
  const snippet = appSrc.slice(start, end)
    .replace(/function setConnTab[\s\S]*?openAskSettings\(\)/, 'function openAskSettings()');

  const els = new Map();
  const make = (extra = {}) => ({
    hidden: false, checked: true, value: '', type: 'password', textContent: '', innerHTML: '', options: [],
    replaceChildren(...nodes) { this.options = nodes; },
    ...extra,
  });
  for (const id of ['sAskProvider', 'sGeminiKey', 'sAskModel', 'sDeepseekKey', 'sDeepseekModel', 'sAskThink', 'sAskGemini', 'sAskDeepseek', 'sAskCalloutTxt', 'sAskProxy', 'sAskDirect', 'sAskUnlink', 'sAskUnlinkHint', 'sAskUndoUnlink', 'sAskShow', 'sAskWarn', 'orbAskCard', 'sAskSave']) {
    els.set(id, make());
  }
  const conn = { askUrl: '', askCode: '', askProvider: 'gemini', askThink: '', askOff: false, askNoWarn: false, geminiKey: '', askModel: '', deepseekKey: '', deepseekModel: '' };
  const ctx = vm.createContext({
    window: { VarakAskCore: A },
    document: { createElement: () => make() },
    $: s => (s.startsWith('#') ? els.get(s.slice(1)) || null : null),
    $$: () => [],
    conn, cur: null,
    closeDrawer() {}, openModal() {}, closeModals() {}, saveConn() {}, renderOrbitStatus() {}, applyLayout() {}, reflow() {}, toast() {},
  });
  vm.runInContext(snippet, ctx);

  ctx.openAskSettings();
  assert.strictEqual(els.get('sAskThink').options.length, 4);
  assert.strictEqual(els.get('sAskThink').value, '');

  // DeepSeek'e geçişte 3 açık etiketli seçenek gelir ve '' -> 'LOW' normalize olur
  els.get('sAskProvider').value = 'deepseek';
  els.get('sAskProvider').onchange();
  assert.deepStrictEqual(els.get('sAskThink').options.map(o => o.textContent), ['Düşük (low)', 'En az / hızlı (none)', 'Yüksek (high)']);
  assert.strictEqual(els.get('sAskThink').value, 'LOW');

  // Kaydet'te normalize edilmiş askThink kaydedilir
  els.get('sAskSave').onclick();
  assert.strictEqual(conn.askProvider, 'deepseek');
  assert.strictEqual(conn.askThink, 'LOW');
});

test('yapılandırma hataları: err.kind ve configError işaretlenir; DeepSeek asla "AI Studio" demez', async () => {
  // Yapılandırma hataları (key, code, model, param) -> configError = true
  await assert.rejects(
    A.ask({ ...base, key: '', fetch: reply(200, okJson('x')) }),
    e => e.kind === 'key' && e.configError === true
  );
  await assert.rejects(
    A.ask({ ...base, fetch: reply(401, { error: { message: 'API key not valid.' } }) }),
    e => e.kind === 'key' && e.configError === true
  );
  await assert.rejects(
    A.ask({ ...base, base: 'https://ornek.invalid', fetch: reply(401, {}) }),
    e => e.kind === 'code' && e.configError === true
  );
  await assert.rejects(
    A.ask({ ...base, provider: 'deepseek', key: 'sahte', fetch: reply(404, { error: { code: 'model_not_found' } }) }),
    e => e.kind === 'model' && e.configError === true
  );
  await assert.rejects(
    A.ask({ ...base, provider: 'deepseek', key: 'sahte', fetch: reply(400, { error: { message: 'Unknown parameter: reasoning_effort' } }) }),
    e => e.kind === 'param' && e.configError === true
  );

  // Geçici/ağ hataları -> configError yok
  await assert.rejects(
    A.ask({ ...base, fetch: reply(503, {}) }),
    e => e.kind === 'busy' && !e.configError
  );
  await assert.rejects(
    A.ask({ ...base, fetch: async () => { throw new TypeError('offline'); } }),
    e => e.kind === 'offline' && !e.configError
  );

  // DeepSeek hata mesajlarının hiçbirinde Gemini'ye özgü "AI Studio" geçmez
  for (const [st, body] of [[402, {}], [401, {}], [429, {}], [404, {}], [503, {}], [400, { error: { message: 'Insufficient balance' } }]]) {
    const msg = A.errorMessage(st, body, false, 'deepseek');
    assert.ok(!/AI Studio/i.test(msg), msg);
  }
  assert.ok(/AI Studio/.test(A.errorMessage(402, {}, false, 'gemini')));
});

test('sohbet akışı: takip çipleri, hata ayar kısayolu, temizleme onayı, bölüm sonu 3. çip ve çevrimdışı notu', async () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const makeEl = (tag, id = '') => ({
    tagName: String(tag || 'div').toUpperCase(),
    id, className: '', hidden: false, disabled: false, title: '', value: '', _text: '', children: [],
    style: { setProperty() {} },
    classList: { _s: new Set(), toggle() {}, remove() {} },
    attributes: {},
    setAttribute(k, v) { this.attributes[k] = String(v); },
    get textContent() { return this.children.length ? this.children.map(c => c.textContent).join(' ') : this._text; },
    set textContent(v) { this._text = String(v ?? ''); this.children = []; },
    get innerHTML() { return this._html || ''; },
    set innerHTML(v) { this._html = String(v ?? ''); this.children = []; this._text = ''; },
    get lastElementChild() { return this.children[this.children.length - 1] || null; },
    append(...nodes) { this.children.push(...nodes); },
    cloneNode() { return makeEl(this.tagName); },
    querySelectorAll(sel) { return sel === '.askQ' ? this.children.filter(c => c.className === 'askQ') : []; },
    querySelector() { return null; },
    getBoundingClientRect() { return { top: 0, bottom: 20 }; },
    clientHeight: 400, scrollTop: 0, blur() {},
  });

  const ids = [
    'mAsk', 'askName', 'askSub', 'askSpoil', 'askMode', 'askWarn', 'askClipNote', 'askOffline',
    'askWho', 'askWhoNote', 'askThread', 'askSugs', 'askForm', 'askIn', 'askGo',
    'askClear', 'askSmall', 'askBig', 'sAskSize', 'sAskSmall', 'sAskBig', 'sAskClearAll',
    'askBtn', 'footAsk', 'askRecap', 'askPeople', 'askSoFar', 'askChips', 'askBar', 'btnAskSel',
  ];
  const els = new Map(ids.map(id => [id, makeEl('div', id)]));
  const svg = makeEl('svg');
  const store = new Map([
    ['varak.askQs.book-1', '{"0:0":{"q":["?"],"n":2000}}'],
    ['varak.askWho.book-1', '{"v":3,"n":2000,"list":[]}'],
    ['varak.askRead2.book-1', '{"s":0,"o":500}'],
    ['varak.askStoryRead.book-1', '{"0:0":{"s":0,"o":500}}'],
  ]);
  const ls = {
    get length() { return store.size; },
    key: i => [...store.keys()][i] ?? null,
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
  };

  let curBook = { id: 'book-1', title: 'Roman Kitabı', cfi: 'cfi-1' };
  let fetchMode = 'ok';
  let confirmAnswer = true;
  let confirmCalls = [];
  let settingsOpened = 0;
  let sentQuestions = [];
  const nav = { onLine: false };
  const listeners = {};

  const fv = {
    resolveHref: () => ({ index: 0, anchor: () => null }),
    sectionLinear: () => true,
    sectionCount: () => 1,
    currentLocation: () => ({ start: { cfi: 'cfi-1' } }),
    cfiSectionIndex: () => 0,
    askSection: async () => ({
      text: 'Birinci bölüm metni. ' + 'Kelime '.repeat(120),
      offsetOfAnchor: () => 0,
      offsetOfCfi: (_cfi, isEnd) => (isEnd ? 500 : 0),
    }),
  };

  const sandbox = {
    window: null,
    navigator: nav,
    document: {
      hidden: false, activeElement: { blur() {} }, body: makeEl('body'),
      querySelector: sel => (sel === '#askBtn svg' ? svg : sel.startsWith('#') ? els.get(sel.slice(1)) || null : null),
      createElement: tag => makeEl(tag),
      addEventListener() {},
    },
    localStorage: ls,
    AbortController, AbortSignal, DOMException, setTimeout, clearTimeout, Promise,
    confirm: msg => { confirmCalls.push(msg); return confirmAnswer; },
    addEventListener: (ev, fn) => { listeners[ev] = fn; },
  };
  sandbox.window = sandbox;
  sandbox.VarakAskCore = A;
  sandbox.fetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    const lastPart = body.contents.at(-1).parts.at(-1).text;
    sentQuestions.push(lastPart);
    if (fetchMode === 'keyErr') return { ok: false, status: 401, json: async () => ({ error: { message: 'API key not valid.' } }) };
    if (fetchMode === 'busyErr') return { ok: false, status: 503, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => okJson('Yanıt: ' + sentQuestions.length) };
  };
  sandbox.VarakAskHost = {
    getCur: () => curBook,
    getFv: () => fv,
    getView: () => ({ cfi: 'cfi-1' }),
    getToc: () => [{ href: 'ch1.xhtml', label: '1' }],
    noteSection: () => -1,
    cfg: () => ({ provider: 'gemini', key: 'sahte-key', base: '', model: '', think: '', show: true, warn: false }),
    openModal() {},
    openSettings: () => { settingsOpened++; },
    reshot() {},
    toast() {},
    takeSelection: () => '',
  };

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ask.js'), 'utf8'), sandbox);

  // 1) Roman modunda aç: 3. bölüm sonu çipi görünür, mod düğmesi "Roman modu ⇄", çevrimdışı uyarısı görünür ama engellemez
  await sandbox.VarakAsk.open('İlk soru?');
  for (let i = 0; i < 10 && !els.get('askThread').innerHTML && !els.get('askThread').children.some(c => c.className === 'askFollows'); i++) {
    await new Promise(r => setImmediate(r));
  }
  assert.strictEqual(els.get('askSoFar').hidden, false);
  assert.strictEqual(els.get('askMode').textContent, 'Roman modu ⇄');
  assert.strictEqual(els.get('askOffline').hidden, false);
  assert.strictEqual(els.get('askGo').disabled, false);

  // Çevrimiçi olunca uyarı gizlenir
  nav.onLine = true;
  listeners.online();
  assert.strictEqual(els.get('askOffline').hidden, true);

  // 2) Yalnız son cevabın altında 3 takip düğmesi çıkar; tıklayınca doğrudan gönderilir
  const followBox = els.get('askThread').children.find(c => c.className === 'askFollows');
  assert.ok(followBox, 'Son cevap altında .askFollows olmalı');
  assert.deepStrictEqual(followBox.children.map(b => b.textContent), ['Kısaca anlat', 'Daha basit anlat', 'Örnek ver']);
  followBox.children[0].onclick();
  for (let i = 0; i < 10 && sentQuestions.length < 2; i++) await new Promise(r => setImmediate(r));
  for (let i = 0; i < 10 && els.get('askThread').children.filter(c => c.className === 'askFollows').length !== 1; i++) {
    await new Promise(r => setImmediate(r));
  }
  assert.ok(sentQuestions[1].endsWith('Kısaca anlat'));
  // İki cevap olmasına rağmen YALNIZ son cevabın altında tek bir .askFollows var
  assert.strictEqual(els.get('askThread').children.filter(c => c.className === 'askFollows').length, 1);

  // 3) Yapılandırma hatası -> "Ayarları aç" kısayolu çıkar ve tıklayınca ayarları açar; 503 hatasında çıkmaz
  fetchMode = 'keyErr';
  els.get('askIn').value = 'Anahtar hatalı soru?';
  els.get('askForm').onsubmit({ preventDefault() {} });
  for (let i = 0; i < 15 && !els.get('askThread').children.some(c => c.className === 'askA err'); i++) {
    await new Promise(r => setImmediate(r));
  }
  const errBox = els.get('askThread').children.filter(c => c.className === 'askA err').at(-1);
  const acts = errBox.children.find(c => c.className === 'askErrActs');
  assert.ok(acts, '.askErrActs bulunmalı');
  const setBtn = acts.children.find(b => b.textContent === 'Ayarları aç');
  assert.ok(setBtn, 'Yapılandırma hatasında Ayarları aç düğmesi olmalı');
  setBtn.onclick();
  assert.strictEqual(settingsOpened, 1);

  fetchMode = 'busyErr';
  els.get('askIn').value = 'Yoğun sunucu sorusu?';
  els.get('askForm').onsubmit({ preventDefault() {} });
  for (let i = 0; i < 15 && els.get('askThread').children.filter(c => c.className === 'askA err').length < 2; i++) {
    await new Promise(r => setImmediate(r));
  }
  const busyBox = els.get('askThread').children.filter(c => c.className === 'askA err').at(-1);
  const busyActs = busyBox.children.find(c => c.className === 'askErrActs');
  assert.ok(!busyActs.children.some(b => b.textContent === 'Ayarları aç'), 'Geçici 503 hatasında Ayarları aç çıkmamalı');

  // 4) Temizleme onayı: #askClear reddedilirse silmez, onaylanırsa yalnız aktif sohbeti siler
  confirmAnswer = false;
  els.get('askClear').onclick();
  assert.ok(confirmCalls.at(-1).includes('Bu sohbeti temizlemek'));
  assert.ok(els.get('askThread').children.some(c => c.className === 'askQ'));

  confirmAnswer = true;
  els.get('askClear').onclick();
  assert.ok(!els.get('askThread').children.some(c => c.className === 'askQ'));

  // 5) #sAskClearAll: onaylanırsa önbellekleri temizler ama spoiler yer işaretlerini (askRead2/askStoryRead) ASLA silmez
  confirmAnswer = false;
  els.get('sAskClearAll').onclick();
  assert.ok(store.has('varak.askQs.book-1') && store.has('varak.askWho.book-1'));

  confirmAnswer = true;
  els.get('sAskClearAll').onclick();
  assert.ok(!store.has('varak.askQs.book-1'), 'askQs temizlenmeli');
  assert.ok(!store.has('varak.askWho.book-1'), 'askWho temizlenmeli');
  assert.ok(store.has('varak.askRead2.book-1'), 'askRead2 korunmalı');
  assert.ok(store.has('varak.askStoryRead.book-1'), 'askStoryRead korunmalı');

  // 6) Öykü moduna geçince #askSoFar gizlenir ve mod etiketi "Öykü modu ⇄" olur
  els.get('askMode').onclick();
  assert.strictEqual(els.get('askSoFar').hidden, true);
  assert.strictEqual(els.get('askMode').textContent, 'Öykü modu ⇄');

  // 7) HTML/CSS mikrokopya ve E-Ink dokunma alanı sözleşmesi
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  assert.ok(html.includes('placeholder="Bir soru yaz…"') && !html.includes('placeholder="Sorunu yaz…"'));
  assert.ok(html.includes('id="askSoFar"') && html.includes('id="askOffline"'));
  assert.ok(html.includes('aria-label="Bu sohbeti temizle"'));
  assert.ok(html.includes('Tüm sohbetleri ve soru önbelleklerini temizle'));
  assert.ok(css.includes('#askBar button{pointer-events:auto;height:40px;'));
  assert.ok(css.includes('.askModeBtn{') && css.includes('min-height:40px'));
  assert.ok(css.includes('.askFollows button{'));
});

/* ---------- Madde 44: Kalıcı kitap bazlı sohbet geçmişi, arama (IDB v4) ve Kaydedilenler ---------- */

test('kalıcı sohbet yardımcıları: anahtar ayrımı, sanitizasyon, öykü yalıtımı ve displayName koruması', () => {
  assert.strictEqual(A.makeThreadKey({}), 'varak');
  assert.strictEqual(A.makeThreadKey({ who: 'Vittoria Vetra' }), 'char|vittoria vetra');
  assert.strictEqual(A.makeThreadKey({ who: 'Dr. Raskolnikov' }), A.makeThreadKey({ who: 'Dr Raskolnikov' }));
  assert.strictEqual(A.makeThreadKey({ story: true, storyKey: '2:120' }), 'story|2:120');
  assert.strictEqual(A.isStoryThreadKey('story|2:120'), true);
  assert.strictEqual(A.isStoryThreadKey('varak'), false);
  // Karakter adı "story|0:0" olsa bile öykü anahtarıyla çakışmaz
  const weirdChar = A.makeThreadKey({ who: 'story|0:0' });
  assert.strictEqual(A.isStoryThreadKey(weirdChar), false);
  assert.ok(weirdChar.startsWith('char|'));

  const rec = A.sanitizeThreadRecord({
    bookId: 'kitap-1',
    threadKey: 'char|kohler',
    who: 'Kohler',
    displayName: 'Kohler',
    nick: true,
    updatedAt: 1700000005000,
    turns: [
      { q: 'Neden aradın?', a: 'CERN hakkında konuşmak için.', n: 12000, provider: 'deepseek', usage: { promptTokens: 1000, cacheHit: 800, cacheMiss: 200, completionTokens: 50, totalTokens: 1050 }, at: 1700000001000, chapter: 'Bölüm 3' },
      { q: 'Hatalı tur', err: 'timeout', n: 13000 }, // cevapsız tur kalıcı kayda girmez
      { q: '', a: 'boş soru' },
    ],
  });
  assert.strictEqual(rec.id, 'kitap-1|char|kohler');
  assert.strictEqual(rec.kind, 'char');
  assert.strictEqual(rec.displayName, 'Kohler');
  assert.strictEqual(rec.nick, true);
  assert.strictEqual(rec.turns.length, 1);
  assert.strictEqual(rec.turns[0].n, 12000);
  assert.strictEqual(rec.turns[0].provider, 'deepseek');
  assert.strictEqual(rec.turns[0].usage.cacheHit, 800);
  assert.strictEqual(A.sanitizeThreadRecord({ bookId: '' }), null);
});

test('sohbet arama ve spoiler süzgeci: soru/cevap/kişi araması, geriye dönünce gizleme ve öykü yalıtımı', () => {
  const records = [
    {
      bookId: 'b1', threadKey: 'varak', displayName: 'Varak', updatedAt: 3000,
      turns: [
        { q: 'Antimadde nerede üretildi?', a: 'CERN laboratuvarında üretildi.', n: 5000, provider: 'gemini', at: 1000 },
        { q: 'İkinci suikast nerede oldu?', a: 'Roma meydanında gerçekleşti.', n: 45000, provider: 'gemini', at: 3000 },
      ],
    },
    {
      bookId: 'b1', threadKey: 'char|kohler', who: 'Kohler', displayName: 'Kohler', updatedAt: 2000,
      turns: [
        { q: 'Leonardo ile ilişkin ne?', a: 'Çok eski bir dostumdu.', n: 6000, provider: 'deepseek', at: 2000 },
      ],
    },
    {
      bookId: 'b1', threadKey: 'story|0:0', storyKey: '0:0', displayName: 'Hoşça Kal Lokantası', updatedAt: 4000,
      turns: [
        { q: 'Lokantadaki sürpriz ne?', a: 'Eski dostlar aynı masada buluştu.', n: 3000, provider: 'gemini', at: 4000 },
      ],
    },
  ];

  // Roman modunda öykü anahtarları yalıtılır
  const novelAll = A.searchThreads(records, '', { story: false, readLen: 50000 });
  assert.deepStrictEqual(novelAll.map(r => r.threadKey), ['varak', 'char|kohler']);

  // Öykü modunda yalnız öykü anahtarları döner
  const storyAll = A.searchThreads(records, '', { story: true, readLen: 5000, activeStoryKey: '0:0' });
  assert.deepStrictEqual(storyAll.map(r => r.threadKey), ['story|0:0']);

  // Soru, cevap ve kişi/sohbet adına göre Türkçe duyarlı arama
  assert.deepStrictEqual(A.searchThreads(records, 'antimadde', { story: false, readLen: 50000 }).map(r => r.threadKey), ['varak']);
  assert.deepStrictEqual(A.searchThreads(records, 'laboratuvarında', { story: false, readLen: 50000 }).map(r => r.threadKey), ['varak']);
  assert.deepStrictEqual(A.searchThreads(records, 'KOHLER', { story: false, readLen: 50000 }).map(r => r.threadKey), ['char|kohler']);
  assert.deepStrictEqual(A.searchThreads(records, 'kohler dostumdu', { story: false, readLen: 50000 }).map(r => r.threadKey), ['char|kohler']);

  // Geriye dönüldüğünde (readLen = 8000): n=45000 olan tur spoiler süzgecinden gizlenir
  const steppedBack = A.searchThreads(records, 'Roma', { story: false, readLen: 8000 });
  assert.strictEqual(steppedBack.length, 0);
  const visibleAtEarly = A.visibleTurns(records[0].turns, 8000);
  assert.strictEqual(visibleAtEarly.length, 1);
  assert.strictEqual(visibleAtEarly[0].q, 'Antimadde nerede üretildi?');
  // İleri dönülünce n=45000 turu yeniden görünür
  assert.strictEqual(A.searchThreads(records, 'Roma', { story: false, readLen: 45000 }).length, 1);
});

test('IndexedDB v3 -> v4 yükseltmesi: mevcut 6 depo korunur, askThreads bookId indeksiyle açılır ve yedekten hariç tutulur', () => {
  const fs = require('node:fs'), path = require('node:path');
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const swSrc = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');

  assert.match(appSrc, /indexedDB\.open\('varak', 4\)/);
  assert.match(swSrc, /indexedDB\.open\('varak', 4\)/);
  assert.ok(appSrc.includes("createObjectStore('askThreads', { keyPath: 'id' })"));
  assert.ok(appSrc.includes("createIndex('bookId', 'bookId', { unique: false })"));
  assert.ok(swSrc.includes("createObjectStore('askThreads', { keyPath: 'id' })"));
  assert.ok(swSrc.includes("createIndex('bookId', 'bookId', { unique: false })"));

  // Varsayılan yedek dışa aktarma (btnBackup) askThreads deposunu içermez
  const backupMatch = appSrc.match(/\$\('#btnBackup'\)\.onclick = async \(\) => \{[\s\S]*?const data = \{([\s\S]*?)\};/);
  assert.ok(backupMatch, 'btnBackup bloğu bulunmalı');
  assert.ok(!backupMatch[1].includes('askThreads'), 'askThreads varsayılan yedeğe girmemeli');

  // v3 veritabanında mevcut depolar varken v4 onupgradeneeded çalıştırıldığında mevcut veriler korunur
  const existingStores = new Map([
    ['books', { keyPath: 'id', indexes: new Set() }],
    ['files', { keyPath: 'id', indexes: new Set() }],
    ['saved', { keyPath: 'id', indexes: new Set() }],
    ['fonts', { keyPath: 'id', indexes: new Set() }],
    ['stats', { keyPath: 'day', indexes: new Set() }],
    ['sessions', { keyPath: 'id', indexes: new Set() }],
  ]);
  const createdStores = [];
  const fakeDb = {
    objectStoreNames: { contains: name => existingStores.has(name) },
    createObjectStore(name, opts) {
      createdStores.push({ name, opts });
      const st = {
        keyPath: opts.keyPath,
        indexes: new Set(),
        indexNames: { contains: idx => st.indexes.has(idx) },
        createIndex(idx, keyPath, idxOpts) { st.indexes.add(idx); st.lastIdx = { idx, keyPath, idxOpts }; },
      };
      existingStores.set(name, st);
      return st;
    },
  };
  const fakeReq = { result: fakeDb, transaction: { objectStore: n => existingStores.get(n) } };
  // app.js içindeki onupgradeneeded gövdesini doğrula
  const upgMatch = appSrc.match(/const r = indexedDB\.open\('varak', 4\);\s*r\.onupgradeneeded = \(\) => \{([\s\S]*?)\};/);
  assert.ok(upgMatch);
  new Function('r', upgMatch[1])(fakeReq);
  assert.deepStrictEqual(createdStores, [{ name: 'askThreads', opts: { keyPath: 'id' } }]);
  assert.ok(existingStores.get('askThreads').indexes.has('bookId'));
  for (const keep of ['books', 'files', 'saved', 'fonts', 'stats', 'sessions']) {
    assert.ok(existingStores.has(keep), keep + ' korunmalı');
  }
});

test('Kaydedilenler notu, Markdown dışa aktarımı ve CrossPoint syncClippingPush yalıtımı', async () => {
  const longQ = 'Soru '.repeat(120);
  const longA = 'Cevap '.repeat(1000);
  const note = A.buildSavedAskNote({
    bookId: 'book-42',
    question: longQ,
    answer: longA,
    cfi: 'epubcfi(/6/12!/4/2/1:0)',
    pct: 0.42,
    spine: 5,
    who: 'Vittoria Vetra',
    chapter: 'Bölüm 5',
    createdAt: 1700000000000,
  });
  assert.ok(note);
  assert.strictEqual(note.type, 'ask');
  assert.strictEqual(note.bookId, 'book-42');
  assert.strictEqual(note.cfi, 'epubcfi(/6/12!/4/2/1:0)');
  assert.strictEqual(note.pct, 0.42);
  assert.strictEqual(note.spine, 5);
  assert.strictEqual(note.who, 'Vittoria Vetra');
  assert.strictEqual(note.createdAt, 1700000000000);
  assert.strictEqual(note.date, 1700000000000);
  assert.ok(note.text.length <= A.MAX_SAVED_Q && note.text.endsWith('…'));
  assert.ok(note.note.length <= A.MAX_SAVED_A && note.note.endsWith('…'));
  assert.strictEqual(A.buildSavedAskNote({ bookId: 'b1', question: 'q', answer: '   ' }), null);

  // Markdown dışa aktarma formatı
  const md = A.formatSavedAskMarkdown({
    type: 'ask',
    text: 'Antimadde neden tehlikeli?',
    note: 'Maddeyle temas edince yok olur.\nİkinci satır.',
    who: 'Vittoria Vetra',
    pct: 0.35,
  }, { bookTitle: 'Melekler ve Şeytanlar', dateStr: '20.12.2026' }).join('\n');
  assert.ok(md.includes("> **Varak'a sor (Vittoria Vetra):** Antimadde neden tehlikeli?"));
  assert.ok(md.includes('- **Cevap:** Maddeyle temas edince yok olur.\n  İkinci satır.'));
  assert.ok(md.includes('**Melekler ve Şeytanlar** · %35 · 20.12.2026'));

  // CrossPoint syncClippingPush yalıtımı (saf yardımcı + app.js gerçek fonksiyonu)
  assert.strictEqual(A.isSyncableClipping({ id: '1', type: 'hl', text: 'x' }), true);
  assert.strictEqual(A.isSyncableClipping({ id: '2', text: 'eski vurgu' }), true);
  assert.strictEqual(A.isSyncableClipping({ id: '3', type: 'ask', text: 'q', note: 'a' }), false);
  assert.strictEqual(A.isSyncableClipping({ id: '4', type: 'mark', text: 'm' }), false);
  assert.strictEqual(A.isSyncableClipping({ id: '5', type: 'bilinmeyen', text: 'x' }), false);

  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const syncFnMatch = appSrc.match(/async function syncClippingPush\([\s\S]*?\n\}/);
  assert.ok(syncFnMatch, 'syncClippingPush bulunmalı');
  const pushed = [];
  const syncCtx = vm.createContext({
    window: { VarakAskCore: A },
    cur: { id: 'b1' },
    syncOn: () => true,
    docHash: () => 'hash123',
    ks: async (u, o) => { pushed.push({ u, o }); },
  });
  vm.runInContext(syncFnMatch[0], syncCtx);
  await syncCtx.syncClippingPush(note, false, { id: 'b1' });
  await syncCtx.syncClippingPush({ id: 'u1', type: 'unknown', text: 'x' }, false, { id: 'b1' });
  assert.strictEqual(pushed.length, 0, 'ask veya bilinmeyen tür CrossPoint syncClippingPush ile gönderilmemeli');
  await syncCtx.syncClippingPush({ id: 'h1', type: 'hl', text: 'vurgu', note: 'n', color: '#e0b84a', spine: 1, date: 1700000000000 }, false, { id: 'b1' });
  assert.strictEqual(pushed.length, 1);

  // app.js renderSaved, restoreHighlights ve btnExportMd sözleşmeleri
  assert.ok(appSrc.includes("s.type !== 'mark' && s.type !== 'ask' && s.cfi"));
  assert.ok(appSrc.includes('askSavedTag'));
  assert.ok(appSrc.includes('formatSavedAskMarkdown'));
});

test('kalıcı sohbet akışı: yeniden açılışta yükleme, Sohbetler arama, kişi adı değişse de korunma, temizleme ve Kaydet düğmesi', async () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const makeEl = (tag, id = '') => ({
    tagName: String(tag || 'div').toUpperCase(),
    id, className: '', hidden: false, disabled: false, title: '', value: '', _text: '', children: [],
    style: { setProperty() {} },
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      toggle(c, on) { if (on === undefined) { if (this._s.has(c)) this._s.delete(c); else this._s.add(c); } else if (on) this._s.add(c); else this._s.delete(c); },
      remove(c) { this._s.delete(c); },
    },
    attributes: {},
    setAttribute(k, v) { this.attributes[k] = String(v); },
    get textContent() { return this.children.length ? this.children.map(c => c.textContent).join(' ') : this._text; },
    set textContent(v) { this._text = String(v ?? ''); this.children = []; },
    get innerHTML() { return this._html || ''; },
    set innerHTML(v) { this._html = String(v ?? ''); this.children = []; this._text = ''; },
    get lastElementChild() { return this.children[this.children.length - 1] || null; },
    append(...nodes) { this.children.push(...nodes); },
    cloneNode() { return makeEl(this.tagName); },
    querySelectorAll(sel) { return sel === '.askQ' ? this.children.filter(c => c.className === 'askQ') : []; },
    querySelector() { return null; },
    getBoundingClientRect() { return { top: 0, bottom: 20 }; },
    clientHeight: 400, scrollTop: 0, blur() {}, focus() {},
  });

  // Paylaşılan sahte IndexedDB depoları (yeniden açılışlar arasında kalır)
  const idbAskThreads = new Map();
  const idbSaved = [];
  const lsStore = new Map([
    ['varak.askRead2.book-p', '{"s":0,"o":25000}'],
    ['varak.askStoryRead.book-p', '{"0:0":{"s":0,"o":1000}}'],
    ['varak.askWho.book-p', JSON.stringify({ v: A.CAST_VERSION, n: 1000, list: [{ name: 'Kohler', greet: 'Merhaba.', qs: ['Ne oldu?'] }] })],
  ]);

  function mountAsk(readCharsRef) {
    const ids = [
      'mAsk', 'askName', 'askSub', 'askSpoil', 'askMode', 'askWarn', 'askClipNote', 'askOffline',
      'askWho', 'askWhoNote', 'askThread', 'askHist', 'askHistBtn', 'askHistBack', 'askSearch', 'askHistList',
      'askSugs', 'askForm', 'askIn', 'askGo',
      'askClear', 'askSmall', 'askBig', 'sAskSize', 'sAskSmall', 'sAskBig', 'sAskClearAll',
      'askBtn', 'footAsk', 'askRecap', 'askPeople', 'askSoFar', 'askChips', 'askBar', 'btnAskSel',
    ];
    const els = new Map(ids.map(id => [id, makeEl('div', id)]));
    const svg = makeEl('svg');
    const curBook = { id: 'book-p', title: 'Melekler ve Şeytanlar', cfi: 'epubcfi(/6/6!/4/2)', pct: 0.42 };
    const sent = [];

    const fv = {
      resolveHref: () => ({ index: 0, anchor: () => null }),
      sectionLinear: () => true,
      sectionCount: () => 1,
      currentLocation: () => ({ start: { cfi: 'epubcfi(/6/6!/4/2)', index: 2 } }),
      cfiSectionIndex: () => 0,
      askSection: async () => ({
        text: 'A'.repeat(readCharsRef.len),
        offsetOfAnchor: () => 0,
        offsetOfCfi: (_cfi, isEnd) => (isEnd ? readCharsRef.len : 0),
      }),
    };

    const ls = {
      get length() { return lsStore.size; },
      key: i => [...lsStore.keys()][i] ?? null,
      getItem: k => (lsStore.has(k) ? lsStore.get(k) : null),
      setItem: (k, v) => lsStore.set(k, String(v)),
      removeItem: k => lsStore.delete(k),
    };

    const sandbox = {
      window: null,
      navigator: { onLine: true },
      document: {
        hidden: false, activeElement: { blur() {} }, body: makeEl('body'),
        querySelector: sel => (sel === '#askBtn svg' ? svg : sel.startsWith('#') ? els.get(sel.slice(1)) || null : null),
        createElement: tag => makeEl(tag),
        addEventListener() {},
      },
      localStorage: ls,
      AbortController, AbortSignal, DOMException, setTimeout, clearTimeout, Promise,
      confirm: () => true,
      addEventListener() {},
    };
    sandbox.window = sandbox;
    sandbox.VarakAskCore = A;
    sandbox.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      const q = body.contents.at(-1).parts.at(-1).text;
      sent.push(q);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ...okJson('Cevap: ' + q.split('\n').at(-1)),
          usageMetadata: { promptTokenCount: 1500, cachedContentTokenCount: 1000, candidatesTokenCount: 80, totalTokenCount: 1580 },
        }),
      };
    };
    sandbox.VarakAskHost = {
      getCur: () => curBook,
      getFv: () => fv,
      getView: () => ({ cfi: 'epubcfi(/6/6!/4/2)', pct: 0.42 }),
      getLocation: () => ({ cfi: 'epubcfi(/6/6!/4/2)', pct: 0.42, spine: 2 }),
      getToc: () => [{ href: 'ch1.xhtml', label: '1' }],
      noteSection: () => -1,
      cfg: () => ({ provider: 'gemini', key: 'sahte-key', base: '', model: '', think: '', show: true, warn: false }),
      loadAskThreads: async bookId => [...idbAskThreads.values()].filter(r => r.bookId === bookId).map(r => JSON.parse(JSON.stringify(r))),
      saveAskThread: async rec => { idbAskThreads.set(rec.id, JSON.parse(JSON.stringify(rec))); return true; },
      deleteAskThread: async id => { idbAskThreads.delete(id); return true; },
      clearAskThreads: async () => { idbAskThreads.clear(); return true; },
      saveAskNote: async item => { idbSaved.push(JSON.parse(JSON.stringify(item))); return item; },
      openModal() {},
      openSettings() {},
      reshot() {},
      toast() {},
      takeSelection: () => '',
    };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ask.js'), 'utf8'), sandbox);
    return { sandbox, els, sent };
  }

  // Oturum 1: Varak'a ve "Kohler" kişisine soru sor -> IndexedDB'ye yazılır
  const readRef = { len: 20000 };
  const s1 = mountAsk(readRef);
  await s1.sandbox.VarakAsk.open('Antimadde nedir?');
  for (let i = 0; i < 15 && !idbAskThreads.has('book-p|varak'); i++) await new Promise(r => setImmediate(r));
  assert.ok(idbAskThreads.has('book-p|varak'));
  const savedVarak = idbAskThreads.get('book-p|varak');
  assert.ok(savedVarak.turns[0].n >= 20000);
  assert.strictEqual(savedVarak.turns[0].provider, 'gemini');
  assert.strictEqual(savedVarak.turns[0].usage.cacheHit, 1000);
  assert.ok(savedVarak.updatedAt > 0);

  // Kişi "Kohler" seç ve sor
  const kohlerBtn = s1.els.get('askWho').children.find(b => b.textContent === 'Kohler');
  assert.ok(kohlerBtn);
  kohlerBtn.onclick();
  s1.els.get('askIn').value = 'Neden beni çağırdın?';
  s1.els.get('askForm').onsubmit({ preventDefault() {} });
  for (let i = 0; i < 15 && !idbAskThreads.has('book-p|char|kohler'); i++) await new Promise(r => setImmediate(r));
  assert.strictEqual(idbAskThreads.get('book-p|char|kohler').displayName, 'Kohler');

  // Cevap üstündeki "Kaydet" düğmesine bas -> saved deposuna type:'ask' olarak eklenir
  const answerEl = s1.els.get('askThread').children.find(c => c.className === 'askA' && c.children.some(x => x.className === 'askAFoot'));
  assert.ok(answerEl, 'Cevap kutusunda .askAFoot olmalı');
  const foot = answerEl.children.find(x => x.className === 'askAFoot');
  const saveBtn = foot.children.find(b => b.className.includes('askSaveBtn'));
  assert.strictEqual(saveBtn.textContent, 'Kaydet');
  await saveBtn.onclick();
  assert.strictEqual(idbSaved.length, 1);
  assert.strictEqual(idbSaved[0].type, 'ask');
  assert.strictEqual(idbSaved[0].bookId, 'book-p');
  assert.strictEqual(idbSaved[0].cfi, 'epubcfi(/6/6!/4/2)');
  assert.strictEqual(idbSaved[0].pct, 0.42);
  assert.strictEqual(idbSaved[0].who, 'Kohler');
  assert.strictEqual(saveBtn.textContent, 'Kaydedildi ✓');
  assert.strictEqual(saveBtn.disabled, true);

  // Oturum 2 (uygulama yeniden açıldı + kişi listesi "Maximilian Kohler" olarak değişti!)
  lsStore.set('varak.askWho.book-p', JSON.stringify({ v: A.CAST_VERSION, n: 1000, list: [{ name: 'Maximilian Kohler', greet: 'Ben Maximilian.', qs: ['Soru?'] }] }));
  const s2 = mountAsk(readRef);
  s2.sandbox.VarakAsk.onBookOpen('book-p');
  await s2.sandbox.VarakAsk.open();
  // Kalıcı Varak sohbeti yüklendi
  assert.ok(s2.els.get('askThread').textContent.includes('Antimadde nedir?'));
  assert.strictEqual(s2.els.get('askHistBtn').textContent, 'Sohbetler (2)');

  // "Sohbetler" görünümünü aç ve "Kohler" ara -> ad değişmiş olsa bile "Kohler" yetim kalmaz!
  s2.els.get('askHistBtn').onclick();
  assert.strictEqual(s2.els.get('askHist').hidden, false);
  assert.strictEqual(s2.els.get('askThread').hidden, true);
  s2.els.get('askSearch').value = 'kohler';
  s2.els.get('askSearch').oninput({ target: { value: 'kohler' } });
  const rows = s2.els.get('askHistList').children;
  assert.strictEqual(rows.length, 1);
  assert.ok(rows[0].textContent.includes('Kohler'));

  // Satıra dokun -> "Kohler" sohbeti açılır, başlık "Kohler" kalır (Varak'a düşmez!)
  rows[0].children[0].onclick();
  assert.strictEqual(s2.els.get('askHist').hidden, true);
  assert.strictEqual(s2.els.get('askName').textContent, 'Kohler');
  assert.ok(s2.els.get('askThread').textContent.includes('Neden beni çağırdın?'));

  // Geriye dönüldüğünde (readLen = 2000): n=20000 olan turlar shown() tarafından gizlenir ama IDB'den silinmez
  readRef.len = 2000;
  const s3 = mountAsk(readRef);
  await s3.sandbox.VarakAsk.open();
  assert.ok(!s3.els.get('askThread').textContent.includes('Antimadde nedir?'));
  assert.strictEqual(idbAskThreads.size, 2);

  // İleri dönülüp mevcut sohbet temizlenince yalnız o sohbet IDB'den silinir; spoiler işaretleri korunur
  readRef.len = 20000;
  const s4 = mountAsk(readRef);
  await s4.sandbox.VarakAsk.open();
  s4.els.get('askClear').onclick();
  assert.strictEqual(idbAskThreads.has('book-p|varak'), false);
  assert.strictEqual(idbAskThreads.has('book-p|char|kohler'), true);
  assert.ok(lsStore.has('varak.askRead2.book-p'));
  assert.ok(lsStore.has('varak.askStoryRead.book-p'));

  // Tümünü temizle (#sAskClearAll): IDB askThreads temizlenir ama spoiler yer işaretleri (askRead2/askStoryRead) korunur
  s4.els.get('sAskClearAll').onclick();
  assert.strictEqual(idbAskThreads.size, 0);
  assert.ok(lsStore.has('varak.askRead2.book-p'));
  assert.ok(lsStore.has('varak.askStoryRead.book-p'));
});

/* ---------- Madde 45: Özet önbelleği + Nerede kalmıştım?, API'siz Kişiler paneli ve kullanım özeti ---------- */

test('özet önbelleği: spoiler yalıtımı, geriye dönünce dışlama ve öykü modu kapsam ayrımı', () => {
  let store = A.emptySummaryStore();
  store = A.upsertSummaryChunk(store, {
    story: false,
    entry: { startPos: 0, endPos: 40000, chapter: '1. Bölüm – 4. Bölüm', text: 'İlk dört bölümde gizem başladı.', updatedAt: 1000 },
  });
  store = A.upsertSummaryChunk(store, {
    story: false,
    entry: { startPos: 40000, endPos: 80000, chapter: '5. Bölüm – 8. Bölüm', text: 'Sekizinci bölümde şifre çözüldü.', updatedAt: 2000 },
  });
  // Öykü modu özetleri romandan ve başka öykülerden tamamen ayrı
  store = A.upsertSummaryChunk(store, {
    story: true,
    storyKey: '1:0',
    entry: { startPos: 0, endPos: 6000, chapter: 'İlk Öykü', text: 'İlk öyküdeki buluşma.', updatedAt: 3000 },
  });
  store = A.upsertSummaryChunk(store, {
    story: true,
    storyKey: '2:50',
    entry: { startPos: 0, endPos: 7000, chapter: 'İkinci Öykü', text: 'İkinci öyküdeki sır.', updatedAt: 4000 },
  });

  // 90K okunmuşken her iki roman özeti de seçilir
  const novelAll = A.getScopedSummaries(store, { story: false });
  assert.strictEqual(A.selectSummariesForPosition(novelAll, 90000).length, 2);

  // Geriye dönüldüğünde (readLen = 79999): endPos=80000 olan ikinci özet KESİNLİKLE dışlanır (1 harf bile ileri yok!)
  const steppedBack = A.selectSummariesForPosition(novelAll, 79999);
  assert.deepStrictEqual(steppedBack.map(e => e.id), ['0:40000']);
  assert.ok(!steppedBack.some(e => e.text.includes('şifre çözüldü')));

  // Daha da geriye (readLen = 20000): hiçbir özet seçilmez
  assert.deepStrictEqual(A.selectSummariesForPosition(novelAll, 20000), []);

  // Öykü modu izolasyonu: story '1:0' romanı ya da story '2:50'yi asla görmez
  const st1 = A.getScopedSummaries(store, { story: true, storyKey: '1:0' });
  const st2 = A.getScopedSummaries(store, { story: true, storyKey: '2:50' });
  assert.deepStrictEqual(st1.map(e => e.text), ['İlk öyküdeki buluşma.']);
  assert.deepStrictEqual(st2.map(e => e.text), ['İkinci öyküdeki sır.']);
  assert.deepStrictEqual(A.selectSummariesForPosition(st1, 5000), []); // geriye dönünce öykü özeti de gizlenir

  // Recap önbelleği: roman ve öykü ayrı; geriye dönünce gizlenir, ileri gidince stale işaretlenir
  store = A.saveRecapEntry(store, { story: false, endPos: 50000, chapter: '5. Bölüm', text: 'Roman özeti.' });
  store = A.saveRecapEntry(store, { story: true, storyKey: '1:0', endPos: 6000, chapter: 'İlk Öykü', text: 'Öykü özeti.' });
  assert.strictEqual(A.getRecapForPosition(store, { story: false, readLen: 49999 }), null);
  assert.strictEqual(A.getRecapForPosition(store, { story: false, readLen: 50000 }).stale, false);
  assert.strictEqual(A.getRecapForPosition(store, { story: false, readLen: 55000 }).stale, true);
  assert.strictEqual(A.getRecapForPosition(store, { story: true, storyKey: '1:0', readLen: 6000 }).text, 'Öykü özeti.');
  assert.strictEqual(A.getRecapForPosition(store, { story: true, storyKey: '2:50', readLen: 9000 }), null);

  // planNextSummaryChunk: yalnız okunan sınır içinde parça planlar, DeepSeek bağlam sınırında headroom uyarısı verir
  const bigText = 'M'.repeat(210000);
  const plan = A.planNextSummaryChunk({ text: bigText, summaries: [], provider: 'deepseek' });
  assert.strictEqual(plan.needed, true);
  assert.strictEqual(plan.canSummarize, true);
  assert.strictEqual(plan.startPos, 0);
  assert.ok(plan.endPos <= bigText.length && plan.slice.length === plan.endPos - plan.startPos);
});

test('önbellek ön ek kararlılığı: sistem -> sabit eski özet bloğu -> son tam metin -> geçmiş -> soru (Gemini + DeepSeek)', async () => {
  const summaries = [
    { startPos: 0, endPos: 20, chapter: '1. Bölüm', text: 'Ali şehre geldi.', updatedAt: 111 },
    { startPos: 20, endPos: 45, chapter: '2. Bölüm', text: 'Veli ile anlaştı.', updatedAt: 222 },
  ];
  const bookV1 = '01234567890123456789' + 'abcdefghijklmnopqrstuvwxy' + 'Son sahne basladi.';
  const bookV2 = bookV1 + ' Yeni paragraf eklendi.';

  for (const prov of ['gemini', 'deepseek']) {
    const r1 = A.buildRequest({
      provider: prov,
      bookText: bookV1,
      summaries,
      question: 'Ali ne yaptı?',
      chapter: '3. Bölüm',
    }).body;
    const r2 = A.buildRequest({
      provider: prov,
      bookText: bookV1,
      summaries: summaries.map(s => ({ ...s, updatedAt: 999999 })), // zaman damgası değişse de ön ek değişmez!
      history: [{ q: 'Ali ne yaptı?', a: 'Şehre geldi.' }],
      question: 'Son sahnede kim var?',
      chapter: '3. Bölüm',
    }).body;
    const r3 = A.buildRequest({
      provider: prov,
      bookText: bookV2,
      summaries,
      question: 'Yeni paragrafta ne oldu?',
      chapter: '3. Bölüm',
    }).body;

    if (prov === 'gemini') {
      assert.deepStrictEqual(r1.systemInstruction, r2.systemInstruction);
      const p1 = r1.contents[0].parts[0].text;
      const p2 = r2.contents[0].parts[0].text;
      const p3 = r3.contents[0].parts[0].text;
      assert.strictEqual(p1, p2);
      assert.ok(p3.startsWith(p1), 'Gemini: okudukça yeni tam metin sondan uzar, ön ek korunur');
      assert.ok(p1.indexOf('Ali şehre geldi.') < p1.indexOf('Veli ile anlaştı.'));
      assert.ok(p1.indexOf('Veli ile anlaştı.') < p1.indexOf('Son sahne basladi.'));
      assert.ok(!p1.includes('0123456789'), 'Özetlenen eski parça tam metin olarak tekrarlanmaz');
      assert.ok(!p1.includes('999999'), 'Zaman damgası ön eke sızmaz');
    } else {
      assert.deepStrictEqual(r1.messages[0], r2.messages[0]);
      const m1 = r1.messages[1].content;
      const m2 = r2.messages[1].content;
      const m3 = r3.messages[1].content;
      const prefixOnly = A.composeBookPrefix({ bookText: bookV1, summaries, provider: 'deepseek' }).prefix;
      assert.ok(m1.startsWith(prefixOnly + '\n\n'));
      assert.ok(m2.startsWith(prefixOnly + '\n\n'));
      assert.ok(m3.startsWith(prefixOnly), 'DeepSeek: ön ek sırası korunur');
      assert.ok(prefixOnly.indexOf('Ali şehre geldi.') < prefixOnly.indexOf('Son sahne basladi.'));
      assert.deepStrictEqual(r2.messages.map(m => m.role), ['system', 'user', 'assistant', 'user']);
    }
  }

  // Geriye dönüldüğünde (bookText 30 karakter): endPos=45 özeti otomatik dışlanır, 20..30 arası tam metin gider
  const backPrefix = A.composeBookPrefix({ bookText: bookV1.slice(0, 30), summaries, provider: 'gemini' });
  assert.deepStrictEqual(backPrefix.usedSummaries.map(s => s.id), ['0:20']);
  assert.ok(backPrefix.prefix.includes('Ali şehre geldi.'));
  assert.ok(!backPrefix.prefix.includes('Veli ile anlaştı.'));
  assert.ok(backPrefix.prefix.includes('abcdefghij'));

  // buildSummaryRequest & summarize (Gemini + DeepSeek)
  let capturedUsage = null;
  const dsSum = await A.summarize({
    fetch: reply(200, dsJson('- Olay 1\n- Olay 2', { usage: { prompt_tokens: 900, prompt_cache_hit_tokens: 600, completion_tokens: 80, total_tokens: 980 } })),
    provider: 'deepseek',
    key: 'sahte-ds',
    text: bookV1,
    summaries,
    chapter: '3. Bölüm',
    mode: 'recap',
    onUsage: u => { capturedUsage = u; },
  });
  assert.ok(dsSum.includes('Olay 1'));
  assert.strictEqual(reply.last.body.reasoning_effort, 'none');
  assert.strictEqual(capturedUsage.cacheHit, 600);
});

test('API\'siz Kişiler / sözlük yardımcısı: önbellek okuma, takma adlar, lakap koruması, arama ve spoiler filtresi', () => {
  const cache = {
    v: A.CAST_VERSION,
    n: 18000,
    list: [
      { name: 'Maximilian Kohler', aliases: ['Bay Kohler', 'Kohler', 'Maximilian Kohler'], greet: 'CERN direktörüyüm.', qs: ['Neden aradın?'] },
      { name: 'Suikastçı', aliases: ['Gerçek Ad Sızmasın'], nick: true, greet: 'Gölgelerdeyim.', qs: ['Kimsin?'] },
      { name: 'Vittoria Vetra', greet: '', qs: ['Antimadde nedir?'] },
    ],
  };

  // Okunan konum uygunsa (18000 >= 18000) liste açılır, lakaplı kişide takma ad gizlenir
  const ready = A.getCastGlossary(cache, 18000, '');
  assert.strictEqual(ready.status, 'ready');
  assert.strictEqual(ready.total, 3);
  assert.deepStrictEqual(ready.entries[0].aliases, ['Bay Kohler', 'Kohler']);
  assert.strictEqual(ready.entries[0].askPrompt, '“Maximilian Kohler” kim?');
  assert.deepStrictEqual(ready.entries[1].aliases, [], 'nick:true kişide takma ad/kimlik gösterilmez');
  assert.strictEqual(ready.entries[2].hint, 'Antimadde nedir?');

  // Türkçe duyarlı istemci içi arama (ad, takma ad ve karşılama)
  assert.deepStrictEqual(A.getCastGlossary(cache, 18000, 'direktör').entries.map(e => e.name), ['Maximilian Kohler']);
  assert.deepStrictEqual(A.getCastGlossary(cache, 18000, 'bay kohler').entries.map(e => e.name), ['Maximilian Kohler']);
  assert.deepStrictEqual(A.getCastGlossary(cache, 18000, 'SUİKASTÇI').entries.map(e => e.name), ['Suikastçı']);

  // Geriye dönülünce (10000 + 4000 < 18000) spoiler koruması listeyi gizler
  const ahead = A.getCastGlossary(cache, 10000, '');
  assert.strictEqual(ahead.status, 'ahead');
  assert.deepStrictEqual(ahead.entries, []);

  // Önbellek yoksa veya eski sürümse boş döner
  assert.strictEqual(A.getCastGlossary(null, 18000).status, 'empty');
  assert.strictEqual(A.getCastGlossary({ v: 2, n: 100, list: [] }, 18000).status, 'empty');
});

test('kullanım takibi ve özeti: Gemini (usageMetadata + thoughtsTokenCount) ve DeepSeek (usage) birleşik toplanır, tahmini etiketli ve fiyatsızdır', () => {
  // Gemini usageMetadata: prompt, cached, output ve thoughtsTokenCount (reasoningTokens)
  const g1 = A.parseUsage({
    usageMetadata: {
      promptTokenCount: 12000,
      cachedContentTokenCount: 9000,
      candidatesTokenCount: 350,
      thoughtsTokenCount: 220,
      totalTokenCount: 12570,
    },
  }, 'gemini');
  assert.deepStrictEqual(g1, {
    promptTokens: 12000,
    cacheHit: 9000,
    cacheMiss: 3000,
    completionTokens: 350,
    reasoningTokens: 220,
    totalTokens: 12570,
  });

  // DeepSeek usage
  const d1 = A.parseUsage({
    usage: {
      prompt_tokens: 8000,
      prompt_cache_hit_tokens: 6000,
      prompt_cache_miss_tokens: 2000,
      completion_tokens: 250,
      completion_tokens_details: { reasoning_tokens: 180 },
      total_tokens: 8250,
    },
  }, 'deepseek');

  let ledger = A.emptyUsageLedger();
  ledger = A.addUsageSample(ledger, g1, 'gemini');
  ledger = A.addUsageSample(ledger, d1, 'deepseek');

  assert.strictEqual(ledger.total.count, 2);
  assert.strictEqual(ledger.total.promptTokens, 20000);
  assert.strictEqual(ledger.total.cacheHit, 15000);
  assert.strictEqual(ledger.total.completionTokens, 600);
  assert.strictEqual(ledger.total.reasoningTokens, 400);
  assert.strictEqual(ledger.total.totalTokens, 20820);
  assert.strictEqual(ledger.byProvider.gemini.count, 1);
  assert.strictEqual(ledger.byProvider.deepseek.count, 1);

  const summary = A.formatUsageSummary(ledger);
  assert.ok(summary.includes('2 soru') && summary.includes('Gemini: 1') && summary.includes('DeepSeek: 1'), summary);
  assert.ok(summary.includes('önbellek') && summary.includes('Düşünme:') && summary.includes('(tahmini)'), summary);
  assert.doesNotMatch(summary, /\$|USD|EUR|₺|\bTL\b/i, 'Sabit fiyat yazılmamalı');

  const compact = A.formatUsageSummary(ledger, { compact: true });
  assert.ok(compact.includes('2 soru') && compact.includes('(tahmini)'), compact);
  assert.strictEqual(A.formatUsageSummary(A.emptyUsageLedger(), { compact: true }), '');

  // formatTurnUsage varsayılanı DeepSeek korur; allProviders:true iken Gemini turunu da biçimlendirir
  assert.strictEqual(A.formatTurnUsage({ provider: 'gemini', usage: g1 }), '');
  assert.ok(A.formatTurnUsage({ provider: 'gemini', usage: g1 }, { allProviders: true }).includes('Düşünme: 220 token'));
});

test('davranışsal akış (Madde 45): Nerede kalmıştım? kartı, API\'siz Kişiler paneli, bağlam özeti ve opsiyonel kullanım özeti', async () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const makeEl = (tag, id = '') => ({
    tagName: String(tag || 'div').toUpperCase(),
    id, className: '', hidden: false, disabled: false, title: '', value: '', _text: '', children: [],
    style: { setProperty() {} },
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      toggle(c, on) { if (on === undefined) { if (this._s.has(c)) this._s.delete(c); else this._s.add(c); } else if (on) this._s.add(c); else this._s.delete(c); },
      remove(c) { this._s.delete(c); },
    },
    attributes: {},
    setAttribute(k, v) { this.attributes[k] = String(v); },
    get textContent() { return this.children.length ? this.children.map(c => c.textContent).join(' ') : this._text; },
    set textContent(v) { this._text = String(v ?? ''); this.children = []; },
    get innerHTML() { return this._html || ''; },
    set innerHTML(v) { this._html = String(v ?? ''); this.children = []; this._text = ''; },
    get lastElementChild() { return this.children[this.children.length - 1] || null; },
    append(...nodes) { this.children.push(...nodes); },
    cloneNode() { return makeEl(this.tagName); },
    querySelectorAll(sel) { return sel === '.askQ' ? this.children.filter(c => c.className === 'askQ') : []; },
    querySelector() { return null; },
    getBoundingClientRect() { return { top: 0, bottom: 20 }; },
    clientHeight: 400, scrollTop: 0, blur() {}, focus() {},
  });

  const findBtn = (root, pred) => {
    if (!root) return null;
    if (root.tagName === 'BUTTON' && pred(root)) return root;
    for (const c of (root.children || [])) {
      const hit = findBtn(c, pred);
      if (hit) return hit;
    }
    return null;
  };

  const lsStore = new Map([
    ['varak.askRead2.book-45', '{"s":0,"o":220000}'],
    ['varak.askWho.book-45', JSON.stringify({
      v: A.CAST_VERSION,
      n: 15000,
      list: [
        { name: 'Maximilian Kohler', aliases: ['Bay Kohler'], greet: 'CERN direktörüyüm.', qs: ['Ne oldu?'] },
        { name: 'Vittoria Vetra', greet: 'Fizikçiyim.', qs: ['Antimadde nedir?'] },
      ],
    })],
  ]);

  const ids = [
    'mAsk', 'askName', 'askSub', 'askSpoil', 'askMode', 'askWarn', 'askClipNote', 'askOffline',
    'askWho', 'askWhoNote', 'askRecapCard', 'askThread',
    'askHist', 'askHistBtn', 'askHistBack', 'askSearch', 'askHistList',
    'askCast', 'askCastBtn', 'askCastBack', 'askCastSearch', 'askCastList',
    'askSugs', 'askUsageBar', 'askForm', 'askIn', 'askGo',
    'askClear', 'askSmall', 'askBig', 'sAskSize', 'sAskSmall', 'sAskBig', 'sAskClearAll',
    'askBtn', 'footAsk', 'askRecap', 'askPeople', 'askSoFar', 'askChips', 'askBar', 'btnAskSel',
  ];
  const els = new Map(ids.map(id => [id, makeEl('div', id)]));
  const svg = makeEl('svg');
  const curBook = { id: 'book-45', title: 'Uzun Roman', cfi: 'epubcfi(/6/6!/4/2)', pct: 0.42 };
  const readRef = { len: 20000 };
  const cfgState = { provider: 'gemini', key: 'sahte-key', base: '', model: '', think: '', show: true, warn: false, showUsage: false };
  let confirmAnswer = false;
  let fetchCalls = 0;
  const fetchBodies = [];

  const fv = {
    resolveHref: () => ({ index: 0, anchor: () => null }),
    sectionLinear: () => true,
    sectionCount: () => 1,
    currentLocation: () => ({ start: { cfi: 'epubcfi(/6/6!/4/2)', index: 2 } }),
    cfiSectionIndex: () => 0,
    askSection: async () => ({
      text: 'K'.repeat(250000),
      offsetOfAnchor: () => 0,
      offsetOfCfi: (_cfi, isEnd) => (isEnd ? readRef.len : 0),
    }),
  };

  const ls = {
    get length() { return lsStore.size; },
    key: i => [...lsStore.keys()][i] ?? null,
    getItem: k => (lsStore.has(k) ? lsStore.get(k) : null),
    setItem: (k, v) => lsStore.set(k, String(v)),
    removeItem: k => lsStore.delete(k),
  };

  const sandbox = {
    window: null,
    navigator: { onLine: true },
    document: {
      hidden: false, activeElement: { blur() {} }, body: makeEl('body'),
      querySelector: sel => (sel === '#askBtn svg' ? svg : sel.startsWith('#') ? els.get(sel.slice(1)) || null : null),
      createElement: tag => makeEl(tag),
      addEventListener() {},
    },
    localStorage: ls,
    AbortController, AbortSignal, DOMException, setTimeout, clearTimeout, Promise,
    confirm: () => confirmAnswer,
    addEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.VarakAskCore = A;
  sandbox.fetch = async (_url, opts) => {
    fetchCalls++;
    const body = JSON.parse(opts.body);
    fetchBodies.push(body);
    if (cfgState.provider === 'deepseek') {
      return {
        ok: true,
        status: 200,
        json: async () => dsJson('DeepSeek özeti veya cevabı.', {
          usage: { prompt_tokens: 4000, prompt_cache_hit_tokens: 3000, prompt_cache_miss_tokens: 1000, completion_tokens: 120, completion_tokens_details: { reasoning_tokens: 40 }, total_tokens: 4120 },
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ...okJson('- Önemli olaylar özetlendi.'),
        usageMetadata: { promptTokenCount: 2500, cachedContentTokenCount: 1500, candidatesTokenCount: 90, thoughtsTokenCount: 30, totalTokenCount: 2620 },
      }),
    };
  };
  sandbox.VarakAskHost = {
    getCur: () => curBook,
    getFv: () => fv,
    getView: () => ({ cfi: 'epubcfi(/6/6!/4/2)', pct: 0.42 }),
    getLocation: () => ({ cfi: 'epubcfi(/6/6!/4/2)', pct: 0.42, spine: 2 }),
    getToc: () => [{ href: 'ch1.xhtml', label: '5' }],
    noteSection: () => -1,
    cfg: () => ({ ...cfgState }),
    loadAskThreads: async () => [],
    saveAskThread: async () => true,
    deleteAskThread: async () => true,
    clearAskThreads: async () => true,
    saveAskNote: async item => item,
    openModal() {},
    openSettings() {},
    reshot() {},
    toast() {},
    takeSelection: () => '',
  };

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ask.js'), 'utf8'), sandbox);

  // 1) Açılış: Nerede kalmıştım? kartı bölüm + %42 gösterir, 0 API çağrısı yapar; kullanım çubuğu varsayılan kapalı
  await sandbox.VarakAsk.open();
  assert.strictEqual(fetchCalls, 0, 'Açılışta habersiz API çağrısı yapılmamalı');
  assert.strictEqual(els.get('askRecapCard').hidden, false);
  assert.ok(els.get('askRecapCard').textContent.includes('Nerede kalmıştım?'));
  assert.ok(els.get('askRecapCard').textContent.includes('5. bölüm'));
  assert.ok(els.get('askRecapCard').textContent.includes('%42'));
  assert.strictEqual(els.get('askUsageBar').hidden, true, 'Kullanım özeti varsayılan kapalı');

  // 2) API'siz Kişiler paneli: 0 API çağrısı ile açılır, filtreler ve "Sohbet et" 0 API çağrısı ile kişiye geçer
  assert.strictEqual(els.get('askCastBtn').hidden, false);
  assert.strictEqual(els.get('askCastBtn').textContent, 'Kişiler (2)');
  els.get('askCastBtn').onclick();
  assert.strictEqual(fetchCalls, 0, 'Kişiler paneli API çağrısı yapmamalı');
  assert.strictEqual(els.get('askCast').hidden, false);
  assert.strictEqual(els.get('askCastList').children.length, 2);
  assert.ok(els.get('askCastList').textContent.includes('Bay Kohler'));
  // Filtreleme
  els.get('askCastSearch').value = 'vittoria';
  els.get('askCastSearch').oninput({ target: { value: 'vittoria' } });
  assert.strictEqual(els.get('askCastList').children.length, 1);
  // "Sohbet et" -> 0 API çağrısı ile Vittoria Vetra sohbetine geçer
  const chatBtn = findBtn(els.get('askCastList'), b => b.textContent === 'Sohbet et');
  assert.ok(chatBtn);
  chatBtn.onclick();
  assert.strictEqual(fetchCalls, 0);
  assert.strictEqual(els.get('askCast').hidden, true);
  assert.strictEqual(els.get('askName').textContent, 'Vittoria Vetra');

  // Kişiler panelinde "Kim?" -> Varak'a soru gönderir (rol yapmaz)
  els.get('askCastBtn').onclick();
  els.get('askCastSearch').value = '';
  els.get('askCastSearch').oninput({ target: { value: '' } });
  const whoBtn = findBtn(els.get('askCastList'), b => b.textContent === 'Kim?');
  assert.ok(whoBtn);
  whoBtn.onclick();
  for (let i = 0; i < 15 && fetchCalls < 1; i++) await new Promise(r => setImmediate(r));
  assert.strictEqual(fetchCalls, 1);
  assert.ok(fetchBodies[0].contents.at(-1).parts.at(-1).text.includes('“Maximilian Kohler” kim?'));
  assert.ok(!fetchBodies[0].contents.at(-1).parts.at(-1).text.includes('ROL:'));

  // 3) "Buraya kadar özetle" düğmesi: açık aksiyonla özet üretir ve önbelleğe alır
  const recapBtn = findBtn(els.get('askRecapCard'), b => b.textContent.includes('Buraya kadar özetle'));
  assert.ok(recapBtn);
  recapBtn.onclick();
  for (let i = 0; i < 15 && !lsStore.has('varak.askSum.book-45'); i++) await new Promise(r => setImmediate(r));
  assert.strictEqual(fetchCalls, 2);
  assert.ok(lsStore.has('varak.askSum.book-45'));
  // Yeniden açınca önbellekten gelir (0 yeni API çağrısı); mevcut sohbet varken kompakt görünür, "Göster" ile açılır
  await sandbox.VarakAsk.open();
  assert.strictEqual(fetchCalls, 2);
  const showRecapBtn = findBtn(els.get('askRecapCard'), b => b.textContent === 'Göster');
  assert.ok(showRecapBtn, 'Sohbet varken önbellekteki özet için Göster düğmesi çıkmalı');
  showRecapBtn.onclick();
  assert.strictEqual(fetchCalls, 2, 'Göster tıklaması API çağrısı yapmamalı');
  const recapBody = els.get('askRecapCard').children.find(c => c.className === 'askRecapBody');
  assert.ok(recapBody && recapBody.innerHTML.includes('Önemli olaylar özetlendi.'));

  // 4) Geriye dönüldüğünde (readLen = 5000): hem ilerideki özet hem ilerideki Kişiler paneli gizlenir (0 API çağrısı)
  readRef.len = 5000;
  await sandbox.VarakAsk.open();
  assert.strictEqual(fetchCalls, 2);
  assert.ok(!els.get('askRecapCard').children.some(c => c.className === 'askRecapBody'), 'Geriye dönünce ilerideki özet gizlenmeli');
  assert.ok(!findBtn(els.get('askRecapCard'), b => b.textContent === 'Göster'), 'Geriye dönünce önbellekteki ileri özet için Göster düğmesi çıkmamalı');
  els.get('askCastBtn').onclick();
  assert.ok(els.get('askCastList').textContent.includes('spoiler olmaması için gizlendi'));
  assert.strictEqual(fetchCalls, 2);
  els.get('askCastBack').onclick();

  // 5) DeepSeek bağlam sınırı aşıldığında (210K karakter): onay reddedilirse 0 API, onaylanırsa 1 özet isteği + sonraki soruda sabit özet ön eki!
  readRef.len = 210000;
  cfgState.provider = 'deepseek';
  cfgState.showUsage = true;
  await sandbox.VarakAsk.open();
  assert.strictEqual(els.get('askUsageBar').hidden, false, 'showUsage:true iken kullanım satırı görünmeli');
  assert.ok(els.get('askUsageBar').textContent.includes('tahmini'));
  const chunkBtn = findBtn(els.get('askClipNote'), b => b.textContent.includes('Baştakileri özetle'));
  assert.ok(chunkBtn, 'DeepSeek bağlam sınırında baştakileri özetleme düğmesi çıkmalı');
  const beforeChunkCalls = fetchCalls;
  confirmAnswer = false;
  chunkBtn.onclick();
  await new Promise(r => setImmediate(r));
  assert.strictEqual(fetchCalls, beforeChunkCalls, 'Onay reddedilince ekstra API çağrısı olmamalı');

  confirmAnswer = true;
  chunkBtn.onclick();
  for (let i = 0; i < 15 && fetchCalls === beforeChunkCalls; i++) await new Promise(r => setImmediate(r));
  for (let i = 0; i < 15 && JSON.parse(lsStore.get('varak.askSum.book-45')).novel.length < 1; i++) await new Promise(r => setImmediate(r));
  assert.strictEqual(fetchCalls, beforeChunkCalls + 1);
  assert.strictEqual(JSON.parse(lsStore.get('varak.askSum.book-45')).novel.length, 1);

  // Sonraki soruda DeepSeek isteği sabit özet bloğu + devam eden tam metin sırasıyla gider
  els.get('askIn').value = 'Şimdi ne oldu?';
  els.get('askForm').onsubmit({ preventDefault() {} });
  for (let i = 0; i < 15 && fetchCalls < beforeChunkCalls + 2; i++) await new Promise(r => setImmediate(r));
  const dsMsg = fetchBodies.at(-1).messages[1].content;
  assert.ok(dsMsg.includes('ÖNCEKİ BÖLÜM ÖZETLERİ') && dsMsg.includes('DEVAM EDEN TAM METİN'));
  assert.ok(dsMsg.indexOf('ÖNCEKİ BÖLÜM ÖZETLERİ') < dsMsg.indexOf('DEVAM EDEN TAM METİN'));

  // 6) Kullanım özeti hem Gemini hem DeepSeek çağrılarını oturum + kitap bazında toplar
  const sum = sandbox.VarakAsk.getUsageSummary('book-45');
  assert.ok(sum.session.byProvider.gemini.count >= 2);
  assert.ok(sum.session.byProvider.deepseek.count >= 2);
  assert.strictEqual(sum.session.total.count, sum.book.total.count);
  assert.ok(sum.book.total.reasoningTokens > 0);
  sandbox.VarakAsk.resetUsage('book-45');
  assert.strictEqual(sandbox.VarakAsk.getUsageSummary('book-45').session.total.count, 0);
  assert.strictEqual(lsStore.has('varak.askUsage.book-45'), false);

  // 7) Öykü modunda #askCastBtn ve #askCast gizlenir (askWho kuralıyla aynı)
  els.get('askMode').onclick();
  assert.strictEqual(els.get('askCastBtn').hidden, true);
  assert.strictEqual(els.get('askCast').hidden, true);

  // 8) Varsayılan yedek (btnBackup) askSum/askUsage içermez, IDB v4 değişmez, HTML/CSS sözleşmeleri tam
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  assert.match(appSrc, /indexedDB\.open\('varak', 4\)/);
  assert.ok(appSrc.includes('askShowUsage: false'));
  assert.ok(htmlSrc.includes('id="askRecapCard"') && htmlSrc.includes('id="askCastBtn"') && htmlSrc.includes('id="askCast"') && htmlSrc.includes('id="sAskShowUsage"') && htmlSrc.includes('id="sAskUsageBox"'));
  assert.ok(cssSrc.includes('.askRecapCard{') && cssSrc.includes('.askCastItem{') && cssSrc.includes('.askUsageBox{'));
});

test('davranışsal akış: #askClipNote × ile kapatılınca #askRecapCard içindeki "Baştakileri özetle" düğmesi ulaşılabilir kalır ve çalışır', async () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const makeEl = (tag, id = '') => ({
    tagName: String(tag || 'div').toUpperCase(),
    id, className: '', hidden: false, disabled: false, title: '', value: '', _text: '', children: [],
    style: { setProperty() {} },
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      toggle(c, on) { if (on === undefined) { if (this._s.has(c)) this._s.delete(c); else this._s.add(c); } else if (on) this._s.add(c); else this._s.delete(c); },
      remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); },
    },
    attributes: {},
    setAttribute(k, v) { this.attributes[k] = String(v); },
    get textContent() { return this.children.length ? this.children.map(c => c.textContent).join(' ') : this._text; },
    set textContent(v) { this._text = String(v ?? ''); this.children = []; },
    get innerHTML() { return this._html || ''; },
    set innerHTML(v) { this._html = String(v ?? ''); this.children = []; this._text = ''; },
    get lastElementChild() { return this.children[this.children.length - 1] || null; },
    append(...nodes) { this.children.push(...nodes); },
    cloneNode() { return makeEl(this.tagName); },
    querySelectorAll(sel) { return sel === '.askQ' ? this.children.filter(c => c.className === 'askQ') : []; },
    querySelector() { return null; },
    getBoundingClientRect() { return { top: 0, bottom: 20 }; },
    clientHeight: 400, scrollTop: 0, blur() {}, focus() {},
  });

  const findBtn = (root, pred) => {
    if (!root) return null;
    if (root.tagName === 'BUTTON' && pred(root)) return root;
    for (const c of (root.children || [])) {
      const hit = findBtn(c, pred);
      if (hit) return hit;
    }
    return null;
  };

  const lsStore = new Map([
    ['varak.askRead2.book-chunk-dismiss', '{"s":0,"o":220000}'],
    ['varak.askRead2.book-chunk-compact', '{"s":0,"o":220000}'],
  ]);
  const ids = [
    'mAsk', 'askName', 'askSub', 'askSpoil', 'askMode', 'askWarn', 'askClipNote', 'askOffline',
    'askWho', 'askWhoNote', 'askRecapCard', 'askThread',
    'askHist', 'askHistBtn', 'askHistBack', 'askSearch', 'askHistList',
    'askCast', 'askCastBtn', 'askCastBack', 'askCastSearch', 'askCastList',
    'askSugs', 'askUsageBar', 'askForm', 'askIn', 'askGo',
    'askClear', 'askSmall', 'askBig', 'sAskSize', 'sAskSmall', 'sAskBig', 'sAskClearAll',
    'askBtn', 'footAsk', 'askRecap', 'askPeople', 'askSoFar', 'askChips', 'askBar', 'btnAskSel',
  ];
  const els = new Map(ids.map(id => [id, makeEl('div', id)]));
  const svg = makeEl('svg');
  let curBook = { id: 'book-chunk-dismiss', title: 'Kalın Roman', cfi: 'epubcfi(/6/6!/4/2)', pct: 0.61 };
  const cfgState = { provider: 'deepseek', key: 'sahte-key', base: '', model: '', think: '', show: true, warn: false, showUsage: false };
  const threadsByBook = new Map([
    ['book-chunk-compact', [{
      id: 'book-chunk-compact', bookId: 'book-chunk-compact', who: '', storyKey: '', displayName: '', nick: false,
      updatedAt: 1,
      turns: [{ q: 'Önceki soru?', a: 'Önceki cevap.', n: 10000, provider: 'deepseek' }],
    }]],
  ]);
  let fetchCalls = 0;
  let releaseFetch = null;

  const fv = {
    resolveHref: () => ({ index: 0, anchor: () => null }),
    sectionLinear: () => true,
    sectionCount: () => 1,
    currentLocation: () => ({ start: { cfi: 'epubcfi(/6/6!/4/2)', index: 2 } }),
    cfiSectionIndex: () => 0,
    askSection: async () => ({
      text: 'M'.repeat(250000),
      offsetOfAnchor: () => 0,
      offsetOfCfi: (_cfi, isEnd) => (isEnd ? 210000 : 0),
    }),
  };

  const ls = {
    get length() { return lsStore.size; },
    key: i => [...lsStore.keys()][i] ?? null,
    getItem: k => (lsStore.has(k) ? lsStore.get(k) : null),
    setItem: (k, v) => lsStore.set(k, String(v)),
    removeItem: k => lsStore.delete(k),
  };

  const sandbox = {
    window: null,
    navigator: { onLine: true },
    document: {
      hidden: false, activeElement: { blur() {} }, body: makeEl('body'),
      querySelector: sel => (sel === '#askBtn svg' ? svg : sel.startsWith('#') ? els.get(sel.slice(1)) || null : null),
      createElement: tag => makeEl(tag),
      addEventListener() {},
    },
    localStorage: ls,
    AbortController, AbortSignal, DOMException, setTimeout, clearTimeout, Promise,
    confirm: () => true,
    addEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.VarakAskCore = A;
  sandbox.fetch = async () => {
    fetchCalls++;
    await new Promise(resolve => { releaseFetch = resolve; });
    return {
      ok: true,
      status: 200,
      json: async () => dsJson('İlk bölümler özetlendi.'),
    };
  };
  sandbox.VarakAskHost = {
    getCur: () => curBook,
    getFv: () => fv,
    getView: () => ({ cfi: 'epubcfi(/6/6!/4/2)', pct: 0.61 }),
    getLocation: () => ({ cfi: 'epubcfi(/6/6!/4/2)', pct: 0.61, spine: 2 }),
    getToc: () => [{ href: 'ch1.xhtml', label: '12' }],
    noteSection: () => -1,
    cfg: () => ({ ...cfgState }),
    loadAskThreads: async bookId => threadsByBook.get(bookId) || [],
    saveAskThread: async () => true,
    deleteAskThread: async () => true,
    clearAskThreads: async () => true,
    saveAskNote: async item => item,
    openModal() {},
    openSettings() {},
    reshot() {},
    toast() {},
    takeSelection: () => '',
  };

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ask.js'), 'utf8'), sandbox);

  // 1) Açılışta hem #askClipNote hem #askRecapCard görünür; #askClipNote × ile kapatılır
  await sandbox.VarakAsk.open();
  assert.strictEqual(els.get('askClipNote').hidden, false);
  const closeClipBtn = findBtn(els.get('askClipNote'), b => b.textContent === '×');
  assert.ok(closeClipBtn, '#askClipNote kapatma düğmesi bulunmalı');
  closeClipBtn.onclick();
  assert.strictEqual(els.get('askClipNote').hidden, true, '× tıklandıktan sonra #askClipNote kapanmalı');

  // 2) Yeniden açıldığında #askClipNote kapalı kalır, ancak #askRecapCard içinde "Baştakileri özetle (1 istek)" görünür
  await sandbox.VarakAsk.open();
  assert.strictEqual(els.get('askClipNote').hidden, true, 'Kapatılan #askClipNote yeniden açılışta gizli kalmalı');
  assert.strictEqual(els.get('askRecapCard').hidden, false);
  const recapChunkBtn = findBtn(els.get('askRecapCard'), b => b.textContent.includes('Baştakileri özetle (1 istek)'));
  assert.ok(recapChunkBtn, '#askClipNote kapatılsa da #askRecapCard içinde Baştakileri özetle düğmesi görünmeli');
  assert.ok(recapChunkBtn.className.includes('askRecapBtn'), 'Düğme .askRecapBtn sınıfını kullanmalı');
  assert.strictEqual(recapChunkBtn.disabled, false);

  // 3) Düğmeye basılınca makeSummaryChunk() tetiklenir; sürerken "Özetleniyor…" ve disabled olur, bitince önbelleğe kaydedilir
  const clickPromise = recapChunkBtn.onclick();
  for (let i = 0; i < 15 && !releaseFetch; i++) await new Promise(r => setImmediate(r));
  assert.strictEqual(fetchCalls, 1, 'Düğme 1 özet isteği başlatmalı');
  const runningBtn = findBtn(els.get('askRecapCard'), b => b.textContent === 'Özetleniyor…');
  assert.ok(runningBtn, 'Özetleme sürerken düğme metni Özetleniyor… olmalı');
  assert.strictEqual(runningBtn.disabled, true, 'Özetleme sürerken düğme devre dışı olmalı');

  releaseFetch();
  await clickPromise;
  for (let i = 0; i < 15 && !lsStore.has('varak.askSum.book-chunk-dismiss'); i++) await new Promise(r => setImmediate(r));
  const savedStore = JSON.parse(lsStore.get('varak.askSum.book-chunk-dismiss'));
  assert.strictEqual(savedStore.novel.length, 1, 'Bölüm özeti önbelleğe kaydedilmeli');

  // 4) Mevcut sohbet varken (kompakt kart) de #askClipNote × ile kapatılınca düğme #askRecapCard içinde ulaşılabilir kalır
  curBook = { id: 'book-chunk-compact', title: 'İkinci Kalın Roman', cfi: 'epubcfi(/6/6!/4/2)', pct: 0.61 };
  await sandbox.VarakAsk.open();
  assert.strictEqual(els.get('askClipNote').hidden, false);
  findBtn(els.get('askClipNote'), b => b.textContent === '×').onclick();
  await sandbox.VarakAsk.open();
  assert.strictEqual(els.get('askClipNote').hidden, true);
  assert.strictEqual(els.get('askRecapCard').classList.contains('compact'), true);
  const compactChunkBtn = findBtn(els.get('askRecapCard'), b => b.textContent.includes('Baştakileri özetle (1 istek)'));
  assert.ok(compactChunkBtn, 'Kompakt #askRecapCard içinde de Baştakileri özetle düğmesi ulaşılabilir olmalı');
  assert.strictEqual(compactChunkBtn.disabled, false);
});

test('CSS sözleşmesi: .askRecapHead başlık ve düğmeleri alt alta dizer, dar ekranda taşma/üst üste binme olmaz', () => {
  const fs = require('node:fs'), path = require('node:path');
  const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  const rule = sel => {
    const i = cssSrc.indexOf(sel + '{');
    assert.ok(i >= 0, `${sel} kuralı style.css içinde bulunmalı`);
    return cssSrc.slice(i + sel.length + 1, cssSrc.indexOf('}', i));
  };
  const head = rule('.askRecapHead');
  assert.match(head, /display:flex/);
  assert.match(head, /flex-direction:column/);
  assert.match(head, /align-items:stretch/);
  assert.match(head, /min-width:0/);
  const title = rule('.askRecapTitle');
  assert.match(title, /min-width:0/);
  assert.match(title, /max-width:100%/);
  const acts = rule('.askRecapActs');
  assert.match(acts, /flex-wrap:wrap/);
  assert.match(acts, /min-width:0/);
  assert.match(acts, /max-width:100%/);
  const btn = rule('.askRecapBtn');
  assert.match(btn, /min-height:40px/);
  assert.match(btn, /max-width:100%/);
  assert.match(btn, /white-space:normal/);
  assert.doesNotMatch(btn, /white-space:nowrap/);
  assert.match(rule('.askRecapCard.compact .askRecapHead'), /gap:6px/);
});

test('kişi sohbetinde #askRecapCard gizlenir, Varak sohbetine dönünce tekrar görünür; seçili kişi hapı görünür alana kaydırılır', async () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const makeEl = (tag, id = '') => ({
    tagName: String(tag || 'div').toUpperCase(),
    id, className: '', hidden: false, disabled: false, title: '', value: '', _text: '', children: [],
    style: { setProperty() {} },
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      toggle(c, on) { if (on === undefined) { if (this._s.has(c)) this._s.delete(c); else this._s.add(c); } else if (on) this._s.add(c); else this._s.delete(c); },
      remove(c) { this._s.delete(c); },
    },
    attributes: {},
    setAttribute(k, v) { this.attributes[k] = String(v); },
    scrollIntoView(opts) { this.scrolledIntoView = opts; },
    get textContent() { return this.children.length ? this.children.map(c => c.textContent).join(' ') : this._text; },
    set textContent(v) { this._text = String(v ?? ''); this.children = []; },
    get innerHTML() { return this._html || ''; },
    set innerHTML(v) { this._html = String(v ?? ''); this.children = []; this._text = ''; },
    get lastElementChild() { return this.children[this.children.length - 1] || null; },
    append(...nodes) { this.children.push(...nodes); },
    cloneNode() { return makeEl(this.tagName); },
    querySelectorAll(sel) { return sel === '.askQ' ? this.children.filter(c => c.className === 'askQ') : []; },
    querySelector() { return null; },
    getBoundingClientRect() { return { top: 0, bottom: 20 }; },
    clientHeight: 400, scrollTop: 0, blur() {}, focus() {},
  });

  const lsStore = new Map([
    ['varak.askWho.book-char', JSON.stringify({
      v: A.CAST_VERSION,
      n: 1000,
      list: [{ name: 'Maximilian Kohler', greet: 'Ben Maximilian Kohler.', qs: ['Kimsin?', 'Ne yapıyorsun?', 'Nerede kaldın?'] }],
    })],
  ]);
  const ids = [
    'mAsk', 'askName', 'askSub', 'askSpoil', 'askMode', 'askWarn', 'askClipNote', 'askOffline',
    'askWho', 'askWhoNote', 'askRecapCard', 'askThread',
    'askHist', 'askHistBtn', 'askHistBack', 'askSearch', 'askHistList',
    'askCast', 'askCastBtn', 'askCastBack', 'askCastSearch', 'askCastList',
    'askSugs', 'askUsageBar', 'askForm', 'askIn', 'askGo',
    'askClear', 'askSmall', 'askBig', 'sAskSize', 'sAskSmall', 'sAskBig', 'sAskClearAll',
    'askBtn', 'footAsk', 'askRecap', 'askPeople', 'askSoFar', 'askChips', 'askBar', 'btnAskSel',
  ];
  const els = new Map(ids.map(id => [id, makeEl('div', id)]));
  const svg = makeEl('svg');
  const curBook = { id: 'book-char', title: 'Melekler ve Şeytanlar', cfi: 'epubcfi(/6/6!/4/2)', pct: 0.42 };
  const fv = {
    resolveHref: () => ({ index: 0, anchor: () => null }),
    sectionLinear: () => true,
    sectionCount: () => 1,
    currentLocation: () => ({ start: { cfi: 'epubcfi(/6/6!/4/2)', index: 2 } }),
    cfiSectionIndex: () => 0,
    askSection: async () => ({
      text: 'K'.repeat(20000),
      offsetOfAnchor: () => 0,
      offsetOfCfi: (_cfi, isEnd) => (isEnd ? 20000 : 0),
    }),
  };
  const ls = {
    get length() { return lsStore.size; },
    key: i => [...lsStore.keys()][i] ?? null,
    getItem: k => (lsStore.has(k) ? lsStore.get(k) : null),
    setItem: (k, v) => lsStore.set(k, String(v)),
    removeItem: k => lsStore.delete(k),
  };
  const sandbox = {
    window: null,
    navigator: { onLine: true },
    document: {
      hidden: false, activeElement: { blur() {} }, body: makeEl('body'),
      querySelector: sel => (sel === '#askBtn svg' ? svg : sel.startsWith('#') ? els.get(sel.slice(1)) || null : null),
      createElement: tag => makeEl(tag),
      addEventListener() {},
    },
    localStorage: ls,
    AbortController, AbortSignal, DOMException, setTimeout, clearTimeout, Promise,
    confirm: () => true,
    addEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.VarakAskCore = A;
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => okJson('Tamam.') });
  sandbox.VarakAskHost = {
    getCur: () => curBook,
    getFv: () => fv,
    getView: () => ({ cfi: 'epubcfi(/6/6!/4/2)', pct: 0.42 }),
    getLocation: () => ({ cfi: 'epubcfi(/6/6!/4/2)', pct: 0.42, spine: 2 }),
    getToc: () => [{ href: 'ch1.xhtml', label: '5' }],
    noteSection: () => -1,
    cfg: () => ({ provider: 'gemini', key: 'sahte-key', base: '', model: '', think: '', show: true, warn: false, showUsage: false }),
    loadAskThreads: async () => [],
    saveAskThread: async () => true,
    deleteAskThread: async () => true,
    clearAskThreads: async () => true,
    saveAskNote: async item => item,
    openModal() {},
    openSettings() {},
    reshot() {},
    toast() {},
    takeSelection: () => '',
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ask.js'), 'utf8'), sandbox);

  await sandbox.VarakAsk.open();
  assert.strictEqual(els.get('askRecapCard').hidden, false, 'Varak sohbetinde #askRecapCard görünür olmalı');
  assert.ok(els.get('askRecapCard').textContent.includes('Nerede kalmıştım?'));

  const kohlerBtn = els.get('askWho').children.find(b => b.textContent === 'Maximilian Kohler');
  assert.ok(kohlerBtn, 'kişi hapı #askWho içinde olmalı');
  kohlerBtn.onclick();
  assert.strictEqual(els.get('askName').textContent, 'Maximilian Kohler');
  assert.strictEqual(els.get('askRecapCard').hidden, true, 'Kişi sohbetinde #askRecapCard gizlenmeli');
  assert.ok(els.get('askThread').textContent.includes('Ben Maximilian Kohler.'));
  const charSugs = els.get('askSugs').children.filter(b => b.tagName === 'BUTTON');
  assert.deepStrictEqual(charSugs.map(b => b.textContent), ['Kimsin?', 'Ne yapıyorsun?', 'Nerede kaldın?']);
  const selectedChip = els.get('askWho').children.find(b => b.className === 'on');
  assert.ok(selectedChip);
  assert.strictEqual(selectedChip.scrolledIntoView.inline, 'nearest');
  assert.strictEqual(selectedChip.scrolledIntoView.block, 'nearest');

  const varakBtn = els.get('askWho').children.find(b => b.textContent === 'Varak');
  assert.ok(varakBtn);
  varakBtn.onclick();
  assert.strictEqual(els.get('askName').textContent, "Varak'a sor");
  assert.strictEqual(els.get('askRecapCard').hidden, false, "Varak sohbetine dönünce #askRecapCard tekrar görünmeli");
  assert.ok(els.get('askRecapCard').textContent.includes('Nerede kalmıştım?'));
});

test('tek dikey kaydırma kabı (#askMain.askScroll) HTML/CSS sözleşmesi: iç kartlar ezilmez ve kesilmez', () => {
  const fs = require('node:fs'), path = require('node:path');
  const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');

  const sheetStart = htmlSrc.indexOf('<div class="card askSheet">');
  const sheetEnd = htmlSrc.indexOf('</section>', sheetStart);
  assert.ok(sheetStart > 0 && sheetEnd > sheetStart, '.askSheet HTML bloğu bulunmalı');
  const sheet = htmlSrc.slice(sheetStart, sheetEnd);

  // Üst sabit öğeler #askMain öncesinde, yan paneller ve alt sabit öğeler sonrasında olmalı
  const mainOpen = sheet.indexOf('<div id="askMain" class="askScroll">');
  const histIdx = sheet.indexOf('id="askHist"');
  const castIdx = sheet.indexOf('id="askCast"');
  const usageIdx = sheet.indexOf('id="askUsageBar"');
  const offlineIdx = sheet.indexOf('id="askOffline"');
  const formIdx = sheet.indexOf('id="askForm"');
  assert.ok(mainOpen > 0, '#askMain.askScroll bulunmalı');
  for (const fixedTop of ['class="mHead"', 'id="askSub"', 'class="askMeta"', 'id="askWarn"', 'id="askWho"', 'id="askWhoNote"']) {
    const idx = sheet.indexOf(fixedTop);
    assert.ok(idx > 0 && idx < mainOpen, `${fixedTop} sabit üstte (#askMain öncesinde) olmalı`);
  }
  assert.ok(mainOpen < histIdx && histIdx < castIdx, '#askHist ve #askCast #askMain sonrası kardeş paneller olmalı');
  assert.ok(castIdx < usageIdx && usageIdx < offlineIdx && offlineIdx < formIdx, 'sabit alt çubuk #askHist/#askCast sonrasında olmalı');

  // #askMain yalnızca #askClipNote, #askRecapCard, #askThread, #askSugs öğelerini bu sırada sarar
  const mainBlock = sheet.slice(mainOpen, histIdx);
  const clipIdx = mainBlock.indexOf('id="askClipNote"');
  const recapIdx = mainBlock.indexOf('id="askRecapCard"');
  const threadIdx = mainBlock.indexOf('id="askThread"');
  const sugsIdx = mainBlock.indexOf('id="askSugs"');
  assert.ok(clipIdx > 0 && recapIdx > clipIdx && threadIdx > recapIdx && sugsIdx > threadIdx,
    '#askMain içinde #askClipNote -> #askRecapCard -> #askThread -> #askSugs sırası korunmalı');
  assert.ok(!mainBlock.includes('id="askWho"') && !mainBlock.includes('id="askForm"'),
    '#askWho ve #askForm #askMain içine girmemeli');

  const rule = sel => {
    const i = cssSrc.indexOf(sel + '{');
    assert.ok(i >= 0, `${sel} kuralı style.css içinde bulunmalı`);
    return cssSrc.slice(i + sel.length + 1, cssSrc.indexOf('}', i));
  };

  const scrollRule = rule('.askScroll');
  assert.match(scrollRule, /flex:1 1 auto/);
  assert.match(scrollRule, /min-height:0/);
  assert.match(scrollRule, /overflow-y:auto/);
  assert.match(scrollRule, /display:flex/);
  assert.match(scrollRule, /flex-direction:column/);
  assert.match(scrollRule, /-webkit-overflow-scrolling:touch/);
  assert.match(rule('.askScroll[hidden]'), /display:none/);

  const clipRule = rule('#askClipNote');
  assert.match(clipRule, /flex:none/);

  const recapRule = rule('.askRecapCard');
  assert.match(recapRule, /flex:none/);
  assert.doesNotMatch(recapRule, /flex:0 2/);
  assert.doesNotMatch(recapRule, /min-height:0/);
  assert.doesNotMatch(recapRule, /overflow-y:auto/);

  const recapBodyRule = rule('.askRecapBody');
  assert.doesNotMatch(recapBodyRule, /max-height:170px/);
  assert.doesNotMatch(recapBodyRule, /overflow-y:auto/);

  const threadRule = rule('.modal.sheet #askThread');
  assert.match(threadRule, /flex:1 0 auto/);
  assert.match(threadRule, /min-height:0/);
  assert.match(threadRule, /overflow-y:visible/);
  assert.doesNotMatch(threadRule, /30dvh/);
  assert.doesNotMatch(threadRule, /overflow-y:auto/);

  const sugsRule = rule('#askSugs');
  assert.match(sugsRule, /flex:none/);
  assert.match(sugsRule, /max-height:none/);
  assert.match(sugsRule, /overflow-y:visible/);
  assert.doesNotMatch(sugsRule, /42%/);
  assert.doesNotMatch(sugsRule, /overflow-y:auto/);

  const sugsBtnRule = rule('#askSugs button');
  assert.match(sugsBtnRule, /flex:0 0 auto/);
  assert.match(sugsBtnRule, /max-width:100%/);
  assert.match(sugsBtnRule, /min-height:42px/);

  assert.match(rule('#askForm'), /flex:none/);
});

test('davranışsal akış: #askMain histOpen/castOpen ile gizlenir, kaydırma ve ResizeObserver #askMain üzerinde çalışır', async () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const makeEl = (tag, id = '') => ({
    tagName: String(tag || 'div').toUpperCase(),
    id, className: '', hidden: false, disabled: false, title: '', value: '', _text: '', children: [],
    style: { setProperty() {} },
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      toggle(c, on) { if (on === undefined) { if (this._s.has(c)) this._s.delete(c); else this._s.add(c); } else if (on) this._s.add(c); else this._s.delete(c); },
      remove(c) { this._s.delete(c); },
    },
    attributes: {},
    setAttribute(k, v) { this.attributes[k] = String(v); },
    scrollIntoView(opts) { this.scrolledIntoView = opts; },
    get textContent() { return this.children.length ? this.children.map(c => c.textContent).join(' ') : this._text; },
    set textContent(v) { this._text = String(v ?? ''); this.children = []; },
    get innerHTML() { return this._html || ''; },
    set innerHTML(v) { this._html = String(v ?? ''); this.children = []; this._text = ''; },
    get lastElementChild() { return this.children[this.children.length - 1] || null; },
    append(...nodes) { this.children.push(...nodes); },
    cloneNode() { return makeEl(this.tagName); },
    querySelectorAll(sel) { return sel === '.askQ' ? this.children.filter(c => c.className === 'askQ') : []; },
    querySelector(sel) { return sel === '.askPad' ? (this.children.find(c => c.className === 'askPad') || null) : null; },
    remove() {},
    getBoundingClientRect() { return this._rect || { top: 0, bottom: 20 }; },
    clientHeight: 400, scrollTop: 0, blur() {}, focus() {},
  });

  const lsStore = new Map([
    ['varak.askWho.book-scroll', JSON.stringify({
      v: A.CAST_VERSION,
      n: 1000,
      list: [{ name: 'Robert Langdon', greet: 'Merhaba.', qs: ['Neredesin?'] }],
    })],
  ]);
  const ids = [
    'mAsk', 'askName', 'askSub', 'askSpoil', 'askMode', 'askWarn', 'askMain', 'askClipNote', 'askOffline',
    'askWho', 'askWhoNote', 'askRecapCard', 'askThread',
    'askHist', 'askHistBtn', 'askHistBack', 'askSearch', 'askHistList',
    'askCast', 'askCastBtn', 'askCastBack', 'askCastSearch', 'askCastList',
    'askSugs', 'askUsageBar', 'askForm', 'askIn', 'askGo',
    'askClear', 'askSmall', 'askBig', 'sAskSize', 'sAskSmall', 'sAskBig', 'sAskClearAll',
    'askBtn', 'footAsk', 'askRecap', 'askPeople', 'askSoFar', 'askChips', 'askBar', 'btnAskSel',
  ];
  const els = new Map(ids.map(id => [id, makeEl('div', id)]));
  els.get('askMain')._rect = { top: 100, bottom: 500 };
  els.get('askMain').clientHeight = 400;
  const svg = makeEl('svg');
  const observed = [];
  class FakeResizeObserver {
    constructor(cb) { this.cb = cb; }
    observe(target) { observed.push(target); }
  }
  const curBook = { id: 'book-scroll', title: 'Deneme Kitabı', cfi: 'epubcfi(/6/6!/4/2)', pct: 0.35 };
  const fv = {
    resolveHref: () => ({ index: 0, anchor: () => null }),
    sectionLinear: () => true,
    sectionCount: () => 1,
    currentLocation: () => ({ start: { cfi: 'epubcfi(/6/6!/4/2)', index: 1 } }),
    cfiSectionIndex: () => 0,
    askSection: async () => ({
      text: 'M'.repeat(12000),
      offsetOfAnchor: () => 0,
      offsetOfCfi: (_cfi, isEnd) => (isEnd ? 12000 : 0),
    }),
  };
  const ls = {
    get length() { return lsStore.size; },
    key: i => [...lsStore.keys()][i] ?? null,
    getItem: k => (lsStore.has(k) ? lsStore.get(k) : null),
    setItem: (k, v) => lsStore.set(k, String(v)),
    removeItem: k => lsStore.delete(k),
  };
  const sandbox = {
    window: null,
    navigator: { onLine: true },
    ResizeObserver: FakeResizeObserver,
    document: {
      hidden: false, activeElement: { blur() {} }, body: makeEl('body'),
      querySelector: sel => (sel === '#askBtn svg' ? svg : sel.startsWith('#') ? els.get(sel.slice(1)) || null : null),
      createElement: tag => {
        const node = makeEl(tag);
        node._rect = { top: 260, bottom: 300 };
        return node;
      },
      addEventListener() {},
    },
    localStorage: ls,
    AbortController, AbortSignal, DOMException, setTimeout, clearTimeout, Promise,
    confirm: () => true,
    addEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.VarakAskCore = A;
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => okJson('Kısa bir cevap.') });
  sandbox.VarakAskHost = {
    getCur: () => curBook,
    getFv: () => fv,
    getView: () => ({ cfi: 'epubcfi(/6/6!/4/2)', pct: 0.35 }),
    getLocation: () => ({ cfi: 'epubcfi(/6/6!/4/2)', pct: 0.35, spine: 1 }),
    getToc: () => [{ href: 'ch1.xhtml', label: '3' }],
    noteSection: () => -1,
    cfg: () => ({ provider: 'gemini', key: 'sahte-key', base: '', model: '', think: '', show: true, warn: false, showUsage: false }),
    loadAskThreads: async () => [],
    saveAskThread: async () => true,
    deleteAskThread: async () => true,
    clearAskThreads: async () => true,
    saveAskNote: async item => item,
    openModal() {},
    openSettings() {},
    reshot() {},
    toast() {},
    takeSelection: () => '',
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ask.js'), 'utf8'), sandbox);

  assert.strictEqual(observed[0], els.get('askMain'), 'ResizeObserver #askMain kabını izlemeli');

  await sandbox.VarakAsk.open();
  assert.strictEqual(els.get('askMain').hidden, false, 'Sohbet açıkken #askMain görünür olmalı');

  // Sohbetler paneli açılınca #askMain gizlenir, kapanınca geri gelir
  els.get('askHistBtn').onclick();
  assert.strictEqual(els.get('askMain').hidden, true, 'histOpen iken #askMain gizlenmeli');
  assert.strictEqual(els.get('askHist').hidden, false);
  els.get('askHistBack').onclick();
  assert.strictEqual(els.get('askMain').hidden, false, 'histOpen kapanınca #askMain görünür olmalı');

  // Kişiler paneli açılınca #askMain gizlenir, kapanınca geri gelir
  els.get('askCastBtn').onclick();
  assert.strictEqual(els.get('askMain').hidden, true, 'castOpen iken #askMain gizlenmeli');
  assert.strictEqual(els.get('askCast').hidden, false);
  els.get('askCastBack').onclick();
  assert.strictEqual(els.get('askMain').hidden, false, 'castOpen kapanınca #askMain görünür olmalı');

  // Soru gönderilince #askMain kaydırılır (#askThread değil)
  els.get('askIn').value = 'Bölümde ne oldu?';
  els.get('askForm').onsubmit({ preventDefault() {} });
  const hasAnswer = () => els.get('askThread').children.some(c => c.className === 'askA' && c.innerHTML.includes('Kısa bir cevap.'));
  for (let i = 0; i < 15 && !hasAnswer(); i++) {
    await new Promise(r => setImmediate(r));
  }
  assert.ok(hasAnswer(), 'Cevap #askThread içinde görünmeli');
  assert.ok(els.get('askMain').scrollTop > 0, 'Son soruya kaydırma #askMain üzerinde yapılmalı');
  assert.strictEqual(els.get('askThread').scrollTop, 0, '#askThread kendi içinde kaydırılmamalı');

  // Kişi sohbetine geçince (boş sohbet) #askMain en üste kaydırılır ve #askRecapCard gizlenir
  const charBtn = els.get('askWho').children.find(b => b.textContent === 'Robert Langdon');
  assert.ok(charBtn);
  charBtn.onclick();
  assert.strictEqual(els.get('askMain').hidden, false);
  assert.strictEqual(els.get('askMain').scrollTop, 0, 'Kişi sohbetine geçince #askMain üste kaydırılmalı');
  assert.strictEqual(els.get('askRecapCard').hidden, true);
});
