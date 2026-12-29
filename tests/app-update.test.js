const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const core = require('../update-core.js');

const ROOT = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
const webManifest = require('../version.json');
const updateCode = app.slice(app.indexOf('const APP_VERSION = '), app.indexOf("if ($('#updClose'))"));

const apkUrl = version => `https://github.com/lyldz/Varak/releases/download/android-latest/Varak-v${version}.apk`;
const makeManifest = (versionCode, versionName, extra = {}) => ({
  versionCode,
  versionName,
  version: versionName,
  apkUrl: apkUrl(versionName),
  notes: ['Yeni sürüm notları'],
  ...extra,
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function makeEl() {
  let htmlValue = '';
  const el = {
    hidden: true,
    textContent: '',
    dataset: {},
    children: [],
    disabled: false,
    onclick: null,
    listeners: {},
    attrs: {},
    classList: { remove() {}, add() {}, contains() { return false; } },
    setAttribute(key, value) { this.attrs[key] = value; },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    append(child) { this.children.push(child); },
    contains() { return false; },
    focus() {},
  };
  Object.defineProperty(el, 'innerHTML', {
    get() { return htmlValue; },
    set(value) { htmlValue = String(value); if (htmlValue === '') el.children = []; },
  });
  return el;
}

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [k, String(v)]));
  return {
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(key, String(value)); },
    removeItem(key) { map.delete(key); },
    dump() { return Object.fromEntries(map); },
  };
}

function nativeSpy(overrides = {}) {
  const calls = { saved: [], cleared: 0, downloads: [], opened: [], notifications: [] };
  const native = {
    getVersionName: () => '108.08',
    getVersionCode: () => 310,
    saveUpdateResult: json => { calls.saved.push(json); return true; },
    getUpdateResult: () => '',
    clearInstalledUpdateNotification: () => { calls.cleared++; },
    downloadAndInstallApk: url => { calls.downloads.push(url); },
    openUrl: url => { calls.opened.push(url); },
    notifyUpdateAvailable: (...args) => { calls.notifications.push(args); },
    ...overrides,
  };
  return { native, calls };
}

function makePage({ native, fetchHandler, storage = {} } = {}) {
  const elements = new Map();
  const opened = [];
  const toasts = [];
  const fetchCalls = [];
  const openedUrls = [];
  const $ = selector => {
    if (!elements.has(selector)) elements.set(selector, makeEl());
    return elements.get(selector);
  };
  const document = {
    createElement: () => makeEl(),
    activeElement: null,
    body: {},
    visibilityState: 'visible',
    addEventListener() {},
  };
  const window = {
    VarakNative: native,
    VarakUpdateCore: core,
    open: (...args) => openedUrls.push(args),
  };
  const sandbox = {
    $,
    document,
    window,
    navigator: { onLine: true },
    localStorage: makeStorage(storage),
    fetch: async (url, options) => {
      fetchCalls.push({ url, options });
      return fetchHandler(url, options);
    },
    Mo: {
      isOpen: el => !el.hidden,
      show(el) { el.hidden = false; opened.push(el); },
      hide(el) { el.hidden = true; },
      bar() {},
    },
    focusDialog() {},
    restoreDialogFocus() {},
    ic: name => `<svg class="i" data-n="${name}"></svg>`,
    toast: (message) => toasts.push(message),
  };
  const api = vm.runInNewContext(`${updateCode}\n({
    checkAppUpdate, showUpdateBanner, openUpdateSheet, dismissUpdateSheet, renderUpdateUi, hydrateUpdateState,
    getState: () => ({ latestUpdate, lastResult: updateResult, phase: updatePhase, viewState: updateViewState,
      inFlight: !!updateCheckInFlight, inFlightManual: updateCheckInFlightManual }),
  });`, sandbox);
  return {
    ...api, $, window, document, storage: sandbox.localStorage, opened, toasts, fetchCalls, openedUrls,
  };
}

