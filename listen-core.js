/* Varak Dinle saf mantığı: kişiler, sorular, sistem talimatları, renk/ses, durum makinesi, hata sınıfları,
   sohbet kaydı. Ağ, DOM ve ses yok; kişi keşfi ask-core.js üzerinden yapılır. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./ask-core.js'), require('./settings-core.js'));
  else root.VarakListenCore = factory(root.VarakAskCore, root.VarakSettings);
})(typeof self !== 'undefined' ? self : globalThis, function (A, S) {
  'use strict';

  const NARRATOR_ID = 'narrator';
  const NARRATOR_NAME = 'Anlatıcı';
  const NARRATOR_GREETING = 'Merhaba. Okuduğun yer hakkında ne sormak istersin?';
  const NARRATOR_FILLERS = ['Bakıyorum hemen.', 'Bir saniye, göz atayım.'];
  const CHARACTER_FILLERS = ['Hmm, bir düşüneyim.', 'Bir an bekle.'];
  const CAST_VERSION = 2;
  const DEFAULT_SPEED = 1;
  const DEFAULT_VOICE = 'Kore';
  const MAX_CHARACTERS = 6;
  const COLOR_COUNT = 8; // 0 Anlatıcı'ya ayrılmış
  const ENOUGH_CHARS = 4000; // bundan kısa metinde Anlatıcı için 5 yerine 3 soru
  const MAX_QUESTION = 110;
  const MAX_Q = 2000, MAX_A = 8000, MAX_TURNS = 100;

  // Resmi Google Gemini TTS / Chirp 3: HD 30 ses cinsiyet ve ton eşleştirmesi (14 Kadın + 16 Erkek = 30)
  const FEMALE_VOICES = Object.freeze([
    'Achernar', 'Aoede', 'Autonoe', 'Callirrhoe', 'Despina', 'Erinome', 'Gacrux',
    'Kore', 'Laomedeia', 'Leda', 'Pulcherrima', 'Sulafat', 'Vindemiatrix', 'Zephyr',
  ]);
  const MALE_VOICES = Object.freeze([
    'Achird', 'Algenib', 'Algieba', 'Alnilam', 'Charon', 'Enceladus', 'Fenrir', 'Iapetus',
    'Orus', 'Puck', 'Rasalgethi', 'Sadachbia', 'Sadaltager', 'Schedar', 'Umbriel', 'Zubenelgenubi',
  ]);
  const VOICE_TONES = Object.freeze({
    Achernar: 'Yumuşak', Achird: 'Samimi', Algenib: 'Tok, pürüzlü', Algieba: 'Akıcı',
    Alnilam: 'Net, kararlı', Aoede: 'Ferah', Autonoe: 'Parlak', Callirrhoe: 'Rahat',
    Charon: 'Bilgilendirici', Despina: 'Akıcı', Enceladus: 'Nefesli, yumuşak', Erinome: 'Berrak',
    Fenrir: 'Heyecanlı', Gacrux: 'Olgun', Iapetus: 'Berrak', Kore: 'Net, kararlı',
    Laomedeia: 'Neşeli', Leda: 'Genç', Orus: 'Net, kararlı', Puck: 'Neşeli',
    Pulcherrima: 'Net, direkt', Rasalgethi: 'Bilgilendirici', Sadachbia: 'Canlı', Sadaltager: 'Bilgili',
    Schedar: 'Dengeli', Sulafat: 'Sıcak', Umbriel: 'Rahat', Vindemiatrix: 'Nazik',
    Zephyr: 'Parlak', Zubenelgenubi: 'Günlük, doğal',
  });
  const FEMALE_SET = new Set(FEMALE_VOICES);
  const MALE_SET = new Set(MALE_VOICES);

  function normalizeGender(value) {
    const g = String(value ?? '').trim().toLocaleLowerCase('tr');
    if (g === 'f' || g === 'female' || g === 'kadın' || g === 'kadin' || g === 'k') return 'f';
    if (g === 'm' || g === 'male' || g === 'erkek' || g === 'e') return 'm';
    return 'u';
  }

  function voiceMeta(name) {
    const n = String(name || '').trim();
    const gender = FEMALE_SET.has(n) ? 'f' : MALE_SET.has(n) ? 'm' : 'u';
    const genderLabel = gender === 'f' ? 'Kadın' : gender === 'm' ? 'Erkek' : '';
    const tone = VOICE_TONES[n] || '';
    const label = [genderLabel, tone].filter(Boolean).join(' · ');
    return { name: n, gender, genderLabel, tone, label };
  }

  const line = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const lower = s => String(s || '').replace(/­/g, '').normalize('NFC').toLocaleLowerCase('tr');

  const clampSpeed = v => {
    const n = typeof v === 'number' || (typeof v === 'string' && v.trim()) ? Number(v) : NaN;
    return Number.isFinite(n) ? Math.min(2, Math.max(0.5, n)) : DEFAULT_SPEED;
  };

  const characterId = name => 'c:' + lower(name).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60);

  // FNV-1a: aynı kitap ve kişi her cihazda aynı rengi ve sesi alır.
  function hash(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    return h >>> 0;
  }

  function getCharacterStyle(bookId, id, { narratorVoice, gender } = {}) {
    const voices = S.TTS_VOICES;
    if (id === NARRATOR_ID) return { color: 0, voice: voices.includes(narratorVoice) ? narratorVoice : DEFAULT_VOICE };
    const g = normalizeGender(gender);
    const pool = g === 'f' ? FEMALE_VOICES : g === 'm' ? MALE_VOICES : voices;
    const h = hash(String(bookId || '') + '|' + String(id || ''));
    return { color: 1 + (h % (COLOR_COUNT - 1)), voice: pool[Math.floor(h / (COLOR_COUNT - 1)) % pool.length] };
  }

  /* ---------- Kişiler ---------- */
  const GENDER_HINT = '\nHer kişi nesnesine metinden anlaşılan cinsiyet alanını ekle: "gender": "f" (kadın), "m" (erkek) veya "u" (belirsiz).';

  function buildCastPrompt(opts) {
    const req = A.buildCastRequest(opts);
    if (req?.body?.messages?.length) {
      const last = req.body.messages[req.body.messages.length - 1];
      if (typeof last?.content === 'string') last.content += GENDER_HINT;
    } else if (req?.body?.contents?.length) {
      const last = req.body.contents[req.body.contents.length - 1];
      const part = last?.parts?.[last.parts.length - 1];
      if (typeof part?.text === 'string') part.text += GENDER_HINT;
    }
    return req;
  }

  function parseCast(text) {
    const base = A.parseCast(text);
    const genders = new Map();
    try {
      const raw = JSON.parse(String(text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
      const arr = Array.isArray(raw) ? raw : (Array.isArray(raw?.list) ? raw.list : []);
      for (const item of arr) {
        if (!item || typeof item !== 'object') continue;
        const key = lower(item.name || '');
        if (key && !genders.has(key)) genders.set(key, normalizeGender(item.gender));
      }
    } catch {}
    return base.map(p => ({ ...p, gender: genders.get(lower(p.name)) || normalizeGender(p.gender) }));
  }

  function pickCast(list, bookText) {
    const genders = new Map();
    for (const item of Array.isArray(list) ? list : []) {
      if (item && typeof item === 'object' && item.name) {
        const key = lower(item.name);
        if (!genders.has(key)) genders.set(key, normalizeGender(item.gender));
      }
    }
    const people = A.pickCast(list, bookText).slice(0, MAX_CHARACTERS)
      .map(p => ({
        id: characterId(p.name),
        name: p.name,
        greet: p.greet || '',
        gender: genders.get(lower(p.name)) || normalizeGender(p.gender),
        ...(p.nick ? { nick: true } : {}),
      }));
    return [{ id: NARRATOR_ID, name: NARRATOR_NAME, greet: '', gender: 'u' }, ...people];
  }

  /* ---------- Sistem talimatları ---------- */
  const COMMON = `- Cevabın yüksek sesle okunacak: düz konuşma dili, Türkçe; normalde 2–4 kısa cümleyle doğal ve özlü konuş (okur açıkça detay ya da özet isterse biraz daha uzun olabilir); başlık, liste, yıldız, emoji ve sahne yönergesi yok.
- İlk sözcükten başlayarak kendi ağzından ve kendi üslubunla konuş; "bir yapay zeka olarak" deme, rolden hiç çıkma.
- Kitapla ilgisi olmayan ya da kitap dışı sorulara da rolün ve üslubunla doğal yanıt ver; geri çevirme.
- Kullanıcı sesli konuşuyor; özel adlarda küçük telaffuz veya yazım farkları olabilir (ör. Blake/leyk), okunan metindeki en yakın kişi ya da olayla bağdaştır (okunmayan sonrasını açmadan).
- Okurun okuduğu yer, verilen metnin sonudur. Sonrasını anlatma, ima etme, tahmin ettirme; kitabı başka yerden bilsen de o bilgiyi kullanma. Sorulursa oraya henüz gelmediğinizi rolünde kalarak söyle.
- Metinde olmayan bir kitap olayını uydurma.`;
  const NARRATOR_SYSTEM = `Sen bu kitabın dışarıdan bakan Anlatıcı'sısın; kitaptaki bir karakter değilsin. Olayları ve kişileri her zaman 3. şahısla anlat, asla bir karakterin ağzından "ben" diye konuşma. Kitabın anlatım üslubuyla, sohbet eder gibi konuşursun.\n${COMMON}`;
  const characterSystem = (name, nick) => `Sen bu kitaptaki "${name}" kişisisin. Onun sesi, kişiliği ve konuşma biçimiyle, "ben" diye konuşursun; yalnız onun bilebileceklerini bilirsin.${nick ? ' Gerçek adın ve kimliğin henüz açıklanmadı; asla söyleme ve ima etme.' : ''}\n${COMMON}`;

  const isNarrator = c => !c || c.id === NARRATOR_ID;
  const roleLine = c => isNarrator(c) ? '(Dışarıdan bakan Anlatıcı olarak 3. şahısla cevap ver; hiçbir karakterin ağzından "ben" deme.)'
    : `(Sen ${line(c.name, 60)} kişisisin; "ben" diye konuş.)`;
  const chapterLine = chapter => chapter ? `\n(Okur şu an "${line(chapter, 80)}" bölümünde.)` : '';

  /* ---------- Karşılama, ara tepki ve konuşmayla senkron kelime zamanlaması ---------- */
  function greetingText(character) {
    if (isNarrator(character)) return NARRATOR_GREETING;
    const greet = line(character.greet, 200);
    if (greet) return greet;
    const name = line(character.name, 60) || NARRATOR_NAME;
    return `${name} ile konuşuyorsun. Ne sormak istersin?`;
  }

  function pickFiller(character, seed = 0) {
    const pool = isNarrator(character) ? NARRATOR_FILLERS : CHARACTER_FILLERS;
    const idx = Math.abs(Math.floor(Number(seed) || 0)) % pool.length;
    return pool[idx];
  }

  function tokenizeSpeechWords(text) {
    const parts = String(text || '').match(/\S+|\s+/g) || [];
    const tokens = [];
    let totalWeight = 0;
    for (const part of parts) {
      if (/^\s+$/.test(part)) {
        tokens.push({ text: part, isWord: false, weight: 0, start: 0, end: 0 });
        continue;
      }
      let weight = Math.max(2, part.replace(/[^\p{L}\p{N}]/gu, '').length || part.length);
      if (/[.!?…]["”’')]*$/.test(part)) weight += 6;
      else if (/[,;:—–-]["”’')]*$/.test(part)) weight += 3;
      totalWeight += weight;
      tokens.push({ text: part, isWord: true, weight, start: 0, end: 0 });
    }
    let acc = 0;
    const denom = totalWeight || 1;
    for (const tok of tokens) {
      if (!tok.isWord) continue;
      tok.start = acc / denom;
      acc += tok.weight;
      tok.end = acc / denom;
    }
    return tokens;
  }

  function spokenWordCount(tokens, elapsedMs, durationMs) {
    const words = Array.isArray(tokens) ? tokens.filter(t => t.isWord) : [];
    if (!words.length) return 0;
    const dur = Number(durationMs);
    const el = Number(elapsedMs);
    if (!(dur > 0) || el >= dur) return words.length;
    if (!(el > 0)) return 1;
    const progress = Math.min(1, el / dur);
    let spoken = 0;
    for (const w of words) {
      if (w.start <= progress) spoken++;
      else break;
    }
    return Math.max(1, spoken);
  }

  function buildChatPrompt({ character, question, chapter, history, ...rest }) {
    const req = A.buildRequest({
      ...rest, history, chapter: '', who: '', story: false,
      question: roleLine(character) + chapterLine(chapter) + '\n' + line(question, MAX_Q),
    });
    const system = isNarrator(character) ? NARRATOR_SYSTEM : characterSystem(line(character.name, 60), character.nick);
    if (req.body.messages) req.body.messages[0].content = system;
    else req.body.systemInstruction = { parts: [{ text: system }] };
    return req;
  }

  /* ---------- Hazır sorular ---------- */
  function buildQuestionsPrompt({ character, chapter, count, ...rest }) {
    const n = isNarrator(character)
      ? (count === 3 || count === 5 ? count : String(rest.bookText || '').length >= ENOUGH_CHARS ? 5 : 3)
      : 3;
    const to = isNarrator(character) ? "kitabın Anlatıcı'sına" : `"${line(character.name, 60)}" kişisine`;
    const req = A.buildRequest({
      ...rest, history: [], chapter: '', who: '', story: false,
      question: `Okurun ${to} sorabileceği tam ${n} soru yaz.${chapterLine(chapter)}
- Her soru metinde gerçekten geçen somut bir kişiye, yere ya da olaya dayansın ve doğrudan ${isNarrator(character) ? "Anlatıcı'ya" : 'o kişiye'} seslensin.
- Okurun okuduğu yer metnin sonudur; sonrasını, açıklanmamış bir kimliği ya da kitabın sonunu ima eden soru yazma.
- Her soru Türkçe, en çok 90 karakter, "?" ile biten tek cümle olsun; sorular tekrar etmesin.
Yanıtı yalnız {"questions": ["...?"]} biçiminde geçerli bir JSON nesnesi olarak döndür.`,
    });
    if (req.body.messages) req.body.response_format = { type: 'json_object' };
    else req.body.generationConfig.responseMimeType = 'application/json';
    return { ...req, count: n };
  }

  function parseQuestions(text, count) {
    let parsed = null;
    try { parsed = JSON.parse(String(text).trim().replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch {}
    const seen = new Set();
    const out = [];
    for (const raw of Array.isArray(parsed?.questions) ? parsed.questions : []) {
      const q = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
      if (!q.endsWith('?') || q.length < 5 || q.length > MAX_QUESTION || seen.has(lower(q))) continue;
      seen.add(lower(q));
      out.push(q);
    }
    if (!count || out.length < count) throw new Error('Sorular hazırlanamadı. Tekrar dene.');
    return out.slice(0, count);
  }

  /* ---------- Durum makinesi ---------- */
  const STATES = ['idle', 'listening', 'thinking', 'speaking', 'error'];
  const EVENTS = {
    listen: { idle: 'listening', speaking: 'listening', error: 'listening' },
    ask: { idle: 'thinking', listening: 'thinking', speaking: 'thinking', error: 'thinking' },
    speak: { idle: 'speaking', thinking: 'speaking' },
    done: { listening: 'idle', thinking: 'idle', speaking: 'idle' },
  };
  function nextState(state, event) {
    const s = STATES.includes(state) ? state : 'idle';
    if (event === 'cancel' || event === 'stop') return 'idle';
    if (event === 'fail') return 'error';
    return (Object.hasOwn(EVENTS, event) && EVENTS[event][s]) || s;
  }

  /* ---------- Hata sınıfları ---------- */
  const CLASSES = new Set(['mic-denied', 'mic-unsupported', 'mic-busy', 'no-speech', 'offline', 'no-config', 'auth', 'quota', 'tts-quota', 'tts-network', 'no-text', 'network']);
  const MIC_CODES = {
    'not-allowed': 'mic-denied', 'service-not-allowed': 'mic-denied', 'permission-denied': 'mic-denied',
    'audio-capture': 'mic-busy', 'language-not-supported': 'mic-unsupported',
  };
  const TTS_CODES = { rate_limit: 'tts-quota', quota: 'tts-quota', keys: 'no-config', configuration: 'no-config', authentication: 'auth', text: 'no-text' };
  const AI_KINDS = { offline: 'offline', key: 'auth', code: 'auth', model: 'no-config', param: 'no-config', billing: 'quota', day: 'quota', minute: 'quota' };

  // İptal (AbortError) bir hata değildir: ''.
  function classifyError(error) {
    if (error?.name === 'AbortError') return '';
    const code = typeof error === 'string' ? error : error?.code;
    if (error?.source === 'tts') return TTS_CODES[code] || (code === 'offline' || code === 'no-text' ? code : 'tts-network');
    if (CLASSES.has(code)) return code;
    if (Object.hasOwn(MIC_CODES, code)) return MIC_CODES[code];
    return AI_KINDS[error?.kind] || 'network';
  }

  /* ---------- Sohbet kaydı ---------- */
  const count = v => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

  function sanitizeThread(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const bookId = line(raw.bookId, 120), who = line(raw.characterId, 80);
    if (!bookId || !who) return null;
    const turns = (Array.isArray(raw.turns) ? raw.turns : []).map(t => ({
      q: typeof t?.q === 'string' ? t.q.trim().slice(0, MAX_Q) : '',
      a: typeof t?.a === 'string' ? t.a.trim().slice(0, MAX_A) : '',
      n: count(t?.n), at: count(t?.at),
    })).filter(t => t.q && t.a).slice(-MAX_TURNS);
    return {
      id: line(raw.id, 240) || bookId + '|' + who,
      bookId, characterId: who,
      characterName: who === NARRATOR_ID ? NARRATOR_NAME : line(raw.characterName, 60),
      turns, createdAt: count(raw.createdAt), updatedAt: count(raw.updatedAt),
    };
  }

  // readLen verilirse okurun geri döndüğü yerin ilerisindeki turlar gösterilmez ve aranmaz.
  function searchThreads(records, query, { bookId, readLen } = {}) {
    const needle = lower(query).trim();
    const out = [];
    for (const raw of Array.isArray(records) ? records : []) {
      const rec = sanitizeThread(raw);
      if (!rec || (bookId && rec.bookId !== bookId)) continue;
      const turns = Number.isFinite(readLen) ? rec.turns.filter(t => t.n <= readLen + A.SPOILER_SLACK) : rec.turns;
      if (!turns.length) continue;
      const hit = needle && turns.find(t => lower(t.q + ' ' + t.a).includes(needle));
      if (needle && !hit && !lower(rec.characterName).includes(needle)) continue;
      out.push({ ...rec, turns, snippet: A.plainPreview((hit || turns[turns.length - 1]).a) });
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  return {
    NARRATOR_ID, CAST_VERSION, DEFAULT_SPEED, FEMALE_VOICES, MALE_VOICES, normalizeGender, voiceMeta,
    clampSpeed, pickCast, buildCastPrompt, parseCast, buildQuestionsPrompt, parseQuestions,
    buildChatPrompt, getCharacterStyle, nextState, classifyError, sanitizeThread, searchThreads,
    greetingText, pickFiller, tokenizeSpeechWords, spokenWordCount,
  };
});
