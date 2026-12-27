const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { serveVarak } = require('./support/web-server');

const www = path.resolve(__dirname, '../www');

test('Android WebView eski worker’dan geçerken açık sayfa yalnızca bir kez yenilenir', { timeout: 45000 }, async t => {
  const sw = await fs.readFile(path.join(www, 'sw.js'), 'utf8');
  const oldCache = 'varak-v106-04-pwa1';
  let release = 'old';
  const server = await serveVarak(www, {
    transform(name, data) {
      if (release === 'old') {
        if (name === 'index.html') return '<html data-release="old"><script src="app.js"></script></html>';
        if (name === 'app.js') return "navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });";
        if (name === 'sw.js') {
          const legacy = sw.replace(/const CACHE = '[^']+'/, `const CACHE = '${oldCache}'`)
            .replace(/^const ANDROID_WEBVIEW = .*;$/m, 'const ANDROID_WEBVIEW = false;');
          // Start with an already-controlled client without depending on browser reload semantics.
          return legacy + "\nself.addEventListener('activate', e => e.waitUntil(self.clients.claim()));";
        }
      }
      if (name === 'index.html') return data.toString().replace('<html ', '<html data-release="new" ');
    },
  });
  t.after(() => server.close());
  const ua = 'Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.81 Mobile Safari/537.36';
  const browser = await chromium.launch({ args: [`--user-agent=${ua}`] });
  t.after(() => browser.close());
  const context = await browser.newContext();
  await context.addInitScript(() => { window.VarakNative = { getVersionName: () => '106.06' }; });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(server.url);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  assert.match(await context.serviceWorkers()[0].evaluate(() => self.navigator.userAgent), /; wv\)/i);
  assert.equal(await page.locator('html').getAttribute('data-release'), 'old');
  assert.equal(await page.evaluate(key => caches.has(key), oldCache), true);
  await page.evaluate(() => caches.open('other-app-cache').then(() => true));
  let navigations = 0;
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations++; });

  release = 'new';
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    void registration.update().catch(() => {});
  });
  await page.waitForFunction(() => document.querySelector('#appVerTxt')?.textContent === 'v106.06');
  assert.equal(await page.locator('html').getAttribute('data-release'), 'new');
  await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistrations()).length === 0 &&
    (await caches.keys()).every(key => !key.startsWith('varak-v')));
  assert.equal(await page.evaluate(() => caches.has('other-app-cache')), true);
  await delay(1200);
  assert.equal(navigations, 1);
});

test('Android köprüsü yeni Service Worker kaydetmez ve eski Varak kayıtlarını temizler', { timeout: 30000 }, async t => {
  const server = await serveVarak(www, {
    intercept(name, req, res) {
      if (name !== 'legacy-sw.js') return false;
      res.writeHead(200, { 'Content-Type': 'text/javascript' }).end("self.addEventListener('install', () => {});");
      return true;
    },
  });
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext();
  await context.addInitScript(() => { window.VarakNative = { getVersionName: () => '106.06-deneme' }; });
  const page = await context.newPage();
  await page.goto(server.url);
  assert.equal(await page.locator('#appVerTxt').textContent(), 'v106.06-deneme');
  assert.deepEqual(await page.evaluate(async () => [(await navigator.serviceWorker.getRegistrations()).length, await caches.keys()]), [0, []]);

  await page.evaluate(async () => {
    await navigator.serviceWorker.register('legacy-sw.js');
    await navigator.serviceWorker.ready;
    await Promise.all(['varak-v106-03-pwa1', 'varak-v106-04-pwa1', 'other-app-cache'].map(key => caches.open(key)));
  });
  assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), 1);
  await page.reload();
  await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistrations()).length === 0 &&
    (await caches.keys()).every(key => !key.startsWith('varak-v')));
  assert.deepEqual(await page.evaluate(() => caches.keys()), ['other-app-cache']);
});

test('kesilen kurulum ve iki sekmeli PWA geçişi çevrimdışı kitabı korur', { timeout: 90000 }, async t => {
  const fixtureDir = await fs.mkdtemp(path.join(os.tmpdir(), 'varak-pwa-'));
  t.after(() => fs.rm(fixtureDir, { recursive: true, force: true }));
  execFileSync('python3', [path.join(__dirname, 'support/make-epubs.py'), fixtureDir, '1']);
  const sw = await fs.readFile(path.join(www, 'sw.js'), 'utf8');
  const oldCache = /const CACHE = '([^']+)'/.exec(sw)[1];
  const nextCache = oldCache.replace(/-pwa(\d+)$/, (_, n) => `-pwa${Number(n) + 1}`);
  let release = 1;
  let network = 'online';
  let interrupted = false;
  const server = await serveVarak(www, {
    cacheControl: 'public, max-age=86400',
    intercept(name, req, res) {
      if (network === 'cut' && name.startsWith('fonts/catalog/')) {
        interrupted = true;
        req.socket.destroy();
        return true;
      }
      if (network === 'stall' && name === 'icon-512.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' }).write('unfinished');
      }
      return network === 'stall';
    },
    transform(name, data) {
      if (name === 'sw.js' && release === 2) return sw.replace(oldCache, nextCache);
      if (name === 'index.html') return data.toString().replace('<html ', `<html data-release="${release}" `);
      if (name === 'style.css') return `${data}\n/* release ${release} */`;
    },
  });
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 430, height: 850 }, reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    if (!localStorage.getItem('varak.prefs')) {
      localStorage.setItem('varak.prefs', JSON.stringify({ font: 'lora', autoResume: true, autoOpenImport: false }));
    }
  });
  const tab = await context.newPage();
  await tab.goto(server.url);
  await tab.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await tab.reload();
  assert.equal(await tab.evaluate(() => !!navigator.serviceWorker.controller), true);

  await tab.evaluate(async () => {
    await (await caches.open('other-app-cache')).put('/unrelated', new Response('owned elsewhere'));
    await caches.open('varak-v104-02');
    await caches.open('varak-v58');
    await caches.open('varak-v103-13-sor');
    await caches.open('varak-v105-03-preview');
  });
  const second = await context.newPage();
  await second.goto(server.url);
  await tab.locator('#file').setInputFiles(path.join(fixtureDir, 'varak-01.epub'));
  const shelfButton = tab.locator('button[data-p="lib"]');
  await shelfButton.click();
  await tab.locator('#hShelf [data-fk]').first().click();
  await readerReady(tab);
  await tab.evaluate(() => fv.view.renderer.getContents()[0].doc.fonts.ready.then(() => true));
  for (let page = 0; page < 2; page++) {
    const previousCfi = await tab.evaluate(() => cur.cfi);
    await tab.evaluate(() => document.querySelector('#navNext').click());
    await tab.waitForFunction(previous => cur.cfi && cur.cfi !== previous, previousCfi);
  }
  const cfi = await tab.evaluate(() => cur.cfi);
  await tab.waitForFunction(async saved => (await DB.get('books', cur.id)).cfi === saved, cfi);

  release = 2;
  network = 'cut';
  assert.equal(await updateState(second), 'redundant');
  assert.equal(interrupted, true);
  assert.equal(await second.evaluate(cache => caches.has(cache), nextCache), false);
  assert.equal(await second.evaluate(cache => caches.has(cache), oldCache), true);
  // İkinci sekme rafı açık tutar, aynı kitabın konumunu yeniden yazmaz.
  await second.evaluate(() => {
    const prefs = JSON.parse(localStorage.getItem('varak.prefs'));
    localStorage.setItem('varak.prefs', JSON.stringify({ ...prefs, autoResume: false }));
  });
  await context.setOffline(true);
  await second.reload();
  assert.equal(await second.locator('html').getAttribute('data-release'), '1');
  assert.equal(await tab.evaluate(() => cur.cfi), cfi);

  await context.setOffline(false);
  network = 'online';
  // Önceki yarım kurulumdan bir girdi kalırsa tamamlanmış kabuk sayılmamalı.
  await second.evaluate(async cache => {
    await (await caches.open(cache)).put('index.html', new Response('partial'));
  }, nextCache);
  assert.equal(await updateState(second), 'installed');
  assert.equal(await second.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()).waiting), true);
  await second.close();
  assert.equal(await tab.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()).waiting), true);
  assert.equal(await tab.locator('html').getAttribute('data-release'), '1');
  assert.equal(await tab.evaluate(() => cur.cfi), cfi);
  assert.match(await tab.evaluate(() => fetch('style.css?test=old').then(r => r.text())), /release 1 \*\/$/);

  // Kontrol edilen son istemciyi kapatırken çevrimdışı kal.
  await tab.evaluate(() => {
    const prefs = JSON.parse(localStorage.getItem('varak.prefs'));
    localStorage.setItem('varak.prefs', JSON.stringify({ ...prefs, autoResume: true }));
  });
  await context.setOffline(true);
  await tab.close();
  const reopening = await context.newPage();
  await reopening.goto(server.url);
  assert.equal(await reopening.locator('html').getAttribute('data-release'), '2');
  await readerReady(reopening);
  const font = await reopening.evaluate(async () => {
    const doc = fv.view.renderer.getContents()[0].doc;
    await doc.fonts.ready;
    return {
      family: doc.defaultView.getComputedStyle(doc.querySelector('p')).fontFamily,
      loaded: [...doc.fonts].some(face => face.family.replace(/['"]/g, '') === 'Lora' && face.status === 'loaded'),
    };
  });
  assert.match(font.family, /Lora/);
  assert.equal(font.loaded, true);
  // Font yükleme ve sayfalama zamanlaması görünür aralığın sınırlarını
  // değiştirebilir. Kaydedilmiş sayfanın metni ekranda kalmalı.
  const restored = await reopening.evaluate(saved => {
    const original = fv.view.resolveCFI(saved);
    const location = fv.view.lastLocation;
    const { range } = location;
    if (original.index !== fv.currentLocation().start.index) return { current: location.cfi, overlap: false };
    const prior = original.anchor(range.startContainer.ownerDocument);
    const overlap = range.comparePoint(prior.startContainer, prior.startOffset) <= 0 &&
      range.comparePoint(prior.endContainer, prior.endOffset) >= 0;
    return { current: location.cfi, overlap };
  }, cfi);
  assert.ok(restored.overlap, `Kaydedilen konum ${cfi}, yeniden açılan konum ${restored.current}`);
  assert.match(await reopening.evaluate(() => fetch('style.css?test=new').then(r => r.text())), /release 2 \*\/$/);
  assert.deepEqual((await reopening.evaluate(() => caches.keys())).sort(), ['other-app-cache', 'varak-v105-03-preview', nextCache].sort());
  assert.equal(await reopening.evaluate(async () =>
    (await (await caches.open('other-app-cache')).match('/unrelated')).text()), 'owned elsewhere');

  await context.setOffline(false);
  network = 'stall';
  const started = performance.now();
  await reopening.reload();
  await readerReady(reopening);
  assert.ok(performance.now() - started < 4500, 'Kesik ağ çevrimdışı açılışı bekletti');
  const miss = await reopening.evaluate(async cache => {
    await (await caches.open(cache)).delete(new URL('icon-512.png', location.href));
    const started = performance.now();
    try {
      const response = await fetch('icon-512.png?miss=1');
      await response.arrayBuffer();
      return null;
    } catch {
      return performance.now() - started;
    }
  }, nextCache);
  assert.ok(miss >= 2500 && miss < 7000, `Önbellek kaybı zaman aşımı: ${miss} ms`);
});

async function readerReady(page) {
  await page.waitForFunction(() => typeof cur !== 'undefined' && cur && locReady &&
    document.querySelector('#readerLoad').hidden && fv?.view.renderer.getContents()[0]?.doc.body?.textContent?.trim());
}

async function updateState(page) {
  return page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    // updatefound, update() tamamlanmadan önce çalışabilir.
    const state = new Promise(resolve => registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      const changed = () => {
        if (['installed', 'redundant'].includes(worker.state)) resolve(worker.state);
      };
      worker.addEventListener('statechange', changed);
      changed();
    }, { once: true }));
    await registration.update();
    return state;
  });
}

