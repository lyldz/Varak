/* Okuma hızı ölçümü ve tahmini bitiş: sayfa geçişleri arasındaki süre ve geçilen gerçek kelime sayısından hız (kelime/dk).
   Klasik script; app.js'in genel değişkenlerini (cur, fv, stat, statDirty, loadToday, queueMeta) kullanır.
   Mantık pace-core.js'te (VarakPace), metin/konum köprüsü foliate-bridge.js'te. Yalnızca EK alanlar yazar:
   günlük kayıtta rw, rs, bookRW, bookRS; kitap kaydında rw, rs, words. */
(function () {
  'use strict';
  const PC = window.VarakPace;
  const st = { id: null, counts: null, prefix: null, counting: null, prev: null, pos: null, hw: 0, gen: 0, tok: 0, sec: null };
  const listeners = new Set();

  function emitUpdate() {
    for (const fn of listeners) { try { fn(); } catch {} }
    try { window.dispatchEvent(new Event('varak-pace-update')); } catch {}
  }
  function onUpdate(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  /* ---------- Kitabın kelime sayısı (bir kez sayılır, önbelleğe alınır) ---------- */
  function setCounts(c) {
    st.counts = c;
    st.prefix = new Array(c.length + 1).fill(0);
    for (let i = 0; i < c.length; i++) st.prefix[i + 1] = st.prefix[i] + c[i];
    const total = st.prefix[c.length];
    if (cur && cur.id === st.id && total > 0 && cur.words !== total) { cur.words = total; queueMeta(); }
    seed();
  }
  // Açılışta bulunulan konumu ilk referans yap: ilk sayfada geçen süre de ölçülsün.
  async function seed() {
    if (!cur || !fv) return;
    const id = cur.id, gen = st.gen;
    try {
      const loc = fv.currentLocation();
      if (!loc || !loc.start || !loc.start.cfi) { emitUpdate(); return; }
      const pos = await posAt(loc.start.cfi);
      if (pos != null && st.gen === gen && cur && cur.id === id) {
        st.pos = pos;
        if (!st.prev) st.prev = { w: pos.w, t: Date.now() };
        st.hw = Math.max(st.hw, pos.w);
        emitUpdate();
      }
    } catch {}
  }
  async function ensureCounts() {
    if (!cur || !fv || st.counts || st.counting === cur.id) return;
    const book = cur, id = book.id, gen = st.gen, total = fv.sectionCount();
    try {
      const c = JSON.parse(localStorage.getItem('varak.pw.' + id) || 'null');
      if (Array.isArray(c) && c.length === total && c.every(n => Number.isInteger(n) && n >= 0)) { setCounts(c); return; }
    } catch {}
    st.counting = id;
    try {
      const c = await fv.paceCount(null, () => cur !== book || st.gen !== gen);
      if (c && cur === book && st.gen === gen) {
        setCounts(c);
        if (!c.failed) { try { localStorage.setItem('varak.pw.' + id, JSON.stringify(c)); } catch {} } // eksik sayımı önbelleğe alma
      }
    } catch {} finally { if (st.gen === gen) st.counting = null; }
  }

  /* ---------- Konum → kitap başından kelime sırası ---------- */
  async function section(idx) {
    if (st.sec && st.sec.index === idx) return st.sec;
    const gen = st.gen;
    const s = await fv.paceText(idx);
    const sec = { index: idx, text: s.text, offsetOfCfi: s.offsetOfCfi, wordsBefore: s.wordsBefore };
    if (gen === st.gen) st.sec = sec; // bu arada kitap değiştiyse eski kitabın bölümü önbelleğe girmesin
    return sec;
  }
  async function posAt(cfi) {
    if (!st.counts) return null;
    const idx = fv.cfiSectionIndex(cfi);
    if (idx < 0 || idx >= st.counts.length) return null;
    const prefix = st.prefix;
    const sc = await section(idx);
    const off = sc.offsetOfCfi(cfi);
    return { w: prefix[idx] + sc.wordsBefore(off), idx };
  }

  /* ---------- Ölçüm ---------- */
  async function record(dW, dt) {
    const book = cur, id = book.id;
    await loadToday();
    if (cur !== book) return;
    PC.add(stat, dW, dt);
    if (!stat.bookRW) stat.bookRW = {};
    if (!stat.bookRS) stat.bookRS = {};
    stat.bookRW[id] = (stat.bookRW[id] || 0) + dW;
    stat.bookRS[id] = (stat.bookRS[id] || 0) + dt;
    statDirty = true;
    PC.add(cur, dW, dt);
    queueMeta();
  }
  async function onRelocate(loc) {
    if (!cur || !fv || !loc || !loc.start || !loc.start.cfi) return null;
    const id = cur.id, now = Date.now(), my = ++st.tok;
    let pos = null;
    try { pos = await posAt(loc.start.cfi); } catch {}
    if (my !== st.tok || !cur || cur.id !== id || pos == null) return null;
    st.pos = pos;
    const prev = st.prev;
    if (prev && pos.w === prev.w) { emitUpdate(); return pos; } // aynı konum (yeniden yerleşim): okuma süresini bozmasın
    st.prev = { w: pos.w, t: now };
    const base = prev ? Math.max(prev.w, st.hw) : 0; // yalnızca daha önce ulaşılmamış kelimeler sayılır (geri bakıp dönme hızı şişirmesin)
    st.hw = Math.max(st.hw, pos.w);
    if (prev && document.visibilityState === 'visible') {
      const dW = pos.w - base, dt = (now - prev.t) / 1000;
      if (PC.accept(dW, dt)) await record(dW, dt);
    }
    emitUpdate();
    return pos;
  }

  /* ---------- Gösterim yardımcıları ---------- */
  const bookWpm = b => PC.wpmOf(b);
  const effectiveWpm = b => PC.effectiveWpm(b);
  const wordsOf = b => (b && b.words > 0 ? b.words : null);
  // Açık kitapta son konumdan tam, diğerlerinde yüzdeden.
  function remainingWords(b) {
    const total = (cur && b && b.id === cur.id && st.prefix) ? st.prefix[st.prefix.length - 1] : wordsOf(b);
    if (!total) return null;
    if (cur && b.id === cur.id && st.pos && st.counts) return Math.max(0, total - st.pos.w);
    return Math.max(0, Math.round(total * (1 - (b.pct || 0))));
  }
  // Açık kitapta mevcut spine bölüm sonuna kalan kelime ve dakika.
  function chapterRemaining(b) {
    if (!cur || !b || b.id !== cur.id || !st.prefix || !st.pos) return null;
    const r = PC.chapterRemainingWords(st.prefix, st.pos.idx, st.pos.w);
    if (!r) return null;
    const { wpm, approx } = effectiveWpm(b);
    return {
      words: r.chapterWords,
      minutes: r.chapterWords / wpm,
      bookWords: r.bookWords,
      bookMinutes: r.bookWords / wpm,
      isLastChapter: r.isLastChapter,
      wpm,
      approx,
    };
  }
  // Kitapta kalan kelime ve dakika (ölçülen hız veya 200 kelime/dk varsayımı).
  function bookRemaining(b) {
    const rem = remainingWords(b);
    if (rem == null) return null;
    const { wpm, approx } = effectiveWpm(b);
    return { words: rem, minutes: rem / wpm, wpm, approx };
  }
  // Verilen ilerleme oranından (0..1) kitap sonuna tahmini kalan dakika (kaydırıcı önizlemesi için).
  function remainingMinAtFraction(b, frac) {
    const total = (cur && b && b.id === cur.id && st.prefix) ? st.prefix[st.prefix.length - 1] : wordsOf(b);
    if (!(total > 0)) return null;
    const f = Math.max(0, Math.min(1, Number(frac) || 0));
    const rem = Math.max(0, Math.round(total * (1 - f)));
    const { wpm } = effectiveWpm(b);
    return rem / wpm;
  }
  // {wpm, approx, remainingWords, minutes, days, date} veya null (bitmiş / veri yok).
  function bookEta(b, statsMap, now) {
    const wpm = bookWpm(b);
    const rem = remainingWords(b);
    if (!wpm || rem == null) return null;
    const e = PC.eta({ remainingWords: rem, wpm, dailyMin: PC.avgDailyMin(statsMap, now || new Date()), now: now || new Date() });
    return e ? { ...e, wpm, remainingWords: rem } : null;
  }
  // Kalan dakika: ölçülen hız ve kalan kelimeyle; veri yoksa null (eski tahmin kullanılır).
  function remainingMin(b) {
    const w = bookWpm(b), r = remainingWords(b);
    return w && r != null ? r / w : null; // r === 0 → 0 (bitmiş)
  }
  // Tek satır metin: "214 kelime/dk · Tahmini bitiş: 12 Aralık" (veri yoksa ipucu).
  function summaryText(b, statsMap, done) {
    const now = new Date();
    const own = bookWpm(b);
    if (!own) return done ? '' : 'Okuma hızı için biraz daha oku';
    if (done) return `${own} kelime/dk`;
    const e = bookEta(b, statsMap, now);
    if (!e) return `${own} kelime/dk`;
    return e.date ? `${own} kelime/dk · Tahmini bitiş: ${PC.fmtDate(e.date, now)}` : `${own} kelime/dk · ${PC.fmtMinutes(e.minutes)} kaldı`;
  }

  function onBookOpen() {
    st.id = cur ? cur.id : null; st.counts = null; st.prefix = null; st.prev = null; st.pos = null; st.hw = 0; st.sec = null; st.tok++; st.gen++;
    ensureCounts();
  }
  function onBookClose() { st.id = null; st.counts = null; st.prefix = null; st.prev = null; st.pos = null; st.hw = 0; st.sec = null; st.tok++; st.gen++; st.counting = null; }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') st.prev = null; });

  window.Pace = { onBookOpen, onBookClose, onRelocate, onUpdate, bookWpm, effectiveWpm, wordsOf, remainingWords, chapterRemaining, bookRemaining, remainingMinAtFraction, bookEta, summaryText, remainingMin, onBookDeleted(id) { try { localStorage.removeItem('varak.pw.' + id); } catch {} } };
})();
