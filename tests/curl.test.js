const test = require('node:test');
const assert = require('node:assert');
global.window = {};
require('../curl.js');
const { geom, doneAt, flip, flipDone } = window.VarakCurl;

test('kıvrım: sayfa kenarı parmağın (f) olduğu yerde kalır', () => {
  const W = 400;
  for (let f = W - 10; f > -W; f -= 37) {
    const { L, R } = geom(f, W);
    const edge = L - (W - L - Math.PI * R); // arka yüz düz kısmının sol ucu = sayfa kenarı
    assert.ok(Math.abs(edge - f) < 1e-6, `f=${f} kenar=${edge}`);
    assert.ok(R > 0 && R <= W * 0.11 + 1e-9);
  }
});

test('kıvrım: başta düz, sonda tamamen çevrilmiş', () => {
  const W = 360;
  assert.ok(geom(W, W).L >= W - 1);
  assert.ok(!doneAt(W, W) && !doneAt(0, W));
  assert.ok(doneAt(-W * 1.05, W));
  assert.ok(doneAt(-W, W));
});

// f: sürükleme parametresi (W = düz, -W = tamamen çevrilmiş); sayfa kenarı parmağı izler: e = (f + W) / 2.
test('Play tarzı çevirme: sayfa kenarı parmağın olduğu yerde kalır', () => {
  const W = 400;
  for (let f = W; f > -W; f -= 37) {
    const { e } = flip(f, W);
    assert.ok(Math.abs(e - Math.max(0, (f + W) / 2)) < 1e-9, `f=${f} e=${e}`);
  }
});

test('Play tarzı çevirme: başta düz, sayfanın sağ kenarı hep kenara (e) denk gelir', () => {
  const W = 360;
  const z = flip(W, W);
  assert.strictEqual(z.s, 0); assert.strictEqual(z.k, 1); assert.strictEqual(z.svL, 1); assert.strictEqual(z.svR, 1);
  for (let f = W; f > -W; f -= 23) {
    const g = flip(f, W);
    assert.ok(Math.abs(g.s + g.k * g.e - W) < 1e-9, `f=${f}`); // sayfanın son noktası (X = W) ekranda e'de
    assert.ok(g.svL >= g.svR && g.svR >= 1, `f=${f} svL=${g.svL} svR=${g.svR}`);
  }
});

// Play Kitaplar'ın iki ekran kaydından ölçülen değerler. d = (W − e) / W (ilerleme).
test('Play tarzı çevirme: ölçülen kayma ve dikey büyüme (iki kayıt)', () => {
  const W = 270;
  // [d, sol dikey ölçek]: kayıt 1 ve kayıt 2
  const svL = [[0.126, 1.07], [0.237, 1.135], [0.344, 1.17], [0.478, 1.16], [0.704, 1.19], [0.27, 1.10], [0.42, 1.14], [0.58, 1.17]];
  for (const [d, v] of svL) {
    const gg = flip(W * (1 - 2 * d), W); // f = 2e − W, e = W(1 − d) → f = W(1 − 2d)
    assert.ok(Math.abs(gg.svL - v) <= 0.04, `d=${d} svL=${gg.svL.toFixed(3)} ölçülen ${v}`);
    // kayma: sayfa ekranın solundan d·W kadar kaymış olmalı (iki kaydın ortası, ±0,05 W)
    assert.ok(Math.abs(gg.s - d * W) <= 0.05 * W, `d=${d} s=${gg.s.toFixed(1)} beklenen ≈ ${(d * W).toFixed(1)}`);
  }
});

test('Play tarzı çevirme: eğim — sol/sağ satır aralığı oranı ölçülene uyar', () => {
  // [d, svL/svR]: kayıt 2'de e/W = .81, .66, .52, .36 için ölçüldü
  for (const [d, ratio] of [[0.19, 1.085], [0.34, 1.12], [0.48, 1.075], [0.64, 1.038]]) {
    const g = flip(360 * (1 - 2 * d), 360);
    const r = g.svL / g.svR;
    assert.ok(Math.abs(r - ratio) <= 0.03, `d=${d} oran ${r.toFixed(3)} ölçülen ${ratio}`);
  }
});

