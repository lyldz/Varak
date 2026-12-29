const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../listen-core.js');
const A = require('../ask-core.js');
const S = require('../settings-core.js');
const Backup = require('../backup-core.js');

// Altı kereden çok anılan ve konuşan yedi kişi; sekizincisi metinde yok.
const NAMES = ['Ayşe', 'Mehmet', 'Zeynep', 'Kerem', 'Leyla', 'Orhan', 'Selin'];
const BOOK = NAMES.map(n => `"Gel," dedi ${n}.\n`.repeat(8)).join('');
const castJson = JSON.stringify({ list: [...NAMES, 'Hayalet'].map((name, i) => ({ name, greet: 'Merhaba.', gender: i % 2 === 0 ? 'f' : 'm' })) });

test('kişi listesi üstte Anlatıcı, altında en çok altı, cinsiyetli ve yalnız okunan metinde geçen karakterdir', () => {
  const cast = L.pickCast(L.parseCast(castJson), BOOK);
  assert.deepEqual(cast[0], { id: 'narrator', name: 'Anlatıcı', greet: '', gender: 'u' });
  assert.equal(L.NARRATOR_ID, 'narrator');
  assert.equal(L.CAST_VERSION, 4);
  assert.deepEqual(cast.slice(1).map(c => c.name), NAMES.slice(0, 6));
  assert.equal(cast[1].id, 'c:ayşe');
  assert.equal(cast[1].gender, 'f');
  assert.equal(cast[2].gender, 'm');
  assert.equal(L.pickCast(L.parseCast(castJson), 'Boş metin.').length, 1);
  const promptGemini = L.buildCastPrompt({ provider: 'gemini', bookText: BOOK });
  const geminiPrompt = promptGemini.body.contents.at(-1).parts.at(-1).text;
  assert.match(geminiPrompt, /"gender": "f"/);
  assert.match(geminiPrompt, /"voiceProfile"/);
  assert.match(geminiPrompt, /"narrator"/);
  assert.match(geminiPrompt, /spoiler/i);
  assert.doesNotMatch(geminiPrompt, /JSON dizi döndür/, 'ask-core dizi talimatı Varak Dinle isteminde geçersiz kılınmalı');
  assert.match(geminiPrompt, /\{"list":\[\.\.\.\],"narrator":\{\.\.\.\}\}/);
  assert.match(geminiPrompt, /"leadGender": ana kahramanın cinsiyeti/i);
  assert.match(geminiPrompt, /Ana kahramanın cinsiyetini buraya kopyalama/);
  const promptDeepseek = L.buildCastPrompt({ provider: 'deepseek', bookText: BOOK });
  const deepseekPrompt = promptDeepseek.body.messages.at(-1).content;
  assert.match(deepseekPrompt, /"gender": "f"/);
  assert.match(deepseekPrompt, /"voiceProfile"/);
  assert.match(deepseekPrompt, /"narrator"/);
  assert.doesNotMatch(deepseekPrompt, /JSON dizi döndür/);
  assert.match(deepseekPrompt, /\{"list":\[\.\.\.\],"narrator":\{\.\.\.\}\}/);
  assert.doesNotMatch(deepseekPrompt, /"list": \[\.\.\.\]\}/, 'DeepSeek yanıt biçimi narrator alanını da içermeli');
});

test('hız 0.5-2.0 arasına alınır, geçersiz değer 1.0 olur', () => {
  assert.equal(L.DEFAULT_SPEED, 1);
  assert.deepEqual([0.1, 0.5, '1.25', 9, NaN, '', null, undefined].map(L.clampSpeed), [0.5, 0.5, 1.25, 2, 1, 1, 1, 1]);
  const prefs = S.sanitizePrefs({ listenSpeed: 7, listenVoice: 'Yok' });
  assert.deepEqual([prefs.listenSpeed, prefs.listenVoice], [2, 'Kore']);
  assert.deepEqual([S.createDefaults().listenSpeed, S.sanitizePrefs({ listenVoice: 'Puck' }).listenVoice], [1, 'Puck']);
});

test('renk ve ses aynı kitap ve kişi için sabittir; Anlatıcı 0 rengini ve seçilen sesi alır', () => {
  assert.deepEqual(L.getCharacterStyle('kitap', 'c:ayşe'), L.getCharacterStyle('kitap', 'c:ayşe'));
  const seen = new Set();
  for (let i = 0; i < 300; i++) {
    const style = L.getCharacterStyle('kitap', 'c:' + i);
    assert.ok(style.color >= 1 && style.color <= 7);
    assert.ok(S.TTS_VOICES.includes(style.voice));
    seen.add(style.voice);
  }
  assert.equal(seen.size, 30);
  assert.deepEqual(L.getCharacterStyle('kitap', 'narrator'), { color: 0, voice: 'Kore' });
  assert.equal(L.getCharacterStyle('kitap', 'narrator', { narratorVoice: 'Puck' }).voice, 'Puck');
});

test('30 Gemini sesi Kadın (14) ve Erkek (16) olarak ayrık bölünür; kadın karaktere yalnız kadın, erkek karaktere yalnız erkek sesi atanır', () => {
  assert.equal(L.FEMALE_VOICES.length, 14);
  assert.equal(L.MALE_VOICES.length, 16);
  const combined = [...L.FEMALE_VOICES, ...L.MALE_VOICES].sort();
  assert.deepEqual(combined, [...S.TTS_VOICES].sort());
  const femaleSet = new Set(L.FEMALE_VOICES);
  const maleSet = new Set(L.MALE_VOICES);
  for (const name of ['c:krista-mars', 'c:whitney-cross', 'c:ayşe', 'c:leyla', ...Array.from({ length: 40 }, (_, i) => 'c:kadin-' + i)]) {
    const st = L.getCharacterStyle('kiraci', name, { gender: 'f' });
    assert.ok(femaleSet.has(st.voice), `${name} kadın sesi almalı, gelen: ${st.voice}`);
  }
  for (const name of ['c:blake-porter', 'c:mehmet', 'c:kerem', ...Array.from({ length: 40 }, (_, i) => 'c:erkek-' + i)]) {
    const st = L.getCharacterStyle('kiraci', name, { gender: 'm' });
    assert.ok(maleSet.has(st.voice), `${name} erkek sesi almalı, gelen: ${st.voice}`);
  }
  for (const v of S.TTS_VOICES) {
    const meta = L.voiceMeta(v);
    assert.match(meta.label, /^(?:Kadın|Erkek) · .+/);
  }
});

