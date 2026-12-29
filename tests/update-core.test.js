const assert = require('node:assert/strict');
const { test } = require('node:test');
const U = require('../update-core.js');

const apkUrl = version => `https://github.com/lyldz/Varak/releases/download/android-latest/Varak-v${version}.apk`;
const manifest = (versionCode, versionName, extra = {}) => ({
  versionCode,
  versionName,
  version: versionName,
  apkUrl: apkUrl(versionName),
  notes: ['Not 1', 'Not 2'],
  ...extra,
});
const installed = { versionCode: 310, versionName: '108.08' };

test('manifest doğrulaması eksik/bozuk alanları ve yanlış APK adresini reddeder', () => {
  const m = U.parseManifest(manifest(311, '108.09', { releasedAt: '2026-12-30T10:00:00Z' }));
  assert.equal(m.versionCode, 311);
  assert.equal(m.versionName, '108.09');
  assert.equal(m.version, '108.09');
  assert.equal(m.apkUrl, apkUrl('108.09'));
  assert.deepEqual(m.notes, ['Not 1', 'Not 2']);

  // Eski format uyumu: versionName yoksa version, sayısal versionCode metin olarak okunur
  const legacy = U.parseManifest('{"versionCode":"311","version":"108.09","apkUrl":"' + apkUrl('108.09') + '"}');
  assert.equal(legacy.versionCode, 311);
  assert.equal(legacy.versionName, '108.09');

  for (const bad of [
    null, '', '{bozuk', [], {},
    manifest(0, '108.09'),
    { ...manifest(311, '108.09'), versionCode: undefined },
    { ...manifest(311, '108.09'), versionCode: '311x' },
    { ...manifest(311, '108.09'), versionName: undefined, version: undefined },
    { ...manifest(311, '108.09'), versionName: 'bozuk' },
    { ...manifest(311, '108.09'), apkUrl: '' },
    { ...manifest(311, '108.09'), apkUrl: 'https://example.com/Varak-v108.09.apk' },
    { ...manifest(311, '108.09'), apkUrl: apkUrl('108.08') },
    { ...manifest(311, '108.09'), apkUrl: apkUrl('108.09') + '?x=1' },
    { ...manifest(311, '108.09'), apkUrl: 'https://github.com/lyldz/Varak/releases/download/android-latest/Varak.apk' },
  ]) {
    assert.equal(U.parseManifest(bad), null, `geçersiz manifest kabul edilmemeli: ${JSON.stringify(bad)}`);
  }
});

test('versionCode karşılaştırması: güncel, yeni sürüm ve eski manifest düşürme koruması', () => {
  const current = U.compareManifest(manifest(310, '108.08'), installed);
  assert.deepEqual({ hasUpdate: current.hasUpdate, outcome: current.outcome, basis: current.basis }, { hasUpdate: false, outcome: 'current', basis: 'versionCode' });

  const newer = U.compareManifest(manifest(311, '108.09'), installed);
  assert.deepEqual({ hasUpdate: newer.hasUpdate, outcome: newer.outcome, basis: newer.basis }, { hasUpdate: true, outcome: 'update', basis: 'versionCode' });

  const older = U.compareManifest(manifest(309, '108.07'), installed);
  assert.equal(older.hasUpdate, false, 'eski manifest güncelleme olarak sunulmamalı');
  assert.equal(older.downgrade, true, 'düşürme koruması işaretlenmeli');
  assert.equal(older.outcome, 'current');

  // Aynı versionCode farklı versionName taşısa bile karar versionCode'dur
  assert.equal(U.compareManifest(manifest(310, '108.99'), installed).hasUpdate, false);

  // Tarih alanları karşılaştırmayı etkilemez
  assert.equal(U.compareManifest(manifest(311, '108.09', { releasedAt: '2000-01-01T00:00:00Z' }), installed).hasUpdate, true);
  assert.equal(U.compareManifest(manifest(309, '108.07', { releasedAt: '2099-01-01T00:00:00Z' }), installed).hasUpdate, false);

  // Web/PWA: versionCode yoksa versionName yedeği kırılmadan çalışır
  const webNewer = U.compareManifest(manifest(311, '108.09'), { versionName: '108.08' });
  assert.equal(webNewer.hasUpdate, true);
  assert.equal(webNewer.basis, 'versionName');
  const webSame = U.compareManifest(manifest(310, '108.08'), { versionName: '108.08' });
  assert.equal(webSame.hasUpdate, false);
  const webOlder = U.compareManifest(manifest(309, '108.07'), { versionName: '108.08' });
  assert.equal(webOlder.hasUpdate, false);
  assert.equal(webOlder.downgrade, true);
});

