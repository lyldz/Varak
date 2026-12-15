const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PI = require('../paper-ink-core.js');

const ROOT = path.join(__dirname, '..');

test('paper texture defaults to inactive when none or unknown', () => {
  for (const kind of ['none', '', null, undefined, 'bogus']) {
    const st = PI.buildPaperStyle({ kind, dark: false, bg: '#f7f4ed' });
    assert.equal(st.active, false);
    assert.equal(st.backgroundImage, 'none');
  }
});

test('all paper texture presets produce light, dark, black, and bw layers', () => {
  const activeKinds = PI.PAPER_KINDS.filter(k => k !== 'none');
  assert.deepEqual(activeKinds, ['felt', 'laid', 'fiber', 'grain', 'dusk']);
  for (const kind of activeKinds) {
    const light = PI.buildPaperStyle({ kind, dark: false, bg: '#f7f4ed', bw: false });
    const dark = PI.buildPaperStyle({ kind, dark: true, bg: '#1c1b19', bw: false });
    const black = PI.buildPaperStyle({ kind, dark: true, bg: '#000000', bw: false });
    const bw = PI.buildPaperStyle({ kind, dark: false, bg: '#e8e7e2', bw: true });
    for (const s of [light, dark, black, bw]) {
      assert.equal(s.active, true, `${kind} should be active`);
      assert.ok(s.backgroundImage && s.backgroundImage !== 'none', `${kind} needs backgroundImage`);
      assert.ok(s.backgroundSize, `${kind} needs backgroundSize`);
      assert.ok(s.backgroundRepeat, `${kind} needs backgroundRepeat`);
    }
    assert.notEqual(light.backgroundImage, dark.backgroundImage, `${kind} light/dark should differ`);
    if (kind === 'dusk') {
      assert.doesNotMatch(light.backgroundImage, /feTurbulence/, 'dusk should be pure gradient without noise');
    }
  }
});

test('ink filter scales with font size and respects lean WebView / bw optimizations', () => {
  assert.equal(PI.buildInkFilterMarkup({ kind: 'none', fontSize: 20 }), '');
  assert.equal(PI.buildInkFilterMarkup({ kind: 'press', fontSize: 20, strength: 0 }), '');

  const small = PI.buildInkFilterMarkup({ kind: 'press', fontSize: 16.5, dark: false, strength: 60, lean: false });
  const large = PI.buildInkFilterMarkup({ kind: 'press', fontSize: 33, dark: false, strength: 60, lean: false });
  assert.match(small, /<filter id="varak-ink-filter"/);
  assert.match(small, /baseFrequency="0\.9"/);
  assert.match(small, /scale="0\.32"/);
  assert.match(small, /numOctaves="2"/);
  assert.match(small, /flood-color="#fffdf5"/);
  // 2x font size -> half frequency, double displacement scale
  assert.match(large, /baseFrequency="0\.45"/);
  assert.match(large, /scale="0\.64"/);

  // Lean mode (Android WebView / E-Ink / bw) reduces fractalNoise octaves to 1
  const lean = PI.buildInkFilterMarkup({ kind: 'press', fontSize: 16.5, dark: false, strength: 60, lean: true });
  assert.doesNotMatch(lean, /numOctaves="2"/);
  assert.match(lean, /numOctaves="1"/);

  // Carbon cool tint skipped in bw mode
  const carbonColor = PI.buildInkFilterMarkup({ kind: 'carbon', fontSize: 20, dark: false, bw: false });
  const carbonBw = PI.buildInkFilterMarkup({ kind: 'carbon', fontSize: 20, dark: false, bw: true });
  assert.match(carbonColor, /result="out0"/);
  assert.doesNotMatch(carbonBw, /result="out0"/);

  // Dark page finishes: carved for press, specked for aged
  const darkPress = PI.buildInkFilterMarkup({ kind: 'press', fontSize: 20, dark: true, strength: 60 });
  const darkAged = PI.buildInkFilterMarkup({ kind: 'aged', fontSize: 20, dark: true, strength: 60 });
  assert.match(darkPress, /result="edge"/);
  assert.match(darkAged, /result="core"/);
});

test('readableOpacity preserves WCAG 4.5:1 contrast', () => {
  // High contrast cream + dark charcoal keeps slight carbon softening
  const ok = PI.readableOpacity('#2b2a27', '#f7f4ed', 0.9);
  assert.equal(ok, 0.9);
  // Lower contrast pair gets raised toward 1.0
  const raised = PI.readableOpacity('#757575', '#ffffff', 0.8);
  assert.ok(raised > 0.8, `expected raised opacity > 0.8, got ${raised}`);
});