const responseJson = payload => async () => ({
  ok: true,
  status: 200,
  headers: { get: () => null },
  json: async () => payload,
});

test('Android sürümü versionCode ile karşılaştırılır; güncel, yeni ve eski manifest doğru sonuçlanır', async () => {
  const { native, calls } = nativeSpy();
  let payload = makeManifest(310, '108.08');
  const page = makePage({ native, fetchHandler: async () => ({
    ok: true, status: 200, headers: { get: () => null }, json: async () => payload,
  }) });

  await page.checkAppUpdate(true);
  assert.equal(page.$('#appVerTxt').textContent, 'v108.08');
  assert.equal(page.$('#updBand').hidden, false);
  assert.equal(page.$('#updBand').dataset.state, 'current');
  assert.equal(page.$('#updBandTitle').textContent, 'Varak güncel · v108.08');
  assert.match(page.$('#updBandDetail').textContent, /^Son başarılı denetim: /);
  assert.equal(page.$('#updBandAct').textContent, 'Denetle');
  assert.equal(page.$('#updDot').hidden, true);
  assert.equal(page.$('#btnUpdBadge').hidden, true);
  assert.equal(page.$('#updBanner').hidden, true);
  assert.deepEqual(page.toasts, [], 'güncel sonuç toast göstermemeli');
  assert.equal(page.opened.length, 0, 'güncel sonuç pencere açmamalı');
  const currentResult = page.getState().lastResult;
  assert.equal(currentResult.outcome, 'current');
  assert.equal(currentResult.remoteVersionCode, 310);
  assert.ok(currentResult.checkedAt > 0);
  assert.equal(calls.saved.length, 1);
  assert.deepEqual(JSON.parse(calls.saved[0]), currentResult);
  assert.ok(page.storage.getItem(core.STORAGE.cache));

  payload = makeManifest(311, '108.09', { releasedAt: '2020-01-01T00:00:00Z' });
  await page.checkAppUpdate(true);
  assert.equal(page.$('#updBand').dataset.state, 'update');
  assert.equal(page.$('#updBandTitle').textContent, 'v108.09 hazır');
  assert.equal(page.$('#updBandAct').textContent, 'Güncellemeyi aç');
  assert.equal(page.$('#updDot').hidden, false);
  assert.equal(page.$('#btnUpdBadge').hidden, false);
  assert.equal(page.$('#updBanner').hidden, true, 'manuel denetim band içinde kalır');
  assert.equal(page.getState().lastResult.outcome, 'update');
  assert.equal(page.getState().lastResult.remoteVersionCode, 311);
  assert.deepEqual(calls.notifications, [], 'ön planda sistem bildirimi gösterilmez');

  page.$('#updBandAct').onclick();
  assert.equal(page.$('#updBanner').hidden, false);
  assert.equal(page.$('#updTitle').textContent, 'Varak Güncellemesi');
  assert.equal(page.$('#updStateTitle').textContent, 'v108.09 hazır');
  assert.match(page.$('#updStateDetail').textContent, /^Son başarılı denetim: /);
  assert.equal(page.$('#updBadge').textContent, 'Yeni');
  assert.equal(page.$('#updBadge').hidden, false);
  assert.equal(page.$('#updNotes').children.length, 1);
  assert.equal(page.$('#updGo').textContent, 'Şimdi Güncelle');
  assert.equal(page.$('#updClose').textContent, 'Sonra');
  page.$('#updGo').onclick();
  assert.deepEqual(calls.downloads, [apkUrl('108.09')]);
  assert.deepEqual(page.toasts, []);

  page.dismissUpdateSheet();
  assert.equal(page.$('#updBanner').hidden, true);
  assert.equal(page.storage.getItem(core.STORAGE.dismissCode), '311');
  assert.ok(Number(page.storage.getItem(core.STORAGE.dismissAt)) > 0);

  payload = makeManifest(309, '108.07', { releasedAt: '2030-01-01T00:00:00Z' });
  await page.checkAppUpdate(true);
  assert.equal(page.$('#updBand').dataset.state, 'current');
  assert.equal(page.$('#updBandTitle').textContent, 'Varak güncel · v108.08');
  assert.equal(page.$('#updDot').hidden, true);
  assert.equal(page.$('#btnUpdBadge').hidden, true);
  assert.equal(page.getState().lastResult.outcome, 'current');
  assert.equal(page.getState().latestUpdate, null);
});

