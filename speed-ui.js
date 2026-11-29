/* Hızlı Okuma arayüzü: okuma modu, yüzen ▶, alt çubuk, ⚙ çekmecesi, hız ekranı ve "Hızlı" ayar sekmesi.
   Klasik script; app.js'in genel değişkenlerini (cur, fv, toast, touch, openModal, ic, fontStack…) kullanır.
   Mantık speedread-core.js'te (VarakSpeed), metin/konum köprüsü foliate-bridge.js'te. */
(function () {
  'use strict';
  const SPD = window.VarakSpeed;
  const KEY = 'varak.speed';
  const q = s => document.querySelector(s);
  const ICO = {
    play: '<path d="M8 5v14l11-7z" fill="currentColor"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    gauge: '<path d="M4.5 17a8.5 8.5 0 1 1 15 0"/><path d="m12 13 4-4"/>',
    back: '<path d="m15 5-7 7 7 7"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
  };
  const svg = n => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICO[n]}</svg>`;
  const LANGS = { en: 'İngilizce', de: 'Almanca', fr: 'Fransızca', es: 'İspanyolca', it: 'İtalyanca', ru: 'Rusça', ar: 'Arapça', pt: 'Portekizce', nl: 'Felemenkçe', pl: 'Lehçe', sv: 'İsveççe', az: 'Azerbaycanca', fa: 'Farsça', ja: 'Japonca', zh: 'Çince', ko: 'Korece', tr: 'Türkçe' };
  const langName = k => (k === 'other' ? 'Herhangi bir başka dil' : LANGS[k] || k.toUpperCase());

  /* ---------- Ayarlar (varak.speed) ---------- */
  let S = loadSettings();
  function loadSettings() {
    try { return SPD.sanitizeSpeed(JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { return SPD.sanitizeSpeed(null); }
  }
  function save(patch) {
    S = SPD.sanitizeSpeed({ ...S, ...patch });
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {}
    applyStyle(); refresh();
  }

  /* ---------- Durum ---------- */
  const st = {
    playing: false, starting: false, gen: 0, tim: 0,
    index: 0, sec: null, chunks: [], i: 0, startIndex: -1, startOff: -1,
    resume: null, navUntil: 0, tok: 0, held: false, cd: false, words: null, suffix: null, bookId: null, lang: '', lastPill: 0, remT: 0,
  };
  let secCache = null; // {index, sec, tokens} — sayfa konumundan kelime sırası için
  const wpm = () => SPD.wpmFor(S, st.lang);
  const curLangKey = () => { const k = SPD.langKey(st.lang); return k && S.wpmByLang[k] ? k : 'other'; };

  /* ---------- DOM ---------- */
  const fab = document.createElement('button');
  fab.id = 'spFab'; fab.type = 'button'; fab.setAttribute('aria-label', 'Hızlı okumayı başlat'); fab.innerHTML = svg('play');
  const pill = document.createElement('div');
  pill.id = 'spPill';
  pill.innerHTML = '<span id="spLeft"></span><button type="button" id="spRight" aria-label="Hızlı okuma ayarları"></button>';
  const layer = document.createElement('div');
  layer.id = 'spLayer'; layer.hidden = true;
  layer.innerHTML = '<button type="button" id="spBack" class="ib" aria-label="Sayfaya dön">' + svg('back') + '</button>'
    + '<div id="spStage"><div id="spBand"><i class="spLine t"></i><div id="spWord"><span class="pre"></span><span class="orp"></span><span class="post"></span><span class="ctx"></span></div><i class="spLine b"></i></div>'
    + '<div id="spMedia" hidden>Görsel / tablo</div><div id="spCount" hidden></div></div>';
  const sheet = document.createElement('section');
  sheet.id = 'mSpeed'; sheet.className = 'modal sheet'; sheet.hidden = true;
  document.body.append(fab, pill, layer, sheet);
  sheet.addEventListener('click', e => { if (e.target === sheet) { sheet.hidden = true; if (typeof syncVol === 'function') syncVol(); } });

  const word = () => layer.querySelector('#spWord');

  /* ---------- Görünüm ---------- */
  function applyStyle() {
    const w = [300, 400, 500, 600, 700][S.weight - 1];
    const stack = typeof fontStack === 'function' ? (S.font === 'book' ? fontStack(P()) : fontStack({ font: S.font })) : null;
    layer.style.setProperty('--spColor', S.color);
    layer.style.setProperty('--spSize', S.size + 'px');
    layer.style.setProperty('--spWeight', w);
    layer.style.setProperty('--spFont', stack || 'inherit');
    layer.style.setProperty('--spV', S.vPos + '%');
    layer.style.setProperty('--spH', S.hPos + '%');
    layer.classList.toggle('noLines', !S.lines);
    layer.classList.toggle('noOrp', !S.orp);
  }
  function refresh() {
    const on = S.mode === 'speed' && !!cur;
    document.body.classList.toggle('spMode', on);
    document.body.classList.toggle('spPlaying', st.playing);
    if (on) ensureCounts();
    q('#spRight').innerHTML = `${svg('gauge')}<b>• ${wpm()} •</b>${svg('gear')}`;
    scheduleRemaining();
  }
  function fmtLeft(rem) {
    const tw = totalWords();
    // Yüzde: kelime sayısı biliniyorsa gerçek okuma konumundan (oynarken de güncellenir), yoksa kitabın kendi yüzdesi.
    const pct = tw && rem != null ? Math.round((1 - rem / tw) * 100) : (cur ? Math.round((cur.pct || 0) * 100) : 0);
    return `${rem == null ? '—' : SPD.fmtRemaining(rem, wpm())} • %${pct}`;
  }
  function scheduleRemaining() {
    clearTimeout(st.remT);
    st.remT = setTimeout(async () => {
      let rem = null;
      try { rem = await remainingWords(); } catch {}
      q('#spLeft').textContent = fmtLeft(rem);
    }, 250);
  }

  /* ---------- Kelime sayısı ve kalan kelime ---------- */
  async function ensureCounts() {
    if (!cur || !fv || st.words || st.counting === cur.id) return;
    const id = cur.id, total = fv.sectionCount();
    try {
      const c = JSON.parse(localStorage.getItem('varak.spw.' + id) || 'null');
      if (Array.isArray(c) && c.length === total && c.every(n => Number.isInteger(n) && n >= 0)) { setCounts(c); return; }
    } catch {}
    st.counting = id;
    try {
      const c = await fv.speedCount(null, () => !cur || cur.id !== id);
      if (c && cur && cur.id === id) {
        setCounts(c);
        try { localStorage.setItem('varak.spw.' + id, JSON.stringify(c)); } catch {}
      }
    } catch {} finally { if (st.counting === id) st.counting = null; }
  }
  function setCounts(c) {
    st.words = c;
    st.suffix = new Array(c.length + 1).fill(0);
    for (let i = c.length - 1; i >= 0; i--) st.suffix[i] = st.suffix[i + 1] + c[i];
    refresh();
  }
  const totalWords = () => (st.suffix ? st.suffix[0] : null);
  async function sectionTokens(index) {
    if (secCache && secCache.index === index) return secCache;
    const sec = await fv.speedSection(index);
    secCache = { index, sec, tokens: SPD.tokenize(sec.text) };
    return secCache;
  }
  async function remainingWords() {
    if (!st.words || !cur || !fv) return null;
    const c = st.words;
    if (st.playing && st.chunks[st.i]) return st.suffix[st.index + 1] + Math.max(0, c[st.index] - st.chunks[st.i].wi);
    let index, off = null;
    if (st.resume && st.resume.bookId === cur.id) { index = st.resume.index; off = st.resume.off; }
    else {
      const loc = fv.currentLocation();
      if (!loc || !loc.start) return null;
      index = loc.start.index;
      const sc = await sectionTokens(index);
      off = sc.sec.offsetOfCfi(loc.start.cfi);
    }
    const sc = await sectionTokens(index);
    const k = sc.tokens.findIndex(t => t.start >= off);
    const before = k < 0 ? c[index] : sc.tokens[k].wi;
    return st.suffix[index + 1] + Math.max(0, c[index] - before);
  }

  /* ---------- Metin yükleme (bölüm bölüm) ---------- */
  async function load(index, cfi, offOverride) {
    const total = fv.sectionCount();
    for (let ix = index; ix < total; ix++) {
      if (!fv.sectionLinear(ix)) continue;
      const sec = await fv.speedSection(ix);
      const tokens = SPD.tokenize(sec.text, { emoji: S.emoji });
      const chunks = SPD.makeChunks(tokens, S.chunk, S.longSplit, S.mediaPause);
      const from = ix === index ? (offOverride != null ? offOverride : (cfi ? sec.offsetOfCfi(cfi) : 0)) : 0;
      const i = chunks.findIndex(c => c.start >= from);
      if (i >= 0) return { index: ix, sec, chunks, i };
    }
    return null;
  }

  /* ---------- Hız ekranı (PLAY) ---------- */
  function fit() {
    const w = word();
    const [pre, orp, post, ctx] = w.children;
    const band = layer.querySelector('#spBand');
    const W = band.clientWidth;
    w.style.fontSize = '';
    const place = () => {
      const preW = Math.max(0, W * S.hPos / 100 - orp.offsetWidth / 2);
      pre.style.width = preW + 'px';
      return preW;
    };
    let preW = place();
    const postAvail = Math.max(1, W - preW - orp.offsetWidth);
    const need = Math.max(preW > 0 ? pre.scrollWidth / preW : 0, post.scrollWidth / postAvail);
    if (need > 1) {
      w.style.fontSize = Math.max(10, S.size / need * 0.96) + 'px';
      place();
    }
    ctx.style.display = S.ctx ? '' : 'none';
  }
  function render(c) {
    const w = word(), [pre, orp, post, ctx] = w.children;
    const media = !!(c && c.media);
    layer.querySelector('#spMedia').hidden = !media;
    w.hidden = media;
    if (!c || media) { pre.textContent = orp.textContent = post.textContent = ctx.textContent = ''; return; }
    const first = c.text.split(' ')[0];
    const o = Math.min(SPD.orpIndex(first), c.text.length - 1);
    const oe = SPD.focusEnd(c.text, o);
    pre.textContent = c.text.slice(0, o);
    orp.textContent = c.text.slice(o, oe);
    post.textContent = c.text.slice(oe);
    ctx.textContent = S.ctx ? upcoming(c) : '';
    const t = SPD.tremorOffset(S.tremor);
    w.style.transform = t.x || t.y ? `translate(${t.x.toFixed(1)}px,${t.y.toFixed(1)}px)` : '';
    fit();
  }
  function upcoming(c) {
    const text = st.sec ? st.sec.text : '';
    return ' ' + text.slice(c.end, c.end + 40).replace(/\s+/g, ' ').replace(/￼/g, '').trim();
  }
  function blank() {
    const w = word(), [pre, orp, post, ctx] = w.children;
    pre.textContent = orp.textContent = post.textContent = ctx.textContent = '';
    layer.querySelector('#spMedia').hidden = true;
  }

  function step(gen) {
    if (gen !== st.gen) return;
    const c = st.chunks[st.i];
    render(c); touch();
    if (Date.now() - st.lastPill > 1000) { st.lastPill = Date.now(); scheduleRemaining(); }
    const t = SPD.chunkTimes(c, S, wpm());
    st.tim = setTimeout(() => {
      if (gen !== st.gen) return;
      if (t.blank > 0) { blank(); st.tim = setTimeout(() => advance(gen), t.blank); } else advance(gen);
    }, t.show);
  }
  async function advance(gen) {
    if (gen !== st.gen) return;
    if (st.i + 1 < st.chunks.length) st.i++;
    else {
      let r;
      st.loading = true;
      try { r = await load(st.index + 1, null); }
      catch { st.loading = false; if (gen === st.gen) { stop(); toast('Sonraki bölüm okunamadı'); } return; }
      st.loading = false;
      if (gen !== st.gen) return;
      if (!r) { stop(); toast('Kitabın sonu'); return; }
      Object.assign(st, r);
    }
    step(gen);
  }

  async function start() {
    if (!cur || !fv || st.playing || st.starting) return;
    st.starting = true;
    const myBook = cur.id, startTok = ++st.tok;
    try {
      let r;
      if (st.resume && st.resume.bookId === cur.id) r = await load(st.resume.index, null, st.resume.off);
      else { const s0 = fv.speedStart(); r = await load(s0.index, s0.cfi); }
      if (!cur || cur.id !== myBook || startTok !== st.tok) return; // kitap kapandı / başka başlatma
      if (!r) { toast('Bu konumdan sonra okunacak metin yok'); return; }
      clearMark();
      Object.assign(st, r);
      st.startIndex = r.index; st.startOff = r.chunks[r.i].start;
      st.playing = true;
      const gen = ++st.gen;
      layer.hidden = false; applyStyle(); refresh();
      blank(); try { layer.focus({ preventScroll: true }); } catch {}
      st.cd = true;
      for (let n = S.countdown; n > 0; n--) {
        const el = layer.querySelector('#spCount'); el.hidden = false; el.textContent = n;
        await new Promise(res => setTimeout(res, 1000));
        if (gen !== st.gen) { el.hidden = true; st.cd = false; return; }
      }
      st.cd = false;
      layer.querySelector('#spCount').hidden = true;
      step(gen);
    } catch (e) { console.error(e); toast('Kitabın metni okunamadı'); st.playing = false; layer.hidden = true; refresh(); }
    finally { st.starting = false; }
  }

  function clearMark() { st.marked = false; try { fv && fv.speedUnmark(); } catch {} }
  function clearResume() { st.resume = null; clearMark(); }

  async function stop() {
    if (!st.playing) return;
    const c = st.chunks[st.i], sec = st.sec, index = st.index;
    st.gen++; clearTimeout(st.tim);
    st.playing = false; layer.hidden = true;
    layer.querySelector('#spCount').hidden = true;
    refresh();
    if (!c || !sec || !cur) return;
    st.resume = { bookId: cur.id, index, off: c.start };
    const moved = !(index === st.startIndex && c.start === st.startOff);
    const tok = ++st.tok;
    st.navUntil = Date.now() + 30000; // goTo bitene dek kendi sayfa geçişimiz sayılır
    try {
      if (moved) { const cfi = sec.cfiAt(c.start); if (cfi) await fv.goTo(cfi); }
      st.navUntil = Date.now() + 500;
      if (tok === st.tok && !c.media) { fv.speedMark(sec.cfiRange(c.start, c.end)); st.marked = true; } // bu arada ▶'ye basıldıysa işaretleme
    } catch { st.navUntil = Date.now() + 500; }
  }

  /* Durdurma hareketi: 'tap' → dokunuş sayfaya döner; 'swipe' → basılı kaldıkça kısa duraklar, kaydırınca sayfaya döner. */
  let down = null;
  function hold() { if (st.cd || st.loading) return; st.held = true; st.gen++; clearTimeout(st.tim); }
  function release() { if (!st.held) return; st.held = false; if (st.playing && !layer.hidden) step(++st.gen); }
  const stage = layer.querySelector('#spStage');
  stage.addEventListener('pointerdown', e => {
    if (st.cd && S.stop === 'swipe') return;
    down = { x: e.clientX, y: e.clientY };
    try { stage.setPointerCapture(e.pointerId); } catch {}
    if (S.stop === 'swipe') hold();
  });
  stage.addEventListener('pointermove', e => {
    if (!down || S.stop !== 'swipe') return;
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) >= 40) { down = null; stop(); }
  });
  stage.addEventListener('pointerup', () => { if (!down) return; down = null; if (S.stop === 'tap') stop(); else release(); });
  stage.addEventListener('pointercancel', () => { if (down) { down = null; if (S.stop === 'swipe') release(); } });
  layer.querySelector('#spBack').addEventListener('click', e => { e.stopPropagation(); stop(); });
  layer.tabIndex = -1;
  layer.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') { e.preventDefault(); stop(); } });
  fab.addEventListener('click', start);
  const bg = () => { if (st.playing) stop(); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') bg(); });
  window.addEventListener('pagehide', bg);
  q('#spRight').addEventListener('click', () => { if (st.playing) stop(); openSheet(); });

  /* ---------- Alt çekmece (⚙) ---------- */
  function openSheet() {
    ensureCounts();
    renderSheet();
    sheet.hidden = false;
    if (typeof syncVol === 'function') syncVol();
    const cb = sheet.querySelector('#spShClose'); if (cb) cb.focus();
  }
  function renderSheet() {
    const w = wpm(), base = Math.round(w / 10) * 10;
    const row = [-20, -10, 0, 10, 20].map(d => base + d), row2 = [-15, -5, 5, 15, 25].map(d => base + d);
    const tw = totalWords();
    const btn = v => `<button type="button" data-w="${v}" class="${v === w ? 'on' : ''}">${v}</button>`;
    sheet.innerHTML = `<div class="card"><div class="aaGrab"></div>
      <div class="mHead"><h2>Hızlı Okuma</h2><button type="button" class="ib" id="spShClose" aria-label="Kapat">${svg('close')}</button></div>
      <div class="mBody">
        <div class="spRow"><span>Okuma modu</span><span class="spModeSeg"><button type="button" data-mode="normal" class="${S.mode === 'normal' ? 'on' : ''}">Normal</button><button type="button" data-mode="speed" class="${S.mode === 'speed' ? 'on' : ''}">Hızlı Okuma</button></span></div>
        <div class="spRow"><span>${langName(curLangKey())}</span><span class="spMute">${tw == null ? 'kelimeler sayılıyor…' : SPD.wordsFmt(tw) + ' kelime'}</span></div>
        <div class="spLab">Dakikada kelime</div>
        <div class="spGrid">${row.map(btn).join('')}${row2.map(btn).join('')}</div>
        <div class="spRow"><span>İnce ayar</span><span class="spStep"><button type="button" data-d="-5">−</button><b>${w}</b><button type="button" data-d="5">+</button></span></div>
        <div class="spBtns"><button type="button" id="spAaBtn" class="outline">Aa ayarları</button><button type="button" id="spAllBtn" class="primary">TÜM AYARLAR</button></div>
      </div></div>`;
  }
  sheet.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'spShClose') { sheet.hidden = true; if (typeof syncVol === 'function') syncVol(); return; }
    if (b.dataset.mode) { setMode(b.dataset.mode); renderSheet(); return; }
    if (b.dataset.w) { setWpm(Number(b.dataset.w)); renderSheet(); return; }
    if (b.dataset.d) { setWpm(wpm() + Number(b.dataset.d)); renderSheet(); return; }
    if (b.id === 'spAaBtn') { closeModals(); openModal('#mAa'); aaTab = 'font'; renderAa(); return; }
    if (b.id === 'spAllBtn') { openSettingsTab(); }
  });
  function openSettingsTab() { closeModals(); openModal('#mAa'); aaTab = 'speed'; renderAa(); }
  function setWpm(v) {
    const key = curLangKey();
    save({ wpmByLang: { ...S.wpmByLang, [key]: v } });
  }
  function setMode(mode) {
    save({ mode });
    if (mode === 'speed') ensureCounts();
    else { if (st.playing) stop(); clearResume(); }
  }

  /* ---------- "Hızlı" ayar sekmesi ---------- */
  function renderTab(box) {
    const h = t => `<div class="spHead">${t}</div>`;
    const row = (lab, ctl, desc) => `<div class="spRow"><span>${lab}${desc ? `<small class="spDesc">${desc}</small>` : ''}</span>${ctl}</div>`;
    const step = (key, d, fmt = v => v) => `<span class="spStep"><button type="button" data-k="${key}" data-d="-${d}">−</button><b>${fmt(S[key])}</b><button type="button" data-k="${key}" data-d="${d}">+</button></span>`;
    const tog = (key, lab) => `<button type="button" class="spTog ${S[key] ? 'on' : ''}" data-tog="${key}" role="switch" aria-checked="${S[key]}" aria-label="${lab}"><i></i></button>`;
    const rng = (key, min, max, fmt = v => v + '%', lab = key) => `<span class="spRng"><input type="range" min="${min}" max="${max}" value="${S[key]}" data-rng="${key}" aria-label="${lab}"><b>${fmt(S[key])}</b></span>`;
    const keys = Object.keys(S.wpmByLang).filter(k => k !== 'other' && k !== 'tr');
    const langRows = ['tr', ...keys, 'other'].map(k => `<div class="spRow"><span>${langName(k)}${k !== 'tr' && k !== 'other' ? `<button type="button" class="spDel" data-del="${k}" aria-label="${langName(k)} dilini kaldır">×</button>` : ''}</span><span class="spStep"><button type="button" data-lang="${k}" data-d="-10">−</button><b>${S.wpmByLang[k]}</b><button type="button" data-lang="${k}" data-d="10">+</button></span></div>`).join('');
    const free = Object.keys(LANGS).filter(k => !(k in S.wpmByLang));
    const fonts = (typeof FONT_OPTS === 'function' ? FONT_OPTS() : [['book', 'Kitap yazı tipi']]);
    const colors = [...SPD.COLORS, ...S.customColors];
    const stopOpt = (v, lab, desc) => `<label class="spRadio"><input type="radio" name="spStop" value="${v}" ${S.stop === v ? 'checked' : ''}><span>${lab}${desc ? `<small class="spDesc">${desc}</small>` : ''}</span></label>`;
    box.innerHTML = `<div class="spStartRow"><button type="button" id="spStartBtn" class="primary">Hızlı Okumayı Başlat</button></div>`
      + row('Okuma modu', `<select data-sel="mode"><option value="normal" ${S.mode === 'normal' ? 'selected' : ''}>Normal</option><option value="speed" ${S.mode === 'speed' ? 'selected' : ''}>Hızlı Okuma</option></select>`)
      + h('Okuma hızı <span class="spMute">Dakikada kelime</span>') + langRows
      + `<div class="spRow"><button type="button" class="link" id="spAddLang">Başka bir dil ekle</button><span id="spAddBox" hidden><select id="spLangSel">${free.map(k => `<option value="${k}">${LANGS[k]}</option>`).join('')}</select> <button type="button" class="outline" id="spLangOk">Ekle</button></span></div>`
      + h('Yazı')
      + row('Yazı tipi', `<select data-sel="font">${fonts.map(([v, l]) => `<option value="${v}" ${S.font === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`)
      + row('Yazı tipi kalınlığı', step('weight', 1))
      + row('Ana metin boyutu', step('size', 1))
      + row('Sürekli metni göster', tog('ctx', 'Sürekli metni göster'), 'Mevcut kelimeden sonraki metni göster.')
      + h('Odak')
      + row('Odak noktasını göster', tog('orp', 'Odak noktasını göster'), 'Gözlerinizin odaklanması için en iyi yer.')
      + `<div class="spRow col"><span>Renk</span><span class="spSw">${colors.map(c => `<button type="button" data-color="${c}" class="${c === S.color ? 'on' : ''}" style="background:${c}" aria-label="${c}"></button>`).join('')}</span></div>`
      + `<div class="spRow"><button type="button" class="link" id="spAddColor">Renk ekle</button><input type="color" id="spColorIn" value="${S.color}" hidden></div>`
      + row('Odak hatlarını göster', tog('lines', 'Odak hatlarını göster'))
      + row('Yatay pozisyon', rng('hPos', 15, 85, undefined, 'Yatay pozisyon'), 'Odak harfi için en uygun yatay pozisyon %25–%50 aralığıdır.')
      + row('Dikey pozisyonu ayarla', rng('vPos', 10, 90, undefined, 'Dikey pozisyon'))
      + h('Parça')
      + row('Parça büyüklüğü <span class="spMute">Kelime sayısı</span>', rng('chunk', 1, 4, v => v, 'Parça büyüklüğü'), 'Kelime çok uzun değilse, birden fazla kelime bir parça halinde birleştirilecektir.')
      + row('Kelime uzunluğundan daha uzun olduğunda parçalara ayır', step('longSplit', 1, v => v + ' harf'))
      + row('Emojileri filtrele', tog('emoji', 'Emojileri filtrele'), 'Emoji ve simgeler akıştan çıkarılır.')
      + h('Duraklamalar')
      + row('Noktalama işareti duraklaması', step('pPause', 10, v => '+%' + v))
      + row('Cümle sonu duraklaması', step('sPause', 10, v => '+%' + v))
      + row('Paragraf sonu duraklaması', step('parPause', 10, v => '+%' + v))
      + row('Cümleler arasındaki boşluk', tog('gap', 'Cümleler arasındaki boşluk'), 'Cümleler ve paragraflar arasına “boş alan” ekler.')
      + h('Ek duraklamalar')
      + row('Okumadan önceki geri sayım', step('countdown', 1, v => v + ' sn'))
      + row('Metin-dışı öğeler duraklaması', step('mediaPause', 1, v => v + ' sn'), 'Görüntüler, videolar, tablolar. 0 = atla.')
      + h('Titreme')
      + row('Titreme', step('tremor', 1, v => v ? v : 'Kapalı'), 'Titreme, metin tanımasını artırabilen ileri düzey bir okuma modudur.')
      + h('Okumayı durdurmak için hareket')
      + stopOpt('tap', 'Dokun') + stopOpt('swipe', 'Dokun + Kaydır', 'Bu hareket, okumada kısa bir duraklama için kullanışlıdır.');
  }
  function bindTab() {
    const box = q('#aaBody');
    const redraw = () => { const t = box.scrollTop; renderTab(box); box.scrollTop = t; };
    box.addEventListener('click', e => {
      if (typeof aaTab === 'undefined' || aaTab !== 'speed') return;
      const b = e.target.closest('button'); if (!b) return;
      if (b.id === 'spStartBtn') { closeModals(); start(); return; }
      if (b.dataset.k) { save({ [b.dataset.k]: S[b.dataset.k] + Number(b.dataset.d) }); redraw(); return; }
      if (b.dataset.lang) { const k = b.dataset.lang; save({ wpmByLang: { ...S.wpmByLang, [k]: S.wpmByLang[k] + Number(b.dataset.d) } }); redraw(); return; }
      if (b.dataset.del) { const m = { ...S.wpmByLang }; delete m[b.dataset.del]; save({ wpmByLang: m }); redraw(); return; }
      if (b.dataset.tog) { save({ [b.dataset.tog]: !S[b.dataset.tog] }); redraw(); return; }
      if (b.dataset.color) { save({ color: b.dataset.color }); redraw(); return; }
      if (b.id === 'spAddLang') { q('#spAddBox').hidden = !q('#spAddBox').hidden; return; }
      if (b.id === 'spLangOk') { const k = q('#spLangSel').value; if (k) { save({ wpmByLang: { ...S.wpmByLang, [k]: 200 } }); redraw(); } return; }
      if (b.id === 'spAddColor') { q('#spColorIn').click(); }
    });
    box.addEventListener('input', e => {
      if (typeof aaTab === 'undefined' || aaTab !== 'speed') return;
      const r = e.target.closest('[data-rng]');
      if (r) { const v = Number(r.value); save({ [r.dataset.rng]: v }); const out = r.parentElement.querySelector('b'); if (out) out.textContent = r.dataset.rng === 'chunk' ? S.chunk : S[r.dataset.rng] + '%'; }
    });
    box.addEventListener('change', e => {
      if (typeof aaTab === 'undefined' || aaTab !== 'speed') return;
      const t = e.target;
      if (t.dataset && t.dataset.sel === 'mode') { setMode(t.value); redraw(); return; }
      if (t.dataset && t.dataset.sel === 'font') { save({ font: t.value }); return; }
      if (t.name === 'spStop') { save({ stop: t.value }); return; }
      if (t.id === 'spColorIn') {
        const c = t.value.toLowerCase();
        if (!SPD.COLORS.includes(c) && !S.customColors.includes(c)) save({ customColors: [...S.customColors, c].slice(-6), color: c }); else save({ color: c });
        redraw();
      }
    });
  }
  bindTab();

  /* ---------- Kancalar (app.js) ---------- */
  function onBookOpen() {
    st.bookId = cur ? cur.id : null; st.words = null; st.suffix = null; secCache = null; st.resume = null;
    try { st.lang = fv ? fv.bookLang() : ''; } catch { st.lang = ''; }
    applyStyle(); refresh();
    if (S.mode === 'speed') ensureCounts();
  }
  function onBookClose() {
    st.gen++; st.tok++; clearTimeout(st.tim); st.playing = false; st.cd = false; st.loading = false; st.held = false; layer.hidden = true;
    clearMark();
    st.resume = null; st.words = null; st.suffix = null; secCache = null; st.bookId = null;
    document.body.classList.remove('spMode', 'spPlaying');
    sheet.hidden = true;
  }
  function onRelocate() {
    if (!st.playing && Date.now() > st.navUntil && (st.resume || st.marked)) clearResume(); // kullanıcı sayfayı kendisi çevirdi
    if (S.mode === 'speed') scheduleRemaining();
  }
  function menuToggle() {
    if (!cur) { toast('Önce bir kitap aç'); return; }
    setMode(S.mode === 'speed' ? 'normal' : 'speed');
    toast(S.mode === 'speed' ? 'Hızlı Okuma modu açık: ▶ ile başlat' : 'Normal okuma modu');
  }

  window.SpeedUI = {
    onBookOpen, onBookClose, onRelocate, onBookDeleted(id) { try { localStorage.removeItem('varak.spw.' + id); } catch {} }, menuToggle, renderTab, start, stop, openSheet, setMode,
    settings: () => S, save,
    onEsc() { if (st.playing) { stop(); return true; } return false; },
    blocksKeys: () => st.playing,
    modeLabel: () => (S.mode === 'speed' ? 'Okuma modu: Hızlı' : 'Okuma modu: Normal'),
  };
  applyStyle();
})();
