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

async function createView(container, file, callbacks = {}) {
  const view = document.createElement('foliate-view');
  view.style.cssText = 'display:block;width:100%;height:100%;overflow:hidden';
  container.innerHTML = '';
  container.append(view);

  const annotations = new Map();
  let lastDetail = null;
  let lastLoc = null;
  const loadedDocs = new Map();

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
