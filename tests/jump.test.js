const test = require('node:test');
const assert = require('node:assert/strict');
const J = require('../jump-core.js');

const PAGES = 300;
// Bir okuyucu taklidi: saved = "kaldığın yer", her adım yeni ekran konumu + geçen saniye
function reader(saved, pages = PAGES) {
  let state = null, now = 0;
  return {
    get saved() { return saved; },
    get held() { return !!state; },
    go(pct, sec = 30) {
      now += sec * 1000;
      const r = J.step(state, saved, pct, now, pages);
      state = r.state;
      if (r.save) saved = pct;
      return saved;
    },
  };
}

test('sayfa sayfa okuma hemen kaydedilir', () => {
  const r = reader(0.20);
  assert.equal(r.go(0.203), 0.203);
  assert.equal(r.go(0.206), 0.206);
  assert.equal(r.held, false);
});

test('%10 altındaki ileri atlama ve geriye atlama hemen kaydedilir', () => {
  const r = reader(0.20);
  assert.equal(r.go(0.29), 0.29);
  assert.equal(r.go(0.02), 0.02);
  assert.equal(r.held, false);
});

test('büyük ileri atlama bekletilir, eski yer kalır', () => {
  const r = reader(0.20);
  assert.equal(r.go(0.95), 0.20);
  assert.equal(r.held, true);
});

test('atlanan yerden birkaç sayfa okunursa kaydedilir', () => {
  const r = reader(0.20);
  r.go(0.60);
  assert.equal(r.go(0.603), 0.20);
  assert.equal(r.go(0.606), 0.20);
  assert.equal(r.go(0.609), 0.609); // 3 sayfa okundu
  assert.equal(r.held, false);
});

test('hızlı hızlı çevirmek (göz gezdirme) okuma sayılmaz', () => {
  const r = reader(0.20);
  r.go(0.90);
  for (let i = 1; i <= 10; i++) r.go(0.90 + i * 0.003, 1);
  assert.equal(r.saved, 0.20);
  assert.equal(r.held, true);
});

test('ileri-geri aynı sayfayı çevirmek sayacı şişirmez', () => {
  const r = reader(0.20);
  r.go(0.60);
  for (let i = 0; i < 6; i++) { r.go(0.603); r.go(0.60); }
  assert.equal(r.saved, 0.20);
});

test('aynı konumun yeniden bildirilmesi (yerleşim) sayılmaz ve süreyi sıfırlamaz', () => {
  const r = reader(0.20);
  r.go(0.60);
  for (let i = 0; i < 6; i++) r.go(0.60);
  assert.equal(r.saved, 0.20);
});

test('geri dönülürse eski yer korunur ve bekleme biter', () => {
  const r = reader(0.20);
  r.go(0.95);
  assert.equal(r.go(0.20), 0.20);
  assert.equal(r.held, false);
  assert.equal(r.go(0.203), 0.203); // normal okuma sürer
});

test('beklerken başka uzak yere (geriye de) bakmak eski yeri bozmaz', () => {
  const r = reader(0.40);
  r.go(0.95);
  assert.equal(r.go(0.02), 0.40);
  assert.equal(r.go(0.70), 0.40);
  assert.equal(r.held, true);
  assert.equal(r.go(0.40), 0.40);
  assert.equal(r.held, false);
});

test('yeni bir atlama okuma sayacını sıfırlar', () => {
  const r = reader(0.10);
  r.go(0.50); r.go(0.503); r.go(0.506);
  r.go(0.80); r.go(0.803);
  assert.equal(r.saved, 0.10);
  r.go(0.806); r.go(0.809);
  assert.equal(r.saved, 0.809);
});

test('kısa kitapta tek sayfa çevirmek atlama sayılmaz', () => {
  const r = reader(0.0, 8);
  assert.equal(r.go(0.125), 0.125);
  assert.equal(r.held, false);
});

test('sayfa sayısı bilinmiyorsa yalnız yüzdeye bakılır', () => {
  const r = reader(0.20, 0);
  assert.equal(r.go(0.35), 0.20);
});
