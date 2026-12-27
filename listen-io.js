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
  const NATIVE_ID_BASE = 1000000; // tts.js ve wipe.js aynı köprüde küçük kimlik kullanır
  const MESSAGES = {
    'mic-denied': 'Mikrofon izni verilmedi.',
    'mic-unsupported': 'Bu cihazda konuşma tanıma desteklenmiyor.',
    'mic-busy': 'Mikrofon şu an kullanılamıyor.',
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

  const styled = (bookId, character) => ({
    ...character,
    ...core().getCharacterStyle(bookId, character.id, { narratorVoice: prefs().listenVoice, gender: character.gender }),
  });

  const CAST_CACHE_PREFIX = 'varak.listenCast.';

  function readCastCacheEntry(bookId) {
    const raw = stored(CAST_CACHE_PREFIX + bookId);
    const ver = core().CAST_VERSION || 3;
    if (!raw || raw.v !== ver || !Array.isArray(raw.characters) || !raw.characters.length) return null;
    return raw;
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

  function writeCastCache(bookId, ctx, characters) {
    try {
      root.localStorage?.setItem(CAST_CACHE_PREFIX + bookId, JSON.stringify({
        v: core().CAST_VERSION || 3,
        n: ctx.readLen || 0,
        pct: Number.isFinite(ctx.pct) ? ctx.pct : 0,
        chapter: ctx.chapter || '',
        characters: characters.map(({ id, name, greet, gender, nick, qs }) => ({
          id, name, greet: greet || '', gender: gender || 'u',
          ...(Array.isArray(qs) && qs.length ? { qs: qs.slice(0, 3) } : {}),
          ...(nick ? { nick: true } : {}),
        })),
      }));
    } catch {}
  }

  async function fetchCast({ context, signal, force = false } = {}) {
    const ctx = (!force && context) ? context : await collectReadContext();
    const prev = readCastCacheEntry(ctx.bookId);
    if (!force && prev && isCastCacheFresh(prev, ctx)) {
      return { characters: prev.characters.map(c => styled(ctx.bookId, c)), context: ctx, cached: true };
    }
    const result = await aiCall(signal, ctx, opts => core().buildCastPrompt(opts));
    const { bookId, text } = result.context;
    let characters;
    try { characters = core().pickCast(core().parseCast(result.text), text); }
    catch { throw failure('network', 'Kişiler çıkarılamadı. Tekrar dene.'); }
    // İleri okuma sırasında mevcut bilinen karakterleri koruyarak yenilerle birleştir (geriye dönünce ileri spoiler sızmasın).
    if (!force && prev && (result.context.readLen || 0) >= (prev.n || 0) && typeof core().mergeCast === 'function') {
      characters = core().mergeCast(prev.characters, characters);
    }
    writeCastCache(bookId, result.context, characters);
    return { characters: characters.map(c => styled(bookId, c)), context: result.context };
  }

  async function fetchQuestions({ character, context, signal } = {}) {
    const result = await aiCall(signal, context, (opts, ctx) => core().buildQuestionsPrompt({ ...opts, character, pct: ctx.pct }));
    const isNarr = !character || character.id === core().NARRATOR_ID;
    let questions;
    try { questions = core().parseQuestions(result.text, result.request.count, { narrator: isNarr }); }
    catch (error) { throw failure('network', error.message); }
    return { questions, context: result.context };
  }

  async function askCharacter({ character, question, history, context, signal } = {}) {
    if (!String(question || '').trim()) throw failure('no-speech');
    const result = await aiCall(signal, context, (opts, ctx) => core().buildChatPrompt({
      ...opts, character, question, history: aiCore().usableHistory(history, ctx.readLen),
    }));
    return { answer: result.text, readLen: result.context.readLen, chapter: result.context.chapter, context: result.context };
  }

  /* ---------- Android ses köprüsü (TtsSamplePlayer) ---------- */
  const audioBridge = () => (typeof root.VarakTtsNative?.postMessage === 'function' ? root.VarakTtsNative : null);
  let nativeId = NATIVE_ID_BASE;
  let nativeListening = null;
  const replies = new Map();
  let playing = null; // { id, finish(event) }

  function nativeCall(op, fields = {}, id = ++nativeId) {
    const bridge = audioBridge();
    if (!bridge) return Promise.resolve(false);
    if (nativeListening !== bridge) {
      bridge.addEventListener('message', event => {
        try {
          const message = JSON.parse(event.data);
          replies.get(message.id)?.(message.ok === true);
        } catch {}
      });
      nativeListening = bridge;
    }
    return new Promise(resolve => {
      const finish = ok => { clearTimeout(timer); replies.delete(id); resolve(ok); };
      const timer = setTimeout(() => finish(false), NATIVE_REPLY_MS);
      replies.set(id, finish);
      try { bridge.postMessage(JSON.stringify({ id, op, ...fields })); }
      catch { finish(false); }
    });
  }

  function onNativeEvent(event) {
    if (event && playing && event.id === playing.id) playing.finish(event);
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

  /* ---------- Mikrofon ---------- */
  const nativeMic = () => (typeof root.VarakListenMic?.postMessage === 'function' ? root.VarakListenMic : null);
  const webRecognition = () => root.SpeechRecognition || root.webkitSpeechRecognition;
  const isMicSupported = () => !!(nativeMic() || webRecognition());
  let mic = null; // { stop(), cancel() }
  let micId = 0;
  let micListening = null;

  function nativeSession(bridge, { onPartial }, done) {
    const id = ++micId;
    if (micListening !== bridge) {
      bridge.addEventListener('message', event => {
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        mic?.receive?.(message);
      });
      micListening = bridge;
    }
    const post = op => { try { bridge.postMessage(JSON.stringify({ id, op })); return true; } catch { return false; } };
    return {
      start() { if (!post('start')) done.reject(failure('mic-unsupported')); },
      stop() { post('stop'); },
      cancel() { post('cancel'); },
      receive(message) {
        if (message.id !== id) return;
        if (message.type === 'partial') onPartial?.(String(message.text || ''));
        else if (message.type === 'result') done.resolve(message.text);
        else if (message.type === 'error') done.reject(message.code === 'cancelled' ? aborted() : normalize({ code: message.code }));
      },
    };
  }

  function webSession(Recognition, { onPartial }, done) {
    const recognition = new Recognition();
    let text = '', partial = '';
    recognition.lang = 'tr-TR';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = event => {
      text = partial = '';
      for (const result of event.results) {
        if (result.isFinal) text += result[0].transcript;
        else partial += result[0].transcript;
      }
      onPartial?.((text + partial).trim());
    };
    recognition.onerror = event => done.reject(event.error === 'aborted' ? aborted() : normalize({ code: event.error }));
    recognition.onend = () => done.resolve(text || partial);
    return {
      start() {
        try { recognition.start(); }
        catch { done.reject(failure('mic-busy')); }
      },
      stop() { try { recognition.stop(); } catch {} },
      cancel() { try { recognition.abort(); } catch {} },
    };
  }

  function startListening({ signal, onPartial } = {}) {
    cancelListening();
    stopSpeaking(); // mikrofon kendi sesimizi duymasın
    const bridge = nativeMic(), Recognition = webRecognition();
    if (!bridge && !Recognition) return Promise.reject(failure('mic-unsupported'));
    if (signal?.aborted) return Promise.reject(aborted());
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
        resolve(value) {
          const text = String(value || '').trim();
          if (!settle()) return;
          if (text) resolve({ text });
          else reject(failure('no-speech'));
        },
        reject(error) { if (settle()) reject(error); },
      };
      session = bridge ? nativeSession(bridge, { onPartial }, done) : webSession(Recognition, { onPartial }, done);
      const cancel = session.cancel;
      session.cancel = () => { done.reject(aborted()); cancel(); };
      const onAbort = () => session.cancel();
      const timer = setTimeout(() => { done.reject(failure('no-speech')); cancel(); }, MIC_TIMEOUT_MS);
      signal?.addEventListener('abort', onAbort, { once: true });
      mic = session;
      session.start();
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
    startListening, stopListening, cancelListening, isMicSupported,
    listThreads, getThread, saveThread, deleteThread, clearBookThreads, onNativeEvent,
  };
});
