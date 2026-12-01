const test = require('node:test');
const assert = require('node:assert');
global.window = {};
require('../play-curl.js');
const { geom, deform } = window.VarakPlayCurl;
const W = 400, H = 800;

test('Yaprak 3D: tutulan kenar noktası katlanınca parmağın altına oturur (silindir)', () => {
  for (const fx of [300, 100, -100, -350]) {
    const P0 = { x: W, y: 500 }, g = geom(P0, { x: fx, y: 500 }, W, H);
    const p = deform(P0.x, P0.y, g, H);
    assert.ok(Math.abs(p.x - g.p1.x) < 1e-6 && Math.abs(p.y - g.p1.y) < 1e-6, `f=${fx} → ${p.x},${p.y}`);
    assert.strictEqual(g.cone, 0);
  }
});

test('Yaprak 3D: eksenin solu düz kalır, köşeden çekiş konik olur', () => {
  const g = geom({ x: W, y: 700 }, { x: 150, y: 600 }, W, H);
  assert.deepStrictEqual(deform(0, 0, g, H), { x: 0, y: 0, z: 0, theta: 0 });
  assert.ok(g.cone > 0);
  const p = deform(W, 700, g, H);
  assert.ok(p.z > 0 && Number.isFinite(p.x));
});

test('Yaprak 3D: cilt sınırı — sayfa sol kenardan kopmaz', () => {
  const g = geom({ x: W, y: 400 }, { x: -900, y: 100 }, W, H);
  assert.ok(Math.hypot(g.p1.x, g.p1.y - 400) <= W + 1e-6);
  assert.ok(geom({ x: W, y: 400 }, { x: W, y: 400 }, W, H).flat);
});

test('Yaprak 3D: arka kanat gölge mesafesi (backReach) ve 3D yükseklik (z=2R) doğru hesaplanır', () => {
  const gFlat = geom({ x: W, y: 400 }, { x: W, y: 400 }, W, H);
  const gSmall = geom({ x: W, y: 400 }, { x: 350, y: 400 }, W, H);
  const gDeep = geom({ x: W, y: 400 }, { x: -100, y: 400 }, W, H);
  assert.strictEqual(gFlat.backReach, 0);
  assert.ok(gDeep.backReach > gSmall.backReach && gSmall.backReach > 0);
  const tip = deform(W, 400, gDeep, H);
  assert.ok(Math.abs(tip.z - 2 * gDeep.R) < 1e-6, `tip.z=${tip.z}, 2R=${2 * gDeep.R}`);
  assert.strictEqual(tip.theta, Math.PI);
});
