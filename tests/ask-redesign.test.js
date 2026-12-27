const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('../ask-core.js');
const ROOT = path.join(__dirname, '..');

/* ================= Saf mantık: kısa önizleme, bölümler, kapsam ================= */

test('kısa hatırlatma önizlemesi: cümle sınırı, iki cümle, kısaltma ve eski veri korunur', () => {
  const full = 'Vittoria ve Langdon Roma’ya ulaştı. Çalınan karşımadde kutusunun geri sayımı sürüyor. Üçüncü cümle görünmemeli.';
  const prev = A.shortRecapPreview(full);
  assert.strictEqual(prev, 'Vittoria ve Langdon Roma’ya ulaştı. Çalınan karşımadde kutusunun geri sayımı sürüyor.…');
  assert.ok(!prev.includes('Üçüncü cümle'));
  assert.strictEqual(A.shortRecapPreview('- Olay bir oldu.\n- Olay iki oldu.\n- Olay üç oldu.'), 'Olay bir oldu. Olay iki oldu.…');
  assert.strictEqual(A.shortRecapPreview('Dr. Ali eve geldi. Kapı açıktı. Üçüncü.'), 'Dr. Ali eve geldi. Kapı açıktı.…');
  assert.strictEqual(A.shortRecapPreview(''), '');
  assert.ok(A.fullRecapText('**Bir** oldu.\nİki oldu.').includes('İki oldu.'));

  // Eski uzun kayıt saklanır; yeni kayıt eski metni bozmaz.
  let store = A.emptySummaryStore();
  store = A.saveRecapEntry(store, { story: false, endPos: 100, chapter: 'Birinci', text: full });
  const kept = A.getRecapForPosition(store, { readLen: 100 });
  assert.strictEqual(kept.text, full);
  assert.strictEqual(A.shortRecapPreview(kept.text).split('.').filter(Boolean).length >= 2, true);
});

test('okunmuş bölüm listesi ve bölüm metni: ileri bölüm ve ileri metin sızmaz; öykü kapsamı ayrı', () => {
  const secs = [
    { text: 'A'.repeat(100), marks: [{ offset: 0, label: 'Birinci Bölüm' }] },
    { text: 'B'.repeat(100) + 'GELECEK' + 'C'.repeat(100), marks: [{ offset: 0, label: 'İkinci Bölüm' }, { offset: 80, label: 'Üçüncü Bölüm' }] },
  ];
  const read1 = A.chapterList(secs, { idx: 0, end: 60 }, { atChapterEnd: false });
  assert.deepStrictEqual(read1.map(c => c.label), ['Birinci Bölüm']);
  assert.strictEqual(read1[0].partial, true);

  const read2 = A.chapterList(secs, { idx: 1, end: 60 }, { atChapterEnd: false });
  assert.deepStrictEqual(read2.map(c => c.label), ['Birinci Bölüm', 'İkinci Bölüm']);
  assert.strictEqual(read2[1].partial, true);
  assert.ok(!read2.some(c => c.label === 'Üçüncü Bölüm'), 'okunmamış bölüm başlığı görünmemeli');
  const text = A.chapterText(secs, { sec: 1, offset: 0 }, { sec: 1, offset: 60 });
  assert.ok(text.startsWith('BBBB'));
  assert.ok(!text.includes('GELECEK'));

  // Öykü modu: yalnız bu öykünün başlangıcından sonraki bölümler
  const story = A.chapterList(secs, { idx: 1, end: 60 }, { story: true, storyFrom: { sec: 1, offset: 0, label: 'İkinci Bölüm' }, atChapterEnd: false });
  assert.deepStrictEqual(story.map(c => c.label), ['İkinci Bölüm']);
  assert.strictEqual(story[0].key, '1:0');

  // Bölüm özeti kapsamı ve geriye dönünce gizleme
  let store = A.saveRecapEntry(A.emptySummaryStore(), { story: false, endPos: 50, chapter: 'Eski', text: 'Eski hatırlatma.' });
  store = A.saveChapterRecapEntry(store, { story: false, key: '1:0', label: 'İkinci Bölüm', endPos: 200, text: 'İkinci özeti.' });
  store = A.saveChapterRecapEntry(store, { story: true, storyKey: '1:0', key: '1:0', label: 'İkinci Bölüm', endPos: 200, text: 'Öykü özeti.' });
  assert.strictEqual(A.getChapterRecapForPosition(store, { chapterKey: '1:0', readLen: 199 }), null);
  assert.strictEqual(A.getChapterRecapForPosition(store, { chapterKey: '1:0', readLen: 200 }).text, 'İkinci özeti.');
  assert.strictEqual(A.getChapterRecapForPosition(store, { story: true, storyKey: '1:0', chapterKey: '1:0', readLen: 200 }).text, 'Öykü özeti.');
  assert.strictEqual(A.getChapterRecapForPosition(store, { story: true, storyKey: '2:0', chapterKey: '1:0', readLen: 200 }), null);
  assert.strictEqual(A.getRecapForPosition(store, { readLen: 50 }).text, 'Eski hatırlatma.', 'eski hatırlatma korunmalı');
  // v1 eski biçim (chapterRecaps alanı yok) okunmaya devam eder
  assert.strictEqual(A.sanitizeSummaryStore({ v: 1, novel: [], recaps: { novel: { endPos: 10, text: 'Eski.' } } }).recaps.novel.text, 'Eski.');
});

test('özet istekleri: hatırlatma iki cümle ister; bölüm özeti yalnız bölüm metnini kullanır', () => {
  const recap = A.buildSummaryRequest({ provider: 'gemini', key: 'k', text: 'Tam metin.', chapter: 'Birinci', mode: 'recap' });
  const recapPrompt = recap.body.contents[0].parts[0].text;
  assert.match(recapPrompt, /iki kısa cümle/);
  assert.ok(!/4-6 kısa madde/.test(recapPrompt));
  const chapter = A.buildSummaryRequest({ provider: 'deepseek', key: 'k', text: 'Yalnız bölüm.', chapter: 'İkinci', mode: 'chapter' });
  assert.ok(chapter.body.messages[1].content.startsWith('BÖLÜM METNİ'));
  assert.ok(chapter.body.messages[1].content.includes('Yalnız bölüm.'));
  assert.ok(!chapter.body.messages[1].content.includes('GELECEK'));
  assert.match(chapter.body.messages[1].content, /bölümünde.*şu ana kadar okunan kısmı/i);
});

/* ================= UI kum havuzu ================= */

const okJson = text => ({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 } });
const dsJson = (text, extra = {}) => ({
  choices: [{ index: 0, message: { role: 'assistant', content: text, ...(extra.reasoning ? { reasoning_content: extra.reasoning } : {}) }, finish_reason: extra.finish || 'stop' }],
  usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
});

function makeEl(tag, id = '') {
  const node = {
    tagName: String(tag || 'div').toUpperCase(), id, className: '', hidden: false, disabled: false, title: '', value: '', _text: '', children: [], attributes: {},
    style: { setProperty(k, v) { this[k] = v; } },
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); },
      toggle(c, on) { if (on === undefined) { if (this._s.has(c)) this._s.delete(c); else this._s.add(c); } else if (on) this._s.add(c); else this._s.delete(c); },
    },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return this.attributes[k] ?? null; },
    get textContent() { return this.children.length ? this.children.map(c => c.textContent).join(' ') : (this._html ? this._html.replace(/<[^>]+>/g, ' ') : this._text); },
    set textContent(v) { this._text = String(v ?? ''); this._html = ''; this.children = []; },
    get innerHTML() { return this._html || ''; },
    set innerHTML(v) { this._html = String(v ?? ''); this.children = []; this._text = ''; },
    get lastElementChild() { return this.children[this.children.length - 1] || null; },
    append(...nodes) { this.children.push(...nodes); },
    cloneNode() { return makeEl(this.tagName); },
    querySelectorAll(sel) { return sel === '.askQ' ? this.children.filter(c => c.className === 'askQ') : []; },
    querySelector(sel) { return sel === '.askPad' ? this.children.find(c => c.className === 'askPad') || null : null; },
    remove() {},
    getBoundingClientRect() { return this._rect || { top: 0, bottom: 20 }; },
    clientHeight: 400, scrollTop: 0, blur() {}, focus() {},
    scrollIntoView(opts) { this.scrolledIntoView = opts; },
  };
  return node;
}

function findButtons(root, pred, out = []) {
  if (!root) return out;
  if (root.tagName === 'BUTTON' && pred(root)) out.push(root);
  for (const c of root.children || []) findButtons(c, pred, out);
  return out;
}
function findAll(root, pred, out = []) {
  if (!root) return out;
  if (pred(root)) out.push(root);
  for (const c of root.children || []) findAll(c, pred, out);
  return out;
}
const findBtn = (root, text) => findButtons(root, b => b.textContent.includes(text))[0] || null;

function mountAsk(opts = {}) {
  const sections = (opts.sections || [{
    text: 'Birinci bölüm metni. ' + 'Kelime '.repeat(300),
    marks: [{ offset: 0, label: 'Birinci Bölüm' }],
  }]).map(s => ({ text: s.text, marks: (s.marks || []).map(m => ({ ...m })) }));
  const curBook = Object.assign({ id: 'book-1', title: 'Deneme Kitabı', author: 'Test', cfi: 'cfi-0-0', pct: 0.1 }, opts.book || {});
  const state = { idx: opts.idx ?? 0, end: opts.end ?? sections[opts.idx ?? 0].text.length };
  const cfgState = Object.assign({ provider: 'gemini', key: 'sahte-key', base: '', model: '', think: '', show: true, warn: false, showUsage: false }, opts.cfg || {});
  const lsMap = new Map(Object.entries(opts.store || {}));
  const threads = (opts.threads || []).map(t => JSON.parse(JSON.stringify(t)));
  const calls = [], aiCalls = []; // aiCalls: kitaba özel grup/soru istekleri
  const catCalls = [], castCalls = [], order = []; // kendiliğinden giden KİTAP istekleri
  const catalogs = opts.catalogs || new Map();
  let confirmAnswer = opts.confirm !== undefined ? opts.confirm : true;
  const confirmCalls = [];
  let modalOpen = 0, settingsOpened = 0, closeModalsCalls = 0;
  let toastMsgs = [];
  let readOnlyMutations = 0;

  const ids = [
    'mAsk', 'askName', 'askSub', 'askHome', 'askBackBook', 'askGroups', 'askGroupsNote', 'askGroup', 'askGroupList', 'askGroupSugs', 'askTabs', 'askChatTab', 'askSavedBtn', 'askPrimary', 'askPrimaryTxt', 'askOffer', 'askClose', 'askHistBtn', 'askSettingsBtn', 'askWarn', 'askClipNote', 
    'askBackVarak', 'askPersonNote', 'askMain', 'askTools', 'askCastBtn', 'askCast', 'askCastSearchWrap', 'askCastSearch',
    'askCastList', 'askEventsBtn', 'askEvents', 'askRecapCard', 'askChaptersBtn', 'askChapters', 'askThread', 'askSugs',
    'askHist', 'askSearch', 'askHistList', 'askOffline', 'askForm', 'askIn', 'askGo', 'btnAskSel',
    'sAskSize', 'sAskSmall', 'sAskBig', 'sAskClearAll',
    'askCatTiles', 'askCatMore', 'askCatMoreTiles', 'askCatNote', 'askCategory', 'askCatList',
  ];
  const els = new Map(ids.map(id => [id, makeEl('div', id)]));
  for (const id of ['askCatMore', 'askCatMoreTiles', 'askCatNote', 'askCategory', 'mAsk', 'askHome', 'askBackVarak', 'askGroup', 'askWarn', 'askClipNote', 'askCast', 'askCastSearchWrap', 'askEvents', 'askChapters', 'askChaptersBtn', 'askHist', 'askOffline']) els.get(id).hidden = true;
  const cardEl = makeEl('div');
  cardEl._rect = { top: 0, bottom: 400, left: 0, right: 390, width: 390, height: 400 };
  cardEl._listeners = {};
  cardEl.addEventListener = (ev, fn) => { (cardEl._listeners[ev] = cardEl._listeners[ev] || []).push(fn); };
  els.get('mAsk').querySelector = sel => (sel === '.card.askSheet' ? cardEl : null);
  const svg = makeEl('svg');

  const toc = [], tocMap = new Map();
  sections.forEach((sec, si) => (sec.marks || []).forEach(m => {
    const href = `s${si}.xhtml#${m.label}`;
    toc.push({ href, label: m.label });
    tocMap.set(href, { index: si, label: m.label });
  }));
  const cfiFor = () => `cfi:${state.idx}:${state.end}`;
  const fv = {
    resolveHref: href => { const e = tocMap.get(href); return e ? { index: e.index, anchor: () => e.label } : null; },
    sectionLinear: () => true,
    sectionCount: () => sections.length,
    currentLocation: () => ({ start: { cfi: cfiFor() } }),
    cfiSectionIndex: cfi => { const m = /^cfi:(\d+):/.exec(String(cfi || '')); return m ? +m[1] : 0; },
    askSection: async i => {
      const sec = sections[i] || { text: '', marks: [] };
      return {
        text: sec.text,
        offsetOfAnchor: anchorFn => {
          const label = typeof anchorFn === 'function' ? anchorFn() : anchorFn;
          const m = (sec.marks || []).find(x => x.label === label);
          return m ? m.offset : 0;
        },
        offsetOfCfi: (_cfi, isEnd) => (isEnd ? state.end : 0),
      };
    },
  };
  const ls = {
    get length() { return lsMap.size; },
    key: i => [...lsMap.keys()][i] ?? null,
    getItem: k => (lsMap.has(k) ? lsMap.get(k) : null),
    setItem: (k, v) => lsMap.set(k, String(v)),
    removeItem: k => lsMap.delete(k),
  };
  const listeners = {};
  const nav = { onLine: opts.online !== false };
  const sandbox = {
    window: null, navigator: nav, localStorage: ls,
    AbortController, AbortSignal, DOMException, setTimeout, clearTimeout, Promise,
    confirm: msg => { confirmCalls.push(String(msg)); return confirmAnswer; },
    addEventListener: (ev, fn) => { listeners[ev] = fn; },
    document: {
      hidden: false, activeElement: { blur() {} }, body: makeEl('body'),
      querySelector: sel => (sel === '#askBtn svg' ? svg : sel.startsWith('#') ? els.get(sel.slice(1)) || null : null),
      createElement: tag => makeEl(tag), addEventListener() {},
    },
  };
  sandbox.window = sandbox;
  sandbox.VarakAskCore = A;
  sandbox.VarakAskCatalog = require('../ask-catalog-core.js');
  sandbox.fetch = async (url, init = {}) => {
    const isDs = /api\.deepseek\.com|\/v1\/chat\/completions/.test(String(url)) || cfgState.provider === 'deepseek';
    const body = init.body ? JSON.parse(init.body) : {};
    const call = { url: String(url), method: init.method, headers: init.headers || {}, body, isDeepSeek: isDs, text: isDs ? (body.messages || []).map(m => m.content).join('\n') : (body.contents || []).flatMap(c => (c.parts || []).map(p => p.text || '')).join('\n') };
    // grup/soru üretimi ayrı sayılır; test istemezse sunucu hatası verir (genel takıma düşülür)
    if (/soru grubu belirle|soru grubunu açtı/.test(call.text) && /"(groups|questions)"/.test(call.text)) {
      aiCalls.push(call); order.push('grup');
      return opts.ai ? opts.ai(call, aiCalls.length) : { ok: false, status: 500, json: async () => ({ error: {} }) };
    }
    const down = { ok: false, status: 500, json: async () => ({ error: {} }) };
    if (call.text.includes('KİTAP BÖLÜMLERİ görevi')) {
      catCalls.push(call); order.push('bölümler');
      return opts.catalog ? opts.catalog(call, catCalls.length) : down;
    }
    if (call.text.includes('Okur bu kişilerle sohbet edecek')) {
      castCalls.push(call); order.push('kişiler');
      return opts.cast ? opts.cast(call, castCalls.length) : down;
    }
    calls.push(call); order.push('soru');
    if (typeof opts.fetchHandler === 'function') return opts.fetchHandler(call, calls.length, init);
    if (isDs) return { ok: true, status: 200, json: async () => dsJson('DeepSeek yanıtı.') };
    return { ok: true, status: 200, json: async () => okJson('Gemini yanıtı.') };
  };
  sandbox.VarakAskHost = {
    getCur: () => curBook,
    getFv: () => fv,
    getView: () => ({ cfi: cfiFor(), pct: opts.pct ?? 0.1 }),
    getLocation: () => ({ cfi: cfiFor(), pct: opts.pct ?? 0.1, spine: state.idx }),
    getToc: () => toc.slice(),
    noteSection: () => -1,
    cfg: () => ({ ...cfgState }),
    loadAskThreads: async bookId => threads.filter(t => t.bookId === bookId).map(t => JSON.parse(JSON.stringify(t))),
    saveAskThread: async rec => { const i = threads.findIndex(t => t.id === rec.id); if (i >= 0) threads[i] = JSON.parse(JSON.stringify(rec)); else threads.push(JSON.parse(JSON.stringify(rec))); return true; },
    deleteAskThread: async id => { const i = threads.findIndex(t => t.id === id); if (i >= 0) threads.splice(i, 1); return true; },
    clearAskThreads: async () => { threads.length = 0; return true; },
    saveAskNote: async item => ({ ...item }),
    openModal: sel => { if (sel === '#mAsk') { modalOpen++; els.get('mAsk').hidden = false; } },
    openSettings: () => { settingsOpened++; els.get('mAsk').hidden = true; },
    loadCatalog: async id => (catalogs.has(id) ? JSON.parse(catalogs.get(id)) : null),
    saveCatalog: async rec => { catalogs.set(rec.id, JSON.stringify(rec)); },
    clearCatalogs: async () => { catalogs.clear(); },
    reshot() {}, toast: m => { toastMsgs.push(String(m)); }, takeSelection: () => '',
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'ask.js'), 'utf8'), sandbox);

  return {
    sandbox, els, cardEl, calls, aiCalls, catCalls, castCalls, order, catalogs, sections, curBook, state, cfgState, lsMap, threads, confirmCalls, toastMsgs,
    get confirmAnswer() { return confirmAnswer; }, set confirmAnswer(v) { confirmAnswer = v; },
    get modalOpen() { return modalOpen; }, get settingsOpened() { return settingsOpened; },
    get closeModalsCalls() { return closeModalsCalls; }, get readOnlyMutations() { return readOnlyMutations; },
    listeners, nav,
  };
}

