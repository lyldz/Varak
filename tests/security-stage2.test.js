const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../lib/foliate/sanitize.js');

const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

// Node birim testleri için yalın, standart uyumlu DOM düğüm fabrikası
class MockNode {
  constructor(nodeType) {
    this.nodeType = nodeType;
    this.parentNode = null;
    this.childNodes = [];
  }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] || null) : null;
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  insertBefore(child, ref) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    if (!ref) { this.childNodes.push(child); return child; }
    const idx = this.childNodes.indexOf(ref);
    if (idx < 0) this.childNodes.push(child);
    else this.childNodes.splice(idx, 0, child);
    return child;
  }
  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
}

class MockPI extends MockNode {
  constructor(target, data) {
    super(7);
    this.target = target;
    this.data = data;
  }
}

class MockFragment extends MockNode {
  constructor() { super(11); }
}

class MockElement extends MockNode {
  constructor(tag, ns = S.XHTML_NS) {
    super(1);
    this.localName = tag;
    this.nodeName = tag;
    this.namespaceURI = ns;
    this._attrs = [];
    this.textContent = '';
    if (tag.toLowerCase() === 'template') this.content = new MockFragment();
  }
  get attributes() { return this._attrs.slice(); }
  setAttribute(name, value) {
    const colon = name.indexOf(':');
    const localName = colon >= 0 ? name.slice(colon + 1) : name;
    const ns = name.startsWith('xlink:') ? S.XLINK_NS : null;
    const idx = this._attrs.findIndex(a => a.name === name);
    const rec = { name, localName, namespaceURI: ns, value: String(value) };
    if (idx >= 0) this._attrs[idx] = rec;
    else this._attrs.push(rec);
  }
  setAttributeNS(ns, name, value) {
    const colon = name.indexOf(':');
    const localName = colon >= 0 ? name.slice(colon + 1) : name;
    const idx = this._attrs.findIndex(a => a.namespaceURI === ns && a.localName === localName);
    const rec = { name, localName, namespaceURI: ns, value: String(value) };
    if (idx >= 0) this._attrs[idx] = rec;
    else this._attrs.push(rec);
  }
  getAttribute(name) {
    const found = this._attrs.find(a => a.name === name);
    return found ? found.value : null;
  }
  getAttributeNS(ns, local) {
    const found = this._attrs.find(a => a.namespaceURI === ns && a.localName === local);
    return found ? found.value : null;
  }
  removeAttribute(name) {
    this._attrs = this._attrs.filter(a => a.name !== name);
  }
  removeAttributeNS(ns, local) {
    this._attrs = this._attrs.filter(a => !(a.namespaceURI === ns && a.localName === local));
  }
}

class MockDocument extends MockNode {
  constructor(rootTag = 'html', rootNs = S.XHTML_NS) {
    super(9);
    this.documentElement = this.createElementNS(rootNs, rootTag);
    this.appendChild(this.documentElement);
  }
  createElement(tag) { return new MockElement(tag, null); }
  createElementNS(ns, tag) { return new MockElement(tag, ns); }
  get head() {
    return this.documentElement.childNodes.find(n => n.nodeType === 1 && n.localName.toLowerCase() === 'head') || null;
  }
  get body() {
    return this.documentElement.childNodes.find(n => n.nodeType === 1 && n.localName.toLowerCase() === 'body') || null;
  }
}

function el(doc, tag, attrs = {}, children = [], ns = S.XHTML_NS) {
  const node = doc.createElementNS(ns, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('xlink:')) node.setAttributeNS(S.XLINK_NS, k, v);
    else if (k.startsWith('xml:')) node.setAttributeNS('http://www.w3.org/XML/1998/namespace', k, v);
    else if (k.startsWith('epub:')) node.setAttributeNS('http://www.idpf.org/2007/ops', k, v);
    else node.setAttribute(k, v);
  }
  for (const ch of children) {
    if (typeof ch === 'string') node.textContent += ch;
    else if (tag.toLowerCase() === 'template' && node.content) node.content.appendChild(ch);
    else node.appendChild(ch);
  }
  return node;
}

function collectElements(root, out = []) {
  for (const ch of root.childNodes) {
    if (ch.nodeType === 1) {
      out.push(ch);
      if (ch.content) collectElements(ch.content, out);
      collectElements(ch, out);
    }
  }
  return out;
}

