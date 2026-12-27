import { makeBook } from './lib/foliate/view.js';
import { Overlayer } from './lib/foliate/overlayer.js';
import * as CFI from './lib/foliate/epubcfi.js';

function searchDocTr(doc, qNorm, makeCfi) {
  const hits = [];
  if (!doc || !doc.body || !qNorm) return hits;
  const tw = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = tw.nextNode())) {
    const raw = node.nodeValue;
    if (!raw || raw.length < qNorm.length) continue;
    const map = [];
    let clean = '';
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === '\u00AD') continue;
      const lo = ch.toLocaleLowerCase('tr');
      for (let k = 0; k < lo.length; k++) map.push(i);
      clean += lo;
    }
    let pos = 0;
    while ((pos = clean.indexOf(qNorm, pos)) !== -1) {
      const startOff = map[pos];
      const endOff = (map[pos + qNorm.length - 1] ?? startOff) + 1;
      try {
        const range = doc.createRange();
        range.setStart(node, startOff);
        range.setEnd(node, Math.min(raw.length, endOff));
        const cfi = makeCfi(range);
        if (cfi) {
          const exStart = Math.max(0, startOff - 36);
          const exEnd = Math.min(raw.length, endOff + 48);
          const excerpt = (exStart > 0 ? '…' : '')
            + raw.slice(exStart, exEnd).replace(/\u00AD/g, '').trim()
            + (exEnd < raw.length ? '…' : '');
          hits.push({ cfi, excerpt });
        }
      } catch {}
      pos += qNorm.length;
      if (hits.length >= 25) return hits;
    }
  }
  return hits;
}

const PACE_SKIP = new Set(['img', 'svg', 'video', 'audio', 'canvas', 'table', 'object', 'picture', 'iframe']);
const PACE_BLOCK = 'p,div,li,h1,h2,h3,h4,h5,h6,blockquote,td,th,tr,section,article,pre,dd,dt,figcaption';
const ttsAnnotationKey = (cfi, type) =>
  ['tts-para', 'tts-sent', 'tts-word'].includes(type) ? 'varak:' + type + ':' + cfi : cfi;

function drawTtsBox(rects, { doc, renderer, color, type }) {
  const svg = tag => document.createElementNS('http://www.w3.org/2000/svg', tag);
  const group = svg('g');
  const word = type === 'tts-word';
  group.classList.add('ttsBox', word ? 'ttsBoxWord' : type === 'tts-para' ? 'ttsBoxPara' : 'ttsBoxSent');
  group.dataset.ttsHighlight = Object.hasOwn(window.VarakSettings.TTS_HIGHLIGHT_COLORS, color)
    ? color : window.VarakSettings.DEFAULT_TTS_HIGHLIGHT_COLOR;
  const tone = `var(--tts-color-${group.dataset.ttsHighlight})`;
  group.style.fill = tone;
  group.style.fillOpacity = word ? 'var(--tts-word-alpha)' : type === 'tts-para' ? 'var(--tts-para-alpha)' : 'var(--tts-sent-alpha)';
  group.style.stroke = tone;
  group.style.strokeOpacity = word ? 'var(--tts-word-border-alpha)' : 'var(--tts-border-alpha)';
  if (word) {
    for (const { left, top, width, height } of rects) {
      if (width <= 0 || height <= 0) continue;
      const rect = svg('rect');
      rect.setAttribute('x', left - 2);
      rect.setAttribute('y', top);
      rect.setAttribute('width', width + 4);
      rect.setAttribute('height', height);
      rect.setAttribute('rx', height / 2);
      group.append(rect);
    }
    return group;
  }
  if (!doc?.defaultView) return group;

  const root = doc.documentElement;
  const style = doc.defaultView.getComputedStyle(root);
  const vertical = style.writingMode.startsWith('vertical');
  const width = root.clientWidth;
  const height = root.clientHeight;
  const gap = parseFloat(style.columnGap) || 0;
  const columnWidth = parseFloat(style.columnWidth);
  const columns = Math.max(1, Math.round(renderer.size / (columnWidth + gap)));
  const pitch = renderer.size / columns;
  const paged = renderer.getAttribute('flow') !== 'scrolled' && pitch > 0;
  const rtl = !vertical && style.direction === 'rtl';
  const bounds = new Map();

  for (const { left, right, top, bottom } of rects) {
    if (left >= right || top >= bottom) continue;
    const inline = vertical ? (top + bottom) / 2 : (left + right) / 2;
    const column = paged ? Math.floor((rtl ? width - inline : inline) / pitch) : 0;
    const box = bounds.get(column);
    bounds.set(column, box ? {
      left: Math.min(left, box.left), top: Math.min(top, box.top),
      right: Math.max(right, box.right), bottom: Math.max(bottom, box.bottom),
    } : { left, top, right, bottom });
  }

  // A paragraph crossing a page or spread gets a box within each occupied column.
  for (const [column, box] of bounds) {
    const start = paged ? column * pitch : 0;
    const end = paged ? start + pitch : vertical ? height : width;
    const left = Math.max(0, box.left - 5, vertical ? 0 : rtl ? width - end : start);
    const right = Math.min(width, box.right + 5, vertical ? width : rtl ? width - start : end);
    const top = Math.max(0, box.top - 4, vertical ? start : 0);
    const bottom = Math.min(height, box.bottom + 4, vertical ? end : height);
    if (left >= right || top >= bottom) continue;
    const rect = svg('rect');
    rect.setAttribute('x', left);
    rect.setAttribute('y', top);
    rect.setAttribute('width', right - left);
    rect.setAttribute('height', bottom - top);
    rect.setAttribute('rx', 9);
    group.append(rect);
  }
  return group;
}