test('304 Not Modified geçerli ETag önbelleğiyle başarılı sayılır ve son başarılı denetim zamanını tazeler', async () => {
  const { native } = nativeSpy();
  const installed = { versionCode: 310, versionName: '108.08' };
  const cached = makeManifest(312, '108.10');
  const old = core.buildSuccessResult({ manifest: cached, installed, now: 5000, source: 'app' });
  const page = makePage({
    native,
    storage: {
      [core.STORAGE.cache]: JSON.stringify({ manifest: cached, etag: '"etag-old"', storedAt: 5000 }),
      [core.STORAGE.result]: JSON.stringify(old),
    },
    fetchHandler: async () => ({
      ok: false,
      status: 304,
      headers: { get: name => (name.toLowerCase() === 'etag' ? '"etag-new"' : null) },
    }),
  });
  assert.equal(page.$('#updBand').dataset.state, 'update', 'depolanan sonuç açılışta gösterilir');
  await page.checkAppUpdate(true);
  assert.equal(page.fetchCalls.length, 1);
  assert.equal(page.fetchCalls[0].url, core.UPD_URL);
  assert.equal(page.fetchCalls[0].options.cache, 'no-cache', 'manuel denetim ağda koşullu yeniden doğrular');
  const state = page.getState();
  assert.equal(state.lastResult.outcome, 'update');
  assert.equal(state.lastResult.remoteVersionCode, 312);
  assert.ok(state.lastResult.checkedAt > 5000, '304 sonrası son başarılı denetim zamanı tazelenmeli');
  assert.equal(state.lastResult.checkedAt, state.lastResult.attemptedAt);
  assert.equal(page.$('#updBand').dataset.state, 'update');
  assert.equal(page.$('#updBandTitle').textContent, 'v108.10 hazır');
  assert.match(page.$('#updBandDetail').textContent, /^Son başarılı denetim: /);
  const newCache = JSON.parse(page.storage.getItem(core.STORAGE.cache));
  assert.equal(newCache.etag, '"etag-new"');
  assert.equal(newCache.manifest.versionCode, 312);
  assert.equal(JSON.parse(page.storage.getItem(core.STORAGE.result)).checkedAt, state.lastResult.checkedAt);
});

