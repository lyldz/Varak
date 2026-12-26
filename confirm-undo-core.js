/* Uygulama içi onay sheet'i ve 5 sn "Geri al" (Undo) kuyruğu — saf mantık (UMD, testli). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakConfirmUndo = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  function deepClonePlain(val) {
    if (val === null || typeof val !== 'object') return val;
    if (Array.isArray(val)) return val.map(deepClonePlain);
    const out = {};
    for (const k of Object.keys(val)) out[k] = deepClonePlain(val[k]);
    return out;
  }

  /* ---------- Anlık görüntü (snapshot) yardımcıları ---------- */
  function clonePrefs(prefs) {
    return deepClonePlain(prefs && typeof prefs === 'object' ? prefs : {});
  }

  function snapshotBookShelf(book) {
    if (!book || typeof book !== 'object') return null;
    return {
      hasDone: Object.prototype.hasOwnProperty.call(book, 'done'),
      done: book.done,
      finishedAt: book.finishedAt ?? null,
      pct: typeof book.pct === 'number' && Number.isFinite(book.pct) ? book.pct : 0,
      hasPosAt: Object.prototype.hasOwnProperty.call(book, 'posAt'),
      posAt: book.posAt,
      hasSyncBase: Object.prototype.hasOwnProperty.call(book, 'syncBase') && !!book.syncBase,
      syncBase: book.syncBase ? deepClonePlain(book.syncBase) : undefined,
    };
  }

  function restoreBookShelf(book, snap) {
    if (!book || !snap) return book;
    if (snap.hasDone) book.done = snap.done;
    else delete book.done;
    book.finishedAt = snap.finishedAt;
    book.pct = snap.pct;
    if (snap.hasPosAt) book.posAt = snap.posAt;
    else delete book.posAt;
    if (snap.hasSyncBase && snap.syncBase) book.syncBase = deepClonePlain(snap.syncBase);
    else delete book.syncBase;
    return book;
  }

  function snapshotBookMeta(book) {
    if (!book || typeof book !== 'object') return null;
    return {
      title: book.title || '',
      author: book.author || '',
      isbn: book.isbn || '',
      year: book.year || '',
      publisher: book.publisher || '',
      genres: Array.isArray(book.genres) ? book.genres.slice() : [],
      series: book.series || '',
      seriesIndex: book.seriesIndex || '',
      description: book.description || '',
      hasPages: Object.prototype.hasOwnProperty.call(book, 'pages'),
      pages: book.pages,
      hasSeriesBooks: Object.prototype.hasOwnProperty.call(book, 'seriesBooks') && !!book.seriesBooks,
      seriesBooks: Array.isArray(book.seriesBooks) ? deepClonePlain(book.seriesBooks) : undefined,
      hasCover: Object.prototype.hasOwnProperty.call(book, 'cover') && !!book.cover,
      cover: book.cover,
      hasCoverPalette: Object.prototype.hasOwnProperty.call(book, 'coverPalette') && Array.isArray(book.coverPalette),
      coverPalette: Array.isArray(book.coverPalette) ? book.coverPalette.slice() : undefined,
      spineColor: book.spineColor || '',
    };
  }

  function restoreBookMeta(book, snap) {
    if (!book || !snap) return book;
    book.title = snap.title;
    book.author = snap.author;
    book.isbn = snap.isbn;
    book.year = snap.year;
    book.publisher = snap.publisher;
    book.genres = Array.isArray(snap.genres) ? snap.genres.slice() : [];
    book.series = snap.series;
    book.seriesIndex = snap.seriesIndex;
    book.description = snap.description;
    if (snap.hasPages) book.pages = snap.pages;
    else delete book.pages;
    if (snap.hasSeriesBooks && snap.seriesBooks) book.seriesBooks = deepClonePlain(snap.seriesBooks);
    else delete book.seriesBooks;
    if (snap.hasCover) book.cover = snap.cover;
    else delete book.cover;
    if (snap.hasCoverPalette && snap.coverPalette) book.coverPalette = snap.coverPalette.slice();
    else delete book.coverPalette;
    book.spineColor = snap.spineColor;
    return book;
  }

  function snapshotSaved(item) {
    if (!item || typeof item !== 'object') return null;
    return deepClonePlain(item);
  }

  /* ---------- Tek ortak "Geri al" (Undo) kuyruğu ----------
     - Her kayıt kendi zamanlayıcısıyla (varsayılan 5000 ms) bekler.
     - Farklı anahtarlı ardışık işlemler birbirini ezmez; son eklenen #undoBar'da görünür,
       geri alınınca varsa önceki bekleyen işlem sıradan görünmeye devam eder.
     - Aynı anahtar yeniden eklendiğinde önceki kayıt yıkıcıysa (commitOnReplace: true)
       önce kesinleştirilir; böylece bekleyen kalıcı silme asla unutulmaz.
     - hiddenKeys ile birden çok kayıt (ör. aynı sayfadaki yer işaretleri) tek adımda gizlenebilir. */
  function createUndoQueue(opts = {}) {
    const delay = typeof opts.delay === 'number' && opts.delay > 0 ? opts.delay : 5000;
    const set = opts.set || ((f, ms) => setTimeout(f, ms));
    const clear = opts.clear || (id => clearTimeout(id));
    const onChange = opts.onChange || (() => {});
    const onError = opts.onError || (() => {});
    const items = new Map();

    const safeRun = fn => {
      if (typeof fn !== 'function') return undefined;
      try {
        const res = fn();
        if (res && typeof res.then === 'function') {
          return res.catch(err => { onError(err); return undefined; });
        }
        return res;
      } catch (err) {
        onError(err);
        return undefined;
      }
    };

    const take = key => {
      const it = items.get(key);
      if (!it) return null;
      clear(it.timer);
      items.delete(key);
      onChange();
      return it;
    };

    const commit = key => {
      const it = take(key);
      return it ? safeRun(it.commit) : undefined;
    };

    function add(key, it) {
      const prev = take(key);
      if (prev && prev.commitOnReplace && typeof prev.commit === 'function') {
        safeRun(prev.commit);
      }
      const hidden = Array.isArray(it && it.hiddenKeys)
        ? new Set(it.hiddenKeys.filter(Boolean))
        : (it && it.hideKey === false ? new Set() : new Set([key]));
      const entry = {
        ...it,
        key,
        hiddenKeys: hidden,
        timer: set(() => commit(key), delay),
      };
      items.set(key, entry);
      onChange();
      return entry;
    }

    function undo() {
      const key = [...items.keys()].pop();
      const it = key === undefined ? null : take(key);
      return it ? safeRun(it.undo) : undefined;
    }

    function flush() {
      const keys = [...items.keys()];
      return Promise.all(keys.map(k => Promise.resolve(commit(k))));
    }

    function has(key) {
      if (items.has(key)) return true;
      for (const it of items.values()) {
        if (it.hiddenKeys && it.hiddenKeys.has(key)) return true;
      }
      return false;
    }

    return {
      add,
      undo,
      flush,
      has,
      size: () => items.size,
      last: () => [...items.values()].pop(),
      keys: () => [...items.keys()],
    };
  }

  /* ---------- Promise tabanlı uygulama içi onay sheet'i yöneticisi ---------- */
  function normalizeConfirmSpec(input) {
    if (typeof input === 'string') {
      return {
        title: 'Onay',
        message: input,
        confirmText: 'Onayla',
        cancelText: 'Vazgeç',
        danger: false,
      };
    }
    const o = input && typeof input === 'object' ? input : {};
    return {
      title: String(o.title || 'Onay'),
      message: String(o.message || ''),
      confirmText: String(o.confirmText || 'Onayla'),
      cancelText: String(o.cancelText || 'Vazgeç'),
      danger: !!o.danger,
    };
  }

  function createConfirmManager(opts = {}) {
    const show = typeof opts.show === 'function' ? opts.show : () => {};
    const hide = typeof opts.hide === 'function' ? opts.hide : () => {};
    let active = null;
    const queue = [];

    const openNext = () => {
      if (active || !queue.length) return;
      active = queue.shift();
      show(active.spec);
    };

    function ask(input) {
      const spec = normalizeConfirmSpec(input);
      return new Promise(resolve => {
        queue.push({ spec, resolve });
        openNext();
      });
    }

    function settle(result) {
      if (!active) return false;
      const current = active;
      active = null;
      hide();
      current.resolve(!!result);
      if (queue.length) openNext();
      return true;
    }

    function cancelAll() {
      const pending = [];
      if (active) {
        pending.push(active);
        active = null;
        hide();
      }
      while (queue.length) pending.push(queue.shift());
      for (const item of pending) item.resolve(false);
      return pending.length;
    }

    return {
      ask,
      settle,
      cancelAll,
      isOpen: () => !!active,
      current: () => (active ? active.spec : null),
      pendingCount: () => (active ? 1 : 0) + queue.length,
    };
  }

  return {
    clonePrefs,
    snapshotBookShelf,
    restoreBookShelf,
    snapshotBookMeta,
    restoreBookMeta,
    snapshotSaved,
    createUndoQueue,
    normalizeConfirmSpec,
    createConfirmManager,
  };
});
