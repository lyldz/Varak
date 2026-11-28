// Kitap kıvrımı (deneysel): yakalanan sayfa görüntüsünü silindir etrafında büker.
// Foliate'e dokunmaz; canvas üstte durur, boş bırakılan yerlerde canlı sayfa görünür.
// Model: dikey katlanma çizgisi L, yarıçap R. Sayfanın L'nin sağındaki kısmı silindire sarılır,
// πR'den sonrası arka yüzü üstte olacak şekilde sola düz yatar. f = sayfa kenarının x'i.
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

  // dir 'n': yakalanan A kalkıyor, altta canlı yeni sayfa.
  // dir 'p': canlı önceki sayfa üstten iniyor, altta yakalanan A. Önceki sayfanın pikselleri yok:
  //          düz kısmı ve silindir önü boşluktan canlı görünür, arka yüzü kâğıt rengidir.
  function draw(ctx, o) {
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

  window.VarakCurl = { geom, doneAt, draw };
})();