test('okuyucu oturumu kitap değişiminde kapanır ve çevrimdışı yeniden açılır', { timeout: 60000 }, async t => {
  const fixtureDir = await fs.mkdtemp(path.join(os.tmpdir(), 'varak-reader-'));
  t.after(() => fs.rm(fixtureDir, { recursive: true, force: true }));
  execFileSync('python3', [path.join(__dirname, 'support/make-epubs.py'), fixtureDir, '2']);
  const server = await serveVarak(www);
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 430, height: 850 }, reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    window.chapterUrls = new Set();
    URL.createObjectURL = blob => {
      const url = create(blob);
      if (/html/.test(blob.type)) chapterUrls.add(url);
      return url;
    };
    URL.revokeObjectURL = url => { chapterUrls.delete(url); revoke(url); };
    localStorage.setItem('varak.prefs', JSON.stringify({ autoResume: false, autoOpenImport: false, wakeLock: true }));
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.url);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.reload();
  await page.locator('#file').setInputFiles([1, 2].map(i => path.join(fixtureDir, `varak-0${i}.epub`)));
  await waitForDatabase(page, async () => (await DB.all('books')).length === 2, undefined, 'İki kitap içe aktarılmadı');
  const [a, b] = await page.evaluate(async () => (await DB.all('books')).sort((x, y) => x.title.localeCompare(y.title)).map(book => book.id));

  const firstUrls = await page.evaluate(async a => {
    window.releasedLocks = [];
    Object.defineProperty(navigator, 'wakeLock', { value: {
      request() {
        const lock = Object.assign(new EventTarget(), { release: () => releasedLocks.push('B') });
        if (window.finishWakeA) return Promise.resolve(lock);
        return new Promise(resolve => {
          window.finishWakeA = () => resolve({ release: () => releasedLocks.push('A') });
        });
      },
    } });
    const createView = VarakFoliate.createView;
    let reached;
    const loading = new Promise(resolve => { reached = resolve; });
    const hold = new Promise(resolve => { window.finishA = resolve; });
    VarakFoliate.createView = async (...args) => {
      const adapter = await createView(...args);
      const init = adapter.init.bind(adapter);
      adapter.init = async cfi => {
        await init(cfi);
        reached();
        await hold;
      };
      window.oldReader = adapter;
      VarakFoliate.createView = createView;
      return adapter;
    };
    window.openingA = openBook(a);
    await loading;
    return [...chapterUrls];
  }, a);
  assert.ok(firstUrls.length > 0);
  await page.evaluate(id => openBook(id).then(() => {}), b);
  await readerReady(page);
  const switched = await page.evaluate(async firstUrls => {
    const cfi = cur.cfi;
    finishA();
    await openingA;
    finishWakeA();
    await new Promise(resolve => setTimeout(resolve, 0));
    oldReader.view.dispatchEvent(new CustomEvent('relocate', { detail: { cfi: 'stale', fraction: 0.99 } }));
    return {
      id: cur.id, cfi, after: cur.cfi, oldDetached: !oldReader.view.isConnected,
      oldUrlsFreed: firstUrls.every(url => !chapterUrls.has(url)),
      views: document.querySelectorAll('#viewer foliate-view').length, released: [...releasedLocks],
    };
  }, firstUrls);
  assert.deepEqual(switched, { id: b, cfi: switched.cfi, after: switched.cfi, oldDetached: true, oldUrlsFreed: true, views: 1, released: ['A'] });

  // Bozuk yerel kayıt, sağlam kitabın yeniden açılmasını engellememeli.
  await page.evaluate(async () => {
    await DB.put('books', { id: 'broken', title: 'Bozuk', filename: 'broken.epub' });
    await DB.put('files', { id: 'broken', blob: new Blob(['PK\x03\x04broken'], { type: 'application/epub+zip' }) });
    await openBook('broken');
  });
  assert.equal(await page.evaluate(() => !cur && !fv && chapterUrls.size === 0 && !document.querySelector('#viewer foliate-view')), true);
  assert.ok((await page.evaluate(() => releasedLocks)).includes('B'));

  // A'nın ağ yanıtı, iptali yok sayan bir taşıyıcıdan B açıldıktan sonra geliyor.
  await page.evaluate(async a => {
    conn.sync = location.origin;
    conn.syncUser = 'test';
    const fetcher = window.fetch;
    window.fetch = (url, options) => {
      if (String(url).includes('/syncs/progress/') && String(url).endsWith(a)) {
        return new Promise(resolve => { window.finishSyncA = () => resolve(new Response(JSON.stringify({ percentage: 0.94, device: 'A' }))); });
      }
      if (/\/(syncs|api\/v1)\//.test(String(url))) return Promise.reject(new TypeError('Çevrimdışı'));
      return fetcher(url, options);
    };
    await openBook(a);
  }, a);
  await readerReady(page);
  await page.waitForFunction(() => typeof window.finishSyncA === 'function');

  await context.setOffline(true);
  await page.evaluate(id => openBook(id).then(() => {}), b);
  await readerReady(page);
  await page.evaluate(async () => { finishSyncA(); await new Promise(resolve => setTimeout(resolve, 0)); });
  assert.equal(await page.locator('#syncBanner').isHidden(), true);

  const cfi = await page.evaluate(() => cur.cfi);
  await page.evaluate(() => fv.view.renderer.getContents()[0].doc.fonts.ready.then(() => true));
  await page.evaluate(() => turn('n'));
  await page.waitForFunction(before => !!cur.cfi && cur.cfi !== before, cfi);
  await page.evaluate(() => {
    const place = fv.currentLocation();
    pendingSel = { cfiRange: place.start.cfi, text: 'Deneme vurgusu' };
    return saveSelection('#e0b84a', true);
  });
  await page.locator('#noteIn').fill('Çevrimdışı not');
  await page.locator('#noteSave').click();
  await page.waitForFunction(() => readerSession.current?.reading.sec >= 5);
  const savedPosition = await page.evaluate(() => {
    const cfi = cur.cfi;
    closeBook();
    return cfi;
  });
  await waitForDatabase(page, async ({ id, cfi }) => (await DB.get('books', id)).cfi === cfi &&
    (await DB.all('sessions')).some(s => s.bookId === id && s.secs >= 5),
  { id: b, cfi: savedPosition }, 'Çevrimdışı konum veya okuma süresi kaydedilmedi');
  assert.equal(await page.evaluate(() => chapterUrls.size), 0);
  const note = await page.evaluate(async () => (await DB.all('saved')).find(item => item.note === 'Çevrimdışı not'));
  assert.equal(note.bookId, b);
  assert.ok(note.cfi.startsWith('epubcfi('));
  await page.evaluate(id => openBook(id).then(() => {}), b);
  await readerReady(page);
  await page.evaluate(cfi => {
    fv.view.dispatchEvent(new CustomEvent('show-annotation', { detail: { value: cfi } }));
  }, note.cfi);
  assert.equal(await page.locator('#noteIn').inputValue(), 'Çevrimdışı not');
  assert.equal(await page.locator('#mNote').isVisible(), true);
  assert.deepEqual(errors, []);
});

