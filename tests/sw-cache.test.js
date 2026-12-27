const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { setImmediate } = require('node:timers/promises');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '..', 'sw.js'), 'utf8');
const { version } = require('../version.json');
const scope = 'https://example.test/Varak/';
const androidWebView = 'Mozilla/5.0 (Linux; Android 15; Pixel 8; wv) AppleWebKit/537.36';

function loadWorker({ userAgent = '', cacheKeys = [], fetch, hit = null } = {}) {
  const calls = [];
  const timers = new Map();
  const handlers = new Map();
  const cache = {
    addAll: async () => {},
    match: async () => new Response('@font-face { src: url(__BASE__fonts/catalog/test.woff2); }'),
    put: async () => { calls.push('shell-ready'); },
  };
  let lastTimer = 0;
  const context = vm.createContext({
    URL, Request, Response, AbortController, fetch,
    importScripts() {},
    setTimeout(callback, delay) {
      const id = ++lastTimer;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    caches: {
      match: async () => hit,
      open: async () => cache,
      keys: async () => cacheKeys,
      delete: async key => { calls.push('delete:' + key); return cacheKeys.includes(key); },
    },
    self: {
      navigator: { userAgent },
      registration: { scope },
      addEventListener(type, handler) { handlers.set(type, handler); },
      skipWaiting: async () => { calls.push('skip-waiting'); },
      clients: {
        matchAll: async ({ type }) => {
          assert.equal(type, 'window');
          return [{
            url: scope,
            navigate: async url => { calls.push('navigate:' + url); },
          }];
        },
        claim: async () => { calls.push('claim'); },
      },
    },
  });
  vm.runInContext(source, context);
  const cacheName = vm.runInContext('CACHE', context);
  return {
    cacheName, calls, timers,
    run(type) {
      return new Promise((resolve, reject) => {
        const complete = promise => Promise.resolve(promise).then(resolve, reject);
        handlers.get(type)({
          request: new Request(scope + 'index.html'),
          waitUntil: complete,
          respondWith: complete,
        });
      });
    },
  };
}

test('PWA önbellek adı, uygulama sürümünü ve pozitif kabuk revizyonunu taşır', () => {
  const { cacheName } = loadWorker();
  const match = /^varak-v(\d+(?:-\d+)+)-pwa[1-9]\d*$/.exec(cacheName);
  assert.equal(match?.[1], version.replaceAll('.', '-'));
});

test('kabuk önbelleği isabetinde ağ isteği ve zamanlayıcı açılmaz', async () => {
  const hit = new Response('önbellek');
  const worker = loadWorker({ hit, fetch: () => assert.fail('Önbellek isabetinde ağ kullanılmamalı') });
  assert.equal(await worker.run('fetch'), hit);
  assert.equal(worker.timers.size, 0);
});

test('kabuk ağ isteği tamamlandığında zamanlayıcı temizlenir', async () => {
  const response = new Response('kabuk');
  let completeFetch;
  const worker = loadWorker({ fetch: () => new Promise(resolve => { completeFetch = resolve; }) });
  const pending = worker.run('fetch');
  await setImmediate();
  assert.equal(worker.timers.size, 1);
  assert.equal([...worker.timers.values()][0].delay, 3000);
  completeFetch(response);
  assert.equal(await pending, response);
  assert.equal(worker.timers.size, 0);
});

test('kabuk ağ isteği hata verdiğinde zamanlayıcı temizlenir', async () => {
  const worker = loadWorker({ fetch: async () => { throw new Error('ağ kapalı'); } });
  assert.equal((await worker.run('fetch')).type, 'error');
  assert.equal(worker.timers.size, 0);
});

test('kabuk ağ isteği zaman aşımında iptal edilir ve zamanlayıcı temizlenir', async () => {
  const worker = loadWorker({
    fetch: (_request, { signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  });
  const pending = worker.run('fetch');
  await setImmediate();
  assert.equal(worker.timers.size, 1);
  [...worker.timers.values()][0].callback();
  assert.equal((await pending).type, 'error');
  assert.equal(worker.timers.size, 0);
});

test('yanıt başlıkları gelse de takılan kabuk gövdesi zaman aşımına uğrar', async () => {
  const worker = loadWorker({
    fetch: async (_request, { signal }) => new Response(new ReadableStream({
      start(stream) {
        stream.enqueue(new Uint8Array([1]));
        signal.addEventListener('abort', () => stream.error(signal.reason), { once: true });
      },
    })),
  });
  const pending = worker.run('fetch');
  await setImmediate();
  assert.equal(worker.timers.size, 1);
  [...worker.timers.values()][0].callback();
  assert.equal((await pending).type, 'error');
  assert.equal(worker.timers.size, 0);
});

test('Android WebView kabuk hazır olunca beklemeyi atlar ve eski önbellek silinince sayfayı yeniler', async () => {
  const old = 'varak-v103-12-sor';
  const cacheKeys = [old, 'baska-uygulama'];
  const worker = loadWorker({ userAgent: androidWebView, cacheKeys });
  await worker.run('install');
  assert.deepEqual(worker.calls, ['delete:' + worker.cacheName, 'shell-ready', 'skip-waiting']);
  cacheKeys.push(worker.cacheName);
  worker.calls.length = 0;
  await worker.run('activate');
  assert.deepEqual(worker.calls, ['delete:' + old, 'claim', 'navigate:' + scope]);
});

test('tarayıcı kurulumda beklemeyi atlamaz veya etkinleştiğinde açık sayfayı yenilemez', async () => {
  const old = 'varak-v103-12-sor';
  const browser = loadWorker({ userAgent: androidWebView.replace('; wv', ''), cacheKeys: [old] });
  await browser.run('install');
  assert.deepEqual(browser.calls, ['delete:' + browser.cacheName, 'shell-ready']);
  browser.calls.length = 0;
  await browser.run('activate');
  assert.deepEqual(browser.calls, ['delete:' + old]);
});

test('Android WebView ilk kurulumda açık sayfayı yenilemez', async () => {
  const worker = loadWorker({ userAgent: androidWebView });
  await worker.run('activate');
  assert.deepEqual(worker.calls, []);
});
