/* "Kitaba sor": okunan metni toplar, sohbet penceresini ve sayfa altı şeridini yönetir. */
(() => {
  'use strict';

  const C = window.VarakAskCore;
  const $ = s => document.querySelector(s);
  const host = () => window.VarakAskHost;
  const RECAP = 'Bu bölümde ne oldu?';
  const PEOPLE = 'Bu bölümde kimler vardı?';
  const SO_FAR = 'Buraya kadar neyi unutmamalıyım?';

  const threads = new Map(); // kitap id → [{q, a, err, n}] (yalnız bellekte)
  let view = null;           // açık kitabın metin önbelleği: {fv, secs, marks, live}
  let busy = null;           // süren soru: AbortController
  let sugs = [];             // bu bölüme özel sorular
  let sugNote = '';
  let offer = null;          // bu bölüm için soru üretme düğmesi
  let endT = 0, seq = 0;
  const suggesting = new Set();
  let who = '';              // '' = Varak, yoksa konuşulan kitap kişisi
  const oneBig = C.queue();
  const nextWait = C.deck(C.WAITS);
  let declined = false;      // "Hayır, yalnız okuduğum yere kadar" dendi (sohbet açıkken geçerli)
  let warn = null; // ekranın üstündeki spoiler uyarısı
  const inOrder = C.queue(); // sayfalar çevrildikleri sırayla işlenir
  let readLen = 0;           // okunan metnin uzunluğu (saklanan kişiler ileriyi ele vermesin)
  let castNote = '';
  const casting = new Set();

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
    const text = C.joinBook(secs, p.end);
    const from = C.chapterStart(secs, p.idx, p.start + 2);
    return { ...p, secs, text, from, chapter: from ? from.label : '' };
  }

  /* ---------- İleri atlama koruması: okuyarak gelinen en ileri yer ---------- */
  const NOPLACE = 'Okuduğun yeri henüz bilmiyorum. Okuduğun son sayfaya dönüp oradan sor; ilerisini anlatmam.';
  // 'askRead2': eski kayıtlar küçük atlamaları da okunmuş saymıştı; bir kez yeniden sorulur
  const readMark = id => {
    try { const m = JSON.parse(localStorage.getItem('varak.askRead2.' + id)); if (m && m.s >= 0 && m.o >= 0) return m; } catch {}
    return { s: 0, o: 0 };
  };
  const saveMark = (id, s, o) => { try { localStorage.setItem('varak.askRead2.' + id, JSON.stringify({ s, o })); } catch {} };
  const beyond = (p, m) => p.idx > m.s || (p.idx === m.s && p.end > m.o);

  async function isFar(p, m) {
    if (!beyond(p, m)) return false;
    if (p.idx - m.s > 12) return true; // ara parçaları yüklemeye gerek yok
    const secs = [];
    for (let i = m.s; i <= p.idx; i++) secs.push(await sectionData(p.v, i));
    return C.gapAhead(secs, m.o, p.start) > C.SLACK_AHEAD;
  }

  // her sayfada çağrılır: okunan yerin devamıysa ilerler, atlamada yerinde kalır
  async function track(cur, cfi) {
    try {
      if (host().getCur() !== cur) return;
      const p = await position(cfi);
      if (!p || p.held || host().getCur() !== cur) return;
      const m = readMark(cur.id);
      if (beyond(p, m) && !(await isFar(p, m))) saveMark(cur.id, p.idx, p.end);
    } catch {}
  }

  // Ekran okunan yerden belirgin ilerideyse metin oraya kadar kısaltılır; ask: henüz onay sorulmadı
  async function guard(ctx) {
    if (!host().cfg().warn) return { ctx }; // uyarı kapalı: ekrandaki yer sessizce kullanılır (ilerisi yine gitmez)
    const m = readMark(host().getCur().id);
    if (!(await isFar(ctx, m))) return { ctx };
    const secs = ctx.secs.slice(0, m.s + 1), from = C.chapterStart(secs, m.s, m.o);
    let text = C.joinBook(secs, m.o);
    if (text.trim().length < 200) text = ''; // yalnız kapak/başlık: okunmuş sayılmaz
    return { ask: !declined, ctx: { ...ctx, idx: m.s, end: m.o, text, from, chapter: from ? from.label : '' } };
  }

  const pos = full => ({ chapter: full.chapter, s: full.idx, o: full.end });

  function renderWarn() {
    $('#askSpoil').textContent = 'Spoiler uyarısı: ' + (host().cfg().warn ? 'açık' : 'kapalı');
    const box = $('#askWarn'), info = warn;
    box.innerHTML = '';
    box.hidden = !info || !host().cfg().key;
    if (box.hidden) return;
    const c = String(info.chapter || '').trim();
    const where = /^\d+\.?$/.test(c) ? `Şu an ${parseInt(c, 10)}. bölümdesin.` : c ? `Şu an şuradasın: ${c}.` : 'Şu an kitabın ilerisindesin.';
    box.append(el('b', '', '⚠ Spoiler uyarısı'), el('span', '', where + ' Buraya kadarını okudun mu?'));
    for (const [text, ok] of [['Evet, buraya kadar anlat', true], ['Hayır, yalnız okuduğum yere kadar', false]]) {
      const b = el('button', ok ? 'primary' : 'askRetry', text);
      b.type = 'button';
      b.onclick = () => answerWarn(info, ok);
      box.append(b);
    }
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
    if (info.cast) makeCast();
  }

  function confirmRead(info, ok) {
    declined = !ok;
    if (ok) saveMark(host().getCur().id, info.s, info.o);
  }

  /* ---------- Bölüm sonu: hazır soru düğmeleri ---------- */
  function setChips(on) {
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

  function onBookClose() {
    seq++; clearTimeout(endT); declined = false; warn = null;
    if (busy) busy.abort();
    view = null; sugs = []; sugNote = ''; offer = null;
    who = ''; readLen = 0; castNote = '';
    $('#askChips').hidden = true;
    $('#askBar').classList.remove('chips');
  }

  /* ---------- Bölüme özel sorular (yalnız pencere açılınca; bölüm başına bir kez) ---------- */
  const sugStore = id => { try { return JSON.parse(localStorage.getItem('varak.askQs.' + id) || '{}'); } catch { return {}; } };

  // generate yalnız düğmeye basınca true: ücretsiz sınırdan habersiz harcanmasın
  async function loadSugs(ctx, id, generate) {
    const cfg = host().cfg();
    if (!ctx || !ctx.from || !cfg.key) return;
    const key = ctx.from.sec + ':' + ctx.from.offset;
    const read = C.chapterSlice(ctx.secs, ctx.from, ctx.end);
    const show = (list, note = '') => { if (host().getCur() && host().getCur().id === id) { sugs = list; sugNote = note; offer = null; renderSugs(); } };
    const hit = sugStore(id)[key];
    if (hit) return show(read.length + 40 >= hit.n ? hit.q : []); // daha geride: saklanan soru ileriyi ele verebilir
    const flight = id + '/' + key;
    if (read.length < 1500 || suggesting.has(flight)) return show([]);
    if (!generate) { sugs = []; sugNote = ''; offer = () => loadSugs(ctx, id, true); return renderSugs(); }
    offer = null;
    suggesting.add(flight);
    sugNote = 'Bölüm soruları hazırlanıyor…'; renderSugs();
    try {
      const q = await C.suggest({ fetch: window.fetch.bind(window), key: cfg.key, base: cfg.base, model: cfg.model, text: read, signal: AbortSignal.timeout(60000) });
      const all = sugStore(id);
      all[key] = { q, n: read.length };
      try { localStorage.setItem('varak.askQs.' + id, JSON.stringify(all)); } catch {}
      show(q);
    } catch (e) { show([], /[çğıöşü]/.test(e.message) ? e.message : ''); }
    finally { suggesting.delete(flight); }
  }

  /* ---------- Sohbet ---------- */
  const threadKey = () => host().getCur().id + '|' + who;
  const thread = () => {
    if (!host().getCur()) return [];
    if (!threads.has(threadKey())) threads.set(threadKey(), []);
    return threads.get(threadKey());
  };

  // geriye dönüldüyse ileride konuşulanlar görünmez (2-3 sayfalık geri dönüş sayılmaz)
  const shown = () => thread().filter(t => !t.n || t.n <= readLen + 4000);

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
    who = name; castNote = '';
    render();
  }

  async function makeCast() {
    const cfg = host().cfg(), cur = host().getCur();
    if (!cur || !cfg.key || casting.has(cur.id)) return;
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
        return C.cast({ fetch: window.fetch.bind(window), key: cfg.key, base: cfg.base, model: cfg.model, thinking: cfg.think, bookText: C.clipBook(ctx.text), signal: AbortSignal.timeout(90000) });
      });
      if (!list) return render(); // önce onay: uyarı üstte
      try { localStorage.setItem('varak.askWho.' + cur.id, JSON.stringify({ v: C.CAST_VERSION, n: ctx.text.length, list })); } catch {}
      if (here()) readLen = ctx.text.length;
    } catch (e) {
      if (here()) castNote = /[çğıöşü]/.test(e.message) ? e.message : 'Kişiler hazırlanamadı. Tekrar dene.';
    } finally {
      casting.delete(cur.id);
      if (here()) { if (who && !person()) render(); else renderWho(); }
    }
  }

  function renderWho() {
    const box = $('#askWho'), cur = host().getCur();
    box.innerHTML = '';
    box.hidden = !cur || !host().cfg().key;
    const note = $('#askWhoNote');
    note.textContent = '';
    note.hidden = true;
    if (box.hidden) return;
    const chip = (text, cls, fn) => { const b = el('button', cls, text); b.type = 'button'; b.onclick = fn; box.append(b); };
    const c = castStore();
    chip('Varak', who ? '' : 'on', () => pick(''));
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

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  function render() {
    if (who && readLen && !person()) who = ''; // başlık, sohbet ve rol hep aynı kişi olsun
    const box = $('#askThread'), key = host().cfg().key;
    box.innerHTML = '';
    const p = person();
    $('#askName').textContent = p ? p.name : "Varak'a sor";
    if (p && p.greet) box.append(el('div', 'askA', p.greet));
    if (!key) {
      box.append(el('p', 'askHint', 'Sorabilmek için kendi Gemini API anahtarını bir kez girmen gerekiyor.'));
      const b = el('button', 'primary', 'Anahtarı gir');
      b.type = 'button';
      b.onclick = () => host().openSettings();
      box.append(b);
    } else if (!shown().length && !p) {
      box.append(el('p', 'askHint', 'Bölümü, olayları ya da kişileri sor. Yalnız okuduğun yere kadarki metne bakar; ilerisini söylemez.'));
    }
    for (const t of shown()) {
      box.append(el('div', 'askQ', t.q));
      if (t.ask) box.append(el('p', 'askHint', 'Cevap için yukarıdaki uyarıyı yanıtla.'));
      else if (t.a) { const a = el('div', 'askA'); a.innerHTML = C.mdLite(t.a); box.append(a); }
      else if (t.err) {
        const err = el('div', 'askA err', t.err);
        const again = el('button', 'askRetry', 'Tekrar dene'); // soru yukarıda durur; yeniden yazmak gerekmez
        again.type = 'button';
        again.disabled = !!busy;
        again.onclick = () => { const list = thread(), i = list.indexOf(t); if (i < 0 || busy) return; list.splice(i, 1); send(t.q); };
        err.append(again);
        box.append(err);
      }
      else { const w = el('div', 'askA wait'); w.append($('#askBtn svg').cloneNode(true), el('span', '', casting.size ? 'Önce kişi listesi bitiyor…' : t.wait)); box.append(w); }
    }
    $('#askForm').hidden = !key;
    $('#askClear').hidden = !shown().length;
    $('#askGo').textContent = busy ? 'Durdur' : 'Sor';
    renderWarn();
    renderWho();
    renderSugs();
    showLastQuestion(box); // en son: öbür parçalar yerini aldıktan sonra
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
    box.hidden = !host().cfg().key || !!shown().length; // yalnız boş sohbette, en fazla 3 düğme
    if (box.hidden) return;
    const p = person();
    for (const q of p ? p.qs.slice(0, 3) : sugs.length ? sugs.slice(0, 3) : offer ? [RECAP, PEOPLE] : [RECAP, PEOPLE, SO_FAR]) {
      const b = el('button', '', q);
      b.type = 'button';
      b.onclick = () => send(q);
      box.append(b);
    }
    if (offer && !p) {
      const b = el('button', 'askOffer', '✦ Bu bölüme özel sorular');
      b.type = 'button';
      b.onclick = () => offer && offer();
      box.append(b);
    }
    if (sugNote && !p) box.append(el('small', '', sugNote));
  }

  async function send(question, ctxPromise) {
    const q = String(question || '').trim();
    const cfg = host().cfg(), cur = host().getCur();
    if (!q || !cur || busy || !cfg.key) return;
    if (who && readLen && !person()) who = ''; // başlıkta yazmayan kişinin rolüyle soru gitmesin
    const list = thread(), asked = who, askedNick = !!(asked && person() && person().nick);
    const turn = { q, wait: asked ? C.shortName(asked) + ' düşünüyor…' : nextWait() };
    for (let i = list.length - 1; i >= 0; i--) if (list[i].ask) list.splice(i, 1); // cevaplanmamış onay düşer
    const before = list.slice();
    list.push(turn);
    const ctl = busy = new AbortController();
    let slow = false, timer;
    render();
    try {
      const full = await (ctxPromise || collect());
      if (!full || !full.text.trim()) throw new Error('Burada henüz okunmuş metin yok.');
      const { ask, ctx } = await guard(full);
      if (ctl.signal.aborted) throw new DOMException('', 'AbortError');
      readLen = ctx.text.length; // bu soru hep görünür kalsın
      if (ask) { turn.ask = true; warn = pos(full); return; }
      if (!ctx.text) throw new Error(NOPLACE);
      turn.n = ctx.text.length;
      turn.a = await oneBig(() => {
        timer = setTimeout(() => { slow = true; ctl.abort(); }, 90000); // süre sıra gelince başlar
        return C.ask({
          fetch: window.fetch.bind(window), key: cfg.key, base: cfg.base, model: cfg.model, signal: ctl.signal,
          bookText: C.clipBook(ctx.text), chapter: ctx.chapter, question: q,
          thinking: cfg.think, who: asked, nick: askedNick, history: C.usableHistory(before, turn.n),
        });
      }, ctl.signal);
    } catch (e) {
      turn.err = e.name === 'AbortError' ? (slow ? 'Cevap çok uzun sürdü.' : 'Durduruldu.')
        : (/[çğıöşüÇĞİÖŞÜ]/.test(e.message) ? e.message : 'Kitabın metni okunamadı.'); // tarayıcının İngilizce iletisi görünmesin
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
    sugs = []; sugNote = ''; offer = null; castNote = ''; readLen = 0; declined = false; warn = null;
    if (question) who = ''; // hazır soru ve "kim?" hep Varak'a
    $('#askSub').textContent = 'Yalnız okuduğun yere kadar';
    host().openModal('#mAsk');
    render();
    if (!host().cfg().key) return;
    const ctx = collect().catch(() => null);
    if (question) send(question, ctx);
    await refresh(ctx);
  }

  // başlık altı, görünen geçmiş ve bölüm soruları: yalnız okunduğu bilinen yere göre
  async function refresh(pending) {
    const cur = host().getCur();
    const full = await (pending || collect().catch(() => null));
    if (!full || !host().getCur() || host().getCur().id !== cur.id) return;
    const g = await guard(full), c = g.ctx;
    readLen = c.text.length;
    warn = g.ask ? { ...pos(full), cast: warn && warn.cast } : null; // sormadan, ekran açılır açılmaz görünür
    if (who && !person()) who = ''; // geriye dönüldü: o kişi henüz tanınmıyor olabilir
    render();
    // gönderilen metnin büyüklüğü görünsün: eksik gidip gitmediği telefonda anlaşılır
    const words = (c.text.match(/\S+/g) || []).length;
    $('#askSub').textContent = words ? C.subLine(c.chapter, words) : 'Yalnız okuduğun yere kadar';
    if (c.idx === full.idx && c.end === full.end) loadSugs(c, cur.id); // ileri atlamada bölüm sorusu yok
  }

  $('#askClear').onclick = () => {
    const cur = host().getCur();
    if (!cur) return;
    if (busy) { busy.abort(); busy = null; }
    threads.delete(threadKey());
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
  $('#sAskClearAll').onclick = () => {
    if (busy) { busy.abort(); busy = null; }
    threads.clear();
    host().toast('Sohbetler temizlendi');
  };
  // klavye kapanınca kutu büyür: son soru yine üstte kalsın
  let boxH = 0;
  if (window.ResizeObserver) new ResizeObserver(([e]) => {
    const box = $('#askThread'), h = e.contentRect.height, pad = box.querySelector('.askPad');
    if (h > boxH + 40) { if (pad) pad.remove(); showLastQuestion(box); }
    boxH = h;
  }).observe($('#askThread'));
  $('#askBtn').onclick = () => open();
  $('#footAsk').onclick = () => open();
  document.addEventListener('visibilitychange', () => document.body.classList.toggle('bg', document.hidden)); // arka planda logo atmasın
  $('#askRecap').onclick = () => open(RECAP);
  $('#askPeople').onclick = () => open(PEOPLE);
  $('#askForm').onsubmit = e => {
    e.preventDefault();
    if (busy) return busy.abort();
    const q = $('#askIn').value;
    $('#askIn').value = '';
    $('#askIn').blur();
    send(q);
  };
  $('#btnAskSel').onclick = () => {
    const q = C.selQuestion(host().takeSelection());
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

  window.VarakAsk = { open, onRelocate, onBookClose };
})();
