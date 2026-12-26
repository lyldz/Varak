const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright');
const { serveVarak } = require('../tests/support/web-server');

const BOOKS = 36;
const SAMPLES = 6;
const CYCLES = 20;
const VIEWPORT = { width: 430, height: 850 };
const EXTERNAL = 'https://raw.githubusercontent.com/**';
const headed = process.env.VARAK_HEADED === '1';

async function run(root, scratch) {
  const server = await serveVarak(root);
  const booksDir = path.join(scratch, 'books');
  execFileSync('python3', [path.join(__dirname, '../tests/support/make-epubs.py'), booksDir, String(BOOKS)]);
  const books = (await fs.readdir(booksDir)).sort().map(name => path.join(booksDir, name));
  const digest = createHash('sha256');
  for (const file of books) digest.update(await fs.readFile(file));
  const profile = path.join(scratch, 'profile');
  const launch = async () => {
    const context = await chromium.launchPersistentContext(profile, {
      viewport: VIEWPORT,
      headless: !headed,
      ignoreDefaultArgs: [
        '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
      ],
    });
    await context.route(EXTERNAL, route => route.abort());
    await context.addInitScript(() => {
      const waits = [];
      new PerformanceObserver(list => waits.push(...list.getEntries().map(entry => entry.duration)))
        .observe({ type: 'longtask', buffered: true });
      window.benchLongTasks = waits;
      const observer = new MutationObserver(() => {
        if (document.querySelector('#hCont .homeEmpty, #hCont .hCase, #hShelf [data-fk]')) {
          observer.disconnect();
          requestAnimationFrame(() => requestAnimationFrame(() => performance.mark('varak-home-painted')));
        }
      });
      observer.observe(document, { subtree: true, childList: true });
    });
    const page = context.pages()[0];
    page.setDefaultTimeout(20000);
    return { context, page };
  };
  try {
    let seed = await launch();
    try {
      await seed.page.goto(server.url);
      await seed.page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
      await seed.page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await seed.page.waitForLoadState();
      await seed.page.locator('#emptyAddBtn').waitFor();
      await seed.page.locator('#file').setInputFiles(books);
      await seed.page.waitForFunction(count => document.querySelectorAll('#hShelf [data-fk]').length === count, BOOKS);
    } finally {
      await seed.context.close();
    }

    const launchMs = [];
    const shelfToReadableMs = [];
    let memory;
    let bookmarkFrames;
    let scrollFrames;
    let background;
    let browserVersion;
    for (let trial = 0; trial < SAMPLES; trial++) {
      const { context, page } = await launch();
      try {
        const cdp = await context.newCDPSession(page);
        browserVersion = (await cdp.send('Browser.getVersion')).product;
        await page.goto(server.url);
        const start = await page.waitForFunction(() => performance.getEntriesByName('varak-home-painted')[0]?.startTime);
        launchMs.push(Math.round(await start.jsonValue()));
        await page.locator('button[data-p="lib"]').click();
        shelfToReadableMs.push({
          book: trial % 3 + 1,
          ms: Math.round(await openFromShelf(page, trial % 3 + 1)),
        });
        if (trial !== SAMPLES - 1) continue;

        const snap = async () => {
          await cdp.send('HeapProfiler.collectGarbage');
          const [heap, dom] = await Promise.all([
            cdp.send('Runtime.getHeapUsage'), cdp.send('Memory.getDOMCounters'),
          ]);
          return { heapBytes: heap.usedSize, backingBytes: heap.backingStorageSize, ...dom };
        };
        const ready = () => page.evaluate(() => document.querySelector('#btnBackHome').click());
        // Ölçümlerden önce aynı kitapla bir aç/kapat döngüsü yap.
        await ready();
        await openFromShelf(page, 1);
        await ready();
        const before = await snap();
        const heapDuring = [];
        for (let i = 0; i < CYCLES; i++) {
          await openFromShelf(page, 1);
          await ready();
          if ((i + 1) % 5 === 0) heapDuring.push(await snap());
        }
        memory = { before, afterEveryFiveCycles: heapDuring };
        scrollFrames = await frames(page, 'scroll');
        await openFromShelf(page, 1);
        bookmarkFrames = await frames(page, 'bookmark');

        const requests = [];
        const record = req => requests.push({ method: req.method(), url: req.url() });
        context.on('request', record);
        await cdp.send('Performance.enable');
        const taskDuration = async () =>
          (await cdp.send('Performance.getMetrics')).metrics.find(metric => metric.name === 'TaskDuration').value;
        const initialLongTasks = await page.evaluate(() => benchLongTasks.length);
        const cover = await context.newPage();
        await cover.bringToFront();
        const visibility = await page.evaluate(() => document.visibilityState);
        const taskStart = await taskDuration();
        await new Promise(resolve => setTimeout(resolve, 65000));
        background = {
          visibility,
          finalVisibility: await page.evaluate(() => document.visibilityState),
          rendererTaskMs: Math.round((await taskDuration() - taskStart) * 1000),
          observationSeconds: 65,
          requests,
          longTasksMs: await page.evaluate(n => benchLongTasks.slice(n), initialLongTasks),
        };
      } finally {
        await context.close();
      }
    }

    console.log(JSON.stringify({
      browserVersion, headed, node: process.version, os: os.release(), cpu: os.cpus()[0].model,
      cpuCount: os.availableParallelism(), viewport: VIEWPORT, books: BOOKS, epubSetSha256: digest.digest('hex'),
      epubBytes: (await Promise.all(books.slice(0, 3).map(file => fs.stat(file)))).map(stat => stat.size),
      launchMs, shelfToReadableMs, scrollFrames, bookmarkFrames, memory, background,
    }, null, 2));
  } finally {
    await server.close();
  }
}

