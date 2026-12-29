/* Varak Dinle'nin dış dünyası: okunan metin, AI, Gemini TTS, ses çalma, mikrofon ve sohbet deposu.
   Bütün bağımlılıklar `root` üzerinden alınır (testler sahtesini verir). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.VarakListenNet = factory(root);
})(typeof self !== 'undefined' ? self : globalThis, function (root) {
  'use strict';

  const AI_TIMEOUT_MS = 90000;
  const NATIVE_REPLY_MS = 8000;
  const MIC_TIMEOUT_MS = 120000; // izin penceresi de bu süreye girer
  const STT_TIMEOUT_MS = 15000;
  const STT_MODEL = 'gemini-3.5-flash-lite';
  const STT_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/';
  const STT_DEVICE_COOLDOWN_MS = 60000;
  const NATIVE_ID_BASE = 1000000; // tts.js ve wipe.js aynı köprüde küçük kimlik kullanır
  const MESSAGES = {
    'mic-denied': 'Mikrofon izni verilmedi.',
    'mic-unsupported': 'Bu cihazda konuşma tanıma desteklenmiyor.',
    'mic-busy': 'Mikrofon şu an kullanılamıyor.',
    'audio-unavailable': 'Ses kaydı başlatılamadı.',
    'stt-fallback': 'Akıllı algılama ulaşılamadı, telefon mikrofonu kullanıldı.',
    'stt-quota': 'Akıllı algılama kotası doldu.',
    'stt-network': 'Ses çözümlenemedi.',
    'no-speech': 'Konuşma algılanmadı.',
    offline: 'İnternet bağlantısı yok.',
    'no-config': 'Önce yapay zekâ bağlantısını ve sesli okuma anahtarını ayarla.',
    auth: 'Anahtar ya da erişim kodu kabul edilmedi.',
    quota: 'Yapay zekâ kullanım sınırı doldu.',
    'tts-quota': 'Gemini ses kotası doldu.',
    'tts-network': 'Ses üretilemedi.',
    'no-text': 'Burada henüz okunmuş metin yok.',
    network: 'Cevap alınamadı. Tekrar dene.',
  };

  const core = () => root.VarakListenCore;
  const aiCore = () => root.VarakAskCore;
  const aborted = () => new DOMException('İptal edildi.', 'AbortError');
  const offline = () => root.navigator?.onLine === false;

  // Dışarı yalnız sınıf ve sabit/bilinen ileti çıkar; anahtar ya da uzak metin taşınmaz.
  function failure(code, message) {
    const error = new Error(message || MESSAGES[code] || MESSAGES.network);
    error.code = code;
    return error;
  }
  function normalize(error, source) {
    if (error?.name === 'AbortError') return error;
    const code = offline() && !String(error?.code || '').startsWith('mic-') ? 'offline'
      : core().classifyError(source ? { code: error?.code, kind: error?.kind, source } : error);
    // ask-core iletileri Türkçe ve güvenlidir; TTS için kendi iletimiz kullanılır.
    return failure(code, error?.kind ? error.message : '');
  }

  // Dış sinyal ve isteğe bağlı süre sınırı tek sinyale bağlanır.
  function linked(signal, ms) {
    const control = new AbortController();
    const forward = () => control.abort(signal.reason);
    if (signal?.aborted) forward();
    else signal?.addEventListener('abort', forward, { once: true });
    const timer = ms ? setTimeout(() => control.abort(new DOMException('Zaman aşımı', 'TimeoutError')), ms) : 0;
    return {
      control, signal: control.signal,
      done() { clearTimeout(timer); signal?.removeEventListener('abort', forward); },
    };
  }

  function prefs() {
    let raw = {};
    try { raw = JSON.parse(root.localStorage?.getItem('varak.prefs') || '{}') || {}; } catch {}
    return root.VarakSettings.sanitizePrefs({ ...raw, ...root.VarakListenHost?.getPrefs?.() });
  }

  /* ---------- Okunan yere kadar metin ----------
     ask.js'in collect + guard kurallarının salt okunur karşılığı: okuma izleri ask.js'e aittir, burada yazılmaz. */
  let books = null;

  async function sectionData(fv, i, toc) {
    let data = books.sections.get(i);
    if (data) return data;
    data = { text: '', marks: [] };
    const section = fv.sectionLinear(i) ? await fv.askSection(i) : null;
    if (section) {
      data.text = section.text;
      const marks = [];
      for (const item of toc) {
        const target = item.href && fv.resolveHref(item.href);
        const label = String(item.label || '').replace(/­/g, '').replace(/\s+/g, ' ').trim();
        if (target && target.index === i && label) marks.push({ offset: section.offsetOfAnchor(target.anchor), label });
      }
      for (const mark of marks.sort((a, b) => a.offset - b.offset)) {
        if (data.marks[data.marks.length - 1]?.offset !== mark.offset) data.marks.push(mark);
      }
    }
    books.sections.set(i, data);
    return data;
  }

  const stored = key => {
    try { return JSON.parse(root.localStorage.getItem(key)); } catch { return null; }
  };
  const validMark = m => (m && m.s >= 0 && m.o >= 0 ? m : null);
  const maxMark = (a, b) => (!a ? b : !b ? a : (a.s > b.s || (a.s === b.s && a.o >= b.o)) ? a : b);
  const LISTEN_READ_PREFIX = 'varak.listenRead.';
  const LISTEN_STORY_PREFIX = 'varak.listenStoryRead.';

  function readListenMark(bookId, story, storyKey) {
    if (!bookId) return null;
    if (story) {
      const map = stored(LISTEN_STORY_PREFIX + bookId);
      return map && typeof map === 'object' ? validMark(map[storyKey]) : null;
    }
    return validMark(stored(LISTEN_READ_PREFIX + bookId));
  }

  function writeListenMark(bookId, mark, story, storyKey) {
    const clean = validMark(mark);
    if (!bookId || !clean) return null;
    const prev = readListenMark(bookId, story, storyKey);
    const next = maxMark(prev, { s: Math.floor(clean.s), o: Math.floor(clean.o) });
    try {
      if (story) {
        const map = stored(LISTEN_STORY_PREFIX + bookId);
        const obj = map && typeof map === 'object' ? { ...map } : {};
        obj[storyKey || ''] = next;
        root.localStorage?.setItem(LISTEN_STORY_PREFIX + bookId, JSON.stringify(obj));
      } else {
        root.localStorage?.setItem(LISTEN_READ_PREFIX + bookId, JSON.stringify(next));
      }
      if (!prev || next.s > prev.s || (next.s === prev.s && next.o > prev.o)) {
        root.localStorage?.removeItem?.(CAST_CACHE_PREFIX + bookId);
      }
    } catch {}
    return next;
  }

  function isStory(cur) {
    let mode = '';
    try { mode = root.localStorage.getItem('varak.askMode.' + cur.id); } catch {}
    if (mode === 'story' || mode === 'novel') return mode === 'story';
    return aiCore().detectStoryBook(cur).story;
  }

  async function collectReadContext() {
    const host = root.VarakAskHost, A = aiCore();
    const fv = host?.getFv?.(), cur = host?.getCur?.();
    if (!fv || !cur) throw failure('no-text');
    if (books?.fv !== fv) books = { fv, sections: new Map() };
    const location = host.getLocation?.() || {};
    let cfi = host.getView?.()?.cfi || location.cfi || '';
    let index = cfi ? fv.cfiSectionIndex(cfi) : -1;
    const saved = cur.cfi || '';
    if (A.useSavedPlace({
      hasSaved: saved && saved !== cfi, shownLinear: index >= 0 && fv.sectionLinear(index),
      peekingNote: index === host.noteSection?.(),
    })) { cfi = saved; index = fv.cfiSectionIndex(cfi); }
    const live = index >= 0 && fv.sectionLinear(index) ? await fv.askSection(index) : null;
    if (!live) throw failure('no-text');
    const start = live.offsetOfCfi(cfi, false);
    let end = live.offsetOfCfi(cfi, true);
    const toc = host.getToc?.() || [];
    const sections = [];
    for (let i = 0; i <= index; i++) sections.push(await sectionData(fv, i, toc));

    const story = isStory(cur);
    let from = A.chapterStart(sections, index, start + 2);
    const storyFrom = from || { sec: index, offset: 0, label: '' };
    const storyKey = !story ? '' : from ? from.sec + ':' + from.offset : 'sec:' + index;
    const liveIndex = index;
    const liveEnd = end;
    const liveChapter = (story ? storyFrom.label : from?.label) || '';
    const livePct = typeof location.pct === 'number' && Number.isFinite(location.pct) ? location.pct : 0;
    let clipped = false;
    let jump = null;
    if (host.cfg().warn) {
      // Okuyucunun kayıtlı/senkronlu yeri (cur.cfi), askRead2 ve Varak Dinle'de onaylanan en ileri sınır esas alınır;
      // böylece KOSync/yedek/yeni kurulumda eski askRead2 yüzünden kitap kapak/künyeye kırpılmaz.
      let savedMark = null;
      if (saved) {
        const savedIdx = fv.cfiSectionIndex(saved);
        if (savedIdx >= 0 && fv.sectionLinear(savedIdx)) {
          const savedSec = savedIdx === index ? live : await fv.askSection(savedIdx);
          if (savedSec) savedMark = { s: savedIdx, o: savedSec.offsetOfCfi(saved, true) };
        }
      }
      const read = story ? validMark(stored('varak.askStoryRead.' + cur.id)?.[storyKey]) : validMark(stored('varak.askRead2.' + cur.id));
      const listenMark = readListenMark(cur.id, story, storyKey);
      const trustedSaved = story ? (savedMark && savedMark.s >= storyFrom.sec ? savedMark : null) : savedMark;
      const mark = maxMark(maxMark(read, listenMark), trustedSaved) || (story ? { s: storyFrom.sec, o: storyFrom.offset } : { s: 0, o: 0 });
      const beyond = index > mark.s || (index === mark.s && end > mark.o);
      if (beyond && (index - mark.s > 12 || A.gapAhead(sections.slice(mark.s, index + 1), mark.o, start) > A.SLACK_AHEAD)) {
        clipped = true;
        index = mark.s;
        end = mark.o;
        if (!story) from = A.chapterStart(sections.slice(0, index + 1), index, end);
        const savedChapter = (story ? storyFrom.label : from?.label) || '';
        jump = {
          bookId: cur.id, s: liveIndex, o: liveEnd,
          chapter: liveChapter, pct: livePct, savedChapter,
          story, storyKey,
        };
      }
    }
    const upTo = sections.slice(0, index + 1);
    let text = story ? (index >= storyFrom.sec ? A.chapterSlice(upTo, storyFrom, end) : '') : A.joinBook(upTo, end);
    if (clipped && text.trim().length < 200) text = ''; // yalnız kapak/başlık: okunmuş sayılmaz
    if (!text.trim()) {
      const err = failure('no-text');
      if (jump) err.jump = jump;
      throw err;
    }
    const safePct = clipped ? (typeof cur.pct === 'number' && Number.isFinite(cur.pct) ? cur.pct : 0) : livePct;
    return {
      bookId: cur.id, title: cur.title || '', text, readLen: text.length, clipped, story, storyKey,
      chapter: (story ? storyFrom.label : from?.label) || '', pct: safePct,
      ...(jump ? { jump } : {}),
    };
  }

  async function confirmJump(jump) {
    const cur = root.VarakAskHost?.getCur?.();
    const bookId = (jump && jump.bookId) || cur?.id || '';
    if (!bookId || !jump || !validMark(jump)) throw failure('no-text');
    writeListenMark(bookId, { s: jump.s, o: jump.o }, !!jump.story, jump.storyKey || '');
    return collectReadContext();
  }

  /* ---------- Yapay zekâ ---------- */
  async function aiCall(signal, context, build) {
    const cfg = root.VarakAskHost?.cfg?.();
    if (!cfg?.key) throw failure('no-config');
    if (offline()) throw failure('offline');
    const link = linked(signal, AI_TIMEOUT_MS);
    try {
      if (link.signal.aborted) throw aborted();
      const ctx = context || await collectReadContext();
      if (link.signal.aborted) throw aborted();
      const A = aiCore();
      const request = build({
        provider: cfg.provider, base: cfg.base, model: cfg.model, thinking: cfg.think,
        bookText: A.clipBook(ctx.text, cfg.provider), chapter: ctx.chapter,
      }, ctx);
      const text = await A.send(root.fetch.bind(root), cfg.key, !!cfg.base, request, link.signal, cfg.provider);
      return { text, request, context: ctx };
    } catch (error) {
      if (error?.name === 'AbortError' || signal?.aborted) throw aborted();
      throw normalize(error);
    } finally {
      link.done();
    }
  }

  const VOICE_STORE_PREFIX = 'varak.listenVoices.';
  const CAST_CACHE_PREFIX = 'varak.listenCast.';

  function voicePool() {
    const S = root.VarakSettings;
    if (S && Array.isArray(S.TTS_VOICES) && S.TTS_VOICES.length) return S.TTS_VOICES;
    const C = core();
    if (C && Array.isArray(C.FEMALE_VOICES) && Array.isArray(C.MALE_VOICES)) return [...C.FEMALE_VOICES, ...C.MALE_VOICES];
    return [];
  }

  function sanitizeVoiceStore(raw, allowed = voicePool()) {
    const C = core();
    if (C && typeof C.sanitizeVoiceStore === 'function') return C.sanitizeVoiceStore(raw, allowed);
    return { v: 1, voices: {} };
  }

  function resolveVoiceEntry(store, id) {
    const C = core();
    if (C && typeof C.resolveVoiceEntry === 'function') return C.resolveVoiceEntry(store, id, voicePool());
    const key = typeof id === 'string' ? id.trim() : '';
    const entry = store && store.voices ? store.voices[key] : null;
    return entry && typeof entry.voice === 'string' && voicePool().includes(entry.voice) ? { ...entry } : null;
  }

  function normalizeGenderValue(value) {
    const C = core();
    if (C && typeof C.normalizeGender === 'function') return C.normalizeGender(value);
    const g = String(value || '').toLocaleLowerCase('tr');
    return g === 'f' || g === 'female' || g === 'kadın' || g === 'kadin' ? 'f' : (g === 'm' || g === 'male' || g === 'erkek' ? 'm' : 'u');
  }

  function sanitizeProfileValue(raw) {
    const C = core();
    if (C && typeof C.sanitizeVoiceProfile === 'function') return C.sanitizeVoiceProfile(raw);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : undefined;
  }

  function readVoiceStore(bookId) {
    const id = typeof bookId === 'string' ? bookId.trim() : '';
    if (!id) return sanitizeVoiceStore(null);
    return sanitizeVoiceStore(stored(VOICE_STORE_PREFIX + id));
  }

  function writeVoiceStore(bookId, raw) {
    const id = typeof bookId === 'string' ? bookId.trim() : '';
    const clean = sanitizeVoiceStore(raw);
    if (!id) return clean;
    try {
      if (Object.keys(clean.voices).length) root.localStorage?.setItem(VOICE_STORE_PREFIX + id, JSON.stringify(clean));
      else root.localStorage?.removeItem?.(VOICE_STORE_PREFIX + id);
    } catch {}
    return clean;
  }

  function setLockedVoice(bookId, characterId, voice, options = {}) {
    const id = typeof bookId === 'string' ? bookId.trim() : '';
    const who = typeof characterId === 'string' ? characterId.trim() : '';
    const name = typeof voice === 'string' ? voice.trim() : '';
    const pool = voicePool();
    const store = readVoiceStore(id);
    if (!id || !who || !name || !pool.includes(name)) return store;
    const previous = store.voices[who] || {};
    const src = ['manual', 'auto', 'legacy'].includes(options.src) ? options.src : 'manual';
    const updatedAt = Number.isFinite(options.updatedAt) && options.updatedAt > 0 ? Math.floor(options.updatedAt) : Date.now();
    const entry = {
      voice: name, src, updatedAt,
      ...(previous.gender ? { gender: previous.gender } : {}),
      ...(previous.profile ? { profile: previous.profile } : {}),
    };
    if (options.gender !== undefined && options.gender !== null && options.gender !== '') {
      const C = core();
      entry.gender = C && typeof C.normalizeGender === 'function' ? C.normalizeGender(options.gender) : String(options.gender);
    }
    if (options.profile && typeof options.profile === 'object') entry.profile = options.profile;
    const clean = sanitizeVoiceStore({ v: 1, voices: { ...store.voices, [who]: entry } });
    return writeVoiceStore(id, clean);
  }

  function resetLockedVoice(bookId, characterId) {
    const id = typeof bookId === 'string' ? bookId.trim() : '';
    const who = typeof characterId === 'string' ? characterId.trim() : '';
    if (!id || !who) return readVoiceStore(id);
    const C = core();
    const pool = voicePool();
    const store = readVoiceStore(id);
    const previous = store.voices[who] || null;
    const cache = readCastCacheEntry(id);
    const cacheChars = cache && Array.isArray(cache.characters) ? cache.characters : [];
    const meta = cache ? castCacheMeta(cache) : { narrator: null, profiles: {}, leadKey: '' };
    const next = sanitizeVoiceStore({
      v: 1,
      voices: Object.fromEntries(Object.entries(store.voices).filter(([key]) => key !== who)),
    });
    const narratorId = C && C.NARRATOR_ID ? C.NARRATOR_ID : 'narrator';
    const previousProfile = sanitizeProfileValue(previous && previous.profile);
    const targetChar = cacheChars.find(c => c && c.id === who) || null;

    if (who === narratorId) {
      const hasMeta = !!(meta.narrator && Object.keys(meta.narrator).length);
      if (hasMeta && C && typeof C.resolveCastVoices === 'function') {
        const characters = cacheChars.some(c => c && c.id === narratorId)
          ? cacheChars
          : [{ id: narratorId, name: (C && C.NARRATOR_NAME) || 'Anlatıcı', gender: 'u' }, ...cacheChars];
        const resolved = C.resolveCastVoices(id, characters, meta, next, prefs().listenVoice, pool);
        if (resolved && resolved.voices && resolved.voices[who]) return writeVoiceStore(id, resolved);
      }
      if (previousProfile && C && typeof C.matchVoice === 'function') {
        const used = [];
        for (const [key, entry] of Object.entries(next.voices)) if (key !== who) used.push(entry.voice);
        const gender = previousProfile.gender === 'f' || previousProfile.gender === 'm' ? previousProfile.gender : 'u';
        const voice = C.matchVoice(previousProfile, { used, gender, bookId: id, id: who, preferCalm: true });
        next.voices[who] = {
          voice, src: 'auto', updatedAt: Date.now(),
          ...(gender ? { gender } : {}), profile: previousProfile,
        };
        return writeVoiceStore(id, next);
      }
      const pref = prefs().listenVoice;
      const fallback = typeof pref === 'string' && pool.includes(pref)
        ? pref
        : (pool.includes('Kore') ? 'Kore' : pool[0]);
      if (fallback) next.voices[who] = {
        voice: fallback, src: 'legacy', updatedAt: Date.now(),
        ...(previous && previous.gender ? { gender: previous.gender } : {}),
      };
      return writeVoiceStore(id, next);
    }

    const targetProfile = sanitizeProfileValue(targetChar && targetChar.voiceProfile) || previousProfile;
    if (targetProfile && C && typeof C.matchVoice === 'function') {
      const used = [];
      for (const [key, entry] of Object.entries(next.voices)) if (key !== who) used.push(entry.voice);
      const charGender = normalizeGenderValue(targetChar ? targetChar.gender : (previous && previous.gender));
      const gender = targetProfile.gender === 'f' || targetProfile.gender === 'm'
        ? targetProfile.gender
        : (charGender === 'f' || charGender === 'm' ? charGender : 'u');
      const voice = C.matchVoice(targetProfile, { used, gender, bookId: id, id: who, preferCalm: false });
      next.voices[who] = {
        voice, src: 'auto', updatedAt: Date.now(),
        ...(gender ? { gender } : {}), profile: targetProfile,
      };
      return writeVoiceStore(id, next);
    }

    const gender = normalizeGenderValue(targetChar ? targetChar.gender : (previous && previous.gender));
    let fallback = '';
    if (C && typeof C.getCharacterStyle === 'function') fallback = C.getCharacterStyle(id, who, { gender }).voice || '';
    if (fallback && pool.includes(fallback)) {
      next.voices[who] = { voice: fallback, src: 'legacy', updatedAt: Date.now(), ...(gender ? { gender } : {}) };
    }
    return writeVoiceStore(id, next);
  }

  // Aşama 1: eksik kalan her kişi için eski deterministik sesi src:'legacy' olarak tohumla.
  // Store'u yazmadan hemen önce yeniden okur; mevcut kilitleri (özellikle manual) asla ezmez.
  function ensureLegacyLocks(bookId, characters, now = Date.now()) {
    const id = typeof bookId === 'string' ? bookId.trim() : '';
    if (!id || !Array.isArray(characters)) return readVoiceStore(id);
    const store = readVoiceStore(id);
    const pool = voicePool();
    let changed = false;
    for (const character of characters) {
      if (!character || !character.id) continue;
      const who = String(character.id).trim();
      if (!who || Object.prototype.hasOwnProperty.call(store.voices, who)) continue;
      const C = core();
      let voice = '';
      if (who === (C && C.NARRATOR_ID ? C.NARRATOR_ID : 'narrator')) {
        const pref = prefs().listenVoice;
        voice = typeof pref === 'string' && pool.includes(pref) ? pref : '';
        if (!voice && C && typeof C.getCharacterStyle === 'function') voice = C.getCharacterStyle(id, who, {}).voice || '';
      } else if (C && typeof C.getCharacterStyle === 'function') {
        voice = C.getCharacterStyle(id, who, { gender: character.gender }).voice || '';
      }
      if (!voice || !pool.includes(voice)) continue;
      const entry = { voice, src: 'legacy', updatedAt: now };
      if (typeof character.gender === 'string' && character.gender) {
        entry.gender = C && typeof C.normalizeGender === 'function' ? C.normalizeGender(character.gender) : character.gender;
      }
      store.voices[who] = entry;
      changed = true;
    }
    return changed ? writeVoiceStore(id, store) : store;
  }

  const styled = (bookId, character) => {
    const { voiceProfile, ...publicCharacter } = character || {};
    const locked = resolveVoiceEntry(readVoiceStore(bookId), character.id);
    const style = core().getCharacterStyle(bookId, character.id, {
      narratorVoice: locked ? locked.voice : prefs().listenVoice,
      gender: character.gender,
    });
    return { ...publicCharacter, ...style, ...(locked ? { voice: locked.voice } : {}) };
  };

  function readCastCacheEntry(bookId) {
    const raw = stored(CAST_CACHE_PREFIX + bookId);
    const ver = core().CAST_VERSION || 4;
    if (!raw || raw.v !== ver || !Array.isArray(raw.characters) || !raw.characters.length) return null;
    return raw;
  }

  function castCacheMeta(raw) {
    const characters = raw && Array.isArray(raw.characters) ? raw.characters : [];
    const profiles = {};
    for (const character of characters) {
      if (!character || !character.name) continue;
      const profile = sanitizeProfileValue(character.voiceProfile);
      if (profile) profiles[String(character.name).toLocaleLowerCase('tr')] = profile;
    }
    return {
      narrator: raw && raw.narrator ? raw.narrator : null,
      leadKey: raw && typeof raw.leadKey === 'string' ? raw.leadKey : '',
      profiles,
    };
  }

  function applyVoiceResolution(bookId, characters, meta) {
    const C = core();
    const current = readVoiceStore(bookId);
    if (C && typeof C.resolveCastVoices === 'function') {
      const resolved = C.resolveCastVoices(bookId, characters, meta, current, prefs().listenVoice, voicePool());
      return writeVoiceStore(bookId, resolved);
    }
    return ensureLegacyLocks(bookId, characters);
  }

  function isCastCacheFresh(raw, ctx) {
    if (!raw || !ctx) return false;
    // Uzun kitapta yalnız 1 karakterlik (Anlatıcı + 1 kişi) seyrek önbelleği kilitleme.
    if (raw.characters.length <= 2 && ctx.readLen > 12000) return false;
    if (raw.chapter && ctx.chapter && raw.chapter !== ctx.chapter) return false;
    if (Number.isFinite(raw.pct) && Number.isFinite(ctx.pct) && Math.abs(ctx.pct - raw.pct) >= 0.05) return false;
    const delta = Math.abs((ctx.readLen || 0) - (raw.n || 0));
    if (delta > Math.max(2500, (raw.n || 0) * 0.05)) return false;
    return true;
  }

  function writeCastCache(bookId, ctx, characters, meta) {
    try {
      const narratorMeta = meta && meta.narrator ? meta.narrator : null;
      const leadKey = meta && typeof meta.leadKey === 'string' ? meta.leadKey : '';
      root.localStorage?.setItem(CAST_CACHE_PREFIX + bookId, JSON.stringify({
        v: core().CAST_VERSION || 4,
        n: ctx.readLen || 0,
        pct: Number.isFinite(ctx.pct) ? ctx.pct : 0,
        chapter: ctx.chapter || '',
        ...(narratorMeta ? { narrator: narratorMeta } : {}),
        ...(leadKey ? { leadKey } : {}),
        characters: characters.map(({ id, name, greet, gender, nick, qs, aliases, voiceProfile }) => ({
          id, name, greet: greet || '', gender: gender || 'u',
          ...(Array.isArray(aliases) && aliases.length ? { aliases: aliases.slice(0, 6) } : {}),
          ...(Array.isArray(qs) && qs.length ? { qs: qs.slice(0, 3) } : {}),
          ...(nick ? { nick: true } : {}),
          ...(sanitizeProfileValue(voiceProfile) ? { voiceProfile: sanitizeProfileValue(voiceProfile) } : {}),
        })),
      }));
    } catch {}
  }

  function castResult(ctx, prev, force, result) {
    const { bookId, text } = result.context;
    let characters;
    try { characters = core().pickCast(core().parseCast(result.text), text); }
    catch { throw failure('network', 'Kişiler çıkarılamadı. Tekrar dene.'); }
    const parsedMeta = typeof core().parseCastMeta === 'function'
      ? core().parseCastMeta(result.text)
      : { narrator: null, profiles: {}, leadKey: '' };
    // İleri okuma sırasında mevcut bilinen karakterleri koruyarak yenilerle birleştir (geriye dönünce ileri spoiler sızmasın).
    if (!force && prev && (result.context.readLen || 0) >= (prev.n || 0) && typeof core().mergeCast === 'function') {
      characters = core().mergeCast(prev.characters, characters);
    }
    const meta = {
      narrator: parsedMeta.narrator || (prev && prev.narrator) || null,
      leadKey: parsedMeta.leadKey || (prev && prev.leadKey) || '',
      profiles: { ...(prev ? castCacheMeta(prev).profiles : {}), ...(parsedMeta.profiles || {}) },
    };
    writeCastCache(bookId, result.context, characters, meta);
    applyVoiceResolution(bookId, characters, meta);
    return { characters: characters.map(c => styled(bookId, c)), context: result.context };
  }

  async function fetchCast({ context, signal, force = false } = {}) {
    const ctx = (!force && context) ? context : await collectReadContext();
    const prev = readCastCacheEntry(ctx.bookId);
    if (!force && prev && isCastCacheFresh(prev, ctx)) {
      applyVoiceResolution(ctx.bookId, prev.characters, castCacheMeta(prev));
      return { characters: prev.characters.map(c => styled(ctx.bookId, c)), context: ctx, cached: true };
    }
    const cfg = root.VarakAskHost?.cfg?.() || {};
    const live = prefs().listenMode === 'live';
    const keys = await readGeminiTtsKeys();
    const directAvailable = directGeminiAvailable(keys);
    const build = opts => core().buildCastPrompt(opts);
    const direct = async () => castResult(ctx, prev, force, await runDirectAi({ context: ctx, signal, keys, build }));
    // Canlı modda ya da Varak'a Sor anahtarı yoksa/reddedildiyse doğrudan AI Studio anahtarlarıyla çek.
    if (directAvailable && (live || !cfg.key)) return direct();
    try {
      return castResult(ctx, prev, force, await aiCall(signal, ctx, build));
    } catch (error) {
      if (directAvailable && !signal?.aborted && error?.name !== 'AbortError'
          && (error?.code === 'auth' || error?.code === 'no-config')) {
        return direct();
      }
      throw error;
    }
  }

  function parseQuestionList(text, count, character) {
    const isNarr = !character || character.id === core().NARRATOR_ID;
    try { return core().parseQuestions(text, count, { narrator: isNarr }); }
    catch (error) { throw failure('network', error.message); }
  }

  async function fetchQuestions({ character, context, signal } = {}) {
    const cfg = root.VarakAskHost?.cfg?.() || {};
    const live = prefs().listenMode === 'live';
    const keys = await readGeminiTtsKeys();
    const directAvailable = directGeminiAvailable(keys);
    const build = (opts, ctx) => core().buildQuestionsPrompt({ ...opts, character, pct: ctx.pct });
    const direct = async () => {
      const result = await runDirectAi({ context, signal, keys, build });
      const questions = parseQuestionList(result.text, result.request.count, character);
      return { questions, context: result.context, ...(result.fallbackUsed ? { fallbackUsed: true } : {}) };
    };
    // Canlı modda ya da Varak'a Sor anahtarı yoksa doğrudan AI Studio anahtarlarıyla soru çek.
    if (directAvailable && (live || !cfg.key)) return direct();
    try {
      const result = await aiCall(signal, context, build);
      return { questions: parseQuestionList(result.text, result.request.count, character), context: result.context };
    } catch (error) {
      if (directAvailable && !signal?.aborted && error?.name !== 'AbortError'
          && (error?.code === 'auth' || error?.code === 'no-config')) {
        return direct();
      }
      throw error;
    }
  }

  async function askCharacter({ character, question, history, cast, context, signal } = {}) {
    if (!String(question || '').trim()) throw failure('no-speech');
    const cfg = root.VarakAskHost?.cfg?.() || {};
    const live = prefs().listenMode === 'live';
    const keys = await readGeminiTtsKeys();
    const directAvailable = directGeminiAvailable(keys);
    const build = (opts, ctx) => core().buildChatPrompt({
      ...opts, character, question, cast, history: aiCore().usableHistory(history, ctx.readLen),
    });
    const finish = result => ({
      answer: result.text, readLen: result.context.readLen, chapter: result.context.chapter, context: result.context,
    });
    if (directAvailable && (live || !cfg.key)) return finish(await runDirectAi({ context, signal, keys, build }));
    try {
      return finish(await aiCall(signal, context, build));
    } catch (error) {
      if (directAvailable && !signal?.aborted && error?.name !== 'AbortError'
          && (error?.code === 'auth' || error?.code === 'no-config')) {
        return finish(await runDirectAi({ context, signal, keys, build }));
      }
      throw error;
    }
  }

  /* ---------- Android ses köprüsü (TtsSamplePlayer) ---------- */
  const audioBridge = () => (typeof root.VarakTtsNative?.postMessage === 'function' ? root.VarakTtsNative : null);
  let nativeId = NATIVE_ID_BASE;
  let nativeListening = null;
  const replies = new Map();
  let playing = null; // { id, finish(event) }
  let lastHapticDiag = null;

  function safeDiagCode(raw, fallback = 'err') {
    const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    return /^[a-z0-9_-]{1,24}$/.test(value) ? value : fallback;
  }

  function nativeRequest(op, fields = {}, id = ++nativeId) {
    const bridge = audioBridge();
    if (!bridge) return Promise.resolve({ ok: false, source: 'none', reason: 'no_bridge' });
    if (nativeListening !== bridge) {
      bridge.addEventListener('message', event => {
        try {
          const message = JSON.parse(event.data);
          replies.get(message.id)?.(message);
        } catch {}
      });
      nativeListening = bridge;
    }
    return new Promise(resolve => {
      const finish = res => { clearTimeout(timer); replies.delete(id); resolve(res); };
      const timer = setTimeout(() => finish({ ok: false, source: 'view', reason: 'timeout' }), NATIVE_REPLY_MS);
      replies.set(id, finish);
      try { bridge.postMessage(JSON.stringify({ id, op, ...fields })); }
      catch { finish({ ok: false, source: 'view', reason: 'err' }); }
    });
  }

  function nativeCall(op, fields = {}, id = ++nativeId) {
    return nativeRequest(op, fields, id).then(res => res?.ok === true);
  }

  function onNativeEvent(event) {
    if (event && playing && event.id === playing.id) playing.finish(event);
  }

  function fallbackWebHaptic() {
    try {
      if (typeof root.navigator?.vibrate === 'function') {
        return !!root.navigator.vibrate(45);
      }
    } catch {}
    return false;
  }

  function getHapticDiag() {
    return {
      bridge: !!audioBridge(),
      last: lastHapticDiag ? { ...lastHapticDiag } : null,
    };
  }

  function triggerHaptic() {
    const bridge = audioBridge();
    if (bridge) {
      return nativeRequest('haptic').then(
        res => {
          const ok = res?.ok === true;
          const source = safeDiagCode(res?.source, 'view');
          const reason = safeDiagCode(res?.reason, ok ? 'ok' : 'err');
          lastHapticDiag = { ok, source, reason, bridge: true };
          return ok;
        },
        () => {
          lastHapticDiag = { ok: false, source: 'view', reason: 'err', bridge: true };
          return false;
        },
      );
    }
    const hasWeb = typeof root.navigator?.vibrate === 'function';
    const ok = hasWeb ? fallbackWebHaptic() : false;
    lastHapticDiag = { ok, source: hasWeb ? 'web' : 'none', reason: 'no_bridge', bridge: false };
    return ok;
  }

  function wavDurationMs(bytes, speed, fallbackText = '') {
    const rate = Math.max(0.5, Math.min(2, Number(speed) || 1));
    if (bytes && bytes.length >= 44
        && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
        && bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const byteRate = view.getUint32(28, true);
      let dataBytes = bytes.length - 44;
      for (let off = 12; off + 8 <= bytes.length;) {
        const size = view.getUint32(off + 4, true);
        if (bytes[off] === 0x64 && bytes[off + 1] === 0x61 && bytes[off + 2] === 0x74 && bytes[off + 3] === 0x61) {
          dataBytes = Math.min(size, bytes.length - off - 8);
          break;
        }
        off += 8 + size + (size % 2);
      }
      if (byteRate > 0 && dataBytes > 0) return Math.max(1, Math.round((dataBytes / byteRate) * 1000 / rate));
    }
    return Math.max(400, Math.round(String(fallbackText || '').length * 65 / rate));
  }

  async function playNative(blob, speed, signal, { onPlay, fallbackText } = {}) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (signal.aborted) throw aborted();
    const durationMs = wavDurationMs(bytes, speed, fallbackText);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
    const id = ++nativeId;
    let timer = 0, onAbort;
    try {
      await new Promise((resolve, reject) => {
        onAbort = () => { void nativeCall('stop'); reject(aborted()); };
        signal.addEventListener('abort', onAbort, { once: true });
        playing = {
          id,
          finish(event) {
            if (event.interrupted) reject(aborted()); // uygulama arka plana geçti ya da ses odağı gitti
            else if (event.type === 'ended') resolve();
            else reject(failure('tts-network', 'Ses oynatılamadı.'));
          },
        };
        // Olay hiç gelmezse (16 kHz varsayımıyla en uzun süre) oturum asılı kalmasın.
        timer = setTimeout(() => reject(failure('tts-network', 'Ses oynatılamadı.')), bytes.length / 32000 / speed * 1000 + 15000);
        nativeCall('play', { rate: speed, audio: btoa(binary) }, id).then(ok => {
          if (!ok) reject(failure('tts-network', 'Ses oynatılamadı.'));
          else onPlay?.(durationMs);
        });
      });
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (playing?.id === id) playing = null;
    }
  }

  async function playWeb(blob, speed, signal, { onPlay, fallbackText } = {}) {
    let durationMs = Math.max(400, Math.round(String(fallbackText || '').length * 65 / (speed || 1)));
    try {
      if (typeof blob?.arrayBuffer === 'function') {
        durationMs = wavDurationMs(new Uint8Array(await blob.arrayBuffer()), speed, fallbackText);
      }
    } catch {}
    if (signal.aborted) throw aborted();
    const url = root.URL.createObjectURL(blob);
    const audio = new root.Audio(url);
    let onAbort;
    try {
      audio.playbackRate = speed;
      await new Promise((resolve, reject) => {
        onAbort = () => reject(aborted());
        signal.addEventListener('abort', onAbort, { once: true });
        audio.onended = () => resolve();
        audio.onerror = () => reject(failure('tts-network', 'Ses oynatılamadı.'));
        Promise.resolve(audio.play()).then(
          () => onPlay?.(Number.isFinite(audio.duration) && audio.duration > 0 ? Math.round(audio.duration * 1000 / speed) : durationMs),
          () => reject(failure('tts-network', 'Ses başlatılamadı.')),
        );
      });
    } finally {
      signal.removeEventListener('abort', onAbort);
      audio.onended = audio.onerror = null;
      try { audio.pause(); } catch {}
      root.URL.revokeObjectURL(url);
    }
  }

  /* ---------- Gemini TTS ---------- */
  let ttsClient = null;
  let ttsCache = null;
  let splitChunks = null;
  let speaking = null;
  const clipMem = new Map(); // 0 ms bellek katmanı (IndexedDB okuma gecikmesini ortadan kaldırır)
  const pendingClips = new Map(); // aynı klip için eşzamanlı mükerrer TTS isteğini önler
  const CLIP_IDX_KEY = 'varak.listenClipIdx';
  const clipKey = id => JSON.stringify([id.bookId, id.chapterId, id.model, id.voice, id.chunkHash, id.languageCode]);

  function readClipIndex() {
    const raw = stored(CLIP_IDX_KEY);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  }
  function noteClipCached(voice, text) {
    if (!voice || !text) return;
    try {
      const idx = readClipIndex();
      const list = Array.isArray(idx[voice]) ? idx[voice].filter(x => x !== text) : [];
      list.push(text);
      idx[voice] = list.slice(-30);
      root.localStorage?.setItem(CLIP_IDX_KEY, JSON.stringify(idx));
    } catch {}
  }
  function getCachedClipTexts(voice) {
    const target = voice || prefs().listenVoice;
    const out = new Set();
    const idx = readClipIndex();
    if (Array.isArray(idx[target])) for (const t of idx[target]) if (typeof t === 'string') out.add(t);
    for (const k of clipMem.keys()) {
      try {
        const parsed = JSON.parse(k);
        if (parsed[3] === target && typeof parsed[4] === 'string') out.add(parsed[4]);
      } catch {}
    }
    return [...out];
  }

  async function client() {
    if (!ttsClient) {
      const Tts = root.VarakTtsCore || await import('./tts-core.js');
      ttsClient ||= Tts.createGeminiTtsClient({
        getKeys: () => root.VarakTts.getKeys(),
        fetchImpl: (...args) => root.fetch(...args),
      });
      if (!ttsCache && typeof Tts.createTtsAudioCache === 'function') {
        ttsCache = Tts.createTtsAudioCache({ indexedDB: root.indexedDB });
      }
      splitChunks = Tts.splitTtsChunks;
    }
    return ttsClient;
  }

  function stopSpeaking() {
    speaking?.abort();
    speaking = null;
  }

  async function readCachedClip(identity) {
    if (!identity) return null;
    const key = clipKey(identity);
    if (clipMem.has(key)) return clipMem.get(key);
    if (!ttsCache) return null;
    try {
      const hit = await ttsCache.get(identity);
      if (hit) clipMem.set(key, hit);
      return hit;
    } catch { return null; }
  }
  async function writeCachedClip(identity, audio) {
    if (!identity || !audio) return;
    const key = clipKey(identity);
    if (clipMem.size >= 48) clipMem.delete(clipMem.keys().next().value);
    clipMem.set(key, audio);
    noteClipCached(identity.voice, identity.chunkHash);
    if (!ttsCache) return;
    try { await ttsCache.put(identity, audio); } catch {}
  }

  // Uzun cevaplarda ilk cümleyi hızlı başlatıp kalanı paralel sentezle (düşük ilk-ses gecikmesi).
  function splitForFastStart(clean, cacheKey) {
    if (cacheKey || clean.length <= 200) return splitChunks(clean, { minChars: 120, maxChars: 600 });
    const match = clean.slice(0, 190).match(/^(.{35,}?[.!?…]["”’')]*)\s+(.+)$/s);
    if (match) {
      const head = match[1].trim();
      const tail = clean.slice(head.length).trim();
      if (head && tail) return [head, ...splitChunks(tail, { minChars: 100, maxChars: 380 })];
    }
    return splitChunks(clean, { minChars: 100, maxChars: 380 });
  }

  function buildClipCacheId(cacheKey, options, targetVoice, clean) {
    if (!cacheKey) return null;
    return {
      bookId: String(cacheKey.bookId || '_listen'),
      chapterId: String(cacheKey.kind || 'clip') + ':' + String(cacheKey.characterId || ''),
      model: options.ttsModel,
      voice: targetVoice,
      chunkHash: clean,
      languageCode: 'tr-TR',
    };
  }

  async function synthesizeCached(gemini, chunk, cacheId, options, targetVoice, signal) {
    if (cacheId) {
      const hit = await readCachedClip(cacheId);
      if (hit) return { audio: hit, fallbackUsed: false, cached: true };
      const k = clipKey(cacheId);
      if (pendingClips.has(k)) {
        const shared = await pendingClips.get(k);
        if (signal?.aborted) throw aborted();
        return { audio: shared.audio, fallbackUsed: !!shared.fallbackUsed, cached: false };
      }
      const run = (async () => {
        const res = await gemini.synthesize({
          text: chunk, model: options.ttsModel, voice: targetVoice,
          autoFallback: options.ttsAutoFallback, languageCode: 'tr-TR', signal,
        });
        if (res?.audio) await writeCachedClip(cacheId, res.audio);
        return res;
      })();
      pendingClips.set(k, run);
      run.finally(() => { if (pendingClips.get(k) === run) pendingClips.delete(k); }).catch(() => {});
      const res = await run;
      return { ...res, cached: false };
    }
    const res = await gemini.synthesize({
      text: chunk, model: options.ttsModel, voice: targetVoice,
      autoFallback: options.ttsAutoFallback, languageCode: 'tr-TR', signal,
    });
    return { ...res, cached: false };
  }

  async function preloadClip({ text, voice, signal, cacheKey } = {}) {
    const clean = String(text || '').replace(/[*_#`>]+/g, ' ').replace(/[^\S\n]+/g, ' ').trim();
    if (!clean || !cacheKey || offline()) return { cached: false };
    const link = linked(signal);
    try {
      const gemini = await client();
      if (link.signal.aborted) return { cached: false };
      const options = prefs();
      const targetVoice = voice || options.listenVoice;
      const cacheId = buildClipCacheId(cacheKey, options, targetVoice, clean);
      const hit = await readCachedClip(cacheId);
      if (hit) return { cached: true };
      await synthesizeCached(gemini, clean, cacheId, options, targetVoice, link.signal);
      return { cached: false, preloaded: true };
    } catch {
      return { cached: false };
    } finally {
      link.done();
    }
  }

  async function speakText({ text, voice, speed, signal, cacheKey, keepPlayingUntilReady = false, onStart, onChunk } = {}) {
    if (!keepPlayingUntilReady) stopSpeaking();
    const clean = String(text || '').replace(/[*_#`>]+/g, ' ').replace(/[^\S\n]+/g, ' ').trim();
    if (!clean) throw failure('no-text', 'Okunacak metin yok.');
    const link = linked(signal);
    if (!keepPlayingUntilReady) speaking = link.control;
    try {
      const gemini = await client();
      if (link.signal.aborted) throw aborted();
      const options = prefs();
      const targetVoice = voice || options.listenVoice;
      const rate = core().clampSpeed(speed ?? options.listenSpeed);
      const chunks = splitForFastStart(clean, cacheKey);
      const cacheId = chunks.length === 1 ? buildClipCacheId(cacheKey, options, targetVoice, clean) : null;
      const startSynth = chunk => {
        const pending = synthesizeCached(gemini, chunk, cacheId, options, targetVoice, link.signal);
        pending.catch(() => {}); // önden istenen parça, beklenmeden iptal edilebilir
        return pending;
      };
      // İlk parça başlarken sonraki en çok 2 parça paralel ön-hazırlanır (geçişte sıfır sessizlik).
      const prefetched = new Map();
      const ensurePrefetch = idx => {
        if (idx < chunks.length && !prefetched.has(idx)) prefetched.set(idx, startSynth(chunks[idx]));
      };
      let fallbackUsed = false;
      let cached = false;
      ensurePrefetch(0);
      for (let i = 0; i < chunks.length; i++) {
        const result = await prefetched.get(i);
        prefetched.delete(i);
        if (link.signal.aborted) throw aborted();
        if (i === 0 && keepPlayingUntilReady) {
          stopSpeaking();
          speaking = link.control;
        }
        fallbackUsed ||= !!result.fallbackUsed;
        cached ||= !!result.cached;
        ensurePrefetch(i + 1);
        ensurePrefetch(i + 2);
        if (i === 0) onStart?.({ fallbackUsed, cached, totalChunks: chunks.length });
        await (audioBridge() ? playNative : playWeb)(result.audio, rate, link.signal, {
          fallbackText: chunks[i],
          onPlay: durationMs => onChunk?.({ index: i, total: chunks.length, text: chunks[i], durationMs }),
        });
      }
      return cacheKey ? { fallbackUsed, cached } : { fallbackUsed };
    } catch (error) {
      if (error?.name === 'AbortError' || link.signal.aborted) throw aborted();
      throw error?.code === 'tts-network' ? error : normalize(error, 'tts');
    } finally {
      link.control.abort(); // bekleyen ön istek iptal edilir
      link.done();
      if (speaking === link.control) speaking = null;
    }
  }

  /* ---------- Gemini Ses Algılama (STT — doğrudan Google AI Studio anahtarları) ---------- */
  let sttKeyPair;
  let sttPrimaryBlockedUntil = 0;
  let sttDeviceCooldownUntil = 0;

  const cleanKey = value => (typeof value === 'string' ? value.trim() : '');

  function sttRejectionCode(status, apiError) {
    const details = Array.isArray(apiError?.details) ? apiError.details : [];
    const text = [apiError?.status, apiError?.message, ...details.map(d => JSON.stringify(d))].join(' ');
    if (/spend|budget|billing[_ -]+(?:limit|cap|disabled|not[_ -]enabled|quota|(?:is |must be )?required)|payment[_ -]+required|insufficient[_ -]?quota|hard[_ -]?quota|daily|per[_ -]?day|\b[rt]pd\b/i.test(text)) return 'quota';
    if (status === 401 || /api[_ ]key[_ ]invalid/i.test(text)) return 'authentication';
    if (status === 429 || /rate[_ -]?limit|per[_ -]?minute|\b[rt]pm\b|RetryInfo|resource[_ ]exhausted/i.test(text)) return 'rate_limit';
    if (/quota/i.test(text)) return 'quota';
    if (status === 403) return 'authentication';
    return 'request';
  }

  function sttRetryDelayMs(response, apiError) {
    const now = Date.now();
    const header = response?.headers?.get?.('Retry-After')?.trim();
    const delays = [];
    if (header) delays.push(/^\d+(?:\.\d+)?$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now);
    if (Array.isArray(apiError?.details)) {
      for (const { retryDelay } of apiError.details.filter(Boolean)) {
        if (typeof retryDelay === 'string' && /^\d+(?:\.\d+)?s$/.test(retryDelay)) delays.push(Number.parseFloat(retryDelay) * 1000);
        else if (retryDelay && typeof retryDelay === 'object') delays.push(Number(retryDelay.seconds ?? 0) * 1000 + Number(retryDelay.nanos ?? 0) / 1e6);
      }
    }
    return Math.max(0, ...delays.filter(d => Number.isFinite(d) && d > 0));
  }

  function extractSttText(payload) {
    const parts = payload?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return '';
    return parts.filter(p => typeof p?.text === 'string' && !p?.thought).map(p => p.text).join(' ').trim();
  }

  async function requestGeminiStt(key, bodyObj, signal) {
    const url = STT_ENDPOINT + encodeURIComponent(STT_MODEL) + ':generateContent';
    const sendOnce = async payloadBody => {
      let response;
      try {
        response = await root.fetch(url, {
          method: 'POST', signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(payloadBody),
        });
      } catch (err) {
        if (signal?.aborted) {
          if (signal.reason?.name === 'TimeoutError') throw failure('stt-network', 'Ses çözümlenemedi.');
          throw aborted();
        }
        throw failure('stt-network', 'Ses çözümlenemedi.');
      }
      if (signal?.aborted) {
        if (signal.reason?.name === 'TimeoutError') throw failure('stt-network', 'Ses çözümlenemedi.');
        throw aborted();
      }
      const data = await Promise.resolve().then(() => response.json()).catch(() => null);
      return { response, data };
    };
    let { response, data } = await sendOnce(bodyObj);
    // Model thinkingConfig parametresini reddederse tek sefer thinkingConfig olmadan dene.
    if (!response.ok && response.status === 400 && bodyObj.generationConfig?.thinkingConfig
        && /thinking/i.test(JSON.stringify(data?.error || ''))) {
      const stripped = {
        ...bodyObj,
        generationConfig: { temperature: bodyObj.generationConfig.temperature, maxOutputTokens: bodyObj.generationConfig.maxOutputTokens },
      };
      ({ response, data } = await sendOnce(stripped));
    }
    if (!response.ok || data?.error) {
      const status = response.ok ? data?.error?.code : response.status;
      const reason = sttRejectionCode(status, data?.error);
      const err = failure(reason === 'rate_limit' || reason === 'quota' ? 'stt-quota' : reason === 'authentication' ? 'auth' : 'stt-network',
        reason === 'rate_limit' || reason === 'quota' ? 'Akıllı algılama kotası doldu.' : 'Ses çözümlenemedi.');
      err.sttReason = reason;
      if (reason === 'rate_limit' || reason === 'quota') err.retryDelayMs = sttRetryDelayMs(response, data?.error);
      throw err;
    }
    const rawText = extractSttText(data);
    const cleaned = typeof core().cleanSttTranscript === 'function' ? core().cleanSttTranscript(rawText) : rawText.trim();
    return cleaned;
  }

  async function transcribeAudio({ audioBase64, mimeType = 'audio/wav', title, chapter, character, hints, signal } = {}) {
    if (!audioBase64 || typeof audioBase64 !== 'string') throw failure('no-speech');
    if (offline()) throw failure('offline');
    if (signal?.aborted) throw aborted();
    let keys;
    try { keys = await root.VarakTts?.getKeys?.(); } catch { keys = null; }
    if (signal?.aborted) throw aborted();
    const key1 = cleanKey(keys?.key1 ?? keys?.geminiTtsKey1);
    const key2 = cleanKey(keys?.key2 ?? keys?.geminiTtsKey2);
    if (sttKeyPair?.key1 !== key1 || sttKeyPair?.key2 !== key2) {
      sttKeyPair = { key1, key2 };
      sttPrimaryBlockedUntil = 0;
    }
    const requestKeys = sttKeyPair;
    const options = prefs();
    const canFallback = options.ttsAutoFallback !== false && !!key2 && key2 !== key1;
    if (!key1 && !canFallback) throw failure('no-config');
    const prompt = typeof core().buildSttPrompt === 'function'
      ? core().buildSttPrompt({ title, chapter, character, hints })
      : 'Bu ses kaydını Türkçe olarak harfiyen yazıya dök. Konuşma yoksa boş döndür.';
    const bodyObj = {
      contents: [{
        role: 'user',
        parts: [
          { inlineData: { mimeType: mimeType || 'audio/wav', data: audioBase64 } },
          { text: prompt },
        ],
      }],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 256,
        thinkingConfig: { thinkingLevel: 'MINIMAL' },
      },
    };
    const link = linked(signal, STT_TIMEOUT_MS);
    try {
      let text = '';
      let fallbackUsed = false;
      if (key1 && (!canFallback || Date.now() >= sttPrimaryBlockedUntil)) {
        try {
          text = await requestGeminiStt(key1, bodyObj, link.signal);
        } catch (err) {
          if (err?.name === 'AbortError' || signal?.aborted) throw aborted();
          const reason = err?.sttReason;
          const limited = reason === 'rate_limit' || reason === 'quota';
          if (limited && sttKeyPair === requestKeys) {
            const delay = err.retryDelayMs || (reason === 'rate_limit' ? 60000 : 600000);
            sttPrimaryBlockedUntil = Math.max(sttPrimaryBlockedUntil, Date.now() + delay);
          }
          if (!canFallback || (!limited && reason !== 'authentication')) throw err;
          text = await requestGeminiStt(key2, bodyObj, link.signal);
          fallbackUsed = true;
        }
      } else {
        text = await requestGeminiStt(key2, bodyObj, link.signal);
        fallbackUsed = true;
      }
      if (!text) throw failure('no-speech');
      return { text, fallbackUsed };
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) throw aborted();
      if (err?.code === 'no-speech' || err?.code === 'offline' || err?.code === 'no-config') throw err;
      throw err?.code ? err : failure('stt-network', 'Ses çözümlenemedi.');
    } finally {
      link.done();
    }
  }

  /* ---------- Varak Dinle doğrudan AI Studio yolu: VarakTts anahtarları 1→2 failover ---------- */
  let directKeyPair;
  let directPrimaryBlockedUntil = 0;

  async function readGeminiTtsKeys() {
    let keys = null;
    try { keys = await root.VarakTts?.getKeys?.(); } catch { keys = null; }
    if (!keys && typeof root.VarakTts?.getKeysSync === 'function') {
      try { keys = root.VarakTts.getKeysSync(); } catch { keys = null; }
    }
    return {
      key1: cleanKey(keys?.key1 ?? keys?.geminiTtsKey1),
      key2: cleanKey(keys?.key2 ?? keys?.geminiTtsKey2),
    };
  }

  function directGeminiAvailable(keys) {
    if (!keys) return false;
    const canFallback = prefs().ttsAutoFallback !== false && !!keys.key2 && keys.key2 !== keys.key1;
    return !!keys.key1 || canFallback;
  }

  async function requestGeminiDirect(key, bodyObj, signal) {
    const url = STT_ENDPOINT + encodeURIComponent(STT_MODEL) + ':generateContent';
    const sendOnce = async payloadBody => {
      let response;
      try {
        response = await root.fetch(url, {
          method: 'POST', signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(payloadBody),
        });
      } catch {
        if (signal?.aborted) {
          if (signal.reason?.name === 'TimeoutError') throw failure('network');
          throw aborted();
        }
        throw failure('network');
      }
      if (signal?.aborted) {
        if (signal.reason?.name === 'TimeoutError') throw failure('network');
        throw aborted();
      }
      const data = await Promise.resolve().then(() => response.json()).catch(() => null);
      return { response, data };
    };
    let { response, data } = await sendOnce(bodyObj);
    if (!response.ok && response.status === 400 && bodyObj.generationConfig?.thinkingConfig
        && /thinking/i.test(JSON.stringify(data?.error || ''))) {
      const stripped = { ...bodyObj, generationConfig: { ...bodyObj.generationConfig } };
      delete stripped.generationConfig.thinkingConfig;
      ({ response, data } = await sendOnce(stripped));
    }
    if (!response.ok || data?.error) {
      const status = response.ok ? data?.error?.code : response.status;
      const reason = sttRejectionCode(status, data?.error);
      const code = reason === 'rate_limit' || reason === 'quota' ? 'quota'
        : reason === 'authentication' ? 'auth' : 'network';
      const err = failure(code, code === 'quota' ? 'Yapay zekâ kullanım sınırı doldu.' : '');
      err.directReason = reason;
      if (code === 'quota') err.retryDelayMs = sttRetryDelayMs(response, data?.error);
      throw err;
    }
    return extractSttText(data);
  }

  async function callGeminiDirect({ request, keys, signal } = {}) {
    const key1 = cleanKey(keys?.key1);
    const key2 = cleanKey(keys?.key2);
    if (directKeyPair?.key1 !== key1 || directKeyPair?.key2 !== key2) {
      directKeyPair = { key1, key2 };
      directPrimaryBlockedUntil = 0;
    }
    const requestKeys = directKeyPair;
    const options = prefs();
    const canFallback = options.ttsAutoFallback !== false && !!key2 && key2 !== key1;
    if (!key1 && !canFallback) throw failure('no-config');
    try {
      let text = '';
      let fallbackUsed = false;
      if (key1 && (!canFallback || Date.now() >= directPrimaryBlockedUntil)) {
        try {
          text = await requestGeminiDirect(key1, request.body, signal);
        } catch (err) {
          if (err?.name === 'AbortError' || signal?.aborted) throw aborted();
          const reason = err?.directReason;
          const limited = reason === 'rate_limit' || reason === 'quota';
          if (limited && directKeyPair === requestKeys) {
            const delay = err.retryDelayMs || (reason === 'rate_limit' ? 60000 : 600000);
            directPrimaryBlockedUntil = Math.max(directPrimaryBlockedUntil, Date.now() + delay);
          }
          if (!canFallback || (!limited && reason !== 'authentication')) throw err;
          text = await requestGeminiDirect(key2, request.body, signal);
          fallbackUsed = true;
        }
      } else {
        text = await requestGeminiDirect(key2, request.body, signal);
        fallbackUsed = true;
      }
      return { text, fallbackUsed };
    } catch (err) {
      if (err?.code === 'offline' || err?.code === 'no-config') throw err;
      if (err?.name === 'AbortError' || signal?.aborted) throw aborted();
      throw err?.code ? err : failure('network');
    }
  }

  function buildDirectRequest(build, ctx) {
    const A = aiCore();
    return build({
      provider: 'gemini', base: '', model: '', thinking: 'MINIMAL',
      bookText: A.clipBook(ctx.text, 'gemini'), chapter: ctx.chapter,
    }, ctx);
  }

  async function runDirectAi({ context, signal, keys, build } = {}) {
    if (offline()) throw failure('offline');
    if (signal?.aborted) throw aborted();
    const link = linked(signal, AI_TIMEOUT_MS);
    try {
      if (link.signal.aborted) throw aborted();
      const ctx = context || await collectReadContext();
      if (link.signal.aborted) throw aborted();
      const request = buildDirectRequest(build, ctx);
      const { text, fallbackUsed } = await callGeminiDirect({ request, keys, signal: link.signal });
      return { text, request, context: ctx, ...(fallbackUsed ? { fallbackUsed: true } : {}) };
    } catch (err) {
      if (err?.code === 'offline' || err?.code === 'no-config') throw err;
      if (err?.name === 'AbortError' || signal?.aborted) throw aborted();
      throw err?.code ? err : failure('network');
    } finally {
      link.done();
    }
  }

  /* ---------- Mikrofon ---------- */
  const nativeMic = () => (typeof root.VarakListenMic?.postMessage === 'function' ? root.VarakListenMic : null);
  const webRecognition = () => root.SpeechRecognition || root.webkitSpeechRecognition;
  const isNativeMic = () => !!nativeMic();
  const isMicSupported = () => !!(nativeMic() || webRecognition());
  let mic = null; // { stop(), cancel() }
  let micId = 0;
  let micListening = null;

  function cleanMicHints(hints) {
    if (!Array.isArray(hints)) return [];
    return hints.map(h => String(h || '').replace(/\s+/g, ' ').trim().slice(0, 60)).filter(Boolean).slice(0, 40);
  }

  function pickResultText(message, hints) {
    const list = Array.isArray(message?.results) ? message.results : null;
    if (list && list.length && typeof core().pickBestTranscript === 'function') {
      return core().pickBestTranscript(list, message.scores, hints);
    }
    return String(message?.text || '');
  }

  function nativeSession(bridge, { mode = 'device', hints = [], context, character, onPartial, onRms, onMode, onTranscribing, fallbackFromAudio = false }, done) {
    const id = ++micId;
    let transcribeCtrl = null;
    let activeMode = mode;
    let usedFallback = !!fallbackFromAudio;
    let currentId = id;
    if (micListening !== bridge) {
      bridge.addEventListener('message', event => {
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        mic?.receive?.(message);
      });
      micListening = bridge;
    }
    const post = (op, extra) => {
      try { bridge.postMessage(JSON.stringify({ id: currentId, op, ...(extra || {}) })); return true; }
      catch { return false; }
    };
    const startWith = targetMode => {
      activeMode = targetMode;
      onMode?.(targetMode);
      const extra = { mode: targetMode, ...(hints.length ? { hints } : {}) };
      if (!post('start', extra)) done.reject(failure('mic-unsupported'));
    };
    return {
      start() { startWith(activeMode); },
      stop() {
        if (transcribeCtrl) { transcribeCtrl.abort(); return; }
        post('stop');
      },
      cancel() {
        if (transcribeCtrl) { transcribeCtrl.abort(); transcribeCtrl = null; return; }
        post('cancel');
      },
      receive(message) {
        if (message.id !== currentId) return;
        if (message.type === 'rms') {
          onRms?.(Number(message.level) || 0);
        } else if (message.type === 'partial') {
          onPartial?.(String(message.text || ''));
        } else if (message.type === 'result') {
          done.resolve(pickResultText(message, hints), usedFallback);
        } else if (message.type === 'audio') {
          onTranscribing?.();
          transcribeCtrl = new AbortController();
          transcribeAudio({
            audioBase64: message.data,
            mimeType: message.mimeType || 'audio/wav',
            title: context?.title,
            chapter: context?.chapter,
            character,
            hints,
            signal: transcribeCtrl.signal,
          }).then(res => {
            transcribeCtrl = null;
            done.resolve(res.text, false);
          }).catch(err => {
            transcribeCtrl = null;
            if (err?.name === 'AbortError') { done.reject(aborted()); return; }
            if (err?.code === 'no-speech') { done.reject(failure('no-speech')); return; }
            sttDeviceCooldownUntil = Date.now() + STT_DEVICE_COOLDOWN_MS;
            const fb = failure('stt-fallback', MESSAGES['stt-fallback']);
            fb.fallbackToDevice = true;
            done.reject(fb);
          });
        } else if (message.type === 'error') {
          if (activeMode === 'audio' && message.code === 'audio-unavailable') {
            usedFallback = true;
            currentId = ++micId;
            startWith('device');
            return;
          }
          done.reject(message.code === 'cancelled' ? aborted() : normalize({ code: message.code }));
        }
      },
    };
  }

  function webSession(Recognition, { hints = [], onPartial, onMode }, done) {
    const recognition = new Recognition();
    let finalText = '', partial = '';
    recognition.lang = 'tr-TR';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 5;
    recognition.onresult = event => {
      finalText = partial = '';
      for (const result of event.results) {
        if (result.isFinal) {
          const alts = [], scores = [];
          for (let i = 0; i < result.length; i++) {
            const alt = result[i];
            if (alt && typeof alt.transcript === 'string') {
              alts.push(alt.transcript);
              scores.push(typeof alt.confidence === 'number' ? alt.confidence : -1);
            }
          }
          const picked = alts.length > 1 && typeof core().pickBestTranscript === 'function'
            ? core().pickBestTranscript(alts, scores, hints)
            : (alts[0] || '');
          finalText += (finalText && picked ? ' ' : '') + picked;
        } else if (result[0]?.transcript) {
          partial += result[0].transcript;
        }
      }
      onPartial?.((finalText + (finalText && partial ? ' ' : '') + partial).trim());
    };
    recognition.onerror = event => done.reject(event.error === 'aborted' ? aborted() : normalize({ code: event.error }));
    recognition.onend = () => done.resolve(finalText || partial, false);
    return {
      start() {
        onMode?.('device');
        try { recognition.start(); }
        catch { done.reject(failure('mic-busy')); }
      },
      stop() { try { recognition.stop(); } catch {} },
      cancel() { try { recognition.abort(); } catch {} },
    };
  }

  function resolveNativeModeSync(prefMode) {
    if (prefMode === 'device' || offline() || Date.now() < sttDeviceCooldownUntil) return 'device';
    if (!root.VarakTts || typeof root.VarakTts.getKeys !== 'function') return 'device';
    if (typeof root.VarakTts.getKeysSync === 'function') {
      const syncKeys = root.VarakTts.getKeysSync();
      if (syncKeys !== null && syncKeys !== undefined) {
        const hasKey = !!(cleanKey(syncKeys.key1 ?? syncKeys.geminiTtsKey1) || cleanKey(syncKeys.key2 ?? syncKeys.geminiTtsKey2));
        return hasKey ? 'audio' : 'device';
      }
    }
    return null; // asenkron getKeys() kontrolü gerekli
  }

  function startListening({ signal, mode, hints, context, character, onPartial, onRms, onMode, onTranscribing } = {}) {
    cancelListening();
    stopSpeaking(); // mikrofon kendi sesimizi duymasın
    const bridge = nativeMic(), Recognition = webRecognition();
    if (!bridge && !Recognition) return Promise.reject(failure('mic-unsupported'));
    if (signal?.aborted) return Promise.reject(aborted());
    const cleanHints = cleanMicHints(hints);
    const prefMode = mode || prefs().listenSttMode || 'auto';
    return new Promise((resolve, reject) => {
      let session = null, settled = false;
      const settle = () => {
        if (settled) return false;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (mic === session) mic = null;
        return true;
      };
      const done = {
        resolve(value, fallbackUsed) {
          const text = String(value || '').trim();
          if (!settle()) return;
          if (text) resolve(fallbackUsed ? { text, fallbackUsed: true } : { text });
          else reject(failure('no-speech'));
        },
        reject(error) { if (settle()) reject(error); },
      };
      const launch = resolvedMode => {
        if (settled || signal?.aborted) { done.reject(aborted()); return; }
        session = bridge
          ? nativeSession(bridge, { mode: resolvedMode, hints: cleanHints, context, character, onPartial, onRms, onMode, onTranscribing }, done)
          : webSession(Recognition, { hints: cleanHints, onPartial, onMode }, done);
        const rawCancel = session.cancel;
        session.cancel = () => { done.reject(aborted()); rawCancel(); };
        mic = session;
        session.start();
      };
      const onAbort = () => {
        if (session) session.cancel();
        else done.reject(aborted());
      };
      const timer = setTimeout(() => {
        done.reject(failure('no-speech'));
        session?.cancel?.();
      }, MIC_TIMEOUT_MS);
      signal?.addEventListener('abort', onAbort, { once: true });

      if (!bridge) {
        launch('device');
        return;
      }
      const syncMode = resolveNativeModeSync(prefMode);
      if (syncMode) {
        launch(syncMode);
        return;
      }
      // Yalnız getKeysSync henüz hazır değilse asenkron anahtar kontrolü yap.
      Promise.resolve(root.VarakTts.getKeys()).then(keys => {
        const hasKey = !!(cleanKey(keys?.key1 ?? keys?.geminiTtsKey1) || cleanKey(keys?.key2 ?? keys?.geminiTtsKey2));
        launch(hasKey ? 'audio' : 'device');
      }).catch(() => launch('device'));
    });
  }

  function stopListening() { mic?.stop(); }
  function cancelListening() { mic?.cancel(); }

  // Arka plan: ses durur. Android mikrofonu native onPause kapatır (izin penceresi de duraklatır, iptal etmesin).
  root.document?.addEventListener('visibilitychange', () => {
    if (root.document.visibilityState !== 'hidden') return;
    stopSpeaking();
    if (!nativeMic()) cancelListening();
  });
  root.addEventListener?.('pagehide', () => { stopSpeaking(); cancelListening(); });

  /* ---------- Sohbet deposu (IndexedDB app.js'tedir) ---------- */
  async function listThreads(bookId, { query = '', readLen } = {}) {
    if (!bookId) return [];
    return core().searchThreads(await root.VarakListenHost.listThreads(bookId), query, { bookId, readLen });
  }
  const getThread = async id => core().sanitizeThread(await root.VarakListenHost.getThread(id));
  async function saveThread(record) {
    const now = Date.now();
    const clean = core().sanitizeThread({ ...record, createdAt: record?.createdAt || now, updatedAt: now });
    return clean && await root.VarakListenHost.saveThread(clean) ? clean : null;
  }
  const deleteThread = id => root.VarakListenHost.deleteThread(id);
  const clearBookThreads = bookId => root.VarakListenHost.clearBookThreads(bookId);

  return {
    collectReadContext, confirmJump, fetchCast, fetchQuestions, askCharacter, speakText, preloadClip, getCachedClipTexts, stopSpeaking,
    readVoiceStore, writeVoiceStore, setLockedVoice, resetLockedVoice,
    triggerHaptic, getHapticDiag, transcribeAudio, startListening, stopListening, cancelListening, isNativeMic, isMicSupported,
    listThreads, getThread, saveThread, deleteThread, clearBookThreads, onNativeEvent,
  };
});
