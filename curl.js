// Kitap çevirme (Play Kitaplar tarzı): yakalanan sayfa parmağı izleyerek sola kayar, sol tarafı hafifçe büyür
// (sayfa izleyiciye doğru kalkar) ve sağ kenarından alttaki sayfaya yumuşak bir gölge düşer.
// Silindir kıvrımı yoktur. Foliate'e dokunmaz; canvas üstte durur, boş yerlerde canlı sayfa görünür.
// Sayısal değerler Play Kitaplar'ın ekran kaydından ölçüldü (bkz. tests/curl.test.js).
(function () {
  // f: W (düz) → -W (tamamen çevrilmiş). Sayfa kenarı (e) parmağı izler.
  // Ekran x'i (0..e) sayfanın X = s + k·x noktasına denk gelir; sayfanın sağ ucu (X = W) tam e'ye oturur.
  function flip(f, W) {
    const e = Math.max(0, Math.min(W, (f + W) / 2));
    const d = (W - e) / W; // ilerleme 0..1
    const k = 1 - 0.15 * Math.pow(d, 1.3); // kenara doğru çok az büyüme (ekran px başına sayfa px)
    const svL = 1 + 0.2 * (1 - Math.exp(-4 * d)); // sol kenarda dikey büyüme
    return {
      e, d, k, svL,
      s: W - k * e, // sayfanın ekranın sol ucuna denk gelen noktası: sola kayma
      svR: Math.min(1 + 0.22 * d, svL), // sağ kenarda dikey büyüme (sol kenardan fazla olmaz)
      shA: 0.2 + 0.15 * Math.min(1, d / 0.6), // kenar gölgesinin en koyu opaklığı
    };
  }

  function doneAt(f, W) { return flip(f, W).e <= 0.5; }

  // dir 'n': yakalanan sayfa sola kayıp gider, altta canlı yeni sayfa.
  // dir 'p': canlı önceki sayfa soldan gelir (kenarı e'de), altta yakalanan sayfa durur.
  //          Önceki sayfanın pikselleri yok: soldaki kısım düz canlı sayfadır, kenarına aynı gölge düşer.
  function draw(ctx, o) {
    const { W, H, f, dir, img, ready, paper, shade } = o;
    const g = flip(f, W);
    const sx = img ? img.width / W : 1, sy = img ? img.height / H : 1;
    ctx.clearRect(0, 0, W, H);
    if (!ready) { ctx.fillStyle = paper; ctx.fillRect(0, 0, W, H); }

    if (img) {
      if (dir === 'n') {
        const step = Math.max(2, Math.round(W / 90)); // ~90 dilim: sayfa eğimi gözle ayırt edilmez, çizim hafif kalır
        for (let x = 0; x < g.e; x += step) {
          const w = Math.min(step, g.e - x);
          const sv = g.svL + (g.svR - g.svL) * ((x + w / 2) / g.e);
          const X0 = g.s + g.k * x;
          ctx.drawImage(img, X0 * sx, 0, g.k * w * sx, H * sy, x, (H - H * sv) / 2, w + 0.5, H * sv);
        }
      } else if (g.e < W) {
        ctx.drawImage(img, g.e * sx, 0, (W - g.e) * sx, H * sy, g.e, 0, W - g.e, H);
      }
    }

    // sayfa kenarından alttaki sayfaya düşen gölge: kenarda en koyu, ~%13 genişlikte yumuşakça söner;
    // sayfa sol kenara varınca (n) ya da henüz gelmemişken (p) gölge de sönsün.
    const fade = Math.max(0, Math.min(1, g.e / (W * 0.12)));
    if (g.e < W && fade > 0) {
      const sw = W * 0.13;
      const a = g.shA * shade * fade;
      const gr = ctx.createLinearGradient(g.e, 0, g.e + sw, 0);
      gr.addColorStop(0, `rgba(0,0,0,${a})`);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gr;
      ctx.fillRect(g.e, 0, sw, H);
    }
  }

  window.VarakCurl = { flip, doneAt, draw };
})();
