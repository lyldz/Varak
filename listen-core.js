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
  const NARRATOR_FILLERS = Object.freeze([
    'Bir bakayım…',
    'Hemen hatırlayayım.',
    'Güzel soru, bir düşüneyim.',
    'Bir saniye, göz atayım.',
    'Şöyle bir yoklayayım.',
    'İlginç, bir bakıp söyleyeyim.',
    'Hemen toparlayayım.',
    'Bir an düşüneyim.',
    'Tam o yere bakalım.',
    'Biraz düşüneyim.',
  ]);
  const CHARACTER_FILLERS = Object.freeze([
    'Hmm, bir düşüneyim…',
    'İyi sordun.',
    'Bir saniye…',
    'Nasıl anlatsam…',
    'Dur, hatırlayayım.',
    'Bakalım, ne diyebilirim…',
    'İlginç bir soru.',
    'Şöyle diyeyim…',
    'Hm, buna ne desem…',
    'Bir düşüneyim bakalım.',
  ]);
  const CASUAL_FILLERS = Object.freeze([
    'Hımm…',
    'İyi dedin.',
    'Bakalım…',
    'Dinliyorum.',
    'Anladım…',
    'Şöyle söyleyeyim…',
  ]);
  const CASUAL_PHRASES = new Set([
    'merhaba', 'selam', 'selamlar', 'günaydın', 'iyi akşamlar', 'iyi geceler', 'hoş bulduk',
    'nasılsın', 'nasılsınız', 'naber', 'ne haber', 'iyiyim', 'iyiyim sağ ol', 'iyiyim teşekkürler',
    'tamam', 'peki', 'olur', 'oldu', 'eyvallah', 'teşekkür', 'teşekkürler', 'teşekkür ederim',
    'sağ ol', 'sağol', 'sağ olasın', 'evet', 'hayır', 'yok', 'anladım', 'anlaşıldı',
    'güzel', 'harika', 'süper', 'süpersin', 'mükemmel', 'vay', 'vay be', 'aferin',
    'görüşürüz', 'hoşça kal', 'hoşçakal', 'bay bay', 'bye',
  ]);
  const CAST_VERSION = 3;
  const DEFAULT_SPEED = 1;
  const DEFAULT_VOICE = 'Kore';
  const MAX_CHARACTERS = 6;
  const COLOR_COUNT = 8; // 0 Anlatıcı'ya ayrılmış
  const ENOUGH_CHARS = 4000; // bundan kısa metinde Anlatıcı için 5 yerine 3 soru
  const MAX_QUESTION = 140;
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

  const HONORIFIC = new Set(['bay', 'bayan', 'sayın', 'doktor', 'dr', 'profesör', 'prof', 'mr', 'mrs', 'miss', 'sir', 'peder', 'rahip', 'rahibe', 'kardinal', 'komutan', 'yüzbaşı', 'teğmen', 'albay']);
  const cmpText = s => lower(s).replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const bareTokens = name => {
    const all = cmpText(name).split(' ').filter(Boolean);
    const bare = all.filter(t => !HONORIFIC.has(t));
    return bare.length ? bare : all;
  };
  function countNameMentions(paddedBook, item) {
    const forms = new Set();
    for (const raw of [item.name, ...(Array.isArray(item.aliases) ? item.aliases : [])]) {
      const full = cmpText(raw);
      if (full.length >= 2) forms.add(full);
      for (const tok of bareTokens(raw)) if (tok.length >= 3) forms.add(tok);
    }
    let best = 0;
    for (const f of forms) {
      const re = new RegExp('(?<= )' + f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?= )', 'g');
      const hits = (paddedBook.match(re) || []).length;
      if (hits > best) best = hits;
    }
    return best;
  }

  function pickCast(list, bookText) {
    const items = Array.isArray(list) ? list.filter(p => p && typeof p === 'object' && p.name) : [];
    const genders = new Map();
    for (const item of items) {
      const key = lower(item.name);
      if (!genders.has(key)) genders.set(key, normalizeGender(item.gender));
    }
    const mapPerson = p => {
      const qs = cleanQuestionList(p.qs || p.questions, { narrator: false, limit: 3 });
      return {
        id: characterId(p.name),
        name: p.name,
        greet: p.greet || '',
        gender: genders.get(lower(p.name)) || normalizeGender(p.gender),
        ...(qs.length ? { qs } : {}),
        ...(p.nick ? { nick: true } : {}),
      };
    };
    const strict = A.pickCast(items, bookText).slice(0, MAX_CHARACTERS).map(mapPerson);
    const out = [...strict];
    // Türkçe kitaplarda ad+soyad ayrı geçebildiği veya diyalog ayrı paragrafta olabildiği için
    // ask-core'un katı tek-paragraf süzgecinde elenen ama metinde gerçekten geçen ana kişileri kurtar.
    if (out.length < MAX_CHARACTERS && items.length > out.length) {
      const rawBook = String(bookText || '');
      const padded = ' ' + cmpText(rawBook) + ' ';
      const minMentions = rawBook.length < 4000 ? 2 : 3;
      const seenIds = new Set(out.map(p => p.id));
      const seenFirstTokens = new Set(out.flatMap(p => bareTokens(p.name).filter(t => t.length >= 3)));
      for (const item of items) {
        if (out.length >= MAX_CHARACTERS) break;
        const id = characterId(item.name);
        if (!id || seenIds.has(id)) continue;
        const toks = bareTokens(item.name).filter(t => t.length >= 3);
        if (toks.length && toks.every(t => seenFirstTokens.has(t))) continue;
        const mentions = countNameMentions(padded, item);
        if (mentions >= minMentions || (item.lead && mentions >= 1)) {
          seenIds.add(id);
          for (const t of toks) seenFirstTokens.add(t);
          out.push(mapPerson(item));
        }
      }
    }
    return [{ id: NARRATOR_ID, name: NARRATOR_NAME, greet: '', gender: 'u' }, ...out.slice(0, MAX_CHARACTERS)];
  }

  function mergeCast(prev, next) {
    const out = [{ id: NARRATOR_ID, name: NARRATOR_NAME, greet: '', gender: 'u' }];
    const seen = new Set([NARRATOR_ID]);
    const pushItem = item => {
      if (!item || !item.id || item.id === NARRATOR_ID || seen.has(item.id)) return;
      if (out.length > MAX_CHARACTERS) return;
      seen.add(item.id);
      const qs = cleanQuestionList(item.qs || item.questions, { narrator: false, limit: 3 });
      out.push({
        id: item.id,
        name: item.name,
        greet: item.greet || '',
        gender: normalizeGender(item.gender),
        ...(qs.length ? { qs } : {}),
        ...(item.nick ? { nick: true } : {}),
      });
    };
    for (const item of Array.isArray(next) ? next : []) pushItem(item);
    for (const item of Array.isArray(prev) ? prev : []) pushItem(item);
    return out;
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

  function isCasualQuestion(question) {
    const clean = lower(question).replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();
    if (!clean) return true;
    if (CASUAL_PHRASES.has(clean)) return true;
    const words = clean.split(' ');
    if (words.length <= 3 && words.every(w => CASUAL_PHRASES.has(w))) return true;
    return false;
  }

  function fillerPoolFor(character, question) {
    if (question && isCasualQuestion(question)) return CASUAL_FILLERS;
    return isNarrator(character) ? NARRATOR_FILLERS : CHARACTER_FILLERS;
  }

  function pickFiller(character, seedOrOpts = 0) {
    const opts = seedOrOpts && typeof seedOrOpts === 'object' ? seedOrOpts : { seed: seedOrOpts };
    const pool = fillerPoolFor(character, opts.question);
    const recent = Array.isArray(opts.recent) ? opts.recent : [];
    const windowSize = Math.min(5, Math.max(0, pool.length - 1));
    const blocked = new Set(recent.slice(-windowSize));
    const candidates = pool.filter(item => !blocked.has(item));
    const usable = candidates.length ? candidates : pool;
    const cachedList = opts.cached instanceof Set ? opts.cached : (Array.isArray(opts.cached) ? new Set(opts.cached) : null);
    const ready = cachedList && cachedList.size ? usable.filter(item => cachedList.has(item)) : [];
    const pickFrom = ready.length ? ready : usable;
    const idx = Math.abs(Math.floor(Number(opts.seed) || 0)) % pickFrom.length;
    return pickFrom[idx];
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

  /* ---------- Hazır sorular (Varak'a Sor kalitesi + katı rol/şahıs denetimi) ---------- */
  const RECENT_QUESTION_CHARS = 45000;
  const QUESTIONS_SYSTEM = 'Sen bir Türkçe kitap sohbeti için kısa, somut ve spoilersız hazır soru üreten asistansın. Yalnız verilen okunmuş kitap metnine dayan; metnin sonrasını asla ima etme. Yanıtı yalnızca {"questions": ["...?"]} biçiminde geçerli bir JSON nesnesi olarak döndür.';
  const NOT_2ND_PERSON = new Set(['kadın', 'aydın', 'altın', 'metin', 'çetin', 'bütün', 'tütün', 'odun', 'satın']);
  const SECOND_PERSON_PRONOUN = /(?:^|[^\p{L}\p{N}])(?:sen|sana|seni|senin|sende|senden|senle|seninle|kendini|kendine|kendinden|kendin|arkandan|yanından|peşinden|karşında|elinden|gözünden|aklından|evinden|işinden)(?=$|[^\p{L}\p{N}])/iu;
  const SECOND_PERSON_END = /(?:^|[^\p{L}\p{N}])(?:mısın|misin|musun|müsün|mıydın|miydin|muydun|müydün|kimsin|neredesin|nasılsın)(?=$|[^\p{L}\p{N}])/iu;
  const VOCATIVE_NAME = /,\s*\p{Lu}\p{L}{1,24}\s*\?$/u;
  const SECOND_PERSON_VERB = /[\p{L}]{3,}(?:yorsun|ıyorsun|iyorsun|uyorsun|üyorsun|acaksın|eceksin|malısın|melisin|abilirsin|ebilirsin|mışsın|mişsin|muşsun|müşsün|[dt]ın|[dt]in|[dt]un|[dt]ün)$/u;

  function isSecondPersonQuestion(q) {
    const s = String(q || '').trim();
    if (!s) return false;
    if (SECOND_PERSON_PRONOUN.test(s) || SECOND_PERSON_END.test(s) || VOCATIVE_NAME.test(s)) return true;
    const words = s.match(/[\p{L}’']+/gu) || [];
    for (const raw of words) {
      if (raw.includes("'") || raw.includes('’')) continue; // özel ad ekleri (örn. "Aydın'ın") elenmesin
      const w = lower(raw);
      if (NOT_2ND_PERSON.has(w)) continue;
      if (SECOND_PERSON_VERB.test(w)) return true;
    }
    return false;
  }

  function cleanQuestionText(raw) {
    if (typeof raw !== 'string') return '';
    let q = raw.replace(/\s+/g, ' ').trim();
    q = q.replace(/^(?:[-*•]|\d+[.)])\s*/, '');
    q = q.replace(/^["“”'‘’]+/, '').replace(/["“”'‘’]+$/, '').trim();
    return q;
  }

  function cleanQuestionList(rawList, { narrator = false, limit = 5 } = {}) {
    const seen = new Set();
    const out = [];
    for (const raw of Array.isArray(rawList) ? rawList : []) {
      const q = cleanQuestionText(raw);
      if (!q.endsWith('?') || q.length < 5 || q.length > MAX_QUESTION || seen.has(lower(q))) continue;
      if (narrator && isSecondPersonQuestion(q)) continue;
      seen.add(lower(q));
      out.push(q);
      if (out.length >= limit) break;
    }
    return out;
  }

  function extractLineQuestions(text) {
    const out = [];
    for (const rawLine of String(text || '').split(/\r?\n/)) {
      let s = rawLine.trim();
      if (!s || /^[{}\[\]]+$/.test(s)) continue;
      s = s.replace(/^"(?:questions|sorular|items)"\s*:\s*\[?\s*/i, '');
      s = s.replace(/,\s*$/, '').replace(/\]\s*}?\s*$/, '').trim();
      s = cleanQuestionText(s);
      if (s.endsWith('?')) out.push(s);
    }
    return out;
  }

  function buildQuestionsPrompt({ character, chapter, pct, count, bookText, ...rest }) {
    const narrator = isNarrator(character);
    const fullText = String(bookText || '');
    const n = narrator
      ? (count === 3 || count === 5 ? count : fullText.length >= ENOUGH_CHARS ? 5 : 3)
      : 3;
    // Aktif sahne ağırlığı: son ~45 bin karakter (aktif bölüm + yakın önceki bölümler)
    const recentText = fullText.length > RECENT_QUESTION_CHARS ? fullText.slice(-RECENT_QUESTION_CHARS) : fullText;
    const pctNum = typeof pct === 'number' && Number.isFinite(pct) && pct > 0
      ? Math.min(100, Math.max(1, Math.round(pct * 100)))
      : 0;
    const whereLine = chapter && pctNum
      ? `\n(Aktif konum: "${line(chapter, 80)}" bölümü, okuma ilerlemesi %${pctNum}.)`
      : chapter ? `\n(Aktif konum: "${line(chapter, 80)}" bölümü.)`
      : pctNum ? `\n(Okuma ilerlemesi: %${pctNum}.)` : '';
    const askCount = narrator ? Math.min(7, n + 2) : Math.min(5, n + 2);
    const to = narrator ? "kitabın dışarıdan bakan Anlatıcı'sına" : `"${line(character.name, 60)}" kişisine`;
    const roleRules = narrator
      ? `- Tüm sorular dışarıdan bakan Anlatıcı'ya 3. şahısla sorulmalı (ör. "Blake neden...", "Whitney'nin bu hareketi ne anlama geliyor?").
- Hiçbir karaktere "sen", "sana", "senin", "arkandan", "yaptın", "yüzleştin", "..., <ad>?" biçiminde 2. tekil şahısla hitap eden soru ASLA yazma.`
      : `- Her soru doğrudan "${line(character.name, 60)}" kişisine 2. tekil şahısla ("sen/sana/senin") seslensin ve bu kişinin aktif sahnede veya son bölümlerde bizzat yaşadığı somut olaylara dayansın.`;
    const req = A.buildRequest({
      ...rest, thinking: 'MINIMAL', bookText: recentText, history: [], chapter: '', who: '', story: false,
      question: `Okurun ${to} sorabileceği tam ${askCount} keskin ve somut Türkçe soru yaz.${whereLine}
- Soruların ağırlığı okurun şu an okuduğu SON sahneye ve aktif bölüme (metnin son kısmı) odaklanmalı; eski bölümlere takılıp kalma.
- Şu açıları kapsa: (1) aktif sahnedeki somut bir karar, olay ya da kırılma noktası, (2) iki kişi arasındaki çatışma, gerilim ya da ipuçları arasındaki bağ (kişilerin adlarıyla), (3) şu ana kadar hâlâ açık kalan bir gizem veya ayrıntı hakkında şimdiye kadar ne bilindiği.
- Zaten tanınan karakterler için "X kimdir?" gibi genel, yuvarlak veya boş tanıtım soruları ASLA yazma.
${roleRules}
- Okurun okuduğu yer metnin sonudur; sonrasını, açıklanmamış bir kimliği ya da kitabın sonunu ima etme.
- Her soru Türkçe, en çok 100 karakter, "?" ile biten tek cümle olsun; sorular tekrar etmesin.
Yanıtı yalnız {"questions": ["...?"]} biçiminde geçerli bir JSON nesnesi olarak döndür.`,
    });
    if (req.body.messages) {
      req.body.messages[0].content = QUESTIONS_SYSTEM;
      req.body.response_format = { type: 'json_object' };
    } else {
      req.body.systemInstruction = { parts: [{ text: QUESTIONS_SYSTEM }] };
      req.body.generationConfig.responseMimeType = 'application/json';
    }
    return { ...req, count: n };
  }

  function parseQuestions(text, count, { narrator = false } = {}) {
    const cleaned = String(text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '').replace(/…+\s*$/, '').trim();
    let parsed = null;
    try { parsed = JSON.parse(cleaned); } catch {}
    let rawList = [];
    if (Array.isArray(parsed)) rawList = parsed;
    else if (parsed && typeof parsed === 'object') {
      rawList = Array.isArray(parsed.questions)
        ? parsed.questions
        : (Object.values(parsed).find(Array.isArray) || []);
    }
    let out = cleanQuestionList(rawList, { narrator, limit: count || 5 });
    if (!out.length) {
      out = cleanQuestionList(extractLineQuestions(cleaned), { narrator, limit: count || 5 });
    }
    if (!count || out.length < 1) throw new Error('Sorular hazırlanamadı. Tekrar dene.');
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

  /* ---------- İleri atlama onay metinleri ---------- */
  function formatJumpNotice(jump) {
    const j = jump && typeof jump === 'object' ? jump : {};
    const rawChap = line(j.chapter, 42);
    const savedChap = line(j.savedChapter, 36);
    const pctNum = typeof j.pct === 'number' && Number.isFinite(j.pct) && j.pct > 0
      ? Math.min(100, Math.max(1, Math.round(j.pct * 100)))
      : 0;
    const pctTag = pctNum ? ` (%${pctNum})` : '';
    let where;
    if (/^\d+$/.test(rawChap)) where = `Şu an ${rawChap}. bölümdesin${pctTag}.`;
    else if (rawChap && /\bbölüm\b/iu.test(rawChap)) where = `Şu an ${rawChap} konumundasın${pctTag}.`;
    else if (rawChap) where = `Şu an "${rawChap}" bölümündesin${pctTag}.`;
    else if (pctNum) where = `Şu an kitabın %${pctNum} konumundasın.`;
    else where = 'Şu an kayıtlı okuma yerinin ilerisindesin.';
    const savedPart = savedChap ? ` Kayıtlı okuma yerin (${savedChap}) daha geride.` : (rawChap || pctNum ? ' Kayıtlı okuma yerin daha geride.' : '');
    const confirmLabel = pctNum ? `Buradan devam et · %${pctNum}` : 'Buradan devam et';
    const toast = /^\d+$/.test(rawChap) ? `${rawChap}. bölümden devam ediliyor.`
      : rawChap ? `${rawChap} konumundan devam ediliyor.`
      : pctNum ? `%${pctNum} konumundan devam ediliyor.`
      : 'Konum güncellendi.';
    return { text: where + savedPart, confirmLabel, stayLabel: 'Kayıtlı yerde kal', toast };
  }

  return {
    NARRATOR_ID, CAST_VERSION, DEFAULT_SPEED, FEMALE_VOICES, MALE_VOICES,
    NARRATOR_FILLERS, CHARACTER_FILLERS, CASUAL_FILLERS,
    normalizeGender, voiceMeta, isCasualQuestion, fillerPoolFor, isSecondPersonQuestion,
    clampSpeed, pickCast, mergeCast, buildCastPrompt, parseCast, buildQuestionsPrompt, parseQuestions,
    buildChatPrompt, getCharacterStyle, nextState, classifyError, sanitizeThread, searchThreads,
    greetingText, pickFiller, tokenizeSpeechWords, spokenWordCount, formatJumpNotice,
  };
});
