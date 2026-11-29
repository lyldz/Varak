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
