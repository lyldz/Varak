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
  const CAST_VERSION = 4;
  const DEFAULT_SPEED = 1;
  const DEFAULT_VOICE = 'Kore';
  const VOICE_STORE_VERSION = 1;
  const VOICE_SOURCES = Object.freeze(['manual', 'auto', 'legacy']);
  const VOICE_SOURCE_RANK = Object.freeze({ legacy: 1, auto: 2, manual: 3 });
  const MAX_VOICE_STORE_ENTRIES = 200;
  const MAX_VOICE_ID_LEN = 100;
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
  const PROFILE_VALUES = Object.freeze({
    gender: ['f', 'm', 'u'],
    age: ['cocuk', 'genc', 'orta', 'olgun', 'yasli'],
    pitch: ['ince', 'orta', 'kalin'],
    tone: ['sakin', 'sicak', 'enerjik', 'net', 'bilgilendirici', 'neseli'],
    style: ['akici', 'dogal', 'resmi', 'hikayeci'],
  });
  const POV_VALUES = Object.freeze(['first', 'third-limited', 'third-omniscient']);
  const AGE_ORDER = PROFILE_VALUES.age;
  const PITCH_ORDER = PROFILE_VALUES.pitch;

  // 30 resmi Gemini sesi: cinsiyet resmi havuzlardan, diğer alanlar VOICE_TONES etiketleriyle tutarlı sabit profildir.
  const VOICE_CATALOG = Object.freeze({
    Achernar: { gender: 'f', age: 'genc', pitch: 'orta', tone: 'sicak', style: 'akici' },
    Achird: { gender: 'm', age: 'orta', pitch: 'orta', tone: 'sicak', style: 'dogal' },
    Algenib: { gender: 'm', age: 'olgun', pitch: 'kalin', tone: 'net', style: 'resmi' },
    Algieba: { gender: 'm', age: 'orta', pitch: 'orta', tone: 'sakin', style: 'akici' },
    Alnilam: { gender: 'm', age: 'olgun', pitch: 'kalin', tone: 'net', style: 'resmi' },
    Aoede: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'neseli', style: 'akici' },
    Autonoe: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'enerjik', style: 'dogal' },
    Callirrhoe: { gender: 'f', age: 'orta', pitch: 'orta', tone: 'sakin', style: 'dogal' },
    Charon: { gender: 'm', age: 'olgun', pitch: 'kalin', tone: 'bilgilendirici', style: 'hikayeci' },
    Despina: { gender: 'f', age: 'orta', pitch: 'orta', tone: 'sakin', style: 'akici' },
    Enceladus: { gender: 'm', age: 'genc', pitch: 'orta', tone: 'sicak', style: 'hikayeci' },
    Erinome: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'net', style: 'akici' },
    Fenrir: { gender: 'm', age: 'genc', pitch: 'orta', tone: 'enerjik', style: 'dogal' },
    Gacrux: { gender: 'f', age: 'olgun', pitch: 'orta', tone: 'sakin', style: 'hikayeci' },
    Iapetus: { gender: 'm', age: 'orta', pitch: 'orta', tone: 'net', style: 'akici' },
    Kore: { gender: 'f', age: 'orta', pitch: 'orta', tone: 'net', style: 'resmi' },
    Laomedeia: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'neseli', style: 'dogal' },
    Leda: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'sicak', style: 'dogal' },
    Orus: { gender: 'm', age: 'orta', pitch: 'kalin', tone: 'net', style: 'resmi' },
    Puck: { gender: 'm', age: 'genc', pitch: 'orta', tone: 'neseli', style: 'dogal' },
    Pulcherrima: { gender: 'f', age: 'orta', pitch: 'orta', tone: 'net', style: 'resmi' },
    Rasalgethi: { gender: 'm', age: 'orta', pitch: 'orta', tone: 'bilgilendirici', style: 'akici' },
    Sadachbia: { gender: 'm', age: 'genc', pitch: 'orta', tone: 'enerjik', style: 'dogal' },
    Sadaltager: { gender: 'm', age: 'olgun', pitch: 'kalin', tone: 'bilgilendirici', style: 'resmi' },
    Schedar: { gender: 'm', age: 'orta', pitch: 'orta', tone: 'sakin', style: 'hikayeci' },
    Sulafat: { gender: 'f', age: 'orta', pitch: 'orta', tone: 'sicak', style: 'hikayeci' },
    Umbriel: { gender: 'm', age: 'genc', pitch: 'orta', tone: 'sakin', style: 'dogal' },
    Vindemiatrix: { gender: 'f', age: 'orta', pitch: 'orta', tone: 'sicak', style: 'akici' },
    Zephyr: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'enerjik', style: 'akici' },
    Zubenelgenubi: { gender: 'm', age: 'orta', pitch: 'orta', tone: 'sicak', style: 'dogal' },
  });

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

  const isPlainObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const unsafeVoiceKey = k => k === '__proto__' || k === 'prototype' || k === 'constructor';
  function allowedVoiceSet(allowedVoices) {
    if (allowedVoices instanceof Set) return allowedVoices;
    if (Array.isArray(allowedVoices)) return new Set(allowedVoices.filter(x => typeof x === 'string' && x));
    const list = S && Array.isArray(S.TTS_VOICES) ? S.TTS_VOICES : [...FEMALE_VOICES, ...MALE_VOICES];
    return new Set(list);
  }

  function strictGender(value) {
    if (typeof value !== 'string') return '';
    const raw = lower(value).trim();
    if (!raw) return '';
    if (raw === 'u' || raw === 'belirsiz' || raw === 'unknown') return 'u';
    const g = normalizeGender(raw);
    return g === 'f' || g === 'm' ? g : '';
  }

  // Aşama 2 gizli ses profili: yalnız bilinen enum alanları korunur; arayüze/LLM'e geri gönderilmez.
  function sanitizeVoiceProfile(raw) {
    if (!isPlainObject(raw)) return undefined;
    const out = {};
    for (const key of Object.keys(PROFILE_VALUES)) {
      if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
      const value = raw[key];
      if (typeof value !== 'string') continue;
      if (key === 'gender') {
        const gender = strictGender(value);
        if (gender) out.gender = gender;
        continue;
      }
      const clean = lower(value).trim();
      if (PROFILE_VALUES[key].includes(clean)) out[key] = clean;
    }
    return Object.keys(out).length ? out : undefined;
  }

  function sanitizeNarratorMeta(raw) {
    if (!isPlainObject(raw)) return null;
    const out = {};
    const pov = typeof raw.pov === 'string' ? lower(raw.pov).trim() : '';
    if (POV_VALUES.includes(pov)) out.pov = pov;
    const gender = strictGender(raw.gender);
    if (gender) out.gender = gender;
    const leadGender = strictGender(raw.leadGender);
    if (leadGender) out.leadGender = leadGender;
    const profile = sanitizeVoiceProfile(raw.voiceProfile);
    if (profile) out.voiceProfile = profile;
    return Object.keys(out).length ? out : null;
  }

  function sanitizeVoiceEntry(raw, allowed) {
    if (!isPlainObject(raw)) return null;
    const voice = typeof raw.voice === 'string' ? raw.voice.trim() : '';
    if (!voice || !allowed.has(voice)) return null;
    const src = VOICE_SOURCES.includes(raw.src) ? raw.src : 'auto';
    const updatedAt = Number.isFinite(raw.updatedAt) && raw.updatedAt > 0 ? Math.floor(raw.updatedAt) : 0;
    const entry = { voice, src, updatedAt };
    if (raw.gender !== undefined && raw.gender !== null && raw.gender !== '') {
      const gender = normalizeGender(raw.gender);
      if (gender === 'f' || gender === 'm' || gender === 'u') entry.gender = gender;
    }
    const profile = sanitizeVoiceProfile(raw.profile);
    if (profile) entry.profile = profile;
    return entry;
  }

  function sanitizeVoiceStore(raw, allowedVoices) {
    const empty = { v: VOICE_STORE_VERSION, voices: {} };
    if (!isPlainObject(raw)) return empty;
    if (raw.v !== undefined && raw.v !== VOICE_STORE_VERSION) return empty;
    if (!isPlainObject(raw.voices)) return empty;
    const allowed = allowedVoiceSet(allowedVoices);
    const voices = {};
    let count = 0;
    for (const rawKey of Object.keys(raw.voices)) {
      if (count >= MAX_VOICE_STORE_ENTRIES) break;
      const key = typeof rawKey === 'string' ? rawKey.trim() : '';
      if (!key || key.length > MAX_VOICE_ID_LEN || unsafeVoiceKey(key)) continue;
      const entry = sanitizeVoiceEntry(raw.voices[rawKey], allowed);
      if (!entry) continue;
      voices[key] = entry;
      count++;
    }
    return { v: VOICE_STORE_VERSION, voices };
  }

  function resolveVoiceEntry(store, id, allowedVoices) {
    const key = typeof id === 'string' ? id.trim() : '';
    if (!key) return null;
    const clean = sanitizeVoiceStore(store, allowedVoices);
    return clean.voices[key] ? { ...clean.voices[key] } : null;
  }

  function cloneVoiceEntry(entry) {
    return { ...entry, ...(entry.profile ? { profile: { ...entry.profile } } : {}) };
  }

  // Yerel kayıt önceliği: manual > auto > legacy. İki manual kayıtta yeni updatedAt kazanır; eşitlikte yerel korunur.
  function mergeVoiceStores(localRaw, incomingRaw, allowedVoices) {
    const allowed = allowedVoiceSet(allowedVoices);
    const local = sanitizeVoiceStore(localRaw, allowed);
    const incoming = sanitizeVoiceStore(incomingRaw, allowed);
    const voices = {};
    for (const [id, entry] of Object.entries(local.voices)) voices[id] = cloneVoiceEntry(entry);
    for (const [id, entry] of Object.entries(incoming.voices)) {
      const current = voices[id];
      if (!current) { voices[id] = cloneVoiceEntry(entry); continue; }
      const currentRank = VOICE_SOURCE_RANK[current.src] || 0;
      const incomingRank = VOICE_SOURCE_RANK[entry.src] || 0;
      let take = incomingRank > currentRank;
      if (!take && incomingRank === currentRank && entry.src === 'manual') {
        take = (entry.updatedAt || 0) > (current.updatedAt || 0);
      }
      if (take) {
        const next = cloneVoiceEntry(entry);
        if (!next.gender && current.gender) next.gender = current.gender;
        if (!next.profile && current.profile) next.profile = { ...current.profile };
        voices[id] = next;
      }
    }
    return { v: VOICE_STORE_VERSION, voices };
  }

  function voiceUseCounts(used) {
    const counts = new Map();
    const add = voice => {
      if (typeof voice !== 'string') return;
      const name = voice.trim();
      if (!name) return;
      counts.set(name, (counts.get(name) || 0) + 1);
    };
    if (used instanceof Map) for (const [voice, count] of used.entries()) {
      if (Number.isFinite(count) && count > 0) counts.set(voice, count);
    } else if (used instanceof Set) for (const voice of used) add(voice);
    else if (Array.isArray(used)) for (const voice of used) add(voice);
    else if (isPlainObject(used)) for (const [voice, count] of Object.entries(used)) {
      if (Number.isFinite(count) && count > 0) counts.set(voice, count);
    }
    return counts;
  }

  function voiceDistance(profile, info, preferCalm) {
    const p = profile || {};
    const v = info || {};
    let cost = 0;
    if (p.age && v.age) cost += Math.abs(AGE_ORDER.indexOf(p.age) - AGE_ORDER.indexOf(v.age)) * 2;
    if (p.pitch && v.pitch) cost += Math.abs(PITCH_ORDER.indexOf(p.pitch) - PITCH_ORDER.indexOf(v.pitch)) * 2;
    if (p.tone && v.tone) cost += p.tone === v.tone ? 0 : 2;
    if (p.style && v.style) cost += p.style === v.style ? 0 : 1;
    if (preferCalm) {
      if (v.tone === 'sakin') cost -= 2;
      else if (v.tone === 'bilgilendirici' || v.tone === 'net') cost -= 0.5;
      else if (v.tone === 'enerjik' || v.tone === 'neseli') cost += 1.5;
      if (v.style === 'hikayeci') cost -= 1.5;
      else if (v.style === 'resmi' || v.style === 'akici') cost -= 0.5;
    }
    return cost;
  }

  // Deterministik ses eşleştirme: cinsiyet havuzu sabit, kullanılmış seslere büyük ceza,
  // eşitlikte hash(bookId + '|' + id) ile döndürülmüş havuz sırası belirleyicidir.
  function matchVoice(profile, { used = [], gender, bookId = '', id = '', preferCalm = false } = {}) {
    const clean = sanitizeVoiceProfile(profile) || {};
    const poolGender = gender !== undefined && gender !== null && gender !== ''
      ? strictGender(gender)
      : (clean.gender || 'u');
    const g = poolGender === 'f' || poolGender === 'm' ? poolGender : 'u';
    const pool = g === 'f' ? FEMALE_VOICES : g === 'm' ? MALE_VOICES : [...FEMALE_VOICES, ...MALE_VOICES];
    const counts = voiceUseCounts(used);
    const start = hash(String(bookId || '') + '|' + String(id || '')) % pool.length;
    let bestName = pool[start];
    let bestCost = Infinity;
    for (let step = 0; step < pool.length; step++) {
      const name = pool[(start + step) % pool.length];
      const reuse = counts.get(name) || 0;
      const cost = voiceDistance(clean, VOICE_CATALOG[name], !!preferCalm) + reuse * 100;
      if (cost < bestCost) { bestCost = cost; bestName = name; }
    }
    return bestName;
  }

  function castProfileFor(character, meta) {
    if (!character) return undefined;
    const direct = sanitizeVoiceProfile(character.voiceProfile);
    if (direct) return direct;
    const profiles = meta && isPlainObject(meta.profiles) ? meta.profiles : null;
    if (!profiles) return undefined;
    const name = String(character.name || '');
    return sanitizeVoiceProfile(profiles[lower(name)]) || sanitizeVoiceProfile(profiles[name]);
  }

  function fallbackLegacyVoice(bookId, id, gender, allowed) {
    const style = getCharacterStyle(bookId, id, { gender });
    return style && style.voice && allowed.has(style.voice) ? style.voice : '';
  }

  // Var olan kilitleri (manual/auto) ve profilsiz legacy kayıtları korur; yalnız eksikleri veya
  // geçerli profili gelen legacy kayıtları bir kez src:'auto' olarak eşleştirir.
  function resolveCastVoices(bookId, characters, meta, store, fallbackNarratorVoice, allowedVoices) {
    const allowed = allowedVoiceSet(allowedVoices);
    const cleanStore = sanitizeVoiceStore(store, allowed);
    const voices = {};
    for (const [id, entry] of Object.entries(cleanStore.voices)) voices[id] = cloneVoiceEntry(entry);
    const rawCharacters = Array.isArray(characters) ? characters.filter(c => c && typeof c === 'object' && c.id) : [];
    const narratorChar = rawCharacters.find(c => String(c.id) === NARRATOR_ID) || { id: NARRATOR_ID, name: NARRATOR_NAME, gender: 'u' };
    const otherCharacters = rawCharacters.filter(c => String(c.id) !== NARRATOR_ID);
    const narratorMeta = meta && isPlainObject(meta.narrator) ? sanitizeNarratorMeta(meta.narrator) : null;
    const now = Date.now();
    const used = [];
    const profilesById = new Map();
    const charsById = new Map();
    for (const character of otherCharacters) {
      const id = String(character.id).trim();
      if (!id || id === NARRATOR_ID) continue;
      if (charsById.has(id)) continue;
      charsById.set(id, character);
      profilesById.set(id, castProfileFor(character, meta));
    }
    const leadKey = meta && typeof meta.leadKey === 'string' ? lower(meta.leadKey).trim() : '';
    const leadChar = leadKey ? [...charsById.values()].find(c => lower(c.name || '') === leadKey) : null;
    const leadId = leadChar ? String(leadChar.id).trim() : '';
    const pendingAuto = [];

    // 1) Diğer kişiler: kalıcı kilitleri ve profilsiz legacy kayıtları hemen rezerve et.
    for (const [id, character] of charsById.entries()) {
      const profile = profilesById.get(id);
      const existing = voices[id];
      if (existing && (existing.src === 'manual' || existing.src === 'auto')) {
        used.push(existing.voice);
        continue;
      }
      if (existing && existing.src === 'legacy') {
        if (profile) pendingAuto.push({ id, character, profile, existing });
        else used.push(existing.voice);
        continue;
      }
      if (profile) {
        pendingAuto.push({ id, character, profile, existing: null });
        continue;
      }
      const gender = normalizeGender(character.gender);
      const voice = fallbackLegacyVoice(String(bookId || ''), id, character.gender, allowed);
      if (!voice) continue;
      voices[id] = { voice, src: 'legacy', updatedAt: now, ...(gender ? { gender } : {}) };
      used.push(voice);
    }

    // 2) Anlatıcı diğer eşleşmelerden önce çözülür/rezerve edilir.
    const narratorExisting = voices[NARRATOR_ID];
    let narratorNeedsMatch = false;
    if (narratorExisting && (narratorExisting.src === 'manual' || narratorExisting.src === 'auto')) {
      used.push(narratorExisting.voice);
    } else if (narratorExisting && narratorExisting.src === 'legacy') {
      if (narratorMeta) narratorNeedsMatch = true;
      else used.push(narratorExisting.voice);
    } else if (narratorMeta) {
      narratorNeedsMatch = true;
    } else {
      const fallback = typeof fallbackNarratorVoice === 'string' && allowed.has(fallbackNarratorVoice)
        ? fallbackNarratorVoice
        : (allowed.has(DEFAULT_VOICE) ? DEFAULT_VOICE : [...allowed][0] || DEFAULT_VOICE);
      voices[NARRATOR_ID] = { voice: fallback, src: 'legacy', updatedAt: now };
      used.push(fallback);
    }

    if (narratorNeedsMatch && narratorMeta) {
      const pov = narratorMeta.pov || 'third-omniscient';
      const leadProfile = leadChar ? profilesById.get(leadId) : null;
      const leadCharGender = leadChar ? normalizeGender(leadChar.gender) : 'u';
      const leadGender = narratorMeta.leadGender === 'f' || narratorMeta.leadGender === 'm'
        ? narratorMeta.leadGender
        : ((leadProfile && (leadProfile.gender === 'f' || leadProfile.gender === 'm')) ? leadProfile.gender : leadCharGender);
      const ownProfile = sanitizeVoiceProfile(narratorMeta.voiceProfile) || {};
      let effective = { ...ownProfile };
      const explicitGender = narratorMeta.gender === 'f' || narratorMeta.gender === 'm' ? narratorMeta.gender : '';
      const profileGender = ownProfile.gender === 'f' || ownProfile.gender === 'm' ? ownProfile.gender : '';
      let desiredGender = explicitGender || profileGender || 'u';
      if (pov === 'first' || pov === 'third-limited') {
        if (leadProfile) effective = { ...leadProfile, ...effective };
        const leadPick = [narratorMeta.leadGender, leadProfile && leadProfile.gender, leadCharGender, narratorMeta.gender]
          .find(g => g === 'f' || g === 'm');
        desiredGender = leadPick || 'u';
        if (leadGender === 'f' || leadGender === 'm') desiredGender = leadGender;
      } else if (desiredGender !== 'f' && desiredGender !== 'm') {
        // third-omniscient / varsayılan: narrator.gender ve profil cinsiyeti belirsizse ana kahramanın cinsiyetini izle.
        const leadPick = [narratorMeta.leadGender, leadProfile && leadProfile.gender, leadCharGender, narratorMeta.gender]
          .find(g => g === 'f' || g === 'm');
        desiredGender = leadPick || 'u';
        if (leadGender === 'f' || leadGender === 'm') desiredGender = leadGender;
      }
      effective = { ...effective, ...(desiredGender === 'f' || desiredGender === 'm' ? { gender: desiredGender } : {}) };
      const assigned = matchVoice(effective, {
        used, gender: desiredGender, bookId: String(bookId || ''), id: NARRATOR_ID, preferCalm: true,
      });
      const storedProfile = sanitizeVoiceProfile(effective);
      voices[NARRATOR_ID] = {
        voice: assigned,
        src: 'auto',
        updatedAt: now,
        ...(desiredGender ? { gender: desiredGender } : {}),
        ...(storedProfile ? { profile: storedProfile } : {}),
      };
      used.push(assigned);
    }

    // 3) Profile sahip legacy/yeni kişiler Anlatıcı'dan sonra eşleştirilir; Anlatıcı sesi artık kullanılmış sayılır.
    for (const item of pendingAuto) {
      const profile = sanitizeVoiceProfile(item.profile) || {};
      const charGender = normalizeGender(item.character.gender);
      const desiredGender = profile.gender === 'f' || profile.gender === 'm'
        ? profile.gender
        : (charGender === 'f' || charGender === 'm' ? charGender : 'u');
      const assigned = matchVoice(profile, {
        used, gender: desiredGender, bookId: String(bookId || ''), id: item.id, preferCalm: false,
      });
      const storedProfile = sanitizeVoiceProfile(profile);
      voices[item.id] = {
        voice: assigned,
        src: 'auto',
        updatedAt: now,
        ...(desiredGender ? { gender: desiredGender } : {}),
        ...(storedProfile ? { profile: storedProfile } : {}),
      };
      used.push(assigned);
    }

    return sanitizeVoiceStore({ v: VOICE_STORE_VERSION, voices }, allowed);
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
  const GENDER_HINT = `
Ses eşleştirmesi için gizli bir ses profili ekle; bu alanlar okura gösterilmez, yalnız konuşma tonunu eşleştirmek için kullanılır. Yalnız okunan metne dayan; olay, gelecek, kimlik veya spoiler bilgisi yazma.
Her kişi nesnesine metinden anlaşılan "gender": "f" (kadın), "m" (erkek) veya "u" (belirsiz) ve "voiceProfile": {"gender":"f|m|u","age":"cocuk|genc|orta|olgun|yasli","pitch":"ince|orta|kalin","tone":"sakin|sicak|enerjik|net|bilgilendirici|neseli","style":"akici|dogal|resmi|hikayeci"} alanlarını ekle.
Varak Dinle yanıtı YALNIZCA tek bir JSON nesnesi olmalıdır: {"list":[...],"narrator":{...}}. Önceki JSON dizi biçimi talimatı bu istek için geçersizdir; düz dizi veya başka bir üst düzey biçim döndürme.
"narrator" nesnesi kitap düzeyinde anlatıcıyı tanımlar:
- "pov": "first" (1. tekil şahıs, "ben" anlatımı), "third-limited" (3. tekil şahıs, ana kahramanın gözünden) veya "third-omniscient" (3. tekil şahıs, her şeyi bilen/genel anlatım).
- "leadGender": ana kahramanın cinsiyeti ("f", "m" veya belirsizse "u"); birden çok ana karakter varsa hikâyeyi taşıyan asıl lideri seç.
- "gender": anlatıcının kendi sesi metinde açıkça belirgin bir cinsiyet taşıyorsa "f" veya "m"; belirsizse "u". Ana kahramanın cinsiyetini buraya kopyalama; o yalnızca "leadGender" alanındadır.
- "voiceProfile": anlatıcının sakin/dengeli ses tarifi; aynı enumlarla (gender, age, pitch, tone, style) doldur; olay veya kimlik bilgisi içermez.
Düz dizi biçimi yalnız istemci ayrıştırıcısında geriye uyum için desteklenir; model yanıtı her zaman {"list":[...],"narrator":{...}} nesnesi olmalıdır. "list" içindeki her öğe yukarıdaki kişi alanlarını taşır. "greet" 1-2 kısa tam cümle ve en çok 160 karakter olsun.`;

  function castPromptText(text) {
    if (typeof text !== 'string') return text;
    let out = text.replace(
      'JSON dizi döndür; sırayla önce',
      'Yanıtı tek bir JSON nesnesi olarak döndür: {"list":[...],"narrator":{...}}. "list" içinde sırayla önce',
    );
    out = out.replace(
      'Yanıtı {"list": [...]} biçiminde geçerli bir JSON nesnesi olarak döndür.',
      'Yanıtı {"list":[...],"narrator":{...}} biçiminde geçerli bir JSON nesnesi olarak döndür.',
    );
    return out + GENDER_HINT;
  }

  function buildCastPrompt(opts) {
    const req = A.buildCastRequest(opts);
    if (req?.body?.messages?.length) {
      const last = req.body.messages[req.body.messages.length - 1];
      if (typeof last?.content === 'string') last.content = castPromptText(last.content);
    } else if (req?.body?.contents?.length) {
      const last = req.body.contents[req.body.contents.length - 1];
      const part = last?.parts?.[last.parts.length - 1];
      if (typeof part?.text === 'string') part.text = castPromptText(part.text);
    }
    return req;
  }

  function parseCast(text) {
    const base = A.parseCast(text);
    const genders = new Map();
    const profiles = new Map();
    try {
      const raw = JSON.parse(String(text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
      const arr = Array.isArray(raw) ? raw : (Array.isArray(raw?.list) ? raw.list : []);
      for (const item of arr) {
        if (!item || typeof item !== 'object') continue;
        const key = lower(item.name || '');
        if (!key) continue;
        if (!genders.has(key)) genders.set(key, normalizeGender(item.gender));
        const profile = sanitizeVoiceProfile(item.voiceProfile);
        if (profile && !profiles.has(key)) profiles.set(key, profile);
      }
    } catch {}
    return base.map(p => {
      const key = lower(p.name);
      const profile = profiles.get(key);
      return { ...p, gender: genders.get(key) || normalizeGender(p.gender), ...(profile ? { voiceProfile: profile } : {}) };
    });
  }

  function parseCastMeta(text) {
    const out = { narrator: null, profiles: {}, leadKey: '' };
    let raw;
    try { raw = JSON.parse(String(text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '')); }
    catch { return out; }
    const list = Array.isArray(raw)
      ? raw
      : (isPlainObject(raw) && Array.isArray(raw.list)
        ? raw.list
        : (isPlainObject(raw) ? Object.values(raw).find(Array.isArray) || [] : []));
    for (const item of Array.isArray(list) ? list : []) {
      if (!isPlainObject(item)) continue;
      const key = lower(item.name || '');
      if (!key) continue;
      const profile = sanitizeVoiceProfile(item.voiceProfile);
      if (profile && !out.profiles[key]) out.profiles[key] = profile;
      if (!out.leadKey && item.lead === true) out.leadKey = key;
    }
    if (isPlainObject(raw) && isPlainObject(raw.narrator)) out.narrator = sanitizeNarratorMeta(raw.narrator);
    return out;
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

  function cleanAliases(rawList, ownName) {
    const own = lower(ownName).trim();
    const seen = new Set(own ? [own] : []);
    const out = [];
    for (const raw of Array.isArray(rawList) ? rawList : []) {
      const a = line(raw, 60);
      const key = lower(a);
      if (!a || key.length < 2 || seen.has(key)) continue;
      seen.add(key);
      out.push(a);
      if (out.length >= 6) break;
    }
    return out;
  }

  function pickCast(list, bookText) {
    const items = Array.isArray(list) ? list.filter(p => p && typeof p === 'object' && p.name) : [];
    const genders = new Map();
    const aliasesMap = new Map();
    const profilesMap = new Map();
    for (const item of items) {
      const key = lower(item.name);
      if (!genders.has(key)) genders.set(key, normalizeGender(item.gender));
      if (!profilesMap.has(key)) {
        const profile = sanitizeVoiceProfile(item.voiceProfile);
        if (profile) profilesMap.set(key, profile);
      }
      const existing = aliasesMap.get(key) || [];
      const merged = cleanAliases([...existing, ...(Array.isArray(item.aliases) ? item.aliases : [])], item.name);
      if (merged.length) aliasesMap.set(key, merged);
    }
    const mapPerson = p => {
      const qs = cleanQuestionList(p.qs || p.questions, { narrator: false, limit: 3 });
      const aliases = cleanAliases([...(aliasesMap.get(lower(p.name)) || []), ...(Array.isArray(p.aliases) ? p.aliases : [])], p.name);
      const key = lower(p.name);
      const profile = sanitizeVoiceProfile(p.voiceProfile) || profilesMap.get(key);
      return {
        id: characterId(p.name),
        name: p.name,
        greet: p.greet || '',
        gender: genders.get(key) || normalizeGender(p.gender),
        ...(aliases.length ? { aliases } : {}),
        ...(qs.length ? { qs } : {}),
        ...(p.nick ? { nick: true } : {}),
        ...(profile ? { voiceProfile: profile } : {}),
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
    const previousById = new Map();
    for (const item of Array.isArray(prev) ? prev : []) {
      if (item && item.id && item.id !== NARRATOR_ID && !previousById.has(item.id)) previousById.set(item.id, item);
    }
    const pushItem = (item, fromPrevious = false) => {
      if (!item || !item.id || item.id === NARRATOR_ID || seen.has(item.id)) return;
      const previous = fromPrevious ? null : previousById.get(item.id);
      if (out.length > MAX_CHARACTERS) return;
      seen.add(item.id);
      const qs = cleanQuestionList(item.qs || item.questions, { narrator: false, limit: 3 });
      const aliases = cleanAliases(item.aliases, item.name);
      const newGender = normalizeGender(item.gender);
      const gender = newGender !== 'u' ? newGender : (previous ? normalizeGender(previous.gender) : 'u');
      const profile = sanitizeVoiceProfile(item.voiceProfile) || (previous ? sanitizeVoiceProfile(previous.voiceProfile) : undefined);
      out.push({
        id: item.id,
        name: item.name,
        greet: item.greet || '',
        gender,
        ...(aliases.length ? { aliases } : {}),
        ...(qs.length ? { qs } : {}),
        ...(item.nick ? { nick: true } : {}),
        ...(profile ? { voiceProfile: profile } : {}),
      });
    };
    for (const item of Array.isArray(next) ? next : []) pushItem(item);
    for (const item of Array.isArray(prev) ? prev : []) pushItem(item, true);
    return out;
  }

  /* ---------- Sistem talimatları ---------- */
  const COMMON = `- Cevabın yüksek sesle okunacak: düz konuşma dili, Türkçe; normalde 2–4 kısa cümleyle doğal ve özlü konuş (okur açıkça detay ya da özet isterse biraz daha uzun olabilir); başlık, liste, yıldız, emoji ve sahne yönergesi yok.
- Önce sorulan soruya doğrudan ve somut cevap ver; slogan, genel geçer edebiyat veya boş dolgu cümleleriyle dolanma.
- "Görevin/rolün/fonksiyonun nedir?", "kimsin?" ya da "bu sahnede ne yapıyorsun?" gibi sorularda karakterin sesini koruyarak (Anlatıcı'da 3. şahısla) kitaptaki somut unvanını, görevini, aldığı sorumluluğu ve şu anki eylemini açıkça söyle.
- Konuşulan kelime ses benzerliğinden dolayı hafif bozuk ya da anlamsız gelirse bağlamdan ve konuşulan kişiden asıl soruyu çıkarıp doğrudan ona cevap ver (ör. karakterle konuşurken kendisine yönelik rol/görev sorusu gibi); gerçekten anlaşılamıyorsa tek kısa cümleyle soruyu tekrar etmesini iste, asla uydurma yapma.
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
  const SENTENCE_ABBR = new Set(['dr', 'prof', 'doç', 'sn', 'av', 'mr', 'mrs', 'ms', 'st', 'vb', 'vs', 'örn']);

  function trimSentence(text, max = 280) {
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    const limit = Math.max(20, Math.floor(Number(max) || 280));
    if (clean.length <= limit) return clean;
    const head = clean.slice(0, limit);
    let lastEnd = -1;
    for (const m of head.matchAll(/([.!?…]+)["”’')]*?(?=\s|$)/gu)) {
      if (m[1] === '.') {
        const prevWord = head.slice(Math.max(0, m.index - 16), m.index).match(/[\p{L}]+$/u)?.[0];
        if (prevWord && (prevWord.length === 1 || SENTENCE_ABBR.has(lower(prevWord)))) continue;
      }
      lastEnd = m.index + m[0].length;
    }
    if (lastEnd >= Math.min(24, Math.floor(limit * 0.25))) {
      return head.slice(0, lastEnd).trim();
    }
    // Tam cümle sonu yoksa kelime ortasından koparmadan son tam kelime sınırından kes.
    const nextChar = clean[limit] || '';
    let cut = /\s/.test(nextChar) ? head.trimEnd() : head;
    if (!/\s/.test(nextChar)) {
      const sp = head.lastIndexOf(' ');
      if (sp > 0) cut = head.slice(0, sp);
    }
    cut = cut.replace(/[\s,;:—–-]+$/, '').trim();
    if (!cut) cut = head.trim();
    return /[.!?…]$/.test(cut) ? cut : cut + '…';
  }

  function greetingText(character) {
    if (isNarrator(character)) return NARRATOR_GREETING;
    const greet = trimSentence(character.greet, 280);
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

  function castContextLine(cast) {
    if (!Array.isArray(cast) || !cast.length) return '';
    const parts = [];
    const seen = new Set();
    for (const p of cast) {
      if (!p || isNarrator(p)) continue;
      const name = line(p.name, 60);
      if (!name || lower(name) === lower(NARRATOR_NAME) || seen.has(lower(name))) continue;
      seen.add(lower(name));
      const aliases = cleanAliases(p.aliases, name).slice(0, 3);
      parts.push(aliases.length ? `${name} (${aliases.join(', ')})` : name);
      if (parts.length >= MAX_CHARACTERS) break;
    }
    if (!parts.length) return '';
    return `\n(Okunan kısımdaki başlıca kişiler: ${parts.join(', ')}.)`;
  }

  function buildChatPrompt({ character, question, chapter, history, cast, ...rest }) {
    const req = A.buildRequest({
      ...rest, history, chapter: '', who: '', story: false,
      question: roleLine(character) + chapterLine(chapter) + castContextLine(cast) + '\n' + line(question, MAX_Q),
    });
    const system = isNarrator(character) ? NARRATOR_SYSTEM : characterSystem(line(character.name, 60), character.nick);
    if (req.body.messages) req.body.messages[0].content = system;
    else req.body.systemInstruction = { parts: [{ text: system }] };
    return req;
  }

  /* ---------- Ses algılama ipuçları, n-best seçimi ve Gemini STT istemi ---------- */
  const MAX_STT_HINTS = 40;
  const STT_EMPTY_RE = /^(?:[\s.,…!?-]+|\(?(?:sessizlik|boş|konuşma yok|gürültü|nefes|silence|none|empty)\)?|\[(?:sessizlik|boş|konuşma yok|silence|inaudible)\])$/iu;

  function buildSttHints({ title, chapter, cast } = {}) {
    const out = [];
    const seen = new Set([lower(NARRATOR_NAME)]);
    const push = raw => {
      if (out.length >= MAX_STT_HINTS) return;
      const clean = line(raw, 60);
      const key = lower(clean);
      if (!clean || key.length < 2 || seen.has(key)) return;
      seen.add(key);
      out.push(clean);
    };
    const pushParts = raw => {
      const tokens = String(raw || '').replace(/[^\p{L}\p{N}'’.-]+/gu, ' ').split(/\s+/).filter(Boolean);
      for (const tok of tokens) {
        const bare = tok.replace(/^['’.-]+|['’.-]+$/g, '');
        if (bare.length >= 3 && !HONORIFIC.has(lower(bare))) push(bare);
      }
    };
    for (const p of Array.isArray(cast) ? cast : []) {
      if (!p || isNarrator(p)) continue;
      const name = typeof p === 'string' ? p : p.name;
      if (!name || lower(name) === lower(NARRATOR_NAME)) continue;
      push(name);
      const aliases = Array.isArray(p.aliases) ? p.aliases : [];
      for (const alias of aliases) push(alias);
      pushParts(name);
      for (const alias of aliases) pushParts(alias);
    }
    if (title) push(title);
    if (chapter && /\p{L}/u.test(String(chapter))) push(chapter);
    return out;
  }

  function levenshtein(a, b) {
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    let prev = new Array(n + 1);
    let curr = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      curr[0] = i;
      const ca = a.charCodeAt(i - 1);
      for (let j = 1; j <= n; j++) {
        const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
        curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      }
      const tmp = prev; prev = curr; curr = tmp;
    }
    return prev[n];
  }

  function textSimilarity(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const maxLen = Math.max(a.length, b.length);
    return maxLen ? Math.max(0, 1 - levenshtein(a, b) / maxLen) : 0;
  }

  function hintMatchScore(normText, normHints) {
    if (!normText || !normHints.length) return 0;
    const padded = ' ' + normText + ' ';
    const words = normText.split(' ').filter(Boolean);
    let score = 0;
    let hits = 0;
    for (const h of normHints) {
      let matched = padded.includes(' ' + h + ' ');
      if (!matched && !h.includes(' ') && h.length >= 4) {
        matched = words.some(w => w.startsWith(h) && w.length <= h.length + 4);
      }
      if (matched) {
        hits++;
        if (h.length > score) score = h.length;
      }
    }
    return hits ? score + Math.min(hits - 1, 3) * 0.5 : 0;
  }

  function pickBestTranscript(results, scores, hints) {
    const list = (Array.isArray(results) ? results : [])
      .map((item, idx) => ({
        text: String(item || '').replace(/\s+/g, ' ').trim(),
        score: Array.isArray(scores) && Number.isFinite(Number(scores[idx])) ? Number(scores[idx]) : -1,
        idx,
      }))
      .filter(c => c.text);
    if (!list.length) return '';
    if (list.length === 1) return list[0].text;
    const top = list[0];
    const normHints = [...new Set((Array.isArray(hints) ? hints : [])
      .map(cmpText)
      .filter(h => h.length >= 3 && h !== lower(NARRATOR_NAME)))];
    if (!normHints.length) return top.text;

    const topNorm = cmpText(top.text);
    const topHint = hintMatchScore(topNorm, normHints);
    let best = top;
    let bestRank = topHint;

    for (let i = 1; i < list.length; i++) {
      const cand = list[i];
      const candNorm = cmpText(cand.text);
      const hScore = hintMatchScore(candNorm, normHints);
      if (hScore <= topHint) continue;
      // Güven skoru verildiyse aşırı düşük güvenli adayı atla
      if (top.score > 0 && cand.score > 0 && (cand.score < 0.35 || cand.score < top.score - 0.35)) continue;
      // Top-1 ile makul yakınlık şartı: alakasız cümleleri seçme
      const sim = textSimilarity(topNorm, candNorm);
      if (sim < 0.55) continue;
      const rank = hScore + sim * 2;
      if (rank > bestRank) {
        best = cand;
        bestRank = rank;
      }
    }
    return best.text;
  }

  function buildSttPrompt({ title, chapter, character, hints } = {}) {
    const ctx = [];
    if (title) ctx.push(`Kitap: "${line(title, 80)}"`);
    if (chapter && /\p{L}/u.test(String(chapter))) ctx.push(`Bölüm: "${line(chapter, 60)}"`);
    if (character && !isNarrator(character) && character.name) ctx.push(`Konuşulan kişi: ${line(character.name, 60)}`);
    const hintList = (Array.isArray(hints) ? hints : []).map(h => line(h, 60)).filter(Boolean).slice(0, MAX_STT_HINTS);
    if (hintList.length) ctx.push(`Geçebilecek özel adlar ve kavramlar: ${hintList.join(', ')}`);
    const ctxBlock = ctx.length ? `\nBağlam:\n- ${ctx.join('\n- ')}` : '';
    return `Bu ses kaydını Türkçe olarak yazıya dök.${ctxBlock}\nYalnızca kullanıcının gerçekten söylediği Türkçe cümleyi harfiyen yaz; kısık veya hafif boğuk konuşmayı bağlamdan dikkatle çöz, tahminle cümle uydurma, tırnak veya açıklama ekleme. Konuşma yoksa boş döndür.`;
  }

  function cleanSttTranscript(text) {
    let s = String(text ?? '').replace(/```[\s\S]*?```/g, m => m.replace(/```[a-z]*\s*|\s*```/gi, '')).replace(/\s+/g, ' ').trim();
    s = s.replace(/^["“”'‘’]+/, '').replace(/["“”'‘’]+$/, '').trim();
    if (!s || STT_EMPTY_RE.test(s)) return '';
    return s.slice(0, MAX_Q);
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
  const CLASSES = new Set(['mic-denied', 'mic-unsupported', 'mic-busy', 'audio-unavailable', 'stt-fallback', 'stt-quota', 'stt-network', 'no-speech', 'offline', 'no-config', 'auth', 'quota', 'tts-quota', 'tts-network', 'no-text', 'network']);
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
  let sessionThreadSeq = 0;

  function createSessionThreadId(bookId, characterId, stamp) {
    const b = line(bookId, 120);
    const who = line(characterId, 80) || NARRATOR_ID;
    const ts = Number.isFinite(Number(stamp)) && Number(stamp) > 0 ? Math.floor(Number(stamp)) : Date.now();
    const seq = (++sessionThreadSeq).toString(36);
    return `${b}|${who}|${ts}-${seq}`;
  }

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
    NARRATOR_ID, CAST_VERSION, DEFAULT_SPEED, FEMALE_VOICES, MALE_VOICES, VOICE_STORE_VERSION,
    PROFILE_VALUES, POV_VALUES, VOICE_CATALOG,
    NARRATOR_FILLERS, CHARACTER_FILLERS, CASUAL_FILLERS,
    normalizeGender, voiceMeta, sanitizeVoiceProfile, sanitizeNarratorMeta, sanitizeVoiceStore, resolveVoiceEntry, mergeVoiceStores,
    matchVoice, resolveCastVoices,
    isCasualQuestion, fillerPoolFor, isSecondPersonQuestion,
    clampSpeed, pickCast, mergeCast, buildCastPrompt, parseCast, parseCastMeta, buildQuestionsPrompt, parseQuestions,
    buildChatPrompt, getCharacterStyle, nextState, classifyError, createSessionThreadId, sanitizeThread, searchThreads,
    greetingText, trimSentence, pickFiller, tokenizeSpeechWords, spokenWordCount, formatJumpNotice,
    buildSttHints, pickBestTranscript, buildSttPrompt, cleanSttTranscript,
  };
});