test('buildInkContentCSS never filters body directly and excludes skip-marked blocks', () => {
  assert.equal(PI.buildInkContentCSS({ kind: 'none', fg: '#2b2a27', bg: '#f7f4ed' }), '');
  const css = PI.buildInkContentCSS({ kind: 'carbon', fg: '#2b2a27', bg: '#f7f4ed', dark: false, strength: 60 });
  assert.match(css, /filter:url\(#varak-ink-filter\)/);
  assert.match(css, /body p:not\(\[data-varak-ink-skip\]\)/);
  assert.match(css, /body \[data-varak-ink-el="1"\]:not\(\[data-varak-ink-skip\]\)/);
  // Ensure body itself is not directly filtered (prevents multi-column GPU clipping in foliate-js)
  assert.doesNotMatch(css, /(?:^|[,}\s])body\s*\{/);
});

test('applyInkToDoc injects non-display:none SVG, marks media/nested skips, caches, and cleans up', () => {
  function makeEl(tag, children = [], text = '') {
    const attrs = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      childNodes: text ? [{ nodeType: 3, nodeValue: text }, ...children] : [...children],
      parentNode: null,
      style: {},
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      querySelector(sel) {
        const tags = sel.split(',').map(s => s.trim().toUpperCase());
        const walk = node => {
          for (const c of node.childNodes || []) {
            if (c.nodeType !== 1) continue;
            if (tags.includes(c.tagName)) return c;
            const deep = walk(c);
            if (deep) return deep;
          }
          return null;
        };
        return walk(el);
      },
    };
    for (const c of children) c.parentNode = el;
    return el;
  }

  const pText = makeEl('p', [], 'Normal paragraf');
  const img = makeEl('img');
  const pMedia = makeEl('p', [img]);
  const innerP = makeEl('p', [], 'Alıntı içi');
  const bq = makeEl('blockquote', [innerP]);
  const leafDiv = makeEl('div', [], 'Div metni');
  const wrapDiv = makeEl('div', [pText, pMedia, bq, leafDiv]);
  const all = [wrapDiv, pText, pMedia, img, bq, innerP, leafDiv];

  let injected = null;
  const body = {
    firstChild: wrapDiv,
    insertBefore(node) { injected = node; node.parentNode = body; },
    removeChild(node) { if (injected === node) injected = null; },
    querySelectorAll(sel) {
      if (sel.startsWith('[')) {
        const attr = sel.slice(1, -1);
        return all.filter(e => e.hasAttribute(attr));
      }
      const tags = sel.split(',').map(s => s.trim().toUpperCase());
      return all.filter(e => tags.includes(e.tagName));
    },
  };
  const doc = {
    body,
    getElementById(id) { return injected && injected.getAttribute('id') === id ? injected : null; },
    createElementNS(_ns, tag) { return makeEl(tag); },
  };

  const r1 = PI.applyInkToDoc(doc, { kind: 'press', fontSize: 20, dark: false, strength: 60 });
  assert.equal(r1.active, true);
  assert.equal(r1.cached, false);
  assert.ok(injected, 'SVG filter host should be injected');
  assert.doesNotMatch(injected.getAttribute('style') || '', /display\s*:\s*none/i);
  assert.equal(pText.hasAttribute(PI.INK_SKIP_ATTR), false);
  assert.equal(pMedia.getAttribute(PI.INK_SKIP_ATTR), '1');
  assert.equal(bq.getAttribute(PI.INK_SKIP_ATTR), '1');
  assert.equal(innerP.hasAttribute(PI.INK_SKIP_ATTR), false);
  assert.equal(leafDiv.getAttribute(PI.INK_EL_ATTR), '1');
  assert.equal(wrapDiv.hasAttribute(PI.INK_EL_ATTR), false);

  // Second call with identical params hits cache
  const r2 = PI.applyInkToDoc(doc, { kind: 'press', fontSize: 20, dark: false, strength: 60 });
  assert.equal(r2.cached, true);

  // Turning off removes SVG and all marker attributes cleanly
  const r3 = PI.applyInkToDoc(doc, { kind: 'none', fontSize: 20, dark: false, strength: 60 });
  assert.equal(r3.active, false);
  assert.equal(injected, null);
  assert.equal(pMedia.hasAttribute(PI.INK_SKIP_ATTR), false);
  assert.equal(leafDiv.hasAttribute(PI.INK_EL_ATTR), false);
});

test('paper-ink-core.js is registered in index.html, build-www.js, sw.js, and android.yml', () => {
  const checks = [
    ['index.html', /paper-ink-core\.js/],
    ['scripts/build-www.js', /'paper-ink-core\.js'/],
    ['sw.js', /'paper-ink-core\.js'/],
    ['.github/workflows/android.yml', /'paper-ink-core\.js'/],
    ['README.md', /Sadsnake1\/libri/],
    ['THIRD_PARTY_NOTICES.md', /Sadsnake1\/libri/],
  ];
  for (const [rel, re] of checks) {
    const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(txt, re, `${rel} must reference paper-ink-core / attribution`);
  }
});
