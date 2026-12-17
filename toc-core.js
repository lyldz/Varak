(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakTocCore = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const flattenToc = (items, d = 0) => (items || []).flatMap(i => [{ label: (i.label || '').trim(), href: i.href || '', d }, ...flattenToc(i.subitems || [], d + 1)]);

  return { flattenToc };
});
