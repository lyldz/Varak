const test = require('node:test');
const assert = require('node:assert');
global.window = {};
require('../curl-gl.js');
const { geom, deform } = window.VarakCurlGL;
const W = 400, H = 800;

test('Kitap 3D: tutulan kenar noktası katlanınca parmağın altına oturur (silindir)', () => {
  for (const fx of [300, 100, -100, -350]) {
    const P0 = { x: W, y: 500 }, g = geom(P0, { x: fx, y: 500 }, W, H);
    const p = deform(P0.x, P0.y, g, H);
    assert.ok(Math.abs(p.x - g.p1.x) < 1e-6 && Math.abs(p.y - g.p1.y) < 1e-6, `f=${fx} → ${p.x},${p.y}`);
    assert.strictEqual(g.cone, 0);
  }
});

test('Kitap 3D: eksenin solu düz kalır, köşeden çekiş konik olur', () => {
  const g = geom({ x: W, y: 700 }, { x: 150, y: 600 }, W, H);
  assert.deepStrictEqual(deform(0, 0, g, H), { x: 0, y: 0, z: 0, theta: 0 });
  assert.ok(g.cone > 0);
  const p = deform(W, 700, g, H);
  assert.ok(p.z > 0 && Number.isFinite(p.x));
});

test('Kitap 3D: cilt sınırı — sayfa sol kenardan kopmaz', () => {
  const g = geom({ x: W, y: 400 }, { x: -900, y: 100 }, W, H);
  assert.ok(Math.hypot(g.p1.x, g.p1.y - 400) <= W + 1e-6);
  assert.ok(geom({ x: W, y: 400 }, { x: W, y: 400 }, W, H).flat);
});

test('Kitap 3D: fragment shader highp, karanlıkta arka yüz sızıntısı ve parlama kısılı', () => {
  const FS = window.VarakCurlGL.shaders.FS;
  assert.match(FS, /GL_FRAGMENT_PRECISION_HIGH[\s\S]*precision highp float/);
  assert.match(FS, /mix\(0\.07, 0\.04, uDark\)/);
  assert.match(FS, /\(1\.0 - uDark\) \* 0\.18/);
});
