// Readability guard adapted for Varak from Bihruze/murekkep v1.0.3 (MIT).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VarakLegibility = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const SELECTOR = '[data-varak-r-weight], [data-varak-r-size]';
  const SKIP_SELECTOR = 'img, svg, video, audio, canvas, math, sup, sub, pre, code, kbd, samp, tt, [role~="doc-noteref"]';
  const SIZE_TAGS = new Set(['p', 'div', 'li', 'span', 'blockquote', 'td', 'dd']);

  function restore(doc) {
    if (!doc || !doc.body) return;
    const marked = [...doc.body.querySelectorAll(SELECTOR)];
    if (doc.body.matches(SELECTOR)) marked.unshift(doc.body);
    for (const el of marked) {
      for (const [property, key] of [['font-weight', 'weight'], ['font-size', 'size']]) {
        if (!el.hasAttribute(`data-varak-r-${key}`)) continue;
        const value = el.getAttribute(`data-varak-o-${key}`) || '';
        const priority = el.getAttribute(`data-varak-p-${key}`) || '';
        if (value) el.style.setProperty(property, value, priority);
        else el.style.removeProperty(property);
        el.removeAttribute(`data-varak-r-${key}`);
        el.removeAttribute(`data-varak-o-${key}`);
        el.removeAttribute(`data-varak-p-${key}`);
      }
    }
  }

  function override(el, property, key, value) {
    const flag = `data-varak-r-${key}`;
    if (!el.hasAttribute(flag)) {
      el.setAttribute(`data-varak-o-${key}`, el.style.getPropertyValue(property));
      el.setAttribute(`data-varak-p-${key}`, el.style.getPropertyPriority(property));
    }
    el.setAttribute(flag, '1');
    el.style.setProperty(property, value, 'important');
  }

  function apply(doc, options = {}) {
    if (!doc || !doc.body) return { fixed: 0 };
    restore(doc);
    if (options.enabled === false || doc.documentElement.hasAttribute('data-ink-pdf')) return { fixed: 0 };
    const win = doc.defaultView;
    if (!win || !win.getComputedStyle) return { fixed: 0 };

    const baseSize = Number(options.baseSize) || parseFloat(win.getComputedStyle(doc.body).fontSize) || 16;
    let fixed = 0;
    for (const el of [doc.body, ...doc.body.querySelectorAll('*')]) {
      const name = el.localName;
      if (el.closest(SKIP_SELECTOR)) continue;
      if (!el.textContent || !el.textContent.trim()) continue;
      const style = win.getComputedStyle(el);
      let raised = false;
      for (let parent = el; parent && parent !== doc.body; parent = parent.parentElement) {
        const type = parent.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || parent.getAttribute('epub:type') || '';
        if (type.split(/\s+/).includes('noteref')) { raised = true; break; }
        const align = parent === el ? style.verticalAlign : win.getComputedStyle(parent).verticalAlign;
        if (align === 'super' || align === 'sub') { raised = true; break; }
      }
      if (raised) continue;
      const weight = parseInt(style.fontWeight, 10);
      if (Number.isFinite(weight) && weight < 400) {
        override(el, 'font-weight', 'weight', '400');
        fixed++;
      }
      if (!SIZE_TAGS.has(name) || style.verticalAlign !== 'baseline') continue;
      const size = parseFloat(style.fontSize);
      if (size && size < baseSize * 0.8) {
        override(el, 'font-size', 'size', `${Math.round(baseSize * 0.85 * 100) / 100}px`);
        fixed++;
      }
    }
    return { fixed };
  }

  return { apply, restore };
});