test('sohbet isteği rol talimatını iki sağlayıcıda da değiştirir ve soruyu metnin sonuna koyar', () => {
  const base = { bookText: 'Okunan metin.', question: 'Hava nasıl?', chapter: 'İki', history: [{ q: 'Önce', a: 'Sonra' }] };
  const gemini = L.buildChatPrompt({ ...base, provider: 'gemini', character: { id: 'c:ayşe', name: 'Ayşe' } });
  const system = gemini.body.systemInstruction.parts[0].text;
  assert.match(system, /"Ayşe" kişisisin/);
  assert.match(system, /2–4 kısa cümle/);
  assert.match(system, /İlk sözcükten/);
  assert.match(system, /dışı sorulara da/);
  assert.match(system, /telaffuz veya yazım farkları/);
  assert.match(system, /Sonrasını anlatma/);
  assert.match(system, /sorulan soruya doğrudan ve somut cevap ver/);
  assert.match(system, /slogan, genel geçer edebiyat veya boş dolgu cümleleriyle dolanma/);
  assert.match(system, /Görevin\/rolün\/fonksiyonun nedir/);
  assert.match(system, /Anlatıcı'da 3\. şahısla/);
  assert.match(system, /ses benzerliğinden dolayı hafif bozuk ya da anlamsız gelirse/);
  assert.match(system, /tek kısa cümleyle soruyu tekrar etmesini iste, asla uydurma yapma/);
  assert.match(gemini.body.contents[0].parts[0].text, /Okunan metin\./);
  assert.match(gemini.body.contents.at(-1).parts[0].text, /Ayşe[\s\S]*"İki"[\s\S]*Hava nasıl\?$/);
  const deepseek = L.buildChatPrompt({ ...base, provider: 'deepseek', character: { id: 'narrator' } });
  assert.match(deepseek.body.messages[0].content, /dışarıdan bakan Anlatıcı/);
  assert.match(deepseek.body.messages[0].content, /3\. şahısla anlat/);
  assert.match(deepseek.body.messages[0].content, /asla bir karakterin ağzından "ben"/);
  assert.match(deepseek.body.messages[0].content, /sorulan soruya doğrudan ve somut cevap ver/);
  assert.match(deepseek.body.messages[0].content, /Görevin\/rolün\/fonksiyonun nedir/);
  assert.match(deepseek.body.messages[0].content, /ses benzerliğinden dolayı hafif bozuk ya da anlamsız gelirse/);
  assert.match(deepseek.body.messages.at(-1).content, /3\. şahısla cevap ver/);
  assert.match(L.buildChatPrompt({ ...base, character: { id: 'c:x', name: 'Gölge', nick: true } })
    .body.systemInstruction.parts[0].text, /asla söyleme/);
});

test('hazır soru sayısı: Anlatıcı 5 ya da kısa metinde 3 (yalnız 3. şahıs + aktif sahne), karakter her zaman 3 (5 aday + JSON sistem talimatı + MINIMAL thinking)', () => {
  const long = 'Eski bölüm başlangıcı. '.repeat(3000) + 'SON SAHNE: Whitney Cross pembe ojeli parmaklarını masaya vurdu.';
  const narrReq = L.buildQuestionsPrompt({ bookText: long, chapter: 'KIRK BİR', pct: 0.67 });
  assert.equal(narrReq.count, 5);
  const narrText = narrReq.body.contents.at(-1).parts.at(-1).text;
  assert.match(narrText, /KIRK BİR/);
  assert.match(narrText, /%67/);
  assert.match(narrText, /SON sahneye/);
  assert.match(narrText, /3\. şahısla sorulmalı/);
  assert.match(narrText, /2\. tekil şahısla hitap eden soru ASLA yazma/);
  assert.match(narrReq.body.systemInstruction.parts[0].text, /JSON nesnesi/);
  assert.equal(narrReq.body.generationConfig.thinkingConfig?.thinkingLevel, 'MINIMAL');
  assert.match(narrReq.body.contents[0].parts[0].text, /Whitney Cross pembe ojeli/, 'aktif son sahne soru bağlamında yer almalı');
  assert.equal(L.buildQuestionsPrompt({ bookText: 'kısa' }).count, 3);
  const req = L.buildQuestionsPrompt({ bookText: long, character: { id: 'c:ayşe', name: 'Ayşe' }, count: 5 });
  assert.equal(req.count, 3);
  assert.match(req.body.contents.at(-1).parts.at(-1).text, /tam 5 keskin/);
  assert.match(req.body.contents.at(-1).parts.at(-1).text, /"Ayşe" kişisine 2\. tekil şahısla/);
  assert.match(req.body.systemInstruction.parts[0].text, /JSON nesnesi/);
  assert.equal(req.body.generationConfig.responseMimeType, 'application/json');
  const ds = L.buildQuestionsPrompt({ provider: 'deepseek', bookText: long });
  assert.equal(ds.body.response_format.type, 'json_object');
  assert.match(ds.body.messages[0].content, /JSON nesnesi/);
});

test('soru ayrıştırıcı esnek JSON/satır/tırnak/kesilme ve 140 karakter desteğini korur; Anlatıcı modunda 2. tekil şahıs soruları eler', () => {
  const json = q => JSON.stringify({ questions: q });
  assert.deepEqual(L.parseQuestions('```json\n' + json(['Bir neden?', 'İki neden?', 'Üç neden?', 'Dört neden?']) + '\n```', 3),
    ['Bir neden?', 'İki neden?', 'Üç neden?']);
  // Boş veya hiç geçerli soru içermeyen yanıtlar hâlâ hata fırlatır
  for (const bad of ['metin', '[]', json(['Soru değil', 5, 'x'.repeat(150) + '?'])]) {
    assert.throws(() => L.parseQuestions(bad, 3), /hazırlanamadı/);
  }
  // Karakter modunda 111–140 karakterli uzun özel adlı soru, tırnaklı bitiş, düz dizi, farklı anahtar, kesilme (…), 2/3 soru ve bozuk JSON satır fallback
  const longCharQ = 'Kamerlengo Carlo Ventresca ile yüzleştiğinde babanın bilimsel mirasını ve antimadde sırrını neden hemen açıklamadın?';
  assert.ok(longCharQ.length > 110 && longCharQ.length <= 140);
  assert.deepEqual(L.parseQuestions(json([longCharQ, '“Babanı neden korumadın?”', "Langdon'a güvendin mi?’"]), 3), [
    longCharQ,
    'Babanı neden korumadın?',
    "Langdon'a güvendin mi?",
  ]);
  assert.deepEqual(L.parseQuestions(JSON.stringify(['Babanı nasıl kaybettin?', 'Antimadde ne kadar dayanır?']), 3), [
    'Babanı nasıl kaybettin?',
    'Antimadde ne kadar dayanır?',
  ]);
  assert.deepEqual(L.parseQuestions(JSON.stringify({ sorular: ['Vatikan arşivinde ne gördün?', 'Kohler neden aradı?'] }), 3), [
    'Vatikan arşivinde ne gördün?',
    'Kohler neden aradı?',
  ]);
  assert.deepEqual(L.parseQuestions(json(['Birinci soru?', 'İkinci soru?']) + '…', 3), ['Birinci soru?', 'İkinci soru?']);
  assert.deepEqual(L.parseQuestions('{\n"questions": [\n"İlk soru neydi?",\n"İkinci soru yarım kaldı', 3), ['İlk soru neydi?']);
  // Bozuk JSON satır fallback Anlatıcı modunda da 2. tekil şahıs soruları elemeye devam eder
  assert.deepEqual(L.parseQuestions('1. "Ofisten kovulduğunda sana yardım edemez miydi, Blake?"\n2. "Whitney neden pembe ojeli parmaklarını masaya vurdu?"', 3, { narrator: true }), [
    'Whitney neden pembe ojeli parmaklarını masaya vurdu?',
  ]);

  // Gerçek v4 hatalı soruları Anlatıcı modunda kesinlikle elenmeli, 3. şahıs sorular kalmalı!
  const mixed = json([
    'Ofisten kovulduğunda Stacie sana gerçekten yardım edemez miydi, Blake?',
    'Çıkarken arkandan fısır fısır konuşan meslektaşlarınla hiç yüzleştin mi?',
    'Whitney Cross neden pembe ojeli parmaklarını masaya vurdu?',
    'Blake ofisten kovulduğunda Stacie neden yardım edemedi?',
    'O kadın neden mutfakta bütün gece tek başına bekledi?',
  ]);
  const filtered = L.parseQuestions(mixed, 3, { narrator: true });
  assert.deepEqual(filtered, [
    'Whitney Cross neden pembe ojeli parmaklarını masaya vurdu?',
    'Blake ofisten kovulduğunda Stacie neden yardım edemedi?',
    'O kadın neden mutfakta bütün gece tek başına bekledi?',
  ]);
  assert.equal(L.isSecondPersonQuestion('Ofisten kovulduğunda Stacie sana gerçekten yardım edemez miydi, Blake?'), true);
  assert.equal(L.isSecondPersonQuestion('Çıkarken arkandan fısır fısır konuşan meslektaşlarınla hiç yüzleştin mi?'), true);
  assert.equal(L.isSecondPersonQuestion('Bütün bu ipuçları Krista hakkında ne gösteriyor?'), false);
});

test('pickCast Türkçe kitaplarda ayrı paragraftaki diyalog/ad+soyad yüzünden elenen ana karakterleri kurtarır, hayalet adı reddeder', () => {
  const book = [
    'Blake Porter eve döndü.',
    '"İçeri gel."',
    'Krista mutfakta bekliyordu. Krista ona baktı. Krista sessiz kaldı. Krista gülümsedi.',
    'Whitney masaya oturdu. Whitney anahtarı gösterdi. Whitney kaşlarını çattı. Whitney çıktı.',
    'Stacie kapıdan seslendi. Stacie gülümsedi. Stacie geri döndü. Stacie bekledi.',
  ].join('\n');
  const raw = [
    { name: 'Blake Porter', lead: true, gender: 'm', greet: 'Ben Blake.' },
    { name: 'Krista Mars', lead: false, gender: 'f', greet: 'Ben Krista.' },
    { name: 'Whitney Cross', lead: false, gender: 'f', greet: 'Ben Whitney.' },
    { name: 'Stacie', lead: false, gender: 'f', greet: 'Ben Stacie.' },
    { name: 'Hayalet Kişi', lead: false, gender: 'm', greet: 'Yok.' },
  ];
  const cast = L.pickCast(raw, book);
  assert.deepEqual(cast.map(c => c.name), ['Anlatıcı', 'Blake Porter', 'Krista Mars', 'Whitney Cross', 'Stacie']);
  assert.equal(cast.some(c => c.name === 'Hayalet Kişi'), false, 'metinde geçmeyen hayalet kişi girmemeli');

  const merged = L.mergeCast(
    [{ id: 'narrator', name: 'Anlatıcı', gender: 'u' }, { id: 'c:blake-porter', name: 'Blake Porter', gender: 'm' }],
    [{ id: 'narrator', name: 'Anlatıcı', gender: 'u' }, { id: 'c:krista-mars', name: 'Krista Mars', gender: 'f' }],
  );
  assert.deepEqual(merged.map(c => c.id), ['narrator', 'c:krista-mars', 'c:blake-porter']);
});

test('durum makinesi yalnız tanımlı geçişleri yapar', () => {
  let state = 'idle';
  for (const [event, expected] of [['listen', 'listening'], ['ask', 'thinking'], ['listen', 'thinking'], ['speak', 'speaking'],
    ['listen', 'listening'], ['fail', 'error'], ['done', 'error'], ['ask', 'thinking'], ['cancel', 'idle'], ['bilinmeyen', 'idle']]) {
    state = L.nextState(state, event);
    assert.equal(state, expected, event);
  }
  assert.equal(L.nextState('uydurma', 'done'), 'idle');
});

test('hata sınıfları', () => {
  const cases = [
    [{ code: 'mic-denied' }, 'mic-denied'], [{ code: 'not-allowed' }, 'mic-denied'], [{ code: 'audio-capture' }, 'mic-busy'],
    [{ code: 'language-not-supported' }, 'mic-unsupported'], [{ code: 'no-speech' }, 'no-speech'],
    [{ kind: 'offline' }, 'offline'], [{ kind: 'key' }, 'auth'], [{ kind: 'code' }, 'auth'], [{ kind: 'model' }, 'no-config'],
    [{ kind: 'day' }, 'quota'], [{ kind: 'billing' }, 'quota'], [{ kind: 'busy' }, 'network'], [{}, 'network'],
    [{ source: 'tts', code: 'rate_limit' }, 'tts-quota'], [{ source: 'tts', code: 'quota' }, 'tts-quota'],
    [{ source: 'tts', code: 'network' }, 'tts-network'], [{ source: 'tts', code: 'audio' }, 'tts-network'],
    [{ source: 'tts', code: 'keys' }, 'no-config'], [{ source: 'tts', code: 'authentication' }, 'auth'],
    [{ code: 'no-text' }, 'no-text'], [new DOMException('x', 'AbortError'), ''],
  ];
  for (const [error, expected] of cases) assert.equal(L.classifyError(error), expected, JSON.stringify(error));
});

test('sohbet kaydı temizlenir, ileride kalan turlar geri dönen okura gösterilmez ve aranmaz', () => {
  assert.equal(L.sanitizeThread({ bookId: 'b' }), null);
  const record = L.sanitizeThread({
    bookId: 'b', characterId: 'c:ayşe', characterName: 'Ayşe', secret: 'x', updatedAt: 2,
    turns: [{ q: 'İstanbul nasıl?', a: 'Güzel.', n: 100 }, { q: 'Katil kim?', a: 'Uzak sır.', n: 90000 }, { q: 'yarım' }],
  });
  assert.equal(record.id, 'b|c:ayşe');
  assert.equal(record.turns.length, 2);
  assert.equal('secret' in record, false);
  const other = { bookId: 'b', characterId: 'narrator', updatedAt: 5, turns: [{ q: 'Selam?', a: 'Selam.', n: 1 }] };
  assert.deepEqual(L.searchThreads([record, other, null], '', { bookId: 'b' }).map(r => r.characterId), ['narrator', 'c:ayşe']);
  assert.equal(L.searchThreads([record], 'istanbul', { readLen: 200 }).length, 1);
  assert.equal(L.searchThreads([record], 'sır', { readLen: 200 }).length, 0);
  assert.equal(L.searchThreads([record], '', { readLen: 200 })[0].turns.length, 1);
  assert.equal(L.searchThreads([record], '', { bookId: 'başka' }).length, 0);
});

test('dinle sohbetleri yedeğe girmez', () => {
  const read = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'app.js'), 'utf8');
  const backup = read.slice(read.indexOf("$('#btnBackup').onclick"), read.indexOf('/* ---------- Son yedek,'));
  assert.doesNotMatch(backup, /listenThreads/);
  assert.equal(Backup.validate({ v: 1, prefs: { listenSpeed: 1.5, listenVoice: 'Puck' } }), '');
});

