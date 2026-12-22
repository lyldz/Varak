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
  const calls = [];
  let confirmAnswer = opts.confirm !== undefined ? opts.confirm : true;
  const confirmCalls = [];
  let modalOpen = 0, settingsOpened = 0, closeModalsCalls = 0;
  let toastMsgs = [];
  let readOnlyMutations = 0;

  const ids = [
    'mAsk', 'askName', 'askSub', 'askHome', 'askProgress', 'askRing', 'askRingPct', 'askCounts', 'askTabs', 'askChatTab', 'askSavedBtn', 'askWhoBtn', 'askWhatBtn', 'askPrimary', 'askPrimaryTxt', 'askOffer', 'askSectionTitle', 'askBadge', 'askClose', 'askGrip', 'askHistBack', 'askHistBtn', 'askSettingsBtn', 'askWarn', 'askClipNote', 'askPersonBar',
    'askBackVarak', 'askPersonNote', 'askMain', 'askTools', 'askCastBtn', 'askCast', 'askCastSearchWrap', 'askCastSearch',
    'askCastList', 'askEventsBtn', 'askEvents', 'askRecapCard', 'askChaptersBtn', 'askChapters', 'askThread', 'askSugs',
    'askHist', 'askSearch', 'askHistList', 'askOffline', 'askForm', 'askIn', 'askGo', 'btnAskSel',
    'sAskSize', 'sAskSmall', 'sAskBig', 'sAskClearAll',
  ];
  const els = new Map(ids.map(id => [id, makeEl('div', id)]));
  for (const id of ['mAsk', 'askHome', 'askHistBack', 'askWarn', 'askClipNote', 'askPersonBar', 'askCast', 'askCastSearchWrap', 'askEvents', 'askChapters', 'askChaptersBtn', 'askHist', 'askOffline']) els.get(id).hidden = true;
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
  sandbox.fetch = async (url, init = {}) => {
    const isDs = /api\.deepseek\.com|\/v1\/chat\/completions/.test(String(url)) || cfgState.provider === 'deepseek';
    const body = init.body ? JSON.parse(init.body) : {};
    const call = { url: String(url), method: init.method, headers: init.headers || {}, body, isDeepSeek: isDs, text: isDs ? (body.messages || []).map(m => m.content).join('\n') : (body.contents || []).flatMap(c => (c.parts || []).map(p => p.text || '')).join('\n') };
    calls.push(call);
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
    reshot() {}, toast: m => { toastMsgs.push(String(m)); }, takeSelection: () => '',
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'ask.js'), 'utf8'), sandbox);

  return {
    sandbox, els, cardEl, calls, sections, curBook, state, cfgState, lsMap, threads, confirmCalls, toastMsgs,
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

/* ================= Sağ kulakçık / yarım panel ================= */

test('sağ kulakçık yarım paneli açar: büyük başlık, bölüm rozeti, ilerleme kartı, ana düğme, 2×2 ve aynı soru kutusu', async () => {
  const store = {};
  seedCast(store, [{ name: 'Ali', aliases: [], greet: 'Ben Ali.', qs: ['Ali kimdi?'] }], 1000);
  const m = mountAsk({ pct: 0.46, store });
  await m.sandbox.VarakAsk.openHalf();
  const modal = m.els.get('mAsk');
  assert.strictEqual(modal.hidden, false);
  assert.ok(modal.classList.contains('askHalf'));
  assert.ok(!modal.classList.contains('expanded'));
  assert.strictEqual(m.els.get('askName').textContent, "Varak'a Sor");
  assert.strictEqual(m.els.get('askBadge').textContent, 'Spoiler korumalı · Okuduğun yer: Birinci Bölüm');
  assert.strictEqual(m.els.get('askBadge').hidden, false);
  assert.strictEqual(m.els.get('askIn').placeholder, 'Kitapla ilgili bir şey sor...');
  assert.strictEqual(m.els.get('askGo').textContent, '➤');
  assert.strictEqual(m.els.get('askHome').hidden, false);
  assert.strictEqual(m.els.get('askSugs').hidden, true, 'boş panoda hızlı çipler yerine ana pano görünür');
  assert.strictEqual(m.els.get('askRingPct').textContent, '%46');
  assert.strictEqual(m.els.get('askRing').style['--ask-pct'], '46%');
  assert.ok(m.els.get('askCounts').textContent.includes('1 kişi'));
  assert.strictEqual(m.els.get('askPrimaryTxt').textContent, '✦ Bu bölümü özetle');
  assert.strictEqual(m.els.get('askWhoBtn').textContent, 'Kimler vardı?');
  assert.strictEqual(m.els.get('askWhatBtn').textContent, 'Neyi unutmamalıyım?');
  await flush(10);
  assert.strictEqual(m.els.get('askOffer').hidden, false);
  assert.strictEqual(m.els.get('askOffer').textContent, '✦ Bu bölüme özel sorular');
  assert.strictEqual(m.calls.length, 0, 'panel açılışı API isteği yapmaz');
  // Ana düğme mevcut soru akışını kullanır
  m.els.get('askPrimary').onclick();
  await flush(15);
  assert.strictEqual(m.calls.length, 1);
  assert.strictEqual(m.els.get('askHome').hidden, true);
  assert.strictEqual(m.els.get('askSugs').hidden, false, 'sohbette altta yatay hızlı çipler kalır');
  assert.ok(m.els.get('askThread').children.some(c => c.className === 'askQ' && c.textContent === 'Bu bölümü özetle'));
  assert.ok(m.els.get('askThread').children.some(c => c.className === 'askA' && c.innerHTML.includes('Gemini yanıtı.')));
  // Aynı soru kutusu formu kullanır
  m.els.get('askIn').value = 'Sonra ne oldu?';
  m.els.get('askForm').onsubmit({ preventDefault() {} });
  await flush(15);
  assert.strictEqual(m.calls.length, 2);
  // Tam ekran açılış aynı başlık ve aynı soru kutusunu korur
  await m.sandbox.VarakAsk.open();
  assert.ok(!modal.classList.contains('askHalf') && !modal.classList.contains('expanded'));
  assert.strictEqual(m.els.get('askName').textContent, "Varak'a Sor");
  assert.strictEqual(m.els.get('askBadge').hidden, true);
  assert.strictEqual(m.els.get('askIn').placeholder, 'Kitapla ilgili bir şey sor...');
  assert.strictEqual(m.els.get('askGo').textContent, '➤');
  assert.strictEqual(m.els.get('askPrimaryTxt').textContent, '✦ Bu bölümde ne oldu?');
});

test('hızlı sorular: sohbette önbellekteki bölüm önerileri, panoda "Bu bölüme özel sorular" akışı', async () => {
  const seeded = mountAsk({
    pct: 0.3,
    store: { 'varak.askQs.book-1': JSON.stringify({ '0:0': { q: ['Ali kimdi?', 'Mektup neden gizliydi?'], n: 100 } }) },
  });
  await seeded.sandbox.VarakAsk.openHalf();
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
  await m.sandbox.VarakAsk.openHalf();
  await flush(12);
  const offer = m.els.get('askOffer');
  assert.strictEqual(offer.hidden, false);
  assert.strictEqual(offer.textContent, '✦ Bu bölüme özel sorular');
  offer.onclick();
  await flush(20);
  assert.strictEqual(m.calls.length, 1);
  assert.strictEqual(offer.hidden, false, 'özel sorular düğmesi panoda kalır');
  assert.strictEqual(offer.textContent, '✦ Bu bölüme özel sorular');
  m.els.get('askIn').value = 'Kimdi?';
  m.els.get('askForm').onsubmit({ preventDefault() {} });
  await flush(15);
  const chipTexts = m.els.get('askSugs').children.filter(c => c.tagName === 'BUTTON').map(c => c.textContent);
  assert.deepStrictEqual(chipTexts, ['✦ Ali kimdi?', '✦ Kapı neden açıktı?', '✦ Sonra ne oldu?']);
});

test('yarım panel yukarı çekince tam ekrana büyür, aşağı çekince küçülür/kapanır', async () => {
  const m = mountAsk({ pct: 0.33 });
  await m.sandbox.VarakAsk.openHalf();
  const modal = m.els.get('mAsk');
  const card = m.cardEl;
  const fire = (type, y) => {
    const target = { closest: () => null };
    const ev = { touches: type === 'touchend' ? [] : [{ identifier: 1, clientX: 200, clientY: y }], target, cancelable: true, defaultPrevented: false };
    ev.preventDefault = () => { ev.defaultPrevented = true; };
    for (const fn of card._listeners[type] || []) fn(ev);
    return ev;
  };
  // Yukarı çek: tam ekran
  fire('touchstart', 100);
  const up = fire('touchmove', 10);
  assert.strictEqual(up.defaultPrevented, true, 'sürükleme varsayılanı engellemeli');
  fire('touchend', 10);
  assert.ok(modal.classList.contains('expanded'));
  assert.strictEqual(m.els.get('askBadge').hidden, true);
  assert.strictEqual(m.els.get('askIn').placeholder, 'Kitapla ilgili bir şey sor...');
  assert.strictEqual(m.els.get('askPrimaryTxt').textContent, '✦ Bu bölümde ne oldu?');
  // Aşağı çek: yarım panele dön
  fire('touchstart', 100);
  fire('touchmove', 220);
  fire('touchend', 220);
  assert.ok(!modal.classList.contains('expanded'));
  assert.ok(modal.classList.contains('askHalf'));
  assert.strictEqual(m.els.get('askBadge').hidden, false);
  assert.strictEqual(m.els.get('askIn').placeholder, 'Kitapla ilgili bir şey sor...');
  assert.strictEqual(m.els.get('askPrimaryTxt').textContent, '✦ Bu bölümü özetle');
  // Yarım panelde aşağı çek: kapanır
  fire('touchstart', 100);
  fire('touchmove', 260);
  fire('touchend', 260);
  assert.strictEqual(modal.hidden, true);
});

test('tam ekranda sekmeler: Sohbet/Notlar/Geçmiş(N)/Ayarlar; Geçmiş ve sohbete dönüş, ayarlar çalışır', async () => {
  const m = mountAsk({
    threads: [
      { id: 'book-1|varak', bookId: 'book-1', threadKey: 'varak', kind: 'varak', displayName: 'Varak', updatedAt: 20, turns: [
        { q: 'Antimadde nedir?', a: 'CERN’de üretilir.', n: 5000, provider: 'gemini', at: 20 },
      ] },
    ],
    sections: [{ text: 'K'.repeat(6000), marks: [{ offset: 0, label: 'Birinci Bölüm' }] }], end: 5000,
  });
  await m.sandbox.VarakAsk.open();
  assert.ok(m.els.get('askChatTab').classList.contains('on'));
  assert.strictEqual(m.els.get('askHistBtn').textContent, 'Geçmiş (1)');
  m.els.get('askHistBtn').onclick();
  assert.strictEqual(m.els.get('askHist').hidden, false);
  assert.ok(m.els.get('askHistBtn').classList.contains('on'));
  assert.ok(!m.els.get('askChatTab').classList.contains('on'));
  assert.strictEqual(m.els.get('askHistBtn').hidden, false, 'sekme geçmiş açıkken de görünür kalır');
  m.els.get('askChatTab').onclick();
  assert.strictEqual(m.els.get('askHist').hidden, true);
  assert.ok(m.els.get('askChatTab').classList.contains('on'));
  m.els.get('askSettingsBtn').onclick();
  assert.strictEqual(m.settingsOpened, 1);
});

test('ilerleme kartı: yüzde halkası güncellenir, kişi yokken sade sayım gösterir', async () => {
  const m = mountAsk({
    pct: 0.07,
    sections: [{ text: 'Kısa bir bölüm.', marks: [] }],
  });
  await m.sandbox.VarakAsk.openHalf();
  assert.strictEqual(m.els.get('askRingPct').textContent, '%7');
  assert.strictEqual(m.els.get('askRing').style['--ask-pct'], '7%');
  const counts = m.els.get('askCounts').textContent;
  assert.ok(!counts.includes('0 kişi') && !counts.includes('0 olay'), 'sıfır sayı gösterilmemeli: ' + counts);
  assert.ok(counts.includes('olay') || counts === 'Okunan kısım');
});

/* ================= Statik sözleşmeler ================= */

test('yeni Varak\'a Sor görünümü: büyük başlık, ilerleme kartı, 2×2 pano, sekmeler, sohbet ve aynı soru kutusu', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const askJs = fs.readFileSync(path.join(ROOT, 'ask.js'), 'utf8');
  for (const gone of ['id="askBar"', 'id="askChips"', 'id="askWho"', 'id="askWhoNote"', 'id="askSpoil"', 'id="askMode"', 'id="askUsageBar"', 'id="askSmall"', 'id="askBig"', 'id="askClear"', 'id="askBtn"', 'id="footAsk"', 'askFab', 'id="askPull"', 'id="askHint"', 'askPullHint']) {
    assert.ok(!html.includes(gone), gone + ' ana yüzeyden kaldırılmalı');
  }
  assert.ok(!css.includes('#askBtn') && !css.includes('#footAsk') && !css.includes('.askPull') && !css.includes('.askHintArrow') && !css.includes('askHintDown'));
  assert.ok(!app.includes('askPull') && !app.includes('askPullHint') && !app.includes('askHintArrow') && !app.includes('isAskPullStart') && !app.includes('askPullDirection'));
  // Sağ kenar kulakçığı ve açılış hareketi aynen korunur
  assert.ok(html.includes('id="askTab"') && html.includes('class="askTab"') && html.includes('aria-label="Varak\'a Sor\'u aç"'));
  const tabEl = html.slice(html.indexOf('id="askTab"'), html.indexOf('</button>', html.indexOf('id="askTab"')));
  assert.ok(tabEl.includes('askTabFace') && tabEl.includes('✦') && tabEl.includes('>SOR<') && !tabEl.includes('<button'));
  const tabCss = css.slice(css.indexOf('.askTab{'), css.indexOf('body[data-theme=eink] .askTabFace{'));
  assert.match(tabCss, /\.askTab\{position:fixed;right:0;top:40%/);
  assert.match(tabCss, /width:46px;height:88px/);
  assert.match(tabCss, /opacity:\.25/);
  assert.ok(tabCss.includes('.askTab:active,.askTab:focus-visible,.askTab.on{opacity:1}'));
  assert.ok(css.includes('body:not(.hasBook) #askTab,body:not(.askOn) #askTab,body.askSheetOpen #askTab{display:none}'));
  assert.ok(css.includes('body[data-theme=eink] .askTabFace{background:var(--bg);border:1.5px solid var(--fg);border-right:0;box-shadow:none}'));
  assert.ok(tabCss.includes('width:min(24px,var(--pr,12px))') && tabCss.includes('background:color-mix(in srgb,var(--accentSoft) 58%,var(--card))') && tabCss.includes('writing-mode:vertical-rl') && tabCss.includes('text-orientation:upright'));
  assert.ok(app.includes("$('#askTab')") && app.includes('window.VarakAsk.openHalf()') && app.includes("tab.addEventListener('click', openAskTab)"));
  assert.ok(app.includes('askTabSlide') && app.includes('dx < -24') && app.includes('stopPropagation'), 'sola çekme ve dokunuşu yutma');
  assert.ok(app.includes("else if (P().edgeTap && r > 1 - zn) turn('n');"));
  assert.ok(app.includes("if ($('#reader')) book3dHookDoc($('#reader'), true);"));
  assert.ok(app.includes('gx < window.innerWidth * 0.16') && app.includes('setAppBrightness(v)'), 'sol kenar parlaklık hareketi korunmalı');
  // Başlık bloğu: kare ✦, büyük serif başlık, alt başlık/rozet, yuvarlak X; tam ekran sekmeleri
  for (const id of ['askHeadStar', 'askTitleText', 'askName', 'askBadge', 'askSub', 'askClose', 'askTabs', 'askChatTab', 'askSavedBtn', 'askHistBtn', 'askSettingsBtn']) {
    assert.ok(html.includes(id), id + ' HTML’de olmalı');
  }
  const titleBlock = html.slice(html.indexOf('class="mHead askHead"'), html.indexOf('id="askWarn"'));
  assert.ok(titleBlock.indexOf('askName') < titleBlock.indexOf('askBadge') && titleBlock.indexOf('askBadge') < titleBlock.indexOf('askSub'));
  assert.ok(html.includes('>Sohbet<') && html.includes('>Notlar<') && html.includes('>Ayarlar<') && html.includes('>Geçmiş<'));
  assert.ok(css.includes('#mAsk .askHeadStar{') && css.includes('width:46px;height:46px;border-radius:14px'));
  assert.ok(css.includes('#mAsk .askTitle h2{') && css.includes('white-space:normal;overflow:visible;text-overflow:clip'));
  assert.ok(css.includes('#mAsk.askHalf:not(.expanded) .askBadge{') && css.includes('color:var(--ask-mut)'));
  assert.ok(css.includes('#mAsk .askHead .mClose{') && css.includes('width:38px;height:38px;padding:7px;border-radius:50%'));
  assert.ok(/#mAsk \.askTitle h2\{[^}]*white-space:normal;overflow:visible;text-overflow:clip/.test(css), 'tam ekran başlığı kesilmemeli');
  assert.ok(css.includes('#mAsk .askTabs{') && css.includes('#mAsk .askTabBtn.on{background:var(--ask-ink)'));
  // Bağlam sınırı tek satır bilgi; uzun uyarı kutusu yok
  assert.ok(html.includes('id="askClipNote"'));
  assert.ok(askJs.includes('Kitabın son ~200 bin karakteri okunuyor') && askJs.includes("'Baştakileri özetle'") && askJs.includes("'askClipLink'"));
  assert.ok(!askJs.includes('C.clipNote('), 'eski uzun bağlam notu kullanılmamalı');
  assert.ok(css.includes('#mAsk #askClipNote{') && css.includes('font-size:12px'));
  // İlerleme kartı, ana düğme, 2×2, özel sorular
  for (const id of ['askHome', 'askProgress', 'askRing', 'askRingPct', 'askCounts', 'askTools', 'askCastBtn', 'askCastSub', 'askEventsBtn', 'askSectionTitle', 'askWhoBtn', 'askWhatBtn', 'askPrimary', 'askPrimaryTxt', 'askOffer']) {
    assert.ok(html.includes(id), id + ' HTML’de olmalı');
  }
  assert.ok(html.includes('Okuduğun yere kadar') && html.includes('İlerisini söylemez'));
  assert.ok(askJs.includes("'Okunan kısım'") && askJs.includes('kişi · ') && askJs.includes(' olay`'));
  assert.ok(css.includes('#mAsk .askRing{') && css.includes('conic-gradient(var(--ask-rust) 0 var(--ask-pct,0%)'));
  assert.ok(css.includes('#mAsk .askProgressV{') && css.includes('font-size:21px'));
  assert.ok(css.includes('#mAsk .askPrimary{') && css.includes('background:linear-gradient(90deg,var(--ask-rust),var(--ask-rust2))') && css.includes('min-height:52px'));
  assert.ok(css.includes('#mAsk .askBigBtn{') && css.includes('#mAsk .askGridBtn{') && css.includes('min-height:52px'));
  assert.ok(css.includes('#mAsk .askOfferBtn{') && css.includes('border:1.5px solid var(--ask-rust)') && css.includes('color:var(--ask-rust)'));
  assert.ok(askJs.includes("whoBtn.textContent = story ? 'Bu öyküde ne oldu?' : 'Kimler vardı?'") && askJs.includes("whatBtn.textContent = story ? 'Ana tema / fikir ne?' : 'Neyi unutmamalıyım?'"));
  assert.ok(askJs.includes("✦ Bu bölümü özetle") && askJs.includes("✦ Bu bölümde ne oldu?") && askJs.includes('primaryQuestion'));
  assert.ok(askJs.includes("$('#askWhoBtn').onclick") && askJs.includes("$('#askWhatBtn').onclick") && askJs.includes("$('#askPrimary').onclick"));
  // Tam ekran düzeni: Kişiler/Olaylar büyük açılır kartlar, Bölüm soruları başlığı, sekmeler
  assert.ok(html.includes('id="askSectionTitle"') && html.includes('>Bölüm soruları<'));
  assert.ok(html.includes('id="askChaptersBtn"') && html.includes('class="askSubAcc"'));
  assert.ok(css.includes('#mAsk #askCastBtn{order:1;grid-column:1/-1}') && css.includes('#mAsk #askEventsBtn{order:3;grid-column:1/-1}'));
  assert.ok(css.includes('#mAsk.askHalf:not(.expanded) #askCastBtn{order:3;grid-column:auto}') && css.includes('#mAsk.askHalf:not(.expanded) #askEventsBtn{order:4;grid-column:auto}'));
  assert.ok(askJs.includes("$('#askChatTab').onclick") && askJs.includes("const chatTab = $('#askChatTab')"));
  // Sohbet: koyu soru balonu, kitap yazı tipli büyük cevap, altta yatay çipler
  assert.ok(css.includes('#mAsk .askQ{') && css.includes('background:var(--ask-ink);color:var(--ask-on-ink)'));
  assert.ok(css.includes('#mAsk .askA{') && css.includes('font-family:var(--ask-book-font)') && css.includes('font-size:clamp(16px,4.4vw,18.5px)'));
  assert.ok(css.includes('#mAsk .askA::before{') && css.includes("content:'✦'"));
  assert.ok(app.includes("root.setProperty('--ask-book-font'") && app.includes('fontStack(p)'));
  assert.ok(css.includes('#mAsk #askSugs{') && css.includes('flex-wrap:nowrap') && css.includes('overflow-x:auto'));
  assert.ok(askJs.includes("const showChat = !who && visible.length > 0") && askJs.includes("'✦ ' + q"));
  // Aynı soru kutusu iki görünümde de: yuvarlak giriş + yuvarlak kiremit gönder, siyah Sor yok
  assert.ok(html.includes('placeholder="Kitapla ilgili bir şey sor..."') && html.includes('aria-label="Gönder">➤<'));
  assert.ok(css.includes('#mAsk #askForm{') && css.includes('#mAsk #askIn{') && css.includes('border-radius:999px'));
  assert.ok(css.includes('#mAsk #askGo{') && css.includes('border-radius:50%') && css.includes('background:linear-gradient(145deg'));
  assert.ok(askJs.includes("go.textContent = busy ? '■' : '➤'") && !askJs.includes("'Durdur' : 'Sor'"));
  // Tema uyumları ve koyu/E-Ink okunabilirlik
  assert.ok(css.includes('body[data-theme=dark] #mAsk{') && css.includes('body[data-theme=black] #mAsk{') && css.includes('body[data-theme=navy] #mAsk{') && css.includes('body[data-theme=forest] #mAsk{'));
  assert.ok(css.includes('body[data-theme=eink] #mAsk{') && css.includes('body[data-theme=eink] #mAsk .askQ{background:var(--fg);color:var(--bg)}'));
  // Mevcut boşluk/overlay ve bozulmaması gerekenler
  assert.ok(!css.includes('+ 38px') && !css.includes('+ 80px'));
  assert.ok(!css.includes('body.hasBook.askOn'));
  assert.ok(!/chromeOff[^\{]*#reader/.test(css) && !/focus[^\{]*#reader/.test(css));
  assert.ok(!css.includes('body.askOn #foot'));
  assert.ok(css.includes('body.chromeOff #bar') && css.includes('body.chromeOff #foot'));
  assert.ok(html.includes('id="selBar"') && html.includes('id="btnAskSel"') && html.includes('✦ Sor'));
  assert.ok(askJs.includes('askCastBtn') && askJs.includes('askEventsBtn') && askJs.includes('askRecapBtn'));
  assert.ok(askJs.includes('openHalf: (question) => open(question, { half: true })') && askJs.includes('setAskHalf') && askJs.includes('setHalfExpanded') && askJs.includes('bindSheetDrag'));
  assert.ok(askJs.includes("drag.dir = 'expand'") && askJs.includes("expandedNow ? 'collapse' : 'close'") && askJs.includes("drag.dir = 'close'"));
  assert.ok(askJs.includes('setHalfExpanded(true)') && askJs.includes('setHalfExpanded(false)') && askJs.includes('closeAskSheet()'));
  assert.ok(askJs.includes('ASK_LEAF_SVG') && askJs.includes('askWaitLeaf'));
  assert.ok(!askJs.includes("$('#askBtn')") && !askJs.includes("$('#footAsk')"));
  const mainJava = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/io/github/lyldz/varak/MainActivity.java'), 'utf8');
  assert.ok(mainJava.includes('getSafeAreaInsets') && mainJava.includes('getInsets(WindowInsetsCompat.Type.navigationBars())'));
  assert.ok(!mainJava.includes('getInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars())'));
  assert.ok(mainJava.includes('getInsetsIgnoringVisibility(WindowInsetsCompat.Type.displayCutout())'));
  assert.ok(mainJava.includes('window.VarakAsk&&window.VarakAsk.syncSafeArea&&window.VarakAsk.syncSafeArea()'));
  assert.ok(mainJava.includes('imeWasVisible') && mainJava.includes('hideSystemBars()'));
  const foot = html.slice(html.indexOf('<footer id="foot">'), html.indexOf('</footer>'));
  assert.ok(!foot.includes('footAsk') && foot.indexOf('footTitle') < foot.indexOf('footPage'));
  assert.ok(html.includes('id="sAskBookMode"') && html.includes('value="novel"') && html.includes('value="story"'));
  assert.ok(app.includes('window.VarakAsk.getMode()') && app.includes('window.VarakAsk.setMode(bookMode)'));
  const back = app.slice(app.indexOf('window.varakBack ='), app.indexOf('window.varakBack =') + 500);
  assert.ok(back.indexOf('anyModalOpen()') < back.indexOf('closeBook()'));
  assert.ok(html.includes('<div id="askMain" class="askScroll">'));
  assert.ok(html.includes('id="askHistBack"') && html.indexOf('id="askHistBack"') < html.indexOf('id="askMain"'));
  assert.ok(html.includes('id="askForm"') && html.indexOf('id="askForm"') > html.indexOf('id="askMain"'));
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
  assert.strictEqual(m.els.get('askWhoBtn').textContent, 'Bu öyküde ne oldu?');
  assert.strictEqual(m.els.get('askWhatBtn').textContent, 'Ana tema / fikir ne?');
  assert.strictEqual(m.els.get('askPrimaryTxt').textContent, '✦ Bu öyküyü özetle');
});

/* ================= Varsayılan ekran ve sıfır istek ================= */

test('açılışta sıfır sağlayıcı isteği: Kişiler/Olaylar kapalı, metin yalnız dokununca gelir, bölüm soruları Sor içinde', async () => {
  const m = mountAsk({ sections: [{ text: 'K'.repeat(6000), marks: [{ offset: 0, label: 'Birinci Bölüm' }] }], end: 6000 });
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(m.calls.length, 0, 'açılışta API isteği olmamalı');
  assert.strictEqual(m.els.get('askName').textContent, "Varak'a Sor");
  assert.strictEqual(m.els.get('askSub').textContent, 'Yalnız okuduğun yere kadar (Birinci Bölüm)');
  assert.strictEqual(m.els.get('askHome').hidden, false, 'boş sohbette ana pano görünür');
  assert.strictEqual(m.els.get('askSugs').hidden, true, 'boş panoda alttaki çipler gizli');
  assert.strictEqual(m.els.get('askCast').hidden, true);
  assert.strictEqual(m.els.get('askEvents').hidden, true);
  assert.strictEqual(m.els.get('askChapters').hidden, true);
  assert.strictEqual(m.els.get('askRecapCard').innerHTML, '', 'Olaylar açılmadan hatırlatma metni DOM’a yazılmamalı');
  assert.strictEqual(m.els.get('askCastBtn').getAttribute('aria-expanded'), 'false');
  assert.strictEqual(m.els.get('askEventsBtn').getAttribute('aria-expanded'), 'false');
  assert.strictEqual(m.els.get('askPrimaryTxt').textContent, '✦ Bu bölümde ne oldu?');
  assert.strictEqual(m.els.get('askWhoBtn').textContent, 'Kimler vardı?');
  assert.strictEqual(m.els.get('askWhatBtn').textContent, 'Neyi unutmamalıyım?');
  await flush(8);
  assert.strictEqual(m.els.get('askOffer').hidden, false);
  assert.strictEqual(m.els.get('askOffer').textContent, '✦ Bu bölüme özel sorular');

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
  assert.strictEqual(m.els.get('askPersonBar').hidden, false);
  assert.ok(m.els.get('askBackVarak'));
  assert.ok(m.els.get('askPersonNote').textContent.includes('rolünde'));
  assert.strictEqual(m.els.get('askTools').hidden, true, 'karakter sohbetinde Kişiler/Olaylar satırları gizli');
  assert.ok(m.els.get('askThread').textContent.includes('CERN direktörüyüm.'));
  const charQs = m.els.get('askSugs').children.filter(c => c.tagName === 'BUTTON').map(c => c.textContent);
  assert.deepStrictEqual(charQs, ['✦ Ne oldu?']);
  assert.strictEqual(m.calls.length, 0, 'kişiye geçmek istek yapmamalı');
  m.els.get('askBackVarak').onclick();
  assert.strictEqual(m.els.get('askName').textContent, "Varak'a Sor");
  assert.strictEqual(m.els.get('askPersonBar').hidden, true);
  assert.strictEqual(m.els.get('askHome').hidden, false, 'geri dönüş ana ekrana');
  // Yeni açılış daima Varak'a döner
  m.els.get('askCastBtn').onclick();
  findBtn(m.els.get('askCastList'), 'Maximilian Kohler ile konuş').onclick();
  assert.strictEqual(m.els.get('askName').textContent, 'Maximilian Kohler');
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(m.els.get('askName').textContent, "Varak'a Sor");
  assert.strictEqual(m.els.get('askPersonBar').hidden, true);
});

test('Kişiler: önbellek yokken yalnız açık eylemle tek istek; ileri kişi listesi ve öykü modu sınırı', async () => {
  const m = mountAsk({
    sections: [{ text: ('Ali "Ben geldim." dedi. Ali eve girdi. ').repeat(12) + 'K'.repeat(6000), marks: [{ offset: 0, label: '1' }] }],
    fetchHandler: async () => ({ ok: true, status: 200, json: async () => ({
      ...okJson(JSON.stringify({ list: [{ name: 'Ali', aliases: [], lead: true, greet: 'Ben Ali.', questions: ['Neredesin?'] }] })),
    }) }),
  });
  await m.sandbox.VarakAsk.open();
  assert.strictEqual(m.calls.length, 0);
  m.els.get('askCastBtn').onclick();
  assert.strictEqual(m.calls.length, 0, 'Kişiler’i açmak istek yapmaz');
  const make = findBtn(m.els.get('askCastList'), 'Kişileri çıkar (1 istek)');
  assert.ok(make);
  make.onclick();
  await flush(12);
  assert.strictEqual(m.calls.length, 1);
  assert.ok(m.els.get('askCastList').textContent.includes('Ali'));
  assert.ok(m.els.get('askCastList').textContent.includes('Ali ile konuş'));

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
  assert.strictEqual(m.els.get('askHistBack').hidden, false);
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
  assert.strictEqual(m.els.get('askPersonBar').hidden, false);
  assert.strictEqual(m.els.get('askMain').hidden, false);
  assert.ok(m.els.get('askThread').textContent.includes('Neden beni çağırdın?'));
  assert.strictEqual(m.calls.length, 0);
  // Varak'a dön
  m.els.get('askBackVarak').onclick();
  assert.strictEqual(m.els.get('askName').textContent, "Varak'a Sor");
  // Geçmişten geri
  m.els.get('askHistBtn').onclick();
  m.els.get('askHistBack').onclick();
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

test('cevap ekranından Ana ekran düğmesiyle kartlara dönülür; yeni soru sohbete geri götürür (yarım ve tam)', async () => {
  for (const half of [true, false]) {
    const m = mountAsk({});
    await m.sandbox.VarakAsk.open(undefined, { half });
    assert.strictEqual(m.els.get('askPersonBar').hidden, true, 'ana ekranda geri düğmesi yok');
    m.els.get('askWhoBtn').onclick();
    await flush(12);
    assert.strictEqual(m.els.get('askHome').hidden, true);
    assert.strictEqual(m.els.get('askPersonBar').hidden, false, 'Varak sohbetinde geri düğmesi görünür');
    assert.strictEqual(m.els.get('askPersonNote').textContent, '');
    m.els.get('askBackVarak').onclick();
    assert.strictEqual(m.els.get('askHome').hidden, false);
    assert.strictEqual(m.els.get('askTools').hidden, false);
    assert.strictEqual(m.els.get('askThread').hidden, true);
    assert.strictEqual(m.els.get('askSugs').hidden, true);
    assert.strictEqual(m.els.get('askPersonBar').hidden, true);
    m.els.get('askWhatBtn').onclick();
    await flush(12);
    assert.strictEqual(m.els.get('askHome').hidden, true);
    assert.ok(m.els.get('askThread').textContent.includes('Kimler vardı?'), 'eski sohbet silinmez');
  }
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
  m.els.get('askWhoBtn').onclick();
  await flush(12);
  m.els.get('askBackVarak').onclick();
  assert.strictEqual(m.els.get('askHome').hidden, false);
  m.els.get('askWhatBtn').onclick();
  assert.strictEqual(m.els.get('askHome').hidden, true);
  assert.strictEqual(m.calls.length, 1);
  release({ ok: true, status: 200, json: async () => okJson('Bitti.') }); // bekleyen istek ve zamanlayıcı kapansın
  await flush(12);
});
