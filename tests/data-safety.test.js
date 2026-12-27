'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const W = require('../data-wipe-core.js');
const B = require('../backup-core.js');
const Shelf = require('../shelf-core.js');
const Settings = require('../settings-core.js');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
function mem(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    get length() { return m.size; },
    key: i => [...m.keys()][i] ?? null,
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
    keys: () => [...m.keys()].sort(),
  };
}
// Yalnız sahte veri: gerçek depoya dokunulmaz
function env(over = {}) {
  const log = [];
  return {
    log,
    local: mem({ 'varak.conn': '{"syncPass":"sahte"}', 'varak.syncQueue': '[{"id":"q1"}]', 'varak.prefs': '{}', 'baska.uygulama': 'kalmali' }),
    session: mem({ 'varak.geminiKey': 'sahte', 'baska': '1' }),
    deleteDb: async name => { log.push('db:' + name); },
    clearSecrets: async () => { log.push('secrets'); return true; },
    stopNative: () => { log.push('native'); },
    ...over,
  };
}

test('silme: onay işareti yoksa hiçbir şeye dokunulmaz', async () => {
  const e = env();
  const res = await W.run(e);
  assert.equal(res.skipped, true);
  assert.deepEqual(e.log, []);
  assert.ok(e.local.getItem('varak.conn'));
});

test('silme: veritabanı, güvenli depo, Varak anahtarları ve eşitleme kuyruğu temizlenir', async () => {
  const e = env();
  W.begin(e.local);
  assert.equal(W.pending(e.local), true);
  const res = await W.run(e);
  assert.deepEqual(res, { ok: true, skipped: false, failed: [] });
  assert.deepEqual(e.log.sort(), ['db:varak', 'db:varak-tts-audio', 'native', 'secrets']);
  assert.deepEqual(e.local.keys(), ['baska.uygulama']); // aynı kökendeki başka uygulama korunur
  assert.deepEqual(e.session.keys(), ['baska']);
  assert.equal(W.pending(e.local), false);
});

test('silme: bir adım başarısızsa işaret kalır, diğer adımlar yine yapılır', async () => {
  for (const over of [{ clearSecrets: async () => false }, { deleteDb: async name => { if (name === 'varak') throw new Error('kilitli'); } }]) {
    const e = env(over);
    W.begin(e.local);
    const res = await W.run(e);
    assert.equal(res.ok, false);
    assert.equal(res.failed.length, 1);
    assert.equal(W.pending(e.local), true);
    assert.equal(e.local.getItem('varak.syncQueue'), null);
    W.cancel(e.local);
    assert.equal(W.pending(e.local), false);
  }
});

test('silme sürerken uygulama eşitleme yapmaz, veriyi geri yazmaz', () => {
  const app = read('app.js');
  assert.match(app, /let wiping = VarakWipe\.pending\(localStorage\)/);
  assert.match(app, /const syncOn = \(\) => !wiping && /);
  assert.match(app, /function persistPositionOnHide\(includeSync\) \{\s*if \(wiping\) return;/);
  assert.match(app, /e\.newValue\) leaveForWipe\('wipe\.html#diger'\)/); // diğer sekmeler durur, silmeyi yürütmez
  assert.match(read('wipe.js'), /location\.hash === '#diger'/);
  assert.match(read('boot.js'), /varak\.wipe[\s\S]*wipe\.html/);
});

test('silme akışı iki ayrı onay ister ve sunucu verisinin silinmediğini yazar', () => {
  const app = read('app.js');
  const fn = app.match(/async function wipeAllData\(\) \{[\s\S]*?\n\}/)[0];
  assert.equal((fn.match(/await askConfirm\(/g) || []).length, 2);
  assert.match(fn, /geri alınamaz/i);
  assert.match(fn, /Sunucudaki[\s\S]*silinmez/);
  const html = read('index.html');
  assert.match(html, /id="mPrivacy"/);
  assert.match(html, /BookOrbit, KOSync ve CrossPoint sunucularındaki veriler silinmez/);
});

test('yeni dosyalar paketleme, PWA kabuğu ve CI listelerinde', () => {
  for (const file of ['wipe.html', 'wipe.js', 'data-wipe-core.js']) {
    for (const list of ['scripts/build-www.js', 'sw.js', '.github/workflows/android.yml']) {
      assert.ok(read(list).includes(`'${file}'`), `${list} içinde ${file} yok`);
    }
  }
});

test('yedek hatırlatması: yok, eski, güncel ve kapalı durumları', () => {
  const now = Date.UTC(2026, 11, 26), day = 86400000;
  const r = o => B.reminder({ on: true, lastAt: 0, now, hasData: true, ...o });
  assert.match(r({}), /yedek almadın/);
  assert.match(r({ lastAt: now - 45 * day }), /45 gün/);
  assert.equal(r({ lastAt: now - 29 * day }), '');
  assert.equal(r({ on: false }), '');
  assert.equal(r({ hasData: false }), '');
  assert.equal(B.lastBackupText(0), 'Henüz yedek alınmadı');
  assert.match(B.lastBackupText(now), /^Son yedek: .*2026$/);
});

test('yedek hatırlatması ayarı varsayılan açık ve yedekle taşınır', () => {
  assert.equal(Settings.createDefaults(false).backupReminderOn, true);
  const saved = JSON.parse(JSON.stringify({ ...Settings.createDefaults(false), backupReminderOn: false }));
  assert.equal(Settings.sanitizePrefs(saved, false).backupReminderOn, false);
  assert.equal(B.validate({ v: 1, prefs: saved }), '');
  assert.match(read('app.js'), /const data = \{ v: 1,[^\n]*prefs: gp/);
});

test('not araması: metin, not ve kitap adında Türkçe İ/ı duyarlı', () => {
  const list = [
    { id: '1', bookId: 'a', text: 'İSTANBUL boğazı', note: '' },
    { id: '2', bookId: 'b', text: 'alıntı', note: 'IŞIK sönüyor' },
    { id: '3', bookId: 'c', text: 'başka', note: '' },
  ];
  const titles = { a: 'Huzur', b: 'Körlük', c: 'İnce Memed' };
  const ids = q => Shelf.searchSaved(list, q, titles).map(s => s.id);
  assert.deepEqual(ids('istanbul'), ['1']);
  assert.deepEqual(ids('ışık'), ['2']);
  assert.deepEqual(ids('isik'), []); // noktalı/noktasız i ayrı harftir
  assert.deepEqual(ids('ince memed'), ['3']);
  assert.deepEqual(ids('  KÖRLÜK '), ['2']);
  assert.deepEqual(ids(''), ['1', '2', '3']);
  assert.deepEqual(ids('yokboyle'), []);
});
