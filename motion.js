/* Ortak hareket yardımcıları: anahtarlı güncelleme, FLIP, kayan sekme göstergesi,
   sayı/çubuk animasyonu ve "Geri al" kuyruğu. Süre ve eğriler style.css :root tokenlarından okunur.
   Hareket azaltma ve E-Ink temasında her şey anında olur. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakMotion = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const reduceMQ = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const on = () => !(reduceMQ && reduceMQ.matches) && !(document.body && document.body.dataset.theme === 'eink');

  let tokens = null;
  function tok() {
    if (!tokens) {
      const cs = getComputedStyle(document.documentElement);
      const v = n => cs.getPropertyValue(n).trim();
      const ms = (n, d) => { const x = v(n); return x ? parseFloat(x) * (/ms$/.test(x) ? 1 : 1000) : d; };
      tokens = {
        d1: ms('--dur-1', 180), d2: ms('--dur-2', 280), d3: ms('--dur-3', 280), count: ms('--dur-count', 280),
        out: v('--ease-out') || 'ease-out', spring: v('--ease-spring') || 'cubic-bezier(.2,.8,.2,1)',
      };
    }
    return tokens;
  }

  /* ---------- Anahtarlı güncelleme ----------
     spec: { key, sig, make(), update?(el), children?: spec[], into?(el) }.
     Aynı key+sig düğüm korunur (başka kaba da taşınabilir), listede olmayan kaldırılır. */
  function patch(container, specs) {
    const pool = new Map();
    const collect = el => {
      for (const c of el.children) {
        if (c._k !== undefined) pool.set(c._k, c);
        if (c._k === undefined || c._box) collect(c._box || c);
      }
    };
    collect(container);
    const apply = (parent, list) => {
      // Yeniden kullanılmayacak çocuklar önce çıkar; yoksa arkalarındaki her düğüm tek tek taşınır
      const keep = new Set();
      for (const s of list) { const el = pool.get(s.key); if (el && el._sig === s.sig) keep.add(el); }
      let i = 0;
      for (const s of list) {
        let el = pool.get(s.key);
        if (el && el._sig === s.sig) pool.delete(s.key);
        else { el = s.make(); el._k = s.key; el._sig = s.sig; }
        while (parent.children[i] && parent.children[i] !== el && !keep.has(parent.children[i])) parent.removeChild(parent.children[i]);
        if (parent.children[i] !== el) parent.insertBefore(el, parent.children[i] || null);
        if (s.update) s.update(el);
        if (s.children) {
          el._box = s.into ? s.into(el) : el;
          apply(el._box, s.children);
        }
        i++;
      }
      while (parent.children.length > i) parent.removeChild(parent.children[i]);
    };
    apply(container, specs);
  }

  /* ---------- FLIP: önce ölç, değiştir, farkı transform ile geri oynat ---------- */
  function flip(container, mutate) {
    if (!on() || !container.getClientRects().length) { mutate(); return; }
    const first = new Map();
    for (const el of container.querySelectorAll('[data-fk]')) first.set(el.dataset.fk, el.getBoundingClientRect());
    mutate();
    const moves = [];
    for (const el of container.querySelectorAll('[data-fk]')) {
      const b = el.getBoundingClientRect();
      if (b.width && b.right > 0 && b.left < innerWidth && b.bottom > 0 && b.top < innerHeight) {
        moves.push([el, first.get(el.dataset.fk), b]);
      }
    }
    const t = tok();
    for (const [el, a, b] of moves) {
      if (!a) {
        el.animate([{ opacity: 0, transform: 'translateY(18px) scale(.9)' }, { opacity: 1, transform: 'none' }], { duration: t.d3, easing: t.spring });
        continue;
      }
      const dx = a.left - b.left, dy = a.top - b.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      // Raf değiştiren sırt, rafın kırpma alanından geçemez: yerinde belirir
      if (Math.abs(dy) > b.height / 2 && el.classList.contains('spine')) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: t.d2 });
      else el.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: t.d3, easing: t.spring });
    }
  }

  /* Silinen öğe büzülüp kaybolur */
  function exit(els) {
    const list = [...els].filter(el => el.getClientRects().length);
    if (!on() || !list.length) return Promise.resolve();
    const t = tok();
    const anims = list.map(el => el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.8)' }], { duration: t.d1, easing: t.out, fill: 'forwards' }));
    return new Promise(res => {
      const done = () => res();
      Promise.all(anims.map(a => a.finished)).then(done, done);
      setTimeout(done, t.d1 + 100);
    });
  }

  /* ---------- Kayan sekme göstergesi (tüm segmentler için tek yardımcı) ----------
     Kapsayıcıdaki "button.on" altına tek gösterge koyar; sınıf değişimini kendisi izler.
     key: yeniden kurulan segmentlerin eski konumdan kayabilmesi için. */
  const segMem = new Map();
  function segment(box, key) {
    if (!box || box._seg || typeof ResizeObserver !== 'function') return;
    const ind = document.createElement('i');
    ind.className = 'segInd';
    ind.setAttribute('aria-hidden', 'true');
    box.classList.add('hasInd');
    box.append(ind);
    let ro = null, mo = null;
    const cleanup = () => {
      if (ro) { try { ro.disconnect(); } catch {} ro = null; }
      if (mo) { try { mo.disconnect(); } catch {} mo = null; }
    };
    let last = (key && segMem.get(key)) || null;
    const update = () => {
      if (!box.isConnected) { cleanup(); return; }
      const btn = box.querySelector(':scope > button.on');
      if (!btn || btn.hidden || !btn.offsetWidth) {
        ind.style.opacity = '0';
        if (!btn) last = null;
        return;
      }
      const g = { x: btn.offsetLeft, y: btn.offsetTop, w: btn.offsetWidth, h: btn.offsetHeight };
      const prev = last;
      ind.style.opacity = '1';
      if (prev && prev.x === g.x && prev.y === g.y && prev.w === g.w && prev.h === g.h && ind.style.width) return;
      last = g;
      if (key) segMem.set(key, g);
      ind.style.width = g.w + 'px';
      ind.style.height = g.h + 'px';
      const to = `translate(${g.x}px,${g.y}px)`;
      ind.style.transform = to;
      if (prev && on() && (prev.x !== g.x || prev.y !== g.y || prev.w !== g.w)) {
        const t = tok();
        ind.animate([{ transform: `translate(${prev.x}px,${prev.y}px) scale(${prev.w / g.w},${prev.h / g.h})` }, { transform: to }], { duration: t.d2, easing: t.spring });
      }
    };
    ro = new ResizeObserver(update);
    ro.observe(box);
    for (const b of box.querySelectorAll(':scope > button')) ro.observe(b);
    mo = new MutationObserver(update);
    mo.observe(box, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
    box._seg = update;
    box._segStop = cleanup;
    update();
  }

  /* ---------- Sayı ve çubuk animasyonu ---------- */
  const NUM = /(\d+(?:\.\d{3})*(?:,\d+)?)/;
  function countFrames(from, to) {
    const a = String(from).split(NUM), b = String(to).split(NUM);
    if (from === to || a.length !== b.length || a.length < 2 || a.some((s, i) => i % 2 === 0 && s !== b[i])) return null;
    const num = s => parseFloat(s.replace(/\./g, '').replace(',', '.'));
    return p => {
      if (p >= 1) return String(to);
      return b.map((s, i) => {
        if (i % 2 === 0) return s;
        const d = (s.split(',')[1] || '').length;
        return (num(a[i]) + (num(s) - num(a[i])) * p).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
      }).join('');
    };
  }

  const textMem = new Map();
  /* node: Text düğümü ya da yalnız metin içeren öğe */
  function count(node, text, key) {
    const prev = textMem.get(key);
    textMem.set(key, text);
    const frame = prev !== undefined && on() ? countFrames(prev, text) : null;
    if (node._raf) cancelAnimationFrame(node._raf);
    node.textContent = frame ? frame(0) : text;
    if (!frame) return;
    const dur = tok().count;
    let t0 = 0;
    const step = now => {
      t0 = t0 || now;
      const p = Math.min(1, (now - t0) / dur);
      node.textContent = frame(1 - Math.pow(1 - p, 3));
      node._raf = p < 1 ? requestAnimationFrame(step) : 0;
    };
    node._raf = requestAnimationFrame(step);
  }

  const barMem = new Map();
  /* İlerleme çubuğu: yalnız transform. key verilirse yeniden kurulan çubuk eski değerden dolar. */
  function bar(el, pct, key, axis = 'X') {
    if (!el) return;
    const r = Math.max(0, Math.min(1, (pct || 0) / 100));
    el.style.transform = `scale${axis}(${r})`;
    if (!key) return;
    const prev = barMem.get(key);
    barMem.set(key, r);
    if (prev === undefined || prev === r || !on()) return;
    const t = tok();
    el.animate([{ transform: `scale${axis}(${prev})` }, { transform: `scale${axis}(${r})` }], { duration: t.d3, easing: t.out });
  }

  /* ---------- Çıkış animasyonlu gizleme ---------- */
  function show(el) {
    el.classList.remove('closing');
    clearTimeout(el._hideT);
    el.hidden = false;
  }
  function hide(el, after) {
    if (!el || el.hidden || el.classList.contains('closing')) return;
    const done = () => {
      clearTimeout(el._hideT);
      el.classList.remove('closing');
      el.hidden = true;
      if (after) after();
    };
    if (!on()) { done(); return; }
    el.classList.add('closing');
    el._hideT = setTimeout(done, tok().d2);
  }
  const isOpen = el => !!el && !el.hidden && !el.classList.contains('closing');

  /* <details class="adv">: yumuşak açılıp kapanma */
  function accordion(det, summary, onToggle) {
    if (det.open) det.classList.add('show');
    summary.addEventListener('click', e => {
      e.preventDefault();
      clearTimeout(det._t);
      const opening = !det.classList.contains('show');
      if (opening) {
        det.open = true;
        if (on()) det.getBoundingClientRect(); // Açık durum anında çizilsin, yalnız opaklık geçişi oynasın
        det.classList.add('show');
      } else {
        det.classList.remove('show');
        if (on()) det._t = setTimeout(() => { det.open = false; }, tok().d2);
        else det.open = false;
      }
      if (onToggle) onToggle(opening);
    });
  }

  /* ---------- "Silindi · Geri al" kuyruğu ----------
     add: hemen gizle, süre dolunca commit. undo: en son eklenen geri döner. */
  function createPending(opts = {}) {
    const delay = opts.delay || 5000;
    const set = opts.set || ((f, ms) => setTimeout(f, ms));
    const clear = opts.clear || (id => clearTimeout(id));
    const onChange = opts.onChange || (() => {});
    const items = new Map();
    const take = key => {
      const it = items.get(key);
      if (!it) return null;
      clear(it.timer);
      items.delete(key);
      onChange();
      return it;
    };
    const commit = key => { const it = take(key); return it ? it.commit() : undefined; };
    return {
      add(key, it) {
        take(key);
        items.set(key, { ...it, timer: set(() => commit(key), delay) });
        onChange();
      },
      undo() {
        const key = [...items.keys()].pop();
        const it = key === undefined ? null : take(key);
        return it ? it.undo() : undefined;
      },
      flush() { return Promise.all([...items.keys()].map(commit)); },
      has: key => items.has(key),
      size: () => items.size,
      last: () => [...items.values()].pop(),
    };
  }

  return { on, tok, patch, flip, exit, segment, countFrames, count, bar, show, hide, isOpen, accordion, createPending };
});
