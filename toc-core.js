(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakTocCore = factory();
})(typeof self === 'undefined' ? globalThis : self, function () {
  'use strict';

  const flattenToc = (items, d = 0) => (items || []).flatMap(i => [{ label: (i.label || '').trim(), href: i.href || '', d }, ...flattenToc(i.subitems || [], d + 1)]);

  function clamp01(n) {
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(1, n));
  }
  const normHref = h => String(h || '').trim();
  const baseHref = h => normHref(h).split('#')[0];

  function pickDirectFraction(loc, opts) {
    if (opts.chapterFraction != null) return opts.chapterFraction;
    if (!loc) return null;
    if (loc.chapterFraction != null) return loc.chapterFraction;
    if (loc.sectionFraction != null) return loc.sectionFraction;
    if (loc.fractionInSection != null) return loc.fractionInSection;
    return null;
  }

  function pickFraction(loc, opts) {
    if (loc && typeof loc.fraction === 'number') return loc.fraction;
    if (opts.fraction != null && Number.isFinite(Number(opts.fraction))) return Number(opts.fraction);
    return null;
  }

  function pickSectionIndex(loc, start, opts) {
    if (opts.sectionIndex != null) return opts.sectionIndex;
    if (loc && loc.index != null) return loc.index;
    return start.index;
  }

  // Mevcut konuma göre etkin içindekiler öğesini ve bölüm içi ilerlemeyi (0–1 / %) bulur.
  function chapterProgress(toc, loc, opts = {}) {
    const raw = Array.isArray(toc) ? toc : [];
    const hasNested = raw.some(i => i && Array.isArray(i.subitems) && i.subitems.length > 0);
    const items = hasNested ? flattenToc(raw) : raw;
    const start = loc && loc.start ? loc.start : {};
    let href = '';
    if (opts.href != null) href = normHref(opts.href);
    else if (loc && (loc.tocHref || loc.href)) href = normHref(loc.tocHref || loc.href);
    else if (start.href) href = normHref(start.href);
    const base = baseHref(href);
    let label = '';
    if (opts.label != null) label = String(opts.label || '').trim();
    else if (loc && loc.tocItem && loc.tocItem.label) label = String(loc.tocItem.label).trim();
    let index = -1;
    if (href) index = items.findIndex(t => normHref(t.href) === href);
    if (index < 0 && base) index = items.findIndex(t => baseHref(t.href) === base);
    if (index < 0 && label) index = items.findIndex(t => String(t.label || '').trim() === label);

    let ratio = null;
    const direct = pickDirectFraction(loc, opts);
    if (direct != null && Number.isFinite(Number(direct))) ratio = clamp01(Number(direct));
    if (ratio == null) {
      const sf = opts.sectionFractions;
      const frac = pickFraction(loc, opts);
      const secIdx = pickSectionIndex(loc, start, opts);
      if (Array.isArray(sf) && Number.isInteger(secIdx) && secIdx >= 0 && secIdx + 1 < sf.length && typeof frac === 'number') {
        const a = Number(sf[secIdx]), b = Number(sf[secIdx + 1]);
        if (Number.isFinite(a) && Number.isFinite(b) && b > a) ratio = clamp01((frac - a) / (b - a));
      }
    }
    if (ratio == null) ratio = 0;
    const pct = Math.round(ratio * 100);
    const item = index >= 0 ? items[index] : null;
    const itemHref = item ? item.href : '';
    return { index, item, href: itemHref, ratio, pct, activeHref: itemHref };
  }

  return { flattenToc, chapterProgress, tocProgress: chapterProgress, activeChapter: chapterProgress };
});
