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
  assert.equal(L.CAST_VERSION, 3);
  assert.deepEqual(cast.slice(1).map(c => c.name), NAMES.slice(0, 6));
  assert.equal(cast[1].id, 'c:ayşe');
  assert.equal(cast[1].gender, 'f');
  assert.equal(cast[2].gender, 'm');
  assert.equal(L.pickCast(L.parseCast(castJson), 'Boş metin.').length, 1);
  const promptGemini = L.buildCastPrompt({ provider: 'gemini', bookText: BOOK });
  assert.match(promptGemini.body.contents.at(-1).parts.at(-1).text, /"gender": "f"/);
  const promptDeepseek = L.buildCastPrompt({ provider: 'deepseek', bookText: BOOK });
  assert.match(promptDeepseek.body.messages.at(-1).content, /"gender": "f"/);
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
  assert.match(gemini.body.contents[0].parts[0].text, /Okunan metin\./);
  assert.match(gemini.body.contents.at(-1).parts[0].text, /Ayşe[\s\S]*"İki"[\s\S]*Hava nasıl\?$/);
  const deepseek = L.buildChatPrompt({ ...base, provider: 'deepseek', character: { id: 'narrator' } });
  assert.match(deepseek.body.messages[0].content, /dışarıdan bakan Anlatıcı/);
  assert.match(deepseek.body.messages[0].content, /3\. şahısla anlat/);
  assert.match(deepseek.body.messages[0].content, /asla bir karakterin ağzından "ben"/);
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
