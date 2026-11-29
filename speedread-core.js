(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakSpeed = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const DEFAULTS = {
    wpm: 210, chunk: 1, color: '#ff9800', lines: true, size: 35,
    pPause: 50, sPause: 50, parPause: 50, longSplit: 16, countdown: 1,
  };
  const COLORS = ['#f44336', '#ff9800', '#ffeb3b', '#4caf50', '#2196f3', '#e91e63'];
  const RANGE = {
    wpm: [50, 1500], chunk: [1, 4], size: [16, 80], pPause: [0, 300], sPause: [0, 300],
    parPause: [0, 300], longSplit: [8, 30], countdown: [0, 5],
  };

  function sanitizeSpeed(src) {
    const out = { ...DEFAULTS };
    if (!src || typeof src !== 'object') return out;
    for (const k of Object.keys(RANGE)) {
      const n = Number(src[k]);
      if (src[k] === '' || src[k] == null || !Number.isFinite(n)) continue;
      out[k] = Math.round(Math.min(RANGE[k][1], Math.max(RANGE[k][0], n)));
    }
    if (typeof src.color === 'string' && /^#[0-9a-f]{6}$/i.test(src.color)) out.color = src.color;
    if (typeof src.lines === 'boolean') out.lines = src.lines;
    return out;
  }

  const SENT = /[.!?…]["'”’)\]»]*$/;
  const PUNCT = /[,;:–—]["'”’)\]»]*$/;

  function tokenize(text) {
    const out = [];
    const re = /\S+/g;
    let m;
    while ((m = re.exec(text))) {
      const w = m[0];
      let pause = 'none';
      if (SENT.test(w)) pause = 'sentence';
      else if (PUNCT.test(w)) pause = 'punct';
      if (/^\s*\n/.test(text.slice(re.lastIndex))) pause = 'para'; // köprü: blok sınırı = '\n'
      out.push({ w, start: m.index, end: m.index + w.length, pause });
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

  function makeChunks(tokens, chunk, longSplit) {
    const flat = [];
    for (const t of tokens) flat.push(...splitLong(t, longSplit));
    const out = [];
    for (let i = 0; i < flat.length;) {
      const group = [flat[i]];
      i++;
      while (!group[0].split && group.length < chunk && i < flat.length && !flat[i].split
        && group[group.length - 1].pause === 'none') { group.push(flat[i]); i++; }
      const last = group[group.length - 1];
      out.push({
        text: group.map(g => g.w).join(' '), start: group[0].start, end: last.end,
        words: group.length, pause: last.pause,
      });
    }
    return out;
  }

  function chunkDelayMs(c, s) {
    const pct = c.pause === 'punct' ? s.pPause : c.pause === 'sentence' ? s.sPause : c.pause === 'para' ? s.parPause : 0;
    return (60000 / s.wpm) * c.words * (1 + pct / 100);
  }

  return { DEFAULTS, COLORS, sanitizeSpeed, tokenize, orpIndex, focusEnd, makeChunks, chunkDelayMs };
});