async function waitForDatabase(page, predicate, argument, message) {
  const deadline = performance.now() + 10000;
  do {
    if (await page.evaluate(predicate, argument)) return;
    await delay(100);
  } while (performance.now() < deadline);
  assert.fail(message);
}

test('dinleme sayacı, hız paneli, seçim menüsü ve istatistikler dar ekranda çalışır', { timeout: 60000 }, async t => {
  const fixtureDir = await fs.mkdtemp(path.join(os.tmpdir(), 'varak-listen-pwa-'));
  t.after(() => fs.rm(fixtureDir, { recursive: true, force: true }));
  execFileSync('python3', [path.join(__dirname, 'support/make-epubs.py'), fixtureDir, '1']);
  const server = await serveVarak(www);
  const browser = await chromium.launch();
  t.after(() => server.close());
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 430, height: 700 }, reducedMotion: 'reduce' });
  try {
    await context.addInitScript(() => {
      localStorage.setItem('varak.prefs', JSON.stringify({ ttsEnabled: true, ttsEngine: 'device', autoOpenImport: false }));
      let playing;
      Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class { constructor(text) { this.text = text; } } });
      Object.defineProperty(window, 'speechSynthesis', { value: {
        speak(utterance) { playing = utterance; queueMicrotask(() => utterance.onstart?.()); },
        cancel() { playing = null; }, pause() { playing?.onpause?.(); }, resume() { playing?.onresume?.(); },
        getVoices() { return []; },
      } });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(server.url);
    await page.locator('#file').setInputFiles(path.join(fixtureDir, 'varak-01.epub'));
    await page.locator('button[data-p="lib"]').click();
    await page.locator('#hShelf [data-fk]').first().click();
    await readerReady(page);
    const timer = page.locator('#ttsListenTimer');
    assert.equal(await timer.textContent(), '00:00');
    await page.locator('#btnTts').dispatchEvent('click');
    await page.waitForFunction(() => document.querySelector('#ttsListenTimer').textContent !== '00:00');
    await page.locator('#ttsPlay').click();
    await page.waitForFunction(() => VarakTts.getState().status === 'paused');
    const elapsed = await timer.textContent();
    await delay(1200);
    assert.equal(await timer.textContent(), elapsed);

    for (const width of [320, 360, 430]) {
      await page.setViewportSize({ width, height: 700 });
      for (const error of [false, true]) {
        const geometry = await page.evaluate(showSettings => {
          document.querySelector('#ttsSettings').hidden = !showSettings;
          const bar = document.querySelector('#ttsBar');
          const bounds = bar.getBoundingClientRect();
          const children = [...bar.querySelectorAll(':scope > button:not([hidden]), #ttsListenTimer')];
          return {
            contained: children.every(el => {
              const rect = el.getBoundingClientRect();
              return rect.left >= bounds.left && rect.right <= bounds.right;
            }),
            targets: children.filter(el => el.tagName === 'BUTTON').every(el => el.offsetWidth >= 44 && el.offsetHeight >= 44),
            viewport: bounds.left >= 0 && bounds.right <= innerWidth,
          };
        }, error);
        assert.deepEqual(geometry, { contained: true, targets: true, viewport: true }, String(width) + 'px');
      }
    }
    await page.evaluate(() => { document.querySelector('#ttsSettings').hidden = true; });
    const speed = page.locator('#ttsSpeed');
    const panel = page.locator('#ttsSpeedPanel');
    const rate = page.locator('#ttsSpeedRange');
    const speedValue = page.locator('#ttsSpeedValue');
    await speed.click();
    assert.equal(await speed.getAttribute('aria-expanded'), 'true');
    assert.equal(await speedValue.textContent(), '1,0×');
    for (const width of [320, 360, 430]) {
      await page.setViewportSize({ width, height: 700 });
      for (const theme of ['cream', 'dark']) {
        const geometry = await page.evaluate(theme => {
          document.body.dataset.theme = theme;
          const bar = document.querySelector('#ttsBar');
          const panel = document.querySelector('#ttsSpeedPanel');
          const bounds = panel.getBoundingClientRect();
          return {
            viewport: bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0,
            abovePlayer: bounds.bottom < bar.getBoundingClientRect().top,
            noOverflow: panel.scrollWidth <= panel.clientWidth,
            targets: [...panel.querySelectorAll('button')].every(el => el.offsetWidth >= 44 && el.offsetHeight >= 44),
            themed: getComputedStyle(panel).backgroundColor === getComputedStyle(bar).backgroundColor,
          };
        }, theme);
        assert.deepEqual(geometry, { viewport: true, abovePlayer: true, noOverflow: true, targets: true, themed: true }, width + 'px ' + theme);
      }
    }
    await page.locator('#ttsSpeedDown').click();
    assert.equal(await speedValue.textContent(), '0,9×');
    await page.locator('#ttsSpeedUp').click();
    assert.equal(await speedValue.textContent(), '1,0×');
    await rate.fill('1.4');
    assert.equal(await speed.textContent(), '1,4×');
    assert.equal(await rate.getAttribute('aria-valuetext'), '1,4×');
    await panel.getByRole('button', { name: '1,25×', exact: true }).click();
    assert.equal(await speedValue.textContent(), '1,25×');
    assert.equal(await rate.inputValue(), '1.25');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('varak.prefs')).ttsRate), 1.25);
    await page.locator('#ttsSpeedReset').click();
    assert.equal(await speedValue.textContent(), '1,0×');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('varak.prefs')).ttsRate), 1);
    assert.equal(await page.evaluate(() => VarakTts.getState().status), 'paused');
    await page.keyboard.press('Escape');
    assert.equal(await panel.isVisible(), false);
    assert.equal(await speed.getAttribute('aria-expanded'), 'false');
    assert.equal(await speed.evaluate(el => el === document.activeElement), true);
    await speed.click();
    await page.mouse.click(8, 12);
    assert.equal(await panel.isVisible(), false);

    const selection = page.getByRole('toolbar', { name: 'Seçim araçları' });
    const selectText = () => page.evaluate(() => {
      const { doc } = fv.view.renderer.getContents()[0];
      const range = doc.createRange();
      const text = doc.querySelector('p').firstChild;
      range.setStart(text, 0);
      range.setEnd(text, 11);
      const sel = doc.defaultView.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      doc.dispatchEvent(new Event('selectionchange'));
    });
    for (const width of [320, 360, 375, 430]) {
      await page.setViewportSize({ width, height: 700 });
      const themes = width === 375
        ? ['cream', 'white', 'sepia', 'sage', 'sky', 'dark', 'navy', 'forest', 'black', 'eink']
        : ['cream', 'dark'];
      for (const theme of themes) {
        const geometry = await page.evaluate(theme => {
          document.body.dataset.theme = theme;
          const bar = document.querySelector('#selBar');
          // Resize reflows the book and dismisses selections. Measure the open toolbar independently.
          bar.hidden = false;
          const bounds = bar.getBoundingClientRect();
          const buttons = [...bar.querySelectorAll('button')];
          const dots = [...bar.querySelectorAll('.hlDot')];
          const style = getComputedStyle(bar);
          const luminance = color => color.match(/\d+/g).slice(0, 3)
            .map(n => n / 255)
            .map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)
            .reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0);
          const contrast = [luminance(style.backgroundColor), luminance(style.color)].sort((a, b) => b - a);
          const geometry = {
            viewport: bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight,
            contained: buttons.every(el => {
              const rect = el.getBoundingClientRect();
              return rect.left >= bounds.left - 0.5 && rect.right <= bounds.right + 0.5;
            }),
            noOverflow: bar.scrollWidth <= bar.clientWidth + 1,
            rows: new Set(buttons.map(el => el.offsetTop)).size,
            colors: dots.map(el => getComputedStyle(el).backgroundColor),
            targets: dots.every((el, i) => el.offsetWidth >= 40 && el.offsetHeight >= 44 &&
              (!dots[i + 1] || el.getBoundingClientRect().right <= dots[i + 1].getBoundingClientRect().left)),
            themed: style.backgroundColor === getComputedStyle(document.querySelector('#ttsBar')).backgroundColor,
            shadow: style.boxShadow,
            contrast: (contrast[0] + 0.05) / (contrast[1] + 0.05),
          };
          bar.hidden = true;
          return geometry;
        }, theme);
        const { rows, colors, shadow, contrast, ...checks } = geometry;
        const label = width + 'px ' + theme;
        assert.deepEqual(checks, { viewport: true, contained: true, noOverflow: true, targets: true, themed: true }, label);
        assert.ok(rows >= 1 && rows <= (width === 320 ? 2 : 1), label + ' satır sayısı: ' + rows);
        assert.deepEqual(colors, ['rgb(224, 184, 74)', 'rgb(107, 181, 119)', 'rgb(99, 156, 217)', 'rgb(217, 120, 155)'], label);
        assert.ok(contrast >= 4.5, label + ' kontrast: ' + contrast);
        assert.equal(shadow === 'none', theme === 'eink', label);
      }
    }
    await page.waitForFunction(() => Date.now() - lastResizeAt > 1200);
    await selectText();
    await selection.waitFor();
    assert.equal(await selection.getByRole('button', { pressed: true }).getAttribute('data-c'), await page.evaluate(() => P().hlColor));
    await page.keyboard.press('Escape');
    assert.equal(await selection.isVisible(), false);
    await selectText();
    await selection.waitFor();
    await page.mouse.click(8, 12);
    assert.equal(await selection.isVisible(), false);
    await selectText();
    await selection.waitFor();
    await page.evaluate(() => fv.view.renderer.getContents()[0].doc.dispatchEvent(new Event('scroll')));
    assert.equal(await selection.isVisible(), false);
    await selectText();
    await selection.waitFor();
    const listen = selection.getByRole('button', { name: 'Buradan dinle' });
    assert.equal(await listen.textContent(), 'Dinle');
    assert.equal(await listen.locator('svg').count(), 1);
    await listen.click();
    await page.waitForFunction(() => VarakTts.getState().status === 'playing');
    assert.equal(await selection.isVisible(), false);
    await page.evaluate(() => { document.body.dataset.theme = 'cream'; });
    await page.evaluate(() => VarakTtsHost.openSettings());
    const bookTotal = page.locator('#mTtsBody').getByText(/^Bu kitapta dinlenen: [1-9]/);
    await bookTotal.waitFor();
    await page.evaluate(() => { hideModal(document.querySelector('#mTtsSet')); return showStats(); });
    const listeningTiles = page.locator('#statsBody .listenStats .tile');
    assert.deepEqual(await listeningTiles.locator('span').allTextContents(), ['Bugün', 'Son 7 gün', 'Son 30 gün', 'Toplam']);
    for (const seconds of await listeningTiles.locator('b').allTextContents()) {
      assert.match(seconds, /[1-9]\d* sn/);
    }
    await page.keyboard.press('Escape');
    await speed.click();
    await page.locator('#ttsClose').click();
    assert.equal(await panel.isVisible(), false);
    assert.equal(await speed.getAttribute('aria-expanded'), 'false');
    await page.locator('#btnTts').dispatchEvent('click');
    await page.waitForFunction(() => VarakTts.getState().status === 'playing');
    await speed.click();
    await page.evaluate(() => closeBook());
    assert.equal(await panel.isVisible(), false);
    assert.equal(await speed.getAttribute('aria-expanded'), 'false');
  } finally { await context.close(); }
});