test('ağ hatası, çevrimdışılık, bozuk JSON ve eksik alanlar kullanıcıyı yanıltmaz; eski sonuç yalnızca son başarılı zamanla görünür', async () => {
  const { native, calls } = nativeSpy();
  let handler = async () => ({
    ok: true, status: 200, headers: { get: () => null }, json: async () => makeManifest(310, '108.08'),
  });
  const page = makePage({ native, fetchHandler: (...args) => handler(...args) });
  await page.checkAppUpdate(true);
  const okCheckedAt = page.getState().lastResult.checkedAt;
  assert.ok(okCheckedAt > 0);

  handler = async () => { throw new Error('ağ kapalı'); };
  await page.checkAppUpdate(true);
  let state = page.getState().lastResult;
  assert.equal(state.outcome, 'error');
  assert.equal(state.error, 'offline');
  assert.equal(state.checkedAt, okCheckedAt, 'son başarılı denetim zamanı korunur');
  assert.equal(state.staleOutcome, 'current');
  assert.equal(page.$('#updBand').dataset.state, 'error');
  assert.equal(page.$('#updBandTitle').textContent, 'Bağlantı yok');
  assert.match(page.$('#updBandDetail').textContent, /Önceki sonuç: v108\.08 güncel/);
  assert.match(page.$('#updBandDetail').textContent, /Son başarılı denetim: /);
  assert.equal(page.$('#updBandAct').textContent, 'Tekrar dene');
  assert.equal(page.$('#updDot').hidden, true);
  assert.deepEqual(page.toasts, []);

  // Eski güncelleme sonucu hata anında "hazır" olarak, hata etiketiyle birlikte kalır
  handler = async () => ({
    ok: true, status: 200, headers: { get: () => null }, json: async () => makeManifest(311, '108.09'),
  });
  await page.checkAppUpdate(true);
  handler = async () => { throw new Error('çevrimdışı'); };
  await page.checkAppUpdate(true);
  state = page.getState().lastResult;
  assert.equal(state.outcome, 'error');
  assert.equal(state.staleOutcome, 'update');
  assert.equal(state.remoteVersionCode, 311);
  assert.match(page.$('#updBandDetail').textContent, /Önceki sonuç: v108\.09 hazır/);
  assert.equal(page.$('#updDot').hidden, true, 'hata durumunda eski sonuç üst çubukta işaret olarak gösterilmez');
  assert.equal(page.$('#btnUpdBadge').hidden, true);
  assert.equal(page.getState().latestUpdate.versionCode, 311);
  page.openUpdateSheet();
  assert.equal(page.$('#updStateTitle').textContent, 'Bağlantı yok');
  assert.equal(page.$('#updGo').textContent, 'Tekrar dene');
  assert.equal(page.$('#updState').dataset.state, 'error');
  page.dismissUpdateSheet();

  const errors = [
    [async () => ({ ok: false, status: 500, headers: { get: () => null } }), 'Denetim başarısız'],
    [async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => { throw new SyntaxError('bozuk'); } }), 'Denetim başarısız'],
    [async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({}) }), 'Denetim başarısız'],
    [async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ versionCode: 311, versionName: '108.09' }) }), 'Denetim başarısız'],
    [async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ versionCode: 311, versionName: '108.09', apkUrl: 'https://example.invalid/Varak-v108.09.apk' }) }), 'Denetim başarısız'],
    [async () => ({ ok: false, status: 304, headers: { get: () => null } }), 'Denetim başarısız'],
  ];
  const fresh = makePage({ native, fetchHandler: async () => { throw new Error('çevrimdışı'); } });
  await fresh.checkAppUpdate(true);
  assert.equal(fresh.$('#updBandTitle').textContent, 'Bağlantı yok');
  assert.equal(fresh.$('#updBandDetail').textContent, 'İnternet bağlantını kontrol edip tekrar dene.');
  assert.equal(fresh.$('#updBandAct').textContent, 'Tekrar dene');
  assert.deepEqual(fresh.toasts, []);
  for (const [h, title] of errors) {
    const p = makePage({ native, fetchHandler: h });
    await p.checkAppUpdate(true);
    assert.equal(p.$('#updBand').dataset.state, 'error');
    assert.equal(p.$('#updBandTitle').textContent, title);
    assert.equal(p.$('#updBandAct').textContent, 'Tekrar dene');
    assert.equal(p.$('#updDot').hidden, true);
    assert.equal(p.$('#btnUpdBadge').hidden, true);
    assert.deepEqual(p.toasts, []);
    assert.equal(p.getState().latestUpdate, null);
    const r = p.getState().lastResult;
    assert.equal(r.outcome, 'error');
    assert.equal(r.checkedAt, 0);
    assert.equal(r.remoteVersionCode, null);
  }
  assert.deepEqual(calls.notifications, []);
});

