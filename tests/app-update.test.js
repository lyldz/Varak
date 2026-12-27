const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { version: webVersion } = require('../version.json');

const app = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
const updateCode = app.slice(app.indexOf('const APP_VERSION = '), app.indexOf("if ($('#updClose'))"));

function updatePage({ native, fetch, preferences = {} } = {}) {
  const elements = new Map();
  const banners = [];
  const toasts = [];
  const document = { createElement: () => ({}) };
  const $ = selector => {
    if (!elements.has(selector)) elements.set(selector, { hidden: true, append() {} });
    return elements.get(selector);
  };
  const sandbox = {
    $, document, fetch,
    window: { VarakNative: native },
    localStorage: { getItem: key => preferences[key] ?? null },
    Mo: {
      isOpen: element => !element.hidden,
      show(element) { element.hidden = false; banners.push($('#updVer').textContent); },
      hide(element) { element.hidden = true; },
      bar() {},
    },
    Element: class {},
    focusDialog() {},
    toast: message => toasts.push(message),
  };
  const api = vm.runInNewContext(`${updateCode}\n({ checkAppUpdate, maybeNotifyUpdate, showUpdateBanner });`, sandbox);
  return { ...api, $, banners, toasts };
}

test('Android paket sürümü gösterilir ve eşit/eski sürümün bildirimi veya penceresi açılmaz', async () => {
  const notified = [];
  let cleared = 0;
  const page = updatePage({
    native: {
      getVersionName: () => ' 106.06-deneme.1 ',
      notifyUpdateAvailable: version => notified.push(version),
      clearInstalledUpdateNotification: () => cleared++,
    },
    fetch: async () => ({ ok: true, json: async () => ({ version: '106.06' }) }),
  });
  assert.equal(page.$('#appVerTxt').textContent, 'v106.06-deneme.1');
  await page.checkAppUpdate(true);
  assert.deepEqual(page.toasts, ['Varak güncel (v106.06-deneme.1) ✓']);
  assert.equal(page.$('#updDot').hidden, true);
  page.showUpdateBanner({ version: '106.06' });
  page.maybeNotifyUpdate({ version: '106.06' });
  page.maybeNotifyUpdate({ version: '106.05' });
  assert.deepEqual(page.banners, []);
  assert.deepEqual(notified, []);
  assert.equal(cleared, 3);

  page.showUpdateBanner({ version: '106.06.1' });
  page.maybeNotifyUpdate({ version: '106.06.1' });
  assert.equal(page.$('#updCurVer').textContent, 'v106.06-deneme.1');
  assert.deepEqual(page.banners, ['v106.06.1']);
  assert.deepEqual(notified, ['106.06.1']);
});

test('köprü yoksa, geçersiz sürüm döndürürse veya hata verirse web sürümü kullanılır', () => {
  for (const native of [undefined, {}, { getVersionName: () => '' }, { getVersionName: () => 'bozuk' },
    { getVersionName() { throw new Error('Köprü hazır değil'); } }]) {
    assert.equal(updatePage({ native }).$('#appVerTxt').textContent, 'v' + webVersion);
  }
});

test('eşzamanlı sürüm kontrolleri isteği paylaşır ve manuel çağrı ertelemeyi aşar', async () => {
  let fetchCount = 0;
  let resolveFetch, rejectFetch;
  const notified = [];
  const page = updatePage({
    native: { notifyUpdateAvailable: version => notified.push(version) },
    fetch: () => {
      fetchCount++;
      return new Promise((resolve, reject) => { resolveFetch = resolve; rejectFetch = reject; });
    },
    preferences: { 'varak.updDismissVer': '999.01', 'varak.updDismissAt': String(Date.now()) },
  });
  const pending = page.checkAppUpdate();
  assert.equal(page.checkAppUpdate(), pending);
  assert.equal(page.checkAppUpdate(true), pending);
  assert.equal(page.checkAppUpdate(true), pending);
  assert.equal(fetchCount, 1);
  resolveFetch({ ok: true, json: async () => ({ version: '999.01' }) });
  await pending;
  assert.deepEqual(page.banners, ['v999.01']);
  assert.deepEqual(notified, ['999.01']);

  const failed = page.checkAppUpdate();
  rejectFetch(new Error('ağ kapalı'));
  await failed;
  assert.deepEqual(page.toasts, []);
  const retry = page.checkAppUpdate(true);
  resolveFetch({ ok: false });
  await retry;
  assert.equal(fetchCount, 3);
  assert.deepEqual(page.toasts, ['Güncelleme kontrol edilemedi']);
});
