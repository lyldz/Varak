/* Varak Dinle arayüzü: tam ekran dinleme sayfası, kişi listesi, sesli karşılama/ara tepki, canlı metin ve yazılı sohbet. */
(() => {
  'use strict';

  const FALLBACK_VOICES = ['Achernar', 'Achird', 'Algenib', 'Algieba', 'Alnilam', 'Aoede', 'Autonoe', 'Callirrhoe', 'Charon', 'Despina', 'Enceladus', 'Erinome', 'Fenrir', 'Gacrux', 'Iapetus', 'Kore', 'Laomedeia', 'Leda', 'Orus', 'Puck', 'Pulcherrima', 'Rasalgethi', 'Sadachbia', 'Sadaltager', 'Schedar', 'Sulafat', 'Umbriel', 'Vindemiatrix', 'Zephyr', 'Zubenelgenubi'];
  const DEFAULT_NARRATOR = 'narrator';
  const FILLER_DELAY_MS = 350;
  const AUTO_LISTEN_DELAY_MS = 300;
  const CAST_OPEN_WAIT_MS = 5500;
  const MAX_PRELOAD_WARM = 6;
  const STATE_TEXT = { idle: 'Hazır', listening: 'Dinliyor…', thinking: 'Düşünüyor…', speaking: 'Konuşuyor', error: 'Hata' };
  const STATE_EVENT = { idle: 'stop', listening: 'listen', thinking: 'ask', speaking: 'speak', error: 'fail' };
  const NO_CONN_SPEC = { title: 'Bağlantı kurulu değil', text: 'Varak Dinle için bağlantı kurulu değil. Ayarlardan bağlantı kodunu gir.', primary: { label: 'Ayarları aç', act: 'settings' } };
  const GENERIC_SPEC = { title: 'Bir şeyler ters gitti', text: 'Bir şeyler ters gitti. Tekrar dene.', primary: { label: 'Tekrar dene', act: 'retry' } };
  const ERR = {
    offline: { title: 'Çevrimdışı', text: 'İnternet bağlantısı yok. Bağlanınca tekrar dene.', primary: { label: 'Tekrar dene', act: 'retry' } },
    'no-connection': NO_CONN_SPEC,
    'no-config': NO_CONN_SPEC,
    auth: { title: 'Bağlantı reddedildi', text: 'Bağlantı reddedildi. Ayarlardaki bağlantı kodunu kontrol et.', primary: { label: 'Ayarları aç', act: 'settings' }, secondary: { label: 'Tekrar dene', act: 'retry' } },
    quota: { title: 'Yapay zeka kotası doldu', text: "Yapay zeka kotası doldu. Bir süre sonra tekrar dene; acilse Ayarlar'dan bağlantını kontrol et.", primary: { label: 'Tekrar dene', act: 'retry' }, secondary: { label: 'Ayarları aç', act: 'settings' } },
    'mic-denied': { title: 'Mikrofon izni kapalı', text: 'Mikrofon izni kapalı. Ayarlardan Varak için mikrofonu aç ya da yazarak sor.', primary: { label: 'Yazılı sohbet', act: 'text' }, secondary: { label: 'Tekrar dene', act: 'mic-retry' } },
    'mic-unsupported': { title: 'Ses tanıma yok', text: 'Bu cihazda ses tanıma yok. Yazarak sorabilirsin.', primary: { label: 'Yazılı sohbet', act: 'text' } },
    'mic-busy': { title: 'Mikrofon kullanılamıyor', text: 'Mikrofon kullanılamıyor. Biraz sonra tekrar dene.', primary: { label: 'Tekrar dene', act: 'mic-retry' }, secondary: { label: 'Yazılı sohbet', act: 'text' } },
    'no-text': { title: 'Okunacak yer yok', text: 'Bu kitapta henüz okunacak bir yer yok. Okumaya başlayınca Varak Dinle açılır.', primary: { label: 'Kitaba dön', act: 'close' } },
    network: GENERIC_SPEC,
    generic: GENERIC_SPEC,
  };
  const SUB = { menu: 'listenMenu', voice: 'listenVoicePicker', speed: 'listenSpeedPicker' };

  const $ = id => document.getElementById(id);
  const host = () => window.VarakListenHost || null;
  const net = () => window.VarakListenNet || null;
  const core = () => window.VarakListenCore || null;
  const narratorId = () => (core() && core().NARRATOR_ID) || DEFAULT_NARRATOR;
  const currentBook = () => { const H = host(); try { return H && typeof H.getCur === 'function' ? H.getCur() : null; } catch { return null; } };
  const safeLS = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  const focusEl = el => { if (!el || typeof el.focus !== 'function') return; try { el.focus({ preventScroll: true }); } catch { try { el.focus(); } catch {} } };
  const reducedMotion = () => {
    try { return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
    catch { return false; }
  };

  const state = {
    open: false, seq: 0, castSeq: 0, qSeq: 0, openSeq: 0, micSeq: 0, sessionSeq: 0,
    who: '', whoLabel: 'Anlatıcı', turns: [], pendingQ: '', pendingFiller: '', threadId: '', threadCreatedAt: 0,
    sessionThreads: {},
    context: null, readLen: null,
    cast: [], castLoaded: false, castLoading: false, castSearching: false, castOpen: false, castReadLen: null, castChapter: '', castPromise: null, castWaitTimer: 0, castWaitResolve: null,
    questionsOpen: true, questionsFor: '',
    subSheet: null, textMode: false, histTab: false, histSelected: null, history: [],
    voice: 'Kore', voiceTarget: '', speed: 1, listenMode: 'economic', sttMode: 'auto', listenHaptic: true, listenAutoListen: true, hapticDiagFallback: null, orb: 'idle',
    liveState: 'idle', liveUserText: '', liveModelText: '', liveMetricsText: '', liveSleepNotice: false,
    listeningActive: false, stoppingMic: false, transcribing: false, autoListenTriggered: false, micMode: 'device', micPartial: '',
    lastUserText: '', lastReply: '', ttsRetryText: '', retry: null, hintText: '',
    pendingJump: null, jumpHadNoSavedText: false, dismissedJumpKey: '',
    liveTurnIndex: -1, liveSync: null, fillerPlaying: false, fillerTimer: 0, autoListenTimer: 0, fillerSeed: 0, recentFillers: [],
    castAbort: null, qAbort: null, askAbort: null, speakAbort: null, fillerAbort: null, greetAbort: null, preloadAbort: null, micAbort: null,
  };
  const liveClient = () => (typeof window !== 'undefined' && window.VarakListenLiveClient ? window.VarakListenLiveClient : null);
  const hasLiveBridge = () => {
    const L = liveClient();
    return !!(L && typeof L.isSupported === 'function' && L.isSupported());
  };
  const hasGeminiTtsKeys = () => {
    if (typeof window === 'undefined' || !window.VarakTts) return false;
    if (typeof window.VarakTts.getKeysSync === 'function') {
      const k = window.VarakTts.getKeysSync();
      if (k !== null && k !== undefined) return !!(String(k.key1 || '').trim() || String(k.key2 || '').trim());
    }
    return true;
  };
  const isLiveEffective = () => state.listenMode === 'live' && hasLiveBridge() && hasGeminiTtsKeys();

  function abortKey(key) {
    if (state[key]) {
      try { state[key].abort(); } catch {}
      state[key] = null;
    }
  }
  function clearFillerTimer() {
    if (state.fillerTimer) { clearTimeout(state.fillerTimer); state.fillerTimer = 0; }
  }
  function clearAutoListenTimer() {
    if (state.autoListenTimer) { clearTimeout(state.autoListenTimer); state.autoListenTimer = 0; }
  }
  function abortAllOps() {
    clearFillerTimer();
    clearAutoListenTimer();
    for (const key of ['castAbort', 'qAbort', 'askAbort', 'speakAbort', 'fillerAbort', 'greetAbort', 'preloadAbort', 'micAbort']) abortKey(key);
  }
  function clampSpeed(v) {
    const C = core();
    if (C && typeof C.clampSpeed === 'function') {
      try { const r = Number(C.clampSpeed(v)); if (Number.isFinite(r)) return Math.round(Math.max(0.5, Math.min(2, r)) * 10) / 10; } catch {}
    }
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(Math.max(0.5, Math.min(2, n)) * 10) / 10 : 1;
  }
  function voices() {
    const s = typeof window !== 'undefined' && window.VarakSettings && Array.isArray(window.VarakSettings.TTS_VOICES) ? window.VarakSettings.TTS_VOICES : null;
    return s && s.length ? s.slice() : FALLBACK_VOICES.slice();
  }
  function readHostPrefs() {
    const H = host();
    if (H && typeof H.getPrefs === 'function') {
      try { const p = H.getPrefs(); if (p && typeof p === 'object') return p; } catch {}
    }
    try {
      const raw = JSON.parse(safeLS.get('varak.prefs') || 'null');
      if (raw && typeof raw === 'object') return raw;
    } catch {}
    return {};
  }
  function readVoice() {
    const list = voices();
    const pref = readHostPrefs().listenVoice;
    if (typeof pref === 'string' && list.includes(pref)) return pref;
    const saved = safeLS.get('varak.listenVoice');
    if (saved && list.includes(saved)) return saved;
    return list.includes('Kore') ? 'Kore' : list[0];
  }
  function readSpeed() {
    const pref = readHostPrefs().listenSpeed;
    if (pref != null && Number.isFinite(Number(pref))) return clampSpeed(pref);
    const saved = safeLS.get('varak.listenSpeed');
    const n = saved == null ? NaN : Number(saved);
    const C = core();
    const def = C && Number.isFinite(Number(C.DEFAULT_SPEED)) ? Number(C.DEFAULT_SPEED) : 1;
    return clampSpeed(Number.isFinite(n) ? n : def);
  }
  function readListenMode() {
    const pref = readHostPrefs().listenMode;
    if (pref === 'live' || pref === 'economic') return pref;
    const saved = safeLS.get('varak.listenMode');
    return saved === 'live' ? 'live' : 'economic';
  }
  function readSttMode() {
    const pref = readHostPrefs().listenSttMode;
    if (pref === 'auto' || pref === 'device') return pref;
    const saved = safeLS.get('varak.listenSttMode');
    return saved === 'device' ? 'device' : 'auto';
  }
  function readHaptic() {
    const pref = readHostPrefs().listenHaptic;
    if (typeof pref === 'boolean') return pref;
    const saved = safeLS.get('varak.listenHaptic');
    return saved === 'false' ? false : true;
  }
  function readAutoListen() {
    const pref = readHostPrefs().listenAutoListen;
    if (typeof pref === 'boolean') return pref;
    const saved = safeLS.get('varak.listenAutoListen');
    return saved === 'false' ? false : true;
  }
  function savePrefs(patch) {
    const H = host();
    if (H && typeof H.setPrefs === 'function') {
      try { H.setPrefs(patch); return; } catch {}
    }
    if (patch.listenVoice != null) safeLS.set('varak.listenVoice', String(patch.listenVoice));
    if (patch.listenSpeed != null) safeLS.set('varak.listenSpeed', String(patch.listenSpeed));
    if (patch.listenMode != null) safeLS.set('varak.listenMode', String(patch.listenMode));
    if (patch.listenSttMode != null) safeLS.set('varak.listenSttMode', String(patch.listenSttMode));
    if (typeof patch.listenHaptic === 'boolean') safeLS.set('varak.listenHaptic', String(patch.listenHaptic));
    if (typeof patch.listenAutoListen === 'boolean') safeLS.set('varak.listenAutoListen', String(patch.listenAutoListen));
  }
  function formatSpeed(v) {
    try { return `${Number(v).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}×`; } catch { return `${String(v).replace('.', ',')}×`; }
  }
  function formatTime(ts) {
    if (!ts) return '';
    try { return new Date(ts).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
  }
  function threadIdFor(bookId, who) {
    const C = core();
    if (C && typeof C.createSessionThreadId === 'function') {
      try { return C.createSessionThreadId(bookId || '', who || narratorId()); } catch {}
    }
    return `${String(bookId || '')}|${String(who || narratorId())}|${Date.now()}-${(++state.sessionSeq).toString(36)}`;
  }
  function saveSessionSlot() {
    if (!state.who) return;
    state.sessionThreads[state.who] = {
      threadId: state.threadId,
      threadCreatedAt: state.threadCreatedAt,
      turns: state.turns.slice(),
      lastReply: state.lastReply,
    };
  }
  function formatHapticDiag(diag) {
    const bridge = !!(diag && diag.bridge);
    const last = diag && diag.last;
    if (!last) return bridge ? 'Durum: hazır · Köprü: bağlı' : 'Köprü: yok · Web';
    if (last.reason === 'no_bridge') return 'Son: köprü yok (web)';
    if (last.ok && last.source === 'view') return 'Son: gönderildi (uygulama)';
    if (!last.ok && last.reason === 'view_false') return 'Son: sistem engelledi';
    const code = typeof last.reason === 'string' && /^[a-z0-9_-]{1,24}$/i.test(last.reason)
      ? last.reason.toLowerCase()
      : 'err';
    return `Son: hata (${code})`;
  }
  function readHapticDiag() {
    const N = net();
    if (N && typeof N.getHapticDiag === 'function') {
      try {
        const d = N.getHapticDiag();
        if (d && typeof d === 'object') return d;
      } catch {}
    }
    const hasBridge = typeof window !== 'undefined' && typeof window.VarakTtsNative?.postMessage === 'function';
    return { bridge: hasBridge, last: state.hapticDiagFallback };
  }
  function updateHapticDiagUi() {
    const el = $('listenHapticDiag');
    if (!el) return;
    el.textContent = formatHapticDiag(readHapticDiag());
  }
  function fireReplyHaptic() {
    if (!state.listenHaptic) return;
    const N = net();
    if (N && typeof N.triggerHaptic === 'function') {
      const hasDiag = typeof N.getHapticDiag === 'function';
      try {
        const out = N.triggerHaptic();
        if (out && typeof out.then === 'function') {
          out.then(
            ok => {
              if (!hasDiag) {
                const hasBridge = typeof window !== 'undefined' && typeof window.VarakTtsNative?.postMessage === 'function';
                state.hapticDiagFallback = hasBridge
                  ? { ok: !!ok, source: 'view', reason: ok ? 'ok' : 'view_false' }
                  : { ok: !!ok, source: 'web', reason: 'no_bridge' };
              }
              updateHapticDiagUi();
            },
            () => {
              if (!hasDiag) state.hapticDiagFallback = { ok: false, source: 'view', reason: 'err' };
              updateHapticDiagUi();
            },
          );
        } else {
          if (!hasDiag) {
            const hasBridge = typeof window !== 'undefined' && typeof window.VarakTtsNative?.postMessage === 'function';
            state.hapticDiagFallback = hasBridge
              ? { ok: !!out, source: 'view', reason: out ? 'ok' : 'view_false' }
              : { ok: !!out, source: 'web', reason: 'no_bridge' };
          }
          updateHapticDiagUi();
        }
        return;
      } catch {
        if (!hasDiag) state.hapticDiagFallback = { ok: false, source: 'view', reason: 'err' };
        updateHapticDiagUi();
        return;
      }
    }
    try {
      const hasWeb = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
      const ok = hasWeb ? !!navigator.vibrate(45) : false;
      state.hapticDiagFallback = { ok, source: hasWeb ? 'web' : 'none', reason: 'no_bridge' };
    } catch {
      state.hapticDiagFallback = { ok: false, source: 'none', reason: 'no_bridge' };
    }
    updateHapticDiagUi();
  }

  function characterStyle(bookId, id, gender) {
    const bid = bookId || (currentBook() && currentBook().id) || '';
    const cid = id || narratorId();
    const locked = lockedVoiceEntry(bid, cid);
    const C = core();
    if (C && typeof C.getCharacterStyle === 'function') {
      try {
        const s = C.getCharacterStyle(bid, cid, { narratorVoice: locked ? locked.voice : state.voice, gender });
        if (s && typeof s === 'object' && ('color' in s || 'voice' in s)) {
          return locked && locked.voice ? { ...s, voice: locked.voice } : s;
        }
      } catch {}
    }
    return { color: cid === narratorId() ? 0 : 1, voice: locked && locked.voice ? locked.voice : state.voice };
  }
  function normalizeCastItem(item, bookId) {
    if (typeof item === 'string') {
      const name = item.trim();
      if (!name) return null;
      const style = characterStyle(bookId, name, 'u');
      return { id: name, name, greet: '', gender: 'u', nick: false, color: style.color, voice: style.voice };
    }
    if (!item || typeof item !== 'object') return null;
    const id = String(item.id || item.characterId || item.who || item.name || item.displayName || '').trim();
    const name = String(item.name || item.displayName || item.characterName || item.title || item.who || id).trim();
    if (!id || !name) return null;
    const gender = typeof item.gender === 'string' ? item.gender : 'u';
    const style = characterStyle(bookId, id, gender);
    return {
      id,
      name,
      greet: typeof item.greet === 'string' ? item.greet.trim() : '',
      gender,
      aliases: Array.isArray(item.aliases) ? item.aliases.filter(a => typeof a === 'string' && a.trim()).map(a => a.trim()).slice(0, 6) : [],
      qs: Array.isArray(item.qs) ? item.qs.filter(q => typeof q === 'string' && q.trim()).map(q => q.trim()).slice(0, 3) : [],
      nick: !!item.nick,
      color: Number.isInteger(item.color) ? item.color : style.color,
      voice: typeof item.voice === 'string' && item.voice ? item.voice : style.voice,
    };
  }
  function extractCastArray(raw) {
    if (Array.isArray(raw)) return raw;
    if (raw && Array.isArray(raw.characters)) return raw.characters;
    if (raw && Array.isArray(raw.cast)) return raw.cast;
    if (raw && Array.isArray(raw.people)) return raw.people;
    return [];
  }
  function currentCharacter() {
    const nid = narratorId();
    if (!state.who || state.who === nid) {
      return { id: nid, name: 'Anlatıcı', greet: '', nick: false, color: 0, voice: state.voice };
    }
    const found = state.cast.find(c => c.id === state.who || c.name === state.who);
    if (found) return found;
    const cur = currentBook();
    const style = characterStyle(cur && cur.id, state.who);
    return { id: state.who, name: state.whoLabel || state.who, greet: '', nick: false, color: style.color, voice: style.voice };
  }
  function speakerVoice() {
    const ch = currentCharacter();
    if (ch.id === narratorId()) return state.voice;
    return ch.voice || state.voice;
  }
  function voiceStoreFor(bookId) {
    const bid = bookId || (currentBook() && currentBook().id) || '';
    const empty = { v: 1, voices: {} };
    if (!bid) return empty;
    const N = net();
    if (N && typeof N.readVoiceStore === 'function') {
      try {
        const store = N.readVoiceStore(bid);
        if (store && typeof store === 'object' && store.voices && typeof store.voices === 'object') return store;
      } catch {}
    }
    const C = core();
    let raw = null;
    try { raw = JSON.parse(safeLS.get('varak.listenVoices.' + bid) || 'null'); } catch {}
    if (C && typeof C.sanitizeVoiceStore === 'function') {
      try { return C.sanitizeVoiceStore(raw, voices()); } catch {}
    }
    if (raw && typeof raw === 'object' && raw.voices && typeof raw.voices === 'object' && !Array.isArray(raw.voices)) {
      for (const [id, entry] of Object.entries(raw.voices)) {
        if (!id || !entry || typeof entry !== 'object') continue;
        const voice = typeof entry.voice === 'string' ? entry.voice.trim() : '';
        if (!voice || !voices().includes(voice)) continue;
        empty.voices[id] = {
          voice,
          src: ['manual', 'auto', 'legacy'].includes(entry.src) ? entry.src : 'auto',
          updatedAt: Number.isFinite(entry.updatedAt) ? Math.floor(entry.updatedAt) : 0,
        };
      }
    }
    return empty;
  }
  function lockedVoiceEntry(bookId, id) {
    const bid = bookId || (currentBook() && currentBook().id) || '';
    const key = String(id || '').trim();
    if (!bid || !key) return null;
    const store = voiceStoreFor(bid);
    const C = core();
    if (C && typeof C.resolveVoiceEntry === 'function') {
      try {
        const entry = C.resolveVoiceEntry(store, key, voices());
        if (entry && entry.voice) return entry;
      } catch {}
    }
    const entry = store.voices && store.voices[key];
    return entry && typeof entry.voice === 'string' && voices().includes(entry.voice) ? entry : null;
  }
  function normalizeTargetGender(gender) {
    const g = String(gender || '').toLocaleLowerCase('tr');
    if (g === 'f' || g === 'female' || g === 'kadın' || g === 'kadin' || g === 'k') return 'f';
    if (g === 'm' || g === 'male' || g === 'erkek' || g === 'e') return 'm';
    return 'u';
  }
  function voiceTargetId() {
    return state.voiceTarget || state.who || narratorId();
  }
  function voiceTargetCharacter() {
    const id = voiceTargetId();
    const cur = currentBook();
    const found = state.cast.find(c => c && c.id === id);
    if (found) return found;
    if (id === narratorId()) {
      const locked = lockedVoiceEntry(cur && cur.id, narratorId());
      return { id, name: 'Anlatıcı', gender: 'u', nick: false, color: 0, voice: (locked && locked.voice) || state.voice };
    }
    const style = characterStyle(cur && cur.id, id);
    return { id, name: (state.who === id && state.whoLabel) || id, gender: 'u', nick: false, color: style.color, voice: style.voice };
  }
  function voiceTargetVoice() {
    const id = voiceTargetId();
    const cur = currentBook();
    const locked = lockedVoiceEntry(cur && cur.id, id);
    if (locked && locked.voice) return locked.voice;
    if (id === narratorId()) return state.voice;
    const ch = voiceTargetCharacter();
    return ch.voice || characterStyle(cur && cur.id, id, ch.gender).voice || state.voice;
  }
  function updateVoicePickerHead() {
    const target = voiceTargetId();
    const cur = currentBook();
    const title = $('listenVoiceTitle');
    if (title) {
      const ch = voiceTargetCharacter();
      title.textContent = target === narratorId() ? 'Anlatıcı sesi' : `${ch.name || target} sesi`;
    }
    const reset = $('listenVoiceReset');
    if (reset) reset.hidden = !(cur && lockedVoiceEntry(cur.id, target));
  }
  function greetingFor(ch) {
    const C = core();
    if (C && typeof C.greetingText === 'function') {
      try { const g = C.greetingText(ch); if (g) return g; } catch {}
    }
    if (!ch || ch.id === narratorId()) return 'Merhaba. Okuduğun yer hakkında ne sormak istersin?';
    if (ch.greet) return ch.greet;
    return `${ch.name || state.whoLabel} ile konuşuyorsun. Ne sormak istersin?`;
  }
  function cachedFillersFor(voice) {
    const N = net();
    if (N && typeof N.getCachedClipTexts === 'function') {
      try { const list = N.getCachedClipTexts(voice); if (Array.isArray(list)) return list; } catch {}
    }
    return [];
  }
  function fillerFor(ch, question) {
    const C = core();
    const seed = ++state.fillerSeed + state.turns.length;
    const cached = cachedFillersFor(speakerVoice());
    let picked = '';
    if (C && typeof C.pickFiller === 'function') {
      try { picked = C.pickFiller(ch, { question, recent: state.recentFillers, cached, seed }); } catch {}
    }
    if (!picked) picked = (!ch || ch.id === narratorId()) ? 'Bir bakayım…' : 'Hmm, bir düşüneyim…';
    state.recentFillers = [...state.recentFillers.slice(-7), picked];
    return picked;
  }
  function tokenizeWords(text) {
    const C = core();
    if (C && typeof C.tokenizeSpeechWords === 'function') {
      try { return C.tokenizeSpeechWords(text); } catch {}
    }
    const parts = String(text || '').match(/\S+|\s+/g) || [];
    const wordCount = parts.filter(p => !/^\s+$/.test(p)).length || 1;
    let idx = 0;
    return parts.map(part => {
      if (/^\s+$/.test(part)) return { text: part, isWord: false, weight: 0, start: 0, end: 0 };
      const start = idx / wordCount;
      idx++;
      return { text: part, isWord: true, weight: 1, start, end: idx / wordCount };
    });
  }
  function spokenCountAt(tokens, elapsedMs, durationMs) {
    const C = core();
    if (C && typeof C.spokenWordCount === 'function') {
      try { return C.spokenWordCount(tokens, elapsedMs, durationMs); } catch {}
    }
    const words = tokens.filter(t => t.isWord);
    if (!words.length) return 0;
    if (!(durationMs > 0) || elapsedMs >= durationMs) return words.length;
    return Math.max(1, Math.ceil((elapsedMs / durationMs) * words.length));
  }
  function normalizeQuestions(raw) {
    if (Array.isArray(raw)) return raw.map(q => typeof q === 'string' ? q : (q && (q.text || q.q || q.question)) || '').map(s => String(s).trim()).filter(Boolean);
    if (raw && Array.isArray(raw.questions)) return normalizeQuestions(raw.questions);
    if (raw && Array.isArray(raw.items)) return normalizeQuestions(raw.items);
    return [];
  }
  function normalizeText(res) {
    if (typeof res === 'string') return res.trim();
    if (!res) return '';
    if (typeof res === 'object') {
      for (const k of ['text', 'transcript', 'answer', 'reply', 'result', 'value']) {
        if (typeof res[k] === 'string' && res[k].trim()) return res[k].trim();
      }
      if (Array.isArray(res.results) && res.results.length) return res.results.map(x => normalizeText(x)).filter(Boolean).join(' ').trim();
      if (Array.isArray(res.segments) && res.segments.length) return res.segments.map(x => normalizeText(x)).filter(Boolean).join(' ').trim();
      if (res.alternatives && Array.isArray(res.alternatives) && res.alternatives.length) return normalizeText(res.alternatives[0]);
    }
    return '';
  }
  function isAbort(err) {
    return !!(err && (err.name === 'AbortError' || err.code === 'cancelled'));
  }
  function classify(err) {
    if (isAbort(err)) return '';
    const C = core();
    if (C && typeof C.classifyError === 'function') {
      try {
        const r = C.classifyError(err);
        if (r === '') return '';
        if (typeof r === 'string' && r) return r;
        if (r && typeof r.kind === 'string' && r.kind) return r.kind;
      } catch {}
    }
    if (err && typeof err === 'object') {
      if (typeof err.code === 'string' && err.code) return err.code;
      if (typeof err.kind === 'string' && err.kind) return err.kind;
      const st = err.status || err.statusCode;
      if (st === 401 || st === 403) return 'auth';
      if (st === 429) return 'quota';
    }
    const msg = String((err && err.message) || err || '').toLowerCase();
    if (/denied|permission|izin/.test(msg)) return 'mic-denied';
    if (/unsupported|desteklenmiyor|ses tanıma yok/.test(msg)) return 'mic-unsupported';
    if (/busy|meşgul/.test(msg)) return 'mic-busy';
    if (/offline|internet|failed to fetch|networkerror/.test(msg)) return 'offline';
    if (/quota|kota|429/.test(msg)) return 'quota';
    if (/401|403|auth|bağlantı reddedildi/.test(msg)) return 'auth';
    return 'generic';
  }
  function sanitizeThread(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const C = core();
    if (C && typeof C.sanitizeThread === 'function') {
      try {
        const normalized = {
          ...raw,
          characterId: raw.characterId || raw.who,
          characterName: raw.characterName || raw.displayName,
          turns: normalizeTurns(raw.turns),
        };
        const s = C.sanitizeThread(normalized);
        if (s && typeof s === 'object') return s;
      } catch {}
    }
    return raw;
  }
  function normalizeTurns(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    let pendingUser = null;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      if (typeof item.q === 'string' && typeof item.a === 'string') {
        const q = item.q.trim(), a = item.a.trim();
        if (q && a) out.push({ q, a, n: Number.isFinite(item.n) ? item.n : 0, at: Number.isFinite(item.at) ? item.at : 0 });
        continue;
      }
      const role = item.role === 'user' || item.from === 'user' ? 'user' : 'character';
      const txt = String(item.text || item.content || item.message || '').trim();
      if (!txt) continue;
      if (role === 'user') pendingUser = txt;
      else if (pendingUser) {
        out.push({ q: pendingUser, a: txt, n: Number.isFinite(item.n) ? item.n : 0, at: Number.isFinite(item.at) ? item.at : 0 });
        pendingUser = null;
      }
    }
    return out;
  }
  function spoilerSlack() {
    const A = typeof window !== 'undefined' ? window.VarakAskCore : null;
    return A && Number.isFinite(A.SPOILER_SLACK) ? A.SPOILER_SLACK : 400;
  }
  function filterSpoilerTurns(turns) {
    if (!Number.isFinite(state.readLen)) return turns;
    const limit = state.readLen + spoilerSlack();
    return turns.filter(t => !Number.isFinite(t.n) || t.n <= limit);
  }
  function turnsOf(thread) {
    if (!thread || !Array.isArray(thread.turns)) return [];
    return filterSpoilerTurns(normalizeTurns(thread.turns));
  }
  function cacheContext(ctx) {
    if (!ctx || typeof ctx !== 'object') return;
    state.context = ctx;
    if (Number.isFinite(ctx.readLen)) state.readLen = ctx.readLen;
  }

  /* ---------- Konuşmayla senkron canlı kelime vurgusu ---------- */
  function cancelLiveSyncTimer() {
    const sync = state.liveSync;
    if (!sync) return;
    if (sync.rafId) { try { cancelAnimationFrame(sync.rafId); } catch {} sync.rafId = 0; }
    if (sync.timerId) { clearInterval(sync.timerId); sync.timerId = 0; }
  }
  function applySpokenWords(count) {
    const sync = state.liveSync;
    if (!sync || !sync.wordEls.length) return;
    // Monoton ilerleme: konuşma vurgusu asla başa sarmaz.
    const target = Math.max(sync.spokenCount || 0, Math.min(sync.wordEls.length, count));
    for (let i = 0; i < sync.wordEls.length; i++) {
      const spoken = i < target ? 'true' : 'false';
      if (sync.wordEls[i].dataset.spoken !== spoken) sync.wordEls[i].dataset.spoken = spoken;
    }
    sync.spokenCount = target;
  }
  function finishLiveSync() {
    cancelLiveSyncTimer();
    const sync = state.liveSync;
    if (!sync) return;
    applySpokenWords(sync.wordEls.length);
    sync.active = false;
  }
  function startLiveSyncSegment(chunkText, durationMs, chunkIndex) {
    const sync = state.liveSync;
    if (!sync || !sync.wordEls.length) return;
    cancelLiveSyncTimer();
    if (reducedMotion()) { finishLiveSync(); return; }
    sync.active = true;
    const chunkTokens = chunkText ? tokenizeWords(chunkText) : sync.tokens;
    const chunkWords = chunkTokens.filter(t => t.isWord).length || sync.wordEls.length;
    if (chunkIndex === 0) sync.chunkOffset = 0;
    const baseOffset = Math.min(sync.wordEls.length, sync.chunkOffset);
    const sliceLen = Math.min(chunkWords, sync.wordEls.length - baseOffset);
    sync.chunkOffset = baseOffset + sliceLen;
    if (sliceLen <= 0) { finishLiveSync(); return; }
    const dur = Math.max(250, Number(durationMs) || 800);
    const startAt = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    const step = () => {
      if (state.liveSync !== sync || !sync.active) return;
      const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
      const elapsed = now - startAt;
      const localCount = spokenCountAt(chunkTokens, elapsed, dur);
      applySpokenWords(baseOffset + Math.min(sliceLen, localCount));
      if (elapsed < dur) {
        if (typeof requestAnimationFrame === 'function') sync.rafId = requestAnimationFrame(step);
      } else {
        cancelLiveSyncTimer();
      }
    };
    applySpokenWords(baseOffset + 1);
    if (typeof requestAnimationFrame === 'function') sync.rafId = requestAnimationFrame(step);
    else sync.timerId = setInterval(step, 50);
  }

  /* ---------- Görünüm durumları ---------- */
  function setMicLevel(level) {
    const orb = $('listenOrb');
    if (!orb) return;
    const v = !state.listeningActive || reducedMotion() ? 0 : Math.max(0, Math.min(1, Number(level) || 0));
    orb.style.setProperty('--mic-level', v ? v.toFixed(3) : '0');
  }
  function setAudioOrbFlag(isAudio) {
    const orb = $('listenOrb');
    if (!orb) return;
    if (isAudio) orb.dataset.audio = 'true';
    else delete orb.dataset.audio;
  }
  function updateLiveBarUi() {
    const bar = $('listenLiveBar');
    if (!bar) return;
    const show = isLiveEffective() && !!state.liveMetricsText && (state.liveState !== 'idle' || state.orb === 'error');
    bar.textContent = show ? state.liveMetricsText : '';
    bar.hidden = !show;
  }
  function updateOrbControls() {
    const orb = $('listenOrb');
    const orbHint = $('listenOrbHint');
    const voiceHint = $('listenVoiceHint');
    let aria = 'Dinlemek için dokun';
    let sub = 'Konuşmak için küreye dokun';
    let bar = state.listenAutoListen ? 'Eller serbest · Küreye dokun' : 'Konuşmak için küreye dokun';
    let pressed = false;
    if (isLiveEffective()) {
      if (state.liveState === 'connecting' || state.liveState === 'reconnecting') {
        aria = 'Bağlanıyor, iptal etmek için dokun';
        sub = 'İptal için küreye dokun';
        bar = 'Canlı bağlanıyor · İptal için dokun';
        pressed = false;
      } else if (state.liveState === 'listening') {
        aria = 'Canlı dinliyorum, beklemeye almak için dokun';
        sub = 'Doğal konuş · Duraklatmak için küreye dokun';
        bar = 'Canlı · Duraklatmak için küreye dokun';
        pressed = true;
      } else if (state.liveState === 'speaking') {
        aria = 'Konuşuyor, sözünü kesmek için dokun';
        sub = 'Sözünü kesmek için konuş ya da küreye dokun';
        bar = 'Canlı konuşuyor · Kesmek için dokun';
        pressed = true;
      } else {
        aria = 'Canlı sohbeti başlatmak için dokun';
        sub = state.liveSleepNotice ? 'Beklemede · Devam için küreye dokun' : 'Canlı sohbet için küreye dokun';
        bar = state.liveSleepNotice ? 'Beklemede · Devam için küreye dokun' : 'Canlı mod · Küreye dokun';
        pressed = false;
      }
    } else if (state.transcribing) {
      aria = 'Çözümleniyor, iptal etmek için dokun';
      sub = 'İptal için küreye dokun';
      bar = 'Çözümleniyor · İptal için dokun';
      pressed = false;
    } else if (state.listeningActive || state.orb === 'listening') {
      aria = 'Dinliyorum, durdurmak için dokun';
      sub = state.micPartial || 'Bitirmek için küreye dokun';
      bar = state.micPartial || 'Dinliyorum · Bitirmek için dokun';
      pressed = true;
    } else if (state.orb === 'speaking') {
      aria = 'Susturmak için dokun';
      sub = 'Susturmak için küreye dokun';
      bar = 'Konuşuyor · Susturmak için dokun';
      pressed = true;
    } else if (state.orb === 'thinking') {
      aria = 'Düşünüyor, iptal etmek için dokun';
      sub = 'İptal için küreye dokun';
      bar = 'Düşünüyor · İptal için dokun';
      pressed = false;
    }
    if (orbHint) orbHint.textContent = sub;
    if (voiceHint) voiceHint.textContent = bar;
    if (orb) {
      orb.setAttribute('aria-pressed', String(pressed));
      orb.setAttribute('aria-label', aria);
    }
  }
  function setOrb(next, event) {
    const valid = ['idle', 'listening', 'thinking', 'speaking', 'error'];
    let out = valid.includes(next) ? next : 'idle';
    const C = core();
    if (C && typeof C.nextState === 'function') {
      const ev = event || STATE_EVENT[out] || 'stop';
      try { const r = C.nextState(state.orb, ev); if (typeof r === 'string' && valid.includes(r)) out = r; } catch {}
    }
    state.orb = out;
    const orb = $('listenOrb');
    if (orb) orb.dataset.state = out;
    if (out !== 'listening') { setMicLevel(0); setAudioOrbFlag(false); }
    const orbSmall = $('listenPersonOrb');
    if (orbSmall) orbSmall.dataset.state = out;
    const txt = $('listenStateText');
    if (txt) {
      if (isLiveEffective() && state.liveState === 'connecting') txt.textContent = 'Bağlanıyor…';
      else if (isLiveEffective() && state.liveState === 'reconnecting') txt.textContent = 'Yeniden bağlanıyor…';
      else if (isLiveEffective() && state.liveState === 'idle' && state.liveSleepNotice) txt.textContent = 'Beklemede';
      else if (state.transcribing && out === 'thinking') txt.textContent = 'Çözümleniyor…';
      else if (out === 'listening' && state.micMode === 'audio') txt.textContent = 'Dinliyorum…';
      else txt.textContent = STATE_TEXT[out] || STATE_TEXT.idle;
    }
    updateLiveBarUi();
    updateOrbControls();
  }
  function setQuestionsOpen(on, { scroll = false, load = true } = {}) {
    state.questionsOpen = !!on;
    const box = $('listenQuestions');
    if (box) box.hidden = !state.questionsOpen;
    const btn = $('listenQuestionsToggle');
    if (btn) btn.setAttribute('aria-expanded', String(state.questionsOpen));
    if (state.questionsOpen) {
      if (state.histTab) showChatTab();
      if (load && box && !box.children.length && state.open) loadQuestionsFor(state.whoLabel, state.who);
      if (scroll && box && typeof box.scrollIntoView === 'function') {
        try { box.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'nearest' }); } catch {}
      }
    }
  }
  function showHintNote(text) {
    state.hintText = text || '';
    const n = $('listenHintNote');
    if (!n) return;
    n.textContent = state.hintText;
    n.hidden = !state.hintText;
  }
  function hideHintNote() { showHintNote(''); }
  function showTtsNote(text, retryText) {
    state.ttsRetryText = retryText || '';
    const box = $('listenTtsNote');
    const t = $('listenTtsNoteText');
    if (t) t.textContent = text;
    if (box) box.hidden = false;
  }
  function hideTtsNote() {
    state.ttsRetryText = '';
    const box = $('listenTtsNote');
    if (box) box.hidden = true;
  }
  function jumpKeyOf(jump) {
    if (!jump || typeof jump !== 'object') return '';
    return `${String(jump.bookId || '')}|${Number(jump.s) || 0}:${Number(jump.o) || 0}`;
  }
  function formatJump(jump) {
    const C = core();
    if (C && typeof C.formatJumpNotice === 'function') {
      try {
        const res = C.formatJumpNotice(jump);
        if (res && res.text) return res;
      } catch {}
    }
    const j = jump && typeof jump === 'object' ? jump : {};
    const chap = String(j.chapter || '').replace(/\s+/g, ' ').trim();
    const pctNum = typeof j.pct === 'number' && Number.isFinite(j.pct) && j.pct > 0 ? Math.min(100, Math.max(1, Math.round(j.pct * 100))) : 0;
    const pctTag = pctNum ? ` (%${pctNum})` : '';
    const where = /^\d+$/.test(chap) ? `Şu an ${chap}. bölümdesin${pctTag}.`
      : chap ? `Şu an ${chap} konumundasın${pctTag}.`
      : pctNum ? `Şu an kitabın %${pctNum} konumundasın.`
      : 'Şu an kayıtlı okuma yerinin ilerisindesin.';
    return {
      text: `${where} Kayıtlı okuma yerin daha geride.`,
      confirmLabel: pctNum ? `Buradan devam et · %${pctNum}` : 'Buradan devam et',
      stayLabel: 'Kayıtlı yerde kal',
      toast: /^\d+$/.test(chap) ? `${chap}. bölümden devam ediliyor.` : chap ? `${chap} konumundan devam ediliyor.` : 'Konum güncellendi.',
    };
  }
  function hideJumpCard() {
    state.pendingJump = null;
    state.jumpHadNoSavedText = false;
    const card = $('listenJumpCard');
    if (card) card.hidden = true;
    const ok = $('listenJumpConfirm');
    if (ok) ok.disabled = false;
  }
  function showJumpCard(jump, { noSavedText = false } = {}) {
    if (!jump || typeof jump !== 'object') { hideJumpCard(); return false; }
    const key = jumpKeyOf(jump);
    if (key && state.dismissedJumpKey === key) { hideJumpCard(); return false; }
    const card = $('listenJumpCard');
    if (!card) return false;
    const notice = formatJump(jump);
    const txt = $('listenJumpText');
    const ok = $('listenJumpConfirm');
    const stay = $('listenJumpStay');
    if (txt) txt.textContent = notice.text;
    if (ok) { ok.textContent = notice.confirmLabel; ok.disabled = false; }
    if (stay) stay.textContent = notice.stayLabel;
    card.hidden = false;
    state.pendingJump = jump;
    state.jumpHadNoSavedText = !!noSavedText;
    return true;
  }
  async function confirmJumpAndRefresh() {
    const jump = state.pendingJump;
    if (!jump || !state.open) return;
    const N = net();
    const H = host();
    if (!N) { showServiceError(); return; }
    const okBtn = $('listenJumpConfirm');
    if (okBtn) okBtn.disabled = true;
    const myOpen = state.openSeq;
    const notice = formatJump(jump);
    state.dismissedJumpKey = '';
    clearError();
    state.qSeq++;
    abortKey('qAbort');
    abortKey('castAbort');
    renderQuestionsLoading();
    let newCtx = null;
    try {
      if (typeof N.confirmJump === 'function') newCtx = await N.confirmJump(jump);
      else if (typeof N.collectReadContext === 'function') newCtx = await N.collectReadContext();
    } catch (err) {
      if (!state.open || myOpen !== state.openSeq || isAbort(err)) return;
      if (okBtn) okBtn.disabled = false;
      const kind = classify(err);
      showError(kind || 'generic', confirmJumpAndRefresh);
      return;
    }
    if (!state.open || myOpen !== state.openSeq) return;
    hideJumpCard();
    if (newCtx) cacheContext(newCtx);
    state.cast = [];
    state.castLoaded = false;
    state.castPromise = null;
    state.castReadLen = -1;
    state.castChapter = '';
    state.turns = filterSpoilerTurns(state.turns);
    renderThread();
    setQuestionsOpen(true);
    loadQuestionsFor(state.whoLabel, state.who);
    loadCast({ force: true });
    showHintNote(notice.toast);
    if (H && typeof H.toast === 'function') H.toast(notice.toast);
  }
  function stayAtSavedPlace() {
    const jump = state.pendingJump;
    const hadNoSaved = state.jumpHadNoSavedText;
    if (jump) state.dismissedJumpKey = jumpKeyOf(jump);
    hideJumpCard();
    if (hadNoSaved) {
      showError('no-text');
      return;
    }
    const savedChap = (state.context && state.context.chapter) || (jump && jump.savedChapter) || '';
    showHintNote(savedChap ? `Kayıtlı okuma yerin (${savedChap}) korunuyor.` : 'Kayıtlı okuma yerin korunuyor.');
  }
  function clearError() {
    const box = $('listenError');
    if (box) box.hidden = true;
    for (const id of ['listenErrPrimary', 'listenErrRetry', 'listenErrSecondary']) {
      const b = $(id);
      if (b) { b.hidden = true; b.onclick = null; }
    }
    state.retry = null;
  }
  function bindErrorAction(btn, action) {
    if (!btn) return;
    btn.onclick = () => {
      if (action === 'retry') {
        const r = state.retry;
        clearError();
        if (typeof r === 'function') r();
        else setOrb('idle');
      } else if (action === 'settings') {
        const H = host();
        if (H && typeof H.openSettings === 'function') H.openSettings();
      } else if (action === 'text') {
        clearError();
        setOrb('idle');
        setTextMode(true);
      } else if (action === 'close') {
        close();
      } else if (action === 'mic-retry') {
        clearError();
        setOrb('idle');
        beginListening();
      } else if (action === 'switch-economic') {
        clearError();
        setListenMode('economic');
        setOrb('idle');
      } else if (action === 'live-retry') {
        clearError();
        setOrb('idle');
        startLiveSession();
      }
    };
  }
  function showErrorSpec(spec, retry) {
    const s = spec || ERR.generic;
    state.retry = typeof retry === 'function' ? retry : null;
    const box = $('listenError');
    const title = $('listenErrTitle');
    const text = $('listenErrText');
    if (title) title.textContent = s.title || '';
    if (text) text.textContent = s.text || '';
    const primary = $('listenErrPrimary');
    const retryBtn = $('listenErrRetry');
    const secondary = $('listenErrSecondary');
    for (const b of [primary, retryBtn, secondary]) if (b) { b.hidden = true; b.onclick = null; }
    if (s.primary && primary) {
      primary.textContent = s.primary.label;
      primary.hidden = false;
      bindErrorAction(primary, s.primary.act);
    }
    if (s.secondary) {
      const target = s.secondary.label === 'Tekrar dene' && retryBtn ? retryBtn : secondary;
      if (target) {
        target.textContent = s.secondary.label;
        target.hidden = false;
        bindErrorAction(target, s.secondary.act);
      }
    }
    if (box) box.hidden = false;
    setOrb('error', 'fail');
  }
  function showError(kind, retry) {
    if (!kind) return;
    if (kind === 'no-speech') {
      setOrb('idle');
      showHintNote('Sesini anlayamadım. Tekrar dokunup söyle ya da yazarak sor.');
      return;
    }
    if (kind === 'tts-quota') { showTtsNote('Ses üretilemedi (kota). Cevap yazılı gösteriliyor.', state.lastReply); setOrb('idle'); return; }
    if (kind === 'tts-network') { showTtsNote('Ses üretilemedi. Cevap yazılı gösteriliyor.', state.lastReply); setOrb('idle'); return; }
    showErrorSpec(ERR[kind] || ERR.generic, retry);
  }
  function showServiceError() {
    showErrorSpec({
      title: 'Servis hazır değil',
      text: 'Varak Dinle servisi hazır değil. Tekrar dene.',
      primary: { label: 'Tekrar dene', act: 'retry' },
    }, () => {
      if (!net()) { showServiceError(); return; }
      refreshPersonData();
    });
  }

  /* ---------- Kişi küresi ve başlık ---------- */
  function setSpIndex(idx) {
    const sheet = $('listenTitle') && $('listenTitle').closest ? $('listenTitle').closest('.listenSheet') : null;
    if (sheet) sheet.dataset.sp = String(Math.max(0, Number(idx) || 0) % 8);
  }
  function updatePerson() {
    const name = $('listenPersonName');
    if (name) name.textContent = state.whoLabel || 'Anlatıcı';
    const ch = currentCharacter();
    setSpIndex(ch.id === narratorId() ? 0 : ch.color);
  }

  function renderThread() {
    const box = $('listenThread');
    if (!box) return;
    cancelLiveSyncTimer();
    state.liveSync = null;
    box.textContent = '';
    const reduce = reducedMotion();
    for (let idx = 0; idx < state.turns.length; idx++) {
      const t = state.turns[idx];
      const u = document.createElement('div');
      u.className = 'listenMsg listenUser';
      u.textContent = t.q;
      box.appendChild(u);
      const a = document.createElement('div');
      a.className = 'listenMsg listenA';
      if (idx === state.liveTurnIndex) {
        a.classList.add('listenLive');
        const tokens = tokenizeWords(t.a);
        const wordEls = [];
        for (const tok of tokens) {
          if (!tok.isWord) {
            a.appendChild(document.createTextNode(tok.text));
          } else {
            const span = document.createElement('span');
            span.className = 'listenWord';
            span.dataset.spoken = reduce ? 'true' : 'false';
            span.textContent = tok.text;
            wordEls.push(span);
            a.appendChild(span);
          }
        }
        state.liveSync = { wordEls, tokens, spokenCount: reduce ? wordEls.length : 0, chunkOffset: 0, rafId: 0, timerId: 0, active: false };
      } else {
        a.textContent = t.a;
      }
      box.appendChild(a);
    }
    if (state.pendingQ) {
      const p = document.createElement('div');
      p.className = 'listenMsg listenUser';
      p.textContent = state.pendingQ;
      box.appendChild(p);
    }
    if (state.pendingFiller) {
      const f = document.createElement('div');
      f.className = 'listenMsg listenA listenFiller';
      f.textContent = state.pendingFiller;
      box.appendChild(f);
    }
    if (state.liveUserText) {
      const lu = document.createElement('div');
      lu.className = 'listenMsg listenUser';
      lu.textContent = state.liveUserText;
      box.appendChild(lu);
    }
    if (state.liveModelText) {
      const la = document.createElement('div');
      la.className = 'listenMsg listenA';
      la.textContent = state.liveModelText;
      box.appendChild(la);
    }
    const main = $('listenMain');
    if (main) main.scrollTop = main.scrollHeight;
  }
  function renderQuestionsLoading() {
    const box = $('listenQuestions');
    if (!box) return;
    box.textContent = '';
    for (let i = 0; i < 3; i++) {
      const s = document.createElement('div');
      s.className = 'listenQSkel';
      s.setAttribute('aria-hidden', 'true');
      box.appendChild(s);
    }
  }
  function renderQNote(text, retry) {
    const box = $('listenQuestions');
    if (!box) return;
    box.textContent = '';
    const p = document.createElement('p');
    p.className = 'listenQNote';
    p.textContent = text;
    if (retry) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Tekrar dene';
      b.onclick = () => loadQuestionsFor(state.whoLabel, state.who);
      p.appendChild(b);
    }
    box.appendChild(p);
  }
  function renderQuestions(list) {
    const box = $('listenQuestions');
    if (!box) return;
    box.textContent = '';
    const max = state.who === narratorId() ? 5 : 3;
    const items = list.slice(0, max);
    if (!items.length) { renderQNote('Hazır soru yok. Kendi sorunu yazabilirsin.', false); return; }
    for (const q of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'listenQ';
      b.textContent = q;
      b.onclick = () => sendMessage(q);
      box.appendChild(b);
    }
  }
  function safeQuestionErrorMessage(err) {
    const raw = err && typeof err.message === 'string' ? err.message.trim() : '';
    if (!raw || raw.length > 140 || /[\r\n<>{}\[\]]|\bat\s+\S+/i.test(raw)) return 'Sorular yüklenemedi.';
    if (/^(?:typeerror|referenceerror|syntaxerror|error):/i.test(raw)) return 'Sorular yüklenemedi.';
    return raw;
  }
  function interruptedAnswerText(text) {
    const clean = String(text || '').trim();
    if (!clean) return '';
    return /(?:…|\.\.\.)$/.test(clean) ? `${clean} (kesildi)` : `${clean}… (kesildi)`;
  }
  async function loadQuestionsFor(label, who) {
    const seq = ++state.qSeq;
    abortKey('qAbort');
    state.questionsFor = who;
    const ch = currentCharacter();
    const greet = $('listenGreet');
    if (greet) greet.textContent = greetingFor(ch);
    renderQuestionsLoading();
    const N = net();
    const cur = currentBook();
    if (!N || !cur) { if (seq === state.qSeq) renderQNote('Sorular yüklenemedi.', true); return; }
    const ctrl = new AbortController();
    state.qAbort = ctrl;
    try {
      let raw = [];
      if (typeof N.fetchQuestions === 'function') {
        raw = await N.fetchQuestions({ character: ch, context: state.context, signal: ctrl.signal });
      }
      if (seq !== state.qSeq || who !== state.who || !state.open) return;
      if (raw && typeof raw === 'object' && raw.context) cacheContext(raw.context);
      const list = normalizeQuestions(raw);
      renderQuestions(list);
    } catch (err) {
      if (seq !== state.qSeq || who !== state.who || !state.open || isAbort(err)) return;
      const kind = classify(err);
      // Canlı mod etkinse arka plandaki hazır soru hatası ana hata kutusunu/orb'u bozmasın.
      if (isLiveEffective() && (kind === 'auth' || kind === 'no-config')) {
        renderQNote('Hazır sorular yüklenemedi.', true);
        return;
      }
      const fatalKinds = ['no-config', 'no-connection', 'auth', 'offline', 'no-text'];
      if (fatalKinds.includes(kind)) {
        showError(kind, () => loadQuestionsFor(label, who));
        return;
      }
      // Sıfır-API yedek: karakter için cast cevabından gelen temiz sorular varsa hata yerine onları göster.
      const fallbackQs = who !== narratorId() && ch && Array.isArray(ch.qs) && ch.qs.length ? ch.qs : [];
      if (fallbackQs.length) {
        renderQuestions(fallbackQs);
        return;
      }
      if (kind === 'quota') {
        showError(kind, () => loadQuestionsFor(label, who));
      } else {
        renderQNote(safeQuestionErrorMessage(err), true);
      }
    } finally {
      if (state.qAbort === ctrl) state.qAbort = null;
    }
  }

  /* ---------- Sesli karşılama (kişi seçimi / ilk açılış, önbellekli) ---------- */
  function speakGreeting() {
    const H = host();
    const N = net();
    const cur = currentBook();
    if (!state.open || !cur || !N || typeof N.speakText !== 'function') return;
    const cfg = H && typeof H.cfg === 'function' ? (H.cfg() || {}) : {};
    if (!cfg.key && !hasGeminiTtsKeys()) return;
    if (state.listeningActive || state.askAbort || state.speakAbort) return;
    const ch = currentCharacter();
    const text = greetingFor(ch);
    if (!text) return;
    abortKey('greetAbort');
    const ctrl = new AbortController();
    state.greetAbort = ctrl;
    const seq = state.seq;
    setOrb('speaking', 'speak');
    Promise.resolve()
      .then(() => N.speakText({
        text,
        voice: speakerVoice(),
        speed: state.speed,
        signal: ctrl.signal,
        cacheKey: { kind: 'greet', bookId: cur.id, characterId: ch.id, text },
      }))
      .then(() => {
        if (state.greetAbort === ctrl) state.greetAbort = null;
        if (!state.open || seq !== state.seq) return;
        if (state.orb === 'speaking') setOrb('idle', 'done');
        scheduleAutoListen(seq);
      })
      .catch(() => {
        if (state.greetAbort === ctrl) state.greetAbort = null;
        if (!state.open || seq !== state.seq) return;
        if (state.orb === 'speaking') setOrb('idle');
      });
  }

  /* ---------- Kişi listesi ---------- */
  function renderCastList() {
    const list = $('listenCastList');
    if (!list) return;
    list.textContent = '';
    const nid = narratorId();
    const narratorRow = document.createElement('button');
    narratorRow.type = 'button';
    narratorRow.className = 'listenCastRow listenCastNarrator';
    narratorRow.setAttribute('role', 'option');
    narratorRow.dataset.who = nid;
    narratorRow.setAttribute('aria-selected', String(state.who === nid));
    narratorRow.textContent = 'Anlatıcı';
    narratorRow.onclick = () => selectWho(nid, 'Anlatıcı');
    list.appendChild(narratorRow);
    for (const item of state.cast) {
      if (!item || !item.id || item.id === nid) continue;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'listenCastRow';
      row.setAttribute('role', 'option');
      row.dataset.who = item.id;
      row.setAttribute('aria-selected', String(state.who === item.id));
      row.textContent = item.name;
      row.onclick = () => selectWho(item.id, item.name);
      list.appendChild(row);
    }
  }
  function showCastState(which) {
    for (const [id, key] of [['listenCastLoading', 'loading'], ['listenCastEmpty', 'empty'], ['listenCastError', 'error']]) {
      const n = $(id);
      if (n) n.hidden = which !== key;
    }
  }
  function setCastSearching(on) {
    state.castSearching = !!on;
    const note = $('listenCastSearchNote');
    if (note) note.hidden = !state.castSearching;
  }
  function shouldRefreshCastOnMove() {
    if (!state.castLoaded) return false;
    const prevLen = Number.isFinite(state.castReadLen) ? state.castReadLen : 0;
    const nextLen = Number.isFinite(state.readLen) ? state.readLen : 0;
    const delta = Math.abs(nextLen - prevLen);
    const chapterChanged = !!(state.castChapter && state.context && state.context.chapter && state.castChapter !== state.context.chapter);
    return delta > Math.max(2500, prevLen * 0.05) || chapterChanged;
  }
  function loadCast({ force = false, silent = false } = {}) {
    if (!force && state.castPromise) return state.castPromise;
    const seq = ++state.castSeq;
    abortKey('castAbort');
    state.castLoaded = false;
    state.castLoading = true;
    showCastState('loading');
    renderCastList();
    setCastSearching(!state.castOpen && !silent);
    const run = (async () => {
      const N = net();
      const cur = currentBook();
      if (!N || !cur) {
        if (seq === state.castSeq) {
          showCastState('error');
          state.castLoading = false;
          setCastSearching(false);
        }
        return;
      }
      const ctrl = new AbortController();
      state.castAbort = ctrl;
      try {
        const raw = typeof N.fetchCast === 'function' ? await N.fetchCast({ context: force ? null : state.context, signal: ctrl.signal, force }) : [];
        if (seq !== state.castSeq || !state.open) return;
        if (raw && typeof raw === 'object' && raw.context) cacheContext(raw.context);
        const nid = narratorId();
        const normalized = extractCastArray(raw)
          .map(item => normalizeCastItem(item, cur.id))
          .filter(item => item && item.id !== nid);
        state.cast = normalized;
        state.castLoaded = true;
        state.castReadLen = state.readLen;
        state.castChapter = (state.context && state.context.chapter) || '';
        const lockedNarrator = lockedVoiceEntry(cur.id, nid);
        if (lockedNarrator && lockedNarrator.voice) state.voice = lockedNarrator.voice;
        renderCastList();
        showCastState(normalized.length ? '' : 'empty');
        if (state.who !== nid && !normalized.some(c => c.id === state.who)) selectWho(nid, 'Anlatıcı');
      } catch (err) {
        if (seq !== state.castSeq || !state.open || isAbort(err)) return;
        state.cast = [];
        renderCastList();
        showCastState('error');
      } finally {
        if (state.castAbort === ctrl) state.castAbort = null;
        if (seq === state.castSeq) {
          state.castLoading = false;
          setCastSearching(false);
        }
      }
    })();
    state.castPromise = run;
    const clear = () => { if (state.castPromise === run) state.castPromise = null; };
    run.then(clear, clear);
    return run;
  }
  function openCast() {
    if (state.castOpen) return;
    cancelAutoListenAndMic();
    state.castOpen = true;
    const person = $('listenPerson');
    if (person) person.setAttribute('aria-expanded', 'true');
    const sheet = $('listenCastSheet');
    if (sheet) sheet.hidden = false;
    const stalePos = state.castLoaded && state.castReadLen !== state.readLen;
    if (state.castLoaded && !stalePos) { renderCastList(); showCastState(state.cast.length ? '' : 'empty'); }
    else {
      setCastSearching(false);
      loadCast();
    }
    requestAnimationFrame(() => {
      const root = $('listenCastSheet');
      if (!root) return;
      const sel = root.querySelector('.listenCastRow[aria-selected="true"]') || root.querySelector('.listenCastRow');
      focusEl(sel);
    });
  }
  function closeCast(restore) {
    if (!state.castOpen) return;
    state.castOpen = false;
    const person = $('listenPerson');
    if (person) person.setAttribute('aria-expanded', 'false');
    const sheet = $('listenCastSheet');
    if (sheet) sheet.hidden = true;
    showCastState('');
    if (state.castLoading) setCastSearching(true);
    if (restore !== false) focusEl(person);
  }
  function selectWho(who, label) {
    const cur = currentBook();
    const nid = narratorId();
    saveSessionSlot();
    clearAutoListenTimer();
    state.seq++;
    state.qSeq++;
    abortKey('qAbort');
    abortKey('askAbort');
    abortKey('speakAbort');
    abortKey('fillerAbort');
    abortKey('greetAbort');
    abortKey('micAbort');
    finishLiveSync();
    state.liveTurnIndex = -1;
    stopAudioAndMic();
    resetMicUi();
    state.who = who || nid;
    state.whoLabel = label || (state.who === nid ? 'Anlatıcı' : state.who);
    state.questionsFor = '';
    const qBox = $('listenQuestions');
    if (qBox) qBox.textContent = '';
    const slot = state.sessionThreads[state.who];
    if (slot) {
      state.threadId = slot.threadId || threadIdFor(cur && cur.id, state.who);
      state.threadCreatedAt = slot.threadCreatedAt || 0;
      state.turns = filterSpoilerTurns(Array.isArray(slot.turns) ? slot.turns.slice() : []);
      state.lastReply = slot.lastReply || (state.turns.length ? state.turns[state.turns.length - 1].a : '');
    } else {
      state.threadId = threadIdFor(cur && cur.id, state.who);
      state.threadCreatedAt = 0;
      state.turns = [];
      state.lastReply = '';
    }
    state.pendingQ = '';
    state.pendingFiller = '';
    state.histSelected = null;
    const cont = $('listenHistContinue');
    if (cont) cont.hidden = true;
    updatePerson();
    closeCast(true);
    hideHintNote();
    hideTtsNote();
    clearError();
    setOrb('idle');
    setQuestionsOpen(true, { load: false });
    renderThread();
    loadQuestionsFor(state.whoLabel, state.who);
    if (isLiveEffective()) {
      if (state.listenAutoListen && !state.textMode && !state.pendingJump) startLiveSession();
      return;
    }
    speakGreeting();
    // Bu ses için henüz hiç önbellekli ara tepki yoksa yalnız 1 tane ısıt; tekrar geçişlerde 0 API.
    if (!cachedFillersFor(speakerVoice()).length) preloadActiveFiller();
  }

  /* ---------- Thread kaydı ---------- */
  async function persistThread() {
    const cur = currentBook();
    if (!cur || !state.open || !state.turns.length) return;
    const H = host();
    const N = net();
    const id = state.threadId || threadIdFor(cur.id, state.who);
    state.threadId = id;
    const now = Date.now();
    const rec = {
      id,
      bookId: cur.id,
      characterId: state.who,
      characterName: state.whoLabel,
      turns: state.turns.slice(),
      createdAt: state.threadCreatedAt || now,
      updatedAt: now,
    };
    saveSessionSlot();
    try {
      let saved = null;
      if (N && typeof N.saveThread === 'function') saved = await N.saveThread(rec);
      else if (H && typeof H.saveThread === 'function') await H.saveThread(rec);
      if (saved && typeof saved === 'object' && saved.createdAt) state.threadCreatedAt = saved.createdAt;
      else if (!state.threadCreatedAt) state.threadCreatedAt = rec.createdAt;
      saveSessionSlot();
    } catch {}
  }

  /* ---------- Soru sorma, sesli ara tepki ve ana seslendirme ---------- */
  function playFiller(text, ch, seq) {
    const N = net();
    if (!N || typeof N.speakText !== 'function' || !text) return;
    abortKey('fillerAbort');
    state.fillerPlaying = false;
    const ctrl = new AbortController();
    state.fillerAbort = ctrl;
    Promise.resolve()
      .then(() => N.speakText({
        text,
        voice: speakerVoice(),
        speed: state.speed,
        signal: ctrl.signal,
        cacheKey: { kind: 'filler', bookId: '_shared', characterId: ch.id, text },
        onStart: () => {
          if (state.fillerAbort === ctrl && state.open && seq === state.seq) state.fillerPlaying = true;
        },
      }))
      .catch(() => {})
      .finally(() => {
        if (state.fillerAbort === ctrl) {
          state.fillerAbort = null;
          state.fillerPlaying = false;
        }
      });
  }
  async function sendMessage(text) {
    const clean = String(text == null ? '' : text).trim();
    if (!clean || !state.open) return;
    if (isLiveEffective() && !state.textMode) {
      clearError();
      hideHintNote();
      setQuestionsOpen(false);
      const L = liveClient();
      if (L && L.isActive()) {
        L.sendText(clean);
      } else {
        startLiveSession({ initialText: clean });
      }
      return;
    }
    const H = host();
    const N = net();
    const cur = currentBook();
    if (!H || !cur) return;
    const cfg = typeof H.cfg === 'function' ? (H.cfg() || {}) : {};
    if (!cfg.key && !hasGeminiTtsKeys()) { showError('no-config'); return; }
    if (!N) { showServiceError(); return; }
    clearAutoListenTimer();
    abortKey('askAbort');
    abortKey('speakAbort');
    clearFillerTimer();
    abortKey('fillerAbort');
    abortKey('greetAbort');
    abortKey('micAbort');
    resetMicUi();
    finishLiveSync();
    state.liveTurnIndex = -1;
    stopAudioAndMic();
    hideHintNote();
    hideTtsNote();
    clearError();
    setQuestionsOpen(false);
    const ch = currentCharacter();
    state.lastUserText = clean;
    state.pendingQ = clean;
    state.pendingFiller = '';
    renderThread();
    setOrb('thinking', 'ask');
    const seq = ++state.seq;
    const ctrl = new AbortController();
    state.askAbort = ctrl;
    // AI yanıtı 350 ms içinde gelirse ara tepki hiç tetiklenmez; gerçek beklemede doğal tepki girer.
    state.fillerTimer = setTimeout(() => {
      state.fillerTimer = 0;
      if (!state.open || seq !== state.seq || !state.askAbort) return;
      const filler = fillerFor(ch, clean);
      state.pendingFiller = filler;
      renderThread();
      playFiller(filler, ch, seq);
    }, FILLER_DELAY_MS);
    const history = state.turns.slice();
    let res;
    try {
      if (typeof N.askCharacter !== 'function') throw Object.assign(new Error('Servis hazır değil'), { kind: 'generic' });
      res = await N.askCharacter({
        character: ch,
        question: clean,
        history,
        cast: state.cast,
        context: state.context,
        signal: ctrl.signal,
      });
      if (res && typeof res === 'object' && res.ok === false) throw res;
    } catch (err) {
      if (state.askAbort === ctrl) state.askAbort = null;
      clearFillerTimer();
      abortKey('fillerAbort');
      try { if (typeof N.stopSpeaking === 'function') N.stopSpeaking(); } catch {}
      if (!state.open || seq !== state.seq) return;
      state.pendingQ = '';
      state.pendingFiller = '';
      renderThread();
      if (isAbort(err)) return;
      const kind = classify(err);
      if (kind === 'tts-quota' || kind === 'tts-network') { setOrb('idle'); showError(kind); return; }
      showError(kind, () => sendMessage(clean));
      return;
    }
    if (state.askAbort === ctrl) state.askAbort = null;
    clearFillerTimer();
    if (!state.open || seq !== state.seq) return;
    const reply = normalizeText(res);
    if (!reply) {
      abortKey('fillerAbort');
      try { if (typeof N.stopSpeaking === 'function') N.stopSpeaking(); } catch {}
      state.pendingQ = '';
      state.pendingFiller = '';
      renderThread();
      showError('generic', () => sendMessage(clean));
      return;
    }
    if (res && typeof res === 'object' && res.context) cacheContext(res.context);
    const readLen = res && typeof res === 'object' && Number.isFinite(res.readLen)
      ? res.readLen
      : (Number.isFinite(state.readLen) ? state.readLen : 0);
    if (Number.isFinite(readLen) && readLen > 0) state.readLen = readLen;
    state.pendingQ = '';
    state.pendingFiller = '';
    state.lastReply = reply;
    state.turns.push({ q: clean, a: reply, n: readLen, at: Date.now() });
    state.liveTurnIndex = state.turns.length - 1;
    renderThread();
    persistThread();
    // Ara tepki henüz çalmaya başlamadıysa (ilk kez sentezleniyorsa) hemen iptal et ki ana yanıtla TTS yarışı yapmasın.
    const fillerAudible = state.fillerPlaying && !!state.fillerAbort;
    if (!fillerAudible) abortKey('fillerAbort');
    speakReply(reply, { keepPlayingUntilReady: fillerAudible });
  }
  function speakReply(text, { keepPlayingUntilReady = false } = {}) {
    const N = net();
    if (!N || typeof N.speakText !== 'function' || !text) { finishLiveSync(); setOrb('idle'); return; }
    abortKey('speakAbort');
    abortKey('greetAbort');
    hideTtsNote();
    setOrb('speaking', 'speak');
    const seq = state.seq;
    const ctrl = new AbortController();
    state.speakAbort = ctrl;
    const fallbackMs = Math.max(600, Math.round(text.length * 60 / (state.speed || 1)));
    let startedChunk = false;
    let hapticFired = false;
    // Canlı metin vurgusu ve titreşim YALNIZ gerçek ses oynatımı başladığında (onChunk) tetiklenir;
    // ses gelmeden önce tüm kelimeler sabit --listen-mut tonunda bekler ve asla başa sarmaz.
    Promise.resolve()
      .then(() => N.speakText({
        text,
        voice: speakerVoice(),
        speed: state.speed,
        signal: ctrl.signal,
        keepPlayingUntilReady,
        onStart: info => {
          if (!state.open || seq !== state.seq) return;
          abortKey('fillerAbort');
          if (!startedChunk && info && info.durationMs) {
            startedChunk = true;
            startLiveSyncSegment(text, info.durationMs, 0);
          }
        },
        onChunk: info => {
          if (!state.open || seq !== state.seq) return;
          const idx = info && Number.isFinite(Number(info.index)) ? Number(info.index) : 0;
          if (idx === 0 && !hapticFired) {
            hapticFired = true;
            fireReplyHaptic();
          }
          startedChunk = true;
          startLiveSyncSegment(info && info.text ? info.text : text, info && info.durationMs ? info.durationMs : fallbackMs, idx);
        },
      }))
      .then(() => {
        if (state.speakAbort === ctrl) state.speakAbort = null;
        abortKey('fillerAbort');
        if (!state.open || seq !== state.seq) return;
        finishLiveSync();
        if (state.orb === 'speaking') setOrb('idle', 'done');
        scheduleAutoListen(seq);
      })
      .catch(err => {
        if (state.speakAbort === ctrl) state.speakAbort = null;
        abortKey('fillerAbort');
        if (!state.open || seq !== state.seq) return;
        finishLiveSync();
        if (isAbort(err)) {
          if (state.orb === 'speaking') setOrb('idle');
          return;
        }
        setOrb('idle');
        const kind = classify(err);
        if (kind === 'tts-quota') showTtsNote('Ses üretilemedi (kota). Cevap yazılı gösteriliyor.', text);
        else showTtsNote('Ses üretilemedi. Cevap yazılı gösteriliyor.', text);
      });
  }
  function preloadActiveFiller() {
    const N = net();
    const H = host();
    const C = core();
    if (!state.open || !N || typeof N.preloadClip !== 'function') return;
    const cfg = H && typeof H.cfg === 'function' ? (H.cfg() || {}) : {};
    if (!cfg.key && !hasGeminiTtsKeys()) return;
    const ch = currentCharacter();
    const voice = speakerVoice();
    const pool = C && typeof C.fillerPoolFor === 'function' ? C.fillerPoolFor(ch) : [];
    const cached = new Set(cachedFillersFor(voice));
    const cachedFromPool = pool.filter(p => cached.has(p));
    // Kota dostu ısıtma: havuzda zaten 6+ önbellekli tepki varsa 0 API; yoksa yalnız 1 yeni tepki ısıt.
    if (pool.length && cachedFromPool.length >= Math.min(MAX_PRELOAD_WARM, pool.length)) return;
    const nextCold = pool.find(p => !cached.has(p));
    const text = nextCold || (pool[0] || 'Bir bakayım…');
    if (!text) return;
    abortKey('preloadAbort');
    const ctrl = new AbortController();
    state.preloadAbort = ctrl;
    Promise.resolve()
      .then(() => N.preloadClip({
        text,
        voice,
        signal: ctrl.signal,
        cacheKey: { kind: 'filler', bookId: '_shared', characterId: ch.id, text },
      }))
      .catch(() => {})
      .finally(() => { if (state.preloadAbort === ctrl) state.preloadAbort = null; });
  }

  /* ---------- Tek-dokunuş mikrofon (hibrit Gemini + cihaz yedeği) ---------- */
  function micSupported() {
    const N = net();
    if (!N || typeof N.isMicSupported !== 'function') return false;
    try { return !!N.isMicSupported(); } catch { return false; }
  }
  function resetMicUi() {
    state.listeningActive = false;
    state.stoppingMic = false;
    state.transcribing = false;
    state.autoListenTriggered = false;
    state.micMode = 'device';
    state.micPartial = '';
    setMicLevel(0);
    setAudioOrbFlag(false);
    updateOrbControls();
  }
  function isNativeMicActive() {
    const N = net();
    if (N && typeof N.isNativeMic === 'function') {
      try { return !!N.isNativeMic(); } catch {}
    }
    return typeof window !== 'undefined' && typeof window.VarakListenMic?.postMessage === 'function';
  }
  function canAutoListen() {
    if (!state.open || !state.listenAutoListen) return false;
    if (state.textMode || state.subSheet || state.castOpen) return false;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
    if (state.listeningActive || state.stoppingMic || state.transcribing) return false;
    if (state.askAbort || state.speakAbort || state.greetAbort || state.pendingJump) return false;
    if (!micSupported()) return false;
    return true;
  }
  function scheduleAutoListen(seq) {
    clearAutoListenTimer();
    if (!canAutoListen()) return;
    const myOpen = state.openSeq;
    state.autoListenTimer = setTimeout(() => {
      state.autoListenTimer = 0;
      if (!state.open || myOpen !== state.openSeq || seq !== state.seq) return;
      if (!canAutoListen() || state.orb !== 'idle') return;
      beginListening({ auto: true });
    }, AUTO_LISTEN_DELAY_MS);
  }
  function stopLiveSession(reason = 'user') {
    const L = liveClient();
    if (L && typeof L.disconnect === 'function') {
      try { L.disconnect(reason); } catch {}
    }
    const wasActive = state.liveState !== 'idle' || !!state.liveUserText || !!state.liveModelText;
    state.liveState = 'idle';
    state.liveUserText = '';
    state.liveModelText = '';
    state.liveMetricsText = '';
    if (reason !== 'silence') state.liveSleepNotice = false;
    state.listeningActive = false;
    setMicLevel(0);
    setAudioOrbFlag(false);
    updateLiveBarUi();
    if (wasActive) {
      renderThread();
      if (state.orb !== 'error') setOrb('idle');
    } else {
      updateOrbControls();
    }
  }
  function startLiveSession({ initialText = '', refresh = false } = {}) {
    if (!state.open || !isLiveEffective() || state.textMode || state.pendingJump) return;
    const L = liveClient();
    if (!L || typeof L.connect !== 'function') return;
    clearAutoListenTimer();
    clearFillerTimer();
    abortKey('greetAbort');
    abortKey('speakAbort');
    abortKey('fillerAbort');
    abortKey('askAbort');
    abortKey('micAbort');
    const N = net();
    try { if (N && typeof N.stopSpeaking === 'function') N.stopSpeaking(); } catch {}
    try { if (N && typeof N.cancelListening === 'function') N.cancelListening(); } catch {}
    resetMicUi();
    clearError();
    hideTtsNote();
    if (!refresh) hideHintNote();
    state.liveSleepNotice = false;
    state.liveState = refresh ? 'reconnecting' : 'connecting';
    state.liveUserText = initialText ? String(initialText).trim() : '';
    state.liveModelText = '';
    if (state.liveUserText) renderThread();
    setOrb('thinking', 'ask');
    const myOpen = state.openSeq;
    const mySeq = ++state.seq;
    const prefs = readHostPrefs();
    L.connect({
      context: state.context,
      cast: state.cast,
      character: currentCharacter(),
      who: state.who,
      voice: speakerVoice(),
      turns: state.turns.slice(),
      initialText,
      autoFallback: prefs.ttsAutoFallback !== false,
      callbacks: {
        onState(st, reason) {
          if (!state.open || myOpen !== state.openSeq || mySeq !== state.seq) return;
          state.liveState = st;
          if (st === 'listening') {
            state.listeningActive = true;
            state.micMode = 'audio';
            setAudioOrbFlag(true);
            setOrb('listening', 'listen');
          } else if (st === 'speaking') {
            state.listeningActive = false;
            setAudioOrbFlag(false);
            setOrb('speaking', 'speak');
          } else if (st === 'connecting' || st === 'reconnecting') {
            state.listeningActive = false;
            setOrb('thinking', 'ask');
          } else {
            state.listeningActive = false;
            state.liveUserText = '';
            state.liveModelText = '';
            state.liveMetricsText = '';
            state.liveSleepNotice = reason === 'silence';
            setMicLevel(0);
            setAudioOrbFlag(false);
            updateLiveBarUi();
            setOrb('idle');
            renderThread();
            if (reason === 'silence') showHintNote('40 sn sessizlik nedeniyle beklemeye alındı.');
          }
        },
        onRms(level) {
          if (!state.open || myOpen !== state.openSeq || mySeq !== state.seq) return;
          if (state.liveState === 'listening') setMicLevel(level);
        },
        onSpeakingStart() {
          if (!state.open || myOpen !== state.openSeq || mySeq !== state.seq) return;
          fireReplyHaptic();
        },
        onTranscript(ev) {
          if (!state.open || myOpen !== state.openSeq || mySeq !== state.seq || !ev) return;
          if (ev.role === 'user') state.liveUserText = ev.text || '';
          else state.liveModelText = ev.text || '';
          renderThread();
        },
        onInterrupted() {
          if (!state.open || myOpen !== state.openSeq || mySeq !== state.seq) return;
          state.liveModelText = '';
          renderThread();
        },
        onTurnComplete(ev) {
          if (!state.open || myOpen !== state.openSeq || mySeq !== state.seq || !ev) return;
          const q = String(ev.q || '').trim();
          const interrupted = !!ev.interrupted;
          const a = interrupted
            ? interruptedAnswerText(ev.a)
            : String(ev.a || '').trim();
          // Kesilen yanıtta kullanıcı balonu yeni soru için korunur; normal turda temizlenir.
          if (!interrupted) state.liveUserText = '';
          state.liveModelText = '';
          if (a) {
            const readLen = Number.isFinite(state.readLen) ? state.readLen : 0;
            if (!interrupted) state.lastReply = a;
            state.turns.push({
              q: q || '(Sesli soru)',
              a,
              n: readLen,
              at: Date.now(),
              ...(interrupted ? { interrupted: true } : {}),
            });
            state.liveTurnIndex = -1;
            persistThread();
          }
          renderThread();
        },
        onMetrics(info) {
          if (!state.open || myOpen !== state.openSeq || mySeq !== state.seq) return;
          state.liveMetricsText = (info && info.label) || '';
          const menu = $('listenMenu');
          if (menu && menu.dataset) menu.dataset.liveInterrupted = String(Number(info && info.interrupted) || 0);
          if (info && info.activeModel) state.liveActiveModel = String(info.activeModel);
          updateLiveBarUi();
        },
        onKeySlot(info) {
          if (!state.open || myOpen !== state.openSeq || mySeq !== state.seq) return;
          if (info && info.fallbackUsed) showHintNote('Yedek Gemini anahtarıyla devam ediliyor.');
        },
        onRefreshNeeded() {
          if (!state.open || myOpen !== state.openSeq || mySeq !== state.seq) return;
          startLiveSession({ refresh: true });
        },
        onError(code, detail) {
          if (!state.open || myOpen !== state.openSeq || mySeq !== state.seq) return;
          const fallbackDiag = code === 'no-config' ? 'no_key'
            : code === 'auth' ? 'auth'
            : code === 'quota' ? 'quota'
            : code === 'mic-denied' ? 'mic_denied'
            : code === 'audio-unavailable' ? 'audio_init'
            : 'network';
          const safeDiag = (typeof detail === 'string' ? detail.replace(/[^A-Za-z0-9_.:@-]/g, '').slice(0, 64) : '') || fallbackDiag;
          state.liveState = 'idle';
          state.listeningActive = false;
          state.liveUserText = '';
          state.liveModelText = '';
          state.liveMetricsText = safeDiag ? `Canlı hata · ${safeDiag}` : '';
          setMicLevel(0);
          setAudioOrbFlag(false);
          renderThread();
          const H = host();
          if (code === 'quota') {
            showErrorSpec({
              title: 'Canlı mod kotası doldu',
              text: 'Gemini Live kotası doldu. Ekonomik moda geçerek sohbete devam edebilirsin.',
              primary: { label: 'Ekonomik moda geç', act: 'switch-economic' },
              secondary: { label: 'Tekrar dene', act: 'live-retry' },
            });
            updateLiveBarUi();
            return;
          }
          if (code === 'mic-denied') {
            showError('mic-denied');
            updateLiveBarUi();
            return;
          }
          if (code === 'no-config' || code === 'auth') {
            showErrorSpec({
              title: code === 'auth' ? 'Gemini anahtarı reddedildi' : 'Gemini anahtarı eksik',
              text: code === 'auth'
                ? 'Canlı mod bağlantısı anahtarı kabul etmedi. Atölye ayarlarını kontrol et ya da Ekonomik moda geç.'
                : 'Canlı mod için Atölye bölümünden Gemini anahtarı ekle ya da Ekonomik moda geç.',
              primary: { label: 'Ekonomik moda geç', act: 'switch-economic' },
              secondary: { label: 'Tekrar dene', act: 'live-retry' },
            });
            updateLiveBarUi();
            return;
          }
          const msg = code === 'audio-unavailable'
            ? 'Ses hattı başlatılamadı. Tekrar dene ya da Ekonomik moda geç.'
            : 'Canlı bağlantı kurulamadı. Tekrar dene ya da Ekonomik moda geç.';
          showErrorSpec({
            title: 'Canlı mod başlatılamadı',
            text: safeDiag ? `${msg} (${safeDiag})` : msg,
            primary: { label: 'Ekonomik moda geç', act: 'switch-economic' },
            secondary: { label: 'Tekrar dene', act: 'live-retry' },
          });
          updateLiveBarUi();
          if (H && typeof H.toast === 'function') H.toast('Canlı mod başlatılamadı');
        },
      },
    });
  }
  function cancelAutoListenAndMic() {
    clearAutoListenTimer();
    if (state.liveState !== 'idle') stopLiveSession('paused');
    if (state.listeningActive || state.stoppingMic || state.transcribing || state.micAbort) {
      state.micSeq++;
      abortKey('micAbort');
      const N = net();
      try { if (N && typeof N.cancelListening === 'function') N.cancelListening(); } catch {}
      resetMicUi();
      if (state.orb === 'listening' || state.orb === 'thinking') setOrb('idle');
    }
  }
  function handleMicError(err) {
    const wasAuto = state.autoListenTriggered;
    resetMicUi();
    if (isAbort(err)) {
      if (state.orb === 'listening' || state.orb === 'thinking') setOrb('idle');
      return;
    }
    if (state.orb === 'listening' || state.orb === 'thinking') setOrb('idle');
    let kind = classify(err);
    if (!['mic-denied', 'mic-unsupported', 'mic-busy', 'no-speech', 'stt-fallback', 'stt-quota', 'stt-network'].includes(kind)) {
      const msg = String((err && err.message) || err || '').toLowerCase();
      if (/denied|permission|izin/.test(msg)) kind = 'mic-denied';
      else if (/busy|meşgul/.test(msg)) kind = 'mic-busy';
      else if (/unsupported|destek/.test(msg)) kind = 'mic-unsupported';
    }
    if (kind === 'no-speech') {
      showHintNote('Sesini anlayamadım. Konuşmak için küreye dokun ya da yazarak sor.');
      return;
    }
    // Web PWA'da kullanıcı dokunuşu olmadan başlayan otomatik dinleme engellenirse sessizce idle'a düş.
    if (wasAuto && !isNativeMicActive() && ['mic-denied', 'mic-busy', 'mic-unsupported'].includes(kind)) {
      showHintNote('Konuşmak için küreye dokun.');
      return;
    }
    if (kind === 'stt-fallback' || kind === 'stt-quota' || kind === 'stt-network') {
      const H = host();
      if (H && typeof H.toast === 'function') H.toast('Akıllı algılama ulaşılamadı, telefon mikrofonu kullanıldı');
      showHintNote('Telefon mikrofonu hazır. Konuşmak için küreye dokun ya da yazarak sor.');
      return;
    }
    if (['mic-denied', 'mic-unsupported', 'mic-busy'].includes(kind)) showError(kind);
    else showError(kind === 'no-text' ? 'generic' : kind, () => beginListening({ auto: false }));
  }
  function finishMicResult(res) {
    resetMicUi();
    if (!state.open) return;
    if (res && typeof res === 'object' && res.fallbackUsed) {
      const H = host();
      if (H && typeof H.toast === 'function') H.toast('Akıllı algılama ulaşılamadı, telefon mikrofonu kullanıldı');
    }
    if (res && typeof res === 'object' && res.ok === false) { handleMicError(res); return; }
    if (res && typeof res === 'object' && res.kind && ['denied', 'mic-denied', 'busy', 'mic-busy', 'unsupported', 'mic-unsupported'].includes(res.kind)) { handleMicError(res); return; }
    const text = normalizeText(res);
    if (!text) {
      setOrb('idle');
      showHintNote('Sesini anlayamadım. Konuşmak için küreye dokun ya da yazarak sor.');
      return;
    }
    sendMessage(text);
  }
  function sttHintsForCurrent() {
    const C = core();
    const cur = currentBook();
    if (C && typeof C.buildSttHints === 'function') {
      try {
        return C.buildSttHints({
          title: (cur && cur.title) || (state.context && state.context.title) || '',
          chapter: (state.context && state.context.chapter) || '',
          cast: state.cast,
        });
      } catch {}
    }
    return [];
  }
  function startRecognition() {
    const N = net();
    if (!N || typeof N.startListening !== 'function') { handleMicError({ code: 'mic-unsupported' }); return; }
    abortKey('micAbort');
    abortKey('speakAbort');
    abortKey('fillerAbort');
    abortKey('greetAbort');
    finishLiveSync();
    const myMic = ++state.micSeq;
    const ctrl = new AbortController();
    state.micAbort = ctrl;
    const hints = sttHintsForCurrent();
    let pending;
    try {
      pending = N.startListening({
        signal: ctrl.signal,
        mode: state.sttMode,
        hints,
        context: state.context,
        character: currentCharacter(),
        onMode: mode => {
          if (!state.open || myMic !== state.micSeq || !state.listeningActive) return;
          state.micMode = mode === 'audio' ? 'audio' : 'device';
          setAudioOrbFlag(state.micMode === 'audio');
          const txt = $('listenStateText');
          if (txt && state.orb === 'listening') txt.textContent = state.micMode === 'audio' ? 'Dinliyorum…' : STATE_TEXT.listening;
        },
        onRms: level => {
          if (!state.open || myMic !== state.micSeq || !state.listeningActive) return;
          setMicLevel(level);
        },
        onPartial: partial => {
          if (!state.open || myMic !== state.micSeq || !state.listeningActive) return;
          const clean = String(partial || '').trim();
          if (clean) {
            state.micPartial = clean.slice(-64);
            updateOrbControls();
          }
        },
        onTranscribing: () => {
          if (!state.open || myMic !== state.micSeq) return;
          state.listeningActive = false;
          state.stoppingMic = false;
          state.transcribing = true;
          setMicLevel(0);
          setAudioOrbFlag(false);
          setOrb('thinking', 'ask');
        },
      });
    } catch (err) {
      if (state.micAbort === ctrl) state.micAbort = null;
      handleMicError(err);
      return;
    }
    Promise.resolve(pending).then(res => {
      if (state.micAbort === ctrl) state.micAbort = null;
      if (!state.open || myMic !== state.micSeq) return;
      finishMicResult(res);
    }).catch(err => {
      if (state.micAbort === ctrl) state.micAbort = null;
      if (!state.open || myMic !== state.micSeq) return;
      if (state.orb === 'listening' || state.listeningActive || state.stoppingMic || state.transcribing) handleMicError(err);
    });
  }
  function beginListening({ auto = false } = {}) {
    clearAutoListenTimer();
    if (!net()) { if (!auto) showServiceError(); return; }
    if (!micSupported()) { if (!auto) showError('mic-unsupported'); return; }
    state.listeningActive = true;
    state.stoppingMic = false;
    state.transcribing = false;
    state.autoListenTriggered = !!auto;
    state.micMode = 'device';
    state.micPartial = '';
    hideHintNote();
    clearError();
    setOrb('listening', 'listen');
    startRecognition();
  }
  async function stopListeningAndSend() {
    const N = net();
    if (!N || typeof N.stopListening !== 'function') { resetMicUi(); setOrb('idle'); showServiceError(); return; }
    if (state.stoppingMic) return;
    state.stoppingMic = true;
    const myMic = state.micSeq;
    let res;
    try { res = await N.stopListening(); } catch (err) {
      if (!state.open || myMic !== state.micSeq) return;
      handleMicError(err);
      return;
    }
    // listen-io.js stopListening() void döner ve startListening() sözünü sonuçla çözer.
    if (res !== undefined && state.open && myMic === state.micSeq) {
      state.micSeq++;
      finishMicResult(res);
    }
  }
  function onOrbTap(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (!state.open) return;
    clearAutoListenTimer();
    if (isLiveEffective()) {
      const L = liveClient();
      if (state.liveState === 'speaking') {
        if (L && typeof L.interrupt === 'function') L.interrupt();
        return;
      }
      if (state.liveState === 'listening' || state.liveState === 'connecting' || state.liveState === 'reconnecting') {
        stopLiveSession('user');
        return;
      }
      clearError();
      startLiveSession();
      return;
    }
    if (!net()) { showServiceError(); return; }
    if (state.transcribing) {
      state.micSeq++;
      abortKey('micAbort');
      stopAudioAndMic();
      resetMicUi();
      setOrb('idle');
      return;
    }
    if (state.stoppingMic) return;
    if (state.listeningActive) {
      stopListeningAndSend();
      return;
    }
    if (state.orb === 'speaking') {
      // Manuel susturma: sesi hemen keser ve bu tur için otomatik dinlemeyi tetiklemez.
      state.seq++;
      abortKey('speakAbort');
      abortKey('greetAbort');
      abortKey('fillerAbort');
      finishLiveSync();
      stopAudioAndMic();
      setOrb('idle');
      return;
    }
    if (state.orb === 'thinking') {
      state.seq++;
      clearFillerTimer();
      abortKey('askAbort');
      abortKey('fillerAbort');
      stopAudioAndMic();
      state.pendingQ = '';
      state.pendingFiller = '';
      renderThread();
      setOrb('idle');
      return;
    }
    beginListening({ auto: false });
  }

  /* ---------- Yazılı görünüm ve geçmiş ---------- */
  function setTextMode(on) {
    state.textMode = !!on;
    if (state.textMode) cancelAutoListenAndMic();
    const voiceBar = $('listenVoiceBar');
    const textBar = $('listenTextBar');
    const pane = $('listenTextPane');
    if (voiceBar) voiceBar.hidden = state.textMode;
    if (textBar) textBar.hidden = !state.textMode;
    if (pane) pane.hidden = !state.textMode;
    if (state.textMode) {
      showChatTab();
      requestAnimationFrame(() => focusEl($('listenIn')));
    } else {
      const hp = $('listenHistPane');
      if (hp) hp.hidden = true;
      const ct = $('listenChatTab');
      const ht = $('listenHistTab');
      if (ct) ct.setAttribute('aria-selected', 'true');
      if (ht) ht.setAttribute('aria-selected', 'false');
    }
  }
  function showChatTab() {
    state.histTab = false;
    const ct = $('listenChatTab'), ht = $('listenHistTab'), hp = $('listenHistPane');
    if (ct) ct.setAttribute('aria-selected', 'true');
    if (ht) ht.setAttribute('aria-selected', 'false');
    if (hp) hp.hidden = true;
  }
  function showHistTab() {
    state.histTab = true;
    const ct = $('listenChatTab'), ht = $('listenHistTab'), hp = $('listenHistPane');
    if (ct) ct.setAttribute('aria-selected', 'false');
    if (ht) ht.setAttribute('aria-selected', 'true');
    if (hp) hp.hidden = false;
    loadHistory();
  }
  async function loadHistory() {
    const cur = currentBook();
    const H = host();
    const N = net();
    let raw = [];
    try {
      if (N && typeof N.listThreads === 'function') {
        raw = await N.listThreads(cur && cur.id, Number.isFinite(state.readLen) ? { readLen: state.readLen } : {});
      } else if (H && typeof H.listThreads === 'function') {
        raw = await H.listThreads(cur && cur.id);
      }
    } catch { raw = []; }
    if (!state.open) return;
    const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.threads) ? raw.threads : []);
    state.history = list.filter(t => t && typeof t === 'object');
    renderHistList(($('listenHistSearch') && $('listenHistSearch').value) || '');
  }
  function renderHistList(query) {
    const listBox = $('listenHistList');
    const empty = $('listenHistEmpty');
    if (!listBox) return;
    const q = String(query || '').trim();
    const cur = currentBook();
    let items = state.history.slice();
    const C = core();
    if (C && typeof C.searchThreads === 'function') {
      try {
        const opts = { bookId: cur && cur.id };
        if (Number.isFinite(state.readLen)) opts.readLen = state.readLen;
        const r = C.searchThreads(items, q, opts);
        if (Array.isArray(r)) items = r;
      } catch {}
    } else if (q) {
      const low = q.toLowerCase();
      items = items.filter(t => JSON.stringify(t).toLowerCase().includes(low));
    }
    listBox.textContent = '';
    if (!state.history.length) {
      if (empty) { empty.textContent = 'Henüz kayıtlı sohbet yok. İlk sorunu sorduğunda burada görünür.'; empty.hidden = false; }
      return;
    }
    if (!items.length) {
      if (empty) { empty.textContent = 'Aramaya uygun sohbet yok.'; empty.hidden = false; }
      return;
    }
    if (empty) empty.hidden = true;
    for (const t of items) {
      const clean = sanitizeThread(t) || t;
      const turns = turnsOf(clean);
      const who = clean.characterId || clean.who || '';
      const title = clean.characterName || clean.displayName || (who === narratorId() ? 'Anlatıcı' : who) || 'Sohbet';
      const last = t.snippet || (turns.length ? turns[turns.length - 1].a : '');
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'listenHistRow';
      row.setAttribute('aria-selected', String(state.histSelected && state.histSelected.id === clean.id));
      const titleEl = document.createElement('span');
      titleEl.className = 'listenHistTitle';
      titleEl.textContent = title;
      const prevEl = document.createElement('span');
      prevEl.className = 'listenHistPrev';
      prevEl.textContent = last;
      const metaEl = document.createElement('span');
      metaEl.className = 'listenHistMeta';
      metaEl.textContent = formatTime(clean.updatedAt);
      row.appendChild(titleEl);
      if (last) row.appendChild(prevEl);
      row.appendChild(metaEl);
      row.onclick = () => openHistThread(clean);
      listBox.appendChild(row);
    }
  }
  function openHistThread(thread) {
    const clean = sanitizeThread(thread) || thread;
    abortKey('greetAbort');
    abortKey('speakAbort');
    abortKey('fillerAbort');
    finishLiveSync();
    state.liveTurnIndex = -1;
    stopAudioAndMic();
    state.histSelected = clean;
    const cur = currentBook();
    const nid = narratorId();
    const prevWho = state.who;
    state.who = clean.characterId || clean.who || nid;
    state.whoLabel = clean.characterName || clean.displayName || (state.who === nid ? 'Anlatıcı' : state.who);
    if (state.who !== prevWho) {
      state.qSeq++;
      abortKey('qAbort');
      state.questionsFor = '';
      const qBox = $('listenQuestions');
      if (qBox) qBox.textContent = '';
    }
    state.threadId = clean.id || threadIdFor(cur && cur.id, state.who);
    state.threadCreatedAt = clean.createdAt || 0;
    state.pendingQ = '';
    state.pendingFiller = '';
    state.turns = turnsOf(clean);
    state.lastReply = state.turns.length ? state.turns[state.turns.length - 1].a : '';
    saveSessionSlot();
    renderThread();
    updatePerson();
    closeCast(false);
    hideHintNote();
    hideTtsNote();
    clearError();
    setOrb('idle');
    const cont = $('listenHistContinue');
    if (cont) cont.hidden = false;
    renderHistList(($('listenHistSearch') && $('listenHistSearch').value) || '');
  }

  /* ---------- Menü, temizleme, ses ve hız ---------- */
  function resetClearConfirm() {
    const row = $('listenClearRow'), box = $('listenClearConfirmBox');
    if (row) row.hidden = false;
    if (box) box.hidden = true;
  }
  function openClearConfirm() {
    const row = $('listenClearRow'), box = $('listenClearConfirmBox');
    if (row) row.hidden = true;
    if (box) box.hidden = false;
    requestAnimationFrame(() => focusEl($('listenClearCancel')));
  }
  function closeClearConfirm(restore) {
    resetClearConfirm();
    if (restore) focusEl($('listenClearRow'));
  }
  async function clearThreads() {
    const cur = currentBook();
    const H = host();
    const N = net();
    try {
      if (N && typeof N.clearBookThreads === 'function') await N.clearBookThreads(cur && cur.id);
      else if (H && typeof H.clearBookThreads === 'function') await H.clearBookThreads(cur && cur.id);
      else if (H && typeof H.deleteThread === 'function' && state.threadId) await H.deleteThread(state.threadId);
    } catch {}
    abortKey('greetAbort');
    abortKey('speakAbort');
    abortKey('fillerAbort');
    finishLiveSync();
    state.liveTurnIndex = -1;
    stopAudioAndMic();
    state.turns = [];
    state.sessionThreads = {};
    state.pendingQ = '';
    state.pendingFiller = '';
    state.threadCreatedAt = 0;
    state.lastReply = '';
    state.lastUserText = '';
    state.histSelected = null;
    const cont = $('listenHistContinue');
    if (cont) cont.hidden = true;
    renderThread();
    resetClearConfirm();
    state.who = narratorId();
    state.whoLabel = 'Anlatıcı';
    state.threadId = threadIdFor(cur && cur.id, narratorId());
    state.castLoaded = false;
    updatePerson();
    closeSub(true);
    hideHintNote();
    hideTtsNote();
    clearError();
    setOrb('idle');
    setQuestionsOpen(true);
    loadQuestionsFor('Anlatıcı', narratorId());
  }
  function renderVoiceList() {
    const box = $('listenVoiceList');
    if (!box) return;
    box.textContent = '';
    const C = core();
    const selected = voiceTargetVoice();
    updateVoicePickerHead();
    for (const name of voices()) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'listenVoiceRow';
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(name === selected));
      const info = document.createElement('div');
      info.className = 'listenVoiceInfo';
      const label = document.createElement('span');
      label.className = 'listenVoiceName';
      label.textContent = name;
      info.appendChild(label);
      const meta = C && typeof C.voiceMeta === 'function' ? C.voiceMeta(name) : null;
      if (meta && meta.label) {
        const sub = document.createElement('small');
        sub.className = 'listenVoiceMeta';
        sub.textContent = meta.label;
        info.appendChild(sub);
      }
      const check = document.createElement('span');
      check.className = 'listenVoiceCheck';
      check.setAttribute('aria-hidden', 'true');
      check.textContent = name === selected ? '✓' : '';
      row.appendChild(info);
      row.appendChild(check);
      row.onclick = () => selectVoice(name);
      box.appendChild(row);
    }
  }
  function saveManualVoice(bookId, target, name, gender) {
    const N = net();
    if (N && typeof N.setLockedVoice === 'function') {
      try {
        N.setLockedVoice(bookId, target, name, { src: 'manual', updatedAt: Date.now(), gender });
        return;
      } catch {}
    }
    const store = voiceStoreFor(bookId);
    store.voices[target] = {
      voice: name, src: 'manual', updatedAt: Date.now(),
      ...(target === narratorId() ? {} : { gender: normalizeTargetGender(gender) }),
    };
    safeLS.set('varak.listenVoices.' + bookId, JSON.stringify({ v: 1, voices: store.voices }));
  }
  function clearLockedVoice(bookId, target) {
    const N = net();
    if (N && typeof N.resetLockedVoice === 'function') {
      try { N.resetLockedVoice(bookId, target); return; } catch {}
    }
    const store = voiceStoreFor(bookId);
    if (!Object.prototype.hasOwnProperty.call(store.voices, target)) return;
    delete store.voices[target];
    if (Object.keys(store.voices).length) safeLS.set('varak.listenVoices.' + bookId, JSON.stringify({ v: 1, voices: store.voices }));
    else { try { localStorage.removeItem('varak.listenVoices.' + bookId); } catch {} }
  }
  function refreshVoiceAfterChange(target) {
    renderVoiceList();
    updatePerson();
    const currentSpeaker = state.who || narratorId();
    if (target !== currentSpeaker) return;
    const N = net();
    if (isLiveEffective()) {
      if (state.liveState !== 'idle' && !state.textMode) startLiveSession({ refresh: true });
      return;
    }
    abortKey('greetAbort');
    abortKey('speakAbort');
    abortKey('fillerAbort');
    try { if (N && typeof N.stopSpeaking === 'function') N.stopSpeaking(); } catch {}
    preloadActiveFiller();
  }
  function selectVoice(name) {
    if (!voices().includes(name)) return;
    const cur = currentBook();
    const bookId = cur && cur.id;
    const target = voiceTargetId();
    const nid = narratorId();
    const gender = target === nid ? 'u' : (voiceTargetCharacter().gender || 'u');
    if (bookId) saveManualVoice(bookId, target, name, gender);
    if (target === nid) {
      state.voice = name;
      savePrefs({ listenVoice: name });
    } else {
      const item = state.cast.find(c => c && c.id === target);
      if (item) item.voice = name;
    }
    refreshVoiceAfterChange(target);
  }
  function resetTargetVoice() {
    const cur = currentBook();
    const bookId = cur && cur.id;
    if (!bookId) return;
    const target = voiceTargetId();
    const nid = narratorId();
    clearLockedVoice(bookId, target);
    const locked = lockedVoiceEntry(bookId, target);
    if (locked && locked.voice) {
      if (target === nid) state.voice = locked.voice;
      else {
        const item = state.cast.find(c => c && c.id === target);
        if (item) item.voice = locked.voice;
      }
    } else if (target === nid) {
      state.voice = readVoice();
    } else {
      const item = state.cast.find(c => c && c.id === target);
      const gender = item ? item.gender : (state.who === target ? (currentCharacter().gender || 'u') : 'u');
      const style = characterStyle(bookId, target, gender);
      if (item) item.voice = style.voice;
    }
    refreshVoiceAfterChange(target);
  }
  function updateSpeedUi() {
    const val = $('listenSpeedVal');
    if (val) val.textContent = formatSpeed(state.speed);
    const range = $('listenSpeedRange');
    if (range) range.value = String(state.speed);
  }
  function setSpeed(v) {
    state.speed = clampSpeed(v);
    savePrefs({ listenSpeed: state.speed });
    updateSpeedUi();
  }
  function updateModeUi() {
    const econBtn = $('listenModeEcon');
    const liveBtn = $('listenModeLive');
    const note = $('listenModeNote');
    const sttRow = $('listenSttRow');
    const isLivePref = state.listenMode === 'live';
    const effectiveLive = isLiveEffective();
    if (econBtn) econBtn.setAttribute('aria-pressed', String(!isLivePref));
    if (liveBtn) liveBtn.setAttribute('aria-pressed', String(isLivePref));
    if (sttRow) sttRow.hidden = effectiveLive;
    if (note) {
      let msg = '';
      if (isLivePref && !hasLiveBridge()) msg = 'Canlı mod Android uygulamasında Gemini anahtarıyla çalışır.';
      else if (isLivePref && !hasGeminiTtsKeys()) msg = 'Canlı mod için Atölye bölümünden Gemini anahtarı ekle.';
      else if (effectiveLive) msg = '40 sn sessizlikte otomatik beklemeye geçer.';
      note.textContent = msg;
      note.hidden = !msg;
    }
    updateLiveBarUi();
    updateOrbControls();
  }
  function setListenMode(mode) {
    const next = mode === 'live' ? 'live' : 'economic';
    if (state.listenMode === next) { updateModeUi(); return; }
    state.listenMode = next;
    state.liveSleepNotice = false;
    savePrefs({ listenMode: next });
    stopLiveSession('mode-switch');
    stopAudioAndMic();
    clearError();
    hideHintNote();
    updateModeUi();
  }
  function updateSttUi() {
    const autoBtn = $('listenSttAuto');
    const devBtn = $('listenSttDevice');
    if (autoBtn) autoBtn.setAttribute('aria-pressed', String(state.sttMode !== 'device'));
    if (devBtn) devBtn.setAttribute('aria-pressed', String(state.sttMode === 'device'));
  }
  function setSttMode(mode) {
    state.sttMode = mode === 'device' ? 'device' : 'auto';
    savePrefs({ listenSttMode: state.sttMode });
    updateSttUi();
  }
  function updateAutoListenUi() {
    const row = $('listenAutoListenRow');
    const val = $('listenAutoListenVal');
    if (row) row.setAttribute('aria-pressed', String(!!state.listenAutoListen));
    if (val) val.textContent = state.listenAutoListen ? 'Açık' : 'Kapalı';
    updateOrbControls();
  }
  function setAutoListen(on) {
    state.listenAutoListen = !!on;
    if (!state.listenAutoListen) clearAutoListenTimer();
    savePrefs({ listenAutoListen: state.listenAutoListen });
    updateAutoListenUi();
  }
  function updateHapticUi() {
    const row = $('listenHapticRow');
    const val = $('listenHapticVal');
    if (row) row.setAttribute('aria-pressed', String(!!state.listenHaptic));
    if (val) val.textContent = state.listenHaptic ? 'Açık' : 'Kapalı';
    updateHapticDiagUi();
  }
  function setHaptic(on) {
    const next = !!on;
    const turnedOn = next && !state.listenHaptic;
    state.listenHaptic = next;
    savePrefs({ listenHaptic: state.listenHaptic });
    updateHapticUi();
    if (turnedOn) fireReplyHaptic();
  }
  function hideSubEls() {
    for (const id of Object.values(SUB)) { const n = $(id); if (n) n.hidden = true; }
  }
  function openSub(name) {
    if (!SUB[name]) return;
    // Canlı oturum sürerken ses değiştirme paneli açık kalabilmeli; diğer durumlarda eskisi gibi iptal et.
    if (isLiveEffective() && state.liveState !== 'idle' && (name === 'menu' || name === 'voice')) clearAutoListenTimer();
    else cancelAutoListenAndMic();
    hideSubEls();
    state.subSheet = name;
    const more = $('listenMore');
    if (more) more.setAttribute('aria-expanded', 'false');
    if (name === 'menu') { resetClearConfirm(); updateModeUi(); updateSttUi(); updateAutoListenUi(); updateHapticUi(); }
    else if (name === 'voice') { state.voiceTarget = state.who || narratorId(); renderVoiceList(); }
    else if (name === 'speed') updateSpeedUi();
    const box = $(SUB[name]);
    if (!box) return;
    box.hidden = false;
    requestAnimationFrame(() => {
      if (name === 'menu') focusEl($('listenClearRow'));
      else if (name === 'voice') focusEl(box.querySelector('.listenVoiceRow[aria-selected="true"]') || box.querySelector('.listenVoiceRow'));
      else focusEl($('listenSpeedMinus'));
    });
  }
  function closeSub(restore) {
    if (!state.subSheet) return;
    const was = state.subSheet;
    hideSubEls();
    state.subSheet = null;
    const more = $('listenMore');
    if (more) more.setAttribute('aria-expanded', 'false');
    if (was === 'voice') state.voiceTarget = '';
    if (was === 'menu') resetClearConfirm();
    if (restore !== false) focusEl(more);
  }

  /* ---------- Açılış / kapanış yaşam döngüsü ---------- */
  function resetSession() {
    state.seq++;
    state.qSeq++;
    state.castSeq++;
    state.micSeq++;
    if (state.castWaitTimer) { clearTimeout(state.castWaitTimer); state.castWaitTimer = 0; }
    if (state.castWaitResolve) { const resolve = state.castWaitResolve; state.castWaitResolve = null; resolve(); }
    abortAllOps();
    cancelLiveSyncTimer();
    state.liveSync = null;
    state.liveTurnIndex = -1;
    state.liveState = 'idle';
    state.liveUserText = '';
    state.liveModelText = '';
    state.liveMetricsText = '';
    state.liveSleepNotice = false;
    state.fillerPlaying = false;
    updateLiveBarUi();
    resetMicUi();
    state.turns = [];
    state.sessionThreads = {};
    state.pendingQ = '';
    state.pendingFiller = '';
    state.threadCreatedAt = 0;
    state.context = null;
    state.readLen = null;
    state.cast = [];
    state.castLoaded = false;
    state.castLoading = false;
    state.castOpen = false;
    state.castReadLen = null;
    state.castChapter = '';
    state.castPromise = null;
    setCastSearching(false);
    state.questionsOpen = true;
    state.subSheet = null;
    state.voiceTarget = '';
    state.textMode = false;
    state.histTab = false;
    state.histSelected = null;
    state.history = [];
    state.lastUserText = '';
    state.lastReply = '';
    state.ttsRetryText = '';
    state.questionsFor = '';
    hideSubEls();
    hideHintNote();
    hideTtsNote();
    hideJumpCard();
    clearError();
    const castSheet = $('listenCastSheet');
    if (castSheet) castSheet.hidden = true;
    const cont = $('listenHistContinue');
    if (cont) cont.hidden = true;
    const pane = $('listenTextPane');
    if (pane) pane.hidden = true;
    const voiceBar = $('listenVoiceBar');
    const textBar = $('listenTextBar');
    if (voiceBar) voiceBar.hidden = false;
    if (textBar) textBar.hidden = true;
    const thread = $('listenThread');
    if (thread) thread.textContent = '';
    const q = $('listenQuestions');
    if (q) { q.textContent = ''; q.hidden = false; }
    const qToggle = $('listenQuestionsToggle');
    if (qToggle) qToggle.setAttribute('aria-expanded', 'true');
    const greet = $('listenGreet');
    if (greet) greet.textContent = '';
  }
  function focusable(root) {
    if (!root) return [];
    const sel = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
    return [...root.querySelectorAll(sel)].filter(el => !el.hidden && !el.closest('[hidden]') && el.offsetParent !== null);
  }
  function refreshPersonData() {
    if (!state.open) return;
    const H = host();
    const cfg = H && typeof H.cfg === 'function' ? (H.cfg() || {}) : {};
    if (!cfg.key && !isLiveEffective() && !hasGeminiTtsKeys()) { showError('no-config'); return; }
    const N = net();
    if (!N) { showServiceError(); return; }
    clearError();
    state.castLoaded = false;
    renderThread();
    loadQuestionsFor(state.whoLabel, state.who);
  }
  async function open() {
    const H = host();
    if (!H) return;
    if (state.open) return;
    const cur = currentBook();
    if (!cur) { if (typeof H.toast === 'function') H.toast('Önce bir kitap aç'); return; }
    if (typeof H.openModal === 'function') H.openModal('#mListen');
    state.open = true;
    const myOpen = ++state.openSeq;
    state.seq++;
    document.body.classList.add('listenSheetOpen');
    resetSession();
    state.who = narratorId();
    state.whoLabel = 'Anlatıcı';
    state.threadId = threadIdFor(cur.id, state.who);
    state.voice = (lockedVoiceEntry(cur.id, narratorId()) || {}).voice || readVoice();
    state.speed = readSpeed();
    state.listenMode = readListenMode();
    state.sttMode = readSttMode();
    state.listenHaptic = readHaptic();
    state.listenAutoListen = readAutoListen();
    updatePerson();
    updateSpeedUi();
    updateModeUi();
    updateSttUi();
    updateAutoListenUi();
    updateHapticUi();
    setOrb('idle');
    focusEl($('listenPerson'));
    if (myOpen !== state.openSeq) return;
    const cfg = typeof H.cfg === 'function' ? (H.cfg() || {}) : {};
    if (!cfg.key && !isLiveEffective() && !hasGeminiTtsKeys()) { showError('no-config'); return; }
    const N = net();
    if (!N) { showServiceError(); return; }
    if (typeof N.collectReadContext === 'function') {
      try {
        const ctx = await N.collectReadContext();
        if (!state.open || myOpen !== state.openSeq) return;
        cacheContext(ctx);
        if (ctx && ctx.clipped && ctx.jump) {
          const shown = showJumpCard(ctx.jump, { noSavedText: false });
          if (shown) hideHintNote();
          else showHintNote(ctx.chapter ? `Kayıtlı okuma yerin (${ctx.chapter}) esas alındı.` : 'Kayıtlı okuma yerin esas alındı.');
        } else if (ctx && ctx.clipped) {
          hideJumpCard();
          showHintNote(ctx.chapter ? `Kayıtlı okuma yerin (${ctx.chapter}) esas alındı.` : 'Kayıtlı okuma yerin esas alındı.');
        } else {
          hideJumpCard();
        }
      } catch (err) {
        if (!state.open || myOpen !== state.openSeq || isAbort(err)) return;
        const kind = classify(err);
        if (kind === 'no-text' && err && err.jump) {
          const shown = showJumpCard(err.jump, { noSavedText: true });
          if (shown) {
            clearError();
            const greet = $('listenGreet');
            if (greet) greet.textContent = greetingFor(currentCharacter());
            const qBox = $('listenQuestions');
            if (qBox) qBox.textContent = '';
            return;
          }
          showError('no-text');
          return;
        }
        if (kind === 'no-text') { showError('no-text'); return; }
      }
    }
    if (!state.open || myOpen !== state.openSeq) return;
    const flowSeq = state.seq;
    renderThread();
    loadQuestionsFor(state.whoLabel, state.who);
    const canAutoSearch = !state.pendingJump && !!state.context && state.open && myOpen === state.openSeq;
    if (canAutoSearch) {
      const castTask = loadCast();
      let timedOut = false;
      await Promise.race([
        castTask,
        new Promise(resolve => {
          if (state.castWaitTimer) clearTimeout(state.castWaitTimer);
          state.castWaitResolve = resolve;
          state.castWaitTimer = setTimeout(() => {
            state.castWaitTimer = 0;
            state.castWaitResolve = null;
            timedOut = true;
            resolve();
          }, CAST_OPEN_WAIT_MS);
        }),
      ]);
      if (state.castWaitTimer) { clearTimeout(state.castWaitTimer); state.castWaitTimer = 0; }
      state.castWaitResolve = null;
      if (!state.open || myOpen !== state.openSeq || state.seq !== flowSeq) return;
      if (timedOut) {
        state.castSeq++;
        abortKey('castAbort');
        state.castPromise = null;
        state.castLoading = false;
        setCastSearching(false);
        showCastState('');
      } else {
        const lockedNarrator = lockedVoiceEntry(cur.id, narratorId());
        if (lockedNarrator && lockedNarrator.voice) state.voice = lockedNarrator.voice;
      }
    }
    if (!state.open || myOpen !== state.openSeq || state.seq !== flowSeq) return;
    if (isLiveEffective()) {
      if (state.listenAutoListen && !state.pendingJump) startLiveSession();
      return;
    }
    speakGreeting();
    preloadActiveFiller();
  }
  function stopAudioAndMic() {
    if (state.liveState !== 'idle') stopLiveSession('stop');
    const N = net();
    if (!N) return;
    try { if (typeof N.stopSpeaking === 'function') N.stopSpeaking(); } catch {}
    try { if (typeof N.cancelListening === 'function') N.cancelListening(); } catch {}
  }
  function close() {
    if (!state.open) return;
    const H = host();
    state.open = false;
    state.openSeq++;
    stopAudioAndMic();
    resetSession();
    closeCast(false);
    document.body.classList.remove('listenSheetOpen');
    if (H && typeof H.hideModal === 'function') {
      try { H.hideModal('#mListen'); } catch {}
    }
    focusEl($('footListen'));
  }
  function onSheetClose() {
    state.open = false;
    state.openSeq++;
    stopAudioAndMic();
    resetSession();
    document.body.classList.remove('listenSheetOpen');
  }
  function onBookClose() {
    if (state.open) {
      if (state.turns.length) persistThread();
      stopAudioAndMic();
      const H = host();
      state.open = false;
      state.openSeq++;
      document.body.classList.remove('listenSheetOpen');
      if (H && typeof H.hideModal === 'function') { try { H.hideModal('#mListen'); } catch {} }
    }
    resetSession();
    state.dismissedJumpKey = '';
    state.who = narratorId();
    state.whoLabel = 'Anlatıcı';
    state.threadId = '';
    updatePerson();
  }
  function onLocationChange() {
    if (!state.open) return;
    state.context = null;
    const N = net();
    const myOpen = state.openSeq;
    if (N && typeof N.collectReadContext === 'function') {
      Promise.resolve(N.collectReadContext()).then(ctx => {
        if (!state.open || myOpen !== state.openSeq) return;
        cacheContext(ctx);
        if (ctx && ctx.clipped && ctx.jump) {
          const shown = showJumpCard(ctx.jump, { noSavedText: false });
          if (shown) hideHintNote();
        } else {
          hideJumpCard();
        }
        if (state.castOpen || shouldRefreshCastOnMove()) loadCast();
        if (state.who === narratorId() || state.questionsFor === state.who) loadQuestionsFor(state.whoLabel, state.who);
      }).catch(err => {
        if (!state.open || myOpen !== state.openSeq || isAbort(err)) return;
        if (classify(err) === 'no-text' && err && err.jump) showJumpCard(err.jump, { noSavedText: true });
      });
      return;
    }
    if (state.castOpen || shouldRefreshCastOnMove()) loadCast();
    if (state.who === narratorId() || state.questionsFor === state.who) loadQuestionsFor(state.whoLabel, state.who);
  }

  /* ---------- Olay bağlama ---------- */
  const foot = $('footListen');
  if (foot) {
    const openFromButton = e => {
      if (e) { if (e.preventDefault) e.preventDefault(); if (e.stopPropagation) e.stopPropagation(); }
      open();
    };
    foot.addEventListener('click', openFromButton);
    foot.addEventListener('pointerdown', e => { if (e && e.stopPropagation) e.stopPropagation(); });
    foot.addEventListener('touchstart', e => { if (e && e.stopPropagation) e.stopPropagation(); }, { passive: true });
    foot.addEventListener('touchend', e => { if (e && e.stopPropagation) e.stopPropagation(); }, { passive: true });
  }
  const on = (id, ev, fn, o) => { const n = $(id); if (n) n.addEventListener(ev, fn, o); };
  on('listenClose', 'click', close);
  on('listenPerson', 'click', () => { if (state.castOpen) closeCast(true); else openCast(); });
  on('listenQuestionsToggle', 'click', () => {
    const next = !state.questionsOpen;
    if (next) cancelAutoListenAndMic();
    setQuestionsOpen(next, { scroll: true });
  });
  on('listenCastClose', 'click', () => closeCast(true));
  on('listenCastRefresh', 'click', () => loadCast({ force: true }));
  on('listenCastRetry', 'click', () => { showCastState('loading'); loadCast({ force: true }); });
  on('listenJumpConfirm', 'click', confirmJumpAndRefresh);
  on('listenJumpStay', 'click', stayAtSavedPlace);
  on('listenMore', 'click', () => { if (state.subSheet === 'menu') closeSub(true); else openSub('menu'); });
  on('listenOrb', 'click', onOrbTap);
  on('listenTextToggle', 'click', () => setTextMode(true));
  on('listenVoiceBack', 'click', () => setTextMode(false));
  on('listenForm', 'submit', e => {
    if (e) e.preventDefault();
    const inp = $('listenIn');
    const val = inp ? inp.value : '';
    if (inp) inp.value = '';
    sendMessage(val);
  });
  on('listenChatTab', 'click', showChatTab);
  on('listenHistTab', 'click', showHistTab);
  on('listenHistSearch', 'input', e => renderHistList(e && e.target ? e.target.value : ''));
  on('listenHistContinue', 'click', () => { showChatTab(); focusEl($('listenIn')); });
  on('listenTtsRetry', 'click', () => {
    const text = state.ttsRetryText || state.lastReply;
    hideTtsNote();
    if (text) speakReply(text);
  });
  on('listenClearRow', 'click', openClearConfirm);
  on('listenClearCancel', 'click', () => closeClearConfirm(true));
  on('listenClearConfirm', 'click', clearThreads);
  on('listenVoiceRow', 'click', () => { closeSub(false); openSub('voice'); });
  on('listenSpeedRow', 'click', () => { closeSub(false); openSub('speed'); });
  on('listenModeEcon', 'click', () => setListenMode('economic'));
  on('listenModeLive', 'click', () => setListenMode('live'));
  on('listenSttAuto', 'click', () => setSttMode('auto'));
  on('listenSttDevice', 'click', () => setSttMode('device'));
  on('listenAutoListenRow', 'click', () => setAutoListen(!state.listenAutoListen));
  on('listenHapticRow', 'click', () => setHaptic(!state.listenHaptic));
  on('listenVoiceClose', 'click', () => closeSub(true));
  on('listenVoiceReset', 'click', resetTargetVoice);
  on('listenSpeedClose', 'click', () => closeSub(true));
  on('listenSpeedMinus', 'click', () => setSpeed(state.speed - 0.1));
  on('listenSpeedPlus', 'click', () => setSpeed(state.speed + 0.1));
  on('listenSpeedRange', 'input', e => setSpeed(e && e.target ? e.target.value : state.speed));
  for (const id of [...Object.values(SUB), 'listenCastSheet']) {
    const node = $(id);
    if (node) node.addEventListener('click', e => e.stopPropagation());
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && state.open) {
      // Android'de Canlı mod izin penceresi visibilitychange tetikleyebilir; gerçek arka planı native onPause kapatır.
      if (state.liveState !== 'idle' && hasLiveBridge()) return;
      cancelAutoListenAndMic();
    }
  });

  document.addEventListener('click', e => {
    if (!state.open) return;
    const t = e.target;
    if (!t || typeof t.closest !== 'function') return;
    if (state.subSheet) {
      const box = $(SUB[state.subSheet]);
      if (box && !box.contains(t) && !t.closest('.listenSub') && !t.closest('#listenMore')) closeSub(true);
    }
    if (state.castOpen) {
      const cs = $('listenCastSheet');
      if (cs && !cs.contains(t) && !t.closest('#listenPerson')) closeCast(true);
    }
  });

  document.addEventListener('keydown', e => {
    if (!state.open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (state.subSheet) closeSub(true);
      else if (state.castOpen) closeCast(true);
      else close();
      return;
    }
    if (e.key !== 'Tab') return;
    const modal = $('mListen');
    if (!modal) return;
    let root = modal;
    if (state.subSheet) root = $(SUB[state.subSheet]);
    else if (state.castOpen) root = $('listenCastSheet');
    const list = focusable(root);
    if (!list.length) return;
    const active = document.activeElement;
    const first = list[0], last = list[list.length - 1];
    if (e.shiftKey) {
      if (active === first || !root.contains(active)) { e.preventDefault(); last.focus(); }
    } else if (active === last || !root.contains(active)) {
      e.preventDefault(); first.focus();
    }
    e.stopPropagation();
  }, true);

  const previousBack = typeof window.varakBack === 'function' ? window.varakBack : null;
  if (previousBack) {
    window.varakBack = () => {
      if (state.open) {
        if (state.subSheet) { closeSub(true); return '1'; }
        if (state.castOpen) { closeCast(true); return '1'; }
        close();
        return '1';
      }
      return previousBack();
    };
  }

  window.VarakListen = { open, close, onSheetClose, onBookClose, onLocationChange };
})();
