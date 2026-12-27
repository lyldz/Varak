(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakShelfCore = factory();
})(typeof self === 'undefined' ? globalThis : self, function () {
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

  /* ---------- Kitaplıkta çoklu seçim (saf yardımcılar) ---------- */
  function selList(sel) {
    if (sel instanceof Set) return [...sel];
    return Array.isArray(sel) ? sel.slice() : [];
  }
  const sameKind = (src, list) => src instanceof Set ? new Set(list) : list;

  function toggle(selected, id) {
    if (id == null || id === '') return sameKind(selected, selList(selected));
    const list = selList(selected);
    const i = list.indexOf(id);
    if (i >= 0) list.splice(i, 1); else list.push(id);
    return sameKind(selected, list);
  }

  // selectAll(ids) veya selectAll(mevcut, ids): benzersiz kimlik listesi/Set'i döndürür.
  function selectAll(a, b) {
    const src = b === undefined ? a : b;
    const list = [];
    for (const id of selList(src)) if (id != null && id !== '' && !list.includes(id)) list.push(id);
    return sameKind(src, list);
  }

  function clear(selected) {
    return selected instanceof Set ? new Set() : [];
  }

  // Seçilen kitapları todo/reading/done durumuna taşıyacak değişiklik planı.
  function bulkStatusPlan(a, b, status, now = Date.now()) {
    let books = a, selectedIds = b;
    if (Array.isArray(a) && a.length && a.every(x => typeof x === 'string' || typeof x === 'number')
      && Array.isArray(b) && b.some(x => x && typeof x === 'object')) { selectedIds = a; books = b; }
    const ids = new Set(selList(selectedIds));
    const action = status === 'unread' ? 'todo' : status;
    const changes = [];
    for (const book of (Array.isArray(books) ? books : [])) {
      if (!book || !ids.has(book.id)) continue;
      let patch = null;
      if (action === 'done') patch = { done: true, pct: 1, finishedAt: book.finishedAt || now };
      else if (action === 'reading') patch = { done: false, finishedAt: null };
      else if (action === 'todo') patch = { done: false, pct: 0, finishedAt: null };
      if (patch) changes.push({ id: book.id, patch });
    }
    return { status: action, ids: changes.map(c => c.id), count: changes.length, changes };
  }

  const lastTouch = b => b.last || b.added || 0;

  /**
   * Ana sayfa kitaplığı: öndeki kitap, üst raf (okunanlar) ve alt raf (sıradakiler, sonra bitenler).
   * Üst raf dolmazsa sıradakilerle tamamlanır; sığmayan okunanlar alt rafın başına geçer.
   */
  function homeShelves(books, opts = {}) {
    const isDone = typeof opts.isDone === 'function' ? opts.isDone : b => !!(b && b.done);
    const topCap = opts.top ?? 6, bottomCap = opts.bottom ?? 10;
    const recent = (Array.isArray(books) ? books : []).slice().sort((a, b) => lastTouch(b) - lastTouch(a));
    const front = recent.find(b => b.last && !isDone(b)) || recent.find(b => !isDone(b)) || recent[0] || null;
    const rest = recent.filter(b => b !== front);
    const reading = rest.filter(b => !isDone(b) && (b.last || b.pct > 0));
    const unread = rest.filter(b => !isDone(b) && !(b.last || b.pct > 0));
    const queue = [...reading, ...unread, ...rest.filter(isDone)];
    return { front, top: queue.slice(0, topCap), bottom: queue.slice(topCap, topCap + bottomCap) };
  }

  /** Dokunulan kitaplar sırayla öne geçer; öndeki, gelenin raftaki yerini alır. */
  function swapToFront(shelves, ids) {
    const out = { front: shelves.front, top: shelves.top.slice(), bottom: shelves.bottom.slice() };
    for (const id of ids) {
      for (const row of [out.top, out.bottom]) {
        const i = row.findIndex(b => b.id === id);
        if (i < 0) continue;
        [out.front, row[i]] = [row[i], out.front];
        break;
      }
    }
    return out;
  }

  /** Bir kitabı bitirilmiş serilerde, okunmamış ilk devam kitabı (son okunan seri önce). */
  function nextInSeries(books, opts = {}) {
    const isDone = typeof opts.isDone === 'function' ? opts.isDone : b => !!(b && b.done);
    const groups = new Map();
    for (const b of (Array.isArray(books) ? books : [])) {
      const k = normTr(b.series), n = parseFloat(b.seriesIndex);
      if (!k || !Number.isFinite(n)) continue;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push({ b, n });
    }
    const out = [];
    for (const list of groups.values()) {
      const done = list.filter(x => isDone(x.b));
      if (!done.length) continue;
      const max = Math.max(...done.map(x => x.n));
      const next = list.filter(x => x.n > max && !isDone(x.b)).sort((a, c) => a.n - c.n)[0];
      if (next && !(next.b.pct > 0)) out.push({ b: next.b, t: Math.max(...done.map(x => lastTouch(x.b))) });
    }
    return out.sort((a, c) => c.t - a.t).slice(0, opts.limit ?? 3).map(x => x.b);
  }

  /** Günlük süreleri kitap istifine çevirir; birim, en uzun gün `max` kitabı aşmayacak biçimde büyür. */
  function weekStacks(secs, max = 7) {
    const top = Math.max(0, ...secs) / 60;
    const unit = [3, 5, 10, 15, 20, 30, 45, 60, 90, 120].find(u => top / u <= max) || Math.ceil(top / max);
    return { unit, counts: secs.map(s => s > 0 ? Math.min(max, Math.ceil(s / 60 / unit)) : 0) };
  }

  /** Sırtın değişmeyen görünümü: kalınlık sayfa sayısından, boy (0–1) ve desen kimlikten gelir. */
  function spineLook(b) {
    let h = 7;
    for (const c of String(b.id || b.title || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const pages = b.pages > 0 ? b.pages : 200 + h % 260;
    return { width: Math.max(27, Math.min(48, 20 + pages * 0.036)), tall: (h >>> 5) % 101 / 100, kind: (h >>> 3) % 4 };
  }

  const foldTr = s => String(s || '').replace(/\u00AD/g, '').normalize('NFC').toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim();

  // Kayıtlı notlarda alıntı/soru, not/cevap ve kitap adı araması (İ/i ve I/ı Türkçe kurallarla)
  function searchSaved(list, query, titles = {}) {
    const q = foldTr(query);
    return q ? list.filter(s => [s.text, s.note, titles[s.bookId]].some(v => foldTr(v).includes(q))) : list;
  }

  return {
    searchSaved,
    defaultSortDir,
    collectShelfFacets,
    filterShelfBooks,
    sortShelfBooks,
    groupSpineBooks,
    homeShelves,
    swapToFront,
    nextInSeries,
    weekStacks,
    spineLook,
    toggle,
    toggleSelection: toggle,
    selectAll,
    clear,
    clearSelection: clear,
    bulkStatusPlan,
  };
});