test('karşılama metni, rol bazlı ara tepki ve konuşmayla senkron kelime zamanlaması', () => {
  assert.match(L.greetingText({ id: 'narrator' }), /Merhaba/);
  assert.equal(L.greetingText({ id: 'c:ayşe', name: 'Ayşe', greet: 'Bahçeye hoş geldin.' }), 'Bahçeye hoş geldin.');
  assert.match(L.greetingText({ id: 'c:ayşe', name: 'Ayşe' }), /Ayşe ile konuşuyorsun/);

  const nf0 = L.pickFiller({ id: 'narrator' }, 0);
  const nf1 = L.pickFiller({ id: 'narrator' }, 1);
  assert.notEqual(nf0, nf1);
  assert.equal(L.NARRATOR_FILLERS.length, 10);
  assert.equal(L.CHARACTER_FILLERS.length, 10);
  assert.ok(L.CASUAL_FILLERS.length >= 4);
  const cf0 = L.pickFiller({ id: 'c:ayşe', name: 'Ayşe' }, 0);
  assert.notEqual(cf0, nf0);

  // Regresyon: arka arkaya 10 farklı soruda aynı tepki üst üste gelmez ve en az 5 farklı tepki seçilir
  for (const who of [{ id: 'narrator' }, { id: 'c:ayşe', name: 'Ayşe' }]) {
    const recent = [];
    const chosen = [];
    for (let i = 0; i < 10; i++) {
      const f = L.pickFiller(who, { question: `Bölüm ${i + 1} olayında ne oldu?`, recent, seed: i });
      if (i > 0) assert.notEqual(f, chosen[i - 1], 'aynı ara tepki arka arkaya gelmemeli');
      assert.equal(recent.slice(-5).includes(f), false, 'son 5 tepkide olan bir tepki tekrar seçilmemeli');
      chosen.push(f);
      recent.push(f);
    }
    assert.ok(new Set(chosen).size >= 6, `10 soruda en az 6 farklı tepki seçilmeli, gelen: ${new Set(chosen).size}`);
  }

  // Sohbet / kısa alakasız girdiler kitap-tarama tepkisi seçmez
  for (const casual of ['Selam', 'Merhaba!', 'Tamam, teşekkürler.', 'Nasılsın?', 'Harika!']) {
    assert.equal(L.isCasualQuestion(casual), true, `${casual} sohbet girdisi sayılmalı`);
    const picked = L.pickFiller({ id: 'narrator' }, { question: casual, recent: [], seed: 0 });
    assert.ok(L.CASUAL_FILLERS.includes(picked), `${casual} için sohbet havuzu kullanılmalı, gelen: ${picked}`);
    assert.doesNotMatch(picked, /sayfa|göz at|yere bak/i);
  }
  assert.equal(L.isCasualQuestion('Blake neden mutfağa indi?'), false);

  // Önbellekte hazır olan ve son 5'te olmayan tepki öncelikli seçilir
  const cachedHit = L.pickFiller({ id: 'narrator' }, {
    question: 'Blake kimdir?',
    recent: [L.NARRATOR_FILLERS[0]],
    cached: [L.NARRATOR_FILLERS[0], L.NARRATOR_FILLERS[4]],
    seed: 0,
  });
  assert.equal(cachedHit, L.NARRATOR_FILLERS[4], 'son 5 dışında ve önbellekte hazır olan tepki öncelikli seçilmeli');

  const tokens = L.tokenizeSpeechWords('İlk cümle bitti. İkinci, uzun kelime!');
  const words = tokens.filter(t => t.isWord);
  assert.equal(words.length, 6);
  // Noktalı kelime ("bitti.") noktasız eşit uzunluklu kelimeden daha fazla ağırlık taşır.
  assert.ok(words[2].weight > words[1].weight);
  assert.equal(L.spokenWordCount(tokens, 0, 2000), 1);
  const mid = L.spokenWordCount(tokens, 1000, 2000);
  assert.ok(mid >= 2 && mid < words.length, `orta noktada ilerleme: ${mid}`);
  assert.equal(L.spokenWordCount(tokens, 2000, 2000), words.length);
  assert.equal(L.spokenWordCount([], 500, 1000), 0);
});

