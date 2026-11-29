/* Okuma hızı ölçümü ve tahmini bitiş: sayfa geçişleri arasındaki süre ve geçilen gerçek kelime sayısından hız (kelime/dk).
   Klasik script; app.js'in genel değişkenlerini (cur, fv, stat, statDirty, loadToday, queueMeta) kullanır.
   Mantık pace-core.js'te (VarakPace), metin/konum köprüsü foliate-bridge.js'te. Yalnızca EK alanlar yazar:
   günlük kayıtta rw, rs, bookRW, bookRS; kitap kaydında rw, rs, words. */
(function () {
  'use strict';
  const PC = window.VarakPace;
  const st = { id: null, counts: null, prefix: null, counting: null, prev: null, tok: 0, sec: null };

  /* ---------- Kitabın kelime sayısı (bir kez sayılır, önbelleğe alınır) ---------- */
  function setCounts(c) {
    st.counts = c;
    st.prefix = new Array(c.length + 1).fill(0);
    for (let i = 0; i < c.length; i++) st.prefix[i + 1] = st.prefix[i] + c[i];
    const total = st.prefix[c.length];
    if (cur && cur.id === st.id && total > 0 && cur.words !== total) { cur.words = total; queueMeta(); }
  }
  async function ensureCounts() {
    if (!cur || !fv || st.counts || st.counting === cur.id) return;
    const id = cur.id, total = fv.sectionCount();
    try {
      const c = JSON.parse(localStorage.getItem('varak.pw.' + id) || 'null');
      if (Array.isArray(c) && c.length === total && c.every(n => Number.isInteger(n) && n >= 0)) { setCounts(c); return; }
    } catch {}
    st.counting = id;
    try {
      const c = await fv.paceCount(null, () => !cur || cur.id !== id);
      if (c && cur && cur.id === id) {
        setCounts(c);
        try { localStorage.setItem('varak.pw.' + id, JSON.stringify(c)); } catch {}
      }
    } catch {} finally { if (st.counting === id) st.counting = null; }
  }

  /* ---------- Konum → kitap başından kelime sırası ---------- */
  async function section(idx) {
    if (st.sec && st.sec.index === idx) return st.sec;
    const s = await fv.paceText(idx);
    st.sec = { index: idx, text: s.text, offsetOfCfi: s.offsetOfCfi };
    return st.sec;
  }
  async function wordsAt(cfi) {
    if (!st.counts) return null;
    const idx = fv.cfiSectionIndex(cfi);
    if (idx < 0 || idx >= st.counts.length) return null;
    const sc = await section(idx);
    const off = sc.offsetOfCfi(cfi);
    return st.prefix[idx] + (sc.text.slice(0, off).match(/\S+/g) || []).length;
  }

  /* ---------- Ölçüm ---------- */
  async function record(dW, dt) {
    const id = cur.id;
    await loadToday();
    if (!cur || cur.id !== id) return;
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
    if (!cur || !fv || !loc || !loc.start || !loc.start.cfi) return;
    const id = cur.id, now = Date.now(), my = ++st.tok;
    let w = null;
    try { w = await wordsAt(loc.start.cfi); } catch {}
    if (my !== st.tok || !cur || cur.id !== id || w == null) return;
    const prev = st.prev;
    if (prev && w === prev.w) return; // aynı konum (yeniden yerleşim): okuma süresini bozmasın
    st.prev = { w, t: now };
    if (!prev || document.visibilityState !== 'visible') return;
    const dW = w - prev.w, dt = (now - prev.t) / 1000;
    if (PC.accept(dW, dt)) await record(dW, dt);
  }

  /* ---------- Gösterim yardımcıları ---------- */
  const bookWpm = b => PC.wpmOf(b);
  const wordsOf = b => (b && b.words > 0 ? b.words : null);
  function overallWpm(statsMap) {
    let rw = 0, rs = 0;
    for (const k in statsMap || {}) { const r = statsMap[k]; if (r && r.rs > 0) { rw += r.rw || 0; rs += r.rs; } }
    return PC.wpmOf({ rw, rs });
  }
  // Açık kitapta son konumdan tam, diğerlerinde yüzdeden.
  function remainingWords(b) {
    const total = wordsOf(b);
    if (!total) return null;
    if (cur && b.id === cur.id && st.prev && st.counts) return Math.max(0, total - st.prev.w);
    return Math.max(0, Math.round(total * (1 - (b.pct || 0))));
  }
  // {wpm, approx, remainingWords, minutes, days, date} veya null (bitmiş / veri yok).
  function bookEta(b, statsMap, now) {
    const own = bookWpm(b), wpm = own || overallWpm(statsMap);
    const rem = remainingWords(b);
    if (!wpm || rem == null) return null;
    const e = PC.eta({ remainingWords: rem, wpm, dailyMin: PC.avgDailyMin(statsMap, now || new Date()), now: now || new Date() });
    return e ? { ...e, wpm, approx: !own, remainingWords: rem } : null;
  }
  // Kalan dakika: ölçülen hız ve kalan kelimeyle; veri yoksa null (eski tahmin kullanılır).
  function remainingMin(b) {
    const w = bookWpm(b), r = remainingWords(b);
    return w && r != null ? r / w : null;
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
    st.id = cur ? cur.id : null; st.counts = null; st.prefix = null; st.prev = null; st.sec = null; st.tok++;
    ensureCounts();
  }
  function onBookClose() { st.id = null; st.counts = null; st.prefix = null; st.prev = null; st.sec = null; st.tok++; st.counting = null; }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') st.prev = null; });

  window.Pace = { onBookOpen, onBookClose, onRelocate, bookWpm, wordsOf, remainingWords, bookEta, overallWpm, summaryText, remainingMin, onBookDeleted(id) { try { localStorage.removeItem('varak.pw.' + id); } catch {} } };
})();
