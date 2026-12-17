const test = require('node:test');
const assert = require('node:assert/strict');
const legibility = require('../legibility.js');

function element(name, css = {}, attributes = {}, children = []) {
  const attrs = new Map(Object.entries(attributes));
  const properties = new Map();
  const el = {
    localName: name,
    textContent: 'text',
    parentElement: null,
    children,
    hasAttribute: key => attrs.has(key),
    getAttribute: key => attrs.get(key) ?? null,
    getAttributeNS: (namespace, key) => namespace === 'http://www.idpf.org/2007/ops' && key === 'type' ? attrs.get('epub:type') ?? null : null,
    setAttribute: (key, value) => attrs.set(key, String(value)),
    removeAttribute: key => attrs.delete(key),
    style: {
      getPropertyValue: key => properties.get(key)?.value || '',
      getPropertyPriority: key => properties.get(key)?.priority || '',
      setProperty: (key, value, priority = '') => properties.set(key, { value, priority }),
      removeProperty: key => properties.delete(key),
    },
    closest() {
      for (let node = this; node; node = node.parentElement) {
        if (['img', 'svg', 'video', 'audio', 'canvas', 'math', 'sup', 'sub', 'pre', 'code', 'kbd', 'samp', 'tt'].includes(node.localName)
          || (node.getAttribute('role') || '').split(/\s+/).includes('doc-noteref')) return node;
      }
      return null;
    },
    matches: () => attrs.has('data-varak-r-weight') || attrs.has('data-varak-r-size'),
    querySelectorAll(selector) {
      const all = [];
      const visit = node => { for (const child of node.children) { all.push(child); visit(child); } };
      visit(this);
      return selector === '*' ? all : all.filter(node => node.matches());
    },
    computed: { fontWeight: '400', fontSize: '20px', verticalAlign: 'baseline', ...css },
  };
  for (const child of children) child.parentElement = el;
  return el;
}

function documentWith(children) {
  const body = element('body', {}, {}, children);
  return {
    body,
    documentElement: element('html'),
    defaultView: { getComputedStyle: el => el.computed },
  };
}

test('only thin text and text below 80% of the body size are corrected', () => {
  const thin = element('p', { fontWeight: '300', fontSize: '15.9px' });
  const boundary = element('span', { fontWeight: '400', fontSize: '16px' });
  const bold = element('p', { fontWeight: '700' });
  const doc = documentWith([thin, boundary, bold]);

  assert.equal(legibility.apply(doc, { baseSize: 20, baseWeight: 700 }).fixed, 2);
  assert.equal(thin.style.getPropertyValue('font-weight'), '400');
  assert.equal(thin.style.getPropertyValue('font-size'), '17px');
  assert.equal(thin.style.getPropertyPriority('font-size'), 'important');
  assert.equal(boundary.style.getPropertyValue('font-size'), '');
  assert.equal(boundary.style.getPropertyValue('font-weight'), '');
  assert.equal(bold.style.getPropertyValue('font-weight'), '');
});

test('media, code, semantic footnote markers and raised or lowered text are untouched', () => {
  const tiny = { fontWeight: '200', fontSize: '8px' };
  const protectedNodes = [
    element('img', tiny),
    element('svg', tiny, {}, [element('span', tiny)]),
    element('sup', tiny, {}, [element('span', tiny)]),
    element('sub', tiny),
    element('code', tiny),
    element('a', tiny, { 'epub:type': 'noteref' }, [element('span', tiny)]),
    element('a', tiny, { role: 'doc-noteref' }, [element('span', tiny)]),
    element('span', { ...tiny, verticalAlign: 'super' }, {}, [element('span', tiny)]),
    element('span', { ...tiny, verticalAlign: 'sub' }, {}, [element('span', tiny)]),
  ];
  const doc = documentWith(protectedNodes);
  assert.equal(legibility.apply(doc, { baseSize: 20 }).fixed, 0);
  for (const el of doc.body.querySelectorAll('*')) {
    assert.equal(el.style.getPropertyValue('font-weight'), '');
    assert.equal(el.style.getPropertyValue('font-size'), '');
  }
});

test('size changes recompute corrections and disabling restores original inline styles', () => {
  const text = element('p', { fontWeight: '300', fontSize: '10px' });
  text.style.setProperty('font-size', '10px', 'important');
  text.style.setProperty('font-weight', '300');
  const doc = documentWith([text]);

  legibility.apply(doc, { baseSize: 20 });
  assert.equal(text.style.getPropertyValue('font-size'), '17px');
  legibility.apply(doc, { baseSize: 30 });
  assert.equal(text.style.getPropertyValue('font-size'), '25.5px');
  legibility.apply(doc, { enabled: false });
  assert.equal(text.style.getPropertyValue('font-size'), '10px');
  assert.equal(text.style.getPropertyPriority('font-size'), 'important');
  assert.equal(text.style.getPropertyValue('font-weight'), '300');
  assert.equal(text.style.getPropertyPriority('font-weight'), '');
});

test('PDF text layers and unavailable documents are ignored', () => {
  const text = element('p', { fontWeight: '100', fontSize: '5px' });
  const doc = documentWith([text]);
  doc.documentElement.setAttribute('data-ink-pdf', '');
  assert.equal(legibility.apply(doc, { baseSize: 20 }).fixed, 0);
  assert.equal(legibility.apply(null).fixed, 0);
  assert.equal(text.style.getPropertyValue('font-size'), '');
});