test('yarış durumu: eşzamanlı istekler birleşir, geç dönen eski yanıt yeni sonucu ezmez, manuel denetim beklemeden başlar', async () => {
  const { native } = nativeSpy();
  const calls = [];
  const page = makePage({
    native,
    fetchHandler: () => {
      const d = deferred();
      calls.push(d);
      return d.promise;
    },
  });
  const ok = payload => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => payload });

  const auto1 = page.checkAppUpdate();
  const auto2 = page.checkAppUpdate();
  assert.equal(auto1, auto2, 'eşzamanlı otomatik istekler birleşir');
  assert.equal(page.fetchCalls.length, 1);
  assert.equal(page.getState().phase, 'checking');
  assert.equal(page.$('#updBand').dataset.state, 'checking');
  assert.equal(page.$('#updBandTitle').textContent, 'Denetleniyor…');
  assert.match(page.$('#updBandIc').innerHTML, /spin sm/);

  const manual = page.checkAppUpdate(true);
  assert.notEqual(manual, auto1, 'manuel denetim bekleyen otomatik isteği beklemez');
  assert.equal(page.fetchCalls.length, 2, 'manuel denetim ağ isteğini hemen başlatır');
  assert.equal(page.checkAppUpdate(true), manual, 'eşzamanlı manuel istek birleşir');
  assert.equal(page.fetchCalls.length, 2);

  calls[1].resolve(ok(makeManifest(311, '108.09')));
  await manual;
  assert.equal(page.getState().lastResult.outcome, 'update');
  assert.equal(page.getState().lastResult.remoteVersionCode, 311);
  assert.equal(page.$('#updBandTitle').textContent, 'v108.09 hazır');

  // Geç tamamlanan eski otomatik istek daha yeni sonucu ezmemeli
  calls[0].resolve(ok(makeManifest(310, '108.08')));
  await auto1;
  assert.equal(page.getState().lastResult.outcome, 'update');
  assert.equal(page.getState().lastResult.remoteVersionCode, 311);
  assert.equal(page.$('#updBandTitle').textContent, 'v108.09 hazır');
  assert.equal(page.getState().phase, 'idle');

  // Ters sıra: eski otomatik istek manuel tamamlanmadan önce dönerse de yok sayılır
  const calls2 = [];
  const page2 = makePage({
    native,
    fetchHandler: () => {
      const d = deferred();
      calls2.push(d);
      return d.promise;
    },
  });
  const pAuto = page2.checkAppUpdate();
  const pManual = page2.checkAppUpdate(true);
  calls2[0].resolve(ok(makeManifest(320, '108.20')));
  await pAuto;
  assert.equal(page2.getState().phase, 'checking', 'manuel istek hâlâ sürüyorken eski yanıt durumu kapatmaz');
  assert.equal(page2.getState().lastResult, null);
  calls2[1].resolve(ok(makeManifest(321, '108.21')));
  await pManual;
  assert.equal(page2.getState().lastResult.remoteVersionCode, 321);
  assert.equal(page2.$('#updBandTitle').textContent, 'v108.21 hazır');
});

test('otomatik açılış kontrolü güncelken sessizdir; güncelleme varsa bildirir ve erteleme korunur', async () => {
  const { native } = nativeSpy();
  const ok = payload => async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => payload });

  const currentPage = makePage({ native, fetchHandler: ok(makeManifest(310, '108.08')) });
  await currentPage.checkAppUpdate(false);
  assert.deepEqual(currentPage.toasts, []);
  assert.equal(currentPage.opened.length, 0);
  assert.equal(currentPage.$('#updBanner').hidden, true);
  assert.equal(currentPage.$('#updBand').hidden, false);
  assert.equal(currentPage.$('#updBandTitle').textContent, 'Varak güncel · v108.08');

  const updatePage2 = makePage({ native, fetchHandler: ok(makeManifest(311, '108.09')) });
  await updatePage2.checkAppUpdate(false);
  assert.deepEqual(updatePage2.toasts, []);
  assert.equal(updatePage2.$('#updBanner').hidden, false);
  assert.equal(updatePage2.$('#updStateTitle').textContent, 'v108.09 hazır');
  assert.equal(updatePage2.$('#updGo').textContent, 'Şimdi Güncelle');

  const snoozed = makePage({
    native,
    storage: {
      [core.STORAGE.dismissCode]: '311',
      [core.STORAGE.dismissAt]: String(Date.now()),
    },
    fetchHandler: ok(makeManifest(311, '108.09')),
  });
  await snoozed.checkAppUpdate(false);
  assert.equal(snoozed.$('#updBanner').hidden, true, 'ertelenen sürüm için pencere otomatik açılmaz');
  assert.equal(snoozed.$('#updBand').dataset.state, 'update');
  assert.equal(snoozed.$('#updBandTitle').textContent, 'v108.09 hazır');
  assert.deepEqual(snoozed.toasts, []);

  const newer = makePage({
    native,
    storage: {
      [core.STORAGE.dismissCode]: '311',
      [core.STORAGE.dismissAt]: String(Date.now()),
    },
    fetchHandler: ok(makeManifest(312, '108.10')),
  });
  await newer.checkAppUpdate(false);
  assert.equal(newer.$('#updBanner').hidden, false, 'daha yeni versionCode ertelenmiş sürümü aşar');
  assert.equal(newer.$('#updStateTitle').textContent, 'v108.10 hazır');
});