test('dinleme istatistikleri süreleri, grafiği ve kitapları iki görünümde dar ekrana sığdırır', { timeout: 60000 }, async t => {
  const server = await serveVarak(www);
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 700 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(10000);
  await page.goto(server.url);
  await page.evaluate(() => showStats());
  const empty = page.locator('#mStats .listenStats');
  await empty.getByText('Henüz dinleme kaydı yok.').waitFor();
  assert.deepEqual(await empty.locator('.tile b').allTextContents(), ['0 sn', '0 sn', '0 sn', '0 sn']);
  await page.keyboard.press('Escape');

  const longTitle = 'ÇokUzunVeBoşluksuzBirKitapBaşlığınınDarEkrandaTaşmamasıGerekiyor';
  await page.evaluate(async title => {
    await DB.put('books', { id: 'alpha', title });
    await DB.put('books', { id: 'beta', title: 'İkinci kitap' });
    for (const [offset, listenBooks] of [
      [0, { alpha: 61, beta: 120 }], [6, { alpha: 240 }], [7, { deleted: 360 }],
      [29, { alpha: 600 }], [30, { beta: 1200 }],
    ]) {
      const d = new Date();
      d.setDate(d.getDate() - offset);
      await DB.put('stats', { day: dayKey(d), sec: 0, pages: 0, listenBooks });
    }
    statsRows = null;
    await showStats();
  }, longTitle);

  for (const selector of ['#mStats', '#paneStats']) {
    const section = page.locator(selector + ' .listenStats');
    assert.deepEqual(await section.locator('.tile span').allTextContents(), ['Bugün', 'Son 7 gün', 'Son 30 gün', 'Toplam']);
    assert.deepEqual(await section.locator('.tile b').allTextContents(), ['3 dk 1 sn', '7 dk 1 sn', '23 dk 1 sn', '43 dk 1 sn']);
    assert.deepEqual(await section.locator('.listenBooks b').allTextContents(), ['İkinci kitap', longTitle, 'Kitap bulunamadı']);
    assert.deepEqual(await section.locator('.listenBooks span').allTextContents(), ['22 dk', '15 dk 1 sn', '6 dk']);
    const chart = section.getByRole('img');
    assert.equal(await chart.locator('.bar').count(), 7);
    assert.equal(await chart.locator('.col.today').getAttribute('title'), '3 dk 1 sn');
    assert.deepEqual(await chart.locator('.val').allTextContents(), ['4', '', '', '', '', '', '3']);
    for (const width of [320, 360, 430]) {
      await page.setViewportSize({ width, height: 700 });
      await section.scrollIntoViewIfNeeded();
      assert.equal(await section.evaluate(el => {
        const frame = el.getBoundingClientRect();
        return frame.left >= 0 && frame.right <= innerWidth && el.scrollWidth === el.clientWidth
          && [...el.querySelectorAll('.tile,.col,.listenBooks li')].every(item => {
            const { left, right, width } = item.getBoundingClientRect();
            return width > 0 && left >= frame.left - 1 && right <= frame.right + 1 && item.scrollWidth <= item.clientWidth + 1;
          });
      }), true, `${selector}: ${width}px`);
    }
    if (selector === '#mStats') {
      await page.keyboard.press('Escape');
      await page.locator('button[data-p="stats"]').click();
      await page.locator('#paneStats .listenStats').waitFor();
    }
  }
});

