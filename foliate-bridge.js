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


const SPEED_MEDIA = new Set(['img', 'svg', 'video', 'audio', 'canvas', 'table', 'object', 'picture', 'iframe']);
const SPEED_BLOCK = 'p,div,li,h1,h2,h3,h4,h5,h6,blockquote,td,th,tr,section,article,pre,dd,dt,figcaption';

// Hızlı okuma: bölüm düz metni. Metin düğümlerindeki boşluklar tek boşluğa iner, blok sınırlarına '\n' konur,
// yumuşak tireler (\u00AD) atılır. entries[i].map: normalize indeks -> ham düğüm indeksi.
function buildSpeedText(doc) {
  const entries = [];
  let text = '';
  let prevBlock = null;
  if (!doc || !doc.body) return { text, entries };
  const tw = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let node, sawBr = false, mediaEl = null;
  while ((node = tw.nextNode())) {
    if (mediaEl && mediaEl.contains(node)) continue; // görsel/tablo içeriği okunmaz
    if (node.nodeType === 1) {
      if (node.localName === 'br') sawBr = true;
      else if (SPEED_MEDIA.has(node.localName)) {
        mediaEl = node;
        if (text && !text.endsWith('\n')) text += '\n';
        entries.push({ node, textStart: text.length, map: [0], isEl: true });
        text += '\uFFFC';
        prevBlock = null; // sonraki metin yeni satırdan başlasın
      }
      continue;
    }
    const par = node.parentElement;
    if (par && par.closest('script,style,noscript')) continue;
    const raw = node.nodeValue || '';
    const map = [];
    let norm = '';
    let inWs = false;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === '\u00AD') continue;
      if (/\s/.test(ch)) {
        if (inWs) continue;
        inWs = true;
        norm += ' '; map.push(i);
      } else { inWs = false; norm += ch; map.push(i); }
    }
    if (!/\S/.test(norm)) continue;
    const block = par && par.closest(SPEED_BLOCK);
    if (text && (block !== prevBlock || sawBr)) text += '\n';
    sawBr = false;
    prevBlock = block;
    entries.push({ node, textStart: text.length, map });
    text += norm;
  }
  return { text, entries };
}

