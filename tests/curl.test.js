const test = require('node:test');
const assert = require('node:assert');
global.window = {};
require('../curl.js');
const { geom, doneAt } = window.VarakCurl;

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