test('TTS renk kartları, kelime vurgusu, mini oynatıcı boşluğu ve ses önbelleği çalışır', { timeout: 60000 }, async t => {
  const fixtureDir = await fs.mkdtemp(path.join(os.tmpdir(), 'varak-tts-colors-'));
  t.after(() => fs.rm(fixtureDir, { recursive: true, force: true }));
  execFileSync('python3', [path.join(__dirname, 'support/make-epubs.py'), fixtureDir, '1', 'tts']);
  const server = await serveVarak(www);
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 700 }, reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    localStorage.setItem('varak.prefs', JSON.stringify({ ttsEnabled: true, ttsPrefetch: 0, autoOpenImport: false, fx: 'none' }));
    window.ttsRequests = 0;
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, options) => {
      if (!String(input).startsWith('https://generativelanguage.googleapis.com/')) return realFetch(input, options);
      window.ttsRequests++;
      return Promise.resolve(new Response(JSON.stringify({ candidates: [{ content: { parts: [
        { inlineData: { mimeType: 'audio/l16', data: 'AAAAAA==' } },
      ] } }] })));
    };
    window.Audio = class {
      constructor() {
        this.duration = 20;
        this.currentTime = 5;
        this.paused = true;
        this.readyState = 4;
        window.fixtureTtsAudio = this;
      }
      play() { this.paused = false; this.onplaying?.(); return Promise.resolve(); }
      pause() { this.paused = true; this.onpause?.(); }
    };
  });
  page.setDefaultTimeout(10000);
  await page.goto(server.url);
  const checkColors = async (selector, open, close) => {
    await open();
    const form = page.locator(selector);
    const group = form.getByRole('group', { name: 'Takip kutusu rengi' });
    const wordSwitch = form.getByRole('switch', { name: /^Okunan kelimeyi vurgula/ });
    const cards = group.getByRole('button');
    assert.deepEqual(await cards.allTextContents(), ['Gökyüzü', 'Sonbahar', 'Sarı', 'Yeşil']);
    for (const width of [320, 360, 430]) {
      await page.setViewportSize({ width, height: 700 });
      await group.scrollIntoViewIfNeeded();
      assert.equal(await group.evaluate(el => {
        const frame = el.getBoundingClientRect();
        return frame.left >= 0 && frame.right <= innerWidth && el.scrollWidth === el.clientWidth &&
          [...el.children].every(card => {
            const { left, right, width } = card.getBoundingClientRect();
            return width > 0 && left >= frame.left && right <= frame.right + 1;
          });
      }), true, `${selector}: ${width}px`);
      assert.equal(await wordSwitch.evaluate(el => {
        const row = el.closest('label');
        const box = row.getBoundingClientRect();
        return box.left >= 0 && box.right <= innerWidth && box.width > 0 && row.scrollWidth === row.clientWidth;
      }), true, `${selector}: kelime anahtarı ${width}px`);
      const name = width === 320 ? 'Sonbahar' : width === 360 ? 'Sarı' : 'Yeşil';
      const card = group.getByRole('button', { name });
      await card.click();
      assert.equal(await group.locator('[aria-pressed=true]').count(), 1);
      assert.equal(await card.getAttribute('aria-pressed'), 'true');
      assert.equal(await page.evaluate(() => P().ttsHighlightColor), await card.getAttribute('data-tts-highlight'));
    }
    if (await wordSwitch.isChecked()) await wordSwitch.press('Space');
    assert.equal(await page.evaluate(() => P().ttsWordHighlight), false);
    await form.getByRole('button', { name: 'Varsayılana dön' }).click();
    assert.equal(await page.evaluate(() => P().ttsHighlightColor), 'sky');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('varak.prefs')).ttsWordHighlight), true);
    assert.equal(await wordSwitch.isChecked(), true);
    assert.equal(await group.getByRole('button', { name: 'Gökyüzü' }).getAttribute('aria-pressed'), 'true');
    await close();
  };
  await checkColors('#orbSubTts', async () => {
    await page.locator('button[data-p="orbit"]').click();
    await page.locator('[data-osub="tts"]').click();
  }, () => page.locator('#orbSubBack').click());

  for (const [color, expected, word, expectedWord] of [['unknown', 'sky', 'false', true], ['fall', 'fall', false, false]]) {
    await page.evaluate(() => { gp.ttsHighlightColor = 'green'; gp.ttsWordHighlight = true; });
    await page.locator('#backupFile').setInputFiles({
      name: 'varak.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ v: 1, prefs: { ttsEnabled: true, ttsPrefetch: 0, autoOpenImport: false, fx: 'none', ttsHighlightColor: color, ttsWordHighlight: word } })),
    });
    await page.waitForFunction(value => P().ttsHighlightColor === value, expected);
    assert.equal(await page.evaluate(() => P().ttsWordHighlight), expectedWord);
  }
  await page.locator('#file').setInputFiles(path.join(fixtureDir, 'varak-01.epub'));
  await page.locator('button[data-p="lib"]').click();
  await page.locator('#hShelf [data-fk]').first().click();
  await readerReady(page);
  await checkColors('#mTtsSet', () => page.evaluate(() => VarakTtsHost.openSettings()),
    () => page.locator('#mTtsSet [data-tts-action="cancel"]').click());
  await page.evaluate(async () => {
    await VarakTts.setKeys({ key1: 'sahte-pwa-anahtari' });
    await fv.view.renderer.getContents()[0].doc.fonts.ready;
    const onDraw = e => {
      const { annotation } = e.detail;
      if (annotation.item.type !== 'tts-sent') return;
      window.ttsBoxCfi = annotation.cfi;
      fv.view.removeEventListener('draw-annotation', onDraw);
    };
    fv.view.addEventListener('draw-annotation', onDraw);
    await VarakTts.startFromVisible();
  });
  await page.waitForFunction(() => VarakTts.getState().status === 'playing' && window.ttsBoxCfi);
  const positions = await page.evaluate(() => {
    const body = document.body;
    const bar = document.querySelector('#ttsBar');
    const classes = body.className;
    body.style.setProperty('--native-safe-bottom', '21px');
    body.classList.remove('chromeOff', 'noBot', 'focus', 'scrubbing');
    const normal = innerHeight - bar.getBoundingClientRect().bottom;
    body.classList.add('chromeOff');
    const hidden = innerHeight - bar.getBoundingClientRect().bottom;
    body.className = classes;
    body.style.removeProperty('--native-safe-bottom');
    return { normal, hidden };
  });
  assert.deepEqual(positions, { normal: 81, hidden: 33 });
  const themes = ['white', 'sepia', 'dark', 'cream', 'sage', 'sky', 'black', 'navy', 'forest'];
  for (const theme of themes) {
    const box = await page.evaluate(theme => {
      document.body.dataset.theme = theme;
      const { overlayer, doc } = fv.view.renderer.getContents()[0];
      const group = overlayer.element.querySelector('.ttsBoxSent');
      const rect = group.querySelector('rect');
      const textRange = fv.view.resolveCFI(window.ttsBoxCfi).anchor(doc);
      const textRects = [...textRange.getClientRects()].filter(r => r.width > 0 && r.height > 0);
      const { x, y, width, height } = rect.getBBox();
      const style = getComputedStyle(group);
      return {
        color: group.dataset.ttsHighlight, count: group.childElementCount, radius: rect.getAttribute('rx'),
        fill: style.fill, opacity: Number(style.fillOpacity), stroke: Number(style.strokeOpacity),
        covered: textRects.every(r => r.left >= x - 1 && r.right <= x + width + 1 && r.top >= y - 1 && r.bottom <= y + height + 1),
      };
    }, theme);
    assert.deepEqual([box.color, box.count, box.radius, box.covered], ['sky', 1, '9', true], theme);
    assert.match(box.fill, /^rgb\(/);
    assert.ok(box.opacity > 0 && box.opacity <= 0.16 && box.stroke >= 0.4, theme);
  }
  await page.evaluate(() => VarakTtsHost.openSettings());
  const settings = page.locator('#mTtsSet');
  const wordSwitch = settings.getByRole('switch', { name: /^Okunan kelimeyi vurgula/ });
  await wordSwitch.press('Space');
  assert.deepEqual(await page.evaluate(() => {
    const { element } = fv.view.renderer.getContents()[0].overlayer;
    return [!!element.querySelector('.ttsBoxSent'), !!element.querySelector('.ttsBoxWord')];
  }), [true, false]);
  await wordSwitch.press('Space');
  for (const color of ['sky', 'fall', 'yellow', 'green']) {
    await settings.locator(`[data-tts-highlight="${color}"]`).click();
    await page.waitForFunction(value => fv.view.renderer.getContents()[0].overlayer.element
      .querySelector('.ttsBoxWord')?.dataset.ttsHighlight === value, color);
    for (const theme of ['white', 'sepia', 'dark']) {
      const geometry = await page.evaluate(theme => {
        document.body.dataset.theme = theme;
        const { element } = fv.view.renderer.getContents()[0].overlayer;
        const box = element.querySelector('.ttsBoxSent');
        const pill = element.querySelector('.ttsBoxWord');
        const pillRect = pill.querySelector('rect');
        const { x, y, width, height } = pillRect.getBBox();
        const outer = box.querySelector('rect').getBBox();
        const fill = getComputedStyle(pill).fill;
        const visible = Number(getComputedStyle(pill).strokeOpacity) > Number(getComputedStyle(box).strokeOpacity);
        return { color: box.dataset.ttsHighlight, fill, visible, radius: Number(pillRect.getAttribute('rx')),
          contained: width > 0 && width < outer.width && x >= outer.x && y >= outer.y && y + height <= outer.y + outer.height };
      }, theme);
      assert.equal(geometry.color, color);
      assert.match(geometry.fill, /^rgb\(/);
      assert.ok(geometry.visible && geometry.contained && geometry.radius > 0, `${theme}: ${color}`);
    }
  }
  await page.locator('#mTtsSet [data-tts-action="cancel"]').click();
  const wordPosition = () => page.evaluate(() => fv.view.renderer.getContents()[0].overlayer.element.querySelector('.ttsBoxWord rect')?.getAttribute('x'));
  const firstWord = await wordPosition();
  await page.evaluate(() => { window.fixtureTtsAudio.currentTime = 10; });
  await page.waitForFunction(x => {
    const rect = fv.view.renderer.getContents()[0].overlayer.element.querySelector('.ttsBoxWord rect');
    return rect && rect.getAttribute('x') !== x;
  }, firstWord);
  await page.locator('#ttsPlay').click();
  await page.waitForFunction(() => !fv.view.renderer.getContents()[0].overlayer.element.querySelector('.ttsBoxWord'));
  await page.locator('#ttsPlay').click();
  await page.waitForFunction(() => !!fv.view.renderer.getContents()[0].overlayer.element.querySelector('.ttsBoxWord'));
  await page.evaluate(() => fv.addAnnotation(window.ttsBoxCfi, '#e0b84a', { type: 'highlight' }));
  const persisted = () => page.evaluate(() => {
    const { overlayer, doc } = fv.view.renderer.getContents()[0];
    const range = fv.view.resolveCFI(window.ttsBoxCfi).anchor(doc);
    const { x, y } = range.getClientRects()[0];
    return overlayer.hitTest({ x: x + 1, y: y + 1 })[0] === window.ttsBoxCfi;
  });
  assert.equal(await persisted(), true);
  await page.evaluate(() => VarakTts.stop());
  await page.waitForFunction(() => !fv.view.renderer.getContents()[0].overlayer.element.querySelector('.ttsBox'));
  assert.equal(await persisted(), true);
  await page.evaluate(() => VarakTts.startFromVisible());
  assert.equal(await page.evaluate(() => VarakTts.getState().status), 'playing');
  assert.equal(await page.evaluate(() => window.ttsRequests), 1);
  const mediaCard = await page.evaluate(async () => {
    VarakTts.stop();
    const book = VarakTtsHost.getBook();
    const chapter = VarakTtsHost.getChapterTitle;
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 1200;
    canvas.getContext('2d').fillRect(0, 0, 900, 1200);
    book.cover = await new Promise(resolve => canvas.toBlob(resolve));
    book.author = 'Dan Brown';
    VarakTtsHost.getChapterTitle = () => '84';
    let reply;
    const requests = [];
    window.VarakTtsNative = {
      addEventListener(type, handler) { reply = handler; },
      postMessage(raw) {
        const request = JSON.parse(raw);
        requests.push(request);
        queueMicrotask(() => {
          reply({ data: JSON.stringify({ id: request.id, ok: true }) });
          if (request.op === 'wav') {
            VarakTts.onNativeEvent({ type: 'playing', session: request.session, track: request.track });
          }
        });
      },
    };
    await VarakTts.startFromVisible();
    const meta = requests.find(request => request.op === 'meta');
    const wav = requests.find(request => request.op === 'wav');
    const speed = document.querySelector('#ttsSpeedRange');
    speed.value = '1.5';
    speed.dispatchEvent(new Event('input'));
    const rateCommand = requests.find(request => request.op === 'rate' && request.rate === 1.5);
    const image = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + meta.cover)).blob());
    const result = { title: meta.title, expectedTitle: book.title, artist: meta.artist,
      offset: wav.chapterOffset, duration: wav.chapterDuration, rateCommand,
      width: image.width, height: image.height, size: meta.cover.length, jpeg: meta.cover.startsWith('/9j/') };
    image.close();
    VarakTts.stop();
    VarakTtsHost.getChapterTitle = chapter;
    return result;
  });
  assert.equal(mediaCard.title, mediaCard.expectedTitle);
  assert.equal(mediaCard.artist, 'Dan Brown · Bölüm 84');
  assert.ok(mediaCard.offset >= 0 && mediaCard.duration > mediaCard.offset);
  assert.equal(mediaCard.rateCommand?.rate, 1.5);
  assert.equal(mediaCard.rateCommand?.chapterDuration, undefined);
  assert.ok(mediaCard.jpeg && mediaCard.size <= 256 * 1024);
  assert.deepEqual([mediaCard.width, mediaCard.height], [240, 320]);
});