// Okuma hızı için bölüm düz metni: boşluklar tek boşluğa iner, blok sınırlarına '\n' konur, yumuşak tire atılır;
// görsel/tablo/svg içeriği ve script/style sayılmaz. entries: metin düğümü + metindeki başlangıç sırası
// (karakter başına harita tutulmaz: tek dosyalık büyük kitaplarda bellek/süre yememesi için).
const paceNorm = s => s.replace(/­/g, '').replace(/\s+/g, ' ');
// full: "Varak'a sor" için — etiketler arası boşluk korunur, tablo içindeki yazı da alınır.
function buildPaceText(doc, full) {
  const entries = [];
  const parts = [];
  let len = 0;
  let prevBlock = null;
  if (!doc || !doc.body) return { text: '', entries };
  const tw = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let node, sawBr = false, skipEl = null;
  while ((node = tw.nextNode())) {
    if (skipEl && skipEl.contains(node)) continue;
    if (node.nodeType === 1) {
      if (node.localName === 'br') sawBr = true;
      else if (PACE_SKIP.has(node.localName) && !(full && node.localName === 'table')) skipEl = node;
      continue;
    }
    const par = node.parentElement;
    if (par && par.closest('script,style,noscript')) continue;
    const norm = paceNorm(node.nodeValue || '');
    if (!/\S/.test(norm)) {
      if (full && norm && len && !/\s$/.test(parts[parts.length - 1])) { parts.push(' '); len += 1; }
      continue;
    }
    const block = par && par.closest(PACE_BLOCK);
    if (len && (block !== prevBlock || sawBr)) { parts.push('\n'); len += 1; }
    sawBr = false;
    prevBlock = block;
    entries.push({ node, textStart: len });
    parts.push(norm);
    len += norm.length;
  }
  return { text: parts.join(''), entries };
}