test('başarılı sonuç kaydı aynı şemayı taşır ve güncelleme/current ayrımı yapar', () => {
  const now = 1700000000000;
  const upd = U.buildSuccessResult({ manifest: manifest(311, '108.09'), installed, now, source: 'worker' });
  assert.equal(upd.schema, U.RESULT_SCHEMA);
  assert.equal(upd.outcome, 'update');
  assert.equal(upd.checkedAt, now);
  assert.equal(upd.attemptedAt, now);
  assert.equal(upd.installedVersionCode, 310);
  assert.equal(upd.installedVersionName, '108.08');
  assert.equal(upd.remoteVersionCode, 311);
  assert.equal(upd.remoteVersionName, '108.09');
  assert.equal(upd.apkUrl, apkUrl('108.09'));
  assert.deepEqual(upd.notes, ['Not 1', 'Not 2']);
  assert.equal(upd.source, 'worker');
  assert.equal(upd.staleOutcome, '');
  assert.deepEqual(U.parseStoredResult(JSON.stringify(upd)), upd);

  const cur = U.buildSuccessResult({ manifest: manifest(310, '108.08'), installed, now: now + 1, source: 'app' });
  assert.equal(cur.outcome, 'current');
  assert.equal(cur.source, 'app');
  assert.equal(U.manifestFromResult(upd).versionCode, 311);
  assert.equal(U.manifestFromResult(cur).versionCode, 310);
});

test('hata kaydı önceki sonucu yalnızca son başarılı denetim zamanıyla taşır', () => {
  const first = U.buildSuccessResult({ manifest: manifest(311, '108.09'), installed, now: 1000, source: 'app' });
  const offline = U.buildErrorResult({ error: 'offline', installed, previous: first, now: 2000, source: 'app' });
  assert.equal(offline.outcome, 'error');
  assert.equal(offline.error, 'offline');
  assert.equal(offline.checkedAt, 1000, 'son başarılı denetim zamanı korunur');
  assert.equal(offline.attemptedAt, 2000);
  assert.equal(offline.staleOutcome, 'update');
  assert.equal(offline.remoteVersionCode, 311);
  assert.equal(offline.remoteVersionName, '108.09');
  assert.equal(offline.apkUrl, apkUrl('108.09'));
  assert.deepEqual(offline.notes, ['Not 1', 'Not 2']);
  assert.deepEqual(U.parseStoredResult(JSON.stringify(offline)), offline);

  // İkinci hata zinciri de aynı son başarılı zamanı ve stale bilgiyi korur
  const again = U.buildErrorResult({ error: 'http', installed, previous: offline, now: 3000 });
  assert.equal(again.checkedAt, 1000);
  assert.equal(again.staleOutcome, 'update');
  assert.equal(again.error, 'http');

  const none = U.buildErrorResult({ error: 'invalid', installed, previous: null, now: 4000 });
  assert.equal(none.checkedAt, 0);
  assert.equal(none.staleOutcome, '');
  assert.equal(none.remoteVersionCode, null);
  assert.equal(none.remoteVersionName, '');
});

test('kayıtlı sonuç ayrıştırıcısı bozuk/eksik veriyi reddeder', () => {
  for (const bad of [
    null, '', '{bozuk', '[]', {},
    { outcome: 'bilinmeyen' },
    { outcome: 'current' },
    { outcome: 'current', checkedAt: 0 },
    { schema: 99, outcome: 'current', checkedAt: 100 },
    { outcome: 'update', checkedAt: 100, remoteVersionCode: 311, remoteVersionName: '108.09', apkUrl: '' },
    { outcome: 'update', checkedAt: 100, remoteVersionCode: 311, remoteVersionName: '108.09', apkUrl: 'https://example.com/x.apk' },
    { outcome: 'error', error: 'other' },
  ]) {
    assert.equal(U.parseStoredResult(bad), null, `bozuk kayıt kabul edilmemeli: ${JSON.stringify(bad)}`);
  }
  const ok = U.parseStoredResult({ outcome: 'error', error: 'offline', checkedAt: 0, attemptedAt: 50 });
  assert.equal(ok.outcome, 'error');
  assert.equal(ok.checkedAt, 0);
  assert.equal(ok.attemptedAt, 50);
  const current = U.parseStoredResult({ outcome: 'current', checkedAt: 100 });
  assert.equal(current.outcome, 'current');
  assert.equal(current.checkedAt, 100);
});

