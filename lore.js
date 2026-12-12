(() => {
  'use strict';

  const C = window.VarakLoreCore;
  const $ = s => document.querySelector(s);
  const esc = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const host = () => window.VarakLoreHost;

  const state = {
    tab: 'chars',
    books: [],
    loreBook: null,
    sectionsByBook: {},
    chapterSeq: 1,
    entities: [],
    graphData: null,
    selectedEntity: null,
    entityFilter: 'all',
    entitySearch: '',
    graphFilter: 'all',
    graphFocusId: null,
    pathFromId: null,
    pathHighlight: null,
    selectedEdge: null,
    tlEntityId: '',
    tlSecondId: '',
    tlItems: [],
    askHistory: [],
    askBusy: false,
    worlds: null,
    worldPanel: false,
    wp: { mode: 'existing', name: '' },
    askAbort: null,
    askDepth: (() => { try { const v = localStorage.getItem('varak.loreDepth'); return v === 'auto' || v === 'deep' ? v : 'focused'; } catch { return 'focused'; } })(),
    pollTimer: null,
    vp: { x: 0, y: 0, s: 1 },
  };

  function apiCfg() {
    const h = host();
    return h ? h.getConn() : { url: '', token: '' };
  }

  async function apiFetch(path, opts = {}) {
    const { url, token } = apiCfg();
    if (!url) throw new Error('LORE sunucu adresi ayarlanmamış.');
    const headers = Object.assign({}, opts.headers || {});
    if (token) headers.Authorization = 'Bearer ' + token;
    const res = await fetch(url + path, { ...opts, headers });
    if (res.status === 401) throw new Error('LORE API anahtarı geçersiz (401).');
    if (!res.ok) {
      let detail = '';
      try { const j = await res.json(); detail = j.detail || j.message || j.error || ''; } catch {}
      throw new Error(detail || `LORE hatası (${res.status})`);
    }
    return res;
  }

  async function apiJson(path, opts) {
    const res = await apiFetch(path, opts);
    return res.json();
  }

  function bookIdOf(b) {
    return b ? (b.id || b.book_id || '') : '';
  }

  function bookStatusOf(b) {
    if (!b) return 'missing';
    const st = String(b.status || b.state || '').toLowerCase();
    const jst = String((b.job && b.job.state) || '').toLowerCase();
    const jstage = String((b.job && b.job.stage) || '').toLowerCase();
    if (st === 'ready' || st === 'graphed' || st === 'loaded' || st === 'complete' || st === 'completed'
        || b.ready === true || (jstage === 'ready' && jst === 'done')) return 'ready';
    if (jst === 'failed' || jst === 'paused' || st.includes('fail') || st === 'error') return 'failed';
    return st || 'processing';
  }

  function worldQs(b, extra = '') {
    const params = [];
    if (b && b.world) params.push(`world=${encodeURIComponent(b.world)}`);
    if (extra) params.push(extra);
    return params.length ? `?${params.join('&')}` : '';
  }

  function bookSectionsOf(b) {
    if (!b) return null;
    if (Array.isArray(b.sections) && b.sections.length) return b.sections;
    const bid = bookIdOf(b);
    const cached = bid ? state.sectionsByBook[bid] : null;
    return Array.isArray(cached) && cached.length ? cached : null;
  }

  function cachePositionSections(posData) {
    if (!posData || !Array.isArray(posData.books)) return;
    for (const b of posData.books) {
      if (b && b.id && Array.isArray(b.sections) && b.sections.length) {
        state.sectionsByBook[b.id] = b.sections;
      }
    }
  }

  async function ensureBookSections(loreBook) {
    const existing = bookSectionsOf(loreBook);
    if (existing) return existing;
    if (!loreBook || !loreBook.world) return null;
    try {
      const data = await apiJson('/api/reading-position' + worldQs(loreBook));
      cachePositionSections(data);
      return bookSectionsOf(loreBook);
    } catch {
      return null;
    }
  }

  function chunkBookId(cid) {
    const s = String(cid || '');
    const i = s.indexOf(':');
    return i > 0 ? s.slice(0, i) : '';
  }

  function chapterLabel(seq, short = false, bookId = null) {
    const curBid = bookIdOf(state.loreBook);
    const secs = bookId
      ? (state.sectionsByBook[bookId] || (bookId === curBid ? bookSectionsOf(state.loreBook) : null))
      : bookSectionsOf(state.loreBook);
    return C.formatChapterLabel(secs, seq, { short });
  }

  function curChapterLabel(short = false) {
    return chapterLabel(state.chapterSeq, short);
  }

  function computeChapter(loreBook) {
    const h = host();
    const cur = h && h.getCur();
    if (!cur) return 1;
    const secs = bookSectionsOf(loreBook);
    const enriched = secs ? Object.assign({}, loreBook, { sections: secs }) : loreBook;
    const tocItem = h && h.getTocItem ? h.getTocItem() : null;
    return C.chapterFromLocation(h.getToc(), h.getHref(), h.getPct ? h.getPct(cur) : cur.pct, enriched, tocItem);
  }

  async function syncReadingPosition() {
    if (!state.loreBook) return;
    const bid = bookIdOf(state.loreBook);
    if (!bid) return;
    await ensureBookSections(state.loreBook);
    state.chapterSeq = computeChapter(state.loreBook);
    try {
      const res = await apiFetch('/api/reading-position' + worldQs(state.loreBook), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true, book_id: bid, chapter: state.chapterSeq }),
      });
      try { cachePositionSections(await res.json()); } catch {}
    } catch {
      // Non-fatal: older/different LORE builds may accept query params directly
    }
  }

  async function refreshBookState() {
    const h = host();
    const cur = h && h.getCur();
    const data = await apiJson('/api/books');
    state.books = Array.isArray(data) ? data : (data.books || []);
    state.loreBook = cur ? C.matchLoreBook(cur, state.books) : null;
    if (state.loreBook && cur && !cur.loreBookId) {
      h.saveBookLoreId(cur.id, bookIdOf(state.loreBook)).catch(() => {});
    }
    if (state.loreBook && bookStatusOf(state.loreBook) === 'ready') {
      await ensureBookSections(state.loreBook);
      state.chapterSeq = computeChapter(state.loreBook);
      updateHeader();
      await syncReadingPosition();
      await loadEntities();
    } else {
      state.chapterSeq = computeChapter(state.loreBook);
      updateHeader();
    }
  }

  function updateHeader() {
    const h = host();
    const cur = h && h.getCur();
    if ($('#loreTitle')) $('#loreTitle').textContent = (cur && cur.title) || 'Lore Bilgi Ağı';
    if ($('#loreSub')) {
      if (!apiCfg().url) $('#loreSub').textContent = 'Bağlantı ayarlanmadı';
      else if (!state.loreBook) {
        const wb = cur && cur.series ? C.worldBadge(cur.series, cur.seriesIndex) : null;
        $('#loreSub').innerHTML = (wb ? `<span class="loreWorldPill" style="--wc:${wb.color}"><i></i>${esc(wb.label)}</span> ` : '') + 'Henüz Lore\'da işlenmedi';
      } else {
        const wb = C.worldBadge(state.loreBook.world || (cur && cur.series), state.loreBook.series_index || (cur && cur.seriesIndex));
        const pill = wb ? `<span class="loreWorldPill" style="--wc:${wb.color}"><i></i>${esc(wb.label)}</span> ` : '';
        if (bookStatusOf(state.loreBook) !== 'ready') $('#loreSub').innerHTML = `${pill}İşleniyor (${esc(state.loreBook.status || 'sırada')})…`;
        else {
          const nm = state.loreBook.world || '';
          const pb = nm ? `<button type="button" class="loreWorldPill lgWPillBtn" id="lgWorldBtn" style="--wc:${wb ? wb.color : '#6c4b9e'}" title="Dünyayı değiştir"><i></i>${esc(wb ? wb.label : nm)} ✎</button> ` : '';
          $('#loreSub').innerHTML = `${pb}🔒 ${esc(curChapterLabel())} sınırı`;
          const btn = $('#lgWorldBtn');
          if (btn) btn.onclick = () => { state.worldPanel = true; renderTab(); };
        }
      }
    }
  }

  async function loadEntities() {
    const bid = bookIdOf(state.loreBook);
    if (!bid) return;
    const data = await apiJson('/api/overview' + worldQs(state.loreBook, 'limit=120'));
    const nodes = Array.isArray(data) ? data : (data.nodes || data.entities || data.items || []);
    const edges = Array.isArray(data.edges) ? data.edges : (data.relations || data.links || []);
    const deg = new Map();
    for (const ed of edges) {
      const s = ed.source || ed.source_id || ed.from || ed.a;
      const t = ed.target || ed.target_id || ed.to || ed.b;
      if (s) deg.set(s, (deg.get(s) || 0) + 1);
      if (t) deg.set(t, (deg.get(t) || 0) + 1);
    }
    state.graphData = { nodes, edges };
    state.entities = nodes.map(e => {
      const id = e.id || e.entity_id;
      return {
        id,
        name: e.name || e.label || '',
        kind: e.kind || 'Person',
        meta: C.kindMeta(e.kind),
        mentions: Number(e.mentions || e.mention_count || e.count || 0),
        relations: Number(e.relations || e.relation_count || e.degree || deg.get(id) || 0),
        summary: e.summary || e.intro || '',
      };
    });
    if (!state.tlEntityId && state.entities.length) {
      const firstPerson = state.entities.find(e => e.meta.key === 'person') || state.entities[0];
      state.tlEntityId = firstPerson.id;
    }
  }

  async function loadGraph() {
    const bid = bookIdOf(state.loreBook);
    if (!bid) return;
    if (state.graphData && state.graphData.nodes && state.graphData.nodes.length) return;
    const raw = await apiJson('/api/overview' + worldQs(state.loreBook, 'limit=80'));
    const nodes = raw.nodes || raw.entities || [];
    const edges = raw.edges || raw.relations || raw.links || [];
    state.graphData = { nodes, edges };
  }

  /* ---------- Dünya seçici (yükleme ve taşıma ortak) ---------- */
  async function loadWorlds() {
    try {
      const w = await apiJson('/api/worlds');
      state.worlds = Array.isArray(w) ? w : [];
    } catch { state.worlds = state.worlds || []; }
    return state.worlds;
  }
  const sameName = (a, b) => String(a || '').trim().toLocaleLowerCase('tr') === String(b || '').trim().toLocaleLowerCase('tr');
  function findWorld(name) { return (state.worlds || []).find(w => sameName(w.name, name)) || null; }
  // Seçimi başlat: ad mevcut bir dünyaysa onu seç, yoksa "yeni dünya" olarak sakla.
  function presetPick(name) {
    const n = String(name || '').trim();
    const w = findWorld(n);
    state.wp = w ? { mode: 'existing', name: w.name } : { mode: 'new', name: n };
  }
  function worldPickerHtml(currentName) {
    const cards = (state.worlds || []).map(w => {
      const wb = C.worldBadge(w.name, null);
      const on = state.wp.mode === 'existing' && sameName(state.wp.name, w.name);
      const here = currentName && sameName(currentName, w.name);
      const n = (w.books || []).length;
      return `<button type="button" class="lgWCard${on ? ' on' : ''}" data-wname="${esc(w.name)}" style="--wc:${wb ? wb.color : '#6c4b9e'}">
        <i class="lgWDot"></i><span class="lgWTxt"><b>${esc(w.name)}</b><small>${n} kitap${here ? ' · şu an burada' : ''}</small></span><span class="lgWTick">✓</span></button>`;
    }).join('');
    const newOn = state.wp.mode === 'new';
    return `<div class="lgWList">${cards || '<p class="note">Henüz dünya yok; aşağıdan yenisini oluştur.</p>'}
      <label class="lgWCard lgWNew${newOn ? ' on' : ''}" id="lgWNewCard"><i class="lgWDot plus">＋</i>
        <span class="lgWTxt"><b>Yeni dünya</b><input id="lgWNewIn" type="text" placeholder="Dünya veya seri adı…" value="${newOn ? esc(state.wp.name) : ''}" autocomplete="off"></span><span class="lgWTick">✓</span></label></div>`;
  }
  function pickedWorldName() {
    return state.wp.mode === 'new' ? String(state.wp.name || '').trim() : state.wp.name;
  }
  function bindWorldPicker(root, currentName, onChange) {
    const redraw = () => { root.innerHTML = worldPickerHtml(currentName); bindWorldPicker(root, currentName, onChange); onChange(); };
    root.querySelectorAll('[data-wname]').forEach(b => (b.onclick = () => { state.wp = { mode: 'existing', name: b.dataset.wname }; redraw(); }));
    const inp = root.querySelector('#lgWNewIn');
    if (inp) {
      inp.onfocus = () => { if (state.wp.mode !== 'new') { state.wp = { mode: 'new', name: inp.value }; root.querySelectorAll('.lgWCard').forEach(c => c.classList.toggle('on', c.id === 'lgWNewCard')); onChange(); } };
      inp.oninput = () => { state.wp = { mode: 'new', name: inp.value }; root.querySelectorAll('.lgWCard').forEach(c => c.classList.toggle('on', c.id === 'lgWNewCard')); onChange(); };
    }
  }

  function renderWorldPanel() {
    const body = $('#loreBody');
    const cur = state.loreBook;
    const curName = (cur && cur.world) || '';
    presetPick(curName);
    body.innerHTML = `<div class="lgWPanel">
      <button type="button" class="lgWBack" id="lgWBack">← Geri</button>
      <h3>Kitabın dünyası</h3>
      <p class="note">Aynı dünyadaki kitaplar karakterleri ve ilişkileri paylaşır. Kitabı başka bir dünyaya taşıyabilirsin.</p>
      <div id="lgWHost"><p class="note">Dünyalar yükleniyor…</p></div>
      <p class="lgWWarn" id="lgWWarn" hidden>Taşıma kitabı yeni dünyaya yeniden yükler. Özetler sunucuda yeniden kurulur; birkaç dakika sürer ve biraz yapay zeka kotası harcayabilir.</p>
      <button type="button" class="primary lgWGo" id="lgWGo" disabled>Taşı</button>
    </div>`;
    const sync = () => {
      const name = pickedWorldName();
      const changed = name && !sameName(name, curName);
      const go = $('#lgWGo'); if (go) { go.disabled = !changed; go.textContent = changed ? `“${name}” dünyasına taşı` : 'Taşı'; }
      const w = $('#lgWWarn'); if (w) w.hidden = !changed;
    };
    $('#lgWBack').onclick = () => { state.worldPanel = false; renderTab(); };
    loadWorlds().then(() => {
      presetPick(curName);
      const hostEl = $('#lgWHost'); if (!hostEl) return;
      hostEl.innerHTML = worldPickerHtml(curName);
      bindWorldPicker(hostEl, curName, sync); sync();
    });
    $('#lgWGo').onclick = async () => {
      const name = pickedWorldName();
      if (!name || sameName(name, curName)) return;
      const exists = !!findWorld(name);
      const go = $('#lgWGo'); go.disabled = true; go.textContent = 'Taşınıyor…';
      try {
        const res = await apiFetch(`/api/books/${encodeURIComponent(bookIdOf(cur))}/move`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ world: name, create: !exists }),
        });
        const j = await res.json().catch(() => ({}));
        if (j && j.started === false) host().toast('Taşınacak bir şey yok');
        else host().toast('Taşıma başladı');
        state.worldPanel = false; state.graphData = null; state.worlds = null;
        await refreshBookState(); renderTab(); startPollingIfNeeded();
      } catch (e) {
        host().toast(e.message || 'Taşıma başarısız');
        go.disabled = false; go.textContent = `“${name}” dünyasına taşı`;
      }
    };
  }

  async function uploadCurrentBook(chosenWorld) {
    const h = host();
    const cur = h && h.getCur();
    if (!cur) return;
    const body = $('#loreBody');
    body.innerHTML = `<div class="loreEmpty"><div class="spin"></div><p><b>${esc(cur.title)}</b> Lore sunucusuna yükleniyor…</p></div>`;
    try {
      const buf = await h.getBookFile(cur.id);
      if (!buf) throw new Error('Kitap dosyası cihazda bulunamadı.');
      const blob = buf instanceof Blob ? buf : new Blob([buf], { type: 'application/epub+zip' });
      const fd = new FormData();
      const fname = (cur.filename || (cur.title || 'kitap').replace(/[^\w\s-]+/g, '') + '.epub');
      fd.append('file', blob, fname.endsWith('.epub') ? fname : fname + '.epub');
      const worldName = (chosenWorld || (cur.series || cur.title || '')).trim();
      if (worldName) fd.append('world', worldName);
      const res = await apiFetch('/api/books/upload', { method: 'POST', body: fd });
      const created = await res.json().catch(() => ({}));
      const newId = created.book_id || created.id;
      if (newId) await h.saveBookLoreId(cur.id, newId);
      h.toast('Kitap Lore işleme sırasına alındı');
      await refreshBookState();
      renderTab();
      startPollingIfNeeded();
    } catch (e) {
      h.toast(e.message || 'Yükleme başarısız');
      renderTab();
    }
  }

  function startPollingIfNeeded() {
    if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
    if (!state.loreBook || bookStatusOf(state.loreBook) === 'ready' || bookStatusOf(state.loreBook) === 'failed') return;
    state.pollTimer = setInterval(async () => {
      if ($('#mLore').hidden) { clearInterval(state.pollTimer); state.pollTimer = null; return; }
      try {
        await refreshBookState();
        if (state.loreBook && bookStatusOf(state.loreBook) === 'ready') {
          clearInterval(state.pollTimer); state.pollTimer = null;
          host().toast('Lore analizi tamamlandı ✓');
          renderTab();
        } else {
          updateHeader();
        }
      } catch {}
    }, 6000);
  }

  function renderMissingOrProcessing() {
    const body = $('#loreBody');
    const h = host();
    const cur = h && h.getCur();
    if (!apiCfg().url) {
      body.innerHTML = `<div class="loreEmpty">
        <h3>LORE sunucusu bağlı değil</h3>
        <p class="note">Karakterleri, ilişki ağını, kronolojiyi ve spoiler'sız soru-cevap özelliğini kullanmak için Bağlantı ayarlarından LORE adresini ve anahtarını gir.</p>
        <button type="button" id="loreGoConn" class="primary">Bağlantı Ayarlarını Aç</button>
      </div>`;
      $('#loreGoConn').onclick = () => { h.closeModals(); h.openConnModal(); };
      return true;
    }
    if (!state.loreBook) {
      const defWorld = (cur && (cur.series || cur.title)) || '';
      body.innerHTML = `<div class="loreEmpty">
        <h3>${esc((cur && cur.title) || 'Bu kitap')} henüz Lore'da yok</h3>
        <p class="note">Kitabı sunucundaki Lore servisine gönder; karakterler, ilişki ağı ve kronoloji otomatik çıkarılsın.</p>
        <div id="loreSeriesHint" class="loreSeriesBox"><span class="note">Seri / dünya kontrol ediliyor…</span></div>
        <div class="loreWorldPick">
          <label class="note">Hangi dünyaya eklensin? (aynı dünyadaki kitaplar karakterleri paylaşır)</label>
          <div id="lgWHost"><p class="note">Dünyalar yükleniyor…</p></div>
        </div>
        <button type="button" id="loreUploadBtn" class="primary">Lore'da İşle</button>
      </div>`;
      const paint = () => {
        const hostEl = $('#lgWHost'); if (!hostEl) return;
        hostEl.innerHTML = worldPickerHtml('');
        bindWorldPicker(hostEl, '', () => { const b = $('#loreUploadBtn'); if (b) b.disabled = !pickedWorldName(); });
        const b = $('#loreUploadBtn'); if (b) b.disabled = !pickedWorldName();
      };
      presetPick(defWorld);
      loadWorlds().then(() => { presetPick(state.wp.name || defWorld); paint(); });
      $('#loreUploadBtn').onclick = () => uploadCurrentBook(pickedWorldName());
      if (cur && cur.title) {
        apiJson('/api/series-detect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: cur.title, author: cur.author || '' }),
        }).then(det => {
          const box = $('#loreSeriesHint');
          if (!box) return;
          if (det.suggested_world) { presetPick(det.suggested_world); paint(); }
          const wb = C.worldBadge(det.series || det.suggested_world, det.series_index);
          if (det.matched_existing) {
            box.innerHTML = `${wb ? `<span class="loreWorldPill" style="--wc:${wb.color}"><i></i>${esc(wb.label)}</span>` : ''} <b>Mevcut dünya eşleşti:</b> ${esc(det.reason || det.suggested_world)}`;
          } else if (det.series) {
            box.innerHTML = `${wb ? `<span class="loreWorldPill" style="--wc:${wb.color}"><i></i>${esc(wb.label)}</span>` : ''} ${esc(det.reason || `${det.series} serisi algılandı.`)}`;
          } else {
            box.innerHTML = `<span class="note">${esc(det.reason || 'Bağımsız kitap — kendi dünyasında açılacak.')}</span>`;
          }
        }).catch(() => {
          const box = $('#loreSeriesHint');
          if (box) box.hidden = true;
        });
      }
      return true;
    }
    const st = bookStatusOf(state.loreBook);
    if (st !== 'ready') {
      const job = state.loreBook.job || {};
      const done = Number(job.done || 0), total = Number(job.total || 0);
      const pctNum = total > 0 ? Math.round((done / total) * 100) : (state.loreBook.progress != null ? Math.round(Number(state.loreBook.progress) * (Number(state.loreBook.progress) <= 1 ? 100 : 1)) : null);
      const etaMin = job.plan && job.plan.seconds_left ? Math.max(1, Math.round(job.plan.seconds_left / 60)) : null;
      const stageTr = { extract: 'Metin analizi', load: 'Grafik oluşturma', disambiguate: 'İsim eşleştirme', beats: 'Olay akışı', codex: 'Özetler' }[job.stage] || (state.loreBook.status || st);
      const progLine = total > 0 ? `${stageTr}: ${done}/${total} parça (%${pctNum})${etaMin ? ` · ~${etaMin} dk` : ''}` : `Durum: ${stageTr}`;
      const reason = job.stopped_reason ? `<p class="note" style="font-size:12px">${esc(job.stopped_reason)}</p>` : '';
      body.innerHTML = `<div class="loreEmpty">
        ${st === 'failed' ? '<h3>İşleme durakladı</h3>' : '<div class="spin"></div><h3>Kitap Lore\'da işleniyor…</h3>'}
        ${pctNum != null ? `<div class="pbar" style="width:100%;max-width:260px"><i style="transform:scaleX(${pctNum / 100})"></i></div>` : ''}
        <p class="note"><b>${esc(progLine)}</b></p>
        ${reason}
        <p class="note">İşlem arka planda sunucuda devam eder; uygulamayı kapatabilirsin. Tamamlanınca karakterler ve ilişki ağı otomatik açılır.</p>
        <div class="loreEmptyActs">
          <button type="button" id="loreRetryBtn" class="outline">Durumu Yenile</button>
          ${st === 'failed' || job.can_continue ? '<button type="button" id="loreContBtn" class="primary">Devam Ettir</button>' : ''}
        </div>
      </div>`;
      $('#loreRetryBtn').onclick = async () => { await refreshBookState(); renderTab(); };
      if ($('#loreContBtn')) $('#loreContBtn').onclick = async () => {
        try {
          await apiFetch(`/api/books/${encodeURIComponent(bookIdOf(state.loreBook))}/continue`, { method: 'POST' });
          h.toast('İşleme devam ettirildi');
          await refreshBookState(); renderTab(); startPollingIfNeeded();
        } catch (e) { h.toast(e.message); }
      };
      startPollingIfNeeded();
      return true;
    }
    return false;
  }

  /* ---------- Sekme 1: Kişiler & Varlıklar ---------- */
  function renderCharsTab() {
    const body = $('#loreBody');
    if (state.selectedEntity) { renderEntityDetail(state.selectedEntity); return; }

    const filters = [
      ['all', 'Tümü'],
      ['person', 'Kişiler'],
      ['place', 'Mekânlar'],
      ['group', 'Gruplar'],
    ];
    const q = C.normalizeTitle(state.entitySearch);
    const items = state.entities.filter(e => {
      if (state.entityFilter !== 'all' && e.meta.key !== state.entityFilter) return false;
      if (q && !C.normalizeTitle(e.name + ' ' + e.summary).includes(q)) return false;
      return true;
    });

    body.innerHTML = `
      <div class="loreToolbar">
        <input id="loreSearchIn" class="loreSearch" placeholder="Karakter, yer veya grup ara…" value="${esc(state.entitySearch)}">
        <div class="loreChips">
          ${filters.map(([k, l]) => `<button type="button" class="loreChip${state.entityFilter === k ? ' on' : ''}" data-ef="${k}">${l}</button>`).join('')}
        </div>
      </div>
      <div class="loreList" id="loreCharList">
        ${items.length ? items.map(e => `
          <button type="button" class="loreRow" data-eid="${esc(e.id)}">
            <span class="loreBadge loreK-${esc(e.meta.key)}">${esc(e.meta.label[0])}</span>
            <span class="loreRowMain">
              <b>${esc(e.name)}</b>
              <small>${esc(e.meta.label)}${e.relations ? ` · ${e.relations} ilişki` : ''}${e.mentions ? ` · ${e.mentions} geçiş` : ''}</small>
            </span>
            <span class="loreRowArrow">›</span>
          </button>
        `).join('') : '<p class="note">Bu bölüm sınırına kadar eşleşen varlık bulunamadı.</p>'}
      </div>
      <div class="loreSpoilerBar">🔒 ${esc(curChapterLabel())} sonrası gizlendi</div>
    `;

    $('#loreSearchIn').oninput = e => { state.entitySearch = e.target.value; renderCharsTab(); };
    body.querySelectorAll('[data-ef]').forEach(b => (b.onclick = () => { state.entityFilter = b.dataset.ef; renderCharsTab(); }));
    body.querySelectorAll('[data-eid]').forEach(b => (b.onclick = () => openEntityDetail(b.dataset.eid)));
  }

  async function openEntityDetail(entityId) {
    const ent = state.entities.find(e => e.id === entityId) || { id: entityId, name: 'Varlık', kind: 'Person', meta: C.kindMeta('Person') };
    state.selectedEntity = ent;
    const body = $('#loreBody');
    body.innerHTML = `<div class="loreEmpty"><div class="spin"></div><p>${esc(ent.name)} yükleniyor…</p></div>`;
    const qs = worldQs(state.loreBook);
    const [profRes, introRes, relRes, tlRes] = await Promise.allSettled([
      apiJson(`/api/entity/${encodeURIComponent(entityId)}/profile` + qs),
      apiJson(`/api/entity/${encodeURIComponent(entityId)}/intro` + qs),
      apiJson(`/api/entity/${encodeURIComponent(entityId)}/relations` + qs),
      apiJson(`/api/entity/${encodeURIComponent(entityId)}/timeline` + qs),
    ]);
    const prof = profRes.status === 'fulfilled' ? profRes.value : {};
    const intro = introRes.status === 'fulfilled' ? introRes.value : {};
    const relRaw = relRes.status === 'fulfilled' ? relRes.value : {};
    const rels = Array.isArray(relRaw) ? relRaw : (relRaw.relations || relRaw.edges || []);
    const tlRaw = tlRes.status === 'fulfilled' ? tlRes.value : {};
    const tl = Array.isArray(tlRaw) ? tlRaw : (tlRaw.beats || tlRaw.events || tlRaw.timeline || tlRaw.items || []);
    state.selectedEntity = { ...ent, prof, intro, rels, tl };
    renderEntityDetail(state.selectedEntity);
  }

  function normRelation(r) {
    const other = (r.other && typeof r.other === 'object') ? r.other : null;
    const otherName = (other && other.name) || r.other_name || r.target_name || r.target || r.source_name || r.name || '';
    const otherId = (other && other.id) || r.other_id || r.target_id || r.entity_id || '';
    const p0 = (Array.isArray(r.predicates) && r.predicates[0]) || null;
    const rawPred = (p0 && p0.predicate) || r.predicate || r.relation || r.label || '';
    const predRaw = (p0 && p0.predicate_raw) || r.predicate_raw || '';
    const evObj = Array.isArray(r.evidence) ? (r.evidence[0] || null) : (r.evidence && typeof r.evidence === 'object' ? r.evidence : null);
    const quote = evObj ? (evObj.quote || evObj.text || '') : (typeof r.evidence === 'string' ? r.evidence : '');
    const ch = (evObj && (evObj.chapter_seq || evObj.chapter)) || r.chapter_seq || r.chapter || '';
    const cid = (evObj && (evObj.chunk_id || evObj.passage_id)) || r.chunk_id || r.passage_id || '';
    const bookId = (evObj && evObj.book_id) || r.book_id || chunkBookId(cid);
    return { otherName, otherId, pred: C.formatPredicateTr(rawPred, predRaw), rawPred, predRaw, quote, ch, cid, bookId };
  }

  function renderEntityDetail(ent) {
    const body = $('#loreBody');
    const summary = (ent.intro && ent.intro.intro)
      || (ent.prof && (ent.prof.summary || ent.prof.intro || ent.prof.description))
      || ent.summary
      || 'Bu bölüm sınırına kadar özet yok.';
    const isFallbackIntro = Boolean(
      (ent.intro && ent.intro.intro && ent.intro.source === 'fallback')
      || (!(ent.intro && ent.intro.intro) && ent.prof && ent.prof.intro && ent.prof.intro_source === 'fallback')
    );
    const aliases = (ent.prof && ent.prof.aliases) || [];
    const rels = ent.rels || [];
    const tl = (ent.tl || []).slice(0, 6);

    body.innerHTML = `
      <div class="loreDetailHead">
        <button type="button" id="loreDetBack" class="outline sm">← Listeye dön</button>
        <div class="loreDetailActs">
          <button type="button" id="loreDetGraph" class="outline sm">Ağda odakla</button>
          <button type="button" id="loreDetTl" class="outline sm">Kronoloji</button>
        </div>
      </div>
      <div class="loreProfileCard">
        <div class="loreProfileTop">
          <span class="loreBadge lg loreK-${esc(ent.meta.key)}">${esc(ent.meta.label[0])}</span>
          <div>
            <h3>${esc(ent.name)}</h3>
            <small>${esc(ent.meta.label)}${aliases.length ? ' · ' + esc(aliases.slice(0, 4).join(', ')) : ''}</small>
          </div>
        </div>
        <p class="loreSummary">${esc(summary)}</p>
        ${isFallbackIntro ? '<p class="loreFallbackNote">⚠ Yapay zeka özeti şu an üretilemedi (kota/limit) — ham kayıt özeti gösteriliyor.</p>' : ''}
      </div>
      <h4 class="loreSecTitle">İlişkiler (${rels.length})</h4>
      <div class="loreRelList">
        ${rels.length ? rels.slice(0, 20).map(raw => {
          const r = normRelation(raw);
          return `<div class="loreRelItem">
            <div class="loreRelTop">
              <button type="button" class="loreLink" data-jump-eid="${esc(r.otherId)}"><b>${esc(r.otherName)}</b></button>
              <span class="lorePred">${esc(r.pred)}</span>
              ${r.ch ? `<span class="loreChPill">${esc(chapterLabel(r.ch, true, r.bookId))}</span>` : ''}
            </div>
            ${r.quote ? `<p class="loreQuote">“${esc(r.quote)}”</p>` : ''}
            ${r.cid ? `<button type="button" class="lorePassBtn" data-cid="${esc(r.cid)}">Pasajı gör</button>` : ''}
          </div>`;
        }).join('') : '<p class="note">Bu bölüm sınırına kadar kayıtlı ilişki yok.</p>'}
      </div>
      ${tl.length ? `<h4 class="loreSecTitle">Öne Çıkan Anlar</h4>
        <div class="loreMiniTl">
          ${tl.map(ev => {
            const evCh = ev.chapter_seq || ev.chapter;
            const evBid = ev.book_id || chunkBookId(ev.chunk_id || ev.passage_id);
            return `<div class="loreTlRow">
            ${evCh ? `<span class="loreChPill">${esc(chapterLabel(evCh, true, evBid))}</span>` : ''}
            <span>${esc(ev.quote || ev.summary || ev.text || ev.evidence || C.formatPredicateTr(ev.predicate, ev.predicate_raw))}</span>
          </div>`;
          }).join('')}
        </div>` : ''}
      <div id="lorePassBox"></div>
    `;

    $('#loreDetBack').onclick = () => { state.selectedEntity = null; renderCharsTab(); };
    $('#loreDetGraph').onclick = () => { state.graphFocusId = ent.id; switchTab('graph'); };
    $('#loreDetTl').onclick = () => { state.tlEntityId = ent.id; state.tlSecondId = ''; switchTab('timeline'); };
    body.querySelectorAll('[data-jump-eid]').forEach(b => (b.onclick = () => { if (b.dataset.jumpEid) openEntityDetail(b.dataset.jumpEid); }));
    bindPassageButtons(body);
  }

  /* ---------- Sekme 2: İnteraktif İlişki Ağı (SVG Graph) ---------- */
  // Düzen alanı, ekrandaki grafik kutusuyla aynı oranda olsun (dikey telefonda yatay alan boşa gitmesin).
  function graphDims() {
    const bw = Math.max(280, ($('#loreBody') || {}).clientWidth || 380) - 32;
    const bh = Math.max(320, Math.round((window.innerHeight || 800) * 0.58));
    const width = 1000, height = Math.round(width * bh / bw);
    return { width, height: Math.max(600, Math.min(2200, height)), maxNodes: 56, pad: 70 };
  }

  // Ağ özeti yalnız en çok bağlı ~80 kişiyi/yeri ve aralarındaki bağları getirir; odaktaki kişinin kendi
  // ilişkileri orada yoksa (ör. CERN gibi bir grup) Kişiler sekmesindeki gibi /relations'tan tamamlanır.
  async function enrichFocus(id) {
    state.focusRel = state.focusRel || {};
    if (state.focusRel[id] || !state.graphData) return;
    state.focusRel[id] = true;
    let relRaw;
    try { relRaw = await apiJson(`/api/entity/${encodeURIComponent(id)}/relations` + worldQs(state.loreBook)); } catch (e) { return; }
    const rels = (Array.isArray(relRaw) ? relRaw : (relRaw.relations || relRaw.edges || [])).map(normRelation);
    const nodes = state.graphData.nodes, edges = state.graphData.edges;
    const have = new Set(nodes.map(n => n.id || n.entity_id));
    const seen = new Set(edges.map(e => `${e.source || e.source_id}>${e.target || e.target_id}:${e.predicate || e.label || ''}`));
    for (const r of rels) {
      if (!r.otherId || r.otherId === id) continue;
      if (!have.has(r.otherId)) {
        const known = state.entities.find(x => x.id === r.otherId);
        nodes.push({ id: r.otherId, name: r.otherName || (known && known.name) || r.otherId, kind: (known && known.kind) || 'Person', mentions: 1 });
        have.add(r.otherId);
      }
      const k = `${id}>${r.otherId}:${r.rawPred}`;
      if (seen.has(k) || seen.has(`${r.otherId}>${id}:${r.rawPred}`)) continue;
      seen.add(k);
      edges.push({ source: id, target: r.otherId, predicate: r.rawPred, predicate_raw: r.predRaw, evidence: r.quote, chapter_seq: r.ch || null, chunk_id: r.cid || '', book_id: r.bookId || '' });
    }
    if (!have.has(id)) {
      const known = state.entities.find(x => x.id === id);
      if (known) nodes.push({ id, name: known.name, kind: known.kind, mentions: 1 });
    }
  }

  async function renderGraphTab() {
    const body = $('#loreBody');
    if (!state.graphData) {
      body.innerHTML = '<div class="loreEmpty"><div class="spin"></div><p>İlişki ağı hazırlanıyor…</p></div>';
      try { await loadGraph(); }
      catch (e) { body.innerHTML = `<div class="loreEmpty"><p class="note">${esc(e.message)}</p></div>`; return; }
    }

    if (state.graphFocusId) await enrichFocus(state.graphFocusId);
    let rawNodes = state.graphData.nodes || [];
    let rawEdges = state.graphData.edges || [];
    if (state.graphFilter === 'person') {
      const personIds = new Set(rawNodes.filter(n => C.kindMeta(n.kind).key === 'person').map(n => n.id || n.entity_id));
      rawNodes = rawNodes.filter(n => personIds.has(n.id || n.entity_id));
      rawEdges = rawEdges.filter(e => personIds.has(e.source || e.source_id) && personIds.has(e.target || e.target_id));
    }
    if (state.graphFocusId) {
      const nbrs = new Set([state.graphFocusId]);
      for (const e of rawEdges) {
        const s = e.source || e.source_id, t = e.target || e.target_id;
        if (s === state.graphFocusId) nbrs.add(t);
        if (t === state.graphFocusId) nbrs.add(s);
      }
      rawNodes = rawNodes.filter(n => nbrs.has(n.id || n.entity_id));
      rawEdges = rawEdges.filter(e => nbrs.has(e.source || e.source_id) && nbrs.has(e.target || e.target_id));
    }

    const laid = C.layoutGraph(rawNodes, rawEdges, graphDims());
    // Bölüm kaydırıcısı: yerleşim sabit kalır, seçilen bölümden sonraki ilişkiler ve yalnız onlara bağlı kişiler gizlenir.
    const maxCh = Math.max(1, Number(state.chapterSeq) || 1);
    const chNow = Math.min(maxCh, Math.max(1, Number(state.graphChapter) || maxCh));
    const hasChData = laid.edges.some(e => e.chapter_seq);
    const edgeOk = e => !hasChData || !e.chapter_seq || Number(e.chapter_seq) <= chNow;
    const visEdges = new Set(); const visNodes = new Set();
    laid.edges.forEach((e, i) => { if (edgeOk(e)) { visEdges.add(i); visNodes.add(e.source); visNodes.add(e.target); } });
    if (state.graphFocusId) visNodes.add(state.graphFocusId);
    if (state.pathFromId) visNodes.add(state.pathFromId);
    const nodeVisible = id => !hasChData || chNow >= maxCh || visNodes.has(id);
    const byId = new Map(laid.nodes.map(n => [n.id, n]));
    const pathNodes = new Set((state.pathHighlight && state.pathHighlight.nodeIds) || []);
    const pathEdgeKeys = new Set((state.pathHighlight && state.pathHighlight.edgeKeys) || []);

    const focusEnt = state.graphFocusId ? byId.get(state.graphFocusId) : null;
    const pathFromEnt = state.pathFromId ? (byId.get(state.pathFromId) || state.entities.find(e => e.id === state.pathFromId)) : null;

    const svgEdges = laid.edges.map((e, idx) => {
      const a = byId.get(e.source), b = byId.get(e.target);
      if (!a || !b || !visEdges.has(idx)) return '';
      const key1 = `${e.source}->${e.target}`, key2 = `${e.target}->${e.source}`;
      const onPath = pathEdgeKeys.has(key1) || pathEdgeKeys.has(key2);
      const dimmed = pathNodes.size && !onPath;
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const showLbl = onPath || !!state.graphFocusId;
      return `<g class="lgEdge lgRel-${C.relGroup(e.predicate)}${onPath ? ' onPath' : ''}${dimmed ? ' dim' : ''}" data-eidx="${idx}">
        <line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="lgLine"/>
        <line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="lgHit"/>
        ${showLbl ? `<text x="${mx}" y="${my - 4}" class="lgEdgeLbl">${esc(e.label)}</text>` : ''}
      </g>`;
    }).join('');

    const svgNodes = laid.nodes.map(n => {
      if (!nodeVisible(n.id)) return '';
      const onPath = pathNodes.has(n.id);
      const isFocus = n.id === state.graphFocusId || n.id === state.pathFromId;
      const dimmed = pathNodes.size && !onPath;
      let shapeSvg = `<circle cx="${n.x}" cy="${n.y}" r="${n.r}"/>`;
      if (n.meta.shape === 'square') shapeSvg = `<rect x="${n.x - n.r}" y="${n.y - n.r}" width="${n.r * 2}" height="${n.r * 2}" rx="4"/>`;
      else if (n.meta.shape === 'hex') {
        const pts = Array.from({ length: 6 }, (_, i) => {
          const ang = (Math.PI / 3) * i - Math.PI / 6;
          return `${(n.x + Math.cos(ang) * n.r).toFixed(1)},${(n.y + Math.sin(ang) * n.r).toFixed(1)}`;
        }).join(' ');
        shapeSvg = `<polygon points="${pts}"/>`;
      } else if (n.meta.shape === 'diamond') {
        shapeSvg = `<polygon points="${n.x},${n.y - n.r} ${n.x + n.r},${n.y} ${n.x},${n.y + n.r} ${n.x - n.r},${n.y}"/>`;
      }
      return `<g class="lgNode loreK-${esc(n.meta.key)}${isFocus ? ' focus' : ''}${onPath ? ' onPath' : ''}${dimmed ? ' dim' : ''}" data-nid="${esc(n.id)}">
        ${shapeSvg}
        <text x="${n.x}" y="${n.y + n.r + 13}" class="lgLbl">${esc(n.name)}</text>
      </g>`;
    }).join('');

    body.innerHTML = `
      <div class="loreGraphBar">
        <div class="loreChips">
          <button type="button" class="loreChip${state.graphFilter === 'all' ? ' on' : ''}" data-gf="all">Tümü</button>
          <button type="button" class="loreChip${state.graphFilter === 'person' ? ' on' : ''}" data-gf="person">Kişiler</button>
          ${state.graphFocusId ? '<button type="button" class="loreChip on" id="lgClearFocus">Odak: ' + esc(focusEnt ? focusEnt.name : 'Seçili') + ' ✕</button>' : ''}
        </div>
        <div class="loreZoomBtns">
          <button type="button" id="lgZoomIn" class="outline sm">+</button>
          <button type="button" id="lgZoomOut" class="outline sm">−</button>
          <button type="button" id="lgZoomReset" class="outline sm">Sıfırla</button>
          <small class="lgTwoHint">2 parmak: gez / yakınlaştır</small>
        </div>
      </div>
      ${hasChData && maxCh > 1 ? `<div class="lgChapter">
        <label for="lgChSlider">Sınır: <b id="lgChVal">${esc(chapterLabel(chNow))}</b> <small>(en fazla ${esc(chapterLabel(maxCh))})</small></label>
        <input id="lgChSlider" type="range" min="1" max="${maxCh}" step="1" value="${chNow}">
      </div>` : ''}
      <div class="loreGraphFind">
        <input id="lgFind" class="loreSearch" placeholder="Ağda kişi ara…" autocomplete="off" value="${esc(state.graphFind || '')}">
        <div id="lgFindRes" class="lgFindRes"></div>
      </div>
      ${state.pathFromId ? `<div class="lorePathBanner">
        <span><b>${esc(pathFromEnt ? pathFromEnt.name : '')}</b> ile bağ kurmak için ikinci bir kişiye dokun…</span>
        <button type="button" id="lgCancelPath" class="outline sm">İptal</button>
      </div>` : ''}
      ${state.pathHighlight ? `<div class="lorePathBanner ok">
        <span><b>Bağ zinciri:</b> ${esc(state.pathHighlight.summary)}</span>
        <button type="button" id="lgClearPath" class="outline sm">Temizle</button>
      </div>` : ''}
      <div class="loreGraphWrap" id="loreGraphWrap">
        ${laid.nodes.length ? `<svg id="loreSvg" viewBox="0 0 ${laid.width} ${laid.height}" role="img" aria-label="Karakter ve ilişki ağı">
          <g id="loreSvgPort" transform="translate(${state.vp.x} ${state.vp.y}) scale(${state.vp.s})">
            ${svgEdges}
            ${svgNodes}
          </g>
        </svg>` : '<div class="loreEmpty"><p class="note">Bu bölüm sınırına kadar grafik verisi yok.</p></div>'}
      </div>
      ${state.graphFocusId && !laid.edges.length ? '<p class="note" style="margin:8px 2px">Bu varlık için okuduğun bölüme kadar kayıtlı bir ilişki bulunamadı. LORE ilişkileri en çok kişiler arasında çıkarır; gruplar ve yerler için az olabilir.</p>' : ''}
      <div class="lgLegend">${Object.keys(C.REL_GROUPS).concat('other').map(k => `<span class="lgLegItem"><i class="lgSw lgRel-${k}"></i>${k === 'other' ? 'Diğer' : esc(C.REL_GROUPS[k].label)}</span>`).join('')}</div>
      <div id="loreGraphInspector" class="loreInspector">
        ${renderGraphInspectorHtml(focusEnt, state.selectedEdge)}
      </div>
    `;

    body.querySelectorAll('[data-gf]').forEach(b => (b.onclick = () => { state.graphFilter = b.dataset.gf; state.selectedEdge = null; renderGraphTab(); }));
    const chSl = $('#lgChSlider');
    if (chSl) {
      chSl.oninput = () => { const v = $('#lgChVal'); if (v) v.textContent = chapterLabel(Number(chSl.value)); };
      chSl.onchange = () => { state.graphChapter = Number(chSl.value); renderGraphTab(); };
    }
    const findIn = $('#lgFind'), findRes = $('#lgFindRes');
    if (findIn) {
      const doFind = () => {
        state.graphFind = findIn.value;
        const q = C.normalizeTitle(findIn.value);
        if (!q) { findRes.innerHTML = ''; return; }
        const hits = (state.graphData.nodes || []).filter(n => C.normalizeTitle(n.name || n.label || '').includes(q)).slice(0, 6);
        findRes.innerHTML = hits.length
          ? hits.map(n => `<button type="button" class="loreChip" data-fid="${esc(n.id || n.entity_id)}">${esc(n.name || n.label)}</button>`).join('')
          : '<span class="note">Eşleşme yok</span>';
        findRes.querySelectorAll('[data-fid]').forEach(b => (b.onclick = () => { state.graphFocusId = b.dataset.fid; state.graphFind = ''; state.selectedEdge = null; state.vp = { x: 0, y: 0, s: 1 }; renderGraphTab(); }));
      };
      findIn.oninput = doFind;
      if (findIn.value) doFind();
    }
    if ($('#lgClearFocus')) $('#lgClearFocus').onclick = () => { state.graphFocusId = null; state.selectedEdge = null; renderGraphTab(); };
    if ($('#lgCancelPath')) $('#lgCancelPath').onclick = () => { state.pathFromId = null; renderGraphTab(); };
    if ($('#lgClearPath')) $('#lgClearPath').onclick = () => { state.pathHighlight = null; renderGraphTab(); };

    // Etiketler ekran boyutunda sabit kalır; çakışanlar (önemli düğümler öncelikli) gizlenir, yakınlaştıkça açılır.
    const fitLabels = () => {
      const svgEl = $('#loreSvg'); if (!svgEl) return;
      const rect = svgEl.getBoundingClientRect();
      const k = Math.min(rect.width / laid.width, rect.height / laid.height) || 1;
      const sc = k * state.vp.s;
      const placed = [];
      svgEl.querySelectorAll('.lgEdgeLbl').forEach(t => { t.style.fontSize = (10.5 / sc).toFixed(2) + 'px'; t.style.strokeWidth = (3 / sc).toFixed(2) + 'px'; });
      const hit = (r) => placed.some(p => r.x < p.x + p.w && r.x + r.w > p.x && r.y < p.y + p.h && r.y + r.h > p.y);
      const nodesPx = laid.nodes.map(n => ({ x: (n.x * state.vp.s + state.vp.x) * k, y: (n.y * state.vp.s + state.vp.y) * k, r: n.r * sc }));
      laid.nodes.forEach((n, i) => {
        const g = svgEl.querySelector(`.lgNode[data-nid="${CSS.escape(n.id)}"]`); if (!g) return;
        const t = g.querySelector('.lgLbl'); if (!t) return;
        const p = nodesPx[i];
        const w = n.name.length * 6.3 + 6, h = 15;
        const must = n.id === state.graphFocusId || n.id === state.pathFromId || pathNodes.has(n.id);
        const cx0 = Math.max(4, Math.min(rect.width - w - 4, p.x - w / 2));
        const tries = [[cx0, p.y + p.r + 2, 'b'], [cx0, p.y - p.r - h - 2, 't']];
        let pick = null;
        for (const [x, y, side] of tries) { const r = { x, y, w, h }; if (!hit(r)) { pick = { r, side }; break; } }
        if (!pick && must) pick = { r: { x: tries[0][0], y: tries[0][1], w, h }, side: 'b' };
        if (!pick) { t.style.display = 'none'; return; }
        placed.push(pick.r);
        t.style.display = '';
        t.style.fontSize = (11.5 / sc).toFixed(2) + 'px';
        t.style.strokeWidth = (3 / sc).toFixed(2) + 'px';
        t.setAttribute('x', (n.x + ((pick.r.x + w / 2) - p.x) / sc).toFixed(1));
        t.setAttribute('y', pick.side === 'b' ? n.y + n.r + 12 / sc : n.y - n.r - 4 / sc);
      });
    };
    const applyVp = () => {
      const p = $('#loreSvgPort');
      if (p) p.setAttribute('transform', `translate(${state.vp.x} ${state.vp.y}) scale(${state.vp.s})`);
      fitLabels();
    };
    $('#lgZoomIn').onclick = () => { state.vp.s = Math.min(6, state.vp.s * 1.35); applyVp(); };
    $('#lgZoomOut').onclick = () => { state.vp.s = Math.max(0.5, state.vp.s / 1.35); applyVp(); };
    $('#lgZoomReset').onclick = () => { state.vp = { x: 0, y: 0, s: 1 }; applyVp(); };

    // Kaydırma + iki parmakla yakınlaştırma + tekerlek
    const svg = $('#loreSvg');
    if (svg) {
      const ptrs = new Map();
      let drag = null, pinch = null, mid = null;
      const zoomAt = (factor, cx, cy) => {
        const rect = svg.getBoundingClientRect();
        const k = Math.min(rect.width / laid.width, rect.height / laid.height) || 1;
        const ux = (cx - rect.left) / k, uy = (cy - rect.top) / k;
        const ns = Math.max(0.5, Math.min(6, state.vp.s * factor)), f = ns / state.vp.s;
        state.vp.x = ux - (ux - state.vp.x) * f; state.vp.y = uy - (uy - state.vp.y) * f; state.vp.s = ns;
        applyVp();
      };
      svg.onwheel = e => { e.preventDefault(); zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY); };
      svg.onpointerdown = e => {
        ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; drag = null; return; }
        if (e.pointerType === 'touch') return;   // tek parmak sayfayı kaydırır; grafikte gezmek için iki parmak
        if (e.target.closest('.lgNode,.lgEdge')) return;
        drag = { x: e.clientX, y: e.clientY, vx: state.vp.x, vy: state.vp.y };
        svg.setPointerCapture(e.pointerId);
      };
      svg.onpointermove = e => {
        if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (ptrs.size === 2 && pinch) {
          const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
          const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          if (mid) {
            const rect = svg.getBoundingClientRect();
            const k = Math.min(rect.width / laid.width, rect.height / laid.height) || 1;
            state.vp.x += (m.x - mid.x) / k; state.vp.y += (m.y - mid.y) / k;
          }
          mid = m;
          zoomAt(d / pinch, m.x, m.y); pinch = d; return;
        }
        if (!drag) return;
        const rect = svg.getBoundingClientRect();
        const k = Math.min(rect.width / laid.width, rect.height / laid.height) || 1;
        state.vp.x = drag.vx + (e.clientX - drag.x) / k;
        state.vp.y = drag.vy + (e.clientY - drag.y) / k;
        applyVp();
      };
      svg.onpointerup = svg.onpointercancel = e => { ptrs.delete(e.pointerId); if (ptrs.size < 2) { pinch = null; mid = null; } drag = null; };
      requestAnimationFrame(fitLabels);

      svg.querySelectorAll('.lgNode').forEach(g => {
        g.onclick = async () => {
          const nid = g.dataset.nid;
          if (state.pathFromId && state.pathFromId !== nid) {
            await findShortestPath(state.pathFromId, nid);
            return;
          }
          state.graphFocusId = nid;
          state.selectedEdge = null;
          renderGraphTab();
        };
      });
      svg.querySelectorAll('.lgEdge').forEach(g => {
        g.onclick = () => {
          state.selectedEdge = laid.edges[Number(g.dataset.eidx)] || null;
          const insp = $('#loreGraphInspector');
          if (insp) {
            insp.innerHTML = renderGraphInspectorHtml(focusEnt, state.selectedEdge);
            bindGraphInspectorEvents(insp, byId);
          }
        };
      });
    }
    bindGraphInspectorEvents($('#loreGraphInspector'), byId);
  }

  function renderGraphInspectorHtml(focusEnt, edge) {
    if (edge) {
      return `<div class="loreInspCard">
        <div class="loreInspTop">
          <b>${esc(edge.label)}</b>
          ${edge.chapter_seq ? `<span class="loreChPill">${esc(chapterLabel(edge.chapter_seq, true, edge.book_id || chunkBookId(edge.chunk_id)))}</span>` : ''}
        </div>
        ${edge.evidence ? `<p class="loreQuote">“${esc(edge.evidence)}”</p>` : ''}
        ${edge.chunk_id ? `<button type="button" class="lorePassBtn" data-cid="${esc(edge.chunk_id)}">Pasajı gör</button>` : ''}
        <div id="lorePassBox"></div>
      </div>`;
    }
    if (focusEnt) {
      return `<div class="loreInspCard">
        <div class="loreInspTop">
          <div><b>${esc(focusEnt.name)}</b> <small>(${esc(focusEnt.meta.label)} · ${focusEnt.degree} bağ)</small></div>
          <div class="loreInspActs">
            <button type="button" class="outline sm" data-insp-prof="${esc(focusEnt.id)}">Profil</button>
            <button type="button" class="primary sm" data-insp-path="${esc(focusEnt.id)}">Bağ Bul</button>
          </div>
        </div>
      </div>`;
    }
    return `<p class="note" style="margin:4px 0">Bir kişiye dokunarak çevresine odaklanabilir, bir çizgiye dokunarak pasajı okuyabilirsin. (● Kişi · ■ Mekân · ⬡ Grup)</p>`;
  }

  function bindGraphInspectorEvents(container) {
    if (!container) return;
    const pBtn = container.querySelector('[data-insp-prof]');
    if (pBtn) pBtn.onclick = () => { switchTab('chars'); openEntityDetail(pBtn.dataset.inspProf); };
    const pathBtn = container.querySelector('[data-insp-path]');
    if (pathBtn) pathBtn.onclick = () => { state.pathFromId = pathBtn.dataset.inspPath; state.pathHighlight = null; renderGraphTab(); };
    bindPassageButtons(container);
  }

  async function findShortestPath(fromId, toId) {
    const bid = bookIdOf(state.loreBook);
    state.pathFromId = null;
    try {
      const data = await apiJson(`/api/path${worldQs(state.loreBook, `a=${encodeURIComponent(fromId)}&b=${encodeURIComponent(toId)}`)}`);
      const nodes = data.nodes || data.path || [];
      const edges = data.edges || [];
      const nodeIds = nodes.map(n => (typeof n === 'string' ? n : (n.id || n.entity_id))).filter(Boolean);
      const edgeKeys = edges.map(e => `${e.source || e.source_id}->${e.target || e.target_id}`);
      const names = nodes.map(n => (typeof n === 'string' ? (state.entities.find(x => x.id === n)?.name || n) : (n.name || n.label || n.id)));
      if (!nodeIds.length) {
        host().toast('Bu bölüm sınırına kadar doğrudan bağ bulunamadı');
        state.pathHighlight = null;
      } else {
        state.pathHighlight = { nodeIds, edgeKeys, summary: names.join(' → ') };
      }
    } catch (e) {
      host().toast(e.message || 'Bağ araması başarısız');
    }
    renderGraphTab();
  }

  /* ---------- Sekme 3: Kronolojik Zaman Çizelgesi ---------- */
  async function renderTimelineTab() {
    const body = $('#loreBody');
    const entOpts = state.entities.map(e => `<option value="${esc(e.id)}"${e.id === state.tlEntityId ? ' selected' : ''}>${esc(e.name)} (${esc(e.meta.label)})</option>`).join('');
    const secondOpts = `<option value="">Tüm etkileşimler</option>` + state.entities
      .filter(e => e.id !== state.tlEntityId)
      .map(e => `<option value="${esc(e.id)}"${e.id === state.tlSecondId ? ' selected' : ''}>Sadece: ${esc(e.name)} ile</option>`).join('');

    body.innerHTML = `
      <div class="loreTlControls">
        <select id="loreTlSel1" aria-label="Karakter seç">${entOpts}</select>
        <select id="loreTlSel2" aria-label="İkinci kişi filtresi">${secondOpts}</select>
      </div>
      <div id="loreTlList"><div class="loreEmpty"><div class="spin"></div><p>Kronoloji yükleniyor…</p></div></div>
      <div class="loreSpoilerBar">── Şu an buradasın (${esc(curChapterLabel())}) ── 🔒 İlerisi kilitli</div>
    `;

    $('#loreTlSel1').onchange = e => { state.tlEntityId = e.target.value; state.tlSecondId = ''; renderTimelineTab(); };
    $('#loreTlSel2').onchange = e => { state.tlSecondId = e.target.value; renderTimelineItems(); };

    if (!state.tlEntityId) {
      $('#loreTlList').innerHTML = '<p class="note">Görüntülenecek karakter yok.</p>';
      return;
    }
    try {
      const raw = await apiJson(`/api/entity/${encodeURIComponent(state.tlEntityId)}/timeline${worldQs(state.loreBook)}`);
      state.tlItems = Array.isArray(raw) ? raw : (raw.beats || raw.events || raw.timeline || raw.items || []);
      renderTimelineItems();
    } catch (e) {
      $('#loreTlList').innerHTML = `<p class="note">${esc(e.message)}</p>`;
    }
  }

  function renderTimelineItems() {
    const box = $('#loreTlList');
    if (!box) return;
    const secondEnt = state.entities.find(e => e.id === state.tlSecondId);
    const items = C.filterDualTimeline(state.tlItems, state.tlSecondId, secondEnt ? secondEnt.name : '');
    if (!items.length) {
      box.innerHTML = '<p class="note">Bu filtreye uyan kronolojik olay bulunamadı.</p>';
      return;
    }
    box.innerHTML = `<div class="loreTimeline">
      ${items.map(ev => {
        const ch = ev.chapter_seq || ev.chapter || '';
        const bid = ev.book_id || chunkBookId(ev.chunk_id || ev.passage_id);
        const pred = ev.predicate ? C.formatPredicateTr(ev.predicate, ev.predicate_raw) : '';
        const other = ev.other_name || ev.target || (Array.isArray(ev.others) && ev.others.map(o => o.name).filter(Boolean).join(', ')) || '';
        const text = ev.quote || ev.summary || ev.text || ev.evidence || '';
        const cid = ev.chunk_id || ev.passage_id || '';
        return `<article class="loreTlCard">
          <div class="loreTlDot"></div>
          <div class="loreTlCardBody">
            <div class="loreTlMeta">
              ${ch ? `<span class="loreChPill">${esc(chapterLabel(ch, false, bid))}</span>` : ''}
              ${other ? `<b>${esc(other)}</b>` : ''}
              ${pred ? `<span class="lorePred">${esc(pred)}</span>` : ''}
            </div>
            ${text ? `<p>${esc(text)}</p>` : ''}
            ${cid ? `<button type="button" class="lorePassBtn" data-cid="${esc(cid)}">Pasajı gör</button>` : ''}
          </div>
        </article>`;
      }).join('')}
      <div id="lorePassBox"></div>
    </div>`;
    bindPassageButtons(box);
  }

  /* ---------- Sekme 4: Alıntılı, Spoiler'sız Soru-Cevap ---------- */
  function renderAskTab() {
    const body = $('#loreBody');
    const quick = [
      'Bu bölümde neler oldu?',
      'Son bölümlerin kısa özeti nedir?',
      'Ana karakterin şu ana kadar kimlerle bağı var?',
    ];
    body.innerHTML = `
      <div class="loreAskTop">
        <div class="loreChips loreQuickAsk">
        ${quick.map(q => `<button type="button" class="loreChip" data-qq="${esc(q)}">${esc(q)}</button>`).join('')}
        </div>
        ${state.askHistory.length ? '<button type="button" id="loreAskClear" class="outline sm loreAskClear">Temizle</button>' : ''}
      </div>
      <div class="loreAskThread" id="loreAskThread">
        ${state.askHistory.length ? state.askHistory.map((m, i) => renderAskMessage(m, i)).join('') : '<p class="note">Okuduğun bölüme kadar olan metinden, her cümlesi alıntılı cevap alabilirsin. Örn: “X ile Y ilk nerede tanıştı?”</p>'}
      </div>
      <div id="lorePassBox"></div>
      <form id="loreAskForm" class="loreAskForm">
        <input id="loreAskIn" placeholder="Bir soru sor (${esc(curChapterLabel(true))} sınırı)…" ${state.askBusy ? 'disabled' : ''}>
        ${state.askBusy ? '<button type="button" id="loreAskStop" class="lgStopBtn">■ Durdur</button>' : '<button type="submit" class="primary">Sor</button>'}
      </form>
      <div class="lgDepth"><b>Derin analiz</b>
        ${[['focused', 'Kapalı'], ['auto', 'Otomatik'], ['deep', 'Açık']].map(([v, t]) => `<button type="button" class="loreChip${state.askDepth === v ? ' on' : ''}" data-depth="${v}">${t}</button>`).join('')}
      </div>
      <p class="lgDepthHint">${state.askDepth === 'deep' ? 'Her soruya uzun, bölüm bölüm cevap yazar. Daha çok yapay zeka kotası harcar.' : state.askDepth === 'auto' ? 'LORE sorunun uzun, bölümlü cevap isteyip istemediğine kendisi karar verir.' : 'Kısa ve odaklı cevap. En az kota harcar.'}</p>
    `;
    body.querySelectorAll('[data-qq]').forEach(b => (b.onclick = () => submitAsk(b.dataset.qq)));
    if ($('#loreAskClear')) $('#loreAskClear').onclick = () => { if (state.askBusy) return; state.askHistory = []; renderAskTab(); };
    $('#loreAskForm').onsubmit = e => {
      e.preventDefault();
      const q = $('#loreAskIn').value.trim();
      if (q) submitAsk(q);
    };
    body.querySelectorAll('[data-depth]').forEach(b => (b.onclick = () => {
      state.askDepth = b.dataset.depth;
      try { localStorage.setItem('varak.loreDepth', state.askDepth); } catch {}
      renderAskTab();
    }));
    if ($('#loreAskStop')) $('#loreAskStop').onclick = () => { if (state.askAbort) state.askAbort.abort(); };
    bindPassageButtons(body);
  }

  // Cevaptaki basit Markdown'ı (## başlık, **kalın**, - madde) güvenle gösterir; ham işaret kalmaz.
  function mdLite(text) {
    return String(text || '').split('\n').map(line => {
      let h = esc(line);
      const hd = h.match(/^\s{0,3}#{1,4}\s+(.*)$/);
      if (hd) return `<div class="loreMdH">${hd[1].replace(/\*\*(.+?)\*\*/g, '$1')}</div>`;
      h = h.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
      const li = h.match(/^\s*[-*•]\s+(.*)$/);
      if (li) return `<div class="loreMdLi">• ${li[1]}</div>`;
      return h.trim() ? `<div>${h}</div>` : '<div class="loreMdGap"></div>';
    }).join('');
  }

  // Derin analiz: bölüm bölüm cevap (sunucu 'plan' / 'section' / 'short_answer' olayları + son sonuç).
  function renderDeepBody(m) {
    const secs = Array.isArray(m.sections) ? m.sections : [];
    if (!secs.length) return '';
    const head = `<div class="lgDeepHead">DERİN ANALİZ · ${secs.length} BÖLÜM</div>`;
    const short = m.shortText ? `<div class="lgDeepShort">${mdLite(m.shortText)}</div>` : '';
    const body = secs.map(x => {
      let inner;
      if (x.state === 'done' && x.text) inner = mdLite(x.text);
      else if (x.state === 'start') inner = '<p class="lgDeepWait">Yazılıyor…</p>';
      else if (x.state === 'skipped' || x.state === 'failed') inner = '<p class="lgDeepWait">Bu bölüm yazılamadı.</p>';
      else inner = '<p class="lgDeepWait">Sırada…</p>';
      return `<div class="lgDeepSec"><h4>${esc(x.heading || '')}</h4>${inner}</div>`;
    }).join('');
    const tail = m.a && !m.loading && !short && !secs.some(x => x.text) ? mdLite(m.a) : '';
    return head + short + body + tail;
  }

  function renderAskMessage(m) {
    const passages = Array.isArray(m.passages) ? m.passages : [];
    return `<div class="loreMsg">
      <div class="loreMsgQ">${esc(m.q)}</div>
      <div class="loreMsgA">${renderDeepBody(m) || (m.a ? mdLite(m.a) : esc(m.loading ? 'Cevap hazırlanıyor…' : ''))}</div>
      ${passages.length ? `<div class="loreCiteRow">
        ${passages.slice(0, 6).map((p, idx) => {
          const pch = p.chapter_seq || p.chapter;
          const pbid = p.book_id || chunkBookId(p.chunk_id || p.id);
          const lbl = pch != null && pch !== '' ? chapterLabel(pch, true, pbid) : 'Böl. ?';
          return `<button type="button" class="loreChPill cite" data-cid="${esc(p.chunk_id || p.id || '')}">[${idx + 1}] ${esc(lbl)}</button>`;
        }).join('')}
      </div>` : ''}
    </div>`;
  }

  async function submitAsk(question) {
    if (state.askBusy || !state.loreBook) return;
    state.askBusy = true;
    const entry = { q: question, a: '', passages: [], loading: true, sections: [], shortText: '' };
    const ctrl = new AbortController();
    state.askAbort = ctrl;
    state.askHistory.push(entry);
    renderAskTab();
    try {
      const res = await apiFetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({ question, world: (state.loreBook && state.loreBook.world) || null, depth: state.askDepth }),
      });
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const raw = line.slice(5).trim();
            if (!raw || raw === '[DONE]') continue;
            try {
              const ev = JSON.parse(raw);
              if (ev.type === 'plan' && Array.isArray(ev.sections)) {
                entry.sections = ev.sections.map((x, i) => ({ index: x.index != null ? x.index : i, heading: x.heading, state: 'wait', text: '' }));
              } else if (ev.type === 'section') {
                let x = entry.sections.find(y => y.index === ev.index);
                if (!x) { x = { index: ev.index, heading: ev.heading, state: 'wait', text: '' }; entry.sections.push(x); entry.sections.sort((p, q) => p.index - q.index); }
                x.state = ev.state === 'done' ? (ev.style === 'failed' || ev.style === 'empty' ? 'failed' : 'done') : ev.state;
                if (ev.heading) x.heading = ev.heading;
                if (typeof ev.text === 'string') x.text = ev.text;
              } else if (ev.type === 'short_answer') {
                entry.shortText = ev.text || (Array.isArray(ev.prose) ? ev.prose.map(p => p.text).join(' ') : '');
              } else if (ev.type === 'stopped') {
                entry.stopped = true;
              } else if (ev.result && typeof ev.result === 'object') {
                const r = ev.result;
                if (Array.isArray(r.sections) && r.sections.length) {
                  entry.sections = r.sections.map((x, i) => ({ index: i, heading: x.heading, state: 'done', text: x.text || (x.prose || []).map(p => p.text).join(' ') }));
                  if (Array.isArray(r.short_answer) && r.short_answer.length) entry.shortText = r.short_answer.map(p => p.text).join(' ');
                }
                entry.a = ev.result.answer || ev.result.text || entry.a;
                if (Array.isArray(ev.result.passages)) entry.passages = ev.result.passages;
              } else if (ev.answer && typeof ev.answer === 'object') {
                entry.a = ev.answer.text || entry.a;
                if (Array.isArray(ev.answer.passages)) entry.passages = ev.answer.passages;
              } else if (typeof ev.answer === 'string') {
                entry.a = ev.answer;
              } else if (typeof ev.text === 'string' && (ev.type === 'answer' || ev.type === 'done' || ev.final)) {
                entry.a = ev.text;
              } else if (typeof ev.delta === 'string') {
                entry.a += ev.delta;
              }
              if (Array.isArray(ev.passages)) entry.passages = ev.passages;
            } catch {}
          }
          if (state.tab === 'ask') {
            const th = $('#loreAskThread');
            if (th) { th.innerHTML = state.askHistory.map(renderAskMessage).join(''); bindPassageButtons(th); }
          }
        }
      } else {
        const j = await res.json();
        entry.a = j.answer || j.text || (j.result && j.result.answer) || JSON.stringify(j);
        entry.passages = j.passages || (j.result && j.result.passages) || (j.answer && j.answer.passages) || [];
      }
      if (!entry.a && !entry.sections.some(x => x.text)) entry.a = entry.stopped ? 'Durduruldu.' : 'Bu bölüm sınırına kadar yeterli bilgi bulunamadı.';
    } catch (e) {
      if (e && e.name === 'AbortError') { entry.a = entry.a || 'Durduruldu.'; entry.stopped = true; }
      else entry.a = 'Hata: ' + (e.message || 'cevap alınamadı');
    } finally {
      entry.loading = false;
      entry.sections.forEach(x => { if (x.state === 'start' || x.state === 'wait') x.state = x.text ? 'done' : 'skipped'; });
      state.askBusy = false;
      state.askAbort = null;
      if (state.tab === 'ask') renderAskTab();
    }
  }

  function bindPassageButtons(root) {
    root.querySelectorAll('[data-cid]').forEach(btn => {
      btn.onclick = async () => {
        const cid = btn.dataset.cid;
        if (!cid) return;
        const box = root.querySelector('#lorePassBox') || $('#lorePassBox');
        if (!box) return;
        box.innerHTML = '<div class="lorePassCard"><p class="note">Pasaj yükleniyor…</p></div>';
        try {
          const p = await apiJson(`/api/passage/${encodeURIComponent(cid)}`);
          const pch = p.chapter_seq || p.chapter;
          const pbid = p.book_id || chunkBookId(p.chunk_id || cid);
          const pLbl = pch != null && pch !== '' ? chapterLabel(pch, false, pbid) : 'Bölüm ?';
          box.innerHTML = `<div class="lorePassCard">
            <div class="loreInspTop">
              <b>${esc(pLbl)}</b>
              <button type="button" class="outline sm" id="loreClosePass">Kapat</button>
            </div>
            <p>${esc(p.text || p.passage || '')}</p>
          </div>`;
          $('#loreClosePass').onclick = () => { box.innerHTML = ''; };
          box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } catch (e) {
          box.innerHTML = `<div class="lorePassCard"><p class="note">${esc(e.message)}</p></div>`;
        }
      };
    });
  }

  /* ---------- X-Ray Mini Kart ("Kimdi bu?") ---------- */
  async function peekName(selectedText) {
    const h = host();
    const clean = C.stripSoftHyphens(selectedText).replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!clean) return;
    if (h && h.setTargetBook) h.setTargetBook(null);
    $('#lorePeekTitle').textContent = clean;
    $('#lorePeekOpen').hidden = true;
    $('#lorePeekBody').innerHTML = '<div class="loreEmpty"><div class="spin"></div><p>Lore\'da aranıyor…</p></div>';
    h.openModal('#mLorePeek');
    try {
      if (!apiCfg().url) {
        $('#lorePeekBody').innerHTML = '<p class="note">Önce Bağlantı ayarlarından LORE adresini ekle.</p>';
        return;
      }
      const cur = h && h.getCur ? h.getCur() : null;
      const sameBook = state.loreBook && cur && (
        (cur.loreBookId && bookIdOf(state.loreBook) === cur.loreBookId)
        || C.matchLoreBook(cur, [state.loreBook])
      );
      if (!sameBook) await refreshBookState();
      if (!state.loreBook || bookStatusOf(state.loreBook) !== 'ready') {
        $('#lorePeekBody').innerHTML = '<p class="note">Bu kitap henüz Lore\'da işlenmemiş. Üst çubuktaki Lore ikonundan kitabı işleyebilirsin.</p>';
        return;
      }
      await syncReadingPosition();
      const qs = worldQs(state.loreBook);
      const res = await apiJson(`/api/search${worldQs(state.loreBook, `q=${encodeURIComponent(clean)}`)}`);
      const hits = Array.isArray(res) ? res : (res.entities || res.results || []);
      const first = hits[0];
      if (!first) {
        $('#lorePeekBody').innerHTML = `<p class="note">${esc(curChapterLabel())} sınırına kadar “${esc(clean)}” için kayıtlı karakter veya yer bulunamadı.</p>`;
        return;
      }
      const eid = first.id || first.entity_id;
      const [introRes, relRes] = await Promise.allSettled([
        apiJson(`/api/entity/${encodeURIComponent(eid)}/intro` + qs),
        apiJson(`/api/entity/${encodeURIComponent(eid)}/relations` + qs),
      ]);
      const intro = introRes.status === 'fulfilled' ? introRes.value : {};
      const relRaw = relRes.status === 'fulfilled' ? relRes.value : {};
      const rels = (Array.isArray(relRaw) ? relRaw : (relRaw.relations || relRaw.edges || [])).slice(0, 4);
      const meta = C.kindMeta(first.kind || intro.kind);
      const fc = intro && intro.first_chapter;
      const fcText = fc && typeof fc === 'object'
        ? (fc.chapter != null ? chapterLabel(fc.chapter, true, fc.book_id) : '')
        : (fc != null && String(fc).trim() !== '' ? (/^\d+$/.test(String(fc).trim()) ? chapterLabel(Number(fc), true) : String(fc)) : '');
      const isFallbackIntro = !!(intro && intro.intro && intro.source === 'fallback');
      $('#lorePeekTitle').textContent = first.name || clean;
      $('#lorePeekBody').innerHTML = `
        <div class="lorePeekMeta">
          <span class="loreChPill">${esc(meta.label)}</span>
          ${fcText ? `<span class="loreChPill">İlk görünme: ${esc(fcText)}</span>` : ''}
          <span class="loreChPill">🔒 ${esc(curChapterLabel(true))}</span>
        </div>
        <p class="loreSummary">${esc(intro.intro || intro.summary || first.summary || 'Bu karakter için henüz özet yok.')}</p>
        ${isFallbackIntro ? '<p class="loreFallbackNote">⚠ Yapay zeka özeti şu an üretilemedi (kota/limit) — ham kayıt özeti gösteriliyor.</p>' : ''}
        ${rels.length ? `<div class="loreChips">${rels.map(raw => { const r = normRelation(raw); return `<span class="loreChip">${esc(r.otherName)} · ${esc(r.pred)}</span>`; }).join('')}</div>` : ''}
      `;
      $('#lorePeekOpen').hidden = false;
      $('#lorePeekOpen').onclick = () => {
        h.closeModals();
        open('chars', eid);
      };
    } catch (e) {
      $('#lorePeekBody').innerHTML = `<p class="note">${esc(e.message || 'Arama başarısız')}</p>`;
    }
  }

  function switchTab(tab) {
    state.tab = tab;
    state.worldPanel = false;
    document.querySelectorAll('#loreTabs button').forEach(b => b.classList.toggle('on', b.dataset.lt === tab));
    renderTab();
  }

  function renderTab() {
    updateHeader();
    if (renderMissingOrProcessing()) return;
    if (state.worldPanel && state.loreBook) { renderWorldPanel(); return; }
    if (state.tab === 'chars') renderCharsTab();
    else if (state.tab === 'graph') renderGraphTab();
    else if (state.tab === 'timeline') renderTimelineTab();
    else if (state.tab === 'ask') renderAskTab();
  }

  let _booksFetchedAt = 0;
  async function lookupBook(book) {
    if (!book || !apiCfg().url) return null;
    const now = Date.now();
    if (!state.books.length || now - _booksFetchedAt > 60000) {
      const data = await apiJson('/api/books');
      state.books = Array.isArray(data) ? data : (data.books || []);
      _booksFetchedAt = now;
    }
    return C.matchLoreBook(book, state.books);
  }

  async function open(tab = 'chars', entityId = null, book = null) {
    const h = host();
    if (h && h.setTargetBook) h.setTargetBook(book || null);
    state.tab = tab;
    state.worldPanel = false;
    state.selectedEntity = null;
    state.askHistory = [];
    state.askBusy = false;
    state.graphData = null; state.graphChapter = null; state.focusRel = {};
    state.selectedEdge = null;
    state.pathFromId = null;
    state.pathHighlight = null;
    document.querySelectorAll('#loreTabs button').forEach(b => b.classList.toggle('on', b.dataset.lt === tab));
    h.openModal('#mLore');
    $('#loreBody').innerHTML = '<div class="loreEmpty"><div class="spin"></div><p>Lore bağlanıyor…</p></div>';
    try {
      if (apiCfg().url) await refreshBookState();
      _booksFetchedAt = Date.now();
      renderTab();
      if (entityId && state.loreBook && bookStatusOf(state.loreBook) === 'ready') {
        openEntityDetail(entityId);
      }
    } catch (e) {
      updateHeader();
      $('#loreBody').innerHTML = `<div class="loreEmpty">
        <h3>Bağlantı hatası</h3>
        <p class="note">${esc(e.message)}</p>
        <button type="button" id="loreErrConn" class="outline">Bağlantı Ayarları</button>
      </div>`;
      $('#loreErrConn').onclick = () => { h.closeModals(); h.openConnModal(); };
    }
  }

  function openForBook(book, tab = 'chars') {
    return open(tab, null, book);
  }

  // Tab & refresh bindings
  document.querySelectorAll('#loreTabs button').forEach(b => {
    b.onclick = () => switchTab(b.dataset.lt);
  });
  if ($('#loreSyncBtn')) $('#loreSyncBtn').onclick = async () => {
    state.graphData = null;
    $('#loreBody').innerHTML = '<div class="loreEmpty"><div class="spin"></div><p>Yenileniyor…</p></div>';
    try { await refreshBookState(); renderTab(); }
    catch (e) { host().toast(e.message); }
  };

  window.VarakLore = {
    open,
    openForBook,
    lookupBook,
    peekName,
    syncPosition: syncReadingPosition,
  };
})();
