/* Atlama koruması: dipnota, içindekilere ya da kitabın sonuna bakmak "kaldığın yer"i değiştirmesin.
   Büyük bir ileri atlama bekletilir; oradan birkaç sayfa okunursa kaydedilir, geri dönülürse unutulur.
   Fikir: PrithirajN/Readync (MIT) sync/Jumps.kt. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakJump = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const BIG = 0.10;       // kitabın onda biri ve üstü "büyük" atlama...
  const MIN_PAGES = 5;    // ...ama çok kısa kitapta tek sayfa çevirmek atlama sayılmasın
  const PAGES_READ = 3;   // atlanan yerden bu kadar sayfa okununca kaydedilir
  const DWELL_MS = 5000;  // bundan kısa kalınan sayfa "okundu" sayılmaz (göz gezdirme)

  const isBig = (d, pages) => d >= BIG && !(pages > 0 && d * pages < MIN_PAGES);

  // state: bekleyen atlama (yoksa null). saved: kayıtlı "kaldığın yer", pct: ekrandaki yeni konum (0–1).
  // Dönüş: { state, save } — save true ise ekrandaki konum "kaldığın yer" olur.
  function step(state, saved, pct, now, pages) {
    const jumped = { state: { prev: pct, at: now, count: 0, mark: -1 }, save: false };
    if (!state) return isBig(pct - saved, pages) ? jumped : { state: null, save: true };
    if (Math.abs(pct - saved) < BIG) return { state: null, save: true }; // eski yerin yakınına dönüldü
    if (pct === state.prev) return { state, save: false };               // yalnızca yeniden yerleşim
    if (isBig(Math.abs(pct - state.prev), pages)) return jumped;         // başka uzak bir yere atlandı
    let { count, mark } = state;
    if (pct > state.prev && now - state.at >= DWELL_MS && state.prev > mark) { count++; mark = state.prev; }
    if (count >= PAGES_READ) return { state: null, save: true };
    return { state: { prev: pct, at: now, count, mark }, save: false };
  }

  return { step, BIG, PAGES_READ };
});