test('tehlikeli öğeler, meta/link/form/animasyon ve foreignObject/template içi saldırılar temizlenir', () => {
  const doc = new MockDocument('html');
  const head = el(doc, 'head', {}, [
    el(doc, 'meta', { charset: 'utf-8' }),
    el(doc, 'meta', { name: 'viewport', content: 'width=600, height=800' }),
    el(doc, 'meta', { 'http-equiv': 'REFRESH', content: '0;url=https://evil.test' }),
    el(doc, 'meta', { 'http-equiv': 'set-cookie', content: 'a=1' }),
    el(doc, 'meta', { 'http-equiv': 'Content-Security-Policy', content: "default-src *" }),
    el(doc, 'base', { href: 'https://evil.test/' }),
    el(doc, 'link', { rel: 'import', href: 'evil.html' }),
    el(doc, 'link', { rel: 'preload', href: 'https://evil.test/x.js' }),
    el(doc, 'link', { rel: 'stylesheet', href: 'https://evil.test/evil.css' }),
    el(doc, 'link', { rel: 'stylesheet', href: 'styles/book.css' }),
    el(doc, 'script', {}, ['window.__xss = 1;']),
  ]);
  const svg = el(doc, 'svg', { viewBox: '0 0 100 100', onload: 'evil()' }, [
    el(doc, 'script', {}, ['alert(1)'], 'http://www.w3.org/2000/svg'),
    el(doc, 'handler', {}, ['alert(2)'], 'http://www.w3.org/2000/svg'),
    el(doc, 'set', { attributeName: 'href', to: 'javascript:alert(1)' }, [], 'http://www.w3.org/2000/svg'),
    el(doc, 'animate', { attributeName: 'xlink:href', values: 'https://evil.test/p.png' }, [], 'http://www.w3.org/2000/svg'),
    el(doc, 'circle', { cx: '50', cy: '50', r: '40', onclick: 'evil()' }, [], 'http://www.w3.org/2000/svg'),
    el(doc, 'foreignObject', { width: '50', height: '50' }, [
      el(doc, 'iframe', { src: 'https://evil.test/f', srcdoc: '<script>1</script>' }),
      el(doc, 'p', { onmouseover: 'evil()' }, ['Güvenli etiket']),
    ], 'http://www.w3.org/2000/svg'),
  ], 'http://www.w3.org/2000/svg');
  const body = el(doc, 'body', { background: 'https://evil.test/bg.png' }, [
    el(doc, 'script', { src: 'evil.js' }),
    el(doc, 'iframe', { src: 'https://evil.test/frame', srcdoc: '<p>x</p>' }),
    el(doc, 'object', { data: 'evil.swf' }),
    el(doc, 'embed', { src: 'evil.swf' }),
    el(doc, 'applet', { code: 'Evil.class' }),
    el(doc, 'form', { action: 'https://evil.test/steal' }, [
      el(doc, 'input', { type: 'submit', formaction: 'https://evil.test/steal2' }),
    ]),
    el(doc, 'input', { type: 'submit', formaction: 'https://evil.test/outside' }),
    el(doc, 'template', {}, [
      el(doc, 'script', {}, ['alert(9)']),
      el(doc, 'img', { src: 'https://evil.test/tpl.gif', onerror: 'evil()' }),
    ]),
    svg,
    el(doc, 'p', { id: 'p1', onclick: 'evil()', ONMOUSEENTER: 'evil2()', 'xml:onload': 'evil3()' }, ['Metin']),
  ]);
  doc.documentElement.appendChild(head);
  doc.documentElement.appendChild(body);

  S.sanitizeDocument(doc, { mediaType: 'application/xhtml+xml' });

  const all = collectElements(doc.documentElement);
  const tags = all.map(n => n.localName.toLowerCase());
  for (const bad of ['script', 'iframe', 'object', 'embed', 'applet', 'base', 'form', 'handler', 'set', 'animate']) {
    assert.ok(!tags.includes(bad), `${bad} öğesi kaldırılmış olmalı`);
  }
  // Yalnızca bizim enjekte ettiğimiz CSP meta'sı ve meşru charset/viewport meta'ları kalmalı
  const metas = head.childNodes.filter(n => n.localName === 'meta');
  assert.equal(metas.length, 3);
  assert.equal(metas[0].getAttribute('http-equiv'), 'Content-Security-Policy');
  assert.equal(metas[0].getAttribute('content'), S.BOOK_CSP);
  // Yalnızca yerel stylesheet link'i kalmalı
  const links = head.childNodes.filter(n => n.localName === 'link');
  assert.equal(links.length, 1);
  assert.equal(links[0].getAttribute('href'), 'styles/book.css');
  // Tüm öğelerde on* ve formaction/srcdoc/background kalmamalı
  for (const node of all) {
    for (const a of node.attributes) {
      assert.ok(!/^on[a-z]/i.test(a.localName), `olay niteliği kaldı: ${a.name}`);
      assert.ok(!['srcdoc', 'formaction', 'action', 'ping', 'background'].includes(a.localName.toLowerCase()), `yasak nitelik kaldı: ${a.name}`);
    }
  }
  // Meşru SVG çember ve foreignObject metni korunmalı
  assert.ok(tags.includes('circle'));
  assert.ok(all.some(n => n.localName === 'p' && n.textContent === 'Güvenli etiket'));
  assert.ok(all.some(n => n.localName === 'p' && n.getAttribute('id') === 'p1' && n.textContent === 'Metin'));
});