async function createView(container, file, callbacks = {}, signal) {
  signal?.throwIfAborted();
  const listeners = new AbortController();
  const listen = (type, fn) => view.addEventListener(type, fn, { signal: listeners.signal });
  const view = document.createElement('foliate-view');
  view.style.cssText = 'display:block;width:100%;height:100%;overflow:hidden';
  container.innerHTML = '';
  container.append(view);

  const annotations = new Map();
  let lastDetail = null;
  let lastLoc = null;
  const loadedDocs = new Map();
  const previewCache = (window.VarakScrub && window.VarakScrub.createLRU)
    ? window.VarakScrub.createLRU(6)
    : (() => {
        const m = new Map();
        return {
          get(k) { if (!m.has(k)) return undefined; const v = m.get(k); m.delete(k); m.set(k, v); return v; },
          has(k) { return m.has(k); },
          set(k, v) { if (m.has(k)) m.delete(k); else if (m.size >= 6) m.delete(m.keys().next().value); m.set(k, v); },
          clear() { m.clear(); },
        };
      })();

  listen('load', e => {
    const { doc, index } = e.detail || {};
    if (doc) {
      if (loadedDocs.has(index)) loadedDocs.delete(index);
      else if (loadedDocs.size >= 8) loadedDocs.delete(loadedDocs.keys().next().value);
      loadedDocs.set(index, doc);
    }
    if (callbacks.onLoad) callbacks.onLoad(doc, index);
  });

  listen('relocate', e => {
    const d = e.detail || {};
    lastDetail = d;
    const sec = view.book && view.book.sections && view.book.sections[d.index];
    const loc = {
      start: {
        cfi: d.cfi || '',
        index: typeof d.index === 'number' ? d.index : 0,
        href: (d.tocItem && d.tocItem.href) || (sec && sec.id) || '',
        displayed: d.location
          ? { page: (d.location.current || 0) + 1, total: Math.max(1, d.location.total || 1) }
          : null,
      },
      end: { cfi: d.cfi || '' },
      fraction: typeof d.fraction === 'number' ? d.fraction : 0,
      location: d.location || null,
      tocItem: d.tocItem || null,
      pageItem: d.pageItem || null,
      range: d.range || null,
      reason: d.reason || '',
    };
    lastLoc = loc;
    if (callbacks.onRelocate) callbacks.onRelocate(loc);
  });

  // İptal edilmezse foliate bağlantıyı kendisi de açar (dipnot penceresinin arkasında sayfa kayar): gezinme uygulamada.
  listen('link', e => {
    e.preventDefault();
    const { a, href } = e.detail || {};
    if (a && href && callbacks.onLink) callbacks.onLink(a, href);
  });

  listen('create-overlay', () => {
    for (const ann of annotations.values()) {
      try {
        const pending = view.addAnnotation(ann);
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } catch {}
    }
  });

  listen('draw-annotation', e => {
    const { draw, annotation, doc } = e.detail || {};
    if (draw && annotation) {
      if (annotation.transient && annotations.get(annotation.value) !== annotation) return;
      if (annotation.transient) {
        draw(drawTtsBox, { doc, renderer: view.renderer, color: annotation.color, type: annotation.item.type, interactive: false });
      } else {
        draw(Overlayer.highlight, { color: annotation.color || '#e0b84a', interactive: true });
      }
    }
  });

  listen('show-annotation', e => {
    const val = e.detail && e.detail.value;
    const ann = val ? annotations.get(val) : null;
    if (ann && callbacks.onShowAnnotation) callbacks.onShowAnnotation(ann.item, ann);
  });

  function destroy() {
    if (listeners.signal.aborted) return;
    signal?.removeEventListener('abort', destroy);
    listeners.abort();
    try { view.close(); } catch {}
    try { view.remove(); } catch {}
    try { Promise.resolve(view.book?.destroy?.()).catch(() => {}); } catch {}
    annotations.clear();
    loadedDocs.clear();
    previewCache.clear();
    lastDetail = null;
    lastLoc = null;
  }
  signal?.addEventListener('abort', destroy, { once: true });
  try {
    await view.open(file, signal);
    signal?.throwIfAborted();
  } catch (error) {
    destroy();
    throw error;
  }


  const adapter = {
    view,
    book: view.book,
    get sections() { return (view.book && view.book.sections) || []; },
    get toc() { return (view.book && view.book.toc) || []; },
    applyPrefs(p, cssText) {
      const r = view.renderer;
      if (!r) return;
      const scroll = p.view === 'scroll';
      r.setAttribute('flow', scroll ? 'scrolled' : 'paginated');
      r.setAttribute('max-column-count', p.view === 'spread' ? '2' : '1');
      r.setAttribute('max-column-count-portrait', p.view === 'spread' ? '2' : '1');
      r.setAttribute('min-column-count', p.view === 'spread' && !scroll ? '2' : '1');
      r.setAttribute('max-inline-size', (p.view === 'spread' ? Math.max(p.maxw || 690, 1080) : (p.maxw || 690)) + 'px');
      r.setAttribute('gap', p.view === 'spread' ? '6%' : '0%');
      r.setAttribute('margin', Math.max(0, p.marginV || 0) + 'px');
      if (p.fx === 'slide' && !scroll) r.setAttribute('animated', '');
      else r.removeAttribute('animated');
      if (cssText && r.setStyles) r.setStyles(cssText);
    },
    setStyles(cssText) {
      if (view.renderer && view.renderer.setStyles) view.renderer.setStyles(cssText);
    },
    async init(lastLocation) {
      try {
        await view.init({ lastLocation: lastLocation || undefined, showTextStart: !lastLocation });
      } catch (e) {
        if (signal?.aborted) return;
        if (lastLocation) await view.init({ showTextStart: true });
        else throw e;
      }
    },
    async goTo(target, strict = false) {
      if (target == null) return;
      await view.goTo(target, strict);
    },
    async goToFraction(frac) {
      await view.goToFraction(Math.max(0, Math.min(1, frac)));
    },
    async next() {
      await view.next();
    },
    async prev() {
      await view.prev();
    },
    currentLocation() {
      return lastLoc;
    },
    getCFI(index, range) {
      try { return view.getCFI(index, range); } catch { return ''; }
    },
    getExcerpt() {
      try {
        if (lastDetail && lastDetail.range) {
          const t = String(lastDetail.range.toString() || '').trim().replace(/\s+/g, ' ');
          if (t) return t.slice(0, 120);
        }
        const doc = lastDetail ? loadedDocs.get(lastDetail.index) : null;
        if (doc && doc.body) return (doc.body.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 120);
      } catch {}
      return '';
    },
    getLoadedDocs() {
      return [...loadedDocs.values()];
    },
    addAnnotation(cfi, color, item) {
      if (!cfi) return;
      const value = ttsAnnotationKey(cfi, item?.type);
      const ann = { value, cfi, transient: value !== cfi, color: color || '#e0b84a', item };
      annotations.set(value, ann);
      try {
        const pending = view.addAnnotation(ann);
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } catch {}
    },
    removeAnnotation(cfi, type) {
      if (!cfi) return;
      const value = ttsAnnotationKey(cfi, type);
      const ann = annotations.get(value) || { value, cfi };
      annotations.delete(value);
      try {
        const pending = view.deleteAnnotation(ann);
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } catch {}
    },
    clearAnnotations() {
      for (const ann of annotations.values()) {
        if (ann.transient) continue;
        annotations.delete(ann.value);
        try {
          const pending = view.deleteAnnotation(ann);
          if (pending && typeof pending.catch === 'function') pending.catch(() => {});
        } catch {}
      }
    },
    sectionCount() {
      return (view.book && view.book.sections && view.book.sections.length) || 0;
    },
    sectionLinear(index) {
      const sec = view.book && view.book.sections && view.book.sections[index];
      return !!sec && sec.linear !== 'no';
    },
    sectionFractions() {
      try {
        const arr = view.getSectionFractions ? view.getSectionFractions() : [];
        return Array.isArray(arr) ? arr.slice() : [];
      } catch { return []; }
    },
    async sectionPreview(index, fracInSec, maxLen = 150) {
      try {
        const idx = Math.floor(Number(index));
        const secs = (view.book && view.book.sections) || [];
        if (!Number.isFinite(idx) || idx < 0 || idx >= secs.length) return '';
        let text = previewCache.get(idx);
        if (text === undefined) {
          const liveDoc = loadedDocs.get(idx);
          let doc = liveDoc && liveDoc.body ? liveDoc : null;
          if (!doc) {
            const sec = secs[idx];
            if (!sec || !sec.createDocument) return '';
            doc = await sec.createDocument();
          }
          text = doc && doc.body ? buildPaceText(doc).text : '';
          previewCache.set(idx, text);
        }
        if (!text) return '';
        if (window.VarakScrub && window.VarakScrub.extractSnippet) {
          return window.VarakScrub.extractSnippet(text, fracInSec, maxLen);
        }
        return text.replace(/\u00AD/g, '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
      } catch { return ''; }
    },
    // CFI'nın ait olduğu bölüm sırası. (relocate ayrıntısındaki start.index güvenilmez: hep 0 gelir.)
    cfiSectionIndex(cfi) {
      try {
        const r = view.resolveCFI(cfi);
        return r && typeof r.index === 'number' ? r.index : -1;
      } catch { return -1; }
    },
    async paceText(index) {
      const sec = view.book && view.book.sections && view.book.sections[index];
      if (!sec || !sec.createDocument) return { text: '', offsetOfCfi: () => 0, wordsBefore: () => 0 };
      const doc = await sec.createDocument();
      const { text, entries } = buildPaceText(doc);
      let starts = null; // kelime başlangıç sıraları: ilk sorguda bir kez çıkarılır
      return {
        text,
        // CFI'nın bölüm metnindeki karakter sırası (bulunamazsa 0)
        offsetOfCfi(cfi) {
          try {
            const r = view.resolveCFI(cfi).anchor(doc);
            const sc = r.startContainer, so = r.startOffset;
            for (const e of entries) {
              if (e.node === sc) return e.textStart + paceNorm((sc.nodeValue || '').slice(0, so)).length;
              if (sc.compareDocumentPosition(e.node) & Node.DOCUMENT_POSITION_FOLLOWING) return e.textStart;
            }
            return text.length;
          } catch { return 0; }
        },
        // `off` sırasından önce başlayan kelime sayısı
        wordsBefore(off) {
          if (!starts) { starts = []; const re = /\S+/g; let m; while ((m = re.exec(text))) starts.push(m.index); }
          let lo = 0, hi = starts.length;
          while (lo < hi) { const mid = (lo + hi) >> 1; if (starts[mid] < off) lo = mid + 1; else hi = mid; }
          return lo;
        },
      };
    },
    /* "Kitaba sor": bölüm düz metni + CFI/TOC konumlarının bu metindeki sırası. */
    async askSection(index) {
      const sec = view.book && view.book.sections && view.book.sections[index];
      if (!sec || !sec.createDocument) return null;
      const doc = await sec.createDocument();
      const { text, entries } = buildPaceText(doc, true);
      const after = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      const offsetOfPoint = (node, off) => {
        const child = node.nodeType === 1 ? node.childNodes[off] : null;
        const past = node.nodeType === 1 && !child; // öğenin sonu
        for (const e of entries) {
          if (e.node === node) return e.textStart + paceNorm((node.nodeValue || '').slice(0, off)).length;
          if (child && (child === e.node || child.contains(e.node) || after(child, e.node))) return e.textStart;
          if (!child && after(node, e.node) && !(past && node.contains(e.node))) return e.textStart;
        }
        return text.length;
      };
      return {
        text,
        // Aralık CFI'sının başı ya da sonu; çözülemezse 0 (spoiler olmasın diye hiçbir şey gönderilmez)
        offsetOfCfi(cfi, atEnd) {
          try {
            const r = view.resolveCFI(cfi).anchor(doc);
            return atEnd ? offsetOfPoint(r.endContainer, r.endOffset) : offsetOfPoint(r.startContainer, r.startOffset);
          } catch { return 0; }
        },
        offsetOfAnchor(anchor) {
          try {
            const el = typeof anchor === 'function' ? anchor(doc) : null;
            return el && el.nodeType ? offsetOfPoint(el, 0) : 0;
          } catch { return 0; }
        },
      };
    },
    resolveHref(href) {
      try { return view.book.resolveHref(href) || null; } catch { return null; }
    },
    // Her (doğrusal) bölümün kelime sayısı; arayüzü bırakarak sayar. Okunamayan bölüm 0 sayılır ve dizide `failed` işaretlenir.
    async paceCount(onProgress, shouldStop) {
      const secs = (view.book && view.book.sections) || [];
      const out = new Array(secs.length).fill(0);
      out.failed = false;
      for (let i = 0; i < secs.length; i++) {
        if (shouldStop && shouldStop()) return null;
        const sec = secs[i];
        if (sec && sec.createDocument && sec.linear !== 'no') {
          try {
            const { text } = buildPaceText(await sec.createDocument());
            let n = 0; const re = /\S+/g;
            while (re.exec(text)) n++;
            out[i] = n;
          } catch { out.failed = true; }
        }
        if (onProgress) onProgress(i + 1, secs.length);
        await new Promise(r => setTimeout(r, 0));
      }
      return out;
    },
    // CFI'siz alıntılar: bütün kitapta tek eşleşeni CFI'ye çevirir; diğerleri ''. Yarıda kesilirse null.
    async locateQuotes(quotes, shouldStop) {
      const secs = (view.book && view.book.sections) || [];
      const locator = window.VarakSync.createLocator(quotes);
      const textNodes = doc => {
        const nodes = [];
        if (!doc || !doc.body) return nodes;
        const tw = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = tw.nextNode())) if (!(node.parentElement && node.parentElement.closest('script,style,noscript'))) nodes.push(node);
        return nodes;
      };
      try {
        for (let i = 0; i < secs.length; i++) {
          if (shouldStop && shouldStop()) return null;
          if (!secs[i] || !secs[i].createDocument) continue;
          const blocks = new Map();
          locator.add(i, textNodes(await secs[i].createDocument()).map(node => {
            const el = node.parentElement && node.parentElement.closest(PACE_BLOCK);
            if (!blocks.has(el)) blocks.set(el, blocks.size);
            return { text: node.nodeValue || '', block: blocks.get(el) };
          }));
          await new Promise(r => setTimeout(r, 0));
        }
        const out = [];
        for (const hit of locator.results()) {
          if (!hit) { out.push(''); continue; }
          const doc = await secs[hit.section].createDocument(), nodes = textNodes(doc);
          const range = doc.createRange();
          range.setStart(nodes[hit.start.seg], hit.start.off);
          range.setEnd(nodes[hit.end.seg], hit.end.off);
          out.push(view.getCFI(hit.section, range) || '');
        }
        return out;
      } catch {
        return null; // bir bölüm okunamazsa teklik kanıtlanamaz
      }
    },
    async searchTr(qNorm, onHit, shouldStop) {
      const secs = (view.book && view.book.sections) || [];
      let total = 0;
      for (let i = 0; i < secs.length; i++) {
        if (shouldStop && shouldStop()) return total;
        const sec = secs[i];
        if (!sec || !sec.createDocument) continue;
        try {
          const doc = await sec.createDocument();
          if (shouldStop && shouldStop()) return total;
          const res = searchDocTr(doc, qNorm, range => view.getCFI(i, range));
          for (const r of res) {
            if (shouldStop && shouldStop()) return total;
            if (total >= 200) return total;
            total++;
            if (onHit) onHit(r, total);
          }
        } catch {}
      }
      return total;
    },
    // TTS: o anki canlı bölüm belgesi/paragrafları ve aralık→CFI eşlemesi.
    ttsCurrentSection(expectedIndex) {
      try {
        const contents = view.renderer && view.renderer.getContents ? view.renderer.getContents() : [];
        const index = expectedIndex ?? lastDetail?.index;
        const live = contents.find(c => c?.doc?.body && (index == null || c.index === index));
        const language = view.book?.metadata?.language;
        if (live && typeof live.index === 'number') return { index: live.index, doc: live.doc, language };
        if (lastDetail?.index === index && index != null) {
          const doc = loadedDocs.get(index);
          if (doc && doc.body) return { index, doc, language };
        }
      } catch {}
      return null;
    },
    ttsParagraphs(index, doc) {
      if (!doc || !doc.body) return [];
      const PARAS = 'p,li,h1,h2,h3,h4,h5,h6,blockquote,pre,dt,dd,figcaption,div';
      const out = [];
      let blocks = [];
      try { blocks = [...doc.body.querySelectorAll(PARAS)]; } catch { return []; }
      if (!blocks.length && doc.body.textContent?.trim()) blocks.push(doc.body);
      for (const block of blocks) {
        if (block.closest('script,style,noscript')) continue;
        if (block.querySelector(PARAS)) continue; // iç içe bloklarda en içteki paragrafı al
        // Metin düğümleriyle aynı kaynaktan (textContent) normalize et: aralık/CFI eşlemesi kaymasın.
        const text = (block.textContent || '').replace(/\u00AD/g, '').replace(/\s+/g, ' ').trim();
        if (!text) continue;
        let cfi = '';
        try {
          const range = doc.createRange();
          range.selectNodeContents(block);
          cfi = view.getCFI(index, range) || '';
        } catch {}
        out.push({ index: out.length, text, cfi, block });
      }
      return out;
    },
    ttsCfiForRange(index, range) {
      try { return view.getCFI(index, range) || ''; } catch { return ''; }
    },
    // Foliate's iframe coordinates include the offscreen columns/scroll content.
    ttsViewport(doc) {
      const renderer = view.renderer;
      const frame = doc.defaultView?.frameElement;
      if (!frame || !renderer?.size || !renderer.scrollProp) return null;
      const bounds = view.getBoundingClientRect();
      const iframe = frame.getBoundingClientRect();
      const horizontal = renderer.scrollProp === 'scrollLeft';
      const size = renderer.size;
      const scrolled = renderer.scrolled;
      const reversed = scrolled && horizontal;
      const origin = !scrolled ? 0 : horizontal ? iframe.right - bounds.right : bounds.top - iframe.top;
      return {
        windowOf(rect) {
          const center = horizontal ? (rect.left + rect.right) / 2 : (rect.top + rect.bottom) / 2;
          const position = reversed ? iframe.width - center : center;
          return Math.floor((position - origin) / size);
        },
        contains(rect) {
          const x = iframe.left + (rect.left + rect.right) / 2;
          const y = iframe.top + (rect.top + rect.bottom) / 2;
          return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
        },
      };
    },
    ttsRender() {
      view.renderer?.render?.();
    },
    destroy,
  };

  return adapter;
}

const langStr = x => typeof x === 'string' ? x : x ? (Object.values(x)[0] ?? '') : '';

// İçe aktarma için kitabı açmadan meta veri, kapak ve OPF belgesini okur.
async function readBookInfo(blob, filename) {
  const book = await makeBook(new File([blob], filename || 'book.epub', { type: blob.type || 'application/epub+zip' }));
  try {
    const md = book.metadata || {};
    const a = [].concat(md.author ?? [])[0]; // tidy() tek yazarı diziden çıkarabiliyor
    let cover = null;
    try { cover = await book.getCover(); } catch {}
    return {
      title: langStr(md.title),
      creator: typeof a === 'string' ? a : langStr(a?.name),
      cover,
      opf: book.resources?.opf || null,
    };
  } finally {
    try { await book?.destroy?.(); } catch {}
  }
}

window.VarakFoliate = {
  createView,
  readBookInfo,
  Overlayer,
  compareCFI(a, b) {
    try { return CFI.compare(a, b); } catch { return 0; }
  },
  isCFI(s) {
    return typeof s === 'string' && CFI.isCFI.test(s);
  },
};
window.dispatchEvent(new Event('varak-foliate-ready'));
