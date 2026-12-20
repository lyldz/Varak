/* "Kitaba sor": okunan metni toplar, sohbet penceresini ve sayfa altı şeridini yönetir. */
(() => {
  'use strict';

  const C = window.VarakAskCore;
  const $ = s => document.querySelector(s);
  const host = () => window.VarakAskHost;
  const RECAP = 'Bu bölümde ne oldu?';
  const PEOPLE = 'Bu bölümde kimler vardı?';
  const SO_FAR = 'Buraya kadar neyi unutmamalıyım?';
  const STORY_RECAP = 'Bu öyküde ne oldu?';
  const STORY_THEME = 'Ana tema / fikir ne?';

  const threads = new Map(); // id (bookId|threadKey) → { id, bookId, threadKey, kind, who, nick, storyKey, displayName, updatedAt, turns }
  const loadedBooks = new Set();
  const loadPromises = new Map();
  let view = null;           // açık kitabın metin önbelleği: {fv, secs, marks, live}
  let busy = null;           // süren soru: AbortController
  let sugs = [];             // bu bölüme özel sorular
  let sugNote = '';
  let offer = null;          // bu bölüm için soru üretme düğmesi
  let endT = 0, seq = 0;
  const suggesting = new Set();
  let who = '';              // '' = Varak, yoksa konuşulan kitap kişisi
  let activeKey = '';        // sohbet geçmişinden seçilen açık threadKey (arşiv kişi veya öykü)
  let activeDisplayName = '';
  let activeNick = false;
  let histOpen = false;      // kitap içi "Sohbetler" geçmiş & arama görünümü açık mı
  let histQuery = '';
  const oneBig = C.queue();
  const nextWait = C.deck(C.WAITS);
  let declined = false;      // "Hayır, yalnız okuduğum yere kadar" dendi (sohbet açıkken geçerli)
  let warn = null; // ekranın üstündeki spoiler uyarısı
  const inOrder = C.queue(); // sayfalar çevrildikleri sırayla işlenir
  let readLen = 0;           // okunan metnin uzunluğu (saklanan kişiler ileriyi ele vermesin)
  let castNote = '';
  const casting = new Set();
  let curStoryKey = '';      // öykü modunda aktif öykünün anahtarı
  let curStoryLabel = '';    // öykü modunda aktif öykünün başlığı
  let storyLoading = false;  // öykü modunda aktif öykü anahtarı henüz çözülmedi
  let openSeq = 0;           // art arda açılışlarda eski collect() sonucu yok sayılır
  let clipState = null;      // son hesaplanan kısaltma bilgisi
  const clipDismissed = new Set(); // kitap+sağlayıcı başına bir kez kapatılan kısaltma notu

  /* ---------- Kitap türü (Öykü / Roman) ---------- */
  function isStory(cur) {
    if (!cur) return false;
    try {
      const saved = localStorage.getItem('varak.askMode.' + cur.id);
      if (saved === 'story') return true;
      if (saved === 'novel') return false;
    } catch {}
    return C.detectStoryBook(cur).story;
  }

  function storyBounds(ctx) {
    const from = ctx.from || { sec: ctx.idx, offset: 0, label: '' };
    const key = ctx.from ? (ctx.from.sec + ':' + ctx.from.offset) : ('sec:' + ctx.idx);
    return { from, key, label: from.label || ctx.chapter || '' };
  }

  function syncChips() {
    const story = isStory(host().getCur());
    $('#askRecap').textContent = story ? STORY_RECAP : RECAP;
    $('#askPeople').textContent = story ? STORY_THEME : 'Kimler vardı?';
    if ($('#askSoFar')) {
      $('#askSoFar').textContent = 'Neyi unutmamalıyım?';
      $('#askSoFar').hidden = story;
    }
  }

  /* ---------- Metin ve konum ---------- */
  function bookView(fv) {
    if (!view || view.fv !== fv) view = { fv, secs: new Map(), marks: null, live: null };
    return view;
  }

  function tocByFile(v) {
    if (v.marks) return v.marks;
    v.marks = new Map();
    for (const t of host().getToc()) {
      const r = t.href && v.fv.resolveHref(t.href);
      const label = String(t.label || '').replace(/­/g, '').replace(/\s+/g, ' ').trim();
      if (!r || !label) continue;
      if (!v.marks.has(r.index)) v.marks.set(r.index, []);
      v.marks.get(r.index).push({ anchor: r.anchor, label });
    }
    return v.marks;
  }

  async function liveSection(v, i) { // CFI çözmek için belge (yalnız sonuncusu tutulur)
    if (!v.live || v.live.i !== i) v.live = { i, s: await v.fv.askSection(i) };
    return v.live.s;
  }

  async function sectionData(v, i) {
    let d = v.secs.get(i);
    if (d) return d;
    d = { text: '', marks: [] };
    const s = v.fv.sectionLinear(i) ? await v.fv.askSection(i) : null;
    if (s) {
      d.text = s.text;
      for (const m of (tocByFile(v).get(i) || []).map(m => ({ offset: s.offsetOfAnchor(m.anchor), label: m.label })).sort((a, b) => a.offset - b.offset)) {
        if (!d.marks.length || d.marks[d.marks.length - 1].offset !== m.offset) d.marks.push(m);
      }
    }
    v.secs.set(i, d);
    return d;
  }

  /* Okunan yerin sınırı: ekrandaki sayfanın sonu (bkz. useSavedPlace). */
  async function position(at) {
    const h = host(), fv = h.getFv(), cur = h.getCur();
    if (!fv || !cur) return null;
    const v = bookView(fv);
    const loc = fv.currentLocation();
    let cfi = at || (h.getView() && h.getView().cfi) || (loc && loc.start.cfi) || '';
    let idx = cfi ? fv.cfiSectionIndex(cfi) : -1;
    const saved = cur.cfi || '';
    const held = C.useSavedPlace({ hasSaved: saved && saved !== cfi, shownLinear: idx >= 0 && fv.sectionLinear(idx), peekingNote: idx === h.noteSection() });
    if (held) { cfi = saved; idx = fv.cfiSectionIndex(cfi); }
    if (idx < 0 || !fv.sectionLinear(idx)) return null;
    const s = await liveSection(v, idx);
    if (!s) return null;
    return { v, idx, held, start: s.offsetOfCfi(cfi, false), end: s.offsetOfCfi(cfi, true) };
  }

  async function collect() {
    const p = await position();
    if (!p) return null;
    const secs = [];
    for (let i = 0; i <= p.idx; i++) {
      secs.push(await sectionData(p.v, i));
      if (i % 8 === 7) await new Promise(r => setTimeout(r, 0));
    }
    const from = C.chapterStart(secs, p.idx, p.start + 2);
    const story = isStory(host().getCur());
    if (story) {
      const sb = storyBounds({ ...p, secs, from });
      const text = C.chapterSlice(secs, sb.from, p.end);
      return { ...p, secs, text, from, chapter: sb.label, story: true, storyFrom: sb.from, storyKey: sb.key };
    }
    const text = C.joinBook(secs, p.end);
    return { ...p, secs, text, from, chapter: from ? from.label : '', story: false };
  }

  /* ---------- İleri atlama koruması: okuyarak gelinen en ileri yer ---------- */
  const NOPLACE = 'Okuduğun yeri henüz bilmiyorum. Okuduğun son sayfaya dönüp oradan sor; ilerisini anlatmam.';
  const NO_STORY_PLACE = 'Bu öyküde henüz okuduğun bir yer yok. Öykünün başına dönüp oradan sor; sonunu anlatmam.';
  // 'askRead2': eski kayıtlar küçük atlamaları da okunmuş saymıştı; bir kez yeniden sorulur
  const readMark = id => {
    try { const m = JSON.parse(localStorage.getItem('varak.askRead2.' + id)); if (m && m.s >= 0 && m.o >= 0) return m; } catch {}
    return { s: 0, o: 0 };
  };
  const saveMark = (id, s, o) => { try { localStorage.setItem('varak.askRead2.' + id, JSON.stringify({ s, o })); } catch {} };
  const storyReadStore = id => { try { const o = JSON.parse(localStorage.getItem('varak.askStoryRead.' + id)); return o && typeof o === 'object' ? o : {}; } catch { return {}; } };
  const readStoryMark = (id, key) => {
    const m = storyReadStore(id)[key];
    return m && m.s >= 0 && m.o >= 0 ? m : null;
  };
  const saveStoryMark = (id, key, s, o) => {
    try { const all = storyReadStore(id); all[key] = { s, o }; localStorage.setItem('varak.askStoryRead.' + id, JSON.stringify(all)); } catch {}
  };
  const beyond = (p, m) => p.idx > m.s || (p.idx === m.s && p.end > m.o);

  async function isFar(p, m) {
    if (!beyond(p, m)) return false;
    if (p.idx - m.s > 12) return true; // ara parçaları yüklemeye gerek yok
    const secs = [];
    for (let i = m.s; i <= p.idx; i++) secs.push(await sectionData(p.v, i));
    return C.gapAhead(secs, m.o, p.start) > C.SLACK_AHEAD;
  }

  async function isFarStory(p, secs, baseMark) {
    if (!beyond(p, baseMark)) return false;
    if (p.idx - baseMark.s > 12) return true;
    const slice = [];
    for (let i = baseMark.s; i <= p.idx; i++) slice.push((secs && secs[i]) || await sectionData(p.v, i));
    return C.gapAhead(slice, baseMark.o, p.start) > C.SLACK_AHEAD;
  }

  async function findStoryStart(p) {
    for (let i = p.idx; i >= 0; i--) {
      const d = await sectionData(p.v, i);
      const marks = d.marks || [];
      for (let j = marks.length - 1; j >= 0; j--) {
        if (i < p.idx || marks[j].offset <= p.start + 2) {
          return { from: { sec: i, offset: marks[j].offset, label: marks[j].label }, key: i + ':' + marks[j].offset };
        }
      }
    }
    return { from: { sec: p.idx, offset: 0, label: '' }, key: 'sec:' + p.idx };
  }

  // her sayfada çağrılır: okunan yerin devamıysa ilerler, atlamada yerinde kalır
  async function track(cur, cfi) {
    try {
      if (host().getCur() !== cur) return;
      const p = await position(cfi);
      if (!p || p.held || host().getCur() !== cur) return;
      if (isStory(cur)) {
        const sb = await findStoryStart(p);
        const m = readStoryMark(cur.id, sb.key) || { s: sb.from.sec, o: sb.from.offset };
        if (beyond(p, m) && !(await isFarStory(p, null, m))) saveStoryMark(cur.id, sb.key, p.idx, p.end);
        return;
      }
      const m = readMark(cur.id);
      if (beyond(p, m) && !(await isFar(p, m))) saveMark(cur.id, p.idx, p.end);
    } catch {}
  }

  // Ekran okunan yerden belirgin ilerideyse metin oraya kadar kısaltılır; ask: henüz onay sorulmadı
  async function guard(ctx) {
    if (!host().cfg().warn) return { ctx }; // uyarı kapalı: ekrandaki yer sessizce kullanılır (ilerisi yine gitmez)
    const id = host().getCur().id;
    if (ctx.story) {
      const mark = readStoryMark(id, ctx.storyKey);
      const baseMark = mark || { s: ctx.storyFrom.sec, o: ctx.storyFrom.offset };
      if (!(await isFarStory(ctx, ctx.secs, baseMark))) return { ctx };
      if (!mark) return { ask: !declined, ctx: { ...ctx, idx: ctx.storyFrom.sec, end: ctx.storyFrom.offset, text: '' } };
      const secs = ctx.secs.slice(0, mark.s + 1);
      let text = C.chapterSlice(secs, ctx.storyFrom, mark.o);
      if (text.trim().length < 200) text = '';
      return { ask: !declined, ctx: { ...ctx, idx: mark.s, end: mark.o, text } };
    }
    const m = readMark(id);
    if (!(await isFar(ctx, m))) return { ctx };
    const secs = ctx.secs.slice(0, m.s + 1), from = C.chapterStart(secs, m.s, m.o);
    let text = C.joinBook(secs, m.o);
    if (text.trim().length < 200) text = ''; // yalnız kapak/başlık: okunmuş sayılmaz
    return { ask: !declined, ctx: { ...ctx, idx: m.s, end: m.o, text, from, chapter: from ? from.label : '' } };
  }

  const pos = full => ({ chapter: full.chapter, s: full.idx, o: full.end, ...(full.story ? { story: true, storyKey: full.storyKey } : {}) });

  function renderWarn() {
    const cfg = host().cfg();
    const spoil = $('#askSpoil');
    if (spoil) {
      const metaTxt = C.metaLine(cfg);
      spoil.textContent = metaTxt;
      spoil.title = metaTxt;
    }
    const cur = host().getCur(), modeBtn = $('#askMode');
    if (modeBtn) {
      const story = isStory(cur);
      modeBtn.textContent = story ? 'Öykü modu ⇄' : 'Roman modu ⇄';
      modeBtn.title = story ? 'Roman moduna geç' : 'Öykü moduna geç';
      modeBtn.setAttribute('aria-label', story ? 'Öykü modu açık, roman moduna geç' : 'Roman modu açık, öykü moduna geç');
      modeBtn.disabled = !!busy;
      modeBtn.hidden = !cur;
    }
    const box = $('#askWarn'), info = warn;
    box.innerHTML = '';
    box.hidden = !info || !host().cfg().key;
    if (box.hidden) return;
    const c = String(info.chapter || '').trim();
    const where = info.story
      ? (c ? `Şu an "${c}" öyküsünün ilerisindesin.` : 'Şu an bu öykünün ilerisindesin.')
      : (/^\d+\.?$/.test(c) ? `Şu an ${parseInt(c, 10)}. bölümdesin.` : c ? `Şu an şuradasın: ${c}.` : 'Şu an kitabın ilerisindesin.');
    box.append(el('b', '', '⚠ Spoiler uyarısı'), el('span', '', where + ' Buraya kadarını okudun mu?'));
    for (const [text, ok] of [['Evet, buraya kadar anlat', true], ['Hayır, yalnız okuduğum yere kadar', false]]) {
      const b = el('button', ok ? 'primary' : 'askRetry', text);
      b.type = 'button';
      b.onclick = () => answerWarn(info, ok);
      box.append(b);
    }
  }

  function renderOffline() {
    const box = $('#askOffline');
    if (!box) return;
    box.hidden = !(typeof navigator !== 'undefined' && navigator.onLine === false);
  }

  function renderClipNote() {
    const box = $('#askClipNote');
    if (!box) return;
    const cfg = host().cfg(), cur = host().getCur();
    const dismissKey = cur && clipState ? cur.id + '|' + clipState.provider : '';
    const txt = cfg.key && cur && clipState && clipState.clipped && !clipDismissed.has(dismissKey)
      ? C.clipNote(clipState.total, clipState.provider)
      : '';
    box.innerHTML = '';
    box.hidden = !txt;
    if (!txt) return;
    box.append(el('span', '', txt));
    const close = el('button', '', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Notu kapat');
    close.onclick = () => { clipDismissed.add(dismissKey); box.hidden = true; };
    box.append(close);
  }

  // yanıt verilince bekleyen soru ya da kişi listesi kaldığı yerden sürer
  function answerWarn(info, ok) {
    if (busy) return;
    confirmRead(info, ok);
    warn = null;
    const list = thread(), i = list.findIndex(t => t.ask), t = list[i];
    if (t) { list.splice(i, 1); send(t.q); }
    render();
    refresh();
    if (info.cast && !isStory(host().getCur())) makeCast();
  }

  function confirmRead(info, ok) {
    declined = !ok;
    if (ok) {
      const id = host().getCur().id;
      if (info.story) saveStoryMark(id, info.storyKey, info.s, info.o);
      else saveMark(id, info.s, info.o);
    }
  }

  /* ---------- Bölüm sonu: hazır soru düğmeleri ---------- */
  function setChips(on) {
    if (on) syncChips();
    const box = $('#askChips');
    if (box.hidden === !on) return;
    box.hidden = !on;
    $('#askBar').classList.toggle('chips', on);
    host().reshot();
  }

  async function checkChapterEnd(my) {
    try {
      const p = await position();
      if (!p || my !== seq) return;
      if (p.held) return setChips(false);
      const d = await sectionData(p.v, p.idx);
      const fv = p.v.fv;
      let j = p.idx + 1;
      while (j < fv.sectionCount() && !fv.sectionLinear(j)) j++;
      let next = 'none';
      if (j < fv.sectionCount()) {
        const n = await sectionData(p.v, j);
        next = n.marks.length && n.marks[0].offset <= 40 ? 'chapter' : 'continues';
      }
      let hasTitle = d.marks.some(m => m.offset <= p.start + 2);
      for (let i = p.idx - 1; !hasTitle && i >= 0; i--) hasTitle = !!(tocByFile(p.v).get(i) || []).length;
      if (my === seq) setChips(C.isChapterEnd({ start: p.start, end: p.end, len: d.text.length, marks: d.marks, next, hasTitle }));
    } catch { setChips(false); }
  }

  function onRelocate() {
    const my = ++seq;
    clearTimeout(endT);
    const at = host().getCur(), view = host().getView(); // beklemeden: hızlı çevirmede ara sayfalar kaybolmasın
    if (at && view && view.cfi) inOrder(() => track(at, view.cfi));
    if (!host().cfg().show) return;
    setChips(false);
    endT = setTimeout(() => checkChapterEnd(my), 350); // sayfa çevirme bittikten sonra
  }

  function onBookOpen(bookId) {
    const id = bookId || (host() && host().getCur() && host().getCur().id);
    if (id) ensureLoaded(id);
  }

  function onBookDeleted(bookId) {
    if (!bookId) return;
    loadedBooks.delete(bookId);
    loadPromises.delete(bookId);
    for (const [id, rec] of [...threads.entries()]) {
      if (rec && rec.bookId === bookId) threads.delete(id);
    }
  }

  function onBookClose() {
    seq++; openSeq++; clearTimeout(endT); declined = false; warn = null;
    if (busy) busy.abort();
    view = null; sugs = []; sugNote = ''; offer = null;
    who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false;
    histOpen = false; histQuery = '';
    readLen = 0; castNote = ''; curStoryKey = ''; curStoryLabel = ''; storyLoading = false; clipState = null;
    $('#askChips').hidden = true;
    $('#askBar').classList.remove('chips');
    if ($('#askClipNote')) $('#askClipNote').hidden = true;
    if ($('#askSearch')) $('#askSearch').value = '';
  }

  /* ---------- Bölüme özel sorular (yalnız pencere açılınca; bölüm başına bir kez) ---------- */
  const sugStore = id => { try { return JSON.parse(localStorage.getItem('varak.askQs.' + id) || '{}'); } catch { return {}; } };

  // generate yalnız düğmeye basınca true: ücretsiz sınırdan habersiz harcanmasın
  async function loadSugs(ctx, id, generate) {
    const cfg = host().cfg();
    const from = ctx && (ctx.story ? ctx.storyFrom : ctx.from);
    if (!ctx || !from || !cfg.key) return;
    const rawKey = ctx.story ? ctx.storyKey : (from.sec + ':' + from.offset);
    const key = (ctx.story ? 's:' : '') + rawKey;
    const read = C.chapterSlice(ctx.secs, from, ctx.end);
    const show = (list, note = '') => { if (host().getCur() && host().getCur().id === id) { sugs = list; sugNote = note; offer = null; renderSugs(); } };
    const hit = sugStore(id)[key];
    if (hit) return show(read.length + 40 >= hit.n ? hit.q : []); // daha geride: saklanan soru ileriyi ele verebilir
    const flight = id + '/' + key;
    if (read.length < 1500 || suggesting.has(flight)) return show([]);
    if (!generate) { sugs = []; sugNote = ''; offer = () => loadSugs(ctx, id, true); return renderSugs(); }
    offer = null;
    suggesting.add(flight);
    sugNote = ctx.story ? 'Öykü soruları hazırlanıyor…' : 'Bölüm soruları hazırlanıyor…'; renderSugs();
    try {
      const q = await C.suggest({ fetch: window.fetch.bind(window), provider: cfg.provider, key: cfg.key, base: cfg.base, model: cfg.model, text: read, story: !!ctx.story, signal: AbortSignal.timeout(60000) });
      const all = sugStore(id);
      all[key] = { q, n: read.length };
      try { localStorage.setItem('varak.askQs.' + id, JSON.stringify(all)); } catch {}
      show(q);
    } catch (e) { show([], e && e.name === 'TimeoutError' ? 'Cevap zaman aşımına uğradı. Tekrar dene.' : /[çğıöşüÇĞİÖŞÜ]/.test(e && e.message) ? e.message : ''); }
    finally { suggesting.delete(flight); }
  }

  /* ---------- Sohbet & kalıcı geçmiş (IndexedDB v4 askThreads) ---------- */
  const storyPending = () => {
    const cur = host().getCur();
    return !!(cur && isStory(cur) && !curStoryKey && !(activeKey && C.isStoryThreadKey(activeKey)));
  };

  function currentThreadKey() {
    const cur = host().getCur();
    if (!cur) return '';
    if (isStory(cur)) {
      if (activeKey && C.isStoryThreadKey(activeKey)) return activeKey;
      return C.makeThreadKey({ story: true, storyKey: curStoryKey });
    }
    if (activeKey && !C.isStoryThreadKey(activeKey)) return activeKey;
    return C.makeThreadKey({ story: false, who });
  }

  function isViewingOtherStory() {
    const cur = host().getCur();
    if (!cur || !isStory(cur) || !activeKey || !C.isStoryThreadKey(activeKey)) return false;
    const liveKey = curStoryKey ? C.makeThreadKey({ story: true, storyKey: curStoryKey }) : '';
    return !!(liveKey && activeKey !== liveKey);
  }

  function threadKey() {
    const cur = host().getCur();
    return cur ? C.makeThreadId(cur.id, currentThreadKey()) : '';
  }

  function activeRecord(create = false) {
    const cur = host().getCur();
    if (!cur) return null;
    const tk = currentThreadKey();
    const id = C.makeThreadId(cur.id, tk);
    if (threads.has(id)) return threads.get(id);
    if (!create) return null;
    const story = isStory(cur);
    const kind = C.isStoryThreadKey(tk) ? 'story' : (tk.startsWith('char|') ? 'char' : 'varak');
    const p = !story && kind === 'char' ? person() : null;
    const label = kind === 'char'
      ? (activeDisplayName || (p && p.name) || who || 'Kişi')
      : kind === 'story'
        ? (activeDisplayName || curStoryLabel || 'Öykü')
        : 'Varak';
    const rec = {
      id,
      bookId: cur.id,
      threadKey: tk,
      kind,
      who: kind === 'char' ? ((p && p.name) || activeDisplayName || who || '') : '',
      nick: kind === 'char' ? !!(p ? p.nick : activeNick) : false,
      storyKey: kind === 'story' ? tk.slice(6) : '',
      displayName: label,
      updatedAt: Date.now(),
      turns: [],
    };
    threads.set(id, rec);
    return rec;
  }

  const thread = (create = false) => {
    const rec = activeRecord(create);
    return rec ? rec.turns : [];
  };

  function bookThreads(bookId) {
    const out = [];
    for (const rec of threads.values()) {
      if (rec && rec.bookId === bookId && Array.isArray(rec.turns) && rec.turns.length) out.push(rec);
    }
    return out;
  }

  async function ensureLoaded(bookId) {
    if (!bookId || loadedBooks.has(bookId)) return;
    if (loadPromises.has(bookId)) return loadPromises.get(bookId);
    const h = host();
    if (!h || typeof h.loadAskThreads !== 'function') {
      loadedBooks.add(bookId);
      return;
    }
    const p = (async () => {
      try {
        const rows = await h.loadAskThreads(bookId);
        if (Array.isArray(rows)) {
          for (const raw of rows) {
            const rec = C.sanitizeThreadRecord(raw);
            if (!rec || !rec.turns.length) continue;
            const ex = threads.get(rec.id);
            if (!ex || !ex.turns.length) {
              threads.set(rec.id, rec);
            } else {
              const seen = new Set(rec.turns.map(t => `${t.q}\0${t.a}\0${t.n}`));
              const extra = ex.turns.filter(t => !seen.has(`${t.q}\0${t.a}\0${t.n}`));
              ex.turns = [...rec.turns, ...extra];
              ex.updatedAt = Math.max(ex.updatedAt || 0, rec.updatedAt || 0);
              if (!ex.displayName && rec.displayName) ex.displayName = rec.displayName;
            }
          }
        }
        loadedBooks.add(bookId);
      } catch {}
      finally {
        loadPromises.delete(bookId);
        const cur = host() && host().getCur();
        if (cur && cur.id === bookId && $('#mAsk') && !$('#mAsk').hidden) render();
      }
    })();
    loadPromises.set(bookId, p);
    return p;
  }

  function persistThread(rec) {
    const h = host();
    if (!rec || !h) return;
    const clean = C.sanitizeThreadRecord({ ...rec, updatedAt: Date.now() });
    if (!clean) return;
    rec.updatedAt = clean.updatedAt;
    rec.displayName = clean.displayName;
    if (!clean.turns.length) {
      if (typeof h.deleteAskThread === 'function') Promise.resolve(h.deleteAskThread(clean.id)).catch(() => {});
      return;
    }
    if (typeof h.saveAskThread === 'function') Promise.resolve(h.saveAskThread(clean)).catch(() => {});
  }

  // geriye dönüldüyse ileride konuşulanlar görünmez (2-3 sayfalık geri dönüş sayılmaz)
  const shown = () => {
    if (storyPending()) return [];
    if (isViewingOtherStory()) return thread().slice();
    return C.visibleTurns(thread(), readLen);
  };

  function hasArchivedCharThread() {
    const rec = activeRecord();
    return !!(rec && rec.kind === 'char' && C.visibleTurns(rec.turns, readLen).length > 0);
  }

  /* ---------- Kitap kişileri (yalnız istenince üretilir, kitap başına saklanır) ---------- */
  const castStore = () => {
    const cur = host().getCur();
    try {
      const c = cur && JSON.parse(localStorage.getItem('varak.askWho.' + cur.id) || 'null');
      return c && c.v === C.CAST_VERSION && Array.isArray(c.list) && readLen + 4000 >= c.n ? c : null; // daha geriye dönülmüşse gösterme
    } catch { return null; }
  };
  const person = () => { const c = who && castStore(); return (c && c.list.find(p => p.name === who)) || null; };

  function pick(name) {
    who = name;
    activeKey = C.makeThreadKey({ story: false, who: name });
    activeDisplayName = name || 'Varak';
    const p = name ? person() : null;
    activeNick = !!(p && p.nick);
    histOpen = false;
    castNote = '';
    const rec = activeRecord();
    if (rec && name && rec.kind === 'char') { rec.displayName = name; rec.who = name; }
    render();
  }

  function openHistThread(rec) {
    if (!rec) return;
    histOpen = false;
    if (rec.kind === 'story') {
      who = '';
      activeKey = rec.threadKey;
      activeDisplayName = rec.displayName || 'Öykü';
      activeNick = false;
    } else if (rec.kind === 'char') {
      who = rec.who || rec.displayName || '';
      activeKey = rec.threadKey;
      activeDisplayName = rec.displayName || rec.who || 'Kişi';
      activeNick = !!rec.nick;
    } else {
      who = '';
      activeKey = 'varak';
      activeDisplayName = 'Varak';
      activeNick = false;
    }
    render();
  }

  async function makeCast() {
    const cfg = host().cfg(), cur = host().getCur();
    if (!cur || !cfg.key || casting.has(cur.id) || isStory(cur)) return;
    const here = () => host().getCur() && host().getCur().id === cur.id;
    casting.add(cur.id); castNote = ''; renderWho();
    try {
      let ctx;
      const list = await oneBig(async () => {
        if (!here()) throw new Error('Kitap kapandı.'); // sırada beklerken kitap değiştiyse gönderme
        const full = await collect();
        if (!full || !full.text.trim()) throw new Error('Burada henüz okunmuş metin yok.');
        const g = await guard(full);
        if (g.ask) { warn = { ...pos(full), cast: true }; return null; }
        ctx = g.ctx;
        if (!ctx.text) throw new Error(NOPLACE);
        return C.cast({ fetch: window.fetch.bind(window), provider: cfg.provider, key: cfg.key, base: cfg.base, model: cfg.model, thinking: cfg.think, bookText: C.clipBook(ctx.text, cfg.provider), signal: AbortSignal.timeout(90000) });
      });
      if (!list) return render(); // önce onay: uyarı üstte
      try { localStorage.setItem('varak.askWho.' + cur.id, JSON.stringify({ v: C.CAST_VERSION, n: ctx.text.length, list })); } catch {}
      if (here()) readLen = ctx.text.length;
    } catch (e) {
      if (here()) castNote = e && e.name === 'TimeoutError' ? 'Cevap zaman aşımına uğradı. Tekrar dene.' : /[çğıöşüÇĞİÖŞÜ]/.test(e && e.message) ? e.message : 'Kişiler hazırlanamadı. Tekrar dene.';
    } finally {
      casting.delete(cur.id);
      if (here()) { if (who && !person()) render(); else renderWho(); }
    }
  }

  function renderWho() {
    const box = $('#askWho'), cur = host().getCur(), story = isStory(cur);
    if (story) who = '';
    box.innerHTML = '';
    box.hidden = histOpen || !cur || !host().cfg().key || story;
    const note = $('#askWhoNote');
    note.textContent = '';
    note.hidden = true;
    if (box.hidden) return;
    const chip = (text, cls, fn) => { const b = el('button', cls, text); b.type = 'button'; b.onclick = fn; box.append(b); };
    const c = castStore();
    chip('Varak', who ? '' : 'on', () => pick(''));
    const curP = person();
    if (who && !curP && hasArchivedCharThread()) chip(activeDisplayName || who, 'on', () => {});
    for (const p of c ? c.list : []) chip(p.name, who === p.name ? 'on' : '', () => pick(p.name));
    if (casting.has(cur.id)) box.append(el('small', '', 'Kişiler hazırlanıyor…'));
    else if (!c) chip('✦ Kitaptan biriyle konuş', 'askMore', makeCast);
    else {
      // boş çıktıysa biraz daha okununca yeniden denenebilir; her sayfada çağrı yok
      if (!c.list.length) { note.textContent = 'Henüz öne çıkan kişi yok, biraz daha oku.'; note.hidden = false; }
      if (readLen - c.n > (c.list.length ? 20000 : 5000)) chip('↻ Kişileri yenile', 'askMore', makeCast);
    }
    if (castNote) { note.textContent = castNote; note.hidden = false; }
  }

  async function saveTurn(t, btn) {
    const h = host(), cur = h.getCur();
    if (!cur || !t || !t.a || t.savedId) return;
    const loc = typeof h.getLocation === 'function' ? h.getLocation() : {};
    const v = typeof h.getView === 'function' ? h.getView() : null;
    const rec = activeRecord();
    const note = C.buildSavedAskNote({
      bookId: cur.id,
      question: t.q,
      answer: t.a,
      cfi: (loc && loc.cfi) || (v && v.cfi) || cur.cfi || '',
      pct: typeof (loc && loc.pct) === 'number' ? loc.pct : (typeof (v && v.pct) === 'number' ? v.pct : (cur.pct || 0)),
      spine: loc && loc.spine,
      who: rec && rec.kind === 'char' ? (rec.displayName || rec.who) : '',
      chapter: t.chapter || (rec && rec.kind === 'story' ? rec.displayName : ''),
      createdAt: Date.now(),
    });
    if (!note) return;
    if (btn) btn.disabled = true;
    try {
      const saved = typeof h.saveAskNote === 'function' ? await h.saveAskNote(note) : null;
      if (saved !== false) {
        t.savedId = (saved && saved.id) || note.id;
        if (btn) {
          btn.textContent = 'Kaydedildi ✓';
          btn.classList.add('saved');
          btn.setAttribute('aria-label', 'Kaydedilenlere eklendi');
        }
        h.toast('Kaydedilenlere eklendi');
      } else if (btn) {
        btn.disabled = false;
      }
    } catch {
      if (btn) btn.disabled = false;
      h.toast('Kaydedilemedi');
    }
  }

  function formatHistDate(ts) {
    if (!ts) return '';
    try { return new Date(ts).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' }); }
    catch { return ''; }
  }

  function renderHist() {
    const cur = host().getCur(), story = isStory(cur);
    const btn = $('#askHistBtn'), panel = $('#askHist'), listBox = $('#askHistList');
    const allInMode = cur ? C.searchThreads(bookThreads(cur.id), '', { story, readLen, activeStoryKey: curStoryKey }) : [];
    if (btn) {
      btn.hidden = !cur;
      btn.textContent = allInMode.length ? `Sohbetler (${allInMode.length})` : 'Sohbetler';
      btn.classList.toggle('on', histOpen);
      btn.setAttribute('aria-pressed', histOpen ? 'true' : 'false');
    }
    if (!panel || !listBox) return;
    panel.hidden = !histOpen;
    if (!histOpen || !cur) return;
    listBox.innerHTML = '';
    const hits = C.searchThreads(bookThreads(cur.id), histQuery, { story, readLen, activeStoryKey: curStoryKey });
    if (!hits.length) {
      listBox.append(el('p', 'askHint', histQuery.trim() ? 'Eşleşen sohbet bulunamadı.' : 'Bu kitapta henüz kayıtlı sohbet yok.'));
      return;
    }
    const curId = threadKey();
    for (const item of hits) {
      const row = el('div', 'askHistItem' + (item.id === curId ? ' cur' : ''));
      const openBtn = el('button', 'askHistOpen');
      openBtn.type = 'button';
      const head = el('div', 'askHistHead');
      const countTxt = histQuery.trim() ? `${item.matchCount} eşleşme` : `${item.visibleTurns.length} soru`;
      const dateTxt = formatHistDate(item.updatedAt);
      head.append(el('b', '', item.displayName), el('small', '', [countTxt, dateTxt].filter(Boolean).join(' · ')));
      openBtn.append(head);
      if (item.previewTurn) {
        openBtn.append(el('div', 'askHistQ', item.previewTurn.q));
        openBtn.append(el('div', 'askHistA', C.plainPreview(item.previewTurn.a, 140)));
      }
      openBtn.onclick = () => openHistThread(item);
      const delBtn = el('button', 'askHistDel', 'Sil');
      delBtn.type = 'button';
      delBtn.setAttribute('aria-label', `${item.displayName} sohbetini temizle`);
      delBtn.onclick = () => {
        if (!window.confirm('Bu sohbeti temizlemek istiyor musun?')) return;
        if (busy && item.id === threadKey()) { busy.abort(); busy = null; }
        threads.delete(item.id);
        const h = host();
        if (h && typeof h.deleteAskThread === 'function') Promise.resolve(h.deleteAskThread(item.id)).catch(() => {});
        if (item.id === curId && item.kind === 'char' && !person()) {
          who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false;
        }
        render();
      };
      row.append(openBtn, delBtn);
      listBox.append(row);
    }
  }

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  function render() {
    const cur = host().getCur(), story = isStory(cur);
    if (story) who = '';
    else if (who && readLen && !person() && !hasArchivedCharThread()) {
      who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false;
    }
    const box = $('#askThread'), cfg = host().cfg(), key = cfg.key;
    const rec = activeRecord();
    const otherStory = isViewingOtherStory();
    const p = story ? null : person();
    $('#askName').textContent = histOpen
      ? 'Sohbetler'
      : otherStory && rec
        ? rec.displayName
        : p
          ? p.name
          : (who ? (activeDisplayName || (rec && rec.displayName) || who) : "Varak'a sor");
    box.hidden = histOpen;
    if (!histOpen) {
      box.innerHTML = '';
      if (otherStory && rec) {
        const ro = el('div', 'askReadOnly');
        ro.append(el('span', '', 'Başka bir öykünün geçmiş sohbeti'));
        const back = el('button', 'askModeBtn', 'Aktif öyküye dön');
        back.type = 'button';
        back.onclick = () => { activeKey = ''; activeDisplayName = ''; render(); };
        ro.append(back);
        box.append(ro);
      }
      if (p && p.greet) box.append(el('div', 'askA', p.greet));
      const visible = shown();
      if (!key && !visible.length) {
        box.append(el('p', 'askHint', cfg.provider === 'deepseek'
          ? 'Sorabilmek için sunucu bağlantısını kurman veya ayarlardan kendi DeepSeek API anahtarını girmen gerekiyor.'
          : 'Sorabilmek için sunucu bağlantısını kurman veya ayarlardan kendi Gemini API anahtarını girmen gerekiyor.'));
        const b = el('button', 'primary', 'Bağlan / Ayarlar');
        b.type = 'button';
        b.onclick = () => host().openSettings();
        box.append(b);
      } else if (storyLoading && storyPending()) {
        box.append(el('p', 'askHint', 'Öykü hazırlanıyor…'));
      } else if (!visible.length && !p) {
        box.append(el('p', 'askHint', story
          ? 'Bu öyküyü, olayları ya da temasını sor. Yalnız aktif öyküye bakar; başka öyküleri karıştırmaz.'
          : 'Bölümü, olayları ya da kişileri sor. Yalnız okuduğun yere kadarki metne bakar; ilerisini söylemez.'));
      }
      const lastIdx = visible.length - 1;
      visible.forEach((t, idx) => {
        box.append(el('div', 'askQ', t.q));
        if (t.ask) box.append(el('p', 'askHint', 'Cevap için yukarıdaki uyarıyı yanıtla.'));
        else if (t.a) {
          const a = el('div', 'askA');
          a.innerHTML = C.mdLite(t.a);
          const foot = el('div', 'askAFoot');
          const uTxt = C.formatTurnUsage ? C.formatTurnUsage(t) : '';
          if (uTxt) foot.append(el('small', 'askUsage', uTxt));
          const saveBtn = el('button', 'askSaveBtn' + (t.savedId ? ' saved' : ''), t.savedId ? 'Kaydedildi ✓' : 'Kaydet');
          saveBtn.type = 'button';
          saveBtn.setAttribute('aria-label', t.savedId ? 'Kaydedilenlere eklendi' : 'Cevabı Kaydedilenlere ekle');
          saveBtn.disabled = !!t.savedId;
          saveBtn.onclick = () => saveTurn(t, saveBtn);
          foot.append(saveBtn);
          a.append(foot);
          box.append(a);
          if (idx === lastIdx && !busy && !otherStory && key && Array.isArray(C.FOLLOWUPS) && C.FOLLOWUPS.length) {
            const fol = el('div', 'askFollows');
            for (const prompt of C.FOLLOWUPS) {
              const fb = el('button', '', prompt);
              fb.type = 'button';
              fb.onclick = () => send(prompt);
              fol.append(fb);
            }
            box.append(fol);
          }
        }
        else if (t.err) {
          const err = el('div', 'askA err', t.err);
          const acts = el('div', 'askErrActs');
          const again = el('button', 'askRetry', 'Tekrar dene'); // soru yukarıda durur; yeniden yazmak gerekmez
          again.type = 'button';
          again.disabled = !!busy;
          again.onclick = () => { const list = thread(), i = list.indexOf(t); if (i < 0 || busy) return; list.splice(i, 1); send(t.q); };
          acts.append(again);
          if (t.errCfg) {
            const openSet = el('button', 'askRetry askSetShortcut', 'Ayarları aç');
            openSet.type = 'button';
            openSet.onclick = () => {
              if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
              host().openSettings();
            };
            acts.append(openSet);
          }
          err.append(acts);
          box.append(err);
        }
        else { const w = el('div', 'askA wait'); w.append($('#askBtn svg').cloneNode(true), el('span', '', casting.size ? 'Önce kişi listesi bitiyor…' : t.wait)); box.append(w); }
      });
    }
    const visible = shown();
    $('#askForm').hidden = histOpen || !key || otherStory;
    $('#askClear').hidden = histOpen || !visible.length;
    $('#askGo').textContent = busy ? 'Durdur' : 'Sor';
    $('#askGo').disabled = !busy && storyLoading && storyPending();
    renderWarn();
    renderClipNote();
    renderOffline();
    renderWho();
    renderSugs();
    renderHist();
    if (!histOpen) showLastQuestion(box); // en son: öbür parçalar yerini aldıktan sonra
  }

  // son soru üstte durur; uzun cevabın başı kaçmaz
  function showLastQuestion(box) {
    const all = box.querySelectorAll('.askQ'), q = all[all.length - 1];
    if (!q) { box.scrollTop = 0; return; }
    const top = q.getBoundingClientRect().top;
    const room = box.clientHeight - (box.lastElementChild.getBoundingClientRect().bottom - top) - 28;
    if (room > 0) { const pad = el('div', 'askPad'); pad.style.height = room + 'px'; box.append(pad); }
    box.scrollTop += q.getBoundingClientRect().top - box.getBoundingClientRect().top - 10;
  }

  function renderSugs() {
    const box = $('#askSugs');
    box.innerHTML = '';
    box.hidden = histOpen || isViewingOtherStory() || !host().cfg().key || !!shown().length || (storyLoading && storyPending()); // yalnız boş sohbette, en fazla 3 düğme
    if (box.hidden) return;
    const story = isStory(host().getCur()), p = story ? null : person();
    const defaults = story ? [STORY_RECAP, STORY_THEME] : (offer ? [RECAP, PEOPLE] : [RECAP, PEOPLE, SO_FAR]);
    for (const q of p ? p.qs.slice(0, 3) : sugs.length ? sugs.slice(0, 3) : defaults) {
      const b = el('button', '', q);
      b.type = 'button';
      b.onclick = () => send(q);
      box.append(b);
    }
    if (offer && !p) {
      const b = el('button', 'askOffer', story ? '✦ Bu öyküye özel sorular' : '✦ Bu bölüme özel sorular');
      b.type = 'button';
      b.onclick = () => offer && offer();
      box.append(b);
    }
    if (sugNote && !p) box.append(el('small', '', sugNote));
  }

  async function send(question, ctxPromise) {
    const q = String(question || '').trim();
    const cfg = host().cfg(), cur = host().getCur();
    if (!q || !cur || busy || !cfg.key || (storyLoading && storyPending() && !ctxPromise) || isViewingOtherStory()) return;
    const storyMode = isStory(cur);
    if (storyMode) who = '';
    else if (who && readLen && !person() && !hasArchivedCharThread()) {
      who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false;
    }
    const rec = activeRecord(true);
    const list = rec.turns;
    const curPerson = storyMode ? null : person();
    const asked = storyMode ? '' : (curPerson ? curPerson.name : (who ? (activeDisplayName || rec.displayName || who) : ''));
    const askedNick = !!(storyMode ? false : (curPerson ? curPerson.nick : (asked && (activeNick || rec.nick))));
    const turn = { q, provider: C.normalizeProvider(cfg.provider), wait: asked ? C.shortName(asked) + ' düşünüyor…' : nextWait() };
    for (let i = list.length - 1; i >= 0; i--) if (list[i].ask) list.splice(i, 1); // cevaplanmamış onay düşer
    const before = list.slice();
    list.push(turn);
    const ctl = busy = new AbortController();
    let slow = false, timer;
    render();
    try {
      const full = await (ctxPromise || collect());
      if (!full || !full.text.trim()) throw new Error('Burada henüz okunmuş metin yok.');
      if (full.story) {
        curStoryKey = full.storyKey;
        curStoryLabel = full.chapter || '';
        const expectedKey = C.makeThreadKey({ story: true, storyKey: full.storyKey });
        if (rec.threadKey !== expectedKey) {
          const oldIdx = rec.turns.indexOf(turn);
          if (oldIdx >= 0) rec.turns.splice(oldIdx, 1);
          if (!rec.turns.length) threads.delete(rec.id);
          activeKey = expectedKey;
          const nextRec = activeRecord(true);
          nextRec.storyKey = full.storyKey;
          if (full.chapter) nextRec.displayName = full.chapter;
          nextRec.turns.push(turn);
        }
      }
      const targetRec = activeRecord(true);
      const { ask, ctx } = await guard(full);
      if (ctl.signal.aborted) throw new DOMException('', 'AbortError');
      readLen = ctx.text.length; // bu soru hep görünür kalsın
      if (ask) { turn.ask = true; warn = pos(full); return; }
      if (!ctx.text) throw new Error(ctx.story ? NO_STORY_PLACE : NOPLACE);
      clipState = C.clipInfo(ctx.text, cfg.provider);
      turn.n = ctx.text.length;
      turn.a = await oneBig(() => {
        timer = setTimeout(() => { slow = true; ctl.abort(); }, 90000); // süre sıra gelince başlar
        return C.ask({
          fetch: window.fetch.bind(window), provider: cfg.provider, key: cfg.key, base: cfg.base, model: cfg.model, signal: ctl.signal,
          bookText: C.clipBook(ctx.text, cfg.provider), chapter: ctx.chapter, question: q, story: !!ctx.story,
          thinking: cfg.think, who: ctx.story ? '' : asked, nick: ctx.story ? false : askedNick, history: C.usableHistory(before, turn.n),
          onUsage: u => { turn.usage = u; },
        });
      }, ctl.signal);
      turn.at = Date.now();
      turn.chapter = ctx.chapter || '';
      if (targetRec.kind === 'story' && ctx.chapter) targetRec.displayName = ctx.chapter;
      else if (targetRec.kind === 'char' && asked) { targetRec.who = asked; targetRec.displayName = asked; targetRec.nick = askedNick; }
      persistThread(targetRec);
    } catch (e) {
      turn.err = e && e.name === 'TimeoutError' ? 'Cevap zaman aşımına uğradı. Tekrar dene.'
        : e && e.name === 'AbortError' ? (slow ? 'Cevap çok uzun sürdü.' : 'Durduruldu.')
        : (/[çğıöşüÇĞİÖŞÜ]/.test(e && e.message) ? e.message : 'Kitabın metni okunamadı.'); // tarayıcının İngilizce iletisi görünmesin
      turn.errKind = (e && e.kind) || '';
      turn.errCfg = !!(e && (e.configError || (C.isConfigErrorKind && C.isConfigErrorKind(e.kind))));
    } finally {
      clearTimeout(timer);
      if (busy === ctl) busy = null;
      const now = host().getCur();
      if (now && now.id === cur.id) render();
    }
  }

  async function open(question) {
    const cur = host().getCur();
    if (!cur || !host().getFv()) return host().toast('Önce bir kitap aç');
    const myOpen = ++openSeq;
    const storyMode = isStory(cur);
    sugs = []; sugNote = ''; offer = null; castNote = ''; readLen = 0; declined = false; warn = null;
    curStoryKey = ''; curStoryLabel = '';
    histOpen = false; histQuery = '';
    if ($('#askSearch')) $('#askSearch').value = '';
    storyLoading = storyMode && !!host().cfg().key;
    clipState = null;
    if (question || storyMode) { who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false; } // hazır soru, "kim?" ve öykü modu hep Varak'a
    $('#askSub').textContent = 'Yalnız okuduğun yere kadar';
    syncChips();
    host().openModal('#mAsk');
    const loadP = ensureLoaded(cur.id);
    render();
    if (!host().cfg().key) { await loadP; return; }
    const [full] = await Promise.all([collect().catch(() => null), loadP]);
    if (myOpen !== openSeq || !host().getCur() || host().getCur().id !== cur.id) return;
    if (!full) { storyLoading = false; render(); return; }
    if (full.story) { curStoryKey = full.storyKey; curStoryLabel = full.chapter || ''; }
    storyLoading = false;
    const ctx = Promise.resolve(full);
    if (question) send(question, ctx);
    await refresh(ctx);
  }

  // başlık altı, görünen geçmiş ve bölüm soruları: yalnız okunduğu bilinen yere göre
  async function refresh(pending) {
    const cur = host().getCur();
    const myOpen = openSeq;
    const full = await (pending || collect().catch(() => null));
    if (myOpen !== openSeq || !host().getCur() || host().getCur().id !== cur.id) return;
    if (!full) { storyLoading = false; render(); return; }
    if (full.story) { curStoryKey = full.storyKey; curStoryLabel = full.chapter || ''; }
    storyLoading = false;
    const g = await guard(full), c = g.ctx;
    if (myOpen !== openSeq || !host().getCur() || host().getCur().id !== cur.id) return;
    const cfg = host().cfg();
    readLen = c.text.length;
    clipState = C.clipInfo(c.text, cfg.provider);
    warn = g.ask ? { ...pos(full), cast: warn && warn.cast } : null; // sormadan, ekran açılır açılmaz görünür
    if (c.story) { who = ''; }
    else if (who && !person() && !hasArchivedCharThread()) {
      who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false; // geriye dönüldü: o kişi henüz tanınmıyor olabilir
    }
    render();
    // gönderilen metnin büyüklüğü görünsün: eksik gidip gitmediği telefonda anlaşılır
    const words = (c.text.match(/\S+/g) || []).length;
    $('#askSub').textContent = words ? C.subLine(c.chapter, words, clipState) : 'Yalnız okuduğun yere kadar';
    if (c.idx === full.idx && c.end === full.end) loadSugs(c, cur.id); // ileri atlamada bölüm sorusu yok
  }

  $('#askClear').onclick = () => {
    const cur = host().getCur();
    if (!cur || !shown().length) return;
    if (!window.confirm('Bu sohbeti temizlemek istiyor musun?')) return;
    if (busy) { busy.abort(); busy = null; }
    const id = threadKey();
    threads.delete(id);
    const h = host();
    if (h && typeof h.deleteAskThread === 'function') Promise.resolve(h.deleteAskThread(id)).catch(() => {});
    if (who && !person()) { who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false; }
    else if (isViewingOtherStory()) { activeKey = ''; activeDisplayName = ''; }
    render();
  };
  /* Sohbet yazısının boyu: kullanıcı seçer, saklanır */
  const SIZES = [15, 16, 17, 19, 21, 24];
  let size = SIZES.indexOf(+localStorage.getItem('varak.askSize'));
  if (size < 0) size = 2;
  function setSize(step) {
    size = Math.max(0, Math.min(SIZES.length - 1, size + step));
    $('#mAsk').style.setProperty('--askfs', SIZES[size] + 'px');
    $('#askSmall').disabled = size === 0;
    $('#askBig').disabled = size === SIZES.length - 1;
    $('#sAskSize').textContent = SIZES[size];
    if (step) { try { localStorage.setItem('varak.askSize', SIZES[size]); } catch {} }
  }
  setSize(0);
  $('#askSmall').onclick = () => setSize(-1);
  $('#askBig').onclick = () => setSize(1);
  $('#sAskSmall').onclick = () => setSize(-1);
  $('#sAskBig').onclick = () => setSize(1);
  function clearAskCaches() {
    try {
      const del = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith('varak.askQs.') || k.startsWith('varak.askWho.'))) del.push(k);
      }
      for (const k of del) localStorage.removeItem(k);
    } catch {}
  }
  $('#sAskClearAll').onclick = () => {
    if (!window.confirm('Tüm sohbet geçmişi ile hazır soru ve kişi önbellekleri temizlensin mi?\n\nOkuma/spoiler yer işaretlerin korunur.')) return;
    if (busy) { busy.abort(); busy = null; }
    threads.clear();
    loadedBooks.clear();
    sugs = []; sugNote = ''; offer = null; who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false; castNote = '';
    histOpen = false; histQuery = '';
    if ($('#askSearch')) $('#askSearch').value = '';
    const h = host();
    if (h && typeof h.clearAskThreads === 'function') Promise.resolve(h.clearAskThreads()).catch(() => {});
    clearAskCaches();
    render();
    host().toast('Sohbetler ve önbellekler temizlendi');
  };
  // klavye kapanınca kutu büyür: son soru yine üstte kalsın
  let boxH = 0;
  if (window.ResizeObserver) new ResizeObserver(([e]) => {
    const box = $('#askThread'), h = e.contentRect.height, pad = box.querySelector('.askPad');
    if (!histOpen && h > boxH + 40) { if (pad) pad.remove(); showLastQuestion(box); }
    boxH = h;
  }).observe($('#askThread'));
  $('#askBtn').onclick = () => open();
  $('#footAsk').onclick = () => open();
  if ($('#askSpoil')) $('#askSpoil').onclick = () => {
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    host().openSettings();
  };
  document.addEventListener('visibilitychange', () => document.body.classList.toggle('bg', document.hidden)); // arka planda logo atmasın
  $('#askMode').onclick = () => {
    const cur = host().getCur();
    if (!cur || busy) return;
    const next = isStory(cur) ? 'novel' : 'story';
    try { localStorage.setItem('varak.askMode.' + cur.id, next); } catch {}
    who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false;
    histOpen = false; histQuery = '';
    if ($('#askSearch')) $('#askSearch').value = '';
    sugs = []; sugNote = ''; offer = null; warn = null; declined = false;
    curStoryKey = ''; curStoryLabel = '';
    storyLoading = next === 'story' && !!host().cfg().key;
    clipState = null;
    syncChips();
    render();
    refresh();
    clearTimeout(endT);
    checkChapterEnd(++seq);
  };
  if ($('#askHistBtn')) $('#askHistBtn').onclick = () => {
    const cur = host().getCur();
    if (!cur) return;
    histOpen = !histOpen;
    if (histOpen) ensureLoaded(cur.id);
    render();
    if (histOpen && $('#askSearch') && typeof $('#askSearch').focus === 'function') {
      try { $('#askSearch').focus(); } catch {}
    }
  };
  if ($('#askHistBack')) $('#askHistBack').onclick = () => {
    histOpen = false;
    render();
  };
  if ($('#askSearch')) $('#askSearch').oninput = e => {
    histQuery = (e && e.target ? e.target.value : $('#askSearch').value) || '';
    renderHist();
  };
  $('#askRecap').onclick = () => open(isStory(host().getCur()) ? STORY_RECAP : RECAP);
  $('#askPeople').onclick = () => open(isStory(host().getCur()) ? STORY_THEME : PEOPLE);
  if ($('#askSoFar')) $('#askSoFar').onclick = () => open(SO_FAR);
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('online', renderOffline);
    window.addEventListener('offline', renderOffline);
  }
  $('#askForm').onsubmit = e => {
    e.preventDefault();
    if (busy) return busy.abort();
    const q = $('#askIn').value;
    $('#askIn').value = '';
    $('#askIn').blur();
    send(q);
  };
  $('#btnAskSel').onclick = () => {
    const q = C.selQuestion(host().takeSelection(), { story: isStory(host().getCur()) });
    if (q) open(q);
  };

  /* Tek dokunuşluk bağlantı (yalnız Android): onay sorulur, kod güvenli depoya yazılır. */
  window.varakAskLink = link => {
    const l = C.parseLink(link);
    if (!l) return host().toast('Bağlantı tanınmadı');
    if (!window.confirm(`Varak'a sor şu sunucu üzerinden çalışsın mı?\n${l.host}\n\nSorduğunda kitabın okuduğun kısmı bu sunucudan geçer. Yalnız kendi bağlantına onay ver.`)) return;
    host().setProxy(l.base, l.code);
    host().toast("Varak'a sor hazır");
  };

  window.VarakAsk = { open, onBookOpen, onBookDeleted, onRelocate, onBookClose };
})();
