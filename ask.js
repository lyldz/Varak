/* "Kitaba sor": okunan metni toplar, sade sohbet ekranını, Kişiler/Olaylar panellerini ve okuyucu yaprağını yönetir. */
(() => {
  'use strict';

  const C = window.VarakAskCore;
  const ASK_LEAF_SVG = '<svg viewBox="1 1.8 22 22" aria-hidden="true" focusable="false"><path d="M3.2,4.6 C6.7,5.4 9.0,7.9 10.7,11.6 C11.6,13.6 12.1,15.8 11.7,18.7 C11.4,19.4 10.6,19.7 9.9,19.4 C8.2,16.1 5.6,10.4 3.2,4.6 Z M2.2,6.8 L4.1,6.8 C5.7,10.7 7.6,14.9 9.6,18.6 C10.4,20.1 12.6,20.6 13.7,19.1 C12.4,20.9 9.7,21.0 8.5,18.8 Z M20.8,4.6 C17.2,5.4 14.9,8.0 13.2,11.8 L14.4,14.6 C14.9,15.8 14.4,17.4 13.2,18.8 C15.2,16.1 17.8,11.4 20.8,4.6 Z M21.8,6.8 L19.9,6.8 C18.1,11.1 15.9,15.7 13.5,19.5 C12.9,20.4 11.6,20.7 10.7,20.2 C12.1,21.1 14.2,20.8 15.2,19.0 Z"/></svg>';
  const $ = s => document.querySelector(s);
  const host = () => window.VarakAskHost;
  // Android WebView'de env(safe-area-inset-*) gezinme çubuğu görünürlüğünü yansıtmaz;
  // görünür gezinme çubuğu + çentik payını yerelden alıp CSS değişkenlerine yaz.
  const syncNativeSafeArea = () => {
    try {
      const n = window.VarakNative;
      if (!n || typeof n.getSafeAreaInsets !== 'function' || !document.documentElement) return;
      const si = JSON.parse(n.getSafeAreaInsets() || '{}');
      const root = document.documentElement.style;
      if (Number.isFinite(si.bottom)) root.setProperty('--native-safe-bottom', Math.max(0, si.bottom) + 'px');
      if (Number.isFinite(si.right)) root.setProperty('--native-safe-right', Math.max(0, si.right) + 'px');
    } catch {}
  };
  syncNativeSafeArea();
  if (typeof window.addEventListener === 'function') window.addEventListener('resize', syncNativeSafeArea);
  const RECAP = 'Bu bölümde ne oldu?';
  const PEOPLE = 'Kimler vardı?';
  const SO_FAR = 'Neyi unutmamalıyım?';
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
  let histOpen = false;      // sohbet geçmişi görünümü açık mı
  let histQuery = '';
  let castOpen = false;      // Kişiler satırı açık mı (liste/arama yalnız o zaman görünür)
  let castQuery = '';
  let eventsOpen = false;    // Olaylar satırı açık mı
  let chaptersOpen = false;  // Olaylar içinde "Bölüm bölüm bak" açık mı
  let openChapterKey = '';   // açık bölüm özeti (yalnız biri)
  let chapterEnd = false;    // ekran bölüm sonunda mı (bölüm soruları boş durumda gösterilir)
  let curChapters = [];      // son hesaplanan okunmuş bölüm listesi
  let curCtx = null;         // son toplanan okuma bağlamı (bölüm özeti için)
  let recapFullOpen = false; // eski uzun hatırlatmanın tamamı görünür mü
  let recapNote = '';        // Olaylar/Nerede kalmıştım hata/durum notu
  const chapterNotes = new Map(); // bölüm anahtarı → hata/durum notu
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
  let curChapter = '';       // aktif bölüm/öykü başlığı
  let curPct = 0;            // okuma yüzdesi (0..1)
  const summarizing = new Set(); // kitap+kapsam(+bölüm) başına tek özet isteği
  let chunkPlan = null;      // bağlam sınırı aşılınca önerilen özet planı
  let sessionUsage = C.emptyUsageLedger(); // oturum bazlı kullanım (Gemini + DeepSeek)
  let storyLoading = false;  // öykü modunda aktif öykü anahtarı henüz çözülmedi
  let openSeq = 0;           // art arda açılışlarda eski collect() sonucu yok sayılır
  let clipState = null;      // son hesaplanan kısaltma bilgisi
  let clipError = '';        // bağlam özetleme hatası (tek yerde gösterilir)
  let halfOpen = false;      // sağ kenar kulakçığından yarım panel olarak açıldı
  let halfExpanded = false;  // yarım panel yukarı çekilip tam ekrana büyüdü
  let homeView = false;      // sohbet varken "Ana ekran" ile kartlara dönüldü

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
    const box = $('#askWarn'), info = warn;
    if (!box) return;
    box.innerHTML = '';
    box.hidden = !info || !host().cfg().key;
    if (box.hidden) return;
    const c = String(info.chapter || '').trim();
    const read = chapterLabel(host().getCur(), false); // kayıtlı okuma yeri (başlıkta yazan)
    const num = /^(\d+)\.?$/.exec(c);
    const screen = num ? `${parseInt(num[1], 10)}. bölüm` : c;
    const where = info.story
      ? (c ? `Şu an "${c}" öyküsünün ilerisindesin.` : 'Şu an bu öykünün ilerisindesin.')
      : !screen ? 'Şu an kitabın ilerisindesin.'
      : read && read !== screen ? `Ekranda ${screen} açık; kayıtlı okuma yerin ${read}.`
      : `Ekranda ${screen} açık; kayıtlı okuma yerinden ilerisi.`;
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

  /* ---------- Özet önbelleği ve kullanım takibi (localStorage, yedekten hariç) ---------- */
  function summaryStore(id) {
    if (!id) return C.emptySummaryStore();
    try { return C.sanitizeSummaryStore(JSON.parse(localStorage.getItem('varak.askSum.' + id) || 'null')); }
    catch { return C.emptySummaryStore(); }
  }
  function saveSummaryStore(id, store) {
    if (!id) return;
    try { localStorage.setItem('varak.askSum.' + id, JSON.stringify(C.sanitizeSummaryStore(store))); } catch {}
  }
  function currentSummaryScope(cur, storyKeyOverride) {
    if (!cur) return { story: false, storyKey: '' };
    const story = isStory(cur);
    return { story, storyKey: story ? (storyKeyOverride !== undefined ? storyKeyOverride : curStoryKey) : '' };
  }
  function activeSummariesFor(cur, len, storyKeyOverride) {
    if (!cur || !len) return [];
    const scope = currentSummaryScope(cur, storyKeyOverride);
    if (scope.story && !scope.storyKey) return [];
    return C.selectSummariesForPosition(C.getScopedSummaries(summaryStore(cur.id), scope), len);
  }

  function bookUsageStore(id) {
    if (!id) return C.emptyUsageLedger();
    try { return C.sanitizeUsageLedger(JSON.parse(localStorage.getItem('varak.askUsage.' + id) || 'null')); }
    catch { return C.emptyUsageLedger(); }
  }
  function saveBookUsage(id, ledger) {
    if (!id) return;
    try { localStorage.setItem('varak.askUsage.' + id, JSON.stringify(C.sanitizeUsageLedger(ledger))); } catch {}
  }
  function recordUsage(bookId, usage, provider, opts) {
    const prov = C.normalizeProvider(provider);
    sessionUsage = C.addUsageSample(sessionUsage, usage, prov, opts);
    if (bookId) saveBookUsage(bookId, C.addUsageSample(bookUsageStore(bookId), usage, prov, opts));
    renderUsageBar();
  }
  function getUsageSummary(bookId) {
    const id = bookId || (host() && host().getCur() && host().getCur().id) || '';
    return {
      session: C.sanitizeUsageLedger(sessionUsage),
      book: id ? bookUsageStore(id) : null,
    };
  }
  function resetUsage(bookId) {
    sessionUsage = C.emptyUsageLedger();
    try {
      if (bookId) localStorage.removeItem('varak.askUsage.' + bookId);
      else {
        const del = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith('varak.askUsage.')) del.push(k);
        }
        for (const k of del) localStorage.removeItem(k);
      }
    } catch {}
    renderUsageBar();
  }

  function renderClipNote() {
    const box = $('#askClipNote');
    if (!box) return;
    const cfg = host().cfg(), cur = host().getCur();
    // Yalnız gerçekten metin kırpıldığında tek satır küçük bilgi; uzun uyarı kutusu yok.
    const clipped = !!(cfg.key && cur && clipState && clipState.clipped);
    box.innerHTML = '';
    box.hidden = histOpen || !clipped;
    if (box.hidden) return;
    const line = el('div', 'askClipLine');
    line.append(el('span', 'askClipIcon', 'ⓘ'), el('span', 'askClipTxt', 'Kitabın son ~200 bin karakteri okunuyor'));
    if (chunkPlan && chunkPlan.canSummarize) {
      const scope = currentSummaryScope(cur);
      const flight = cur.id + '|chunk|' + C.summaryScopeKey(scope);
      const running = summarizing.has(flight);
      line.append(el('span', 'askClipSep', '·'));
      const sumBtn = el('button', 'askClipLink', running ? 'Özetleniyor…' : 'Baştakileri özetle');
      sumBtn.type = 'button';
      sumBtn.disabled = !!busy || running;
      sumBtn.onclick = () => makeSummaryChunk();
      line.append(sumBtn);
    }
    box.append(line);
    if (clipError) box.append(el('small', 'askRecapNote', clipError));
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
    if (info.recap) makeRecap();
    if (info.chunk) makeSummaryChunk(true);
    if (info.chapterKey) makeChapterSummaryByKey(info.chapterKey);
  }

  function confirmRead(info, ok) {
    declined = !ok;
    if (ok) {
      const id = host().getCur().id;
      if (info.story) saveStoryMark(id, info.storyKey, info.s, info.o);
      else saveMark(id, info.s, info.o);
    }
  }

  /* ---------- Bölüm sonu: hazır sorular artık okuyucu şeridinde değil, Sor boş durumunda ---------- */
  async function checkChapterEnd(my) {
    try {
      const p = await position();
      if (!p || my !== seq) return false;
      if (p.held) { chapterEnd = false; return false; }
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
      if (my === seq) chapterEnd = C.isChapterEnd({ start: p.start, end: p.end, len: d.text.length, marks: d.marks, next, hasTitle });
      return chapterEnd;
    } catch { if (my === seq) chapterEnd = false; return false; }
  }

  function onRelocate() {
    const my = ++seq;
    clearTimeout(endT);
    const at = host().getCur(), view = host().getView(); // beklemeden: hızlı çevirmede ara sayfalar kaybolmasın
    if (at && view && view.cfi) inOrder(() => track(at, view.cfi));
    if (!host().cfg().show) { chapterEnd = false; return; }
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
    try {
      localStorage.removeItem('varak.askSum.' + bookId);
      localStorage.removeItem('varak.askUsage.' + bookId);
    } catch {}
  }

  function onBookClose() {
    seq++; openSeq++; clearTimeout(endT); declined = false; warn = null;
    if (busy) busy.abort();
    view = null; sugs = []; sugNote = ''; offer = null;
    who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false;
    histOpen = false; histQuery = '';
    castOpen = false; castQuery = '';
    eventsOpen = false; chaptersOpen = false; openChapterKey = ''; chapterEnd = false;
    curChapters = []; curCtx = null; recapFullOpen = false;
    chapterNotes.clear();
    readLen = 0; castNote = ''; curStoryKey = ''; curStoryLabel = ''; curChapter = ''; curPct = 0;
    recapNote = ''; chunkPlan = null;
    storyLoading = false; clipState = null; clipError = '';
    if ($('#askMain')) $('#askMain').hidden = false;
    if ($('#askClipNote')) $('#askClipNote').hidden = true;
    if ($('#askRecapCard')) $('#askRecapCard').hidden = true;
    if ($('#askHist')) $('#askHist').hidden = true;
    if ($('#askSearch')) $('#askSearch').value = '';
    if ($('#askCastSearch')) $('#askCastSearch').value = '';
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
    const show = (list, note = '') => { if (host().getCur() && host().getCur().id === id) { sugs = list; sugNote = note; offer = null; renderSugs(); renderHome(); } };
    const hit = sugStore(id)[key];
    if (hit) return show(read.length + 40 >= hit.n ? hit.q : []); // daha geride: saklanan soru ileriyi ele verebilir
    const flight = id + '/' + key;
    if (read.length < 1500 || suggesting.has(flight)) return show([]);
    if (!generate) { sugs = []; sugNote = ''; offer = () => loadSugs(ctx, id, true); renderSugs(); return renderHome(); }
    offer = null;
    suggesting.add(flight);
    sugNote = ctx.story ? 'Öykü soruları hazırlanıyor…' : 'Bölüm soruları hazırlanıyor…'; renderSugs(); renderHome();
    try {
      const q = await C.suggest({ fetch: window.fetch.bind(window), provider: cfg.provider, key: cfg.key, base: cfg.base, model: cfg.model, text: read, story: !!ctx.story, signal: AbortSignal.timeout(60000), onUsage: u => recordUsage(id, u, cfg.provider) });
      const all = sugStore(id);
      all[key] = { q, n: read.length };
      try { localStorage.setItem('varak.askQs.' + id, JSON.stringify(all)); } catch {}
      show(q);
    } catch (e) { show([], e && e.name === 'TimeoutError' ? 'Cevap zaman aşımına uğradı. Tekrar dene.' : /[çğıöşüÇĞİÖŞÜ]/.test(e && e.message) ? e.message : ''); }
    finally {
      suggesting.delete(flight);
      if (host().getCur() && host().getCur().id === id) { renderSugs(); renderHome(); }
    }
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
  const rawCastStore = () => {
    const cur = host().getCur();
    try { return cur ? JSON.parse(localStorage.getItem('varak.askWho.' + cur.id) || 'null') : null; }
    catch { return null; }
  };
  const castStore = () => {
    const c = rawCastStore();
    return c && c.v === C.CAST_VERSION && Array.isArray(c.list) && readLen + C.SPOILER_SLACK >= c.n ? c : null; // daha geriye dönülmüşse gösterme
  };
  const person = () => { const c = who && castStore(); return (c && c.list.find(p => p.name === who)) || null; };

  function goHome() {
    pick('');
    homeView = true;
    render();
    if ($('#askMain')) $('#askMain').scrollTop = 0;
  }

  function pick(name) {
    homeView = false;
    who = name;
    activeKey = C.makeThreadKey({ story: false, who: name });
    activeDisplayName = name || 'Varak';
    const p = name ? person() : null;
    activeNick = !!(p && p.nick);
    histOpen = false;
    castOpen = false;
    eventsOpen = false;
    chaptersOpen = false;
    openChapterKey = '';
    recapNote = '';
    chapterNotes.clear();
    castNote = '';
    const rec = activeRecord();
    if (rec && name && rec.kind === 'char') { rec.displayName = name; rec.who = name; }
    render();
  }

  function openHistThread(rec) {
    if (!rec) return;
    homeView = false;
    histOpen = false;
    castOpen = false;
    eventsOpen = false;
    chaptersOpen = false;
    openChapterKey = '';
    recapNote = '';
    chapterNotes.clear();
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
    casting.add(cur.id); castNote = ''; renderCast(); render();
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
        return C.cast({ fetch: window.fetch.bind(window), provider: cfg.provider, key: cfg.key, base: cfg.base, model: cfg.model, thinking: cfg.think, bookText: C.clipBook(ctx.text, cfg.provider), signal: AbortSignal.timeout(90000), onUsage: u => recordUsage(cur.id, u, cfg.provider) });
      });
      if (!list) return render(); // önce onay: uyarı üstte
      try { localStorage.setItem('varak.askWho.' + cur.id, JSON.stringify({ v: C.CAST_VERSION, n: ctx.text.length, list })); } catch {}
      if (here()) { readLen = ctx.text.length; updateDerived(ctx); }
    } catch (e) {
      if (here()) castNote = e && e.name === 'TimeoutError' ? 'Cevap zaman aşımına uğradı. Tekrar dene.' : /[çğıöşüÇĞİÖŞÜ]/.test(e && e.message) ? e.message : 'Kişiler hazırlanamadı. Tekrar dene.';
    } finally {
      casting.delete(cur.id);
      if (here()) render();
    }
  }

  function setBigBtn(btn, label, sub) {
    if (!btn) return;
    const l = btn.querySelector ? btn.querySelector('.askBigLbl') : null;
    const sm = btn.querySelector ? btn.querySelector('.askBigSub') : null;
    if (l && sm) { l.textContent = label; sm.textContent = sub || ''; }
    else btn.textContent = sub ? `${label} ${sub}` : label;
  }

  function validCastCount(cur) {
    if (!cur || isStory(cur)) return 0;
    const c = rawCastStore();
    return c && c.v === C.CAST_VERSION && Array.isArray(c.list) && readLen + C.SPOILER_SLACK >= c.n ? c.list.length : 0;
  }

  /* ---------- API'siz Kişiler / sözlük paneli (tek kişi yüzeyi, kapalı satır) ---------- */
  function renderCast() {
    const cur = host().getCur(), story = isStory(cur), cfg = host().cfg();
    const btn = $('#askCastBtn'), panel = $('#askCast'), listBox = $('#askCastList');
    const searchWrap = $('#askCastSearchWrap'), searchIn = $('#askCastSearch');
    if (story) castOpen = false;
    const raw = rawCastStore();
    const glossary = !cur || story ? { status: 'empty', entries: [], total: 0 } : C.getCastGlossary(raw, readLen, castQuery);
    const cached = !!(raw && raw.v === C.CAST_VERSION && Array.isArray(raw.list));
    if (btn) {
      btn.hidden = !cur || story;
      const castN = glossary.status === 'ready' && glossary.total ? glossary.total : 0;
      setBigBtn(btn, 'Kişiler', castN ? `${castN} kişi` : '');
      btn.classList.toggle('on', castOpen);
      btn.setAttribute('aria-expanded', castOpen ? 'true' : 'false');
      btn.setAttribute('aria-pressed', castOpen ? 'true' : 'false');
    }
    if (!panel || !listBox) return;
    panel.hidden = !castOpen || story || !cur || histOpen || !!who;
    if (panel.hidden) return;
    if (searchIn && searchIn.value !== castQuery) searchIn.value = castQuery;
    const readyList = glossary.status === 'ready' && glossary.total > 0;
    if (searchWrap) searchWrap.hidden = !readyList;
    listBox.innerHTML = '';
    if (glossary.status === 'ahead') {
      listBox.append(el('p', 'askHint', 'Daha önceki bir bölümdesin; ilerideki kişi listesi spoiler olmaması için gizlendi.'));
      return;
    }
    if (glossary.status === 'empty' || !glossary.total) {
      listBox.append(el('p', 'askHint', cached ? 'Henüz öne çıkan kişi yok; biraz daha okuyup yeniden deneyebilirsin.' : 'Bu kitap için henüz kayıtlı kişi listesi yok.'));
      if (cfg.key) {
        const mk = el('button', 'askRecapBtn', casting.has(cur.id) ? 'Kişiler hazırlanıyor…' : (cached ? '↻ Kişileri yenile (1 istek)' : 'Kişileri çıkar (1 istek)'));
        mk.type = 'button';
        mk.disabled = casting.has(cur.id) || !!busy;
        mk.onclick = () => makeCast();
        listBox.append(mk);
      } else {
        listBox.append(el('p', 'askHint', 'Kişileri çıkarmak için Ayarlar’dan bağlanman gerekiyor.'));
      }
      if (castNote) listBox.append(el('p', 'askRecapNote', castNote));
      return;
    }
    if (!glossary.entries.length) {
      listBox.append(el('p', 'askHint', 'Eşleşen kişi bulunamadı.'));
      return;
    }
    for (const p of glossary.entries) {
      const card = el('div', 'askCastItem');
      const head = el('div', 'askCastHead');
      head.append(el('b', '', p.name));
      if (p.nick) head.append(el('span', 'askCastBadge', 'Lakap'));
      card.append(head);
      if (p.aliases.length) card.append(el('div', 'askCastAliases', 'Diğer adları: ' + p.aliases.join(', ')));
      if (p.hint) card.append(el('p', 'askCastGreet', p.hint));
      const acts = el('div', 'askCastActs');
      const chatBtn = el('button', 'askCastChat', `${p.name} ile konuş`);
      chatBtn.type = 'button';
      chatBtn.setAttribute('aria-label', `${p.name} ile karakter ağzından konuş`);
      chatBtn.onclick = () => pick(p.name);
      acts.append(chatBtn);
      card.append(acts);
      listBox.append(card);
    }
    if (cached && readLen - raw.n > (raw.list.length ? 20000 : 5000) && cfg.key) {
      const refreshBtn = el('button', 'askRecapBtn muted askCastRefresh', casting.has(cur.id) ? 'Kişiler hazırlanıyor…' : '↻ Kişileri yenile (1 istek)');
      refreshBtn.type = 'button';
      refreshBtn.disabled = casting.has(cur.id) || !!busy;
      refreshBtn.onclick = () => makeCast();
      listBox.append(refreshBtn);
    }
    if (castNote) listBox.append(el('p', 'askRecapNote', castNote));
  }

  /* ---------- Olaylar: "Nerede kalmıştım?" hatırlatması ve bölüm bölüm özetler ---------- */
  function summaryError(e, fallback) {
    return e && e.name === 'TimeoutError' ? 'Cevap zaman aşımına uğradı. Tekrar dene.'
      : /[çğıöşüÇĞİÖŞÜ]/.test(e && e.message) ? e.message : fallback;
  }

  function chaptersFromCtx(ctx) {
    if (!ctx || !Array.isArray(ctx.secs)) return [];
    const list = C.chapterList(ctx.secs, { idx: ctx.idx, end: ctx.end }, {
      story: !!ctx.story,
      storyFrom: ctx.storyFrom || null,
      atChapterEnd: chapterEnd,
    });
    return list.map((ch, i) => {
      const next = list[i + 1];
      return {
        ...ch,
        from: { sec: ch.sec, offset: ch.offset },
        to: next ? { sec: next.sec, offset: next.offset } : { sec: ctx.idx, offset: ctx.end },
      };
    });
  }

  function updateDerived(ctx) {
    curCtx = ctx || null;
    curChapters = chaptersFromCtx(ctx);
    if (openChapterKey && !curChapters.some(ch => ch.key === openChapterKey)) openChapterKey = '';
  }

  async function makeRecap() {
    const cfg = host().cfg(), cur = host().getCur();
    if (!cur || !cfg.key || busy || isViewingOtherStory()) return;
    const here = () => host().getCur() && host().getCur().id === cur.id;
    const scopeKey = C.summaryScopeKey(currentSummaryScope(cur));
    if (!scopeKey) return;
    const flight = cur.id + '|recap|' + scopeKey;
    if (summarizing.has(flight)) return;
    summarizing.add(flight); recapNote = ''; renderRecapCard();
    try {
      let ctx = null;
      const summaryText = await oneBig(async () => {
        if (!here()) throw new Error('Kitap kapandı.');
        const full = await collect();
        if (!full || !full.text.trim()) throw new Error('Burada henüz okunmuş metin yok.');
        if (full.story) { curStoryKey = full.storyKey; curStoryLabel = full.chapter || ''; }
        const g = await guard(full);
        if (g.ask) { warn = { ...pos(full), recap: true }; return null; }
        ctx = g.ctx;
        if (!ctx.text) throw new Error(ctx.story ? NO_STORY_PLACE : NOPLACE);
        const scope = ctx.story ? { story: true, storyKey: ctx.storyKey } : { story: false, storyKey: '' };
        const sums = C.selectSummariesForPosition(C.getScopedSummaries(summaryStore(cur.id), scope), ctx.text.length);
        return C.summarize({
          fetch: window.fetch.bind(window),
          provider: cfg.provider,
          key: cfg.key,
          base: cfg.base,
          model: cfg.model,
          text: ctx.text,
          summaries: sums,
          story: !!ctx.story,
          chapter: ctx.chapter,
          mode: 'recap',
          signal: AbortSignal.timeout(90000),
          onUsage: u => recordUsage(cur.id, u, cfg.provider),
        });
      });
      if (!summaryText || !ctx) return render();
      const scope = ctx.story ? { story: true, storyKey: ctx.storyKey } : { story: false, storyKey: '' };
      const updated = C.saveRecapEntry(summaryStore(cur.id), {
        ...scope,
        endPos: ctx.text.length,
        chapter: ctx.chapter,
        text: summaryText,
        updatedAt: Date.now(),
      });
      saveSummaryStore(cur.id, updated);
      if (here()) {
        readLen = ctx.text.length;
        curChapter = ctx.chapter || curChapter;
        recapFullOpen = false;
        updateDerived(ctx);
      }
    } catch (e) {
      if (here()) recapNote = summaryError(e, 'Özet hazırlanamadı. Tekrar dene.');
    } finally {
      summarizing.delete(flight);
      if (here()) render();
    }
  }

  async function makeChapterSummary(ch) {
    const cfg = host().cfg(), cur = host().getCur();
    if (!cur || !cfg.key || busy || !ch || isViewingOtherStory()) return;
    const scope = currentSummaryScope(cur);
    const scopeKey = C.summaryScopeKey(scope);
    if (!scopeKey) return;
    const here = () => host().getCur() && host().getCur().id === cur.id;
    const flight = cur.id + '|chapter|' + scopeKey + '|' + ch.key;
    if (summarizing.has(flight)) return;
    summarizing.add(flight); chapterNotes.delete(ch.key); renderRecapCard();
    try {
      let ctx = null, meta = null;
      const summaryText = await oneBig(async () => {
        if (!here()) throw new Error('Kitap kapandı.');
        const full = await collect();
        if (!full || !full.text.trim()) throw new Error('Burada henüz okunmuş metin yok.');
        if (full.story) { curStoryKey = full.storyKey; curStoryLabel = full.chapter || ''; }
        const g = await guard(full);
        if (g.ask) { warn = { ...pos(full), chapterKey: ch.key }; return null; }
        ctx = g.ctx;
        if (!ctx.text) throw new Error(ctx.story ? NO_STORY_PLACE : NOPLACE);
        const chapters = chaptersFromCtx(ctx);
        meta = chapters.find(x => x.key === ch.key) || null;
        if (!meta) throw new Error('Bu bölüm henüz okunmamış.');
        const chapterText = C.chapterText(ctx.secs, meta.from, meta.to);
        if (!chapterText.trim()) throw new Error('Bu bölümde henüz okunmuş metin yok.');
        return C.summarize({
          fetch: window.fetch.bind(window),
          provider: cfg.provider,
          key: cfg.key,
          base: cfg.base,
          model: cfg.model,
          text: chapterText,
          story: !!ctx.story,
          chapter: meta.label,
          mode: 'chapter',
          signal: AbortSignal.timeout(90000),
          onUsage: u => recordUsage(cur.id, u, cfg.provider),
        });
      });
      if (!summaryText || !ctx || !meta) return render();
      const updated = C.saveChapterRecapEntry(summaryStore(cur.id), {
        ...scope,
        key: meta.key,
        label: meta.label,
        endPos: ctx.text.length,
        text: summaryText,
        updatedAt: Date.now(),
      });
      saveSummaryStore(cur.id, updated);
      if (here()) {
        readLen = ctx.text.length;
        curChapter = meta.label || curChapter;
        updateDerived(ctx);
        openChapterKey = meta.key;
        chaptersOpen = true;
      }
    } catch (e) {
      if (here()) chapterNotes.set(ch.key, summaryError(e, 'Bölüm özeti hazırlanamadı. Tekrar dene.'));
    } finally {
      summarizing.delete(flight);
      if (here()) render();
    }
  }

  function makeChapterSummaryByKey(key) {
    const ch = curChapters.find(x => x.key === key) || { key, label: curChapter || 'Bölüm' };
    return makeChapterSummary(ch);
  }

  async function makeSummaryChunk(skipConfirm = false) {
    const cfg = host().cfg(), cur = host().getCur();
    if (!cur || !cfg.key || busy || isViewingOtherStory()) return;
    if (!skipConfirm && !window.confirm('Baştaki bölümler özetlenip önbelleğe alınacak (1 ek istek). Sonraki sorularda kitabın başı korunur.\n\nDevam edilsin mi?')) return;
    const here = () => host().getCur() && host().getCur().id === cur.id;
    const scopeKey = C.summaryScopeKey(currentSummaryScope(cur));
    if (!scopeKey) return;
    const flight = cur.id + '|chunk|' + scopeKey;
    if (summarizing.has(flight)) return;
    summarizing.add(flight); clipError = ''; renderClipNote();
    try {
      let ctx = null, plan = null, rangeLabel = '';
      const chunkText = await oneBig(async () => {
        if (!here()) throw new Error('Kitap kapandı.');
        const full = await collect();
        if (!full || !full.text.trim()) throw new Error('Burada henüz okunmuş metin yok.');
        if (full.story) { curStoryKey = full.storyKey; curStoryLabel = full.chapter || ''; }
        const g = await guard(full);
        if (g.ask) { warn = { ...pos(full), chunk: true }; return null; }
        ctx = g.ctx;
        if (!ctx.text) throw new Error(ctx.story ? NO_STORY_PLACE : NOPLACE);
        const scope = ctx.story ? { story: true, storyKey: ctx.storyKey } : { story: false, storyKey: '' };
        const sums = C.selectSummariesForPosition(C.getScopedSummaries(summaryStore(cur.id), scope), ctx.text.length);
        plan = C.planNextSummaryChunk({ text: ctx.text, summaries: sums, provider: cfg.provider });
        if (!plan.canSummarize || !plan.slice) return '';
        const heads = [...plan.slice.matchAll(/^##\s+(.+)$/gm)].map(m => m[1].trim()).filter(Boolean);
        rangeLabel = heads.length >= 2 ? `${heads[0]} – ${heads[heads.length - 1]}` : (heads[0] || ctx.chapter || 'Önceki kısım');
        return C.summarize({
          fetch: window.fetch.bind(window),
          provider: cfg.provider,
          key: cfg.key,
          base: cfg.base,
          model: cfg.model,
          text: plan.slice,
          story: !!ctx.story,
          chapter: rangeLabel,
          mode: 'chunk',
          signal: AbortSignal.timeout(90000),
          onUsage: u => recordUsage(cur.id, u, cfg.provider),
        });
      });
      if (!chunkText || !ctx || !plan) return render();
      const scope = ctx.story ? { story: true, storyKey: ctx.storyKey } : { story: false, storyKey: '' };
      const updated = C.upsertSummaryChunk(summaryStore(cur.id), {
        ...scope,
        entry: { startPos: plan.startPos, endPos: plan.endPos, chapter: rangeLabel, text: chunkText, updatedAt: Date.now() },
      });
      saveSummaryStore(cur.id, updated);
      if (here()) {
        readLen = ctx.text.length;
        updateDerived(ctx);
        const nextSums = C.selectSummariesForPosition(C.getScopedSummaries(updated, scope), ctx.text.length);
        clipState = C.clipInfo(ctx.text, cfg.provider, nextSums);
        chunkPlan = C.planNextSummaryChunk({ text: ctx.text, summaries: nextSums, provider: cfg.provider });
      }
    } catch (e) {
      if (here()) clipError = summaryError(e, 'Bağlam özeti hazırlanamadı. Tekrar dene.');
    } finally {
      summarizing.delete(flight);
      if (here()) render();
    }
  }

  function renderRecapCard() {
    const events = $('#askEvents'), card = $('#askRecapCard');
    const cur = host().getCur(), cfg = host().cfg(), story = isStory(cur);
    const shadow = $('#askChapters'), chaptersBtn = $('#askChaptersBtn');
    const visible = !!cur && eventsOpen && !histOpen && !who && !isViewingOtherStory() && !(storyLoading && storyPending());
    if (events) events.hidden = !visible;
    if (!visible) {
      if (card) { card.innerHTML = ''; card.hidden = true; }
      if (chaptersBtn) { chaptersBtn.hidden = true; chaptersBtn.setAttribute('aria-expanded', 'false'); }
      if (shadow) { shadow.hidden = true; shadow.innerHTML = ''; }
      return;
    }
    if (chaptersBtn) {
      chaptersBtn.hidden = false;
      chaptersBtn.setAttribute('aria-expanded', chaptersOpen ? 'true' : 'false');
      chaptersBtn.classList.toggle('on', chaptersOpen);
    }
    if (!card) return;
    card.hidden = false;
    const scope = currentSummaryScope(cur);
    const store = cur ? summaryStore(cur.id) : C.emptySummaryStore();
    const cachedRecap = cur && readLen && (!scope.story || scope.storyKey)
      ? C.getRecapForPosition(store, { ...scope, readLen })
      : null;
    const pctTxt = Number.isFinite(curPct) && curPct > 0 ? `%${Math.round(curPct * 100)}` : '';
    const chapRaw = String(curChapter || (story ? curStoryLabel : '') || '').trim();
    const chapTxt = /^\d+\.?$/.test(chapRaw) ? `${parseInt(chapRaw, 10)}. bölüm` : chapRaw;
    const metaParts = [chapTxt, pctTxt].filter(Boolean);
    const scopeKey = C.summaryScopeKey(scope);
    const flight = cur.id + '|recap|' + scopeKey;
    const running = summarizing.has(flight);

    card.innerHTML = '';
    const head = el('div', 'askRecapHead');
    const title = el('div', 'askRecapTitle');
    title.append(el('b', '', 'Nerede kalmıştım?'));
    if (metaParts.length) title.append(el('small', '', metaParts.join(' · ')));
    head.append(title);
    card.append(head);

    if (cachedRecap) {
      const preview = C.shortRecapPreview(cachedRecap.text);
      const full = C.fullRecapText(cachedRecap.text);
      const body = el('div', 'askRecapBody');
      body.textContent = recapFullOpen ? full : preview;
      card.append(body);
      if (full && preview !== full) {
        const more = el('button', 'askRecapMore', recapFullOpen ? 'Kısa göster' : 'Tamamını gör');
        more.type = 'button';
        more.onclick = () => { recapFullOpen = !recapFullOpen; renderRecapCard(); };
        card.append(more);
      }
      if (cachedRecap.stale) card.append(el('small', 'askRecapNote', 'Okuduğun yer ilerledi; istersen özeti güncelleyebilirsin.'));
      if (cfg.key) {
        const upd = el('button', 'askRecapBtn', running ? 'Özetleniyor…' : 'Özeti güncelle (1 istek)');
        upd.type = 'button';
        upd.disabled = running || !!busy;
        upd.onclick = () => makeRecap();
        card.append(upd);
      }
    } else {
      card.append(el('p', 'askHint', cfg.key ? 'Burada henüz kayıtlı bir hatırlatma yok.' : 'Hatırlatma oluşturmak için Ayarlar’dan bağlanman gerekiyor.'));
      if (cfg.key) {
        const go = el('button', 'askRecapBtn', running ? 'Özetleniyor…' : 'Hatırlatma oluştur (1 istek)');
        go.type = 'button';
        go.disabled = running || !!busy;
        go.onclick = () => makeRecap();
        card.append(go);
      }
    }
    if (recapNote) card.append(el('small', 'askRecapNote', recapNote));

    if (shadow) renderChapters();
  }

  function renderChapters() {
    const box = $('#askChapters');
    if (!box) return;
    const cur = host().getCur(), cfg = host().cfg();
    box.hidden = !chaptersOpen || !eventsOpen || !!who || histOpen;
    box.innerHTML = '';
    if (box.hidden) return;
    if (!cur || isViewingOtherStory() || (storyLoading && storyPending())) return;
    if (!curChapters.length) {
      box.append(el('p', 'askHint', 'Henüz okunmuş bölüm yok.'));
      return;
    }
    const scope = currentSummaryScope(cur);
    const store = cur ? summaryStore(cur.id) : C.emptySummaryStore();
    const scopeKey = C.summaryScopeKey(scope);
    for (const ch of curChapters) {
      const item = el('div', 'askChapterItem' + (openChapterKey === ch.key ? ' on' : ''));
      const head = el('button', 'askChapterHead');
      head.type = 'button';
      head.setAttribute('aria-expanded', openChapterKey === ch.key ? 'true' : 'false');
      head.append(el('span', 'askChapterTitle', ch.label));
      if (ch.partial) head.append(el('small', 'askChapterPart', 'şu ana kadar'));
      head.onclick = () => { openChapterKey = openChapterKey === ch.key ? '' : ch.key; renderChapters(); };
      item.append(head);
      if (openChapterKey === ch.key) {
        const detail = el('div', 'askChapterDetail');
        const saved = C.getChapterRecapForPosition(store, { ...scope, chapterKey: ch.key, readLen });
        const flight = cur.id + '|chapter|' + scopeKey + '|' + ch.key;
        const running = summarizing.has(flight);
        if (saved) {
          const body = el('div', 'askChapterBody');
          body.innerHTML = C.mdLite(saved.text);
          detail.append(body);
          if (saved.stale) detail.append(el('small', 'askRecapNote', 'Okuduğun yer ilerledi; istersen özeti güncelleyebilirsin.'));
          if (cfg.key) {
            const upd = el('button', 'askRecapBtn', running ? 'Özetleniyor…' : 'Özeti güncelle (1 istek)');
            upd.type = 'button';
            upd.disabled = running || !!busy;
            upd.onclick = () => makeChapterSummary(ch);
            detail.append(upd);
          }
        } else {
          detail.append(el('p', 'askHint', cfg.key ? 'Bu bölüm için kayıtlı özet yok.' : 'Bölüm özeti için Ayarlar’dan bağlanman gerekiyor.'));
          if (cfg.key) {
            const go = el('button', 'askRecapBtn', running ? 'Özetleniyor…' : 'Özet oluştur (1 istek)');
            go.type = 'button';
            go.disabled = running || !!busy;
            go.onclick = () => makeChapterSummary(ch);
            detail.append(go);
          }
        }
        const note = chapterNotes.get(ch.key);
        if (note) detail.append(el('small', 'askRecapNote', note));
        item.append(detail);
      }
      box.append(item);
    }
  }

  /* ---------- Kullanım bilgisi artık ana sohbette değil, Ayarlar'da gösterilir ---------- */
  function renderUsageBar() {}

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

  // Geçmişte yalnız aktif kapsamın sohbetleri görünür: roman/kişi sohbetleri veya yalnız aktif öykü.
  // Başka öykülerin önizlemeleri (henüz okunmamış olabilir) listeye sızmaz.
  function histRecords(cur, story) {
    if (!cur) return [];
    const rows = bookThreads(cur.id);
    if (story) {
      if (!curStoryKey) return [];
      return rows.filter(rec => rec && rec.kind === 'story' && rec.storyKey === curStoryKey);
    }
    return rows.filter(rec => rec && rec.kind !== 'story');
  }

  function renderHist() {
    const cur = host().getCur(), story = isStory(cur);
    const btn = $('#askHistBtn'), panel = $('#askHist'), listBox = $('#askHistList');
    const records = histRecords(cur, story);
    const allInMode = records.length ? C.searchThreads(records, '', { story, readLen, activeStoryKey: curStoryKey }) : [];
    if (btn) {
      btn.hidden = !cur;
      btn.textContent = allInMode.length ? `Geçmiş (${allInMode.length})` : 'Geçmiş';
      btn.classList.toggle('on', histOpen);
      btn.setAttribute('aria-pressed', histOpen ? 'true' : 'false');
    }
    if (!panel || !listBox) return;
    panel.hidden = !histOpen;
    if (!histOpen || !cur) return;
    listBox.innerHTML = '';
    const hits = records.length ? C.searchThreads(records, histQuery, { story, readLen, activeStoryKey: curStoryKey }) : [];
    if (!hits.length) {
      listBox.append(el('p', 'askHint', histQuery.trim() ? 'Eşleşen sohbet bulunamadı.' : (story ? 'Bu öyküde henüz kayıtlı sohbet yok.' : 'Bu kitapta henüz kayıtlı sohbet yok.')));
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

  function chapterLabel(cur, story) {
    const c = String(curChapter || (story ? curStoryLabel : '') || '').trim();
    const m = /^(\d+)\.?\s*(?:bölüm)?$/i.exec(c);
    return m ? `${parseInt(m[1], 10)}. bölüm` : c;
  }

  function scopeLine(cur, story) {
    const chap = chapterLabel(cur, story);
    const base = story ? 'Yalnız bu öyküde okuduğun yere kadar' : 'Yalnız okuduğun yere kadar';
    return chap ? `${base} (${chap})` : base;
  }

  function updateSubLine() {
    const sub = $('#askSub');
    if (sub) sub.textContent = scopeLine(host().getCur(), isStory(host().getCur()));
  }

  function syncAskBadge() {
    const b = $('#askBadge');
    if (!b) return;
    const cur = host().getCur();
    const story = isStory(cur);
    const pct = Number.isFinite(curPct) ? Math.max(0, Math.min(100, Math.round(curPct * 100))) : 0;
    const chap = chapterLabel(cur, story);
    b.textContent = 'Spoiler korumalı' + (chap ? ` · Okuduğun yer: ${chap}` : ` · %${pct}`);
    b.hidden = !(halfOpen && !halfExpanded && cur);
  }

  function setAskHalf(half, expanded) {
    halfOpen = !!half;
    halfExpanded = !!expanded;
    const modal = $('#mAsk');
    if (modal) {
      modal.classList.toggle('askHalf', halfOpen);
      modal.classList.toggle('expanded', halfExpanded);
      const card = modal.querySelector ? modal.querySelector('.card.askSheet') : null;
      if (card) { card.style.transform = ''; card.style.height = ''; card.classList.remove('drag'); }
    }
    const inp = $('#askIn');
    if (inp) inp.placeholder = 'Kitapla ilgili bir şey sor...';
    syncAskBadge();
  }

  function setHalfExpanded(exp) {
    halfExpanded = !!exp;
    const modal = $('#mAsk');
    if (modal) {
      modal.classList.toggle('expanded', halfExpanded);
      const card = modal.querySelector ? modal.querySelector('.card.askSheet') : null;
      if (card) { card.style.transform = ''; card.style.height = ''; card.classList.remove('drag'); }
    }
    render();
  }

  function closeAskSheet() {
    const h = host();
    if (h && typeof h.closeAsk === 'function') { h.closeAsk(); return; }
    const btn = $('#askClose');
    if (btn && typeof btn.onclick === 'function') { btn.onclick(); return; }
    const m = $('#mAsk');
    if (m) m.hidden = true;
  }

  function bindSheetDrag() {
    const modal = $('#mAsk');
    const card = modal && modal.querySelector ? modal.querySelector('.card.askSheet') : null;
    if (!modal || !card || card._askDragBound) return;
    card._askDragBound = true;
    let drag = null;
    const start = e => {
      if (!halfOpen || !modal || modal.hidden || modal.classList.contains('closing')) return;
      if (!e.touches || e.touches.length !== 1) return;
      const t = e.touches[0], target = e.target;
      if (target && target.closest && target.closest('input,textarea,select,button,a')) return;
      const scrollEl = target && target.closest ? target.closest('#askMain,#askHist,.askHistList') : null;
      const scrollable = !!(scrollEl && Number(scrollEl.scrollHeight) > Number(scrollEl.clientHeight) + 2);
      drag = { id: t.identifier, x: t.clientX, y: t.clientY, dy: 0, dir: null, scrollEl, startScroll: scrollEl ? scrollEl.scrollTop : 0, inContent: !!scrollEl, scrollable, card, modal };
    };
    const move = e => {
      if (!drag) return;
      let t = null;
      if (e.touches) for (const x of e.touches) if (x.identifier === drag.id) t = x;
      if (!t && e.touches && e.touches[0]) t = e.touches[0];
      if (!t) return;
      const dy = t.clientY - drag.y, dx = t.clientX - drag.x;
      if (!drag.dir) {
        if (Math.abs(dy) < 10 || Math.abs(dy) < Math.abs(dx)) { if (Math.abs(dx) > 14) drag = null; return; }
        const expandedNow = drag.modal.classList.contains('expanded');
        if (drag.inContent) {
          if (expandedNow) { drag = null; return; }
          if (dy < 0) {
            if (drag.scrollable) { drag = null; return; }
            drag.dir = 'expand';
          } else {
            if (drag.startScroll > 0) { drag = null; return; }
            drag.dir = 'close';
          }
        } else if (dy < 0) {
          if (expandedNow) { drag = null; return; }
          drag.dir = 'expand';
        } else {
          drag.dir = expandedNow ? 'collapse' : 'close';
        }
        drag.baseH = drag.card.getBoundingClientRect().height;
        drag.modal.classList.add('dragging');
        drag.card.classList.add('drag');
      }
      if (!drag.dir) return;
      if (e.cancelable) e.preventDefault();
      if (drag.dir === 'expand') {
        drag.dy = Math.max(0, -dy);
        const vh = window.innerHeight || 800;
        drag.card.style.height = Math.min(vh, drag.baseH + drag.dy) + 'px';
        drag.card.style.transform = '';
      } else {
        drag.dy = Math.max(0, dy);
        drag.card.style.transform = `translateY(${drag.dy}px)`;
      }
    };
    const end = () => {
      if (!drag) return;
      const g = drag; drag = null;
      g.modal.classList.remove('dragging');
      g.card.classList.remove('drag');
      if (!g.dir) return;
      const h = window.innerHeight || 800;
      const snapDrop = Math.max(78, h * (g.dir === 'close' ? 0.12 : 0.10));
      if (g.dir === 'expand') {
        g.card.style.transform = '';
        if (g.dy > snapDrop) { g.card.style.height = ''; setHalfExpanded(true); }
        else { g.card.style.height = ''; }
      } else if (g.dir === 'collapse') {
        g.card.style.height = '';
        if (g.dy > snapDrop) { g.card.style.transform = ''; setHalfExpanded(false); }
        else { g.card.style.transform = `translateY(${g.dy}px)`; requestAnimationFrame(() => { g.card.style.transform = ''; }); }
      } else if (g.dir === 'close') {
        g.card.style.height = '';
        if (g.dy > snapDrop) { g.card.style.transform = ''; closeAskSheet(); }
        else { g.card.style.transform = `translateY(${g.dy}px)`; requestAnimationFrame(() => { g.card.style.transform = ''; }); }
      }
    };
    card.addEventListener('touchstart', start, { passive: true });
    card.addEventListener('touchmove', move, { passive: false });
    card.addEventListener('touchend', end, { passive: true });
    card.addEventListener('touchcancel', end, { passive: true });
  }

  function primaryQuestion() {
    const story = isStory(host().getCur());
    const half = halfOpen && !halfExpanded;
    if (story) return 'Bu öyküyü özetle';
    return half ? 'Bu bölümü özetle' : 'Bu bölümde ne oldu?';
  }

  function renderHome(cur, story, cfg, p, otherStory, panelOpen, visible, homeVisible) {
    if (cur === undefined) {
      cur = host().getCur(); story = isStory(cur); cfg = host().cfg();
      p = story ? null : person(); otherStory = isViewingOtherStory(); panelOpen = histOpen;
      visible = shown();
      homeVisible = !!cur && !panelOpen && !who && !otherStory && !visible.length && !(storyLoading && storyPending()) && !!cfg.key;
    }
    const home = $('#askHome');
    if (home) home.hidden = !homeVisible;
    const pct = Number.isFinite(curPct) ? Math.max(0, Math.min(100, Math.round(curPct * 100))) : 0;
    const ring = $('#askRing');
    if (ring) ring.style.setProperty('--ask-pct', pct + '%');
    const ringPct = $('#askRingPct');
    if (ringPct) ringPct.textContent = `%${pct}`;
    const people = validCastCount(cur);
    const events = curChapters.length;
    const counts = people && events ? `${people} kişi · ${events} olay` : people ? `${people} kişi` : events ? `${events} olay` : 'Okunan kısım';
    const countsEl = $('#askCounts');
    if (countsEl) countsEl.textContent = counts;
    const half = halfOpen && !halfExpanded;
    const primaryLabel = story
      ? '✦ Bu öyküyü özetle'
      : (half ? '✦ Bu bölümü özetle' : '✦ Bu bölümde ne oldu?');
    const pTxt = $('#askPrimaryTxt');
    if (pTxt) pTxt.textContent = primaryLabel;
    const primary = $('#askPrimary');
    if (primary && !pTxt) primary.textContent = primaryLabel + ' ›';
    const whoBtn = $('#askWhoBtn'), whatBtn = $('#askWhatBtn');
    if (whoBtn) whoBtn.textContent = story ? 'Bu öyküde ne oldu?' : 'Kimler vardı?';
    if (whatBtn) whatBtn.textContent = story ? 'Ana tema / fikir ne?' : 'Neyi unutmamalıyım?';
    const offerBtn = $('#askOffer');
    if (offerBtn) {
      const showOffer = !!(homeVisible && cfg.key && !p && !otherStory);
      const busySug = [...suggesting].some(k => cur && k.startsWith(cur.id + '/'));
      offerBtn.hidden = !showOffer;
      offerBtn.disabled = showOffer && busySug;
      offerBtn.textContent = busySug ? '✦ Sorular hazırlanıyor…' : (story ? '✦ Bu öyküye özel sorular' : '✦ Bu bölüme özel sorular');
      offerBtn.onclick = () => {
        if (busySug) return;
        if (offer) { offer(); return; }
        if (curCtx && cur) loadSugs(curCtx, cur.id, true);
      };
    }
  }

  function render() {
    const cur = host().getCur(), story = isStory(cur);
    if (story) { who = ''; castOpen = false; }
    else if (who && readLen && !person() && !hasArchivedCharThread()) {
      who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false;
    }
    const panelOpen = histOpen;
    const main = $('#askMain'), hist = $('#askHist');
    const box = $('#askThread'), cfg = host().cfg(), key = cfg.key;
    const rec = activeRecord();
    const otherStory = isViewingOtherStory();
    const p = story ? null : person();
    const visible = shown();
    const pendingStory = storyLoading && storyPending();
    const homeVisible = !!cur && !panelOpen && !who && !otherStory && (homeView || !visible.length) && !pendingStory && !!key;
    const title = histOpen
      ? 'Sohbet geçmişi'
      : otherStory && rec
        ? rec.displayName
        : p
          ? p.name
          : (who ? (activeDisplayName || (rec && rec.displayName) || who) : "Varak'a Sor");
    const nameEl = $('#askName');
    if (nameEl) nameEl.textContent = title;
    syncAskBadge();
    const backBtn = $('#askHistBack');
    if (backBtn) backBtn.hidden = !histOpen;
    const chatTab = $('#askChatTab');
    if (chatTab) chatTab.classList.toggle('on', !histOpen);
    const histBtn = $('#askHistBtn');
    if (histBtn) histBtn.classList.toggle('on', histOpen);
    const setBtn = $('#askSettingsBtn');
    if (setBtn) setBtn.hidden = false;

    const personBar = $('#askPersonBar');
    // sohbet ekranında (Varak veya kişi) kartlara dönüş yolu hep görünür
    if (personBar) personBar.hidden = !cur || panelOpen || homeVisible || (!who && (!key || otherStory));
    const pn = $('#askPersonNote');
    if (pn) pn.textContent = who ? (p ? p.name : (activeDisplayName || who)) + ' rolünde' : '';
    const tools = $('#askTools');
    if (tools) tools.hidden = panelOpen || !!who || otherStory || !cur || !homeVisible;
    const eventsBtn = $('#askEventsBtn');
    if (eventsBtn) {
      eventsBtn.hidden = !cur || panelOpen || !!who || otherStory || !homeVisible;
      eventsBtn.classList.toggle('on', eventsOpen);
      eventsBtn.setAttribute('aria-expanded', eventsOpen ? 'true' : 'false');
    }

    if (main) main.hidden = panelOpen;
    if (hist) hist.hidden = !histOpen;
    if (box) box.hidden = panelOpen || homeVisible;
    if (!panelOpen && box) {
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
      if (!key && !visible.length) {
        box.append(el('p', 'askHint', cfg.provider === 'deepseek'
          ? 'Sorabilmek için sunucu bağlantısını kurman veya ayarlardan kendi DeepSeek API anahtarını girmen gerekiyor.'
          : 'Sorabilmek için sunucu bağlantısını kurman veya ayarlardan kendi Gemini API anahtarını girmen gerekiyor.'));
        const b = el('button', 'primary', 'Bağlan / Ayarlar');
        b.type = 'button';
        b.onclick = () => host().openSettings();
        box.append(b);
      } else if (pendingStory) {
        box.append(el('p', 'askHint', 'Öykü hazırlanıyor…'));
      }
      const lastIdx = visible.length - 1;
      visible.forEach((t, idx) => {
        box.append(el('div', 'askQ', t.q));
        if (t.ask) box.append(el('p', 'askHint', 'Cevap için yukarıdaki uyarıyı yanıtla.'));
        else if (t.a) {
          const a = el('div', 'askA');
          a.innerHTML = C.mdLite(t.a);
          const foot = el('div', 'askAFoot');
          // Token bilgisi ana yüzeyi doldurmaz: yalnız kullanım özeti ayarı açıksa ve sağlayıcı döndürdüyse.
          const uTxt = cfg.showUsage && C.formatTurnUsage ? C.formatTurnUsage(t, { allProviders: true }) : '';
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
        else { const leaf = el('span', 'askWaitLeaf'); leaf.innerHTML = ASK_LEAF_SVG; const w = el('div', 'askA wait'); w.append(leaf, el('span', '', casting.size ? 'Önce kişi listesi bitiyor…' : t.wait)); box.append(w); }
      });
    }
    $('#askForm').hidden = panelOpen || !key || otherStory;
    if ($('#askClear')) $('#askClear').hidden = true;
    const go = $('#askGo');
    if (go) {
      go.textContent = busy ? '■' : '➤';
      if (go.setAttribute) go.setAttribute('aria-label', busy ? 'Durdur' : 'Gönder');
      go.disabled = !busy && storyLoading && storyPending();
    }
    updateSubLine();
    renderWarn();
    renderClipNote();
    renderOffline();
    renderHome(cur, story, cfg, p, otherStory, panelOpen, visible, homeVisible);
    renderSugs();
    renderHist();
    renderCast();
    renderRecapCard();
    if (!panelOpen && !homeVisible) showLastQuestion(box); // en son: öbür parçalar yerini aldıktan sonra
    markScrolled();
  }

  // üstte kaydırılmış içerik varsa kenar solar: yarım satır "başlığın altına girmiş" gibi durmasın
  function markScrolled() {
    const main = $('#askMain');
    if (main) main.classList.toggle('scrolled', main.scrollTop > 2);
  }
  if ($('#askMain') && $('#askMain').addEventListener) $('#askMain').addEventListener('scroll', markScrolled, { passive: true });

  // son soru üstte durur; uzun cevabın başı kaçmaz
  function showLastQuestion(box) {
    const scroller = $('#askMain') || box;
    const all = box.querySelectorAll('.askQ'), q = all[all.length - 1];
    if (!q) { scroller.scrollTop = 0; return; }
    const top = q.getBoundingClientRect().top;
    const last = box.lastElementChild || q;
    const room = scroller.clientHeight - (last.getBoundingClientRect().bottom - top) - 28;
    if (room > 0) { const pad = el('div', 'askPad'); pad.style.height = room + 'px'; box.append(pad); }
    scroller.scrollTop += q.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 10;
  }

  function renderSugs() {
    const box = $('#askSugs');
    if (!box) return;
    box.innerHTML = '';
    const cur = host().getCur(), cfg = host().cfg(), key = cfg.key;
    const story = isStory(cur), p = story ? null : person();
    const visible = shown();
    const pending = storyLoading && storyPending();
    const showChar = !!who;
    const showChat = !who && visible.length > 0 && !isViewingOtherStory() && !homeView;
    box.hidden = !cur || !key || histOpen || isViewingOtherStory() || pending || !(showChar || showChat);
    if (box.hidden) return;
    const defaults = story ? [STORY_RECAP, STORY_THEME] : [RECAP, PEOPLE, SO_FAR];
    // kişi sohbetinde genel bölüm soruları hiç çıkmaz; kayıtlı soru yoksa kişiye sorulacak hazır sorular
    const questions = (showChar ? (p && p.qs && p.qs.length ? p.qs : charQuestions()) : (sugs.length ? sugs : defaults)).slice(0, 3);
    for (const q of questions) {
      const label = String(q).trim().startsWith('✦') ? q : '✦ ' + q;
      const b = el('button', '', label);
      b.type = 'button';
      b.onclick = () => send(q);
      box.append(b);
    }
    if (sugNote && !showChar) box.append(el('small', '', sugNote));
  }

  function charQuestions() {
    const c = castStore();
    const other = c && c.list.find(x => x.name !== who);
    return ['Şu an neredesin?', other ? `${other.name} hakkında ne düşünüyorsun?` : 'Aklını en çok ne kurcalıyor?', 'Şu an ne hissediyorsun?'];
  }

  async function send(question, ctxPromise) {
    const q = String(question || '').trim();
    if (busy && homeView) { homeView = false; render(); return; } // süren cevabı göster
    const cfg = host().cfg(), cur = host().getCur();
    if (!q || !cur || busy || !cfg.key || (storyLoading && storyPending() && !ctxPromise) || isViewingOtherStory()) return;
    const storyMode = isStory(cur);
    if (storyMode) who = '';
    else if (who && readLen && !person() && !hasArchivedCharThread()) {
      who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false;
    }
    homeView = false;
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
      updateDerived(ctx);
      if (ask) { turn.ask = true; warn = pos(full); return; }
      if (!ctx.text) throw new Error(ctx.story ? NO_STORY_PLACE : NOPLACE);
      const sumScope = ctx.story ? { story: true, storyKey: ctx.storyKey } : { story: false, storyKey: '' };
      const sums = C.selectSummariesForPosition(C.getScopedSummaries(summaryStore(cur.id), sumScope), ctx.text.length);
      clipState = C.clipInfo(ctx.text, cfg.provider, sums);
      chunkPlan = C.planNextSummaryChunk({ text: ctx.text, summaries: sums, provider: cfg.provider });
      curChapter = ctx.chapter || curChapter;
      turn.n = ctx.text.length;
      turn.a = await oneBig(() => {
        timer = setTimeout(() => { slow = true; ctl.abort(); }, 90000); // süre sıra gelince başlar
        return C.ask({
          fetch: window.fetch.bind(window), provider: cfg.provider, key: cfg.key, base: cfg.base, model: cfg.model, signal: ctl.signal,
          bookText: ctx.text, summaries: sums, chapter: ctx.chapter, question: q, story: !!ctx.story,
          thinking: cfg.think, who: ctx.story ? '' : asked, nick: ctx.story ? false : askedNick, history: C.usableHistory(before, turn.n),
          onUsage: u => { turn.usage = u; recordUsage(cur.id, u, cfg.provider); },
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

  async function open(question, opts) {
    syncNativeSafeArea();
    const cur = host().getCur();
    if (!cur || !host().getFv()) return host().toast('Önce bir kitap aç');
    setAskHalf(!!(opts && opts.half), false);
    const myOpen = ++openSeq;
    const storyMode = isStory(cur);
    sugs = []; sugNote = ''; offer = null; castNote = ''; readLen = 0; declined = false; warn = null;
    who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false; // açılış her zaman Varak sohbeti
    curStoryKey = ''; curStoryLabel = ''; curChapter = ''; curChapters = []; curCtx = null;
    recapFullOpen = false; recapNote = ''; chapterNotes.clear(); chunkPlan = null; clipError = '';
    chapterEnd = false; homeView = false;
    histOpen = false; histQuery = '';
    castOpen = false; castQuery = '';
    eventsOpen = false; chaptersOpen = false; openChapterKey = '';
    if ($('#askSearch')) $('#askSearch').value = '';
    if ($('#askCastSearch')) $('#askCastSearch').value = '';
    const h = host();
    const loc = typeof h.getLocation === 'function' ? h.getLocation() : null;
    const v = typeof h.getView === 'function' ? h.getView() : null;
    curPct = typeof (loc && loc.pct) === 'number' ? loc.pct : (typeof (v && v.pct) === 'number' ? v.pct : (cur.pct || 0));
    storyLoading = storyMode && !!host().cfg().key;
    clipState = null;
    if ($('#askSub')) $('#askSub').textContent = scopeLine(cur, storyMode);
    host().openModal('#mAsk');
    const loadP = ensureLoaded(cur.id);
    render();
    if (!host().cfg().key) {
      const [fullNoKey] = await Promise.all([collect().catch(() => null), loadP]);
      if (myOpen === openSeq && host().getCur() && host().getCur().id === cur.id && fullNoKey) {
        if (fullNoKey.story) { curStoryKey = fullNoKey.storyKey; curStoryLabel = fullNoKey.chapter || ''; }
        const gNoKey = await guard(fullNoKey);
        if (myOpen === openSeq && host().getCur() && host().getCur().id === cur.id) {
          readLen = gNoKey.ctx.text.length;
          curChapter = gNoKey.ctx.chapter || '';
          await checkChapterEnd(seq);
          updateDerived(gNoKey.ctx);
          render();
        }
      }
      return;
    }
    const [full] = await Promise.all([collect().catch(() => null), loadP]);
    if (myOpen !== openSeq || !host().getCur() || host().getCur().id !== cur.id) return;
    if (!full) { storyLoading = false; render(); return; }
    if (full.story) { curStoryKey = full.storyKey; curStoryLabel = full.chapter || ''; }
    storyLoading = false;
    const ctx = Promise.resolve(full);
    if (question) send(question, ctx);
    await refresh(ctx);
  }

  // başlık altı, görünen geçmiş, Olaylar ve bölüm soruları: yalnız okunduğu bilinen yere göre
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
    const h = host();
    const loc = typeof h.getLocation === 'function' ? h.getLocation() : null;
    const v = typeof h.getView === 'function' ? h.getView() : null;
    curPct = typeof (loc && loc.pct) === 'number' ? loc.pct : (typeof (v && v.pct) === 'number' ? v.pct : (cur.pct || 0));
    curChapter = c.chapter || '';
    readLen = c.text.length;
    const sums = activeSummariesFor(cur, readLen, c.story ? c.storyKey : '');
    clipState = C.clipInfo(c.text, cfg.provider, sums);
    chunkPlan = C.planNextSummaryChunk({ text: c.text, summaries: sums, provider: cfg.provider });
    await checkChapterEnd(seq);
    if (myOpen !== openSeq || !host().getCur() || host().getCur().id !== cur.id) return;
    updateDerived(c);
    warn = g.ask ? {
      ...pos(full),
      cast: warn && warn.cast, recap: warn && warn.recap, chunk: warn && warn.chunk, chapterKey: warn && warn.chapterKey,
    } : null; // sormadan, ekran açılır açılmaz görünür
    if (c.story) { who = ''; }
    else if (who && !person() && !hasArchivedCharThread()) {
      who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false; // geriye dönüldü: o kişi henüz tanınmıyor olabilir
    }
    render();
    if (c.idx === full.idx && c.end === full.end) loadSugs(c, cur.id); // ileri atlamada bölüm sorusu yok
  }

  /* Sohbet yazısının boyu: kullanıcı seçer, saklanır (kontroller Ayarlar'da) */
  const SIZES = [15, 16, 17, 19, 21, 24];
  let size = SIZES.indexOf(+localStorage.getItem('varak.askSize'));
  if (size < 0) size = 2;
  function setSize(step) {
    size = Math.max(0, Math.min(SIZES.length - 1, size + step));
    if ($('#mAsk')) $('#mAsk').style.setProperty('--askfs', SIZES[size] + 'px');
    if ($('#askSmall')) $('#askSmall').disabled = size === 0;
    if ($('#askBig')) $('#askBig').disabled = size === SIZES.length - 1;
    if ($('#sAskSize')) $('#sAskSize').textContent = SIZES[size];
    if (step) { try { localStorage.setItem('varak.askSize', SIZES[size]); } catch {} }
  }
  setSize(0);
  if ($('#sAskSmall')) $('#sAskSmall').onclick = () => setSize(-1);
  if ($('#sAskBig')) $('#sAskBig').onclick = () => setSize(1);
  function clearAskCaches() {
    try {
      const del = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith('varak.askQs.') || k.startsWith('varak.askWho.') || k.startsWith('varak.askSum.') || k.startsWith('varak.askUsage.'))) del.push(k);
      }
      for (const k of del) localStorage.removeItem(k);
    } catch {}
    sessionUsage = C.emptyUsageLedger();
  }
  if ($('#sAskClearAll')) $('#sAskClearAll').onclick = () => {
    if (!window.confirm('Tüm sohbet geçmişi ile hazır soru, özet ve kişi önbellekleri temizlensin mi?\n\nOkuma/spoiler yer işaretlerin korunur.')) return;
    if (busy) { busy.abort(); busy = null; }
    threads.clear();
    loadedBooks.clear();
    sugs = []; sugNote = ''; offer = null; who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false; castNote = '';
    histOpen = false; histQuery = '';
    castOpen = false; castQuery = '';
    eventsOpen = false; chaptersOpen = false; openChapterKey = ''; recapFullOpen = false;
    chapterNotes.clear();
    recapNote = ''; chunkPlan = null; clipError = ''; curChapters = []; curCtx = null; chapterEnd = false;
    if ($('#askSearch')) $('#askSearch').value = '';
    if ($('#askCastSearch')) $('#askCastSearch').value = '';
    const h = host();
    if (h && typeof h.clearAskThreads === 'function') Promise.resolve(h.clearAskThreads()).catch(() => {});
    clearAskCaches();
    render();
    host().toast('Sohbetler ve önbellekler temizlendi');
  };
  // klavye kapanınca kutu büyür: son soru yine üstte kalsın
  let boxH = 0;
  const scrollTarget = $('#askMain') || $('#askThread');
  if (window.ResizeObserver && scrollTarget) new ResizeObserver(([e]) => {
    const box = $('#askThread'), h = e.contentRect.height, pad = box && box.querySelector('.askPad');
    if (!histOpen && box && !box.hidden && h > boxH + 40) { if (pad) pad.remove(); showLastQuestion(box); }
    boxH = h;
  }).observe(scrollTarget);
  document.addEventListener('visibilitychange', () => document.body.classList.toggle('bg', document.hidden));
  if ($('#askSettingsBtn')) $('#askSettingsBtn').onclick = () => {
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    host().openSettings();
  };
  if ($('#askHistBtn')) $('#askHistBtn').onclick = () => {
    const cur = host().getCur();
    if (!cur) return;
    histOpen = !histOpen;
    if (histOpen) { ensureLoaded(cur.id); focusSearch('#askSearch'); }
    render();
  };
  if ($('#askHistBack')) $('#askHistBack').onclick = () => {
    histOpen = false;
    render();
  };
  function focusSearch(sel) {
    const inp = $(sel);
    if (!inp || typeof inp.focus !== 'function') return;
    try { inp.focus(); } catch {}
  }
  if ($('#askSearch')) $('#askSearch').oninput = e => {
    histQuery = (e && e.target ? e.target.value : $('#askSearch').value) || '';
    renderHist();
  };
  if ($('#askCastBtn')) $('#askCastBtn').onclick = () => {
    const cur = host().getCur();
    if (!cur || isStory(cur)) return;
    castOpen = !castOpen;
    if (castOpen) { eventsOpen = false; chaptersOpen = false; openChapterKey = ''; }
    render();
    if (castOpen) focusSearch('#askCastSearch');
  };
  if ($('#askCastSearch')) $('#askCastSearch').oninput = e => {
    castQuery = (e && e.target ? e.target.value : $('#askCastSearch').value) || '';
    renderCast();
  };
  if ($('#askEventsBtn')) $('#askEventsBtn').onclick = () => {
    if (!host().getCur()) return;
    eventsOpen = !eventsOpen;
    if (eventsOpen) { castOpen = false; chaptersOpen = false; openChapterKey = ''; }
    render();
  };
  if ($('#askChaptersBtn')) $('#askChaptersBtn').onclick = () => {
    chaptersOpen = !chaptersOpen;
    if (!chaptersOpen) openChapterKey = '';
    renderRecapCard(); // yerel: sıfır sağlayıcı isteği
  };
  if ($('#askBackVarak')) $('#askBackVarak').onclick = goHome;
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
  if ($('#btnAskSel')) $('#btnAskSel').onclick = () => {
    const q = C.selQuestion(host().takeSelection(), { story: isStory(host().getCur()) });
    if (q) open(q);
  };
  if ($('#askChatTab')) $('#askChatTab').onclick = () => { histOpen = false; homeView = false; render(); };
  if ($('#askWhoBtn')) $('#askWhoBtn').onclick = () => send(isStory(host().getCur()) ? STORY_RECAP : PEOPLE);
  if ($('#askWhatBtn')) $('#askWhatBtn').onclick = () => send(isStory(host().getCur()) ? STORY_THEME : SO_FAR);
  if ($('#askPrimary')) $('#askPrimary').onclick = () => send(primaryQuestion());
  bindSheetDrag();

  /* Kitap türü (roman/öykü) Ayarlar'dan yönetilir; ana sohbet yüzeyini doldurmaz. */
  function getMode() {
    const cur = host().getCur();
    return cur && isStory(cur) ? 'story' : 'novel';
  }
  function setMode(mode) {
    const cur = host().getCur();
    if (!cur) return;
    const next = mode === 'story' ? 'story' : 'novel';
    try { localStorage.setItem('varak.askMode.' + cur.id, next); } catch {}
    who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false;
    histOpen = false; histQuery = '';
    castOpen = false; castQuery = '';
    eventsOpen = false; chaptersOpen = false; openChapterKey = ''; recapFullOpen = false;
    recapNote = ''; chapterNotes.clear(); chunkPlan = null; clipError = '';
    if ($('#askSearch')) $('#askSearch').value = '';
    if ($('#askCastSearch')) $('#askCastSearch').value = '';
    sugs = []; sugNote = ''; offer = null; warn = null; declined = false;
    curStoryKey = ''; curStoryLabel = ''; curChapter = ''; curChapters = []; curCtx = null;
    storyLoading = next === 'story' && !!host().cfg().key;
    clipState = null;
    const askModal = $('#mAsk');
    if (askModal && !askModal.hidden) {
      render();
      refresh();
      clearTimeout(endT);
      checkChapterEnd(++seq);
    }
  }

  /* Tek dokunuşluk bağlantı (yalnız Android): onay sorulur, kod güvenli depoya yazılır. */
  window.varakAskLink = link => {
    const l = C.parseLink(link);
    if (!l) return host().toast('Bağlantı tanınmadı');
    if (!window.confirm(`Varak'a sor şu sunucu üzerinden çalışsın mı?\n${l.host}\n\nSorduğunda kitabın okuduğun kısmı bu sunucudan geçer. Yalnız kendi bağlantına onay ver.`)) return;
    host().setProxy(l.base, l.code);
    host().toast("Varak'a sor hazır");
  };

  window.VarakAsk = { open, openHalf: (question) => open(question, { half: true }), closeHalf: closeAskSheet, onBookOpen, onBookDeleted, onRelocate, onBookClose, getUsageSummary, resetUsage, getMode, setMode, syncSafeArea: syncNativeSafeArea };
})();
