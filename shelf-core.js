(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakShelfCore = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const ASC_DEFAULT_SORTS = new Set(['title', 'author', 'series']);

  /**
   * Returns the natural default sort direction ('asc' or 'desc') for a sort key.
   */
  function defaultSortDir(sort) {
    return ASC_DEFAULT_SORTS.has(sort) ? 'asc' : 'desc';
  }

  function normTr(s) {
    return String(s || '').trim().toLocaleLowerCase('tr');
  }

  function cmpTr(a, b) {
    return String(a || '').localeCompare(String(b || ''), 'tr');
  }

  /**
   * Collects sorted, deduplicated series, genres, and authors from books,
   * respecting the 🌐 Çeviri tab isolation rule.
   */
  function collectShelfFacets(books, opts = {}) {
    const status = opts.status || 'all';
    const isTranslated = typeof opts.isTranslated === 'function' ? opts.isTranslated : () => false;
    const seriesMap = new Map();
    const genreMap = new Map();
    const authorMap = new Map();

    for (const b of (Array.isArray(books) ? books : [])) {
      const tr = !!isTranslated(b);
      if (status === 'translated') { if (!tr) continue; }
      else if (tr) continue;

      const s = String(b.series || '').trim();
      if (s) {
        const sk = normTr(s);
        if (!seriesMap.has(sk)) seriesMap.set(sk, s);
      }

      if (Array.isArray(b.genres)) {
        for (const g of b.genres) {
          const gt = String(g || '').trim();
          if (!gt) continue;
          const gk = normTr(gt);
          if (!genreMap.has(gk)) genreMap.set(gk, gt);
        }
      }

      const a = String(b.author || '').trim();
      if (a) {
        const ak = normTr(a);
        if (!authorMap.has(ak)) authorMap.set(ak, a);
      }
    }

    return {
      series: [...seriesMap.values()].sort(cmpTr),
      genres: [...genreMap.values()].sort(cmpTr),
      authors: [...authorMap.values()].sort(cmpTr),
    };
  }

  /**
   * Filters books by status, structural series/genre/author filters, and free-text query
   * (including originTitle), preserving 🌐 Çeviri isolation.
   */
  function filterShelfBooks(books, opts = {}) {
    const q = normTr(opts.query);
    const status = opts.status || 'all';
    const seriesF = normTr(opts.series);
    const genreF = normTr(opts.genre);
    const authorF = normTr(opts.author);
    const isDone = typeof opts.isDone === 'function' ? opts.isDone : b => !!(b && b.done);
    const isTranslated = typeof opts.isTranslated === 'function' ? opts.isTranslated : () => false;

    return (Array.isArray(books) ? books : []).filter(b => {
      const tr = !!isTranslated(b);
      if (status === 'translated') {
        if (!tr) return false;
      } else {
        if (tr) return false;
        const p = b.pct || 0;
        const done = !!isDone(b);
        if (status === 'reading' && !(!done && p > 0)) return false;
        if (status === 'unread' && !(!done && p <= 0)) return false;
        if (status === 'done' && !done) return false;
      }

      if (seriesF && normTr(b.series) !== seriesF) return false;

      if (genreF) {
        const genres = Array.isArray(b.genres) ? b.genres : [];
        if (!genres.some(g => normTr(g) === genreF)) return false;
      }

      if (authorF) {
        const ba = String(b.author || '').trim();
        if (authorF === 'bilinmeyen yazar') {
          if (ba) return false;
        } else if (normTr(ba) !== authorF) {
          return false;
        }
      }

      if (q) {
        const hay = [
          b.title || '',
          b.author || '',
          b.series || '',
          b.originTitle || '',
          Array.isArray(b.genres) ? b.genres.join(' ') : '',
        ].join(' ').toLocaleLowerCase('tr');
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }

  /**
   * Returns a new array of books sorted by the selected criterion and direction.
   */
  function sortShelfBooks(books, opts = {}) {
    const sort = opts.sort || 'recent';
    const dir = opts.dir === 'asc' ? 'asc' : 'desc';
    const sign = dir === 'asc' ? 1 : -1;
    const isDone = typeof opts.isDone === 'function' ? opts.isDone : b => !!(b && b.done);
    const arr = (Array.isArray(books) ? books : []).slice();

    arr.sort((a, b) => {
      let d = 0;
      if (sort === 'recent') {
        d = ((a.last || a.added || 0) - (b.last || b.added || 0)) * sign;
      } else if (sort === 'added') {
        d = ((a.added || 0) - (b.added || 0)) * sign;
      } else if (sort === 'title') {
        d = cmpTr(a.title, b.title) * sign;
      } else if (sort === 'author') {
        d = (cmpTr(a.author, b.author) || cmpTr(a.title, b.title)) * sign;
      } else if (sort === 'progress') {
        const pa = isDone(a) ? 1 : (a.pct || 0);
        const pb = isDone(b) ? 1 : (b.pct || 0);
        d = (pa - pb) * sign;
      } else if (sort === 'readTime') {
        d = ((a.readSec || 0) - (b.readSec || 0)) * sign;
      } else if (sort === 'pages') {
        d = ((a.pages || 0) - (b.pages || 0)) * sign;
      } else if (sort === 'series') {
        const sa = String(a.series || '').trim();
        const sb = String(b.series || '').trim();
        if (sa && !sb) return -1;
        if (!sa && sb) return 1;
        if (sa && sb) {
          const sd = cmpTr(sa, sb) * sign;
          if (sd !== 0) return sd;
          const ia = parseFloat(a.seriesIndex);
          const ib = parseFloat(b.seriesIndex);
          const na = Number.isFinite(ia) ? ia : 999;
          const nb = Number.isFinite(ib) ? ib : 999;
          if (na !== nb) return (na - nb) * sign;
          return cmpTr(a.title, b.title) * sign;
        }
        return cmpTr(a.title, b.title) * sign;
      }
      return d || cmpTr(a.title, b.title);
    });

    return arr;
  }

  /**
   * Groups same-series books adjacently for spine view only when sort is 'series' or 'recent'.
   * For other sorts, preserves the caller's exact book order.
   */
  function groupSpineBooks(books, sort) {
    const arr = Array.isArray(books) ? books.slice() : [];
    if (sort !== 'series' && sort !== 'recent') return arr;

    const grouped = [];
    const usedSeries = new Set();
    for (const b of arr) {
      const sk = normTr(b.series);
      if (sk) {
        if (usedSeries.has(sk)) continue;
        usedSeries.add(sk);
        const members = arr
          .filter(x => normTr(x.series) === sk)
          .sort((a, c) => (parseFloat(a.seriesIndex) || 999) - (parseFloat(c.seriesIndex) || 999));
        grouped.push(...members);
      } else {
        grouped.push(b);
      }
    }
    return grouped;
  }

  return {
    defaultSortDir,
    collectShelfFacets,
    filterShelfBooks,
    sortShelfBooks,
    groupSpineBooks,
  };
});