test('tehlikeli URL şemaları (boşluk, kontrol karakteri, büyük/küçük harf ve entity baypasları) engellenir', () => {
  const blockedAll = [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    '  \t\n  javascript:alert(1)',
    'java\tscript:alert(1)',
    'ja\nva\rscr\u0000ipt:alert(1)',
    '&#106;avascript:alert(1)',
    '&#x6a;avascript:alert(1)',
    'java&#x09;script:alert(1)',
    'javascript&colon;alert(1)',
    'vbscript:msgbox(1)',
    '  VbScRiPt:x',
    'data:text/html,<script>alert(1)</script>',
    'DATA:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
    'data:application/xhtml+xml,<html/>',
    'data:text/javascript,alert(1)',
    'data:image/svg+xml,<svg onload=alert(1)></svg>',
    'data:image/svg+xml;base64,' + Buffer.from('<svg><script>alert(1)</script></svg>').toString('base64'),
    'data:image/svg+xml,<svg><image href="https://evil.test/t.png"/></svg>',
    '//evil.test/pixel.png',
    '\\\\evil.test/pixel.png',
    'file:///etc/passwd',
    'blob:https://localhost/fake-untrusted',
  ];
  for (const url of blockedAll) {
    assert.equal(S.isAllowedResourceUrl(url), false, `kaynak engellenmeli: ${JSON.stringify(url)}`);
    assert.equal(S.isAllowedNavUrl(url), false, `gezinme engellenmeli: ${JSON.stringify(url)}`);
  }

  // Harici HTTP(S) kaynaklarda engelli, <a> gezinme bağlantısında izinli
  assert.equal(S.isAllowedResourceUrl('https://evil.test/pixel.gif'), false);
  assert.equal(S.isAllowedResourceUrl('http://evil.test/pixel.gif'), false);
  assert.equal(S.isAllowedResourceUrl('HTTPS://evil.test/a.mp3', 'media'), false);
  assert.equal(S.isAllowedNavUrl('https://example.org/kaynak'), true);
  assert.equal(S.isAllowedNavUrl('mailto:yazar@example.org'), true);

  // Yerel/gömülü kaynaklar ve güvenli data URI'lar izinli
  assert.equal(S.isAllowedResourceUrl('images/kapak.png', 'image'), true);
  assert.equal(S.isAllowedResourceUrl('../Styles/kitap.css', 'css'), true);
  assert.equal(S.isAllowedResourceUrl('#grad1', 'resource'), true);
  assert.equal(S.isAllowedResourceUrl('data:image/png;base64,iVBORw0KGgo=', 'image'), true);
  assert.equal(S.isAllowedResourceUrl('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"><circle r="5"/></svg>', 'image'), true);
  assert.equal(S.isAllowedResourceUrl('data:audio/mpeg;base64,SUQz', 'media'), true);
  assert.equal(S.isAllowedResourceUrl('data:font/woff2;base64,d09GMg==', 'css'), true);
  assert.equal(S.isAllowedResourceUrl('blob:https://localhost/abc', 'resource', { allowBlob: true }), true);
});

