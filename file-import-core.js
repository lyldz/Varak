/* Dosya seçiminde kitap formatlarını ayırır ve PDF işlerini sırayla çalıştırır. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakFileImport = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  function classify(files) {
    const result = { epubs: [], pdfs: [], unsupported: [] };
    for (const file of files || []) {
      const name = String(file && file.name || '');
      const type = String(file && file.type || '').toLowerCase();
      if (/\.pdf$/i.test(name) || type === 'application/pdf') result.pdfs.push(file);
      else if (/\.epub$/i.test(name) || type.includes('epub')) result.epubs.push(file);
      else result.unsupported.push(file);
    }
    return result;
  }

  async function runSequential(items, process) {
    const results = [];
    for (let i = 0; i < items.length; i++) {
      const result = await process(items[i], i);
      const status = typeof result === 'string' ? result : result && result.status;
      results.push(result);
      if (status === 'cancelled' || status === 'needs-action' || status === 'busy') {
        return { results, remaining: items.slice(i + 1), stopped: status };
      }
    }
    return { results, remaining: [], stopped: '' };
  }

  return { classify, runSequential };
});