test('ileri atlama onay metinleri sade Türkçe, kısa düğme etiketli ve emojisizdir', () => {
  const num = L.formatJumpNotice({ chapter: '86', pct: 0.72, savedChapter: 'Künye' });
  assert.equal(num.text, 'Şu an 86. bölümdesin (%72). Kayıtlı okuma yerin (Künye) daha geride.');
  assert.equal(num.confirmLabel, 'Buradan devam et · %72');
  assert.equal(num.stayLabel, 'Kayıtlı yerde kal');
  assert.equal(num.toast, '86. bölümden devam ediliyor.');
  assert.doesNotMatch(num.text + num.confirmLabel + num.stayLabel, /\p{Extended_Pictographic}/u);

  const bolum = L.formatJumpNotice({ chapter: '86. Bölüm', pct: 0.64 });
  assert.equal(bolum.text, 'Şu an 86. Bölüm konumundasın (%64). Kayıtlı okuma yerin daha geride.');
  assert.equal(bolum.confirmLabel, 'Buradan devam et · %64');

  const named = L.formatJumpNotice({ chapter: 'KIRK BİR', pct: 0.67 });
  assert.equal(named.text, 'Şu an "KIRK BİR" bölümündesin (%67). Kayıtlı okuma yerin daha geride.');

  const pctOnly = L.formatJumpNotice({ pct: 0.51 });
  assert.equal(pctOnly.text, 'Şu an kitabın %51 konumundasın. Kayıtlı okuma yerin daha geride.');
  assert.equal(pctOnly.confirmLabel, 'Buradan devam et · %51');

  const plain = L.formatJumpNotice({});
  assert.equal(plain.text, 'Şu an kayıtlı okuma yerinin ilerisindesin.');
  assert.equal(plain.confirmLabel, 'Buradan devam et');
});

test('v107.02: greetingText 200+ karakterlik karşılama metnini kelime ortasından kesmez, 280+ metni tam cümle/kelime sınırında keser', () => {
  const langdonGreet = 'Merhaba, ben Robert Langdon. Harvard Üniversitesinde dinî simgebilim profesörüyüm; bir sabah gelen telefonla kendimi bir anda Vatikan ve tarihin en gizli sırlarının içinde buldum.';
  assert.ok(langdonGreet.length < 280);
  const longLangdon = 'Merhaba, ben Robert Langdon. Harvard Üniversitesinde dinî simgebilim profesörüyüm; sıradan bir ders gününün ardından gelen acil bir çağrıyla kendimi Vatikan arşivlerinin ve tarihin en gizli sırlarının içinde buldum.';
  assert.ok(longLangdon.length > 200 && longLangdon.length <= 280, `uzunluk=${longLangdon.length}`);
  assert.equal(L.greetingText({ id: 'c:robert-langdon', name: 'Robert Langdon', greet: longLangdon }), longLangdon);
  assert.ok(L.greetingText({ id: 'c:robert-langdon', name: 'Robert Langdon', greet: longLangdon }).endsWith('buldum.'));

  // 280 üstü çok cümleli metin: son tam cümlede biter, kelime ortası kopma olmaz
  const over280 = longLangdon + ' Şimdi antimadde tehdidini çözmek ve karanlık tarikatın izini sürmek için zamana karşı yarışıyoruz, sormak istediğin ne varsa konuşalım.';
  assert.ok(over280.length > 280);
  const trimmedSent = L.greetingText({ id: 'c:robert-langdon', name: 'Robert Langdon', greet: over280 });
  assert.equal(trimmedSent, longLangdon);

  // ask-core 300 karakterde noktasız kestiğinde (tek uzun cümle) kelime ortasından kesmez, son tam kelime + … verir
  const noPunct300 = ('Vatikan sokaklarında gizemli ipuçlarının peşinden koşarken her ayrıntıyı dikkatle inceliyorum ').repeat(4).slice(0, 300);
  const trimmedWord = L.trimSentence(noPunct300, 280);
  assert.ok(trimmedWord.length <= 281);
  assert.ok(trimmedWord.endsWith('…'));
  assert.doesNotMatch(trimmedWord, /inceliy…$/);

  // buildCastPrompt 160 karakter ipucunu ekler
  const prompt = L.buildCastPrompt({ provider: 'gemini', bookText: BOOK });
  assert.match(prompt.body.contents.at(-1).parts.at(-1).text, /160 karakter/);
});

test('v107.02: pickCast aliases korur, buildChatPrompt aktif kişileri ekler, buildSttHints ve pickBestTranscript doğru çalışır', () => {
  const book = [
    'Robert Langdon odadan çıktı. Langdon şaşırdı. Langdon not aldı. Langdon bekledi.',
    'Vittoria Vetra laboratuvarda bekliyordu. Vetra konuştu. Vetra silindiri aldı. Vetra döndü.',
    'Maximilian Kohler tekerlekli sandalyesinde oturuyordu. Kohler emretti. Kohler sustu. Kohler baktı.',
    'Carlo Ventresca dua ediyordu. Ventresca cevap verdi. Ventresca yürüdü. Ventresca konuştu.',
  ].join('\n');
  const raw = [
    { name: 'Robert Langdon', aliases: ['Langdon', 'Profesör'], lead: true, gender: 'm', greet: 'Merhaba.' },
    { name: 'Vittoria Vetra', aliases: ['Vetra', 'Vittoria'], gender: 'f', greet: 'Merhaba.' },
    { name: 'Maximilian Kohler', aliases: ['Kohler'], gender: 'm', greet: 'Merhaba.' },
    { name: 'Carlo Ventresca', aliases: ['Kamerlengo', 'Ventresca'], gender: 'm', greet: 'Merhaba.' },
  ];
  const cast = L.pickCast(raw, book);
  const vittoria = cast.find(c => c.name === 'Vittoria Vetra');
  assert.deepEqual(vittoria.aliases, ['Vetra', 'Vittoria']);

  const chatReq = L.buildChatPrompt({
    provider: 'gemini',
    bookText: book,
    character: cast[1],
    question: 'Vetra ile aran nasıl?',
    chapter: '86',
    cast,
    history: [],
  });
  const userText = chatReq.body.contents.at(-1).parts.at(-1).text;
  assert.match(userText, /Okunan kısımdaki başlıca kişiler:[\s\S]*Vittoria Vetra \(Vetra, Vittoria\)/);

  const hints = L.buildSttHints({ title: 'Melekler ve Şeytanlar', chapter: 'Vatikan Arşivi', cast });
  assert.equal(hints.some(h => h.toLocaleLowerCase('tr') === 'anlatıcı'), false, 'Anlatıcı hariç olmalı');
  for (const expected of ['Vittoria Vetra', 'Vetra', 'Vittoria', 'Robert Langdon', 'Langdon', 'Kohler', 'Ventresca', 'Melekler ve Şeytanlar']) {
    assert.ok(hints.includes(expected), `ipucu eksik: ${expected}`);
  }
  assert.ok(hints.length <= 40);

  // N-best: "metre ile aran nasıl" yerine "Vetra ile aran nasıl" seçilir
  assert.equal(
    L.pickBestTranscript(['metre ile aran nasıl', 'Vetra ile aran nasıl'], [0.82, 0.76], hints),
    'Vetra ile aran nasıl',
  );
  // Gerçek Türkçe cümleyi bozmaz: adaylarda ipucu yoksa top-1 korunur
  assert.equal(
    L.pickBestTranscript(['kaç metre yükseklikte', 'kaç metre yükseklikteydi'], [0.9, 0.8], hints),
    'kaç metre yükseklikte',
  );
  // Alakasız düşük benzerlikli aday top-1'i bozmaz
  assert.equal(
    L.pickBestTranscript(['kaç metre yükseklikte', 'Vetra yarın gelecek'], [0.9, 0.7], hints),
    'kaç metre yükseklikte',
  );

  const sttPrompt = L.buildSttPrompt({ title: 'Melekler ve Şeytanlar', character: cast[1], hints });
  assert.match(sttPrompt, /Melekler ve Şeytanlar/);
  assert.match(sttPrompt, /Vetra/);
  assert.match(sttPrompt, /harfiyen yaz/);
  assert.equal(L.cleanSttTranscript('“Vetra ile aran nasıl?”'), 'Vetra ile aran nasıl?');
  assert.equal(L.cleanSttTranscript('(sessizlik)'), '');
  assert.equal(L.cleanSttTranscript('   '), '');
});

