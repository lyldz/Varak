/* EPUB aktif içerik temizleyici ve kitap düzeyi dış ağ politikası.
   Özgün uygulama — üçüncü parti temizleyici kodu içermez.
   Tarayıcıda `import './sanitize.js'` ile globalThis.VarakSanitize,
   Node testlerinde require() ile aynı API döner. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VarakSanitize = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const XHTML_NS = 'http://www.w3.org/1999/xhtml';
  const XLINK_NS = 'http://www.w3.org/1999/xlink';

  // Kitap iframe belgesine gömülen dar CSP:
  // - Kitap içi betik, çerçeve, nesne, form gönderimi ve dış ağ tamamen kapalı.
  // - font-src 'self' korunur: Varak'ın gömülü katalog yazı tipleri (fonts/catalog/*)
  //   ve kullanıcı fontları (blob:) ile kitap içi gömülü fontlar (blob:/data:) çalışır.
  // - style-src 'unsafe-inline' blob: data: kitabın meşru stilleri ve okuyucu contentCSS içindir.
  const BOOK_CSP = [
    "default-src 'none'",
    "script-src 'none'",
    "style-src 'unsafe-inline' blob: data:",
    "img-src blob: data:",
    "font-src 'self' blob: data:",
    "media-src blob: data:",
    "connect-src 'none'",
    "object-src 'none'",
    "child-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');

  const DANGEROUS_ELEMENTS = new Set([
    'script',
    'iframe',
    'frame',
    'frameset',
    'object',
    'embed',
    'applet',
    'base',
    'form',
    'handler',
    'listener',
    'portal',
    'fencedframe',
  ]);

  const DANGEROUS_ATTRS = new Set([
    'srcdoc',
    'action',
    'formaction',
    'formtarget',
    'formmethod',
    'formenctype',
    'ping',
    'manifest',
    'lowsrc',
    'dynsrc',
    'codebase',
    'archive',
    'classid',
    'background',
  ]);

  const DANGEROUS_LINK_RELS = new Set([
    'import',
    'preload',
    'prefetch',
    'dns-prefetch',
    'preconnect',
    'prerender',
    'modulepreload',
    'pingback',
    'webmention',
    'manifest',
    'serviceworker',
    'subresource',
  ]);

  const DANGEROUS_META_HTTP_EQUIV = new Set([
    'refresh',
    'set-cookie',
    'content-security-policy',
    'content-security-policy-report-only',
    'link',
    'location',
    'window-target',
    'x-dns-prefetch-control',
  ]);

  const ANIMATION_ELEMENTS = new Set([
    'set',
    'animate',
    'animatemotion',
    'animatetransform',
    'animatecolor',
  ]);

  const ANIMATION_DANGEROUS_TARGETS = new Set([
    'href',
    'xlink:href',
    'src',
    'srcdoc',
    'data',
    'action',
    'formaction',
    'poster',
    'background',
    'style',
    'ping',
  ]);

  const NAV_ELEMENTS = new Set(['a', 'area']);

  const SAFE_DATA_IMAGE_MIMES = new Set([
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/gif',
    'image/webp',
    'image/avif',
    'image/bmp',
    'image/x-icon',
    'image/vnd.microsoft.icon',
  ]);

  const SAFE_DATA_MEDIA_MIMES = new Set([
    'audio/mpeg',
    'audio/mp3',
    'audio/mp4',
    'audio/ogg',
    'audio/webm',
    'audio/wav',
    'audio/wave',
    'audio/aac',
    'audio/flac',
    'video/mp4',
    'video/webm',
    'video/ogg',
  ]);

  const SAFE_DATA_FONT_MIMES = new Set([
    'font/woff',
    'font/woff2',
    'font/ttf',
    'font/otf',
    'font/collection',
    'application/font-woff',
    'application/font-woff2',
    'application/x-font-woff',
    'application/x-font-ttf',
    'application/x-font-otf',
    'application/x-font-opentype',
    'application/vnd.ms-fontobject',
  ]);

  const SAFE_NAV_SCHEMES = new Set(['http', 'https', 'mailto']);

  const NAMED_ENTITIES = {
    colon: ':',
    tab: '\t',
    newline: '\n',
    amp: '&',
    sol: '/',
    bsol: '\\',
    lpar: '(',
    rpar: ')',
    quot: '"',
    apos: "'",
  };

  function decodeEntitiesForCheck(str) {
    if (typeof str !== 'string' || !str.includes('&')) return str || '';
    return str.replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z]+));?/gi, (m, hex, dec, named) => {
      if (hex) {
        const cp = parseInt(hex, 16);
        return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      }
      if (dec) {
        const cp = parseInt(dec, 10);
        return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      }
      const low = named ? named.toLowerCase() : '';
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, low) ? NAMED_ENTITIES[low] : m;
    });
  }

  // Şema baypaslarını yakalamak için kontrol karakterlerini ve boşlukları temizler.
  function normalizeUrl(raw) {
    if (typeof raw !== 'string') return '';
    return decodeEntitiesForCheck(raw).replace(/[\u0000-\u0020\u007f]+/g, '');
  }

  function decodeDataPayload(raw) {
    const idx = raw.indexOf(',');
    if (idx < 0) return '';
    const meta = raw.slice(5, idx).toLowerCase();
    const body = raw.slice(idx + 1);
    if (meta.includes(';base64')) {
      try {
        if (typeof atob === 'function') return atob(body.replace(/\s+/g, ''));
        if (typeof Buffer === 'function') return Buffer.from(body, 'base64').toString('utf8');
      } catch {
        return null;
      }
    }
    try {
      return decodeURIComponent(body);
    } catch {
      return body;
    }
  }

  function isSafeSvgDataUri(raw) {
    const payload = decodeDataPayload(raw);
    if (payload == null) return false;
    const check = decodeEntitiesForCheck(payload);
    if (/<\s*(?:[a-z0-9_-]+:)?(?:script|iframe|object|embed|applet|foreignobject|handler|listener|form|base)\b/i.test(check)) {
      return false;
    }
    if (/\bon[a-z]+\s*=/i.test(check)) return false;
    if (/(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/i.test(check)) return false;
    const withoutXmlns = check.replace(/\bxmlns(?::[a-z0-9_-]+)?\s*=\s*(?:"https?:\/\/www\.w3\.org\/[^"]*"|'https?:\/\/www\.w3\.org\/[^']*')/gi, '');
    if (/(?:https?:|\/\/)/i.test(withoutXmlns)) return false;
    if (/expression\s*\(|-moz-binding|behavior\s*:/i.test(check)) return false;
    return true;
  }

  function isSafeDataUrl(raw, kind) {
    const norm = normalizeUrl(raw);
    if (!/^data:/i.test(norm)) return false;
    const after = norm.slice(5);
    const comma = after.indexOf(',');
    if (comma < 0) return false;
    const header = after.slice(0, comma);
    const mime = header.split(';', 1)[0].toLowerCase();
    if (!mime) return false;
    if (SAFE_DATA_IMAGE_MIMES.has(mime)) return true;
    if (mime === 'image/svg+xml') {
      return (kind === 'image' || kind === 'css' || kind === 'resource') && isSafeSvgDataUri(raw);
    }
    if (kind === 'media' || kind === 'resource') {
      if (SAFE_DATA_MEDIA_MIMES.has(mime)) return true;
    }
    if (kind === 'css' || kind === 'font' || kind === 'resource') {
      if (SAFE_DATA_FONT_MIMES.has(mime)) return true;
    }
    return false;
  }

  // URL sınıflandırma:
  // context: 'nav' (a/area) | 'resource' (img/media/link/svg/css) | 'css' | 'image' | 'media'
  // allowBlob: yalnızca yükleyici sonrası üretilen blob: URL'leri için true
  function classifyUrl(raw, context = 'resource', options = {}) {
    if (typeof raw !== 'string') return { allowed: false, reason: 'invalid' };
    const trimmed = raw.trim();
    if (!trimmed) return { allowed: false, reason: 'empty' };
    const norm = normalizeUrl(trimmed);
    if (!norm) return { allowed: false, reason: 'empty' };

    // Protokol-göreli (//evil.com, \\evil.com, /\evil.com) her yerde yasak.
    if (/^[\\/]{2}/.test(norm)) {
      return { allowed: false, reason: 'protocol-relative', isExternal: true };
    }

    if (norm.startsWith('#')) {
      return { allowed: true, reason: 'fragment', isFragment: true };
    }

    const schemeMatch = norm.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
    if (!schemeMatch) {
      return { allowed: true, reason: 'relative', isRelative: true };
    }

    const scheme = schemeMatch[1].toLowerCase();

    if (scheme === 'blob') {
      if (options.allowBlob) {
        return { allowed: true, reason: 'blob', scheme };
      }
      return { allowed: false, reason: 'untrusted-blob', scheme };
    }

    if (context === 'nav') {
      if (SAFE_NAV_SCHEMES.has(scheme)) {
        return { allowed: true, reason: 'nav-scheme', scheme, isExternal: true };
      }
      return { allowed: false, reason: 'blocked-nav-scheme', scheme };
    }

    if (scheme === 'data') {
      if (isSafeDataUrl(trimmed, context)) {
        return { allowed: true, reason: 'safe-data', scheme };
      }
      return { allowed: false, reason: 'unsafe-data', scheme };
    }

    // Kaynak bağlamında http:, https:, ftp:, ws:, javascript:, vbscript:, file: vb. tamamı yasak.
    const isExternal = scheme === 'http' || scheme === 'https' || scheme === 'ftp'
      || scheme === 'ftps' || scheme === 'ws' || scheme === 'wss';
    return {
      allowed: false,
      reason: isExternal ? 'external-network' : 'blocked-scheme',
      scheme,
      isExternal,
    };
  }

  function isAllowedResourceUrl(raw, kind = 'resource', options = {}) {
    return classifyUrl(raw, kind, options).allowed;
  }

  function isAllowedNavUrl(raw) {
    return classifyUrl(raw, 'nav').allowed;
  }

  function sanitizeSrcset(raw, options = {}) {
    if (typeof raw !== 'string') return '';
    // srcset adayları: "<url> [<descriptor>], <url> [<descriptor>]"
    // data: URI içinde virgül olabileceğinden dikkatli ayrıştır.
    const kept = [];
    let i = 0;
    const len = raw.length;
    while (i < len) {
      while (i < len && /[\s,]/.test(raw[i])) i++;
      if (i >= len) break;
      const urlStart = i;
      if (/^data:/i.test(raw.slice(i))) {
        // data: URI virgül içerir; boşluk görene kadar oku
        while (i < len && !/\s/.test(raw[i])) i++;
      } else {
        while (i < len && !/[\s,]/.test(raw[i])) i++;
      }
      const url = raw.slice(urlStart, i);
      let desc = '';
      while (i < len && /\s/.test(raw[i])) i++;
      if (i < len && raw[i] !== ',') {
        const descStart = i;
        while (i < len && raw[i] !== ',') i++;
        desc = raw.slice(descStart, i).trim();
      }
      if (i < len && raw[i] === ',') i++;
      if (isAllowedResourceUrl(url, 'image', options)) {
        kept.push(desc ? `${url} ${desc}` : url);
      }
    }
    return kept.join(', ');
  }

  // CSS kaçışlarını (\65 -> 'e', \<newline> -> '') çözümler (inceleme için).
  function decodeCssEscapes(str) {
    if (typeof str !== 'string') return '';
    return str
      .replace(/\\\r?\n/g, '')
      .replace(/\\([0-9a-fA-F]{1,6})[\t\n\f\r ]?/g, (_, hex) => {
        const cp = parseInt(hex, 16);
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      })
      .replace(/\\([^\r\n\f0-9a-fA-F])/g, '$1');
  }

  function stripCssComments(str) {
    return str.replace(/\/\*[\s\S]*?\*\//g, '');
  }

  // CSS metnini temizler:
  // - Yorum/kaçış gizlemeli expression(), -moz-binding, behavior: engellenir.
  // - Harici veya tehlikeli @import kuralları kaldırılır.
  // - Harici veya tehlikeli url(...) ve image-set(...) değerleri url("data:,") ile etkisizleştirilir.
  // - Yerel/göreli yollar, #fragment, güvenli data: ve (allowBlob:true ise) blob: korunur.
  function sanitizeCSS(cssText, options = {}) {
    if (typeof cssText !== 'string' || !cssText) return '';
    // Yorumları temizle ki ex/* */pression veya @im/* */port gizlenemesin.
    let out = stripCssComments(cssText);

    // Gizlenmiş tehlikeli CSS anahtar kelimelerini yakalamak için kaçışlı formları normalize et.
    // Yalnızca bilinen saldırı hedeflerinde kaçışları aç (meşru content: "\2014" korunur).
    const inspect = s => decodeCssEscapes(s).replace(/[\u0000-\u0020\u007f]+/g, '').toLowerCase();

    // 1. @import kuralları (kaçışlı @\69mport dahil)
    out = out.replace(/@(?:[a-z\\0-9-]|\\[0-9a-f]{1,6}\s?)+[^;{}]*(?:;|$)/gi, match => {
      const head = inspect(match.slice(0, 32));
      if (!head.startsWith('@import')) return match;
      // @import url("...") veya @import "..."
      const urlFn = match.match(/url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s'"]+))\s*\)/i);
      const strLit = !urlFn && match.match(/(?:"([^"]*)"|'([^']*)')/);
      const rawUrl = urlFn ? (urlFn[1] ?? urlFn[2] ?? urlFn[3] ?? '') : (strLit ? (strLit[1] ?? strLit[2] ?? '') : '');
      const decoded = decodeCssEscapes(rawUrl);
      if (isAllowedResourceUrl(decoded, 'css', options)) return match;
      return '';
    });

    // 2. url(...) ve kaçışlı \75rl(...) çağrıları
    out = out.replace(/(?:u|\\0*75\s?)(?:r|\\0*72\s?)(?:l|\\0*6c\s?)\s*\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^)]*))\s*\)/gi,
      (match, dq, sq, bare) => {
        const rawUrl = (dq ?? sq ?? bare ?? '').trim();
        const decoded = decodeCssEscapes(rawUrl);
        if (isAllowedResourceUrl(decoded, 'css', options)) return match;
        return 'url("data:,")';
      });

    // 3. image-set("https://..." 1x) / -webkit-image-set(...) (iç içe parantez destekli)
    out = sanitizeImageSetCalls(out, options);

    // 4. expression(...), behavior: ..., -moz-binding: ... (kaçışlı varyasyonlar dahil)
    out = out.replace(/(?:e|\\0*65\s?)(?:x|\\0*78\s?)(?:p|\\0*70\s?)(?:r|\\0*72\s?)(?:e|\\0*65\s?)(?:s|\\0*73\s?){2}(?:i|\\0*69\s?)(?:o|\\0*6f\s?)(?:n|\\0*6e\s?)\s*\([^;{}]*\)/gi, 'none');
    out = out.replace(/(?:^|[;{\s])(?:(?:b|\\0*62\s?)(?:e|\\0*65\s?)(?:h|\\0*68\s?)(?:a|\\0*61\s?)(?:v|\\0*76\s?)(?:i|\\0*69\s?)(?:o|\\0*6f\s?)(?:r|\\0*72\s?)|-(?:m|\\0*6d\s?)(?:o|\\0*6f\s?)(?:z|\\0*7a\s?)-(?:b|\\0*62\s?)(?:i|\\0*69\s?)(?:n|\\0*6e\s?)(?:d|\\0*64\s?)(?:i|\\0*69\s?)(?:n|\\0*6e\s?)(?:g|\\0*67\s?))\s*:[^;{}]*/gi, match => {
      const lead = match[0];
      return (lead === ';' || lead === '{') ? lead : '';
    });

    // 5. Kalan herhangi bir ham javascript: / vbscript: şeması
    if (/(?:javascript|vbscript)\s*:/i.test(decodeCssEscapes(out))) {
      out = out.replace(/(?:javascript|vbscript)\s*:[^;{}'")\s]*/gi, 'data:,');
    }

    return out;
  }

  function sanitizeImageSetCalls(css, options) {
    const re = /(?:-webkit-)?image-set\s*\(/gi;
    let result = '';
    let last = 0;
    let m;
    while ((m = re.exec(css))) {
      const start = m.index;
      const bodyStart = re.lastIndex;
      let depth = 1;
      let i = bodyStart;
      let quote = '';
      while (i < css.length && depth > 0) {
        const ch = css[i];
        if (quote) {
          if (ch === '\\') i++;
          else if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '(') {
          depth++;
        } else if (ch === ')') {
          depth--;
        }
        i++;
      }
      const bodyEnd = depth === 0 ? i - 1 : css.length;
      const body = css.slice(bodyStart, bodyEnd);
      const cleaned = body.replace(/"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'/g, (strM, dq, sq) => {
        const rawUrl = (dq ?? sq ?? '').trim();
        if (rawUrl === 'data:,') return strM;
        const decoded = decodeCssEscapes(rawUrl);
        if (isAllowedResourceUrl(decoded, 'image', options)) return strM;
        return '"data:,"';
      });
      result += css.slice(last, bodyStart) + cleaned + (depth === 0 ? ')' : '');
      last = depth === 0 ? i : css.length;
      re.lastIndex = last;
    }
    return result + css.slice(last);
  }

  function isEventAttrName(name) {
    if (typeof name !== 'string') return false;
    if (/^on[a-z]/i.test(name)) return true;
    const colon = name.indexOf(':');
    return colon >= 0 && /^on[a-z]/i.test(name.slice(colon + 1));
  }

  function removeAttr(el, attr) {
    if (attr.namespaceURI && typeof el.removeAttributeNS === 'function') {
      try { el.removeAttributeNS(attr.namespaceURI, attr.localName || attr.name); } catch {}
    }
    try { el.removeAttribute(attr.name); } catch {}
  }

  function sanitizeProcessingInstructions(doc, options) {
    let node = doc && doc.firstChild;
    while (node) {
      const next = node.nextSibling;
      if (node.nodeType === 7) { // ProcessingInstruction
        const target = String(node.target || '').toLowerCase();
        const data = String(node.data || '');
        if (target === 'xml-stylesheet') {
          const typeMatch = data.match(/(?:^|\s)type\s*=\s*['"]([^'"]*)['"]/i);
          const hrefMatch = data.match(/(?:^|\s)href\s*=\s*['"]([^'"]*)['"]/i);
          const typeVal = typeMatch ? typeMatch[1].trim().toLowerCase() : 'text/css';
          const hrefVal = hrefMatch ? hrefMatch[1].trim() : '';
          const okType = typeVal === 'text/css';
          const okHref = hrefVal && isAllowedResourceUrl(hrefVal, 'css', options);
          if (!okType || !okHref) {
            if (node.parentNode) node.parentNode.removeChild(node);
          }
        }
      }
      node = next;
    }
  }

  function shouldRemoveElement(el, tag, options) {
    if (DANGEROUS_ELEMENTS.has(tag)) return true;

    if (tag === 'meta') {
      const httpEquiv = (el.getAttribute && el.getAttribute('http-equiv') || '').trim().toLowerCase();
      if (httpEquiv && DANGEROUS_META_HTTP_EQUIV.has(httpEquiv)) return true;
      return false;
    }

    if (tag === 'link') {
      const relRaw = (el.getAttribute && el.getAttribute('rel') || '').trim().toLowerCase();
      const rels = relRaw ? relRaw.split(/\s+/) : [];
      if (rels.some(r => DANGEROUS_LINK_RELS.has(r))) return true;
      const href = el.getAttribute && el.getAttribute('href');
      if (href != null && !isAllowedResourceUrl(href, 'css', options)) return true;
      // Yalnızca stylesheet (veya alternate stylesheet) link'leri ağ yükü açısından izinli.
      const isStylesheet = rels.includes('stylesheet');
      if (!isStylesheet && href) return true;
      return false;
    }

    if (ANIMATION_ELEMENTS.has(tag)) {
      const targetAttr = (el.getAttribute && el.getAttribute('attributeName') || '').trim().toLowerCase();
      if (ANIMATION_DANGEROUS_TARGETS.has(targetAttr) || isEventAttrName(targetAttr)) return true;
      for (const a of ['to', 'from', 'by', 'values']) {
        const val = el.getAttribute && el.getAttribute(a);
        if (val && /(?:javascript|vbscript|data\s*:\s*text\/html|https?:|\/\/)/i.test(decodeEntitiesForCheck(val))) {
          return true;
        }
      }
      return false;
    }

    return false;
  }

  function sanitizeElementAttributes(el, tag, options) {
    const attrs = el.attributes ? Array.from(el.attributes) : [];
    const isNav = NAV_ELEMENTS.has(tag);
    const isMedia = tag === 'audio' || tag === 'video' || tag === 'source' || tag === 'track';
    const isImage = tag === 'img' || tag === 'image' || tag === 'feimage';
    const resKind = isImage ? 'image' : (isMedia ? 'media' : 'resource');

    for (const attr of attrs) {
      const local = String(attr.localName || attr.name || '').toLowerCase();
      const full = String(attr.name || local).toLowerCase();
      const val = String(attr.value ?? '');

      // 1. Tüm on* olay nitelikleri (büyük/küçük harf ve namespace fark etmeksizin)
      if (isEventAttrName(local) || isEventAttrName(full)) {
        removeAttr(el, attr);
        continue;
      }

      // 2. Doğrudan yasaklı nitelikler (srcdoc, formaction, ping, background vb.)
      if (DANGEROUS_ATTRS.has(local)) {
        removeAttr(el, attr);
        continue;
      }

      // 3. Satır içi style
      if (local === 'style') {
        const cleaned = sanitizeCSS(val, options);
        if (cleaned) el.setAttribute('style', cleaned);
        else removeAttr(el, attr);
        continue;
      }

      // 4. srcset
      if (local === 'srcset') {
        const cleaned = sanitizeSrcset(val, options);
        if (cleaned) el.setAttribute('srcset', cleaned);
        else removeAttr(el, attr);
        continue;
      }

      // 5. URL taşıyan nitelikler
      if (local === 'src' || local === 'poster' || local === 'data') {
        const kind = local === 'poster' ? 'image' : resKind;
        if (!isAllowedResourceUrl(val, kind, options)) {
          removeAttr(el, attr);
        }
        continue;
      }

      if (local === 'href' || local === 'xlink:href') {
        const ok = isNav
          ? isAllowedNavUrl(val)
          : isAllowedResourceUrl(val, resKind, options);
        if (!ok) removeAttr(el, attr);
        continue;
      }

      if (local === 'cite') {
        if (!isAllowedNavUrl(val)) removeAttr(el, attr);
        continue;
      }

      if (local === 'usemap' && val.trim() && !val.trim().startsWith('#')) {
        removeAttr(el, attr);
      }
    }
  }

  function walkAndSanitize(container, options, stats) {
    let node = container && container.firstChild;
    while (node) {
      const next = node.nextSibling;
      if (node.nodeType === 1) { // Element
        const tag = String(node.localName || node.nodeName || '').toLowerCase();
        if (shouldRemoveElement(node, tag, options)) {
          if (node.parentNode) node.parentNode.removeChild(node);
          stats.removedElements++;
          node = next;
          continue;
        }
        sanitizeElementAttributes(node, tag, options);
        if (tag === 'style' && typeof node.textContent === 'string' && node.textContent) {
          node.textContent = sanitizeCSS(node.textContent, options);
        }
        // <template> içeriğini de temizle
        if (tag === 'template' && node.content) {
          walkAndSanitize(node.content, options, stats);
        }
        walkAndSanitize(node, options, stats);
      }
      node = next;
    }
  }

  function findHead(doc) {
    if (!doc) return null;
    if (doc.head) return doc.head;
    const root = doc.documentElement;
    if (!root) return null;
    for (let n = root.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 1 && String(n.localName || n.nodeName || '').toLowerCase() === 'head') {
        return n;
      }
    }
    return null;
  }

  function injectBookCSP(doc, mediaType) {
    if (!doc || !doc.documentElement) return false;
    const rootTag = String(doc.documentElement.localName || doc.documentElement.nodeName || '').toLowerCase();
    if (rootTag === 'svg' || mediaType === 'image/svg+xml') return false;

    let head = findHead(doc);
    const ns = doc.documentElement.namespaceURI;
    const createEl = name => (ns && typeof doc.createElementNS === 'function'
      ? doc.createElementNS(ns, name)
      : doc.createElement(name));

    if (!head && rootTag === 'html') {
      head = createEl('head');
      doc.documentElement.insertBefore(head, doc.documentElement.firstChild);
    }
    if (!head) return false;

    const meta = createEl('meta');
    meta.setAttribute('http-equiv', 'Content-Security-Policy');
    meta.setAttribute('content', BOOK_CSP);
    head.insertBefore(meta, head.firstChild);
    return true;
  }

  function sanitizeDocument(doc, options = {}) {
    const stats = { removedElements: 0, cspInjected: false };
    if (!doc) return stats;
    sanitizeProcessingInstructions(doc, options);
    walkAndSanitize(doc, options, stats);
    if (options.injectCsp !== false) {
      stats.cspInjected = injectBookCSP(doc, options.mediaType);
    }
    return stats;
  }

  return {
    BOOK_CSP,
    XHTML_NS,
    XLINK_NS,
    normalizeUrl,
    decodeEntitiesForCheck,
    classifyUrl,
    isAllowedResourceUrl,
    isAllowedNavUrl,
    sanitizeSrcset,
    sanitizeCSS,
    injectBookCSP,
    sanitizeDocument,
  };
});
