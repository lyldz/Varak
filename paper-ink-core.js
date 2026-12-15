// Paper & ink texture helpers for Varak.
// Concept and ink/paper parameter tuning inspired by Sadsnake1/libri (MIT) Inks.kt and PaperInk.kt.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VarakPaperInk = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const PAPER_KINDS = ['none', 'felt', 'laid', 'fiber', 'grain', 'dusk'];
  const INK_KINDS = ['none', 'press', 'carbon', 'aged'];
  const FINE_BASE_SIZE = 16.5;
  const FULL_INK = 5 / 3;
  const FILTER_ID = 'varak-ink-filter';
  const SVG_HOST_ID = 'varak-ink-svg';
  const INK_SKIP_ATTR = 'data-varak-ink-skip';
  const INK_EL_ATTR = 'data-varak-ink-el';
  const DEFAULT_SEEDS = [11, 29, 53];
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const INK_BLOCK_SELECTOR = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,figcaption,dt,dd';
  const INK_MEDIA_SELECTOR = 'img,svg,video,audio,canvas,table,pre,code,math';

  // Light-page ink parameters (tuned at 16.5 CSS px, scaled by k = fontSize / 16.5).
  const FINE_INKS = {
    press: {
      roughF: [0.9], rough: 0.32, blur: 0.24,
      table: [0.0, 0.14, 0.82, 1.0, 1.0, 0.92, 0.86],
      densF: [0.03, 0.045], densMul: 0.34, densAdd: 0.84,
      holesF: [0.8], holesMul: -10.0, holesAdd: 9.6,
      hairline: true, hairStrength: 1.0, cool: false,
      strength: 1.0, finish: null,
    },
    carbon: {
      roughF: [1.8], rough: 0.5, blur: 0.12,
      table: [0.0, 0.1, 0.62, 0.96, 1.0, 1.0, 1.0],
      densF: [1.6, 2.2], densMul: 0.6, densAdd: 0.76,
      holesF: [1.4], holesMul: -10.0, holesAdd: 9.4,
      hairline: true, hairStrength: 0.5, cool: true,
      strength: 0.93, finish: null,
    },
    aged: {
      roughF: [0.8], rough: 0.55, blur: 0.2,
      table: [0.0, 0.1, 0.65, 0.98, 1.0, 0.98, 0.94],
      densF: [0.022, 0.035], densMul: 0.5, densAdd: 0.7,
      holesF: [0.45, 1.1], holesMul: -9.0, holesAdd: 7.3,
      hairline: false, hairStrength: 1.0, cool: false,
      strength: 0.9, finish: null,
    },
  };

  // Dark-page ink parameters: Press uses carved edge, Aged uses specked core preservation.
  const DARK_INKS = {
    carbon: {
      ...FINE_INKS.carbon,
      rough: 0.4,
      table: [0.0, 0.085, 0.433, 0.782, 0.867, 0.933, 1.0],
      densF: [1.1, 1.5], densMul: 0.42, densAdd: 0.82,
      hairline: false, strength: 0.95, finish: null,
    },
    press: {
      roughF: [0.9], rough: 0.28, blur: 0.18,
      table: [0.0, 0.0, 0.15, 0.5, 0.85, 1.0, 1.0],
      densF: [0.03, 0.045], densMul: 0.2, densAdd: 0.9,
      holesF: [0.8], holesMul: -10.0, holesAdd: 9.8,
      hairline: false, hairStrength: 1.0, cool: false,
      strength: 1.0, finish: 'carved',
    },
    aged: {
      roughF: [0.8], rough: 0.6, blur: 0.14,
      table: [0.0, 0.0, 0.15, 0.5, 0.85, 1.0, 1.0],
      densF: [0.85, 1.05], densMul: 2.0, densAdd: 0.0,
      holesF: [0.5, 1.2], holesMul: -9.0, holesAdd: 6.9,
      hairline: false, hairStrength: 1.0, cool: false,
      strength: 1.0, finish: 'specked',
    },
  };

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function decimal(v) {
    const n = Math.round(Number(v) * 10000) / 10000;
    return Object.is(n, -0) ? '0' : String(n);
  }

  function lerp(a, b, s) {
    return a * (1 - s) + b * s;
  }

  function parseRgb(color) {
    if (typeof color !== 'string') return null;
    const s = color.trim();
    const hex6 = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s);
    if (hex6) return [parseInt(hex6[1], 16), parseInt(hex6[2], 16), parseInt(hex6[3], 16)];
    const hex3 = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(s);
    if (hex3) return [parseInt(hex3[1] + hex3[1], 16), parseInt(hex3[2] + hex3[2], 16), parseInt(hex3[3] + hex3[3], 16)];
    const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i.exec(s);
    if (rgb) return [clamp(+rgb[1], 0, 255), clamp(+rgb[2], 0, 255), clamp(+rgb[3], 0, 255)];
    return null;
  }

  function rgbLuminance(rgb) {
    const lin = c => {
      const n = c / 255;
      return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
  }

  function contrastRatio(a, b) {
    const la = rgbLuminance(parseRgb(a) || [0, 0, 0]);
    const lb = rgbLuminance(parseRgb(b) || [0, 0, 0]);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  function blendOver(fgRgb, bgRgb, opacity) {
    return [
      Math.round(bgRgb[0] + (fgRgb[0] - bgRgb[0]) * opacity),
      Math.round(bgRgb[1] + (fgRgb[1] - bgRgb[1]) * opacity),
      Math.round(bgRgb[2] + (fgRgb[2] - bgRgb[2]) * opacity),
    ];
  }

  function readableOpacity(fg, bg, opacity) {
    const fgRgb = parseRgb(fg);
    const bgRgb = parseRgb(bg);
    let o = clamp(Number.isFinite(Number(opacity)) ? Number(opacity) : 1, 0.5, 1);
    if (!fgRgb || !bgRgb) return Math.round(o * 1000) / 1000;
    const bgLum = rgbLuminance(bgRgb);
    while (o < 1) {
      const blendedLum = rgbLuminance(blendOver(fgRgb, bgRgb, o));
      const ratio = (Math.max(blendedLum, bgLum) + 0.05) / (Math.min(blendedLum, bgLum) + 0.05);
      if (ratio >= 4.5) break;
      o = Math.min(1, o + 0.02);
    }
    return Math.round(o * 1000) / 1000;
  }

  function isBlackPage(bg) {
    const rgb = parseRgb(bg);
    return !!rgb && rgb[0] === 0 && rgb[1] === 0 && rgb[2] === 0;
  }

  function isNearBlack(bg) {
    const rgb = parseRgb(bg);
    return !!rgb && rgb[0] < 12 && rgb[1] < 12 && rgb[2] < 12;
  }

  function inkAmount(strength) {
    const n = Number(strength);
    if (!Number.isFinite(n)) return 1.0;
    return clamp(n / 60, 0, FULL_INK);
  }

  function scaledInk(params, amount) {
    const s = Math.max(0, Number(amount) || 0);
    const eased = s <= 1 ? s : 1 + (s - 1) * 0.4;
    const last = params.table.length - 1;
    return {
      ...params,
      rough: params.rough * eased,
      blur: params.blur * Math.min(1, s),
      table: params.table.map((v, i) => clamp(lerp(i / last, v, s), 0, 1)),
      densMul: params.densMul * eased,
      densAdd: lerp(1.0, params.densAdd, s),
      holesAdd: s <= 1
        ? params.holesAdd + (1 - s) * Math.abs(params.holesMul)
        : params.holesAdd - (s - 1) * 0.5,
      strength: clamp(lerp(1.0, params.strength, s), 0.5, 1.0),
    };
  }

  function inkFor(kind, dark, amount) {
    if (!kind || kind === 'none' || !FINE_INKS[kind]) return null;
    if (!dark) return scaledInk(FINE_INKS[kind], amount);
    const finished = DARK_INKS[kind];
    if (!finished.finish) return scaledInk(finished, amount);
    return amount > 0 ? { ...finished } : scaledInk({ ...finished, finish: null }, 0);
  }

  function frequencyStr(f, k) {
    return f.map(v => decimal(v / k)).join(' ');
  }

  function finishFilterMarkup(finish, k) {
    if (finish === 'carved') {
      return `<feOffset in="SourceAlpha" dy="${decimal(0.5 * k)}" result="down"/>`
        + `<feComponentTransfer in="down" result="tone"><feFuncA type="linear" slope="0.35" intercept="0.55"/></feComponentTransfer>`
        + `<feOffset in="SourceAlpha" dy="${decimal(-0.5 * k)}" result="up"/>`
        + `<feComposite in="tone" in2="up" operator="arithmetic" k1="1" k2="0" k3="-1" k4="1" result="edge"/>`
        + `<feComposite in="out" in2="edge" operator="in"/>`;
    }
    if (finish === 'specked') {
      return `<feGaussianBlur in="SourceGraphic" stdDeviation="${decimal(0.45 * k)}" result="wide"/>`
        + `<feComponentTransfer in="wide" result="mask"><feFuncA type="table" tableValues="0 0 0 0 0.2 1 1"/></feComponentTransfer>`
        + `<feComposite in="SourceGraphic" in2="mask" operator="in" result="strokes"/>`
        + `<feComponentTransfer in="strokes" result="core"><feFuncA type="linear" slope="0.62"/></feComponentTransfer>`
        + `<feMerge><feMergeNode in="core"/><feMergeNode in="out"/></feMerge>`;
    }
    return '';
  }

  function buildInkFilterMarkup(opts = {}) {
    const kind = opts.kind || 'none';
    const dark = !!opts.dark;
    const bw = !!opts.bw;
    const lean = !!opts.lean;
    const amount = inkAmount(opts.strength != null ? opts.strength : 60);
    const p = inkFor(kind, dark, amount);
    if (!p || amount <= 0) return '';

    const id = opts.id || FILTER_ID;
    const fontSize = clamp(Number(opts.fontSize) || 20, 12, 48);
    const k = clamp(fontSize / FINE_BASE_SIZE, 0.7, 3.0);
    const [roughSeed, densSeed, holesSeed] = Array.isArray(opts.seeds) && opts.seeds.length === 3
      ? opts.seeds
      : DEFAULT_SEEDS;
    const oct = lean ? 1 : 2;

    const hairAlpha = Math.min(1, amount) * 0.85 * (p.hairStrength != null ? p.hairStrength : 1);
    const hair = (p.hairline && !dark && hairAlpha > 0.02)
      ? `<feOffset in="SourceAlpha" dy="${decimal(0.5 * k)}" result="off"/>`
        + `<feFlood flood-color="#fffdf5" flood-opacity="${decimal(hairAlpha)}"/>`
        + `<feComposite in2="off" operator="in" result="hair"/>`
        + `<feMerge><feMergeNode in="hair"/><feMergeNode in="out"/></feMerge>`
      : '';

    const useCool = !!p.cool && !bw;
    const cool = useCool
      ? `<feColorMatrix in="out0" type="matrix" values="${dark ? '0.94 0 0 0 0  0 0.97 0 0 0  0 0 1 0 0' : '0.9 0 0 0 0  0 0.95 0 0 0  0 0 1 0 0.06'}  0 0 0 1 0" result="out"/>`
      : '';

    const tableVals = p.table.map(decimal).join(' ');
    return `<filter id="${id}" x="-3%" y="-6%" width="106%" height="112%" color-interpolation-filters="sRGB">`
      + `<feTurbulence type="fractalNoise" baseFrequency="${frequencyStr(p.roughF, k)}" numOctaves="${oct}" seed="${roughSeed}" result="n1"/>`
      + `<feDisplacementMap in="SourceGraphic" in2="n1" scale="${decimal(p.rough * k)}" xChannelSelector="R" yChannelSelector="G" result="rough"/>`
      + `<feGaussianBlur in="rough" stdDeviation="${decimal(p.blur * k)}" result="soft"/>`
      + `<feComponentTransfer in="soft" result="shape"><feFuncA type="table" tableValues="${tableVals}"/></feComponentTransfer>`
      + `<feTurbulence type="fractalNoise" baseFrequency="${frequencyStr(p.densF, k)}" numOctaves="${oct}" seed="${densSeed}" result="n2"/>`
      + `<feColorMatrix in="n2" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${decimal(p.densMul)} 0 0 0 ${decimal(p.densAdd)}" result="dens"/>`
      + `<feComposite in="shape" in2="dens" operator="in" result="ink"/>`
      + `<feTurbulence type="fractalNoise" baseFrequency="${frequencyStr(p.holesF, k)}" numOctaves="1" seed="${holesSeed}" result="n3"/>`
      + `<feColorMatrix in="n3" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${decimal(p.holesMul)} 0 0 0 ${decimal(p.holesAdd)}" result="holes"/>`
      + `<feComposite in="ink" in2="holes" operator="in" result="${useCool ? 'out0' : 'out'}"/>`
      + cool + hair + finishFilterMarkup(p.finish, k)
      + `</filter>`;
  }

  function buildInkContentCSS(opts = {}) {
    const kind = opts.kind || 'none';
    const dark = !!opts.dark;
    const amount = inkAmount(opts.strength != null ? opts.strength : 60);
    const p = inkFor(kind, dark, amount);
    if (!p || amount <= 0) return '';

    const id = opts.id || FILTER_ID;
    const opacity = readableOpacity(opts.fg || '', opts.bg || '', p.strength);
    const selectors = [
      'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'figcaption', 'dt', 'dd',
      `[${INK_EL_ATTR}="1"]`,
    ].map(s => `body ${s}:not([${INK_SKIP_ATTR}])`).join(',');

    const opRule = opacity < 0.999 ? `opacity:${opacity};` : '';
    return `\n${selectors}{filter:url(#${id});${opRule}}`;
  }

  function svgDataUri(svg) {
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  }

  function makeNoiseTileUri({ size, freq, octaves, seed, color, opacity }) {
    const svg = `<svg xmlns="${SVG_NS}" width="${size}" height="${size}">`
      + `<filter id="t"><feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="${octaves}" seed="${seed}" stitchTiles="stitch"/>`
      + `<feColorMatrix type="saturate" values="0"/>`
      + `<feComponentTransfer><feFuncA type="linear" slope="${decimal(opacity)}"/></feComponentTransfer></filter>`
      + `<rect width="100%" height="100%" fill="${color}" filter="url(#t)"/></svg>`;
    return svgDataUri(svg);
  }

  function makeFiberTileUri({ size, color, strokeColor, noiseOpacity, strokeOpacity }) {
    const svg = `<svg xmlns="${SVG_NS}" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`
      + `<filter id="f"><feTurbulence type="fractalNoise" baseFrequency="0.22 0.95" numOctaves="2" seed="37" stitchTiles="stitch"/>`
      + `<feColorMatrix type="saturate" values="0"/>`
      + `<feComponentTransfer><feFuncA type="linear" slope="${decimal(noiseOpacity)}"/></feComponentTransfer></filter>`
      + `<rect width="100%" height="100%" fill="${color}" filter="url(#f)"/>`
      + `<g stroke="${strokeColor}" stroke-opacity="${decimal(strokeOpacity)}" stroke-width="0.7" fill="none" stroke-linecap="round">`
      + `<path d="M14 26q12-4 22 2M78 18q9 5 18 1M146 34q-8 6-19 2M190 52q10-3 18 4"/>`
      + `<path d="M34 88q14 3 24-4M112 74q-10 4-21-1M168 104q11-5 20 2M24 146q8-5 19-1"/>`
      + `<path d="M92 138q13 4 23-2M152 162q-9 5-18 1M48 194q12-4 21 3M184 188q-11 4-20-2"/>`
      + `</g></svg>`;
    return svgDataUri(svg);
  }

  function pageLightLayers(amount, dark, gutter, bw) {
    const rgb = dark ? '0,0,0' : (bw ? '40,40,40' : '70,46,18');
    const a = v => decimal(v * amount * (dark ? 1.5 : 1.0));
    const layers = [
      { img: `linear-gradient(to bottom right, rgba(${rgb},0) 0%, rgba(${rgb},${a(0.06)}) 100%)`, size: '100% 100%', repeat: 'no-repeat' },
      { img: `radial-gradient(ellipse 72% 64% at center, rgba(${rgb},0) 72%, rgba(${rgb},${a(0.05)}) 100%)`, size: '100% 100%', repeat: 'no-repeat' },
    ];
    if (gutter > 0) {
      layers.push({
        img: `linear-gradient(to right, rgba(${rgb},${a(gutter)}) 0%, rgba(${rgb},${a(gutter * 0.35)}) 3%, rgba(${rgb},0) 9%)`,
        size: '100% 100%',
        repeat: 'no-repeat',
      });
    }
    return layers;
  }

  const paperCache = new Map();

  function buildPaperStyle(opts = {}) {
    const kind = PAPER_KINDS.includes(opts.kind) ? opts.kind : 'none';
    if (kind === 'none') {
      return { active: false, kind: 'none', backgroundImage: 'none', backgroundSize: '', backgroundRepeat: '' };
    }
    const dark = !!opts.dark;
    const black = dark && (!!opts.black || isBlackPage(opts.bg || '') || isNearBlack(opts.bg || ''));
    const bw = !!opts.bw;
    const cacheKey = `${kind}|${dark ? 1 : 0}|${black ? 1 : 0}|${bw ? 1 : 0}`;
    if (paperCache.has(cacheKey)) return paperCache.get(cacheKey);

    const tone = dark ? (bw ? '#e6e6e6' : '#f2eadc') : (bw ? '#222222' : '#4a351c');
    let layers = [];

    if (kind === 'felt') {
      // Felted cotton: subtle page light + spine gutter + fine tooth.
      if (!black) layers = layers.concat(pageLightLayers(0.95, dark, 0.07, bw));
      layers.push({
        img: makeNoiseTileUri({
          size: 200, freq: '0.72', octaves: 2, seed: 23, color: tone,
          opacity: black ? 0.04 : (dark ? 0.055 : 0.05),
        }),
        size: '200px 200px',
        repeat: 'repeat',
      });
    } else if (kind === 'laid') {
      // Laid paper: horizontal ribs + subtle vertical chain lines + light tooth.
      if (!black) layers = layers.concat(pageLightLayers(0.75, dark, 0, bw));
      const ribRgb = dark ? (bw ? '235,235,235' : '242,234,220') : (bw ? '35,35,35' : '74,53,28');
      const ribA = black ? 0.032 : (dark ? 0.048 : 0.045);
      const chainA = black ? 0.02 : (dark ? 0.03 : 0.028);
      layers.push({
        img: `repeating-linear-gradient(to bottom, rgba(${ribRgb},${decimal(ribA)}) 0px, rgba(${ribRgb},${decimal(ribA)}) 1px, transparent 1px, transparent 4.5px)`,
        size: '100% 4.5px',
        repeat: 'repeat',
      });
      layers.push({
        img: `repeating-linear-gradient(to right, rgba(${ribRgb},${decimal(chainA)}) 0px, rgba(${ribRgb},${decimal(chainA)}) 1px, transparent 1px, transparent 34px)`,
        size: '34px 100%',
        repeat: 'repeat',
      });
      layers.push({
        img: makeNoiseTileUri({
          size: 180, freq: '0.95', octaves: 1, seed: 81, color: tone,
          opacity: black ? 0.025 : (dark ? 0.035 : 0.032),
        }),
        size: '180px 180px',
        repeat: 'repeat',
      });
    } else if (kind === 'fiber') {
      // Organic cotton/paper fibers, kept clean under text with no extra clouds.
      layers.push({
        img: makeFiberTileUri({
          size: 220, color: tone, strokeColor: tone,
          noiseOpacity: black ? 0.032 : (dark ? 0.048 : 0.042),
          strokeOpacity: black ? 0.045 : (dark ? 0.065 : 0.06),
        }),
        size: '220px 220px',
        repeat: 'repeat',
      });
    } else if (kind === 'grain') {
      // Fine uniform film/paper grain.
      layers.push({
        img: makeNoiseTileUri({
          size: 160, freq: '1.15', octaves: 1, seed: 91, color: tone,
          opacity: black ? 0.045 : (dark ? 0.065 : 0.06),
        }),
        size: '160px 160px',
        repeat: 'repeat',
      });
    } else if (kind === 'dusk') {
      // Smooth vertical warmth/depth wash, zero noise.
      const img = dark
        ? (bw
          ? 'linear-gradient(to bottom, rgba(255,255,255,0.05) 0%, rgba(255,255,255,0) 36%, rgba(0,0,0,0) 42%, rgba(0,0,0,0.14) 68%, rgba(0,0,0,0.36) 100%)'
          : 'linear-gradient(to bottom, rgba(255,226,190,0.065) 0%, rgba(255,226,190,0) 36%, rgba(0,0,0,0) 42%, rgba(0,0,0,0.14) 68%, rgba(0,0,0,0.40) 100%)')
        : (bw
          ? 'linear-gradient(to bottom, rgba(255,255,255,0.32) 0%, rgba(255,255,255,0) 36%, rgba(60,60,60,0) 42%, rgba(60,60,60,0.05) 68%, rgba(60,60,60,0.14) 100%)'
          : 'linear-gradient(to bottom, rgba(255,255,255,0.38) 0%, rgba(255,255,255,0) 36%, rgba(168,96,44,0) 42%, rgba(168,96,44,0.06) 68%, rgba(168,96,44,0.17) 100%)');
      layers.push({ img, size: '100% 100%', repeat: 'no-repeat' });
    }

    const res = {
      active: true,
      kind,
      backgroundImage: layers.map(l => l.img).join(', '),
      backgroundSize: layers.map(l => l.size).join(', '),
      backgroundRepeat: layers.map(l => l.repeat).join(', '),
    };
    paperCache.set(cacheKey, res);
    return res;
  }

  function applyPaperLayer(el, opts = {}) {
    const style = buildPaperStyle(opts);
    if (!el) return style;
    if (!style.active) {
      el.hidden = true;
      el.style.backgroundImage = '';
      el.style.backgroundSize = '';
      el.style.backgroundRepeat = '';
    } else {
      el.hidden = false;
      el.style.backgroundImage = style.backgroundImage;
      el.style.backgroundSize = style.backgroundSize;
      el.style.backgroundRepeat = style.backgroundRepeat;
    }
    return style;
  }

  function removeInkFromDoc(doc) {
    if (!doc || !doc.body) return;
    const oldSvg = doc.getElementById && doc.getElementById(SVG_HOST_ID);
    if (oldSvg && oldSvg.parentNode) oldSvg.parentNode.removeChild(oldSvg);
    if (doc.body.querySelectorAll) {
      for (const el of doc.body.querySelectorAll(`[${INK_SKIP_ATTR}]`)) el.removeAttribute(INK_SKIP_ATTR);
      for (const el of doc.body.querySelectorAll(`[${INK_EL_ATTR}]`)) el.removeAttribute(INK_EL_ATTR);
    }
    doc.__varakInkSig = '';
  }

  function createSvgHost(doc, filterMarkup) {
    const fullSvg = `<svg xmlns="${SVG_NS}" id="${SVG_HOST_ID}" aria-hidden="true" focusable="false" `
      + `style="position:fixed;width:0;height:0;overflow:hidden;pointer-events:none;visibility:hidden">`
      + `<defs>${filterMarkup}</defs></svg>`;
    const win = doc.defaultView;
    const Parser = (win && win.DOMParser) || (typeof DOMParser !== 'undefined' ? DOMParser : null);
    if (Parser && doc.importNode) {
      try {
        const parsed = new Parser().parseFromString(fullSvg, 'image/svg+xml');
        if (parsed && parsed.documentElement && !parsed.getElementsByTagName('parsererror').length) {
          return doc.importNode(parsed.documentElement, true);
        }
      } catch {}
    }
    if (doc.createElementNS) {
      const svg = doc.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('id', SVG_HOST_ID);
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('focusable', 'false');
      svg.setAttribute('style', 'position:fixed;width:0;height:0;overflow:hidden;pointer-events:none;visibility:hidden');
      svg.innerHTML = `<defs>${filterMarkup}</defs>`;
      return svg;
    }
    return null;
  }

  function hasDirectText(el) {
    if (!el || !el.childNodes) return false;
    for (let i = 0; i < el.childNodes.length; i++) {
      const n = el.childNodes[i];
      if (n.nodeType === 3 && n.nodeValue && /\S/.test(n.nodeValue)) return true;
    }
    return false;
  }

  function applyInkToDoc(doc, opts = {}) {
    if (!doc || !doc.body) return { active: false };
    const kind = INK_KINDS.includes(opts.kind) ? opts.kind : 'none';
    const filterMarkup = buildInkFilterMarkup({ ...opts, kind });
    if (!filterMarkup) {
      removeInkFromDoc(doc);
      return { active: false };
    }

    const sig = `${kind}|${Math.round((Number(opts.fontSize) || 20) * 2)}|${opts.dark ? 1 : 0}|${opts.bw ? 1 : 0}|${opts.strength ?? 60}|${opts.lean ? 1 : 0}`;
    const existing = doc.getElementById && doc.getElementById(SVG_HOST_ID);
    if (doc.__varakInkSig === sig && existing) {
      return { active: true, cached: true };
    }

    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    const svgNode = createSvgHost(doc, filterMarkup);
    if (!svgNode) return { active: false };
    doc.body.insertBefore(svgNode, doc.body.firstChild);

    if (doc.body.querySelectorAll) {
      // Mark blocks that contain media/code or nested text blocks so filters never distort images or double-apply.
      for (const el of doc.body.querySelectorAll(INK_BLOCK_SELECTOR)) {
        const hasMedia = !!el.querySelector(INK_MEDIA_SELECTOR);
        const hasNestedBlock = !!el.querySelector(INK_BLOCK_SELECTOR);
        if (hasMedia || hasNestedBlock) el.setAttribute(INK_SKIP_ATTR, '1');
        else el.removeAttribute(INK_SKIP_ATTR);
      }
      // Support div-based EPUB paragraphs without ever filtering large wrapper divs.
      for (const div of doc.body.querySelectorAll('div')) {
        if (hasDirectText(div) && !div.querySelector(INK_BLOCK_SELECTOR) && !div.querySelector(INK_MEDIA_SELECTOR) && !div.querySelector('div')) {
          div.setAttribute(INK_EL_ATTR, '1');
        } else {
          div.removeAttribute(INK_EL_ATTR);
        }
      }
    }

    doc.__varakInkSig = sig;
    return { active: true, cached: false };
  }

  return {
    PAPER_KINDS,
    INK_KINDS,
    FINE_BASE_SIZE,
    FULL_INK,
    FILTER_ID,
    SVG_HOST_ID,
    INK_SKIP_ATTR,
    INK_EL_ATTR,
    parseRgb,
    rgbLuminance,
    contrastRatio,
    readableOpacity,
    isBlackPage,
    isNearBlack,
    inkAmount,
    scaledInk,
    inkFor,
    buildInkFilterMarkup,
    buildInkContentCSS,
    buildPaperStyle,
    applyPaperLayer,
    applyInkToDoc,
    removeInkFromDoc,
  };
});
