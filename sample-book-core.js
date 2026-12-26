/* İlk açılışta "Örnek kitapla dene" akışı için saf mantık (UMD, Node testli):
   - Örnek kitap tespiti (isSample: true / sample: true)
   - Kalıcı reddetme / bir daha önermeme tercihi (localStorage varak.sampleDismissed;
     cihaz içi tercihtir, JSON yedeğine girmez ve "Tüm verimi sil" ile temizlenir)
   - Boş kitaplıkta öneri kararı
   - Senkron / BookOrbit yalıtım yardımcıları */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakSampleBook = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const ASSET_PATH = 'assets/sample-tr.epub';
  const FILENAME = 'varak-ornek-kitap.epub';
  const DISMISSED_KEY = 'varak.sampleDismissed';
  const BADGE_LABEL = 'Örnek';
  const MAX_BYTES = 30 * 1024;

  function isSampleBook(book) {
    return Boolean(book && typeof book === 'object' && (book.isSample === true || book.sample === true));
  }

  function markSampleRecord(record) {
    if (!record || typeof record !== 'object') return { isSample: true };
    return { ...record, isSample: true };
  }

  function isDismissed(storage) {
    if (!storage || typeof storage.getItem !== 'function') return false;
    try {
      return storage.getItem(DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  }

  function markDismissed(storage) {
    if (!storage || typeof storage.setItem !== 'function') return false;
    try {
      storage.setItem(DISMISSED_KEY, '1');
      return true;
    } catch {
      return false;
    }
  }

  function shouldOfferSample({ books, storage, pendingSampleDelete = false } = {}) {
    if (pendingSampleDelete) return false;
    if (Array.isArray(books) && books.length > 0) return false;
    return !isDismissed(storage);
  }

  function canSyncBook(book) {
    return !isSampleBook(book);
  }

  function filterSyncableBooks(books) {
    return (Array.isArray(books) ? books : []).filter(canSyncBook);
  }

  return {
    ASSET_PATH,
    FILENAME,
    DISMISSED_KEY,
    BADGE_LABEL,
    MAX_BYTES,
    isSampleBook,
    markSampleRecord,
    isDismissed,
    markDismissed,
    shouldOfferSample,
    canSyncBook,
    filterSyncableBooks,
  };
});