test('v107.03: createSessionThreadId her oturumda benzersiz kimlik üretir ve sanitizeThread ile korunur', () => {
  const id1 = L.createSessionThreadId('kitap-1', 'narrator', 1700000000000);
  const id2 = L.createSessionThreadId('kitap-1', 'narrator', 1700000000000);
  assert.notEqual(id1, id2, 'aynı milisaniyede bile iki oturum kimliği benzersiz olmalı');
  assert.match(id1, /^kitap-1\|narrator\|1700000000000-/);
  assert.ok(id1.length <= 240);
  const clean = L.sanitizeThread({
    id: id1,
    bookId: 'kitap-1',
    characterId: 'narrator',
    turns: [{ q: 'Kim geldi?', a: 'Langdon geldi.', n: 500, at: 100 }],
    createdAt: 100,
    updatedAt: 200,
  });
  assert.equal(clean.id, id1);
  assert.equal(clean.turns.length, 1);

  // Eski sabit bookId|who kayıtları da yeni oturumlarla birlikte searchThreads içinde listelenir
  const legacy = {
    id: 'kitap-1|narrator',
    bookId: 'kitap-1',
    characterId: 'narrator',
    turns: [{ q: 'Eski soru', a: 'Eski cevap', n: 200, at: 50 }],
    createdAt: 50,
    updatedAt: 90,
  };
  const list = L.searchThreads([legacy, clean], '', { bookId: 'kitap-1', readLen: 600 });
  assert.deepEqual(list.map(t => t.id), [id1, 'kitap-1|narrator']);
});

test('Aşama 1: ses kilidi store şeması, geçersiz ses düşürme ve gizli profil sınırlama', () => {
  assert.equal(L.VOICE_STORE_VERSION, 1);
  const store = L.sanitizeVoiceStore({
    v: 1,
    voices: {
      narrator: { voice: 'Puck', src: 'manual', updatedAt: 123 },
      'c:ayşe': { voice: 'OlmayanSes', src: 'manual', updatedAt: 5 },
      'c:mehmet': {
        voice: 'Leda', src: 'bilinmeyen', updatedAt: -1, gender: 'KADIN',
        profile: { gender: 'f', age: 'genc', '1bad': 'x', badValue: ['x'], long: 'a'.repeat(100) },
      },
      '__proto__': { voice: 'Puck', src: 'manual' },
    },
  }, S.TTS_VOICES);
  assert.deepEqual(Object.keys(store.voices).sort(), ['c:mehmet', 'narrator']);
  assert.deepEqual(store.voices.narrator, { voice: 'Puck', src: 'manual', updatedAt: 123 });
  assert.deepEqual(store.voices['c:mehmet'], {
    voice: 'Leda', src: 'auto', updatedAt: 0, gender: 'f',
    profile: { gender: 'f', age: 'genc' },
  });
  assert.equal(L.resolveVoiceEntry(store, 'narrator', S.TTS_VOICES).voice, 'Puck');
  assert.equal(L.resolveVoiceEntry(store, 'c:yok', S.TTS_VOICES), null);
  assert.deepEqual(L.sanitizeVoiceStore({ v: 2, voices: { narrator: { voice: 'Puck', src: 'manual' } } }, S.TTS_VOICES), { v: 1, voices: {} });
  assert.deepEqual(L.sanitizeVoiceStore('bozuk', S.TTS_VOICES), { v: 1, voices: {} });
  // Farklı cinsiyet/bilinmeyen cinsiyet ve profil alanları yalnız güvenli girdiyi korur
  assert.equal(L.sanitizeVoiceStore({ v: 1, voices: { narrator: { voice: 'Kore', src: 'legacy', profile: { tone: 'sakin' } } } }, S.TTS_VOICES).voices.narrator.profile.tone, 'sakin');
});

test('Aşama 1: mergeVoiceStores önceliği manual > auto > legacy; yeni manual kazanır, eşitlikte yerel kalır', () => {
  const local = {
    v: 1,
    voices: {
      'c:a': { voice: 'Leda', src: 'manual', updatedAt: 100, gender: 'f' },
      'c:b': { voice: 'Puck', src: 'manual', updatedAt: 500 },
      'c:c': { voice: 'Kore', src: 'auto', updatedAt: 999 },
      'c:d': { voice: 'Orus', src: 'legacy', updatedAt: 1 },
      'c:e': { voice: 'Charon', src: 'legacy', updatedAt: 1 },
    },
  };
  const incoming = {
    v: 1,
    voices: {
      'c:a': { voice: 'Fenrir', src: 'manual', updatedAt: 300 },
      'c:b': { voice: 'Fenrir', src: 'manual', updatedAt: 500 },
      'c:c': { voice: 'Fenrir', src: 'manual', updatedAt: 1 },
      'c:d': { voice: 'Fenrir', src: 'auto', updatedAt: 2 },
      'c:e': { voice: 'Fenrir', src: 'legacy', updatedAt: 2 },
      'c:f': { voice: 'Aoede', src: 'legacy', updatedAt: 10 },
      'c:g': { voice: 'OlmayanSes', src: 'manual', updatedAt: 999 },
    },
  };
  const merged = L.mergeVoiceStores(local, incoming, S.TTS_VOICES);
  assert.equal(merged.voices['c:a'].voice, 'Fenrir', 'daha yeni manual kazanmalı');
  assert.equal(merged.voices['c:a'].gender, 'f');
  assert.equal(merged.voices['c:b'].voice, 'Puck', 'eşit updatedAt manual kayıtta yerel korunmalı');
  assert.equal(merged.voices['c:c'].voice, 'Fenrir', 'manual, auto kaydı ezmeli');
  assert.equal(merged.voices['c:d'].voice, 'Fenrir', 'auto, legacy kaydı ezmeli');
  assert.equal(merged.voices['c:e'].voice, 'Charon', 'aynı öncelikli legacy kayıtta yerel korunmalı');
  assert.equal(merged.voices['c:f'].voice, 'Aoede');
  assert.equal(merged.voices['c:g'], undefined, 'geçersiz ses adı düşmeli');
  assert.deepEqual(L.mergeVoiceStores(merged, incoming, S.TTS_VOICES), merged, 'birleştirme idempotent olmalı');
  // Daha eski/aynı manual yerel kaydı ezmez; ters yönde yerel (bu kez yeni yedek) kazanır
  const reverse = L.mergeVoiceStores(incoming, local, S.TTS_VOICES);
  assert.equal(reverse.voices['c:a'].voice, 'Fenrir', 'yereldeki yeni manual (300) korunmalı');
  assert.equal(reverse.voices['c:b'].voice, 'Fenrir', 'eşitlikte bu çağrının yereli korunur');
});

test('Aşama 2: VOICE_CATALOG 30/30 sesi kapsar; cinsiyet havuzları ve profil enumları tutarlıdır', () => {
  const names = Object.keys(L.VOICE_CATALOG);
  assert.equal(names.length, 30);
  assert.deepEqual([...names].sort(), [...S.TTS_VOICES].sort());
  assert.equal(names.filter(n => L.VOICE_CATALOG[n].gender === 'f').length, 14);
  assert.equal(names.filter(n => L.VOICE_CATALOG[n].gender === 'm').length, 16);
  for (const name of S.TTS_VOICES) {
    const info = L.VOICE_CATALOG[name];
    assert.equal(info.gender, L.FEMALE_VOICES.includes(name) ? 'f' : 'm', name);
    assert.ok(L.PROFILE_VALUES.age.includes(info.age), `${name} age`);
    assert.ok(L.PROFILE_VALUES.pitch.includes(info.pitch), `${name} pitch`);
    assert.ok(L.PROFILE_VALUES.tone.includes(info.tone), `${name} tone`);
    assert.ok(L.PROFILE_VALUES.style.includes(info.style), `${name} style`);
    assert.ok(L.voiceMeta(name).label.endsWith(L.voiceMeta(name).tone), `${name} etiket tonu korunmalı`);
  }
});