test('güncelleme ekranı denetleniyor/güncel/güncelleme/hata durumlarını ve dokunma eylemlerini ayırır', async () => {
  const { native, calls } = nativeSpy({ hasNotificationPermission: () => false });
  const pending = [];
  const page = makePage({
    native,
    fetchHandler: () => {
      const d = deferred();
      pending.push(d);
      return d.promise;
    },
  });
  const ok = payload => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => payload });

  page.openUpdateSheet();
  const checking = page.checkAppUpdate(true);
  assert.equal(page.$('#updState').dataset.state, 'checking');
  assert.equal(page.$('#updStateTitle').textContent, 'Denetleniyor…');
  assert.match(page.$('#updStateIc').innerHTML, /spin sm/);
  assert.equal(page.$('#updGo').hidden, true);
  pending[0].resolve(ok(makeManifest(310, '108.08')));
  await checking;
  assert.equal(page.$('#updState').dataset.state, 'current');
  assert.equal(page.$('#updStateTitle').textContent, 'Varak güncel · v108.08');
  assert.match(page.$('#updStateDetail').textContent, /^Son başarılı denetim: /);
  assert.equal(page.$('#updGo').textContent, 'Yeniden denetle');
  assert.equal(page.$('#updClose').textContent, 'Kapat');
  assert.equal(page.$('#updBadge').textContent, 'Güncel');

  page.$('#updGo').onclick();
  assert.equal(page.getState().phase, 'checking');
  pending[1].resolve(ok(makeManifest(311, '108.09')));
  await page.checkAppUpdate(true);
  assert.equal(page.$('#updState').dataset.state, 'update');
  assert.equal(page.$('#updStateTitle').textContent, 'v108.09 hazır');
  assert.equal(page.$('#updCurVer').textContent, 'v108.08');
  assert.equal(page.$('#updVer').textContent, 'v108.09');
  assert.equal(page.$('#updVer').hidden, false);
  assert.equal(page.$('#updGo').textContent, 'Şimdi Güncelle');
  page.$('#updGo').onclick();
  assert.deepEqual(calls.downloads, [apkUrl('108.09')]);
  assert.deepEqual(calls.notifications, [], 'bildirim izni kapalıyken uygulama içi akış çalışır');

  // İndirme hatası uygulama içi akışı bozmaz
  page.window.varakUpdateProgress(-1, 'error', 'İndirme başarısız');
  assert.deepEqual(page.toasts, ['İndirme başarısız']);
  assert.equal(page.$('#updGo').disabled, false);
  assert.equal(page.$('#updGo').textContent, 'Şimdi Güncelle');
});

