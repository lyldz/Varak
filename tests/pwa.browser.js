const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { serveVarak } = require('./support/web-server');

const www = path.resolve(__dirname, '../www');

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
    document.querySelector('#readerLoad').hidden && fv?.view.renderer.getContents()[0]?.doc.querySelector('p')?.textContent);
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