async function createView(container, file, callbacks = {}) {
  const view = document.createElement('foliate-view');
  view.style.cssText = 'display:block;width:100%;height:100%;overflow:hidden';
  container.innerHTML = '';
  container.append(view);

  const annotations = new Map();
  let lastDetail = null;
  let lastLoc = null;
  const loadedDocs = new Map();
  let speedMarkCfi = null;

  view.addEventListener('load', e => {
    const { doc, index } = e.detail || {};
    if (doc) loadedDocs.set(index, doc);
    if (callbacks.onLoad) callbacks.onLoad(doc, index);
  });

  view.addEventListener('relocate', e => {
    const d = e.detail || {};
    lastDetail = d;
    const sec = view.book && view.book.sections && view.book.sections[d.index];
    const loc = {
      start: {
        cfi: d.cfi || '',
        // foliate'in relocate ayrıntısında düz `index` yok; bölüm sırası `section.current`'ta (öncekinde hep 0 okunuyordu)
        index: typeof d.index === 'number' ? d.index : (d.section && typeof d.section.current === 'number' ? d.section.current : 0),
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
    };
    lastLoc = loc;
    if (callbacks.onRelocate) callbacks.onRelocate(loc);
  });

  view.addEventListener('create-overlay', () => {
    for (const ann of annotations.values()) {
      try { view.addAnnotation(ann); } catch {}
    }
  });

  view.addEventListener('draw-annotation', e => {
    const { draw, annotation } = e.detail || {};
    if (draw && annotation) {
      draw(Overlayer.highlight, { color: annotation.color || '#e0b84a' });
    }
  });

  view.addEventListener('show-annotation', e => {
    const val = e.detail && e.detail.value;
    const ann = val ? annotations.get(val) : null;
    if (ann && callbacks.onShowAnnotation) callbacks.onShowAnnotation(ann.item, ann);
  });

  await view.open(file);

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
        if (lastLocation) await view.init({ showTextStart: true });
        else throw e;
      }
    },
    async goTo(target) {
      if (target == null) return;
      await view.goTo(target);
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
      const ann = { value: cfi, color: color || '#e0b84a', item };
      annotations.set(cfi, ann);
      try { view.addAnnotation(ann); } catch {}
    },
    removeAnnotation(cfi) {
      if (!cfi) return;
      const ann = annotations.get(cfi) || { value: cfi };
      annotations.delete(cfi);
      try { view.deleteAnnotation(ann); } catch {}
    },
    clearAnnotations() {
      for (const ann of annotations.values()) {
        try { view.deleteAnnotation(ann); } catch {}
      }
      annotations.clear();
    },
    sectionCount() {
      return (view.book && view.book.sections && view.book.sections.length) || 0;
    },
    bookLang() {
      try {
        let l = view.book && view.book.metadata && view.book.metadata.language;
        if (Array.isArray(l)) l = l[0];
        if (l && typeof l === 'object') l = Object.values(l)[0];
        return String(l || '').toLowerCase();
      } catch { return ''; }
    },
    // Geçici "kaldığın kelime" vurgusu: kullanıcı vurgularına dokunmaz, tek tane tutulur.
    speedMark(cfiRange) {
      this.speedUnmark();
      if (!cfiRange) return;
      if (annotations.has(cfiRange)) return; // kullanıcının vurgusu zaten bu aralıkta: dokunma
      speedMarkCfi = cfiRange;
      this.addAnnotation(cfiRange, '#ff9800');
    },
    speedUnmark() {
      if (speedMarkCfi) { this.removeAnnotation(speedMarkCfi); speedMarkCfi = null; }
    },
    // Her (doğrusal) bölümün kelime sayısı; arayüzü bırakarak sayar.
    async speedCount(onProgress, shouldStop) {
      const secs = (view.book && view.book.sections) || [];
      const out = new Array(secs.length).fill(0);
      let failed = false;
      for (let i = 0; i < secs.length; i++) {
        if (shouldStop && shouldStop()) return null;
        const sec = secs[i];
        if (sec && sec.createDocument && sec.linear !== 'no') {
          try {
            const { text } = buildSpeedText(await sec.createDocument());
            out[i] = (text.match(/[^\s\uFFFC]+/g) || []).length;
          } catch { failed = true; }
        }
        if (onProgress) onProgress(i + 1, secs.length);
        await new Promise(r => setTimeout(r, 0));
      }
      return failed ? null : out; // bir bölüm okunamadıysa sayımı önbelleğe alma
    },
    sectionLinear(index) {
      const sec = view.book && view.book.sections && view.book.sections[index];
      return !!sec && sec.linear !== 'no';
    },
    speedStart() {
      const l = lastLoc && lastLoc.start;
      let index = l ? l.index : 0;
      try { // gerçeğin kaynağı CFI: bölüm sırasını oradan çöz
        const r = l && l.cfi ? view.resolveCFI(l.cfi) : null;
        if (r && typeof r.index === 'number') index = r.index;
      } catch {}
      return { index, cfi: l ? l.cfi : '' };
    },
    async speedSection(index) {
      const sec = view.book && view.book.sections && view.book.sections[index];
      if (!sec || !sec.createDocument) return { text: '', offsetOfCfi: () => 0, cfiAt: () => '', cfiRange: () => '' };
      const doc = await sec.createDocument();
      const { text, entries } = buildSpeedText(doc);
      const entryAt = offset => {
        let e = entries[0];
        for (const x of entries) { if (x.textStart <= offset) e = x; else break; }
        return e;
      };
      return {
        text,
        offsetOfCfi(cfi) {
          try {
            const r = view.resolveCFI(cfi).anchor(doc);
            const sc = r.startContainer, so = r.startOffset;
            for (const e of entries) {
              if (e.node === sc) {
                const k = e.map.findIndex(m => m >= so);
                return e.textStart + (k < 0 ? e.map.length : k);
              }
              if (sc.compareDocumentPosition(e.node) & Node.DOCUMENT_POSITION_FOLLOWING) return e.textStart;
            }
          } catch {}
          return 0;
        },
        cfiAt(offset) {
          try {
            const e = entryAt(offset);
            if (!e) return '';
            const range = doc.createRange();
            if (e.isEl) range.setStartBefore(e.node);
            else range.setStart(e.node, e.map[Math.min(e.map.length - 1, Math.max(0, offset - e.textStart))] || 0);
            range.collapse(true);
            return view.getCFI(index, range);
          } catch { return ''; }
        },
        // [start, end) metin aralığının CFI aralığı (vurgu için); medya girdisinde nokta CFI'ya düşer.
        cfiRange(start, end) {
          try {
            const a = entryAt(start), z = entryAt(Math.max(start, end - 1));
            if (!a || !z || a.isEl || z.isEl) return this.cfiAt(start);
            const range = doc.createRange();
            range.setStart(a.node, a.map[Math.min(a.map.length - 1, Math.max(0, start - a.textStart))] || 0);
            range.setEnd(z.node, (z.map[Math.min(z.map.length - 1, Math.max(0, end - 1 - z.textStart))] || 0) + 1);
            return view.getCFI(index, range);
          } catch { return ''; }
        },
      };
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
          const res = searchDocTr(doc, qNorm, range => view.getCFI(i, range));
          for (const r of res) {
            if (total >= 200) return total;
            total++;
            if (onHit) onHit(r, total);
          }
        } catch {}
      }
      return total;
    },
    destroy() {
      try { view.close(); } catch {}
      try { view.remove(); } catch {}
      annotations.clear();
      loadedDocs.clear();
      lastDetail = null;
      lastLoc = null;
    },
  };

  return adapter;
}

const langStr = x => typeof x === 'string' ? x : x ? (Object.values(x)[0] ?? '') : '';

// İçe aktarma için kitabı açmadan meta veri, kapak ve OPF belgesini okur.
async function readBookInfo(blob, filename) {
  const book = await makeBook(new File([blob], filename || 'book.epub', { type: blob.type || 'application/epub+zip' }));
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