test('bildirim tekilleştirme versionCode başına bir kez çalışır', () => {
  const m = manifest(311, '108.09');
  assert.equal(U.shouldNotifyUpdate({ manifest: m, installedVersionCode: 310, lastNotifiedCode: 0 }), true);
  assert.equal(U.shouldNotifyUpdate({ manifest: m, installedVersionCode: 310, lastNotifiedCode: 311 }), false, 'aynı versionCode tekrar bildirilmez');
  assert.equal(U.shouldNotifyUpdate({ manifest: m, installedVersionCode: 310, lastNotifiedCode: 312 }), false);
  assert.equal(U.shouldNotifyUpdate({ manifest: m, installedVersionCode: 310, lastNotifiedCode: '310' }), true);
  assert.equal(U.shouldNotifyUpdate({ manifest: m, installedVersionCode: 311, lastNotifiedCode: 0 }), false);
  assert.equal(U.shouldNotifyUpdate({ manifest: m, installedVersionCode: 312, lastNotifiedCode: 0 }), false);
  assert.equal(U.shouldNotifyUpdate({ manifest: manifest(312, '108.10'), installedVersionCode: 310, lastNotifiedCode: 311 }), true);
  assert.equal(U.shouldNotifyUpdate({ manifest: null, installedVersionCode: 310, lastNotifiedCode: 0 }), false);
  assert.equal(U.shouldNotifyUpdate({ manifest: m, installedVersionCode: null, lastNotifiedCode: 0 }), false);
});

test('görünüm modeli 4 net durumu ve son başarılı denetim zamanını üretir', () => {
  const checking = U.buildUpdateView({ phase: 'checking', result: null, installed });
  assert.equal(checking.state, 'checking');
  assert.equal(checking.title, 'Denetleniyor…');
  assert.equal(checking.action, null);
  assert.equal(checking.icon, 'sync');

  const currentResult = U.buildSuccessResult({ manifest: manifest(310, '108.08'), installed, now: 1700000000000 });
  const current = U.buildUpdateView({ phase: 'idle', result: currentResult, installed });
  assert.equal(current.state, 'current');
  assert.equal(current.title, 'Varak güncel · v108.08');
  assert.match(current.detail, /^Son başarılı denetim: /);
  assert.equal(current.action.label, 'Denetle');
  assert.equal(current.badge, 'Güncel');

  const updateResult = U.buildSuccessResult({ manifest: manifest(311, '108.09'), installed, now: 1700000000000 });
  const update = U.buildUpdateView({ phase: 'idle', result: updateResult, installed });
  assert.equal(update.state, 'update');
  assert.equal(update.title, 'v108.09 hazır');
  assert.equal(update.action.label, 'Güncellemeyi aç');
  assert.equal(update.badge, 'Yeni');
  assert.match(update.detail, /^Son başarılı denetim: /);

  const errorResult = U.buildErrorResult({ error: 'offline', installed, previous: updateResult, now: 1700000001000 });
  const offline = U.buildUpdateView({ phase: 'idle', result: errorResult, installed });
  assert.equal(offline.state, 'error');
  assert.equal(offline.title, 'Bağlantı yok');
  assert.equal(offline.action.label, 'Tekrar dene');
  assert.match(offline.detail, /^Önceki sonuç: v108\.09 hazır · Son başarılı denetim: /);
  assert.deepEqual(offline.stale, { outcome: 'update', versionName: '108.09', checkedAt: 1700000000000 });

  const badResult = U.buildErrorResult({ error: 'invalid', installed, previous: null, now: 1000 });
  const bad = U.buildUpdateView({ phase: 'idle', result: badResult, installed });
  assert.equal(bad.state, 'error');
  assert.equal(bad.title, 'Denetim başarısız');
  assert.equal(bad.detail, 'Sürüm bilgisi doğrulanamadı.');
  assert.equal(bad.action.label, 'Tekrar dene');

  // Kurulu sürüm sonradan manifesti yakaladıysa eski "update" kaydı "current" görünür
  const caughtUp = U.buildUpdateView({ phase: 'idle', result: updateResult, installed: { versionCode: 311, versionName: '108.09' } });
  assert.equal(caughtUp.state, 'current');
  assert.equal(caughtUp.title, 'Varak güncel · v108.09');

  const idle = U.buildUpdateView({ phase: 'idle', result: null, installed });
  assert.equal(idle.state, 'idle');
  assert.equal(idle.title, '');
});

test('biçimlendirme ve izin verilen indirme adresi yardımcıları', () => {
  const time = U.formatCheckTime(1700000000000);
  assert.ok(time.length > 0);
  assert.match(time, /\d{4}/);
  assert.equal(U.formatCheckTime(0), '');
  assert.equal(U.formatCheckTime('bozuk'), '');
  assert.equal(U.isAllowedApkUrl(apkUrl('108.09'), '108.09'), true);
  assert.equal(U.isAllowedApkUrl(apkUrl('108.09') + '?x=1', '108.09'), false);
  assert.equal(U.isAllowedApkUrl('http://github.com/lyldz/Varak/releases/download/x/Varak-v108.09.apk', '108.09'), false);
  assert.equal(U.isAllowedApkUrl('https://github.com/baska/Varak/releases/download/x/Varak-v108.09.apk', '108.09'), false);
});
