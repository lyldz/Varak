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

test('Play tarzı çevirme: videodan ölçülen değerlere uyar (W = 270)', () => {
  const W = 270;
  // [kenar x, sayfanın ekranın solundaki noktası s, sol dikey ölçek, sağ dikey ölçek]
  const measured = [[236, 34, 1.07, 1.015], [206, 72, 1.135, 1.035], [177, 100, 1.17, 1.055], [141, 136, 1.16, 1.095], [80, 198, 1.19, 1.155]];
  for (const [e, s, svL, svR] of measured) {
    const g = flip(2 * e - W, W);
    assert.ok(Math.abs(g.s - s) <= 4, `e=${e} s=${g.s.toFixed(1)} ölçülen ${s}`);
    assert.ok(Math.abs(g.svL - svL) <= 0.03, `e=${e} svL=${g.svL.toFixed(3)} ölçülen ${svL}`);
    assert.ok(Math.abs(g.svR - svR) <= 0.04, `e=${e} svR=${g.svR.toFixed(3)} ölçülen ${svR}`);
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
