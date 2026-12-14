'use strict';

// Kapak görsellerinden kitaplıkta kullanılacak renkleri üretir.
(() => {
  const hue = s => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

  function contrastColor(hex) {
    const h = (hex || '#333333').replace('#', '');
    if (h.length !== 6) return '#f7f4ed';
    const r = parseInt(h.slice(0, 2), 16) / 255, g = parseInt(h.slice(2, 4), 16) / 255, b = parseInt(h.slice(4, 6), 16) / 255;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return lum > 0.56 ? '#1b1916' : '#f7f4ed';
  }

  function hexToRgb(hex) {
    const h = (hex || '').replace('#', '');
    if (h.length !== 6) return [80, 60, 50];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }

  function rgbToHex(r, g, b) {
    return '#' + [r, g, b].map(x => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
  }

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    if (mx === mn) return [0, 0, l];
    const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  }

  function hslToHex(h, s, l) {
    h = ((h % 360) + 360) % 360;
    s = Math.max(0, Math.min(1, s));
    l = Math.max(0, Math.min(1, l));
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
  }

  function paletteFromBase(hex) {
    const [r, g, b] = hexToRgb(hex);
    const [h, s, l] = rgbToHsl(r, g, b);
    const c1 = hex || '#8a5a3c';
    const c2 = hslToHex(h + 34, Math.max(s, 0.24), Math.max(0.24, Math.min(0.68, l + (l > 0.5 ? -0.10 : 0.08))));
    const c3 = hslToHex(h - 28, Math.max(s * 0.9, 0.22), Math.max(0.28, Math.min(0.74, l + (l > 0.55 ? -0.14 : 0.14))));
    return [c1, c2, c3];
  }

  function contrastAccent(hex, dark) {
    const [r, g, b] = hexToRgb(hex);
    const [h, s, l] = rgbToHsl(r, g, b);
    const ns = s > 0.10 ? Math.max(s, 0.46) : s;
    const nl = dark ? Math.max(0.58, Math.min(0.74, l)) : Math.max(0.30, Math.min(0.45, l));
    return hslToHex(h, ns, nl);
  }

  async function extractCoverPalette(blob) {
    if (!blob) return [];
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
      const cw = 32, ch = 44, cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
      const ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0, cw, ch);
      const data = ctx.getImageData(0, 0, cw, ch).data;
      const bins = Array.from({ length: 18 }, () => ({ r: 0, g: 0, b: 0, w: 0 }));
      let ar = 0, ag = 0, ab = 0, ac = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 128) continue;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        ar += r; ag += g; ab += b; ac++;
        const [h, s, l] = rgbToHsl(r, g, b);
        if (s > 0.14 && l > 0.08 && l < 0.92) {
          const idx = Math.floor(h / 20) % 18;
          const w = (1 + s * 3.5) * (1 - Math.abs(l - 0.5) * 0.85);
          bins[idx].r += r * w; bins[idx].g += g * w; bins[idx].b += b * w; bins[idx].w += w;
        }
      }
      const cands = bins
        .filter(k => k.w > 0)
        .sort((a, b) => b.w - a.w)
        .map(k => ({ rgb: [k.r / k.w, k.g / k.w, k.b / k.w], hex: rgbToHex(k.r / k.w, k.g / k.w, k.b / k.w) }));
      const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      if (!cands.length) {
        const base = ac ? rgbToHex(ar / ac, ag / ac, ab / ac) : '#8a5a3c';
        return paletteFromBase(base);
      }
      const p1 = cands[0];
      const p2 = cands.find(c => dist(c.rgb, p1.rgb) >= 58);
      const p3 = cands.find(c => dist(c.rgb, p1.rgb) >= 52 && (!p2 || dist(c.rgb, p2.rgb) >= 52));
      const syn = paletteFromBase(p1.hex);
      return [p1.hex, p2 ? p2.hex : syn[1], p3 ? p3.hex : syn[2]];
    } catch { return []; } finally { URL.revokeObjectURL(url); }
  }

  async function extractCoverColor(blob) {
    const pal = await extractCoverPalette(blob);
    return pal[0] || '';
  }

  window.VarakCoverPalette = Object.freeze({
    hue, contrastColor, hslToHex, paletteFromBase, contrastAccent, extractCoverPalette, extractCoverColor,
  });
})();