test('CSS temizleyici harici url(), @import, image-set(), expression() ve kaçış baypaslarını etkisizleştirir', () => {
  const dirty = [
    '@import "https://evil.test/a.css";',
    '@import url("http://evil.test/b.css") screen;',
    '@im/* gizli */port "//evil.test/c.css";',
    '@\\69mport "https://evil.test/d.css";',
    '@import "styles/local.css";',
    'body { background: url(https://evil.test/track.gif) no-repeat; color: #222; }',
    '.a { background-image: \\75rl("http://evil.test/escape.png"); }',
    '.b { width: ex/* */pression(alert(1)); height: \\65xpression(alert(2)); }',
    '.c { behavior: url(evil.htc); -moz-binding: url("https://evil.test/xbl.xml#x"); margin: 1em; }',
    '.d { background: url(javascript:alert(1)); }',
    '.e { background-image: image-set(url("images/ok.png") 1x, "https://evil.test/2x.png" 2x); }',
    '@font-face { font-family: "Kitap"; src: url("../fonts/kitap.woff2") format("woff2"); }',
    '.f { clip-path: url(#clip1); content: "\\2014"; background: url("data:image/png;base64,iVBOR"); }',
  ].join('\n');

  const clean = S.sanitizeCSS(dirty);
  assert.doesNotMatch(clean, /evil\.test/i);
  assert.doesNotMatch(clean, /expression\s*\(/i);
  assert.doesNotMatch(clean, /javascript\s*:/i);
  assert.doesNotMatch(clean, /behavior\s*:/i);
  assert.doesNotMatch(clean, /-moz-binding/i);
  // Meşru yerel CSS kuralları korunmalı
  assert.match(clean, /@import "styles\/local\.css";/);
  assert.match(clean, /color:\s*#222/);
  assert.match(clean, /margin:\s*1em/);
  assert.match(clean, /url\("images\/ok\.png"\)/);
  assert.match(clean, /url\("\.\.\/fonts\/kitap\.woff2"\)/);
  assert.match(clean, /url\(#clip1\)/);
  assert.match(clean, /content:\s*"\\2014"/);
  assert.match(clean, /data:image\/png;base64,iVBOR/);
});

test('dış ağ politikası: harici medya/görsel/srcset/xml-stylesheet engellenir, yerel ve ana CSP korunur', () => {
  const doc = new MockDocument('html');
  doc.insertBefore(new MockPI('xml-stylesheet', 'type="text/css" href="https://evil.test/pi.css"'), doc.documentElement);
  doc.insertBefore(new MockPI('xml-stylesheet', 'type="text/xsl" href="local.xsl"'), doc.documentElement);
  doc.insertBefore(new MockPI('xml-stylesheet', 'type="text/css" href="styles/local.css"'), doc.documentElement);

  const head = el(doc, 'head');
  const body = el(doc, 'body', {}, [
    el(doc, 'img', { id: 'extImg', src: 'https://evil.test/pixel.gif', srcset: 'https://evil.test/1x.png 1x, images/local.png 2x' }),
    el(doc, 'img', { id: 'locImg', src: 'images/photo.jpg' }),
    el(doc, 'img', { id: 'dataImg', src: 'data:image/png;base64,iVBORw0KGgo=' }),
    el(doc, 'audio', { id: 'extAud', src: 'http://evil.test/track.mp3' }),
    el(doc, 'video', { id: 'extVid', src: '//evil.test/v.mp4', poster: 'https://evil.test/p.jpg' }, [
      el(doc, 'source', { id: 'extSrc', src: 'https://evil.test/s.webm' }),
      el(doc, 'source', { id: 'locSrc', src: 'media/clip.mp4' }),
    ]),
    el(doc, 'a', { id: 'pingLink', href: 'https://example.org', ping: 'https://evil.test/ping' }, ['Bağlantı']),
    el(doc, 'svg', { viewBox: '0 0 10 10' }, [
      el(doc, 'image', { id: 'extSvgImg', 'xlink:href': 'https://evil.test/svg.png' }, [], 'http://www.w3.org/2000/svg'),
      el(doc, 'image', { id: 'locSvgImg', 'xlink:href': 'images/cover.jpg' }, [], 'http://www.w3.org/2000/svg'),
      el(doc, 'use', { id: 'extUse', 'xlink:href': 'https://evil.test/defs.svg#a' }, [], 'http://www.w3.org/2000/svg'),
      el(doc, 'use', { id: 'locUse', 'xlink:href': '#localSym' }, [], 'http://www.w3.org/2000/svg'),
    ], 'http://www.w3.org/2000/svg'),
  ]);
  doc.documentElement.appendChild(head);
  doc.documentElement.appendChild(body);

  S.sanitizeDocument(doc, { mediaType: 'application/xhtml+xml' });

  // ProcessingInstruction: yalnızca güvenli yerel CSS PI kalmalı
  const pis = doc.childNodes.filter(n => n.nodeType === 7);
  assert.equal(pis.length, 1);
  assert.match(pis[0].data, /styles\/local\.css/);

  const byId = id => collectElements(doc.documentElement).find(n => n.getAttribute('id') === id);
  assert.equal(byId('extImg').getAttribute('src'), null);
  assert.equal(byId('extImg').getAttribute('srcset'), 'images/local.png 2x');
  assert.equal(byId('locImg').getAttribute('src'), 'images/photo.jpg');
  assert.equal(byId('dataImg').getAttribute('src'), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(byId('extAud').getAttribute('src'), null);
  assert.equal(byId('extVid').getAttribute('src'), null);
  assert.equal(byId('extVid').getAttribute('poster'), null);
  assert.equal(byId('extSrc').getAttribute('src'), null);
  assert.equal(byId('locSrc').getAttribute('src'), 'media/clip.mp4');
  assert.equal(byId('pingLink').getAttribute('ping'), null);
  assert.equal(byId('pingLink').getAttribute('href'), 'https://example.org');
  assert.equal(byId('extSvgImg').getAttributeNS(S.XLINK_NS, 'href'), null);
  assert.equal(byId('locSvgImg').getAttributeNS(S.XLINK_NS, 'href'), 'images/cover.jpg');
  assert.equal(byId('extUse').getAttributeNS(S.XLINK_NS, 'href'), null);
  assert.equal(byId('locUse').getAttributeNS(S.XLINK_NS, 'href'), '#localSym');

  // Ana uygulama CSP'si: img-src *, media-src *, connect-src * korunmalı ve blob: stylesheet izinli olmalı
  const html = read('index.html');
  const meta = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/i);
  assert.ok(meta);
  assert.match(meta[1], /img-src \* data: blob:/);
  assert.match(meta[1], /media-src \* data: blob:/);
  assert.match(meta[1], /connect-src \* data: blob:/);
  assert.match(meta[1], /style-src 'self' 'unsafe-inline' blob:/);
  assert.match(meta[1], /script-src 'self';/);
});

test('regresyon: normal kitap metni, CFI çocuk indeksleri, dipnot, SVG kapak ve MathML korunur', () => {
  const doc = new MockDocument('html');
  const head = el(doc, 'head', {}, [
    el(doc, 'title', {}, ['Bölüm 1']),
    el(doc, 'link', { rel: 'stylesheet', href: '../Styles/main.css' }),
    el(doc, 'style', {}, ['p { text-indent: 1.5em; }']),
  ]);
  const p1 = el(doc, 'p', { id: 'ilk-paragraf', style: 'text-indent: 1.2em' }, ['Birinci paragraf ']);
  const noteLink = el(doc, 'a', { 'epub:type': 'noteref', href: '#fn1' }, ['1']);
  p1.appendChild(noteLink);
  const p2 = el(doc, 'p', { id: 'ikinci' }, [
    el(doc, 'a', { href: 'ch2.xhtml#baslik' }, ['İkinci bölüm']),
  ]);
  const aside = el(doc, 'aside', { id: 'fn1', 'epub:type': 'footnote' }, ['Dipnot açıklaması.']);
  const math = el(doc, 'math', {}, [
    el(doc, 'mi', {}, ['E'], 'http://www.w3.org/1998/Math/MathML'),
    el(doc, 'mo', {}, ['='], 'http://www.w3.org/1998/Math/MathML'),
    el(doc, 'mi', {}, ['mc²'], 'http://www.w3.org/1998/Math/MathML'),
  ], 'http://www.w3.org/1998/Math/MathML');
  const body = el(doc, 'body', {}, [p1, p2, aside, math]);
  doc.documentElement.appendChild(head);
  doc.documentElement.appendChild(body);

  const beforeBodyChildren = body.childNodes.slice();
  const stats = S.sanitizeDocument(doc, { mediaType: 'application/xhtml+xml' });

  assert.equal(stats.removedElements, 0);
  assert.equal(stats.cspInjected, true);
  // body çocuk sırası (CFI hedefleri) birebir aynı kalmalı
  assert.deepEqual(body.childNodes, beforeBodyChildren);
  assert.equal(p1.getAttribute('id'), 'ilk-paragraf');
  assert.equal(p1.getAttribute('style'), 'text-indent: 1.2em');
  assert.equal(noteLink.getAttribute('href'), '#fn1');
  assert.equal(p2.childNodes[0].getAttribute('href'), 'ch2.xhtml#baslik');
  assert.equal(aside.getAttribute('id'), 'fn1');
  assert.equal(math.childNodes.length, 3);
  // Tekil SVG belgesine <meta> enjekte edilmemeli
  const svgDoc = new MockDocument('svg', 'http://www.w3.org/2000/svg');
  svgDoc.documentElement.appendChild(el(svgDoc, 'image', { 'xlink:href': 'images/cover.jpg' }, [], 'http://www.w3.org/2000/svg'));
  const svgStats = S.sanitizeDocument(svgDoc, { mediaType: 'image/svg+xml' });
  assert.equal(svgStats.cspInjected, false);
  assert.equal(svgDoc.documentElement.childNodes[0].getAttributeNS(S.XLINK_NS, 'href'), 'images/cover.jpg');
});

test('epub.js sanitize.js entegrasyonu: betik yükleme kapalı, loadReplaced ve replaceCSS temizlenir', () => {
  const epub = read('lib/foliate/epub.js');
  assert.match(epub, /import '\.\/sanitize\.js'/);
  assert.match(epub, /if \(isScript\) return null/);
  assert.match(epub, /Sanitize\.sanitizeDocument\(doc, \{ mediaType: item\.mediaType, injectCsp: false \}\)/);
  assert.match(epub, /Sanitize\.injectBookCSP\(doc, item\.mediaType\)/);
  assert.match(epub, /Sanitize\.sanitizeCSS\(str\)/);
  assert.doesNotMatch(epub, /TODO: replace inline scripts/);
});

test('Android VarakNative daraltması: WebViewCompat WebMessageListener, köken ve ana çerçeve kontrolleri mevcut', () => {
  const java = read('android/app/src/main/java/io/github/lyldz/varak/MainActivity.java');
  assert.match(java, /import androidx\.webkit\.WebViewCompat;/);
  assert.match(java, /import androidx\.webkit\.WebViewFeature;/);
  assert.match(java, /WebViewCompat\.addWebMessageListener\(\s*wv,\s*"VarakSecrets",\s*trustedOrigins,/);
  assert.match(java, /if \(!isMainFrame \|\| replyProxy == null\) return;/);
  assert.match(java, /trustedOrigins\.contains\(origin\)/);
  assert.match(java, /WebViewCompat\.addDocumentStartJavaScript\(wv, SUBFRAME_GUARD_JS, trustedOrigins\)/);
  assert.match(java, /if \(webMessageSecretsActive\) return null;/);
  assert.match(java, /if \(webMessageSecretsActive\) return false;/);
  assert.match(java, /legacySecretsClaimed\.compareAndSet\(false, true\)/);
  assert.match(java, /resp\.put\("ok", secrets != null\)/);
  assert.match(java, /isMainFrameTrusted\(\)/);

  const gradle = read('android/app/build.gradle');
  assert.match(gradle, /androidx\.webkit:webkit:\$androidxWebkitVersion/);
});

test('app.js VarakSecrets (WebMessageListener) kanalı üzerinden şifreleri okur, yazar ve başarısızlıkta sessionStorage kullanır', async () => {
  const src = read('app.js');
  const block = src.slice(src.indexOf("const conn = loadJ('varak.conn'"), src.indexOf('let deviceId'));
  const mem = init => {
    const m = new Map(Object.entries(init));
    return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
  };

  // Senaryo 1: Başarılı WebMessageListener get + loreToken temizliği + set
  const localStorage1 = mem({ 'varak.conn': JSON.stringify({ opds: 'https://o', lore: 'https://eski' }) });
  const sessionStorage1 = mem({});
  let storedPayload = JSON.stringify({ opdsPass: 'gizli1', geminiKey: 'gk1', loreToken: 'eskiTok' });
  const listeners1 = [];
  const window1 = {
    VarakNative: { getSecrets: () => '{}', setSecrets: () => false },
    VarakSecrets: {
      addEventListener: (ev, fn) => { if (ev === 'message') listeners1.push(fn); },
      postMessage: raw => {
        const req = JSON.parse(raw);
        let resp;
        if (req.op === 'get') resp = { id: req.id, ok: true, data: storedPayload };
        else if (req.op === 'set') { storedPayload = req.data; resp = { id: req.id, ok: true }; }
        queueMicrotask(() => listeners1.forEach(fn => fn({ data: JSON.stringify(resp) })));
      },
    },
  };
  const loadJ1 = (k, d) => ({ ...d, ...JSON.parse(localStorage1.getItem(k) || '{}') });
  const res1 = new Function('loadJ', 'localStorage', 'sessionStorage', 'window', block + '\nreturn { conn, saveConn, _secretsReady };')(loadJ1, localStorage1, sessionStorage1, window1);
  await res1._secretsReady;
  await new Promise(r => setTimeout(r, 10));
  assert.equal(res1.conn.opdsPass, 'gizli1');
  assert.equal(res1.conn.geminiKey, 'gk1');
  assert.doesNotMatch(localStorage1.getItem('varak.conn'), /gizli1|gk1|lore/);
  assert.deepEqual(JSON.parse(storedPayload), { opdsPass: 'gizli1', syncPass: '', pdfPass: '', geminiKey: 'gk1', askCode: '' });

  // Senaryo 2: WebMessageListener set başarısız olursa parola localStorage yerine sessionStorage'a düşer
  const localStorage2 = mem({ 'varak.conn': JSON.stringify({ opds: 'https://o' }) });
  const sessionStorage2 = mem({});
  const listeners2 = [];
  const window2 = {
    VarakSecrets: {
      addEventListener: (ev, fn) => { if (ev === 'message') listeners2.push(fn); },
      postMessage: raw => {
        const req = JSON.parse(raw);
        const resp = req.op === 'get' ? { id: req.id, ok: true, data: '{}' } : { id: req.id, ok: false };
        queueMicrotask(() => listeners2.forEach(fn => fn({ data: JSON.stringify(resp) })));
      },
    },
  };
  const loadJ2 = (k, d) => ({ ...d, ...JSON.parse(localStorage2.getItem(k) || '{}') });
  const res2 = new Function('loadJ', 'localStorage', 'sessionStorage', 'window', block + '\nreturn { conn, saveConn, _secretsReady };')(loadJ2, localStorage2, sessionStorage2, window2);
  await res2._secretsReady;
  res2.conn.opdsPass = 'p-fail';
  res2.conn.geminiKey = 'g-fail';
  res2.saveConn();
  await new Promise(r => setTimeout(r, 10));
  assert.doesNotMatch(localStorage2.getItem('varak.conn'), /p-fail|g-fail/);
  assert.equal(sessionStorage2.getItem('varak.opdsPass'), 'p-fail');
  assert.equal(sessionStorage2.getItem('varak.geminiKey'), 'g-fail');
});

test('sanitize.js SW SHELL, paketleme ve CI listelerinde; SW CACHE sürümle eşleşir', () => {
  const sw = read('sw.js');
  const ver = JSON.parse(read('version.json')).version;
  assert.match(sw, new RegExp(`const CACHE = 'varak-v${ver.replace(/\./g, '-')}-pwa[1-9][0-9]*';`));
  assert.match(sw, /'lib\/foliate\/sanitize\.js'/);
  assert.match(read('scripts/build-www.js'), /fs\.cpSync\(path\.join\(root, d\)/);
  assert.match(read('.github/workflows/android.yml'), /'lib\/\*\*'/);
  assert.match(read('package.json'), /tests\/security-stage2\.test\.js/);
});
