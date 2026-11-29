(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakSpeed = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const DEFAULTS = {
    mode: 'normal', wpmByLang: { tr: 210, other: 170 }, chunk: 1,
    color: '#ff9800', customColors: [], lines: true, orp: true, ctx: false,
    size: 35, font: 'book', weight: 2, hPos: 50, vPos: 50,
    pPause: 50, sPause: 50, parPause: 50, gap: true, longSplit: 16, emoji: true,
    countdown: 1, mediaPause: 5, tremor: 0, stop: 'swipe',
  };
  const COLORS = ['#f44336', '#ff9800', '#ffeb3b', '#4caf50', '#2196f3', '#e91e63'];
  const RANGE = {
    chunk: [1, 4], size: [16, 80], weight: [1, 5], hPos: [15, 85], vPos: [0, 100],
    pPause: [0, 300], sPause: [0, 300], parPause: [0, 300], longSplit: [8, 30],
    countdown: [0, 5], mediaPause: [0, 30], tremor: [0, 5],
  };
  const clampInt = (v, lo, hi) => Math.round(Math.min(hi, Math.max(lo, v)));
  const HEX = /^#[0-9a-f]{6}$/i;

  function sanitizeSpeed(src) {
    const out = { ...DEFAULTS, wpmByLang: { ...DEFAULTS.wpmByLang }, customColors: [] };
    if (!src || typeof src !== 'object') return out;
    for (const k of Object.keys(RANGE)) {
      const n = Number(src[k]);
      if (src[k] === '' || src[k] == null || !Number.isFinite(n)) continue;
      out[k] = clampInt(n, RANGE[k][0], RANGE[k][1]);
    }
    const w = src.wpmByLang;
    if (w && typeof w === 'object' && !Array.isArray(w)) {
      for (const k of Object.keys(w)) {
        if (!/^(?:[a-z]{2,3}|other)$/.test(k)) continue;
        const n = Number(w[k]);
        if (w[k] === '' || w[k] == null || !Number.isFinite(n)) continue;
        out.wpmByLang[k] = clampInt(n, 50, 1500);
      }
    }
    if (src.mode === 'normal' || src.mode === 'speed') out.mode = src.mode;
    if (src.stop === 'tap' || src.stop === 'swipe') out.stop = src.stop;
    if (typeof src.color === 'string' && HEX.test(src.color)) out.color = src.color;
    if (Array.isArray(src.customColors)) out.customColors = src.customColors.filter(c => typeof c === 'string' && HEX.test(c)).slice(0, 6);
    for (const k of ['lines', 'orp', 'ctx', 'gap', 'emoji']) if (typeof src[k] === 'boolean') out[k] = src[k];
    if (typeof src.font === 'string' && src.font.length <= 60) out.font = src.font;
    return out;
  }

  const ISO3 = { tur: 'tr', eng: 'en', deu: 'de', ger: 'de', fra: 'fr', fre: 'fr', spa: 'es', ita: 'it', rus: 'ru', ara: 'ar', por: 'pt', nld: 'nl', dut: 'nl', pol: 'pl', swe: 'sv', aze: 'az', fas: 'fa', per: 'fa', jpn: 'ja', zho: 'zh', chi: 'zh', kor: 'ko' };
  // 'tr-TR' / 'tur' / 'TR' → 'tr'
  function langKey(lang) {
    const l = String(lang || '').toLowerCase().split(/[-_]/)[0];
    return ISO3[l] || (l.length === 3 ? l.slice(0, 2) : l);
  }

  function wpmFor(s, lang) {
    const l = langKey(lang);
    return (l && s.wpmByLang[l]) || s.wpmByLang.other;
  }

  const SENT = /[.!?…]["'”’)\]»]*$/;
  const PUNCT = /[,;:–—]["'”’)\]»]*$/;

  const EMOJI = /\p{Extended_Pictographic}|[\uFE0F\u200D]/gu;

  // wi: bu token'dan önceki gerçek kelime sayısı (medya belirteci sayılmaz).
  function tokenize(text, opts) {
    const noEmoji = !!opts && opts.emoji === false;
    const out = [];
    const re = /\uFFFC|[^\s\uFFFC]+/g;
    let m, wi = 0;
    while ((m = re.exec(text))) {
      let w = m[0];
      if (w === '\uFFFC') { out.push({ w, start: m.index, end: m.index + 1, pause: 'media', wi }); continue; }
      if (noEmoji) { w = w.replace(EMOJI, ''); if (!w) continue; }
      let pause = 'none';
      if (SENT.test(w)) pause = 'sentence';
      else if (PUNCT.test(w)) pause = 'punct';
      if (/^\s*\n/.test(text.slice(re.lastIndex))) pause = 'para'; // köprü: blok sınırı = '\n'
      out.push({ w, start: m.index, end: m.index + m[0].length, pause, wi });
      wi++;
    }
    return out;
  }

  // Ham dizgedeki odak harfinin (UTF-16) indeksi; baştaki tırnak/parantez atlanır, birleştirici işaretler sayılmaz.
  function orpIndex(word) {
    const lead = /^[^\p{L}\p{N}]*/u.exec(word)[0].length;
    const core = word.slice(lead).replace(/[^\p{L}\p{N}]+$/u, '');
    const bases = [];
    let off = 0;
    for (const ch of core) { if (!/\p{M}/u.test(ch)) bases.push(off); off += ch.length; }
    const n = bases.length;
    const o = n <= 1 ? 0 : n <= 5 ? 1 : n <= 9 ? 2 : n <= 13 ? 3 : 4;
    return lead + (bases[Math.min(o, n - 1)] || 0);
  }

  // Odak harfinin bittiği indeks: vekil çifti ve ardındaki birleştirici işaretler dahil.
  function focusEnd(text, i) {
    const m = /^(?:[\uD800-\uDBFF][\uDC00-\uDFFF]|[^])\p{M}*/u.exec(text.slice(i));
    return i + (m ? m[0].length : 1);
  }

  function splitLong(tok, max) {
    const w = tok.w;
    if (w.length <= max) return [tok];
    // Önce var olan tirelerden böl (tire önceki parçada kalır), sığanları birleştir.
    const groups = [];
    for (const p of w.match(/[^-]*-+|[^-]+$/g) || [w]) {
      const last = groups.length - 1;
      if (last >= 0 && groups[last].length + p.length <= max) groups[last] += p; else groups.push(p);
    }
    // Hâlâ uzun olan parçayı eşit boyda kes; vekil çiftini (surrogate pair) ortadan bölme.
    const pieces = [];
    for (const g of groups) {
      if (g.length <= max) { pieces.push(g); continue; }
      const size = Math.ceil(g.length / Math.ceil(g.length / (max - 1)));
      for (let i = 0; i < g.length;) {
        let e = Math.min(g.length, i + size);
        if (e < g.length && /[\uD800-\uDBFF]/.test(g[e - 1])) e++;
        pieces.push(g.slice(i, e));
        i = e;
      }
    }
    let off = 0;
    return pieces.map((p, idx) => {
      const last = idx === pieces.length - 1;
      const o = {
        w: last || p.endsWith('-') ? p : p + '-', start: tok.start + off,
        end: tok.start + off + p.length, pause: last ? tok.pause : 'none', split: true,
      };
      off += p.length;
      return o;
    });
  }

  function makeChunks(tokens, chunk, longSplit, mediaPause) {
    const flat = [];
    for (const t of tokens) {
      if (t.pause === 'media') { if (mediaPause === 0) continue; flat.push({ ...t, media: true }); continue; }
      for (const p of splitLong(t, longSplit)) flat.push({ ...p, wi: t.wi });
    }
    const out = [];
    for (let i = 0; i < flat.length;) {
      const first = flat[i];
      if (first.media) {
        out.push({ text: first.w, start: first.start, end: first.end, words: 1, pause: 'media', wi: first.wi, media: true });
        i++;
        continue;
      }
      const group = [first];
      i++;
      while (!first.split && group.length < chunk && i < flat.length && !flat[i].split && !flat[i].media
        && group[group.length - 1].pause === 'none') { group.push(flat[i]); i++; }
      const last = group[group.length - 1];
      out.push({
        text: group.map(g => g.w).join(' '), start: first.start, end: last.end,
        words: group.length, pause: last.pause, wi: first.wi,
      });
    }
    return out;
  }

  // ms cinsinden: show = kelimenin ekranda kalma süresi, blank = ardından boş ekran süresi.
  function chunkTimes(c, s, wpm) {
    if (c.media) return { show: s.mediaPause * 1000, blank: 0 };
    const base = (60000 / wpm) * c.words;
    const pct = c.pause === 'punct' ? s.pPause : c.pause === 'sentence' ? s.sPause : c.pause === 'para' ? s.parPause : 0;
    const extra = base * pct / 100;
    if (s.gap && (c.pause === 'sentence' || c.pause === 'para')) return { show: base, blank: extra };
    return { show: base + extra, blank: 0 };
  }

  function fmtRemaining(words, wpm) {
    if (!(words > 0) || !(wpm > 0)) return '—';
    const m = Math.round(words / wpm);
    if (m < 1) return '<1 dk';
    return m < 60 ? m + ' dk' : Math.floor(m / 60) + ' sa ' + (m % 60) + ' dk';
  }

  function wordsFmt(n) { return n >= 1000 ? (n / 1000).toFixed(1) + 'K' : String(n); }

  function tremorOffset(level, rnd) {
    if (!(level > 0)) return { x: 0, y: 0 };
    const r = rnd || Math.random;
    return { x: (r() * 2 - 1) * level, y: (r() * 2 - 1) * level };
  }

  return { DEFAULTS, COLORS, sanitizeSpeed, langKey, wpmFor, tokenize, orpIndex, focusEnd, makeChunks, chunkTimes, fmtRemaining, wordsFmt, tremorOffset };
});