test('Aşama 2: parseCastMeta dizi ve {list,narrator} biçimini okur; bozuk enumları temizler; parseCast profili taşır', () => {
  const arr = JSON.stringify([{ name: 'Ayşe', gender: 'f', lead: true, voiceProfile: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'sicak', style: 'dogal', extra: 'x' } }]);
  let meta = L.parseCastMeta(arr);
  assert.deepEqual(meta.profiles.ayşe, { gender: 'f', age: 'genc', pitch: 'ince', tone: 'sicak', style: 'dogal' });
  assert.equal(meta.narrator, null);
  assert.equal(meta.leadKey, 'ayşe');

  const obj = JSON.stringify({
    list: [
      { name: 'Ayşe', gender: 'f', lead: true, voiceProfile: { gender: 'f', age: 'genc' } },
      { name: 'Mehmet', gender: 'm', voiceProfile: { gender: 'm', age: 'çok', tone: 'enerjik' } },
    ],
    narrator: { pov: 'first', gender: 'f', leadGender: 'm', voiceProfile: { gender: 'm', age: 'orta', pitch: 'kalin', tone: 'sakin', style: 'hikayeci', bad: 1 } },
  });
  meta = L.parseCastMeta(obj);
  assert.deepEqual(meta.profiles.ayşe, { gender: 'f', age: 'genc' });
  assert.deepEqual(meta.profiles.mehmet, { gender: 'm', tone: 'enerjik' });
  assert.deepEqual(meta.narrator, { pov: 'first', gender: 'f', leadGender: 'm', voiceProfile: { gender: 'm', age: 'orta', pitch: 'kalin', tone: 'sakin', style: 'hikayeci' } });
  assert.equal(meta.leadKey, 'ayşe');

  const bad = JSON.stringify({
    list: [{ name: 'Ayşe', voiceProfile: { gender: 'x', age: 'uzun', pitch: 'cok', tone: 'yok', style: 'serbest' } }],
    narrator: { pov: 'second', gender: 'x', leadGender: 'y', voiceProfile: { tone: 'bad' } },
  });
  const badMeta = L.parseCastMeta(bad);
  assert.deepEqual(badMeta.profiles, {});
  assert.equal(badMeta.narrator, null);
  assert.equal(L.parseCastMeta('bozuk json').narrator, null);

  const parsed = L.parseCast(obj);
  assert.deepEqual(parsed[0].voiceProfile, { gender: 'f', age: 'genc' });
  assert.equal(parsed[0].voiceProfile.extra, undefined);
  const picked = L.pickCast(parsed, 'Ayşe bahçede yürüdü. '.repeat(20));
  assert.deepEqual(picked.find(c => c.id === 'c:ayşe').voiceProfile, { gender: 'f', age: 'genc' });
  // mergeCast: yeni yanıtta cinsiyet u/profil yoksa önceki bilgi korunur
  const merged = L.mergeCast(
    [{ id: 'narrator', name: 'Anlatıcı', gender: 'u' }, { id: 'c:ayşe', name: 'Ayşe', gender: 'f', voiceProfile: { gender: 'f', age: 'genc', tone: 'sicak' } }],
    [{ id: 'narrator', name: 'Anlatıcı', gender: 'u' }, { id: 'c:ayşe', name: 'Ayşe', gender: 'u' }],
  );
  const ayse = merged.find(c => c.id === 'c:ayşe');
  assert.equal(ayse.gender, 'f');
  assert.deepEqual(ayse.voiceProfile, { gender: 'f', age: 'genc', tone: 'sicak' });
});

test('Aşama 2: matchVoice deterministik, cinsiyet havuzuna sadık, kullanılmış sesleri cezalandırır ve en az kullanılanı seçer', () => {
  const profile = { gender: 'f', age: 'genc', pitch: 'ince', tone: 'sicak', style: 'dogal' };
  const a = L.matchVoice(profile, { bookId: 'b', id: 'c:a' });
  assert.equal(L.matchVoice(profile, { bookId: 'b', id: 'c:a' }), a);
  assert.ok(L.FEMALE_VOICES.includes(a));
  assert.ok(L.MALE_VOICES.includes(L.matchVoice({ ...profile, gender: 'm' }, { bookId: 'b', id: 'c:m', gender: 'm' })));
  assert.ok(S.TTS_VOICES.includes(L.matchVoice({}, { bookId: 'b', id: 'c:u' })));

  const used = [];
  const picked = [];
  for (let i = 0; i < 14; i++) {
    const voice = L.matchVoice(profile, { used, bookId: 'b', id: 'c:' + i, gender: 'f' });
    picked.push(voice);
    used.push(voice);
  }
  assert.equal(new Set(picked).size, 14, '14 kadın sesi tükenene kadar benzersiz seçilmeli');
  const extra = L.matchVoice(profile, { used, bookId: 'b', id: 'c:extra', gender: 'f' });
  assert.ok(L.FEMALE_VOICES.includes(extra));

  const counts = new Map();
  for (const voice of L.FEMALE_VOICES) counts.set(voice, 1);
  counts.set(a, 2);
  const least = L.matchVoice(profile, { used: counts, bookId: 'b', id: 'x', gender: 'f' });
  assert.notEqual(least, a, 'iki kez kullanılan ses yerine az kullanılan seçilmeli');
  assert.ok(L.FEMALE_VOICES.includes(least));

  const energetic = { gender: 'm', age: 'genc', pitch: 'orta', tone: 'enerjik', style: 'dogal' };
  const normal = L.matchVoice(energetic, { bookId: 'b', id: 'n', gender: 'm' });
  const calm = L.matchVoice(energetic, { bookId: 'b', id: 'n', gender: 'm', preferCalm: true });
  assert.ok(L.MALE_VOICES.includes(calm));
  assert.ok(['sakin', 'bilgilendirici', 'net'].includes(L.VOICE_CATALOG[calm].tone) || L.VOICE_CATALOG[calm].style === 'hikayeci');
  assert.notEqual(normal, calm);
});

test('Aşama 2: resolveCastVoices manual/auto korur, legacy yalnız profille bir kez auto olur, profilsiz legacy bozulmaz', () => {
  const chars = [
    { id: 'narrator', name: 'Anlatıcı', gender: 'u' },
    { id: 'c:ayşe', name: 'Ayşe', gender: 'f', voiceProfile: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'sicak', style: 'dogal' } },
    { id: 'c:mehmet', name: 'Mehmet', gender: 'm' },
  ];
  const store = {
    v: 1,
    voices: {
      narrator: { voice: 'Kore', src: 'legacy', updatedAt: 1 },
      'c:ayşe': { voice: 'Zephyr', src: 'legacy', updatedAt: 1, gender: 'f' },
      'c:mehmet': { voice: 'Puck', src: 'legacy', updatedAt: 1, gender: 'm' },
    },
  };
  const meta = { narrator: null, profiles: { ayşe: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'sicak', style: 'dogal' } }, leadKey: '' };
  const resolved = L.resolveCastVoices('b', chars, meta, store, 'Kore', S.TTS_VOICES);
  assert.equal(resolved.voices['c:ayşe'].src, 'auto');
  assert.deepEqual(resolved.voices['c:ayşe'].profile, meta.profiles.ayşe);
  assert.ok(L.FEMALE_VOICES.includes(resolved.voices['c:ayşe'].voice));
  assert.equal(resolved.voices['c:mehmet'].voice, 'Puck');
  assert.equal(resolved.voices['c:mehmet'].src, 'legacy');
  assert.equal(resolved.voices['c:mehmet'].profile, undefined);
  assert.deepEqual([resolved.voices.narrator.voice, resolved.voices.narrator.src], ['Kore', 'legacy']);

  const meta2 = { narrator: null, profiles: { ayşe: { gender: 'f', age: 'olgun', pitch: 'kalin', tone: 'net', style: 'resmi' } }, leadKey: '' };
  const again = L.resolveCastVoices('b', chars, meta2, resolved, 'Kore', S.TTS_VOICES);
  assert.equal(again.voices['c:ayşe'].voice, resolved.voices['c:ayşe'].voice, 'auto bir kez atanınca değişmemeli');
  assert.equal(again.voices['c:ayşe'].src, 'auto');
  assert.deepEqual(again.voices['c:ayşe'].profile, meta.profiles.ayşe);

  const manual = {
    v: 1,
    voices: {
      narrator: { voice: 'Puck', src: 'manual', updatedAt: 9 },
      'c:ayşe': { voice: 'Kore', src: 'manual', updatedAt: 9, gender: 'f', profile: { gender: 'f', age: 'genc' } },
      'c:mehmet': { voice: 'Puck', src: 'manual', updatedAt: 9, gender: 'm' },
    },
  };
  const withManual = L.resolveCastVoices('b', chars, { ...meta, narrator: { pov: 'first', leadGender: 'f', gender: 'f' } }, manual, 'Kore', S.TTS_VOICES);
  assert.deepEqual([withManual.voices['c:ayşe'].voice, withManual.voices['c:ayşe'].src], ['Kore', 'manual']);
  assert.deepEqual(withManual.voices['c:ayşe'].profile, { gender: 'f', age: 'genc' });
  assert.deepEqual([withManual.voices.narrator.voice, withManual.voices.narrator.src], ['Puck', 'manual']);

  // Eksik kayıtlar: profilli auto, profilsiz legacy; mevcut auto korunur
  const auto = { v: 1, voices: { 'c:mehmet': { voice: 'Orus', src: 'auto', updatedAt: 5, gender: 'm' } } };
  const filled = L.resolveCastVoices('b', chars, meta, auto, 'Kore', S.TTS_VOICES);
  assert.equal(filled.voices['c:ayşe'].src, 'auto');
  assert.deepEqual([filled.voices['c:mehmet'].voice, filled.voices['c:mehmet'].src], ['Orus', 'auto']);
  assert.equal(filled.voices.narrator.voice, 'Kore');
  assert.equal(filled.voices.narrator.src, 'legacy');
});

