// Kitap çevirme efektleri (canvas, Foliate'e dokunmaz; canvas üstte durur, boş yerlerde canlı sayfa görünür).
//  - Kitap   (style 'cylinder'): yakalanan sayfa silindir etrafında kıvrılır.
//  - Kitap 2 (style 'flip'): Play Kitaplar gibi sayfa parmağı izleyerek sola kayar, sol tarafı hafifçe büyür,
//    kenarından alttaki sayfaya yumuşak gölge düşer. Sayısal değerler Play Kitaplar'ın ekran kaydından ölçüldü.
(function () {
  const PI = Math.PI;

  // f: W (düz) → -W (tamamen çevrilmiş).
  function geom(f, W) {
    const span = Math.max(0, W - f);
    const R = Math.max(0.5, Math.min(W * 0.11, span * 0.22));
    const L = Math.min(W, (f + W - PI * R) / 2);
    return { L, R };
  }

  function doneAt(f, W) { const { L, R } = geom(f, W); return L + R <= 0; }

  // Kitap (silindir): dir 'n': yakalanan A kalkıyor, altta canlı yeni sayfa.
  // dir 'p': canlı önceki sayfa üstten iniyor, altta yakalanan A. Önceki sayfanın pikselleri yok:
  //          düz kısmı ve silindir önü boşluktan canlı görünür, arka yüzü kâğıt rengidir.
  function drawCylinder(ctx, o) {
    const { W, H, f, dir, img, ready, paper, shade } = o;
    const { L, R } = geom(f, W);
    const sx = img ? img.width / W : 1, sy = img ? img.height / H : 1;
    const flatBackW = Math.max(0, W - L - PI * R);
    const backLeft = L - flatBackW;
    ctx.clearRect(0, 0, W, H);
    if (!ready) { ctx.fillStyle = paper; ctx.fillRect(0, 0, W, H); }

    if (dir === 'n') {
      if (L > 0 && img) ctx.drawImage(img, 0, 0, L * sx, H * sy, 0, 0, L, H);
    } else {
      const x0 = Math.max(0, L + R);
      if (x0 < W && img) ctx.drawImage(img, x0 * sx, 0, (W - x0) * sx, H * sy, x0, 0, W - x0, H);
    }

    // alttaki sayfaya düşen gölge
    // Play Kitaplar'daki gibi geniş ve belirgin
    // Kıvrım sol kenara varınca gölge yumuşakça söner; yoksa canvas gizlenirken gölge birden kaybolur.
    const fade = Math.max(0, Math.min(1, (L + R) / (W * 0.15)));
    if (L + R < W && fade > 0) {
      const sw = Math.max(R * 1.6, W * 0.1);
      const g = ctx.createLinearGradient(L + R, 0, L + R + sw, 0);
      g.addColorStop(0, `rgba(0,0,0,${0.4 * shade * fade})`);
      g.addColorStop(0.35, `rgba(0,0,0,${0.18 * shade * fade})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(L + R, 0, sw, H);
    }

    // silindirin ön yüzü (θ 0..π/2), x' = L + R·sinθ
    const step = 1.5;
    for (let d = 0; d < (PI / 2) * R && L + d < W; d += step) {
      const t0 = d / R, t1 = Math.min(PI / 2, (d + step) / R);
      const x0 = L + R * Math.sin(t0), x1 = L + R * Math.sin(t1);
      const w = Math.max(0.6, x1 - x0) + 0.4;
      if (dir === 'n' && img) ctx.drawImage(img, (L + d) * sx, 0, step * sx, H * sy, x0, 0, w, H);
      ctx.fillStyle = `rgba(0,0,0,${(0.04 + 0.3 * (1 - Math.cos(t0))) * shade})`;
      ctx.fillRect(x0, 0, w, H);
    }

    // arka yüz: düz kısım
    if (flatBackW > 0) {
      const g = ctx.createLinearGradient(backLeft, 0, backLeft - R * 0.9, 0);
      g.addColorStop(0, `rgba(0,0,0,${0.22 * shade})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(backLeft - R * 0.9, 0, R * 0.9, H);
      ctx.fillStyle = paper;
      ctx.fillRect(backLeft, 0, flatBackW, H);
      if (dir === 'n' && img) {
        // kâğıdın arkasından soluk, aynalanmış metin
        ctx.save();
        ctx.globalAlpha = 0.1;
        ctx.translate(backLeft + flatBackW, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(img, (L + PI * R) * sx, 0, flatBackW * sx, H * sy, 0, 0, flatBackW, H);
        ctx.restore();
      }
    }
    // arka yüz: silindirin üst yarısı (θ π/2..π)
    for (let d = (PI / 2) * R; d < PI * R; d += step) {
      const t0 = d / R, t1 = Math.min(PI, (d + step) / R);
      const xa = L + R * Math.sin(t1), xb = L + R * Math.sin(t0);
      const w = Math.max(0.6, xb - xa) + 0.4;
      ctx.fillStyle = paper;
      ctx.fillRect(xa, 0, w, H);
      ctx.fillStyle = `rgba(0,0,0,${0.16 * Math.sin(t0) * shade})`;
      ctx.fillRect(xa, 0, w, H);
    }
  }


  // f: W (düz) → -W (tamamen çevrilmiş). Sayfa kenarı (e) parmağı izler.
  // Ekran x'i (0..e) sayfanın X = s + k·x noktasına denk gelir; sayfanın sağ ucu (X = W) tam e'ye oturur.
  function flip(f, W) {
    const e = Math.max(0, Math.min(W, (f + W) / 2));
    const d = (W - e) / W; // ilerleme 0..1
    const k = 1 - 0.06 * Math.pow(d, 1.3); // sayfa neredeyse sıkışmadan kayar (iki kayıtta k ≈ 0,95-1,05)
    const svL = 1 + 0.2 * (1 - Math.exp(-4 * d)); // sol kenarda dikey büyüme
    return {
      e, d, k, svL,
      s: W - k * e, // sayfanın ekranın sol ucuna denk gelen noktası: sola kayma
      svR: Math.min(1 + 0.35 * d * d, svL), // sağ kenarda dikey büyüme: önce yerinde, sonra hızlanır; sol/sağ oranı en çok orta turda (≈1,12)
      shA: 0.28 + 0.07 * Math.min(1, d / 0.4), // kenar gölgesinin en koyu opaklığı (Play: ≈0,3-0,35)
      shW: 0.095, // gölge genişliği (ekran genişliğinin oranı; Play ≈ %9-10)
    };
  }

  // Kitap 2 geri çevirme: önceki sayfa canlı olduğundan pikselleri yok. Aynı model, canlı sayfaya CSS matrix3d ile uygulanır:
  //   x' = (αX + β) / (γX + 1),   y' = yc + σ0 (Y − yc) / (γX + 1)      (X, Y: sayfa koordinatları)
  // Koşullar: ekranın sol ucuna denk gelen X = s → x' = 0 (dikey ölçek svL), sayfanın sağ ucu X = W → x' = e (dikey ölçek svR).
  // Dönüş: sütun-öncelikli 16 sayı (CSS matrix3d) ve e.
  function flipMatrix(f, W, H) {
    const g = flip(f, W);
    const e = Math.max(1, g.e);
    const s = Math.min(g.s, W - 1);
    const r = g.svL / g.svR; // ≥ 1
    const den = W - r * s;
    const gam = Math.abs(den) > 1e-6 ? (r - 1) / den : 0;
    const sig0 = g.svL * (gam * s + 1);
    const span = Math.max(1e-3, W - s);
    const alpha = e * (gam * W + 1) / span;
    const beta = -alpha * s;
    const yc = H / 2;
    return { e, m: [alpha, yc * gam, 0, gam, 0, sig0, 0, 0, 0, 0, 1, 0, beta, yc * (1 - sig0), 0, 1] };
  }

  function flipDone(f, W) { return flip(f, W).e <= 0.5; }

  // Kitap 2 (Play Kitaplar): dir 'n': yakalanan sayfa sola kayıp gider, altta canlı yeni sayfa.
  // dir 'p': canlı önceki sayfa soldan gelir (kenarı e'de), altta yakalanan sayfa durur.
  //          Önceki sayfanın pikselleri yok: soldaki kısım düz canlı sayfadır, kenarına aynı gölge düşer.
  function drawFlip(ctx, o) {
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
      const sw = W * g.shW;
      const a = g.shA * shade * fade;
      const gr = ctx.createLinearGradient(g.e, 0, g.e + sw, 0);
      gr.addColorStop(0, `rgba(0,0,0,${a})`);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gr;
      ctx.fillRect(g.e, 0, sw, H);
    }
  }

  function draw(ctx, o) { return o.style === 'flip' ? drawFlip(ctx, o) : drawCylinder(ctx, o); }

  window.VarakCurl = { geom, doneAt, flip, flipDone, flipMatrix, draw };
})();