test('TTS oynatıcı durumunda gerçek SVG değişir ve uzun paragrafta okuma konumu ilerler', { timeout: 60000 }, async t => {
  const fixtureDir = await fs.mkdtemp(path.join(os.tmpdir(), 'varak-tts-pwa-'));
  t.after(() => fs.rm(fixtureDir, { recursive: true, force: true }));
  execFileSync('python3', [path.join(__dirname, 'support/make-epubs.py'), fixtureDir, '1', 'tts']);
  const server = await serveVarak(www);
  const browser = await chromium.launch();
  t.after(() => server.close());
  t.after(() => browser.close());

  for (const view of ['paged', 'scroll']) {
    await t.test(view === 'paged' ? 'sayfalı görünüm ve oynat/duraklat simgesi' : 'kaydırmalı görünümde otomatik takip', async () => {
      const context = await browser.newContext({ viewport: { width: 430, height: 470 }, reducedMotion: 'reduce' });
      try {
        await context.addInitScript(mode => {
          localStorage.setItem('varak.prefs', JSON.stringify({
            view: mode, ttsEnabled: true, ttsEngine: 'device', autoOpenImport: false, fx: 'none', size: 24,
          }));
          const spoken = window.ttsFixtureSpeech = [];
          Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class { constructor(text) { this.text = text; } } });
          Object.defineProperty(window, 'speechSynthesis', { value: {
            speak(utterance) { spoken.push(utterance); queueMicrotask(() => utterance.onstart?.()); },
            cancel() {}, pause() {}, resume() {}, getVoices() { return []; },
          } });
        }, view);
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        await page.goto(server.url);
        await page.locator('#file').setInputFiles(path.join(fixtureDir, 'varak-01.epub'));
        await page.locator('button[data-p="lib"]').click();
        await page.locator('#hShelf [data-fk]').first().click();
        await readerReady(page);
        await page.evaluate(() => fv.view.renderer.getContents()[0].doc.fonts.ready.then(() => true));

        await page.locator('#btnTts').dispatchEvent('click');
        await page.waitForFunction(() => VarakTts.getState().status === 'playing');
        const control = page.locator('#ttsPlay');
        const checkRenderedIcon = async () => {
          const svg = await control.locator('svg').evaluate(icon => {
            const { width, height } = icon.getBoundingClientRect();
            return { namespace: icon.namespaceURI, visible: width > 0 && height > 0, shapes: icon.childElementCount };
          });
          assert.equal(svg.namespace, 'http://www.w3.org/2000/svg');
          assert.ok(svg.visible && svg.shapes > 0);
        };
        assert.equal(await control.locator('svg rect').count(), 2);
        await checkRenderedIcon();
        assert.equal(await control.getAttribute('aria-label'), 'Duraklat');
        assert.equal(await control.getAttribute('title'), 'Duraklat');
        await page.evaluate(() => {
          const utterance = window.ttsFixtureSpeech[0];
          utterance.onboundary({ name: 'sentence', charIndex: utterance.text.indexOf('Deneme'), charLength: 6 });
        });
        const devicePill = () => page.evaluate(() => !!fv.view.renderer.getContents()[0].overlayer.element.querySelector('.ttsBoxWord'));
        assert.equal(await devicePill(), false);
        await page.evaluate(() => {
          const utterance = window.ttsFixtureSpeech[0];
          utterance.onboundary({ name: 'word', charIndex: utterance.text.indexOf('Deneme'), charLength: 0 });
        });
        await page.waitForFunction(() => !!fv.view.renderer.getContents()[0].overlayer.element.querySelector('.ttsBoxWord'));
        await control.click();
        await page.waitForFunction(() => VarakTts.getState().status === 'paused');
        assert.equal(await control.locator('svg path').count(), 1);
        await checkRenderedIcon();
        assert.equal(await control.getAttribute('aria-label'), 'Devam et');
        assert.equal(await control.getAttribute('title'), 'Devam et');
        assert.equal(await devicePill(), false);
        await control.click();
        await page.waitForFunction(() => VarakTts.getState().status === 'playing');
        assert.equal(await control.locator('svg rect').count(), 2);

        assert.match(await page.evaluate(() => window.ttsFixtureSpeech[0].text), /^86\n\nDeneme metninde/);
        const before = await page.evaluate(mode => {
          const renderer = fv.view.renderer;
          const loc = fv.currentLocation();
          const paragraph = renderer.getContents()[0].doc.querySelector('p');
          return {
            position: mode === 'paged' ? renderer.page : renderer.start, index: loc.start.index,
            inParagraph: loc.range.intersectsNode(paragraph),
          };
        }, view);
        assert.equal(before.inParagraph, true);
        await page.evaluate(() => window.ttsFixtureSpeech.at(-1).onend());
        await page.waitForFunction(({ position, mode }) => {
          const renderer = fv.view.renderer;
          return window.ttsFixtureSpeech.length >= 2 && VarakTts.getState().status === 'playing' &&
            (mode === 'paged' ? renderer.page : renderer.start) > position;
        }, { position: before.position, mode: view });
        assert.deepEqual(await page.evaluate(() => ({
          index: fv.currentLocation().start.index, scrubbing, jumpActive: !!jump,
        })), { index: before.index, scrubbing: false, jumpActive: false });
      } finally {
        await context.close();
      }
    });
  }
});