test('Aşama 2: Anlatıcı POV kuralı (1. şahıs / 3. şahıs sınırlı / her şeyi bilen), ana kahramandan farklı ses ve ilk atamada kilit', () => {
  const firstChars = [
    { id: 'narrator', name: 'Anlatıcı', gender: 'u' },
    { id: 'c:robert', name: 'Robert', gender: 'm', voiceProfile: { gender: 'm', age: 'genc', pitch: 'orta', tone: 'enerjik', style: 'dogal' } },
  ];
  const firstMeta = {
    narrator: { pov: 'first', gender: 'f', leadGender: 'm', voiceProfile: { gender: 'm', age: 'genc', pitch: 'orta', tone: 'sakin', style: 'hikayeci' } },
    profiles: { robert: { gender: 'm', age: 'genc', pitch: 'orta', tone: 'enerjik', style: 'dogal' } },
    leadKey: 'robert',
  };
  const first = L.resolveCastVoices('b', firstChars, firstMeta, {
    v: 1, voices: {
      'c:robert': { voice: 'Fenrir', src: 'legacy', updatedAt: 1, gender: 'm' },
      narrator: { voice: 'Kore', src: 'legacy', updatedAt: 1 },
    },
  }, 'Kore', S.TTS_VOICES);
  assert.equal(first.voices.narrator.src, 'auto');
  assert.ok(L.MALE_VOICES.includes(first.voices.narrator.voice), '1. şahıs leadGender m → erkek anlatıcı');
  assert.notEqual(first.voices.narrator.voice, first.voices['c:robert'].voice, 'ana kahramanla aynı ses olmamalı');
  assert.equal(first.voices['c:robert'].src, 'auto');

  const limChars = [
    { id: 'narrator', name: 'Anlatıcı', gender: 'u' },
    { id: 'c:ayşe', name: 'Ayşe', gender: 'f', voiceProfile: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'enerjik', style: 'dogal' } },
  ];
  const limMeta = {
    narrator: { pov: 'third-limited', gender: 'u', leadGender: 'f', voiceProfile: { gender: 'f', age: 'genc', pitch: 'orta', tone: 'sakin', style: 'hikayeci' } },
    profiles: { ayşe: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'enerjik', style: 'dogal' } },
    leadKey: 'ayşe',
  };
  const lim = L.resolveCastVoices('b', limChars, limMeta, {
    v: 1, voices: {
      'c:ayşe': { voice: 'Aoede', src: 'manual', updatedAt: 1, gender: 'f' },
      narrator: { voice: 'Kore', src: 'legacy', updatedAt: 1 },
    },
  }, 'Kore', S.TTS_VOICES);
  assert.ok(L.FEMALE_VOICES.includes(lim.voices.narrator.voice));
  assert.notEqual(lim.voices.narrator.voice, 'Aoede');
  assert.deepEqual([lim.voices['c:ayşe'].voice, lim.voices['c:ayşe'].src], ['Aoede', 'manual']);

  const omniChars = [
    { id: 'narrator', name: 'Anlatıcı', gender: 'u' },
    { id: 'c:ayşe', name: 'Ayşe', gender: 'f', voiceProfile: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'neseli', style: 'dogal' } },
  ];
  const omniMeta = {
    narrator: { pov: 'third-omniscient', gender: 'm', leadGender: 'f', voiceProfile: { gender: 'm', age: 'olgun', pitch: 'kalin', tone: 'sakin', style: 'hikayeci' } },
    profiles: { ayşe: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'neseli', style: 'dogal' } },
    leadKey: 'ayşe',
  };
  const omniStore = { v: 1, voices: { narrator: { voice: 'Kore', src: 'legacy', updatedAt: 1 } } };
  const omni = L.resolveCastVoices('b', omniChars, omniMeta, omniStore, 'Kore', S.TTS_VOICES);
  assert.ok(L.MALE_VOICES.includes(omni.voices.narrator.voice), 'her şeyi bilen anlatıcı model profilini izler');
  assert.ok(L.FEMALE_VOICES.includes(omni.voices['c:ayşe'].voice));
  assert.notEqual(omni.voices.narrator.voice, omni.voices['c:ayşe'].voice);

  const omniAgain = L.resolveCastVoices('b', omniChars, {
    ...omniMeta,
    narrator: { pov: 'first', gender: 'f', leadGender: 'f', voiceProfile: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'sicak', style: 'dogal' } },
  }, omni, 'Kore', S.TTS_VOICES);
  assert.equal(omniAgain.voices.narrator.voice, omni.voices.narrator.voice, 'ilk atamadan sonra değişmemeli');
  assert.equal(omniAgain.voices.narrator.src, 'auto');

  const noMeta = L.resolveCastVoices('b', omniChars, { narrator: null, profiles: {}, leadKey: '' }, omniStore, 'Kore', S.TTS_VOICES);
  assert.deepEqual([noMeta.voices.narrator.voice, noMeta.voices.narrator.src], ['Kore', 'legacy'], 'narrator meta yoksa legacy bozulmaz');
});

test('Aşama 2: gizli voiceProfile/narrator meta arayüz, karşılama ve formatCastBlock çıktılarına sızmaz', () => {
  const Live = require('../listen-live-core.js');
  const cast = [
    { id: 'narrator', name: 'Anlatıcı', gender: 'u' },
    {
      id: 'c:ayşe', name: 'Ayşe', aliases: ['A'], gender: 'f', greet: 'Merhaba.',
      voiceProfile: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'sicak', style: 'dogal', secret: 'GİZLİPROFİL' },
    },
  ];
  assert.equal(L.greetingText(cast[1]), 'Merhaba.');
  const liveContext = Live.buildLiveContext({ title: 'Kitap', text: 'Metin.', readLen: 6 }, cast);
  assert.match(liveContext, /Okunan kısımdaki başlıca kişiler: Ayşe \(A\)\./);
  assert.doesNotMatch(liveContext, /voiceProfile|GİZLİPROFİL|genc|sicak/);
  const req = L.buildChatPrompt({ bookText: 'Metin.', question: 'Kim?', character: cast[1], cast, chapter: '' });
  assert.doesNotMatch(JSON.stringify(req.body), /voiceProfile|GİZLİPROFİL/);
  assert.deepEqual(L.sanitizeVoiceProfile({ gender: 'f', age: 'genc', secret: 'GİZLİPROFİL', tone: 'sakin' }), { gender: 'f', age: 'genc', tone: 'sakin' });
});