test('Play tarzı çevirme: kenar gölgesi dar ve net (≈%9-10 genişlik, en koyu ≈0,3-0,35)', () => {
  for (const d of [0.2, 0.35, 0.5, 0.7]) {
    const g = flip(360 * (1 - 2 * d), 360);
    assert.ok(g.shW >= 0.085 && g.shW <= 0.105, `shW=${g.shW}`);
    assert.ok(g.shA >= 0.28 && g.shA <= 0.36, `d=${d} shA=${g.shA}`);
  }
});

test('Play tarzı çevirme: tamamen çevrilince biter', () => {
  const W = 360;
  assert.ok(!flipDone(W, W) && !flipDone(0, W));
  assert.ok(flipDone(-W * 1.05, W));
  assert.ok(flipDone(-W, W));
});

// Kitap 2 geri çevirme: önceki sayfa canlı olduğundan piksel yok; aynı model CSS matrix3d ile canlı sayfaya uygulanır.
// matrix3d (sütun-öncelikli) ile (X, Y) noktasını ekrana yansıtır.
function project(m, X, Y) {
  const x = m[0] * X + m[4] * Y + m[12], y = m[1] * X + m[5] * Y + m[13], w = m[3] * X + m[7] * Y + m[15];
  return { x: x / w, y: y / w, w };
}

test('Kitap 2 geri çevirme: başta birim dönüşüm', () => {
  const W = 360, H = 700;
  const { m } = window.VarakCurl.flipMatrix(W, W, H);
  for (const [X, Y] of [[0, 0], [W, H], [123, 456]]) {
    const p = project(m, X, Y);
    assert.ok(Math.abs(p.x - X) < 1e-6 && Math.abs(p.y - Y) < 1e-6, `(${X},${Y}) → (${p.x},${p.y})`);
  }
});

test('Kitap 2 geri çevirme: sayfanın sağ ucu e\'ye, ekranın sol ucuna denk gelen nokta 0\'a oturur', () => {
  const W = 360, H = 700;
  for (let f = W - 20; f > -W; f -= 41) {
    const g = window.VarakCurl.flip(f, W);
    const { m } = window.VarakCurl.flipMatrix(f, W, H);
    const right = project(m, W, H / 2), left = project(m, g.s, H / 2);
    assert.ok(Math.abs(right.x - g.e) < 1e-6, `f=${f} sağ uç ${right.x} e=${g.e}`);
    assert.ok(Math.abs(left.x) < 1e-6, `f=${f} sol uç ${left.x}`);
    // dikey ölçek: ekranın solunda svL, sağ uçta svR (sayfa ortasından uzaklık oranı)
    const y0 = project(m, g.s, H / 2 + 100).y - project(m, g.s, H / 2).y;
    const y1 = project(m, W, H / 2 + 100).y - project(m, W, H / 2).y;
    assert.ok(Math.abs(y0 / 100 - g.svL) < 1e-6, `f=${f} svL ${y0 / 100} beklenen ${g.svL}`);
    assert.ok(Math.abs(y1 / 100 - g.svR) < 1e-6, `f=${f} svR ${y1 / 100} beklenen ${g.svR}`);
    assert.ok(project(m, 0, 0).w > 0 && project(m, W, 0).w > 0, `f=${f} w pozitif`);
  }
});

test('Kitap 2 geri çevirme: tamamen kapalıyken (f=-W) sonlu matris üretir', () => {
  const { m } = window.VarakCurl.flipMatrix(-360, 360, 700);
  assert.equal(m.length, 16);
  for (const v of m) assert.ok(Number.isFinite(v), `matris değeri sonlu değil: ${v}`);
});
