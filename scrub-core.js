/* Alt çubuk kaydırma (scrubber) önizleme hesaplamaları:
   gerçek bölüm oranları, tahmini sayfa, temiz metin kesiti ve küçük LRU önbellek. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakScrub = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const clamp01 = v => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
  };

  function locateAtFraction(pct, sectionFractions, sectionCount) {
    const count = Math.max(0, Math.floor(Number(sectionCount) || 0));
    if (!count) return { index: -1, fracInSec: 0 };
    const p = clamp01(pct);

    if (Array.isArray(sectionFractions) && sectionFractions.length >= 2) {
      const n = Math.min(count, sectionFractions.length - 1);
      const first = Number(sectionFractions[0]);
      const last = Number(sectionFractions[n]);
      if (n > 0 && Number.isFinite(first) && Number.isFinite(last) && last > first) {
        if (p <= 0) {
          for (let i = 0; i < n; i++) {
            if (sectionFractions[i + 1] > sectionFractions[i]) return { index: i, fracInSec: 0 };
          }
          return { index: 0, fracInSec: 0 };
        }
        if (p >= 1) {
          for (let i = n - 1; i >= 0; i--) {
            if (sectionFractions[i + 1] > sectionFractions[i]) return { index: i, fracInSec: 1 };
          }
          return { index: n - 1, fracInSec: 1 };
        }
        let idx = -1;
        for (let i = 0; i < n; i++) {
          if (sectionFractions[i + 1] > p) { idx = i; break; }
        }
        if (idx < 0) {
          for (let i = n - 1; i >= 0; i--) {
            if (sectionFractions[i + 1] > sectionFractions[i]) return { index: i, fracInSec: 1 };
          }
          return { index: n - 1, fracInSec: 1 };
        }
        while (idx < n - 1 && sectionFractions[idx + 1] <= sectionFractions[idx]) idx++;
        const span = sectionFractions[idx + 1] - sectionFractions[idx];
        const fracInSec = span > 0 ? clamp01((p - sectionFractions[idx]) / span) : 0;
        return { index: idx, fracInSec };
      }
    }

    if (p >= 1) return { index: count - 1, fracInSec: 1 };
    const scaled = p * count;
    const index = Math.min(count - 1, Math.floor(scaled));
    return { index, fracInSec: clamp01(scaled - index) };
  }

  function chapterLabelAtIndex(index, sections, tocFlat) {
    if (!Array.isArray(sections) || !sections.length || index < 0 || index >= sections.length) return '';
    const item = sections[index];
    const href = item && item.id ? String(item.id).split('#')[0] : '';
    const toc = Array.isArray(tocFlat) ? tocFlat : [];
    const hit = href && toc.find(t => {
      const th = t && t.href ? String(t.href).split('#')[0] : '';
      return th && (th.endsWith(href) || href.endsWith(th));
    });
    return hit && hit.label ? String(hit.label).trim() : `Bölüm ${index + 1} / ${sections.length}`;
  }

  function chapterTicks(sectionFractions, sectionCount, opts = {}) {
    const count = Math.max(0, Math.floor(Number(sectionCount) || 0));
    if (count <= 1) return [];
    const useFracs = Array.isArray(sectionFractions) && sectionFractions.length >= count + 1;
    const widthPx = Number(opts && opts.widthPx) > 0 ? Number(opts.widthPx) : 360;
    const minPx = opts && typeof opts.minPx === 'number' ? Math.max(0, opts.minPx) : 16;
    const minGap = minPx > 0 ? Math.max(0.005, minPx / widthPx) : 0.0005;
    const out = [];
    let prev = -1;
    for (let i = 1; i < count; i++) {
      const pct = useFracs ? clamp01(sectionFractions[i]) : (i / count);
      if (pct <= 0.005 || pct >= 0.995) continue;
      if (prev >= 0 && pct - prev < minGap) continue;
      out.push({ index: i, pct });
      prev = pct;
    }
    return out;
  }

  function snapToBookmark(pct, bookmarks, threshold = 0.018) {
    const p = clamp01(pct);
    if (!Array.isArray(bookmarks) || !bookmarks.length) return { pct: p, bookmark: null };
    const thr = Math.max(0, Number(threshold) || 0);
    let best = null, bestDist = Infinity;
    for (const b of bookmarks) {
      if (!b || !Number.isFinite(b.pct)) continue;
      const bp = clamp01(b.pct);
      const d = Math.abs(bp - p);
      if (d <= thr && d < bestDist) { bestDist = d; best = { ...b, pct: bp }; }
    }
    return best ? { pct: best.pct, bookmark: best } : { pct: p, bookmark: null };
  }

  function estimatePage(pct, totalPages) {
    const total = Math.floor(Number(totalPages) || 0);
    if (total <= 0) return null;
    const p = clamp01(pct);
    const page = Math.max(1, Math.min(total, Math.round(p * total)));
    return { page, total };
  }

  function extractSnippet(text, fracInSec, maxLen = 150) {
    if (typeof text !== 'string' || !text) return '';
    const clean = text.replace(/\u00AD/g, '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    const limit = Math.max(24, Math.floor(Number(maxLen) || 150));
    if (clean.length <= limit) return clean;

    const f = clamp01(fracInSec);
    let start = Math.floor(f * (clean.length - limit));
    if (start > 0 && clean[start - 1] !== ' ' && clean[start] !== ' ') {
      const nextSp = clean.indexOf(' ', start);
      if (nextSp !== -1 && nextSp - start <= 20 && nextSp + 1 < clean.length) {
        start = nextSp + 1;
      } else {
        const prevSp = clean.lastIndexOf(' ', start);
        if (prevSp !== -1 && start - prevSp <= 20) start = prevSp + 1;
      }
    }
    while (start < clean.length && clean[start] === ' ') start++;

    let end = Math.min(clean.length, start + limit);
    if (end < clean.length && clean[end] !== ' ') {
      const lastSp = clean.lastIndexOf(' ', end);
      if (lastSp > start + Math.floor(limit * 0.45)) end = lastSp;
    }
    const body = clean.slice(start, end).trim();
    if (!body) return '';
    return (start > 0 ? '…' : '') + body + (end < clean.length ? '…' : '');
  }

  function createLRU(limit = 6) {
    const max = Math.max(1, Math.floor(Number(limit) || 6));
    const map = new Map();
    return {
      get(key) {
        if (!map.has(key)) return undefined;
        const val = map.get(key);
        map.delete(key);
        map.set(key, val);
        return val;
      },
      has(key) { return map.has(key); },
      set(key, val) {
        if (map.has(key)) map.delete(key);
        else if (map.size >= max) map.delete(map.keys().next().value);
        map.set(key, val);
      },
      clear() { map.clear(); },
      size() { return map.size; },
    };
  }

  return {
    locateAtFraction,
    chapterLabelAtIndex,
    chapterTicks,
    snapToBookmark,
    estimatePage,
    extractSnippet,
    createLRU,
  };
});