test('v108.08: buildCastPrompt {list, narrator} nesnesini çelişkisiz ister; parseCast/parseCastMeta eski dizi yanıtını okumaya devam eder', () => {
  const BOOK2 = '"Gel," dedi Ayşe.\n'.repeat(8);
  for (const provider of ['gemini', 'deepseek']) {
    const req = L.buildCastPrompt({ provider, bookText: BOOK2 });
    const text = provider === 'deepseek'
      ? req.body.messages.at(-1).content
      : req.body.contents.at(-1).parts.at(-1).text;
    assert.match(text, /YALNIZCA tek bir JSON nesnesi/);
    assert.match(text, /Önceki JSON dizi biçimi talimatı bu istek için geçersizdir/);
    assert.doesNotMatch(text, /JSON dizi döndür;/);
    assert.match(text, /"pov": "first" .* "third-limited" .* "third-omniscient"/);
    assert.match(text, /"gender": anlatıcının kendi sesi/);
    assert.match(text, /"voiceProfile": anlatıcının sakin\/dengeli ses tarifi/);
  }
  // Geriye uyum: eski düz dizi yanıtı hem parseCast hem parseCastMeta tarafından güvenle okunur
  const legacyArray = JSON.stringify([{ name: 'Ayşe', gender: 'f', lead: true, voiceProfile: { gender: 'f', age: 'genc' } }]);
  assert.equal(L.parseCast(legacyArray)[0].name, 'Ayşe');
  assert.equal(L.parseCastMeta(legacyArray).narrator, null);
  assert.equal(L.parseCastMeta(legacyArray).leadKey, 'ayşe');
});

test('v108.08: third-omniscient + narrator.gender u + leadGender m → erkek havuzundan sakin/hikâyeci ve liderden farklı anlatıcı', () => {
  const leadProfile = { gender: 'm', age: 'genc', pitch: 'orta', tone: 'enerjik', style: 'dogal' };
  const chars = [
    { id: 'narrator', name: 'Anlatıcı', gender: 'u' },
    { id: 'c:robert', name: 'Robert', gender: 'm', voiceProfile: leadProfile },
  ];
  const meta = {
    narrator: { pov: 'third-omniscient', gender: 'u', leadGender: 'm' },
    profiles: { robert: leadProfile },
    leadKey: 'robert',
  };
  const store = {
    v: 1,
    voices: {
      narrator: { voice: 'Kore', src: 'legacy', updatedAt: 1 },
      'c:robert': { voice: 'Fenrir', src: 'manual', updatedAt: 1, gender: 'm' },
    },
  };
  const res = L.resolveCastVoices('b', chars, meta, store, 'Kore', S.TTS_VOICES);
  const voice = res.voices.narrator.voice;
  assert.equal(res.voices.narrator.src, 'auto');
  assert.ok(L.MALE_VOICES.includes(voice), `erkek havuzunda olmalı: ${voice}`);
  assert.notEqual(voice, 'Fenrir', 'ana kahramanın sesiyle çakışmamalı');
  const info = L.VOICE_CATALOG[voice];
  assert.ok(info.tone === 'sakin' || info.style === 'hikayeci', `sakin/hikâyecı olmalı: ${JSON.stringify(info)}`);
  assert.equal(res.voices['c:robert'].voice, 'Fenrir', 'lider manual sesi korunmalı');
  assert.equal(res.voices['c:robert'].src, 'manual');
});

test('v108.08: third-omniscient + narrator.gender u + leadGender f → kadın havuzundan sakin/hikâyeci ve liderden farklı anlatıcı', () => {
  const leadProfile = { gender: 'f', age: 'genc', pitch: 'ince', tone: 'enerjik', style: 'dogal' };
  const chars = [
    { id: 'narrator', name: 'Anlatıcı', gender: 'u' },
    { id: 'c:ayşe', name: 'Ayşe', gender: 'f', voiceProfile: leadProfile },
  ];
  const meta = {
    narrator: { pov: 'third-omniscient', gender: 'u', leadGender: 'f' },
    profiles: { ayşe: leadProfile },
    leadKey: 'ayşe',
  };
  const store = {
    v: 1,
    voices: {
      narrator: { voice: 'Puck', src: 'legacy', updatedAt: 1 },
      'c:ayşe': { voice: 'Aoede', src: 'manual', updatedAt: 1, gender: 'f' },
    },
  };
  const res = L.resolveCastVoices('b', chars, meta, store, 'Puck', S.TTS_VOICES);
  const voice = res.voices.narrator.voice;
  assert.equal(res.voices.narrator.src, 'auto');
  assert.ok(L.FEMALE_VOICES.includes(voice), `kadın havuzunda olmalı: ${voice}`);
  assert.notEqual(voice, 'Aoede', 'ana kahramanın sesiyle çakışmamalı');
  const info = L.VOICE_CATALOG[voice];
  assert.ok(info.tone === 'sakin' || info.style === 'hikayeci', `sakin/hikâyecı olmalı: ${JSON.stringify(info)}`);
  assert.deepEqual([res.voices['c:ayşe'].voice, res.voices['c:ayşe'].src], ['Aoede', 'manual']);
});

test('v108.08: third-omniscient açık narrator.gender (veya profile.gender) leadGender’dan önce gelir; manual/auto kilit asla değişmez', () => {
  const leadProfile = { gender: 'm', age: 'genc', pitch: 'orta', tone: 'enerjik', style: 'dogal' };
  const chars = [
    { id: 'narrator', name: 'Anlatıcı', gender: 'u' },
    { id: 'c:robert', name: 'Robert', gender: 'm', voiceProfile: leadProfile },
  ];
  const metaGenderF = {
    narrator: { pov: 'third-omniscient', gender: 'f', leadGender: 'm' },
    profiles: { robert: leadProfile },
    leadKey: 'robert',
  };
  const base = {
    v: 1, voices: {
      narrator: { voice: 'Kore', src: 'legacy', updatedAt: 1 },
      'c:robert': { voice: 'Fenrir', src: 'manual', updatedAt: 1, gender: 'm' },
    },
  };
  const explicit = L.resolveCastVoices('b', chars, metaGenderF, base, 'Kore', S.TTS_VOICES);
  assert.ok(L.FEMALE_VOICES.includes(explicit.voices.narrator.voice), 'açık narrator.gender f korunmalı');
  assert.equal(explicit.voices.narrator.src, 'auto');

  const metaProfileF = {
    narrator: { pov: 'third-omniscient', gender: 'u', leadGender: 'm', voiceProfile: { gender: 'f', tone: 'sakin', style: 'hikayeci' } },
    profiles: { robert: leadProfile },
    leadKey: 'robert',
  };
  const profiled = L.resolveCastVoices('b', chars, metaProfileF, base, 'Kore', S.TTS_VOICES);
  assert.ok(L.FEMALE_VOICES.includes(profiled.voices.narrator.voice), 'açık profil.gender f leadGender m’ye tercih edilmeli');

  const manual = {
    v: 1, voices: {
      narrator: { voice: 'Puck', src: 'manual', updatedAt: 9 },
      'c:robert': { voice: 'Fenrir', src: 'manual', updatedAt: 9, gender: 'm' },
    },
  };
  const keptManual = L.resolveCastVoices('b', chars, metaGenderF, manual, 'Kore', S.TTS_VOICES);
  assert.deepEqual([keptManual.voices.narrator.voice, keptManual.voices.narrator.src], ['Puck', 'manual']);

  const auto = {
    v: 1, voices: {
      narrator: { voice: 'Charon', src: 'auto', updatedAt: 9 },
      'c:robert': { voice: 'Fenrir', src: 'manual', updatedAt: 9, gender: 'm' },
    },
  };
  const keptAuto = L.resolveCastVoices('b', chars, metaGenderF, auto, 'Kore', S.TTS_VOICES);
  assert.deepEqual([keptAuto.voices.narrator.voice, keptAuto.voices.narrator.src], ['Charon', 'auto']);

  // narrator.gender ve leadGender ikisi de u ise 30 ses havuzu korunur ve deterministik kalır
  const metaUnknown = { narrator: { pov: 'third-omniscient', gender: 'u', leadGender: 'u' }, profiles: {}, leadKey: '' };
  const unknownChars = [{ id: 'narrator', name: 'Anlatıcı', gender: 'u' }];
  const unknown = L.resolveCastVoices('b', unknownChars, metaUnknown, { v: 1, voices: {} }, 'Kore', S.TTS_VOICES);
  assert.ok(S.TTS_VOICES.includes(unknown.voices.narrator.voice));
  assert.equal(unknown.voices.narrator.src, 'auto');
  const unknownAgain = L.resolveCastVoices('b', unknownChars, metaUnknown, unknown, 'Kore', S.TTS_VOICES);
  assert.equal(unknownAgain.voices.narrator.voice, unknown.voices.narrator.voice);
  assert.equal(unknownAgain.voices.narrator.src, 'auto');
});
