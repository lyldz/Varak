/* "Kitaba sor": okunan metni toplar, sade sohbet ekranını, Kişiler/Olaylar panellerini ve okuyucu yaprağını yönetir. */
(() => {
  'use strict';

  const C = window.VarakAskCore;
  const R = C.registry;
  const K = window.VarakAskCatalog;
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
  // Sor'un açık ekranı: 'home' | 'group' | 'chat' | 'cast' | 'events' | 'history'
  let screen = 'home';
  let groupId = '';          // açık soru grubu ('fav' = Kayıtlı sorularım)
  let busyChat = null;       // süren sorunun sohbeti: ana ekrandan geri dönülebilsin
  let histQuery = '';
  let castQuery = '';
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
  const aiFlight = new Map(); // süren grup/soru üretimi (aynı iş ikinci kez gönderilmez)
  const aiFailed = new Set(); // bu açılışta hata alan üretimler
  let aiChecked = false;      // okuma yeri belli oldu, grup üretimine karar verildi
  const catalogs = new Map(); // bookId|kapsam → KİTAP kategori kayıtları (IndexedDB askCatalog)
  const bookJobs = new Set(); // süren kendiliğinden güncelleme (aynı kitap/öykü için tek)
  let catGen = 0;             // temizlemeden sonra süren tarama yazmasın
  let bookNote = '';          // küçük ilerleme göstergesi
  let catKey = '';            // açık kategori sayfası
  let catMore = false;        // "Tüm kategoriler" açık mı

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
    const screen = C.chapterName(c);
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
  function saveBackendInfo(info) {
    const h = host();
    const base = h && typeof h.cfg === 'function' ? h.cfg().base : '';
    const clean = C.sanitizeBackendInfo(info, base);
    if (!clean) return;
    try { localStorage.setItem(C.BACKEND_INFO_KEY, JSON.stringify(clean)); } catch {}
    if (h && typeof h.onBackendInfo === 'function') h.onBackendInfo(clean);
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
    box.hidden = screen === 'history' || !clipped;
    if (box.hidden) return;
    const line = el('div', 'askClipLine');
    const n = clipState.recentLen ?? clipState.sent; // özet yoksa gönderilen metnin tamamı kitaptır
    const amount = n >= 1000 ? `~${Math.round(n / 1000).toLocaleString('tr-TR')} bin` : String(n);
    const read = isStory(cur) ? 'Bu öyküde okuduğun kısmın' : 'Okuduğun kısmın';
    line.append(el('span', 'askClipIcon', 'ⓘ'), el('span', 'askClipTxt', n ? `${read} son ${amount} karakteri okunuyor` : `${read} yalnız özeti okunuyor`));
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
      for (const prefix of ['varak.askSum.', 'varak.askUsage.', 'varak.askGrp.', 'varak.askFavBook.', 'varak.askStories.', 'varak.askQs.', 'varak.askWho.', 'varak.askMode.', 'varak.askRead2.', 'varak.askStoryRead.']) {
        localStorage.removeItem(prefix + bookId);
      }
    } catch {}
    for (const key of [...catalogs.keys()]) if (key.startsWith(bookId + '|')) catalogs.delete(key);
  }

  function onBookClose() {
    seq++; openSeq++; clearTimeout(endT); declined = false; warn = null;
    if (busy) busy.abort();
    view = null; sugs = []; sugNote = ''; offer = null;
    who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false;
    screen = 'home'; busyChat = null; histQuery = ''; castQuery = '';
    chaptersOpen = false; openChapterKey = ''; chapterEnd = false;
    curChapters = []; curCtx = null; recapFullOpen = false;
    chapterNotes.clear();
    readLen = 0; castNote = ''; curStoryKey = ''; curStoryLabel = ''; curChapter = ''; curPct = 0;
    recapNote = ''; chunkPlan = null;
    storyLoading = false; clipState = null; clipError = '';
    aiChecked = false; aiFailed.clear();
    catalogs.clear(); bookNote = ''; catKey = ''; catMore = false;
    if ($('#askMain')) $('#askMain').hidden = false;
    if ($('#askClipNote')) $('#askClipNote').hidden = true;
    if ($('#askRecapCard')) $('#askRecapCard').hidden = true;
    if ($('#askHist')) $('#askHist').hidden = true;
    if ($('#askSearch')) $('#askSearch').value = '';
    if ($('#askCastSearch')) $('#askCastSearch').value = '';
  }

  /* ---------- Bölüme özel sorular (yalnız pencere açılınca; bölüm başına bir kez) ---------- */
  const sugStore = id => { try { return JSON.parse(localStorage.getItem('varak.askQs.' + id) || '{}'); } catch { return {}; } };
  function knownCastNames(id, posLen) {
    try {
      const c = JSON.parse(localStorage.getItem('varak.askWho.' + id) || 'null');
      if (!c || c.v !== C.CAST_VERSION || !Array.isArray(c.list)) return [];
      if ((posLen || 0) + C.SPOILER_SLACK < c.n) return [];
      return c.list.map(p => p && p.name).filter(Boolean);
    } catch { return []; }
  }

  // generate yalnız düğmeye basınca true: ücretsiz sınırdan habersiz harcanmasın
  async function loadSugs(ctx, id, generate) {
    const cfg = host().cfg();
    if (!ctx || !cfg.key) return;
    const reqOpenSeq = openSeq;
    const from = ctx.story ? ctx.storyFrom : ctx.from;
    const rawKey = from ? (ctx.story ? ctx.storyKey : (from.sec + ':' + from.offset)) : '';
    const key = from ? ((ctx.story ? 's:' : '') + rawKey) : '';
    const samePlace = () => {
      const c = host().getCur();
      if (!c || c.id !== id || openSeq !== reqOpenSeq) return false;
      if (curCtx && curCtx.text && ctx.text && curCtx.text.length + C.SPOILER_SLACK < ctx.text.length) return false;
      if (curCtx && curCtx.story && curCtx.storyKey !== ctx.storyKey) return false;
      return true;
    };
    const show = (list, note = '') => { if (samePlace()) { sugs = list; sugNote = note; offer = null; renderSugs(); renderGroup(); } };
    if (!from) {
      if (generate) show([], 'Bu bölümün sınırları belirlenemedi.');
      return;
    }
    const prov = C.normalizeProvider(cfg.provider);
    const read = C.chapterSlice(ctx.secs, from, ctx.end);
    const hit = sugStore(id)[key];
    if (hit && hit.p === prov && Array.isArray(hit.q) && hit.q.length) {
      if (read.length + 40 >= hit.n) return show(hit.q);
      // daha geride: saklanan soru ileriyi ele verebilir
      return show([], generate ? (ctx.story
        ? 'Bu öykünün ilerisinde hazırlanmış sorular var; spoiler olmaması için burada gizlendi.'
        : 'Bu bölümün ilerisinde hazırlanmış sorular var; spoiler olmaması için burada gizlendi.') : '');
    }
    const flight = id + '/' + prov + '/' + key;
    if (suggesting.has(flight)) return;
    if (read.length < 1500) {
      return show([], generate ? (ctx.story
        ? 'Bu öyküde soru için henüz yeterli metin yok; birkaç sayfa daha ilerle.'
        : 'Bu bölümde soru için henüz yeterli metin yok; birkaç sayfa daha ilerle.') : '');
    }
    if (!generate) { sugs = []; sugNote = ''; offer = () => loadSugs(ctx, id, true); renderSugs(); return renderGroup(); }
    offer = null;
    suggesting.add(flight);
    sugNote = ctx.story ? 'Öykü soruları hazırlanıyor…' : 'Bölüm soruları hazırlanıyor…'; renderSugs(); renderGroup();
    try {
      const knownPeople = ctx.story ? [] : knownCastNames(id, ctx.text ? ctx.text.length : readLen);
      const q = await C.suggest({
        fetch: window.fetch.bind(window),
        provider: prov,
        key: cfg.key,
        base: cfg.base,
        model: cfg.model,
        text: read,
        story: !!ctx.story,
        chapter: ctx.chapter || '',
        pct: curPct,
        knownPeople,
        signal: AbortSignal.timeout(60000),
        onUsage: u => recordUsage(id, u, prov),
        onBackendInfo: saveBackendInfo,
      });
      if (!q.length) {
        if (C.normalizeProvider(host().cfg().provider) === prov) {
          show([], ctx.story ? 'Bu öykü için soru üretilemedi. Tekrar dene.' : 'Bu bölüm için soru üretilemedi. Tekrar dene.');
        }
        return;
      }
      const all = sugStore(id);
      all[key] = { q, n: read.length, p: prov };
      try { localStorage.setItem('varak.askQs.' + id, JSON.stringify(all)); } catch {}
      if (C.normalizeProvider(host().cfg().provider) === prov) show(q);
    } catch (e) {
      if (C.normalizeProvider(host().cfg().provider) === prov) {
        show([], e && e.name === 'TimeoutError'
          ? 'Cevap zaman aşımına uğradı. Tekrar dene.'
          : /[çğıöşüÇĞİÖŞÜ]/.test(e && e.message) ? e.message : 'Sorular hazırlanamadı. Tekrar dene.');
      }
    }
    finally {
      suggesting.delete(flight);
      if (host().getCur() && host().getCur().id === id) { renderSugs(); renderGroup(); }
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

  function selectThread(name) {
    who = name;
    activeKey = C.makeThreadKey({ story: false, who: name });
    activeDisplayName = name || 'Varak';
    const p = name ? person() : null;
    activeNick = !!(p && p.nick);
  }

  function showScreen(name) {
    screen = name;
    render();
    if (name !== 'chat' && $('#askMain')) $('#askMain').scrollTop = 0;
  }

  function goHome() {
    selectThread('');
    chaptersOpen = false; openChapterKey = '';
    showScreen('home');
  }

  function pick(name) {
    screen = 'chat';
    selectThread(name);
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
    screen = 'chat';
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

  // Liste yoksa; ya da yeni bölümde yeterince okunduysa
  function castDue(ctx) {
    const cur = host().getCur();
    if (!cur || ctx.story || aiFailed.has(cur.id + '|cast')) return false;
    const raw = rawCastStore();
    if (!raw || raw.v !== C.CAST_VERSION || !Array.isArray(raw.list)) return true;
    const chapters = chaptersFromCtx(ctx).length;
    return ctx.text.length - raw.n >= (raw.list.length ? 20000 : 5000) && (chapters <= 1 || chapters > (raw.ch || 0));
  }

  // given: ekran açılınca kendiliğinden (okunan yerle sınırlı bağlam); boşsa "Tekrar dene"
  async function makeCast(given) {
    const cfg = host().cfg(), cur = host().getCur();
    if (!cur || !cfg.key || casting.has(cur.id) || isStory(cur)) return;
    const reqOpenSeq = openSeq;
    const here = () => host().getCur() && host().getCur().id === cur.id;
    const stillOpen = () => here() && openSeq === reqOpenSeq;
    const redraw = () => (given ? renderCast() : render()); // arka planda süren sohbet yeniden çizilmez
    casting.add(cur.id); castNote = ''; aiFailed.delete(cur.id + '|cast'); redraw();
    try {
      let ctx;
      const list = await oneBig(async () => {
        if (!here()) throw new Error('Kitap kapandı.'); // sırada beklerken kitap değiştiyse gönderme
        if (given) ctx = given;
        else {
          const full = await collect();
          if (!full || !full.text.trim()) throw new Error('Burada henüz okunmuş metin yok.');
          const g = await guard(full);
          if (g.ask) { warn = { ...pos(full), cast: true }; return null; }
          ctx = g.ctx;
        }
        if (!ctx.text) throw new Error(NOPLACE);
        return C.cast({ fetch: window.fetch.bind(window), provider: cfg.provider, key: cfg.key, base: cfg.base, model: cfg.model, thinking: cfg.think, bookText: C.clipBook(ctx.text, cfg.provider), signal: AbortSignal.timeout(90000), onUsage: u => recordUsage(cur.id, u, cfg.provider), onBackendInfo: saveBackendInfo });
      });
      if (!list) return render(); // önce onay: uyarı üstte
      try { localStorage.setItem('varak.askWho.' + cur.id, JSON.stringify({ v: C.CAST_VERSION, n: ctx.text.length, ch: chaptersFromCtx(ctx).length, list })); } catch {}
      if (stillOpen() && !given) { readLen = ctx.text.length; updateDerived(ctx); }
    } catch (e) {
      aiFailed.add(cur.id + '|cast');
      if (here()) castNote = e && e.name === 'TimeoutError' ? 'Cevap zaman aşımına uğradı. Tekrar dene.' : /[çğıöşüÇĞİÖŞÜ]/.test(e && e.message) ? e.message : 'Kişiler hazırlanamadı. Tekrar dene.';
    } finally {
      casting.delete(cur.id);
      if (here()) redraw();
    }
  }

  function setBigBtn(btn, label, sub) {
    if (!btn) return;
    const l = btn.querySelector ? btn.querySelector('.askBigLbl') : null;
    const sm = btn.querySelector ? btn.querySelector('.askBigSub') : null;
    if (l && sm) { l.textContent = label; sm.textContent = sub || ''; }
    else btn.textContent = sub ? `${label} ${sub}` : label;
  }

  /* ---------- API'siz Kişiler / sözlük paneli (tek kişi yüzeyi, kapalı satır) ---------- */
  function renderCast() {
    const cur = host().getCur(), story = isStory(cur), cfg = host().cfg();
    const btn = $('#askCastBtn'), panel = $('#askCast'), listBox = $('#askCastList');
    const searchWrap = $('#askCastSearchWrap'), searchIn = $('#askCastSearch');
    const raw = rawCastStore();
    const glossary = !cur || story ? { status: 'empty', entries: [], total: 0 } : C.getCastGlossary(raw, readLen, castQuery);
    const cached = !!(raw && raw.v === C.CAST_VERSION && Array.isArray(raw.list));
    if (btn) {
      btn.hidden = !cur || story;
      const castN = glossary.status === 'ready' && glossary.total ? glossary.total : 0;
      setBigBtn(btn, 'Kişiler', castN ? `${castN} kişi` : '');
    }
    if (!panel || !listBox) return;
    panel.hidden = screen !== 'cast' || story || !cur;
    if (panel.hidden) return;
    if (searchIn && searchIn.value !== castQuery) searchIn.value = castQuery;
    const readyList = glossary.status === 'ready' && glossary.total > 0;
    if (searchWrap) searchWrap.hidden = !readyList;
    listBox.innerHTML = '';
    if (glossary.status === 'ahead') {
      listBox.append(el('p', 'askHint', 'Daha önceki bir bölümdesin; ilerideki kişi listesi spoiler olmaması için gizlendi.'));
      return;
    }
    const retry = () => {
      const again = el('button', 'askRecapBtn muted', 'Tekrar dene');
      again.type = 'button';
      again.disabled = !!busy;
      again.onclick = () => makeCast();
      return again;
    };
    const failed = aiFailed.has(cur.id + '|cast');
    if (glossary.status === 'empty' || !glossary.total) {
      const hint = casting.has(cur.id) ? 'Kişiler hazırlanıyor…'
        : !cfg.key ? 'Kişileri çıkarmak için Ayarlar’dan bağlanman gerekiyor.'
        : failed ? (castNote || 'Kişiler hazırlanamadı.')
        : cached ? 'Henüz öne çıkan kişi yok; okudukça liste kendiliğinden yenilenir.'
        : 'Biraz daha okuyunca kişiler kendiliğinden hazırlanır.';
      listBox.append(el('p', 'askHint', hint));
      if (failed && cfg.key && !casting.has(cur.id)) listBox.append(retry());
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
    if (failed && cfg.key && !casting.has(cur.id)) listBox.append(retry());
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
    const reqOpenSeq = openSeq;
    const here = () => host().getCur() && host().getCur().id === cur.id;
    const stillOpen = () => here() && openSeq === reqOpenSeq;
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
          onBackendInfo: saveBackendInfo,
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
      if (stillOpen()) {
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
    const reqOpenSeq = openSeq;
    const here = () => host().getCur() && host().getCur().id === cur.id;
    const stillOpen = () => here() && openSeq === reqOpenSeq;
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
          onBackendInfo: saveBackendInfo,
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
      if (stillOpen()) {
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
    const reqOpenSeq = openSeq;
    const here = () => host().getCur() && host().getCur().id === cur.id;
    const stillOpen = () => here() && openSeq === reqOpenSeq;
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
          onBackendInfo: saveBackendInfo,
        });
      });
      if (!chunkText || !ctx || !plan) return render();
      const scope = ctx.story ? { story: true, storyKey: ctx.storyKey } : { story: false, storyKey: '' };
      const updated = C.upsertSummaryChunk(summaryStore(cur.id), {
        ...scope,
        entry: { startPos: plan.startPos, endPos: plan.endPos, chapter: rangeLabel, text: chunkText, updatedAt: Date.now() },
      });
      saveSummaryStore(cur.id, updated);
      if (stillOpen()) {
        readLen = ctx.text.length;
        updateDerived(ctx);
        const nextSums = C.selectSummariesForPosition(C.getScopedSummaries(updated, scope), ctx.text.length);
        clipState = C.clipInfo(ctx.text, cfg.provider, nextSums, !!ctx.story);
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
    const visible = !!cur && screen === 'events' && !who && !isViewingOtherStory() && !(storyLoading && storyPending());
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
    const chapTxt = chapterLabel(cur, story);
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
    box.hidden = !chaptersOpen || screen !== 'events' || !!who;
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
      head.append(el('span', 'askChapterTitle', C.chapterName(ch.label, scope.story)));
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
        if (rec) persistThread(rec);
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
    }
    if (!panel || !listBox) return;
    panel.hidden = screen !== 'history';
    if (panel.hidden || !cur) return;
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
    return C.chapterName(curChapter || (story ? curStoryLabel : ''), story);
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

  function closeAskSheet() {
    const h = host();
    if (h && typeof h.closeAsk === 'function') { h.closeAsk(); return; }
    const m = $('#mAsk');
    if (m) m.hidden = true;
  }

  /* ---------- Soru grupları ve Kayıtlı sorularım (genel, yalnız bu cihazda) ---------- */
  const FAV_KEY = 'varak.askFav';
  const favs = () => {
    try { const l = JSON.parse(localStorage.getItem(FAV_KEY) || '[]'); return Array.isArray(l) ? l.filter(q => typeof q === 'string') : []; }
    catch { return []; }
  };
  const bookFavKey = () => 'varak.askFavBook.' + ((host().getCur() || {}).id || '');
  const bookFavs = () => {
    try { const l = JSON.parse(localStorage.getItem(bookFavKey()) || '[]'); return Array.isArray(l) ? l.filter(f => f && typeof f.q === 'string') : []; }
    catch { return []; }
  };
  const favScope = story => (story ? curStoryKey : '');
  const isSaved = (q, story) => (C.isGeneric(q) ? favs().includes(C.favKey(q)) : bookFavs().some(f => f.q === q && (f.s || '') === favScope(story)));
  function toggleFav(q) {
    const story = isStory(host().getCur()), on = isSaved(q, story);
    try {
      if (C.isGeneric(q)) {
        const key = C.favKey(q);
        localStorage.setItem(FAV_KEY, JSON.stringify(on ? favs().filter(x => x !== key) : [...favs(), key]));
      } else { // üretilen soru ad içerir: yalnız bu kitapta ve bu yerden itibaren görünür
        const s = favScope(story), rest = bookFavs().filter(f => f.q !== q || (f.s || '') !== s);
        localStorage.setItem(bookFavKey(), JSON.stringify(on ? rest : [...rest, { q, n: readLen, s }]));
      }
    } catch {}
    renderGroup();
  }

  /* ---------- Kitaba özel gruplar ve sorular (yapay zekâ; olmazsa genel takım) ---------- */
  const aiStore = id => { try { return C.sanitizeAiStore(JSON.parse(localStorage.getItem('varak.askGrp.' + id) || 'null')); } catch { return C.sanitizeAiStore(null); } };
  const saveAi = (id, part, key, value) => {
    const all = aiStore(id);
    delete all[part][key]; // yenilenen kayıt sona geçsin: sınır dolunca eskiler düşer
    all[part][key] = value;
    try { localStorage.setItem('varak.askGrp.' + id, JSON.stringify(all)); } catch {}
  };
  const aiScope = story => (story ? 'story|' + curStoryKey : 'novel');
  const chapterKeyOf = ctx => (ctx.from ? ctx.from.sec + ':' + ctx.from.offset : 'sec:' + ctx.idx);
  const groupsFlight = (id, scope) => id + '|g|' + scope;
  const questionsKey = (scope, ctx, title) => scope + '|' + chapterKeyOf(ctx) + '|' + title.toLocaleLowerCase('tr');

  // {state: 'ready' | 'loading' | 'generic', list, note}
  function aiGroupState(story) {
    const cur = host().getCur();
    if (!cur || !host().cfg().key) return { state: 'generic' };
    const scope = aiScope(story), entry = aiStore(cur.id).g[scope], flight = groupsFlight(cur.id, scope);
    if (entry && entry.list && C.aiVisible(entry, readLen)) return { state: 'ready', list: entry.list };
    if (!aiChecked || aiFlight.has(flight)) return { state: 'loading' };
    return { state: 'generic', note: aiFailed.has(flight) || !!(entry && !entry.list) };
  }

  function aiQuestionGroup(g, story) {
    const cur = host().getCur(), base = C.questionGroups(story).find(x => x.id === g.base);
    const out = { id: 'ai:' + g.title, iconKey: R.groupIcon(g), title: g.title, desc: g.desc, base: g.base, ai: true, questions: base.questions, loading: false, generic: true };
    if (!curCtx) return out;
    const key = questionsKey(aiScope(story), curCtx, g.title);
    const entry = aiStore(cur.id).q[key];
    if (entry && entry.q && C.aiVisible(entry, readLen)) return { ...out, questions: entry.q, generic: false };
    if (aiFlight.has(cur.id + '|q|' + key)) return { ...out, questions: [], loading: true, generic: false };
    return out;
  }

  const groupList = story => {
    const fixed = C.questionGroups(story), ai = aiGroupState(story);
    const middle = ai.state === 'ready' ? ai.list.map(g => aiQuestionGroup(g, story)) : ai.state === 'loading' ? [] : fixed.slice(1).map(g => ({ ...g, generic: !!ai.note }));
    const generic = favs().map(k => C.favText(k, story)).filter(Boolean);
    const own = C.visibleBookFavs(bookFavs(), { storyKey: favScope(story), readLen });
    return [fixed[0], ...middle, { id: 'fav', iconKey: R.BASE_ICONS.fav, title: 'Kayıtlı sorularım', questions: [...generic, ...own] }];
  };
  // sorunun ait olduğu grup: önce en son açılan
  function groupFor(q, story) {
    const all = groupList(story).filter(g => g.id !== 'fav' && g.questions.includes(q));
    return all.find(g => g.id === groupId) || all[0] || null;
  }

  function renderAi() {
    if (screen === 'home') renderHome();
    else if (screen === 'group') {
      if (groupList(isStory(host().getCur())).some(g => g.id === groupId)) render();
      else goHome(); // gruplar yenilendi, açık grup artık yok
    }
  }

  // Aynı iş sürerken ikinci istek gitmez; büyük istekler sırayla (oneBig) gider.
  function aiRun(flight, id, ctx, call, done) {
    if (aiFlight.has(flight)) return aiFlight.get(flight);
    const cfg = host().cfg();
    const here = () => !!(host().getCur() && host().getCur().id === id);
    const scope = ctx.story ? { story: true, storyKey: ctx.storyKey } : { story: false, storyKey: '' };
    const sums = C.selectSummariesForPosition(C.getScopedSummaries(summaryStore(id), scope), ctx.text.length);
    aiFailed.delete(flight);
    const job = oneBig(() => {
      if (!here()) throw new Error('Kitap kapandı.');
      return call({ fetch: window.fetch.bind(window), provider: cfg.provider, key: cfg.key, base: cfg.base, model: cfg.model, bookText: ctx.text, summaries: sums, story: !!ctx.story, signal: AbortSignal.timeout(45000), onUsage: u => recordUsage(id, u, cfg.provider), onBackendInfo: saveBackendInfo });
    }).then(done).catch(() => { aiFailed.add(flight); }).then(() => {
      aiFlight.delete(flight);
      if (here()) { aiChecked = true; renderAi(); }
    });
    aiFlight.set(flight, job);
    return job;
  }

  // Kitap başına 1 istek; yaklaşık 10 bölümde bir yenilenir. ctx: okunan yerle sınırlı bağlam.
  function loadGroups(ctx) {
    const cur = host().getCur();
    if (!cur || !host().cfg().key) return;
    const id = cur.id, scope = aiScope(!!ctx.story), text = ctx.text;
    const entry = aiStore(id).g[scope], chapters = chaptersFromCtx(ctx).length;
    const usable = entry && C.aiVisible(entry, text.length);
    if (text.length < C.AI_MIN_CHARS || (usable && !C.aiGroupsStale(entry, chapters, text.length))) { aiChecked = true; renderAi(); return; }
    const job = aiRun(groupsFlight(id, scope), id, ctx, C.aiGroups, ({ list, cls }) => {
      // geçersiz yanıtta eldeki gruplar korunur; aynı bölümde yeniden denenmez
      const kind = cls || (usable && entry.cls);
      saveAi(id, 'g', scope, list || !(usable && entry.list) ? { list, n: text.length, ch: chapters, typed: true, ...(kind ? { cls: kind } : {}) } : { ...entry, ch: chapters, typed: true });
    });
    aiChecked = true;
    renderAi();
    return job;
  }

  // Gruba ilk girişte: kitap + bölüm + grup başına 1 istek
  function loadGroupQuestions() {
    const cur = host().getCur();
    if (!cur || !host().cfg().key || !curCtx || curCtx.text.length < C.AI_MIN_CHARS) return;
    const story = isStory(cur), g = groupList(story).find(x => x.id === groupId);
    if (!g || !g.ai) return;
    const id = cur.id, ctx = curCtx, key = questionsKey(aiScope(story), ctx, g.title);
    if (aiStore(id).q[key]) return; // saklı (ya da daha ileride üretilmiş): yeni istek yok
    aiRun(id + '|q|' + key, id, ctx, opts => C.aiGroupQuestions({ ...opts, group: { title: g.title, desc: g.desc }, chapter: ctx.chapter }),
      q => saveAi(id, 'q', key, { q, n: ctx.text.length }));
    renderAi();
  }

  function openGroup(id) {
    groupId = id;
    showScreen('group');
    loadGroupQuestions();
  }

  function button(cls, text, onclick) {
    const b = el('button', cls, text);
    b.type = 'button';
    b.onclick = onclick;
    return b;
  }

  const skeleton = (cls, lines) => {
    const box = el('div', cls);
    box.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < lines; i++) box.append(el('span', 'askSkelLine'));
    return box;
  };

  // Simge yalnız paketteki çizimden gelir; yapay zekâ metni innerHTML'e girmez.
  const groupIc = g => {
    const s = el('span', 'askGroupIc');
    s.innerHTML = R.iconSvg(g.iconKey);
    return s;
  };

  /* ---------- KİTAP kategorileri: açılışta kendiliğinden güncellenir ---------- */
  const catalogId = (bookId, story) => bookId + '|' + aiScope(story);
  const classOf = (bookId, story) => (aiStore(bookId).g[aiScope(story)] || {}).cls;

  async function ensureCatalog(key) {
    if (!catalogs.has(key)) {
      let raw = null;
      try { raw = await host().loadCatalog(key); } catch {}
      if (!catalogs.has(key)) catalogs.set(key, K.sanitizeCatalog(raw));
    }
    return catalogs.get(key);
  }

  const loadCatalogFor = ctx => (K && typeof host().loadCatalog === 'function' ? ensureCatalog(catalogId(host().getCur().id, !!ctx.story)) : null);

  /* Öykü Dizini cihazda hazırlanır: okuma izi olan ya da Sor'da açılmış öyküler */
  const storyList = id => { try { const o = JSON.parse(localStorage.getItem('varak.askStories.' + id)); return o && typeof o === 'object' ? o : {}; } catch { return {}; } };
  function noteStory(id, ctx) {
    if (!ctx.story || !ctx.chapter || ctx.text.length < C.AI_MIN_CHARS) return;
    try { localStorage.setItem('varak.askStories.' + id, JSON.stringify({ ...storyList(id), [ctx.storyKey]: ctx.chapter })); } catch {}
  }
  function storyIndex(id) {
    const all = {};
    for (const key of Object.keys(storyReadStore(id))) {
      const [sec, offset] = key.split(':').map(Number);
      const mark = (((curCtx && curCtx.secs[sec]) || {}).marks || []).find(m => m.offset === offset);
      if (mark) all[key] = mark.label;
    }
    return Object.values({ ...all, ...storyList(id) }).map(name => ({ name, aliases: [], summary: '', status: '', tags: [] }));
  }

  // Ekranda gösterilecek kategoriler ve kayıtları: yalnız okunan yere kadar
  function bookData() {
    const cur = host().getCur();
    if (!K || !cur) return { view: {}, categories: [] };
    const story = isStory(cur), cat = catalogs.get(catalogId(cur.id, story));
    const view = cat ? K.visibleCatalog(cat, readLen) : {};
    const categories = cat ? K.displayCategories(classOf(cur.id, story), cat, story) : [];
    if (story) {
      view.oyku_dizini = storyIndex(cur.id);
      categories.unshift({ ...K.category('oyku_dizini'), source: 'genre' });
    }
    return { view, categories };
  }

  function categoryTile(c) {
    const tile = button('askGroupCard', null, () => { catKey = c.key; showScreen('category'); });
    tile.append(groupIc(c), el('span', 'askBigLbl', c.title), el('small', 'askBigSub', c.count + ' kayıt'));
    return tile;
  }

  function renderCatalog() {
    const main = $('#askCatTiles');
    if (!main) return;
    const { view, categories } = bookData();
    const rows = K ? K.layoutCatalog(view, categories) : { main: [], more: [] };
    main.innerHTML = '';
    for (const c of rows.main) main.append(categoryTile(c));
    const toggle = $('#askCatMore'), rest = $('#askCatMoreTiles');
    toggle.hidden = !rows.more.length;
    toggle.textContent = `Tüm kategoriler (${rows.more.length})`;
    toggle.setAttribute('aria-expanded', catMore ? 'true' : 'false');
    toggle.onclick = () => { catMore = !catMore; renderCatalog(); };
    rest.hidden = !catMore || !rows.more.length;
    rest.innerHTML = '';
    for (const c of rows.more) rest.append(categoryTile(c));
    $('#askCatNote').textContent = bookNote;
    $('#askCatNote').hidden = !bookNote;

    const page = $('#askCategory'), list = $('#askCatList');
    page.hidden = screen !== 'category';
    list.innerHTML = '';
    if (page.hidden) return;
    for (const item of view[catKey] || []) {
      const card = el('div', 'askCastItem');
      const head = el('div', 'askCastHead');
      head.append(el('b', '', item.name));
      if (item.status) head.append(el('span', 'askCastBadge', item.status));
      card.append(head);
      if (item.aliases.length) card.append(el('div', 'askCastAliases', 'Diğer adları: ' + item.aliases.join(', ')));
      if (item.summary) card.append(el('p', 'askCastGreet', item.summary));
      if (item.tags.length) card.append(el('div', 'askCastAliases', item.tags.join(' · ')));
      list.append(card);
    }
    if (!(view[catKey] || []).length) list.append(el('p', 'askHint', 'Bu bölümde henüz kayıt yok.'));
  }

  // Yalnız taranmamış kısım gider; uzun metin parça parça. Her parça tek başına sıraya girer: okurun sorusu araya girebilir.
  async function scanCatalog(ctx, id, story, alive) {
    const h = host();
    if (!K || typeof h.loadCatalog !== 'function') return;
    const key = catalogId(id, story), gen = catGen, cfg = h.cfg();
    let cat = await ensureCatalog(key);
    renderCatalog();
    const chapters = chaptersFromCtx(ctx).length;
    const plan = !aiFailed.has(key) && K.planScan(cat, { len: ctx.text.length, chapters });
    if (!plan) return;
    const save = next => {
      cat = next;
      catalogs.set(key, next);
      return Promise.resolve(h.saveCatalog({ ...next, id: key, bookId: id })).catch(() => {});
    };
    cat = { ...cat, end: plan.end, ch: cat.n < cat.end ? cat.ch : chapters };
    const total = K.chunkCount(plan.from, plan.end, cfg.provider);
    for (let from = plan.from, i = 1; from < plan.end && alive(); i++) {
      const to = K.chunkEnd(ctx.text, from, plan.end, cfg.provider);
      bookNote = 'Kitap bölümleri güncelleniyor…' + (total > 1 ? ` (${i}/${total})` : '');
      renderCatalog();
      const categories = K.catalogCategories(classOf(id, story), story);
      let found;
      try {
        found = await oneBig(async () => (alive() ? K.scan({
          fetch: window.fetch.bind(window), provider: cfg.provider, key: cfg.key, base: cfg.base, model: cfg.model,
          bookText: ctx.text.slice(from, to), from, story, categories, known: K.knownNames(cat, categories, from),
          signal: AbortSignal.timeout(120000), onUsage: u => recordUsage(id, u, cfg.provider), onBackendInfo: saveBackendInfo,
        }) : undefined));
      } catch { aiFailed.add(key); return; } // ağ/kota: ilerleme saklı, sonraki açılışta sürer
      if (found === undefined || gen !== catGen) return;
      if (found === null) { aiFailed.add(key); return save(K.markFailed(cat, { from, chapters })); }
      await save({ ...K.mergeCatalog(cat, found, to), n: to, fail: null });
      from = to;
    }
  }

  // Ekran açılınca: önce Kişiler, sonra kategoriler. ctx okunan yerle sınırlı.
  async function updateBook(ctx) {
    const cur = host().getCur();
    if (!cur || !host().cfg().key) return;
    const id = cur.id, story = !!ctx.story, job = catalogId(id, story), gen = catGen;
    const alive = () => gen === catGen && !!(host().getCur() && host().getCur().id === id) && !$('#mAsk').hidden && catalogId(id, story) === job;
    noteStory(id, ctx);
    if (ctx.text.length < C.AI_MIN_CHARS || bookJobs.has(job)) return;
    bookJobs.add(job);
    try {
      if (alive() && castDue(ctx)) await makeCast(ctx);
      if (alive()) await scanCatalog(ctx, id, story, alive);
    } finally {
      bookJobs.delete(job);
      bookNote = '';
      if (host().getCur() && host().getCur().id === id) renderCatalog();
    }
  }

  function renderHome() {
    const story = isStory(host().getCur());
    if ($('#askPrimaryTxt')) $('#askPrimaryTxt').textContent = story ? '✦ Bu öyküde ne oldu?' : '✦ Bu bölümde ne oldu?';
    const grid = $('#askGroups');
    if (!grid) return;
    grid.innerHTML = '';
    const ai = aiGroupState(story);
    for (const g of groupList(story)) {
      if (g.id === 'fav' && ai.state === 'loading') for (let i = 0; i < 4; i++) grid.append(skeleton('askGroupCard askSkel', 3));
      const card = button('askGroupCard', null, () => openGroup(g.id));
      card.append(groupIc(g), el('span', 'askBigLbl', g.title), el('small', 'askBigSub', g.ai ? g.desc : `${g.questions.length + (g.special ? 1 : 0)} soru`));
      grid.append(card);
    }
    const note = $('#askGroupsNote');
    if (note) {
      note.textContent = ai.state === 'loading' ? 'Bu kitaba özel gruplar hazırlanıyor…' : ai.note ? 'Genel sorular gösteriliyor' : '';
      note.hidden = !note.textContent;
    }
  }

  function questionRow(q, story) {
    const on = isSaved(q, story);
    const star = button('askStar' + (on ? ' on' : ''), on ? '★' : '☆', () => toggleFav(q));
    star.setAttribute('aria-pressed', on ? 'true' : 'false');
    star.setAttribute('aria-label', (on ? 'Kayıtlı sorulardan çıkar: ' : 'Kayıtlı sorulara ekle: ') + q);
    const row = el('div', 'askQRow');
    row.append(button('askQBtn', q, () => send(q)), star);
    return row;
  }

  function renderGroup() {
    const page = $('#askGroup');
    if (!page) return;
    const cur = host().getCur(), story = isStory(cur), cfg = host().cfg();
    const g = screen === 'group' && cur ? groupList(story).find(x => x.id === groupId) : null;
    page.hidden = !g;
    const list = $('#askGroupList'), extra = $('#askGroupSugs'), offerBtn = $('#askOffer');
    list.innerHTML = ''; extra.innerHTML = '';
    offerBtn.hidden = true;
    if (!g) return;
    if (g.loading) {
      list.append(el('p', 'askHint', 'Bu kitaba özel sorular hazırlanıyor…'));
      for (let i = 0; i < 5; i++) list.append(skeleton('askSkel askSkelRow', 1));
      return;
    }
    if (g.generic && cfg.key) list.append(el('p', 'askHint', 'Genel sorular gösteriliyor'));
    for (const q of g.questions) list.append(questionRow(q, story));
    if (!g.questions.length) list.append(el('p', 'askHint', 'Henüz kayıtlı soru yok. Bir grupta sorunun yanındaki ☆ işaretine dokun.'));
    else if (g.id !== 'fav') list.append(el('p', 'askHint', '☆ dokun: soru “Kayıtlı sorularım”a eklenir.'));
    if (!g.special || !cfg.key) return;
    for (const q of sugs) extra.append(questionRow(q, story));
    if (sugNote) extra.append(el('p', 'askHint', sugNote));
    const busySug = [...suggesting].some(k => k.startsWith(cur.id + '/'));
    offerBtn.hidden = !!sugs.length;
    offerBtn.disabled = busySug;
    offerBtn.textContent = busySug ? '✦ Sorular hazırlanıyor…' : (story ? '✦ Bu öyküye özel sorular' : '✦ Bu bölüme özel sorular');
    offerBtn.onclick = () => {
      if (busySug) return;
      if (offer) { offer(); return; }
      if (curCtx) { loadSugs(curCtx, cur.id, true); return; }
      sugNote = aiChecked
        ? 'Bölüm metni okunamadı; sayfayı değiştirip tekrar dene.'
        : 'Bölüm metni henüz hazırlanıyor; birkaç saniye sonra tekrar dene.';
      renderGroup();
    };
  }

  function render() {
    const cur = host().getCur(), story = isStory(cur);
    if (story) who = '';
    else if (who && readLen && !person() && !hasArchivedCharThread()) {
      who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false;
    }
    const main = $('#askMain'), hist = $('#askHist');
    const box = $('#askThread'), cfg = host().cfg(), key = cfg.key;
    const rec = activeRecord();
    const otherStory = isViewingOtherStory();
    const p = story ? null : person();
    const visible = shown();
    const pendingStory = storyLoading && storyPending();
    const home = screen === 'home', chat = screen === 'chat', panelOpen = screen === 'history';
    const homeHint = home && (!key || pendingStory); // bağlantı yok / öykü hazırlanıyor
    const group = screen === 'group' ? groupList(story).find(g => g.id === groupId) : null;
    const category = screen === 'category' && K ? K.category(catKey) : null;
    const title = panelOpen ? 'Sohbet geçmişi'
      : group ? group.title
      : screen === 'category' && category ? category.title
      : screen === 'cast' ? 'Kişiler'
      : screen === 'events' ? 'Olaylar'
      : !chat ? "Varak'a Sor"
      : otherStory && rec ? rec.displayName
      : p ? p.name
      : who ? (activeDisplayName || (rec && rec.displayName) || who) : "Varak'a Sor";
    const heading = $('#askName');
    if (heading) {
      heading.textContent = '';
      const marked = group || category;
      if (marked && !panelOpen) heading.append(groupIc(marked), el('span', '', title));
      else heading.textContent = title;
    }

    if ($('#mAsk')) $('#mAsk').classList.toggle('askDeep', !home);

    // her ekranda görünür çıkış: ana ekranda kitaba, alt ekranlarda Sor ana ekranına
    if ($('#askBackBook')) $('#askBackBook').hidden = !home;
    if ($('#askBackVarak')) $('#askBackVarak').hidden = home;
    const pn = $('#askPersonNote');
    if (pn) pn.textContent = chat && who ? (p ? p.name : (activeDisplayName || who)) + ' rolünde' : '';
    if ($('#askTabs')) $('#askTabs').hidden = !home;
    if ($('#askHome')) $('#askHome').hidden = !(home && cur && !homeHint);

    if (main) main.hidden = panelOpen;
    if (hist) hist.hidden = !panelOpen;
    if (box) box.hidden = !(chat || homeHint);
    if (box) box.innerHTML = ''; // gizli kutuda eski sohbet kalmasın
    if (box && !box.hidden) {
      if (otherStory && rec) {
        const ro = el('div', 'askReadOnly');
        ro.append(el('span', '', 'Başka bir öykünün geçmiş sohbeti'));
        const back = el('button', 'askModeBtn', 'Aktif öyküye dön');
        back.type = 'button';
        back.onclick = () => { activeKey = ''; activeDisplayName = ''; render(); };
        ro.append(back);
        box.append(ro);
      }
      if (chat && p && p.greet) box.append(el('div', 'askA', p.greet));
      if (!key && (home || !visible.length)) {
        box.append(el('p', 'askHint', cfg.provider === 'deepseek'
          ? 'Sorabilmek için sunucu bağlantısını kurman veya ayarlardan kendi DeepSeek API anahtarını girmen gerekiyor.'
          : 'Sorabilmek için sunucu bağlantısını kurman veya ayarlardan kendi Gemini API anahtarını girmen gerekiyor.'));
        const b = el('button', 'primary', 'Bağlan / Ayarlar');
        b.type = 'button';
        b.onclick = () => host().openSettings();
        box.append(b);
      } else if (pendingStory) {
        box.append(el('p', 'askHint', 'Öykü hazırlanıyor…'));
      } else if (!visible.length && !who && !otherStory) {
        box.append(el('p', 'askHint', 'Henüz soru sormadın. Aşağıdan yazabilir ya da ana ekrandan bir soru grubu seçebilirsin.'));
      }
      const turns = chat ? visible : [];
      const lastIdx = turns.length - 1;
      turns.forEach((t, idx) => {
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
          const last = idx === lastIdx && !who && !otherStory;
          const g = last ? groupFor(t.q, story) : null;
          if (g) foot.append(button('askSaveBtn askToGroup', 'Gruba dön', () => openGroup(g.id)));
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
          const next = g && !busy && key ? C.nextIn(g.questions, t.q, visible.map(x => x.q)) : '';
          if (next) {
            box.append(el('div', 'askSectionTitle', 'Sıradaki soru (aynı gruptan)'), button('askNext', next + ' ›', () => send(next)));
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
    if (group && $('#askSub')) $('#askSub').textContent = 'Okuduğun yere kadar, ilerisini söylemez';
    else updateSubLine();
    renderWarn();
    renderClipNote();
    renderOffline();
    renderHome();
    renderCatalog();
    renderGroup();
    renderSugs();
    renderHist();
    renderCast();
    renderRecapCard();
    if (chat) showLastQuestion(box); // en son: öbür parçalar yerini aldıktan sonra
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
    const last = visible[visible.length - 1];
    // gruptan gelen cevapta altta "Sıradaki soru" vardır; ayrıca çip dizilmez
    const showChat = !who && visible.length > 0 && !(last && groupFor(last.q, story));
    box.hidden = !cur || !key || screen !== 'chat' || isViewingOtherStory() || pending || !(showChar || showChat);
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
    if (screen !== 'chat') {
      if (busy) { if (busyChat) ({ who, activeKey, activeDisplayName, activeNick } = busyChat); screen = 'chat'; render(); return; } // süren cevabı göster
    }
    const cfg = host().cfg(), cur = host().getCur();
    if (!q || !cur || busy || !cfg.key || (storyLoading && storyPending() && !ctxPromise) || isViewingOtherStory()) return;
    const storyMode = isStory(cur);
    if (storyMode) who = '';
    else if (who && readLen && !person() && !hasArchivedCharThread()) {
      who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false;
    }
    screen = 'chat';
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
    busyChat = { who, activeKey, activeDisplayName, activeNick };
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
      clipState = C.clipInfo(ctx.text, cfg.provider, sums, !!ctx.story);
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
          onBackendInfo: saveBackendInfo,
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
    syncNativeSafeArea();
    const cur = host().getCur();
    if (!cur || !host().getFv()) return host().toast('Önce bir kitap aç');
    const myOpen = ++openSeq;
    const storyMode = isStory(cur);
    sugs = []; sugNote = ''; offer = null; castNote = ''; readLen = 0; declined = false; warn = null;
    who = ''; activeKey = ''; activeDisplayName = ''; activeNick = false; // açılış her zaman Varak sohbeti
    curStoryKey = ''; curStoryLabel = ''; curChapter = ''; curChapters = []; curCtx = null;
    recapFullOpen = false; recapNote = ''; chapterNotes.clear(); chunkPlan = null; clipError = '';
    chapterEnd = false; screen = question ? 'chat' : 'home'; histQuery = ''; castQuery = '';
    aiChecked = false; aiFailed.clear();
    chaptersOpen = false; openChapterKey = '';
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
          await loadCatalogFor(gNoKey.ctx);
          render();
        }
      }
      return;
    }
    const [full] = await Promise.all([collect().catch(() => null), loadP]);
    if (myOpen !== openSeq || !host().getCur() || host().getCur().id !== cur.id) return;
    if (!full) { storyLoading = false; aiChecked = true; render(); return; }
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
    if (!full) { storyLoading = false; aiChecked = true; render(); return; }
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
    clipState = C.clipInfo(c.text, cfg.provider, sums, !!c.story);
    chunkPlan = C.planNextSummaryChunk({ text: c.text, summaries: sums, provider: cfg.provider });
    await checkChapterEnd(seq);
    await loadCatalogFor(c);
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
    await loadGroups(c); // c okunan yerle sınırlı; türü belli olunca kategoriler
    updateBook(c).catch(() => {});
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
        if (k && (k.startsWith('varak.askQs.') || k.startsWith('varak.askWho.') || k.startsWith('varak.askSum.') || k.startsWith('varak.askUsage.') || k.startsWith('varak.askGrp.') || k.startsWith('varak.askStories.'))) del.push(k);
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
    screen = 'home'; busyChat = null; histQuery = ''; castQuery = '';
    chaptersOpen = false; openChapterKey = ''; recapFullOpen = false;
    chapterNotes.clear();
    recapNote = ''; chunkPlan = null; clipError = ''; curChapters = []; curCtx = null; chapterEnd = false;
    if ($('#askSearch')) $('#askSearch').value = '';
    if ($('#askCastSearch')) $('#askCastSearch').value = '';
    const h = host();
    if (h && typeof h.clearAskThreads === 'function') Promise.resolve(h.clearAskThreads()).catch(() => {});
    clearAskCaches();
    catGen++; catalogs.clear(); aiFailed.clear(); bookNote = '';
    if (h && typeof h.clearCatalogs === 'function') Promise.resolve(h.clearCatalogs()).catch(() => {});
    render();
    host().toast('Sohbetler ve önbellekler temizlendi');
  };
  // klavye kapanınca kutu büyür: son soru yine üstte kalsın
  let boxH = 0;
  const scrollTarget = $('#askMain') || $('#askThread');
  if (window.ResizeObserver && scrollTarget) new ResizeObserver(([e]) => {
    const box = $('#askThread'), h = e.contentRect.height, pad = box && box.querySelector('.askPad');
    if (screen === 'chat' && box && !box.hidden && h > boxH + 40) { if (pad) pad.remove(); showLastQuestion(box); }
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
    ensureLoaded(cur.id);
    showScreen('history');
    focusSearch('#askSearch');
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
    showScreen('cast');
    focusSearch('#askCastSearch');
  };
  if ($('#askCastSearch')) $('#askCastSearch').oninput = e => {
    castQuery = (e && e.target ? e.target.value : $('#askCastSearch').value) || '';
    renderCast();
  };
  for (const [id, name] of [['#askCastIc', 'users'], ['#askEventsIc', 'milestone']]) if ($(id)) $(id).innerHTML = R.iconSvg(name);
  if ($('#askEventsBtn')) $('#askEventsBtn').onclick = () => { if (host().getCur()) showScreen('events'); };
  if ($('#askChaptersBtn')) $('#askChaptersBtn').onclick = () => {
    chaptersOpen = !chaptersOpen;
    if (!chaptersOpen) openChapterKey = '';
    renderRecapCard(); // yerel: sıfır sağlayıcı isteği
  };
  if ($('#askBackVarak')) $('#askBackVarak').onclick = goHome;
  if ($('#askBackBook')) $('#askBackBook').onclick = closeAskSheet;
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
  if ($('#askChatTab')) $('#askChatTab').onclick = () => {
    if (busy && busyChat) ({ who, activeKey, activeDisplayName, activeNick } = busyChat);
    showScreen('chat');
  };
  if ($('#askPrimary')) $('#askPrimary').onclick = () => send(isStory(host().getCur()) ? STORY_RECAP : RECAP);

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
    screen = 'home'; busyChat = null; histQuery = ''; castQuery = '';
    chaptersOpen = false; openChapterKey = ''; recapFullOpen = false;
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

  // Yedek geri yüklendi: bellekteki sohbetler eskidi, yeniden okunur (yoksa sonraki kayıt üstüne yazar)
  function onRestore() {
    if (busy) busy.abort();
    threads.clear();
    loadedBooks.clear();
    loadPromises.clear();
    const cur = host().getCur();
    if (cur) ensureLoaded(cur.id);
  }

  // Android geri tuşu: alt ekrandaysa Sor ana ekranına; ana ekrandaysa false (pencere kapanır)
  function back() {
    if (screen === 'home') return false;
    goHome();
    return true;
  }
  // Notlar/Ayarlar'dan dönüş: ana ekran, güncel ayar ve okuma yeriyle
  function showHome() {
    goHome();
    refresh();
  }

  window.VarakAsk = { open, back, showHome, onRestore, onBookOpen, onBookDeleted, onRelocate, onBookClose, getUsageSummary, resetUsage, getMode, setMode, syncSafeArea: syncNativeSafeArea };
})();
