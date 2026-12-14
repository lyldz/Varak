(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VarakParagraphFocus = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const BLOCKS = 'p, li, blockquote, h1, h2, h3, h4, h5, h6, dd, dt, figcaption';
  const DIMS = { light: 0.62, medium: 0.42, strong: 0.26 };
  const states = new WeakMap();

  function getStyle(doc) {
    let style = doc.getElementById('varakParagraphFocusStyle');
    if (!style) {
      style = doc.createElement('style');
      style.id = 'varakParagraphFocusStyle';
      doc.head.append(style);
    }
    return style;
  }

  function visibleBlocks(doc) {
    const win = doc.defaultView;
    if (!win || !doc.body) return [];
    const candidates = [...doc.body.querySelectorAll(BLOCKS)].filter(el => {
      if (!el.textContent || !el.textContent.trim() || el.closest('svg, math, sup, sub, pre, code, kbd, samp, tt')) return false;
      const style = win.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.right > 0 && r.left < win.innerWidth && r.bottom > 0 && r.top < win.innerHeight;
    });
    // A list item can wrap a paragraph; muting both would multiply opacity.
    return candidates.filter(el => !el.querySelector(BLOCKS));
  }

  function paint(doc, blocks, active, dim) {
    const opacity = DIMS[dim] || DIMS.medium;
    getStyle(doc).textContent = `[data-varak-paragraph-muted]{opacity:${opacity}!important;transition:opacity .12s linear}`;
    for (const el of doc.body.querySelectorAll('[data-varak-paragraph-muted], [data-varak-paragraph-active]')) {
      el.removeAttribute('data-varak-paragraph-muted');
      el.removeAttribute('data-varak-paragraph-active');
    }
    for (const el of blocks) el.setAttribute(el === active ? 'data-varak-paragraph-active' : 'data-varak-paragraph-muted', '');
  }

  function clear(doc) {
    if (!doc || !doc.body) return;
    for (const el of doc.body.querySelectorAll('[data-varak-paragraph-muted], [data-varak-paragraph-active]')) {
      el.removeAttribute('data-varak-paragraph-muted');
      el.removeAttribute('data-varak-paragraph-active');
    }
    doc.getElementById('varakParagraphFocusStyle')?.remove();
    states.delete(doc);
  }

  function sync(doc, enabled, dim = 'medium') {
    if (!doc || !doc.body) return;
    if (!enabled || doc.documentElement.hasAttribute('data-ink-pdf')) { clear(doc); return; }
    const blocks = visibleBlocks(doc);
    if (!blocks.length) { clear(doc); return; }
    const prev = states.get(doc);
    const active = prev && blocks.includes(prev.active) ? prev.active : blocks[0];
    states.set(doc, { blocks, active, dim });
    paint(doc, blocks, active, dim);
  }

  function focusFirstVisible(doc, dim = 'medium') {
    if (!doc || !doc.body || doc.documentElement.hasAttribute('data-ink-pdf')) return false;
    const blocks = visibleBlocks(doc);
    if (!blocks.length) return false;
    states.set(doc, { blocks, active: blocks[0], dim });
    paint(doc, blocks, blocks[0], dim);
    return true;
  }

  function focusAt(doc, target, dim = 'medium') {
    if (!doc || !doc.body || doc.documentElement.hasAttribute('data-ink-pdf') || !target || !target.closest) return false;
    const block = target.closest(BLOCKS);
    const blocks = visibleBlocks(doc);
    if (!block || !blocks.includes(block)) return false;
    const prev = states.get(doc);
    if (prev && prev.active === block && blocks.indexOf(block) === blocks.length - 1) return 'next';
    states.set(doc, { blocks, active: block, dim });
    paint(doc, blocks, block, dim);
    return true;
  }

  return { sync, clear, focusFirstVisible, focusAt };
});
