const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../motion.js');

/* Anahtarlı güncelleme için küçük sahte DOM */
class El {
  constructor(name) { this.name = name; this.children = []; this.parentNode = null; }
  insertBefore(n, ref) {
    if (n.parentNode) n.parentNode.removeChild(n);
    const i = ref ? this.children.indexOf(ref) : this.children.length;
    this.children.splice(i, 0, n); n.parentNode = this; return n;
  }
  removeChild(n) { this.children.splice(this.children.indexOf(n), 1); n.parentNode = null; return n; }
}
let made = 0;
const spec = (key, sig = '1', extra = {}) => ({ key, sig, make: () => { made++; return new El(key); }, ...extra });
const names = el => el.children.map(c => c.name);

test('patch: aynı anahtar ve imza düğümü yeniden kullanır, silinen tek başına kalkar', () => {
  const root = new El('root');
  M.patch(root, [spec('a'), spec('b'), spec('c')]);
  const [a, , c] = root.children;
  made = 0;
  M.patch(root, [spec('a'), spec('c')]);
  assert.deepStrictEqual(names(root), ['a', 'c']);
  assert.strictEqual(root.children[0], a);
  assert.strictEqual(root.children[1], c);
  assert.strictEqual(made, 0);
});

test('patch: baştaki öğe silinince ya da yenilenince kalanlar DOM\'da yerinden oynatılmaz', () => {
  const root = new El('root');
  M.patch(root, [spec('a'), spec('b'), spec('c'), spec('d')]);
  let moves = 0;
  const insert = root.insertBefore.bind(root);
  root.insertBefore = (n, ref) => { moves++; return insert(n, ref); };
  M.patch(root, [spec('b'), spec('c'), spec('d')]);
  assert.strictEqual(moves, 0);
  M.patch(root, [spec('b', '2'), spec('c'), spec('d')]);
  assert.strictEqual(moves, 1);
  assert.deepStrictEqual(names(root), ['b', 'c', 'd']);
});

test('patch: imza değişince yalnız o düğüm yeniden kurulur; sıra güncellenir', () => {
  const root = new El('root');
  M.patch(root, [spec('a'), spec('b')]);
  const [a, b] = root.children;
  made = 0;
  M.patch(root, [spec('b'), spec('a', '2')]);
  assert.deepStrictEqual(names(root), ['b', 'a']);
  assert.strictEqual(root.children[0], b);
  assert.notStrictEqual(root.children[1], a);
  assert.strictEqual(made, 1);
});

test('patch: düğüm raflar arasında taşınır (yeniden kurulmaz)', () => {
  const root = new El('root');
  const rack = (key, ids) => spec(key, '1', { children: ids.map(i => spec(i)) });
  M.patch(root, [rack('r0', ['a', 'b']), rack('r1', ['c'])]);
  const c = root.children[1].children[0];
  made = 0;
  M.patch(root, [rack('r0', ['a', 'c'])]);
  assert.deepStrictEqual(names(root), ['r0']);
  assert.deepStrictEqual(names(root.children[0]), ['a', 'c']);
  assert.strictEqual(root.children[0].children[1], c);
  assert.strictEqual(made, 0);
});

test('patch: update her turda çağrılır (güncel kitap verisi)', () => {
  const root = new El('root'), seen = [];
  const s = v => spec('a', '1', { update: el => { el.data = v; seen.push(v); } });
  M.patch(root, [s(1)]); M.patch(root, [s(2)]);
  assert.deepStrictEqual(seen, [1, 2]);
  assert.strictEqual(root.children[0].data, 2);
});

test('countFrames: aynı kalıptaki sayılar arasında sayar', () => {
  const f = M.countFrames('10 dk', '30 dk');
  assert.strictEqual(f(0), '10 dk');
  assert.strictEqual(f(0.5), '20 dk');
  assert.strictEqual(f(1), '30 dk');
});

test('countFrames: Türkçe binlik/ondalık biçimini korur', () => {
  assert.strictEqual(M.countFrames('1.000 sayfa', '3.000 sayfa')(0.5), '2.000 sayfa');
  assert.strictEqual(M.countFrames('1,0 em', '2,0 em')(0.5), '1,5 em');
});

test('countFrames: kalıp farklıysa ya da değişiklik yoksa null', () => {
  assert.strictEqual(M.countFrames('55 dk', '1 sa 5 dk'), null);
  assert.strictEqual(M.countFrames('5 gün', '5 gün'), null);
  assert.strictEqual(M.countFrames('', '5 gün'), null);
});

function fakeClock() {
  let now = 0, seq = 0; const timers = new Map();
  return {
    now: () => now,
    set: (fn, ms) => { timers.set(++seq, { fn, at: now + ms }); return seq; },
    clear: id => timers.delete(id),
    tick(ms) {
      now += ms;
      for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (t.at <= now) { timers.delete(id); t.fn(); }
    },
  };
}
const pending = () => {
  const clock = fakeClock(), log = [];
  const q = M.createPending({ delay: 5000, set: clock.set, clear: clock.clear, now: clock.now, onChange: () => {} });
  const add = k => q.add(k, { commit: () => log.push('sil:' + k), undo: () => log.push('geri:' + k) });
  return { clock, log, q, add };
};

test('Geri al: süre dolunca kalıcı siler', () => {
  const { clock, log, q, add } = pending();
  add('a');
  clock.tick(4999);
  assert.ok(q.has('a'));
  assert.deepStrictEqual(log, []);
  clock.tick(1);
  assert.deepStrictEqual(log, ['sil:a']);
  assert.ok(!q.has('a'));
});