async function flush(n = 12) { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); }
const seedRecap = (store, text, endPos, extra = {}) => {
  store['varak.askSum.' + (extra.bookId || 'book-1')] = JSON.stringify({ v: 1, novel: [], stories: {}, recaps: { novel: { endPos, chapter: 'Birinci Bölüm', text, updatedAt: Date.now() } }, chapterRecaps: {} });
};
const seedCast = (store, list, n = 1000, bookId = 'book-1') => {
  store['varak.askWho.' + bookId] = JSON.stringify({ v: A.CAST_VERSION, n, list });
};

/* ================= Açılış ve alt ekranlar ================= */

const askFromGroup = (m, group, q) => {
  findBtn(m.els.get('askGroups'), group).onclick();
  findAll(m.els.get('askGroupList'), c => c.className === 'askQBtn' && c.textContent === q)[0].onclick();
};

test('hızlı sorular: sohbette önbellekteki bölüm önerileri, panoda "Bu bölüme özel sorular" akışı', async () => {
  const seeded = mountAsk({
    pct: 0.3,
    store: { 'varak.askQs.book-1': JSON.stringify({ '0:0': { q: ['Ali kimdi?', 'Mektup neden gizliydi?'], n: 100, p: 'gemini' } }) },
  });
  await seeded.sandbox.VarakAsk.open();
  await flush(15);
  seeded.els.get('askIn').value = 'Ne oldu?';
  seeded.els.get('askForm').onsubmit({ preventDefault() {} });
  await flush(15);
  const seededChips = seeded.els.get('askSugs').children.filter(c => c.tagName === 'BUTTON').map(c => c.textContent);
  assert.deepStrictEqual(seededChips, ['✦ Ali kimdi?', '✦ Mektup neden gizliydi?']);

  const m = mountAsk({
    pct: 0.2,
    fetchHandler: async () => ({ ok: true, status: 200, json: async () => okJson('Ali kimdi?\nKapı neden açıktı?\nSonra ne oldu?') }),
  });
  await m.sandbox.VarakAsk.open();
  await flush(12);
  findBtn(m.els.get('askGroups'), 'Bölüm').onclick();
  const offer = m.els.get('askOffer');
  assert.strictEqual(offer.hidden, false);
  assert.strictEqual(offer.textContent, '✦ Bu bölüme özel sorular');
  offer.onclick();
  await flush(20);
  assert.strictEqual(m.calls.length, 1);
  assert.strictEqual(offer.hidden, true, 'sorular listelenince düğme kalkar');
  assert.ok(m.els.get('askGroupSugs').textContent.includes('Kapı neden açıktı?'));
  m.els.get('askIn').value = 'Kimdi?';
  m.els.get('askForm').onsubmit({ preventDefault() {} });
  await flush(15);
  const chipTexts = m.els.get('askSugs').children.filter(c => c.tagName === 'BUTTON').map(c => c.textContent);
  assert.deepStrictEqual(chipTexts, ['✦ Ali kimdi?', '✦ Kapı neden açıktı?', '✦ Sonra ne oldu?']);
});

test('ana ekran düğmeleri: Sohbet/Notlar/Geçmiş(N)/Ayarlar; Geçmiş ve sohbet ekranı, ayarlar çalışır', async () => {
  const m = mountAsk({
    threads: [
      { id: 'book-1|varak', bookId: 'book-1', threadKey: 'varak', kind: 'varak', displayName: 'Varak', updatedAt: 20, turns: [
        { q: 'Antimadde nedir?', a: 'CERN’de üretilir.', n: 5000, provider: 'gemini', at: 20 },
      ] },
    ],
    sections: [{ text: 'K'.repeat(6000), marks: [{ offset: 0, label: 'Birinci Bölüm' }] }], end: 5000,
  });
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(m.els.get('askHistBtn').textContent, 'Geçmiş (1)');
  m.els.get('askHistBtn').onclick();
  assert.strictEqual(m.els.get('askHist').hidden, false);
  assert.strictEqual(m.els.get('askTabs').hidden, true);
  m.els.get('askBackVarak').onclick();
  assert.strictEqual(m.els.get('askHist').hidden, true);
  m.els.get('askChatTab').onclick();
  assert.strictEqual(m.els.get('askThread').hidden, false);
  assert.ok(m.els.get('askThread').textContent.includes('Antimadde nedir?'));
  m.els.get('askBackVarak').onclick();
  m.els.get('askSettingsBtn').onclick();
  assert.strictEqual(m.settingsOpened, 1);
});

/* ================= Statik sözleşmeler ================= */