test('div paragraflı bölümde sesli okuma sayfalı ve kaydırmalı modda otomatik ilerler', { timeout: 60000 }, async t => {
  const fixtureDir = await fs.mkdtemp(path.join(os.tmpdir(), 'varak-tts-div-'));
  t.after(() => fs.rm(fixtureDir, { recursive: true, force: true }));
  execFileSync('python3', [path.join(__dirname, 'support/make-epubs.py'), fixtureDir, '1', 'tts-div']);
  const server = await serveVarak(www);
  const browser = await chromium.launch();
  t.after(() => server.close());
  t.after(() => browser.close());

  for (const view of ['paged', 'scroll']) {
    await t.test(view === 'paged' ? 'sayfalı görünüm' : 'kaydırmalı görünüm', async () => {
      const context = await browser.newContext({ viewport: { width: 430, height: 700 }, reducedMotion: 'reduce' });
      try {
        await context.addInitScript(mode => {
          localStorage.setItem('varak.prefs', JSON.stringify({
            view: mode, ttsEnabled: true, ttsEngine: 'device', autoOpenImport: false, fx: 'none', size: 24,
          }));
          const spoken = window.ttsFixtureSpeech = [];
          Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class { constructor(text) { this.text = text; } } });
          Object.defineProperty(window, 'speechSynthesis', { value: {
            speak(utterance) { spoken.push(utterance); queueMicrotask(() => utterance.onstart?.()); },
            cancel() {}, pause() {}, resume() {}, getVoices() { return []; },
          } });
        }, view);
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        await page.goto(server.url);
        await page.locator('#file').setInputFiles(path.join(fixtureDir, 'varak-01.epub'));
        await page.locator('button[data-p="lib"]').click();
        await page.locator('#hShelf [data-fk]').first().click();
        await readerReady(page);
        await page.evaluate(() => fv.view.renderer.getContents()[0].doc.fonts.ready.then(() => true));
        await page.locator('#btnTts').dispatchEvent('click');
        await page.waitForFunction(() => VarakTts.getState().status === 'playing');
        const position = () => page.evaluate(mode => ({
          value: mode === 'paged' ? fv.view.renderer.page : fv.view.renderer.start,
          section: fv.currentLocation().start.index,
          spoken: window.ttsFixtureSpeech.length,
        }), view);
        const start = await position();
        let moved = false;
        for (let i = 0; i < 25 && !moved; i++) {
          const spoken = (await position()).spoken;
          await page.evaluate(() => window.ttsFixtureSpeech.at(-1).onend());
          await page.waitForFunction(n => window.ttsFixtureSpeech.length > n, spoken);
          const next = await position();
          assert.equal(next.section, start.section);
          moved = next.value > start.value;
        }
        assert.equal(moved, true, view + ' modda otomatik sayfa/satır ilerlemedi');
        assert.match(await page.evaluate(() => window.ttsFixtureSpeech.at(-1).text), /^Paragraf \d+\./);
      } finally {
        await context.close();
      }
    });
  }
});