test('Geri al: son silineni geri getirir, öncekiler kendi süresinde silinir', () => {
  const { clock, log, q, add } = pending();
  add('a'); clock.tick(2000); add('b');
  q.undo();
  assert.deepStrictEqual(log, ['geri:b']);
  assert.strictEqual(q.size(), 1);
  clock.tick(3000);
  assert.deepStrictEqual(log, ['geri:b', 'sil:a']);
});

test('Geri al: flush bekleyenlerin hepsini hemen siler', () => {
  const { clock, log, q, add } = pending();
  add('a'); add('b');
  q.flush();
  clock.tick(10000);
  assert.deepStrictEqual(log, ['sil:a', 'sil:b']);
  assert.strictEqual(q.size(), 0);
});

/* Stil sözleşmeleri */
const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

test('hareket tokenları :root içinde bir kez tanımlı', () => {
  for (const t of ['--dur-1', '--dur-2', '--dur-3', '--ease-out', '--ease-spring']) {
    assert.strictEqual(css.split(t + ':').length - 1, 1, t);
  }
});

test('düzen tetikleyen width/height geçişi ve rozetlerde blur kalmadı', () => {
  assert.doesNotMatch(css, /transition:[^;}]*\b(width|height)\b/);
  for (const sel of ['.shelf-b .cv-act{', '.cv-ser{', '.cv-tr{']) {
    const i = css.indexOf(sel);
    assert.ok(i >= 0, sel);
    assert.doesNotMatch(css.slice(i, css.indexOf('}', i)), /backdrop-filter/, sel);
  }
  assert.doesNotMatch(css, /@keyframes updPulse|\.updTopIcon[^{}]*\{[^{}]*animation:/);
});

test('motion.js paket listelerinde', () => {
  for (const f of ['scripts/build-www.js', 'sw.js', '.github/workflows/android.yml', 'index.html']) {
    assert.match(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), /motion\.js/, f);
  }
});

const rule = sel => { const i = css.indexOf('\n' + sel + '{'); assert.ok(i >= 0, sel); return css.slice(i, css.indexOf('}', i) + 1); };

test('süre tokenları: CSS ve motion.js yedekleri aynı ve ≤300 ms', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'motion.js'), 'utf8');
  for (const [name, key, ms] of [['--dur-1', 'd1', 180], ['--dur-2', 'd2', 280], ['--dur-3', 'd3', 280], ['--dur-count', 'count', 280]]) {
    assert.match(css, new RegExp(name + ':' + ms + 'ms'), name);
    assert.ok(js.includes(`${key}: ms('${name}', ${ms})`), 'yedek ' + name);
  }
  assert.match(css, /--ease-spring:cubic-bezier\(\.2,\.8,\.2,1\)/);
  assert.doesNotMatch(css, /--ease-spring:cubic-bezier\(\.34,1\.45/);
});

test('sabit UI süreleri ≤300 ms; .spin ve #mAsk belgelenmiş istisna', () => {
  assert.match(css, /#toast\.drop\{animation:toastDrop 280ms/);
  assert.match(css, /#toast\.drop \.toastTxt\{[^}]*animation:toastDropTxt 180ms var\(--ease-out\) 80ms/);
  assert.match(css, /#home\{[^}]*animation:rise \.28s/);
  for (const sel of ['curl-n', 'curl-p', 'flip-n', 'flip-p']) {
    assert.match(css, new RegExp('#pageTurnFx\\.' + sel + '::before\\{[^}]*var\\(--pt-dur,280ms\\)'));
  }
  assert.match(css, /\.spin\{[^}]*animation:sp \.8s linear infinite/);
  assert.match(css, /\.askA\.wait svg\{animation:askWait 1\.8s/);
  assert.match(css, /#mAsk \.askSkelLine\{animation:askWait 1\.4s/);
});

test('perde: karartma soluklaşır, canlı blur ve blurOn keyframe yok', () => {
  for (const sel of ['.modal', '.modal.sheet', '.updOverlay']) assert.doesNotMatch(rule(sel), /animation:|backdrop-filter/, sel);
  assert.doesNotMatch(css, /@keyframes blurOn/);
  assert.doesNotMatch(css, /backdrop-filter:\s*blur\(/);
  assert.doesNotMatch(css, /filter:\s*blur\(/);
  assert.match(css, /\.modal::before,\.updOverlay::before\{[^}]*animation:fadeIn/);
  assert.match(css, /\.modal\.closing::before,\.updOverlay\.closing::before\{animation:fadeOut/);
  // blur taşıyan hiçbir kural kapanışta opacity ile canlanmaz
  assert.doesNotMatch(css, /\.modal\.closing,[^{]*\{[^}]*animation:fadeOut/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\*,[^{]*\.modal::before,\.updOverlay::before/);
});

test('GPU dostu: box-shadow ve grid-template-rows geçişi yok', () => {
  assert.doesNotMatch(css, /transition:[^;}]*\bbox-shadow\b/);
  assert.doesNotMatch(css, /transition:[^;}]*grid-template-rows/);
  const adv = rule('.advBody');
  assert.match(adv, /transition:opacity var\(--dur-2\)/);
  assert.match(css, /details\.adv\.show \.advBody\{grid-template-rows:1fr;opacity:1\}/);
});

test('basma geri bildirimi tek yerde; E-Ink ve hareket azaltmada yok', () => {
  assert.match(css, /@media \(prefers-reduced-motion:no-preference\)\{\s*body:not\(\[data-theme=eink\]\) :is\(button,[^)]*\):active\{scale:\.97\}/);
  assert.doesNotMatch(css, /:active\{transform:scale/);
});