test('Varak\'a Sor görünümü: başlık, grup kartları, sohbet, aynı soru kutusu ve bozulmaması gerekenler', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const askJs = fs.readFileSync(path.join(ROOT, 'ask.js'), 'utf8');
  for (const gone of ['id="askBar"', 'id="askChips"', 'id="askWho"', 'id="askWhoNote"', 'id="askSpoil"', 'id="askMode"', 'id="askUsageBar"', 'id="askSmall"', 'id="askBig"', 'id="askClear"', 'id="askBtn"', 'id="askTab"', 'askFab', 'id="askPull"', 'id="askHint"', 'askPullHint', 'id="askProgress"', 'id="askRing"', 'id="askBadge"', 'id="askWhoBtn"']) {
    assert.ok(!html.includes(gone), gone + ' ana yüzeyden kaldırılmalı');
  }
  // Sağ kenar kulakçığı kaldırıldı; alt bilgi şeridinin sağ ucunda açık kitap + nokta düğmesi (#footAsk) yer alır
  const footHtml = html.slice(html.indexOf('<footer id="foot">'), html.indexOf('</footer>') + 9);
  assert.ok(footHtml.includes('id="footAsk"') && footHtml.includes('class="footAsk"') && footHtml.includes('aria-label="Varak\'a Sor"') && footHtml.includes('title="Varak\'a Sor"') && footHtml.includes('aria-controls="mAsk"'));
  assert.ok(footHtml.indexOf('id="footPct"') < footHtml.indexOf('id="footAsk"'), 'açık kitap düğmesi yüzde/sayfa bilgisinin sağında olmalı');
  const leafBtnHtml = footHtml.slice(footHtml.indexOf('<button type="button" id="footAsk"'), footHtml.indexOf('</button>', footHtml.indexOf('id="footAsk"')) + 9);
  assert.ok(leafBtnHtml.includes('<svg viewBox="0 0 24 24" width="18" height="18"') && leafBtnHtml.includes('M12 11c-2.7-2-6-2-9-1v9') && leafBtnHtml.includes('<circle cx="12" cy="4.5" r="1.5" fill="currentColor" stroke="none"/>'), 'açık kitap + nokta SVG olmalı');
  assert.ok(!leafBtnHtml.includes('M3.2,4.6') && !leafBtnHtml.includes('viewBox="1 1.8 22 22"') && !leafBtnHtml.includes('>SOR<') && !leafBtnHtml.includes('✦'), 'eski dolu çift yaprak logosu, yazı veya yıldız olmamalı');
  assert.ok(!css.includes('.askTab{') && !css.includes('.askTabFace') && !app.includes('askTabSlide'));
  const leafCss = css.slice(css.indexOf('.footAsk{'), css.indexOf('body[data-theme=eink] .footAsk{') + 40);
  assert.match(leafCss, /\.footAsk\{[^}]*position:relative;z-index:3/);
  assert.match(leafCss, /\.footAsk\{[^}]*width:44px;height:44px/);
  assert.match(leafCss, /\.footAsk\{[^}]*margin:0/);
  assert.doesNotMatch(leafCss, /margin-right:-/, 'düğme sağ kenara negatif marjinle sıkıştırılmamalı');
  assert.match(leafCss, /\.footAsk\{[^}]*border:0/);
  assert.match(leafCss, /\.footAsk\{[^}]*background:none/);
  assert.match(leafCss, /\.footAsk\{[^}]*box-shadow:none/);
  assert.match(leafCss, /\.footAsk\{[^}]*color:#000000/);
  assert.match(leafCss, /\.footAsk\{[^}]*opacity:1/);
  assert.ok(leafCss.includes('body[data-theme=dark] .footAsk,body[data-theme=black] .footAsk,body[data-theme=navy] .footAsk,body[data-theme=forest] .footAsk{color:#ffffff}'));
  assert.doesNotMatch(leafCss, /var\(--accent\)/, 'alt şerit düğmesinde vurgu rengi kullanılmamalı');
  assert.match(leafCss, /\.footAsk svg\{[^}]*width:18px;height:18px;fill:none;stroke:currentColor/);
  assert.match(leafCss, /\.footAsk svg path\{fill:none;stroke:currentColor\}/);
  assert.match(leafCss, /\.footAsk svg circle\{fill:currentColor;stroke:none\}/);
  const footCss = css.slice(css.indexOf('#foot{'), css.indexOf('body.chromeOff:not(.noBot):not(.focus) #foot'));
  assert.match(footCss, /#foot\{[^}]*gap:12px/);
  assert.match(footCss, /padding:0 max\(16px,env\(safe-area-inset-right,0px\),var\(--native-safe-right,0px\)\)/);
  assert.match(footCss, /#foot \.fr\{[^}]*flex:0 1 auto[^}]*gap:6px;align-items:center;overflow:hidden/);
  assert.match(footCss, /#footPage\{[^}]*min-width:0;overflow:hidden;text-overflow:ellipsis/);
  assert.ok(footHtml.includes('<button type="button" id="footStat" class="fr"') && footHtml.includes('id="footSep"'));
  assert.ok(css.includes('body:not(.hasBook) #footAsk,body:not(.askOn) #footAsk,body.askSheetOpen #footAsk{display:none}'));
  assert.ok(css.includes('body.hasBook:not(.noBot):not(.focus) #reader{padding-bottom:'));
  assert.ok(css.includes('body.chromeOff:not(.noBot):not(.focus) #foot{background:var(--bg);border-top-color:transparent}'));
  assert.ok(css.includes('body.focus #foot,body.noBot.chromeOff #foot{transform:translateY(110%);pointer-events:none}'));
  assert.ok(app.includes("if ($('#footAsk'))") && app.includes("btn.addEventListener('click', openAskLeaf)") && app.includes('stopPropagation'));
  assert.ok(app.includes("else if (P().edgeTap && r > 1 - zn) turn('n');"));
  assert.ok(app.includes('gx < window.innerWidth * 0.16') && app.includes('setAppBrightness(v)'), 'sol kenar parlaklık hareketi korunmalı');
  for (const id of ['askBackBook', 'askBackVarak', 'askName', 'askSub', 'askClose', 'askTabs', 'askChatTab', 'askSavedBtn', 'askHistBtn', 'askSettingsBtn', 'askPrimary', 'askGroups', 'askCastBtn', 'askEventsBtn', 'askGroupList', 'askOffer']) {
    assert.ok(html.includes('id="' + id + '"'), id + ' HTML’de olmalı');
  }
  assert.ok(html.includes('>Soru grupları<') && html.includes('>Kitap<') && html.includes('← Kitaba dön') && html.includes('← Ana ekran'));
  assert.ok(css.includes('#mAsk .askHeadStar{') && css.includes('#mAsk .askGroupCard{') && css.includes('#mAsk .askQRow{'));
  assert.ok(css.includes('#mAsk .askGrid{display:grid;grid-template-columns:1fr 1fr'));
  assert.ok(/#mAsk \.askTitle h2\{[^}]*white-space:normal;overflow:visible;text-overflow:clip/.test(css), 'başlık kesilmemeli');
  assert.ok(askJs.includes('karakteri okunuyor') && !askJs.includes('200 bin') && askJs.includes("'Baştakileri özetle'") && !askJs.includes('C.clipNote('));
  assert.ok(css.includes('#mAsk .askA{') && css.includes('font-family:var(--ask-book-font)'));
  assert.ok(html.includes('placeholder="Kitapla ilgili bir şey sor..."') && html.includes('aria-label="Gönder">➤<'));
  for (const th of ['dark', 'black', 'navy', 'forest', 'eink']) assert.ok(css.includes(`body[data-theme=${th}] #mAsk{`), th);
  assert.ok(!css.includes('+ 38px') && !css.includes('+ 80px') && !css.includes('body.askOn #foot'));
  const selectionToolbar = html.slice(html.indexOf('<div id="selBar"'), html.indexOf('<section id="mAsk"'));
  assert.match(selectionToolbar, /<button id="btnAskSel" type="button">✦ Sor<\/button>/);
  const mainJava = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/io/github/lyldz/varak/MainActivity.java'), 'utf8');
  assert.ok(mainJava.includes('getSafeAreaInsets') && mainJava.includes('window.varakBack'));
  assert.ok(mainJava.includes('window.VarakAsk&&window.VarakAsk.syncSafeArea&&window.VarakAsk.syncSafeArea()'));
  assert.ok(html.includes('id="sAskBookMode"') && app.includes('window.VarakAsk.getMode()') && app.includes('window.VarakAsk.setMode(bookMode)'));
  const back = app.slice(app.indexOf('window.varakBack ='), app.indexOf('window.varakBack =') + 800);
  assert.ok(back.indexOf('anyModalOpen()') < back.indexOf('closeBook()'));
});

test('kitap türü ayarı ve getMode/setMode: ana yüzeye düğme koymadan roman/öykü değişir', async () => {
  const m = mountAsk({ book: { genres: ['Roman'] } });
  assert.strictEqual(m.sandbox.VarakAsk.getMode(), 'novel');
  m.sandbox.VarakAsk.setMode('story');
  assert.strictEqual(m.lsMap.get('varak.askMode.book-1'), 'story');
  assert.strictEqual(m.sandbox.VarakAsk.getMode(), 'story');
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(m.calls.length, 0);
  assert.strictEqual(m.els.get('askCastBtn').hidden, true, 'öykü modunda Kişiler satırı gizli');
  assert.strictEqual(m.els.get('askPrimaryTxt').textContent, '✦ Bu öyküde ne oldu?');
  assert.ok(findBtn(m.els.get('askGroups'), 'Öykü').textContent.includes('4 soru'));
});

/* ================= Varsayılan ekran ve sıfır istek ================= */

test('açılışta sıfır sağlayıcı isteği: Kişiler/Olaylar kapalı, metin yalnız dokununca gelir, bölüm soruları Sor içinde', async () => {
  const m = mountAsk({ sections: [{ text: 'K'.repeat(6000), marks: [{ offset: 0, label: 'Birinci Bölüm' }] }], end: 6000 });
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(m.calls.length, 0, 'açılışta cevap/özet isteği olmamalı');
  assert.strictEqual(m.aiCalls.length, 1, 'açılışta yalnız kitaba özel grup isteği');
  assert.strictEqual(m.els.get('askName').textContent, "Varak'a Sor");
  assert.strictEqual(m.els.get('askSub').textContent, 'Yalnız okuduğun yere kadar (Birinci Bölüm)');
  assert.strictEqual(m.els.get('askHome').hidden, false, 'boş sohbette ana pano görünür');
  assert.strictEqual(m.els.get('askSugs').hidden, true, 'boş panoda alttaki çipler gizli');
  assert.strictEqual(m.els.get('askCast').hidden, true);
  assert.strictEqual(m.els.get('askEvents').hidden, true);
  assert.strictEqual(m.els.get('askChapters').hidden, true);
  assert.strictEqual(m.els.get('askRecapCard').innerHTML, '', 'Olaylar açılmadan hatırlatma metni DOM’a yazılmamalı');
  assert.strictEqual(m.els.get('askPrimaryTxt').textContent, '✦ Bu bölümde ne oldu?');
  await flush(8);
  findBtn(m.els.get('askGroups'), 'Bölüm').onclick();
  assert.strictEqual(m.els.get('askOffer').hidden, false);
  assert.strictEqual(m.els.get('askOffer').textContent, '✦ Bu bölüme özel sorular');

  m.els.get('askBackVarak').onclick();

  // Olaylar'a dokun: zero API, kapalı bölüm listesi, kayıtlı hatırlatma yok
  m.els.get('askEventsBtn').onclick();
  assert.strictEqual(m.calls.length, 0);
  assert.strictEqual(m.els.get('askEvents').hidden, false);
  assert.ok(m.els.get('askRecapCard').textContent.includes('Nerede kalmıştım?'));
  assert.ok(findBtn(m.els.get('askRecapCard'), 'Hatırlatma oluştur (1 istek)'));
  assert.strictEqual(m.els.get('askChaptersBtn').hidden, false);
  assert.strictEqual(m.els.get('askChapters').hidden, true, 'Bölüm bölüm bak başlangıçta kapalı');
  assert.strictEqual(m.els.get('askChapters').innerHTML, '');
  assert.strictEqual(m.calls.length, 0);

  // Bölüm bölüm bak'a dokun: zero API, yalnız okunmuş bölüm listesi
  m.els.get('askChaptersBtn').onclick();
  assert.strictEqual(m.calls.length, 0);
  assert.strictEqual(m.els.get('askChapters').hidden, false);
  const chBtns = findButtons(m.els.get('askChapters'), b => b.className === 'askChapterHead');
  assert.strictEqual(chBtns.length, 1);
  chBtns[0].onclick();
  assert.strictEqual(m.calls.length, 0, 'bölüm açmak istek yapmamalı');
  assert.ok(findBtn(m.els.get('askChapters'), 'Özet oluştur (1 istek)'));
});

/* ================= Olaylar: hatırlatma ve bölüm özetleri ================= */

test('Olaylar: eski uzun kayıtlı hatırlatma yerel iki cümle önizlenir; Tamamını gör ve güncelleme tek istek', async () => {
  const store = {};
  const long = 'Vittoria ve Langdon Roma’ya ulaştı. Çalınan karşımadde kutusunun geri sayımı sürüyor. Üçüncü cümle saklanır.';
  seedRecap(store, long, 5000);
  let release;
  const m = mountAsk({
    store, sections: [{ text: 'K'.repeat(6000), marks: [{ offset: 0, label: 'Birinci Bölüm' }] }], end: 6000,
    fetchHandler: async () => {
      await new Promise(r => { release = r; });
      return { ok: true, status: 200, json: async () => okJson('Yeni iki cümle. İkinci cümle.') };
    },
  });
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(m.calls.length, 0);
  m.els.get('askEventsBtn').onclick();
  assert.strictEqual(m.calls.length, 0, 'Olaylar’a dokunmak sıfır istek');
  const card = m.els.get('askRecapCard');
  assert.ok(card.textContent.includes('Vittoria ve Langdon Roma’ya ulaştı. Çalınan karşımadde kutusunun geri sayımı sürüyor.…'));
  assert.ok(!card.textContent.includes('Üçüncü cümle saklanır.'), 'uzun eski özet kısa önizlenmeli');
  const more = findBtn(card, 'Tamamını gör');
  assert.ok(more);
  more.onclick();
  assert.strictEqual(m.calls.length, 0, 'Tamamını gör yerel olmalı');
  assert.ok(m.els.get('askRecapCard').textContent.includes('Üçüncü cümle saklanır.'));

  const upd = findBtn(m.els.get('askRecapCard'), 'Özeti güncelle (1 istek)');
  assert.ok(upd && !upd.disabled);
  upd.onclick();
  await flush(3);
  assert.strictEqual(m.calls.length, 1, 'açık eylem tek istek başlatmalı');
  const running = findBtn(m.els.get('askRecapCard'), 'Özetleniyor');
  assert.ok(running && running.disabled, 'sürerken düğme kilitlenmeli');
  // Aynı işlem sürerken ikinci tıklama (eski düğme üzerinden bile) ikinci istek üretmez
  upd.onclick();
  await flush(3);
  assert.strictEqual(m.calls.length, 1, 'aynı özet sürerken tekrar istek yok');
  assert.ok(m.calls[0].text.includes('iki kısa cümle'));
  release();
  await flush(12);
  assert.strictEqual(m.calls.length, 1);
  const saved = JSON.parse(m.lsMap.get('varak.askSum.book-1'));
  assert.strictEqual(saved.recaps.novel.text, 'Yeni iki cümle. İkinci cümle.');
  assert.ok(m.els.get('askRecapCard').textContent.includes('Yeni iki cümle. İkinci cümle.'));
});

test('Olaylar: hatırlatma yokken oluşturma açık eylemle tek istek; hata kayıtlı metni korur ve yeniden dener', async () => {
  const store = {};
  seedRecap(store, 'Eski kayıtlı metin. İkinci cümle. Üçüncü.', 5000);
  let mode = 'fail';
  const m = mountAsk({
    store, sections: [{ text: 'K'.repeat(6000), marks: [{ offset: 0, label: 'Birinci Bölüm' }] }], end: 6000,
    fetchHandler: async () => {
      if (mode === 'fail') return { ok: false, status: 503, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => okJson('Taze özet.') };
    },
  });
  await m.sandbox.VarakAsk.open();
  m.els.get('askEventsBtn').onclick();
  const upd = findBtn(m.els.get('askRecapCard'), 'Özeti güncelle (1 istek)');
  upd.onclick();
  await flush(12);
  assert.strictEqual(m.calls.length, 1);
  assert.ok(m.els.get('askRecapCard').textContent.includes('Eski kayıtlı metin.'), 'hata kayıtlı metni silmemeli');
  assert.ok(!m.els.get('askRecapCard').textContent.includes('Taze özet.'));
  const retry = findBtn(m.els.get('askRecapCard'), 'Özeti güncelle (1 istek)');
  assert.ok(retry && !retry.disabled, 'yeniden deneme açık eylem olmalı');
  assert.strictEqual(m.calls.length, 1, 'otomatik yeniden deneme yok');
  mode = 'ok';
  retry.onclick();
  await flush(12);
  assert.strictEqual(m.calls.length, 2);
  assert.ok(m.els.get('askRecapCard').textContent.includes('Taze özet.'));

  // Kayıtlı özet yoksa: önce buton görünür, tıklanınca tek istek
  const m2 = mountAsk({
    sections: [{ text: 'K'.repeat(6000), marks: [{ offset: 0, label: 'Birinci Bölüm' }] }], end: 6000,
    fetchHandler: async () => ({ ok: true, status: 200, json: async () => okJson('İki kısa cümle. İkincisi.') }),
  });
  await m2.sandbox.VarakAsk.open();
  m2.els.get('askEventsBtn').onclick();
  assert.strictEqual(m2.calls.length, 0, 'hatırlatma yokken açmak istek yapmaz');
  const make = findBtn(m2.els.get('askRecapCard'), 'Hatırlatma oluştur (1 istek)');
  assert.ok(make);
  make.onclick();
  await flush(12);
  assert.strictEqual(m2.calls.length, 1);
  assert.ok(m2.els.get('askRecapCard').textContent.includes('İki kısa cümle. İkincisi.'));
});

test('Bölüm bölüm bak: okunmuş bölümler, ileri metin gönderilmez, önbellekten sıfır istek, geriye dönünce gizlenir', async () => {
  const secs = [
    { text: 'Birinci bölüm. ' + 'A'.repeat(4000), marks: [{ offset: 0, label: 'Birinci Bölüm' }] },
    { text: 'İkinci bölüm başı. ' + 'B'.repeat(6000) + 'GELECEK_METIN ' + 'C'.repeat(3500), marks: [{ offset: 0, label: 'İkinci Bölüm' }] },
    { text: 'Üçüncü bölüm. ' + 'D'.repeat(4000), marks: [{ offset: 0, label: 'Üçüncü Bölüm' }] },
  ];
  const m = mountAsk({
    sections: secs, idx: 1, end: 5000,
    fetchHandler: async call => {
      assert.ok(call.text.startsWith('BÖLÜM METNİ'));
      assert.ok(call.text.includes('İkinci bölüm başı.'));
      assert.ok(!call.text.includes('GELECEK_METIN'), 'kısmen okunan bölümde ileri metin gönderilmemeli');
      assert.ok(!call.text.includes('Üçüncü bölüm.'), 'sonraki bölüm gönderilmemeli');
      return { ok: true, status: 200, json: async () => okJson('- İkinci bölüm özeti.') };
    },
  });
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(m.calls.length, 0);
  m.els.get('askEventsBtn').onclick();
  m.els.get('askChaptersBtn').onclick();
  assert.strictEqual(m.calls.length, 0);
  const heads = () => findButtons(m.els.get('askChapters'), b => b.className === 'askChapterHead');
  assert.deepStrictEqual(heads().map(b => b.textContent), ['Birinci Bölüm', 'İkinci Bölüm şu ana kadar']);
  assert.ok(!m.els.get('askChapters').textContent.includes('Üçüncü Bölüm'));
  heads()[1].onclick();
  assert.strictEqual(m.calls.length, 0, 'bölümü açmak istek yapmaz');
  const make = findBtn(m.els.get('askChapters'), 'Özet oluştur (1 istek)');
  assert.ok(make);
  make.onclick();
  await flush(12);
  assert.strictEqual(m.calls.length, 1, 'özet oluştur tek istek');
  const saved = JSON.parse(m.lsMap.get('varak.askSum.book-1'));
  assert.ok(saved.chapterRecaps.novel['1:0'].text.includes('İkinci bölüm özeti.'));
  assert.ok(m.els.get('askChapters').textContent.includes('İkinci bölüm özeti.'));

  // Yeniden açıp aynı bölümü göstermek sıfır istek
  await m.sandbox.VarakAsk.open();
  const afterReopenCalls = m.calls.length;
  m.els.get('askEventsBtn').onclick();
  m.els.get('askChaptersBtn').onclick();
  heads()[1].onclick();
  assert.strictEqual(m.calls.length, afterReopenCalls, 'kayıtlı bölüm özeti önbellekten sıfır istekle gelmeli');
  assert.ok(m.els.get('askChapters').textContent.includes('İkinci bölüm özeti.'));

  // Geriye dönünce o bölümün ileri özeti görünmez, ileri geçmiş önizlemesi de sızmaz
  m.threads.push({ id: 'book-1|varak', bookId: 'book-1', threadKey: 'varak', kind: 'varak', displayName: 'Varak', updatedAt: 10, turns: [
    { q: 'İleri soru?', a: 'GELECEK_CEVAP', n: 6200, provider: 'gemini', at: 10 },
  ] });
  m.state.idx = 1; m.state.end = 1500;
  await m.sandbox.VarakAsk.open();
  m.els.get('askEventsBtn').onclick();
  m.els.get('askChaptersBtn').onclick();
  findButtons(m.els.get('askChapters'), b => b.className === 'askChapterHead')[1].onclick();
  assert.ok(!m.els.get('askChapters').textContent.includes('İkinci bölüm özeti.'), 'geriye dönünce ileri bölüm özeti gizlenmeli');
  assert.ok(findBtn(m.els.get('askChapters'), 'Özet oluştur (1 istek)'));
  m.els.get('askHistBtn').onclick();
  assert.ok(!m.els.get('askHist').textContent.includes('GELECEK_CEVAP'), 'geçmiş önizlemesi ileri turu sızdırmamalı');
  assert.ok(!m.els.get('askHistList').textContent.includes('İleri soru?'));
});

test('Bölüm özeti: tek uçuş, hata kayıtlı özeti korur; başka kitap/öykü kapsamına karışmaz', async () => {
  const secs = [{ text: 'Birinci bölüm metni. ' + 'A'.repeat(3000), marks: [{ offset: 0, label: 'Birinci Bölüm' }] }];
  let release;
  let fail = false;
  const m = mountAsk({
    sections: secs, idx: 0, end: secs[0].text.length,
    fetchHandler: async () => {
      if (fail) return { ok: false, status: 503, json: async () => ({}) };
      await new Promise(r => { release = r; });
      return { ok: true, status: 200, json: async () => okJson('Bölüm özeti.') };
    },
  });
  await m.sandbox.VarakAsk.open();
  m.els.get('askEventsBtn').onclick();
  m.els.get('askChaptersBtn').onclick();
  findButtons(m.els.get('askChapters'), b => b.className === 'askChapterHead')[0].onclick();
  const go = findBtn(m.els.get('askChapters'), 'Özet oluştur (1 istek)');
  go.onclick();
  await flush(3);
  assert.strictEqual(m.calls.length, 1);
  go.onclick();
  await flush(3);
  assert.strictEqual(m.calls.length, 1, 'aynı bölüm özeti sürerken ikinci istek yok');
  release();
  await flush(12);
  assert.ok(m.els.get('askChapters').textContent.includes('Bölüm özeti.'));
  // Güncelleme hatası: kayıtlı metin kalır, ret açık eylem
  fail = true;
  const upd = findBtn(m.els.get('askChapters'), 'Özeti güncelle (1 istek)');
  upd.onclick();
  await flush(12);
  assert.strictEqual(m.calls.length, 2);
  assert.ok(m.els.get('askChapters').textContent.includes('Bölüm özeti.'), 'hata önbellekteki metni korumalı');
  assert.ok(findBtn(m.els.get('askChapters'), 'Özeti güncelle (1 istek)'));

  // Öykü modunda ayrı kapsam
  const mStory = mountAsk({
    book: { id: 'book-story', genres: ['Öykü'] },
    sections: [{ text: 'Öykü metni. ' + 'S'.repeat(3000), marks: [{ offset: 0, label: 'Öykü A' }] }],
    end: 1000,
    fetchHandler: async () => ({ ok: true, status: 200, json: async () => okJson('Öykü bölüm özeti.') }),
  });
  await mStory.sandbox.VarakAsk.open();
  mStory.els.get('askEventsBtn').onclick();
  mStory.els.get('askChaptersBtn').onclick();
  findButtons(mStory.els.get('askChapters'), b => b.className === 'askChapterHead')[0].onclick();
  findBtn(mStory.els.get('askChapters'), 'Özet oluştur (1 istek)').onclick();
  await flush(12);
  assert.strictEqual(mStory.calls.length, 1);
  const sstore = JSON.parse(mStory.lsMap.get('varak.askSum.book-story'));
  assert.ok(sstore.chapterRecaps['story|0:0']['0:0'].text.includes('Öykü bölüm özeti.'));
  assert.ok(!sstore.chapterRecaps.novel || !Object.keys(sstore.chapterRecaps.novel).length, 'öykü özeti roman kapsamına yazılmamalı');
});

/* ================= Bağlam özeti tek kopya ================= */

test('Baştakileri özetle yalnız gerçek kırpılmada tek yerde; özet kartında kopyası yok', async () => {
  const secs = [{ text: 'Uzun metin. ' + 'M'.repeat(210000), marks: [{ offset: 0, label: '12' }] }];
  const m = mountAsk({ cfg: { provider: 'deepseek' }, sections: secs, end: secs[0].text.length });
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(m.calls.length, 0);
  assert.strictEqual(m.els.get('askClipNote').hidden, false);
  const clipBtns = findButtons(m.els.get('askClipNote'), b => b.textContent.includes('Baştakileri özetle'));
  assert.strictEqual(clipBtns.length, 1);
  assert.strictEqual(clipBtns[0].textContent, 'Baştakileri özetle');
  // Olaylar açıkken bile ikinci kopya yok
  m.els.get('askEventsBtn').onclick();
  assert.strictEqual(m.calls.length, 0);
  const allChunkBtns = [...m.els.values()].flatMap(root => findButtons(root, b => b.textContent.includes('Baştakileri özetle')));
  assert.strictEqual(allChunkBtns.length, 1, 'tek işlem tek yerde kalmalı');
  assert.strictEqual(findButtons(m.els.get('askRecapCard'), b => b.textContent.includes('Baştakileri özetle')).length, 0);
  // Açık eylemle tek istek
  clipBtns[0].onclick();
  await flush(15);
  assert.strictEqual(m.calls.length, 1);
  assert.strictEqual(m.calls[0].isDeepSeek, true);
  // Kısa metinde uyarı/buton yok
  const m2 = mountAsk({ cfg: { provider: 'deepseek' }, sections: [{ text: 'Kısa metin.', marks: [{ offset: 0, label: '1' }] }] });
  await m2.sandbox.VarakAsk.open();
  assert.strictEqual(m2.els.get('askClipNote').hidden, true);
  assert.strictEqual(findButtons(m2.els.get('mAsk'), b => b.textContent.includes('Baştakileri özetle')).length, 0);
});

/* ================= Bölüm yazısı tek biçim (v104.11) ================= */

test('chapterName: yalnız salt sayısal bölüm yazıları "N. bölüm" olur, gerisi aynen kalır', () => {
  for (const [raw, want] of [
    ['27', '27. bölüm'], ['027', '27. bölüm'], ['65.', '65. bölüm'], ['27. bölüm', '27. bölüm'],
    ['Bölüm 33', '33. bölüm'], ['BÖLÜM 33', '33. bölüm'], ['bölüm 33.', '33. bölüm'], ['33. Bölüm', '33. bölüm'], ['33 BÖLÜM', '33. bölüm'],
    ['Bölüm 33 – Roma', 'Bölüm 33 – Roma'], ['33. Bölüm: Roma', '33. Bölüm: Roma'], ['İkinci Bölüm', 'İkinci Bölüm'],
    ['Bölüm', 'Bölüm'], ['Önsöz', 'Önsöz'], ['Bölüm 3 / 3', 'Bölüm 3 / 3'], ['', ''], ['   ', ''], [null, ''],
  ]) assert.strictEqual(A.chapterName(raw), want, JSON.stringify(raw));
  assert.strictEqual(A.chapterName('1984', true), '1984', 'öykü adı sayı olsa da değişmez');
});

const bookWith = (...labels) => labels.map(label => ({ text: 'Metin '.repeat(2000), marks: [{ offset: 0, label }] }));

test('başlık altı, Olaylar kartı ve bölüm listesi aynı biçimi yazar; geri atlamada da', async () => {
  const m = mountAsk({ sections: bookWith('BÖLÜM 027', 'Bölüm 33', 'Bölüm 34 – Roma'), idx: 1, end: 12000 });
  const sub = () => m.els.get('askSub').textContent;
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(sub(), 'Yalnız okuduğun yere kadar (33. bölüm)');
  m.els.get('askEventsBtn').onclick();
  m.els.get('askChaptersBtn').onclick();
  assert.ok(m.els.get('askRecapCard').textContent.includes('33. bölüm'));
  assert.ok(!m.els.get('askRecapCard').textContent.includes('Bölüm 33'));
  const titles = () => findAll(m.els.get('askChapters'), c => c.className === 'askChapterTitle').map(c => c.textContent);
  assert.deepStrictEqual(titles(), ['27. bölüm', '33. bölüm']);

  m.state.idx = 0;
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(sub(), 'Yalnız okuduğun yere kadar (27. bölüm)', 'geri atlama');

  m.state.idx = 2;
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(sub(), 'Yalnız okuduğun yere kadar (Bölüm 34 – Roma)');
});

test('spoiler uyarısı ekrandaki ve kayıtlı bölümü aynı biçimde yazar', async () => {
  const m = mountAsk({
    sections: bookWith('BÖLÜM 33', '079. Bölüm'), idx: 1, end: 12000, cfg: { warn: true },
    store: { 'varak.askRead2.book-1': JSON.stringify({ s: 0, o: 6000 }) },
  });
  await m.sandbox.VarakAsk.open();
  await flush(12);
  const warn = m.els.get('askWarn').textContent;
  assert.ok(warn.includes('Ekranda 79. bölüm açık') && warn.includes('kayıtlı okuma yerin 33. bölüm'), warn);
});

test('öykü adı sayıyla yazılsa da başlıkta aynen kalır', async () => {
  const m = mountAsk({ book: { genres: ['Öykü'] }, sections: bookWith('1984') });
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(m.els.get('askSub').textContent, 'Yalnız bu öyküde okuduğun yere kadar (1984)');
});

/* ================= Kısaltma satırı gerçek miktarı söyler (v104.11) ================= */

const LIMITS = { deepseek: A.DEEPSEEK_MAX_CHARS, gemini: A.MAX_CHARS };
const bigSummary = (endPos, length = 1000) => ({ startPos: 0, endPos, text: 'S'.repeat(length) });

test('clipInfo: iki sağlayıcı sınırında -1, eşit, +1 ve gönderilen metin miktarı', () => {
  for (const [provider, limit] of Object.entries(LIMITS)) {
    for (const d of [-1, 0, 1]) {
      const info = A.clipInfo('x'.repeat(limit + d), provider);
      assert.strictEqual(info.clipped, d === 1, provider + ' ' + d);
      assert.strictEqual(info.sent, Math.min(limit, limit + d), provider + ' ' + d);
    }
  }
});

test('clipInfo: özetli öykü gerçek istekle aynı bütçeyi kullanır', () => {
  const text = 'x'.repeat(LIMITS.deepseek + 5000), summaries = [bigSummary(1000)];
  for (const story of [false, true]) {
    const real = A.composeBookPrefix({ bookText: text, summaries, provider: 'deepseek', story });
    const info = A.clipInfo(text, 'deepseek', summaries, story);
    assert.strictEqual(info.recentLen, real.recentLen);
    assert.strictEqual(info.sent, real.prefix.length);
    assert.strictEqual(info.clipped, true);
  }
});

// en fazla 50 parça × en fazla 4000 harf; 4000'de özet bloğu tek başına DeepSeek sınırını aşar (200141)
const fifty = size => Array.from({ length: 50 }, (_, i) => ({ startPos: i, endPos: i + 1, text: String.fromCharCode(0x100 + i).repeat(size) }));

test('özet bloğu sınırı aşamaz: son metne pay ayrılır, sığmazsa en eski özetler düşer', () => {
  const limit = LIMITS.deepseek;
  const raw = 'a'.repeat(50) + 'Ω'.repeat(100000);
  for (const size of [3806, 3807, 3859, 4000]) {
    for (const story of [false, true]) {
      const comp = A.composeBookPrefix({ bookText: raw, summaries: fifty(size), provider: 'deepseek', story });
      assert.ok(comp.prefix.length <= limit, size + ' sınır aşıldı: ' + comp.prefix.length);
      assert.ok(comp.recentLen >= limit / 4, size + ' son metin payı: ' + comp.recentLen);
      assert.strictEqual(comp.clipped, true);
      assert.ok(comp.usedSummaries.length < 50);
      assert.strictEqual(comp.usedSummaries.at(-1).endPos, 50, 'en yeni özet kalır');
      assert.ok(comp.usedSummaries[0].startPos > 0, 'en eskiler düşer');
    }
  }
});

test('kısa son metin tam gider; yalnız gerektiği kadar eski özet düşer', () => {
  const summaries = fifty(4000).map((e, i) => ({ ...e, startPos: i * 10000, endPos: (i + 1) * 10000 }));
  const comp = A.composeBookPrefix({ bookText: 'a'.repeat(500000) + 'Ω'.repeat(5000), summaries, provider: 'deepseek' });
  assert.ok(comp.prefix.length <= LIMITS.deepseek);
  assert.strictEqual(comp.recentLen, 5000);
  assert.strictEqual(comp.usedSummaries.length, 48);
  assert.strictEqual(comp.clipped, true, 'düşen özetlerin metni tam kapsanmıyor');
});

test('kesim noktası UTF-16 vekil çiftini bölmez', () => {
  const limit = LIMITS.deepseek;
  const lone = /^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/;
  const cut = A.clipBook('😀' + 'a'.repeat(limit - 1), 'deepseek');
  assert.strictEqual(cut, 'a'.repeat(limit - 1));

  const one = [{ startPos: 0, endPos: 10, text: 'Özet.' }];
  const plain = A.composeBookPrefix({ bookText: 'x'.repeat(10) + 'a'.repeat(limit), summaries: one, provider: 'deepseek' });
  const emoji = 'x'.repeat(10) + '😀' + 'a'.repeat(plain.recentLen - 1);
  const comp = A.composeBookPrefix({ bookText: emoji, summaries: one, provider: 'deepseek' });
  assert.ok(!comp.prefix.includes('\uD83D') && !comp.prefix.includes('\uDE00'), 'yarım emoji gitmez');
  assert.strictEqual(comp.recentLen, plain.recentLen - 1);

  // parça planı da çiftin ortasında bitmez
  const text = 'a'.repeat(39999) + '😀' + 'b'.repeat(200000);
  const plan = A.planNextSummaryChunk({ text, summaries: [], provider: 'deepseek' });
  assert.strictEqual(plan.endPos, 39999);
  assert.ok(!lone.test(plan.slice));
  const next = A.planNextSummaryChunk({ text, summaries: [{ startPos: 0, endPos: 40000, text: 'Özet.' }], provider: 'deepseek' });
  assert.ok(next.slice.startsWith('😀'), 'eski kayıt çifti bölmüşse çift bütün alınır');
});

test('özetlerin kapsamadığı boşluklar ham metinle dolar', () => {
  const raw = 'A'.repeat(100) + 'B'.repeat(100) + 'C'.repeat(50) + 'D'.repeat(50);
  const summaries = [{ startPos: 100, endPos: 200, text: 'Birinci özet.' }, { startPos: 250, endPos: 260, text: 'İkinci özet.' }];
  const comp = A.composeBookPrefix({ bookText: raw, summaries, provider: 'deepseek' });
  const at = x => comp.prefix.indexOf(x);
  for (const x of ['A'.repeat(100), 'Birinci özet.', 'C'.repeat(50), 'İkinci özet.', 'D'.repeat(40)]) assert.ok(at(x) >= 0, x);
  assert.ok(at('A'.repeat(100)) < at('Birinci özet.') && at('Birinci özet.') < at('C'.repeat(50)) && at('C'.repeat(50)) < at('İkinci özet.'), 'kitap sırası');
  assert.strictEqual(comp.clipped, false);
});

test('sığmayan boşluk kısaltılır ve clipped işaretlenir', () => {
  const raw = 'A'.repeat(250000) + 'B'.repeat(100);
  const comp = A.composeBookPrefix({ bookText: raw, summaries: [{ startPos: 250000, endPos: 250100, text: 'Özet.' }], provider: 'deepseek' });
  assert.strictEqual(comp.prefix.length, LIMITS.deepseek);
  assert.strictEqual(comp.clipped, true);
});

test('chapterName güvenli tam sayıyı aşan numarayı yuvarlamaz', () => {
  assert.strictEqual(A.chapterName('9007199254740991'), '9007199254740991. bölüm');
  for (const raw of ['9007199254740993', 'Bölüm 12345678901234567890', '9007199254740992.']) assert.strictEqual(A.chapterName(raw), raw);
});

const clipText = m => (m.els.get('askClipNote').hidden ? '' : findAll(m.els.get('askClipNote'), c => c.className === 'askClipTxt')[0].textContent);
// başlık işareti verilmezse okunan metin tam n harftir (sınır denemesi için)
const longBook = (n, label) => [{ text: 'M'.repeat(n), marks: label ? [{ offset: 0, label }] : [] }];

test('kısaltma satırı: gerçek miktar, sağlayıcı sınırı, geçmiş, yeniden açma ve anahtarsız', async () => {
  for (const [provider, limit] of Object.entries(LIMITS)) {
    const k = (limit / 1000).toLocaleString('tr-TR');
    for (const d of [-1, 0, 1]) {
      const m = mountAsk({ cfg: { provider }, sections: longBook(limit + d) });
      await m.sandbox.VarakAsk.open();
      assert.strictEqual(clipText(m), d === 1 ? `Okuduğun kısmın son ~${k} bin karakteri okunuyor` : '', provider + ' ' + d);
    }
  }
  const m = mountAsk({ cfg: { provider: 'deepseek' }, sections: longBook(210000) });
  await m.sandbox.VarakAsk.open();
  const line = clipText(m);
  assert.ok(line.startsWith('Okuduğun kısmın'), line);
  m.els.get('askHistBtn').onclick();
  assert.strictEqual(m.els.get('askClipNote').hidden, true, 'geçmiş ekranında satır yok');
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(clipText(m), line, 'yeniden açınca aynı satır');
  const noKey = mountAsk({ cfg: { provider: 'deepseek', key: '' }, sections: longBook(210000) });
  await noKey.sandbox.VarakAsk.open();
  assert.strictEqual(noKey.els.get('askClipNote').hidden, true);
});

test('kısaltma satırı: özetten sonra kalan miktar ve öyküde öykü ifadesi', async () => {
  const sum = JSON.stringify({ v: 1, novel: [bigSummary(1000, 4000)], stories: { '0:0': [bigSummary(1000, 4000)] } });
  for (const [genres, head] of [[[], 'Okuduğun kısmın'], [['Öykü'], 'Bu öyküde okuduğun kısmın']]) {
    const story = genres.length > 0;
    const sections = longBook(260000, story ? 'Deniz' : '12');
    const m = mountAsk({ book: { genres }, cfg: { provider: 'deepseek' }, sections, store: { 'varak.askSum.book-1': sum } });
    await m.sandbox.VarakAsk.open();
    const info = clipText(m);
    const n = Number((/~(\d+) bin/.exec(info) || [])[1]);
    assert.ok(info.startsWith(head), info);
    assert.ok(n >= 195 && n <= 196, 'özet düşülünce ~196 bin kalır: ' + info);
  }
});

/* ================= Kişiler ve karakter sohbeti ================= */

test('Kişiler tek yüzey: kapalı açılır, arama; kartta yalnız karakter sohbeti; açık dönüş', async () => {
  const store = {};
  seedCast(store, [
    { name: 'Maximilian Kohler', aliases: ['Bay Kohler'], greet: 'CERN direktörüyüm.', qs: ['Ne oldu?'] },
    { name: 'Vittoria Vetra', aliases: [], greet: 'Fizikçiyim.', qs: ['Antimadde nedir?'] },
  ], 1000);
  const m = mountAsk({
    store, sections: [{ text: 'K'.repeat(6000), marks: [{ offset: 0, label: '1' }] }], end: 6000,
    fetchHandler: async call => ({ ok: true, status: 200, json: async () => okJson('Varak cevabı.') }),
  });
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(m.calls.length, 0);
  assert.strictEqual(m.els.get('askCast').hidden, true);
  assert.ok(m.els.get('askCastBtn').textContent.includes('Kişiler') && m.els.get('askCastBtn').textContent.includes('2 kişi'));
  m.els.get('askCastBtn').onclick();
  assert.strictEqual(m.els.get('askCast').hidden, false);
  assert.strictEqual(m.calls.length, 0, 'listeyi açmak sıfır istek');
  const cards = m.els.get('askCastList').children.filter(c => c.className === 'askCastItem');
  assert.strictEqual(cards.length, 2);
  assert.ok(!cards[0].textContent.includes('Varak’a sor') && cards[0].textContent.includes('Maximilian Kohler ile konuş'));
  // Arama sıfır istek
  m.els.get('askCastSearch').value = 'vittoria';
  m.els.get('askCastSearch').oninput({ target: { value: 'vittoria' } });
  assert.strictEqual(m.els.get('askCastList').children.filter(c => c.className === 'askCastItem').length, 1);
  assert.strictEqual(m.calls.length, 0);
  // Karakter sohbeti: açık rol çubuğu ve dönüş; sıfır yeni istek
  m.els.get('askCastSearch').value = '';
  m.els.get('askCastSearch').oninput({ target: { value: '' } });
  const chatBtn = findBtn(m.els.get('askCastList'), 'Maximilian Kohler ile konuş');
  chatBtn.onclick();
  assert.strictEqual(m.els.get('askName').textContent, 'Maximilian Kohler');
  assert.strictEqual(m.els.get('askBackVarak').hidden, false);
  assert.ok(m.els.get('askBackVarak'));
  assert.ok(m.els.get('askPersonNote').textContent.includes('rolünde'));
  assert.strictEqual(m.els.get('askHome').hidden, true, 'karakter sohbetinde grup ve Kişiler/Olaylar kartları gizli');
  assert.ok(m.els.get('askThread').textContent.includes('CERN direktörüyüm.'));
  const charQs = m.els.get('askSugs').children.filter(c => c.tagName === 'BUTTON').map(c => c.textContent);
  assert.deepStrictEqual(charQs, ['✦ Ne oldu?']);
  assert.strictEqual(m.calls.length, 0, 'kişiye geçmek istek yapmamalı');
  m.els.get('askBackVarak').onclick();
  assert.strictEqual(m.els.get('askName').textContent, "Varak'a Sor");
  assert.strictEqual(m.els.get('askBackVarak').hidden, true);
  assert.strictEqual(m.els.get('askHome').hidden, false, 'geri dönüş ana ekrana');
  // Yeni açılış daima Varak'a döner
  m.els.get('askCastBtn').onclick();
  findBtn(m.els.get('askCastList'), 'Maximilian Kohler ile konuş').onclick();
  assert.strictEqual(m.els.get('askName').textContent, 'Maximilian Kohler');
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(m.els.get('askName').textContent, "Varak'a Sor");
  assert.strictEqual(m.els.get('askBackVarak').hidden, true);
});

test('Kişiler: ekran açılınca kendiliğinden tek istek, düğme yok; ileri kişi listesi ve öykü modu sınırı', async () => {
  const text = ('Ali "Ben geldim." dedi. Ali eve girdi. ').repeat(12) + 'K'.repeat(6000);
  const list = [{ name: 'Ali', aliases: [], lead: true, greet: 'Ben Ali.', questions: ['Neredesin?'] }];
  const m = mountAsk({ sections: [{ text, marks: [{ offset: 0, label: '1' }] }], cast: () => reply(JSON.stringify({ list })) });
  await m.sandbox.VarakAsk.open();
  await flush(20);
  assert.strictEqual(m.castCalls.length, 1);
  assert.strictEqual(m.calls.length, 0);
  m.els.get('askCastBtn').onclick();
  assert.ok(m.els.get('askCastList').textContent.includes('Ali ile konuş'));
  assert.ok(!findBtn(m.els.get('askCastList'), '(1 istek)'), 'düğme yok');
  await m.sandbox.VarakAsk.open();
  await flush(20);
  assert.strictEqual(m.castCalls.length, 1, 'aynı yerde yeniden istek yok');

  // hata: küçük not ve "Tekrar dene"; aynı açılışta (ör. Ayarlar'dan dönünce) kendiliğinden yinelenmez
  const bad = mountAsk({ sections: [{ text, marks: [{ offset: 0, label: '1' }] }] });
  await bad.sandbox.VarakAsk.open();
  await flush(20);
  bad.sandbox.VarakAsk.showHome();
  await flush(20);
  assert.strictEqual(bad.castCalls.length, 1);
  bad.els.get('askCastBtn').onclick();
  findBtn(bad.els.get('askCastList'), 'Tekrar dene').onclick();
  await flush(20);
  assert.strictEqual(bad.castCalls.length, 2);

  // İleri liste spoiler: önbellek okunan yerin ilerisindeyse gösterilmez
  const store = {};
  seedCast(store, [{ name: 'Gelecek Kişi', aliases: [], greet: 'İleride.', qs: ['?'] }], 50000);
  const m2 = mountAsk({ store, sections: [{ text: 'K'.repeat(6000), marks: [{ offset: 0, label: '1' }] }], end: 5000 });
  await m2.sandbox.VarakAsk.open();
  m2.els.get('askCastBtn').onclick();
  assert.ok(m2.els.get('askCastList').textContent.includes('spoiler olmaması için gizlendi'));
  assert.ok(!m2.els.get('askCastList').textContent.includes('Gelecek Kişi'));
  assert.strictEqual(m2.calls.length, 0);

  // Öykü modu: Kişiler satırı/paneli yok
  const ms = mountAsk({ book: { genres: ['Öykü'] }, sections: [{ text: 'Öykü. ' + 'K'.repeat(3000), marks: [{ offset: 0, label: 'Öykü A' }] }] });
  await ms.sandbox.VarakAsk.open();
  assert.strictEqual(ms.els.get('askCastBtn').hidden, true);
  assert.strictEqual(ms.els.get('askCast').hidden, true);
  ms.els.get('askCastBtn').onclick();
  assert.strictEqual(ms.els.get('askCast').hidden, true);
});

/* ================= Geçmiş ve gezinme ================= */

test('Geçmiş ikincil kontrolde: arama, spoiler süzgeci, öykü yalıtımı, kişi sohbetine dönüş; sıfır istek', async () => {
  const threads = [
    { id: 'book-1|varak', bookId: 'book-1', threadKey: 'varak', kind: 'varak', displayName: 'Varak', updatedAt: 20, turns: [
      { q: 'Antimadde nedir?', a: 'CERN’de üretilir.', n: 5000, provider: 'gemini', at: 20 },
      { q: 'İleri soru?', a: 'GELECEK_CEVAP', n: 12000, provider: 'gemini', at: 21 },
    ] },
    { id: 'book-1|char|kohler', bookId: 'book-1', threadKey: 'char|kohler', kind: 'char', who: 'Kohler', displayName: 'Kohler', updatedAt: 10, turns: [
      { q: 'Neden beni çağırdın?', a: 'Bir dosttum.', n: 5000, provider: 'gemini', at: 10 },
    ] },
    { id: 'book-1|story|0:0', bookId: 'book-1', threadKey: 'story|0:0', kind: 'story', storyKey: '0:0', displayName: 'Öykü A', updatedAt: 30, turns: [
      { q: 'Öykü sorusu?', a: 'Öykü cevabı.', n: 5000, provider: 'gemini', at: 30 },
    ] },
  ];
  const m = mountAsk({
    threads, sections: [{ text: 'K'.repeat(6000), marks: [{ offset: 0, label: '1' }] }], end: 5000,
  });
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(m.calls.length, 0);
  assert.strictEqual(m.els.get('askHistBtn').textContent, 'Geçmiş (2)');
  m.els.get('askHistBtn').onclick();
  assert.strictEqual(m.calls.length, 0, 'geçmişi açmak sıfır istek');
  assert.strictEqual(m.els.get('askHist').hidden, false);
  assert.strictEqual(m.els.get('askMain').hidden, true);
  assert.strictEqual(m.els.get('askName').textContent, 'Sohbet geçmişi');
  assert.strictEqual(m.els.get('askBackVarak').hidden, false);
  // Geriye dönmüş okumada ileri tur ne listede ne aramada
  assert.ok(!m.els.get('askHistList').textContent.includes('GELECEK_CEVAP'));
  m.els.get('askSearch').value = 'GELECEK';
  m.els.get('askSearch').oninput({ target: { value: 'GELECEK' } });
  assert.strictEqual(m.els.get('askHistList').children.filter(c => c.className === 'askHistItem').length, 0);
  assert.ok(m.els.get('askHistList').textContent.includes('Eşleşen sohbet bulunamadı'));
  m.els.get('askSearch').value = 'kohler';
  m.els.get('askSearch').oninput({ target: { value: 'kohler' } });
  const rows = m.els.get('askHistList').children;
  assert.strictEqual(rows.length, 1);
  assert.ok(rows[0].textContent.includes('Kohler'));
  rows[0].children[0].onclick();
  assert.strictEqual(m.els.get('askHist').hidden, true);
  assert.strictEqual(m.els.get('askName').textContent, 'Kohler');
  assert.strictEqual(m.els.get('askBackVarak').hidden, false);
  assert.strictEqual(m.els.get('askMain').hidden, false);
  assert.ok(m.els.get('askThread').textContent.includes('Neden beni çağırdın?'));
  assert.strictEqual(m.calls.length, 0);
  // Varak'a dön
  m.els.get('askBackVarak').onclick();
  assert.strictEqual(m.els.get('askName').textContent, "Varak'a Sor");
  // Geçmişten geri
  m.els.get('askHistBtn').onclick();
  m.els.get('askBackVarak').onclick();
  assert.strictEqual(m.els.get('askHist').hidden, true);
  assert.strictEqual(m.els.get('askMain').hidden, false);
  assert.strictEqual(m.els.get('askName').textContent, "Varak'a Sor");
  assert.strictEqual(m.els.get('askHistBtn').textContent, 'Geçmiş (2)');
  assert.strictEqual(m.calls.length, 0);

  // Öykü modu: yalnız aktif öykünün geçmişi; başka öykünün önizlemesi sızmaz
  const ms = mountAsk({
    book: { id: 'book-s', genres: ['Öykü'] },
    sections: [{ text: 'Öykü A metni. ' + 'K'.repeat(4000), marks: [{ offset: 0, label: 'Öykü A' }] }],
    end: 4000,
    threads: [
      { id: 'book-s|story|0:0', bookId: 'book-s', threadKey: 'story|0:0', kind: 'story', storyKey: '0:0', displayName: 'Öykü A', updatedAt: 20, turns: [{ q: 'A sorusu?', a: 'A cevabı.', n: 1000, provider: 'gemini', at: 20 }] },
      { id: 'book-s|story|1:0', bookId: 'book-s', threadKey: 'story|1:0', kind: 'story', storyKey: '1:0', displayName: 'Öykü B', updatedAt: 30, turns: [{ q: 'B sırrı?', a: 'BAŞKA_ÖYKÜ_SIRRI', n: 1000, provider: 'gemini', at: 30 }] },
    ],
  });
  await ms.sandbox.VarakAsk.open();
  await flush(4);
  assert.strictEqual(ms.els.get('askHistBtn').textContent, 'Geçmiş (1)');
  ms.els.get('askHistBtn').onclick();
  assert.ok(ms.els.get('askHistList').textContent.includes('Öykü A'));
  assert.ok(!ms.els.get('askHistList').textContent.includes('Öykü B'));
  assert.ok(!ms.els.get('askHistList').textContent.includes('BAŞKA_ÖYKÜ_SIRRI'));
  assert.strictEqual(ms.calls.length, 0);
});

/* ================= Sağlayıcı akışları (Gemini / DeepSeek) ================= */

test('Gemini ve DeepSeek özet akışları: doğrudan/sunucu başlıkları, sıfır açılış, tek açık istek', async () => {
  const mk = provider => mountAsk({
    cfg: { provider, base: provider === 'deepseek' ? 'https://proxy.example/varak' : '', key: provider === 'deepseek' ? 'ds-sahte' : 'gm-sahte' },
    sections: [{ text: 'K'.repeat(6000), marks: [{ offset: 0, label: '1' }] }], end: 6000,
    fetchHandler: async call => ({ ok: true, status: 200, json: async () => call.isDeepSeek ? dsJson('DS özeti.') : okJson('GM özeti.') }),
  });
  for (const prov of ['gemini', 'deepseek']) {
    const m = mk(prov);
    await m.sandbox.VarakAsk.open();
    assert.strictEqual(m.calls.length, 0);
    m.els.get('askEventsBtn').onclick();
    findBtn(m.els.get('askRecapCard'), 'Hatırlatma oluştur (1 istek)').onclick();
    await flush(12);
    assert.strictEqual(m.calls.length, 1);
    const call = m.calls[0];
    if (prov === 'gemini') {
      assert.match(call.url, /generativelanguage\.googleapis\.com\/v1beta\/models\//);
      assert.strictEqual(call.headers['x-goog-api-key'], 'gm-sahte');
      assert.ok(!call.url.includes('gm-sahte') && !JSON.stringify(call.body).includes('gm-sahte'));
      assert.ok(call.body.contents);
    } else {
      assert.strictEqual(call.url, 'https://proxy.example/varak/v1/chat/completions');
      assert.strictEqual(call.headers.Authorization, 'Bearer ds-sahte');
      assert.ok(!call.url.includes('ds-sahte') && !JSON.stringify(call.body).includes('ds-sahte'));
      assert.ok(call.body.messages && call.body.messages[0].role === 'system');
    }
    const store = JSON.parse(m.lsMap.get('varak.askSum.book-1'));
    assert.ok(store.recaps.novel.text.includes(prov === 'gemini' ? 'GM özeti.' : 'DS özeti.'));
    // Cevap altında token satırı varsayılan kapalı; ana yüzeyde kullanım çubuğu yok
    assert.strictEqual(m.els.get('askUsageBar'), undefined);
  }
});

test('soru cevabı: takip çipleri, hata kısayolu, kaydetme ve sohbetin korunması', async () => {
  let errorMode = '';
  const m = mountAsk({
    sections: [{ text: 'Birinci bölüm metni. ' + 'Kelime '.repeat(300) , marks: [{ offset: 0, label: '1' }] }], end: 600,
    fetchHandler: async () => {
      if (errorMode === 'key') return { ok: false, status: 401, json: async () => ({ error: { message: 'API key not valid.' } }) };
      return { ok: true, status: 200, json: async () => okJson('Kısa cevap.') };
    },
  });
  await m.sandbox.VarakAsk.open();
  m.els.get('askIn').value = 'Ne oldu?';
  m.els.get('askForm').onsubmit({ preventDefault() {} });
  await flush(12);
  assert.strictEqual(m.calls.length, 1);
  const follow = m.els.get('askThread').children.find(c => c.className === 'askFollows');
  assert.ok(follow);
  assert.deepStrictEqual(follow.children.map(b => b.textContent), ['Kısaca anlat', 'Daha basit anlat', 'Örnek ver']);
  const saveBtn = findBtn(m.els.get('askThread'), 'Kaydet');
  assert.ok(saveBtn);
  await saveBtn.onclick();
  assert.strictEqual(saveBtn.textContent, 'Kaydedildi ✓');
  assert.strictEqual(m.els.get('askSugs').hidden, false, 'sohbette altta yatay hızlı çipler kalır');
  assert.ok(m.els.get('askSugs').children.some(c => c.tagName === 'BUTTON' && c.textContent.startsWith('✦ ')));
  errorMode = 'key';
  m.els.get('askIn').value = 'Hatalı soru?';
  m.els.get('askForm').onsubmit({ preventDefault() {} });
  await flush(12);
  const errBtn = findBtn(m.els.get('askThread'), 'Ayarları aç');
  assert.ok(errBtn);
  errBtn.onclick();
  assert.strictEqual(m.settingsOpened, 1);
  // Ayarlar düğmesi de aynı yolu açar
  m.els.get('askSettingsBtn').onclick();
  assert.strictEqual(m.settingsOpened, 2);
});

/* ================= v104.07: ana ekrana dönüş, kişi soruları, okuma yeri ================= */

test('cevap ekranından Ana ekran düğmesiyle kartlara dönülür; yeni soru sohbete geri götürür', async () => {
  const m = mountAsk({});
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(m.els.get('askBackVarak').hidden, true, 'ana ekranda geri düğmesi yok');
  askFromGroup(m, 'Bölüm', 'Kimler vardı?');
  await flush(12);
  assert.strictEqual(m.els.get('askHome').hidden, true);
  assert.strictEqual(m.els.get('askBackVarak').hidden, false, 'Varak sohbetinde geri düğmesi görünür');
  assert.strictEqual(m.els.get('askPersonNote').textContent, '');
  m.els.get('askBackVarak').onclick();
  assert.strictEqual(m.els.get('askHome').hidden, false);
  assert.strictEqual(m.els.get('askThread').hidden, true);
  assert.strictEqual(m.els.get('askSugs').hidden, true);
  askFromGroup(m, 'Bölüm', 'Neyi unutmamalıyım?');
  await flush(12);
  assert.strictEqual(m.els.get('askHome').hidden, true);
  assert.ok(m.els.get('askThread').textContent.includes('Kimler vardı?'), 'eski sohbet silinmez');
});

test('kişi sohbetinde yalnız o kişiye sorular: kayıtlı soru yoksa da genel bölüm çipleri çıkmaz', async () => {
  const store = {};
  seedCast(store, [{ name: 'Ali', aliases: [], greet: 'Ben Ali.', qs: [] }, { name: 'Veli', aliases: [], greet: 'Ben Veli.', qs: [] }], 100);
  const m = mountAsk({ store });
  await m.sandbox.VarakAsk.open();
  m.els.get('askCastBtn').onclick();
  findBtn(m.els.get('askCastList'), 'Ali ile konuş').onclick();
  const chips = () => m.els.get('askSugs').children.filter(c => c.tagName === 'BUTTON').map(c => c.textContent);
  assert.deepStrictEqual(chips(), ['✦ Şu an neredesin?', '✦ Veli hakkında ne düşünüyorsun?', '✦ Şu an ne hissediyorsun?']);
  // kişi listesi sonradan değişse de genel çipler gelmez
  m.lsMap.delete('varak.askWho.book-1');
  m.els.get('askChatTab').onclick();
  assert.ok(!chips().some(c => /bölümde|Kimler vardı/.test(c)), chips().join(' | '));
});

test('uyarı, ekrandaki bölümü ve kayıtlı okuma yerini birlikte söyler', async () => {
  const sections = [64, 79].map(n => ({ text: 'Metin '.repeat(2000), marks: [{ offset: 0, label: n + '.' }] }));
  const m = mountAsk({ sections, idx: 1, end: 6000, cfg: { warn: true }, store: { 'varak.askRead2.book-1': JSON.stringify({ s: 0, o: 6000 }) } });
  await m.sandbox.VarakAsk.open();
  await flush(12);
  const warn = m.els.get('askWarn').textContent;
  assert.ok(warn.includes('Ekranda 79. bölüm açık') && warn.includes('kayıtlı okuma yerin 64. bölüm'), warn);
  assert.strictEqual(m.els.get('askSub').textContent, 'Yalnız okuduğun yere kadar (64. bölüm)');
  // "Evet" denince kayıtlı yer ekrana yetişir; panel kapatılmadan başlık güncellenir
  findBtn(m.els.get('askWarn'), 'Evet, buraya kadar anlat').onclick();
  await flush(20);
  assert.strictEqual(m.els.get('askWarn').hidden, true);
  assert.strictEqual(m.els.get('askSub').textContent, 'Yalnız okuduğun yere kadar (79. bölüm)');
});

test('cevap beklenirken ana ekrandan kart basılırsa süren sohbete dönülür, ikinci istek atılmaz', async () => {
  let release;
  const m = mountAsk({ fetchHandler: () => new Promise(r => { release = r; }) });
  await m.sandbox.VarakAsk.open();
  askFromGroup(m, 'Bölüm', 'Kimler vardı?');
  await flush(12);
  m.els.get('askBackVarak').onclick();
  assert.strictEqual(m.els.get('askHome').hidden, false);
  askFromGroup(m, 'Bölüm', 'Neyi unutmamalıyım?');
  assert.strictEqual(m.els.get('askHome').hidden, true);
  assert.strictEqual(m.calls.length, 1);
  release({ ok: true, status: 200, json: async () => okJson('Bitti.') }); // bekleyen istek ve zamanlayıcı kapansın
  await flush(12);
});

/* ================= v104.08: soru grupları ve tam ekran düzeni ================= */

const groupById = (story, id) => A.questionGroups(story).find(g => g.id === id);
const openGroup = (m, title) => findBtn(m.els.get('askGroups'), title).onclick();
const rows = m => ['askGroupList', 'askGroupSugs'].flatMap(id => findAll(m.els.get(id), c => c.className === 'askQRow')).map(r => ({
  ask: r.children[0], star: r.children[1], text: r.children[0].textContent,
}));
const isHome = m => !m.els.get('askHome').hidden;

test('soru grupları: onaylı başlıklar ve sorular; öyküde önceki bölüm sorusu yok', () => {
  const g = A.questionGroups(false);
  assert.deepStrictEqual(g.map(x => x.title), ['Bölüm', 'Kişiler ve ilişkiler', 'Gizem ve ipuçları', 'Mekân ve atmosfer', 'Ana fikir']);
  assert.deepStrictEqual(g[0].questions, ['Bu bölümde ne oldu?', 'Kimler vardı?', 'Neyi unutmamalıyım?', 'Önceki bölümde ne olmuştu?']);
  assert.strictEqual(g[0].special, true);
  assert.deepStrictEqual(g.slice(1).map(x => x.questions.length), [5, 5, 4, 4]);
  const story = A.questionGroups(true).flatMap(x => x.questions);
  assert.ok(!story.some(q => /Önceki bölüm|bölüm/i.test(q)), story.join(' | '));
  assert.ok(story.includes('Bu öyküde ne oldu?') && story.includes('Ana tema / fikir ne?'));
});

test('sıradaki soru: aynı gruptan, sorulmamış olan önce; grup dışı soruda yok', () => {
  const q = groupById(false, 'gizem').questions;
  assert.strictEqual(A.groupOf(q[1], false).id, 'gizem');
  assert.strictEqual(A.nextQuestion(q[0], false), q[1]);
  assert.strictEqual(A.nextQuestion(q[4], false), q[0]);
  assert.strictEqual(A.nextQuestion(q[0], false, [q[0], q[1]]), q[2]);
  assert.strictEqual(A.groupOf('Kendi sorum', false), null);
  assert.strictEqual(A.nextQuestion('Kendi sorum', false), '');
});

test('açılış tam ekran ana ekran: ana düğme, 6 grup kartı, Kişiler/Olaylar; Kitaba dön kapatır', async () => {
  const m = mountAsk({ threads: [{ id: 'book-1|varak', bookId: 'book-1', threadKey: 'varak', kind: 'varak', displayName: 'Varak', updatedAt: 1, turns: [{ q: 'Eski soru', a: 'Eski cevap', n: 10 }] }] });
  await m.sandbox.VarakAsk.open();
  assert.ok(isHome(m), 'eski sohbet olsa da ana ekran açılır');
  assert.strictEqual(m.els.get('askThread').hidden, true);
  const cards = findAll(m.els.get('askGroups'), c => c.className === 'askGroupCard');
  assert.strictEqual(cards.length, 6);
  assert.ok(cards[0].textContent.includes('Bölüm') && cards[0].textContent.includes('5 soru'));
  assert.ok(cards[5].textContent.includes('Kayıtlı sorularım'));
  assert.strictEqual(m.els.get('askPrimaryTxt').textContent, '✦ Bu bölümde ne oldu?');
  assert.strictEqual(m.els.get('askBackBook').hidden, false);
  assert.strictEqual(m.els.get('askBackVarak').hidden, true);
  assert.strictEqual(m.sandbox.VarakAsk.back(), false, 'ana ekranda geri tuşu kitaba bırakılır');
  m.els.get('askChatTab').onclick();
  assert.ok(m.els.get('askThread').textContent.includes('Eski soru'), 'Sohbet sekmesi eski sohbeti açar');
  assert.strictEqual(m.sandbox.VarakAsk.back(), true);
  assert.ok(isHome(m));
  m.els.get('askBackBook').onclick();
  assert.strictEqual(m.els.get('mAsk').hidden, true);
  assert.strictEqual(m.calls.length, 0);
});

test('her alt ekranda Ana ekran düğmesi var ve geri tuşu ana ekrana döner', async () => {
  const m = mountAsk({});
  await m.sandbox.VarakAsk.open();
  await flush();
  const screens = {
    grup: () => openGroup(m, 'Ana fikir'),
    kisiler: () => m.els.get('askCastBtn').onclick(),
    olaylar: () => m.els.get('askEventsBtn').onclick(),
    gecmis: () => m.els.get('askHistBtn').onclick(),
    sohbet: () => m.els.get('askChatTab').onclick(),
  };
  for (const [name, go] of Object.entries(screens)) {
    for (const leave of [() => m.els.get('askBackVarak').onclick(), () => assert.strictEqual(m.sandbox.VarakAsk.back(), true, name)]) {
      go();
      assert.strictEqual(m.els.get('askBackVarak').hidden, false, name);
      assert.strictEqual(m.els.get('askBackBook').hidden, true, name);
      assert.ok(!isHome(m), name);
      assert.strictEqual(m.els.get('askTabs').hidden, true, name);
      leave();
      assert.ok(isHome(m), name);
      for (const id of ['askGroup', 'askCast', 'askEvents', 'askHist', 'askThread']) assert.strictEqual(m.els.get(id).hidden, true, name + ' ' + id);
    }
  }
});

test('grup ekranı: soruya dokununca gönderilir; cevapta Gruba dön ve sıradaki soru', async () => {
  const m = mountAsk({});
  await m.sandbox.VarakAsk.open();
  openGroup(m, 'Gizem ve ipuçları');
  const q = groupById(false, 'gizem').questions;
  assert.deepStrictEqual(rows(m).map(r => r.text), q);
  assert.strictEqual(m.els.get('askOffer').hidden, true, 'özel sorular yalnız Bölüm grubunda');
  rows(m)[1].ask.onclick();
  await flush(15);
  assert.strictEqual(m.calls.length, 1);
  const box = m.els.get('askThread');
  assert.ok(findAll(box, c => c.innerHTML.includes('Gemini yanıtı.')).length === 1 && box.textContent.includes('Kaydet'));
  assert.ok(box.textContent.includes('Sıradaki soru'));
  assert.strictEqual(m.els.get('askSugs').hidden, true);
  findBtn(box, q[2]).onclick();
  await flush(15);
  assert.strictEqual(m.calls.length, 2);
  findBtn(box, 'Gruba dön').onclick();
  assert.strictEqual(m.els.get('askGroup').hidden, false);
  assert.strictEqual(m.els.get('askName').textContent.trim(), 'Gizem ve ipuçları');
});

test('Bölüm grubunda bu bölüme özel sorular korunur; ana düğme de gruba bağlanır', async () => {
  const m = mountAsk({ fetchHandler: async () => ({ ok: true, status: 200, json: async () => okJson('Ali kimdi?\nKapı neden açıktı?') }) });
  await m.sandbox.VarakAsk.open();
  await flush(12);
  openGroup(m, 'Bölüm');
  assert.strictEqual(m.els.get('askOffer').hidden, false);
  m.els.get('askOffer').onclick();
  await flush(20);
  assert.deepStrictEqual(rows(m).slice(4).map(r => r.text), ['Ali kimdi?', 'Kapı neden açıktı?']);
  assert.ok(rows(m)[4].star, 'bölüme özel (üretilen) soru da yıldızlanabilir');
  m.els.get('askBackVarak').onclick();
  m.els.get('askPrimary').onclick();
  await flush(15);
  assert.ok(m.els.get('askThread').textContent.includes('Gruba dön'));
});

test('yıldız: Kayıtlı sorularıma eklenir/çıkar, kitaplar arası yerelde kalır', async () => {
  const m = mountAsk({});
  await m.sandbox.VarakAsk.open();
  openGroup(m, 'Kayıtlı sorularım');
  assert.ok(m.els.get('askGroupList').textContent.includes('Henüz kayıtlı soru yok'));
  m.els.get('askBackVarak').onclick();
  openGroup(m, 'Ana fikir');
  const q = groupById(false, 'fikir').questions[0];
  rows(m)[0].star.onclick();
  assert.strictEqual(rows(m)[0].star.textContent, '★');
  assert.deepStrictEqual(JSON.parse(m.lsMap.get('varak.askFav')), [q]);
  const other = mountAsk({ book: { id: 'book-2' }, store: Object.fromEntries(m.lsMap) });
  await other.sandbox.VarakAsk.open();
  assert.ok(findBtn(other.els.get('askGroups'), 'Kayıtlı sorularım').textContent.includes('1 soru'));
  openGroup(other, 'Kayıtlı sorularım');
  assert.deepStrictEqual(rows(other).map(r => r.text), [q]);
  rows(other)[0].star.onclick();
  assert.deepStrictEqual(JSON.parse(other.lsMap.get('varak.askFav')), []);
  assert.ok(other.els.get('askGroupList').textContent.includes('Henüz kayıtlı soru yok'));
});

test('kulakçık tam ekran açar; Android geri tuşu, Notlar ve Ayarlar Sor ana ekranına döner', () => {
  const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
  const app = read('app.js'), ask = read('ask.js'), css = read('style.css'), html = read('index.html');
  assert.ok(app.includes('window.VarakAsk.open();') && !app.includes('openHalf'));
  assert.ok(!ask.includes('openHalf') && !ask.includes('askHalf') && !css.includes('askHalf') && !html.includes('askGrip'));
  const back = app.slice(app.indexOf('window.varakBack ='), app.indexOf('window.varakBack =') + 800);
  assert.ok(back.indexOf('askStepBack()') > 0 && back.indexOf('askStepBack()') < back.indexOf('anyModalOpen()'));
  assert.ok(app.includes("savedOrigin === 'ask' ? 'Ana ekran' : 'Kitap menüsü'"));
  assert.ok(html.includes('id="askSetBack"') && html.includes('← Ana ekran'));
  assert.ok(css.includes('#mAskSet.fromAsk .askSetCard{'));
});

test('geri adımı: Ayarlar kapanır, alt ekran ana ekrana döner, ana ekranda kitaba bırakılır', () => {
  const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const src = app.slice(app.indexOf('const askStepBack ='), app.indexOf('const hideModal ='));
  const open = new Set(), hidden = [];
  let screen = 'group';
  const VarakAsk = { back: () => { if (screen === 'home') return false; screen = 'home'; return true; } };
  const step = new Function('$', 'Mo', 'hideModal', 'window', 'VarakAsk', src + 'return askStepBack;')(
    s => s, { isOpen: s => open.has(s) }, s => { hidden.push(s); open.delete(s); }, { VarakAsk }, VarakAsk);
  assert.strictEqual(step(), false, 'Sor kapalıyken karışmaz');
  open.add('#mAsk'); open.add('#mAskSet');
  assert.strictEqual(step(), true);
  assert.deepStrictEqual(hidden, ['#mAskSet']);
  assert.strictEqual(step(), true);
  assert.strictEqual(screen, 'home');
  assert.strictEqual(step(), false);
});

/* ================= v104.09: kitaba özel gruplar ve sorular ================= */

const GROUPS_JSON = JSON.stringify({ groups: [
  { title: 'Kavramlar', desc: 'Kitabın temel kavramları', iconKey: 'brain', base: 'fikir' },
  { title: 'Ana fikirler', desc: 'Yazarın savları', iconKey: 'lightbulb', base: 'fikir' },
  { title: 'Örnekler', desc: 'Anlatılan vakalar', iconKey: 'microscope', base: 'gizem' },
  { title: 'Uygulama', desc: 'Günlük hayata etkisi', iconKey: 'wrench', base: 'kisiler' },
], bookClassification: { primaryGenre: 'kurgu_disi_bilim', secondaryTags: [] } });
const QS = ['Kahneman hızlı düşünmeyi nasıl anlatıyor?', 'Linda örneği neyi gösteriyor?', 'Sistem 2 ne zaman devreye giriyor?', 'Çapa etkisi hangi deneyde görülüyor?', 'Tversky ile çalışma nasıl başlıyor?'];
const QS_JSON = JSON.stringify({ questions: QS });
const reply = text => ({ ok: true, status: 200, json: async () => okJson(text) });
const aiOk = call => reply(call.text.includes('soru grubu belirle') ? GROUPS_JSON : QS_JSON);
const cards = m => findAll(m.els.get('askGroups'), c => c.className === 'askGroupCard').map(c => c.children[1].textContent);
const skels = (m, id) => findAll(m.els.get(id), c => /askSkel\b/.test(c.className)).length;
const LONG = { sections: [{ text: 'K'.repeat(6000), marks: [{ offset: 0, label: 'Birinci Bölüm' }] }], end: 6000 };
const reopen = (m, extra = {}) => mountAsk({ ...LONG, ai: aiOk, store: Object.fromEntries(m.lsMap), ...extra });

test('kitaba özel yanıtlar doğrulanır: boş, tekrar, uzun ve klişe elenir; yetersizse yedek', () => {
  const g = A.parseGroups('```json\n' + GROUPS_JSON + '\n```');
  assert.deepStrictEqual(g.map(x => x.title), ['Kavramlar', 'Ana fikirler', 'Örnekler', 'Uygulama']);
  assert.strictEqual(new Set(g.map(x => x.base)).size, 4, 'yedek soru takımları çakışmaz');
  assert.strictEqual(A.parseGroups(JSON.stringify([{ title: 'Bölüm' }, { title: 'Kişiler' }, { title: 'kişiler' }, { title: 'x'.repeat(50) }, { title: '' }, null])), null);
  assert.strictEqual(A.parseGroups('üzgünüm'), null);
  assert.strictEqual(A.parseGroups(JSON.stringify([{ title: 'A grubu', iconKey: 'abc' }, { title: 'B grubu' }, { title: 'C grubu' }, { title: 'D grubu' }]))[0].iconKey, 'lightbulb');

  const bad = ['', 'Kim?', 'Soru işareti yok', 'Ç'.repeat(120) + '?', 'Kimler vardı?', QS[0], '1. ' + QS[0], QS[1], 5, null];
  assert.strictEqual(A.parseGroupQuestions(JSON.stringify({ questions: bad })), null);
  assert.deepStrictEqual(A.parseGroupQuestions(JSON.stringify({ questions: [...bad, QS[2], ...QS] })), [QS[0], QS[1], QS[2], QS[3], QS[4]]);
  assert.strictEqual(A.parseGroupQuestions('{"questions": "yok"}'), null);
});

test('üretim istekleri: sohbetle aynı önek (talimat ve okunan metin), JSON çıktı ve ileriyi ima etme yasağı', () => {
  const opts = { provider: 'deepseek', bookText: 'Okunan metin.', story: false, group: { title: 'Kavramlar', desc: 'd' }, chapter: 'Üçüncü' };
  const chat = A.buildRequest({ provider: 'deepseek', bookText: 'Okunan metin.', history: [], question: 'Soru?' }).body.messages;
  for (const req of [A.buildGroupsRequest(opts), A.buildGroupQuestionsRequest(opts)]) {
    const msg = req.body.messages;
    assert.strictEqual(msg[0].content, chat[0].content);
    assert.ok(msg[1].content.startsWith(chat[1].content.split('Soru?')[0]));
    assert.deepStrictEqual(req.body.response_format, { type: 'json_object' });
    assert.match(msg[1].content, /İleride olacak bir olayı.*ima eden/);
    assert.match(msg[1].content, /JSON/);
  }
  const gem = A.buildGroupQuestionsRequest({ ...opts, provider: 'gemini' });
  assert.strictEqual(gem.body.generationConfig.responseMimeType, 'application/json');
  assert.ok(gem.url.includes('generativelanguage'));
});

test('ilk açılış: iskelet, sonra kitaba özel 4 grup; Bölüm ve Kayıtlı sabit; yeniden açışta istek yok', async () => {
  let release;
  const m = mountAsk({ ...LONG, ai: () => new Promise(r => { release = r; }) });
  const opening = m.sandbox.VarakAsk.open();
  await flush(20);
  assert.strictEqual(skels(m, 'askGroups'), 4);
  assert.deepStrictEqual(cards(m), ['Bölüm', 'Kayıtlı sorularım']);
  release(reply(GROUPS_JSON));
  await opening;
  await flush(12);
  assert.deepStrictEqual(cards(m), ['Bölüm', 'Kavramlar', 'Ana fikirler', 'Örnekler', 'Uygulama', 'Kayıtlı sorularım']);
  assert.ok(m.els.get('askGroups').textContent.includes('Kitabın temel kavramları'));
  assert.strictEqual(m.els.get('askGroupsNote').hidden, true);
  assert.strictEqual(m.aiCalls.length, 1);

  const again = reopen(m);
  await again.sandbox.VarakAsk.open();
  await flush(12);
  assert.strictEqual(cards(again)[1], 'Kavramlar');
  assert.strictEqual(again.aiCalls.length, 0);
});

test('gruba ilk giriş: tek istek, 5 soru, çift istek yok; aynı bölümde saklı, yeni bölümde yenilenir', async () => {
  let release;
  const m = mountAsk({ ...LONG, ai: call => (call.text.includes('soru grubu belirle') ? reply(GROUPS_JSON) : new Promise(r => { release = r; })) });
  await m.sandbox.VarakAsk.open();
  openGroup(m, 'Kavramlar');
  await flush(12);
  assert.strictEqual(skels(m, 'askGroupList'), 5);
  assert.ok(m.els.get('askGroupList').textContent.includes('hazırlanıyor'));
  m.els.get('askBackVarak').onclick();
  openGroup(m, 'Kavramlar');
  await flush(12);
  assert.strictEqual(m.aiCalls.length, 2, 'süren istek varken ikincisi gitmez');
  release(reply(QS_JSON));
  await flush(12);
  assert.deepStrictEqual(rows(m).map(r => r.text), QS);
  assert.strictEqual(m.els.get('askName').textContent.trim(), 'Kavramlar'); // test DOM'u svg etiketlerini boşluk sayar
  assert.ok(m.els.get('askName').children[0].innerHTML.includes('data-n="brain"'), 'başlıkta çizgi simge');

  rows(m)[0].ask.onclick();
  await flush(15);
  assert.ok(findBtn(m.els.get('askThread'), 'Gruba dön'));
  assert.ok(findBtn(m.els.get('askThread'), QS[1]), 'sıradaki soru aynı gruptan');
  findBtn(m.els.get('askThread'), 'Gruba dön').onclick();
  assert.deepStrictEqual(rows(m).map(r => r.text), QS);
  assert.strictEqual(m.aiCalls.length, 2);

  const same = reopen(m);
  await same.sandbox.VarakAsk.open();
  openGroup(same, 'Kavramlar');
  await flush(12);
  assert.deepStrictEqual(rows(same).map(r => r.text), QS);
  assert.strictEqual(same.aiCalls.length, 0);

  const next = reopen(m, { sections: [LONG.sections[0], { text: 'K'.repeat(3000), marks: [{ offset: 0, label: 'İkinci Bölüm' }] }], idx: 1, end: 3000 });
  await next.sandbox.VarakAsk.open();
  assert.strictEqual(next.aiCalls.length, 0, 'gruplar 10 bölüm dolmadan yenilenmez');
  openGroup(next, 'Kavramlar');
  await flush(12);
  assert.strictEqual(next.aiCalls.length, 1);
  assert.ok(next.aiCalls[0].text.includes('İkinci Bölüm'));
});

test('yaklaşık 10 bölümde bir gruplar yenilenir; geriye dönülünce ileride üretilen gruplar gösterilmez', async () => {
  const many = n => ({ sections: [{ text: 'K'.repeat(3000 * n), marks: Array.from({ length: n }, (_, i) => ({ offset: i * 3000, label: 'Bölüm ' + (i + 1) })) }], end: 3000 * n });
  const m = mountAsk({ ...many(2), ai: aiOk });
  await m.sandbox.VarakAsk.open();
  const nine = reopen(m, many(11));
  await nine.sandbox.VarakAsk.open();
  assert.strictEqual(nine.aiCalls.length, 0);
  const ten = reopen(m, many(12));
  await ten.sandbox.VarakAsk.open();
  assert.strictEqual(ten.aiCalls.length, 1);

  const behind = reopen(ten, { ...many(2), ai: null });
  await behind.sandbox.VarakAsk.open();
  assert.ok(!cards(behind).includes('Kavramlar'));
  assert.ok(cards(behind).includes('Gizem ve ipuçları'));
});

test('yedek: internet yok, kota ya da geçersiz yanıtta genel gruplar ve sorular, küçük notla', async () => {
  for (const ai of [() => Promise.reject(new TypeError('offline')), () => ({ ok: false, status: 429, json: async () => ({ error: { message: 'quota per day' } }) }), () => reply('bozuk')]) {
    const m = mountAsk({ ...LONG, ai });
    await m.sandbox.VarakAsk.open();
    await flush(12);
    assert.deepStrictEqual(cards(m), ['Bölüm', 'Kişiler ve ilişkiler', 'Gizem ve ipuçları', 'Mekân ve atmosfer', 'Ana fikir', 'Kayıtlı sorularım']);
    assert.strictEqual(m.els.get('askGroupsNote').textContent, 'Genel sorular gösteriliyor');
    openGroup(m, 'Ana fikir');
    assert.ok(m.els.get('askGroupList').textContent.includes('Genel sorular gösteriliyor'));
  }
  // grup geldi ama sorular gelmedi: o grubun türündeki genel sorular; ağ hatasında yeniden denenir
  let fail = true;
  const m = mountAsk({ ...LONG, ai: call => (call.text.includes('soru grubu belirle') ? reply(GROUPS_JSON) : fail ? Promise.reject(new TypeError('offline')) : reply(QS_JSON)) });
  await m.sandbox.VarakAsk.open();
  openGroup(m, 'Örnekler');
  await flush(12);
  assert.deepStrictEqual(rows(m).map(r => r.text), groupById(false, 'gizem').questions);
  assert.ok(m.els.get('askGroupList').textContent.includes('Genel sorular gösteriliyor'));
  fail = false;
  m.els.get('askBackVarak').onclick();
  openGroup(m, 'Örnekler');
  await flush(12);
  assert.deepStrictEqual(rows(m).map(r => r.text), QS);
});

test('geçersiz soru yanıtı saklanır: aynı bölümde yeniden istek gitmez, genel sorular görünür', async () => {
  const ai = call => reply(call.text.includes('soru grubu belirle') ? GROUPS_JSON : '{"questions": ["Tek soru mu?"]}');
  const m = mountAsk({ ...LONG, ai });
  await m.sandbox.VarakAsk.open();
  openGroup(m, 'Kavramlar');
  await flush(12);
  m.els.get('askBackVarak').onclick();
  openGroup(m, 'Kavramlar');
  await flush(12);
  assert.strictEqual(m.aiCalls.length, 2);
  assert.deepStrictEqual(rows(m).map(r => r.text), groupById(false, 'fikir').questions);
});

test('az okunmuş kitapta ya da bağlantısızken grup isteği gitmez', async () => {
  const short = mountAsk({ sections: [{ text: 'Kısa giriş.', marks: [] }], ai: aiOk });
  await short.sandbox.VarakAsk.open();
  const nokey = mountAsk({ ...LONG, ai: aiOk, cfg: { key: '' } });
  await nokey.sandbox.VarakAsk.open();
  assert.strictEqual(short.aiCalls.length + nokey.aiCalls.length, 0);
  assert.strictEqual(short.els.get('askGroupsNote').hidden, true);
});

test('üretilen soruya yıldız: yalnız o kitapta ve o okuma yerinden itibaren Kayıtlı sorularımda', async () => {
  const m = mountAsk({ ...LONG, ai: aiOk });
  await m.sandbox.VarakAsk.open();
  openGroup(m, 'Kavramlar');
  await flush(12);
  rows(m)[0].star.onclick();
  assert.strictEqual(rows(m)[0].star.textContent, '★');
  assert.ok(!m.lsMap.has('varak.askFav'), 'üretilen soru ortak listeye girmez');
  m.els.get('askBackVarak').onclick();
  openGroup(m, 'Kayıtlı sorularım');
  assert.deepStrictEqual(rows(m).map(r => r.text), [QS[0]]);

  const other = reopen(m, { book: { id: 'book-2' } });
  await other.sandbox.VarakAsk.open();
  openGroup(other, 'Kayıtlı sorularım');
  assert.deepStrictEqual(rows(other).map(r => r.text), []);
  const behind = reopen(m, { sections: [{ text: 'K'.repeat(1600), marks: [] }], end: 1600, ai: null });
  await behind.sandbox.VarakAsk.open();
  openGroup(behind, 'Kayıtlı sorularım');
  assert.deepStrictEqual(rows(behind).map(r => r.text), []);

  rows(m)[0].star.onclick();
  assert.deepStrictEqual(rows(m), []);
});

test('kartlar ve başlık çizgi simgeyle çizilir; tür ek istek olmadan saklanır; eski emoji kaydı çizgiye döner', async () => {
  const icons = m => findAll(m.els.get('askGroups'), c => c.className === 'askGroupIc').map(c => /data-n="([^"]+)"/.exec(c.innerHTML)[1]);
  const m = mountAsk({ ...LONG, ai: aiOk });
  await m.sandbox.VarakAsk.open();
  await flush(12);
  assert.deepStrictEqual(icons(m), ['book-open', 'brain', 'lightbulb', 'microscope', 'wrench', 'star']);
  assert.strictEqual(m.aiCalls.length, 1);
  const saved = JSON.parse(m.lsMap.get('varak.askGrp.book-1'));
  assert.deepStrictEqual(saved.g.novel.cls, { primaryGenre: 'kurgu_disi_bilim', secondaryTags: [] });

  const old = { v: 1, g: { novel: { list: [{ title: 'Eski bir', desc: 'd', icon: '🧠', base: 'fikir' }, { title: 'Eski iki', desc: 'd', icon: '🔬', base: 'gizem' }, { title: 'Eski üç', desc: 'd', icon: '🤝', base: 'kisiler' }], n: 6000, ch: 1 } }, q: {} };
  let release;
  const legacy = mountAsk({ ...LONG, ai: () => new Promise(r => { release = r; }), store: { 'varak.askGrp.book-1': JSON.stringify(old) } });
  legacy.sandbox.VarakAsk.open();
  await flush(20);
  // eski kayıtta kitap türü yok: kartlar hemen görünür, arkada bir kez yenilenir
  assert.strictEqual(legacy.aiCalls.length, 1);
  assert.deepStrictEqual(icons(legacy), ['book-open', 'lightbulb', 'search', 'users', 'star']);
  assert.ok(!/[🧠🔬🤝📖⭐]/u.test(legacy.els.get('askGroups').textContent));
  release(reply('bozuk'));
  await flush(20);
  assert.deepStrictEqual(icons(legacy), ['book-open', 'lightbulb', 'search', 'users', 'star'], 'yenileme olmazsa eskisi kalır');
  const next = reopen(legacy);
  await next.sandbox.VarakAsk.open();
  await flush(20);
  assert.strictEqual(next.aiCalls.length, 0, 'yenileme bir kez denenir');
});

test('geri yüklemeden sonra sohbet belleği tazelenir: yedekten gelen geçmiş görünür', async () => {
  const m = mountAsk({});
  await m.sandbox.VarakAsk.open();
  await flush(12);
  m.threads.push({ id: 'book-1|varak', bookId: 'book-1', threadKey: 'varak', kind: 'varak', displayName: 'Varak', updatedAt: 1, turns: [{ q: 'Yedekteki soru?', a: 'Yedekteki cevap.', n: 1 }] });
  m.sandbox.VarakAsk.onRestore();
  await flush(12);
  m.els.get('askChatTab').onclick();
  assert.ok(m.els.get('askThread').textContent.includes('Yedekteki soru?'));
});

/* ================= B: 4–6 dinamik kart, 6 şablon, kelime sınırları ================= */

const many = titles => JSON.stringify({ groups: titles.map((t, i) => ({ title: t, desc: 'Kısa bir açıklama ' + i, base: 'fikir' })) });

test('4–6 kart: 3 ve altı genel gruplara düşer, 6’dan fazlası kesilir', () => {
  const names = ['Bir grup', 'İki grup', 'Üç grup', 'Dört grup', 'Beş grup', 'Altı grup', 'Yedi grup'];
  assert.strictEqual(A.parseGroups(many(names.slice(0, 3))), null);
  assert.strictEqual(A.parseGroups(many(names.slice(0, 4))).length, 4);
  assert.deepStrictEqual(A.parseGroups(many(names)).map(g => g.title), names.slice(0, 6));
});

test('kelime sınırı: 4 kelimeyi aşan başlık atılır, açıklama 8 kelimede kesilir; tekrar ve sabit adlar atılır', () => {
  const got = A.parseGroups(JSON.stringify({ groups: [
    { title: 'Bu başlık tam beş kelime', base: 'fikir' },
    { title: 'Bölüm', base: 'fikir' }, { title: 'Öykü', base: 'fikir' }, { title: 'Kayıtlı Sorularım', base: 'fikir' },
    { title: 'Karşımadde tehdidi', desc: 'bir iki üç dört beş altı yedi sekiz dokuz on', base: 'gizem' },
    { title: 'KARŞIMADDE  tehdidi', base: 'gizem' },
    { title: 'Langdon ve Vittoria', desc: 'İkilinin yolu', base: 'kisiler' },
    { title: 'Vatikan’da büyük kriz günü', base: 'mekan' },
    { title: 'Simgeler', base: 'fikir' },
  ] }));
  assert.deepStrictEqual(got.map(g => g.title), ['Karşımadde tehdidi', 'Langdon ve Vittoria', 'Vatikan’da büyük kriz günü', 'Simgeler']);
  assert.strictEqual(got[0].desc, 'bir iki üç dört beş altı yedi sekiz…');
});

test('grup istemi: 4–6 kart, altı şablonun hepsi, kelime sınırları ve türe göre öncelikler', () => {
  const text = A.buildGroupsRequest({ provider: 'gemini', bookText: 'Metin.' }).body.contents[0].parts.map(p => p.text).join('\n');
  assert.match(text, /4 ile 6 arasında/);
  assert.match(text, /2-4 kelime/);
  assert.match(text, /5-8 kelime/);
  for (const [key, t] of Object.entries(A.registry.TEMPLATES)) assert.ok(text.includes(`${key} = ${t.hint}`), key);
  assert.ok(text.includes('Yanıltıcı İzler') && text.includes('Aile Ağacı'), 'türe göre öne çıkan başlıklar');
});

test('açık grup yenilenince artık yoksa ana ekrana dönülür; 6 kart çizilir', async () => {
  const six = JSON.stringify({ groups: ['Bir', 'İki', 'Üç', 'Dört', 'Beş', 'Altı'].map(t => ({ title: t + ' konu', base: 'fikir' })) });
  const stale = { v: 1, g: { novel: { list: [{ title: 'Eski konu', desc: '', base: 'fikir' }, { title: 'Eski iki', desc: '', base: 'gizem' }], n: 6000, ch: -20 } }, q: {} };
  stale.g.novel.ch = 0;
  const sections = [{ text: 'K'.repeat(36000), marks: Array.from({ length: 12 }, (_, i) => ({ offset: i * 3000, label: 'Bölüm ' + (i + 1) })) }];
  let release;
  const m = mountAsk({ sections, end: 36000, ai: call => (call.text.includes('soru grubu belirle') ? new Promise(r => { release = r; }) : reply(QS_JSON)), store: { 'varak.askGrp.book-1': JSON.stringify(stale) } });
  const opening = m.sandbox.VarakAsk.open();
  await flush(20);
  openGroup(m, 'Eski konu');
  release(reply(six));
  await opening;
  await flush(12);
  assert.strictEqual(m.els.get('askGroup').hidden, true);
  assert.strictEqual(m.els.get('askHome').hidden, false);
  assert.deepStrictEqual(cards(m), ['Bölüm', 'Bir konu', 'İki konu', 'Üç konu', 'Dört konu', 'Beş konu', 'Altı konu', 'Kayıtlı sorularım']);
});

/* ================= C + D: KİTAP kategorileri ================= */

const PARA = 'Langdon Vatikan arşivine girdi ve Pantheon kapısını gördü. Vittoria şifreli mektubu cebine koydu.\n';
const EV = 'Langdon Vatikan arşivine girdi ve Pantheon kapısını gördü.';
const r = name => ({ name, summary: name + ' özeti', evidence: EV });
const catReply = categories => () => reply(JSON.stringify({ categories }));
const FIRST = { mekanlar: [r('Pantheon'), r('Vatikan arşivi')], temalar: [r('Sır'), r('İnanç'), r('Korku')], zaman: [r('Sabah'), r('Akşam')], gizemler: [r('Mektubu kim yazdı'), r('Kapıyı kim açtı')], iliskiler: [r('Langdon ve Vittoria'), r('Langdon ve Kilise')], nesneler: [r('Şifreli mektup')] };
const book = (chapters, size = 3000) => {
  const per = PARA.repeat(Math.ceil(size / PARA.length));
  return { sections: [{ text: per.repeat(chapters), marks: Array.from({ length: chapters }, (_, i) => ({ offset: i * per.length, label: 'Bölüm ' + (i + 1) })) }], end: per.length * chapters };
};
const tiles = (m, id = 'askCatTiles') => m.els.get(id).children.filter(c => c.tagName === 'BUTTON').map(c => c.textContent.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim());
const again = (m, extra) => mountAsk({ store: Object.fromEntries(m.lsMap), catalogs: m.catalogs, ...extra });
const opened = async m => { await m.sandbox.VarakAsk.open(); await flush(40); return m; };

test('açılışta kategoriler tek istekle kendiliğinden gelir: eşik, yoğunluk sırası, Tüm kategoriler ve kategori sayfası', async () => {
  const m = await opened(mountAsk({ ...book(2), ai: aiOk, catalog: catReply(FIRST) }));
  assert.strictEqual(m.catCalls.length, 1);
  assert.deepStrictEqual(m.order, ['grup', 'kişiler', 'bölümler'], 'sırayla: tür belli olunca bölümler');
  assert.ok(m.catCalls[0].text.includes('cikarimlar ='), 'türe özel kategoriler de istenir');
  assert.deepStrictEqual(tiles(m), ['Temalar ve Motifler 3 kayıt', 'Mekânlar 2 kayıt', 'Zaman Çizelgesi 2 kayıt', 'İlişkiler ve Taraflar 2 kayıt']);
  const more = m.els.get('askCatMore');
  assert.strictEqual(more.hidden, false);
  assert.strictEqual(more.textContent, 'Tüm kategoriler (1)');
  assert.strictEqual(m.els.get('askCatMoreTiles').hidden, true);
  more.onclick();
  assert.strictEqual(m.els.get('askCatMoreTiles').hidden, false);
  assert.deepStrictEqual(tiles(m, 'askCatMoreTiles'), ['Açık Sorular ve Gizemler 2 kayıt']);

  findBtn(m.els.get('askCatTiles'), 'Mekânlar').onclick();
  assert.strictEqual(m.els.get('askCategory').hidden, false);
  assert.strictEqual(m.els.get('askHome').hidden, true);
  assert.strictEqual(m.els.get('askName').textContent.trim(), 'Mekânlar');
  assert.ok(m.els.get('askCatList').textContent.includes('Vatikan arşivi özeti'));
  assert.strictEqual(m.sandbox.VarakAsk.back(), true);
  assert.strictEqual(m.els.get('askCategory').hidden, true);

  const same = await opened(again(m, { ...book(2), ai: aiOk }));
  assert.strictEqual(same.catCalls.length, 0);
  assert.strictEqual(tiles(same).length, 4);
});

test('yeni bölümde yalnız yeni metin gider, kayıt iki kez oluşmaz; geri dönünce sonraki bilgi gizlenir', async () => {
  const m = await opened(mountAsk({ ...book(2, 6000), ai: aiOk, catalog: catReply({ mekanlar: [r('Pantheon'), r('Vatikan arşivi')] }) }));
  const mid = await opened(again(m, { ...book(2, 6000), end: book(2, 6000).end - 2000, ai: aiOk }));
  assert.strictEqual(mid.catCalls.length, 0);
  const next = await opened(again(m, { ...book(4, 6000), ai: aiOk, catalog: catReply({ mekanlar: [{ ...r('Pantheon'), summary: 'sonraki durum' }, r('Vatikan arşivine')] }) }));
  assert.strictEqual(next.catCalls.length, 1);
  const sent = next.catCalls[0].body.contents[0].parts[0].text;
  assert.ok(!sent.includes('## Bölüm 1\n') && sent.includes('## Bölüm 4'), 'yalnız yeni parça');
  assert.ok(next.catCalls[0].text.includes('mekanlar: Pantheon; Vatikan arşivi'));
  findBtn(next.els.get('askCatTiles'), 'Mekânlar').onclick();
  const shown = next.els.get('askCatList').textContent;
  assert.ok(shown.includes('sonraki durum'));
  assert.strictEqual(shown.split('Pantheon özeti').length, 1, 'aynı yer tek kayıt');

  const behind = await opened(again(next, { ...book(2, 6000), ai: aiOk }));
  assert.strictEqual(behind.catCalls.length, 0);
  findBtn(behind.els.get('askCatTiles'), 'Mekânlar').onclick();
  assert.ok(behind.els.get('askCatList').textContent.includes('Pantheon özeti'));
  assert.ok(!behind.els.get('askCatList').textContent.includes('sonraki durum'));
});

test('uzun kitap parça parça: yarıda kalınca ilerleme saklanır ve kaldığı yerden sürer; soru parçaların arasına girer', async () => {
  const long = book(4, 100000); // ~400 bin karakter: DeepSeek 3 parça
  const cfg = { provider: 'deepseek' };
  const ds = categories => ({ ok: true, status: 200, json: async () => dsJson(JSON.stringify({ categories })) });
  let release;
  const m = mountAsk({ ...long, cfg, catalog: (_c, n) => (n === 1 ? new Promise(res => { release = res; }) : Promise.reject(new TypeError('offline'))) });
  await opened(m);
  const note = m.els.get('askCatNote');
  assert.strictEqual(note.hidden, false);
  assert.match(note.textContent, /güncelleniyor.*1\/3/);
  m.sandbox.VarakAsk.open(); // yeniden açılış süren taramayı beklemeden
  await flush(40);
  assert.strictEqual(m.catCalls.length, 1, 'süren tarama varken ikinci istek yok');
  m.els.get('askIn').value = 'Kim?';
  m.els.get('askForm').onsubmit({ preventDefault() {} });
  release(ds({ mekanlar: [r('Pantheon'), r('Vatikan arşivi')] }));
  await flush(60);
  assert.deepStrictEqual(m.order.filter(x => x !== 'grup' && x !== 'kişiler'), ['bölümler', 'soru', 'bölümler']);
  assert.strictEqual(note.hidden, true);
  const saved = JSON.parse(m.catalogs.get('book-1|novel'));
  assert.ok(saved.n > 100000 && saved.n <= 180000 && saved.end > 390000);

  const resume = await opened(again(m, { ...long, cfg, catalog: () => ds({}) }));
  await flush(40);
  assert.strictEqual(resume.catCalls.length, 2, 'ilk parça yeniden gitmez');
  assert.strictEqual(JSON.parse(resume.catalogs.get('book-1|novel')).n, saved.end);
});

test('geçersiz yanıt taramayı tamam saymaz; iki denemeden sonra aynı bölümde durur', async () => {
  const bad = () => reply('{"categories": {"mekanlar": [');
  let m = await opened(mountAsk({ ...book(2), catalog: bad }));
  assert.strictEqual(m.catCalls.length, 1);
  m.sandbox.VarakAsk.showHome();
  await flush(40);
  assert.strictEqual(m.catCalls.length, 1, 'aynı açılışta yinelenmez');
  m = await opened(again(m, { ...book(2), catalog: bad }));
  assert.strictEqual(m.catCalls.length, 1);
  m = await opened(again(m, { ...book(2), catalog: bad }));
  assert.strictEqual(m.catCalls.length, 0);
  assert.strictEqual(JSON.parse(m.catalogs.get('book-1|novel')).n, 0);
});

test('öykü kitabı: kategoriler öykü başına ayrı; Öykü Dizini yalnız okunan öyküler; temizleme kataloğu siler', async () => {
  const per = PARA.repeat(30);
  const stories = { book: { genres: ['Öykü'] }, sections: [{ text: per, marks: [{ offset: 0, label: 'Kapı' }] }, { text: per, marks: [{ offset: 0, label: 'Mektup' }] }] };
  const a = await opened(mountAsk({ ...stories, idx: 0, end: per.length, catalog: catReply({ mekanlar: [r('Pantheon'), r('Vatikan arşivi')] }) }));
  assert.strictEqual(a.castCalls.length, 0);
  assert.deepStrictEqual(tiles(a), ['Mekânlar 2 kayıt']);
  const b = await opened(again(a, { ...stories, idx: 1, end: per.length, catalog: catReply({}) }));
  assert.strictEqual(b.catCalls.length, 1);
  assert.ok(!b.catCalls[0].text.includes('mekanlar: Pantheon'), 'öteki öykünün adları gitmez');
  assert.deepStrictEqual(tiles(b), ['Öykü Dizini 2 kayıt']);
  findBtn(b.els.get('askCatTiles'), 'Öykü Dizini').onclick();
  assert.ok(b.els.get('askCatList').textContent.includes('Kapı') && b.els.get('askCatList').textContent.includes('Mektup'));

  b.els.get('sAskClearAll').onclick();
  await flush(20);
  assert.strictEqual(b.catalogs.size, 0);
});

test('kapalı ekran, az metin ve anahtarsız kullanımda kategori isteği gitmez; katalog yedek dışındadır', async () => {
  const short = await opened(mountAsk({ sections: [{ text: 'Kısa.', marks: [] }], catalog: catReply(FIRST) }));
  const nokey = await opened(mountAsk({ ...book(2), cfg: { key: '' }, catalog: catReply(FIRST) }));
  assert.strictEqual(short.catCalls.length + nokey.catCalls.length, 0);
  let release;
  const m = mountAsk({ ...book(4, 100000), cfg: { provider: 'deepseek' }, catalog: () => new Promise(res => { release = res; }) });
  await opened(m);
  m.els.get('mAsk').hidden = true;
  release({ ok: true, status: 200, json: async () => dsJson('{"categories": {}}') });
  await flush(40);
  assert.strictEqual(m.catCalls.length, 1, 'ekran kapanınca sonraki parça gitmez');
  const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const app = read('app.js'), sw = read('sw.js'), html = read('index.html');
  for (const src of [app, sw]) assert.ok(src.includes("indexedDB.open('varak', 6)") && src.includes("createObjectStore('askCatalog', { keyPath: 'id' })"));
  assert.ok(app.includes("DB.byIndex('askCatalog', 'bookId', id)") && app.includes("DB.clear('askCatalog')"));
  assert.ok(html.indexOf('<script src="ask-catalog-core.js') > html.indexOf('<script src="ask-core.js'));
  assert.ok(sw.includes("'ask-catalog-core.js'") && read('scripts/build-www.js').includes("'ask-catalog-core.js'"));
  for (const id of ['askCatTiles', 'askCatMore', 'askCatMoreTiles', 'askCatNote', 'askCategory', 'askCatList']) assert.ok(html.includes(`id="${id}"`), id);
});

test('kayıtlı kategoriler ağ beklemeden görünür: grup isteği sürerken ve bağlantı yokken de', async () => {
  const m = await opened(mountAsk({ ...book(2), catalog: catReply(FIRST) }));
  const slow = again(m, { ...book(2), ai: () => new Promise(() => {}) });
  slow.sandbox.VarakAsk.open();
  await flush(40);
  assert.strictEqual(tiles(slow).length, 4);
  const nokey = await opened(again(m, { ...book(2), cfg: { key: '' } }));
  assert.strictEqual(tiles(nokey).length, 4);
});

test('bölüm soru önerileri: sağlayıcı damgalı önbellek, eski/farklı sağlayıcı ıskası ve yerel bağlam aktarımı', async () => {
  const chText = 'Langdon ve Vittoria kilisede ipucunu incelerken kapı aralandı. '.repeat(40);
  const store = {
    // Eski (p alanı olmayan) önbellek kaydı -> ıska sayılmalı
    'varak.askQs.book-1': JSON.stringify({ '0:0': { q: ['Eski soru?'], n: 200 } }),
    'varak.askWho.book-1': JSON.stringify({
      v: A.CAST_VERSION,
      n: chText.length,
      list: [{ name: 'Robert Langdon', greet: 'Merhaba.', qs: [] }, { name: 'Vittoria Vetra', greet: 'Selam.', qs: [] }],
    }),
  };
  seedRecap(store, 'Önceki özet korunur.', chText.length);

  const m = mountAsk({
    pct: 0.42,
    sections: [{ text: chText + 'OKUNMAMIS_ILERI_METIN', marks: [{ offset: 0, label: '35' }] }],
    end: chText.length,
    store,
    fetchHandler: async () => ({ ok: true, status: 200, json: async () => okJson('Kilisedeki karar neden kritikti?\nLangdon ile Vittoria neyi tartıştı?\nKapıyı kimin açtığı belli oldu mu?') }),
  });
  await m.sandbox.VarakAsk.open();
  await flush(15);
  findBtn(m.els.get('askGroups'), 'Bölüm').onclick();
  assert.strictEqual(m.els.get('askOffer').hidden, false, 'p damgası olmayan eski kayıt ıska olmalı');
  assert.ok(!m.els.get('askGroupSugs').textContent.includes('Eski soru?'));

  // Üret -> bölüm, ilerleme yüzdesi ve bilinen kişiler gider; okunmamış metin gitmez; p: gemini damgalanır
  m.els.get('askOffer').onclick();
  await flush(20);
  assert.strictEqual(m.calls.length, 1);
  assert.ok(m.calls[0].text.includes('Bölüm: 35. bölüm (okuma ilerlemesi: %42)'));
  assert.ok(m.calls[0].text.includes('Okurun önceki bölümlerden zaten tanıdığı kişiler: Robert Langdon, Vittoria Vetra'));
  assert.ok(!m.calls[0].text.includes('OKUNMAMIS_ILERI_METIN'));
  const savedGem = JSON.parse(m.lsMap.get('varak.askQs.book-1'))['0:0'];
  assert.strictEqual(savedGem.p, 'gemini');
  assert.strictEqual(savedGem.q.length, 3);

  // Sağlayıcı DeepSeek olunca Gemini önbelleği ıska olur, diğer önbellekler silinmez
  const ds = mountAsk({
    pct: 0.42,
    cfg: { provider: 'deepseek' },
    sections: [{ text: chText, marks: [{ offset: 0, label: '35' }] }],
    end: chText.length,
    store: Object.fromEntries(m.lsMap.entries()),
    fetchHandler: async () => ({ ok: true, status: 200, json: async () => dsJson('Kilisede hangi karar alındı?\nİkili arasındaki gerilim neye yol açtı?\nGizli geçit hakkında ne biliniyor?') }),
  });
  await ds.sandbox.VarakAsk.open();
  await flush(15);
  findBtn(ds.els.get('askGroups'), 'Bölüm').onclick();
  assert.strictEqual(ds.els.get('askOffer').hidden, false, 'farklı sağlayıcının soruları takılı kalmamalı');
  assert.ok(!ds.els.get('askGroupSugs').textContent.includes('Kilisedeki karar neden kritikti?'));
  assert.ok(ds.lsMap.has('varak.askWho.book-1') && ds.lsMap.has('varak.askSum.book-1'), 'diğer önbellekler korunmalı');

  ds.els.get('askOffer').onclick();
  await flush(20);
  assert.strictEqual(ds.calls.length, 1);
  assert.ok(ds.calls[0].text.includes('Okurun önceki bölümlerden zaten tanıdığı kişiler: Robert Langdon, Vittoria Vetra'));
  const savedDs = JSON.parse(ds.lsMap.get('varak.askQs.book-1'))['0:0'];
  assert.strictEqual(savedDs.p, 'deepseek');

  // İleriden kalan varak.askWho kaydı (spoiler) bağlama eklenmez
  const spoilerCast = mountAsk({
    pct: 0.1,
    sections: [{ text: chText, marks: [{ offset: 0, label: '2' }] }],
    end: chText.length,
    store: {
      'varak.askWho.book-1': JSON.stringify({
        v: A.CAST_VERSION,
        n: chText.length + A.SPOILER_SLACK + 500,
        list: [{ name: 'Gelecekteki Karakter', greet: 'Merhaba.', qs: [] }],
      }),
    },
    fetchHandler: async () => ({ ok: true, status: 200, json: async () => okJson('Soru bir?\nSoru iki?\nSoru üç?') }),
  });
  await spoilerCast.sandbox.VarakAsk.open();
  await flush(15);
  findBtn(spoilerCast.els.get('askGroups'), 'Bölüm').onclick();
  spoilerCast.els.get('askOffer').onclick();
  await flush(20);
  assert.ok(!spoilerCast.calls[0].text.includes('Gelecekteki Karakter'), 'ilerideki kişi önbelleği sızmamalı');
});

test('Bu bölüme özel sorular: kısa metin, boş yanıt önbelleği, geri dönüş, erken tıklama ve İngilizce hata sessiz kalmaz', async () => {
  // 1) Bölüm metni < 1500 karakter: açılışta not sızmaz, düğmeye basınca kısa uyarı çıkar ve istek gitmez
  const shortCh = mountAsk({
    sections: [{ text: 'Kısa bir bölüm metni. '.repeat(25), marks: [{ offset: 0, label: '73' }] }],
  });
  await shortCh.sandbox.VarakAsk.open();
  await flush(15);
  findBtn(shortCh.els.get('askGroups'), 'Bölüm').onclick();
  assert.strictEqual(shortCh.els.get('askOffer').hidden, false);
  assert.strictEqual(shortCh.els.get('askGroupSugs').textContent, '', 'düğmeye basılmadan uyarı çıkmamalı');
  shortCh.els.get('askOffer').onclick();
  await flush(10);
  assert.strictEqual(shortCh.calls.length, 0, '1500 karakter altında API isteği atılmamalı');
  assert.ok(shortCh.els.get('askGroupSugs').textContent.includes('yeterli metin yok'), 'yetersiz metin uyarısı görünmeli');

  // 1b) Öykü modunda < 1500 karakter: "öyküde" ifadesi kullanılır
  const shortStory = mountAsk({
    book: { id: 'story-short', title: 'Seçme Öyküler' },
    sections: [{ text: 'Kısa öykü başlangıcı. '.repeat(20), marks: [{ offset: 0, label: 'İlk Öykü' }] }],
  });
  await shortStory.sandbox.VarakAsk.open();
  await flush(15);
  findBtn(shortStory.els.get('askGroups'), 'Öykü').onclick();
  shortStory.els.get('askOffer').onclick();
  await flush(10);
  assert.strictEqual(shortStory.calls.length, 0);
  assert.ok(shortStory.els.get('askGroupSugs').textContent.includes('Bu öyküde soru için henüz yeterli metin yok'));

  // 2) Boş parseSuggestions sonucu (q = []) localStorage'a yazılmaz; uyarı gösterilir ve sonraki tıklama çalışır
  const longText = 'Langdon ve Vittoria mahzende gizli işareti inceledi. '.repeat(40);
  let attempt = 0;
  const emptyReply = mountAsk({
    sections: [{ text: longText, marks: [{ offset: 0, label: '73' }] }],
    fetchHandler: async () => {
      attempt++;
      if (attempt === 1) return { ok: true, status: 200, json: async () => okJson('Soru biçimine uymayan düz cümle.') };
      return { ok: true, status: 200, json: async () => okJson('Mahzendeki işaret neyi gösteriyordu?\nVittoria neden tereddüt etti?') };
    },
  });
  await emptyReply.sandbox.VarakAsk.open();
  await flush(15);
  findBtn(emptyReply.els.get('askGroups'), 'Bölüm').onclick();
  emptyReply.els.get('askOffer').onclick();
  await flush(20);
  assert.strictEqual(emptyReply.calls.length, 1);
  assert.strictEqual(emptyReply.lsMap.has('varak.askQs.book-1'), false, 'boş soru dizisi önbelleğe yazılmamalı');
  assert.ok(emptyReply.els.get('askGroupSugs').textContent.includes('soru üretilemedi'));
  assert.strictEqual(emptyReply.els.get('askOffer').hidden, false);

  // Tekrar tıklandığında kilitlenmeden yeniden üretebilmeli
  emptyReply.els.get('askOffer').onclick();
  await flush(20);
  assert.strictEqual(emptyReply.calls.length, 2);
  assert.strictEqual(emptyReply.els.get('askOffer').hidden, true);
  assert.ok(emptyReply.els.get('askGroupSugs').textContent.includes('Mahzendeki işaret neyi gösteriyordu?'));
  const cachedAfterRetry = JSON.parse(emptyReply.lsMap.get('varak.askQs.book-1'))['0:0'];
  assert.strictEqual(cachedAfterRetry.q.length, 2);

  // 2b) Önceden kalmış bozuk/boş q:[] önbellek kaydı yeni üretimi kilitlemez
  const poisoned = mountAsk({
    sections: [{ text: longText, marks: [{ offset: 0, label: '73' }] }],
    store: { 'varak.askQs.book-1': JSON.stringify({ '0:0': { q: [], n: longText.length, p: 'gemini' } }) },
    fetchHandler: async () => ({ ok: true, status: 200, json: async () => okJson('Mahzenin sırrı neydi?\nKapı nasıl açıldı?') }),
  });
  await poisoned.sandbox.VarakAsk.open();
  await flush(15);
  findBtn(poisoned.els.get('askGroups'), 'Bölüm').onclick();
  poisoned.els.get('askOffer').onclick();
  await flush(20);
  assert.strictEqual(poisoned.calls.length, 1, 'eski boş önbellek kaydı görmezden gelinip yeniden üretilmeli');
  assert.ok(poisoned.els.get('askGroupSugs').textContent.includes('Mahzenin sırrı neydi?'));

  // 3) Bölüm içinde geriye dönüldüyse (read.length + 40 < hit.n) spoiler koruması notla açıklanır
  const backtracked = mountAsk({
    sections: [{ text: longText, marks: [{ offset: 0, label: '73' }] }],
    end: 1600,
    store: { 'varak.askQs.book-1': JSON.stringify({ '0:0': { q: ['İlerideki soru?'], n: 2000, p: 'gemini' } }) },
  });
  await backtracked.sandbox.VarakAsk.open();
  await flush(15);
  findBtn(backtracked.els.get('askGroups'), 'Bölüm').onclick();
  backtracked.els.get('askOffer').onclick();
  await flush(10);
  assert.strictEqual(backtracked.calls.length, 0);
  assert.ok(backtracked.els.get('askGroupSugs').textContent.includes('spoiler'), 'geri dönüşte açıklayıcı not görünmeli');

  // 4) curCtx henüz hazır değilken erken tıklama: sessiz kalmaz, hazırlanıyor uyarısı gösterir
  const early = mountAsk({
    sections: [{ text: longText, marks: [{ offset: 0, label: '73' }] }],
    fetchHandler: async () => ({ ok: true, status: 200, json: async () => okJson('Erken tıklama sonrası soru?') }),
  });
  const openP = early.sandbox.VarakAsk.open();
  findBtn(early.els.get('askGroups'), 'Bölüm').onclick();
  early.els.get('askOffer').onclick();
  assert.ok(early.els.get('askGroupSugs').textContent.includes('henüz hazırlanıyor'), 'curCtx yokken erken tıklama uyarısı görünmeli');
  await openP;
  await flush(15);
  early.els.get('askOffer').onclick();
  await flush(20);
  assert.strictEqual(early.calls.length, 1);
  assert.ok(early.els.get('askGroupSugs').textContent.includes('Erken tıklama sonrası soru?'));

  // 5) Türkçe karakter içermeyen hata mesajı tamamen gizlenmez; genel Türkçe hata mesajı gösterilir
  const engErr = mountAsk({
    sections: [{ text: longText, marks: [{ offset: 0, label: '73' }] }],
  });
  const origSuggest = A.suggest;
  try {
    A.suggest = async () => { throw new Error('Unexpected failure'); };
    await engErr.sandbox.VarakAsk.open();
    await flush(15);
    findBtn(engErr.els.get('askGroups'), 'Bölüm').onclick();
    engErr.els.get('askOffer').onclick();
    await flush(20);
    assert.ok(engErr.els.get('askGroupSugs').textContent.includes('Sorular hazırlanamadı. Tekrar dene.'));
  } finally {
    A.suggest = origSuggest;
  }
});