test('web/PWA ortamında VarakNative yoksa versionName yedeğiyle güvenle çalışır', async () => {
  assert.equal(webManifest.version, app.match(/const APP_VERSION = '([^']+)'/)[1]);
  const ok = payload => async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => payload });
  const page = makePage({ native: undefined, fetchHandler: ok(makeManifest(311, '108.09')) });
  await page.checkAppUpdate(true);
  assert.equal(page.$('#appVerTxt').textContent, 'v' + webManifest.version);
  assert.equal(page.$('#updBand').dataset.state, 'update');
  assert.equal(page.$('#updBandTitle').textContent, 'v108.09 hazır');
  assert.deepEqual(page.toasts, []);

  const same = makePage({ native: undefined, fetchHandler: ok(makeManifest(310, '108.08')) });
  await same.checkAppUpdate(true);
  assert.equal(same.$('#updBand').dataset.state, 'current');
  assert.equal(same.$('#updBandTitle').textContent, 'Varak güncel · v108.08');

  // Bozuk köprü sürümü web sürümüne düşer
  for (const native of [{}, { getVersionName: () => '' }, { getVersionName: () => 'bozuk' },
    { getVersionName() { throw new Error('hazır değil'); } }]) {
    const p = makePage({ native });
    assert.equal(p.$('#appVerTxt').textContent, 'v' + webManifest.version);
  }
});

test('Kitaplık durum bandı başlığı örtmeyen sayfa akışındadır; tasarım, hareket ve a11y kurallarına uyar', () => {
  const headIdx = html.indexOf('id="hShelfHead"');
  const bandIdx = html.indexOf('id="updBand"');
  const listIdx = html.indexOf('id="hViewSeg"');
  assert.ok(headIdx > 0 && bandIdx > headIdx && listIdx > bandIdx, 'durum bandı Kitaplık/Ekle satırının altında, listenin üstünde olmalı');
  assert.match(html, /<div id="updBand"[^>]*\bhidden\b/);
  const bandTag = html.match(/<div[^>]*id="updBandTxt"[^>]*>/)?.[0]
    || html.match(/<div[^>]*class="updBandTxt"[^>]*>/)?.[0];
  assert.match(bandTag, /role="status"/);
  assert.match(bandTag, /aria-live="polite"/);
  assert.match(html, /id="updBandTitle"/);
  assert.match(html, /id="updBandDetail"/);
  assert.match(html, /id="updBandAct"[^>]*>Denetle</);
  assert.match(html, /id="updState"/);
  assert.match(html, /id="updStateTitle"/);
  assert.match(html, /id="updStateDetail"/);
  assert.match(html, /id="updMsg"[^>]*role="status"[^>]*aria-live="polite"/);

  const bandRule = css.match(/\.updBand\{([^}]+)\}/)?.[1] ?? '';
  assert.doesNotMatch(bandRule, /position\s*:\s*(?:fixed|absolute)/, 'band yüzen katman olmamalı');
  assert.match(bandRule, /background:var\(--card\)/);
  assert.match(css, /\.updBandAct\{[^}]*min-height:44px/);
  assert.match(css, /\.updNow\{[^}]*min-height:44px/);
  assert.match(css, /\.updLater\{[^}]*min-height:44px/);
  assert.match(css, /\.updTopBadge\{[^}]*min-height:44px/);
  assert.match(css, /\.updBand\{[^}]*animation:updIn 180ms var\(--ease-out\)/);
  assert.match(css, /@keyframes updIn\{from\{opacity:0;transform:translateY\(-4px\)\}to\{opacity:1;transform:none\}\}/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\*,/);
  assert.match(css, /body\[data-theme=eink\] \.updBand/);
  assert.match(css, /body\[data-theme=eink\] \.updState/);
  assert.doesNotMatch(app, /toast\(`Varak güncel \(v\$\{INSTALLED_VERSION\}\) ✓`/, 'güncel bildirimi toast olarak gösterilmemeli');
  assert.doesNotMatch(css, /\.updBand[^{]*\{[^}]*\btransition\s*:[^;}]*\ball\b/);
});
