'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const btoaUtf8 = s => {
  const bytes = new TextEncoder().encode(String(s ?? ''));
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const isInsecureRemoteHttp = raw => {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol !== 'http:') return false;
    const h = (u.hostname || '').toLowerCase();
    return h !== 'localhost' && h !== '127.0.0.1' && h !== '::1' && !h.endsWith('.local');
  } catch { return false; }
};
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
const nf = (v, d = 0) => Number(v).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
const Mo = window.VarakMotion;
const FileImport = window.VarakFileImport;
const { hue, contrastColor, hslToHex, contrastAccent, deepTone, spineInk, extractCoverPalette, extractCoverColor } = window.VarakCoverPalette;
let toastT;
function toast(msg, ms, opts) {
  const dur = ms || (typeof P === 'function' ? P().toastMs : 2400) || 2400;
  const t = $('#toast');
  const drop = !!(opts && opts.drop);
  t.classList.remove('drop');
  if (drop) {
    const sp = document.createElement('span');
    sp.className = 'toastTxt';
    sp.textContent = msg;
    t.replaceChildren(sp);
    if (!t.hidden) void t.offsetWidth;
    t.classList.add('drop');
  } else {
    t.textContent = msg;
  }
  Mo.show(t);
  clearTimeout(toastT); toastT = setTimeout(() => Mo.hide(t), dur);
}

const { ic, fillIcons } = window.VarakIcons;
fillIcons();

/* ---------- IndexedDB ---------- */
const DB = (() => {
  let db;
  const open = () => db ? Promise.resolve(db) : new Promise((res, rej) => {
    const r = indexedDB.open('varak', 6);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const [n, k] of [['books', 'id'], ['files', 'id'], ['saved', 'id'], ['fonts', 'id'], ['stats', 'day'], ['sessions', 'id']])
        if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: k });
      if (!d.objectStoreNames.contains('askThreads')) {
        const st = d.createObjectStore('askThreads', { keyPath: 'id' });
        st.createIndex('bookId', 'bookId', { unique: false });
      } else if (r.transaction) {
        const st = r.transaction.objectStore('askThreads');
        if (!st.indexNames.contains('bookId')) st.createIndex('bookId', 'bookId', { unique: false });
      }
      if (!d.objectStoreNames.contains('askCatalog')) {
        const st = d.createObjectStore('askCatalog', { keyPath: 'id' });
        st.createIndex('bookId', 'bookId', { unique: false });
      }
      if (!d.objectStoreNames.contains('listenThreads')) {
        d.createObjectStore('listenThreads', { keyPath: 'id' }).createIndex('bookId', 'bookId', { unique: false });
      }
    };
    // sonraki bir sürüm veritabanını yükseltebilsin diye eski bağlantı bırakılır
    r.onsuccess = () => { db = r.result; db.onversionchange = () => { db.close(); db = null; }; res(db); };
    r.onerror = () => rej(r.error);
  });
  const tx = async (store, mode, fn) => {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode);
      const q = fn(t.objectStore(store));
      t.oncomplete = () => res(q && q.result);
      t.onerror = t.onabort = () => rej(t.error || new Error('yazılamadı'));
    });
  };
  return {
    get: (s, k) => tx(s, 'readonly', o => o.get(k)),
    all: s => tx(s, 'readonly', o => o.getAll()),
    byIndex: (s, idx, val) => tx(s, 'readonly', o => o.index(idx).getAll(val)),
    put: (s, v) => tx(s, 'readwrite', o => o.put(v)),
    // Birden çok depoya tek işlemde yazar: ya hepsi ya hiçbiri (yedek geri yükleme)
    putMany: async ops => {
      const d = await open();
      return new Promise((res, rej) => {
        const t = d.transaction(Object.keys(ops), 'readwrite');
        t.oncomplete = () => res();
        t.onerror = t.onabort = () => rej(t.error || new Error('yazılamadı'));
        try { for (const [store, list] of Object.entries(ops)) for (const v of list) t.objectStore(store).put(v); }
        catch (e) { try { t.abort(); } catch {} rej(e); }
      });
    },
    del: (s, k) => tx(s, 'readwrite', o => o.delete(k)),
    clear: s => tx(s, 'readwrite', o => o.clear()),
  };
})();

/* ---------- Silme & Kritik İşlemler: "Geri al" (5 sn, sonra kalıcı) ---------- */
function renderUndoBar() {
  const bar = $('#undoBar'), btn = $('#undoBtn'), it = pendingDel.last();
  if (!it) { Mo.hide(bar); return; }
  $('#undoTxt').textContent = it.label;
  if (btn) btn.setAttribute('aria-label', it.undoLabel || `${it.label} — Geri al`);
  Mo.show(bar);
}
const pendingDel = window.VarakConfirmUndo
  ? window.VarakConfirmUndo.createUndoQueue({ delay: 5000, onChange: () => queueMicrotask(renderUndoBar), onError: () => toast('İşlem kaydedilemedi; tekrar dene') })
  : Mo.createPending({ delay: 5000, onChange: () => queueMicrotask(renderUndoBar) });
// Silinmeyi bekleyen kayıtlar hiçbir ekranda görünmez
const pendingSampleDeletes = new Set();
const isSampleBook = b => Boolean(window.VarakSampleBook ? window.VarakSampleBook.isSampleBook(b) : (b && (b.isSample === true || b.sample === true)));
const shouldOfferSampleBook = () => Boolean(
  window.VarakSampleBook && window.VarakSampleBook.shouldOfferSample({
    books: homeBooks,
    storage: localStorage,
    pendingSampleDelete: pendingSampleDeletes.size > 0,
  })
);
const allBooks = async () => (await DB.all('books')).filter(b => !pendingDel.has('book:' + b.id));
const allSaved = async () => (await DB.all('saved')).filter(s => !pendingDel.has('saved:' + s.id) && !pendingDel.has('book:' + s.bookId));
$('#undoBtn').onclick = () => pendingDel.undo();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') pendingDel.flush(); });
window.addEventListener('pagehide', () => pendingDel.flush());

/* ---------- Tercihler ---------- */
const DEF = window.VarakSettings.createDefaults(!!window.VarakNative);
const EINK_THEME_ENABLED = !!(window.VarakSettings && window.VarakSettings.EINK_THEME_ENABLED);
const loadJ = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || '{}') }; } catch { return { ...d }; } };
const gp = window.VarakSettings.sanitizePrefs(loadJ('varak.prefs', DEF), !!window.VarakNative);
if (gp.bwAutoOnOpen) gp.bw = true;
if (localStorage.getItem('varak.pdfSendOrbit') === '1' && !gp.pdfSendOrbit) gp.pdfSendOrbit = true;
if (localStorage.getItem('varak.pdfSendOrbit') === '0' && gp.pdfSendOrbit) gp.pdfSendOrbit = false;
// Eski ayrı localStorage anahtarlarından tek seferlik taşıma (kayıtlı tercihte yoksa)
(() => {
  let saved = {}; try { saved = JSON.parse(localStorage.getItem('varak.prefs') || '{}') || {}; } catch {}
  Object.assign(gp, window.VarakSettings.applyLegacy(gp, saved, localStorage.getItem('varak.dailyGoalMin'), localStorage.getItem('varak.homeView')));
  if (!EINK_THEME_ENABLED && saved.theme === 'eink') { try { localStorage.setItem('varak.prefs', JSON.stringify(gp)); } catch {} }
})();
if (!localStorage.getItem('varak.mig101')) { gp.textSel = true; try { localStorage.setItem('varak.prefs', JSON.stringify(gp)); localStorage.setItem('varak.mig101', '1'); } catch {} }
const conn = loadJ('varak.conn', {
  opds: '', opdsUser: '', opdsPass: '',
  sync: '', syncUser: '', syncPass: '',
  docId: 'content', device: 'Varak', pdfSvc: '', pdfUser: '', pdfPass: '',
  geminiKey: '', askModel: '', askOff: false, askNoWarn: false, askShowUsage: false, askUrl: '', askCode: '', askThink: '',
  askProvider: 'gemini', deepseekKey: '', deepseekModel: '',
});
const _SECRET_KEYS = ['opdsPass', 'syncPass', 'pdfPass', 'geminiKey', 'deepseekKey', 'askCode'];
const _TTS_SECRET_KEYS = ['geminiTtsKey1', 'geminiTtsKey2'];
const _stripTtsSecrets = data => {
  for (const key of _TTS_SECRET_KEYS) delete data[key];
  return data;
};
const _hadLocalTtsSecrets = _TTS_SECRET_KEYS.some(key => key in conn);
_stripTtsSecrets(conn);
let _legacySecretCache;
let _secretWrites = Promise.resolve();
let _connSecretsLoaded = false;
const _parseSecretsObject = raw => {
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
};
const _hasSecretBridge = () => !!(window.VarakSecrets && typeof window.VarakSecrets.postMessage === 'function');
let _secretBridgeSeq = 0;
let _secretBridgeBound = false;
const _secretBridgePending = new Map();
const _bindSecretBridge = () => {
  if (_secretBridgeBound || !_hasSecretBridge()) return;
  _secretBridgeBound = true;
  const onMsg = ev => {
    try {
      const msg = JSON.parse(typeof ev === 'string' ? ev : (ev && ev.data) || '{}');
      const cb = msg && msg.id != null ? _secretBridgePending.get(String(msg.id)) : null;
      if (cb) { _secretBridgePending.delete(String(msg.id)); cb(msg); }
    } catch {}
  };
  try {
    if (typeof window.VarakSecrets.addEventListener === 'function') window.VarakSecrets.addEventListener('message', onMsg);
    else window.VarakSecrets.onmessage = onMsg;
  } catch { window.VarakSecrets.onmessage = onMsg; }
};
const _callSecretBridge = (op, data) => new Promise(resolve => {
  if (!_hasSecretBridge()) { resolve({ ok: false }); return; }
  _bindSecretBridge();
  const id = String(++_secretBridgeSeq);
  const t = setTimeout(() => { if (_secretBridgePending.delete(id)) resolve({ ok: false }); }, 1500);
  _secretBridgePending.set(id, msg => { clearTimeout(t); resolve(msg || { ok: false }); });
  try {
    window.VarakSecrets.postMessage(JSON.stringify(data !== undefined ? { id, op, data } : { id, op }));
  } catch {
    clearTimeout(t);
    _secretBridgePending.delete(id);
    resolve({ ok: false });
  }
});
const _hasNativeSecretStore = () => _hasSecretBridge() || !!(window.VarakNative && window.VarakNative.setSecrets);
const _loadConnSecrets = () => {
  if (_legacySecretCache !== undefined) return _legacySecretCache;
  try { _legacySecretCache = _parseSecretsObject(window.VarakNative?.getSecrets?.()); }
  catch { _legacySecretCache = null; }
  return _legacySecretCache;
};
const _readSecretObject = async () => {
  if (!_hasSecretBridge()) return _hasNativeSecretStore() ? _loadConnSecrets() : null;
  const res = await _callSecretBridge('get');
  return res?.ok ? _parseSecretsObject(res.data) : null;
};
const _saveConnSecrets = (patch, removeLegacy = false) => {
  const write = _secretWrites.then(async () => {
    const saved = await _readSecretObject();
    if (!saved) return false;
    const merged = { ...saved, ...patch };
    if (removeLegacy) {
      delete merged.loreToken;
      if (patch.deepseekKey === '') delete merged.deepseekKey;
    }
    const json = JSON.stringify(merged);
    if (_hasSecretBridge()) return (await _callSecretBridge('set', json))?.ok === true;
    if (window.VarakNative.setSecrets(json) !== true) return false;
    _legacySecretCache = merged;
    return true;
  }).catch(() => false);
  _secretWrites = write;
  return write;
};
window.VarakSecretBridge = {
  read: async () => { await _secretWrites; return _readSecretObject(); },
  write: patch => _saveConnSecrets(Object.fromEntries(_TTS_SECRET_KEYS
    .filter(key => typeof patch?.[key] === 'string').map(key => [key, patch[key]]))),
};
const _syncSessionSecretFallback = (ai, serverSecs, hasNativeSecrets, stored) => {
  try {
    for (const [k, v] of Object.entries(ai)) { if (!stored && v) sessionStorage.setItem('varak.' + k, v); else sessionStorage.removeItem('varak.' + k); }
    for (const [k, v] of Object.entries(serverSecs)) { if (hasNativeSecrets && !stored && v) sessionStorage.setItem('varak.' + k, v); else sessionStorage.removeItem('varak.' + k); }
  } catch {}
};
// Android'de şifreler AndroidKeyStore ile şifrelenip yedeğe girmeyen dosyada; localStorage'a şifresiz yazılmaz.
// Modern WebView'de ana çerçeve + köken doğrulamalı VarakSecrets (WebMessageListener) kullanılır.
// Güvenli depo yazılamazsa Android'de yalnız bu oturumda (sessionStorage) tutulur; tarayıcıda eski davranış korunur.
const saveConn = () => {
  const { opdsPass, syncPass, pdfPass, ...safeConn } = conn;
  const rest = { ...conn }, ai = { geminiKey: conn.geminiKey || '', deepseekKey: conn.deepseekKey || '', askCode: conn.askCode || '' };
  const serverSecs = { opdsPass: opdsPass || '', syncPass: syncPass || '', pdfPass: pdfPass || '' };
  for (const k of Object.keys(ai)) { delete safeConn[k]; delete rest[k]; }
  _stripTtsSecrets(conn);
  _stripTtsSecrets(safeConn);
  _stripTtsSecrets(rest);
  const hasNativeSecrets = _hasNativeSecretStore();
  localStorage.setItem('varak.conn', JSON.stringify(hasNativeSecrets ? safeConn : rest));
  const payload = { ...serverSecs, ...ai };
  if (!_connSecretsLoaded) {
    // Açılış okuması başarısızsa boş başlangıç değerleri bilinmeyen sırları silmesin.
    for (const key of _SECRET_KEYS) if (!payload[key]) delete payload[key];
  }
  const write = hasNativeSecrets ? _saveConnSecrets(payload, true) : Promise.resolve(false);
  return write.then(stored => {
    _syncSessionSecretFallback(ai, serverSecs, hasNativeSecrets, stored);
    return stored;
  });
};
// Eski köprü yalnız bir kez okunur. Diğer tüm işlemler aynı anlık görüntüyü ve yazma kuyruğunu kullanır.
function applyLoadedSecrets(sec) {
  _connSecretsLoaded = !!sec;
  for (const k of _SECRET_KEYS) if (!conn[k] && sec?.[k]) conn[k] = sec[k];
  try { for (const k of _SECRET_KEYS) if (!conn[k]) conn[k] = sessionStorage.getItem('varak.' + k) || ''; } catch {}
  const cleanLegacy = 'lore' in conn || 'loreToken' in conn || sec?.loreToken;
  if (cleanLegacy) { delete conn.lore; delete conn.loreToken; }
  localStorage.removeItem('varak.loreDepth');
  if (_hadLocalTtsSecrets || cleanLegacy || (_hasNativeSecretStore() &&
      (localStorage.getItem('varak.conn') || '').match(/"(opdsPass|syncPass|pdfPass|geminiKey|deepseekKey|askCode)":"[^"]/))) {
    return saveConn();
  }
}
let _secretsReady = _hasSecretBridge() ? _readSecretObject().then(applyLoadedSecrets).then(() => {
  try { if (typeof renderOrbitStatus === 'function') renderOrbitStatus(); } catch {}
}).catch(() => {}) : Promise.resolve(applyLoadedSecrets(_loadConnSecrets()));
let deviceId = localStorage.getItem('varak.deviceId');
if (!deviceId) { deviceId = uid().replace(/-/g, '').toUpperCase(); localStorage.setItem('varak.deviceId', deviceId); }
let wiping = VarakWipe.pending(localStorage); // "Tüm verimi sil" sürerken hiçbir şey gönderilmez

let fv = null, cur = null, locReady = false, bookDirty = false, placeVer = 0, tocFlat = [], pendingSel = null, metaT, syncT, turning = false, deferredInstall = null;
async function waitForFoliate(session) {
  if (window.VarakFoliate) return window.VarakFoliate;
  await new Promise(res => {
    const ready = () => {
      window.removeEventListener('varak-foliate-ready', ready);
      session?.signal.removeEventListener('abort', ready);
      res();
    };
    window.addEventListener('varak-foliate-ready', ready, { once: true });
    session?.signal.addEventListener('abort', ready, { once: true });
  });
  return window.VarakFoliate;
}
const coverCache = new Map();
const fontUrls = new Map();
const P = () => (cur && cur.prefs) || gp;
function savePrefs() { if (cur && cur.prefs) queueMeta(); else localStorage.setItem('varak.prefs', JSON.stringify(gp)); }

/* ---------- Yazı tipleri ---------- */
const FONT_BASE = {
  literata: "'Literata', ui-serif, Georgia, serif",
  'charis-sil': "'Charis SIL', ui-serif, Georgia, serif",
  charter: "'Charter', 'Charis SIL', ui-serif, Georgia, serif",
  'eb-garamond': "'EB Garamond', ui-serif, Georgia, serif",
  lora: "'Lora', ui-serif, Georgia, serif",
  merriweather: "'Merriweather', ui-serif, Georgia, serif",
  'crimson-pro': "'Crimson Pro', ui-serif, Georgia, serif",
  spectral: "'Spectral', ui-serif, Georgia, serif",
  'source-serif': "'Source Serif 4', ui-serif, Georgia, serif",
  bitter: "'Bitter', ui-serif, Georgia, serif",
  vollkorn: "'Vollkorn', ui-serif, Georgia, serif",
  alegreya: "'Alegreya', ui-serif, Georgia, serif",
  'pt-serif': "'PT Serif', ui-serif, Georgia, serif",
  'noto-serif': "'Noto Serif', ui-serif, Georgia, serif",
  baskerville: "'Libre Baskerville', ui-serif, Georgia, serif",
  gentium: "'Gentium Book Plus', ui-serif, Georgia, serif",
  newsreader: "'Newsreader', ui-serif, Georgia, serif",
  'ibm-plex-serif': "'IBM Plex Serif', ui-serif, Georgia, serif",
  fraunces: "'Fraunces', ui-serif, Georgia, serif",
  lexend: "'Lexend', system-ui, sans-serif",
  opendyslexic: "'OpenDyslexic', system-ui, sans-serif",
  atkinson: "'Atkinson Hyperlegible', system-ui, sans-serif",
  inter: "'Inter', system-ui, sans-serif",
  'dm-sans': "'DM Sans', system-ui, sans-serif",
  'system-serif': 'ui-serif, Charter, "Iowan Old Style", Georgia, serif',
  georgia: 'Georgia, "Times New Roman", serif',
  'system-sans': 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
};
let customFonts = [];
let customCSS = '';
let catalogCSS = '';
const RANGES = {
  latinExt: 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF',
  latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
};
function fontFaceCSS() {
  const b = new URL('fonts/', location.href).href;
  const ff = (fam, file, r) => `@font-face{font-family:'${fam}';font-weight:100 1000;src:url(${b}${file}) format('woff2-variations');unicode-range:${r}}`;
  return ff('DM Sans', 'dm-sans-latin-ext-wght-normal.woff2', RANGES.latinExt) + ff('DM Sans', 'dm-sans-latin-wght-normal.woff2', RANGES.latin)
    + ff('Fraunces', 'fraunces-latin-ext-wght-normal.woff2', RANGES.latinExt) + ff('Fraunces', 'fraunces-latin-wght-normal.woff2', RANGES.latin)
    + catalogCSS + customCSS;
}
async function loadCatalogFonts() {
  try {
    const txt = await (await fetch('fonts/catalog.css')).text();
    const base = new URL('./', location.href).href;
    catalogCSS = txt.replace(/__BASE__/g, base);
    let st = $('#catalogFontsStyle');
    if (!st) { st = document.createElement('style'); st.id = 'catalogFontsStyle'; document.head.appendChild(st); }
    st.textContent = catalogCSS;
  } catch {}
}
function fontStack(p) {
  if (p.font === 'book') return null;
  if (FONT_BASE[p.font]) return FONT_BASE[p.font];
  if (p.font && p.font.startsWith('custom:')) return `'VarakF_${p.font.slice(7)}', ${FONT_BASE['system-serif']}`;
  return FONT_BASE['system-serif'];
}
async function loadCustomFonts() {
  for (const u of fontUrls.values()) URL.revokeObjectURL(u);
  fontUrls.clear();
  const all = await DB.all('fonts');
  customFonts = all.map(f => ({ id: f.id, name: f.name, size: f.blob ? f.blob.size : 0 }));
  customCSS = '';
  for (const f of all) {
    const u = URL.createObjectURL(f.blob);
    fontUrls.set(f.id, u);
    customCSS += `@font-face{font-family:'VarakF_${f.id}';src:url(${u})}`;
  }
  let st = $('#customFontsStyle');
  if (!st) { st = document.createElement('style'); st.id = 'customFontsStyle'; document.head.appendChild(st); }
  st.textContent = customCSS;
}

/* ---------- Tema + yerleşim ---------- */
const sysDarkMQ = matchMedia('(prefers-color-scheme: dark)');
const isDarkTheme = th => th === 'dark' || th === 'black' || th === 'navy' || th === 'forest';
const resolvedTheme = t => {
  if (!EINK_THEME_ENABLED && t === 'eink') return 'cream';
  return t === 'auto' ? (sysDarkMQ.matches ? 'dark' : 'cream') : t;
};
sysDarkMQ.addEventListener('change', () => { if (P().theme === 'auto') { applyLayout(); restyleAll(); repaintHighlights(); paintPreview(); } });

const themeColors = () => { const cs = getComputedStyle(document.body); return { bg: cs.getPropertyValue('--bg').trim(), fg: cs.getPropertyValue('--fg').trim() }; };
function applyLayout() {
  const p = P(), b = document.body, root = document.documentElement.style;
  b.dataset.theme = resolvedTheme(p.theme);
  b.dataset.paperTex = p.paperTex || 'none';
  b.classList.toggle('noTop', !p.showTop); b.classList.toggle('noBot', !p.showBot);
  b.classList.toggle('fullRead', !!p.fullRead);
  b.classList.toggle('askOn', !conn.askOff); // okuyucu yaprağı / alt çubuk simgesi görünürlüğü
  document.documentElement.classList.toggle('bw', !!gp.bw); // siyah-beyaz okuma modu (tema ayarı)
  root.setProperty('--pl', p.marginL + 'px'); root.setProperty('--pr', p.marginL + 'px');
  root.setProperty('--pt', (p.marginV || 0) + 'px'); root.setProperty('--pb', (p.marginV || 0) + 'px');
  root.setProperty('--mw', (p.view === 'spread' ? Math.max(p.maxw, 1080) : p.maxw) + 'px');
  root.setProperty('--ask-book-font', (p.font === 'book' ? null : fontStack(p)) || "'Literata',Georgia,serif");
  const bg = themeColors().bg;
  if (window.VarakPaperInk) {
    window.VarakPaperInk.applyPaperLayer($('#paperTexLayer'), {
      kind: p.paperTex || 'none',
      dark: isDarkTheme(b.dataset.theme),
      bg,
      bw: !!gp.bw,
    });
  }
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(b).getPropertyValue('--chrome').trim() || bg;
}

const ALIGN = { start: 'start', justify: 'justify', center: 'center' };
const HYPH = { manual: 'manual', auto: 'auto', none: 'none' };
const LIG = { standard: 'common-ligatures', none: 'none', all: 'common-ligatures discretionary-ligatures' };
function contentCSS(p) {
  const { bg, fg } = themeColors();
  const stack = fontStack(p), imp = p.publisher ? '' : '!important';
  const th = resolvedTheme(p.theme), dark = isDarkTheme(th);
  let css = `html{background:${bg}!important}
body{background:transparent!important;color:${fg}!important;margin:0;${p.textSel ? '' : '-webkit-user-select:none!important;user-select:none!important;'}${stack ? `font-family:${stack}!important;` : ''}font-size:${p.size}px!important;font-weight:${p.weight};line-height:${p.line};text-align:${ALIGN[p.align] || 'start'};hyphens:${HYPH[p.hyphens] || 'auto'};-webkit-hyphens:${HYPH[p.hyphens] || 'auto'};letter-spacing:${p.letter}em;word-spacing:${p.word}em;font-kerning:${p.kerning};font-variant-ligatures:${LIG[p.ligatures] || 'common-ligatures'};${p.dir !== 'book' ? `direction:${p.dir};` : ''}}
p{widows:1;orphans:1}
a{color:inherit}
img,svg,video{max-width:100%!important;height:auto!important}
::selection{background:#e0b84a88}`;
  if (p.para || p.indent || !p.publisher) css += `\np{margin-top:0${imp};margin-bottom:${p.para / 100}em${imp};text-indent:${p.indent}em${imp}}`;
  if (stack) css += `\nbody *:not(code):not(pre):not(kbd):not(samp):not(tt){font-family:inherit!important}`;
  if (!p.publisher) css += `\nbody *{font-family:inherit!important;color:inherit!important;background-color:transparent!important;line-height:inherit!important;text-align:inherit!important;font-size:inherit!important}
h1,h2,h3,h4,h5,h6{font-size:1.3em!important;font-weight:700!important;text-align:start!important}small,sub,sup{font-size:.8em!important}`;
  // Koyu temada yayıncı stilleri açık olsa bile yazı rengi/arka planı temaya zorlanır (koyu yazı + siyah zemin okunmaz).
  if (dark && p.publisher) css += `\nbody *:not(img):not(svg):not(video){color:inherit!important;background-color:transparent!important}`;
  if (dark && p.nightImg === 'dim') css += `\nimg{filter:brightness(.75)}`;
  if (dark && p.nightImg === 'invert') css += `\nimg{filter:invert(1) hue-rotate(180deg);mix-blend-mode:screen}`;
  if (window.VarakPaperInk && p.inkTex && p.inkTex !== 'none') {
    css += window.VarakPaperInk.buildInkContentCSS({
      kind: p.inkTex, fg, bg, dark, strength: p.inkStrength,
    });
  }
  return css;
}
function applyLegibility(doc) {
  if (!window.VarakLegibility || !doc) return;
  const p = P();
  window.VarakLegibility.apply(doc, { enabled: p.legibleText !== false, baseSize: p.size });
}
function applyPaperInkDoc(doc) {
  if (!window.VarakPaperInk || !doc) return;
  const p = P(), th = resolvedTheme(p.theme), dark = isDarkTheme(th);
  window.VarakPaperInk.applyInkToDoc(doc, {
    kind: p.inkTex || 'none',
    fontSize: p.size,
    dark,
    bw: !!gp.bw,
    strength: p.inkStrength,
    lean: !!window.VarakNative || th === 'eink' || !!gp.bw,
  });
}
function restyleAll() {
  if (!fv) return;
  const p = P();
  fv.applyPrefs(p, fontFaceCSS() + contentCSS(p));
  b3.dirty++; b3.img = null; book3dIdleCapture();
  for (const item of fv.getLoadedDocs()) {
    const d = item.doc || item;
    if (p.lang !== 'book') try { d.documentElement.setAttribute('lang', p.lang); } catch {}
    applyLegibility(d);
    applyPaperInkDoc(d);
  }
}

// Okuma alanını piksel olarak sabitle: ana ekrana kaydırma/sistem çubuğu sırasında pencere geçici
// değişse bile yerleşim hiç oynamaz. Boyut gerçekten değişip oturunca yeniden sabitlenir.
function pinReader() {
  const d = document.createElement('div');
  d.style.cssText = 'position:fixed;top:0;left:0;visibility:hidden;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)';
  document.body.appendChild(d);
  const cs = getComputedStyle(d), t = parseFloat(cs.paddingTop) || 0, bt = parseFloat(cs.paddingBottom) || 0;
  d.remove();
  const r = document.documentElement.style;
  r.setProperty('--rh', Math.max(120, window.innerHeight - t - bt) + 'px');
  r.setProperty('--rw', document.documentElement.clientWidth + 'px');
}
let reflowT, lastW = 0, lastH = 0, lastResizeAt = 0;
function askPanelOpen() {
  const m = $('#mAsk') || (typeof document !== 'undefined' ? document.getElementById('mAsk') : null);
  return !!(m && !m.hidden);
}
function reflow(delay = 140, force = false) {
  clearTimeout(reflowT);
  reflowT = setTimeout(() => {
    if (!fv || !cur) return;
    if (!force && document.visibilityState !== 'visible') return;
    if (!force && askPanelOpen()) return; // Sor açıkken klavye açılışı arkadaki okuma düzenini oynatmasın
    pinReader();
    const b = $('#viewer').getBoundingClientRect();
    const w = Math.round(b.width), h = Math.round(b.height);
    if (w > 0 && h > 0) { lastW = w; lastH = h; }
    restyleAll();
  }, delay);
}
window.addEventListener('resize', () => {
  lastResizeAt = Date.now();
  b3.dirty++; b3.img = null;
  if (!fv || !cur) return;
  const wideNow = isWideFoot();
  if (wideNow !== lastFootWide) { lastFootWide = wideNow; if (!scrubbing) paintFootStat(); }
  if (askPanelOpen()) return;
  const flip = (window.innerWidth > window.innerHeight) !== (lastW > lastH);
  reflow(flip ? 350 : 900);
});

/* ---------- Odak modu + Ekranı açık tut (Wake Lock) ---------- */
let wakeLock = null, wakeRequest = null;
async function reqWakeLock() {
  if (!P().wakeLock) { relWakeLock(); return; }
  const session = readerSession.current;
  if (!session || !cur || document.visibilityState !== 'visible' || !navigator.wakeLock || wakeLock || wakeRequest) return;
  const request = wakeRequest = {};
  const cancel = session.own(() => { if (wakeRequest === request) wakeRequest = null; });
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (!session.active || wakeRequest !== request) { await lock.release(); return; }
    const release = session.own(() => {
      if (wakeLock?.lock === lock) wakeLock = null;
      return lock.release();
    });
    wakeLock = { lock, release };
    lock.addEventListener('release', release, { once: true, signal: session.signal });
  } catch {} finally { cancel(); }
}
function relWakeLock() {
  wakeRequest = null;
  wakeLock?.release();
}
// Odak modu gerçek tam ekranı da açar (Chrome'da adres çubuğu + Android gezinme tuşları gizlenir).
// Kullanıcı sistemden (geri / yukarı-aşağı kaydırma) tam ekrandan çıkarsa odak modu da kapanır.
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
function syncReaderChrome() {
  const dock = $('#readerDock');
  if (dock) {
    const visible = document.body.classList.contains('hasBook')
      && !document.body.classList.contains('chromeOff')
      && !document.body.classList.contains('focus');
    dock.setAttribute('aria-hidden', String(!visible));
    if ('inert' in dock) dock.inert = !visible;
    if (!visible && document.activeElement && dock.contains(document.activeElement)) {
      try { document.activeElement.blur(); } catch {}
    }
  }
}
function setFocus(on) {
  document.body.classList.toggle('focus', on);
  syncReaderChrome();
  try {
    const de = document.documentElement;
    if (on && !fsEl()) { const r = de.requestFullscreen || de.webkitRequestFullscreen; if (r) { const p = r.call(de, { navigationUI: 'hide' }); if (p && p.catch) p.catch(() => {}); } }
    else if (!on && fsEl()) { const x = document.exitFullscreen || document.webkitExitFullscreen; if (x) { const p = x.call(document); if (p && p.catch) p.catch(() => {}); } }
  } catch {}
  reflow(60, true);
}
['fullscreenchange', 'webkitfullscreenchange'].forEach(ev => document.addEventListener(ev, () => {
  if (!fsEl() && document.body.classList.contains('focus')) {
    document.body.classList.remove('focus');
    syncReaderChrome();
  }
  lastResizeAt = Date.now(); reflow(700);
}));

/* ---------- Okuyucu ---------- */
function resetHeader() {
  $('#barTitle').textContent = 'Varak'; $('#barAuthor').textContent = ''; $('#barProgTxt').textContent = '';
  $('#syncDot').hidden = true; $('#syncDot').className = '';
  for (const id of ['#footTitle', '#footAuthor', '#footPage', '#footPct']) $(id).textContent = '';
  if ($('#footSep')) $('#footSep').hidden = true;
  Mo.bar($('#progLine i'), 0); $('#scrubber').value = 0;
  $('#scrubMarks')?.replaceChildren();
  setPageMarked(false);
}
let lastReaderFailId = null;
function hideReaderError() {
  const box = $('#readerErr');
  if (!box) return;
  box.hidden = true;
  if ($('#readerErrText')) $('#readerErrText').textContent = '';
}
function showReaderError(error) {
  const msg = error && error.name === 'ZipLimitError' && error.message ? error.message : 'Kitap açılamadı. Dosya bozuk olabilir ya da bu cihazda eksik olabilir.';
  if ($('#readerLoad')) $('#readerLoad').hidden = true;
  const box = $('#readerErr');
  if (!box) { toast(msg); return; }
  if ($('#readerErrText')) $('#readerErrText').textContent = msg;
  box.hidden = false;
}
function resetReader(keepHome) {
  relocSeq++;
  lastRelocLoc = null;
  searchTok++;
  hideReaderError();
  for (const close of [() => window.Pace?.onBookClose(), () => window.VarakAsk?.onBookClose(), () => window.VarakListen?.onBookClose?.()]) {
    try { close(); } catch {}
  }
  for (const timer of [syncT, metaT, reflowT, rebuildT, jumpT, b3IdleT, b3.drag?.wd]) clearTimeout(timer);
  prevPage = null; pendingSel = null; $('#selBar').hidden = true; $('#syncBanner').hidden = true;
  jumpCfi = pendingSyncTarget = null;
  noteNav = false; noteSec = -1;
  if (!$('#mNote').hidden && noteCtx?.reader) { noteCtx = null; hideModal($('#mNote')); }
  if (!$('#fnPop').hidden) hideModal($('#fnPop'));
  $('#fnGo').onclick = null;
  $('#imgLightEl')?.removeAttribute('src');
  if (typeof b3 !== 'undefined' && (b3.active || turning || (b3.cv && !b3.cv.hidden) || (b3.gcv && !b3.gcv.hidden))) {
    try { book3dEnd(); } catch {}
    b3.active = false;
  }
  turning = false;
  clearTimeout(b3IdleT);
  b3.drag = b3.img = null;
  if ($('#pageTurnFx')) $('#pageTurnFx').className = '';
  fv = cur = null; view = jump = null; trustNav = false; locReady = false; bookDirty = false; tocFlat = []; lastW = 0; lastH = 0;
  $('#viewer').innerHTML = ''; $('#viewer').className = ''; $('#readerLoad').hidden = true;
  if ($('#jumpBack')) $('#jumpBack').hidden = true;
  jcHide();
  hideScrubTip();
  scrubBookmarks = [];
  if ($('#mImg')) $('#mImg').hidden = true;
  if (fsEl()) { try { (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch {} }
  document.body.classList.remove('hasBook', 'focus', 'chromeOff', 'scrubbing');
  syncReaderChrome();
  resetHeader(); applyLayout();
  if (!keepHome) renderHome();
}

/* Atlama koruması (jump-core.js): cur.cfi/cur.pct "kaldığın yer"dir (kayıt, kitaplık, senkron);
   view ekranda görünen yerdir. Büyük ileri atlama bekletilirken ikisi ayrılır. */
let view = null, jump = null, trustNav = false;
let noteNav = false, noteSec = -1; // dipnot bağlantısıyla gidilen dosya ("Varak'a sor" oraya kadar okunmuş saymaz)
const viewPct = () => (view ? view.pct : (cur && cur.pct) || 0);
function adoptView() { // ekrandaki yer "kaldığın yer" olur
  if (!cur || !view) return;
  if (jump) jcHide(); // elle eşitleme: bekleyen atlama kalmadı
  jump = null;
  if (view.cfi) cur.cfi = view.cfi;
  cur.pct = view.pct;
}
function savePlace() { VarakSync.stampPosition(cur, view, Date.now()); adoptView(); queueMeta(); placeVer++; bookDirty = true; scheduleSync(); }

/* Atlama koruması kartı: yalnız bekleyen atlamayı (jump) gösterir, karar jump-core.js'indir.
   Büyük açılır; atlanan yerde okumaya başlayınca ya da süre dolunca küçülür. */
let jcT = 0;
const jcAnim = () => Mo.on() && !document.documentElement.classList.contains('bw'); // siyah-beyaz modda da animasyon yok
function jcHide(soft) {
  clearTimeout(jcT);
  const c = $('#jumpCard');
  if (soft && jcAnim()) Mo.hide(c);
  else { clearTimeout(c._hideT); c.classList.remove('closing'); c.hidden = true; }
}
// Kart küçülünce/kapanınca kıvrım görüntüsü yenilenir (yoksa eski boş alan kalır)
const jcReshot = () => {
  const session = readerSession.current;
  session?.wait(fn => setTimeout(fn, 400), clearTimeout).then(session.guard(() => { b3.img = null; book3dIdleCapture(); }));
};
const jcMini = () => { $('#jumpCard').classList.add('mini'); jcReshot(); };
function jcClose() { jcHide(true); jcReshot(); }
function jcText(lab, pct, hint, filled) {
  $('#jcLab').textContent = lab;
  $('#jcPct').textContent = '%' + Math.round(pct * 100);
  $('#jcHint').textContent = hint;
  $$('#jumpCard .jcDots s').forEach((s, i) => s.classList.toggle('full', i < filled));
}
// before: adımdan önceki bekleyen atlama, saved: adımdan önceki kayıtlı yer, p: ekrandaki yer
function jcUpdate(before, p, saved, trusted) {
  const c = $('#jumpCard'), need = VarakJump.PAGES_READ;
  if (!jump) {
    if (!before) return;
    // Kayıtlı yerin yakınındaysa geri dönülmüştür; uzaktaysa sayfalar okunmuştur
    if (trusted || Math.abs(p - saved) < VarakJump.BIG || !Mo.isOpen(c)) return jcHide(true);
    c.classList.add('saved');
    jcText('Yeni yerin kaydedildi', p, '', need);
    clearTimeout(jcT);
    jcT = setTimeout(jcClose, 3000);
    return;
  }
  if (!before || Math.abs(p - before.prev) >= VarakJump.BIG) { // yeni bir atlama bekliyor
    jcHide();
    c.classList.remove('mini', 'saved');
    jcText('Yerin korunuyor', saved, `${need} sayfa okursan yeni yer kaydedilir`, 0);
    clearTimeout(jumpT); $('#jumpBack').hidden = true; // kartın "Geri dön"ü aynı işi görür
    c.hidden = false;
    jcT = setTimeout(jcMini, gp.jumpBannerMs);
    return;
  }
  if (p !== before.prev && Date.now() - before.at > 800) c.classList.add('mini'); // okumaya başladı
  $$('#jumpCard .jcDots s').forEach((s, i) => s.classList.toggle('full', i < jump.count));
}
$('#jcClose').onclick = jcClose;
$('#jcBack').onclick = () => {
  if (!cur || !fv) return;
  jcHide(true);
  if (cur.cfi) fv.goTo(cur.cfi); else fv.goToFraction(cur.pct || 0);
};

function mountReader({ id, book: meta }) {
  cur = meta;
  if (meta.prefs && !meta.prefs.sel101) { meta.prefs.sel101 = 1; meta.prefs.textSel = true; }
  if (meta.prefs) meta.prefs.volKeys = 'off';
  if (meta.prefs && !EINK_THEME_ENABLED && meta.prefs.theme === 'eink') meta.prefs.theme = 'cream';
  try { localStorage.setItem('varak.last', id); } catch {}
  document.body.classList.add('hasBook', 'chromeOff'); // tam ekran başla: üst/alt menüler yalnızca ortaya dokununca gelsin
  syncReaderChrome();
  hideReaderError();
  $('#readerLoad').hidden = false;
  $('#barTitle').textContent = meta.title; $('#barAuthor').textContent = meta.author;
  $('#footTitle').textContent = meta.title; $('#footAuthor').textContent = meta.author;
  applyLayout();
  pinReader();
}

const readerSession = VarakReaderSession.create({
  library: {
    getBook: id => DB.get('books', id),
    getFile: id => DB.get('files', id),
    createReadingId: () => uid().replace(/-/g, ''),
    savePosition: book => DB.put('books', book),
    saveReading: saveLocalSession,
    saveStats: flushStats,
  },
  device: {
    documentId: book => (isSampleBook(book) ? '' : docHash(book)),
    connect: () => reqWakeLock(),
    syncClosing: ({ book, reading }) => (isSampleBook(book) ? Promise.resolve() : Promise.all([syncPush(true), syncSessionPush(reading)])),
    syncOpened: ({ book }) => (isSampleBook(book) ? Promise.resolve() : syncPull()),
  },
  reader: {
    async create(file, session) {
      const VF = await waitForFoliate(session);
      if (!session.active) return;
      const meta = session.book;
      const fname = meta.filename || ((meta.title || 'kitap') + '.epub');
      const fileObj = new File([file.blob], fname, { type: file.blob.type || 'application/epub+zip' });
      return VF.createView($('#viewer'), fileObj, {
        onLoad: session.guard((doc, index) => hookFoliateDoc(doc, index, session)),
        onLink: session.guard(openLink),
        onRelocate: session.guard(onRelocated),
        onShowAnnotation: session.guard(item => { if (item) openNoteModal(item); }),
      }, session.signal);
    },
    prepare({ view: reader }) {
      fv = reader;
      const p = P();
      fv.applyPrefs(p, fontFaceCSS() + contentCSS(p));
      b3.dirty++; b3.img = null; book3dIdleCapture();
      tocFlat = window.VarakTocCore.flattenToc(fv.toc || []);
      bookDirty = false;
    },
    position: viewPct,
    positionReady(restored) { if (restored) adoptView(); locReady = true; },
    restoreHighlights,
  },
  ui: {
    mount: mountReader,
    reset: resetReader,
    missing(meta) {
      toast(meta ? 'EPUB dosyası bu cihazda yok (yedeğe girmez). Aynı dosyayı yeniden ekle; konum ve notlar yerine gelir.' : 'Kitap bulunamadı', meta ? 6000 : 0);
      renderHome();
    },
    ready({ book }) {
      anchorHighlights().catch(() => {});
      renderScrubMarks().catch(() => {});
      $('#readerLoad').hidden = true;
      book.last = Date.now(); queueMeta();
      for (const open of [() => window.Pace?.onBookOpen(), () => window.VarakAsk?.onBookOpen?.(book.id)]) {
        try { open(); } catch {}
      }
    },
    failed(error) {
      showReaderError(error);
    },
  },
});
function openBook(id) { lastReaderFailId = id; hideReaderError(); return readerSession.open(id); }
function closeBook(keepHome) { readerSession.close(keepHome); }

const pageInfo = loc => {
  if (loc && loc.location && loc.location.total > 0) {
    return { x: Math.min(loc.location.total, (loc.location.current || 0) + 1), total: loc.location.total };
  }
  return cur && cur.pages ? { x: Math.min(cur.pages, Math.floor(viewPct() * cur.pages) + 1), total: cur.pages } : null;
};

let lastRelocLoc = null, relocSeq = 0, lastFootWide = (window.innerWidth || 0) >= 430;
const isWideFoot = () => (window.innerWidth || 0) >= 430;

function paintFootStat(loc) {
  if (!cur || scrubbing) return;
  const l = loc || lastRelocLoc || (fv && fv.currentLocation ? fv.currentLocation() : null);
  const p = l && typeof l.fraction === 'number' ? l.fraction : viewPct();
  const pct = Math.round(Math.max(0, Math.min(1, p)) * 100);
  const pi = pageInfo(l);
  const chap = window.Pace && Pace.chapterRemaining ? Pace.chapterRemaining(cur) : null;
  const bookR = window.Pace && Pace.bookRemaining ? Pace.bookRemaining(cur) : null;
  const countsReady = !!(chap || bookR);
  const res = window.VarakPace && VarakPace.formatFooterStat
    ? VarakPace.formatFooterStat({
        mode: P().footMode || 'chapter',
        showEta: P().showEta !== false,
        wide: isWideFoot(),
        done: isBookDone(cur),
        pct,
        page: pi,
        countsReady,
        chapterMin: chap ? chap.minutes : null,
        bookMin: chap ? chap.bookMinutes : (bookR ? bookR.minutes : null),
        isLastChapter: chap ? chap.isLastChapter : false,
      })
    : { text: pi ? `${pi.x} / ${pi.total}` : '', pctText: '%' + pct, showSep: !!pi, interactive: false };
  if ($('#footPage')) $('#footPage').textContent = res.text;
  if ($('#footSep')) $('#footSep').hidden = !res.showSep;
  if ($('#footPct')) $('#footPct').textContent = res.pctText;
  const statBtn = $('#footStat');
  if (statBtn) {
    statBtn.setAttribute('aria-disabled', res.interactive ? 'false' : 'true');
    statBtn.title = res.interactive ? 'Görünümü değiştir (Bölüm / Kitap / Sayfa)' : '';
  }
  if ($('#footAuthor')) $('#footAuthor').textContent = cur.author || '';
}

window.addEventListener('varak-pace-update', () => {
  if (!cur) return;
  if (!scrubbing) paintFootStat();
  if ($('#mMore') && !$('#mMore').hidden) paintMoreEta(cur);
});

async function onRelocated(loc) {
  if (!cur || !loc || !loc.start) return;
  const myReloc = ++relocSeq;
  lastRelocLoc = loc;
  b3RelocN++;
  if (!b3.active) book3dIdleCapture();
  pendingSel = null; $('#selBar').hidden = true;
  const p = typeof loc.fraction === 'number' ? loc.fraction : 0;
  view = { cfi: loc.start.cfi || (view && view.cfi) || '', pct: p };
  if (noteNav) { noteNav = false; noteSec = fv ? fv.cfiSectionIndex(view.cfi) : -1; }
  cur.last = Date.now();
  const pi = pageInfo(loc);
  if (pi && pi.total > 0 && cur.pages !== pi.total) cur.pages = pi.total;
  // 'anchor': yalnız yeniden dizilim (yazı tipi, boyut, döndürme); konum değişmiş ya da okunmuş sayılmaz
  if (locReady && loc.reason !== 'anchor') {
    const before = jump, saved = cur.pct || 0;
    const trusted = trustNav;
    const r = trusted ? { state: null, save: true } : VarakJump.step(jump, saved, p, Date.now(), pi ? pi.total : 0);
    jump = r.state;
    jcUpdate(before, p, saved, trusted);
    if (r.save) savePlace();
  }
  const pct = Math.round(p * 100);
  const pc = '%' + pct;
  touch(); countPage(pi);
  const secTotal = fv ? fv.sections.length : 0;
  const sec = (loc.tocItem && loc.tocItem.label) ? loc.tocItem.label.trim() : (secTotal ? `Bölüm ${loc.start.index + 1} / ${secTotal}` : cur.title);
  const spentStr = cur.readSec ? fmtDur(cur.readSec) : '';
  $('#footTitle').textContent = sec || cur.title;
  Mo.bar($('#progLine i'), p * 100);
  $('#scrubber').value = Math.round(p * 1000);
  $('#barProgTxt').textContent = [(pi ? `Sayfa ${pi.x} / ${pi.total}` : ''), pc, spentStr].filter(Boolean).join(' · ');
  $('#syncDot').hidden = !syncOn();
  queueMeta();
  if (window.VarakAsk) VarakAsk.onRelocate();
  try { window.VarakListen?.onLocationChange?.(); } catch {}
  marksOnPage(loc).then(m => { if (cur && myReloc === relocSeq) setPageMarked(m.length > 0); }).catch(() => {});
  if (window.Pace) {
    if (!scrubbing && $('#footPct')) $('#footPct').textContent = pc;
    try { await Pace.onRelocate(loc); } catch {}
    if (cur && myReloc === relocSeq) paintFootStat(loc);
  } else {
    paintFootStat(loc);
  }
}
function queueMeta() { clearTimeout(metaT); metaT = setTimeout(flushMeta, gp.metaSaveDelayMs); }
function flushMeta() { clearTimeout(metaT); if (cur) DB.put('books', cur).catch(() => {}); }

/* Scrubber + Jump-Back */
let jumpCfi = null, jumpT = null;
function pushJumpBack() {
  if (!cur || !view || !view.cfi) return;
  jumpCfi = view.cfi;
  const jb = $('#jumpBack'); if (!jb) return;
  const lbl = view.pct ? '%' + Math.round(view.pct * 100) : 'önceki konum';
  jb.textContent = `← Geri dön (${lbl})`;
  jb.hidden = false;
  clearTimeout(jumpT);
  jumpT = setTimeout(() => { jb.hidden = true; }, gp.jumpBannerMs);
}
if ($('#jumpBack')) $('#jumpBack').onclick = () => {
  $('#jumpBack').hidden = true;
  clearTimeout(jumpT);
  if (jumpCfi && fv) { const t = jumpCfi; jumpCfi = null; fv.goTo(t); }
};
function chapterAtPct(pct) {
  const secs = fv ? fv.sections : [];
  if (!secs.length) return '';
  const fracs = fv && fv.sectionFractions ? fv.sectionFractions() : [];
  const { index } = VarakScrub.locateAtFraction(pct, fracs, secs.length);
  return VarakScrub.chapterLabelAtIndex(index, secs, tocFlat);
}
let scrubMarksSeq = 0, scrubBookmarks = [];
async function renderScrubMarks() {
  const box = $('#scrubMarks');
  if (!box) return;
  const seq = ++scrubMarksSeq;
  box.replaceChildren();
  scrubBookmarks = [];
  if (!cur || !fv) return;
  const book = cur, reader = fv;
  const marks = (await allSaved()).filter(s => s.bookId === book.id && s.type === 'mark' && Number.isFinite(s.pct));
  if (seq !== scrubMarksSeq || cur !== book || fv !== reader) return;
  scrubBookmarks = marks;
  const sections = fv.sections || [];
  const fracs = fv.sectionFractions ? fv.sectionFractions() : [];
  const widthPx = box.clientWidth || window.innerWidth || 360;
  for (const t of VarakScrub.chapterTicks(fracs, sections.length, { widthPx, minPx: 16 })) {
    const tick = document.createElement('i');
    tick.style.setProperty('--at', (t.pct * 100) + '%');
    tick.title = VarakScrub.chapterLabelAtIndex(t.index, sections, tocFlat);
    box.append(tick);
  }
  for (const mark of marks) {
    const tick = document.createElement('i');
    tick.className = 'bookmark';
    tick.style.setProperty('--at', (Math.max(0, Math.min(1, mark.pct)) * 100) + '%');
    tick.title = 'Yer işareti · ' + (mark.text || ('%' + Math.round(mark.pct * 100)));
    box.append(tick);
  }
}
const SCRUB_PREVIEW_MS = 500;
let scrubbing = false, scrubSeq = 0, scrubPreviewT = 0, scrubOrig = null, scrubTarget = null;
function hideScrubTip(restore) {
  clearTimeout(scrubPreviewT);
  scrubPreviewT = 0;
  scrubSeq++;
  const orig = scrubOrig;
  scrubbing = false;
  document.body.classList.remove('scrubbing');
  syncReaderChrome();
  scrubOrig = null;
  scrubTarget = null;
  if ($('#scrubTip')) $('#scrubTip').hidden = true;
  if ($('#scrubTipMark')) $('#scrubTipMark').hidden = true;
  if ($('#scrubTipSkel')) $('#scrubTipSkel').hidden = false;
  if ($('#scrubTipText')) { $('#scrubTipText').hidden = true; $('#scrubTipText').textContent = ''; }
  if (restore && orig) {
    $('#footTitle').textContent = orig.title;
    $('#footPage').textContent = orig.page;
    if ($('#footSep')) $('#footSep').hidden = !!orig.sepHidden;
    $('#footPct').textContent = orig.pct;
    Mo.bar($('#progLine i'), orig.val / 10);
    $('#scrubber').value = orig.val;
  }
}
$('#scrubber').oninput = e => {
  if (!cur) return;
  const tip = $('#scrubTip');
  if (!scrubbing) {
    scrubbing = true;
    document.body.classList.add('scrubbing');
    syncReaderChrome();
    scrubOrig = {
      title: $('#footTitle').textContent,
      page: $('#footPage').textContent,
      sepHidden: $('#footSep') ? $('#footSep').hidden : true,
      pct: $('#footPct').textContent,
      val: Math.round(viewPct() * 1000),
    };
    if (tip) tip.style.setProperty('--scrub-font', fontStack(P()));
  }
  const rawPct = (+e.target.value / 1000);
  const snap = VarakScrub.snapToBookmark(rawPct, scrubBookmarks);
  const pct = snap.pct;
  scrubTarget = snap.bookmark ? { pct, cfi: snap.bookmark.cfi || '' } : { pct, cfi: '' };
  const pctStr = '%' + Math.round(pct * 100);
  const secs = fv ? fv.sections : [];
  const fracs = fv && fv.sectionFractions ? fv.sectionFractions() : [];
  const loc = VarakScrub.locateAtFraction(pct, fracs, secs.length);
  const ch = loc.index >= 0 ? VarakScrub.chapterLabelAtIndex(loc.index, secs, tocFlat) : (cur.title || '');
  const est = VarakScrub.estimatePage(pct, cur.pages || 0);
  Mo.bar($('#progLine i'), pct * 100);
  $('#footTitle').textContent = ch || cur.title || '';
  const pageStr = est ? `${est.page} / ${est.total}` : '';
  $('#footPage').textContent = pageStr;
  if ($('#footSep')) $('#footSep').hidden = !pageStr;
  $('#footPct').textContent = pctStr;
  if (tip) {
    const showEta = P().showEta !== false;
    const sMin = (showEta && window.Pace && Pace.remainingMinAtFraction) ? Pace.remainingMinAtFraction(cur, pct) : null;
    const sEta = sMin != null && sMin > 0
      ? (sMin < 1 ? '<1 dk' : '~' + VarakPace.fmtMinutes(sMin))
      : (showEta && sMin === 0 ? 'Kitap bitti' : '');
    if ($('#scrubTipTitle')) $('#scrubTipTitle').textContent = ch || cur.title || '';
    if ($('#scrubTipMark')) $('#scrubTipMark').hidden = !snap.bookmark;
    if ($('#scrubTipMeta')) $('#scrubTipMeta').textContent = [est ? `Sayfa ${est.page} / ${est.total}` : '', pctStr, sEta].filter(Boolean).join(' · ');
    if ($('#scrubTipSkel')) $('#scrubTipSkel').hidden = false;
    if ($('#scrubTipText')) { $('#scrubTipText').hidden = true; $('#scrubTipText').textContent = ''; }
    tip.hidden = false;
  }
  const seq = ++scrubSeq;
  clearTimeout(scrubPreviewT);
  if (fv && fv.sectionPreview && loc.index >= 0) {
    scrubPreviewT = setTimeout(async () => {
      const snippet = await fv.sectionPreview(loc.index, loc.fracInSec, 340);
      if (seq !== scrubSeq || !scrubbing || !cur || !fv) return;
      const txtEl = $('#scrubTipText');
      const skelEl = $('#scrubTipSkel');
      if (txtEl && snippet) {
        txtEl.textContent = snippet;
        txtEl.hidden = false;
        if (skelEl) skelEl.hidden = true;
      }
    }, SCRUB_PREVIEW_MS);
  }
};
$('#scrubber').onchange = e => {
  const target = scrubTarget;
  hideScrubTip(false);
  if (!fv) return;
  pushJumpBack();
  if (target && target.cfi && target.cfi.startsWith('epubcfi(')) {
    fv.goTo(target.cfi);
  } else {
    fv.goToFraction(target ? target.pct : (+e.target.value / 1000));
  }
};
$('#scrubber').addEventListener('pointercancel', () => { if (scrubbing) hideScrubTip(true); });
$('#scrubber').addEventListener('touchcancel', () => { if (scrubbing) hideScrubTip(true); });
$('#scrubber').addEventListener('blur', () => { if (scrubbing) hideScrubTip(true); });

/* Sayfa çevirme + dokunma (foliate-js) */
let lastTapFrac = 0.8;
const isBookDone = b => !!(b && (b.done === true || (b.done !== false && (b.pct || 0) >= (gp.donePct || 97) / 100)));
async function setBookDone(b, done) {
  if (!b) return;
  const bookId = b.id;
  const snap = window.VarakConfirmUndo ? window.VarakConfirmUndo.snapshotBookShelf(b) : null;
  b.done = !!done;
  b.finishedAt = done ? (b.finishedAt || Date.now()) : null;
  if (done) { VarakSync.stampPosition(b, { pct: 1 }, Date.now()); b.pct = 1; }
  await DB.put('books', b);
  if (cur && cur.id === bookId) { Object.assign(cur, { done: b.done, finishedAt: b.finishedAt, pct: b.pct, posAt: b.posAt }); paintFootStat(); }
  renderBooks();
  renderHome();
  if (snap) {
    pendingDel.add('book:shelf:' + bookId, {
      label: done ? 'Bitirildi olarak işaretlendi' : 'Okunuyor rafına alındı',
      undoLabel: done ? 'Bitirildi işaretini geri al' : 'Raf değişikliğini geri al',
      hideKey: false,
      commit: () => {},
      undo: async () => {
        if (cur && cur.id === bookId) clearTimeout(syncT);
        const fresh = await DB.get('books', bookId);
        if (!fresh) return;
        window.VarakConfirmUndo.restoreBookShelf(fresh, snap);
        await DB.put('books', fresh);
        if (cur && cur.id === bookId) {
          window.VarakConfirmUndo.restoreBookShelf(cur, snap);
          paintFootStat();
          if (Mo.isOpen($('#mMore'))) openMoreMenu();
        }
        if (Mo.isOpen($('#mBookAct')) && bookActTarget && bookActTarget.id === bookId) openBookAct(fresh);
        await refreshBooks();
        toast('Önceki raf durumu geri yüklendi');
      },
    });
  } else {
    toast(done ? 'Kitap bitirildi olarak işaretlendi ✓' : 'Okunuyor durumuna alındı');
  }
}
function openFinishModal(b) {
  if (!b || !$('#mFinish')) return;
  const covUrl = coverCache.get(b.id) || (b.cover ? (() => { const u = URL.createObjectURL(b.cover); coverCache.set(b.id, u); return u; })() : '');
  $('#finCov').style.backgroundImage = covUrl ? `url(${covUrl})` : '';
  $('#finCov').style.backgroundColor = covUrl ? '' : (b.spineColor || 'var(--line)');
  $('#finTitle').textContent = b.title || '';
  $('#finAuthor').textContent = b.author || '';
  $('#finStat').textContent = [b.pages ? `${b.pages} sayfa` : '', b.readSec ? `${fmtDur(b.readSec)} okundu` : ''].filter(Boolean).join(' · ') || 'Son sayfaya ulaştın';
  $('#finDone').textContent = isBookDone(b) ? 'Bitirildi ✓ · Kitaplığa dön' : 'Bitirildi olarak işaretle ✓';
  $('#finDone').onclick = async () => {
    closeModals();
    await setBookDone(b, true);
    if (cur && cur.id === b.id) { closeBook(); localStorage.removeItem('varak.last'); }
  };
  openModal('#mFinish');
}
// ---- Kitap kıvrımı (deneysel, yalnız Android) ----
// Sayfanın görüntüsü native PixelCopy ile alınır, curl.js canvas'ta büker. Foliate'e dokunulmaz:
// sayfa değişimi her zamanki next/prev/goTo ile canvas'ın altında olur.
const b3 = { img: null, key: '', seq: 0, pend: {}, active: false, cv: null, drag: null, dirty: 0, stats: '' };
function b3FrameLeft() {
  try {
    const d = fv.getLoadedDocs().map(x => x.doc || x).find(x => x.defaultView && x.defaultView.frameElement);
    return d ? Math.round(d.defaultView.frameElement.getBoundingClientRect().left) : null;
  } catch { return null; }
}
// 'book' = silindir kıvrımı, 'book2' = Play Kitaplar gibi kayan sayfa (2D canvas), 'book3' = WebGL 3B kıvrım (curl-gl.js)
const isBookFx = fx => fx === 'book' || fx === 'book2' || fx === 'book3';
function book3dSupported() { try { return !!(window.VarakNative && window.VarakNative.canCapture && window.VarakNative.canCapture()); } catch { return false; } }
function book3dOn() {
  const p = P();
  return isBookFx(p.fx) && p.view === 'paged' && book3dSupported() && fv && cur;
}
window.__varakBlockFoliateTouch = () => book3dOn();
function book3dKey() {
  const l = fv && fv.currentLocation();
  return (l && l.start && l.start.cfi || '') + '|' + b3.dirty;
}
// Menü, seçim ya da modal açıkken alınan görüntü sayfayla karışır; o zaman yakalama.
// Üst/alt çubuklar (z 20) canvas'ın (z 15) üstünde durduğu için görüntüdeki kopyalarını örter.
function book3dCanCapture() {
  return !b3.active && document.body.classList.contains('chromeOff')
    && !$$('.modal').some(m => !m.hidden) && !$('#drawer').classList.contains('on') && $('#selBar').hidden;
}
window.varakCaptured = (id, url, ms) => { const f = b3.pend[id]; delete b3.pend[id]; if (f) f(url, ms); };
function book3dCapture() {
  if (!book3dOn() || !book3dCanCapture()) return Promise.resolve(null);
  const session = readerSession.current, key = book3dKey();
  if (!session) return Promise.resolve(null);
  return new Promise(res => {
    const id = ++b3.seq, t0 = performance.now();
    const r = book3dRect(), d = window.devicePixelRatio || 1;
    const masks = [];
    const jc = $('#jumpCard');
    if (jc && !jc.hidden) masks.push([jc.offsetLeft, jc.offsetTop, jc.offsetWidth, jc.offsetHeight].map(v => v * d));
    const ft = $('#foot');
    if (ft && !document.body.classList.contains('noBot') && !document.body.classList.contains('focus')) {
      const fr = ft.getBoundingClientRect();
      if (fr.height > 0) masks.push([0, Math.max(0, fr.top - 4) * d, window.innerWidth * d, (window.innerHeight - Math.max(0, fr.top - 4)) * d]);
    }
    let image;
    const release = session.own(() => {
      clearTimeout(to);
      delete b3.pend[id];
      if (image) { image.onload = image.onerror = null; image.removeAttribute('src'); }
      res(null);
    });
    const to = setTimeout(release, 900);
    b3.pend[id] = (url, ms) => {
      clearTimeout(to);
      if (!url) { b3.stats = 'yakalama başarısız'; release(); return; }
      const i = image = new Image();
      i.onload = async () => {
        try { await i.decode(); } catch {} // ilk çizimde çözme beklemesi olmasın
        if (!session.active) return;
        let shot = i;
        if (masks.length) { // kart ve kalıcı alt bilgi şeridi kâğıt rengiyle kapatılır
          shot = document.createElement('canvas');
          shot.width = i.width; shot.height = i.height;
          const g = shot.getContext('2d');
          g.drawImage(i, 0, 0);
          g.fillStyle = getComputedStyle(document.body).backgroundColor || '#fff';
          for (const m of masks) g.fillRect(...m);
        }
        // yakalama sürerken sayfa değiştiyse görüntü eskidir
        if (book3dKey() === key) { b3.img = shot; b3.key = key; }
        b3.stats = `yakalama ${ms} ms, toplam ${Math.round(performance.now() - t0)} ms, ${i.width}×${i.height}`;
        image = null; // çizimde kullanılan görüntüyü koru
        i.onload = i.onerror = null;
        res(book3dKey() === key ? shot : null);
        release();
      };
      i.onerror = release;
      i.src = url;
    };
    try { window.VarakNative.capturePage(id, r.left * d, r.top * d, r.width * d, r.height * d); }
    catch { release(); }
  });
}
async function book3dImage() {
  if (b3.img && b3.key === book3dKey()) return b3.img;
  return book3dCapture();
}
let b3IdleT = 0;
function book3dIdleCapture() {
  clearTimeout(b3IdleT);
  if (!book3dOn()) return;
  b3IdleT = setTimeout(() => { if (!(b3.img && b3.key === book3dKey())) book3dCapture(); }, 160);
}
// Play Kitaplar gibi tüm ekran çevrilir: kenar boşlukları ve sayfa altı/üstü dahil, kesik kalmaz.
function book3dRect() { return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }; }
function book3dCanvas() {
  if (!b3.cv) {
    b3.cv = document.createElement('canvas');
    b3.cv.id = 'book3d';
    b3.cv.setAttribute('aria-hidden', 'true');
    // #reader'daki perspective, fixed konumu #reader'a göre yapar (kayma); bu yüzden body'ye eklenir
    document.body.append(b3.cv);
  }
  const r = book3dRect(), d = window.devicePixelRatio || 1;
  Object.assign(b3.cv.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  // boyut değişmedikçe yeniden ayırma: yeni tampon ilk karede boş görünebiliyor
  const cw = Math.round(r.width * d), ch = Math.round(r.height * d);
  if (b3.cv.width !== cw || b3.cv.height !== ch) { b3.cv.width = cw; b3.cv.height = ch; }
  const ctx = b3.cv.getContext('2d');
  ctx.setTransform(d, 0, 0, d, 0, 0);
  const bg = getComputedStyle(document.body).backgroundColor || '#fff';
  const lum = (bg.match(/\d+/g) || [255, 255, 255]).slice(0, 3).reduce((a, v) => a + +v, 0) / 765;
  return { ctx, W: r.width, H: r.height, paper: bg, shade: lum < 0.35 ? 1.6 : 1 };
}
// Kitap 3D için ayrı canvas: bir canvas'ta 2D ve WebGL bağlamı birlikte olamaz.
function book3dGlCanvas(W, H) {
  if (!b3.gcv) {
    b3.gcv = document.createElement('canvas');
    b3.gcv.id = 'book3dgl';
    b3.gcv.setAttribute('aria-hidden', 'true');
    b3.gcv.hidden = true;
    document.body.append(b3.gcv);
  }
  const d = window.devicePixelRatio || 1, cw = Math.round(W * d), ch = Math.round(H * d);
  Object.assign(b3.gcv.style, { left: '0px', top: '0px', width: W + 'px', height: H + 'px' });
  if (b3.gcv.width !== cw || b3.gcv.height !== ch) { b3.gcv.width = cw; b3.gcv.height = ch; }
  return b3.gcv;
}
function book3dStart(dir, img, p0y) {
  const c = book3dCanvas();
  const fx = P().fx;
  const style = fx === 'book2' ? 'flip' : fx === 'book3' ? 'gl' : 'cylinder';
  const s = { ...c, dir, img, ready: false, f: dir === 'n' ? c.W : -c.W, startKey: book3dKey(), style, p0y: p0y == null ? c.H * 0.62 : p0y, dy: 0 };
  b3.active = true; turning = true;
  document.body.classList.add('chromeOff');
  syncReaderChrome();
  if (s.style === 'gl') {
    s.cv = book3dGlCanvas(c.W, c.H);
    if (window.VarakCurlGL && window.VarakCurlGL.draw(s)) { s.cv.hidden = false; return s; }
    s.style = 'flip'; // WebGL yoksa Kitap 2 ile çevir
  }
  b3.cv.hidden = false;
  window.VarakCurl.draw(s.ctx, s);
  s.session = readerSession.current;
  return s;
}
function book3dDraw(s) {
  if (s.style === 'gl') {
    if (window.VarakCurlGL.draw(s)) return;
    // WebGL çevirme ortasında koptu (bağlam kaybı vb.): aynı durumdan Kitap 2 ile devam
    s.cv.hidden = true; s.style = 'flip'; b3.cv.hidden = false;
  }
  window.VarakCurl.draw(s.ctx, s);
  if (s.style === 'flip' && s.dir === 'p') book3dWarpLive(s);
}
// Kitap 2, önceki sayfaya dönüş: önceki sayfa canlı görünümdür (pikseli yok); CSS 3B dönüşümle sola yaslanıp büyütülür,
// kenarı parmağı izler. Altta yakalanan sayfa (canvas) durur.
function book3dWarpLive(s) {
  const v = $('#viewer'); if (!v) return;
  if (!s.ready) { v.style.transform = ''; return; }
  const { m } = window.VarakCurl.flipMatrix(s.f, s.W, v.clientHeight || s.H);
  v.style.transformOrigin = '0 0';
  v.style.transform = 'matrix3d(' + m.join(',') + ')';
}
function book3dEnd() {
  if (b3.cv) b3.cv.hidden = true;
  if (b3.gcv) { b3.gcv.hidden = true; window.VarakCurlGL.release(); }
  const lv = $('#viewer'); if (lv) { lv.style.transform = ''; lv.style.transformOrigin = ''; }
  b3.active = false; turning = false; b3.drag = null; b3.lastDragEnd = Date.now();
  b3.img = null;
  book3dIdleCapture();
}
const readerFrame = session => session.wait(fn => requestAnimationFrame(fn), id => cancelAnimationFrame(id));
const readerDelay = (session, ms) => session.wait(fn => setTimeout(fn, ms), clearTimeout);
async function book3dAnim(s, to, ms, ease) {
  const from = s.f, t0 = performance.now();
  while (s.session.active) {
    const now = await readerFrame(s.session);
    if (!s.session.active) return;
    const k = Math.min(1, (now - t0) / ms), e = ease ? ease(k) : 1 - Math.pow(1 - k, 3);
    s.f = from + (to - from) * e;
    book3dDraw(s);
    if (k >= 1) return;
  }
}
// Kitap 2 (Play Kitaplar): süre ve eğriler videodan ölçüldü. Dokunma ~0,4 sn, yavaş başlayıp hızlanır; vazgeçince sayfa
// ~0,58 sayfa/sn ile geri kapanır (mesafeye göre ~0,3-0,6 sn); bırakınca çevirme parmağın hızıyla başlar.
// Eski 'Kitap' sabit süre ve yavaşlayan eğriyle çalışmaya devam eder.
function book3dRun(s, to, kind, ms, vx) {
  if (s.style === 'cylinder') return book3dAnim(s, to, ms); // Kitap 2 ve Kitap 3D Play'den ölçülen süreleri kullanır
  const d = Math.abs(to - s.f) / 2 / s.W; // kenarın gideceği mesafe (ekran genişliği)
  if (kind === 'tap') return book3dAnim(s, to, 400, k => Math.pow(k, 1.8));
  if (kind === 'cancel') return book3dAnim(s, to, Math.max(250, Math.min(700, d / 0.58 * 1000)), k => k); // iki kayıtta ≈0,55-0,63 sayfa/sn, doğrusal
  const v0 = Math.abs(vx || 0) * 1000 / s.W; // parmağın hızı (ekran/sn)
  const vAvg = Math.max(v0 * 1.1, 1.5);
  const a = Math.max(0.2, Math.min(1, v0 / vAvg));
  return book3dAnim(s, to, Math.max(130, Math.min(450, d / vAvg * 1000)), k => a * k + (1 - a) * k * k);
}
const raf2 = async session => { await readerFrame(session); await readerFrame(session); };
// Canvas sayfayı örterken asıl sayfa değişimi; yeni sayfa çizilince "ready" olur ve boşluktan görünür.
// Bölüm değişince Foliate yeni sayfayı birkaç kez yeniden konumlar (relocate art arda gelir; bitişten
// sonra ek relocate ve kayma olabilir). Sayfa 160 ms boyunca kıpırdamayana dek alttaki
// sayfa gösterilmez; yoksa sayfa gözün önünde zıplar (göz kırpma).
let b3RelocN = 0;
async function book3dSettle(session, quietMs = 160, maxMs = 1200) {
  const t0 = performance.now();
  let last = '', since = t0;
  while (performance.now() - t0 < maxMs) {
    await readerFrame(session);
    if (!session.active) return;
    const now = performance.now(), sig = b3RelocN + '|' + b3FrameLeft() + '|' + book3dKey();
    if (sig !== last) { last = sig; since = now; }
    else if (now - since >= quietMs) return;
  }
}
async function book3dNavigate(s, step) {
  // Canvas ekrana gerçekten çıkmadan sayfa değişirse yeni sayfa bir kare görünür (göz kırpma)
  const { session } = s;
  await raf2(session);
  if (!session.active) return false;
  const spine = k => k.slice(0, k.indexOf('!'));
  const sp0 = spine(book3dKey());
  // Bölüm içinde sonraki sayfa zaten dizilmiş durur, Foliate yalnızca kaydırır. Kaydırma bir karede
  // olur ama next() ardından 100 ms daha bekler; o beklemeyi değil, sayfanın kaydığı ilk kareyi esas al.
  const left0 = b3FrameLeft();
  let done = false;
  const pr = Promise.resolve().then(session.guard(step)).catch(() => {}).then(() => { done = true; });
  while (!done) {
    await readerFrame(session);
    if (!session.active) return false;
    if (spine(book3dKey()) !== sp0) break; // bölüm değişiyor: aşağıda tam bekle
    if (b3FrameLeft() !== left0) {
      await readerFrame(session); // kaydırılmış sayfa ekrana çizilsin
      if (!session.active) return false;
      s.ready = true; book3dDraw(s);
      break;
    }
  }
  await pr;
  if (!session.active) return false;
  if (spine(book3dKey()) !== sp0) await book3dSettle(session); else if (!s.ready) await raf2(session);
  if (!session.active) return false;
  const moved = book3dKey() !== s.startKey;
  s.ready = moved;
  if (s.ready) book3dDraw(s);
  return moved;
}
async function book3dRevert(s) {
  // Vazgeçildi: canvas eski sayfayı tam gösterirken geri dön. Gezinme yalnız bölüm içindeyken
  // sürükleme sırasında yapıldığından ters adım aynı sayfaya döner (goTo(cfi) bir önceki sayfaya düşebiliyor).
  try { await (s.dir === 'n' ? s.session.view.prev() : s.session.view.next()); } catch {}
  await raf2(s.session);
}
const B3_DUR = 420;
async function book3dTurn(dir, step, checkEnd) {
  if (!book3dOn() || b3.active) return false;
  const session = readerSession.current;
  const img = await book3dImage();
  if (!session.active) return true;
  if (!img) return false;
  const s = book3dStart(dir, img);
  const moved = await book3dNavigate(s, step);
  if (!session.active) return true;
  if (!moved) { book3dEnd(); checkEnd(); return true; }
  await book3dRun(s, dir === 'n' ? -s.W * 1.05 : s.W, 'tap', B3_DUR);
  if (!session.active) return true;
  book3dEnd();
  checkEnd();
  return true;
}
// Bölüm değişirse Foliate iframe'i yeniler ve parmağın kalan dokunma olayları kaybolur;
// o durumda sayfa değişimi parmak kalkınca yapılır (sürüklerken altta kâğıt görünür).
function book3dSameSection(dir) {
  const r = fv && fv.view && fv.view.renderer;
  if (!r || typeof r.page !== 'number' || typeof r.pages !== 'number') return false;
  return dir === 'n' ? r.page < r.pages - 2 : r.page > 1;
}
// Parmakla sürükleme. Yatay hareket kesinleşince Foliate'in kendi kaydırması durdurulur.
// Sürüklerken tek çizim döngüsü. Yeni sayfa hazır olmadan kıvrım kalkmaz: altta hiçbir an boş kâğıt
// görünmez (telefonda görülen "önce siyah, sonra yazılar" buydu). Hazır olunca parmağa yumuşakça yetişir.
async function book3dFollow(g) {
  const s = g.s;
  while (s.session.active && !g.done) {
    await readerFrame(s.session);
    if (!s.session.active || g.done) return;
    const tdy = g.targetDy || 0;
    const df = Math.abs(g.target - s.f);
    const ddy = Math.abs(tdy - s.dy);
    if (s.ready && (df > 0.3 || ddy > 0.3)) {
      s.f += (g.target - s.f) * 0.5;
      s.dy += (tdy - s.dy) * 0.35;
      book3dDraw(s);
    }
  }
}
// iframe sayfayla birlikte kayar; clientX'e iframe'in ekrandaki konumu eklenince sabit dış koordinat elde edilir.
function book3dHookDoc(doc, signal, isOuter = false) {
  const ox = () => { if (isOuter) return 0; try { const fe = doc.defaultView.frameElement; return fe ? fe.getBoundingClientRect().left : 0; } catch { return 0; } };
  const oy = () => { if (isOuter) return 0; try { const fe = doc.defaultView.frameElement; return fe ? fe.getBoundingClientRect().top : 0; } catch { return 0; } };
  // Parmağın ekrandaki x'i. Kitap 2 geri çevirmede canlı sayfa CSS ile eğilip kaydığından iframe'in kendi koordinatları
  // (clientX + iframe konumu) bozulur; screenX dönüşümden etkilenmez. Başlangıç x'ine screenX farkı eklenir.
  const px = (t, g) => (g && g.sx0 != null && Number.isFinite(t.screenX) ? g.sx + (t.screenX - g.sx0) : t.clientX + ox());
  doc.addEventListener('touchstart', e => {
    if (!book3dOn() || b3.active || e.touches.length > 1) { b3.drag = null; return; }
    if (isOuter && e.target && e.target.closest && e.target.closest('#bar,#foot,#readerDock,.modal,#drawer,#selBar,button,input,a')) return;
    const t = e.changedTouches[0];
    b3.drag = { sx: (t.clientX + ox()), sx0: t.screenX, sy: (t.clientY + oy()), dir: null, s: null, hist: [[(t.clientX + ox()), e.timeStamp]], nav: null };
    if (!(b3.img && b3.key === book3dKey())) book3dCapture();
  }, { signal, capture: true, passive: true });
  doc.addEventListener('touchmove', e => {
    const g = b3.drag;
    if (!g) return;
    const t = e.changedTouches[0], dx = px(t, g) - g.sx, dy = (t.clientY + oy()) - g.sy;
    if (!g.dir) {
      if (g.vLock) return; // kesin dikey hareket (parlaklık vb.)
      if (g.fallback) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      const dist = Math.hypot(dx, dy);
      if (dist >= 12 && Math.abs(dy) > Math.abs(dx) * 1.35) { g.vLock = true; return; }
      e.preventDefault(); e.stopImmediatePropagation();
      if (Math.abs(dx) < 12) return;
      const img = b3.img && b3.key === book3dKey() ? b3.img : null;
      if (!img) { g.fallback = dx < 0 ? 'n' : 'p'; return; } // görüntü yok: bırakınca çevir, Foliate kaydırmasını tut
      g.dir = dx < 0 ? 'n' : 'p';
      g.s = book3dStart(g.dir, img, g.sy);
      g.target = g.s.f;
      g.step = () => g.dir === 'n' ? g.s.session.view.next() : g.s.session.view.prev();
      const same = book3dSameSection(g.dir); // gezinmeden önce bakılmalı
      g.nav = book3dNavigate(g.s, g.step);
      if (!same) {
        // Bölüm sonu: yeni bölüm iframe'i parmağın kalan olaylarını kaybettirir; sayfa hazır olunca kendiliğinden çevrilir.
        b3.drag = null; e.preventDefault(); e.stopImmediatePropagation();
        (async () => {
          const moved = await g.nav;
          if (!g.s.session.active) return;
          if (moved) await book3dRun(g.s, g.dir === 'n' ? -g.s.W * 1.05 : g.s.W, 'tap', 380);
          if (!g.s.session.active) return;
          book3dEnd();
          if (!moved && g.dir === 'n' && viewPct() >= 0.9) openFinishModal(cur);
        })();
        return;
      }
      book3dFollow(g);
    }
    e.preventDefault(); e.stopImmediatePropagation();
    clearTimeout(g.wd); g.wd = setTimeout(() => { if (b3.drag === g) finish({ type: 'watchdog', stopImmediatePropagation() {} }); }, 6000);
    const s = g.s;
    g.targetDy = Math.max(-s.H * 0.32, Math.min(s.H * 0.32, dy)); // Kitap 3D / Yaprak 3D: parmak yukarı/aşağı giderse kıvrım yumuşakça eğilir
    if (g.dir === 'p' && s.style === 'play3d') {
      g.target = Math.max(-s.W * 0.65, Math.min(s.W, -s.W * 0.62 + 1.85 * dx));
    } else {
      g.target = Math.max(-s.W * 1.05, Math.min(s.W, (g.dir === 'n' ? s.W : -s.W) + 2 * dx));
    }
    g.hist.push([px(t, g), e.timeStamp]); if (g.hist.length > 6) g.hist.shift();
  }, { signal, capture: true, passive: false });
  const finish = async e => {
    const g = b3.drag;
    if (!g || !g.s) { b3.drag = null; if (g && g.fallback) { e.stopImmediatePropagation(); b3.lastDragEnd = Date.now(); turn(g.fallback); } return; }
    e.stopImmediatePropagation();
    clearTimeout(g.wd);
    b3.drag = null; g.done = true; b3.lastDragEnd = Date.now();
    if (e.type !== 'touchend') g.cancel = true;
    const s = g.s, last = g.hist[g.hist.length - 1], first = g.hist[0];
    const vx = (last[0] - first[0]) / Math.max(1, last[1] - first[1]); // px/ms
    const dx = last[0] - g.sx;
    const th = s.style === 'flip' ? 0.4 : 0.2; // Kitap 2: Play gibi, sayfa yarıdan azı sürüklenip bırakılınca kapanır
    const go = !g.cancel && (g.dir === 'n' ? (vx < -0.25 || (dx < -s.W * th && vx <= 0.1)) : (vx > 0.25 || (dx > s.W * th && vx >= -0.1)));
    const moved = await g.nav;
    if (!s.session.active) return;
    const cancelTo = g.dir === 'n' ? s.W : (s.style === 'play3d' ? -s.W * 0.95 : -s.W);
    if (!moved) {
      await book3dAnim(s, cancelTo, 160);
      if (!s.session.active) return;
      book3dEnd();
      if (g.dir === 'n' && viewPct() >= 0.9) openFinishModal(cur);
      return;
    }
    if (go) {
      await book3dRun(s, g.dir === 'n' ? -s.W * 1.05 : s.W, 'go', 300, vx);
      if (s.session.active) book3dEnd();
    } else {
      await book3dRun(s, cancelTo, 'cancel', 240);
      if (!s.session.active) return;
      s.ready = false; book3dDraw(s); // eski sayfa tam kaplasın
      await book3dRevert(s);
      if (s.session.active) book3dEnd();
    }
  };
  doc.addEventListener('touchend', finish, { signal, capture: true });
  doc.addEventListener('touchcancel', finish, { signal, capture: true });
}
if ($('#reader')) book3dHookDoc($('#reader'), undefined, true);
async function turn(dir) {
  if (!fv || turning) return;
  const session = readerSession.current, reader = fv;
  document.body.classList.add('chromeOff');
  syncReaderChrome();
  const p = P(), v = $('#viewer');
  const beforeLoc = dir === 'n' ? fv.currentLocation() : null;
  const beforeCfi = beforeLoc && beforeLoc.start ? (beforeLoc.start.cfi || '') : '';
  const step = async () => { if (dir === 'n') await reader.next(); else await reader.prev(); };
  const checkEnd = () => {
    if (!session.active) return;
    if (dir !== 'n' || !cur || !fv || !beforeCfi) return;
    const afterLoc = fv.currentLocation();
    const afterCfi = afterLoc && afterLoc.start ? (afterLoc.start.cfi || '') : '';
    if (afterCfi === beforeCfi && viewPct() >= 0.9) openFinishModal(cur);
  };
  if (p.view === 'scroll' || p.fx === 'none' || p.fx === 'slide') {
    turning = true;
    try { await step(); } catch {}
    if (!session.active) return;
    turning = false;
    checkEnd();
    return;
  }
  if (isBookFx(p.fx) && await book3dTurn(dir, step, checkEnd)) return;
  if (!session.active) return;
  const fx = isBookFx(p.fx) ? 'curl' : (p.fx || 'fade');
  turning = true;
  if (fx === 'fade') {
    v.className = 'fx-fade-out';
    if (!await readerDelay(session, 110)) return;
    try { await step(); } catch {}
    if (!session.active) return;
    v.className = ''; void v.offsetWidth;
    v.className = 'fx-fade-in';
    if (await readerDelay(session, 200)) { v.className = ''; turning = false; checkEnd(); }
    return;
  }
  const ov = $('#pageTurnFx');
  const dur = fx === 'curl' ? Math.max(180, Math.min(800, p.curlDurationMs || 300)) : fx === 'flip' ? 280 : 280;
  if (ov) {
    ov.style.setProperty('--pt-dur', dur + 'ms');
    ov.className = ''; void ov.offsetWidth;
    ov.className = `run ${fx}-${dir}`;
  }
  if (!await readerDelay(session, Math.round(dur * 0.44))) return;
  try { await step(); } catch {}
  if (!await readerDelay(session, Math.round(dur * 0.58))) return;
  if (ov) ov.className = '';
  turning = false;
  checkEnd();
}
function hookFoliateDoc(doc, index, session) {
  if (!doc || doc.__varakHooked) return;
  doc.__varakHooked = true;
  const { signal } = session;
  const listen = (event, fn, opts) => doc.addEventListener(event, fn, { ...opts, signal });
  book3dHookDoc(doc, signal);
  applyLegibility(doc);
  applyPaperInkDoc(doc);
  const win = doc.defaultView;
  if (P().lang !== 'book') try { doc.documentElement.setAttribute('lang', P().lang); } catch {}
  ['touchstart', 'mousedown', 'keyup', 'scroll'].forEach(ev => listen(ev, touch, { passive: true }));
  listen('scroll', dismissSelection, { capture: true, passive: true });
  let sx = 0, sy = 0, lastTouchX = -1, lastTouchY = -1, swiped = false, edgeG = false, tStart = 0, brDrag = false, brStart = 0;
  listen('touchstart', e => {
    const t = e.changedTouches[0];
    const gx = t.screenX - (window.screenX || 0);
    const gy = t.screenY - (window.screenY || 0);
    sx = t.screenX; sy = t.screenY; lastTouchX = gx; lastTouchY = gy;
    swiped = false; tStart = Date.now();
    brDrag = false;
    brStart = (window.VarakNative && window.VarakNative.setBrightness && gx < window.innerWidth * 0.16 && gy > 56 && gy < window.innerHeight - 64) ? (curBright ?? 0.6) : -1;
    lastTapFrac = gy / Math.max(1, window.innerHeight);
    edgeG = gy > window.innerHeight - 52 || gy < 28;
  }, { passive: true });
  listen('touchmove', e => {
    if (brStart < 0 || !e.changedTouches.length) return;
    const t = e.changedTouches[0], dx = t.screenX - sx, dy = t.screenY - sy;
    if (!brDrag && Math.abs(dy) > 18 && Math.abs(dy) > Math.abs(dx) * 1.6) brDrag = true;
    if (brDrag) {
      swiped = true;
      const v = Math.max(0.04, Math.min(1, brStart - dy / Math.max(220, window.innerHeight * 0.45)));
      setAppBrightness(v);
    }
  }, { passive: true });
  listen('touchcancel', () => { swiped = true; edgeG = true; brDrag = false; }, { passive: true });
  listen('touchend', e => {
    if (brDrag) { brDrag = false; swiped = true; return; }
    const dx = e.changedTouches[0].screenX - sx, dy = e.changedTouches[0].screenY - sy;
    if (Math.abs(dx) > 12 || Math.abs(dy) > 12) swiped = true;
  }, { passive: true });
  listen('click', e => {
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a && e.target && e.target.tagName === 'IMG' && $('#mImg')) {
      const src = e.target.currentSrc || e.target.src;
      if (src) { e.preventDefault(); e.stopPropagation(); $('#imgLightEl').src = src; Mo.show($('#mImg')); return; }
    }
    if (a) { // kitap içi bağlantılar openLink'te (foliate 'link' olayı)
      const href = a.getAttribute('href') || '';
      if (/^https?:/i.test(href)) {
        e.preventDefault();
        if (window.VarakNative && window.VarakNative.openUrl) window.VarakNative.openUrl(href);
        else window.open(href, '_blank', 'noopener');
      }
      return;
    }
    const vr = $('#viewer').getBoundingClientRect();
    const gx = lastTouchX >= 0 ? lastTouchX : (e.screenX - (window.screenX || 0));
    const gy = lastTouchY >= 0 ? lastTouchY : (e.screenY - (window.screenY || 0));
    lastTouchX = -1; lastTouchY = -1;
    if (swiped || edgeG || b3.active || turning || Date.now() - (b3.lastDragEnd || 0) < 450 || Date.now() - lastResizeAt < 600 || gy > window.innerHeight - 52) return;
    if (dismissSelection()) return;
    if (String(win && win.getSelection()).length) return;
    const r = Math.max(0, Math.min(1, (gx - vr.left) / Math.max(1, vr.width)));
    const zn = (P().zone || 28) / 100;
    if (P().edgeTap && r < zn) turn('p');
    else if (P().edgeTap && r > 1 - zn) turn('n');
    else if (document.body.classList.contains('focus')) setFocus(false);
    else {
      const hidden = document.body.classList.toggle('chromeOff');
      syncReaderChrome();
      if (hidden) { b3.dirty++; b3.img = null; book3dIdleCapture(); }
    }
  });
  let selT = null;
  session.own(() => clearTimeout(selT));
  const checkSel = () => {
    if (!P().textSel || !win || !fv) return;
    const sel = win.getSelection();
    const txt = sel ? sel.toString().trim() : '';
    if (!txt || !sel.rangeCount) { pendingSel = null; $('#selBar').hidden = true; return; }
    const range = sel.getRangeAt(0);
    const cfiRange = fv.getCFI(index, range);
    if (cfiRange) {
      pendingSel = { cfiRange, text: txt, win, range: range.cloneRange() };
      const color = P().hlColor;
      $$('#selBar .hlDot').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.c === color)));
      $('#selBar').hidden = false;
    }
  };
  listen('selectionchange', () => { clearTimeout(selT); selT = setTimeout(checkSel, 160); });
  listen('keyup', e => {
    if (e.key === 'Escape') { closeUiOnEsc(); return; }
    if (!P().keyNav) return;
    const rtl = P().pageDir === 'rtl';
    if (e.key === 'ArrowRight') turn(rtl ? 'p' : 'n');
    if (e.key === 'ArrowLeft') turn(rtl ? 'n' : 'p');
  });
}
// Kitap içi bağlantı. href bölüme göre çözülmüş tam yoldur ("OEBPS/Text/notlar.xhtml#n1").
async function openLink(a, href) {
  if (!fv) return;
  const session = readerSession.current, reader = fv;
  const note = /noteref/i.test((a.getAttribute('epub:type') || '') + ' ' + (a.getAttribute('role') || '')) || !!(a.closest('sup') || a.querySelector('sup'));
  const go = session.guard(isNote => { pushJumpBack(); noteNav = isNote; reader.goTo(href); });
  const hashIdx = href.indexOf('#');
  if (P().footnotePopup && hashIdx >= 0) {
    let targetEl = null;
    try {
      const path = href.slice(0, hashIdx);
      const sec = fv.sections.find(s => s.id === path);
      if (sec && sec.createDocument) {
        const xdoc = await sec.createDocument();
        if (xdoc && xdoc.getElementById) targetEl = xdoc.getElementById(href.slice(hashIdx + 1));
      }
    } catch {}
    if (!session.active) return;
    const fnText = targetEl ? (targetEl.closest('aside,li,p,div') || targetEl).textContent.trim().replace(/\s+/g, ' ') : '';
    if (fnText && fnText.length <= 1600) {
      $('#fnBody').textContent = fnText;
      $('#fnGo').onclick = () => { closeModals(); go(true); };
      openModal('#fnPop');
      return;
    }
  }
  go(note);
}
function closeUiOnEsc() {
  if (isConfirmOpen()) { settleConfirm(false); return true; }
  if ($('#updBanner') && Mo.isOpen($('#updBanner'))) { dismissUpdateSheet(); return true; }
  if (askStepBack()) return true;
  if (listenStepBack()) return true;
  if (anyModalOpen()) { closeModals(); return true; }
  if ($('#drawer').classList.contains('on')) { closeDrawer(); return true; }
  if (dismissSelection()) return true;
  if (document.body.classList.contains('focus')) { setFocus(false); return true; }
  return false;
}
window.addEventListener('keyup', e => {
  if (e.key === 'Escape') { closeUiOnEsc(); return; }
  if (!P().keyNav) return;
  const tag = e.target && e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
  if (!cur || anyModalOpen() || $('#drawer').classList.contains('on')) return;
  const rtl = P().pageDir === 'rtl';
  if (e.key === 'ArrowRight') turn(rtl ? 'p' : 'n');
  if (e.key === 'ArrowLeft') turn(rtl ? 'n' : 'p');
  if (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) turn('n');
  if (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) turn('p');
});
$('#navPrev').onclick = () => turn('p');
$('#navNext').onclick = () => turn('n');

/* ---------- İçe aktarma & Sürükle-bırak ---------- */
function extractOpfExtras(xml) {
  const out = {};
  if (!xml) return out;
  try {
    const txt = tag => { const el = xml.getElementsByTagNameNS('*', tag)[0]; return el ? (el.textContent || '').trim() : ''; };
    const pub = txt('publisher'), dt = txt('date'), desc = txt('description');
    if (pub) out.publisher = pub;
    const ym = dt.match(/\b(19\d{2}|20[0-2]\d)\b/);
    if (ym) out.year = ym[1];
    if (desc) out.description = desc.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1500);
    const subs = [...xml.getElementsByTagNameNS('*', 'subject')].map(e => (e.textContent || '').trim()).filter(Boolean);
    if (subs.length) out.genres = subs.slice(0, 6);
    for (const idEl of [...xml.getElementsByTagNameNS('*', 'identifier')]) {
      const v = (idEl.textContent || '').replace(/[^0-9Xx]/g, '');
      if (v.length === 13 || v.length === 10) { out.isbn = v.toUpperCase(); break; }
    }
    for (const m of [...xml.getElementsByTagName('meta')]) {
      const nm = (m.getAttribute('name') || '').toLowerCase(), ct = (m.getAttribute('content') || '').trim();
      const prop = (m.getAttribute('property') || '').toLowerCase(), tv = (m.textContent || '').trim();
      if (nm === 'varak:isbn' && ct && !out.isbn) out.isbn = ct;
      if (nm === 'calibre:series' && ct) out.series = ct;
      if (nm === 'calibre:series_index' && ct) out.seriesIndex = ct;
      if (prop === 'belongs-to-collection' && tv && !out.series) out.series = tv;
      if (prop === 'group-position' && tv && !out.seriesIndex) out.seriesIndex = tv;
      if (nm === 'varak:series-books' && ct) { try { out.seriesBooks = JSON.parse(ct); } catch {} }
      if (nm === 'varak:translated' && ct) out.translated = ct;
      if (nm === 'varak:origin-title' && ct) out.originTitle = ct;
      if (nm === 'varak:origin-lang' && ct) out.originLang = ct;
      if (nm === 'varak:sample' && ct === '1') out.isSample = true;
    }
  } catch {}
  return out;
}
function isBookTranslated(b) {
  if (!b) return false;
  if (b.translated) return true;
  if (Array.isArray(b.genres) && b.genres.some(g => String(g).trim().toLocaleLowerCase('tr') === 'çeviri')) return true;
  if (/\(TR\)\s*$/i.test((b.title || '').trim())) return true;
  return false;
}
async function importBlob(blob, filename, opts = {}) {
  const VF = await waitForFoliate();
  const md = await Promise.race([
    VF.readBookInfo(blob, filename),
    new Promise((_, rej) => setTimeout(() => rej(new Error('EPUB zaman aşımı')), 15000)),
  ]);
  const cover = md.cover;
  const hash = await koreaderHash(blob);
  const known = await DB.get('books', hash);
  const markSample = Boolean(opts && opts.isSample);
  // Yedekten kurulan kaydın dosyası yoktur: aynı EPUB gelince kayda bağlanır
  if (known && !known.noFile && await DB.get('files', hash)) {
    if (markSample && !isSampleBook(known)) {
      await DB.put('books', window.VarakSampleBook ? window.VarakSampleBook.markSampleRecord(known) : { ...known, isSample: true });
    }
    return { dup: true, id: hash };
  }
  const extras = extractOpfExtras(md.opf);
  const coverPalette = cover ? await extractCoverPalette(cover) : [];
  const spineColor = coverPalette[0] || '';
  const name = filename || (md.title + '.epub');
  await DB.put('files', { id: hash, blob });
  try {
    const baseRecord = {
      id: hash, hashContent: hash, hashName: md5(name), filename: name,
      title: md.title || name.replace(/\.epub$/i, ''), author: md.creator || '',
      cover, spineColor, coverPalette, ...extras, cfi: '', pct: 0, locs: '', added: Date.now(), last: 0,
    };
    const record = (markSample || isSampleBook(extras))
      ? (window.VarakSampleBook ? window.VarakSampleBook.markSampleRecord(baseRecord) : { ...baseRecord, isSample: true })
      : baseRecord;
    await DB.put('books', known ? VarakBackup.attachFile(known, record) : record);
  } catch (err) {
    await DB.del('files', hash).catch(() => {});
    throw err;
  }
  return { id: hash };
}
let sampleImporting = false;
async function openSampleBook(triggerBtn) {
  if (sampleImporting || !window.VarakSampleBook) return;
  sampleImporting = true;
  const origLabel = triggerBtn ? triggerBtn.textContent : '';
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = 'Örnek kitap açılıyor…';
  }
  try {
    const resp = await fetch(window.VarakSampleBook.ASSET_PATH);
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const rawBlob = await resp.blob();
    const epubBlob = rawBlob.type === 'application/epub+zip'
      ? rawBlob
      : new Blob([await rawBlob.arrayBuffer()], { type: 'application/epub+zip' });
    const r = await importBlob(epubBlob, window.VarakSampleBook.FILENAME, { isSample: true });
    await renderBooks();
    await renderHome();
    await openBook(r.id);
  } catch {
    toast('Örnek kitap yüklenemedi', 3500);
  } finally {
    sampleImporting = false;
    if (triggerBtn && triggerBtn.isConnected) {
      triggerBtn.disabled = false;
      triggerBtn.textContent = origLabel || 'Örnek kitapla dene';
    }
  }
}
async function importFiles(files) {
  await pendingDel.flush(); // aynı kitap yeniden eklenirse bekleyen silme yenisini götürmesin
  if (!files || !files.length) return;
  const { pdfs, epubs, unsupported } = FileImport.classify(files);
  toast('Kitap yükleniyor…', 15000);
  let n = 0, last = null;
  const epubResults = [];
  for (const f of epubs) {
    try {
      const r = await importBlob(f, f.name);
      if (r.dup) epubResults.push(`${f.name}: zaten kitaplıkta`);
      else { n++; last = r.id; epubResults.push(`${f.name}: eklendi`); }
    } catch (e) { epubResults.push(`${f.name}: ${e && e.name === 'ZipLimitError' ? e.message : 'okunamadı'}`); }
  }
  if (epubs.length) { await renderBooks(); if (!cur) await renderHome(); }
  if (n === 1 && !cur && last && gp.autoOpenImport) openBook(last);
  let pdfResults = { results: [], remaining: [], stopped: '' };
  if (pdfs.length) {
    pdfResults = await FileImport.runSequential(pdfs, async file => {
      if (pdfPolling) return { status: 'busy', reason: 'başka PDF işi sürüyor' };
      openModal('#mPdf');
      return convertPdf(file);
    });
  }
  const messages = [];
  messages.push(...epubResults);
  if (pdfs.length) {
    const statusOf = result => typeof result === 'string' ? result : result && result.status;
    const labels = { done: 'dönüştürüldü', skipped: 'zaten Türkçe, atlandı', failed: 'başarısız', cancelled: 'iptal edildi', 'needs-action': 'karar gerekiyor', busy: 'PDF işi sürüyor' };
    pdfResults.results.forEach((result, i) => {
      const status = statusOf(result), reason = result && typeof result === 'object' && result.reason;
      messages.push(`${pdfs[i].name}: ${labels[status] || 'işlenemedi'}${reason ? ` (${reason})` : ''}`);
    });
    if (pdfResults.remaining.length) messages.push(`sırada bekleyen: ${pdfResults.remaining.map(f => f.name).join(', ')}`);
  }
  if (unsupported.length) messages.push(`desteklenmeyen: ${unsupported.map(f => f.name || 'adsız dosya').join(', ')}`);
  if (messages.length) toast(messages.join(' · '), 6500);
}
let dragC = 0;
window.addEventListener('dragenter', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { dragC++; $('#dropZone').hidden = false; } });
window.addEventListener('dragleave', () => { if (--dragC <= 0) { dragC = 0; $('#dropZone').hidden = true; } });
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => {
  e.preventDefault(); dragC = 0; $('#dropZone').hidden = true;
  const fs = [...(e.dataTransfer && e.dataTransfer.files || [])];
  if (!fs.length) return;
  importFiles(fs);
});

/* ---------- Çekmece ---------- */
const SPINE_PALETTE = [
  ['#7c2e28', '#f5e9dc'],
  ['#1e354d', '#e6edf5'],
  ['#274636', '#e4efe8'],
  ['#8a5a2b', '#fdf4e7'],
  ['#462c4d', '#efe8f5'],
  ['#224a54', '#e3f0f4'],
  ['#8c422c', '#f7ebe2'],
  ['#343d48', '#e6eaef'],
];
function coverEl(m, mini) {
  const cv = document.createElement('div'); cv.className = 'cv';
  if (m.cover) {
    let url = coverCache.get(m.id);
    if (!url) { url = URL.createObjectURL(m.cover); coverCache.set(m.id, url); }
    cv.style.backgroundImage = `url(${url})`;
    return cv;
  }
  const idx = Math.abs(Math.round(hue(m.title || ''))) % SPINE_PALETTE.length;
  const [bg, fg] = SPINE_PALETTE[idx];
  cv.className = 'cv gen' + (mini ? ' mini' : '');
  cv.style.setProperty('--cov-bg', m.spineColor || bg);
  cv.style.setProperty('--cov-fg', fg);
  cv.style.background = `linear-gradient(155deg, color-mix(in srgb, ${m.spineColor || bg} 88%, #fff 12%), color-mix(in srgb, ${m.spineColor || bg} 72%, #000 28%))`;
  cv.style.color = fg;
  if (mini) cv.textContent = (m.title[0] || '?').toLocaleUpperCase('tr');
  else {
    const t = document.createElement('div'); t.className = 'gt'; t.textContent = m.title;
    const a = document.createElement('div'); a.className = 'ga'; a.textContent = m.author || '';
    cv.append(t, a);
  }
  return cv;
}
async function renderBooks() {
  const libLoad = $('#libLoad'), libErr = $('#libErr');
  if (libLoad) libLoad.hidden = false;
  if (libErr) libErr.hidden = true;
  let raw;
  try { raw = await allBooks(); }
  catch {
    if (libLoad) libLoad.hidden = true;
    if (libErr) libErr.hidden = false;
    return;
  }
  if (libLoad) libLoad.hidden = true;
  const list = raw.sort((a, b) => (b.last || b.added) - (a.last || a.added));
  $('#bookCount').textContent = String(list.length).padStart(2, '0');
  const box = $('#bookList');
  const specs = list.map(m => {
    const isCur = !!(cur && cur.id === m.id);
    const sample = isSampleBook(m);
    const sub = [isBookDone(m) ? 'Bitti ✓' : (m.pct ? '%' + Math.round(m.pct * 100) : ''), m.readSec ? fmtDur(m.readSec) : ''].filter(Boolean).join(' · ');
    return { key: 'l:' + m.id, sig: JSON.stringify([m.title, m.author, sub, isCur, sample, m.spineColor, m.cover ? m.cover.size : 0]), make: () => {
      const el = document.createElement('div'); el.className = 'book' + (isCur ? ' cur' : '');
      el.dataset.fk = m.id;
      const cv = coverEl(m, true);
      const meta = document.createElement('div'); meta.className = 'meta';
      meta.innerHTML = '<div class="t"></div><div class="a"></div><div class="p"></div>';
      meta.children[0].textContent = m.title; meta.children[1].textContent = m.author;
      meta.children[2].textContent = sub;
      if (sample) {
        const tag = document.createElement('span'); tag.className = 'sampleTag'; tag.textContent = 'Örnek';
        meta.append(tag);
      }
      const orb = document.createElement('button'); orb.className = 'x'; orb.setAttribute('aria-label', "BookOrbit'e gönder"); orb.title = "BookOrbit'e gönder"; orb.innerHTML = ic('upload');
      orb.onclick = e => { e.stopPropagation(); sendBookToOrbit(m.id); };
      orb.hidden = sample;
      const del = document.createElement('button'); del.className = 'x'; del.setAttribute('aria-label', 'Sil'); del.innerHTML = ic('trash');
      del.onclick = e => { e.stopPropagation(); removeBook(m.id); };
      const go = document.createElement('span'); go.className = 'go'; go.innerHTML = ic('chev');
      el.append(cv, meta, orb, del, go);
      el.onclick = () => { closeDrawer(); openBook(m.id); };
      return el;
    } };
  });
  if (!specs.length) specs.push(noteSpec('empty', 'note', 'Henüz kitap yok.'));
  const ids = list.map(m => m.id).sort().join();
  const changed = box._ids !== undefined && box._ids !== ids;
  box._ids = ids;
  if (changed) Mo.flip(box, () => Mo.patch(box, specs));
  else Mo.patch(box, specs);
}

/* ---------- Okuma istatistikleri ---------- */
let stat = null, statDirty = false, lastAct = Date.now(), prevPage = null, loadTodayP = null;
const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const touch = () => { lastAct = Date.now(); };
async function loadToday() {
  const k = dayKey(new Date());
  if (stat && stat.day === k) return;
  if (loadTodayP) { await loadTodayP; if (stat && stat.day === k) return; }
  loadTodayP = (async () => {
    await flushStats();
    const rec = (await DB.get('stats', k)) || { day: k, sec: 0, pages: 0, books: {}, bookPages: {}, bookSpans: {} };
    if (!rec.books) rec.books = {};
    if (!rec.bookPages) rec.bookPages = {};
    if (!rec.bookSpans) rec.bookSpans = {};
    stat = rec;
  })();
  try { await loadTodayP; } finally { loadTodayP = null; }
}
let statsRows = null; // istatistik deposu önbelleği; bugünün kaydı `stat` ile üstüne yazılır
async function flushStats() { if (stat && statDirty) { statDirty = false; if (statsRows) statsRows[stat.day] = stat; await DB.put('stats', stat).catch(() => {}); } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') statsRows = null; });
async function countPage(pi) {
  if (!pi || !cur) return;
  const book = cur, bid = cur.id;
  if (prevPage != null) {
    const d = pi.x - prevPage;
    if (d > 0 && d <= 3) {
      await loadToday();
      if (!stat || cur !== book) return;
      stat.pages += d;
      if (cur && cur.id === bid) {
        stat.bookPages[bid] = (stat.bookPages[bid] || 0) + d;
        cur.readPages = (cur.readPages || 0) + d;
      }
      statDirty = true;
    }
  }
  prevPage = pi.x;
}
setInterval(async () => {
  const idleMs = (P().idleTimeoutSec || 90) * 1000;
  if (!cur || document.visibilityState !== 'visible' || Date.now() - lastAct > idleMs) return;
  const myCur = cur;
  await loadToday();
  if (!stat || cur !== myCur) return;
  stat.sec += 5;
  stat.books[myCur.id] = (stat.books[myCur.id] || 0) + 5;
  const nowD = new Date();
  const hhmm = `${String(nowD.getHours()).padStart(2, '0')}:${String(nowD.getMinutes()).padStart(2, '0')}`;
  const sp = stat.bookSpans[myCur.id];
  stat.bookSpans[myCur.id] = sp ? [sp[0], hhmm] : [hhmm, hhmm];
  myCur.readSec = (myCur.readSec || 0) + 5;
  statDirty = true;
  const readSess = readerSession.current?.reading;
  if (readSess && readSess.bookId === myCur.id) {
    readSess.sec += 5;
    readSess.toPct = viewPct();
    if (readSess.sec % 60 === 0) {
      saveLocalSession(readSess);
      syncSessionPush();
    }
  }
}, 5000);
(function statsFlushLoop() { setTimeout(() => { flushStats(); statsFlushLoop(); }, gp.statsFlushSec * 1000); })();
['touchstart', 'mousedown', 'keyup'].forEach(ev => document.addEventListener(ev, touch, { passive: true }));

const fmtDur = sec => { if (!sec) return '0 dk'; if (sec < 60) return '<1 dk'; const m = Math.round(sec / 60); return m < 60 ? m + ' dk' : Math.floor(m / 60) + ' sa' + (m % 60 ? ' ' + (m % 60) + ' dk' : ''); };
async function statSummary() {
  if (!statsRows) statsRows = Object.fromEntries((await DB.all('stats')).map(d => [d.day, d]));
  const map = { ...statsRows };
  if (stat) map[stat.day] = stat;
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i); const k = dayKey(d);
    days.push({ k, wd: d.toLocaleDateString('tr-TR', { weekday: 'short' }), sec: (map[k] || {}).sec || 0, pages: (map[k] || {}).pages || 0, today: i === 0 });
  }
  const d = new Date();
  let streak = 0;
  const minStreak = P().streakMinSec || 60;
  const streakDate = new Date(d);
  if (!((map[dayKey(streakDate)] || {}).sec >= minStreak)) streakDate.setDate(streakDate.getDate() - 1);
  while (((map[dayKey(streakDate)] || {}).sec || 0) >= minStreak) { streak++; streakDate.setDate(streakDate.getDate() - 1); }
  const goalStreak = window.VarakPace && typeof VarakPace.readingStreak === 'function'
    ? VarakPace.readingStreak(map, d, getDailyGoalMin())
    : streak;
  const total = Object.values(map).reduce((a, x) => a + (x.sec || 0), 0), pages = Object.values(map).reduce((a, x) => a + (x.pages || 0), 0);
  const weekPages = days.reduce((a, x) => a + x.pages, 0);
  return { map, days, today: days[6].sec, todayPages: days[6].pages, week: days.reduce((a, x) => a + x.sec, 0), weekPages, streak, goalStreak, total, pages };
}
const getDailyGoalMin = () => gp.dailyGoalMin;
const setDailyGoalMin = m => { gp.dailyGoalMin = Math.max(5, Math.min(240, m)); try { localStorage.setItem('varak.prefs', JSON.stringify(gp)); } catch {} };
const streakLabel = n => (Number.isFinite(n) && n > 0) ? `Seri: ${n} gün` : 'Bugün başlayın';
function paintStreakElements(n) {
  const txt = streakLabel(n);
  for (const sel of ['#homeStreak', '#statsStreak']) {
    const el = $(sel);
    if (el) { el.textContent = txt; el.hidden = false; }
  }
}
let calViewY = null, calViewM = null, calSelDay = null;
function buildStatsCalendar(S, books, goalMin) {
  const now = new Date(), todayKey = dayKey(now);
  if (calViewY == null || calViewM == null) { calViewY = now.getFullYear(); calViewM = now.getMonth(); }
  if (!calSelDay) calSelDay = todayKey;
  const bookMap = Object.fromEntries(books.map(b => [b.id, b]));
  const goalSec = Math.max(300, goalMin * 60);
  const fmtS = sec => {
    const s = Math.max(0, Math.round(sec || 0));
    if (!s) return '0 dk';
    if (s < 60) return '<1 dk';
    const m = Math.round(s / 60);
    if (m < 60) return m + ' dk';
    const h = Math.floor(m / 60), r = m % 60;
    return r ? `${h}s ${r}d` : `${h} sa`;
  };

  const wrap = document.createElement('div');
  wrap.className = 'calWrap';
  wrap.id = 'statsCal';

  const renderCal = () => {
    wrap.innerHTML = '';
    const card = document.createElement('div');
    card.className = 'calCard';

    const first = new Date(calViewY, calViewM, 1);
    const daysInMonth = new Date(calViewY, calViewM + 1, 0).getDate();
    const firstDow = (first.getDay() + 6) % 7; // Pzt=0..Paz=6
    const mTitle = first.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
    const titleCap = mTitle.charAt(0).toLocaleUpperCase('tr') + mTitle.slice(1);
    const isCurMonth = calViewY === now.getFullYear() && calViewM === now.getMonth();

    const head = document.createElement('div');
    head.className = 'calHead';
    head.innerHTML = `<div><div class="calEyebrow">Okuma Takvimi</div><div class="calMonth"></div></div><div class="calNav"><button type="button" class="calBtn" data-dir="-1" aria-label="Önceki ay">‹</button><button type="button" class="calBtn" data-dir="1" aria-label="Sonraki ay"${isCurMonth ? ' disabled' : ''}>›</button></div>`;
    head.querySelector('.calMonth').textContent = titleCap;
    head.querySelectorAll('.calBtn').forEach(btn => {
      btn.onclick = () => {
        const dir = parseInt(btn.dataset.dir, 10);
        const nd = new Date(calViewY, calViewM + dir, 1);
        if (nd > new Date(now.getFullYear(), now.getMonth(), 1)) return;
        calViewY = nd.getFullYear(); calViewM = nd.getMonth();
        const prefix = `${calViewY}-${String(calViewM + 1).padStart(2, '0')}-`;
        const monthKeys = Object.keys(S.map).filter(k => k.startsWith(prefix) && ((S.map[k].sec || 0) > 0 || (S.map[k].pages || 0) > 0)).sort();
        calSelDay = (calViewY === now.getFullYear() && calViewM === now.getMonth()) ? todayKey : (monthKeys[monthKeys.length - 1] || `${prefix}01`);
        renderCal();
      };
    });
    card.append(head);

    const dow = document.createElement('div');
    dow.className = 'calDow';
    dow.innerHTML = '<span>Pzt</span><span>Sal</span><span>Çar</span><span>Per</span><span>Cum</span><span>Cmt</span><span>Paz</span>';
    card.append(dow);

    const grid = document.createElement('div');
    grid.className = 'calGrid';
    for (let i = 0; i < firstDow; i++) grid.append(document.createElement('div'));

    let mSec = 0, mPages = 0, mDays = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const k = `${calViewY}-${String(calViewM + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const rec = S.map[k];
      const sec = (rec && rec.sec) || 0, pgs = (rec && rec.pages) || 0;
      if (sec > 0 || pgs > 0) { mSec += sec; mPages += pgs; mDays++; }
      const lv = sec <= 0 && pgs <= 0 ? 0 : sec >= goalSec ? 3 : sec >= goalSec * 0.45 ? 2 : 1;
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'calDay' + (k === calSelDay ? ' sel' : '') + (k === todayKey ? ' today' : '');
      cell.dataset.lv = String(lv);
      cell.setAttribute('aria-pressed', String(k === calSelDay));
      if (k === todayKey) cell.setAttribute('aria-current', 'date');
      cell.textContent = String(d);
      cell.onclick = () => { calSelDay = k; renderCal(); };
      grid.append(cell);
    }
    card.append(grid);

    const sum = document.createElement('div');
    sum.className = 'calSum';
    sum.innerHTML = `<span>Bu ay: <b>${fmtS(mSec)}</b>${mPages ? ` · <b>${nf(mPages)} sayfa</b>` : ''}</span><span class="calSumDays">${mDays} gün</span>`;
    card.append(sum);
    wrap.append(card);

    // Seçili gün kitap bazlı detay kartı
    const det = document.createElement('div');
    det.className = 'calDetail';
    const selDate = new Date(calSelDay + 'T12:00:00');
    const selLabel = selDate.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'short' });
    const rec = S.map[calSelDay];
    const hasRec = rec && ((rec.sec || 0) > 0 || (rec.pages || 0) > 0);
    const dHead = document.createElement('div');
    dHead.className = 'calDetHead';
    dHead.innerHTML = `<b></b><span></span>`;
    dHead.children[0].textContent = selLabel;
    dHead.children[1].textContent = hasRec
      ? [rec.sec ? fmtS(rec.sec) : '', rec.pages ? `${nf(rec.pages)} syf` : ''].filter(Boolean).join(' · ')
      : 'Okuma kaydı yok';
    det.append(dHead);

    if (!hasRec) {
      const emp = document.createElement('div');
      emp.className = 'calDetEmpty';
      emp.textContent = 'İşaretli bir güne dokunarak o gün hangi kitapları ne kadar okuduğunu görebilirsin.';
      det.append(emp);
    } else {
      const ids = [...new Set([...Object.keys(rec.books || {}), ...Object.keys(rec.bookPages || {})])];
      const rows = ids
        .map(id => ({ id, sec: (rec.books && rec.books[id]) || 0, pages: (rec.bookPages && rec.bookPages[id]) || 0, span: rec.bookSpans && rec.bookSpans[id] }))
        .filter(x => x.sec > 0 || x.pages > 0)
        .sort((a, b) => b.sec - a.sec || b.pages - a.pages);
      if (!rows.length) {
        const emp = document.createElement('div');
        emp.className = 'calDetEmpty';
        emp.textContent = 'Bu gün için kitap bazlı detay kaydedilmemiş.';
        det.append(emp);
      } else {
        for (const r of rows) {
          const bk = bookMap[r.id];
          const rowEl = document.createElement('div');
          rowEl.className = 'calBookRow' + (bk ? ' click' : '');
          const col = (bk && bk.spineColor) || 'var(--accent)';
          const spanTxt = r.span ? (r.span[0] === r.span[1] ? r.span[0] : `${r.span[0]} – ${r.span[1]}`) : '';
          rowEl.innerHTML = `<div class="calBookL"><i class="calBookBar"></i><div class="calBookMeta"><b></b>${spanTxt ? '<small></small>' : ''}</div></div><div class="calBookR"><b></b>${r.pages ? '<small></small>' : ''}</div>`;
          rowEl.querySelector('.calBookBar').style.background = col;
          rowEl.querySelector('.calBookMeta b').textContent = (bk && bk.title) || 'Silinmiş kitap';
          if (spanTxt) rowEl.querySelector('.calBookMeta small').textContent = spanTxt;
          rowEl.querySelector('.calBookR b').textContent = r.sec ? fmtS(r.sec) : `${nf(r.pages)} syf`;
          if (r.pages) rowEl.querySelector('.calBookR small').textContent = r.sec ? `${nf(r.pages)} sayfa` : '';
          if (bk) rowEl.onclick = () => openBookAct(bk);
          det.append(rowEl);
        }
      }
    }
    wrap.append(det);
  };

  renderCal();
  return wrap;
}
let statsTab = 'sum';
let tlBookFilter = '';
function buildStatsTimeline(S, books, emptyGuide) {
  const TL = window.VarakTimeline;
  const wrap = document.createElement('div');
  wrap.className = 'tlWrap';
  wrap.id = 'statsTl';
  if (!TL) {
    wrap.innerHTML = '<div class="calDetEmpty">Zaman çizelgesi yüklenemedi.</div>';
    return wrap;
  }

  const bookById = new Map(books.map(b => [String(b.id), b]));
  let localSess = [];
  let remoteSess = tlRemoteCache ? tlRemoteCache.items : [];
  let statusTxt = syncOn() && !tlRemoteCache ? 'Sunucu oturumları alınıyor…' : '';
  let alive = true;

  const currentLocalWithActive = () => {
    const arr = [...localSess];
    const readSess = readerSession.current?.reading;
    if (readSess && readSess.sec >= 5) {
      const idx = arr.findIndex(x => x.id === readSess.id);
      const live = {
        id: readSess.id,
        bookId: readSess.bookId,
        doc: readSess.doc || '',
        title: readSess.title || '',
        start: readSess.startedAt,
        secs: readSess.sec,
        tz: readSess.tz,
        from: readSess.fromPct || 0,
        to: cur && readSess.bookId === cur.id ? viewPct() : (readSess.toPct || 0),
      };
      if (idx >= 0) arr[idx] = live; else arr.push(live);
    }
    return arr;
  };

  const render = () => {
    if (!alive) return;
    wrap.innerHTML = '';
    const merged = TL.mergeSessions(currentLocalWithActive(), remoteSess, books);
    const tlBooks = TL.listBooks(merged);

    // Seçili kitap listede yoksa (henüz oturumu olmayan yerel kitap) ekle
    const selBookObj = tlBookFilter.startsWith('id:') ? bookById.get(tlBookFilter.slice(3)) : null;
    if (selBookObj && !tlBooks.some(x => x.bookKey === tlBookFilter)) {
      tlBooks.unshift({ bookKey: tlBookFilter, bookId: selBookObj.id, title: selBookObj.title, secs: selBookObj.readSec || 0, last: selBookObj.last || 0 });
    }
    // Filtre geçersizleştiyse tüm kitaplara dön
    if (tlBookFilter && !tlBooks.some(x => x.bookKey === tlBookFilter)) tlBookFilter = '';

    // Kitap seçici
    const topBar = document.createElement('div');
    topBar.className = 'tlTopBar';
    const sel = document.createElement('select');
    sel.className = 'tlBookSel';
    sel.setAttribute('aria-label', 'Kitap seç');
    const optAll = document.createElement('option');
    optAll.value = '';
    optAll.textContent = 'Tüm kitaplar';
    sel.append(optAll);
    for (const tb of tlBooks) {
      const o = document.createElement('option');
      o.value = tb.bookKey;
      o.textContent = tb.title;
      if (tb.bookKey === tlBookFilter) o.selected = true;
      sel.append(o);
    }
    sel.onchange = () => { tlBookFilter = sel.value; render(); };
    topBar.append(sel);
    wrap.append(topBar);

    if (statusTxt) {
      const st = document.createElement('div');
      st.className = 'tlStatus';
      st.textContent = statusTxt;
      wrap.append(st);
    }

    const now = new Date();
    const tl = TL.buildTimeline(merged, { bookKey: tlBookFilter || null, now });

    // Tek kitap özet kartı: toplam süre, kalan süre, bitiş tarihi, küçük grafik
    if (tlBookFilter) {
      const bk = selBookObj || (tlBooks.find(x => x.bookKey === tlBookFilter)?.bookId ? bookById.get(String(tlBooks.find(x => x.bookKey === tlBookFilter).bookId)) : null);
      const bookSessions = merged.filter(s => s.bookKey === tlBookFilter);
      const totalSec = Math.max((bk && bk.readSec) || 0, tl.totalSecs);
      let remTxt = '—', endTxt = '—', badgeTxt = '';
      if (bk) {
        const done = isBookDone(bk);
        badgeTxt = done ? 'Bitti ✓' : `%${Math.round((bk.pct || 0) * 100)}`;
        if (done) {
          remTxt = 'Tamamlandı';
          endTxt = bk.finishedAt ? new Date(bk.finishedAt).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' }) : 'Bitti ✓';
        } else if (window.Pace && window.VarakPace) {
          const e = Pace.bookEta(bk, S.map, now);
          if (e) {
            remTxt = VarakPace.fmtMinutes(e.minutes);
            endTxt = e.date ? VarakPace.fmtDate(e.date, now) : '—';
          } else {
            const remPages = bk.pages ? Math.max(0, Math.round(bk.pages * (1 - (bk.pct || 0)))) : 0;
            if (remPages > 0) {
              const estMin = Math.max(1, Math.round(remPages * 0.7));
              remTxt = VarakPace.fmtMinutes(estMin);
              const daily = VarakPace.avgDailyMin(S.map, now) || (gp.dailyGoalMin || 0);
              if (daily >= 5) {
                const days = Math.max(1, Math.ceil(estMin / daily));
                endTxt = VarakPace.fmtDate(new Date(now.getTime() + days * 86400000), now);
              }
            }
          }
        }
      }
      const sumCard = document.createElement('div');
      sumCard.className = 'tlSumCard';
      const titleTxt = (bk && bk.title) || (tlBooks.find(x => x.bookKey === tlBookFilter)?.title) || 'Kitap';
      sumCard.innerHTML = `
        <div class="tlSumHead"><b></b><span></span></div>
        <div class="tlSumGrid">
          <div><small>Toplam süre</small><b></b></div>
          <div><small>Kalan süre</small><b></b></div>
          <div><small>Bitiş tarihi</small><b></b></div>
        </div>
        <div class="tlMiniChart" aria-hidden="true"></div>`;
      sumCard.querySelector('.tlSumHead b').textContent = titleTxt;
      sumCard.querySelector('.tlSumHead span').textContent = badgeTxt;
      const gbs = sumCard.querySelectorAll('.tlSumGrid b');
      gbs[0].textContent = fmtDur(totalSec);
      gbs[1].textContent = remTxt;
      gbs[2].textContent = endTxt;

      const bars = TL.bookDailyChart(bookSessions, now, 14);
      const maxBar = Math.max(60, ...bars.map(x => x.sec));
      const chEl = sumCard.querySelector('.tlMiniChart');
      for (const bar of bars) {
        const col = document.createElement('div');
        col.className = 'tlMiniCol' + (bar.sec > 0 ? ' has' : '') + (bar.today ? ' today' : '');
        const i = document.createElement('i');
        i.style.height = bar.sec > 0 ? Math.max(10, Math.round((bar.sec / maxBar) * 100)) + '%' : '3px';
        col.append(i);
        chEl.append(col);
      }
      wrap.append(sumCard);
    }

    if (emptyGuide && wrap.isConnected) emptyGuide.hidden = !!(tl.days.length || tlBookFilter);
    if (!tl.days.length) {
      if (emptyGuide && !tlBookFilter) return;
      const emp = document.createElement('div');
      emp.className = 'calDetEmpty';
      emp.textContent = tlBookFilter
        ? 'Bu kitap için henüz oturum kaydı yok.'
        : 'Henüz oturum kaydı yok. Okumaya başladıkça zaman çizelgen burada oluşur.';
      wrap.append(emp);
      return;
    }

    const showBookName = !tlBookFilter;
    for (const day of tl.days) {
      if (day.estimatedOnly) {
        const est = document.createElement('div');
        est.className = 'tlEstRow';
        est.innerHTML = '<b></b>' + (showBookName && day.bookTitles.length ? '<small></small>' : '');
        est.querySelector('b').textContent = day.estimatedLine;
        if (showBookName && day.bookTitles.length) {
          est.querySelector('small').textContent = day.bookTitles.join(', ');
        }
        wrap.append(est);
      } else {
        const dayEl = document.createElement('div');
        dayEl.className = 'tlDay';
        const dh = document.createElement('div');
        dh.className = 'tlDayHead';
        dh.innerHTML = '<b></b><span></span>';
        dh.children[0].textContent = day.label;
        dh.children[1].textContent = day.totalLabel;
        dayEl.append(dh);

        const listEl = document.createElement('div');
        listEl.className = 'tlDayList';
        for (const it of day.items) {
          if (it.type === 'gap') {
            const g = document.createElement('div');
            g.className = 'tlGap';
            g.textContent = it.label;
            listEl.append(g);
          } else if (it.type === 'peeks') {
            const pk = document.createElement('div');
            pk.className = 'tlPeek';
            pk.innerHTML = '<span></span><span></span>';
            pk.children[0].textContent = `${it.count} göz atma` + (showBookName && it.bookTitles.length === 1 ? ` · ${it.bookTitles[0]}` : '');
            pk.children[1].textContent = TL.fmtDur(it.secs);
            listEl.append(pk);
          } else {
            const bk = it.bookId ? bookById.get(String(it.bookId)) : null;
            const card = document.createElement('div');
            card.className = 'tlItem' + (showBookName && bk ? ' click' : '');
            if (it.color) card.style.setProperty('--tl-dot', it.color);
            const top = document.createElement('div');
            top.className = 'tlItemTop';
            const tm = document.createElement('span');
            tm.className = 'tlTime';
            tm.textContent = it.timeText ? (it.endTimeText && it.endTimeText !== it.timeText ? `${it.timeText} – ${it.endTimeText}` : it.timeText) : '';
            const du = document.createElement('span');
            du.className = 'tlDur';
            du.textContent = TL.fmtDur(it.secs);
            top.append(tm, du);
            card.append(top);

            if (showBookName) {
              const bt = document.createElement('div');
              bt.className = 'tlBook';
              bt.textContent = it.title;
              card.append(bt);
            }

            if (it.pctText || (it.milestones && it.milestones.length)) {
              const mr = document.createElement('div');
              mr.className = 'tlMetaRow';
              if (it.pctText) {
                const pe = document.createElement('span');
                pe.className = 'tlPct';
                pe.textContent = it.pctText;
                mr.append(pe);
              }
              for (const ms of (it.milestones || [])) {
                const chip = document.createElement('span');
                chip.className = 'tlMs' + (ms.code === 100 ? ' done' : '');
                chip.textContent = ms.label;
                mr.append(chip);
              }
              card.append(mr);
            }

            if (showBookName && bk) card.onclick = () => openBookAct(bk);
            listEl.append(card);
          }
        }
        dayEl.append(listEl);
        wrap.append(dayEl);
      }

      if (day.gapAfter) {
        const dg = document.createElement('div');
        dg.className = 'tlDayGap';
        dg.textContent = day.gapAfter.label;
        wrap.append(dg);
      }
    }
  };

  DB.all('sessions').then(rows => {
    localSess = Array.isArray(rows) ? rows : [];
    render();
    if (syncOn()) {
      fetchRemoteSessions().then(res => {
        if (!wrap.isConnected) { alive = false; return; }
        remoteSess = res.items || [];
        statusTxt = res.offline ? 'Çevrimdışı · yalnız yerel oturumlar' : '';
        render();
      });
    }
  }).catch(() => render());

  return wrap;
}
function buildStatsChart(days) {
  const max = Math.max(60, ...days.map(day => day.sec));
  const chart = document.createElement('div');
  chart.className = 'chart';
  for (const day of days) {
    const col = document.createElement('div');
    col.className = 'col' + (day.today ? ' today' : '');
    col.innerHTML = '<div class="barT"><div class="bar"></div><span class="val"></span></div><span></span>';
    const pct = Math.max(3, day.sec / max * 100);
    const val = col.querySelector('.val');
    val.textContent = day.sec ? (day.sec < 60 ? '<1' : Math.round(day.sec / 60)) : '';
    val.style.bottom = `calc(${pct}% + 4px)`;
    Mo.bar(col.querySelector('.bar'), pct, 'day:' + day.k, 'Y');
    col.children[1].textContent = day.wd;
    chart.append(col);
  }
  return chart;
}

async function showStats(targetBox) {
  const isEl = targetBox instanceof Element;
  const S = await statSummary(), books = (await allBooks()).sort((a, b) => (b.readSec || 0) - (a.readSec || 0));
  const box = isEl ? targetBox : $('#statsBody'); box.innerHTML = '';
  const statsEmptyGuide = isEl ? $('#statsEmptyGuide') : null;
  const timeEmptyGuide = isEl ? $('#timeEmptyGuide') : null;
  if (statsEmptyGuide) statsEmptyGuide.hidden = statsTab !== 'sum' || !!(S.total || S.pages);
  if (timeEmptyGuide) timeEmptyGuide.hidden = true;
  const goalMin = getDailyGoalMin();
  const row = (a, b) => { const r = document.createElement('div'); r.className = 'srow'; r.innerHTML = '<span></span><span></span>'; r.children[0].textContent = a; r.children[1].textContent = b; return r; };

  // 4'lü segment sekme çubuğu
  const seg = document.createElement('div');
  seg.className = 'statsSeg';
  seg.setAttribute('role', 'tablist');
  seg.setAttribute('aria-label', 'İstatistik sekmeleri');
  for (const [id, lab] of [['sum', 'Özet'], ['cal', 'Takvim'], ['books', 'Kitaplar'], ['time', 'Zaman']]) {
    const btn = document.createElement('button');
    btn.type = 'button';
    const on = statsTab === id;
    btn.className = on ? 'on' : '';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(on));
    btn.textContent = lab;
    btn.onclick = () => { statsTab = id; showStats(isEl ? targetBox : undefined); };
    seg.append(btn);
  }
  box.append(seg);
  Mo.segment(seg, isEl ? 'statsPane' : 'statsModal');

  if (statsTab === 'cal') {
    box.append(buildStatsCalendar(S, books, goalMin));
  } else if (statsTab === 'time') {
    box.append(buildStatsTimeline(S, books, timeEmptyGuide));
  } else if (statsTab === 'books') {
    const readBooks = books.filter(b => b.readSec || b.readPages);
    const bCard = document.createElement('div'); bCard.className = 'statCard';
    const bCap = document.createElement('div'); bCap.className = 'statCardCap'; bCap.textContent = 'En Çok Okunan Kitaplar';
    bCard.append(bCap);
    if (!readBooks.length) {
      const emp = document.createElement('div'); emp.className = 'calDetEmpty'; emp.textContent = 'Henüz okuma kaydı yok.';
      bCard.append(emp);
    } else {
      const maxSec = Math.max(60, ...readBooks.map(b => b.readSec || 0));
      for (const b of readBooks.slice(0, 15)) {
        const item = document.createElement('div'); item.className = 'statBookItem';
        const w = Math.max(5, Math.round(((b.readSec || 0) / maxSec) * 100));
        const pctStr = `%${Math.round((b.pct || 0) * 100)}`;
        const sub = [fmtDur(b.readSec || 0), b.readPages ? `${nf(b.readPages)} syf` : '', pctStr].filter(Boolean).join(' · ');
        item.innerHTML = `<div class="statBookTop"><b></b><span></span></div><div class="statBookTrack"><i></i></div><div class="statBookPace" hidden></div>`;
        item.querySelector('b').textContent = b.title;
        item.querySelector('span').textContent = sub;
        item.querySelector('i').style.background = b.spineColor || 'var(--stats-accent,var(--accent))';
        Mo.bar(item.querySelector('i'), w, 'stat:' + b.id);
        if (window.Pace && Pace.bookWpm(b)) { const pe = item.querySelector('.statBookPace'); pe.textContent = Pace.summaryText(b, S.map, isBookDone(b)); pe.hidden = false; }
        item.onclick = () => openBookAct(b);
        bCard.append(item);
      }
    }
    box.append(bCard);

    const seriesMap = new Map();
    for (const b of books) {
      const s = (b.series || '').trim();
      if (!s) continue;
      const prev = seriesMap.get(s) || { sec: 0, count: 0 };
      prev.sec += (b.readSec || 0); prev.count += 1;
      seriesMap.set(s, prev);
    }
    const readSeries = [...seriesMap.entries()].filter(([, sv]) => sv.sec > 0).sort((a, b) => b[1].sec - a[1].sec);
    if (readSeries.length) {
      const sCard = document.createElement('div'); sCard.className = 'statCard';
      const sCap = document.createElement('div'); sCap.className = 'statCardCap'; sCap.textContent = 'Seri Başına Okuma';
      sCard.append(sCap);
      for (const [sn, sv] of readSeries) {
        sCard.append(row(`${sn} (${sv.count} kitap)`, fmtDur(sv.sec)));
      }
      box.append(sCard);
    }
  } else {
    // Özet sekmesi
    const goalPct = Math.min(100, Math.round(((S.today || 0) / (goalMin * 60)) * 100));
    const goalStreakN = Number.isFinite(S.goalStreak) ? S.goalStreak : S.streak;
    const gc = document.createElement('div'); gc.className = 'goalCard';
    const goalTop = document.createElement('div'); goalTop.className = 'goalTop';
    const goalInfo = document.createElement('div');
    const goalTitle = document.createElement('b'); goalTitle.textContent = 'Günlük hedef';
    const goalNote = document.createElement('div'); goalNote.className = 'note'; goalNote.style.cssText = 'margin:2px 0 0;justify-content:flex-start';
    goalNote.textContent = `Bugün ${fmtDur(S.today)} / ${goalMin} dk (%${goalPct})`;
    const gs = document.createElement('span');
    gs.className = 'goalStreak';
    gs.style.fontVariantNumeric = 'tabular-nums';
    gs.textContent = ' · ' + streakLabel(goalStreakN);
    goalNote.append(gs);
    goalInfo.append(goalTitle, goalNote);
    const goalCtrls = document.createElement('div'); goalCtrls.className = 'goalCtrls';
    for (const [delta, txt, label] of [['-5', '−', 'Azalt'], ['5', '+', 'Artır']]) {
      const b = document.createElement('button'); b.type = 'button'; b.dataset.g = delta; b.textContent = txt; b.setAttribute('aria-label', label); goalCtrls.append(b);
    }
    const goalVal = document.createElement('span'); goalVal.textContent = `${goalMin} dk`;
    goalCtrls.insertBefore(goalVal, goalCtrls.lastChild);
    goalTop.append(goalInfo, goalCtrls);
    const pbar = document.createElement('div'); pbar.className = 'pbar'; pbar.append(document.createElement('i'));
    gc.append(goalTop, pbar);
    Mo.bar(pbar.firstChild, goalPct, 'goal');
    paintStreakElements(goalStreakN);
    gc.querySelectorAll('button[data-g]').forEach(btn => {
      btn.onclick = () => {
        setDailyGoalMin(getDailyGoalMin() + parseInt(btn.dataset.g, 10));
        showStats(isEl ? targetBox : undefined);
        renderHome();
      };
    });
    box.append(gc);

    const tile = (v, l, sub, key = l) => {
      const t = document.createElement('div'); t.className = 'tile';
      t.innerHTML = '<b></b><span></span>' + (sub ? '<small></small>' : '');
      Mo.count(t.children[0], String(v), 'st:' + key); t.children[1].textContent = l;
      if (sub) Mo.count(t.children[2], sub, 'stSub:' + key);
      return t;
    };
    const g = document.createElement('div'); g.className = 'sgrid';
    g.append(
      tile(fmtDur(S.today), 'Bugün', `${nf(S.todayPages)} sayfa`),
      tile(S.streak + ' gün', 'Seri', `günlük ≥${fmtDur(P().streakMinSec || 60)}`),
      tile(fmtDur(S.week), 'Son 7 gün', `${nf(S.weekPages)} sayfa`),
      tile(fmtDur(S.total), 'Toplam', `${nf(S.pages)} sayfa`)
    );
    box.append(g, buildStatsChart(S.days));

    const speed = S.total >= 300 && S.pages ? nf(S.pages / (S.total / 3600), 0) + ' syf/sa' : '—';
    const doneCnt = books.filter(b => isBookDone(b)).length;
    const mini = document.createElement('div'); mini.className = 'statMiniStrip';
    mini.innerHTML = `<div><small>Okuma hızı</small><b>${speed}</b></div><div><small>Bitirilen</small><b>${doneCnt} kitap</b></div><div><small>Kitaplık</small><b>${books.length} kitap</b></div>`;
    box.append(mini);
    mini.querySelectorAll('b').forEach((b, i) => Mo.count(b, b.textContent, 'stMini:' + i));

    if (syncOn()) {
      const sCard = document.createElement('div'); sCard.className = 'statCard';
      sCard.innerHTML = '<div class="statCardCap">CrossPoint Sync (Tüm Cihazlar)</div><div class="statSyncBox"><p class="note" style="justify-content:flex-start;margin:4px 0 0">Yükleniyor…</p></div>';
      box.append(sCard);
      const sbox = sCard.querySelector('.statSyncBox');
      ks('/api/v1/stats/summary').then(r => r.ok ? r.json() : null).then(j => {
        if (!j) { sbox.innerHTML = '<p class="note" style="justify-content:flex-start;margin:4px 0 0">Alınamadı.</p>'; return; }
        sbox.innerHTML = '';
        sbox.append(
          row('Toplam süre', fmtDur(j.seconds || 0)),
          row('Oturum · Seri', `${nf(j.sessions || 0)} oturum · ${j.current_streak ?? j.streak ?? 0} gün`),
          row('Okunan sayfa', nf(j.pages || 0) + ' sayfa')
        );
      }).catch(() => { sbox.innerHTML = '<p class="note" style="justify-content:flex-start;margin:4px 0 0">Ulaşılamadı.</p>'; });
    }
  }
  if (!isEl) openModal('#mStats');
}

/* ---------- Ana ekran ---------- */
const rel = ts => {
  if (!ts) return ''; const m = Math.round((Date.now() - ts) / 60000);
  if (m < 2) return 'az önce'; if (m < 60) return m + ' dk önce'; if (m < 1440) return Math.round(m / 60) + ' sa önce';
  const d = Math.round(m / 1440); return d < 30 ? d + ' gün önce' : new Date(ts).toLocaleDateString('tr-TR');
};
let homeBooks = [], homeStatus = 'all', homeSeriesFilter = '', homeGenreFilter = '', homeAuthorFilter = '';
function updateHomeMeta() {
  const el = $('#homeMeta');
  if (!el) return;
  const now = new Date();
  const dateStr = now.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', weekday: 'short' });
  el.innerHTML = `<span class="hmDate"></span>`;
  el.children[0].textContent = dateStr;
  el.setAttribute('aria-label', 'Okuma takvimi');
}
const greeting = (h = new Date().getHours()) => h < 5 ? 'İyi geceler' : h < 11 ? 'Günaydın' : h < 18 ? 'İyi günler' : h < 22 ? 'İyi akşamlar' : 'İyi geceler';
const syncBrandText = () => { const t = $('#homeBrandTxt'); if (t) t.textContent = homePane === 'home' ? greeting() : 'Varak'; };
const fmtDurShort = sec => {
  const s = Math.max(0, Math.round(sec || 0));
  if (s < 60) return s ? '<1 dk' : '0 dk';
  const mins = Math.round(s / 60);
  if (mins < 60) return `${mins} dk`;
  const h = Math.floor(mins / 60), rm = mins % 60;
  return rm ? `${h} sa ${rm} dk` : `${h} sa`;
};
const coverUrl = b => {
  if (!b.cover) return '';
  let u = coverCache.get(b.id);
  if (!u) { u = URL.createObjectURL(b.cover); coverCache.set(b.id, u); }
  return u;
};

/* Ana sayfa kitaplığı: iki raf, öndeki kitap bize bakar */
let homePicks = [], homePickBase = '', homeCaseSig = '', homeCaseRO = null;
const homeColors = b => {
  const bg = b.spineColor || SPINE_PALETTE[spineHash(b.id || b.title) % SPINE_PALETTE.length][0];
  return { bg, ink: spineInk(bg, b.coverPalette) };
};
// Dokunma + uzun basma: uzun basış ve sağ tık kitap menüsünü açar
function bindBookPress(el, b, tap) {
  let t = null, fired = false;
  el.addEventListener('touchstart', () => { fired = false; t = setTimeout(() => { fired = true; openBookAct(b); }, gp.longPressMs); }, { passive: true });
  for (const ev of ['touchmove', 'touchend', 'touchcancel']) el.addEventListener(ev, () => clearTimeout(t), { passive: true });
  el.oncontextmenu = e => { e.preventDefault(); if (!fired) { clearTimeout(t); fired = true; openBookAct(b); setTimeout(() => { fired = false; }, 400); } };
  el.onclick = () => { if (fired) { fired = false; return; } tap(); };
}
function buildHomeCase() {
  const w = document.createElement('div'); w.className = 'hWrap';
  w.innerHTML = `<div class="hCase"><div class="hShelf hTop"></div><div class="hPlank"></div><div class="hShelf hLow"></div><div class="hPlank"></div></div>
    <div class="hNow"><div class="hNowHead"><h2></h2><span class="sampleTag" hidden>Örnek</span></div><p class="hAuthor"></p><p class="hMeta"><b></b><span></span></p>
    <div class="hAct"><button type="button" class="hCta"><i></i><span></span></button><button type="button" class="hMore" aria-label="Kitap menüsü">${ic('more')}</button></div></div>`;
  homeCaseSig = '';
  // Okuyucu açıkken ana sayfa ölçülemez; görünür olunca ve ekran dönünce yeniden dizilir
  if (homeCaseRO) homeCaseRO.disconnect();
  if (typeof ResizeObserver === 'function') { homeCaseRO = new ResizeObserver(() => drawHomeCase()); homeCaseRO.observe(w.querySelector('.hCase')); }
  return w;
}
function homeSpine(b, width, low, lean) {
  const { bg, ink } = homeColors(b), look = VarakShelfCore.spineLook(b), el = document.createElement('button');
  const pct = isBookDone(b) ? 0 : (b.pct || 0);
  el.type = 'button'; el.className = `hSp k${look.kind}` + (pct > 0 ? ' mark' : '') + (lean ? ' lean' : '');
  el.style.cssText = `width:${width.toFixed(1)}px;height:${Math.round((low ? 128 : 154) + look.tall * 30)}px;--sp:${bg};--ink:${ink}`;
  el.innerHTML = '<i class="hBand"></i><span class="hTx"><b></b><small></small></span>';
  el.querySelector('b').textContent = b.title; el.querySelector('small').textContent = b.author || '';
  if (pct > 0) { const r = document.createElement('i'); r.className = 'hRib'; r.style.height = Math.max(10, pct * 90) + '%'; el.append(r); }
  el.setAttribute('aria-label', [b.title, b.author, isBookDone(b) ? 'bitti' : pct > 0 ? `yüzde ${Math.round(pct * 100)}` : ''].filter(Boolean).join(', '));
  el.dataset.id = b.id;
  bindBookPress(el, b, () => pickHomeBook(b.id));
  return el;
}
// Ad önce tek satırda küçülür, sonra iki satıra iner, en son kısalır; yazar ancak yer kalırsa görünür
function fitSpine(el) {
  const tx = el.querySelector('.hTx'), t = tx.querySelector('b'), a = tx.querySelector('small');
  const H = tx.clientHeight, W = tx.clientWidth;
  if (!H) return;
  if (!a.textContent || t.offsetHeight + a.offsetHeight + 8 > H) a.remove();
  let z = 13.5;
  const size = v => { z = v; t.style.fontSize = v + 'px'; };
  while (t.offsetHeight > H && z > 11) size(z - .5);
  if (t.offsetHeight <= H) return;
  tx.classList.add('two'); size(12);
  const over = () => t.offsetWidth > W || t.scrollHeight > t.clientHeight + 1;
  while (over() && z > 9.5) size(z - .5);
  const words = t.textContent.split(/\s+/);
  while (over() && words.length > 1) { words.pop(); t.textContent = words.join(' ').replace(/[\s:;,.–-]+$/, '') + '…'; }
}
function drawHomeCase(force) {
  const wrap = $('#hCont .hWrap');
  const W = wrap ? wrap.querySelector('.hCase').clientWidth - 24 : 0;
  if (W <= 0 || !homeBooks.length) return;
  const base = VarakShelfCore.homeShelves(homeBooks, { isDone: isBookDone, top: Math.max(3, Math.floor((W - 150) / 36)), bottom: Math.max(6, Math.floor(W / 36)) });
  if (homePickBase !== base.front.id) { homePickBase = base.front.id; homePicks = []; }
  const L = VarakShelfCore.swapToFront(base, homePicks), m = L.front;
  const sig = JSON.stringify([W, [m, ...L.top, null, ...L.bottom].map(b => b && [b.id, b.title, b.author, b.pct, b.last, isBookDone(b), isSampleBook(b), b.spineColor, b.coverPalette, b.pages, b.readSec, b.readPages, b.cover ? b.cover.size : 0])]);
  if (sig === homeCaseSig && !force) return;
  homeCaseSig = sig;
  const top = wrap.querySelector('.hTop'), low = wrap.querySelector('.hLow');
  const { bg } = homeColors(m), done = isBookDone(m), pct = done ? 100 : Math.round((m.pct || 0) * 100);
  const fr = document.createElement('button'); fr.type = 'button'; fr.className = 'hFront';
  fr.setAttribute('aria-label', `${m.title}, kitabı aç`);
  fr.innerHTML = '<span class="hBox"><i class="hSide"></i></span>';
  fr.querySelector('.hSide').style.cssText = `width:${Math.round(VarakShelfCore.spineLook(m).width)}px;background:${bg}`;
  fr.firstChild.append(coverEl(m));
  fr.dataset.id = m.id;
  bindBookPress(fr, m, () => openBook(m.id));
  const row = (list, avail, isLow) => {
    const gaps = list.length * 1.5 + (isLow ? 0 : 20), raw = list.map(b => VarakShelfCore.spineLook(b).width);
    // Az kitap varsa sırtlar şişmez, raf boş kalır
    const k = Math.min(1.2, (avail - gaps) / raw.reduce((x, y) => x + y, 0));
    return list.map((b, i) => homeSpine(b, raw[i] * k, isLow, !isLow && i === list.length - 1 && i > 0));
  };
  top.replaceChildren(fr, ...row(L.top, W - 150, false));
  low.replaceChildren(...row(L.bottom, W, true));
  low.hidden = !L.bottom.length; low.nextElementSibling.hidden = low.hidden;
  for (const el of wrap.querySelectorAll('.hSp')) fitSpine(el);

  const now = wrap.querySelector('.hNow'), [status, eta] = now.querySelector('.hMeta').children;
  now.querySelector('h2').textContent = m.title;
  const sampleTag = now.querySelector('.hNowHead .sampleTag');
  if (sampleTag) sampleTag.hidden = !isSampleBook(m);
  const author = now.querySelector('.hAuthor');
  author.textContent = m.author || '';
  author.hidden = !m.author;
  status.textContent = done ? 'Bitti ✓' : pct ? `%${pct} okundu` : m.last ? 'Yeni başlandı' : 'Başlanmadı';
  const minPerPage = (m.readSec >= 120 && m.readPages >= 5) ? Math.min(3, Math.max(0.25, (m.readSec / 60) / m.readPages)) : 0.7;
  const remPages = !done && m.pages ? Math.max(0, Math.round(m.pages * (1 - (m.pct || 0)))) : 0;
  eta.textContent = remPages ? `Yaklaşık ${fmtDurShort(Math.max(1, Math.round(remPages * minPerPage)) * 60)} kaldı` : '';
  eta.hidden = !remPages;
  const cta = now.querySelector('.hCta');
  cta.style.setProperty('--cta', deepTone(bg));
  cta.lastChild.textContent = done ? 'Tekrar oku' : m.last || pct ? 'Okumaya devam et' : 'Okumaya başla';
  Mo.bar(cta.firstChild, done ? 0 : pct);
  cta.onclick = () => openBook(m.id);
  now.querySelector('.hMore').onclick = () => openBookAct(m);
  fillHomePalettes([m, ...L.top, ...L.bottom]);
}
// Rengi henüz çıkarılmamış kapaklar: sırayla işlenir, bitince raf bir kez yenilenir
const homePalTried = new Set();
async function fillHomePalettes(list) {
  const todo = list.filter(b => b.cover && !(b.coverPalette && b.coverPalette.length >= 3) && !homePalTried.has(b.id));
  if (!todo.length) return;
  todo.forEach(b => homePalTried.add(b.id));
  for (const b of todo) {
    const pal = await extractCoverPalette(b.cover);
    if (!pal.length) continue;
    const cp = { coverPalette: pal, spineColor: pal[0] };
    Object.assign(b, cp);
    const live = homeBooks.find(x => x.id === b.id);
    if (live) Object.assign(live, cp);
    try { const fresh = await DB.get('books', b.id); if (fresh) await DB.put('books', Object.assign(fresh, cp)); } catch {}
  }
  drawHomeCase();
}
function pickHomeBook(id) {
  const cs = $('#hCont .hCase'), old = cs.querySelector('.hFront');
  const at = new Map([...cs.querySelectorAll('.hSp')].map(e => [e.dataset.id, e.getBoundingClientRect()]));
  const from = at.get(id), oldId = old.dataset.id, oldR = old.getBoundingClientRect();
  homePicks.push(id);
  drawHomeCase();
  const fr = cs.querySelector('.hFront');
  fr.focus({ preventScroll: true });
  if (!Mo.on() || !from || fr.dataset.id !== id) return;
  const ease = 'cubic-bezier(.2,.8,.2,1)';
  for (const e of cs.querySelectorAll('.hSp')) {
    const back = e.dataset.id === oldId, a = back ? oldR : at.get(e.dataset.id), b = e.getBoundingClientRect();
    if (!a) continue;
    const dx = a.left - b.left, dy = a.bottom - b.bottom;
    if (!back && Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    if (back) e.style.zIndex = 3;
    const an = e.animate([{ transform: `translate(${dx}px,${dy}px)`, opacity: back ? .2 : 1 }, { transform: 'none', opacity: 1 }], { duration: 460, easing: ease });
    if (back) an.onfinish = () => { e.style.zIndex = ''; };
  }
  const n = fr.getBoundingClientRect(), dx = from.left - n.left, dy = from.bottom - n.bottom;
  fr.animate([
    { transform: `translate(${dx}px,${dy}px) scale(${from.height / n.height})` },
    { transform: `translate(${dx * .6}px,${dy - 26}px)`, offset: .4 },
    { transform: 'none' },
  ], { duration: 620, easing: 'cubic-bezier(.3,.7,.2,1)' });
  fr.firstChild.animate([{ transform: 'rotateY(84deg)' }, { transform: 'rotateY(66deg)', offset: .35 }, { transform: 'rotateY(17deg)' }], { duration: 620, easing: 'ease-out' });
}
function drawHomeWeek(S) {
  const show = gp.showHomeStats !== false && S;
  Mo.patch($('#hStats'), show ? [{
    key: 'week', sig: '1',
    make: () => {
      const c = document.createElement('button'); c.type = 'button'; c.className = 'hWeek';
      c.innerHTML = '<span class="hDays"></span><span class="hNums"><span><b></b><small>bugün</small></span><span><b></b><small>son 7 gün</small></span><span><b></b><small>seri</small></span></span>';
      c.onclick = () => switchHomePane('stats');
      return c;
    },
    update: c => {
      const st = VarakShelfCore.weekStacks(S.days.map(d => d.sec)), tones = homeBooks.slice(0, 6).map(b => homeColors(b).bg);
      c.querySelector('.hDays').replaceChildren(...S.days.map((d, i) => {
        const col = document.createElement('span'); if (d.today) col.className = 'today';
        for (let n = 0; n < st.counts[i]; n++) {
          const k = document.createElement('i'); k.style.width = 15 + (i * 3 + n * 5) % 5 + 'px';
          if (!d.today) {
            const tone = tones[(i + n * 2) % tones.length];
            k.style.setProperty('--lt', contrastAccent(tone, false)); k.style.setProperty('--dk', contrastAccent(tone, true));
          }
          col.append(k);
        }
        if (!st.counts[i]) col.append(document.createElement('em'));
        const l = document.createElement('small'); l.textContent = ['Pz', 'Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct'][new Date(d.k + 'T12:00').getDay()]; col.append(l);
        return col;
      }));
      const goal = getDailyGoalMin(), [t, w, r] = c.querySelectorAll('.hNums b');
      const streakN = Number.isFinite(S.goalStreak) ? S.goalStreak : S.streak;
      Mo.count(t, `${Math.floor((S.today || 0) / 60)} / ${goal} dk`, 'home:goal');
      Mo.count(w, fmtDurShort(S.week), 'home:week');
      Mo.count(r, streakLabel(streakN), 'home:streak');
      paintStreakElements(streakN);
      const streakA11y = streakN > 0 ? `seri ${streakN} gün` : 'bugün seri başlıyor';
      c.setAttribute('aria-label', `İstatistikler. Bugün ${t.textContent}, son 7 gün ${fmtDurShort(S.week)}, ${streakA11y}. Her küçük kitap ${st.unit} dakika.`);
    },
  }] : []);
}
function drawHomeRows() {
  const added = [...homeBooks].sort((a, b) => (b.added || 0) - (a.added || 0)).slice(0, 12);
  const next = VarakShelfCore.nextInSeries(homeBooks, { isDone: isBookDone });
  const head = (title, more) => {
    const h = document.createElement('div'); h.className = 'hSecT';
    h.innerHTML = '<h3></h3><i></i>'; h.firstChild.textContent = title;
    if (more) { const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Tümü ›'; b.setAttribute('aria-label', 'Tüm kitaplığı aç'); b.onclick = () => switchHomePane('lib'); h.append(b); }
    return h;
  };
  const isNew = b => !b.last && !(b.pct > 0) && !isBookDone(b) && Date.now() - (b.added || 0) < 14 * 864e5;
  const specs = [
    { key: 'addH', sig: '1', make: () => head('Son eklenenler', true) },
    { key: 'addR', sig: '1', make: () => { const d = document.createElement('div'); d.className = 'hRow'; return d; }, children: added.map(b => ({
      key: 'add:' + b.id, sig: bookSig(b) + isNew(b),
      make: () => {
        const e = document.createElement('button'); e.type = 'button'; e.className = 'hCov'; e.append(coverEl(b)); e.setAttribute('aria-label', [b.title, b.author, isSampleBook(b) ? 'örnek kitap' : ''].filter(Boolean).join(', '));
        if (isSampleBook(b)) { const n = document.createElement('span'); n.className = 'hSample'; n.textContent = 'Örnek'; e.append(n); }
        else if (isNew(b)) { const n = document.createElement('span'); n.className = 'hNew'; n.textContent = 'Yeni'; e.append(n); }
        bindBookPress(e, b, () => openBook(b.id));
        return e;
      },
    })) },
  ];
  if (next.length) specs.push({ key: 'nextH', sig: '1', make: () => head('Serinin sıradaki kitabı') }, ...next.map(b => ({
    key: 'next:' + b.id, sig: bookSig(b),
    make: () => {
      const e = document.createElement('button'); e.type = 'button'; e.className = 'hNext';
      e.innerHTML = '<span class="hNextTx"><b></b><small></small><small></small></span>'; e.prepend(coverEl(b));
      const [t, a, s] = e.lastChild.children;
      t.textContent = b.title; a.textContent = b.author || ''; s.textContent = `${b.series} · ${String(b.seriesIndex).replace('.', ',')}. kitap`;
      bindBookPress(e, b, () => openBook(b.id));
      return e;
    },
  })));
  Mo.patch($('#hRows'), specs);
}
function buildEmptyLibraryCard({ withIds = false, offerSample = false } = {}) {
  const d = document.createElement('div');
  d.className = 'homeEmpty' + (withIds ? '' : ' libEmpty');
  const logo = document.createElement('img');
  logo.src = 'icon.svg'; logo.alt = ''; logo.width = 56; logo.height = 56; logo.className = 'emptyLogo';
  const title = document.createElement('b');
  title.textContent = 'Kitaplığın henüz boş';
  const desc = document.createElement('p');
  desc.textContent = 'EPUB dosyasını sürükleyip bırak, PDF çevir ya da cihazından hemen bir kitap ekle.';
  const acts = document.createElement('div');
  acts.className = 'emptyActs';
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  if (withIds) addBtn.id = 'emptyAddBtn';
  addBtn.className = 'emptyAddBtn';
  addBtn.textContent = '+ EPUB / PDF Ekle';
  addBtn.setAttribute('aria-label', 'Cihazdan EPUB veya PDF kitap ekle');
  addBtn.onclick = () => $('#file')?.click();
  acts.append(addBtn);
  if (offerSample) {
    const sampleBtn = document.createElement('button');
    sampleBtn.type = 'button';
    if (withIds) sampleBtn.id = 'emptySampleBtn';
    sampleBtn.className = 'emptySampleBtn';
    sampleBtn.textContent = 'Örnek kitapla dene';
    sampleBtn.setAttribute('aria-label', "Örnek Türkçe kitapla Varak'ı dene");
    sampleBtn.onclick = () => openSampleBook(sampleBtn);
    acts.append(sampleBtn);
  }
  d.append(logo, title, desc, acts);
  return d;
}
async function renderHome() {
  syncBrandText();
  const homeLoad = $('#homeLoad'), homeErr = $('#homeErr');
  const libLoad = $('#libLoad'), libErr = $('#libErr');
  if (homeLoad) homeLoad.hidden = false;
  if (homeErr) homeErr.hidden = true;
  if (libLoad) libLoad.hidden = false;
  if (libErr) libErr.hidden = true;
  try { homeBooks = await allBooks(); }
  catch {
    if (homeLoad) homeLoad.hidden = true;
    if (homeErr) homeErr.hidden = false;
    if (libLoad) libLoad.hidden = true;
    if (libErr) libErr.hidden = false;
    return;
  }
  if (homeLoad) homeLoad.hidden = true;
  if (libLoad) libLoad.hidden = true;
  renderBackupStatus();
  let S = null;
  try { S = await statSummary(); } catch {}
  updateHomeMeta(S ? S.today : 0);
  paintStreakElements(S ? (Number.isFinite(S.goalStreak) ? S.goalStreak : S.streak) : 0);
  const cont = $('#hCont');
  if (!homeBooks.length) {
    const offerSample = shouldOfferSampleBook();
    $('#hShelf').replaceChildren();
    $('#hStats').replaceChildren(); $('#hRows').replaceChildren();
    Mo.patch(cont, [{ key: 'empty', sig: offerSample ? 'sample' : 'plain', make: () => buildEmptyLibraryCard({ withIds: true, offerSample }) }]);
    $('#hShelfHead').hidden = true; $('#hFilter').hidden = true; $('#hTabs').hidden = true;
    if (homePane === 'lib') renderShelf();
    return;
  }
  $('#hShelfHead').hidden = false;
  $('#hTabs').hidden = false;
  $('#hFilter').hidden = homeBooks.length < 4;
  Mo.patch(cont, [{ key: 'hCase', sig: '1', make: buildHomeCase }]);
  drawHomeCase();
  drawHomeWeek(S);
  drawHomeRows();
  syncSortControls();
  renderShelf();
}
let homeView = gp.homeView;
const saveHomeView = v => { homeView = v; gp.homeView = v; try { localStorage.setItem('varak.prefs', JSON.stringify(gp)); } catch {} };
let homePane = 'home', colTab = 'series';
let bookActTarget = null;
function openBookAct(b) {
  bookActTarget = b;
  $('#baTitle').textContent = b.title;
  $('#baAuthor').textContent = b.author || '';
  const bDone = isBookDone(b);
  const pctInt = Math.round((b.pct || 0) * 100);
  $('#baOpen').textContent = bDone ? 'Tekrar oku · Bitti ✓' : (pctInt > 0 ? `Okumaya devam et · %${pctInt}` : 'Okumaya başla');
  const subTag = $('#baSubTag');
  if (subTag) {
    if (b.originTitle) {
      subTag.textContent = `Çeviri: ${b.originTitle}` + (b.originLang ? ` (${String(b.originLang).toUpperCase()})` : '');
      subTag.hidden = false;
    } else if (b.series) {
      subTag.textContent = `${b.series}${b.seriesIndex ? ' #' + b.seriesIndex : ''}`;
      subTag.hidden = false;
    } else {
      subTag.textContent = '';
      subTag.hidden = true;
    }
  }
  const progFill = $('#baProgFill'), progTxt = $('#baProgTxt');
  if (progFill) {
    Mo.bar(progFill, bDone ? 100 : pctInt);
    if (progFill.parentElement) progFill.parentElement.classList.toggle('done', bDone);
  }
  if (progTxt) progTxt.textContent = bDone ? 'Bitti ✓' : ('%' + pctInt);
  if ($('#baDone')) $('#baDone').classList.toggle('on', bDone);
  if ($('#baDoneTxt')) $('#baDoneTxt').textContent = bDone ? 'Bitirildi ✓' : 'Bitirildi';
  const covUrl = coverCache.get(b.id) || (b.cover ? (() => { const u = URL.createObjectURL(b.cover); coverCache.set(b.id, u); return u; })() : '');
  $('#baCov').style.backgroundImage = covUrl ? `url(${covUrl})` : '';
  $('#baCov').style.backgroundColor = covUrl ? '' : (b.spineColor || 'var(--line)');
  $('#baHeroCover').style.backgroundImage = covUrl ? `url(${covUrl})` : '';
  $('#baHeroCover').style.backgroundColor = covUrl ? '' : (b.spineColor || 'var(--soft)');

  // Tahmini bitiş & okuma metrikleri
  const paceLab = $('#baPaceLab'), paceVal = $('#baPaceVal'), paceSub = $('#baPaceSub');
  const fmtEst = m => {
    const mins = Math.max(1, Math.round(m));
    if (mins < 60) return `~${mins} dk`;
    const h = Math.floor(mins / 60), rm = mins % 60;
    return rm ? `~${h}s ${rm}d` : `~${h} sa`;
  };
  const minPerPage = (b.readSec >= 120 && b.readPages >= 5) ? Math.min(3, Math.max(0.25, (b.readSec / 60) / b.readPages)) : 0.7;
  const remPages = b.pages ? Math.max(0, Math.round(b.pages * (1 - (b.pct || 0)))) : 0;
  const pMin = window.Pace ? Pace.remainingMin(b) : null;
  const estMin = pMin != null ? Math.round(pMin) : (remPages ? Math.max(1, Math.round(remPages * minPerPage)) : 0);
  if (paceLab && paceVal && paceSub) {
    paceVal.classList.toggle('done', bDone);
    if (bDone) {
      paceLab.textContent = 'Tamamlandı';
      paceVal.textContent = b.finishedAt ? new Date(b.finishedAt).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }) : 'Bitirildi ✓';
      paceSub.textContent = b.readSec ? `Toplam ${fmtDur(b.readSec)}` : '';
    } else if (estMin > 0) {
      paceLab.textContent = 'Tahmini kalan süre';
      paceVal.textContent = fmtEst(estMin);
      paceSub.textContent = remPages ? `~${remPages} sayfa kaldı` : '';
    } else {
      paceLab.textContent = 'Tahmini bitiş';
      paceVal.textContent = 'Henüz veri yok';
      paceSub.textContent = 'Okumaya başlayınca hesaplanır';
    }
    if (!bDone) {
      statSummary().then(S => {
        if (bookActTarget !== b || isBookDone(b)) return;
        const now = new Date();
        if (window.Pace && window.VarakPace) {
          const e = Pace.bookEta(b, S.map, now);
          if (e && e.date) {
            paceLab.textContent = 'Tahmini bitiş';
            paceVal.textContent = VarakPace.fmtDate(e.date, now);
            paceSub.textContent = `${VarakPace.fmtMinutes(e.minutes)} kaldı · ${e.wpm} klm/dk`;
            return;
          }
          if (e) {
            paceLab.textContent = 'Tahmini kalan süre';
            paceVal.textContent = VarakPace.fmtMinutes(e.minutes);
            paceSub.textContent = `${e.wpm} klm/dk`;
            return;
          }
          if (estMin > 0) {
            const daily = VarakPace.avgDailyMin(S.map, now) || (gp.dailyGoalMin || 0);
            if (daily >= 5) {
              const days = Math.max(1, Math.ceil(estMin / daily));
              const d = new Date(now.getTime() + days * 86400000);
              paceLab.textContent = 'Yaklaşık bitiş';
              paceVal.textContent = VarakPace.fmtDate(d, now);
              paceSub.textContent = `${fmtEst(estMin)} kaldı · ~${Math.round(daily)} dk/gün`;
            }
          }
        }
      }).catch(() => {});
    }
  }

  const metrics = $('#baMetrics');
  metrics.innerHTML = `
    <div class="baMetric"><small>Sayfa</small><b>${b.pages || '—'}</b></div>
    <div class="baMetric"><small>Okuma süresi</small><b>${fmtDur(b.readSec || 0)}</b></div>
    <div class="baMetric"><small>Yayın yılı</small><b>${b.year || '—'}</b></div>`;

  const descWrap = $('#baDescWrap'), descEl = $('#baDesc'), descToggle = $('#baDescToggle');
  if (b.description && descWrap && descEl) {
    descEl.textContent = b.description;
    const isLong = b.description.length > 155;
    descEl.classList.toggle('clamped', isLong);
    if (descToggle) {
      descToggle.hidden = !isLong;
      descToggle.textContent = 'Devamını gör ▾';
      descToggle.onclick = () => {
        const c = descEl.classList.toggle('clamped');
        descToggle.textContent = c ? 'Devamını gör ▾' : 'Daha az ▴';
      };
    }
    descWrap.hidden = false;
  } else if (descWrap) {
    descWrap.hidden = true;
  }

  const chips = $('#baChips'); chips.innerHTML = '';
  const addC = (t, cls = '') => { if (!t) return; const s = document.createElement('span'); s.className = 'metaChip' + (cls ? ' ' + cls : ''); s.textContent = t; chips.append(s); };
  const sample = isSampleBook(b);
  if (sample) addC('Örnek kitap');
  if (isBookTranslated(b)) addC(b.originLang ? `${String(b.originLang).toUpperCase()}→TR` : 'Çeviri');
  if (b.series) addC(`Seri: ${b.series}${b.seriesIndex ? ' #' + b.seriesIndex : ''}`);
  if (b.isbn) addC('ISBN: ' + b.isbn);
  if (b.publisher) addC(b.publisher);
  for (const g of (Array.isArray(b.genres) ? b.genres : []).slice(0, 4)) addC(g);
  if ($('#baOrbit')) $('#baOrbit').hidden = sample;
  if ($('#baSyncReset')) $('#baSyncReset').hidden = sample;
  renderBookRating(b);
  openModal('#mBookAct');
  const baBody = $('#mBookAct .mBody');
  if (baBody) baBody.scrollTop = 0;
}
if ($('#baOpen')) $('#baOpen').onclick = () => { const b = bookActTarget; closeModals(); if (b) openBook(b.id); };
if ($('#baTimeline')) $('#baTimeline').onclick = () => {
  const b = bookActTarget;
  if (!b) return;
  closeModals();
  statsTab = 'time';
  tlBookFilter = 'id:' + b.id;
  showStats();
};
if ($('#baEdit')) $('#baEdit').onclick = () => { const b = bookActTarget; closeModals(); if (b) openMetaModal(b); };
if ($('#baOrbit')) $('#baOrbit').onclick = () => { const b = bookActTarget; closeModals(); if (b) sendBookToOrbit(b.id); };
if ($('#baDone')) $('#baDone').onclick = async () => { const b = bookActTarget; if (!b) return; await setBookDone(b, !isBookDone(b)); openBookAct(b); };
if ($('#baConvert')) $('#baConvert').onclick = async () => {
  const b = bookActTarget; closeModals(); if (!b) return;
  const f = await DB.get('files', b.id);
  if (!f || !f.blob) { toast('Kitap dosyası bulunamadı'); return; }
  const safeName = (b.title || 'kitap').replace(/[\\/:*?"<>|]/g, '').trim() + '.epub';
  pdfSourceFile = new File([f.blob], safeName, { type: 'application/epub+zip' });
  setPdfTarget('xtch');
  updatePdfSourceUi();
  $('#pdfProg').hidden = true; $('#pdfPick').disabled = false; $('#pdfCancel').hidden = true; $('#pdfBg').hidden = true;
  openModal('#mPdf');
};
if ($('#baSyncReset')) $('#baSyncReset').onclick = () => { const b = bookActTarget; closeModals(); if (b) resetBookSync(b); };
if ($('#baDel')) $('#baDel').onclick = () => { const b = bookActTarget; closeModals(); if (b) removeBook(b.id); };
if ($('#baStars')) {
  $('#baStars').onclick = e => {
    const btn = e.target && e.target.closest ? e.target.closest('.baStar') : null;
    if (!btn || !bookActTarget || isSampleBook(bookActTarget)) return;
    const i = Number(btn.dataset.star);
    if (!Number.isInteger(i) || i < 1 || i > 5) return;
    let value = i;
    if (e.detail !== 0 && btn.getBoundingClientRect) {
      const rect = btn.getBoundingClientRect();
      if (rect.width > 0 && (e.clientX - rect.left) / rect.width < 0.5) value = i - 0.5;
    }
    const current = VarakSync.normalizeRating(bookActTarget.rating);
    if (current !== undefined && current !== null && current === value) value = null;
    setBookRating(bookActTarget, value);
  };
}
if ($('#baRatingClear')) $('#baRatingClear').onclick = () => {
  if (bookActTarget && !isSampleBook(bookActTarget)) setBookRating(bookActTarget, null);
};
function switchHomePane(p) {
  homePane = p;
  document.body.dataset.pane = p;
  syncBrandText();
  $$('.hPane').forEach(el => { el.hidden = el.id !== 'pane' + p[0].toUpperCase() + p.slice(1); });
  $$('#bnav button').forEach(b => {
    const on = b.dataset.p === p;
    b.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  $('#home').scrollTop = 0;
  if (p === 'lib') renderShelf();
  if (p === 'stats') showStats($('#paneStatsBody'));
  if (p === 'orbit') orbitTabEnsure();
}
$$('#bnav button').forEach(b => (b.onclick = () => switchHomePane(b.dataset.p)));
if ($('#homeBrand')) {
  let hbT = null, hbLp = false;
  $('#homeBrand').addEventListener('touchstart', () => { hbLp = false; hbT = setTimeout(() => { hbLp = true; openDrawer('books'); }, gp.longPressMs); }, { passive: true });
  $('#homeBrand').addEventListener('touchend', () => clearTimeout(hbT), { passive: true });
  $('#homeBrand').onclick = e => {
    if (hbLp) { hbLp = false; return; }
    if (e.target && e.target.closest && e.target.closest('.ver')) {
      if (latestUpdate) {
        const bn = $('#updBanner');
        if (Mo.isOpen(bn)) dismissUpdateSheet();
        else showUpdateBanner(latestUpdate);
      } else {
        openUpdateSheet();
        checkAppUpdate(true);
      }
      return;
    }
    switchHomePane('home');
  };
}
if ($('#btnLibAdd')) $('#btnLibAdd').onclick = () => openModal('#mAddBook');
if ($('#mAddBook')) $('#mAddBook').addEventListener('click', e => {
  const opt = e.target.closest('button[data-add]'); if (!opt) return;
  const a = opt.dataset.add;
  if (a === 'file') {
    $('#file').click();
    setTimeout(closeModals, 80);
    return;
  }
  closeModals();
  if (a === 'pdf') openPdfModal();
  if (a === 'orbit') switchHomePane('orbit');
  if (a === 'backup') { renderBackupStatus(); openModal('#mBackup'); }
  if (a === 'enrich') enrichLibraryMetadata();
});
$$('#colTabs button').forEach(b => (b.onclick = () => {
  colTab = b.dataset.c;
  $$('#colTabs button').forEach(x => {
    const on = x === b;
    x.classList.toggle('on', on);
    x.setAttribute('aria-selected', String(on));
  });
  renderCollections();
}));
function renderCollections() {
  const box = $('#colBody'); if (!box) return;
  box.innerHTML = '';
  const map = new Map();
  for (const b of homeBooks) {
    let keys = [];
    if (colTab === 'series') keys = b.series ? [b.series.trim()] : [];
    else if (colTab === 'authors') keys = b.author ? [b.author.trim()] : ['Bilinmeyen yazar'];
    else if (colTab === 'genres') keys = Array.isArray(b.genres) && b.genres.length ? b.genres : [];
    for (const k of keys) {
      if (!k) continue;
      const g = map.get(k) || { name: k, count: 0, sec: 0, books: [] };
      g.count++; g.sec += (b.readSec || 0);
      if (g.books.length < 3) g.books.push(b);
      map.set(k, g);
    }
  }
  if (!map.size) {
    box.innerHTML = `<p class="note">${colTab === 'series' ? 'Henüz seri bilgisi olan kitap yok. Bir kitaba uzun basıp Künye & Seri → Sunucudan bul diyebilirsin.' : colTab === 'genres' ? 'Henüz tür bilgisi olan kitap yok.' : 'Kitap yok.'}</p>`;
    return;
  }
  const wrap = document.createElement('div'); wrap.className = 'colList';
  for (const g of [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'tr'))) {
    const it = document.createElement('div'); it.className = 'colItem';
    const left = document.createElement('div'); left.className = 'colLeft';
    const stack = document.createElement('div'); stack.className = 'colStack';
    for (const bk of g.books) {
      const th = document.createElement('div'); th.className = 'colThumb';
      const u = coverCache.get(bk.id) || (bk.cover ? (() => { const x = URL.createObjectURL(bk.cover); coverCache.set(bk.id, x); return x; })() : '');
      if (u) th.style.backgroundImage = `url(${u})`;
      else th.style.backgroundColor = bk.spineColor || 'var(--accent)';
      stack.append(th);
    }
    const info = document.createElement('div');
    info.innerHTML = '<b></b><small></small>';
    info.querySelector('b').textContent = g.name;
    info.querySelector('small').textContent = `${g.count} kitap`;
    left.append(stack, info);
    const r = document.createElement('span'); r.className = 'colR';
    r.textContent = g.sec ? fmtDur(g.sec) : '→';
    it.append(left, r);
    it.onclick = () => {
      saveHomeView('spine');
      $$('#hViewSeg button').forEach(x => {
        const on = x.dataset.v === 'spine';
        x.classList.toggle('on', on);
        x.setAttribute('aria-pressed', String(on));
      });
      homeSeriesFilter = '';
      homeGenreFilter = '';
      homeAuthorFilter = '';
      if (colTab === 'series') homeSeriesFilter = g.name;
      else if (colTab === 'genres') homeGenreFilter = g.name;
      else if (colTab === 'authors') homeAuthorFilter = g.name;
      if ($('#hFilter')) $('#hFilter').value = '';
      libDrawerOpen = false;
      renderShelf();
    };
    wrap.append(it);
  }
  box.append(wrap);
}
for (const sel of ['#tabs', '#aaTabs', '#connTabs', '#hTabs', '#hViewSeg', '#colTabs']) Mo.segment($(sel));
$$('#hViewSeg button').forEach(btn => {
  const initOn = btn.dataset.v === homeView;
  btn.classList.toggle('on', initOn);
  btn.setAttribute('aria-pressed', String(initOn));
  btn.onclick = () => {
    saveHomeView(btn.dataset.v);
    $$('#hViewSeg button').forEach(x => {
      const on = x === btn;
      x.classList.toggle('on', on);
      x.setAttribute('aria-pressed', String(on));
    });
    renderShelf();
  };
});
function spineHash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0; return Math.abs(h); }
const bookSig = b => JSON.stringify([b.title, b.author, b.series, b.seriesIndex, Math.round((b.pct || 0) * 100), isBookDone(b), isBookTranslated(b), isSampleBook(b), b.originLang, b.originTitle, b.readSec ? fmtDur(b.readSec) : '', b.pages, b.spineColor, b.cover ? b.cover.size : 0]);
let shelfSelectMode = false;
let shelfSelected = new Set();
const isShelfSelected = id => shelfSelectMode && shelfSelected.has(id);
const shelfBookSig = b => bookSig(b) + '|' + (shelfSelectMode ? (shelfSelected.has(b.id) ? 's' : 'n') : '0');
function paintShelfSelection(el, id) {
  const on = isShelfSelected(id);
  el.classList.toggle('selected', on);
  el.dataset.selected = on ? '1' : '0';
  el.setAttribute('aria-pressed', shelfSelectMode ? String(on) : 'false');
}
// Düğüm yeniden kullanılır; olaylar her zaman güncel kitabı el._book'tan okur
const spineSpec = b => ({ key: 's:' + b.id, sig: shelfBookSig(b), make: () => buildSpine(b), update: el => { el._book = b; paintShelfSelection(el, b.id); } });
const rackSpec = (prefix, i, chunk) => ({
  key: `${prefix}:rack${i}`, sig: 'rack',
  make: () => {
    const rack = document.createElement('div'); rack.className = 'rack';
    const row = document.createElement('div'); row.className = 'rackBooks';
    const plank = document.createElement('div'); plank.className = 'rackPlank';
    rack.append(row, plank);
    return rack;
  },
  into: el => el.firstChild,
  children: chunk.map(spineSpec),
});
function buildSpine(b) {
  const h = spineHash(b.id || b.title);
  const [fbBg, fbFg] = SPINE_PALETTE[h % SPINE_PALETTE.length];
  const bgc = b.spineColor || fbBg;
  const fgc = b.spineColor ? contrastColor(b.spineColor) : fbFg;
  const pg = b.pages || (200 + (h % 180));
  const sample = isSampleBook(b);
  const bw = Math.round(Math.max(sample ? 48 : 32, Math.min(78, 26 + pg * 0.085)));
  const hh = b.series ? spineHash(b.series.toLocaleLowerCase('tr')) : h;
  const bh = 182 + (hh % 40);
  const done = isBookDone(b);
  const sp = document.createElement('div');
  sp.className = 'spine' + (done ? ' done' : '');
  paintShelfSelection(sp, b.id);
  sp.style.cssText = `width:${bw}px;height:${bh}px;background:${bgc};color:${fgc}`;
  if (!b.spineColor && b.cover) {
    extractCoverColor(b.cover).then(col => {
      if (!col) return;
      b.spineColor = col;
      sp.style.background = col;
      sp.style.color = contrastColor(col);
      DB.put('books', b).catch(() => {});
    }).catch(() => {});
  }
  if (done) {
    const db = document.createElement('span'); db.className = 'sp-done'; db.textContent = '✓'; db.title = 'Bitirildi';
    sp.append(db);
  } else if (sample) {
    const sb = document.createElement('span'); sb.className = 'sp-sample'; sb.textContent = 'Örnek'; sb.title = 'Örnek kitap';
    sp.append(sb);
  } else if (b.seriesIndex) {
    const idxBadge = document.createElement('span'); idxBadge.className = 'sp-idx'; idxBadge.textContent = b.seriesIndex;
    sp.append(idxBadge);
  }
  const txt = document.createElement('div'); txt.className = 'sp-txt';
  const st = document.createElement('span'); st.className = 'sp-t'; st.textContent = b.title;
  txt.append(st);
  if (b.author && bw >= 44) { const sa = document.createElement('span'); sa.className = 'sp-a'; sa.textContent = b.author; txt.append(sa); }
  sp.append(txt);
  if (done || b.pct > 0) {
    const pb = document.createElement('div'); pb.className = 'sp-p'; pb.innerHTML = '<i></i>';
    Mo.bar(pb.firstChild, done ? 100 : Math.round(b.pct * 100), 'sp:' + b.id);
    sp.append(pb);
  }
  let lpT = null, lpFired = false;
  const longAct = () => {
    if (shelfSelectMode) toggleShelfSelect(sp._book.id);
    else openBookAct(sp._book);
  };
  sp.addEventListener('touchstart', () => { lpFired = false; lpT = setTimeout(() => { lpFired = true; longAct(); }, gp.longPressMs); }, { passive: true });
  sp.addEventListener('touchmove', () => clearTimeout(lpT), { passive: true });
  sp.addEventListener('touchend', () => clearTimeout(lpT), { passive: true });
  sp.oncontextmenu = e => { e.preventDefault(); longAct(); };
  sp.onclick = () => { if (lpFired) { lpFired = false; return; } if (shelfSelectMode) toggleShelfSelect(b.id); else openBook(b.id); };
  sp.dataset.fk = b.id;
  sp._book = b;
  return sp;
}
let doneArchOpen = false;
function buildCoverCard(b) {
  const el = document.createElement('div'); el.className = 'shelf-b';
  el.dataset.fk = b.id; el._book = b;
  paintShelfSelection(el, b.id);
  const sample = isSampleBook(b);
  const cv = coverEl(b);
  const orb = document.createElement('button'); orb.className = 'cv-act orb'; orb.setAttribute('aria-label', "BookOrbit'e gönder"); orb.title = "BookOrbit'e gönder"; orb.innerHTML = ic('upload');
  orb.onclick = e => { e.stopPropagation(); sendBookToOrbit(b.id); };
  orb.hidden = sample;
  const del = document.createElement('button'); del.className = 'cv-act del'; del.setAttribute('aria-label', 'Kitabı sil'); del.title = 'Kitabı sil'; del.innerHTML = ic('trash');
  del.onclick = e => { e.stopPropagation(); removeBook(b.id); };
  cv.append(orb, del);
  if (sample) {
    const sb = document.createElement('span'); sb.className = 'cv-sample'; sb.textContent = 'Örnek'; sb.title = 'Örnek kitap';
    cv.append(sb);
  } else if (b.series || b.seriesIndex) {
    const sb = document.createElement('span'); sb.className = 'cv-ser';
    sb.textContent = b.seriesIndex ? ('#' + b.seriesIndex) : (b.series || '').slice(0, 10);
    cv.append(sb);
  }
  if (isBookTranslated(b)) {
    const trb = document.createElement('span'); trb.className = 'cv-tr';
    const ol = (b.originLang || '').trim().toUpperCase();
    trb.textContent = ol ? `${ol}→TR` : 'Çeviri';
    trb.title = b.originTitle ? `Çeviri · Orijinal: ${b.originTitle}` : 'Çeviri kitap';
    cv.append(trb);
  }
  const done = isBookDone(b);
  if (done || b.pct > 0) {
    const pb = document.createElement('div'); pb.className = 'cv-p' + (done ? ' done' : ''); pb.innerHTML = '<i></i>'; Mo.bar(pb.firstChild, done ? 100 : Math.round(b.pct * 100), 'cv:' + b.id); cv.append(pb);
    const pc = document.createElement('span'); pc.className = 'cv-pct' + (done ? ' done' : ''); pc.textContent = done ? 'Bitti ✓' : ('%' + Math.round(b.pct * 100)); cv.append(pc);
  }
  el.append(cv);
  const t = document.createElement('div'); t.className = 'st'; t.textContent = b.title;
  const a = document.createElement('div'); a.className = 'sa'; a.textContent = [b.readSec ? fmtDur(b.readSec) : '', b.author || (b.pct ? '%' + Math.round(b.pct * 100) : '')].filter(Boolean).join(' · ');
  el.append(t, a);
  let lpT = null, lpFired = false;
  const longAct = () => {
    if (shelfSelectMode) toggleShelfSelect(el._book.id);
    else openBookAct(el._book);
  };
  el.addEventListener('touchstart', e => {
    if (e.target && e.target.closest && e.target.closest('.cv-act')) return;
    lpFired = false;
    lpT = setTimeout(() => { lpFired = true; longAct(); }, gp.longPressMs);
  }, { passive: true });
  el.addEventListener('touchmove', () => clearTimeout(lpT), { passive: true });
  el.addEventListener('touchend', () => clearTimeout(lpT), { passive: true });
  el.oncontextmenu = e => { e.preventDefault(); longAct(); };
  el.onclick = () => { if (lpFired) { lpFired = false; return; } if (shelfSelectMode) toggleShelfSelect(b.id); else openBook(b.id); };
  return el;
}
const divSpec = (key, sig, cls, extra) => ({ key, sig, make: () => { const d = document.createElement('div'); d.className = cls; return d; }, ...extra });
const noteSpec = (key, cls, text) => ({ key, sig: text, make: () => { const p = document.createElement('p'); p.className = cls; p.textContent = text; return p; } });
const coverSpec = b => ({ key: 'c:' + b.id, sig: shelfBookSig(b), make: () => buildCoverCard(b), update: el => { el._book = b; paintShelfSelection(el, b.id); } });
// Kitap listesini anahtarlı güncelle; kitap eklendi/silindiyse kartlar FLIP ile kayar
function drawBooks(box, specs) {
  const all = homeBooks.map(b => b.id).sort().join();
  const changed = box._ids !== undefined && box._ids !== all;
  box._ids = all;
  if (changed) Mo.flip(box, () => Mo.patch(box, specs));
  else Mo.patch(box, specs);
}
function bookSpecs(books, group, wrapGrid = false) {
  if (homeView === 'spine') {
    const sort = $('#hSort') ? $('#hSort').value : (gp.homeSort || 'recent');
    const grouped = window.VarakShelfCore
      ? window.VarakShelfCore.groupSpineBooks(books, sort)
      : books.slice();
    const perRack = 6, racks = [];
    for (let i = 0; i < grouped.length; i += perRack) racks.push(rackSpec(group, i / perRack, grouped.slice(i, i + perRack)));
    return racks;
  }
  const cards = books.map(coverSpec);
  return wrapGrid ? [divSpec('grid:' + group, 'g', 'doneCoverGrid', { children: cards })] : cards;
}
function yearlyDoneSpecs(doneBooks) {
  const byYear = new Map(), specs = [];
  const sorted = [...doneBooks].sort((a, b) => (b.finishedAt || b.last || b.added || 0) - (a.finishedAt || a.last || a.added || 0));
  for (const b of sorted) {
    const y = new Date(b.finishedAt || b.last || b.added || Date.now()).getFullYear();
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(b);
  }
  for (const y of [...byYear.keys()].sort((a, b) => b - a)) {
    const grp = byYear.get(y);
    specs.push({ key: 'year:' + y, sig: String(grp.length), make: () => {
      const yh = document.createElement('div'); yh.className = 'doneYearHead';
      yh.innerHTML = `<span>${y}</span><small>${grp.length} kitap</small>`;
      return yh;
    } }, ...bookSpecs(grp, 'done' + y, true));
  }
  return specs;
}
let libDrawerOpen = false;
function syncSortControls() {
  const sortEl = $('#hSort');
  if (sortEl && gp.homeSort) sortEl.value = gp.homeSort;
  const dirEl = $('#hSortDir');
  if (dirEl) {
    const dir = gp.homeSortDir === 'asc' ? 'asc' : 'desc';
    dirEl.textContent = dir === 'asc' ? '↑' : '↓';
    const lab = dir === 'asc' ? 'Artan sıralama' : 'Azalan sıralama';
    dirEl.setAttribute('aria-label', lab);
    dirEl.setAttribute('aria-pressed', String(dir === 'asc'));
    dirEl.title = lab;
  }
}
function populateShelfFilterSelects() {
  const serEl = $('#hSeriesFilter');
  const genEl = $('#hGenreFilter');
  if (!serEl && !genEl) return;
  const facets = window.VarakShelfCore
    ? window.VarakShelfCore.collectShelfFacets(homeBooks, { status: homeStatus, isTranslated: isBookTranslated })
    : { series: [], genres: [] };
  const fillSelect = (el, emptyLabel, values, currentVal) => {
    if (!el) return '';
    el.innerHTML = '';
    const opt0 = document.createElement('option');
    opt0.value = '';
    opt0.textContent = emptyLabel;
    el.append(opt0);
    const list = values.slice();
    if (currentVal && !list.some(v => v.toLocaleLowerCase('tr') === currentVal.toLocaleLowerCase('tr'))) {
      list.unshift(currentVal);
    }
    for (const val of list) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = val;
      el.append(o);
    }
    el.value = currentVal || '';
    el.disabled = !list.length;
    return el.value;
  };
  homeSeriesFilter = fillSelect(serEl, 'Tüm seriler', facets.series, homeSeriesFilter);
  homeGenreFilter = fillSelect(genEl, 'Tüm türler', facets.genres, homeGenreFilter);
}
function clearAllShelfFilters() {
  homeStatus = 'all';
  homeSeriesFilter = '';
  homeGenreFilter = '';
  homeAuthorFilter = '';
  if ($('#hFilter')) $('#hFilter').value = '';
  $$('#hTabs button').forEach(x => {
    const on = x.dataset.st === 'all';
    x.classList.toggle('on', on);
    x.setAttribute('aria-pressed', String(on));
  });
  renderShelf();
}
function renderActiveFilterChips(isCol) {
  const bar = $('#libActiveFilters');
  if (!bar) return;
  bar.innerHTML = '';
  if (isCol || !homeBooks.length) { bar.hidden = true; return; }
  const q = ($('#hFilter')?.value || '').trim();
  const chips = [];
  const statusLabels = { reading: 'Okunuyor', unread: 'Okunacak', done: 'Bitirildi', translated: 'Çeviri' };
  if (homeStatus !== 'all') {
    chips.push({
      label: statusLabels[homeStatus] || homeStatus,
      onClear: () => {
        homeStatus = 'all';
        $$('#hTabs button').forEach(x => {
          const on = x.dataset.st === 'all';
          x.classList.toggle('on', on);
          x.setAttribute('aria-pressed', String(on));
        });
        renderShelf();
      },
    });
  }
  if (homeSeriesFilter) {
    chips.push({ label: `Seri: ${homeSeriesFilter}`, onClear: () => { homeSeriesFilter = ''; renderShelf(); } });
  }
  if (homeGenreFilter) {
    chips.push({ label: `Tür: ${homeGenreFilter}`, onClear: () => { homeGenreFilter = ''; renderShelf(); } });
  }
  if (homeAuthorFilter) {
    chips.push({ label: `Yazar: ${homeAuthorFilter}`, onClear: () => { homeAuthorFilter = ''; renderShelf(); } });
  }
  if (q) {
    chips.push({ label: `Ara: "${q}"`, onClear: () => { if ($('#hFilter')) $('#hFilter').value = ''; renderShelf(); } });
  }
  if (!chips.length) { bar.hidden = true; return; }
  for (const ch of chips) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'libChip';
    const txt = document.createElement('span');
    txt.textContent = ch.label;
    const x = document.createElement('b');
    x.textContent = '×';
    b.append(txt, x);
    b.onclick = ch.onClear;
    bar.append(b);
  }
  const clr = document.createElement('button');
  clr.type = 'button';
  clr.id = 'btnLibClearFilters';
  clr.className = 'libChipClear';
  clr.textContent = 'Temizle';
  clr.onclick = clearAllShelfFilters;
  bar.append(clr);
  bar.hidden = false;
}
function ensureShelfSelectUi() {
  const pane = $('#paneLib');
  const acts = $('#hShelfHead .libTopActs');
  if (acts && !$('#btnShelfSelect')) {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'btnShelfSelect'; btn.className = 'libGhostBtn';
    btn.textContent = 'Seç'; btn.setAttribute('aria-pressed', 'false');
    btn.onclick = () => { if (shelfSelectMode) exitShelfSelect(); else enterShelfSelect(); };
    acts.insertBefore(btn, acts.firstChild);
  }
  if (pane && !$('#shelfSelectBar')) {
    const bar = document.createElement('div');
    bar.id = 'shelfSelectBar'; bar.className = 'libBar'; bar.hidden = true;
    const count = document.createElement('span');
    count.id = 'shelfSelectCount'; count.setAttribute('role', 'status'); count.style.fontVariantNumeric = 'tabular-nums';
    bar.append(count);
    for (const [id, label] of [['shelfBulkTodo', 'Okunacak'], ['shelfBulkReading', 'Okunuyor'], ['shelfBulkDone', 'Bitirildi'], ['shelfSelectCancel', 'Vazgeç']]) {
      const b = document.createElement('button');
      b.type = 'button'; b.id = id; b.className = 'libGhostBtn'; b.textContent = label;
      bar.append(b);
    }
    const shelf = $('#hShelf');
    if (shelf) pane.insertBefore(bar, shelf); else pane.append(bar);
  }
  for (const [id, run] of [
    ['#shelfBulkTodo', () => applyBulkShelfStatus('todo')],
    ['#shelfBulkReading', () => applyBulkShelfStatus('reading')],
    ['#shelfBulkDone', () => applyBulkShelfStatus('done')],
    ['#shelfSelectCancel', exitShelfSelect],
  ]) {
    const el = $(id);
    if (el && !el.dataset.shelfBound) { el.dataset.shelfBound = '1'; el.onclick = run; }
  }
}
function updateShelfSelectUi() {
  const bar = $('#shelfSelectBar');
  if (bar) bar.hidden = !shelfSelectMode;
  const trigger = $('#btnShelfSelect');
  if (trigger) {
    trigger.textContent = shelfSelectMode ? 'Bitti' : 'Seç';
    trigger.setAttribute('aria-pressed', String(shelfSelectMode));
    trigger.classList.toggle('on', shelfSelectMode);
  }
  const count = $('#shelfSelectCount');
  if (count) count.textContent = shelfSelectMode ? `${shelfSelected.size} seçili` : '';
  for (const id of ['#shelfBulkTodo', '#shelfBulkReading', '#shelfBulkDone']) {
    const b = $(id);
    if (b) { b.disabled = !shelfSelected.size; b.setAttribute('aria-disabled', String(!shelfSelected.size)); }
  }
}
function enterShelfSelect(ids) {
  shelfSelectMode = true;
  shelfSelected = new Set(window.VarakShelfCore && VarakShelfCore.selectAll ? VarakShelfCore.selectAll(ids || []) : (ids || []));
  renderShelf();
}
function exitShelfSelect() {
  shelfSelectMode = false;
  shelfSelected = new Set();
  renderShelf();
}
function toggleShelfSelect(id) {
  if (!shelfSelectMode) return;
  const next = window.VarakShelfCore && VarakShelfCore.toggle
    ? VarakShelfCore.toggle([...shelfSelected], id)
    : (shelfSelected.has(id) ? [...shelfSelected].filter(x => x !== id) : [...shelfSelected, id]);
  shelfSelected = new Set(next);
  updateShelfSelectUi();
  renderShelf();
}
async function applyBulkShelfStatus(status) {
  if (!shelfSelected.size) return;
  const plan = window.VarakShelfCore && window.VarakShelfCore.bulkStatusPlan
    ? window.VarakShelfCore.bulkStatusPlan(homeBooks, [...shelfSelected], status)
    : null;
  if (!plan || !plan.changes.length) return;
  const now = Date.now(), snaps = new Map();
  for (const change of plan.changes) {
    const book = homeBooks.find(b => b.id === change.id);
    if (!book) continue;
    const snap = window.VarakConfirmUndo ? window.VarakConfirmUndo.snapshotBookShelf(book) : null;
    if (snap) snaps.set(book.id, snap);
    Object.assign(book, change.patch);
    if (book.done) { VarakSync.stampPosition(book, { pct: 1 }, now); book.pct = 1; }
    await DB.put('books', book);
    if (cur && cur.id === book.id) Object.assign(cur, { done: book.done, finishedAt: book.finishedAt, pct: book.pct, posAt: book.posAt });
  }
  const labels = { todo: 'Okunacak', reading: 'Okunuyor', done: 'Bitirildi' };
  shelfSelectMode = false;
  shelfSelected = new Set();
  if (snaps.size && pendingDel) {
    pendingDel.add('book:shelf:bulk:' + now, {
      label: `${snaps.size} kitap güncellendi`,
      undoLabel: 'Toplu durum değişikliğini geri al',
      hideKey: false,
      commit: () => {},
      undo: async () => {
        for (const [id, snap] of snaps) {
          const fresh = await DB.get('books', id);
          if (!fresh) continue;
          window.VarakConfirmUndo.restoreBookShelf(fresh, snap);
          await DB.put('books', fresh);
          if (cur && cur.id === id) window.VarakConfirmUndo.restoreBookShelf(cur, snap);
        }
        await refreshBooks();
        toast('Önceki raf durumları geri yüklendi');
      },
    });
  }
  if (cur) paintFootStat();
  await refreshBooks();
  toast(`Seçilen kitaplar: ${labels[plan.status] || labels.todo}`);
}

function renderShelf() {
  const shelf = $('#hShelf');
  const isCol = homeView === 'collections';
  if (shelfSelected.size) {
    const valid = new Set(homeBooks.map(b => b.id));
    for (const id of [...shelfSelected]) if (!valid.has(id)) shelfSelected.delete(id);
  } else if (shelfSelectMode) shelfSelectMode = false;
  ensureShelfSelectUi();
  updateShelfSelectUi();
  if ($('#libCount')) $('#libCount').textContent = homeBooks.length ? String(homeBooks.length) : '';
  if ($('#colWrap')) $('#colWrap').hidden = !isCol;
  $('#hShelf').hidden = isCol;
  const qRaw = ($('#hFilter')?.value || '').trim();
  const hasDrawerFilter = !!(qRaw || homeSeriesFilter || homeGenreFilter || homeAuthorFilter);
  if ($('#libBar')) $('#libBar').hidden = isCol || !homeBooks.length;
  if ($('#libToolsDrawer')) $('#libToolsDrawer').hidden = isCol || !homeBooks.length || !libDrawerOpen;
  if ($('#btnLibSearch')) {
    $('#btnLibSearch').hidden = isCol || !homeBooks.length;
    $('#btnLibSearch').classList.toggle('on', libDrawerOpen || hasDrawerFilter);
    $('#btnLibSearch').classList.toggle('hasDot', !libDrawerOpen && hasDrawerFilter);
    $('#btnLibSearch').setAttribute('aria-expanded', String(!!libDrawerOpen));
  }
  $('#hTabs').hidden = isCol || !homeBooks.length;
  $('#hFilter').hidden = isCol || !homeBooks.length;
  const doneTotal = homeBooks.filter(b => !isBookTranslated(b) && isBookDone(b)).length;
  const doneTabBtn = $('#hTabs button[data-st="done"]');
  if (doneTabBtn) doneTabBtn.textContent = doneTotal ? `Bitirildi (${doneTotal})` : 'Bitirildi';
  const trTotal = homeBooks.filter(isBookTranslated).length;
  const trTabBtn = $('#hTabs button[data-st="translated"]');
  if (trTabBtn) trTabBtn.textContent = trTotal ? `Çeviri (${trTotal})` : 'Çeviri';
  syncSortControls();
  populateShelfFilterSelects();
  renderActiveFilterChips(isCol);
  if (isCol) { renderCollections(); return; }
  shelf.classList.toggle('spineMode', homeView === 'spine');
  if (!homeBooks.length) {
    const offerSample = shouldOfferSampleBook();
    drawBooks(shelf, [{ key: 'lib-empty', sig: offerSample ? 'sample' : 'plain', make: () => buildEmptyLibraryCard({ withIds: false, offerSample }) }]);
    return;
  }
  const sort = $('#hSort') ? $('#hSort').value : (gp.homeSort || 'recent');
  const dir = gp.homeSortDir === 'asc' ? 'asc' : 'desc';
  let list = window.VarakShelfCore
    ? window.VarakShelfCore.filterShelfBooks(homeBooks, {
      query: qRaw,
      status: homeStatus,
      series: homeSeriesFilter,
      genre: homeGenreFilter,
      author: homeAuthorFilter,
      isDone: isBookDone,
      isTranslated: isBookTranslated,
    })
    : homeBooks.slice();
  list = window.VarakShelfCore
    ? window.VarakShelfCore.sortShelfBooks(list, { sort, dir, isDone: isBookDone })
    : list;
  if (!list.length) { drawBooks(shelf, [noteSpec('empty', 'note', 'Eşleşen kitap yok.')]); return; }
  if (homeStatus === 'done') {
    drawBooks(shelf, [divSpec('doneBody', 'd', 'doneArchBody', { children: yearlyDoneSpecs(list) })]);
    return;
  }
  if (homeStatus === 'all') {
    const activeList = list.filter(b => !isBookDone(b));
    const doneList = list.filter(b => isBookDone(b));
    const specs = [];
    if (activeList.length) specs.push(...bookSpecs(activeList, 'active'));
    else if (doneList.length) specs.push(noteSpec('doneAll', 'note doneAllNote', 'Aktif kitap yok — tüm kitaplar bitirildi ✓'));
    if (doneList.length) {
      const head = { key: 'archHead', sig: doneList.length + ':' + doneArchOpen, make: () => {
        const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'doneArchHead';
        btn.setAttribute('aria-expanded', String(doneArchOpen));
        btn.innerHTML = `<span class="doneArchBadge">✓</span><b>Bitirilenler</b><span class="doneArchCnt">${doneList.length} kitap</span><span class="doneArchChev">${doneArchOpen ? '▴' : '▾'}</span>`;
        btn.onclick = () => { doneArchOpen = !doneArchOpen; renderShelf(); };
        return btn;
      } };
      const kids = [head];
      if (doneArchOpen) kids.push(divSpec('archBody', 'b', 'doneArchBody', { children: yearlyDoneSpecs(doneList) }));
      specs.push(divSpec('arch', String(doneArchOpen), 'doneArch' + (doneArchOpen ? ' open' : ''), { children: kids }));
    }
    drawBooks(shelf, specs);
    return;
  }
  drawBooks(shelf, bookSpecs(list, 'flat'));
}
if ($('#btnLibSearch')) $('#btnLibSearch').onclick = () => {
  libDrawerOpen = !libDrawerOpen;
  renderShelf();
  if (libDrawerOpen && $('#hFilter')) setTimeout(() => $('#hFilter').focus(), 40);
};
$$('#hTabs button').forEach(b => (b.onclick = () => {
  homeStatus = b.dataset.st;
  $$('#hTabs button').forEach(x => {
    const on = x === b;
    x.classList.toggle('on', on);
    x.setAttribute('aria-pressed', String(on));
  });
  renderShelf();
}));
$('#hSort').onchange = () => {
  gp.homeSort = $('#hSort').value;
  gp.homeSortDir = window.VarakShelfCore ? window.VarakShelfCore.defaultSortDir(gp.homeSort) : 'desc';
  savePrefs();
  renderShelf();
};
if ($('#hSortDir')) $('#hSortDir').onclick = () => {
  gp.homeSortDir = gp.homeSortDir === 'asc' ? 'desc' : 'asc';
  savePrefs();
  renderShelf();
};
if ($('#hSeriesFilter')) $('#hSeriesFilter').onchange = () => {
  homeSeriesFilter = $('#hSeriesFilter').value;
  renderShelf();
};
if ($('#hGenreFilter')) $('#hGenreFilter').onchange = () => {
  homeGenreFilter = $('#hGenreFilter').value;
  renderShelf();
};
$('#hFilter').oninput = renderShelf;
$('#hAll').onclick = () => openDrawer('books');
if ($('#hServer')) $('#hServer').onclick = () => switchHomePane('orbit');
function openPdfModal() {
  closeDrawer();
  pdfSourceFile = null;
  updatePdfSourceUi();
  const savedJob = loadJ('varak.pdfJob', null);
  if (savedJob && savedJob.jid) {
    $('#pdfProg').hidden = false; $('#pdfPick').disabled = true; $('#pdfCancel').hidden = false; $('#pdfBg').hidden = false;
    openModal('#mPdf'); pollPdfJob(savedJob); return;
  }
  $('#pdfProg').hidden = true; $('#pdfPick').disabled = false; $('#pdfCancel').hidden = true; $('#pdfBg').hidden = true; openModal('#mPdf');
}

/* ---------- PDF → epub (VPS dönüştürücü) ---------- */
let pdfAbort = false, pdfPolling = false;
if ($('#pdfSendOrbit')) {
  $('#pdfSendOrbit').checked = !!gp.pdfSendOrbit;
  $('#pdfSendOrbit').onchange = e => {
    gp.pdfSendOrbit = e.target.checked;
    localStorage.setItem('varak.prefs', JSON.stringify(gp));
    localStorage.setItem('varak.pdfSendOrbit', e.target.checked ? '1' : '0');
  };
}
$('#pdfPick').onclick = () => $('#pdfFile').click();
$('#pdfFile').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) convertPdf(f); };
$('#pdfCancel').onclick = () => {
  pdfAbort = true; pdfPolling = false; localStorage.removeItem('varak.pdfJob');
  $('#pdfProg').hidden = true; $('#pdfPick').disabled = false; $('#pdfCancel').hidden = true; $('#pdfBg').hidden = true; $('#pdfFloat').hidden = true;
  toast('Dönüştürme iptal edildi');
};
$('#pdfBg').onclick = () => {
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  closeModals();
  $('#pdfFloat').hidden = false;
  toast('Arka planda çevriliyor, bitince bildirim gelecek', 3000);
};
$('#pdfFloat').onclick = () => {
  const savedJob = loadJ('varak.pdfJob', null);
  $('#pdfProg').hidden = false; $('#pdfPick').disabled = true; $('#pdfCancel').hidden = false; $('#pdfBg').hidden = false;
  openModal('#mPdf');
  if (savedJob && savedJob.jid && !pdfPolling) pollPdfJob(savedJob);
};
function notifyBookAdded(title) {
  toast('Yeni kitabınız eklendi: ' + title, 5000);
  if (window.VarakNative && window.VarakNative.notifyLibrary) {
    try { window.VarakNative.notifyLibrary('Varak — Yeni kitabınız eklendi', title); return; } catch {}
  }
  if ('Notification' in window && Notification.permission === 'granted') {
    try { new Notification('Varak — Yeni kitabınız eklendi', { body: title, icon: 'icon-192.png', badge: 'icon-badge.png' }); } catch {}
  }
}
const pdfAuth = () => conn.pdfUser ? { Authorization: 'Basic ' + btoaUtf8(conn.pdfUser + ':' + conn.pdfPass) } : {};
let pdfTarget = 'generic', pdfSourceFile = null;
function setPdfTarget(t) {
  pdfTarget = t || 'generic';
  const isXtc = pdfTarget === 'xtch' || pdfTarget === 'xtc';
  $$('#pdfTargets button').forEach(b => {
    const on = b.dataset.t === pdfTarget;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
  });
  if ($('#pdfXtcOpts')) $('#pdfXtcOpts').hidden = !isXtc;
  if ($('#pdfOrbitWrap')) $('#pdfOrbitWrap').hidden = isXtc;
  if ($('#pdfSaveFile')) $('#pdfSaveFile').checked = pdfTarget !== 'generic' && pdfTarget !== 'translate';
  if ($('#pdfTrOpts')) $('#pdfTrOpts').hidden = pdfTarget !== 'translate';
  if (pdfTarget === 'translate') loadTranslateQuota();
}
async function loadTranslateQuota() {
  const el = $('#pdfQuota'), base = (conn.pdfSvc || '').replace(/\/$/, '');
  if (!el) return;
  if (!base) { el.textContent = 'Kota: dönüştürücü adresi tanımlı değil'; return; }
  el.textContent = 'Kota okunuyor…';
  try {
    const r = await fetch(base + '/api/translate-quota', { headers: pdfAuth() });
    const q = await r.json();
    if (!r.ok || !q.ok) throw new Error('kota');
    const ms = Array.isArray(q.models) ? q.models : [];
    const parts = ms.map(m => `${m.model}: ${m.remaining}/${m.limit}`);
    el.textContent = 'Günlük kota — ' + (parts.join(' · ') || 'bilgi yok') + (q.billing_warning ? ' · Uyarı: ' + q.billing_warning : '');
  } catch { el.textContent = 'Kota bilgisi alınamadı'; }
}
let trQuotaAt = 0;
function loadTranslateQuotaThrottled() {
  if (Date.now() - trQuotaAt < 60000) return;
  trQuotaAt = Date.now(); loadTranslateQuota();
}
function updatePdfSourceUi() {
  const note = $('#pdfSourceNote'), runBtn = $('#pdfRunSource'), pickBtn = $('#pdfPick');
  if (!note || !runBtn) return;
  if (pdfSourceFile) {
    note.innerHTML = '<span></span><button type="button" class="link" style="font-size:12px">Değiştir</button>';
    note.children[0].textContent = 'Seçili kitap: ' + pdfSourceFile.name;
    note.children[1].onclick = () => { pdfSourceFile = null; updatePdfSourceUi(); };
    note.hidden = false; runBtn.hidden = false; pickBtn.hidden = true;
  } else {
    note.hidden = true; runBtn.hidden = true; pickBtn.hidden = false;
  }
}
$$('#pdfTargets button').forEach(b => { b.onclick = () => setPdfTarget(b.dataset.t); });
if ($('#pdfRunSource')) $('#pdfRunSource').onclick = () => { if (pdfSourceFile) convertPdf(pdfSourceFile); };
async function saveOutputBlob(blob, filename, mime = 'application/octet-stream') {
  if (window.VarakNative && window.VarakNative.saveDownload) {
    const b64 = await new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result || '').split(',')[1] || '');
      r.onerror = rej;
      r.readAsDataURL(blob);
    });
    const st = window.VarakNative.saveDownload(b64, filename, mime);
    if (String(st || '').startsWith('ok:')) {
      toast('İndirilenler/Varak klasörüne kaydedildi: ' + filename, 4500);
      return true;
    }
  }
  const u = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = u; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(u), 2000);
  toast('İndirildi: ' + filename, 3500);
  return true;
}
function xhrPost(url, fd, headers, onProg) {
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    x.open('POST', url, true);
    for (const [k, v] of Object.entries(headers || {})) x.setRequestHeader(k, v);
    if (onProg) x.upload.onprogress = e => { if (e.lengthComputable) onProg(e.loaded / e.total); };
    x.onload = () => res({ ok: x.status >= 200 && x.status < 300, status: x.status, url: x.responseURL || '', text: x.responseText });
    x.onerror = () => rej(new TypeError('Ağ hatası'));
    x.send(fd);
  });
}
async function convertPdf(file, force = false) {
  const base = (conn.pdfSvc || '').replace(/\/$/, ''), msg = $('#pdfMsg'), fill = $('#pdfFill'), modes = $('#pdfModes');
  if (!base) { toast('Bağlantı bölümüne dönüştürücü adresini gir', 3200); return { status: 'failed', reason: 'dönüştürücü adresi tanımlı değil' }; }
  pdfAbort = false;
  const target = pdfTarget || 'generic';
  const isTr = target === 'translate';
  const isXtc = target === 'xtch' || target === 'xtc';
  $('#pdfProg').hidden = false; $('#pdfPick').disabled = true; if ($('#pdfRunSource')) $('#pdfRunSource').disabled = true;
  $('#pdfCancel').hidden = false; $('#pdfBg').hidden = isXtc;
  $('#pdfFloat').hidden = false; $('#pdfFloatTxt').textContent = isXtc ? 'Xteink çevriliyor…' : 'Analiz ediliyor…';
  modes.innerHTML = ''; Mo.bar(fill, 8);
  const rawName = file.name || 'kitap.pdf';
  const fname = /\.(pdf|epub|cbz|zip)$/i.test(rawName) ? rawName : rawName + (/epub/i.test(file.type) ? '.epub' : '.pdf');
  const stem = fname.replace(/\.[^.]+$/, '');
  try {
    const buf = await file.arrayBuffer();
    const blob = new Blob([buf], { type: file.type || (/\.epub$/i.test(fname) ? 'application/epub+zip' : 'application/pdf') });
    if (isXtc) {
      msg.textContent = `Xteink (${target.toUpperCase()}) formatına çevriliyor…`;
      const fdX = new FormData();
      fdX.append('f', blob, fname);
      fdX.append('mode', target);
      fdX.append('xtc_device', ($('#pdfXtcDev') && $('#pdfXtcDev').value) || 'x4');
      fdX.append('darkness', ($('#pdfXtcDark') && $('#pdfXtcDark').value) || 'normal');
      fdX.append('title', stem);
      Mo.bar(fill, 35);
      const rx = await fetch(base + '/comic-xtc', { method: 'POST', headers: pdfAuth(), body: fdX });
      if (rx.status === 401) throw new Error('Giriş gerekli (Bağlantı ayarlarından PDF kullanıcı adı/parola gir)');
      if (!rx.ok) throw new Error('Xteink dönüşümü başarısız (' + rx.status + ')');
      Mo.bar(fill, 90); msg.textContent = 'Dosya kaydediliyor…';
      const outBlob = await rx.blob();
      const outName = stem + '.' + target;
      await saveOutputBlob(outBlob, outName, 'application/octet-stream');
      Mo.bar(fill, 100); msg.textContent = 'Hazır: ' + outName;
      $('#pdfPick').disabled = false; if ($('#pdfRunSource')) $('#pdfRunSource').disabled = false;
      $('#pdfCancel').hidden = true; $('#pdfBg').hidden = true; $('#pdfFloat').hidden = true;
      pdfSourceFile = null; updatePdfSourceUi();
      return { status: 'done' };
    }
    msg.textContent = 'Otomatik analiz için yükleniyor…';
    const fdA = new FormData();
    fdA.append('f', blob, fname);
    const ra = await xhrPost(base + '/analiz', fdA, pdfAuth(), p => { Mo.bar(fill, Math.max(5, Math.round(p * 10))); });
    let a = {}; try { a = JSON.parse(ra.text); } catch {}
    if (ra.status === 401) throw new Error('Giriş gerekli (Bağlantı ayarlarından PDF kullanıcı adı/parola gir)');
    if (!ra.ok || !a.ok) throw new Error(a.error || 'Analiz başarısız (' + ra.status + ')');
    if (Array.isArray(a.active_modes)) {
      for (const m of a.active_modes) { const sp = document.createElement('span'); sp.textContent = '✓ ' + m; modes.append(sp); }
    }
    if (isTr && a.is_foreign === false) {
      Mo.bar(fill, 100); modes.innerHTML = '';
      msg.textContent = `Bu kitap zaten Türkçe görünüyor (${a.source_lang_label || a.lang || 'tr'}); çeviri gerekmiyor.`;
      $('#pdfPick').disabled = false; if ($('#pdfRunSource')) $('#pdfRunSource').disabled = false;
      $('#pdfCancel').hidden = true; $('#pdfBg').hidden = true; $('#pdfFloat').hidden = true;
      return { status: 'skipped', reason: 'kitap zaten Türkçe' };
    }
    if (isTr && a.est_translate_minutes) modes.append(Object.assign(document.createElement('span'), { textContent: `~${a.est_translate_minutes} dk · ${a.est_translate_chunks || '?'} parça` }));
    if (a.bookorbit_exists && !force && target === 'generic') {
      Mo.bar(fill, 100);
      const matchTxt = a.bookorbit_match || [a.author, a.title].filter(Boolean).join(' — ') || fname;
      msg.textContent = `Bu kitap BookOrbit kütüphanesinde zaten mevcut (${matchTxt}). İkinci kez çevrilmedi.`;
      modes.innerHTML = '';
      const bOrb = document.createElement('button');
      bOrb.type = 'button'; bOrb.className = 'primary'; bOrb.style.cssText = 'padding:8px 14px;font-size:13px;border-radius:10px';
      bOrb.textContent = "BookOrbit'te aç";
      bOrb.onclick = () => { closeModals(); switchHomePane('orbit'); openOrbitSub('orbit'); if ($('#orbFilter') && a.title) { $('#orbFilter').value = a.title; srvRender(); } };
      const bForce = document.createElement('button');
      bForce.type = 'button'; bForce.className = 'outline'; bForce.style.cssText = 'padding:8px 14px;font-size:13px;border-radius:10px';
      bForce.textContent = 'Yine de çevir';
      bForce.onclick = () => convertPdf(file, true);
      modes.append(bOrb, bForce);
      $('#pdfPick').disabled = false; if ($('#pdfRunSource')) $('#pdfRunSource').disabled = false;
      $('#pdfCancel').hidden = true; $('#pdfBg').hidden = true; $('#pdfFloat').hidden = true;
      toast("Bu kitap BookOrbit'te zaten mevcut", 3500);
      return { status: 'needs-action', reason: 'kitap BookOrbit’te zaten var' };
    }
    Mo.bar(fill, 12); msg.textContent = 'Otomatik modlar seçildi, dönüştürme başlatılıyor…';
    const fd = new FormData();
    if (a.token) fd.append('staged_token', a.token);
    else fd.append('f', blob, fname);
    fd.append('device', isTr ? 'generic' : target);
    if (isTr) {
      fd.append('translate_tr', '1');
      const tm = $('#pdfTrModel') && $('#pdfTrModel').value;
      if (tm) fd.append('translate_model', tm);
    }
    if (force) fd.append('force', '1');
    if (target === 'kobo') fd.append('kepub', '1');
    if (a.title) fd.append('title', a.title);
    if (a.author) fd.append('author', a.author);
    if (a.lang) fd.append('lang', a.lang);
    if (a.ocr) fd.append('ocr', '1');
    if (a.fix_ocr) fd.append('fix_ocr', '1');
    if (a.hyphenate) fd.append('hyphenate', '1');
    const r = await xhrPost(base + '/convert', fd, { ...pdfAuth(), Accept: 'application/json' });
    let cj = {}; try { cj = JSON.parse(r.text); } catch {}
    if (r.status === 409) throw new Error(cj.error || `Bu kitap BookOrbit'te zaten mevcut (${cj.bookorbit_match || a.title || ''})`);
    if (r.status === 429) throw new Error('Sunucu kuyruğu dolu, biraz sonra tekrar dene');
    const m = cj.jid ? [null, cj.jid] : r.url.match(/\/is\/([A-Za-z0-9]+)/);
    if (!r.ok || !m) throw new Error(cj.error || 'İş başlatılamadı (' + r.status + ')');
    const job = {
      jid: m[1], name: (a.title || fname) + (isTr ? ' (TR)' : ''), base, t0: Date.now(), target: isTr ? 'generic' : target, translate: isTr,
      sendOrbit: !!($('#pdfSendOrbit') && $('#pdfSendOrbit').checked),
      saveFile: !!($('#pdfSaveFile') && $('#pdfSaveFile').checked),
    };
    localStorage.setItem('varak.pdfJob', JSON.stringify(job));
    pdfSourceFile = null; updatePdfSourceUi();
    if (pdfJobsVisible()) refreshPdfJobs();
    return await pollPdfJob(job);
  } catch (e) {
    if (pdfAbort) return { status: 'cancelled' };
    msg.textContent = e instanceof TypeError ? 'Dönüştürücüye ulaşılamadı. Sunucuda CORS izni gerekli.' : 'Hata: ' + e.message;
    $('#pdfPick').disabled = false; if ($('#pdfRunSource')) $('#pdfRunSource').disabled = false;
    $('#pdfCancel').hidden = true; $('#pdfBg').hidden = true; $('#pdfFloat').hidden = true;
    return { status: 'failed', reason: e.message || 'dönüştürme hatası' };
  }
}
const forgetPdfJob = jid => { if (loadJ('varak.pdfJob', {}).jid === jid) localStorage.removeItem('varak.pdfJob'); };
const pdfGet = async (base, jid) => {
  const r = await fetch(base + '/api/is/' + encodeURIComponent(jid), { headers: pdfAuth(), cache: 'no-store' });
  return { status: r.status, body: await r.json().catch(() => null) };
};
async function pollPdfJob(job) {
  if (pdfPolling === job.jid) return { status: 'busy', reason: 'bu PDF işi zaten sürüyor' };
  pdfPolling = job.jid;
  const msg = $('#pdfMsg'), fill = $('#pdfFill'), ft = $('#pdfFloatTxt');
  pdfAbort = false;
  $('#pdfFloat').hidden = false;
  const stopped = () => pdfAbort || pdfPolling !== job.jid;
  // Takip biter (iş durdu ya da sürdürülemiyor): dosya seçimi yeniden açılır.
  const idle = text => {
    msg.textContent = text;
    $('#pdfPick').disabled = false; if ($('#pdfRunSource')) $('#pdfRunSource').disabled = false;
    $('#pdfCancel').hidden = true; $('#pdfBg').hidden = true; $('#pdfFloat').hidden = true;
  };
  try {
    const end = await VarakPdfJobs.follow({
      get: () => pdfGet(job.base, job.jid),
      wait: sleep,
      stopped,
      onOffline: () => { msg.textContent = 'Sunucuya ulaşılamıyor. Çeviri sunucuda sürüyor; bağlantı gelince devam edilecek.'; ft.textContent = 'Bağlantı bekleniyor…'; },
      onTick: d => {
        const v = VarakPdfJobs.view(d);
        if (v.pct !== null) Mo.bar(fill, Math.max(5, v.pct));
        msg.textContent = v.stage + '…' + (v.count ? ` ${v.count}` : '') + (d.eta_sec ? ` · ~${fmtDur(d.eta_sec)}` : '') + (v.reason ? ' · ' + v.reason : '');
        ft.textContent = (d.asama === 'ceviri' ? 'Çeviri' : v.stage) + (v.pct !== null ? `… %${v.pct}` : '…');
        if (d.asama === 'ceviri') loadTranslateQuotaThrottled();
      },
    });
    if (end.kind === 'stopped') return { status: 'cancelled' };
    if (end.kind === 'auth') { idle('Giriş gerekli. Bağlantı ayarlarından PDF kullanıcı adı ve parolasını gir.'); return { status: 'needs-action', reason: 'PDF sunucusu giriş istiyor' }; }
    if (end.kind === 'gone') { forgetPdfJob(job.jid); idle('Bu iş artık sunucuda yok.'); return { status: 'failed', reason: 'sunucu işi bulamadı' }; }
    const d = end.d;
    if (d.durum !== 'bitti') {
      const v = VarakPdfJobs.view(d);
      idle(d.durum === 'iptal' ? 'İş iptal edildi.' : v.reason);
      if (!v.canResume || !job.translate) {
        forgetPdfJob(job.jid);
        return { status: d.durum === 'iptal' ? 'cancelled' : 'failed', reason: v.reason || 'PDF işi tamamlanamadı' };
      }
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'primary'; b.style.cssText = 'padding:8px 14px;font-size:13px;border-radius:10px';
      b.textContent = 'Çeviriye devam et';
      b.onclick = async () => {
        b.disabled = true;
        try {
          await resumePdfJob(job.base, job.jid, $('#pdfTrModel') && $('#pdfTrModel').value);
          $('#pdfModes').innerHTML = '';
          $('#pdfPick').disabled = true; $('#pdfCancel').hidden = false;
          pdfPolling = false; pollPdfJob(job);
        } catch (er) { msg.textContent = 'Hata: ' + er.message; b.disabled = false; }
      };
      $('#pdfModes').innerHTML = ''; $('#pdfModes').append(b);
      return { status: 'needs-action', reason: v.reason || 'çeviriye devam etme kararı gerekiyor' };
    }
    Mo.bar(fill, 100); msg.textContent = 'İndiriliyor…'; ft.textContent = 'İndiriliyor…';
    const epubBlob = await downloadPdfResult(job.base, job.jid);
    const extOut = job.target === 'kobo' ? '.kepub.epub' : '.epub';
    const epubName = job.name.replace(/\.[^.]+$/, '') + extOut;
    const modalWasOpen = Mo.isOpen($('#mPdf'));
    if (job.saveFile) await saveOutputBlob(epubBlob, epubName, 'application/epub+zip');
    let res = null;
    if (!job.target || job.target === 'generic') res = await addPdfResult(epubBlob, epubName, job.name, job.translate);
    forgetPdfJob(job.jid);
    if (modalWasOpen) closeModals();
    $('#pdfFloat').hidden = true; $('#pdfPick').disabled = false; if ($('#pdfRunSource')) $('#pdfRunSource').disabled = false;
    $('#pdfCancel').hidden = true; $('#pdfBg').hidden = true;
    if (job.sendOrbit || ($('#pdfSendOrbit') && $('#pdfSendOrbit').checked)) {
      sendBlobToOrbit(epubBlob, epubName, job.name).catch(() => {});
    }
    if (res && modalWasOpen && !cur) openBook(res.id);
    return { status: 'done' };
  } catch (e) {
    if (stopped()) return { status: 'cancelled' };
    // İş kaydı kalır: uygulama yeniden açılınca ya da karttan tekrar denenir.
    idle('Çeviri hazır ama telefona alınamadı. Atölye > PDF Çevirici kartından "Kitaplığa ekle" de.');
    return { status: 'needs-action', reason: e.message || 'çıktı indirilemedi; iş kaydı korundu' };
  } finally {
    if (pdfPolling === job.jid) pdfPolling = false;
  }
}

async function resumePdfJob(base, jid, model) {
  const fd = new FormData();
  if (model) fd.append('translate_model', model);
  const r = await xhrPost(base + '/devam/' + jid, fd, { ...pdfAuth(), Accept: 'application/json' });
  if (!r.ok) throw new Error('Devam ettirilemedi (' + r.status + ')');
}
async function downloadPdfResult(base, jid) {
  const dl = await fetch(base + '/indir/' + jid, { headers: pdfAuth() });
  if (!dl.ok) throw new Error('İndirilemedi (' + dl.status + ')');
  return dl.blob();
}
async function addPdfResult(blob, filename, title, translated) {
  const res = await importBlob(blob, filename);
  if (translated) homeStatus = 'translated';
  await renderBooks(); if (!cur) await renderHome();
  if (res.dup) toast('Zaten kitaplıkta: ' + title); else notifyBookAdded(title);
  return res;
}

/* ---------- Süren ve son biten işler (liste sunucudan) ---------- */
const PDF_JOB_LIMIT = 6;
let pdfJobs = null, pdfJobsIds = [], pdfJobsErr = '', pdfJobsTimer = 0, pdfJobsGen = 0, pdfJobsListedAt = 0;
const pdfJobsAdded = new Set();
const pdfJobsVisible = () => orbitSub === 'pdf' && !cur && document.visibilityState === 'visible' && !!$('#orbPdfJobs') && !$('#paneOrbit').hidden;
async function refreshPdfJobs(relist = true) {
  clearTimeout(pdfJobsTimer);
  const base = (conn.pdfSvc || '').replace(/\/$/, ''), gen = ++pdfJobsGen;
  if (!base) return;
  try {
    if (relist) {
      const r = await fetch(base + '/', { headers: pdfAuth(), cache: 'no-store' });
      if (!r.ok) throw new Error(r.status === 401 ? 'Giriş gerekli. PDF kullanıcı adı ve parolasını kontrol et.' : '');
      pdfJobsIds = VarakPdfJobs.jobIds(await r.text()).slice(0, PDF_JOB_LIMIT * 2);
      pdfJobsListedAt = Date.now();
    }
    const got = await Promise.all(pdfJobsIds.map(async jid => {
      const r = await pdfGet(base, jid);
      const kind = VarakPdfJobs.classify(r.status, r.body);
      if (kind === 'gone') return null;
      if (kind !== 'ok') throw new Error('');
      return { jid, base, d: r.body, v: VarakPdfJobs.view(r.body) };
    }));
    if (gen !== pdfJobsGen) return;
    const live = got.filter(x => x && x.v.state !== 'cancel');
    const busy = x => x.v.state === 'run' || x.v.state === 'wait';
    pdfJobs = [...live.filter(busy), ...live.filter(x => !busy(x))].slice(0, PDF_JOB_LIMIT);
    pdfJobsErr = '';
  } catch (e) {
    if (gen !== pdfJobsGen) return;
    pdfJobsErr = e instanceof TypeError || !e.message ? 'Sunucuya ulaşılamıyor; tekrar denenecek.' : e.message;
  }
  renderPdfJobs();
  const busy = pdfJobsErr || (pdfJobs || []).some(x => x.v.state === 'run' || x.v.state === 'wait');
  pdfJobsTimer = setTimeout(() => { if (pdfJobsVisible()) refreshPdfJobs(!busy || Date.now() - pdfJobsListedAt > 30000); }, busy ? 5000 : 30000);
}
function renderPdfJobs() {
  const box = $('#orbPdfJobs'); if (!box) return;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
  box.innerHTML = '';
  box.hidden = !pdfJobsErr && !(pdfJobs && pdfJobs.length);
  if (box.hidden) return;
  box.append(el('div', 'orbSecLabel', 'Çevirilerim'));
  if (pdfJobsErr) box.append(el('p', 'note', pdfJobsErr));
  for (const job of pdfJobs || []) {
    const { v, d } = job;
    const row = el('div', 'pdfJob ' + v.state);
    row.append(el('b', '', d.ad), el('small', '', [v.stage, v.count, v.pct === null ? '' : '%' + v.pct].filter(Boolean).join(' · ')));
    if (v.pct !== null) { const bar = el('div', 'pbar'), fill = el('i'); fill.style.transform = `scaleX(${v.pct / 100})`; bar.append(fill); row.append(bar); }
    if (v.reason) row.append(el('p', 'note', v.reason));
    const act = (label, busyLabel, run) => {
      const b = el('button', 'orbPrimaryBtn', label); b.type = 'button';
      b.onclick = async () => {
        b.disabled = true; b.textContent = busyLabel;
        try { await run(); refreshPdfJobs(false); }
        catch { toast(label + ': olmadı, tekrar dene'); b.disabled = false; b.textContent = label; }
      };
      row.append(b);
    };
    if (v.canResume) act('Devam et', 'Başlatılıyor…', () => resumePdfJob(job.base, job.jid));
    if (v.canAdd && pdfJobsAdded.has(job.jid)) row.append(el('span', 'orbMiniTag on', 'Kitaplıkta'));
    else if (v.canAdd) act('Kitaplığa ekle', 'İndiriliyor…', async () => {
      const blob = await downloadPdfResult(job.base, job.jid);
      await addPdfResult(blob, d.ad.replace(/[\/\\]+/g, '_') + '.epub', d.ad, d.translated);
      pdfJobsAdded.add(job.jid);
      forgetPdfJob(job.jid);
    });
    box.append(row);
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  const saved = loadJ('varak.pdfJob', null);
  if (saved && saved.jid && !pdfPolling) pollPdfJob(saved);
  if (pdfJobsVisible()) refreshPdfJobs();
});

function refreshBooks() {
  if ($('#drawer').classList.contains('on')) renderBooks(); // kapalı çekmece açılırken zaten çizilir
  if (homePane === 'stats') showStats($('#paneStatsBody'));
  return renderHome();
}
async function deleteBookNow(id, opts = {}) {
  pendingSampleDeletes.delete(id);
  const existing = opts.wasSample !== undefined ? null : await DB.get('books', id);
  const wasSample = opts.wasSample !== undefined ? Boolean(opts.wasSample) : isSampleBook(existing);
  if (coverCache.has(id)) { URL.revokeObjectURL(coverCache.get(id)); coverCache.delete(id); }
  await DB.del('books', id); await DB.del('files', id);
  if (window.Pace) Pace.onBookDeleted(id);
  for (const s of await DB.all('saved')) if (s.bookId === id) await DB.del('saved', s.id);
  try {
    for (const t of await DB.byIndex('askThreads', 'bookId', id)) await DB.del('askThreads', t.id);
    for (const c of await DB.byIndex('askCatalog', 'bookId', id)) await DB.del('askCatalog', c.id);
    for (const t of await DB.byIndex('listenThreads', 'bookId', id)) await DB.del('listenThreads', t.id);
  } catch {}
  try {
    for (const prefix of ['varak.listenVoices.', 'varak.listenCast.', 'varak.listenRead.', 'varak.listenStoryRead.']) localStorage.removeItem(prefix + id);
  } catch {}
  if (window.VarakAsk && VarakAsk.onBookDeleted) VarakAsk.onBookDeleted(id);
  try { window.VarakListen?.onBookClose?.(); } catch {}
  if (wasSample) {
    if (window.VarakSampleBook) window.VarakSampleBook.markDismissed(localStorage);
    else { try { localStorage.setItem('varak.sampleDismissed', '1'); } catch {} }
    if (!cur) refreshBooks();
  }
}
async function removeBook(id) {
  const m = await DB.get('books', id); if (!m || pendingDel.has('book:' + id)) return;
  const wasSample = isSampleBook(m);
  await Mo.exit($$(`[data-fk="${CSS.escape(id)}"]`));
  const wasLast = localStorage.getItem('varak.last') === id;
  if (wasSample) pendingSampleDeletes.add(id);
  pendingDel.add('book:' + id, {
    label: 'Silindi',
    undoLabel: 'Kitap silmeyi geri al',
    hiddenKeys: ['book:' + id],
    commitOnReplace: true,
    commit: () => deleteBookNow(id, { wasSample }),
    undo: () => {
      pendingSampleDeletes.delete(id);
      if (wasLast) localStorage.setItem('varak.last', id);
      return refreshBooks();
    },
  });
  if (cur && cur.id === id) closeBook();
  if (wasLast) localStorage.removeItem('varak.last');
  await refreshBooks();
}
let drawerLastFocus = null;
function openDrawer(tab = 'toc') {
  const isBooks = tab === 'books';
  const wasOpen = $('#drawer').classList.contains('on');
  if (!wasOpen && document.activeElement instanceof Element && !$('#drawer').contains(document.activeElement)) {
    drawerLastFocus = document.activeElement;
  }
  if ($('#drawerTitle')) $('#drawerTitle').textContent = isBooks ? 'Kitaplık' : ((cur && cur.title) || 'İçindekiler');
  if ($('#tabs')) $('#tabs').hidden = isBooks;
  $('#drawer').setAttribute('aria-hidden', 'false');
  $('#scrim').hidden = false; requestAnimationFrame(() => { $('#scrim').classList.add('on'); $('#drawer').classList.add('on'); if (!wasOpen && $('#btnDrawerClose')) { try { $('#btnDrawerClose').focus({ preventScroll: true }); } catch {} } });
  $$('#tabs button').forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  });
  $('#tabBooks').hidden = !isBooks; $('#tabToc').hidden = tab !== 'toc'; $('#tabSaved').hidden = tab !== 'saved';
  if (isBooks) renderBooks(); if (tab === 'toc') renderToc(); if (tab === 'saved') renderSaved();
}
function closeDrawer() {
  const prev = drawerLastFocus;
  drawerLastFocus = null;
  $('#scrim').classList.remove('on'); $('#drawer').classList.remove('on');
  $('#drawer').setAttribute('aria-hidden', 'true');
  setTimeout(() => { if (!$('#drawer').classList.contains('on')) $('#scrim').hidden = true; }, 240);
  restoreDialogFocus(prev);
}
$('#scrim').onclick = closeDrawer;
if ($('#btnDrawerClose')) $('#btnDrawerClose').onclick = closeDrawer;
$('#btnLib').onclick = () => openDrawer(cur ? 'toc' : 'books');
$$('#tabs button').forEach(b => (b.onclick = () => openDrawer(b.dataset.tab)));
$('#file').onchange = e => { importFiles([...e.target.files]); e.target.value = ''; };

function tocActiveInfo(loc) {
  if (!window.VarakTocCore || typeof VarakTocCore.chapterProgress !== 'function') {
    const curHref = loc && loc.start && loc.start.href ? loc.start.href.split('#')[0] : '';
    const index = curHref ? tocFlat.findIndex(t => t.href.split('#')[0] === curHref) : -1;
    return { index, pct: 0 };
  }
  let sectionIndex = loc && loc.start && Number.isInteger(loc.start.index) ? loc.start.index : null;
  try {
    if (fv && fv.cfiSectionIndex && loc && loc.start && loc.start.cfi) {
      const ci = fv.cfiSectionIndex(loc.start.cfi);
      if (Number.isInteger(ci) && ci >= 0) sectionIndex = ci;
    }
  } catch {}
  let sectionFractions = null;
  try { if (fv && typeof fv.sectionFractions === 'function') sectionFractions = fv.sectionFractions(); } catch {}
  const target = loc ? { ...loc, start: loc.start, index: sectionIndex, tocHref: (loc.tocItem && loc.tocItem.href) || (loc.start && loc.start.href) || '' } : null;
  return VarakTocCore.chapterProgress(tocFlat, target, { sectionIndex, sectionFractions });
}
function appendTocContent(el, label, info, isAct) {
  const txt = document.createElement('span');
  txt.textContent = label;
  el.append(txt);
  if (isAct) {
    const pct = document.createElement('small');
    pct.className = 'tocPct';
    pct.style.fontVariantNumeric = 'tabular-nums';
    pct.textContent = '%' + info.pct;
    el.append(pct);
  }
}
function renderToc() {
  const box = $('#tocList'); box.innerHTML = '';
  if (!cur) { box.innerHTML = '<p class="note">Önce bir kitap aç.</p>'; return; }
  if (!tocFlat.length) { box.innerHTML = '<p class="note">İçindekiler yok.</p>'; return; }
  const loc = fv && fv.currentLocation();
  const info = tocActiveInfo(loc);
  for (let i = 0; i < tocFlat.length; i++) {
    const t = tocFlat[i];
    const el = document.createElement('div');
    const isAct = i === info.index;
    el.className = 'item' + (isAct ? ' act active' : '');
    if (isAct) el.setAttribute('aria-current', 'location');
    appendTocContent(el, t.label, info, isAct);
    el.style.paddingLeft = 8 + t.d * 18 + 'px';
    el.onclick = () => { closeDrawer(); pushJumpBack(); if (fv) fv.goTo(t.href); };
    box.append(el);
  }
}

/* ---------- Yer işaretleri, vurgular & notlar ---------- */
function paint(cfi, color, item) {
  const col = color || P().hlColor || '#e0b84a';
  if (!fv || !cfi || !cfi.startsWith('epubcfi(')) return;
  fv.addAnnotation(cfi, col, item);
}
async function restoreHighlights(session = readerSession.current) {
  const saved = await allSaved();
  if (!session?.active) return;
  for (const s of saved) if (s.bookId === session.id && s.type !== 'mark' && s.type !== 'ask' && s.cfi) paint(s.cfi, s.color, s);
}
async function repaintHighlights() {
  if (!fv || !cur) return;
  fv.clearAnnotations();
  await restoreHighlights();
}
async function marksOnPage(loc) {
  const VF = window.VarakFoliate;
  const book = cur, pct = viewPct();
  const saved = await allSaved();
  if (!book || cur !== book) return [];
  return saved.filter(s => {
    if (s.type !== 'mark' || s.bookId !== book.id) return false;
    if (s.cfi && loc.start.cfi && VF && VF.isCFI(s.cfi) && VF.isCFI(loc.start.cfi)) {
      return VF.compareCFI(s.cfi, loc.start.cfi) === 0;
    }
    return typeof s.pct === 'number' && Math.abs(s.pct - pct) < 0.004;
  });
}
function setPageMarked(on) {
  const marked = !!on;
  const b = $('#btnMark');
  if (b) { b.classList.toggle('on', marked); b.setAttribute('aria-pressed', marked ? 'true' : 'false'); }
  const dm = $('#dockMark');
  if (dm) {
    dm.classList.toggle('on', marked);
    dm.setAttribute('aria-pressed', marked ? 'true' : 'false');
    dm.setAttribute('aria-label', marked ? 'Yer işaretini kaldır' : 'Yer işareti ekle');
  }
  const ear = $('#pageDogEar');
  if (ear) ear.hidden = !marked;
}
async function openQuickNav(tab = 'toc') {
  if (!cur) return;
  const session = readerSession.current;
  const isMarks = tab === 'marks';
  $$('#qnTabs button').forEach(b => {
    const on = b.dataset.qn === tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  });
  if ($('#qnToc')) $('#qnToc').hidden = isMarks;
  if ($('#qnMarks')) $('#qnMarks').hidden = !isMarks;
  const marks = (await allSaved()).filter(s => s.bookId === session.id && s.type === 'mark').sort((a, b) => (a.pct || 0) - (b.pct || 0));
  if (!session.active) return;
  const mBtn = $('#qnTabs button[data-qn="marks"]');
  if (mBtn) mBtn.textContent = marks.length ? `Yer imleri (${marks.length})` : 'Yer imleri';
  const tocBox = $('#qnToc');
  if (tocBox) {
    tocBox.innerHTML = '';
    if (!tocFlat.length) {
      tocBox.innerHTML = '<p class="note">İçindekiler yok.</p>';
    } else {
      const loc = fv && fv.currentLocation();
      const info = tocActiveInfo(loc);
      for (let i = 0; i < tocFlat.length; i++) {
        const t = tocFlat[i];
        const el = document.createElement('button');
        el.type = 'button';
        const isAct = i === info.index;
        el.className = 'item' + (isAct ? ' act active' : '');
        if (isAct) el.setAttribute('aria-current', 'location');
        appendTocContent(el, t.label, info, isAct);
        el.style.paddingLeft = 8 + t.d * 18 + 'px';
        el.onclick = () => { closeModals(); pushJumpBack(); if (fv) fv.goTo(t.href); };
        tocBox.append(el);
      }
    }
  }
  const mBox = $('#qnMarks');
  if (mBox) {
    mBox.innerHTML = '';
    if (!marks.length) {
      mBox.innerHTML = '<p class="note" style="justify-content:flex-start">Henüz yer imi yok. Yer imi simgesiyle ekleyebilirsin.</p>';
    } else {
      for (const s of marks) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'item mark';
        const q = document.createElement('q');
        q.textContent = s.text || 'Yer işareti';
        const sm = document.createElement('small');
        sm.textContent = '%' + Math.round((s.pct || 0) * 100) + (s.date ? ' · ' + new Date(s.date).toLocaleDateString('tr-TR') : '');
        el.append(q, sm);
        el.onclick = () => {
          closeModals();
          pushJumpBack();
          if (!fv) return;
          if (s.cfi && s.cfi.startsWith('epubcfi(')) fv.goTo(s.cfi);
          else if (typeof s.pct === 'number') fv.goToFraction(s.pct);
          else if (typeof s.spine === 'number') fv.goTo(s.spine);
        };
        mBox.append(el);
      }
    }
  }
  if (!Mo.isOpen($('#mQuickNav'))) openModal('#mQuickNav');
}
if ($('#footTitle')) $('#footTitle').onclick = () => { if (cur && !scrubbing) openQuickNav('toc'); };
if ($('#footStat')) {
  $('#footStat').addEventListener('click', e => {
    e.stopPropagation();
    if (!cur || scrubbing || P().showEta === false) return;
    const next = window.VarakPace && VarakPace.nextFootMode
      ? VarakPace.nextFootMode(P().footMode)
      : (P().footMode === 'chapter' ? 'book' : P().footMode === 'book' ? 'page' : 'chapter');
    const p = P();
    p.footMode = next;
    const clean = window.VarakSettings.sanitizePrefs(p, !!window.VarakNative);
    Object.assign(p, clean);
    if (!cur.prefs) gp.footMode = p.footMode;
    savePrefs();
    paintFootStat();
  });
}
$$('#qnTabs button').forEach(b => (b.onclick = () => openQuickNav(b.dataset.qn)));

async function togglePageBookmark() {
  if (!cur || !fv) return;
  const session = readerSession.current, book = cur, reader = fv, pct = viewPct();
  const loc = reader.currentLocation(); if (!loc || !loc.start) return;
  const ex = await marksOnPage(loc);
  if (!session.active) return;
  if (ex.length) {
    await removeSavedMarks(ex, book);
    return;
  }
  const text = await reader.getExcerpt();
  if (!session.active) return;
  const item = { id: VarakSync.bookmarkId(loc.start.cfi), type: 'mark', bookId: book.id, cfi: loc.start.cfi, text, pct, spine: loc.start.index, date: Date.now() };
  await DB.put('saved', item);
  syncBookmarkPush(item, false, book);
  if (session.active) { setPageMarked(true); renderScrubMarks(); toast('Yer işareti eklendi'); }
}
if ($('#readerDock')) {
  const dock = $('#readerDock');
  dock.addEventListener('pointerdown', e => { if (e && e.stopPropagation) e.stopPropagation(); });
  dock.addEventListener('touchstart', e => { if (e && e.stopPropagation) e.stopPropagation(); }, { passive: true });
  dock.addEventListener('touchend', e => { if (e && e.stopPropagation) e.stopPropagation(); }, { passive: true });
}
if ($('#dockBack')) $('#dockBack').onclick = () => { closeBook(); localStorage.removeItem('varak.last'); };
if ($('#dockToc')) $('#dockToc').onclick = () => { if (cur && !scrubbing) openQuickNav('toc'); };
if ($('#dockMark')) $('#dockMark').onclick = togglePageBookmark;
if ($('#dockAa')) $('#dockAa').onclick = () => openAaModal();
if ($('#dockMore')) $('#dockMore').onclick = () => openMoreMenu();
syncReaderChrome();
let noteCtx = null;
function openNoteModal(item, onNewSave) {
  const isAsk = item && item.type === 'ask';
  const context = noteCtx = { item, onNewSave, color: item.color || '#e0b84a', reader: fv };
  $('#noteQuote').textContent = item.text || '';
  $('#noteQuote').style.borderLeftColor = isAsk ? 'var(--accent)' : noteCtx.color;
  $('#noteIn').value = item.note || '';
  $('#noteDel').hidden = !!onNewSave;
  $('#noteDel').textContent = isAsk ? 'Notu sil' : 'Vurguyu sil';
  if ($('#noteColors')) $('#noteColors').hidden = !!isAsk;
  $$('#noteColors .hlDot').forEach(b => {
    const on = b.dataset.c === noteCtx.color;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
  openModal('#mNote');
  setTimeout(() => { if (noteCtx === context) $('#noteIn').focus(); }, 60);
}
$$('#noteColors .hlDot').forEach(b => (b.onclick = () => {
  if (!noteCtx) return;
  noteCtx.color = b.dataset.c;
  $('#noteQuote').style.borderLeftColor = noteCtx.color;
  $$('#noteColors .hlDot').forEach(x => {
    const on = x === b;
    x.classList.toggle('on', on);
    x.setAttribute('aria-pressed', String(on));
  });
}));
$('#noteSave').onclick = async () => {
  if (!noteCtx) return;
  const context = noteCtx;
  const note = $('#noteIn').value.trim();
  if (context.onNewSave) {
    await context.onNewSave(context.color, note);
  } else {
    const s = context.item;
    const isAsk = s.type === 'ask';
    const colorChanged = !isAsk && s.color !== context.color;
    s.note = note;
    s.mod = Date.now(); // yedek geri yüklemede hangi notun yeni olduğu buradan anlaşılır
    if (!isAsk) s.color = context.color;
    await DB.put('saved', s);
    if (!isAsk) syncClippingPush(s, false, await DB.get('books', s.bookId));
    if (colorChanged && fv && fv === context.reader && cur?.id === s.bookId && s.cfi) {
      fv.removeAnnotation(s.cfi);
      paint(s.cfi, s.color, s);
    }
    await refreshSaved();
    if (noteCtx === context) toast('Kaydedildi');
  }
  if (noteCtx !== context) return;
  noteCtx = null;
  if (savedViewOpen()) hideModal($('#mNote')); else closeModals();
};
async function refreshSaved() {
  if (!$('#tabSaved').hidden) await renderSaved();
  if (savedViewOpen()) await renderSavedView();
  const session = readerSession.current, loc = fv?.currentLocation();
  if (!loc?.start) return;
  const marks = await marksOnPage(loc);
  if (session?.active) setPageMarked(marks.length > 0);
}
// Hemen gizlenir, 5 sn "Geri al" süresi dolunca kalıcı silinir
async function removeSavedMarks(marks, book = cur) {
  const list = (Array.isArray(marks) ? marks : []).filter(m => m && !pendingDel.has('saved:' + m.id));
  if (!list.length) return;
  if (list.length === 1) { await removeSaved(list[0], 'Yer işareti kaldırıldı'); return; }
  const snaps = list.map(m => (window.VarakConfirmUndo ? window.VarakConfirmUndo.snapshotSaved(m) : { ...m }));
  const hiddenKeys = snaps.map(m => 'saved:' + m.id);
  const key = 'saved-marks:' + snaps.map(m => m.id).join(',');
  const owner = DB.get('books', snaps[0].bookId);
  pendingDel.add(key, {
    label: 'Yer işaretleri kaldırıldı',
    undoLabel: 'Yer işaretlerini geri al',
    hiddenKeys,
    commitOnReplace: true,
    commit: async () => {
      const of = await owner.catch(() => null) || book;
      for (const m of snaps) {
        syncBookmarkPush(m, true, of);
        await DB.del('saved', m.id);
      }
    },
    undo: async () => {
      const of = await owner.catch(() => null) || book;
      for (const m of snaps) {
        if (of) cancelQueuedSyncDelete('mark', docHash(of), m.id);
        await DB.put('saved', m);
      }
      await refreshSaved();
      await renderScrubMarks();
      toast('Yer işaretleri geri yüklendi');
    },
  });
  await refreshSaved();
  renderScrubMarks();
}
async function removeSaved(s, customLabel) {
  if (!s || pendingDel.has('saved:' + s.id)) return;
  const snap = window.VarakConfirmUndo ? window.VarakConfirmUndo.snapshotSaved(s) : { ...s };
  const book = cur, isMark = snap.type === 'mark', isAsk = snap.type === 'ask';
  const row = $$(`[data-fk="${CSS.escape('saved:' + snap.id)}"]`);
  await Mo.exit(row);
  if (pendingDel.has('saved:' + snap.id)) return;
  const owner = DB.get('books', snap.bookId); // Kaydedilenler'den başka kitabın kaydı da silinebilir
  const label = customLabel || (isMark ? 'Yer işareti silindi' : isAsk ? 'Sohbet notu silindi' : 'Vurgu silindi');
  pendingDel.add('saved:' + snap.id, {
    label,
    undoLabel: isMark ? 'Yer işaretini geri al' : isAsk ? 'Sohbet notunu geri al' : 'Vurguyu geri al',
    hiddenKeys: ['saved:' + snap.id],
    commitOnReplace: true,
    commit: async () => {
      // Önce kuyruğa (arada uygulama kapanırsa silme unutulmasın), sonra cihazdan
      const of = await owner.catch(() => null) || book;
      if (isMark) syncBookmarkPush(snap, true, of); else if (!isAsk) syncClippingPush(snap, true, of);
      await DB.del('saved', snap.id);
    },
    undo: async () => {
      const of = await owner.catch(() => null) || book;
      if (of && !isAsk) {
        cancelQueuedSyncDelete(isMark ? 'mark' : 'clip', docHash(of), isMark ? snap.id : VarakSync.serverId(snap));
      }
      await DB.put('saved', snap);
      if (!isMark && !isAsk && fv && snap.cfi && cur && cur.id === snap.bookId) paint(snap.cfi, snap.color, snap);
      await refreshSaved();
      if (isMark) await renderScrubMarks();
      toast(isMark ? 'Yer işareti geri yüklendi' : isAsk ? 'Sohbet notu geri yüklendi' : 'Vurgu geri yüklendi');
    },
  });
  if (!isMark && !isAsk && fv && snap.cfi && cur && cur.id === snap.bookId) fv.removeAnnotation(snap.cfi);
  await refreshSaved();
  if (isMark) renderScrubMarks();
}
$('#noteDel').onclick = async () => {
  if (!noteCtx || noteCtx.onNewSave) return;
  const s = noteCtx.item;
  noteCtx = null;
  if (savedViewOpen()) hideModal($('#mNote')); else closeModals();
  await removeSaved(s);
};

function dismissSelection() {
  const bar = $('#selBar');
  if (bar.hidden) return false;
  const sel = pendingSel;
  pendingSel = null;
  bar.hidden = true;
  sel?.win?.getSelection()?.removeAllRanges();
  return true;
}
document.addEventListener('pointerdown', e => {
  if (!e.composedPath().includes($('#selBar'))) dismissSelection();
}, { capture: true, passive: true });

async function saveSelection(color, askNote) {
  if (!pendingSel || !cur) return;
  const session = readerSession.current, book = cur;
  const { cfiRange, text: selText, win } = pendingSel;
  const text = (selText || (win && String(win.getSelection())) || '').trim();
  if (!text) return;
  const commit = async (col, note) => {
    if (!session.active) return;
    const loc = fv?.currentLocation();
    const item = { id: uid(), type: 'hl', bookId: book.id, cfi: cfiRange, text, color: col || '#e0b84a', note, pct: viewPct(), spine: loc && loc.start ? loc.start.index : 0, date: Date.now() };
    await DB.put('saved', item);
    syncClippingPush(item, false, book);
    if (!session.active) return;
    paint(cfiRange, col, item);
    try { if (win) win.getSelection().removeAllRanges(); } catch {}
    pendingSel = null; $('#selBar').hidden = true; toast(note ? 'Not ile kaydedildi' : 'Vurgulandı');
  };
  if (askNote) openNoteModal({ text, color: color || '#e0b84a', note: '' }, commit);
  else await commit(color, '');
}
$$('#selBar .hlDot').forEach(b => (b.onclick = () => saveSelection(b.dataset.c, false)));
$('#btnNoteSel').onclick = () => saveSelection(P().hlColor || '#e0b84a', true);
async function renderSaved() {
  const titles = Object.fromEntries((await allBooks()).map(b => [b.id, b.title]));
  const all = (await allSaved()).filter(s => !cur || s.bookId === cur.id).sort((a, b) => b.date - a.date);
  const box = $('#savedList');
  const ids = all.map(s => s.id).sort().join();
  const changed = box._ids !== undefined && box._ids !== ids;
  box._ids = ids;
  if (changed) Mo.flip(box, () => drawSaved(box, all, titles));
  else drawSaved(box, all, titles);
}
function drawSaved(box, all, titles) {
  box.innerHTML = '';
  if (!all.length) { box.innerHTML = '<p class="note" style="justify-content:flex-start">Üstteki yer işareti simgesine dokun ya da metin seçip vurgula.</p>'; return; }
  for (const s of all) {
    const isMark = s.type === 'mark', isAsk = s.type === 'ask';
    const el = document.createElement('div'); el.className = 'item' + (isMark ? ' mark' : isAsk ? ' askSaved' : '');
    el.dataset.fk = 'saved:' + s.id;
    if (isAsk) {
      const tag = document.createElement('span'); tag.className = 'askSavedTag';
      tag.textContent = s.who ? `Varak'a sor · ${s.who}` : "Varak'a sor";
      el.append(tag);
    }
    const q = document.createElement('q'); q.textContent = s.text || (isAsk ? "Varak'a sor notu" : 'Yer işareti');
    if (!isMark && !isAsk && s.color) q.style.borderLeftColor = s.color;
    el.append(q);
    if (s.note) { const nt = document.createElement('div'); nt.className = 'hlNote'; nt.textContent = s.note; el.append(nt); }
    const sm = document.createElement('small');
    const ts = s.date || s.createdAt || Date.now();
    sm.textContent = (cur ? '' : (titles[s.bookId] || '') + ' · ') + '%' + Math.round((s.pct || 0) * 100) + ' · ' + new Date(ts).toLocaleDateString('tr-TR') + ' · ';
    if (!isMark) {
      const ed = document.createElement('a'); ed.textContent = s.note ? 'notu düzenle' : 'not ekle'; ed.href = '#';
      ed.onclick = e => { e.preventDefault(); e.stopPropagation(); openNoteModal(s); };
      sm.append(ed, ' · ');
    }
    const del = document.createElement('a'); del.textContent = 'sil'; del.href = '#';
    del.onclick = e => { e.preventDefault(); e.stopPropagation(); removeSaved(s); };
    sm.append(del); el.append(sm);
    el.onclick = async () => {
      closeDrawer();
      if ((!cur || cur.id !== s.bookId) && !(await openBook(s.bookId))?.active) return;
      if (!fv) return;
      if (s.cfi && s.cfi.startsWith('epubcfi(')) fv.goTo(s.cfi);
      else if (typeof s.pct === 'number') fv.goToFraction(s.pct);
      else if (typeof s.spine === 'number') fv.goTo(s.spine);
    };
    box.append(el);
  }
}

/* ---------- Notlar ve Kaydedilenler: tam boy ortak görünüm ---------- */
let savedOrigin = 'menu';
let savedTab = 'reading';
function savedViewOpen() { const m = $('#mSaved'); return !!(m && !m.hidden); }
function setSavedTab(tab) {
  savedTab = tab === 'answers' ? 'answers' : 'reading';
  const rTab = $('#savedTabReading'), aTab = $('#savedTabAnswers');
  for (const [btn, on] of [[rTab, savedTab === 'reading'], [aTab, savedTab === 'answers']]) {
    if (!btn) continue;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-selected', String(on));
    btn.tabIndex = on ? 0 : -1;
  }
  if ($('#savedReading')) $('#savedReading').hidden = savedTab !== 'reading';
  if ($('#savedAnswers')) $('#savedAnswers').hidden = savedTab !== 'answers';
}
function openSavedView(origin = 'menu', tab) {
  if (!cur) return;
  savedOrigin = origin === 'ask' ? 'ask' : 'menu';
  savedTab = tab || (savedOrigin === 'ask' ? 'answers' : 'reading');
  closeModals();
  const backTxt = $('#savedBackTxt'); if (backTxt) backTxt.textContent = savedOrigin === 'ask' ? 'Ana ekran' : 'Kitap menüsü';
  const bookEl = $('#savedBookTitle'); if (bookEl) bookEl.textContent = cur.title || '';
  $('#savedQ').value = '';
  openModal('#mSaved');
  setSavedTab(savedTab);
  renderSavedView();
}
function closeSavedView() {
  closeModals();
  if (savedOrigin === 'ask') returnToAsk();
  else openMoreMenu();
}
function savedChapterLabel(s) {
  let c = s && s.chapter ? String(s.chapter).trim() : '';
  if (!c && cur && s && s.bookId === cur.id && Number.isFinite(s.pct)) {
    try { c = chapterAtPct(s.pct); } catch {}
  }
  if (/^\d+\.?$/.test(c)) c = parseInt(c, 10) + '. bölüm';
  return c;
}
function savedTypeLabel(s) {
  return s.type === 'ask' ? "Varak'a Sor" : s.type === 'mark' ? 'Yer işareti' : 'Vurgu';
}
function savedEntryLabel(s) {
  return [savedChapterLabel(s), savedTypeLabel(s)].filter(Boolean).join(' · ');
}
function buildSavedEntry(s, titles = {}, withTitle = !cur) {
  const isMark = s.type === 'mark', isAsk = s.type === 'ask';
  const el = document.createElement('article');
  el.className = 'savedEntry' + (isMark ? ' mark' : isAsk ? ' askSaved' : '');
  el.dataset.fk = 'saved:' + s.id;
  el.tabIndex = 0;
  const lab = document.createElement('small'); lab.className = 'savedEntryLabel';
  lab.textContent = savedEntryLabel(s);
  el.append(lab);
  const q = document.createElement('p'); q.className = 'savedEntryText';
  q.textContent = s.text || (isAsk ? "Varak'a sor notu" : 'Yer işareti');
  if (!isMark && !isAsk && s.color) q.style.borderLeftColor = s.color;
  el.append(q);
  if (s.note) {
    const nt = document.createElement('div'); nt.className = 'savedEntryNote hlNote';
    if (isAsk) { const tag = document.createElement('small'); tag.textContent = 'Cevap'; nt.append(tag); }
    const body = document.createElement('span'); body.textContent = s.note; nt.append(body);
    el.append(nt);
  }
  const meta = document.createElement('div'); meta.className = 'savedEntryMeta';
  const ts = s.date || s.createdAt || Date.now();
  const pct = Number.isFinite(s.pct) ? '%' + Math.round(s.pct * 100) : '';
  const info = document.createElement('span');
  info.textContent = [withTitle ? (titles[s.bookId] || '') : '', pct, new Date(ts).toLocaleDateString('tr-TR')].filter(Boolean).join(' · ');
  meta.append(info);
  const acts = document.createElement('span'); acts.className = 'savedEntryActs';
  if (!isMark) {
    const ed = document.createElement('button'); ed.type = 'button'; ed.className = 'savedEntryAct';
    ed.textContent = isAsk ? (s.note ? 'cevabı düzenle' : 'cevap ekle') : (s.note ? 'notu düzenle' : 'not ekle');
    ed.onclick = e => { e.preventDefault(); e.stopPropagation(); openNoteModal(s); };
    acts.append(ed);
  }
  const del = document.createElement('button'); del.type = 'button'; del.className = 'savedEntryAct danger';
  del.textContent = 'sil';
  del.onclick = e => { e.preventDefault(); e.stopPropagation(); removeSaved(s); };
  acts.append(del); meta.append(acts);
  el.append(meta);
  const go = async () => {
    closeModals();
    if ((!cur || cur.id !== s.bookId) && !(await openBook(s.bookId))?.active) return;
    if (!fv) return;
    if (s.cfi && s.cfi.startsWith('epubcfi(')) fv.goTo(s.cfi);
    else if (typeof s.pct === 'number') fv.goToFraction(s.pct);
    else if (typeof s.spine === 'number') fv.goTo(s.spine);
  };
  el.onclick = go;
  el.onkeydown = e => { if (e.target !== el) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } };
  return el;
}
let savedSeq = 0;
async function renderSavedView() {
  if (!cur) return;
  const bookId = cur.id, seq = ++savedSeq;
  const books = await allBooks();
  const titles = Object.fromEntries(books.map(b => [b.id, b.title]));
  const q = $('#savedQ').value.trim();
  // Arama boşken yalnız bu kitap; arama yazılınca kitap adıyla da bulunabilsin diye tüm kitaplar
  const pool = (await allSaved()).filter(s => q || s.bookId === bookId);
  if (!cur || cur.id !== bookId || seq !== savedSeq) return;
  const all = window.VarakShelfCore.searchSaved(pool, q, titles).sort((a, b) => (b.date || b.createdAt || 0) - (a.date || a.createdAt || 0));
  $('#savedQHint').hidden = !q;
  const noHit = `“${q}” için sonuç bulunamadı.`;
  const reading = all.filter(s => s.type !== 'ask');
  const answers = all.filter(s => s.type === 'ask');
  const rBox = $('#savedReading'), aBox = $('#savedAnswers');
  if (rBox) {
    rBox.innerHTML = '';
    if (!reading.length) {
      const p = document.createElement('p'); p.className = 'savedEmpty';
      p.textContent = q ? noHit : 'Henüz vurgu, not veya yer işareti yok. Metin seçip vurgula ya da üstteki yer imi simgesine dokun.';
      rBox.append(p);
    } else for (const s of reading) rBox.append(buildSavedEntry(s, titles, !!q));
  }
  if (aBox) {
    aBox.innerHTML = '';
    if (!answers.length) {
      const p = document.createElement('p'); p.className = 'savedEmpty';
      p.textContent = q ? noHit : "Henüz kaydedilmiş Sor cevabı yok. Varak'a Sor'da bir cevabı Kaydet'e bas.";
      aBox.append(p);
    } else for (const s of answers) aBox.append(buildSavedEntry(s, titles, !!q));
  }
  setSavedTab(savedTab);
}
$('#savedBack').onclick = closeSavedView;
$('#savedQ').oninput = () => renderSavedView();
$('#savedTabReading').onclick = () => setSavedTab('reading');
$('#savedTabAnswers').onclick = () => setSavedTab('answers');
if ($('#askSavedBtn')) $('#askSavedBtn').onclick = () => { if (cur) openSavedView('ask', 'answers'); };
/* Alt bilgi şeridi sağ ucundaki Varak yaprağı düğmesi: dokunuşu yutar, sayfa çevirmeden Varak'a Sor'u açar. */
if ($('#footAsk')) {
  const btn = $('#footAsk');
  const askModalShown = () => { const m = document.getElementById('mAsk'); return !!(m && !m.hidden && !m.classList.contains('closing')); };
  const openAskLeaf = e => {
    if (e) { if (e.preventDefault) e.preventDefault(); if (e.stopPropagation) e.stopPropagation(); }
    if (!cur || !window.VarakAsk || typeof window.VarakAsk.open !== 'function' || askModalShown()) return;
    window.VarakAsk.open();
  };
  btn.addEventListener('click', openAskLeaf);
  btn.addEventListener('pointerdown', e => { if (e && e.stopPropagation) e.stopPropagation(); });
  btn.addEventListener('touchstart', e => { if (e && e.stopPropagation) e.stopPropagation(); }, { passive: true });
  btn.addEventListener('touchend', e => { if (e && e.stopPropagation) e.stopPropagation(); }, { passive: true });
}

/* ---------- Modallar & Yedekleme ---------- */
const FOCUSABLE_SEL = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
const modalLastFocus = new WeakMap();
let lastFocus = null;
const getFocusable = root => root
  ? [...root.querySelectorAll(FOCUSABLE_SEL)].filter(el => !el.hidden && !el.closest('[hidden]') && el.offsetParent !== null)
  : [];
const focusDialog = el => {
  if (!el) return;
  const card = el.querySelector('.card, .updSheet') || el;
  if (!card.hasAttribute('tabindex')) card.setAttribute('tabindex', '-1');
  requestAnimationFrame(() => {
    if (!Mo.isOpen(el)) return;
    if (document.activeElement && el.contains(document.activeElement) && document.activeElement !== document.body) return;
    const list = getFocusable(el);
    const target = list.find(x => !x.classList.contains('mClose')) || list[0] || card;
    try { target.focus({ preventScroll: true }); } catch { try { target.focus(); } catch {} }
  });
};
const restoreDialogFocus = prev => {
  if (!prev || typeof prev.focus !== 'function' || !prev.isConnected) return;
  if (prev.hidden || prev.closest('[hidden]') || prev.disabled) return;
  try { prev.focus({ preventScroll: true }); } catch { try { prev.focus(); } catch {} }
};
const topOpenDialog = () => {
  if ($('#updBanner') && Mo.isOpen($('#updBanner'))) return $('#updBanner');
  if ($('#mConfirm') && Mo.isOpen($('#mConfirm'))) return $('#mConfirm');
  const open = $$('.modal').filter(Mo.isOpen);
  if (open.length) return open[open.length - 1];
  if ($('#drawer') && $('#drawer').classList.contains('on')) return $('#drawer');
  return null;
};
document.addEventListener('keydown', e => {
  if (e.key !== 'Tab') return;
  const dlg = topOpenDialog();
  if (!dlg) return;
  const list = getFocusable(dlg);
  if (!list.length) return;
  const first = list[0], last = list[list.length - 1];
  if (e.shiftKey) {
    if (document.activeElement === first || !dlg.contains(document.activeElement)) {
      e.preventDefault(); last.focus();
    }
  } else if (document.activeElement === last || !dlg.contains(document.activeElement)) {
    e.preventDefault(); first.focus();
  }
});
const openModal = id => {
  const el = $(id);
  if (!el) return;
  const prev = document.activeElement instanceof Element && !el.contains(document.activeElement) ? document.activeElement : null;
  if (prev) {
    modalLastFocus.set(el, prev);
    if (!anyModalOpen()) lastFocus = prev;
  }
  if (id === '#mAsk') document.body.classList.add('askSheetOpen');
  if (id === '#mListen') document.body.classList.add('listenSheetOpen');
  Mo.show(el);
  syncReaderDockControls();
  focusDialog(el);
};
// Kapanmakta olan pencere kapalı sayılır; çıkış animasyonu bitince hidden olur
const anyModalOpen = () => $$('.modal').some(Mo.isOpen);
const syncReaderDockControls = () => {
  const aaOpen = Mo.isOpen($('#mAa'));
  for (const b of [$('#btnAa'), $('#dockAa')]) {
    if (!b) continue;
    b.classList.toggle('on', aaOpen);
    b.setAttribute('aria-expanded', String(aaOpen));
  }
  const qnOpen = Mo.isOpen($('#mQuickNav'));
  if ($('#dockToc')) {
    $('#dockToc').classList.toggle('on', qnOpen);
    $('#dockToc').setAttribute('aria-expanded', String(qnOpen));
  }
  if ($('#footTitle')) $('#footTitle').setAttribute('aria-expanded', String(qnOpen));
  const moreOpen = Mo.isOpen($('#mMore'));
  if ($('#dockMore')) {
    $('#dockMore').classList.toggle('on', moreOpen);
    $('#dockMore').setAttribute('aria-expanded', String(moreOpen));
  }
  if ($('#btnMore')) $('#btnMore').setAttribute('aria-expanded', String(moreOpen));
};
const syncAaBtn = syncReaderDockControls;
let askSetReturn = false; // Ayarlar Sor içinden açıldı: kapanınca Sor ana ekranına dönülür
const returnToAsk = () => { if (window.VarakAsk && VarakAsk.showHome) VarakAsk.showHome(); openModal('#mAsk'); };
// Sor içindeyken geri/Esc: önce bir üst ekran (Ayarlar/alt ekran → Sor ana ekranı)
const askStepBack = () => {
  if (Mo.isOpen($('#mAskSet'))) { hideModal($('#mAskSet')); return true; }
  return !!(Mo.isOpen($('#mAsk')) && window.VarakAsk && VarakAsk.back && VarakAsk.back());
};
// Dinle penceresi nasıl kapanırsa kapansın gövde sınıfı ve oturum temizlenir.
function listenSheetClosed() {
  document.body.classList.remove('listenSheetOpen');
  try { window.VarakListen?.onSheetClose?.(); } catch {}
}
const listenStepBack = () => {
  const m = $('#mListen');
  if (!m || !Mo.isOpen(m)) return false;
  hideModal(m);
  return true;
};
const hideModal = m => {
  if (!m) return;
  if (m.id === 'mConfirm' && !confirmHiding && confirmMgr.isOpen()) {
    settleConfirm(false);
    return;
  }
  const prev = modalLastFocus.get(m);
  modalLastFocus.delete(m);
  if (m.id === 'mAsk') document.body.classList.remove('askSheetOpen');
  if (m.id === 'mTtsSet') window.VarakTts?.stopSample?.();
  if (m.id === 'mListen') listenSheetClosed();
  Mo.hide(m);
  if (m.id === 'mServer') clearSrvBlobs();
  if (m.id === 'mAsk') setTimeout(() => reflow(60, true), 180);
  syncReaderDockControls();
  if (m.id === 'mAskSet' && askSetReturn) { askSetReturn = false; returnToAsk(); return; }
  const next = $$('.modal').filter(Mo.isOpen).pop();
  if (next) {
    if (prev && next.contains(prev)) restoreDialogFocus(prev);
    else focusDialog(next);
  } else {
    const target = prev || lastFocus;
    lastFocus = null;
    restoreDialogFocus(target);
  }
};
const closeModals = () => {
  askSetReturn = false;
  if (confirmMgr.isOpen()) {
    confirmHiding = true;
    try { confirmMgr.cancelAll(); } finally { confirmHiding = false; }
  }
  const open = $$('.modal').filter(Mo.isOpen);
  const target = lastFocus || (open[0] && modalLastFocus.get(open[0])) || null;
  lastFocus = null;
  const hadAsk = askPanelOpen();
  if (hadAsk) document.body.classList.remove('askSheetOpen');
  if ($('#mTtsSet') && Mo.isOpen($('#mTtsSet'))) window.VarakTts?.stopSample?.();
  const hadListen = $('#mListen') && Mo.isOpen($('#mListen'));
  $$('.modal').forEach(m => { modalLastFocus.delete(m); Mo.hide(m); });
  if (hadListen) listenSheetClosed();
  clearSrvBlobs();
  if (hadAsk) setTimeout(() => reflow(60, true), 180);
  syncAaBtn();
  restoreDialogFocus(target);
};
$$('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m) hideModal(m); }));
$$('.mClose').forEach(b => (b.onclick = () => hideModal(b.closest('.modal'))));
let confirmHiding = false;
const confirmMgr = window.VarakConfirmUndo.createConfirmManager({
  show: spec => {
    const el = $('#mConfirm');
    if (!el) return;
    if ($('#confirmTitle')) $('#confirmTitle').textContent = spec.title;
    if ($('#confirmMsg')) $('#confirmMsg').textContent = spec.message;
    if ($('#confirmCancel')) $('#confirmCancel').textContent = spec.cancelText;
    if ($('#confirmOk')) {
      $('#confirmOk').textContent = spec.confirmText;
      $('#confirmOk').classList.toggle('danger', !!spec.danger);
    }
    openModal('#mConfirm');
  },
  hide: () => {
    const el = $('#mConfirm');
    if (!el) return;
    confirmHiding = true;
    try { hideModal(el); } finally { confirmHiding = false; }
  },
});
const isConfirmOpen = () => confirmMgr.isOpen() || ($('#mConfirm') && Mo.isOpen($('#mConfirm')));
const settleConfirm = ok => {
  if (confirmMgr.isOpen()) return confirmMgr.settle(!!ok);
  if ($('#mConfirm') && Mo.isOpen($('#mConfirm'))) { hideModal($('#mConfirm')); return true; }
  return false;
};
const askConfirm = spec => confirmMgr.ask(spec);
if ($('#confirmOk')) $('#confirmOk').onclick = () => settleConfirm(true);
if ($('#confirmCancel')) $('#confirmCancel').onclick = () => settleConfirm(false);
if ($('#mImg')) $('#mImg').onclick = () => { Mo.hide($('#mImg')); };
let lastBackAt = 0;
window.varakBack = () => {
  if (isConfirmOpen()) { settleConfirm(false); return '1'; }
  if (Mo.isOpen($('#mImg'))) { Mo.hide($('#mImg')); return '1'; }
  if (dismissSelection()) return '1';
  if (Mo.isOpen($('#mNote'))) { hideModal($('#mNote')); return '1'; }
  if (Mo.isOpen($('#mSaved'))) { closeSavedView(); return '1'; }
  if (askStepBack()) return '1';
  if (listenStepBack()) return '1';
  if (anyModalOpen()) { closeModals(); return '1'; }
  if ($('#drawer').classList.contains('on')) { closeDrawer(); return '1'; }
  if (cur) { closeBook(); localStorage.removeItem('varak.last'); return '1'; }
  if (homePane === 'orbit' && orbitSub) {
    if (orbitSub === 'orbit' && srvStack.length > 1) { srvStack.pop(); srvOpen(srvStack.pop()); return '1'; }
    closeOrbitSub(); return '1';
  }
  if (homePane !== 'home') { switchHomePane('home'); return '1'; }
  const now = Date.now();
  if (now - lastBackAt < 2000) return '0';
  lastBackAt = now;
  toast('Çıkmak için tekrar geri bas', 1800);
  return '1';
};

$('#btnBackHome').onclick = () => { closeBook(); localStorage.removeItem('varak.last'); };
$('#btnStats').onclick = () => showStats();
if ($('#homeMeta')) $('#homeMeta').onclick = () => {
  const now = new Date();
  calViewY = now.getFullYear(); calViewM = now.getMonth(); calSelDay = dayKey(now);
  statsTab = 'cal';
  switchHomePane('stats');
  const motionOn = window.VarakMotion && typeof window.VarakMotion.on === 'function' ? window.VarakMotion.on() : !matchMedia('(prefers-reduced-motion: reduce)').matches;
  if ($('#home')) $('#home').scrollTo({ top: 0, behavior: motionOn ? 'smooth' : 'auto' });
};
$('#barMid').onclick = () => { if (cur) openDrawer('toc'); };
function fmtEtaFullDate(date, now = new Date()) {
  if (!(date instanceof Date) || isNaN(date)) return '';
  try {
    return date.toLocaleDateString('tr-TR', {
      day: 'numeric', month: 'long',
      year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
    });
  } catch { return ''; }
}
let moreEtaSeq = 0;
async function paintMoreEta(book) {
  if (!cur || !book || cur.id !== book.id) return;
  const seq = ++moreEtaSeq;
  const done = isBookDone(book);
  const pct = done ? 100 : Math.max(0, Math.min(100, Math.round(viewPct() * 100)));
  const ring = $('#moreRing');
  if (ring) {
    ring.style.setProperty('--p', String(pct));
    ring.setAttribute('aria-label', `Yüzde ${pct} okundu`);
  }
  const pctEl = $('#moreRingPct'); if (pctEl) pctEl.textContent = '%' + pct;
  const label = $('#moreEtaLabel'), timeEl = $('#moreEtaTime'), chapEl = $('#moreEtaChap'), dateEl = $('#moreEtaDate'), spentEl = $('#moreEtaSpent');
  const showEta = P().showEta !== false;
  const l = lastRelocLoc || (fv && fv.currentLocation ? fv.currentLocation() : null);
  const pi = pageInfo(l);
  const fin = book.finishedAt ? new Date(book.finishedAt) : null;
  const finishedDateText = fin && !isNaN(fin) ? fmtEtaFullDate(fin) : '';
  const readSecText = book.readSec ? fmtDur(book.readSec) : '';
  const chap = window.Pace && Pace.chapterRemaining ? Pace.chapterRemaining(book) : null;
  const bookR = window.Pace && Pace.bookRemaining ? Pace.bookRemaining(book) : null;
  const countsReady = !!(chap || bookR);
  const bookWords = chap ? chap.bookWords : (bookR ? bookR.words : null);
  const bookMin = chap ? chap.bookMinutes : (bookR ? bookR.minutes : null);
  const wpm = chap ? chap.wpm : (bookR ? bookR.wpm : null);
  const approx = chap ? chap.approx : (bookR ? bookR.approx : true);

  const applyCard = (statsLoaded, etaDateText) => {
    const card = window.VarakPace && VarakPace.formatMoreCard
      ? VarakPace.formatMoreCard({
          showEta,
          done,
          finishedDateText,
          readSecText,
          page: pi,
          pct,
          countsReady,
          bookMin,
          chapterMin: chap ? chap.minutes : null,
          isLastChapter: chap ? chap.isLastChapter : false,
          wpm,
          approx,
          etaDateText,
          statsLoaded,
        })
      : { label: 'Kalan okuma süresi', time: '—', chapter: '', date: '', spent: readSecText ? `Okunmuş: ${readSecText}` : '' };
    if (label) label.textContent = card.label;
    if (timeEl) timeEl.textContent = card.time;
    if (chapEl) { chapEl.textContent = card.chapter; chapEl.hidden = !card.chapter; }
    if (dateEl) { dateEl.textContent = card.date; dateEl.hidden = !card.date; }
    if (spentEl) { spentEl.textContent = card.spent; spentEl.hidden = !card.spent; }
  };

  applyCard(false, null);
  if (done || !showEta || !countsReady || !(bookWords > 0)) return;
  try {
    const S = await statSummary();
    if (seq !== moreEtaSeq || !cur || cur.id !== book.id || isBookDone(book)) return;
    const current = new Date();
    const daily = window.VarakPace ? VarakPace.avgDailyMin(S.map, current) : 0;
    const e = window.VarakPace ? VarakPace.eta({ remainingWords: bookWords, wpm, dailyMin: daily, now: current }) : null;
    const etaDateText = e && e.date ? fmtEtaFullDate(e.date, current) : null;
    applyCard(true, etaDateText);
  } catch {
    if (seq === moreEtaSeq && cur && cur.id === book.id) applyCard(true, null);
  }
}
function openMoreMenu() {
  if (!cur) {
    const t = $('#moreTitle'); if (t) t.textContent = 'Seçenekler';
    if ($('#mMore')) $('#mMore').setAttribute('aria-labelledby', 'moreTitle');
    const inst = $('#mMore [data-act="install"]');
    if (inst) inst.hidden = !!window.VarakNative;
    openModal('#mMore');
    return;
  }
  const titleEl = $('#moreBookTitle'); if (titleEl) titleEl.textContent = cur.title || 'Kitap';
  if ($('#mMore')) $('#mMore').setAttribute('aria-labelledby', 'moreBookTitle');
  const authorEl = $('#moreBookAuthor'); if (authorEl) authorEl.textContent = cur.author || '';
  const covEl = $('#moreCov');
  if (covEl) {
    const u = coverCache.get(cur.id) || (cur.cover ? (() => { const o = URL.createObjectURL(cur.cover); coverCache.set(cur.id, o); return o; })() : '');
    covEl.style.backgroundImage = u ? `url(${u})` : '';
    covEl.style.backgroundColor = u ? '' : (cur.spineColor || 'var(--accent)');
  }
  const done = isBookDone(cur);
  const doneBtn = $('#moreDoneBtn');
  if (doneBtn) {
    doneBtn.classList.toggle('isDone', done);
    doneBtn.textContent = done ? 'Bitirildi ✓' : 'Bitirildi yap';
  }
  const sample = isSampleBook(cur);
  for (const act of ['sync', 'syncReset', 'orbit']) {
    const btn = $(`#mMore [data-act="${act}"]`);
    if (btn) btn.hidden = sample;
  }
  const det = $('#mMore details.bmDetails');
  if (det) { det.open = false; det.classList.remove('show'); }
  paintMoreEta(cur);
  openModal('#mMore');
}
$('#mMore').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const a = b.dataset.act;
  if (a === 'saved' || a === 'marks') { openSavedView('menu', 'reading'); return; }
  closeModals();
  if (a === 'home') { closeBook(); localStorage.removeItem('varak.last'); }
  if (a === 'stats') showStats();
  if (a === 'conn') openConnModal();
  if (a === 'toc') openDrawer('toc');
  if (a === 'search') { if (!cur) { toast('Önce bir kitap aç'); return; } openModal('#mSearch'); setTimeout(() => $('#qIn').focus(), 50); }
  if (a === 'meta') { if (cur) openMetaModal(); else toast('Açık kitap yok'); }
  if (a === 'focus') { if (!cur) return; setFocus(true); toast('Tam ekran odak modu: çıkmak için ortaya dokun', 3000); }
  if (a === 'done') { if (cur) setBookDone(cur, !isBookDone(cur)); else toast('Açık kitap yok'); }
  if (a === 'sync') syncNow();
  if (a === 'syncReset') { if (cur) resetBookSync(cur); else toast('Açık kitap yok'); }
  if (a === 'orbit') { if (cur) sendBookToOrbit(cur.id); else toast('Açık kitap yok'); }
  if (a === 'backup') {
    $('#storageNote').textContent = '';
    if (navigator.storage && navigator.storage.estimate) {
      navigator.storage.estimate().then(est => {
        if (est && est.usage) $('#storageNote').textContent = `Cihazda kullanılan alan: ${(est.usage / 1048576).toFixed(1)} MB`;
      }).catch(() => {});
    }
    renderBackupStatus();
    openModal('#mBackup');
  }
  if (a === 'install') installApp();
  if (a === 'remove') { if (cur) removeBook(cur.id); else toast('Açık kitap yok'); }
});
function exportTextFile(filename, mime, text, webToast, onSaved = () => {}) {
  if (window.VarakNative && window.VarakNative.saveDocument) {
    window.varakFileSaved = (ok, status) => {
      window.varakFileSaved = null;
      if (ok) { onSaved(); toast('Dosya kaydedildi: ' + filename, 3500); }
      else if (status && status !== 'cancelled') toast('Kaydedilemedi: ' + status, 4000);
    };
    if (window.VarakNative.saveDocument(filename, mime, text)) return;
    window.varakFileSaved = null;
  }
  if (window.VarakNative && window.VarakNative.saveDownload) {
    const b64 = btoaUtf8(text);
    const st = window.VarakNative.saveDownload(b64, filename, mime);
    if (String(st || '').startsWith('ok:')) {
      onSaved();
      toast('İndirilenler/Varak klasörüne kaydedildi: ' + filename, 4500);
      return;
    }
  }
  const blob = new Blob([text], { type: mime + ';charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  if (!window.VarakNative) onSaved(); // tarayıcı indirmenin sonucunu bildirmez; Android'de bu yol başarı sayılmaz
  toast(webToast);
}
function collectListenVoiceStores() {
  const raw = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith('varak.listenVoices.')) continue;
      const bookId = key.slice('varak.listenVoices.'.length);
      if (!bookId) continue;
      try { raw[bookId] = JSON.parse(localStorage.getItem(key) || 'null'); } catch {}
    }
  } catch {}
  return window.VarakBackup && typeof window.VarakBackup.sanitizeListenVoices === 'function'
    ? window.VarakBackup.sanitizeListenVoices(raw, window.VarakSettings && window.VarakSettings.TTS_VOICES)
    : {};
}
$('#btnBackup').onclick = async () => {
  const books = (await allBooks()).map(({ cover, ...rest }) => rest);
  const { opdsPass, syncPass, pdfPass, geminiKey, deepseekKey, askCode, askUrl, ...safeConn } = conn;
  const data = { v: 1, date: new Date().toISOString(), prefs: gp, conn: _stripTtsSecrets(safeConn), books, saved: await allSaved(), stats: await DB.all('stats'), sessions: await DB.all('sessions'),
    ask: window.VarakAskCore.askBackup(localStorage, await DB.all('askThreads')), listenVoices: collectListenVoiceStores() };
  const jsonStr = JSON.stringify(data, null, 2);
  exportTextFile(`varak-yedek-${dayKey(new Date())}.json`, 'application/json', jsonStr, 'Yedek indirildi', markBackup);
};

/* ---------- Son yedek, hatırlatma ve "Veri ve gizlilik" ---------- */
const LAST_BACKUP_KEY = 'varak.lastBackupAt';
const lastBackupAt = () => parseInt(localStorage.getItem(LAST_BACKUP_KEY) || '0', 10) || 0;
let backupNudgeHidden = false; // "Sonra": uygulama yeniden açılana kadar
function markBackup() {
  try { localStorage.setItem(LAST_BACKUP_KEY, String(Date.now())); } catch {}
  renderBackupStatus();
  if (orbitSub === 'backup') renderOrbitSubBackup();
}
function renderBackupStatus() {
  const at = lastBackupAt(), label = VarakBackup.lastBackupText(at);
  for (const id of ['#bkLast', '#privLast']) if ($(id)) $(id).textContent = label;
  if ($('#privRemind')) $('#privRemind').checked = !!gp.backupReminderOn;
  const msg = backupNudgeHidden ? '' : VarakBackup.reminder({ on: gp.backupReminderOn, lastAt: at, hasData: homeBooks.some(b => !isSampleBook(b)) });
  $('#hBackup').hidden = !msg;
  $('#hBackupTxt').textContent = msg;
}
$('#hBackupGo').onclick = () => $('#btnBackup').click();
$('#hBackupLater').onclick = () => { backupNudgeHidden = true; renderBackupStatus(); };
function openPrivacy() {
  closeModals();
  renderBackupStatus();
  openModal('#mPrivacy');
}
$('#privRemind').onchange = e => { setPref('backupReminderOn', e.target.checked); renderBackupStatus(); };
$('#privBackup').onclick = () => $('#btnBackup').click();
async function wipeAllData() {
  if (!(await askConfirm({
    title: 'Tüm verimi sil',
    message: 'Bu cihazdaki kitaplar, notlar, istatistikler, Sor sohbetleri, ayarlar, parolalar, anahtarlar ve bekleyen eşitleme kuyruğu silinir.\n\nSunucudaki veriler (BookOrbit, KOSync, CrossPoint) silinmez.',
    confirmText: 'Devam et',
    danger: true,
  }))) return;
  const waiting = syncQueue.size();
  if (!(await askConfirm({
    title: 'Bu işlem geri alınamaz',
    message: 'Silinen veriler geri getirilemez. Saklamak istiyorsan vazgeçip önce yedek al.' + (waiting ? `\n\nSunucuya henüz gönderilmemiş ${waiting} not/oturum da kaybolur.` : ''),
    confirmText: 'Kalıcı olarak sil',
    danger: true,
  }))) return;
  VarakWipe.begin(localStorage);
  leaveForWipe();
}
function leaveForWipe(page = 'wipe.html') {
  wiping = true;
  clearTimeout(syncT); clearTimeout(metaT);
  location.replace(page);
}
$('#privWipe').onclick = wipeAllData;
window.addEventListener('storage', e => { if (e.key === VarakWipe.FLAG && e.newValue) leaveForWipe('wipe.html#diger'); }); // silmeyi yalnız başlatan sekme yürütür
$('#btnRestore').onclick = () => $('#backupFile').click();
$('#backupFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  let d, report = null;
  try {
    // Önce dosyanın tümü denetlenir; geçmezse hiçbir şey yazılmaz
    d = JSON.parse(await f.text());
    if (d?.conn && typeof d.conn === 'object') _stripTtsSecrets(d.conn);
    const why = VarakBackup.validate(d);
    if (why) { toast(why, 5000); return; }
    const okSrvUrl = u => {
      if (!u) return true;
      try { const p = new URL(String(u)); return p.protocol === 'https:' || p.protocol === 'http:'; } catch { return false; }
    };
    if (d.conn && (!okSrvUrl(d.conn.opds) || !okSrvUrl(d.conn.sync) || !okSrvUrl(d.conn.pdfSvc))) { toast('Yedekteki sunucu adresi geçersiz'); return; }
  } catch { toast('Geçersiz yedek dosyası'); return; }
  try {
    if (cur) closeBook(true); // açık kitabın bellekteki kaydı geri yüklenenin üstüne yazılmasın
    await pendingDel.flush();
    await flushStats();
    const threads = [];
    for (const t of d.ask && Array.isArray(d.ask.threads) ? d.ask.threads : []) {
      const merged = window.VarakAskCore.mergeThread(t && t.id ? await DB.get('askThreads', t.id) : undefined, t);
      if (merged) threads.push(merged);
    }
    report = await VarakBackup.restore(d, DB, { deleted: syncQueue.deletedIds(), extra: { askThreads: threads } });
    stat = null; statDirty = false; statsRows = null;
    if (d.prefs) {
      Object.assign(gp, window.VarakSettings.sanitizePrefs(d.prefs, !!window.VarakNative));
      try { localStorage.setItem('varak.prefs', JSON.stringify(gp)); } catch {}
      if ($('#pdfSendOrbit')) $('#pdfSendOrbit').checked = !!gp.pdfSendOrbit;
    }
    if (d.conn) {
      const changedSrv = (d.conn.opds && d.conn.opds !== conn.opds) || (d.conn.sync && d.conn.sync !== conn.sync) || (d.conn.pdfSvc && d.conn.pdfSvc !== conn.pdfSvc);
      const applyBackupServers = !changedSrv || await askConfirm({
        title: 'Yedekteki sunucu adresleri',
        message: `Yedekteki sunucu adresleri uygulansın mı?\nOPDS: ${d.conn.opds || '-'}\nSync: ${d.conn.sync || '-'}${d.conn.pdfSvc ? `\nPDF: ${d.conn.pdfSvc}` : ''}`,
        confirmText: 'Uygula',
        cancelText: 'Mevcutları koru',
      });
      if (applyBackupServers) {
        const { opdsPass: _op, syncPass: _sp, pdfPass: _pp, lore: _l, loreToken: _lt, geminiKey: _gk, deepseekKey: _dk, askCode: _ac, askUrl: _au, ...safeIn } = d.conn;
        for (const k of ['opds', 'sync', 'pdfSvc', 'opdsUser', 'syncUser', 'pdfUser', 'device', 'docId', 'askModel', 'deepseekModel']) {
          if (safeIn[k] !== undefined) safeIn[k] = String(safeIn[k] || '').trim().slice(0, 512);
        }
        for (const k of Object.keys(safeIn)) if (safeIn[k] === '') delete safeIn[k]; // yedekteki boş alan eldekini silmesin
        Object.assign(conn, safeIn); saveConn();
      }
    }
    if (d.ask) { // eski yedeklerde yok
      window.VarakAskCore.restoreAskFavs(localStorage, d.ask);
      if (window.VarakAsk && VarakAsk.onRestore) VarakAsk.onRestore();
    }
    if (d.listenVoices) { // eski yedeklerde yok; yerel kilitler yedekle ezilmez
      const merged = window.VarakBackup.mergeListenVoices(collectListenVoiceStores(), d.listenVoices, window.VarakSettings && window.VarakSettings.TTS_VOICES);
      for (const [bookId, store] of Object.entries(merged)) {
        try {
          const key = 'varak.listenVoices.' + bookId;
          if (store && store.voices && Object.keys(store.voices).length) localStorage.setItem(key, JSON.stringify(store));
          else localStorage.removeItem(key);
        } catch {}
      }
    }
    applyLayout(); restyleAll(); renderHome(); closeModals();
    toast(VarakBackup.restoreMessage(report), report.noFile || report.conflicts ? 9000 : 3500);
  } catch {
    renderHome();
    toast(report ? 'Kitap, not ve istatistikler yüklendi; ayarların bir kısmı uygulanamadı' : 'Geri yüklenemedi: hiçbir kayıt değiştirilmedi', 7000);
  }
};

window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; });
async function installApp() {
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) { toast('Zaten ana ekranda'); return; }
  if (deferredInstall) { deferredInstall.prompt(); deferredInstall = null; return; }
  toast(/iPhone|iPad/.test(navigator.userAgent) ? 'Paylaş → Ana Ekrana Ekle' : 'Tarayıcı menüsü → Ana ekrana ekle', 4000);
}
/* ---------- Kitapta arama ---------- */
let searchTok = 0;
$('#qIn').onkeydown = e => { if (e.key === 'Enter') doSearch($('#qIn').value.trim()); };
function searchSectionTr(item, qNorm) {
  const doc = item.document;
  if (!doc || !doc.body) return item.search(qNorm, 6);
  const hits = [];
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const raw = node.nodeValue || '';
    if (!raw.trim()) continue;
    // Görünmez TDK heceleme tirelerini (\u00AD) atlayarak orijinal indeks haritası çıkar
    let clean = '';
    const map = [];
    for (let k = 0; k < raw.length; k++) {
      const ch = raw[k];
      if (ch === '\u00AD') continue;
      const low = ch.toLocaleLowerCase('tr');
      for (let m = 0; m < low.length; m++) { clean += low[m]; map.push(k); }
    }
    let pos = 0;
    while ((pos = clean.indexOf(qNorm, pos)) >= 0) {
      const startOff = map[pos];
      const endOff = (map[pos + qNorm.length - 1] ?? startOff) + 1;
      try {
        const range = doc.createRange();
        range.setStart(node, startOff);
        range.setEnd(node, Math.min(raw.length, endOff));
        const cfi = item.cfiFromRange(range);
        const exStart = Math.max(0, startOff - 36), exEnd = Math.min(raw.length, endOff + 48);
        const excerpt = (exStart > 0 ? '…' : '') + raw.slice(exStart, exEnd).replace(/\u00AD/g, '').trim() + (exEnd < raw.length ? '…' : '');
        hits.push({ cfi, excerpt });
      } catch {}
      pos += qNorm.length;
      if (hits.length >= 25) return hits;
    }
  }
  return hits;
}
async function doSearch(q) {
  if (!q || !fv) return;
  const qNorm = q.replace(/\u00AD/g, '').toLocaleLowerCase('tr');
  const tok = ++searchTok, out = $('#qList'), msg = $('#qMsg'); out.innerHTML = ''; msg.textContent = 'Aranıyor…';
  let n = 0;
  await fv.searchTr(qNorm, (r, count) => {
    n = count;
    const el = document.createElement('div'); el.className = 'hit';
    const ex = (r.excerpt || '').replace(/\u00AD/g, ''), i = ex.toLocaleLowerCase('tr').indexOf(qNorm);
    if (i >= 0) { el.append(ex.slice(0, i)); const b = document.createElement('b'); b.textContent = ex.slice(i, i + qNorm.length); el.append(b, ex.slice(i + qNorm.length)); } else el.textContent = ex;
    el.onclick = () => { closeModals(); pushJumpBack(); if (fv) { fv.goTo(r.cfi); paint(r.cfi); setTimeout(() => { if (fv) fv.removeAnnotation(r.cfi); }, 4000); } };
    out.append(el);
    msg.textContent = n + ' sonuç…';
  }, () => tok !== searchTok);
  if (tok === searchTok) msg.textContent = n ? n + ' sonuç' + (n >= 200 ? ' (ilk 200)' : '') : 'Sonuç yok';
}

/* ---------- Okuma ayarları paneli ---------- */
const FONT_QUICK = [
  ['literata', 'Literata'],
  ['charis-sil', 'Charis SIL'],
  ['charter', 'Charter'],
];
const FONT_GROUPS = () => [
  ['Okuma İçin Önerilenler', [
    ['literata', 'Literata (Google Books)'],
    ['charis-sil', 'Charis SIL (E-Kâğıt)'],
    ['charter', 'Charter (Apple / Kobo)'],
    ['source-serif', 'Source Serif 4'],
    ['lora', 'Lora'],
    ['lexend', 'Lexend (Hızlı Okuma)'],
  ]],
  ['Klasik & Roman', [
    ['book', 'Kitap yazı tipi'],
    ['eb-garamond', 'EB Garamond'],
    ['crimson-pro', 'Crimson Pro'],
    ['bitter', 'Bitter (Slab)'],
    ['vollkorn', 'Vollkorn'],
    ['gentium', 'Gentium Book Plus'],
    ['newsreader', 'Newsreader'],
    ['merriweather', 'Merriweather'],
    ['alegreya', 'Alegreya'],
    ['spectral', 'Spectral'],
    ['ibm-plex-serif', 'IBM Plex Serif'],
  ]],
  ['Erişilebilirlik & Sans', [
    ['atkinson', 'Atkinson Hyperlegible'],
    ['opendyslexic', 'OpenDyslexic'],
    ['inter', 'Inter'],
    ['georgia', 'Georgia'],
    ['system-serif', 'Sistem serifi'],
    ['system-sans', 'Sistem sans'],
  ]],
  ...(customFonts.length ? [['Özel Fontlarım', customFonts.map(f => ['custom:' + f.id, f.name])]] : []),
];
const FONT_OPTS = () => FONT_GROUPS().flatMap(([, items]) => items);
const numFmt = (v, d = 2) => Number(v).toLocaleString('tr-TR', { maximumFractionDigits: d });
const px = v => numFmt(v, 1) + ' px';
const em = v => numFmt(v, 2) + ' em';
const THEME_SWATCHES = [
  ['auto', 'Otomatik', 'linear-gradient(135deg,#f7f4ed 50%,#1c1b19 50%)', '#2b2a27'],
  ['cream', 'Krem', '#f7f4ed', '#2b2a27'],
  ['eink', 'E-Kâğıt', 'linear-gradient(145deg,#ecebe6,#dfded7)', '#1a1a18'],
  ['white', 'Beyaz', '#ffffff', '#2b2a27'],
  ['sepia', 'Sepya', '#f1e4c8', '#3b2f1e'],
  ['sage', 'Adaçayı', '#e6eee4', '#223026'],
  ['sky', 'Buz Mavisi', '#e8eff6', '#1e2a38'],
  ['dark', 'Koyu', '#1c1b19', '#dad5c9'],
  ['navy', 'Lacivert', '#131b2b', '#d6e0ee'],
  ['forest', 'Orman', '#16221c', '#d7e3d8'],
  ['black', 'Siyah', '#000000', '#cbc7bc'],
].filter(([val]) => EINK_THEME_ENABLED || val !== 'eink');
const VIEW_OPTS = [['paged', 'Sayfalı', '▯'], ['spread', 'Çift sayfa', '◫'], ['scroll', 'Kaydırmalı', '≡']];
const SCHEMA = {
  font: p => [
    { t: 'preview' },
    { t: 'group', lab: 'Yazı tipi', items: [
      { k: 'font', t: 'font' },
    ]},
    { t: 'group', lab: 'Yazı boyutu ve kalınlık', items: [
      { k: 'size', t: 'range', lab: 'Yazı boyutu', min: 12, max: 48, step: 0.5, fmt: px },
      { k: 'weight', t: 'range', lab: 'Kalınlık', min: 300, max: 800, step: 100, fmt: v => v },
      { k: 'legibleText', t: 'check', lab: 'Okunur yazıyı otomatik düzelt', desc: 'Çok ince veya küçük yazıları düzeltir' },
    ]},
    { t: 'adv', lab: 'Gelişmiş tipografi', desc: 'Kerning, ligatürler, harf ve kelime aralığı.', items: [
      { k: 'kerning', t: 'seg', lab: 'Kerning', opts: [['auto', 'Otomatik'], ['normal', 'Açık'], ['none', 'Kapalı']] },
      { k: 'ligatures', t: 'seg', lab: 'Ligatürler', opts: [['standard', 'Standart'], ['none', 'Yok'], ['all', 'Tümü']] },
      { k: 'letter', t: 'range', lab: 'Harf aralığı', min: -0.05, max: 0.2, step: 0.01, fmt: em },
      { k: 'word', t: 'range', lab: 'Kelime aralığı', min: -0.2, max: 0.6, step: 0.02, fmt: em },
    ]},
    { t: 'adv', lab: 'Özel yazı tipi ekle', items: [
      { t: 'fontimport' },
    ]},
  ],
  layout: p => [
    { k: 'view', t: 'layout', lab: 'Okuma görünümü', items: VIEW_OPTS },
    { t: 'group', lab: 'Sayfa çevirme efektleri', show: p.view !== 'scroll', items: [
      { k: 'fx', t: 'seg', opts: [['slide', 'Kaydır'], ['fade', 'Solma'], ['none', 'Yok'], ...(book3dSupported() ? [['book', 'Kitap'], ['book2', 'Kitap 2'], ['book3', 'Kitap 3D']] : [])] },
    ]},
    { t: 'group', lab: 'Metin yerleşimi', items: [
      { k: 'align', t: 'seg', cols: 3, opts: [['start', 'Sola'], ['justify', 'Yasla'], ['center', 'Ortala']] },
      { k: 'line', t: 'range', lab: 'Satır aralığı', min: 1, max: 2.2, step: 0.05, fmt: v => numFmt(v, 2) },
    ]},
    { t: 'adv', lab: 'Kenar boşlukları ve paragraf', items: [
      { k: 'para', t: 'range', lab: 'Paragraf aralığı', min: 0, max: 150, step: 5, fmt: v => '%' + v },
      { k: 'indent', t: 'range', lab: 'İlk satır girintisi', min: 0, max: 3, step: 0.1, fmt: em },
      { k: 'marginL', t: 'range', lab: 'Yatay kenar boşluğu', min: 0, max: 100, step: 2, fmt: px },
      { k: 'marginV', t: 'range', lab: 'Dikey kenar boşluğu', min: 0, max: 80, step: 2, fmt: v => v ? px(v) : 'Otomatik' },
    ]},
    { t: 'adv', lab: 'Gelişmiş düzen', desc: 'Heceleme, metin yönü, sayfa çevirme yönü ve yayıncı stilleri.', items: [
      { k: 'hyphens', t: 'seg', lab: 'Heceleme / Tireleme', opts: [['auto', 'Otomatik'], ['manual', 'Yumuşak'], ['none', 'Yok']] },
      { k: 'maxw', t: 'range', lab: 'Maksimum metin genişliği', min: 400, max: 1200, step: 10, fmt: px },
      { k: 'overlap', t: 'range', lab: 'Kaydırma örtüşmesi', min: 0, max: 160, step: 4, fmt: px, show: p.view === 'scroll' },
      { k: 'lang', t: 'seg', lab: 'Tireleme dili', opts: [['book', 'Kitap'], ['tr', 'Türkçe'], ['en', 'English']] },
      { k: 'dir', t: 'seg', lab: 'Metin yönü', opts: [['book', 'Kitap'], ['ltr', 'Soldan sağa'], ['rtl', 'Sağdan sola']] },
      { k: 'pageDir', t: 'seg', lab: 'Sayfa çevirme yönü', opts: [['book', 'Kitap'], ['ltr', 'Soldan sağa'], ['rtl', 'Sağdan sola']] },
      { k: 'publisher', t: 'check', lab: 'Yayıncı stillerini koru' },
    ]},
  ],
  view: p => [
    { t: 'themePreview' },
    { t: 'group', lab: 'Sayfa teması', items: [
      { k: 'theme', t: 'themes' },
    ]},
    { t: 'adv', lab: 'Doku ve efekt', items: [
      { k: 'paperTex', t: 'selectRow', lab: 'Kâğıt dokusu', opts: [['none', 'Yok'], ['felt', 'Keçe'], ['laid', 'Çizgili'], ['fiber', 'Elyaf'], ['grain', 'Tane'], ['dusk', 'Akşam']] },
      { k: 'inkTex', t: 'selectRow', lab: 'Mürekkep dokusu', opts: [['none', 'Yok'], ['press', 'Matbaa'], ['carbon', 'Karbon'], ['aged', 'Eskimiş']] },
      { k: 'inkStrength', t: 'range', lab: 'Mürekkep yoğunluğu', show: p.inkTex !== 'none', min: 20, max: 100, step: 10, fmt: v => '%' + v },
      { k: 'nightImg', t: 'selectRow', lab: 'Gece görselleri', opts: [['original', 'Orijinal'], ['dim', 'Karart'], ['invert', 'Ters çevir']] },
    ]},
    { t: 'adv', lab: 'Görünüm ve okuma kontrolleri', desc: 'Üst ve alt çubuklar, kalan süre, sayfa çevirme ve vurgu ayarları.', items: [
      { k: 'bw', t: 'check', lab: 'Siyah-beyaz mod', desc: 'Tüm ekranı gri tonlara çevirir' },
      { k: 'bwAutoOnOpen', t: 'check', lab: 'Açılışta siyah-beyaz modu aç', desc: 'Her açılışta etkinleştirir' },
      { k: 'fullRead', t: 'check', lab: 'Tam ekran okuma', desc: 'Üst ve alt çubuklar dokununca görünür' },
      { k: 'showTop', t: 'check', lab: 'Üst çubukta ilerleme durumunu göster' },
      { k: 'showBot', t: 'check', lab: 'Alttaki durum çubuğunu göster' },
      { k: 'showEta', t: 'check', lab: 'Tahmini kalan süreyi göster' },
      { k: 'footMode', t: 'seg', lab: 'Alt çubuk bilgisi', show: p.showEta, opts: [['chapter', 'Bölüm'], ['book', 'Kitap'], ['page', 'Sayfa']] },
      { k: 'edgeTap', t: 'check', lab: 'Sayfaları çevirmek için kenarlara dokun' },
      { k: 'zone', t: 'seg', lab: 'Kenar dokunma bölgesi genişliği', show: p.edgeTap, opts: [[20, 'Dar'], [28, 'Orta'], [38, 'Geniş']] },
      { k: 'swipe', t: 'check', lab: 'Sayfayı çevirmek için sağa/sola kaydır' },
      { k: 'textSel', t: 'check', lab: 'Metin seçimi (Vurgu / Not)' },
      { k: 'hlColor', t: 'seg', lab: 'Varsayılan vurgu rengi', cols: 4, opts: [['#e0b84a', 'Sarı'], ['#6bb577', 'Yeşil'], ['#639cd9', 'Mavi'], ['#d9789b', 'Pembe']] },
    ]},
  ],
  sys: p => [
    { t: 'group', lab: 'Okuma', items: [
      { k: 'wakeLock', t: 'check', lab: 'Okurken ekranı açık tut', desc: 'Ekran kendiliğinden kapanmaz' },
      { k: 'footnotePopup', t: 'check', lab: 'Dipnotları açılır pencerede göster' },
      { k: 'keyNav', t: 'check', lab: 'Klavye kısayolları', desc: 'Ok tuşları, Boşluk, PageUp/PageDown' },
      { t: 'action', lab: 'Sesli okuma ayarları', run: () => openTtsSettings() },
    ]},
    { t: 'group', lab: 'Senkronizasyon · KOSync', items: [
      { k: 'autoSync', t: 'check', lab: 'Otomatik senkronizasyon', desc: 'Okuma konumunu eşitler' },
      { k: 'syncDebounceMs', t: 'range', lab: 'Senkron gecikmesi', show: p.autoSync, min: 1000, max: 30000, step: 1000, fmt: v => (v / 1000) + ' sn' },
    ]},
    { t: 'group', lab: 'Bildirimler', show: !!window.VarakNative, items: [
      { k: 'readingReminderOn', t: 'check', lab: 'Okuma hatırlatıcısı', desc: "Android'de seçilen gün ve saatte", show: !!window.VarakNative },
      { k: 'readingReminderTime', t: 'time', lab: 'Hatırlatma saati', show: !!window.VarakNative && p.readingReminderOn },
      { k: 'readingReminderDays', t: 'days', lab: 'Hatırlatma günleri', show: !!window.VarakNative && p.readingReminderOn },
    ]},
    { t: 'group', lab: 'Yedek ve gizlilik', items: [
      { k: 'backupReminderOn', t: 'check', lab: 'Yedek hatırlatması', desc: 'Yedek yoksa ya da 30 günden eskiyse ana ekranda' },
      { t: 'action', lab: 'Veri ve gizlilik', run: () => openPrivacy() },
    ]},
    { t: 'adv', lab: 'Görünüm ve başlangıç', desc: 'İçe aktarma, Atölye ve bildirim süresi seçenekleri.', items: [
      { k: 'showHomeStats', t: 'check', lab: 'Ana ekranda istatistik kartlarını göster' },
      { k: 'autoResume', t: 'check', lab: 'Açılışta son kitabı otomatik aç' },
      { k: 'autoOpenImport', t: 'check', lab: 'Tek kitap eklenince otomatik aç' },
      { k: 'pdfSendOrbit', t: 'check', lab: "PDF dönüşümünü BookOrbit'e de gönder" },
      { k: 'curlDurationMs', t: 'range', lab: 'Sayfa kıvrım animasyon süresi', min: 150, max: 1200, step: 30, fmt: v => v + ' ms' },
      { k: 'toastMs', t: 'range', lab: 'Bilgi bildirimi süresi', min: 1000, max: 8000, step: 200, fmt: v => nf(v / 1000, 1) + ' sn' },
    ]},
    { t: 'adv', lab: 'Kitaplık ve istatistik', desc: 'Varsayılan sıralama, kitaplık görünümü ve günlük okuma hedefi.', items: [
      { k: 'homeSort', t: 'select', lab: 'Varsayılan kitaplık sıralaması', opts: [['recent', 'Son okunan'], ['added', 'Yeni eklenen'], ['title', 'Başlık'], ['author', 'Yazar'], ['progress', 'İlerleme (%)'], ['series', 'Seri sırası'], ['readTime', 'Okuma süresi'], ['pages', 'Sayfa sayısı']] },
      { k: 'homeSortDir', t: 'seg', lab: 'Varsayılan sıralama yönü', cols: 2, opts: [['desc', 'Azalan ↓'], ['asc', 'Artan ↑']] },
      { k: 'homeView', t: 'seg', lab: 'Ana ekran kitap görünümü', opts: [['spine', 'Raflar'], ['cover', 'Kapaklar'], ['collections', 'Koleksiyonlar']] },
      { k: 'dailyGoalMin', t: 'range', lab: 'Günlük okuma hedefi', min: 5, max: 240, step: 5, fmt: v => v + ' dk' },
    ]},
    { t: 'adv', lab: 'Gelişmiş sistem ayarları', desc: 'Davranış süreleri ve istatistik eşikleri.', items: [
      { k: 'metaSaveDelayMs', t: 'range', lab: 'Konum kaydı gecikmesi', desc: 'Sayfa değiştikten sonra okuma konumunun yerel kayda yazılma gecikmesi.', min: 200, max: 5000, step: 100, fmt: v => v + ' ms' },
      { k: 'statsFlushSec', t: 'range', lab: 'İstatistik kayıt aralığı', desc: 'Okuma süresinin ne sıklıkla kalıcı depoya yazılacağı. Sonraki turdan itibaren geçerli.', min: 10, max: 300, step: 10, fmt: v => v + ' sn' },
      { k: 'jumpBannerMs', t: 'range', lab: '"Geri dön" bandı süresi', desc: 'Atlama sonrası çıkan geri dönüş bandının ekranda kalma süresi.', min: 3000, max: 30000, step: 1000, fmt: v => (v / 1000) + ' sn' },
      { k: 'longPressMs', t: 'range', lab: 'Uzun basma süresi', desc: 'Kitaba veya başlığa uzun basarak menü açmak için gereken süre.', min: 300, max: 1200, step: 50, fmt: v => v + ' ms' },
      { k: 'idleTimeoutSec', t: 'range', lab: 'Boşta bekleme sınırı', desc: 'Bu süre boyunca etkileşim olmazsa okuma sayacı duraklatılır.', min: 30, max: 600, step: 15, fmt: v => v + ' sn' },
      { k: 'streakMinSec', t: 'range', lab: 'Seri için günlük minimum süre', desc: 'Bir günün okuma serisine sayılması için gereken en az süre.', min: 30, max: 3600, step: 30, fmt: v => fmtDur(v) },
      { k: 'donePct', t: 'range', lab: 'Bitirilen kitap eşiği', desc: 'Bu yüzdeye ulaşan kitaplar "Bitirildi" olarak sayılır.', min: 80, max: 100, step: 1, fmt: v => '%' + v },
    ]},
  ],
};
let aaTab = 'font';
const openAdv = new Set();
function defName(it) {
  const d = DEF[it.k];
  if (it.t === 'check') return d ? 'Açık' : 'Kapalı';
  if (it.t === 'range') return it.fmt(d);
  if (it.t === 'themes' || it.t === 'swatches') { const s = THEME_SWATCHES.find(x => x[0] === d); return s ? s[1] : String(d); }
  const o = (it.opts || []).find(x => String(x[0]) === String(d)); return o ? o[1] : String(d);
}
function defTag(it, p) {
  if (!it.k || DEF[it.k] === undefined) return null;
  if (String(p[it.k]) === String(DEF[it.k])) return null;
  const el = document.createElement('button');
  el.className = 'dflt';
  el.type = 'button';
  el.textContent = '↺';
  el.title = 'Varsayılana dön: ' + defName(it);
  el.setAttribute('aria-label', 'Varsayılana dön');
  el.onclick = ev => { ev.preventDefault(); ev.stopPropagation(); setPref(it.k, DEF[it.k]); renderAa(); };
  return el;
}
function fontDisplayName(val) {
  const key = String(val);
  if (key.startsWith('custom:')) {
    const f = customFonts.find(x => 'custom:' + x.id === key);
    return f ? f.name : 'Özel yazı tipi';
  }
  const o = FONT_OPTS().find(x => String(x[0]) === key);
  return o ? String(o[1]).replace(/\s*\([^)]*\)\s*$/, '') : key;
}
function changeAaSize(delta) {
  const p = P(); const next = Math.max(12, Math.min(48, Math.round((p.size + delta) * 2) / 2));
  if (next === p.size) return;
  setPref('size', next, true);
  const r = document.querySelector('#aaBody input[type=range][data-k="size"]');
  if (r) r.value = next;
  const v = document.querySelector('#aaBody .v[data-v="size"]');
  if (v) v.textContent = px(next);
}
function previewThemeColors(p) {
  const th = resolvedTheme(p.theme);
  const sw = THEME_SWATCHES.find(x => x[0] === th);
  const live = themeColors();
  const bg = th === 'eink' ? '#e8e7e2' : (sw ? sw[2] : live.bg);
  const fg = sw ? sw[3] : live.fg;
  return { bg, fg };
}
function elapsedPaperStyle(el, p, bgOverride) {
  const bg = bgOverride || themeColors().bg;
  if (!window.VarakPaperInk) return;
  const ps = window.VarakPaperInk.buildPaperStyle({
    kind: p.paperTex || 'none',
    dark: isDarkTheme(resolvedTheme(p.theme)),
    bg,
    bw: !!gp.bw,
  });
  el.style.backgroundImage = ps.active ? ps.backgroundImage : '';
  el.style.backgroundSize = ps.active ? ps.backgroundSize : '';
  el.style.backgroundRepeat = ps.active ? ps.backgroundRepeat : '';
}
function renderAaPreviewCard(container) {
  const p = P();
  const d = document.createElement('div'); d.className = 'preview aaPreview'; d.id = 'aaPrev';
  const txt = document.createElement('div'); txt.className = 'pvText'; txt.id = 'aaPrevText';
  txt.textContent = 'Akşam ışığı taş duvarlara vurdu. Meydan yavaşça sessizleşti.';
  const row = document.createElement('div'); row.className = 'pvRow';
  const meta = document.createElement('span'); meta.className = 'pvMeta'; meta.id = 'aaPrevMeta';
  const stepper = document.createElement('div'); stepper.className = 'stepper';
  stepper.setAttribute('aria-label', 'Yazı boyutu');
  const minus = document.createElement('button'); minus.type = 'button'; minus.textContent = 'A−'; minus.setAttribute('aria-label', 'Yazıyı küçült'); minus.onclick = () => changeAaSize(-0.5);
  const val = document.createElement('output'); val.id = 'aaPrevSize'; val.className = 'pvSize';
  const plus = document.createElement('button'); plus.type = 'button'; plus.textContent = 'A+'; plus.setAttribute('aria-label', 'Yazıyı büyüt'); plus.onclick = () => changeAaSize(0.5);
  stepper.append(minus, val, plus); row.append(meta, stepper); d.append(txt, row);
  container.append(d); paintPreview();
}
function renderAaThemePreview(container) {
  const d = document.createElement('div'); d.className = 'reading-preview aaThemePreview'; d.id = 'aaThemePrev';
  const small = document.createElement('small'); small.textContent = 'Sayfa önizlemesi';
  const txt = document.createElement('p'); txt.id = 'aaThemePrevText'; txt.textContent = 'Akşam ışığı sayfanın kenarına vurdu.';
  d.append(small, txt); container.append(d); paintThemePreview();
}
function renderAaLayout(container, it, p) {
  const sec = document.createElement('section'); sec.className = 'aaGroupCard';
  const h = document.createElement('h3'); h.className = 'aaGroupTitle'; h.textContent = it.lab; sec.append(h);
  const grid = document.createElement('div'); grid.className = 'aaLayoutGrid';
  for (const [val, name, glyph] of it.items) {
    const b = document.createElement('button'); b.type = 'button';
    const on = String(p[it.k]) === String(val);
    b.className = 'aaLayoutBtn' + (on ? ' on' : ''); b.setAttribute('aria-pressed', String(on));
    const icEl = document.createElement('b'); icEl.textContent = glyph;
    const nm = document.createElement('span'); nm.textContent = name;
    b.append(icEl, nm); b.onclick = () => setPref(it.k, val); grid.append(b);
  }
  const mode = Math.max(0, it.items.findIndex(x => String(x[0]) === String(p[it.k])));
  const mini = document.createElement('div'); mini.className = 'aaMiniPage'; mini.dataset.mode = String(mode); mini.setAttribute('aria-hidden', 'true');
  for (let k = 0; k < 2; k++) {
    const pg = document.createElement('div');
    for (let j = 0; j < 4; j++) pg.append(document.createElement('i'));
    mini.append(pg);
  }
  sec.append(grid, mini); container.append(sec);
}
function renderAaFont(container, it, p) {
  const quick = FONT_QUICK.map(([v, n]) => [v, n]);
  if (String(p.font) && !quick.some(([v]) => v === String(p.font))) quick.push([p.font, fontDisplayName(p.font)]);
  const grid = document.createElement('div'); grid.className = 'aaFontGrid';
  for (const [val, name] of quick) {
    const b = document.createElement('button'); b.type = 'button';
    const on = String(p.font) === String(val);
    b.className = 'aaFontCard' + (on ? ' on' : ''); b.setAttribute('aria-pressed', String(on));
    const aa = document.createElement('b'); aa.textContent = 'Aa';
    aa.style.fontFamily = fontStack({ font: val }) || FONT_BASE['system-serif'];
    const nm = document.createElement('span'); nm.textContent = name;
    b.append(aa, nm); b.onclick = () => setPref('font', val); grid.append(b);
  }
  container.append(grid);
  const s = document.createElement('select');
  let found = false;
  for (const [grpName, grpOpts] of FONT_GROUPS()) {
    const og = document.createElement('optgroup'); og.label = grpName;
    for (const [val, name] of grpOpts) {
      const o = document.createElement('option'); o.value = val;
      o.textContent = name + (String(DEF.font) === String(val) ? ' (varsayılan)' : '');
      if (String(val) === String(p.font)) found = true;
      og.append(o);
    }
    s.append(og);
  }
  if (!found && p.font && FONT_BASE[p.font]) {
    const o = document.createElement('option'); o.value = p.font; o.textContent = p.font; s.append(o);
  }
  s.value = p.font; if (s.value !== String(p.font)) s.value = 'literata';
  s.onchange = () => setPref('font', s.value);
  s.setAttribute('aria-label', 'Tüm yazı tipleri');
  const row = document.createElement('div'); row.className = 'fontAllRow';
  const lbl = document.createElement('span'); lbl.className = 'fontAllLab'; lbl.textContent = 'Tüm yazı tipleri';
  row.append(lbl, s);
  if (String(p.font).startsWith('custom:')) {
    const del = document.createElement('button'); del.type = 'button'; del.className = 'outline fontDel'; del.innerHTML = ic('trash'); del.setAttribute('aria-label', 'Yazı tipini sil');
    del.onclick = async () => {
      const fid = p.font.slice(7);
      await DB.del('fonts', fid);
      await loadCustomFonts();
      setPref('font', 'literata');
      renderAa();
      toast('Yazı tipi silindi');
    };
    row.append(del);
  }
  container.append(row);
}
function renderAaThemes(container, it, p) {
  const grid = document.createElement('div'); grid.className = 'aaThemeGrid';
  const list = [...THEME_SWATCHES].sort((a, b) => (a[0] === 'auto' ? -1 : 0) - (b[0] === 'auto' ? -1 : 0));
  for (const [val, name, bg, fg] of list) {
    const b = document.createElement('button'); b.type = 'button';
    const on = String(p[it.k]) === String(val);
    b.className = 'aaThemeBtn' + (val === 'auto' ? ' auto-theme' : '') + (on ? ' on' : '');
    b.setAttribute('aria-pressed', String(on));
    const aa = document.createElement('b'); aa.className = 'aaThemeAa'; aa.textContent = 'Aa';
    if (val === 'auto') { aa.style.background = 'linear-gradient(135deg,#f7f4ed 50%,#1c1b19 50%)'; aa.style.color = '#a77654'; }
    else { aa.style.background = bg; aa.style.color = fg; }
    const nm = document.createElement('span'); nm.textContent = name;
    b.append(aa, nm); b.onclick = () => setPref(it.k, val); grid.append(b);
  }
  container.append(grid);
}
function renderAaItems(items, container, p, opts = {}) {
  for (const it of items) {
    if (it.show === false) continue;
    if (it.t === 'preview') { renderAaPreviewCard(container); continue; }
    if (it.t === 'themePreview') { renderAaThemePreview(container); continue; }
    if (it.t === 'action') {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'outline aaActionBtn';
      b.textContent = it.lab; b.onclick = it.run; container.append(b); continue;
    }
    if (it.t === 'layout') { renderAaLayout(container, it, p); continue; }
    if (it.t === 'themes') { renderAaThemes(container, it, p); continue; }
    if (it.t === 'font') { renderAaFont(container, it, p); continue; }
    if (it.t === 'fontimport') {
      const wrap = document.createElement('div'); wrap.className = 'aaFontImport';
      const b = document.createElement('button'); b.type = 'button'; b.className = 'outline aaFontImportBtn';
      b.innerHTML = ic('plus') + '<span>Yazı tipi dosyası seç</span>';
      b.onclick = () => $('#fontFile').click();
      const hint = document.createElement('small'); hint.textContent = '.ttf, .otf, .woff veya .woff2';
      wrap.append(b, hint); container.append(wrap); continue;
    }
    if (it.t === 'group') {
      const sec = document.createElement('section'); sec.className = 'aaGroupCard';
      if (it.lab) { const h = document.createElement('h3'); h.className = 'aaGroupTitle'; h.textContent = it.lab; sec.append(h); }
      for (const sub of it.items) {
        if (sub.show === false) continue;
        renderAaItems([sub], sec, p, { inGroup: true });
      }
      container.append(sec); continue;
    }
    if (it.t === 'adv') {
      const det = document.createElement('details'); det.className = 'adv aaFold aaGroupCard';
      const sum = document.createElement('summary'); sum.textContent = it.lab;
      const body = document.createElement('div'); body.className = 'advBody';
      const inner = document.createElement('div'); inner.className = 'advInner';
      if (it.desc) { const d = document.createElement('p'); d.className = 'aaFoldDesc'; d.textContent = it.desc; inner.append(d); }
      body.append(inner); det.append(sum, body);
      det.open = openAdv.has(it.lab);
      if (det.open) det.classList.add('show');
      renderAaItems(it.items, inner, p, { inFold: true });
      Mo.accordion(det, sum, open => { if (open) openAdv.add(it.lab); else openAdv.delete(it.lab); });
      container.append(det); continue;
    }
    if (it.t === 'selectRow' || it.t === 'select') {
      const row = document.createElement('div'); row.className = 'aaSelectRow';
      const id = 'aaSel_' + it.k;
      const lb = document.createElement('label'); lb.textContent = it.lab; lb.htmlFor = id;
      const sel = document.createElement('select'); sel.id = id;
      for (const [val, name] of it.opts) { const o = document.createElement('option'); o.value = val; o.textContent = name; sel.append(o); }
      sel.value = String(p[it.k]); if (sel.value !== String(p[it.k])) sel.value = String(it.opts[0][0]);
      sel.onchange = () => setPref(it.k, sel.value);
      row.append(lb, sel);
      container.append(row); continue;
    }
    if (it.t === 'check') {
      const checkPrefs = ['bw', 'bwAutoOnOpen'].includes(it.k) ? gp : p;
      const l = document.createElement('label'); l.className = 'aaSwitchRow';
      const tw = document.createElement('span'); tw.className = 'aaSwitchTxt';
      const bEl = document.createElement('b'); bEl.textContent = it.lab; tw.append(bEl);
      if (it.desc) { const sm = document.createElement('small'); sm.textContent = it.desc; tw.append(sm); }
      const ctl = document.createElement('span'); ctl.className = 'aaSwitchCtl';
      const dt = defTag(it, checkPrefs); if (dt) ctl.append(dt);
      const i = document.createElement('input'); i.type = 'checkbox'; i.checked = !!checkPrefs[it.k];
      i.setAttribute('role', 'switch');
      i.setAttribute('aria-checked', String(i.checked));
      const sw = document.createElement('span'); sw.className = 'orbSw'; sw.setAttribute('aria-hidden', 'true');
      i.onchange = () => { i.setAttribute('aria-checked', String(i.checked)); setPref(it.k, i.checked); };
      ctl.append(i, sw);
      l.append(tw, ctl);
      container.append(l); continue;
    }
    if (it.t === 'time') {
      const row = document.createElement('label'); row.className = 'aaSelectRow aaTimeRow';
      const lb = document.createElement('span'); lb.textContent = it.lab;
      const input = document.createElement('input'); input.type = 'time'; input.value = p[it.k];
      input.onchange = () => setPref(it.k, input.value);
      row.append(lb, input); container.append(row); continue;
    }
    if (it.t === 'days') {
      const wrap = document.createElement('div'); wrap.className = 'aaDaysWrap';
      const lab = document.createElement('div'); lab.className = 'fl-lab'; lab.textContent = it.lab; wrap.append(lab);
      const row = document.createElement('div'); row.className = 'aaDays';
      for (const [day, name] of [[1, 'Pzt'], [2, 'Sal'], [3, 'Çar'], [4, 'Per'], [5, 'Cum'], [6, 'Cmt'], [7, 'Paz']]) {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = name;
        const on = p[it.k].includes(day);
        b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
        b.onclick = () => { const days = p[it.k].includes(day) ? p[it.k].filter(x => x !== day) : [...p[it.k], day].sort((a, b) => a - b); setPref(it.k, days); };
        row.append(b);
      }
      wrap.append(row); container.append(wrap); continue;
    }
    if (it.t === 'range') {
      const lab = document.createElement('label'); lab.className = 'aaRange';
      const head = document.createElement('span'); head.className = 'aaRangeHead';
      const nm = document.createElement('span'); nm.className = 'aaRangeName'; nm.textContent = it.lab;
      const v = document.createElement('output'); v.className = 'v'; v.dataset.v = it.k; v.textContent = it.fmt(p[it.k]);
      head.append(nm); const dt = defTag(it, p); if (dt) head.append(dt); head.append(v);
      const r = document.createElement('input'); r.type = 'range'; r.dataset.k = it.k; r.min = it.min; r.max = it.max; r.step = it.step; r.value = p[it.k];
      r.setAttribute('aria-label', it.lab);
      r.oninput = () => { const n = +r.value; v.textContent = it.fmt(n); setPref(it.k, n, true); };
      lab.append(head, r); container.append(lab);
      if (it.desc) { const dd = document.createElement('div'); dd.className = 'opt-desc'; dd.textContent = it.desc; container.append(dd); }
      continue;
    }
    if (it.t === 'seg') {
      if (it.lab) { const lab = document.createElement('div'); lab.className = 'fl-lab'; lab.textContent = it.lab; const dt = defTag(it, p); if (dt) lab.append(dt); container.append(lab); }
      const sg = document.createElement('div'); sg.className = 'aaChoices'; if (it.cols) sg.dataset.cols = String(it.cols);
      for (const [val, name] of it.opts) {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = name;
        const on = String(p[it.k]) === String(val);
        b.className = on ? 'on' : ''; b.setAttribute('aria-pressed', String(on));
        b.onclick = () => setPref(it.k, val);
        sg.append(b);
      }
      container.append(sg);
      if (it.desc) { const dd = document.createElement('div'); dd.className = 'opt-desc'; dd.textContent = it.desc; container.append(dd); }
      continue;
    }
  }
}
function renderAa() {
  const p = P(), box = $('#aaBody'), top = box.scrollTop; box.innerHTML = '';
  const hint = $('#aaBookHint'); if (hint) hint.textContent = cur ? (cur.title || '') : '';
  $$('#aaTabs button').forEach(b => {
    const on = b.dataset.t === aaTab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  });
  const perBookOn = !!(cur && cur.prefs);
  $('#perBook').checked = perBookOn;
  $('#perBook').disabled = !cur;
  $('#perBook').setAttribute('aria-checked', String(perBookOn));
  renderAaItems(SCHEMA[aaTab](p), box, p);
  box.scrollTop = top;
  paintPreview();
}
function paintThemePreview() {
  const d = $('#aaThemePrev'); if (!d) return;
  const p = P(), st = fontStack(p), { bg, fg } = previewThemeColors(p);
  d.style.background = bg; d.style.color = fg;
  elapsedPaperStyle(d, p, bg);
  const txt = $('#aaThemePrevText');
  if (txt) {
    txt.style.fontFamily = st || FONT_BASE['system-serif'];
    txt.style.fontWeight = p.weight;
    txt.style.lineHeight = p.line;
    txt.style.fontSize = Math.min(26, Math.max(19, p.size)) + 'px';
  }
}
function paintPreview() {
  const p = P();
  const d = $('#aaPrev');
  if (d) {
    const st = fontStack(p), { bg, fg } = previewThemeColors(p);
    d.style.background = bg; d.style.color = fg;
    elapsedPaperStyle(d, p, bg);
    const txt = $('#aaPrevText') || d;
    txt.style.fontFamily = st || FONT_BASE['system-serif'];
    txt.style.fontWeight = p.weight;
    txt.style.lineHeight = p.line;
    txt.style.fontSize = p.size + 'px';
    txt.style.textAlign = p.align === 'justify' ? 'justify' : (p.align === 'center' ? 'center' : 'left');
    const sizeTxt = numFmt(p.size, 1);
    const sizeEl = $('#aaPrevSize'); if (sizeEl) sizeEl.textContent = sizeTxt;
    const meta = $('#aaPrevMeta'); if (meta) meta.textContent = fontDisplayName(p.font);
  }
  paintThemePreview();
}
const REBUILD = new Set(['view', 'pageDir']);
const RELAYOUT = new Set(['size', 'weight', 'font', 'line', 'para', 'indent', 'word', 'letter', 'align', 'hyphens', 'lang', 'dir', 'ligatures', 'kerning',
  'maxw', 'marginL', 'marginV', 'publisher', 'showTop', 'showBot', 'textSel', 'fullRead', 'legibleText']);
const RERENDER_AA = new Set(['view', 'theme', 'font', 'kerning', 'ligatures', 'align', 'hyphens', 'lang', 'dir', 'fx', 'pageDir', 'nightImg', 'bw', 'paperTex', 'inkTex', 'edgeTap', 'autoSync', 'hlColor', 'homeSort', 'homeSortDir', 'legibleText', 'showEta', 'footMode', 'readingReminderOn', 'readingReminderTime', 'readingReminderDays']);
let rebuildT;
// Kitaba özel tercih açıkken bile her zaman genel (gp) olan ayarlar
const GLOBAL_KEYS = new Set(['bw', 'bwAutoOnOpen', 'dailyGoalMin', 'homeView', 'homeSort', 'homeSortDir', 'statsFlushSec', 'jumpBannerMs', 'metaSaveDelayMs', 'longPressMs', 'readingReminderOn', 'readingReminderTime', 'readingReminderDays', 'backupReminderOn', 'ttsModel', 'ttsVoice', 'ttsRate', 'ttsAutoFallback']);
function syncReadingReminderPrefs() {
  const native = window.VarakNative;
  if (!native || typeof native.setReadingReminder !== 'function') return;
  if (gp.readingReminderOn && !native.hasNotificationPermission()) native.requestNotificationPermission();
  native.setReadingReminder(!!gp.readingReminderOn, gp.readingReminderTime, gp.readingReminderDays.join(','));
}
function setPref(k, v, live) {
  const p = P(); p[k] = v;
  const clean = window.VarakSettings.sanitizePrefs(p, !!window.VarakNative);
  Object.assign(p, clean);
  if (k === 'pdfSendOrbit') {
    gp.pdfSendOrbit = p.pdfSendOrbit;
    if ($('#pdfSendOrbit')) $('#pdfSendOrbit').checked = !!p.pdfSendOrbit;
    localStorage.setItem('varak.pdfSendOrbit', p.pdfSendOrbit ? '1' : '0');
  }
  if (k === 'homeSort' || k === 'showHomeStats' || k === 'donePct' || GLOBAL_KEYS.has(k)) {
    gp[k] = p[k];
    if (k === 'homeView') {
      homeView = gp.homeView;
      $$('#hViewSeg button').forEach(x => {
        const on = x.dataset.v === homeView;
        x.classList.toggle('on', on);
        x.setAttribute('aria-pressed', String(on));
      });
    }
    if (cur && cur.prefs) { try { localStorage.setItem('varak.prefs', JSON.stringify(gp)); } catch {} }
    if (!cur) renderHome();
  }
  if (k === 'wakeLock') { if (p.wakeLock) reqWakeLock(); else relWakeLock(); }
  if (['readingReminderOn', 'readingReminderTime', 'readingReminderDays'].includes(k)) syncReadingReminderPrefs();
  savePrefs();
  if (cur && cur.prefs && (k === 'bw' || k === 'bwAutoOnOpen')) localStorage.setItem('varak.prefs', JSON.stringify(gp));
  applyLayout(); restyleAll(); paintPreview();
  if (k === 'theme') repaintHighlights();
  if ((k === 'showEta' || k === 'footMode') && cur) {
    if (typeof paintFootStat === 'function') paintFootStat();
    if (typeof $ === 'function' && $('#mMore') && !$('#mMore').hidden && typeof paintMoreEta === 'function') paintMoreEta(cur);
  }
  if (REBUILD.has(k)) { clearTimeout(rebuildT); rebuildT = setTimeout(rebuild, 150); }
  else if (RELAYOUT.has(k)) reflow(live ? 200 : 60, true);
  if (RERENDER_AA.has(k)) renderAa();
}
async function rebuild() {
  if (!fv || !cur) return;
  restyleAll();
}
$$('#aaTabs button').forEach(b => (b.onclick = () => { aaTab = b.dataset.t; renderAa(); $('#aaBody').scrollTop = 0; }));
function openAaModal() {
  openAdv.clear();
  renderAa();
  openModal('#mAa');
  syncReaderDockControls();
}
$('#perBook').onchange = e => {
  if (!cur) return;
  e.target.setAttribute('aria-checked', String(!!e.target.checked));
  const wasView = P().view, wasDir = P().pageDir;
  if (e.target.checked) cur.prefs = { ...gp }; else delete cur.prefs;
  flushMeta(); applyLayout(); restyleAll();
  if (wasView !== P().view || wasDir !== P().pageDir) rebuild();
  else reflow(60);
  renderAa();
};
async function applyPrefsSnapshot(targetBookId, snapshot, prevHomeView, prevPdfSend) {
  const clean = window.VarakSettings.sanitizePrefs(window.VarakConfirmUndo.clonePrefs(snapshot), !!window.VarakNative);
  const wasView = P().view, wasDir = P().pageDir, wasTheme = P().theme;
  if (targetBookId) {
    if (cur && cur.id === targetBookId && cur.prefs) {
      for (const k of Object.keys(cur.prefs)) delete cur.prefs[k];
      Object.assign(cur.prefs, clean);
      await flushMeta();
    } else {
      const fresh = await DB.get('books', targetBookId);
      if (fresh) {
        fresh.prefs = clean;
        await DB.put('books', fresh);
      }
      return;
    }
  } else {
    for (const k of Object.keys(gp)) delete gp[k];
    Object.assign(gp, clean);
    try { localStorage.setItem('varak.prefs', JSON.stringify(gp)); } catch {}
    homeView = prevHomeView || gp.homeView || homeView;
    $$('#hViewSeg button').forEach(x => {
      const on = x.dataset.v === homeView;
      x.classList.toggle('on', on);
      x.setAttribute('aria-pressed', String(on));
    });
    if ($('#pdfSendOrbit')) $('#pdfSendOrbit').checked = !!gp.pdfSendOrbit;
    try {
      if (prevPdfSend === null || prevPdfSend === undefined) localStorage.removeItem('varak.pdfSendOrbit');
      else localStorage.setItem('varak.pdfSendOrbit', prevPdfSend);
    } catch {}
  }
  const active = P();
  applyLayout();
  restyleAll();
  paintPreview();
  if (wasTheme !== active.theme) repaintHighlights();
  if (cur) {
    if (typeof paintFootStat === 'function') paintFootStat();
    if ($('#mMore') && !$('#mMore').hidden && typeof paintMoreEta === 'function') paintMoreEta(cur);
  }
  syncReadingReminderPrefs();
  if (active.wakeLock) reqWakeLock(); else relWakeLock();
  if (!cur) renderHome();
  if (wasView !== active.view || wasDir !== active.pageDir) rebuild(); else reflow(60);
  renderAa();
}
$('#aaReset').onclick = async () => {
  if (!(await askConfirm({
    title: 'Ayarları sıfırla',
    message: 'Tüm okuma ve sistem ayarları varsayılanlara sıfırlansın mı?',
    confirmText: 'Sıfırla',
    cancelText: 'Vazgeç',
    danger: true,
  }))) return;
  const targetBookId = cur && cur.prefs ? cur.id : null;
  const prevPrefs = window.VarakConfirmUndo.clonePrefs(P());
  const prevHomeView = homeView;
  let prevPdfSend = null;
  try { prevPdfSend = localStorage.getItem('varak.pdfSendOrbit'); } catch {}
  await applyPrefsSnapshot(targetBookId, DEF, DEF.homeView, DEF.pdfSendOrbit ? '1' : '0');
  pendingDel.add('prefs:reset' + (targetBookId ? ':' + targetBookId : ''), {
    label: 'Ayarlar sıfırlandı',
    undoLabel: 'Ayarları sıfırlamayı geri al',
    hideKey: false,
    commit: () => {},
    undo: async () => {
      await applyPrefsSnapshot(targetBookId, prevPrefs, prevHomeView, prevPdfSend);
      toast('Önceki ayarlar geri yüklendi');
    },
  });
};
$('#fontFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const id = uid().slice(0, 8);
  await DB.put('fonts', { id, name: f.name.replace(/\.[^.]+$/, ''), blob: f });
  await loadCustomFonts(); restyleAll(); setPref('font', 'custom:' + id); renderAa(); toast('Yazı tipi eklendi');
};

/* ---------- KOSync + CrossPoint Sync (Süre, Alıntı, Not, Yer İşareti) ---------- */
const syncOn = () => !wiping && !!(conn.sync && conn.syncUser);
const docHash = m => (conn.docId === 'filename' ? m.hashName : m.hashContent);
function ks(path, opts = {}) {
  return fetch(conn.sync.replace(/\/$/, '') + path, {
    ...opts,
    headers: { Accept: 'application/vnd.koreader.v1+json', 'Content-Type': 'application/json', 'x-auth-user': conn.syncUser, 'x-auth-key': md5(conn.syncPass), ...opts.headers },
  });
}
function scheduleSync() { if (!syncOn() || !P().autoSync || isSampleBook(cur)) return; clearTimeout(syncT); syncT = setTimeout(() => syncPush(false), P().syncDebounceMs || 4000); }
const syncAccount = () => (syncOn() ? conn.sync.replace(/\/$/, '') + '|' + conn.syncUser : '');
function progressBody(b) {
  const prog = b.cfi || ('pct:' + (b.pct || 0).toFixed(4));
  const metadata = { title: b.title || undefined, authors: b.author || undefined, filename: b.filename || undefined };
  return JSON.stringify({ document: docHash(b), progress: prog, percentage: b.pct || 0, device: conn.device || 'Varak', device_id: deviceId, metadata });
}
function buildSyncProgressRequest(force = false) {
  if (!syncOn() || !cur || isSampleBook(cur)) return null;
  const path = force ? '/api/v1/progress' : '/syncs/progress';
  return {
    url: conn.sync.replace(/\/$/, '') + path,
    authUser: conn.syncUser,
    authKey: md5(conn.syncPass),
    body: progressBody(cur),
  };
}
// Sunucunun aldığı konumu "anlaşılan konum" olarak yazar (kitap bu arada kapanmış olabilir)
async function markSynced(id, account, pct, at) {
  const open = cur && cur.id === id;
  const b = open ? cur : await DB.get('books', id);
  if (!b || isSampleBook(b)) return;
  VarakSync.setBase(b, account, pct, at);
  if (open) queueMeta(); else await DB.put('books', b);
}
async function syncPush(keep, force = false) {
  if (!syncOn() || !cur || isSampleBook(cur)) return false;
  if (!force && !bookDirty) return false;
  const req = buildSyncProgressRequest(force);
  if (!req) return false;
  const sentVer = placeVer;
  const session = readerSession.current, sentBook = cur;
  const sentBookId = sentBook.id;
  const sent = { account: syncAccount(), pct: cur.pct || 0, at: cur.posAt };
  try {
    let r = await ks(force ? '/api/v1/progress' : '/syncs/progress', { method: 'PUT', keepalive: !!keep, body: req.body });
    if (force && r.status === 404) {
      r = await ks('/syncs/progress', { method: 'PUT', keepalive: !!keep, body: req.body });
    }
    if (r.ok && session?.active && cur === sentBook && placeVer === sentVer) bookDirty = false;
    // Kapanış PUT'u tamamlanabilir. Sonuç, sonradan açılmış bir oturumun durumuna uygulanmaz.
    if (r.ok && (session?.active || cur?.id !== sentBookId)) {
      markSynced(sentBookId, sent.account, sent.pct, sent.at).catch(() => {});
    }
    if (session?.active) $('#syncDot').className = r.ok ? 'ok' : 'err';
    if (r.ok) syncDiagSafe({ ok: true });
    else syncDiagSafe({ operation: 'position', category: syncDiagHttpCategory(r.status), status: r.status, books: 1 });
    return r.ok;
  } catch {
    if (session?.active) $('#syncDot').className = 'err';
    syncDiagSafe({ operation: 'position', category: 'network', status: 0, books: 1 });
    return false;
  }
}
/* Not, yer imi ve okuma oturumu: gönderilene kadar cihazda bekleyen kuyruk (parola içermez).
   Yalnız uygulama açıkken gönderilir; işletim sistemi arka plan işi yoktur. */
const syncQueue = VarakSync.createQueue({
  storage: localStorage,
  account: syncAccount,
  send: (e, keepalive) => (e.kind === 'session'
    ? ks('/api/v1/stats/sessions', { method: 'PUT', keepalive: !!keepalive, body: JSON.stringify({ device_id: deviceId, items: [e.payload] }) })
    : ks(`/api/v1/${e.kind === 'clip' ? 'clippings' : 'bookmarks'}/${e.doc}`, { method: 'PUT', keepalive: !!keepalive, body: JSON.stringify({ items: [e.payload] }) })),
});
const flushQueue = keepalive => (syncOn() && conn.syncPass ? syncQueue.flush(keepalive) : Promise.resolve());
/* ---------- Eşitleme tanı kaydı (gizlilik korumalı) ---------- */
const syncDiag = VarakSync.createSyncDiag({ storage: localStorage });
const syncDiagBackend = () => (syncOn() ? 'crosspoint' : conn.opds ? 'bookorbit' : 'none');
const syncDiagHttpCategory = status => (status === 401 ? 'auth' : [404, 405, 501].includes(status) ? 'unsupported' : status ? 'http' : 'network');
const syncDiagSummary = () => {
  let version = '';
  try { version = INSTALLED_VERSION; } catch {}
  return VarakSync.formatSyncSummary(syncDiag.read(), { backend: syncDiagBackend(), appVersion: version });
};
function refreshSyncDiagUi() {
  const el = $('#orbDiagText');
  if (el) el.textContent = syncDiagSummary();
}
function syncDiagSafe(ev = {}) {
  try {
    if (ev && ev.ok) syncDiag.ok({ clearError: !!ev.clearError });
    else syncDiag.fail(ev || {});
    refreshSyncDiagUi();
  } catch {}
}
async function copyPlainText(text) {
  const value = String(text ?? '');
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {}
  }
  let ta = null, ok = false;
  try {
    ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.className = 'orbCopyProxy';
    document.body.appendChild(ta);
    if (typeof ta.focus === 'function') ta.focus();
    if (typeof ta.select === 'function') ta.select();
    if (typeof ta.setSelectionRange === 'function') ta.setSelectionRange(0, value.length);
    ok = document.execCommand('copy') === true;
  } finally {
    try { if (ta && typeof ta.remove === 'function') ta.remove(); } catch {}
  }
  if (!ok) throw new Error('Kopyalanamadı');
  return true;
}
window.addEventListener('online', () => { flushQueue(); });
setInterval(() => { if (document.visibilityState === 'visible' && syncOn() && syncQueue.size()) flushQueue(); }, 60000);
const deletedThisRun = new Set();
function cancelQueuedSyncDelete(kind, doc, id) {
  if (id) deletedThisRun.delete(id);
  if (!syncOn() || !doc || !id || typeof syncQueue.remove !== 'function') return false;
  return syncQueue.remove(kind, doc, id);
}
function queueSync(kind, doc, id, payload) {
  if (!syncOn() || !doc) return Promise.resolve();
  if (payload.deleted) deletedThisRun.add(id);
  else deletedThisRun.delete(id);
  if (!syncQueue.put(kind, doc, id, payload)) toast('Eşitleme kuyruğu yazılamadı', 4000);
  return flushQueue(kind === 'session' && document.visibilityState === 'hidden');
}
function saveLocalSession(sess) {
  if (!sess || sess.sec < 5) return;
  const rec = {
    id: sess.id,
    bookId: sess.bookId,
    doc: sess.doc || '',
    title: sess.title || '',
    start: sess.startedAt,
    secs: sess.sec,
    tz: Number.isFinite(sess.tz) ? sess.tz : -new Date().getTimezoneOffset(),
    from: Math.round((sess.fromPct || 0) * 10000) / 10000,
    to: Math.round((sess.toPct != null ? sess.toPct : (sess.fromPct || 0)) * 10000) / 10000,
  };
  DB.put('sessions', rec).catch(() => {});
}
let tlRemoteCache = null;
async function fetchRemoteSessions(force = false) {
  if (!syncOn() || !window.VarakTimeline) return { items: [], offline: false, synced: false };
  if (!force && tlRemoteCache && Date.now() - tlRemoteCache.at < 60000) {
    return { items: tlRemoteCache.items, offline: false, synced: true };
  }
  try {
    const tz = -new Date().getTimezoneOffset();
    const r = await ks('/api/v1/stats/sessions/export?tz=' + encodeURIComponent(String(tz)), {
      headers: { Accept: 'application/x-ndjson, application/json, text/plain, */*' },
    });
    if (!r.ok) return { items: tlRemoteCache ? tlRemoteCache.items : [], offline: true, synced: false };
    const text = await r.text();
    const items = VarakTimeline.parseExport(text);
    tlRemoteCache = { at: Date.now(), items };
    return { items, offline: false, synced: true };
  } catch {
    return { items: tlRemoteCache ? tlRemoteCache.items : [], offline: true, synced: false };
  }
}
function syncSessionPush(readSess = readerSession.current?.reading) {
  if (!syncOn() || !readSess || readSess.sec < 10 || !readSess.doc) return;
  if (cur && cur.id === readSess.bookId && isSampleBook(cur)) return;
  const now = Math.floor(Date.now() / 1000);
  return queueSync('session', readSess.doc, readSess.id, {
    session_id: readSess.id,
    document: readSess.doc,
    started_at: readSess.startedAt,
    ended_at: Math.max(readSess.startedAt + readSess.sec, now),
    seconds: readSess.sec,
    utc_offset_minutes: -new Date().getTimezoneOffset(),
  });
}
function syncClippingPush(item, deleted = false, book = cur) {
  if (!syncOn() || !book || !item || VarakSync.isSampleBook(book)) return;
  if (window.VarakAskCore && window.VarakAskCore.isSyncableClipping && !window.VarakAskCore.isSyncableClipping(item)) return;
  if (item.type === 'ask' || item.type === 'mark') return;
  const payload = VarakSync.clipPayload(item, deleted);
  queueSync('clip', docHash(book), payload.id, payload);
}
function syncBookmarkPush(item, deleted = false, book = cur) {
  if (!syncOn() || !book || !item || VarakSync.isSampleBook(book)) return;
  const payload = VarakSync.bookmarkPayload(item, deleted);
  if (!deleted && (!payload.xpath || payload.xpath.length > VarakSync.MARK_XPATH_MAX)) {
    toast('Yer işareti konumu sunucu sınırını aşıyor; yerelde kayıtlı', 3200);
    return;
  }
  queueSync('mark', docHash(book), item.id, payload);
}
async function syncAnnotationsPull() {
  if (!syncOn() || !cur || VarakSync.isSampleBook(cur)) return false;
  const session = readerSession.current, bookId = cur.id, doc = docHash(cur), account = syncAccount();
  const active = () => session.active && syncAccount() === account;
  try {
    await flushQueue();
    if (!active()) return false;
    const before = { clip: syncQueue.pending('clip', doc), mark: syncQueue.pending('mark', doc) };
    const all = kind => VarakSync.fetchAllItems(async q => {
      if (!active()) {
        const err = new Error('Inactive');
        err.inactive = true;
        throw err;
      }
      const r = await ks(`/api/v1/${kind}/${doc}?${q}`, { signal: session.signal });
      if (!r.ok) return { ok: false, status: r.status, data: null };
      let data;
      try { data = await r.json(); }
      catch {
        const err = new Error('Invalid JSON');
        err.invalid = true;
        throw err;
      }
      let validItems = false;
      try { validItems = !!(data && typeof data === 'object' && Array.isArray(data.items)); }
      catch {}
      if (!validItems) {
        const err = new Error('Invalid items');
        err.invalid = true;
        throw err;
      }
      return { ok: true, status: r.status, data };
    }).then(items => ({ items, error: null })).catch(err => {
      const m = err && typeof err.message === 'string' ? /HTTP\s+(\d+)/.exec(err.message) : null;
      const status = m ? Number(m[1]) : 0;
      const invalid = !!(err && err.invalid === true);
      const category = status === 401 ? 'auth' : invalid ? 'invalid' : status ? syncDiagHttpCategory(status) : 'network';
      return { items: null, error: { status, category, inactive: !!(err && err.inactive === true) } };
    });
    const [clipsRes, marksRes] = await Promise.all([all('clippings'), all('bookmarks')]);
    if (!active()) return false;
    const errors = [clipsRes.error, marksRes.error].filter(Boolean);
    const complete = errors.length === 0;
    if (!complete) {
      const rank = { auth: 0, invalid: 1, unsupported: 2, http: 3, network: 4, unknown: 5 };
      const err = errors.slice().sort((a, b) => (rank[a.category] ?? 9) - (rank[b.category] ?? 9) || b.status - a.status)[0];
      syncDiagSafe({ operation: 'annotations', category: err.category, status: err.status, books: 1 });
    }
    const clips = clipsRes.items, marks = marksRes.items;
    const local = (await DB.all('saved')).filter(s => s.bookId === bookId);
    // Çekme sürerken gönderilmiş silmeler de sayılır: eski liste silineni geri getirmesin
    const pend = kind => {
      const now = syncQueue.pending(kind, doc);
      return { deleted: new Set([...before[kind].deleted, ...now.deleted, ...deletedThisRun]), upsert: new Set([...before[kind].upsert, ...now.upsert]) };
    };
    const res = VarakSync.mergeRemote({ bookId, local, clips, marks, pendingClips: pend('clip'), pendingMarks: pend('mark'), now: Date.now() });
    for (const id of res.del) { if (!active()) return false; await DB.del('saved', id); }
    for (const item of res.put) { if (!active()) return false; await DB.put('saved', item); }
    if (!active()) return false;
    const changed = res.put.length + res.del.length > 0;
    if (changed && !$('#tabSaved').hidden) renderSaved();
    if (changed) { const sv = $('#mSaved'); if (sv && !sv.hidden) renderSavedView(); }
    if (res.marksChanged && fv) await renderScrubMarks();
    if (active() && fv && locReady) await anchorHighlights();
    if (complete) syncDiagSafe({ ok: true });
    return complete;
  } catch {
    if (active()) syncDiagSafe({ operation: 'annotations', category: 'unknown', status: 0, books: 1 });
    return false;
  }
}
let notesPull = Promise.resolve(true);
/* Başka cihazdan CFI'siz gelen vurgu: metni kitapta tek yerde geçiyorsa konumlandırılıp boyanır */
const anchorTried = new Set();
function anchorHighlights() {
  const session = readerSession.current;
  if (!session?.view?.locateQuotes) return Promise.resolve();
  const book = session.book, reader = session.view;
  session.anchorRun = (session.anchorRun || Promise.resolve()).catch(() => {}).then(async () => {
    if (!session.active) return;
    const list = (await allSaved()).filter(s => s.bookId === book.id && (!s.type || s.type === 'hl') && !s.cfi && s.text && !anchorTried.has(book.id + '|' + s.id));
    if (!session.active || !list.length) return;
    const cfis = await reader.locateQuotes(list.map(s => s.text), () => !session.active);
    if (!session.active || !cfis) return;
    for (let i = 0; i < list.length; i++) {
      if (!session.active) return;
      if (!cfis[i]) { anchorTried.add(book.id + '|' + list[i].id); continue; }
      const fresh = await DB.get('saved', list[i].id);
      if (!session.active) return;
      if (!fresh || fresh.bookId !== book.id || fresh.cfi) continue;
      anchorTried.add(book.id + '|' + list[i].id);
      fresh.cfi = cfis[i];
      await DB.put('saved', fresh);
      if (cur === book && !pendingDel.has('saved:' + fresh.id)) paint(fresh.cfi, fresh.color, fresh);
    }
  });
  return session.anchorRun;
}
let pendingSyncTarget = null;
// Elle gönderme bekletmez: ekrandaki yer gider
function pushHere() { savePlace(); return syncPush(false, true); }
/* ---------- Puan (rating): CrossPoint Sync iki yönlü eşitleme ---------- */
let ratingRemoteCache = null;
const ratingUnsupportedAccounts = new Set();
const ratingIsUnsupported = account => !!account && ratingUnsupportedAccounts.has(account);
const markRatingUnsupported = (account, on) => {
  if (!account) return;
  if (on) ratingUnsupportedAccounts.add(account); else ratingUnsupportedAccounts.delete(account);
};
const fmtRating = v => {
  const n = VarakSync.normalizeRating(v);
  return n === null || n === undefined ? '' : String(n).replace('.', ',');
};
const askRatingConflict = (b, remote) => askConfirm({
  title: 'Puanlar farklı',
  message: `"${b.title}": bu cihazdaki puan ${fmtRating(b.rating) ? fmtRating(b.rating) + ' / 5' : 'yok'}, sunucudaki puan ${remote === null || remote === undefined ? 'yok' : fmtRating(remote) + ' / 5'}.\nSunucudaki puan alınsın mı?`,
  confirmText: 'Sunucudakini al',
  cancelText: 'Bu cihazdaki kalsın',
});
function renderBookRating(b) {
  const wrap = $('#baRating');
  if (!wrap) return;
  const sample = isSampleBook(b);
  wrap.hidden = sample;
  if (sample) return;
  const n = VarakSync.normalizeRating(b && b.rating);
  const val = n === undefined || n === null ? 0 : n;
  for (const btn of $$('#baStars .baStar')) {
    const i = Number(btn.dataset.star);
    const f = Math.max(0, Math.min(1, val - (i - 1)));
    btn.style.setProperty('--f', (f * 100) + '%');
    btn.classList.toggle('on', f > 0);
    btn.setAttribute('aria-label', `${i} yıldız` + (f >= 1 ? ' (seçili)' : ''));
  }
  const lab = $('#baRatingLab'), valEl = $('#baRatingVal'), clear = $('#baRatingClear'), note = $('#baRatingNote');
  if (lab) lab.textContent = val ? 'Puanın' : 'Puan ver';
  if (valEl) valEl.textContent = val ? `${fmtRating(val)} / 5` : '';
  if (clear) clear.hidden = !val;
  if (note) {
    const unsupported = ratingIsUnsupported(syncAccount());
    note.hidden = !unsupported;
    note.textContent = unsupported ? 'Sunucu puanlamayı henüz desteklemiyor; puan yalnız bu cihazda.' : '';
  }
}
function refreshRatingUi(fresh) {
  if (!fresh || !fresh.id) return;
  const copy = dst => {
    if (!dst || dst === fresh) return;
    if (Object.prototype.hasOwnProperty.call(fresh, 'rating')) dst.rating = fresh.rating; else delete dst.rating;
    if (Object.prototype.hasOwnProperty.call(fresh, 'ratingAt')) dst.ratingAt = fresh.ratingAt; else delete dst.ratingAt;
    if (fresh.ratingBase) dst.ratingBase = { ...fresh.ratingBase }; else delete dst.ratingBase;
  };
  if (cur && cur.id === fresh.id) copy(cur);
  if (bookActTarget && bookActTarget.id === fresh.id) copy(bookActTarget);
  if (Array.isArray(homeBooks)) for (const hb of homeBooks) if (hb && hb.id === fresh.id) copy(hb);
  if (bookActTarget && bookActTarget.id === fresh.id && Mo.isOpen($('#mBookAct'))) renderBookRating(bookActTarget);
}
async function saveBookRating(bookId, mutate) {
  const open = !!(cur && cur.id === bookId);
  let fresh = open ? cur : await DB.get('books', bookId);
  if (!fresh && bookActTarget && bookActTarget.id === bookId) fresh = bookActTarget;
  if (!fresh) return null;
  mutate(fresh);
  await DB.put('books', fresh);
  if (open) queueMeta();
  refreshRatingUi(fresh);
  return fresh;
}
async function fetchRemoteRatings(force = false) {
  if (!syncOn()) return { ok: false, skipped: true, map: new Map() };
  const account = syncAccount();
  if (!force && ratingRemoteCache && ratingRemoteCache.account === account && Date.now() - ratingRemoteCache.at < VarakSync.RATING_CACHE_MS) return ratingRemoteCache;
  const out = { ok: false, unsupported: false, status: 0, map: new Map(), account, at: Date.now() };
  try {
    const res = await VarakSync.fetchAllProgress(async q => {
      const r = await ks('/api/v1/progress?' + q);
      return { ok: r.ok, status: r.status, data: r.ok ? await r.json() : null };
    });
    if (!res.ok) {
      out.status = res.status || 0;
      out.unsupported = !!res.unsupported;
      if (res.unsupported) { markRatingUnsupported(account, true); ratingRemoteCache = out; }
      return out;
    }
    out.ok = true;
    out.status = 200;
    out.map = VarakSync.ratingMapFromProgress(res.items);
    ratingRemoteCache = out;
    return out;
  } catch { return out; }
}
async function syncRatingPush(book) {
  if (!syncOn() || !book || isSampleBook(book)) return { ok: false, skipped: true };
  const id = book.id;
  const fresh = (cur && cur.id === id) ? cur : ((await DB.get('books', id)) || book);
  if (isSampleBook(fresh)) return { ok: false, skipped: true };
  const doc = docHash(fresh);
  const payload = VarakSync.ratingPayload(fresh.rating);
  if (!doc || !payload) {
    syncDiagSafe({ operation: 'rating', category: 'invalid', status: 0, books: 1 });
    return { ok: false, invalid: true };
  }
  const account = syncAccount();
  const sentAt = fresh.ratingAt;
  try {
    const r = await ks('/api/v1/documents/' + encodeURIComponent(doc) + '/rating', { method: 'PUT', body: JSON.stringify(payload) });
    if (r.ok) {
      markRatingUnsupported(account, false);
      const now = (cur && cur.id === id) ? cur : ((await DB.get('books', id)) || fresh);
      // Gönderim sürerken kullanıcı puanı değiştirdiyse eski değeri taban yapma
      if (VarakSync.normalizeRating(now.rating) === VarakSync.normalizeRating(payload.rating) && Number(now.ratingAt || 0) === Number(sentAt || 0)) {
        VarakSync.setRatingBase(now, account, payload.rating, sentAt);
        await DB.put('books', now);
        if (cur && cur.id === id) queueMeta();
        refreshRatingUi(now);
      }
      syncDiagSafe({ ok: true });
      return { ok: true, pushed: 1 };
    }
    if ([404, 405, 501].includes(r.status)) {
      markRatingUnsupported(account, true);
      refreshRatingUi(fresh);
      syncDiagSafe({ operation: 'rating', category: 'unsupported', status: r.status, books: 1 });
      return { ok: false, unsupported: true, status: r.status };
    }
    syncDiagSafe({ operation: 'rating', category: r.status === 401 ? 'auth' : 'http', status: r.status, books: 1 });
    return { ok: false, status: r.status, auth: r.status === 401 };
  } catch {
    syncDiagSafe({ operation: 'rating', category: 'network', status: 0, books: 1 });
    return { ok: false, status: 0, net: true };
  }
}
async function syncRatingBook(book, opts = {}) {
  if (!syncOn() || !book || isSampleBook(book)) return { ok: true, skipped: true };
  if (!docHash(book)) return { ok: true, skipped: true };
  const account = syncAccount();
  if (!opts.force && ratingIsUnsupported(account)) return { ok: false, unsupported: true };
  const res0 = await fetchRemoteRatings(!!opts.force);
  if (!res0.ok) {
    const status = res0.status || 0;
    syncDiagSafe({
      operation: 'rating',
      category: res0.unsupported ? 'unsupported' : status === 401 ? 'auth' : status ? syncDiagHttpCategory(status) : 'network',
      status,
      books: 1,
    });
    return { ok: false, unsupported: !!res0.unsupported, status: res0.status };
  }
  const id = book.id;
  const fresh = (cur && cur.id === id) ? cur : ((await DB.get('books', id)) || book);
  if (!fresh || isSampleBook(fresh)) return { ok: true, skipped: true };
  const doc = docHash(fresh);
  const remote = res0.map.has(doc) ? res0.map.get(doc) : undefined;
  let action = VarakSync.decideRating(fresh, remote, { account });
  if (action === 'ask') action = opts.ask ? ((await opts.ask(fresh, remote)) ? 'pull' : 'keep') : 'keep';
  if (action === 'keep' || action === 'none') return { ok: true, kept: 1 };
  if (action === 'same') {
    const val = VarakSync.normalizeRating(fresh.rating);
    const baseOk = fresh.ratingBase && fresh.ratingBase.a === account && fresh.ratingBase.v === (val === undefined ? null : val);
    if (!baseOk) await saveBookRating(id, x => VarakSync.setRatingBase(x, account, x.rating, x.ratingAt));
    syncDiagSafe({ ok: true });
    return { ok: true, same: 1 };
  }
  if (action === 'pull') {
    const saved = await saveBookRating(id, x => VarakSync.applyRatingRemote(x, remote, account, Date.now()));
    if (saved) syncDiagSafe({ ok: true });
    else syncDiagSafe({ operation: 'rating', category: 'invalid', status: 0, books: 1 });
    return saved ? { ok: true, pulled: 1, changed: true } : { ok: false };
  }
  if (action === 'push') {
    const p = await syncRatingPush(fresh);
    if (p.unsupported) return p;
    return { ...p, pushed: p.ok ? 1 : 0 };
  }
  return { ok: true, action };
}
async function syncRatingsAll(opts = {}) {
  if (!syncOn()) return { ok: true, skipped: true };
  const account = syncAccount();
  if (!opts.force && ratingIsUnsupported(account)) return { ok: false, unsupported: true };
  const all = (await allBooks()).filter(b => !isSampleBook(b) && docHash(b));
  // Uzak puanlar alınamadığında etkilenen sayısı yerelde puanı olan kitaplardır (0 = yerelde puanlı kitap yok).
  const ratedBooks = all.filter(b => {
    const v = VarakSync.normalizeRating(b.rating);
    return v !== null && v !== undefined;
  }).length;
  const res0 = await fetchRemoteRatings(!!opts.force);
  if (!res0.ok) {
    const status = res0.status || 0;
    syncDiagSafe({
      operation: 'rating',
      category: res0.unsupported ? 'unsupported' : status === 401 ? 'auth' : status ? syncDiagHttpCategory(status) : 'network',
      status,
      books: ratedBooks,
    });
    return { ok: false, unsupported: !!res0.unsupported, status: res0.status };
  }
  let pulled = 0, pushed = 0, same = 0, kept = 0, errors = 0, failCategory = '', failStatus = 0;
  const remaining = from => all.length - from;
  for (let i = 0; i < all.length; i++) {
    const b = all[i];
    const doc = docHash(b);
    const fresh = (cur && cur.id === b.id) ? cur : b;
    const remote = res0.map.has(doc) ? res0.map.get(doc) : undefined;
    let action = VarakSync.decideRating(fresh, remote, { account });
    if (action === 'ask') action = opts.ask ? ((await opts.ask(fresh, remote)) ? 'pull' : 'keep') : 'keep';
    if (action === 'keep' || action === 'none') { kept++; continue; }
    if (action === 'same') {
      const val = VarakSync.normalizeRating(fresh.rating);
      const baseOk = fresh.ratingBase && fresh.ratingBase.a === account && fresh.ratingBase.v === (val === undefined ? null : val);
      if (!baseOk) await saveBookRating(fresh.id, x => VarakSync.setRatingBase(x, account, x.rating, x.ratingAt));
      same++; continue;
    }
    if (action === 'pull') {
      const saved = await saveBookRating(fresh.id, x => VarakSync.applyRatingRemote(x, remote, account, Date.now()));
      if (saved) pulled++; else { errors++; failCategory = 'invalid'; }
      continue;
    }
    if (action === 'push') {
      const p = await syncRatingPush(fresh);
      if (p.ok) pushed++;
      else if (p.unsupported) {
        errors++;
        syncDiagSafe({ operation: 'rating', category: 'unsupported', status: p.status || 0, books: errors });
        return { ok: false, unsupported: true, status: p.status || 0, pulled, pushed, same, kept, errors };
      }
      else if (p.auth) { errors += remaining(i); failCategory = 'auth'; failStatus = p.status || 401; break; }
      else {
        errors++;
        failCategory = p.invalid ? 'invalid' : p.skipped ? 'unknown' : syncDiagHttpCategory(p.status || 0);
        failStatus = p.invalid ? 0 : p.status || 0;
      }
    }
  }
  if (errors) {
    syncDiagSafe({ operation: 'rating', category: failCategory || 'unknown', status: failStatus, books: errors });
  } else {
    syncDiagSafe({ ok: true });
  }
  return { ok: !errors, pulled, pushed, same, kept, errors, unsupported: false };
}
async function setBookRating(b, value) {
  if (!b || isSampleBook(b)) return;
  const v = VarakSync.normalizeRating(value);
  if (v === undefined) return;
  if (!VarakSync.stampRating(b, v, Date.now())) { renderBookRating(b); return; }
  await DB.put('books', b);
  refreshRatingUi(b);
  toast(v ? `Puan kaydedildi: ${fmtRating(v)} / 5` : 'Puan temizlendi');
  const res = await syncRatingPush(b).catch(() => ({ ok: false }));
  if (res && res.unsupported) toast('Puan kaydedildi; sunucu puanlamayı henüz desteklemiyor', 3800);
  else if (res && res.net) toast('Puan kaydedildi; sunucuya ulaşılamadı, sonra eşitlenir', 3200);
  renderBookRating((bookActTarget && bookActTarget.id === b.id) ? bookActTarget : b);
}
async function syncPull(manual = false) {
  if (!syncOn() || !cur) { if (manual) toast('Önce Bağlantı bölümünden KOSync bilgilerini gir', 3000); return false; }
  if (isSampleBook(cur)) { if (manual) toast('Örnek kitap senkronlanmaz', 2800); return false; }
  notesPull = syncAnnotationsPull();
  if (manual) syncSessionPush();
  const session = readerSession.current, book = cur, account = syncAccount();
  if (!manual) syncRatingBook(book).catch(() => {});
  const active = () => session.active && syncAccount() === account;
  try {
    const r = await ks('/syncs/progress/' + docHash(book), { signal: session.signal });
    if (!active()) return false;
    if (!r.ok) {
      syncDiagSafe({ operation: 'position', category: syncDiagHttpCategory(r.status), status: r.status, books: 1 });
      if (manual) toast('Senkron hatası (' + r.status + ')');
      return false;
    }
    const j = await r.json();
    if (!active()) return false;
    // Henüz okunmamış (yeni eklenen) kitabın başlangıç konumu sunucudakinin üstüne yazılmaz
    const unread = !cur.posAt && viewPct() <= VarakSync.SAME && j && j.percentage > VarakSync.SAME;
    if (!j || typeof j.percentage !== 'number' || (j.device_id === deviceId && !unread)) {
      if (manual) {
        const ok = await pushHere();
        if (active()) toast(ok ? `Sunucuya gönderildi (%${Math.round((cur.pct || 0) * 100)}) ✓` : 'Sunucuya gönderilemedi');
        return ok;
      }
      syncDiagSafe({ ok: true });
      return true;
    }
    const diff = j.percentage - (manual ? viewPct() : cur.pct || 0);
    // Açılışta: yerel gerçekten daha yeniyse (ör. çevrimdışı okuma) eski konum önerilmez, yerel gönderilir
    if (!manual && Math.abs(diff) > 0.005 && P().autoSync && VarakSync.decide(cur, j, { account, deviceId }) === 'push') {
      bookDirty = true;
      return syncPush(false);
    }
    if (Math.abs(diff) > 0.005) {
      pendingSyncTarget = (j.progress && j.progress.startsWith('epubcfi(')) ? j.progress : { fraction: j.percentage };
      $('#syncBannerTxt').textContent = `${j.device || 'Diğer cihaz'}: %${Math.round(j.percentage * 100)} konumunda`;
      $('#syncBanner').hidden = false;
      if (manual) toast(`${j.device || 'Diğer cihaz'}: %${Math.round(j.percentage * 100)} bulundu`);
    } else if (manual) {
      const ok = await pushHere();
      if (active()) toast(ok ? `Senkron güncel (%${Math.round((cur.pct || 0) * 100)}) ✓` : 'Sunucuya gönderilemedi');
      return ok;
    } else {
      await markSynced(book.id, account, book.pct, book.posAt);
    }
    syncDiagSafe({ ok: true });
    return true;
  } catch {
    if (active()) syncDiagSafe({ operation: 'position', category: 'network', status: 0, books: 1 });
    if (manual && active()) toast('Senkron sunucusuna ulaşılamadı');
    return false;
  }
}
async function syncAllBooks() {
  if (!syncOn()) { toast('Önce Bağlantı bölümünden KOSync bilgilerini gir', 3000); return false; }
  const all = (await allBooks()).filter(b => !VarakSync.isSampleBook(b) && docHash(b));
  if (!all.length) { toast('Eşitlenecek kitap yok'); return false; }
  toast('Kitaplık senkronlanıyor…', 15000);
  await flushQueue();
  const res = await VarakSync.syncAll({
    books: all, account: syncAccount(), deviceId,
    getRemote: async b => {
      const r = await ks('/syncs/progress/' + docHash(b));
      return { ok: r.ok, status: r.status, data: r.ok ? await r.json() : null };
    },
    push: b => ks('/syncs/progress', { method: 'PUT', body: progressBody(b) }),
    save: async (b, seenPosAt) => {
      const fresh = await DB.get('books', b.id);
      // Eşitleme sürerken açılan ya da konumu değişen kitaba dokunulmaz
      if (!fresh || (cur && cur.id === b.id) || fresh.posAt !== seenPosAt) return false;
      const { pct, cfi, cfiPrev, posAt, last, syncBase } = b;
      await DB.put('books', Object.assign(fresh, { pct, cfi, cfiPrev, posAt, last, syncBase }));
      return true;
    },
    ask: (b, remote) => askConfirm({
      title: 'Konumlar farklı',
      message: `"${b.title}": konumlar farklı.\nBu cihaz: %${Math.round((b.pct || 0) * 100)}\n${remote.device || 'Diğer cihaz'}: %${Math.round(remote.percentage * 100)}`,
      confirmText: 'Sunucudakine geç',
      cancelText: 'Bu cihazdaki kalsın',
    }),
  });
  await renderBooks();
  if (!cur) await renderHome();
  await flushQueue();
  const waiting = syncQueue.size();
  toast(VarakSync.syncMessage(res, waiting), res.errors || res.kept || waiting ? 6000 : 3500);
  if (res.errors) {
    const rawReason = res.reason;
    const numeric = typeof rawReason === 'number' ? rawReason : (typeof rawReason === 'string' && /^\d+$/.test(rawReason) ? Number(rawReason) : 0);
    const status = Number.isInteger(numeric) && numeric >= 100 && numeric <= 599 ? numeric : 0;
    const category = rawReason === 'auth' ? 'auth' : rawReason === 'net' ? 'network' : status ? syncDiagHttpCategory(status) : 'unknown';
    syncDiagSafe({ operation: 'position', category, status, books: res.errors });
  } else if (waiting) {
    syncDiagSafe({
      operation: 'annotations',
      category: 'queue',
      status: 0,
      books: Math.max(1, syncQueue.bookCount ? syncQueue.bookCount() : waiting),
    });
  } else {
    syncDiagSafe({ ok: true });
  }
  return !res.errors && !waiting;
}
async function resetBookSync(b) {
  if (!b) return;
  if (isSampleBook(b)) { toast('Örnek kitap senkronlanmaz', 2800); return; }
  if (!syncOn()) { toast('Önce Bağlantı bölümünden KOSync bilgilerini gir', 3000); return; }
  if (!(await askConfirm({
    title: 'Sunucu Sync kaydını sıfırla',
    message: `"${b.title}" kitabının sunucudaki (CrossPoint Sync) ilerleme kaydı sıfırlansın mı?\n\nCihazındaki kitap ve yerel notların silinmez.`,
    confirmText: 'Sıfırla',
    cancelText: 'Vazgeç',
    danger: true,
  }))) return;
  toast('Sunucu senkron kaydı sıfırlanıyor…', 10000);
  try {
    const r = await ks('/api/v1/progress/' + encodeURIComponent(docHash(b)), { method: 'DELETE' });
    if (r.ok || r.status === 404) {
      const now = cur && cur.id === b.id ? cur : await DB.get('books', b.id);
      if (now) await markSynced(now.id, syncAccount(), now.pct, now.posAt); // sıfırlanan kayıt kendiliğinden geri yazılmasın
      if (cur && cur.id === b.id) { $('#syncBanner').hidden = true; $('#syncDot').className = ''; }
      toast('Sunucu Sync kaydı sıfırlandı ✓', 3500);
    } else {
      toast('Sıfırlanamadı (' + r.status + ')', 3500);
    }
  } catch { toast('Senkron sunucusuna ulaşılamadı', 3500); }
}
async function syncNow() {
  if (!syncOn()) { toast('Önce Bağlantı bölümünden KOSync bilgilerini gir', 3000); return; }
  if (cur && isSampleBook(cur)) { toast('Örnek kitap senkronlanmaz', 2800); return; }
  if (!cur) {
    const posOk = await syncAllBooks();
    const rating = await syncRatingsAll({ force: true, ask: askRatingConflict }).catch(() => {
      syncDiagSafe({ operation: 'rating', category: 'unknown', status: 0, books: 1 });
      return { ok: false };
    });
    const ratingOk = rating.ok === true || (rating.skipped === true && rating.ok !== false);
    if (posOk && (ratingOk || rating.unsupported === true)) localStorage.setItem('varak.lastSyncAt', String(Date.now()));
    if (posOk && ratingOk) syncDiagSafe({ ok: true, clearError: true });
    if (orbitSub === 'sync') renderOrbitSubSync();
    return;
  }
  const session = readerSession.current;
  toast('Senkronlanıyor…', 1500);
  const pulling = syncPull(true), notes = notesPull;
  const ratingPull = syncRatingBook(cur, { force: true, ask: askRatingConflict }).catch(() => {
    syncDiagSafe({ operation: 'rating', category: 'unknown', status: 0, books: 1 });
    return { ok: false };
  });
  if (await pulling) {
    const notesOk = await notes;
    const rating = await ratingPull;
    await flushQueue();
    if (!session.active) return;
    const waiting = syncQueue.size();
    if (waiting) {
      toast(`Konum eşitlendi; ${waiting} not/oturum gönderilemedi, kuyrukta`, 6000);
      syncDiagSafe({
        operation: 'annotations',
        category: 'queue',
        status: 0,
        books: Math.max(1, syncQueue.bookCount ? syncQueue.bookCount() : waiting),
      });
    } else if (!notesOk) {
      toast('Konum eşitlendi; notlar ve yer imleri sunucudan alınamadı', 6000);
    } else if (rating.unsupported) {
      toast('Konum eşitlendi; sunucu puanlamayı henüz desteklemiyor', 5000);
      syncDiagSafe({ operation: 'rating', category: 'unsupported', status: rating.status || 0, books: 1 });
    } else if (rating.ok === false) {
      if (rating.skipped) syncDiagSafe({ operation: 'rating', category: 'unknown', status: 0, books: 1 });
      toast(rating.skipped ? 'Konum eşitlendi; puan eşitleme atlandı' : 'Konum eşitlendi; puan eşitlenemedi', 6000);
    } else {
      localStorage.setItem('varak.lastSyncAt', String(Date.now()));
      syncDiagSafe({ ok: true, clearError: true });
    }
  }
  if (orbitSub === 'sync') renderOrbitSubSync();
}
$('#syncGo').onclick = async () => {
  $('#syncBanner').hidden = true;
  if (!pendingSyncTarget || !fv) return;
  const session = readerSession.current;
  trustNav = true; // diğer cihazın konumu atlama sayılmaz
  try {
    if (typeof pendingSyncTarget === 'string') await fv.goTo(pendingSyncTarget);
    else if (typeof pendingSyncTarget.fraction === 'number') await fv.goToFraction(pendingSyncTarget.fraction);
  } finally { if (session.active) trustNav = false; }
};
$('#syncDismiss').onclick = () => { $('#syncBanner').hidden = true; };
function persistPositionOnHide(includeSync) {
  if (wiping) return;
  flushMeta();
  flushStats();
  const readSess = readerSession.current?.reading;
  if (readSess && cur && readSess.bookId === cur.id) readSess.toPct = viewPct();
  saveLocalSession(readSess);
  let syncHandedOff = false;
  const swCtrl = navigator.serviceWorker && navigator.serviceWorker.controller;
  if (cur && window.VarakSwGuard && swCtrl) {
    const kosync = (includeSync && syncOn() && bookDirty) ? buildSyncProgressRequest(false) : null;
    const res = window.VarakSwGuard.handoverPosition(swCtrl, cur, kosync);
    syncHandedOff = !!res.syncHandedOff;
  }
  if (includeSync) {
    if (!syncHandedOff) syncPush(true);
    syncSessionPush();
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { relWakeLock(); persistPositionOnHide(!!P().autoSync); }
  else if (document.visibilityState === 'visible') flushQueue();
  if (document.visibilityState === 'visible' && cur) { lastResizeAt = Date.now(); reqWakeLock(); if (locReady && P().autoSync) syncPull(false); }
});
window.addEventListener('pagehide', () => { persistPositionOnHide(true); });

/* ---------- Bağlantı ayarları ---------- */
const FIELDS = { sOpds: 'opds', sOpdsUser: 'opdsUser', sOpdsPass: 'opdsPass', sSync: 'sync', sSyncUser: 'syncUser', sSyncPass: 'syncPass', sDocId: 'docId', sDevice: 'device', sPdf: 'pdfSvc', sPdfUser: 'pdfUser', sPdfPass: 'pdfPass' };
const ASK_FIELDS = { sAskProvider: 'askProvider', sGeminiKey: 'geminiKey', sAskModel: 'askModel', sDeepseekKey: 'deepseekKey', sDeepseekModel: 'deepseekModel', sAskThink: 'askThink' }; // kendi penceresinde
const readFields = () => { for (const [id, k] of Object.entries(FIELDS)) if ($('#' + id)) conn[k] = $('#' + id).value.trim(); };
$$('.passEye').forEach(b => (b.onclick = () => { const i = $('#' + b.dataset.for); i.type = i.type === 'password' ? 'text' : 'password'; }));
function syncAskThinkOptions(prov, preferred) {
  const sel = $('#sAskThink');
  if (!sel) return;
  const AC = window.VarakAskCore;
  const opts = AC && AC.thinkingOptions
    ? AC.thinkingOptions(prov)
    : (prov === 'deepseek'
      ? [{ value: 'LOW', label: 'Düşük (low)' }, { value: 'MINIMAL', label: 'En az / hızlı (none)' }, { value: 'HIGH', label: 'Yüksek (high)' }]
      : [{ value: '', label: 'Orta (önerilen)' }, { value: 'MINIMAL', label: 'En az, en hızlı' }, { value: 'LOW', label: 'Az' }, { value: 'HIGH', label: 'Çok, en yavaş' }]);
  const raw = preferred !== undefined ? preferred : sel.value;
  const norm = AC && AC.normalizeThinking
    ? AC.normalizeThinking(raw, prov)
    : (prov === 'deepseek' ? (['MINIMAL', 'LOW', 'HIGH'].includes(raw) ? raw : 'LOW') : (['MINIMAL', 'LOW', 'HIGH'].includes(raw) ? raw : ''));
  if (typeof document !== 'undefined' && typeof sel.replaceChildren === 'function') {
    sel.replaceChildren(...opts.map(o => { const el = document.createElement('option'); el.value = o.value; el.textContent = o.label; return el; }));
  } else {
    const _esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    sel.innerHTML = opts.map(o => `<option value="${_esc(o.value)}">${_esc(o.label)}</option>`).join('');
  }
  sel.value = norm;
}
let askBackendSeq = 0;
function readAskBackendInfo(base) {
  const AC = window.VarakAskCore;
  if (!AC || typeof AC.sanitizeBackendInfo !== 'function' || typeof localStorage === 'undefined') return null;
  try {
    const rawStr = localStorage.getItem(AC.BACKEND_INFO_KEY);
    if (!rawStr) return null;
    const clean = AC.sanitizeBackendInfo(JSON.parse(rawStr), base);
    if (!clean) localStorage.removeItem(AC.BACKEND_INFO_KEY);
    return clean;
  } catch {
    return null;
  }
}
function writeAskBackendInfo(info, expectedBase) {
  const AC = window.VarakAskCore;
  if (!AC || typeof AC.sanitizeBackendInfo !== 'function' || typeof localStorage === 'undefined') return null;
  const clean = AC.sanitizeBackendInfo(info, expectedBase);
  if (!clean) return null;
  try { localStorage.setItem(AC.BACKEND_INFO_KEY, JSON.stringify(clean)); } catch {}
  return clean;
}
function clearAskBackendInfo() {
  askBackendSeq++;
  const AC = window.VarakAskCore;
  if (!AC || typeof localStorage === 'undefined') return;
  try { localStorage.removeItem(AC.BACKEND_INFO_KEY); } catch {}
}
function renderAskBackendUI() {
  const AC = window.VarakAskCore;
  const linked = !!(conn.askUrl && !askUnlinkPending);
  const prov = ($('#sAskProvider') && $('#sAskProvider').value === 'deepseek') ? 'deepseek' : 'gemini';
  const info = linked ? readAskBackendInfo(conn.askUrl) : null;
  const sel = $('#sAskProvider');
  if (sel && sel.options && sel.options.length) {
    for (const opt of Array.from(sel.options)) {
      if (opt && (opt.value === 'gemini' || opt.value === 'deepseek')) {
        opt.textContent = AC && AC.formatProviderOption
          ? AC.formatProviderOption(opt.value, { proxy: linked, base: conn.askUrl, backendInfo: info })
          : (opt.value === 'deepseek' ? (linked ? 'DeepSeek (sunucu üzerinden)' : 'DeepSeek') : 'Gemini (varsayılan)');
      }
    }
  }
  const noteEl = $('#sAskBackendNote');
  if (noteEl) {
    noteEl.textContent = AC && AC.providerDetailNote
      ? AC.providerDetailNote(prov, { proxy: linked, base: conn.askUrl, backendInfo: info })
      : '';
  }
  if ($('#sAskCalloutTxt')) {
    $('#sAskCalloutTxt').textContent = prov === 'deepseek'
      ? (linked && info && info.backend
        ? `Soru sorunca kitabın okuduğun kısmı sunucun üzerinden DeepSeek'e (${info.backend}) gönderilir. Okumadığın kısımlar gönderilmez.`
        : "Soru sorunca kitabın okuduğun kısmı DeepSeek'e gönderilir. Okumadığın kısımlar gönderilmez.")
      : "Soru sorunca kitabın okuduğun kısmı Google'a gönderilir. Okumadığın kısımlar gönderilmez.";
  }
}
async function refreshAskBackendInfo() {
  const AC = window.VarakAskCore;
  const fetchFn = typeof window !== 'undefined' && typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
  if (!AC || typeof AC.fetchBackendInfo !== 'function' || !fetchFn) return null;
  if (!conn.askUrl || !conn.askCode || askUnlinkPending) return null;
  const mySeq = ++askBackendSeq;
  const reqBase = conn.askUrl;
  const info = await AC.fetchBackendInfo({ fetch: fetchFn, base: reqBase, code: conn.askCode });
  if (!info || mySeq !== askBackendSeq || askUnlinkPending) return null;
  if (AC.normalizeBaseUrl(conn.askUrl) !== AC.normalizeBaseUrl(reqBase)) return null;
  writeAskBackendInfo(info, reqBase);
  renderAskBackendUI();
  return info;
}
function syncAskProviderUI(preferredThink) {
  const prov = ($('#sAskProvider') && $('#sAskProvider').value === 'deepseek') ? 'deepseek' : 'gemini';
  if ($('#sAskGemini')) $('#sAskGemini').hidden = prov !== 'gemini';
  if ($('#sAskDeepseek')) $('#sAskDeepseek').hidden = prov !== 'deepseek';
  renderAskBackendUI();
  syncAskThinkOptions(prov, preferredThink);
}
if ($('#sAskProvider')) $('#sAskProvider').onchange = () => syncAskProviderUI();
let askUnlinkPending = false;
function askProxyRow(preferredThink) {
  const linked = !!(conn.askUrl && !askUnlinkPending);
  $('#sAskProxy').hidden = !linked;
  $('#sAskDirect').hidden = linked;
  if ($('#sAskUnlinkHint')) $('#sAskUnlinkHint').hidden = !(conn.askUrl && askUnlinkPending);
  syncAskProviderUI(preferredThink);
}
$('#sAskUnlink').onclick = () => {
  if (!conn.askUrl) return;
  askUnlinkPending = true;
  askProxyRow();
};
if ($('#sAskUndoUnlink')) $('#sAskUndoUnlink').onclick = () => {
  askUnlinkPending = false;
  askProxyRow();
};
function setConnTab(tab = 'opds') {
  const tabs = $$('#connTabs button[data-t]');
  if (!tabs.some(b => b.dataset.t === tab)) tab = 'opds';
  tabs.forEach(b => { const on = b.dataset.t === tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
  $$('#mConn .connPanel').forEach(p => { p.hidden = p.dataset.panel !== tab; });
  const body = $('#mConn .connBody'); if (body) body.scrollTop = 0;
}
function refreshConnStatus() {
  const set = (id, ok) => {
    const el = $('#' + id); if (!el) return;
    el.classList.toggle('on', !!ok);
    const b = el.querySelector('b'); if (b) b.textContent = ok ? 'Bağlı' : 'Kapalı';
  };
  set('connStOpds', !!conn.opds);
  set('connStSync', syncOn());
  set('connStPdf', !!conn.pdfSvc);
}
function openConnModal(tab = 'opds') {
  closeDrawer();
  for (const [id, k] of Object.entries(FIELDS)) if ($('#' + id)) $('#' + id).value = conn[k] || '';
  for (const id of ['sMsg', 'sSyncMsg', 'sOpdsMsg', 'sPdfMsg']) { const el = $('#' + id); if (el) el.textContent = ''; }
  for (const b of $$('#mConn .passEye')) { const i = $('#' + b.dataset.for); if (i) i.type = 'password'; }
  setConnTab(tab);
  refreshConnStatus();
  openModal('#mConn');
}
$$('#connTabs button').forEach(b => (b.onclick = () => setConnTab(b.dataset.t)));
$('#sSave').onclick = () => {
  readFields();
  saveConn();
  renderOrbitStatus();
  closeModals();
  const httpWarn = [conn.opds, conn.sync, conn.pdfSvc].some(isInsecureRemoteHttp);
  toast(httpWarn ? 'Kaydedildi · Uyarı: http:// adresi şifresiz bağlantı kullanır' : 'Kaydedildi', httpWarn ? 4200 : undefined);
};
for (const id of ['sAskShow', 'sAskWarn', 'sAskShowUsage']) {
  const el = $('#' + id);
  if (el && el.setAttribute) {
    el.setAttribute('role', 'switch');
    el.setAttribute('aria-checked', String(!!el.checked));
    el.addEventListener('change', () => el.setAttribute('aria-checked', String(!!el.checked)));
  }
}
function openAskSettings() {
  askSetReturn = false; if ($('#mAskSet')) $('#mAskSet').classList.remove('fromAsk');
  closeDrawer(); askUnlinkPending = false; $('#sAskShow').checked = !conn.askOff; $('#sAskWarn').checked = !conn.askNoWarn;
  if ($('#sAskShowUsage')) $('#sAskShowUsage').checked = !!conn.askShowUsage;
  for (const id of ['sAskShow', 'sAskWarn', 'sAskShowUsage']) {
    const el = $('#' + id);
    if (el && el.setAttribute) { el.setAttribute('role', 'switch'); el.setAttribute('aria-checked', String(!!el.checked)); }
  }
  $('#sGeminiKey').type = 'password'; if ($('#sDeepseekKey')) $('#sDeepseekKey').type = 'password';
  for (const [id, k] of Object.entries(ASK_FIELDS)) if ($('#' + id)) $('#' + id).value = conn[k] || '';
  if ($('#sAskProvider')) $('#sAskProvider').value = conn.askProvider === 'deepseek' ? 'deepseek' : 'gemini';
  askProxyRow(conn.askThink || '');
  const bookRow = $('#sAskBookRow'), bookLbl = $('#sAskBookLbl');
  if (bookRow && bookLbl) {
    const hasBookMode = !!(cur && window.VarakAsk && typeof window.VarakAsk.getMode === 'function');
    bookRow.hidden = !hasBookMode; bookLbl.hidden = !hasBookMode;
    if (hasBookMode && $('#sAskBookMode')) $('#sAskBookMode').value = window.VarakAsk.getMode();
  }
  renderAskUsageSettings();
  openModal('#mAskSet');
  if (conn.askUrl && conn.askCode) refreshAskBackendInfo();
}
function renderAskUsageSettings() {
  const box = $('#sAskUsageBox'), body = $('#sAskUsageBody'), sw = $('#sAskShowUsage');
  if (!box || !body) return;
  const on = !!(sw && sw.checked);
  box.hidden = !on;
  if (!on) return;
  const AC = window.VarakAskCore;
  const sum = window.VarakAsk && window.VarakAsk.getUsageSummary ? window.VarakAsk.getUsageSummary(cur && cur.id) : null;
  const fmt = ledger => (AC && AC.formatUsageSummary ? AC.formatUsageSummary(ledger) : 'Henüz kayıtlı soru yok.');
  body.innerHTML = '';
  const addRow = (label, val) => {
    const row = document.createElement('div');
    const b = document.createElement('b'); b.textContent = label + ': ';
    const sp = document.createElement('span'); sp.textContent = val;
    row.append(b, sp);
    body.append(row);
  };
  addRow('Bu oturum', fmt(sum && sum.session));
  if (cur) addRow(cur.title ? `Bu kitap (${cur.title})` : 'Bu kitap', fmt(sum && sum.book));
}
if ($('#sAskShowUsage')) $('#sAskShowUsage').onchange = () => renderAskUsageSettings();
if ($('#sAskUsageReset')) $('#sAskUsageReset').onclick = async () => {
  if (!(await askConfirm({
    title: 'Kullanım sayacını sıfırla',
    message: 'Oturum ve bu kitap için kayıtlı kullanım sayacı sıfırlansın mı?',
    confirmText: 'Sıfırla',
    cancelText: 'Vazgeç',
    danger: true,
  }))) return;
  if (window.VarakAsk && window.VarakAsk.resetUsage) window.VarakAsk.resetUsage(cur && cur.id);
  renderAskUsageSettings();
  toast('Kullanım sayacı sıfırlandı');
};
$('#orbAskCard').onclick = openAskSettings;
if ($('#askSetBack')) $('#askSetBack').onclick = () => hideModal($('#mAskSet'));
$('#sAskSave').onclick = () => {
  const was = !!conn.askOff;
  const prevProvider = conn.askProvider === 'deepseek' ? 'deepseek' : 'gemini';
  const unlinked = !!(askUnlinkPending && conn.askUrl);
  const bookMode = cur && $('#sAskBookMode') && $('#sAskBookRow') && !$('#sAskBookRow').hidden ? $('#sAskBookMode').value : '';
  if (askUnlinkPending) { conn.askUrl = ''; conn.askCode = ''; askUnlinkPending = false; clearAskBackendInfo(); }
  for (const [id, k] of Object.entries(ASK_FIELDS)) if ($('#' + id)) conn[k] = $('#' + id).value.trim();
  conn.askProvider = conn.askProvider === 'deepseek' ? 'deepseek' : 'gemini';
  const providerChanged = prevProvider !== conn.askProvider;
  if (window.VarakAskCore && window.VarakAskCore.normalizeThinking) {
    conn.askThink = window.VarakAskCore.normalizeThinking(conn.askThink, conn.askProvider);
  }
  conn.askOff = !$('#sAskShow').checked;
  conn.askNoWarn = !$('#sAskWarn').checked;
  if ($('#sAskShowUsage')) conn.askShowUsage = !!$('#sAskShowUsage').checked;
  if (bookMode && window.VarakAsk && typeof window.VarakAsk.setMode === 'function') window.VarakAsk.setMode(bookMode);
  saveConn(); renderOrbitStatus(); if (askSetReturn) hideModal($('#mAskSet')); else closeModals();
  const providerLabel = conn.askProvider === 'deepseek' ? 'DeepSeek' : 'Gemini';
  toast(unlinked
    ? 'Sunucu bağlantısı kaldırıldı'
    : providerChanged
      ? `Sağlayıcı ${providerLabel} oldu; yeni sorular bununla üretilecek`
      : 'Kaydedildi');
  if (was !== !!conn.askOff) { applyLayout(); if (cur) reflow(0, true); }
};
$('#sTestSync').onclick = async () => {
  const btn = $('#sTestSync');
  readFields(); const m = $('#sSyncMsg');
  if (!conn.sync || !conn.syncUser) { m.textContent = 'Adres ve kullanıcı adı gir'; return; }
  if (btn) btn.setAttribute('aria-busy', 'true');
  m.textContent = 'Deneniyor…';
  try {
    const r = await ks('/users/auth');
    m.textContent = r.ok ? 'Bağlantı tamam ✓' : 'Bağlantı kurulamadı (HTTP ' + r.status + ')';
  } catch { m.textContent = 'Ulaşılamadı; adresi ve bağlantını kontrol et'; }
  finally { if (btn) btn.setAttribute('aria-busy', 'false'); }
  refreshConnStatus();
};
$('#sTestOpds').onclick = async () => {
  const btn = $('#sTestOpds');
  readFields(); const m = $('#sOpdsMsg');
  if (!conn.opds) { m.textContent = 'Adres gir'; return; }
  if (btn) btn.setAttribute('aria-busy', 'true');
  m.textContent = 'Deneniyor…';
  try {
    const r = await fetch(new URL(conn.opds, location.href).href, { headers: opdsAuth(conn.opds) });
    m.textContent = r.ok ? 'Bağlantı tamam ✓' : 'Bağlantı kurulamadı (HTTP ' + r.status + ')';
  } catch { m.textContent = 'Ulaşılamadı; adresi ve bağlantını kontrol et'; }
  finally { if (btn) btn.setAttribute('aria-busy', 'false'); }
  refreshConnStatus();
};
$('#sTestPdf').onclick = async () => {
  const btn = $('#sTestPdf');
  readFields(); const m = $('#sPdfMsg');
  if (!conn.pdfSvc) { m.textContent = 'Adres gir'; return; }
  if (btn) btn.setAttribute('aria-busy', 'true');
  m.textContent = 'Deneniyor…';
  try {
    const r = await fetch(conn.pdfSvc.replace(/\/$/, '') + '/', { headers: pdfAuth() });
    m.textContent = r.ok ? 'Bağlantı tamam ✓' : 'Bağlantı kurulamadı (HTTP ' + r.status + ')';
  } catch { m.textContent = 'Ulaşılamadı; adresi ve bağlantını kontrol et'; }
  finally { if (btn) btn.setAttribute('aria-busy', 'false'); }
  refreshConnStatus();
};

/* ---------- OPDS ---------- */
const opdsAuth = url => {
  if (!conn.opdsUser) return {};
  if (url) {
    try { if (new URL(url, location.href).origin !== new URL(conn.opds, location.href).origin) return {}; } catch { return {}; }
  }
  return { Authorization: 'Basic ' + btoaUtf8(conn.opdsUser + ':' + conn.opdsPass) };
};
let srvStack = [], srvEntries = [], srvNext = null, srvSearch = null, srvOwned = new Set(), srvSeq = 0;
async function opdsFetch(url) {
  const r = await fetch(url, { headers: opdsAuth(url) });
  if (r.status === 401) throw new Error('Giriş gerekli (401)');
  if (!r.ok) throw new Error('OPDS ' + r.status);
  return new DOMParser().parseFromString(await r.text(), 'application/xml');
}
const linksOf = (node, base) => [...node.children].filter(n => n.localName === 'link').map(l => ({
  rel: l.getAttribute('rel') || '', type: l.getAttribute('type') || '', href: new URL(l.getAttribute('href'), base).href, tpl: l.getAttribute('href'),
}));
let srvInTab = false;
const srvBox = () => (srvInTab ? $('#orbBody') : $('#srvBody'));
const srvFilt = () => (srvInTab ? $('#orbFilter') : $('#srvFilter'));
async function srvOpen(url, push = true) {
  const mySeq = ++srvSeq;
  const box = srvBox();
  box.innerHTML = '<p class="note">Yükleniyor…</p>';
  try {
    srvOwned = new Set((await allBooks()).map(b => b.title.toLocaleLowerCase('tr')));
    if (/^https?:\/\/orbit\.[^/]+\/?$/i.test(url)) url = url.replace(/\/$/, '') + '/api/v1/opds';
    const abs = new URL(url, location.href).href, xml = await opdsFetch(abs);
    if (mySeq !== srvSeq) return false;
    if (push) srvStack.push(abs);
    if (srvInTab && $('#orbBack')) $('#orbBack').hidden = srvStack.length <= 1;
    const feedLinks = linksOf(xml.documentElement, abs);
    srvNext = (feedLinks.find(l => l.rel === 'next') || {}).href || null;
    if (srvStack.length === 1) srvSearch = await findSearch(feedLinks);
    if (mySeq !== srvSeq) return false;
    srvEntries = [...xml.getElementsByTagName('entry')].map(e => {
      const ls = linksOf(e, abs), acqs = ls.filter(l => l.rel.includes('acquisition'));
      const thumb = ls.find(l => l.rel.includes('thumbnail') || l.rel.includes('image'));
      const sum = (e.getElementsByTagName('summary')[0] || e.getElementsByTagName('content')[0] || {}).textContent || '';
      return {
        title: (e.getElementsByTagName('title')[0] || {}).textContent || '(adsız)',
        author: (e.getElementsByTagName('name')[0] || {}).textContent || '',
        desc: sum.replace(/<[^>]+>/g, '').trim(),
        thumb: thumb ? thumb.href : '',
        epub: acqs.find(l => /epub/i.test(l.type) || /\.epub(\?|$)/i.test(l.href)),
        nav: ls.find(l => /atom\+xml|opds-catalog/i.test(l.type) && !l.rel.includes('acquisition') && l.rel !== 'alternate'),
        hasAcq: acqs.length > 0,
      };
    });
    srvRender();
    return true;
  } catch (e) {
    if (mySeq !== srvSeq) return false;
    const box = srvBox();
    if (e.message.includes('401')) {
      box.innerHTML = `<p class="note" style="margin-bottom:10px">BookOrbit OPDS girişi gerekli:</p>
        <input id="opdsInU" placeholder="OPDS kullanıcı adı" autocapitalize="off">
        <input id="opdsInP" placeholder="OPDS parolası" type="password">
        <button id="opdsInGo" class="primary" style="width:100%;margin-top:8px">Bağlan ve Listele</button>`;
      $('#opdsInU').value = conn.opdsUser || '';
      $('#opdsInP').value = conn.opdsPass || '';
      $('#opdsInGo').onclick = () => {
        conn.opdsUser = $('#opdsInU').value.trim();
        conn.opdsPass = $('#opdsInP').value.trim();
        saveConn();
        srvOpen(url, false);
      };
    } else {
      const p = document.createElement('p');
      p.className = 'note';
      p.textContent = `Sunucuya ulaşılamadı (${e && e.message ? e.message : 'bilinmeyen hata'}).`;
      box.replaceChildren(p);
    }
    return false;
  }
}
async function findSearch(links) {
  const s = links.find(l => l.rel === 'search'); if (!s) return null;
  try {
    if (/atom/i.test(s.type) && s.tpl.includes('{searchTerms}')) return new URL(s.tpl, s.href).href.replace(/%7BsearchTerms%7D/i, '{searchTerms}');
    const xml = await opdsFetch(s.href), u = [...xml.getElementsByTagName('Url')].find(x => /atom/i.test(x.getAttribute('type') || ''));
    return u ? new URL(u.getAttribute('template'), s.href).href.replace(/%7BsearchTerms%7D/i, '{searchTerms}') : null;
  } catch { return null; }
}
async function fetchWithProgress(url, headers, onProg) {
  const r = await fetch(url, { headers });
  if (!r.ok) throw new Error(r.status);
  const total = +r.headers.get('content-length') || 0;
  if (!r.body || !r.body.getReader) return await r.blob();
  const reader = r.body.getReader(), chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); loaded += value.length;
    onProg(total ? Math.round(loaded / total * 100) + '%' : (loaded / 1048576).toFixed(1) + ' MB');
  }
  return new Blob(chunks, { type: 'application/epub+zip' });
}
const srvBlobUrls = [];
function clearSrvBlobs() { while (srvBlobUrls.length) { try { URL.revokeObjectURL(srvBlobUrls.pop()); } catch {} } }
function orbCatMeta(title, desc) {
  const low = (title || '').toLowerCase();
  if (low.includes('all book')) return { t: 'Tüm Kitaplar', s: 'Tam katalog', bg: '#e8f0f6', fg: '#2b5876', ic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>' };
  if (low.includes('recent')) return { t: 'Son Eklenenler', s: 'Yeni gelenler', bg: '#f5ebe2', fg: '#9b4a33', ic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>' };
  if (low.includes('random')) return { t: 'Keşfet', s: 'Rastgele seçki', bg: '#f0eaf7', fg: '#5b3d82', ic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="9" cy="9" r="1.2" fill="currentColor"/><circle cx="15" cy="15" r="1.2" fill="currentColor"/><circle cx="15" cy="9" r="1.2" fill="currentColor"/></svg>' };
  if (low.includes('librar')) return { t: 'Kitaplıklar', s: 'Raf & klasör', bg: '#e6f2ec', fg: '#276749', ic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h16M4 12h16M4 18h10"/></svg>' };
  if (low.includes('collect') || low.includes('shelf') || low.includes('shelves')) return { t: 'Koleksiyonlar', s: 'Özel listeler', bg: '#fdf2e3', fg: '#9a6324', ic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>' };
  if (low.includes('author')) return { t: 'Yazarlar', s: 'Yazar dizini', bg: '#edf2f7', fg: '#3c5268', ic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>' };
  if (low.includes('series')) return { t: 'Seriler', s: 'Kitap serileri', bg: '#f6e8ec', fg: '#8c354c', ic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="6" height="16" rx="1.5"/><rect x="10" y="6" width="5" height="14" rx="1.5"/><rect x="16" y="3" width="5" height="17" rx="1.5"/></svg>' };
  return { t: title, s: desc || 'Klasörü aç', bg: '#f0ebe2', fg: '#6b5b49', ic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>' };
}
let srvRenderSeq = 0;
function srvRender() {
  const renderSeq = ++srvRenderSeq;
  clearSrvBlobs();
  const q = (srvFilt().value || '').trim().toLowerCase(), box = srvBox(); box.innerHTML = '';
  const list = srvEntries.filter(e => !q || (e.title + ' ' + e.author).toLowerCase().includes(q));
  if (!list.length) { box.innerHTML = '<p class="note">Sonuç yok.</p>'; return; }
  const navOnly = list.filter(e => !e.epub && e.nav);
  const bookItems = list.filter(e => e.epub || !e.nav);
  if (srvInTab && navOnly.length) {
    const cg = document.createElement('div'); cg.className = 'orbCatGrid';
    for (const e of navOnly) {
      const m = orbCatMeta(e.title, e.desc || e.author);
      const card = document.createElement('button');
      card.type = 'button'; card.className = 'orbCatCard';
      card.innerHTML = `<span class="orbCatIc"></span><div class="orbCatTxt"><b></b><small></small></div>`;
      const ic = card.querySelector('.orbCatIc');
      ic.style.background = m.bg; ic.style.color = m.fg; ic.innerHTML = m.ic;
      card.querySelector('b').textContent = m.t;
      card.querySelector('small').textContent = m.s;
      card.onclick = () => { srvFilt().value = ''; srvOpen(e.nav.href); };
      cg.append(card);
    }
    box.append(cg);
  }
  const rest = srvInTab ? bookItems : list;
  for (const e of rest) {
    const el = document.createElement('div'); el.className = 'book';
    if (e.thumb) {
      const cv = document.createElement('div'); cv.className = 'cv';
      fetch(e.thumb, { headers: opdsAuth(e.thumb) }).then(r => r.ok ? r.blob() : null).then(b => {
        if (!b || renderSeq !== srvRenderSeq) return;
        const u = URL.createObjectURL(b); srvBlobUrls.push(u); cv.style.backgroundImage = `url(${u})`;
      }).catch(() => {});
      el.append(cv);
    }
    const meta = document.createElement('div'); meta.className = 'meta';
    meta.innerHTML = '<div class="t"></div><div class="a"></div>';
    meta.children[0].textContent = (e.epub || !e.nav ? '' : 'Klasör · ') + e.title;
    meta.children[1].textContent = e.author || (e.hasAcq && !e.epub ? 'epub değil' : '');
    if (e.desc) { const d = document.createElement('div'); d.className = 'desc'; d.textContent = e.desc; meta.append(d); }
    el.append(meta);
    if (e.epub) {
      const key = e.title.toLocaleLowerCase('tr');
      const localBook = homeBooks.find(bk => (bk.title || '').toLocaleLowerCase('tr') === key);
      const owned = !!localBook || srvOwned.has(key);
      if (owned && localBook) {
        const row = document.createElement('div'); row.className = 'orbOwnedRow';
        row.innerHTML = '<span class="orbTag">Cihazda ✓</span>';
        const ob = document.createElement('button'); ob.textContent = 'Aç';
        ob.onclick = ev => { ev.stopPropagation(); closeModals(); openBook(localBook.id); };
        row.append(ob); el.append(row);
        el.onclick = () => { closeModals(); openBook(localBook.id); };
      } else {
        const b = document.createElement('button'); b.textContent = owned ? '✓ Kitaplıkta' : '↓ İndir'; el.append(b);
        el.onclick = async () => {
          b.textContent = '…'; toast('İndiriliyor…', 60000);
          try {
            const blob = await fetchWithProgress(e.epub.href, opdsAuth(e.epub.href), p => { b.textContent = p; });
            const res = await importBlob(blob, e.title.replace(/[\\/:*?"<>|]/g, '') + '.epub');
            toast(res.dup ? 'Zaten kitaplıkta' : 'Eklendi: ' + e.title); b.textContent = '✓';
            srvOwned.add(key); await renderBooks(); if (!cur) await renderHome(); srvRender();
          } catch { toast('İndirilemedi'); b.textContent = '↓ İndir'; }
        };
      }
    } else if (e.nav) el.onclick = () => { srvFilt().value = ''; srvOpen(e.nav.href); };
    box.append(el);
  }
  if (srvNext) {
    const m = document.createElement('button'); m.textContent = 'Devamı'; m.style.cssText = 'width:100%;margin-top:12px';
    m.onclick = async () => {
      m.textContent = '…';
      const keep = srvEntries;
      const ok = await srvOpen(srvNext, false);
      if (ok) { srvEntries = keep.concat(srvEntries); srvRender(); }
    };
    box.append(m);
  }
}
function openServerModal() {
  if (!conn.opds) { closeDrawer(); toast('Önce Bağlantı bölümünden OPDS adresini gir', 3200); return; }
  srvInTab = false;
  srvStack = []; $('#srvFilter').value = ''; openModal('#mServer'); srvOpen(conn.opds);
}
$('#srvBack').onclick = () => { if (srvStack.length > 1) { srvStack.pop(); srvOpen(srvStack.pop()); } else closeModals(); };
$('#srvFilter').oninput = srvRender;
$('#srvFilter').onkeydown = e => { if (e.key === 'Enter' && srvSearch && $('#srvFilter').value.trim()) srvOpen(srvSearch.replace('{searchTerms}', encodeURIComponent($('#srvFilter').value.trim()))); };

/* ---------- Sesli Okuma (TTS) ayarları: Varak Atölye alt ekranı + #mTtsSet ortak formu ---------- */
const TTS_PREF_KEYS = ['ttsModel', 'ttsVoice', 'ttsRate', 'ttsAutoFallback'];
const ttsPrefs = () => {
  const clean = window.VarakSettings.sanitizePrefs({ ...gp }, !!window.VarakNative);
  return { ttsModel: clean.ttsModel, ttsVoice: clean.ttsVoice, ttsRate: clean.ttsRate, ttsAutoFallback: clean.ttsAutoFallback };
};
function setTtsPrefValueBatch(values) {
  const clean = window.VarakSettings.sanitizePrefs({ ...gp, ...values }, !!window.VarakNative);
  for (const key of TTS_PREF_KEYS) {
    gp[key] = clean[key];
    if (cur && cur.prefs) cur.prefs[key] = clean[key];
  }
  try { localStorage.setItem('varak.prefs', JSON.stringify(gp)); } catch {}
  if (cur && cur.prefs) queueMeta();
  updateTtsStatusPill();
}
function updateTtsStatusPill() {
  const el = $('#orbStTts'); if (!el) return;
  const render = (on, txt, warn = false) => {
    el.classList.toggle('on', !!on);
    el.classList.toggle('warn', !!warn);
    const b = el.querySelector('b'); if (b) b.textContent = txt;
  };
  const syncKeys = window.VarakTts && typeof window.VarakTts.getKeysSync === 'function' ? window.VarakTts.getKeysSync() : null;
  if (syncKeys) {
    const ok = !!(syncKeys.key1 || syncKeys.key2);
    render(ok, ok ? 'Hazır' : 'Anahtar yok', !ok);
    return;
  }
  render(false, 'Hazır');
  if (window.VarakTts && typeof window.VarakTts.getKeys === 'function') {
    window.VarakTts.getKeys().then(keys => {
      const ok = !!(keys && (keys.key1 || keys.key2));
      render(ok, ok ? 'Hazır' : 'Anahtar yok', !ok);
    }).catch(() => {});
  }
}
function ttsKeyRowHtml(prefix, n, label, delLabel) {
  return `<div class="ttsKeyRow" data-tts-key-row="${n}">
    <div class="ttsKeyHead"><label for="${prefix}Key${n}">${label} (${n})</label><span class="ttsKeyState" data-tts-key-state="${n}"><i></i><b>Kayıtlı değil</b></span></div>
    <div class="ttsKeyLine">
      <div class="passWrap"><input id="${prefix}Key${n}" data-tts-field="key${n}" type="password" placeholder="AIza…" autocomplete="off" autocapitalize="off" spellcheck="false"><button type="button" class="passEye" data-tts-eye="${prefix}Key${n}" aria-label="Anahtarı göster" data-ic="eye"></button></div>
      <button type="button" class="ttsKeyDel" data-tts-del="${n}" aria-label="${delLabel}" data-ic="trash"></button>
    </div>
  </div>`;
}
const TTS_VOICE_TONES = Object.freeze({
  Achernar: 'Yumuşak', Achird: 'Samimi', Algenib: 'Tok, pürüzlü', Algieba: 'Akıcı',
  Alnilam: 'Net, kararlı', Aoede: 'Ferah', Autonoe: 'Parlak', Callirrhoe: 'Rahat',
  Charon: 'Bilgilendirici', Despina: 'Akıcı', Enceladus: 'Nefesli, yumuşak', Erinome: 'Berrak',
  Fenrir: 'Heyecanlı', Gacrux: 'Olgun', Iapetus: 'Berrak', Kore: 'Net, kararlı',
  Laomedeia: 'Neşeli', Leda: 'Genç', Orus: 'Net, kararlı', Puck: 'Neşeli',
  Pulcherrima: 'Net, direkt', Rasalgethi: 'Bilgilendirici', Sadachbia: 'Canlı', Sadaltager: 'Bilgili',
  Schedar: 'Dengeli', Sulafat: 'Sıcak', Umbriel: 'Rahat', Vindemiatrix: 'Nazik',
  Zephyr: 'Parlak', Zubenelgenubi: 'Günlük, doğal',
});
function ttsFormHtml(prefix, p) {
  const voices = (window.VarakSettings.TTS_VOICES || []).map(v =>
    `<option value="${escHtml(v)}"${v === p.ttsVoice ? ' selected' : ''}>${escHtml(TTS_VOICE_TONES[v] ? v + ' — ' + TTS_VOICE_TONES[v] : v)}</option>`).join('');
  const rate = Number(p.ttsRate).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
  const models = [['gemini-3.8-flash-tts', 'Flash TTS'], ['gemini-3.8-flash-lite-tts', 'Flash-Lite TTS']];
  return `
  <div class="ttsForm" data-tts-form="${prefix}">
    <div class="orbGroupLabel">Ses</div>
    <div class="ttsCard">
      <div class="ttsRange"><span class="fl-lab">Model</span><div class="ttsSeg" role="group" aria-label="Model">
        ${models.map(([v, l]) => `<button type="button" data-tts-model="${v}" class="${p.ttsModel === v ? 'on' : ''}" aria-pressed="${p.ttsModel === v}">${l}</button>`).join('')}
      </div><p class="ttsFormNote">Flash TTS daha doğal ses; Flash-Lite TTS daha hızlı ve ekonomik.</p></div>
      <div class="connField"><label for="${prefix}Voice">Ses</label><select id="${prefix}Voice" data-tts-field="ttsVoice">${voices}</select></div>
      <label class="ttsRange"><span class="ttsRangeHead"><span>Okuma hızı</span><output data-tts-out="ttsRate">${rate}×</output></span><input type="range" data-tts-field="ttsRate" min="0.5" max="2" step="0.05" value="${p.ttsRate}" aria-label="Okuma hızı"></label>
      <label class="aaSwitchRow">
        <span class="aaSwitchTxt"><b>Otomatik yedek geçişi</b><small>Birincil anahtar limite takılınca yedek anahtara geçer</small></span>
        <span class="aaSwitchCtl"><input type="checkbox" data-tts-field="ttsAutoFallback" role="switch" aria-checked="${p.ttsAutoFallback ? 'true' : 'false'}"${p.ttsAutoFallback ? ' checked' : ''}><span class="orbSw" aria-hidden="true"></span></span>
      </label>
    </div>
    <div class="orbGroupLabel">Gemini API anahtarları</div>
    <div class="ttsCard">
      ${ttsKeyRowHtml(prefix, 1, 'Birincil anahtar', 'Birincil anahtarı sil')}
      ${ttsKeyRowHtml(prefix, 2, 'Yedek anahtar', 'Yedek anahtarı sil')}
      <p class="ttsKeyHelp">Anahtarlar yalnız bu cihazda şifreli/oturumluk saklanır; yedeğe ve localStorage'a girmez. Birincil limit/kota hatasında yedek anahtar kullanılır.</p>
      <div class="ttsSampleRow">
        <button type="button" class="ttsSamplePrimary" data-tts-action="sample" aria-busy="false">Örnek Dinle</button>
        <span id="${prefix}SampleMsg" class="ttsSampleMsg" role="status" aria-live="polite"></span>
      </div>
    </div>
    <div class="ttsCallout" role="note"><span data-ic="info" aria-hidden="true"></span><span>Örnek Dinle yalnız kısa bir örnek cümleyi Google Gemini'ye gönderir. Anahtarlar JSON yedeğine ve localStorage'a yazılmaz.</span></div>
    <div id="${prefix}KeyState" class="ttsKeyHelp" role="status" aria-live="polite">Etkin anahtar: birincil yuva</div>
    <div class="ttsFormActions">
      <button type="button" class="outline" data-tts-action="cancel">Vazgeç</button>
      <button type="button" class="primary" data-tts-action="save">Kaydet</button>
    </div>
  </div>`;
}
function bindTtsForm(container, prefix, opts = {}) {
  const form = container.querySelector(`[data-tts-form="${prefix}"]`);
  if (!form) return null;
  fillIcons(form);
  const q = sel => form.querySelector(sel);
  const qa = sel => [...form.querySelectorAll(sel)];
  const draft = { deleted: { 1: false, 2: false }, stored: { key1: '', key2: '' } };
  let sampleBusy = false;
  const setSeg = (attr, val) => qa(`[${attr}]`).forEach(b => {
    const on = b.getAttribute(attr) === val;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
  const segValue = attr => (qa(`[${attr}]`).find(b => b.classList.contains('on')) || qa(`[${attr}]`)[0])?.getAttribute(attr) || '';
  qa('[data-tts-model]').forEach(b => (b.onclick = () => setSeg('data-tts-model', b.getAttribute('data-tts-model'))));
  const voice = q('[data-tts-field="ttsVoice"]');
  const rate = q('[data-tts-field="ttsRate"]');
  const fmtRate = v => Number(v).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 2 }) + '×';
  rate.oninput = () => { const out = q('[data-tts-out="ttsRate"]'); if (out) out.textContent = fmtRate(rate.value); };
  qa('input[type=checkbox][role=switch]').forEach(cb => (cb.onchange = () => cb.setAttribute('aria-checked', String(!!cb.checked))));
  qa('[data-tts-eye]').forEach(b => (b.onclick = () => {
    const inp = form.querySelector('#' + b.dataset.ttsEye);
    if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
  }));
  const updateKeyBadge = (n, state, text) => {
    const el = q(`[data-tts-key-state="${n}"]`); if (!el) return;
    el.classList.toggle('on', state === 'on');
    el.classList.toggle('warn', state === 'warn');
    el.classList.toggle('err', state === 'err');
    const b = el.querySelector('b'); if (b) b.textContent = text;
  };
  const refreshStoredBadges = () => {
    for (const n of [1, 2]) {
      const stored = draft.stored[n === 1 ? 'key1' : 'key2'];
      const has = !!(stored && !draft.deleted[n]);
      updateKeyBadge(n, has ? 'on' : '', has ? 'Kayıtlı' : 'Kayıtlı değil');
      const inp = q(`[data-tts-field="key${n}"]`);
      if (inp) inp.placeholder = has ? 'Kayıtlı anahtar (değiştirmek için yaz)' : 'AIza…';
    }
  };
  const hydrateKeys = async () => {
    try {
      if (window.VarakTts && typeof window.VarakTts.getKeys === 'function') {
        const keys = await window.VarakTts.getKeys();
        draft.stored = { key1: (keys && keys.key1) || '', key2: (keys && keys.key2) || '' };
        refreshStoredBadges();
      }
    } catch {}
  };
  hydrateKeys();
  for (const n of [1, 2]) {
    const inp = q(`[data-tts-field="key${n}"]`);
    inp.oninput = () => {
      if (inp.value.trim()) { draft.deleted[n] = false; updateKeyBadge(n, 'warn', 'Kaydedilmedi'); }
      else refreshStoredBadges();
    };
    const del = q(`[data-tts-del="${n}"]`);
    del.onclick = () => {
      draft.deleted[n] = true;
      inp.value = '';
      updateKeyBadge(n, '', 'Kayıtlı değil');
    };
  }
  const collect = () => ({
    ttsModel: segValue('data-tts-model') || 'gemini-3.8-flash-tts',
    ttsVoice: voice.value,
    ttsRate: Number(rate.value),
    ttsAutoFallback: !!q('[data-tts-field="ttsAutoFallback"]').checked,
  });
  const resolveKeys = async () => {
    if (!draft.stored.key1 && !draft.stored.key2) await hydrateKeys();
    const in1 = (q('[data-tts-field="key1"]').value || '').trim();
    const in2 = (q('[data-tts-field="key2"]').value || '').trim();
    return {
      key1: draft.deleted[1] ? '' : (in1 || draft.stored.key1 || ''),
      key2: draft.deleted[2] ? '' : (in2 || draft.stored.key2 || ''),
    };
  };
  const setKeyState = (text, cls = '') => {
    const el = q(`#${prefix}KeyState`); if (!el) return;
    el.textContent = text;
    el.classList.toggle('warn', cls === 'warn');
    el.classList.toggle('err', cls === 'err');
    el.classList.toggle('ok', cls === 'ok');
  };
  const setSampleMsg = (text, cls = '') => {
    const el = q(`#${prefix}SampleMsg`); if (!el) return;
    el.textContent = text;
    el.className = 'ttsSampleMsg' + (cls ? ' ' + cls : '');
  };
  const sampleBtn = q('[data-tts-action="sample"]');
  const describeSlot = ev => ev.activeSlot === 1 ? '1. yuva (birincil)' : ev.activeSlot === 2 ? '2. yuva (yedek)' : '';
  const runSample = async () => {
    if (!window.VarakTts || typeof window.VarakTts.playSample !== 'function') { setSampleMsg('Sesli okuma modülü yüklenemedi.', 'err'); return false; }
    const values = collect();
    sampleBusy = true;
    sampleBtn.textContent = 'Durdur';
    sampleBtn.setAttribute('aria-busy', 'true');
    setSampleMsg('Örnek hazırlanıyor…', '');
    let sampleFallback = false;
    const started = await window.VarakTts.playSample({
      ...values, getKeys: resolveKeys,
      onStatus: ev => {
        if (!ev) return;
        if (ev.fallbackUsed || (ev.activeSlot === 2 && ev.status !== 'error')) sampleFallback = true;
        if (ev.status === 'idle' || ev.status === 'error') {
          sampleBusy = false;
          sampleBtn.textContent = 'Örnek Dinle';
          sampleBtn.setAttribute('aria-busy', 'false');
        }
        const cls = ev.status === 'error' ? 'err'
          : (ev.status === 'fallback' || ev.status === 'warning' || sampleFallback) ? 'warn'
            : (ev.status === 'playing' || ev.status === 'ok') ? 'ok' : '';
        if (ev.message) setSampleMsg(ev.message, cls);
        if (ev.activeSlot) {
          const slot = describeSlot(ev);
          setKeyState(`${sampleFallback ? 'Yedek kullanıldı — ' : 'Etkin anahtar: '}${slot}`, sampleFallback ? 'warn' : 'ok');
        }
        if (sampleFallback && ev.activeSlot === 2) updateKeyBadge(2, 'warn', 'Yedek kullanıldı');
        if (ev.status === 'error' && ev.code === 'keys') updateKeyBadge(1, 'warn', 'Anahtar gerekli');
      },
    });
    if (started === false) {
      sampleBusy = false; sampleBtn.textContent = 'Örnek Dinle'; sampleBtn.setAttribute('aria-busy', 'false');
    }
    return started !== false;
  };
  sampleBtn.onclick = async () => {
    if (sampleBusy) {
      window.VarakTts?.stopSample?.();
      sampleBusy = false; sampleBtn.textContent = 'Örnek Dinle'; sampleBtn.setAttribute('aria-busy', 'false');
      setSampleMsg('Örnek durduruldu', '');
      return;
    }
    await runSample();
  };
  form._runSample = runSample;
  q('[data-tts-action="save"]').onclick = async () => {
    const values = collect();
    setTtsPrefValueBatch(values);
    const keys = await resolveKeys();
    let location = 'memory';
    if (window.VarakTts && typeof window.VarakTts.setKeys === 'function') {
      try { location = await window.VarakTts.setKeys(keys); } catch {}
    }
    draft.stored = { ...keys };
    draft.deleted = { 1: false, 2: false };
    q('[data-tts-field="key1"]').value = '';
    q('[data-tts-field="key2"]').value = '';
    refreshStoredBadges();
    const keyMessage = location === 'native' ? 'Anahtarlar güvenli depoya kaydedildi.'
      : location === 'session' ? 'Anahtarlar bu oturumda saklanıyor.' : 'Anahtarlar kalıcı olarak kaydedilemedi.';
    setKeyState(keys.key1 || keys.key2 ? keyMessage : 'Anahtar kayıtlı değil.', location === 'native' ? 'ok' : 'warn');
    updateTtsStatusPill();
    toast('Sesli okuma ayarları kaydedildi');
    if (opts.modal) closeModals();
  };
  q('[data-tts-action="cancel"]').onclick = () => {
    window.VarakTts?.stopSample?.();
    if (opts.modal) closeModals(); else renderOrbitSubTts();
  };
  return { form, collect, resolveKeys, runSample };
}
function renderOrbitSubTts() {
  const box = $('#orbSubTts'); if (!box) return;
  window.VarakTts?.stopSample?.();
  box.innerHTML = ttsFormHtml('ttsSub', ttsPrefs());
  bindTtsForm(box, 'ttsSub', { modal: false });
}
function openTtsSettings() {
  const body = $('#mTtsBody'); if (!body) return;
  window.VarakTts?.stopSample?.();
  body.innerHTML = ttsFormHtml('tts', ttsPrefs());
  bindTtsForm(body, 'tts', { modal: true });
  openModal('#mTtsSet');
}
function triggerTtsSample(prefix) {
  const form = document.querySelector(`[data-tts-form="${prefix}"]`);
  if (form && typeof form._runSample === 'function') { form._runSample(); return; }
  if (window.VarakTts && typeof window.VarakTts.playSample === 'function') {
    window.VarakTts.playSample({ ...ttsPrefs(), onStatus: () => {} });
  } else toast('Sesli okuma modülü yüklenemedi');
}

let orbitSub = null;
const ORB_SUB_META = {
  orbit: { title: 'BookOrbit', sub: 'OPDS kütüphane & indirme', cls: 'orbIcOrbit', act: 'Bağlantı', icon: 'gear', onAct: () => openConnModal('opds') },
  sync: { title: 'CrossPoint Sync', sub: 'Eşitleme & bağlı cihazlar', cls: 'orbIcSync', act: 'Bağlantı', icon: 'gear', onAct: () => openConnModal('sync') },
  pdf: { title: 'PDF Çevirici', sub: 'PDF / CBZ → temiz EPUB', cls: 'orbIcPdf', act: 'Bağlantı', icon: 'gear', onAct: () => openConnModal('pdf') },
  tts: { title: 'Sesli Okuma', sub: 'Gemini TTS · ses ve anahtarlar', cls: 'orbIcTts', act: 'Örnek Dinle', icon: 'play', onAct: () => triggerTtsSample('ttsSub') },
  backup: { title: 'Yedek & Ayarlar', sub: 'Yedekleme · bağlantılar', cls: 'orbIcBackup', act: 'Test', icon: 'sync', onAct: () => testOrbitServices() }
};
function renderOrbitStatus() {
  const opdsOk = !!conn.opds, syncOk = syncOn(), pdfOk = !!conn.pdfSvc;
  const askKey = conn.askProvider === 'deepseek' ? conn.deepseekKey : conn.geminiKey;
  const askOk = !!(askKey || (conn.askUrl && conn.askCode));
  const cnt = (opdsOk ? 1 : 0) + (syncOk ? 1 : 0) + (pdfOk ? 1 : 0) + (askOk ? 1 : 0);
  const badge = $('#orbHubBadge');
  if (badge) {
    badge.textContent = `● ${cnt}/4 Bağlı`;
    badge.classList.toggle('all', cnt === 4);
  }
  const setPill = (id, ok, onTxt, offTxt = 'Kapalı') => {
    const el = $(id); if (!el) return;
    el.classList.toggle('on', !!ok);
    const b = el.querySelector('b'); if (b) b.textContent = ok ? onTxt : offTxt;
  };
  setPill('#orbStOrbit', opdsOk, 'Bağlı');
  setPill('#orbStSync', syncOk, 'Aktif');
  setPill('#orbStPdf', pdfOk, 'Hazır');
  setPill('#orbStAsk', askOk, 'Bağlı');
  updateTtsStatusPill(); // TTS bir sunucu değildir; 0/4 sayacına dahil edilmez.
  if (orbitSub === 'sync') renderOrbitSubSync();
  if (orbitSub === 'pdf') renderOrbitSubPdf();
  if (orbitSub === 'backup') renderOrbitSubBackup();
}
function renderOrbitSubSync() {
  const box = $('#orbSubSync'); if (!box) return;
  const on = syncOn();
  const lastAt = parseInt(localStorage.getItem('varak.lastSyncAt') || '0', 10) || 0;
  const host = (conn.sync || '').replace(/^https?:\/\//i, '').replace(/\/.*$/, '') || 'Tanımlı değil';
  const devName = conn.device || 'Varak';
  const shortId = (deviceId || '').slice(0, 10);
  const autoOn = P().autoSync !== false;
  const syncHttpWarn = isInsecureRemoteHttp(conn.sync);
  const diagText = syncDiagSummary();
  box.innerHTML = `
    <div class="orbPanelCard orbSyncHero">
      <div>
        <div class="orbHeroSt"><i class="${on ? 'on' : ''}"></i><b>${on ? 'Senkron bağlı' : 'Senkron kapalı'}</b></div>
        <small>${on ? (lastAt ? 'Son eşitleme: ' + escHtml(rel(lastAt)) : 'Henüz elle eşitlenmedi') : 'Başlamak için KOSync sunucu bilgilerini gir.'}${syncHttpWarn ? ' · Uyarı: Şifresiz http://' : ''}</small>
      </div>
      <button type="button" id="orbDoSync" class="orbPrimaryBtn">${on ? ic('sync') + '<span>Eşitle</span>' : 'Bağlan'}</button>
    </div>
    <div class="orbListCard">
      <div class="orbLrow orbLrowHead"><span class="orbSecLabel">Bağlı cihazlar &amp; sunucu</span></div>
      <div class="orbLrow">
        <div class="orbLrowL"><span class="icTile green">${ic('phone')}</span><div class="txt"><b>${escHtml(devName)}</b><small>Kimlik: ${escHtml(shortId)}</small></div></div>
        <span class="orbMiniTag ${on ? 'on' : ''}">${on ? 'Aktif' : 'Yerel'}</span>
      </div>
      <div class="orbLrow">
        <div class="orbLrowL"><span class="icTile">${ic('book')}</span><div class="txt"><b>CrossPoint / KOSync</b><small>${escHtml(host)}${conn.syncUser ? ' · ' + escHtml(conn.syncUser) : ''}</small></div></div>
        <span class="orbMiniTag ${on ? 'on' : ''}">${on ? 'Bağlı' : 'Yok'}</span>
      </div>
    </div>
    <div class="orbGroupLabel">Eşitlenenler</div>
    <div class="orbListCard">
      <div class="orbLrow"><div class="orbLrowL"><span class="orbNumTile">${ic('check')}</span><b>İlerleme</b></div><span class="orbMiniTag ${on ? 'on' : ''}">${on ? 'Aktif' : 'Kapalı'}</span></div>
      <div class="orbLrow"><div class="orbLrowL"><span class="orbNumTile">${ic('highlight')}</span><b>Not &amp; vurgu</b></div><span class="orbMiniTag ${on ? 'on' : ''}">${on ? 'Aktif' : 'Kapalı'}</span></div>
      <div class="orbLrow"><div class="orbLrowL"><span class="orbNumTile">${ic('bookmark')}</span><b>Yer işareti</b></div><span class="orbMiniTag ${on ? 'on' : ''}">${on ? 'Aktif' : 'Kapalı'}</span></div>
      <div class="orbLrow"><div class="orbLrowL"><span class="orbNumTile">${ic('clock')}</span><b>Oturumlar</b></div><span class="orbMiniTag ${on ? 'on' : ''}">${on ? 'Aktif' : 'Kapalı'}</span></div>
    </div>
    <div class="orbListCard">
      <div class="orbLrow orbLrowSwitch" id="orbSyncAutoRow" role="switch" aria-checked="${autoOn}" tabindex="0">
        <div class="txt"><b>Otomatik Senkronizasyon</b><small>Sayfa çevirdikçe ve uygulamaya dönünce eşitler</small></div>
        <span class="orbSw ${autoOn ? 'on' : ''}" aria-hidden="true"></span>
      </div>
    </div>
    <div class="orbGroupLabel">Eşitleme tanısı</div>
    <div class="orbPanelCard">
      <div class="orbDiagHead">
        <b>Kısa tanı özeti</b>
        <small>Kitap adı, kimlik, konum, sunucu ve hesap bilgisi içermez.</small>
      </div>
      <pre id="orbDiagText" class="orbDiagText" tabindex="0">${escHtml(diagText)}</pre>
      <button type="button" id="orbDiagCopy" class="orbPrimaryBtn orbDiagCopy">Özeti Kopyala</button>
    </div>`;
  $('#orbDoSync').onclick = () => { if (on) syncNow(); else openConnModal('sync'); };
  $('#orbDiagCopy').onclick = async () => {
    try {
      await copyPlainText(syncDiagSummary());
      toast('Tanı özeti kopyalandı', 2400);
    } catch {
      toast('Kopyalanamadı; özeti seçip kopyalayabilirsin', 3200);
    }
  };
  const toggleAuto = () => {
    setPref('autoSync', !autoOn); renderOrbitSubSync();
    toast(P().autoSync ? 'Otomatik senkron açıldı' : 'Otomatik senkron kapatıldı');
  };
  $('#orbSyncAutoRow').onclick = toggleAuto;
  $('#orbSyncAutoRow').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleAuto(); } };
}
function renderOrbitSubPdf() {
  const box = $('#orbSubPdf'); if (!box) return;
  const ok = !!conn.pdfSvc;
  const host = (conn.pdfSvc || '').replace(/^https?:\/\//i, '').replace(/\/.*$/, '') || 'Tanımlı değil';
  const pdfHttpWarn = isInsecureRemoteHttp(conn.pdfSvc);
  box.innerHTML = `
    <div id="orbPdfJobs" class="orbPanelCard" hidden></div>
    <div class="orbDropCard">
      <div class="orbDropIc"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg></div>
      <b>PDF veya CBZ Seç</b>
      <small>Sunucuda temiz EPUB'a dönüştürülüp doğrudan kitaplığına eklenir.</small>
      <button type="button" id="orbPdfGo" class="orbPrimaryBtn">${ok ? 'Dosya Seç ve Çevir' : 'Sunucu Adresi Gir'}</button>
    </div>
    <div class="orbGroupLabel">Hızlı dönüşüm profili</div>
    <div class="orbCatGrid">
      <button type="button" class="orbCatCard" data-pt="epub"><span class="icTile">${ic('phone')}</span><div class="orbCatTxt"><b>Varak (EPUB)</b><small>Akışkan EPUB</small></div></button>
      <button type="button" class="orbCatCard" data-pt="xtch"><span class="icTile blue">${ic('book')}</span><div class="orbCatTxt"><b>E-Mürekkep</b><small>Yüksek kontrast XTCH</small></div></button>
    </div>
    <div class="orbPanelCard orbRowBtn" id="orbPdfSrvRow" style="margin-top:10px">
      <div><b>Çevirici Sunucu</b><small>${escHtml(host)}${pdfHttpWarn ? ' · Uyarı: Şifresiz http://' : ''}</small></div>
      <span class="orbMiniTag ${ok ? 'on' : ''}">${ok ? 'Hazır' : 'Kapalı'}</span>
    </div>`;
  $('#orbPdfGo').onclick = () => { if (ok) openPdfModal(); else openConnModal('pdf'); };
  $('#orbPdfSrvRow').onclick = () => openConnModal('pdf');
  renderPdfJobs();
  if (ok) refreshPdfJobs();
  box.querySelectorAll('[data-pt]').forEach(btn => {
    btn.onclick = () => {
      if (!ok) { openConnModal('pdf'); return; }
      if (typeof setPdfTarget === 'function') setPdfTarget(btn.dataset.pt);
      openPdfModal();
    };
  });
}
function renderOrbitSubBackup(testNote = '') {
  const box = $('#orbSubBackup'); if (!box) return;
  const cnt = (conn.opds ? 1 : 0) + (syncOn() ? 1 : 0) + (conn.pdfSvc ? 1 : 0);
  const updNotifOn = window.VarakNative && window.VarakNative.getUpdateNotifEnabled ? !!window.VarakNative.getUpdateNotifEnabled() : (localStorage.getItem('varak.updNotif') !== '0');
  const hasPerm = window.VarakNative && window.VarakNative.hasNotificationPermission ? !!window.VarakNative.hasNotificationPermission() : (typeof Notification !== 'undefined' && Notification.permission === 'granted');
  const notifSub = !updNotifOn ? 'Kapalı — yeni sürüm bildirimi gelmez' : (hasPerm ? 'Yeni sürüm çıkınca bildirim gelir' : 'İzin gerekli — dokunup bildirim izni ver');
  box.innerHTML = `
    <div class="orbGroupLabel orbGroupLabelFirst">Yedekleme</div>
    <div class="orbListCard">
      <button type="button" class="orbLrow" id="orbBkExp">
        <div class="orbLrowL"><span class="icTile">${ic('download')}</span><div class="txt"><b>Tam Yedek Al</b><small>${VarakBackup.lastBackupText(lastBackupAt())}</small></div></div>
        <span class="orbLinkTxt">İndir</span>
      </button>
      <button type="button" class="orbLrow" id="orbBkImp">
        <div class="orbLrowL"><span class="icTile green">${ic('upload')}</span><div class="txt"><b>Yedekten Geri Yükle</b><small>Daha önce alınmış JSON dosyasını seç</small></div></div>
        <span class="orbLinkTxt">Yükle</span>
      </button>
      <button type="button" class="orbLrow" id="orbBkPriv">
        <div class="orbLrowL"><span class="icTile neutral">${ic('info')}</span><div class="txt"><b>Veri ve gizlilik</b><small>Yedek hatırlatması · tüm verimi sil</small></div></div>
        <span class="orbRowAct">${ic('chev')}</span>
      </button>
    </div>
    <div class="orbGroupLabel">Bağlantılar</div>
    <div class="orbListCard">
      <button type="button" class="orbLrow" id="orbBkConn">
        <div class="orbLrowL"><span class="icTile blue">${ic('gear')}</span><div class="txt"><b>Sunucu Bağlantıları</b><small>BookOrbit · CrossPoint · PDF adresleri</small></div></div>
        <span class="orbRowAct"><span class="orbLinkTxt">Düzenle</span>${ic('chev')}</span>
      </button>
    </div>
    <div class="orbGroupLabel">Uygulama</div>
    <div class="orbListCard">
      <button type="button" class="orbLrow" id="orbBkNotif">
        <div class="orbLrowL"><span class="icTile">${ic('bell')}</span><div class="txt"><b>Güncelleme Bildirimleri</b><small>${notifSub}</small></div></div>
        <span class="orbMiniTag ${updNotifOn && hasPerm ? 'on' : (!updNotifOn ? '' : 'warn')}">${!updNotifOn ? 'Kapalı' : (hasPerm ? 'Açık' : 'İzin Ver')}</span>
      </button>
      <button type="button" class="orbLrow" id="orbBkUpd">
        <div class="orbLrowL"><span class="icTile violet">${ic('sync')}</span><div class="txt"><b>Sürüm Kontrolü</b><small id="orbUpdMeta">Mevcut sürüm: v${INSTALLED_VERSION}</small></div></div>
        <span class="orbLinkTxt">Kontrol Et</span>
      </button>
      <div class="orbLrow orbLrowClick" id="orbBkTest" role="button" tabindex="0">
        <div class="orbLrowL"><span class="icTile neutral">${ic('cloud')}</span><div class="txt"><b>Servis Durumu</b><small>${testNote || `BookOrbit ${conn.opds ? '✓' : '—'} · Sync ${syncOn() ? '✓' : '—'} · PDF ${conn.pdfSvc ? '✓' : '—'}`}</small></div></div>
        <span class="orbMiniTag ${cnt === 3 ? 'on' : ''}">${cnt}/3 Aktif</span>
      </div>
    </div>`;
  $('#orbBkExp').onclick = () => { if ($('#btnBackup')) $('#btnBackup').click(); else openModal('#mBackup'); };
  $('#orbBkImp').onclick = () => { if ($('#btnRestore')) $('#btnRestore').click(); else openModal('#mBackup'); };
  $('#orbBkConn').onclick = () => openConnModal('opds');
  $('#orbBkPriv').onclick = openPrivacy;
  $('#orbBkTest').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); testOrbitServices(); } };
  $('#orbBkNotif').onclick = async () => {
    if (window.VarakNative && window.VarakNative.requestNotificationPermission && !hasPerm && updNotifOn) {
      window.VarakNative.requestNotificationPermission();
      toast('Bildirim izni istendi', 2000);
      setTimeout(() => renderOrbitSubBackup(testNote), 1200);
      return;
    }
    const next = !updNotifOn;
    if (window.VarakNative && window.VarakNative.setUpdateNotifEnabled) {
      window.VarakNative.setUpdateNotifEnabled(next);
      if (next && !hasPerm && window.VarakNative.requestNotificationPermission) {
        window.VarakNative.requestNotificationPermission();
      }
    } else {
      localStorage.setItem('varak.updNotif', next ? '1' : '0');
      if (next && 'Notification' in window && Notification.permission === 'default') {
        await Notification.requestPermission().catch(() => {});
      }
    }
    toast(next ? 'Güncelleme bildirimleri açıldı' : 'Güncelleme bildirimleri kapatıldı');
    renderOrbitSubBackup(testNote);
  };
  $('#orbBkUpd').onclick = () => { openUpdateSheet(); checkAppUpdate(true); };
  $('#orbBkTest').onclick = testOrbitServices;
  updateOrbitMeta();
}
async function testOrbitServices() {
  const btn = $('#orbBkTest');
  if (btn) btn.setAttribute('aria-busy', 'true');
  toast('Servisler kontrol ediliyor…', 1500);
  const res = [];
  try {
    if (conn.opds) {
      try { const r = await fetch(conn.opds, { headers: opdsAuth(conn.opds) }); res.push('BookOrbit ' + (r.ok ? '✓' : '✕')); } catch { res.push('BookOrbit ✕'); }
    } else res.push('BookOrbit —');
    res.push('Sync ' + (syncOn() ? '✓' : '—'));
    res.push('PDF ' + (conn.pdfSvc ? '✓' : '—'));
    renderOrbitSubBackup(res.join(' · '));
    toast('Bağlantı testi tamamlandı');
  } finally { if (btn) btn.setAttribute('aria-busy', 'false'); }
}
function openOrbitSub(id) {
  orbitSub = id;
  const meta = ORB_SUB_META[id];
  if (!meta) return;
  if ($('#orbHubView')) $('#orbHubView').hidden = true;
  if ($('#orbSubView')) $('#orbSubView').hidden = false;
  const srcIc = document.querySelector(`.orbHubCard[data-osub="${id}"] .orbHubIc`);
  const dstIc = $('#orbSubIcon');
  if (dstIc && srcIc) { dstIc.className = 'orbHubIc sm ' + meta.cls; dstIc.innerHTML = srcIc.innerHTML; }
  if ($('#orbSubTitle')) $('#orbSubTitle').textContent = meta.title;
  if ($('#orbSubSub')) $('#orbSubSub').textContent = meta.sub;
  const act = $('#orbSubAct');
  if (act) { act.innerHTML = `${ic(meta.icon)}<span>${meta.act}</span>`; act.onclick = meta.onAct; }
  $$('.orbSubPanel').forEach(p => { p.hidden = true; });
  const panel = $('#orbSub' + id[0].toUpperCase() + id.slice(1));
  if (panel) panel.hidden = false;
  if (id === 'orbit') {
    if (!conn.opds) { $('#orbBody').innerHTML = '<p class="note">Önce Bağlantı ayarlarından BookOrbit (OPDS) adresini gir.</p>'; }
    else {
      srvInTab = true;
      if (!$('#orbBody').children.length || !srvStack.length) {
        srvStack = []; if ($('#orbFilter')) $('#orbFilter').value = '';
        srvOpen(conn.opds);
      }
    }
  } else if (id === 'sync') renderOrbitSubSync();
  else if (id === 'pdf') renderOrbitSubPdf();
  else if (id === 'tts') renderOrbitSubTts();
  else if (id === 'backup') renderOrbitSubBackup();
  if ($('#home')) $('#home').scrollTop = 0;
}
function closeOrbitSub() {
  if (orbitSub === 'tts') window.VarakTts?.stopSample?.();
  orbitSub = null;
  if ($('#orbSubView')) $('#orbSubView').hidden = true;
  if ($('#orbHubView')) $('#orbHubView').hidden = false;
  renderOrbitStatus();
}
function orbitTabEnsure(force = false) {
  renderOrbitStatus();
  if (force && orbitSub === 'orbit') {
    if (!conn.opds) { $('#orbBody').innerHTML = '<p class="note">Bağlantı bölümünden BookOrbit (OPDS) adresini gir.</p>'; return; }
    srvInTab = true; srvStack = []; if ($('#orbFilter')) $('#orbFilter').value = '';
    srvOpen(conn.opds);
  }
}
$$('.orbHubCard[data-osub]').forEach(btn => { btn.onclick = () => openOrbitSub(btn.dataset.osub); });
if ($('#orbSubBack')) $('#orbSubBack').onclick = closeOrbitSub;
if ($('#orbBack')) $('#orbBack').onclick = () => { if (srvStack.length > 1) { srvStack.pop(); srvOpen(srvStack.pop()); } };
if ($('#orbRefresh')) $('#orbRefresh').onclick = () => orbitTabEnsure(true);
if ($('#orbFilter')) $('#orbFilter').oninput = srvRender;
if ($('#orbFilter')) $('#orbFilter').onkeydown = e => { if (e.key === 'Enter' && srvSearch && $('#orbFilter').value.trim()) { srvInTab = true; srvOpen(srvSearch.replace('{searchTerms}', encodeURIComponent($('#orbFilter').value.trim()))); } };

/* ---------- BookOrbit'e kitap gönder ---------- */
let orbitToken = null, orbitTokenKey = '';
const orbitBaseUrl = () => (conn.opds || '').trim().replace(/\/api\/v1\/opds\/?$/i, '').replace(/\/$/, '');
async function orbitLogin(base, force = false) {
  const key = base + '|' + (conn.opdsUser || '') + '|' + md5(conn.opdsPass || '');
  if (!force && orbitToken && orbitTokenKey === key) return orbitToken;
  const r = await fetch(base + '/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: conn.opdsUser, password: conn.opdsPass, clientKind: 'native' }),
  });
  let d = {}; try { d = await r.json(); } catch {}
  if (!r.ok || !d.accessToken) throw new Error(d.message || 'BookOrbit girişi başarısız (' + r.status + ')');
  orbitToken = d.accessToken;
  orbitTokenKey = key;
  return orbitToken;
}
async function orbitDefaultLib(base, token) {
  const r = await fetch(base + '/api/v1/libraries', { headers: { Authorization: 'Bearer ' + token } });
  let d = null; try { d = await r.json(); } catch {}
  if (r.status === 401) throw Object.assign(new Error('Yetkisiz'), { status: 401 });
  if (!r.ok) throw new Error((d && d.message) || 'BookOrbit kütüphaneleri alınamadı (' + r.status + ')');
  const list = Array.isArray(d) ? d : ((d && (d.data || d.libraries)) || []);
  if (!list.length) throw new Error('BookOrbit üzerinde kütüphane bulunamadı');
  return list.find(l => l.isDefault) || list[0];
}
const normOrbitTitle = s => String(s || '')
  .replace(/^\s*\d{1,3}[\.\-\s]+/, '')
  .replace(/\s*\((?:19|20)\d{2}\)\s*$/g, '')
  .replace(/\.epub$/i, '')
  .replace(/[-_]+/g, ' ')
  .toLocaleLowerCase('tr')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim();
async function orbitHasBook(base, token, title, author = '') {
  const want = normOrbitTitle(title);
  if (!want) return false;
  const wantAuth = normOrbitTitle(author).split(' ').pop() || '';
  try {
    const r = await fetch(`${base}/api/v1/search?q=${encodeURIComponent(title)}`, {
      headers: { Authorization: 'Bearer ' + token },
    });
    if (!r.ok) return false;
    const d = await r.json();
    const list = Array.isArray(d) ? d : (d.books || d.items || d.results || d.data || []);
    for (const it of list) {
      const itTitle = normOrbitTitle(it.title || it.name || '');
      if (!itTitle || itTitle !== want) continue;
      if (wantAuth) {
        const rawA = Array.isArray(it.authors) ? it.authors.map(x => x.name || x).join(' ') : (it.author || it.authorName || '');
        const itAuth = normOrbitTitle(rawA);
        if (itAuth && !itAuth.includes(wantAuth)) continue;
      }
      return true;
    }
  } catch {}
  return false;
}
async function sendBlobToOrbit(blob, filename, title, author = '') {
  const base = orbitBaseUrl();
  if (!base) { toast('Önce Bağlantı ayarlarından BookOrbit (OPDS) adresini gir', 3200); return; }
  if (!conn.opdsUser || !conn.opdsPass) {
    toast('Önce Bağlantı ayarlarından BookOrbit kullanıcı adı ve parolasını gir', 3500);
    return;
  }
  const label = title || filename || 'Kitap';
  const safeName = (filename || (label + '.epub')).replace(/[\\/:*?"<>|]/g, '_');
  const epubName = /\.epub$/i.test(safeName) ? safeName : safeName + '.epub';
  toast("BookOrbit kontrol ediliyor: " + label, 2500);
  try {
    const buf = blob instanceof Blob ? await blob.arrayBuffer() : blob;
    const uploadBlob = new Blob([buf], { type: 'application/epub+zip' });
    const attempt = async (forceLogin) => {
      const token = await orbitLogin(base, forceLogin);
      if (await orbitHasBook(base, token, label, author)) return { status: 409, text: '{}', ok: false };
      const lib = await orbitDefaultLib(base, token);
      toast("BookOrbit'e gönderiliyor: " + label, 2500);
      const fd = new FormData();
      fd.append('file', uploadBlob, epubName);
      return await xhrPost(`${base}/api/v1/libraries/${lib.id}/upload`, fd, { Authorization: 'Bearer ' + token });
    };
    let r;
    try {
      r = await attempt(false);
      if (r.status === 401) r = await attempt(true);
    } catch (err) {
      if (err && err.status === 401) r = await attempt(true);
      else throw err;
    }
    let d = {}; try { d = JSON.parse(r.text || '{}'); } catch {}
    if (r.status === 409) { toast("Bu kitap zaten BookOrbit'te var: " + label, 3500); return { dup: true }; }
    if (r.status === 403) throw new Error('BookOrbit kütüphanesine yükleme yetkin yok');
    if (!r.ok) throw new Error(d.message || 'BookOrbit yükleme hatası (' + r.status + ')');
    toast("BookOrbit'e gönderildi: " + label, 3500);
    return { ok: true, data: d };
  } catch (e) {
    toast('BookOrbit hatası: ' + (e.message || 'Gönderilemedi'), 4000);
    throw e;
  }
}
async function sendBookToOrbit(id) {
  const meta = await DB.get('books', id);
  if (isSampleBook(meta)) { toast("Örnek kitap BookOrbit'e gönderilmez", 3000); return; }
  const file = await DB.get('files', id);
  if (!meta || !file || !file.blob) { toast('Kitap dosyası bulunamadı'); return; }
  return sendBlobToOrbit(file.blob, meta.filename || (meta.title + '.epub'), meta.title, meta.author || '');
}

/* ---------- Parlaklık Jesti, Markdown Dışa Aktarma, Metadata & Android Dosya Aç ---------- */
let curBright = null, brightHudT = null;
function setAppBrightness(v) {
  curBright = v;
  try { if (window.VarakNative && window.VarakNative.setBrightness) window.VarakNative.setBrightness(v); } catch {}
  const hud = $('#brightHud');
  if (hud) {
    hud.textContent = `%${Math.round(v * 100)}`;
    hud.hidden = false;
    clearTimeout(brightHudT);
    brightHudT = setTimeout(() => { hud.hidden = true; }, 900);
  }
}

async function exportSavedMarkdown() {
  const books = Object.fromEntries((await allBooks()).map(b => [b.id, b]));
  const items = (await allSaved()).filter(s => !cur || s.bookId === cur.id).sort((a, b) => (a.pct || 0) - (b.pct || 0));
  if (!items.length) { toast('Dışa aktarılacak not veya vurgu yok'); return; }
  const title = cur ? cur.title : 'Varak Notlarım';
  const lines = [`# ${title}`, ''];
  for (const s of items) {
    const bookTitle = !cur && books[s.bookId] ? books[s.bookId].title : '';
    const dateStr = new Date(s.date || s.createdAt || Date.now()).toLocaleDateString('tr-TR');
    if (s.type === 'ask') {
      if (window.VarakAskCore && window.VarakAskCore.formatSavedAskMarkdown) {
        lines.push(...window.VarakAskCore.formatSavedAskMarkdown(s, { bookTitle, dateStr }));
      } else {
        const bName = bookTitle ? `**${bookTitle}** · ` : '';
        const pct = s.pct ? `%${Math.round(s.pct * 100)}` : '';
        const whoLabel = s.who ? ` (${s.who})` : '';
        if (s.text) lines.push(`> **Varak'a sor${whoLabel}:** ${s.text.replace(/\n+/g, ' ')}`);
        if (s.note) lines.push(`- **Cevap:** ${s.note.replace(/\n+/g, '\n  ')}`);
        lines.push(`- *${bName}${pct ? pct + ' · ' : ''}${dateStr}*`, '');
      }
      continue;
    }
    const bName = bookTitle ? `**${bookTitle}** · ` : '';
    const pct = s.pct ? `%${Math.round(s.pct * 100)}` : '';
    if (s.text) lines.push(`> ${s.text.replace(/\n+/g, ' ')}`);
    if (s.note) lines.push(`- **Not:** ${s.note}`);
    lines.push(`- *${bName}${pct} · ${dateStr}*`, '');
  }
  const md = lines.join('\n');
  exportTextFile(`${title.replace(/[\\/:*?"<>|]/g, '_')}-notlar.md`, 'text/markdown', md, 'Markdown indirildi');
}
for (const sel of ['#btnExportMd', '#savedExportMd']) { const b = $(sel); if (b) b.onclick = () => exportSavedMarkdown(); }

let metaPendingCover = null, metaPendingSeriesBooks = null, metaPendingPages = 0, metaTarget = null;
async function renderMetaPreview() {
  const b = metaTarget || cur; if (!b) return;
  const chips = $('#metaChips'); chips.innerHTML = '';
  const addChip = t => { if (!t) return; const sp = document.createElement('span'); sp.className = 'metaChip'; sp.textContent = t; chips.append(sp); };
  if ($('#metaIsbn').value.trim()) addChip('ISBN: ' + $('#metaIsbn').value.trim());
  if ($('#metaYear').value.trim()) addChip($('#metaYear').value.trim());
  if ($('#metaPub').value.trim()) addChip($('#metaPub').value.trim());
  if (b.pages) addChip(b.pages + ' sayfa');
  if (b.readSec) addChip('Okundu: ' + fmtDur(b.readSec));
  for (const g of $('#metaGenres').value.split(',').map(x => x.trim()).filter(Boolean).slice(0, 4)) addChip(g);

  const sBox = $('#metaSeriesBox'), sName = $('#metaSeries').value.trim();
  if (!sName) { sBox.hidden = true; return; }
  const owned = await allBooks();
  const sk = sName.toLocaleLowerCase('tr');
  const ownedInSeries = owned.filter(x => (x.series || '').trim().toLocaleLowerCase('tr') === sk || x.id === b.id);
  const seriesSec = ownedInSeries.reduce((sum, x) => sum + (x.readSec || 0), 0);
  const sBooks = (metaPendingSeriesBooks || b.seriesBooks || []);
  const sIdx = $('#metaSeriesIdx').value.trim();
  const totalCount = Math.max(sBooks.length, ownedInSeries.length);
  sBox.hidden = false;
  const sHead = document.createElement('div');
  sHead.className = 'seriesHead';
  const sTitle = document.createElement('b');
  sTitle.textContent = sName + (sIdx ? ' #' + sIdx : '');
  const sSub = document.createElement('small');
  sSub.textContent = `Seride toplam: ${fmtDur(seriesSec)} · ${ownedInSeries.length}/${totalCount} kitap`;
  sHead.append(sTitle, sSub);
  const listEl = document.createElement('div');
  listEl.className = 'seriesList';
  sBox.replaceChildren(sHead, listEl);
  const merged = sBooks.length ? sBooks : ownedInSeries.map(x => ({ title: x.title, year: x.year || '', index: parseFloat(x.seriesIndex) || 0, id: x.id }));
  for (const sb of merged) {
    const match = owned.find(x => x.id === sb.id || (x.title || '').toLocaleLowerCase('tr') === (sb.title || '').toLocaleLowerCase('tr') || (sIdx && String(x.seriesIndex) === String(sb.index) && (x.series || '').toLocaleLowerCase('tr') === sk));
    const isCur = (match && match.id === b.id) || (sIdx && String(sb.index) === String(sIdx));
    const row = document.createElement('div');
    row.className = 'seriesRow' + (isCur ? ' cur' : '') + (match && !isCur ? ' own' : '');
    const left = document.createElement('span');
    left.textContent = (sb.index ? `#${sb.index} ` : '') + sb.title + (sb.year ? ` (${sb.year})` : '');
    const right = document.createElement('small');
    if (isCur) right.textContent = `Bu kitap · %${Math.round((b.pct || 0) * 100)}`;
    else if (match) right.textContent = `Kitaplıkta · %${Math.round((match.pct || 0) * 100)}`;
    else if (sIdx && sb.index && Number(sb.index) < Number(sIdx)) right.textContent = 'Önceki kitap';
    else if (sIdx && sb.index && Number(sb.index) > Number(sIdx)) right.textContent = 'Sonraki kitap';
    else right.textContent = 'Seride';
    row.append(left, right);
    if (match && !isCur) row.onclick = () => { closeModals(); openBook(match.id); };
    listEl.append(row);
  }
}
function openMetaModal(targetBook) {
  metaTarget = targetBook || cur;
  const b = metaTarget;
  if (!b) return;
  metaPendingCover = null;
  metaPendingSeriesBooks = b.seriesBooks || null;
  metaPendingPages = 0;
  $('#metaTitle').value = b.title || '';
  $('#metaAuthor').value = b.author || '';
  const origEl = $('#metaOrigin');
  if (origEl) {
    if (b.originTitle) {
      origEl.textContent = `Orijinal Ad: ${b.originTitle}` + (b.originLang ? ` (${String(b.originLang).toUpperCase()})` : '');
      origEl.hidden = false;
    } else {
      origEl.textContent = '';
      origEl.hidden = true;
    }
  }
  $('#metaIsbn').value = b.isbn || '';
  $('#metaYear').value = b.year || '';
  $('#metaPub').value = b.publisher || '';
  $('#metaGenres').value = Array.isArray(b.genres) ? b.genres.join(', ') : (b.genres || '');
  $('#metaSeries').value = b.series || '';
  $('#metaSeriesIdx').value = b.seriesIndex || '';
  $('#metaDesc').value = b.description || '';
  $('#metaMsg').textContent = '';
  $('#metaResults').innerHTML = '';
  const pv = $('#metaCovPrev');
  const cu = coverCache.get(b.id);
  pv.style.backgroundImage = cu ? `url(${cu})` : '';
  renderMetaPreview();
  openModal('#mMeta');
}
let metaPrevUrl = null;
const setMetaPrevBlob = blob => {
  if (metaPrevUrl) { URL.revokeObjectURL(metaPrevUrl); metaPrevUrl = null; }
  if (!blob) return '';
  metaPrevUrl = URL.createObjectURL(blob);
  return metaPrevUrl;
};
if ($('#metaCovPick')) $('#metaCovPick').onclick = () => $('#metaCovFile').click();
if ($('#metaCovFile')) $('#metaCovFile').onchange = e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  metaPendingCover = f;
  $('#metaCovPrev').style.backgroundImage = `url(${setMetaPrevBlob(f)})`;
};
if ($('#metaLookup')) $('#metaLookup').onclick = async () => {
  const t = $('#metaTitle').value.trim(), a = $('#metaAuthor').value.trim(), isbn = $('#metaIsbn').value.trim();
  if (!t && !a && !isbn) { toast('Aramak için kitap adı, yazar veya ISBN gir'); return; }
  const box = $('#metaResults'), msg = $('#metaMsg');
  box.innerHTML = ''; msg.textContent = 'Sunucudan künye ve seri bilgileri aranıyor…';
  let hits = [];
  const base = (conn.pdfSvc || '').replace(/\/$/, '');
  if (base) {
    try {
      const qs = new URLSearchParams();
      if (t) qs.set('title', t);
      if (a) qs.set('author', a);
      if (isbn) qs.set('isbn', isbn);
      qs.set('lang', 'tr');
      const r = await fetch(`${base}/api/metadata?${qs.toString()}`, { headers: pdfAuth() });
      if (r.status === 401) { msg.textContent = 'Sunucu girişi gerekli (Bağlantı ayarlarında PDF kullanıcı adı/parolayı kontrol et).'; return; }
      if (r.ok) { const d = await r.json(); if (d && Array.isArray(d.items)) hits = d.items; }
    } catch {}
  }
  msg.textContent = hits.length ? 'Bilgileri uygulamak için bir sonuca dokun (Türkçe başlığın korunur):' : 'Türkçe sonuç bulunamadı (Bağlantı ayarlarında PDF sunucusunu kontrol et).';
  for (const h of hits) {
    const el = document.createElement('div'); el.className = 'metaHit';
    if (h.thumb) { const im = document.createElement('img'); im.src = h.thumb; el.append(im); }
    const info = document.createElement('div');
    info.innerHTML = '<div class="mhT"></div><div class="mhA"></div>';
    info.children[0].textContent = h.title + (h.year ? ` (${h.year})` : '');
    info.children[1].textContent = [h.author, h.publisher, h.isbn ? 'ISBN ' + h.isbn : '', h.pages ? h.pages + ' syf' : '', h.series ? 'Seri: ' + h.series + (h.seriesIndex ? ' #' + h.seriesIndex : '') : ''].filter(Boolean).join(' · ');
    el.append(info);
    el.onclick = async () => {
      const targetB = metaTarget || cur;
      if (!$('#metaTitle').value.trim()) $('#metaTitle').value = h.title;
      if (h.author && !$('#metaAuthor').value.trim()) $('#metaAuthor').value = h.author;
      if (h.isbn) $('#metaIsbn').value = h.isbn;
      if (h.year) $('#metaYear').value = h.year;
      if (h.publisher) $('#metaPub').value = h.publisher;
      if (h.genres && h.genres.length) $('#metaGenres').value = h.genres.join(', ');
      if (h.series) $('#metaSeries').value = h.series;
      if (h.seriesIndex) $('#metaSeriesIdx').value = h.seriesIndex;
      if (h.description) $('#metaDesc').value = h.description;
      if (h.pages) metaPendingPages = Number(h.pages) || 0;
      if (h.seriesBooks && h.seriesBooks.length) metaPendingSeriesBooks = h.seriesBooks;
      if (h.thumb && targetB && !targetB.cover) {
        try {
          const bl = await (await fetch(h.thumb)).blob();
          metaPendingCover = bl;
          $('#metaCovPrev').style.backgroundImage = `url(${setMetaPrevBlob(bl)})`;
        } catch {}
      }
      renderMetaPreview();
      const mb = $('#mMeta .mBody'); if (mb) mb.scrollTop = 0;
      toast('Türkçe künye dolduruldu — Kaydet ile onayla');
    };
    box.append(el);
  }
};
async function enrichLibraryMetadata() {
  const base = (conn.pdfSvc || '').replace(/\/$/, '');
  if (!base) { toast('Bağlantı ayarlarında PDF sunucusu tanımlı değil'); return; }
  const all = await allBooks();
  const targets = all.filter(b => !b.year || !b.isbn || !b.description || !b.publisher);
  if (!targets.length) { toast('Tüm kitapların künyesi zaten dolu'); return; }
  toast(`${targets.length} kitabın Türkçe künyesi aranıyor…`, 30000);
  let updated = 0;
  for (const b of targets) {
    try {
      const qs = new URLSearchParams({ lang: 'tr' });
      if (b.title) qs.set('title', b.title);
      if (b.author) qs.set('author', b.author);
      if (b.isbn) qs.set('isbn', b.isbn);
      const r = await fetch(`${base}/api/metadata?${qs.toString()}`, { headers: pdfAuth() });
      if (!r.ok) continue;
      const d = await r.json();
      const h = d && d.best;
      if (!h) continue;
      if (h.isbn && !b.isbn) b.isbn = h.isbn;
      if (h.year && !b.year) b.year = h.year;
      if (h.publisher && !b.publisher) b.publisher = h.publisher;
      if (h.pages && !b.pages) b.pages = Number(h.pages) || b.pages;
      if (h.genres && h.genres.length && (!b.genres || !b.genres.length)) b.genres = h.genres;
      if (h.description && !b.description) b.description = h.description;
      if (h.series && !b.series) b.series = h.series;
      if (h.seriesIndex && !b.seriesIndex) b.seriesIndex = h.seriesIndex;
      if (h.seriesBooks && h.seriesBooks.length && (!b.seriesBooks || !b.seriesBooks.length)) b.seriesBooks = h.seriesBooks;
      await DB.put('books', b);
      updated++;
    } catch {}
  }
  await renderBooks();
  if (!cur) await renderHome();
  toast(updated ? `${updated} kitabın Türkçe künyesi güncellendi` : 'Yeni künye bilgisi bulunamadı', 4000);
}
if ($('#metaSave')) $('#metaSave').onclick = async () => {
  const b = metaTarget || cur;
  if (!b) return;
  const bookId = b.id;
  const snap = window.VarakConfirmUndo ? window.VarakConfirmUndo.snapshotBookMeta(b) : null;
  const prevGenresSig = JSON.stringify(Array.isArray(b.genres) ? b.genres : []);
  const prevSeries = b.series || '', prevSeriesIdx = b.seriesIndex || '';
  const coverChanged = !!metaPendingCover;
  b.title = $('#metaTitle').value.trim() || b.title;
  b.author = $('#metaAuthor').value.trim();
  b.isbn = $('#metaIsbn').value.trim();
  b.year = $('#metaYear').value.trim();
  b.publisher = $('#metaPub').value.trim();
  b.genres = $('#metaGenres').value.split(',').map(x => x.trim()).filter(Boolean);
  b.series = $('#metaSeries').value.trim();
  b.seriesIndex = $('#metaSeriesIdx').value.trim();
  b.description = $('#metaDesc').value.trim();
  if (metaPendingPages && !b.pages) b.pages = metaPendingPages;
  if (metaPendingSeriesBooks) b.seriesBooks = metaPendingSeriesBooks;
  if (metaPendingCover) {
    b.cover = metaPendingCover;
    b.coverPalette = await extractCoverPalette(metaPendingCover);
    b.spineColor = b.coverPalette[0] || '';
    if (coverCache.has(b.id)) { URL.revokeObjectURL(coverCache.get(b.id)); coverCache.delete(b.id); }
  }
  await DB.put('books', b);
  if (cur && cur.id === b.id) {
    Object.assign(cur, b);
    $('#barTitle').textContent = cur.title;
    $('#barAuthor').textContent = cur.author;
  }
  renderBooks();
  if (!cur) renderHome();
  closeModals();
  if (snap) {
    const shelfChanged = JSON.stringify(b.genres) !== prevGenresSig || b.series !== prevSeries || b.seriesIndex !== prevSeriesIdx;
    pendingDel.add('book:meta:' + bookId, {
      label: shelfChanged ? 'Raf ve kategori güncellendi' : 'Kitap künyesi güncellendi',
      undoLabel: shelfChanged ? 'Raf ve kategori değişikliğini geri al' : 'Kitap künyesi değişikliğini geri al',
      hideKey: false,
      commit: () => {},
      undo: async () => {
        const fresh = await DB.get('books', bookId);
        if (!fresh) return;
        window.VarakConfirmUndo.restoreBookMeta(fresh, snap);
        if (coverChanged && coverCache.has(bookId)) { URL.revokeObjectURL(coverCache.get(bookId)); coverCache.delete(bookId); }
        await DB.put('books', fresh);
        if (cur && cur.id === bookId) {
          window.VarakConfirmUndo.restoreBookMeta(cur, snap);
          $('#barTitle').textContent = cur.title;
          $('#barAuthor').textContent = cur.author;
        }
        if (Mo.isOpen($('#mBookAct')) && bookActTarget && bookActTarget.id === bookId) openBookAct(fresh);
        await refreshBooks();
        toast('Önceki kitap bilgileri geri yüklendi');
      },
    });
  } else {
    toast('Kitap künyesi güncellendi');
  }
};

const APP_VERSION = '108.08';
function installedAppVersion() {
  try {
    const version = window.VarakNative?.getVersionName?.()?.trim();
    if (/^\d+(?:\.\d+)+(?:-[a-z0-9][a-z0-9.-]*)?$/i.test(version)) return version;
  } catch {}
  return APP_VERSION;
}
function installedAppVersionCode() {
  try {
    const code = Number(window.VarakNative?.getVersionCode?.());
    if (Number.isInteger(code) && code > 0) return code;
  } catch {}
  return null;
}
const INSTALLED_VERSION = installedAppVersion();
const INSTALLED_VERSION_CODE = installedAppVersionCode();
if ($('#appVerTxt')) $('#appVerTxt').textContent = 'v' + INSTALLED_VERSION;
const UpdateCore = window.VarakUpdateCore;
const UPD_URL = UpdateCore.UPD_URL;
const UPD_SNOOZE_MS = 24 * 60 * 60 * 1000;
let latestUpdate = null, updDownloading = false, lastUpdCheckAt = 0;
let updateCheckInFlight = null, updateCheckInFlightManual = false, updateCheckSeq = 0;
let updatePhase = 'idle';
let updateResult = null;
let updateViewState = 'idle';
let updLastFocus = null;

function installedUpdateInfo() {
  return { versionCode: INSTALLED_VERSION_CODE, versionName: INSTALLED_VERSION };
}
function updStorageGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function updStorageSet(key, value) {
  try { localStorage.setItem(key, String(value)); return true; } catch { return false; }
}
function setUpdateIndicators(hasUpd) {
  if ($('#updDot')) $('#updDot').hidden = !hasUpd;
  if ($('#btnUpdBadge')) $('#btnUpdBadge').hidden = !hasUpd;
}
function loadCachedManifest() {
  const raw = updStorageGet(UpdateCore.STORAGE.cache);
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw);
    const manifest = UpdateCore.normalizeManifest(obj && obj.manifest);
    if (!manifest) return null;
    return {
      manifest,
      etag: typeof obj.etag === 'string' ? obj.etag : '',
      storedAt: Number(obj.storedAt) || 0,
    };
  } catch { return null; }
}
function saveCachedManifest(manifest, etag) {
  updStorageSet(UpdateCore.STORAGE.cache, JSON.stringify({
    manifest,
    etag: etag || '',
    storedAt: Date.now(),
  }));
}
function loadStoredResult() {
  return UpdateCore.parseStoredResult(updStorageGet(UpdateCore.STORAGE.result));
}
function persistUpdateResult(result) {
  updStorageSet(UpdateCore.STORAGE.result, JSON.stringify(result));
  try { window.VarakNative?.saveUpdateResult?.(JSON.stringify(result)); } catch {}
}
function clearInstalledUpdateNotification() {
  try { window.VarakNative?.clearInstalledUpdateNotification?.(); } catch {}
}
function applyLoadedUpdateResult(result) {
  const parsed = UpdateCore.parseStoredResult(result);
  if (!parsed) return;
  updateResult = parsed;
  if (parsed.outcome === 'update' || (parsed.outcome === 'error' && parsed.staleOutcome === 'update')) {
    const m = UpdateCore.manifestFromResult(parsed);
    latestUpdate = m && UpdateCore.compareManifest(m, installedUpdateInfo()).hasUpdate ? m : null;
  } else {
    latestUpdate = null;
  }
}
function hydrateUpdateState() {
  let stored = loadStoredResult();
  try {
    const raw = window.VarakNative?.getUpdateResult?.();
    const nativeResult = UpdateCore.parseStoredResult(raw);
    if (nativeResult && (!stored || (nativeResult.attemptedAt || 0) > (stored.attemptedAt || 0))) stored = nativeResult;
  } catch {}
  if (stored) applyLoadedUpdateResult(stored);
  renderUpdateUi();
}
window.varakUpdateProgress = (pct, state, msg) => {
  const prog = $('#updProg'), fill = $('#updFill'), txt = $('#updMsg'), pctEl = $('#updPct'), btn = $('#updGo');
  if (!prog) return;
  const p = Math.max(0, Math.min(100, Math.round(pct || 0)));
  if (state === 'downloading' || state === 'installing') {
    updDownloading = true;
    prog.hidden = false;
    if (fill) Mo.bar(fill, p);
    if (pctEl) pctEl.textContent = '%' + p;
    if (txt) txt.textContent = msg || (state === 'installing' ? 'Kurulum ekranı açılıyor…' : 'APK indiriliyor…');
    if (btn) { btn.disabled = true; btn.textContent = state === 'installing' ? 'Açılıyor…' : `İndiriliyor %${p}`; }
  } else if (state === 'done') {
    updDownloading = false;
    prog.hidden = true;
    if (btn) { btn.disabled = false; btn.textContent = 'Şimdi Güncelle'; }
  } else if (state === 'perm') {
    updDownloading = false;
    prog.hidden = false;
    if (fill) Mo.bar(fill, 100);
    if (pctEl) pctEl.textContent = '%100';
    if (txt) txt.textContent = msg || 'Kurulum iznini açtıktan sonra tekrar Şimdi Güncelle’ye dokun';
    if (btn) { btn.disabled = false; btn.textContent = 'Şimdi Güncelle'; }
  } else if (state === 'error') {
    updDownloading = false;
    prog.hidden = true;
    if (btn) { btn.disabled = false; btn.textContent = 'Şimdi Güncelle'; }
    toast(msg || 'Güncelleme indirilemedi', 3500);
  }
};
function openUpdateSheet() {
  const bn = $('#updBanner'); if (!bn) return;
  if (!Mo.isOpen(bn)) {
    const active = document.activeElement;
    if (active && active !== document.body && typeof active.focus === 'function') updLastFocus = active;
    Mo.show(bn);
    focusDialog(bn);
  }
  renderUpdateUi();
}
function showUpdateBanner(info) {
  const m = UpdateCore.normalizeManifest(info);
  if (m && UpdateCore.compareManifest(m, installedUpdateInfo()).hasUpdate) {
    latestUpdate = m;
    if (!updateResult || updateResult.outcome !== 'error') {
      if (!updateResult || updateResult.outcome !== 'update' || updateResult.remoteVersionCode !== m.versionCode) {
        updateResult = UpdateCore.buildSuccessResult({
          manifest: m,
          installed: installedUpdateInfo(),
          now: Date.now(),
          source: 'app',
        });
      }
    }
  }
  openUpdateSheet();
}
function startUpdateDownload(info) {
  const m = UpdateCore.normalizeManifest(info);
  if (!m) { toast('Güncelleme adresi geçersiz', 3500); return; }
  if (window.VarakNative && window.VarakNative.downloadAndInstallApk) {
    window.VarakNative.downloadAndInstallApk(m.apkUrl);
  } else if (window.VarakNative && window.VarakNative.openUrl) {
    window.VarakNative.openUrl(m.apkUrl);
  } else if (typeof window.open === 'function') {
    window.open(m.apkUrl, '_blank', 'noopener');
  }
}
function updateOrbitMeta() {
  const meta = $('#orbUpdMeta');
  if (!meta) return;
  const view = UpdateCore.buildUpdateView({ phase: updatePhase, result: updateResult, installed: installedUpdateInfo() });
  const base = `Mevcut sürüm: v${INSTALLED_VERSION}`;
  if (view.state === 'checking') meta.textContent = `${base} · Denetleniyor…`;
  else if (view.state === 'update') meta.textContent = `${base} · v${view.remoteVersionName} hazır`;
  else if (view.state === 'error') meta.textContent = `${base} · ${view.title}`;
  else if (view.state === 'current') meta.textContent = `${base} · Güncel`;
  else meta.textContent = base;
}
function renderUpdateSheet(view) {
  const bn = $('#updBanner');
  if (!bn || !Mo.isOpen(bn)) return;
  if ($('#updTitle')) $('#updTitle').textContent = view.state === 'update' ? 'Varak Güncellemesi' : 'Güncelleme Denetimi';
  if ($('#updCurVer')) $('#updCurVer').textContent = 'v' + INSTALLED_VERSION;
  const target = view.state === 'update'
    ? view.remoteVersionName
    : (view.state === 'error' && view.stale && view.stale.outcome === 'update' ? view.stale.versionName : '');
  const showTarget = !!target && target !== INSTALLED_VERSION;
  if ($('#updArrow')) $('#updArrow').hidden = !showTarget;
  if ($('#updVer')) {
    $('#updVer').hidden = !showTarget;
    $('#updVer').textContent = showTarget ? 'v' + target : '';
  }
  const badge = $('#updBadge');
  if (badge) {
    badge.hidden = !view.badge;
    badge.textContent = view.badge || '';
    badge.dataset.state = view.state;
  }
  if ($('#updState')) $('#updState').dataset.state = view.state;
  if ($('#updStateIc')) $('#updStateIc').innerHTML = view.state === 'checking' ? '<span class="spin sm" aria-hidden="true"></span>' : ic(view.icon || 'info');
  if ($('#updStateTitle')) $('#updStateTitle').textContent = view.title || '';
  const detail = $('#updStateDetail');
  if (detail) {
    detail.textContent = view.detail || '';
    detail.hidden = !view.detail;
  }
  const ul = $('#updNotes');
  if (ul) {
    ul.innerHTML = '';
    const notes = view.state === 'update' ? (latestUpdate?.notes || updateResult?.notes || []) : [];
    const list = notes.length ? notes : (view.state === 'update' ? ['Yeni sürüm indirilebilir durumda.'] : []);
    ul.hidden = !list.length;
    for (const n of list.slice(0, 6)) {
      const li = document.createElement('li');
      li.textContent = n;
      ul.append(li);
    }
  }
  if (!updDownloading) {
    if ($('#updProg')) $('#updProg').hidden = true;
    if ($('#updPct')) $('#updPct').textContent = '%0';
    if ($('#updFill')) Mo.bar($('#updFill'), 0);
  }
  const close = $('#updClose'), go = $('#updGo');
  if (close) close.textContent = view.state === 'update' ? 'Sonra' : 'Kapat';
  if (go) {
    if (view.state === 'checking') {
      go.hidden = true;
    } else if (view.state === 'update') {
      go.hidden = false;
      if (!updDownloading) { go.disabled = false; go.textContent = 'Şimdi Güncelle'; }
    } else if (view.state === 'current') {
      go.hidden = false;
      if (!updDownloading) { go.disabled = false; go.textContent = 'Yeniden denetle'; }
    } else if (view.state === 'error') {
      go.hidden = false;
      if (!updDownloading) { go.disabled = false; go.textContent = 'Tekrar dene'; }
    } else {
      go.hidden = true;
    }
    go.onclick = () => {
      if (updDownloading) return;
      if (view.state === 'update') startUpdateDownload(latestUpdate);
      else if (view.state === 'current' || view.state === 'error') checkAppUpdate(true);
    };
  }
}
function renderUpdateUi() {
  const view = UpdateCore.buildUpdateView({ phase: updatePhase, result: updateResult, installed: installedUpdateInfo() });
  updateViewState = view.state;
  const band = $('#updBand');
  if (band) {
    if (view.state === 'idle') {
      band.hidden = true;
      band.dataset.state = '';
    } else {
      band.hidden = false;
      band.dataset.state = view.state;
      if ($('#updBandIc')) $('#updBandIc').innerHTML = view.state === 'checking' ? '<span class="spin sm" aria-hidden="true"></span>' : ic(view.icon || 'info');
      if ($('#updBandTitle')) $('#updBandTitle').textContent = view.title || '';
      const detail = $('#updBandDetail');
      if (detail) {
        detail.textContent = view.detail || '';
        detail.hidden = !view.detail;
      }
      const act = $('#updBandAct');
      if (act) {
        if (view.action) {
          act.hidden = false;
          act.textContent = view.action.label;
          act.onclick = () => onUpdateBandAction(view.state);
        } else {
          act.hidden = true;
          act.onclick = null;
        }
      }
    }
  }
  const hasUpd = view.state === 'update' && !!(latestUpdate && UpdateCore.compareManifest(latestUpdate, installedUpdateInfo()).hasUpdate);
  setUpdateIndicators(hasUpd);
  renderUpdateSheet(view);
  updateOrbitMeta();
}
function onUpdateBandAction(state) {
  if (state === 'update') openUpdateSheet();
  else if (state === 'current' || state === 'error') checkAppUpdate(true);
}
function dismissUpdateSheet() {
  if (updDownloading) return;
  const prev = updLastFocus;
  updLastFocus = null;
  Mo.hide($('#updBanner'));
  restoreDialogFocus(prev);
  if (updateResult?.outcome === 'update' && latestUpdate) {
    updStorageSet(UpdateCore.STORAGE.dismissCode, latestUpdate.versionCode);
    updStorageSet(UpdateCore.STORAGE.dismissVer, latestUpdate.versionName);
    updStorageSet(UpdateCore.STORAGE.dismissAt, Date.now());
    setUpdateIndicators(true);
  }
}
async function requestManifest() {
  const cached = loadCachedManifest();
  let r;
  try {
    // cache: 'no-cache' tarayıcı/WebView HTTP önbelleğini ETag ile koşullu ağ doğrulamasına zorlar.
    r = await fetch(UPD_URL, { cache: 'no-cache' });
  } catch {
    const err = new Error('network'); err.kind = 'offline'; throw err;
  }
  if (r.status === 304) {
    if (!cached || !cached.manifest) {
      const err = new Error('304 without cache'); err.kind = 'http'; throw err;
    }
    const headerEtag = r.headers && typeof r.headers.get === 'function' ? r.headers.get('etag') : '';
    return { manifest: cached.manifest, etag: headerEtag || cached.etag || '' };
  }
  if (!r.ok) {
    const err = new Error('HTTP ' + (r.status || '')); err.kind = 'http'; throw err;
  }
  let data;
  try { data = await r.json(); } catch { const err = new Error('invalid json'); err.kind = 'invalid'; throw err; }
  const manifest = UpdateCore.parseManifest(data);
  if (!manifest) { const err = new Error('invalid manifest'); err.kind = 'invalid'; throw err; }
  const headerEtag = r.headers && typeof r.headers.get === 'function' ? r.headers.get('etag') : '';
  return { manifest, etag: headerEtag || '' };
}
async function runUpdateCheck(manual, seq) {
  try {
    const { manifest, etag } = await requestManifest();
    if (seq !== updateCheckSeq) return;
    const now = Date.now();
    saveCachedManifest(manifest, etag);
    const result = UpdateCore.buildSuccessResult({ manifest, installed: installedUpdateInfo(), now, source: 'app' });
    updateResult = result;
    persistUpdateResult(result);
    updatePhase = 'idle';
    if (result.outcome === 'update') {
      latestUpdate = manifest;
      const disCode = UpdateCore.parseVersionCode(updStorageGet(UpdateCore.STORAGE.dismissCode));
      const disVer = updStorageGet(UpdateCore.STORAGE.dismissVer) || '';
      const disAt = parseInt(updStorageGet(UpdateCore.STORAGE.dismissAt) || '0', 10) || 0;
      const newerDrop = disCode > 0
        ? manifest.versionCode > disCode
        : (!disVer || UpdateCore.cmpVersionNames(manifest.versionName, disVer) > 0);
      const snoozeOver = !disAt || (now - disAt >= UPD_SNOOZE_MS);
      renderUpdateUi();
      if (!manual && (newerDrop || snoozeOver)) showUpdateBanner(manifest);
    } else {
      latestUpdate = null;
      clearInstalledUpdateNotification();
      renderUpdateUi();
    }
  } catch (e) {
    if (seq !== updateCheckSeq) return;
    const kind = e && e.kind ? e.kind : 'offline';
    const result = UpdateCore.buildErrorResult({
      error: kind,
      installed: installedUpdateInfo(),
      previous: updateResult,
      now: Date.now(),
      source: 'app',
    });
    updateResult = result;
    persistUpdateResult(result);
    updatePhase = 'idle';
    renderUpdateUi();
  }
}
function startUpdateCheck(manual) {
  const seq = ++updateCheckSeq;
  lastUpdCheckAt = Date.now();
  updatePhase = 'checking';
  renderUpdateUi();
  const p = runUpdateCheck(manual, seq).finally(() => {
    if (seq === updateCheckSeq) {
      updateCheckInFlight = null;
      updateCheckInFlightManual = false;
      if (updatePhase !== 'idle') { updatePhase = 'idle'; renderUpdateUi(); }
    }
  });
  updateCheckInFlight = p;
  updateCheckInFlightManual = !!manual;
  return p;
}
function checkAppUpdate(manual = false) {
  if (manual) {
    if (updateCheckInFlight && updateCheckInFlightManual) return updateCheckInFlight;
    return startUpdateCheck(true);
  }
  if (updateCheckInFlight) return updateCheckInFlight;
  return startUpdateCheck(false);
}
hydrateUpdateState();
if ($('#updClose')) $('#updClose').onclick = dismissUpdateSheet;
if ($('#updBanner')) $('#updBanner').addEventListener('click', e => { if (e.target === $('#updBanner')) dismissUpdateSheet(); });
if ($('#btnUpdBadge')) $('#btnUpdBadge').onclick = () => {
  if (latestUpdate) showUpdateBanner(latestUpdate);
  else { openUpdateSheet(); checkAppUpdate(true); }
};
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - lastUpdCheckAt >= 60 * 60 * 1000) checkAppUpdate(false);
});

window.varakCheckAction = async () => {
  if (!window.VarakNative || !window.VarakNative.pollPendingAction) return;
  const act = window.VarakNative.pollPendingAction();
  if (act.startsWith('ask:') && window.varakAskLink) return window.varakAskLink(act.slice(4));
  if (act === 'open_update') {
    openUpdateSheet();
    if (!latestUpdate) await checkAppUpdate(true);
  }
};

window.varakCheckIncoming = async () => {
  if (!window.VarakNative || !window.VarakNative.pollPendingFile) return;
  let raw;
  while ((raw = window.VarakNative.pollPendingFile())) {
    try {
      const info = JSON.parse(raw);
      if (!info || typeof info.url !== 'string' || !info.url.startsWith('/_capacitor_file_')) continue;
      const r = await fetch(info.url);
      if (!r.ok) continue;
      const blob = await r.blob();
      const name = info.name || 'kitap.epub';
      const isPdf = /\.pdf$/i.test(name) || /pdf/i.test(info.mime || '');
      const file = new File([blob], name, { type: isPdf ? 'application/pdf' : 'application/epub+zip' });
      if (isPdf) { openModal('#mPdf'); await convertPdf(file); }
      else await importFiles([file]);
    } catch { toast('Dosya açılamadı'); }
  }
};

/* ---------- Kitaba sor köprüsü ---------- */
window.VarakAskHost = {
  getCur: () => cur,
  getFv: () => fv,
  getView: () => view,
  getToc: () => tocFlat,
  getLocation: () => {
    const loc = fv && fv.currentLocation && fv.currentLocation();
    return {
      cfi: (view && view.cfi) || (loc && loc.start && loc.start.cfi) || (cur && cur.cfi) || '',
      pct: viewPct(),
      spine: loc && loc.start && typeof loc.start.index === 'number' ? loc.start.index : 0,
    };
  },
  loadAskThreads: async bookId => {
    try { return await DB.byIndex('askThreads', 'bookId', bookId); } catch { return []; }
  },
  saveAskThread: async rec => {
    try { await DB.put('askThreads', rec); return true; } catch { return false; }
  },
  deleteAskThread: async id => {
    try { await DB.del('askThreads', id); return true; } catch { return false; }
  },
  clearAskThreads: async () => {
    try { await DB.clear('askThreads'); return true; } catch { return false; }
  },
  loadCatalog: id => DB.get('askCatalog', id),
  saveCatalog: rec => DB.put('askCatalog', rec),
  clearCatalogs: () => DB.clear('askCatalog'),
  saveAskNote: async item => {
    const rec = { ...item, id: (item && item.id) || uid() };
    await DB.put('saved', rec);
    if (!$('#tabSaved').hidden) renderSaved();
    if (savedViewOpen()) renderSavedView();
    return rec;
  },
  noteSection: () => (jump ? noteSec : -1), // yalnız atlama beklerken (dipnota bakılıyor)
  cfg: () => {
    const show = !conn.askOff, warn = !conn.askNoWarn, showUsage = !!conn.askShowUsage;
    const provider = conn.askProvider === 'deepseek' ? 'deepseek' : 'gemini';
    if (conn.askUrl && conn.askCode) return { provider, key: conn.askCode, base: conn.askUrl, model: '', think: conn.askThink || '', show, warn, showUsage };
    if (provider === 'deepseek') return { provider, key: conn.deepseekKey || '', base: '', model: conn.deepseekModel || '', think: conn.askThink || '', show, warn, showUsage };
    return { provider: 'gemini', key: conn.geminiKey || '', base: '', model: conn.askModel || '', think: conn.askThink || '', show, warn, showUsage };
  },
  onBackendInfo: () => renderAskBackendUI(),
  setProxy: (url, code) => {
    const prevUrl = conn.askUrl || '';
    askUnlinkPending = false;
    conn.askUrl = url;
    conn.askCode = code;
    const AC = window.VarakAskCore;
    if (!AC || AC.normalizeBaseUrl(prevUrl) !== AC.normalizeBaseUrl(url)) clearAskBackendInfo();
    saveConn();
    closeModals();
    refreshAskBackendInfo();
  },
  takeSelection: () => {
    const sel = pendingSel;
    if (!sel) return '';
    try { if (sel.win) sel.win.getSelection().removeAllRanges(); } catch {}
    pendingSel = null; $('#selBar').hidden = true;
    return sel.text || '';
  },
  openSettings: () => {
    closeModals(); openAskSettings(); askSetReturn = true; $('#mAskSet').classList.add('fromAsk');
  },
  openModal,
  closeAsk: () => hideModal($('#mAsk')),
  reshot: () => jcReshot(), // şerit değişti: 3D çevirme görüntüsü tazelensin
  toast,
};

/* ---------- Varak Dinle (listen.js) için host köprüsü ---------- */
window.VarakListenHost = {
  getCur: () => cur,
  getFv: () => fv,
  getView: () => view,
  getToc: () => tocFlat,
  getLocation: window.VarakAskHost.getLocation,
  cfg: window.VarakAskHost.cfg,
  openModal,
  hideModal: m => hideModal(typeof m === 'string' ? $(m) : m || $('#mListen')),
  toast,
  openSettings: section => {
    closeModals();
    if (section === 'tts') openTtsSettings();
    else openAskSettings();
  },
  // Dinle tercihleri kitaba özel değildir; her zaman genel ayarlarda durur.
  getPrefs: () => ({
    listenSpeed: gp.listenSpeed,
    listenVoice: gp.listenVoice,
    listenMode: gp.listenMode,
    listenSttMode: gp.listenSttMode,
    listenHaptic: gp.listenHaptic,
    listenAutoListen: gp.listenAutoListen,
    ttsAutoFallback: gp.ttsAutoFallback,
  }),
  setPrefs: patch => {
    const clean = window.VarakSettings.sanitizePrefs({ ...gp, ...patch }, !!window.VarakNative);
    gp.listenSpeed = clean.listenSpeed;
    gp.listenVoice = clean.listenVoice;
    gp.listenMode = clean.listenMode;
    gp.listenSttMode = clean.listenSttMode;
    gp.listenHaptic = clean.listenHaptic;
    gp.listenAutoListen = clean.listenAutoListen;
    localStorage.setItem('varak.prefs', JSON.stringify(gp));
  },
  listThreads: async bookId => {
    try { return await DB.byIndex('listenThreads', 'bookId', bookId); } catch { return []; }
  },
  getThread: async id => {
    try { return await DB.get('listenThreads', id) || null; } catch { return null; }
  },
  saveThread: async rec => {
    try { await DB.put('listenThreads', rec); return true; } catch { return false; }
  },
  deleteThread: async id => {
    try { await DB.del('listenThreads', id); return true; } catch { return false; }
  },
  clearBookThreads: async bookId => {
    try {
      for (const t of await DB.byIndex('listenThreads', 'bookId', bookId)) await DB.del('listenThreads', t.id);
      return true;
    } catch { return false; }
  },
};

/* ---------- Sesli okuma (tts.js modülü) için host köprüsü ---------- */
window.VarakTtsHost = { updateOrbitStatus: () => updateTtsStatusPill() };

/* ---------- Başlangıç ---------- */
window.addEventListener('error', e => {
  if (window.VarakSwGuard && window.VarakSwGuard.isHarmlessFoliateRace(e)) {
    if (typeof e.preventDefault === 'function') e.preventDefault();
    return;
  }
});
window.addEventListener('unhandledrejection', e => {
  if (window.VarakSwGuard && window.VarakSwGuard.isHarmlessFoliateRace(e)) {
    if (typeof e.preventDefault === 'function') e.preventDefault();
    return;
  }
  try { toast('Beklenmeyen bir hata oluştu'); } catch (_) {}
});
if ($('#readerErrRetry')) $('#readerErrRetry').onclick = () => { const id = lastReaderFailId; hideReaderError(); if (id) openBook(id); };
if ($('#readerErrClose')) $('#readerErrClose').onclick = () => { hideReaderError(); if (!cur) renderHome(); };
if ($('#homeErrRetry')) $('#homeErrRetry').onclick = () => { renderHome(); };
if ($('#libErrRetry')) $('#libErrRetry').onclick = () => { if ($('#drawer') && $('#drawer').classList.contains('on')) renderBooks(); renderHome(); };
applyLayout();
if (window.VarakNative) {
  (async () => {
    try {
      const registrations = await navigator.serviceWorker?.getRegistrations();
      await Promise.allSettled((registrations || []).map(registration => registration.unregister()));
    } catch {}
    try {
      const keys = await window.caches?.keys();
      await Promise.allSettled((keys || []).filter(key => key.startsWith('varak-v')).map(key => caches.delete(key)));
    } catch {}
  })();
} else if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
}
(async () => {
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  await Promise.all([loadCatalogFonts(), loadCustomFonts(), _secretsReady]).catch(() => {});
  renderHome();
  flushQueue();
  if (window.varakCheckIncoming) await window.varakCheckIncoming();
  const lastId = !cur && gp.autoResume ? localStorage.getItem('varak.last') : null;
  if (lastId) openBook(lastId).catch(() => {});
  const savedJob = loadJ('varak.pdfJob', null);
  if (savedJob && savedJob.jid) pollPdfJob(savedJob);
  if (window.varakCheckAction) await window.varakCheckAction();
  setTimeout(() => { if (!lastUpdCheckAt) checkAppUpdate(false); }, 1800);
})();
