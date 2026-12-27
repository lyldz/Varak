/* Varak Dinle arayüzü: tam ekran dinleme sayfası, kişi listesi, ses/hız seçici ve yazılı sohbet. */
(() => {
  'use strict';

  const FALLBACK_VOICES = ['Achernar', 'Achird', 'Algenib', 'Algieba', 'Alnilam', 'Aoede', 'Autonoe', 'Callirrhoe', 'Charon', 'Despina', 'Enceladus', 'Erinome', 'Fenrir', 'Gacrux', 'Iapetus', 'Kore', 'Laomedeia', 'Leda', 'Orus', 'Puck', 'Pulcherrima', 'Rasalgethi', 'Sadachbia', 'Sadaltager', 'Schedar', 'Sulafat', 'Umbriel', 'Vindemiatrix', 'Zephyr', 'Zubenelgenubi'];
  const DEFAULT_NARRATOR = 'narrator';
  const STATE_TEXT = { idle: 'Hazır', listening: 'Dinliyor…', thinking: 'Düşünüyor…', speaking: 'Konuşuyor', error: 'Hata' };
  const ERR = {
    offline: { title: 'Çevrimdışı', text: 'İnternet bağlantısı yok. Bağlanınca tekrar dene.', primary: { label: 'Tekrar dene', act: 'retry' } },
    'no-connection': { title: 'Bağlantı kurulu değil', text: 'Varak Dinle için bağlantı kurulu değil. Ayarlardan bağlantı kodunu gir.', primary: { label: 'Ayarları aç', act: 'settings' } },
    auth: { title: 'Bağlantı reddedildi', text: 'Bağlantı reddedildi. Ayarlardaki bağlantı kodunu kontrol et.', primary: { label: 'Ayarları aç', act: 'settings' }, secondary: { label: 'Tekrar dene', act: 'retry' } },
    quota: { title: 'Yapay zeka kotası doldu', text: "Yapay zeka kotası doldu. Bir süre sonra tekrar dene; acilse Ayarlar'dan bağlantını kontrol et.", primary: { label: 'Tekrar dene', act: 'retry' }, secondary: { label: 'Ayarları aç', act: 'settings' } },
    'mic-denied': { title: 'Mikrofon izni kapalı', text: 'Mikrofon izni kapalı. Ayarlardan Varak için mikrofonu aç ya da yazarak sor.', primary: { label: 'Yazılı sohbet', act: 'text' }, secondary: { label: 'Tekrar dene', act: 'mic-retry' } },
    'mic-unsupported': { title: 'Ses tanıma yok', text: 'Bu cihazda ses tanıma yok. Yazarak sorabilirsin.', primary: { label: 'Yazılı sohbet', act: 'text' } },
    'mic-busy': { title: 'Mikrofon kullanılamıyor', text: 'Mikrofon kullanılamıyor. Biraz sonra tekrar dene.', primary: { label: 'Tekrar dene', act: 'mic-retry' }, secondary: { label: 'Yazılı sohbet', act: 'text' } },
    'no-text': { title: 'Okunacak yer yok', text: 'Bu kitapta henüz okunacak bir yer yok. Okumaya başlayınca Varak Dinle açılır.', primary: { label: 'Kitaba dön', act: 'close' } },
    generic: { title: 'Bir şeyler ters gitti', text: 'Bir şeyler ters gitti. Tekrar dene.', primary: { label: 'Tekrar dene', act: 'retry' } },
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

  const state = {
    open: false, seq: 0, castSeq: 0, qSeq: 0, openSeq: 0,
    who: '', whoLabel: 'Anlatıcı', turns: [], threadId: '',
    cast: [], castLoaded: false, castOpen: false,
    subSheet: null, textMode: false, histTab: false, histSelected: null, history: [],
    voice: 'Kore', speed: 1, orb: 'idle',
    recording: false, listeningActive: false, lockedListening: false, pressStart: 0,
    lastUserText: '', lastReply: '', ttsRetryText: '', retry: null,
    questionsFor: '', hintText: '',
  };

  function clampSpeed(v) {
    const C = core();
    if (C && typeof C.clampSpeed === 'function') {
      try { const r = Number(C.clampSpeed(v)); if (Number.isFinite(r)) return Math.round(Math.max(0.5, Math.min(2, r)) * 10) / 10; } catch {}
    }
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(Math.max(0.5, Math.min(2, n)) * 10) / 10 : 1;
  }
  function readVoice() {
    const saved = safeLS.get('varak.listenVoice');
    const list = voices();
    if (saved && list.includes(saved)) return saved;
    return list.includes('Kore') ? 'Kore' : list[0];
  }
  function readSpeed() {
    const saved = safeLS.get('varak.listenSpeed');
    const n = saved == null ? NaN : Number(saved);
    const C = core();
    const def = C && Number.isFinite(Number(C.DEFAULT_SPEED)) ? Number(C.DEFAULT_SPEED) : 1;
    return clampSpeed(Number.isFinite(n) ? n : def);
  }
  function voices() {
    const s = typeof window !== 'undefined' && window.VarakSettings && Array.isArray(window.VarakSettings.TTS_VOICES) ? window.VarakSettings.TTS_VOICES : null;
    return s && s.length ? s.slice() : FALLBACK_VOICES.slice();
  }
  function formatSpeed(v) {
    try { return `${Number(v).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}×`; } catch { return `${String(v).replace('.', ',')}×`; }
  }
  function formatTime(ts) {
    if (!ts) return '';
    try { return new Date(ts).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
  }
  function threadIdFor(bookId, who) { return `${String(bookId || '')}|${String(who || '')}`; }
  function normalizeCast(raw) {
    if (Array.isArray(raw)) return raw;
    if (raw && Array.isArray(raw.cast)) return raw.cast;
    if (raw && Array.isArray(raw.characters)) return raw.characters;
    if (raw && Array.isArray(raw.people)) return raw.people;
    return [];
  }
  function castName(item) {
    if (typeof item === 'string') return item.trim();
    if (!item || typeof item !== 'object') return '';
    return String(item.name || item.displayName || item.title || item.who || '').trim();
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
      for (const k of ['text', 'transcript', 'reply', 'answer', 'result', 'value']) {
        if (typeof res[k] === 'string' && res[k].trim()) return res[k].trim();
      }
      if (Array.isArray(res.results) && res.results.length) return res.results.map(x => normalizeText(x)).filter(Boolean).join(' ').trim();
      if (Array.isArray(res.segments) && res.segments.length) return res.segments.map(x => normalizeText(x)).filter(Boolean).join(' ').trim();
      if (res.alternatives && Array.isArray(res.alternatives) && res.alternatives.length) return normalizeText(res.alternatives[0]);
    }
    return '';
  }
  function classify(err) {
    const C = core();
    if (C && typeof C.classifyError === 'function') {
      try {
        const r = C.classifyError(err);
        if (typeof r === 'string' && r) return r;
        if (r && typeof r.kind === 'string' && r.kind) return r.kind;
      } catch {}
    }
    if (err && typeof err === 'object') {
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
    const C = core();
    if (C && typeof C.sanitizeThread === 'function') {
      try { const s = C.sanitizeThread(raw); if (s && typeof s === 'object') return s; } catch {}
    }
    return raw && typeof raw === 'object' ? raw : null;
  }
  function turnsOf(thread) {
    if (!thread || !Array.isArray(thread.turns)) return [];
    return thread.turns.map(t => ({
      role: t && (t.role === 'user' || t.from === 'user') ? 'user' : 'character',
      text: String((t && (t.text || t.content || t.message)) || ''),
    })).filter(t => t.text);
  }

  /* ---------- Görünüm durumları ---------- */
  function setOrb(next) {
    const valid = ['idle', 'listening', 'thinking', 'speaking', 'error'];
    let out = valid.includes(next) ? next : 'idle';
    const C = core();
    if (C && typeof C.nextState === 'function') {
      try { const r = C.nextState(state.orb, out); if (typeof r === 'string' && valid.includes(r)) out = r; } catch {}
    }
    state.orb = out;
    const orb = $('listenOrb');
    if (orb) orb.dataset.state = out;
    const orbSmall = $('listenPersonOrb');
    if (orbSmall) orbSmall.dataset.state = out;
    const txt = $('listenStateText');
    if (txt) txt.textContent = STATE_TEXT[out] || STATE_TEXT.idle;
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
        beginMicRetry();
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
    setOrb('error');
  }
  function showError(kind, retry) {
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
    if (sheet) sheet.dataset.sp = String(Math.max(0, idx) % 8);
  }
  function updatePerson() {
    const name = $('listenPersonName');
    if (name) name.textContent = state.whoLabel || 'Anlatıcı';
    setSpIndex(state.who === narratorId() ? 0 : (Math.max(0, state.cast.findIndex(c => castName(c) === state.who)) + 1 || 0));
  }

  function renderThread() {
    const box = $('listenThread');
    if (!box) return;
    box.textContent = '';
    for (const t of state.turns) {
      const div = document.createElement('div');
      div.className = `listenMsg ${t.role === 'user' ? 'listenUser' : 'listenA'}`;
      div.textContent = t.text;
      box.appendChild(div);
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
  function characterGreeting(name) {
    const C = core();
    if (C && typeof C.getCharacterStyle === 'function') {
      try {
        const r = C.getCharacterStyle(name);
        if (typeof r === 'string' && r) return r;
        if (r && typeof r === 'object') {
          for (const k of ['greeting', 'hello', 'line', 'intro', 'text']) if (typeof r[k] === 'string' && r[k]) return r[k];
        }
      } catch {}
    }
    return `${name} ile konuşuyorsun. Ne sormak istersin?`;
  }
  async function loadQuestionsFor(label, who) {
    const seq = ++state.qSeq;
    state.questionsFor = who;
    const greet = $('listenGreet');
    if (greet) greet.textContent = who === narratorId() ? 'Merhaba. Okuduğun yer hakkında ne sormak istersin?' : characterGreeting(label);
    renderQuestionsLoading();
    const N = net();
    const cur = currentBook();
    const H = host();
    if (!N || !cur) { if (seq === state.qSeq) renderQNote('Sorular yüklenemedi.', true); return; }
    try {
      let raw;
      if (typeof N.fetchQuestions === 'function') {
        raw = await N.fetchQuestions({ bookId: cur.id, who, label, host: H });
      } else raw = [];
      if (seq !== state.qSeq || !state.open) return;
      const C = core();
      let list;
      if (typeof raw === 'string' && C && typeof C.parseQuestions === 'function') {
        try { list = normalizeQuestions(C.parseQuestions(raw)); } catch { list = normalizeQuestions(raw); }
      } else list = normalizeQuestions(raw);
      renderQuestions(list);
    } catch (err) {
      if (seq !== state.qSeq || !state.open) return;
      const kind = classify(err);
      if (kind === 'no-connection' || kind === 'auth' || kind === 'quota' || kind === 'offline') showError(kind, () => loadQuestionsFor(label, who));
      else renderQNote('Sorular yüklenemedi.', true);
    }
  }

  /* ---------- Kişi listesi ---------- */
  function renderCastList() {
    const list = $('listenCastList');
    if (!list) return;
    list.textContent = '';
    const narratorRow = document.createElement('button');
    narratorRow.type = 'button';
    narratorRow.className = 'listenCastRow listenCastNarrator';
    narratorRow.setAttribute('role', 'option');
    narratorRow.dataset.who = narratorId();
    narratorRow.setAttribute('aria-selected', String(state.who === narratorId()));
    narratorRow.textContent = 'Anlatıcı';
    narratorRow.onclick = () => selectWho(narratorId(), 'Anlatıcı');
    list.appendChild(narratorRow);
    for (const item of state.cast) {
      const name = castName(item);
      if (!name || name === narratorId()) continue;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'listenCastRow';
      row.setAttribute('role', 'option');
      row.dataset.who = name;
      row.setAttribute('aria-selected', String(state.who === name));
      row.textContent = name;
      row.onclick = () => selectWho(name, name);
      list.appendChild(row);
    }
  }
  function showCastState(which) {
    for (const [id, key] of [['listenCastLoading', 'loading'], ['listenCastEmpty', 'empty'], ['listenCastError', 'error']]) {
      const n = $(id);
      if (n) n.hidden = which !== key;
    }
  }
  async function loadCast() {
    const seq = ++state.castSeq;
    state.castLoaded = false;
    showCastState('loading');
    renderCastList();
    const N = net();
    const cur = currentBook();
    const H = host();
    if (!N || !cur) {
      if (seq === state.castSeq) { showCastState('error'); }
      return;
    }
    try {
      let ctx = { bookId: cur.id, cur };
      if (typeof N.collectReadContext === 'function') {
        ctx = await N.collectReadContext({ host: H, book: cur, bookId: cur.id });
      }
      if (seq !== state.castSeq || !state.open) return;
      const raw = typeof N.fetchCast === 'function' ? await N.fetchCast(ctx, { bookId: cur.id, host: H }) : [];
      if (seq !== state.castSeq || !state.open) return;
      let cast = normalizeCast(raw);
      const C = core();
      if (typeof raw === 'string' && C && typeof C.parseCast === 'function') {
        try { const p = C.parseCast(raw); if (Array.isArray(p)) cast = p; } catch {}
      }
      if (C && typeof C.pickCast === 'function') {
        try { const p = C.pickCast(cast, { location: H && typeof H.getLocation === 'function' ? H.getLocation() : null, cur }); if (Array.isArray(p)) cast = p; } catch {}
      }
      state.cast = cast;
      state.castLoaded = true;
      renderCastList();
      showCastState(cast.length ? '' : 'empty');
      if (state.who !== narratorId() && !cast.some(c => castName(c) === state.who)) selectWho(narratorId(), 'Anlatıcı');
    } catch {
      if (seq !== state.castSeq || !state.open) return;
      state.cast = [];
      renderCastList();
      showCastState('error');
    }
  }
  function openCast() {
    if (state.castOpen) return;
    state.castOpen = true;
    const person = $('listenPerson');
    if (person) person.setAttribute('aria-expanded', 'true');
    const sheet = $('listenCastSheet');
    if (sheet) sheet.hidden = false;
    if (state.castLoaded) { renderCastList(); showCastState(state.cast.length ? '' : 'empty'); }
    else loadCast();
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
    if (restore !== false) focusEl(person);
  }
  function selectWho(who, label) {
    const cur = currentBook();
    state.who = who;
    state.whoLabel = label || (who === narratorId() ? 'Anlatıcı' : who);
    state.threadId = threadIdFor(cur && cur.id, who);
    state.histSelected = null;
    const cont = $('listenHistContinue');
    if (cont) cont.hidden = true;
    updatePerson();
    closeCast(true);
    hideHintNote();
    hideTtsNote();
    clearError();
    setOrb('idle');
    loadThreadForCurrent().then(() => renderThread());
    loadQuestionsFor(state.whoLabel, who);
  }

  /* ---------- Thread kaydı ---------- */
  async function loadThreadForCurrent() {
    const cur = currentBook();
    if (!cur) { state.turns = []; return; }
    const id = state.threadId || threadIdFor(cur.id, state.who);
    state.threadId = id;
    const H = host();
    const N = net();
    let raw = null;
    try {
      if (H && typeof H.getThread === 'function') raw = await H.getThread(id);
      else if (N && typeof N.getThread === 'function') raw = await N.getThread(id);
      else if (H && typeof H.listThreads === 'function') {
        const list = await H.listThreads(cur.id);
        let arr = [];
        if (Array.isArray(list)) arr = list;
        else if (list && Array.isArray(list.threads)) arr = list.threads;
        raw = arr.find(t => t && (t.id === id || (t.bookId === cur.id && t.who === state.who))) || null;
      }
    } catch { raw = null; }
    const clean = sanitizeThread(raw);
    state.turns = turnsOf(clean && clean.turns ? clean : raw);
  }
  async function persistThread() {
    const cur = currentBook();
    if (!cur || !state.open) return;
    const H = host();
    const N = net();
    const id = state.threadId || threadIdFor(cur.id, state.who);
    const rec = { id, bookId: cur.id, who: state.who, displayName: state.whoLabel, updatedAt: Date.now(), turns: state.turns.slice() };
    try {
      if (H && typeof H.saveThread === 'function') await H.saveThread(rec);
      else if (N && typeof N.saveThread === 'function') await N.saveThread(rec);
    } catch {}
  }

  /* ---------- Soru sorma ve seslendirme ---------- */
  function retrySend(text) {
    if (state.turns.length && state.turns[state.turns.length - 1].role === 'user') {
      state.turns.pop();
      renderThread();
    }
    sendMessage(text);
  }
  async function sendMessage(text) {
    const clean = String(text == null ? '' : text).trim();
    if (!clean || !state.open) return;
    const H = host();
    const N = net();
    const cur = currentBook();
    if (!H || !cur) return;
    const cfg = typeof H.cfg === 'function' ? (H.cfg() || {}) : {};
    if (!cfg.key) { showError('no-connection'); return; }
    if (!N) { showServiceError(); return; }
    hideHintNote();
    hideTtsNote();
    clearError();
    state.lastUserText = clean;
    state.turns.push({ role: 'user', text: clean });
    renderThread();
    setOrb('thinking');
    const seq = state.seq;
    const history = state.turns.slice(0, -1);
    let res;
    try {
      if (typeof N.askCharacter !== 'function') throw Object.assign(new Error('Servis hazır değil'), { kind: 'generic' });
      res = await N.askCharacter({
        bookId: cur.id, book: cur, who: state.who, label: state.whoLabel,
        text: clean, history, voice: state.voice, speed: state.speed, host: H,
      });
      if (res && typeof res === 'object' && res.ok === false) throw res;
    } catch (err) {
      if (!state.open || seq !== state.seq) return;
      const kind = classify(err);
      if (kind === 'tts-quota' || kind === 'tts-network') { setOrb('idle'); showError(kind); return; }
      showError(kind, () => retrySend(clean));
      return;
    }
    if (!state.open || seq !== state.seq) return;
    const reply = normalizeText(res);
    if (!reply) {
      showError('generic', () => retrySend(clean));
      return;
    }
    state.lastReply = reply;
    state.turns.push({ role: 'character', text: reply });
    renderThread();
    persistThread();
    speakReply(reply);
  }
  function speakReply(text) {
    const N = net();
    const cur = currentBook();
    if (!N || typeof N.speakText !== 'function' || !text) { setOrb('idle'); return; }
    hideTtsNote();
    setOrb('speaking');
    const seq = state.seq;
    Promise.resolve()
      .then(() => N.speakText({
        text, voice: state.voice, speed: state.speed,
        bookId: cur && cur.id, who: state.who, host: host(),
      }))
      .then(() => {
        if (!state.open || seq !== state.seq) return;
        if (state.orb === 'speaking') setOrb('idle');
      })
      .catch(err => {
        if (!state.open || seq !== state.seq) return;
        setOrb('idle');
        const kind = classify(err);
        if (kind === 'tts-quota') showTtsNote('Ses üretilemedi (kota). Cevap yazılı gösteriliyor.', text);
        else showTtsNote('Ses üretilemedi. Cevap yazılı gösteriliyor.', text);
      });
  }

  /* ---------- Mikrofon (Android native köprü) ---------- */
  function micSupported() {
    const N = net();
    if (!N || typeof N.isMicSupported !== 'function') return false;
    try { return !!N.isMicSupported(); } catch { return false; }
  }
  function resetMicUi() {
    state.recording = false;
    state.listeningActive = false;
    state.lockedListening = false;
    state.pressStart = 0;
    const mic = $('listenMic');
    if (mic) mic.setAttribute('aria-pressed', 'false');
    const hint = $('listenMicHint');
    if (hint) hint.textContent = 'Basılı tut, söyle';
  }
  function handleMicError(err) {
    resetMicUi();
    if (state.orb === 'listening') setOrb('idle');
    let kind = classify(err);
    if (!['mic-denied', 'mic-unsupported', 'mic-busy'].includes(kind)) {
      const msg = String((err && err.message) || err || '').toLowerCase();
      if (/denied|permission|izin/.test(msg)) kind = 'mic-denied';
      else if (/busy|meşgul/.test(msg)) kind = 'mic-busy';
      else if (/unsupported|destek/.test(msg)) kind = 'mic-unsupported';
    }
    if (['mic-denied', 'mic-unsupported', 'mic-busy'].includes(kind)) showError(kind);
    else showError(kind === 'no-text' ? 'generic' : kind, beginMicRetry);
  }
  function startRecognition() {
    const N = net();
    if (!N || typeof N.startListening !== 'function') { handleMicError({ kind: 'mic-unsupported' }); return; }
    let result;
    try { result = N.startListening(); } catch (err) { handleMicError(err); return; }
    Promise.resolve(result).then(res => {
      if (res && res.ok === false) handleMicError(res);
      else if (res && typeof res === 'object' && res.kind && ['denied', 'mic-denied', 'busy', 'mic-busy', 'unsupported', 'mic-unsupported'].includes(res.kind)) handleMicError(res);
    }).catch(err => {
      if (state.orb === 'listening' || state.listeningActive || state.recording) handleMicError(err);
    });
  }
  function beginListeningPress() {
    if (!net()) { showServiceError(); return; }
    if (!micSupported()) { showError('mic-unsupported'); return; }
    state.recording = true;
    state.listeningActive = true;
    state.lockedListening = false;
    state.pressStart = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
    const mic = $('listenMic');
    if (mic) mic.setAttribute('aria-pressed', 'true');
    const hint = $('listenMicHint');
    if (hint) hint.textContent = 'Bırakınca gönderilir';
    hideHintNote();
    clearError();
    setOrb('listening');
    startRecognition();
  }
  function beginMicRetry() {
    if (!net()) { showServiceError(); return; }
    if (!micSupported()) { showError('mic-unsupported'); return; }
    state.recording = false;
    state.listeningActive = true;
    state.lockedListening = true;
    const mic = $('listenMic');
    if (mic) mic.setAttribute('aria-pressed', 'true');
    const hint = $('listenMicHint');
    if (hint) hint.textContent = 'Durdurmak için dokun';
    setOrb('listening');
    startRecognition();
  }
  function onMicPointerDown(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (!state.open) return;
    if (!net()) { showServiceError(); return; }
    if (state.lockedListening || state.listeningActive) {
      stopListeningAndSend();
      return;
    }
    if (state.recording) return;
    beginListeningPress();
  }
  function nowMs() { return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now(); }
  function onMicPointerUp() {
    if (!state.open || !state.recording) return;
    state.recording = false;
    const dur = nowMs() - state.pressStart;
    if (dur < 250) {
      state.lockedListening = true;
      const hint = $('listenMicHint');
      if (hint) hint.textContent = 'Durdurmak için dokun';
      return;
    }
    stopListeningAndSend();
  }
  function onMicPointerCancel() {
    if (!state.open) return;
    const N = net();
    if (N && typeof N.cancelListening === 'function') { try { N.cancelListening(); } catch {} }
    resetMicUi();
    setOrb('idle');
  }
  async function stopListeningAndSend() {
    const N = net();
    if (!N || typeof N.stopListening !== 'function') { resetMicUi(); setOrb('idle'); showServiceError(); return; }
    const seq = state.seq;
    let res;
    try { res = await N.stopListening(); } catch (err) {
      if (!state.open || seq !== state.seq) return;
      handleMicError(err);
      return;
    }
    resetMicUi();
    if (!state.open || seq !== state.seq) return;
    if (res && typeof res === 'object' && res.ok === false) { handleMicError(res); return; }
    if (res && typeof res === 'object' && res.kind && ['denied', 'mic-denied', 'busy', 'mic-busy', 'unsupported', 'mic-unsupported'].includes(res.kind)) { handleMicError(res); return; }
    const text = normalizeText(res);
    if (!text) {
      setOrb('idle');
      showHintNote('Sesini anlayamadım. Tekrar basılı tutup söyle ya da yazarak sor.');
      return;
    }
    sendMessage(text);
  }

  /* ---------- Yazılı görünüm ve geçmiş ---------- */
  function setTextMode(on) {
    state.textMode = !!on;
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
      if (H && typeof H.listThreads === 'function') raw = await H.listThreads(cur && cur.id);
      else if (N && typeof N.listThreads === 'function') raw = await N.listThreads(cur && cur.id);
    } catch { raw = []; }
    if (!state.open) return;
    let list = [];
    if (Array.isArray(raw)) list = raw;
    else if (raw && Array.isArray(raw.threads)) list = raw.threads;
    state.history = list.filter(t => t && typeof t === 'object');
    renderHistList(($('listenHistSearch') && $('listenHistSearch').value) || '');
  }
  function renderHistList(query) {
    const listBox = $('listenHistList');
    const empty = $('listenHistEmpty');
    if (!listBox) return;
    const q = String(query || '').trim();
    let items = state.history.slice();
    const C = core();
    if (C && typeof C.searchThreads === 'function') {
      try { const r = C.searchThreads(items, q); if (Array.isArray(r)) items = r; } catch {}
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
      const who = clean.who || '';
      const title = clean.displayName || (who === narratorId() ? 'Anlatıcı' : who) || 'Sohbet';
      const last = turns.length ? turns[turns.length - 1].text : '';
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
    state.histSelected = clean;
    const cur = currentBook();
    state.who = clean.who || narratorId();
    state.whoLabel = clean.displayName || (state.who === narratorId() ? 'Anlatıcı' : state.who);
    state.threadId = clean.id || threadIdFor(cur && cur.id, state.who);
    state.turns = turnsOf(clean);
    state.lastReply = state.turns.filter(t => t.role === 'character').slice(-1)[0]?.text || '';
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
      if (H && typeof H.clearBookThreads === 'function') await H.clearBookThreads(cur && cur.id);
      else if (H && typeof H.deleteThread === 'function' && state.threadId) await H.deleteThread(state.threadId);
      else if (N && typeof N.clearBookThreads === 'function') await N.clearBookThreads(cur && cur.id);
    } catch {}
    state.turns = [];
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
    loadQuestionsFor('Anlatıcı', narratorId());
  }
  function renderVoiceList() {
    const box = $('listenVoiceList');
    if (!box) return;
    box.textContent = '';
    for (const name of voices()) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'listenVoiceRow';
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(name === state.voice));
      const label = document.createElement('span');
      label.textContent = name;
      const check = document.createElement('span');
      check.className = 'listenVoiceCheck';
      check.setAttribute('aria-hidden', 'true');
      check.textContent = name === state.voice ? '✓' : '';
      row.appendChild(label);
      row.appendChild(check);
      row.onclick = () => selectVoice(name);
      box.appendChild(row);
    }
  }
  function selectVoice(name) {
    state.voice = name;
    safeLS.set('varak.listenVoice', name);
    renderVoiceList();
  }
  function updateSpeedUi() {
    const val = $('listenSpeedVal');
    if (val) val.textContent = formatSpeed(state.speed);
    const range = $('listenSpeedRange');
    if (range) range.value = String(state.speed);
  }
  function setSpeed(v) {
    state.speed = clampSpeed(v);
    safeLS.set('varak.listenSpeed', String(state.speed));
    updateSpeedUi();
  }
  function hideSubEls() {
    for (const id of Object.values(SUB)) { const n = $(id); if (n) n.hidden = true; }
  }
  function openSub(name) {
    if (!SUB[name]) return;
    hideSubEls();
    state.subSheet = name;
    const more = $('listenMore');
    if (more) more.setAttribute('aria-expanded', 'false');
    if (name === 'menu') {
      resetClearConfirm();
    } else if (name === 'voice') {
      renderVoiceList();
    } else if (name === 'speed') {
      updateSpeedUi();
    }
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
    if (was === 'menu') resetClearConfirm();
    if (restore !== false) focusEl(more);
  }

  /* ---------- Açılış / kapanış yaşam döngüsü ---------- */
  function resetSession() {
    state.seq++;
    state.qSeq++;
    state.castSeq++;
    resetMicUi();
    state.turns = [];
    state.cast = [];
    state.castLoaded = false;
    state.castOpen = false;
    state.subSheet = null;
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
    if (q) q.textContent = '';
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
    if (!cfg.key) { showError('no-connection'); return; }
    const N = net();
    if (!N) { showServiceError(); return; }
    clearError();
    state.castLoaded = false;
    loadThreadForCurrent().then(() => renderThread());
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
    state.voice = readVoice();
    state.speed = readSpeed();
    updatePerson();
    updateSpeedUi();
    setOrb('idle');
    focusEl($('listenPerson'));
    if (myOpen !== state.openSeq) return;
    const cfg = typeof H.cfg === 'function' ? (H.cfg() || {}) : {};
    if (!cfg.key) { showError('no-connection'); return; }
    const N = net();
    if (!N) { showServiceError(); return; }
    await loadThreadForCurrent();
    if (!state.open || myOpen !== state.openSeq) return;
    renderThread();
    loadQuestionsFor(state.whoLabel, state.who);
  }
  function stopAudioAndMic() {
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
      persistThread();
      stopAudioAndMic();
      const H = host();
      state.open = false;
      state.openSeq++;
      document.body.classList.remove('listenSheetOpen');
      if (H && typeof H.hideModal === 'function') { try { H.hideModal('#mListen'); } catch {} }
    }
    resetSession();
    state.who = narratorId();
    state.whoLabel = 'Anlatıcı';
    state.threadId = '';
    updatePerson();
  }
  function onLocationChange() {
    if (!state.open) return;
    if (state.castLoaded || state.castOpen) {
      loadCast();
    }
    if (state.who === narratorId() || state.questionsFor === state.who) {
      loadQuestionsFor(state.whoLabel, state.who);
    }
  }

  /* ---------- Olay bağlama ---------- */
  const foot = $('footListen');
  if (foot) {
    const openFromButton = e => {
      if (e) { if (e.preventDefault) e.preventDefault(); if (e.stopPropagation) e.stopPropagation(); }
      open();
    };
    foot.addEventListener('click', openFromButton);
    foot.addEventListener('pointerdown', openFromButton);
    foot.addEventListener('touchstart', openFromButton, { passive: false });
    foot.addEventListener('touchend', openFromButton, { passive: false });
  }
  const on = (id, ev, fn, o) => { const n = $(id); if (n) n.addEventListener(ev, fn, o); };
  on('listenClose', 'click', close);
  on('listenPerson', 'click', () => { if (state.castOpen) closeCast(true); else openCast(); });
  on('listenCastClose', 'click', () => closeCast(true));
  on('listenCastRetry', 'click', () => { showCastState('loading'); loadCast(); });
  on('listenMore', 'click', () => { if (state.subSheet === 'menu') closeSub(true); else openSub('menu'); });
  on('listenMic', 'pointerdown', onMicPointerDown);
  on('listenMic', 'click', e => { if (e && e.detail === 0) onMicPointerDown(e); });
  window.addEventListener('pointerup', onMicPointerUp);
  window.addEventListener('pointercancel', onMicPointerCancel);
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
  on('listenVoiceClose', 'click', () => closeSub(true));
  on('listenSpeedClose', 'click', () => closeSub(true));
  on('listenSpeedMinus', 'click', () => setSpeed(state.speed - 0.1));
  on('listenSpeedPlus', 'click', () => setSpeed(state.speed + 0.1));
  on('listenSpeedRange', 'input', e => setSpeed(e && e.target ? e.target.value : state.speed));
  for (const id of [...Object.values(SUB), 'listenCastSheet']) {
    const node = $(id);
    if (node) node.addEventListener('click', e => e.stopPropagation());
  }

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