async function openFromShelf(page, number) {
  return page.evaluate(async num => {
    const title = `Varak Test ${String(num).padStart(2, '0')}`;
    const button = [...document.querySelectorAll('#hShelf [data-fk]')].find(el => el._book.title === title);
    if (!button) throw new Error(title);
    const start = performance.now();
    button.click();
    return new Promise((resolve, reject) => {
      const next = () => {
        const doc = fv?.view.renderer.getContents()[0]?.doc;
        if (cur?.title === title && locReady && document.querySelector('#readerLoad').hidden &&
            doc?.querySelector('p')?.getBoundingClientRect().height > 0) {
          requestAnimationFrame(() => resolve(performance.now() - start));
        } else if (performance.now() - start > 15000) {
          reject(new Error('Readable page timeout for ' + title));
        } else {
          requestAnimationFrame(next);
        }
      };
      requestAnimationFrame(next);
    });
  }, number);
}

async function frames(page, interaction) {
  return page.evaluate(async mode => {
    const samples = [];
    const home = document.querySelector('#home');
    let marked = false;
    const watch = new MutationObserver(() => { marked = true; });
    const button = document.querySelector('#btnMark');
    watch.observe(button, { attributeFilter: ['aria-pressed'] });
    const scrollable = home.scrollHeight - home.clientHeight;
    await new Promise(resolve => {
      requestAnimationFrame(start => {
        let prev = start;
        if (mode === 'bookmark') button.click();
        const tick = now => {
          samples.push(now - prev);
          prev = now;
          if (mode === 'scroll') home.scrollTop = scrollable * Math.min(1, (now - start) / 900);
          if (now - start < 1000) requestAnimationFrame(tick);
          else resolve();
        };
        requestAnimationFrame(tick);
      });
    });
    watch.disconnect();
    if (mode === 'bookmark' && !marked) throw new Error('Yer işareti işlenmedi');
    if (mode === 'scroll' && (scrollable < 1 || home.scrollTop < 1)) throw new Error('Raf kaymadı');
    return {
      samples: samples.length,
      over25Ms: samples.filter(ms => ms > 25).length,
      over50Ms: samples.filter(ms => ms > 50).length,
      maxMs: Math.round(Math.max(...samples) * 10) / 10,
      ...(mode === 'scroll' ? { scrollPx: home.scrollTop } : {}),
    };
  }, interaction);
}

(async () => {
  assert.ok(process.argv[2], 'Usage: node tools/measure-pwa.cjs /path/to/baseline');
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'varak-measure-'));
  try {
    await run(path.resolve(process.argv[2]), scratch);
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