test('TTS, bölünen Türkçe cümleleri mini oynatıcı açıkken ilk üç ekranda takip eder', { timeout: 60000 }, async t => {
  const fixtureDir = await fs.mkdtemp(path.join(os.tmpdir(), 'varak-tts-boundary-'));
  t.after(() => fs.rm(fixtureDir, { recursive: true, force: true }));
  execFileSync('python3', [path.join(__dirname, 'support/make-epubs.py'), fixtureDir, '1', 'tts-boundary']);
  const server = await serveVarak(www);
  const browser = await chromium.launch();
  t.after(() => server.close());
  t.after(() => browser.close());

  for (const mode of ['paged', 'scroll']) {
    await t.test(mode, async () => {
      const context = await browser.newContext({ viewport: { width: 430, height: 650 }, reducedMotion: 'reduce' });
      try {
        await context.addInitScript(view => {
          localStorage.setItem('varak.prefs', JSON.stringify({
            view, ttsEnabled: true, ttsEngine: 'device', autoOpenImport: false,
            fx: view === 'paged' ? 'slide' : 'none', size: 24, theme: 'cream',
          }));
          const spoken = window.ttsFixtureSpeech = [];
          Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class { constructor(text) { this.text = text; } } });
          Object.defineProperty(window, 'speechSynthesis', { value: {
            speak(utterance) { spoken.push(utterance); queueMicrotask(() => utterance.onstart?.()); },
            cancel() {}, pause() {}, resume() {}, getVoices() { return []; },
          } });
        }, mode);
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        await page.goto(server.url);
        await page.locator('#file').setInputFiles(path.join(fixtureDir, 'varak-01.epub'));
        await page.locator('button[data-p="lib"]').click();
        await page.locator('#hShelf [data-fk]').first().click();
        await readerReady(page);
        const anchors = await page.evaluate(async () => {
          const { view } = fv;
          const { renderer } = view;
          const { doc } = renderer.getContents()[0];
          await doc.fonts.ready;
          const before = renderer.start;
          const passage = doc.querySelector('#passage');
          const range = doc.createRange();
          range.selectNodeContents(passage);
          await view.goTo(view.getCFI(0, range), true);
          const fromRange = renderer.start;
          range.setStart(passage.lastElementChild.firstChild, 0);
          range.collapse(true);
          await view.goTo(view.getCFI(0, range), true);
          const fromPoint = renderer.start;
          await view.goTo(0, true);
          return { before, fromRange, fromPoint };
        });
        if (mode === 'paged') assert.equal(anchors.fromRange, anchors.before);
        assert.ok(anchors.fromPoint > anchors.fromRange);
        await page.evaluate(async () => {
          await fv.view.renderer.getContents()[0].doc.fonts.ready;
          const addAnnotation = fv.addAnnotation;
          fv.addAnnotation = (cfi, color, item) => {
            if (item.type === 'tts-sent') window.ttsFixtureCfi = cfi;
            return addAnnotation(cfi, color, item);
          };
        });
        await page.locator('#btnTts').dispatchEvent('click');
        await page.waitForFunction(() => VarakTts.getState().status === 'playing');
        await page.evaluate(() => {
          document.body.classList.remove('chromeOff');
          syncReaderChrome();
        });

        const screens = [];
        let previousStart = -1;
        let nextButtonFrom;
        for (let i = 0; i < 14 && screens.length < 3; i++) {
          const frame = await page.evaluate(() => {
            const renderer = fv.view.renderer;
            const loc = fv.currentLocation();
            const doc = renderer.getContents()[0].doc;
            const iframe = doc.defaultView.frameElement.getBoundingClientRect();
            const viewer = document.querySelector('#viewer').getBoundingClientRect();
            const bar = document.querySelector('#ttsBar');
            const bottom = Math.min(viewer.bottom, bar.getBoundingClientRect().top);
            const range = fv.view.resolveCFI(window.ttsFixtureCfi).anchor(doc);
            const rects = [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0);
            const { overlayer } = renderer.getContents()[0];
            const boxes = [...overlayer.element.querySelectorAll('.ttsBoxSent rect')].map(rect => rect.getBBox());
            return {
              page: renderer.page, start: renderer.start, spoken: window.ttsFixtureSpeech.length,
              index: loc.start.index, visible: loc.range.toString().trim(),
              text: window.ttsFixtureSpeech.at(-1).text,
              highlighted: range.toString().replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim(),
              barVisible: getComputedStyle(bar).visibility === 'visible',
              boxed: rects.every(rect => boxes.some(box =>
                box.x <= rect.left + 1 && box.x + box.width >= rect.right - 1 &&
                box.y <= rect.top + 1 && box.y + box.height >= rect.bottom - 1)),
              outside: rects.filter(r => {
                const x = iframe.left + (r.left + r.right) / 2;
                const y = iframe.top + (r.top + r.bottom) / 2;
                return x < viewer.left - 1 || x > viewer.right + 1 || y < viewer.top - 1 || y > bottom + 1;
              }).length,
            };
          });
          assert.equal(frame.index, 0);
          assert.equal(frame.barVisible, true);
          assert.equal(frame.boxed, true, `Takip kutusu parçayı kapsamalı (${mode}, ${frame.page}, ${frame.start})`);
          assert.equal(frame.outside, 0, `Ekranın dışına taşan sesli parça (${mode}, ${frame.page}, ${frame.start}): ${frame.text.slice(0, 110)}`);
          assert.equal(frame.text.split('\n\n').at(-1).replace('İpek. Sıra', 'İpek.Sıra'), frame.highlighted);
          if (frame.start > previousStart) {
            screens.push(frame);
            previousStart = frame.start;
          }
          if (screens.length < 3) {
            if (!nextButtonFrom && screens.length === 1 && frame.text.startsWith('Sıra 1 —')) {
              nextButtonFrom = frame;
              await page.locator('#ttsPlay').click();
              await page.waitForFunction(() => VarakTts.getState().status === 'paused');
              await page.locator('#ttsNext').click();
            } else {
              await page.evaluate(() => window.ttsFixtureSpeech.at(-1).onend());
            }
            await page.waitForFunction(n => window.ttsFixtureSpeech.length > n, frame.spoken);
          }
        }
        assert.equal(screens.length, 3);
        assert.ok(nextButtonFrom, 'İlk ekranın son parçasında sonraki düğmesi kullanılmalı');
        assert.equal(screens[1].spoken, nextButtonFrom.spoken + 1);
        assert.equal(new Set(screens.map(frame => frame.visible)).size, 3);
        if (mode === 'paged') assert.deepEqual(screens.map(frame => frame.page), [1, 2, 3]);
        assert.match(screens[0].visible, /İlk işaret/);
        for (const screen of screens.slice(1)) assert.match(screen.visible, /Sıra \d+/);

        const continuous = await page.evaluate(() => {
          const doc = fv.view.renderer.getContents()[0].doc;
          const paragraph = doc.querySelector('#passage');
          const expected = paragraph.textContent.replace('İpek.Sıra', 'İpek. Sıra').replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();
          const spoken = window.ttsFixtureSpeech.map(utterance => utterance.text);
          return { expected, actual: spoken.slice(spoken.findIndex(text => text.startsWith('“Dönüş'))).join(' ') };
        });
        assert.equal(continuous.actual, continuous.expected.slice(0, continuous.actual.length));

        const last = screens.at(-1);
        await page.keyboard.press('ArrowRight');
        await page.waitForFunction(({ start, spoken }) => fv.view.renderer.start > start &&
          window.ttsFixtureSpeech.length > spoken && VarakTts.getState().status === 'playing', last);
        const manual = await page.evaluate(() => {
          const { view } = fv;
          const doc = view.renderer.getContents()[0].doc;
          const highlight = view.resolveCFI(window.ttsFixtureCfi).anchor(doc);
          return { page: view.renderer.page, spoken: highlight.toString().slice(0, 85),
            onScreen: [...highlight.getClientRects()].filter(r => r.width && r.height).every(fv.ttsViewport(doc).contains) };
        });
        assert.equal(manual.onScreen, true, JSON.stringify(manual));
        if (mode === 'paged') assert.equal(manual.page, 4);

        const lastLine = await page.evaluate(async () => {
          VarakTts.onBookClose();
          const doc = fv.view.renderer.getContents()[0].doc;
          const range = doc.createRange();
          range.selectNodeContents(doc.querySelector('#passage').lastChild);
          const cfi = fv.ttsCfiForRange(0, range);
          await fv.goTo(cfi, true);
          await VarakTts.startFromSelection({ cfi, range });
          return {
            spoken: window.ttsFixtureSpeech.length, text: window.ttsFixtureSpeech.at(-1).text,
            page: fv.view.renderer.page,
          };
        });
        assert.match(lastLine.text, /“Buradayım!”$/);
        await page.locator('#ttsNext').click();
        await page.waitForFunction(n => window.ttsFixtureSpeech.length > n, lastLine.spoken);
        assert.match(await page.evaluate(() => window.ttsFixtureSpeech.at(-1).text), /^Yeni sayfanın ilk paragrafı:/);
        if (mode === 'paged') assert.equal(await page.evaluate(() => fv.view.renderer.page), lastLine.page + 1);
        await page.locator('#ttsNext').click();
        await page.waitForFunction(n => window.ttsFixtureSpeech.length > n, lastLine.spoken + 1);
        assert.match(await page.evaluate(() => window.ttsFixtureSpeech.at(-1).text), /^Yeni sayfanın ikinci paragrafı:/);
      } finally {
        await context.close();
      }
    });
  }
});
