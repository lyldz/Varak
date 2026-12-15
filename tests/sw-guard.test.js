const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const G = require('../sw-guard-core.js');

const ROOT = path.join(__dirname, '..');
const VALID_MD5 = '0123456789abcdef0123456789abcdef';

test('foliate race guard matches the two exact paginator.js error messages', () => {
  assert.strictEqual(G.isHarmlessFoliateRace({
    message: "Uncaught TypeError: Cannot destructure property 'style' of 'el' as it is null.",
    filename: 'https://lyldz.github.io/Varak/lib/foliate/paginator.js',
  }), true);

  assert.strictEqual(G.isHarmlessFoliateRace({
    message: "TypeError: Cannot read properties of null (reading 'documentElement')",
    filename: 'https://localhost/lib/foliate/paginator.js?v=1',
  }), true);

  const err = new TypeError("Cannot read properties of null (reading 'documentElement')");
  err.stack = "TypeError: Cannot read properties of null (reading 'documentElement')\n    at View.expand (https://localhost/lib/foliate/paginator.js:363:29)\n    at ResizeObserver.<anonymous> (https://localhost/lib/foliate/paginator.js:211:44)";
  assert.strictEqual(G.isHarmlessFoliateRace({ reason: err }), true);

  const err2 = new TypeError("Cannot destructure property 'style' of 'el' as it is null");
  err2.stack = "setStylesImportant@https://example.org/foliate-js/paginator.js:206:11";
  assert.strictEqual(G.isHarmlessFoliateRace({ reason: err2 }), true);
});

test('foliate race guard does not swallow other messages or non-paginator sources', () => {
  // Different message from paginator.js
  assert.strictEqual(G.isHarmlessFoliateRace({
    message: "Cannot read properties of null (reading 'body')",
    filename: 'https://localhost/lib/foliate/paginator.js',
  }), false);

  // Extra wrapper text around known message
  assert.strictEqual(G.isHarmlessFoliateRace({
    message: "Unexpected failure: Cannot read properties of null (reading 'documentElement')",
    filename: 'https://localhost/lib/foliate/paginator.js',
  }), false);

  // Exact message from app.js or another foliate file
  assert.strictEqual(G.isHarmlessFoliateRace({
    message: "Cannot read properties of null (reading 'documentElement')",
    filename: 'https://localhost/app.js',
  }), false);

  assert.strictEqual(G.isHarmlessFoliateRace({
    message: "Cannot destructure property 'style' of 'el' as it is null",
    filename: 'https://localhost/lib/foliate/view.js',
  }), false);

  // Exact message from unrelated paginator.js outside foliate
  assert.strictEqual(G.isHarmlessFoliateRace({
    message: "Cannot read properties of null (reading 'documentElement')",
    filename: 'https://localhost/vendor/paginator.js',
  }), false);

  // Missing filename and stack
  assert.strictEqual(G.isHarmlessFoliateRace({
    message: "Cannot read properties of null (reading 'documentElement')",
  }), false);

  // Non-paginator filename must win even if stack mentions paginator.js
  assert.strictEqual(G.isHarmlessFoliateRace({
    message: "Cannot read properties of null (reading 'documentElement')",
    filename: 'https://localhost/app.js',
    error: {
      message: "Cannot read properties of null (reading 'documentElement')",
      stack: 'TypeError: ...\n    at View.expand (https://localhost/lib/foliate/paginator.js:363:29)',
    },
  }), false);

  // Top stack frame is app.js (paginator.js only deeper down)
  assert.strictEqual(G.isHarmlessFoliateRace({
    reason: {
      message: "Cannot read properties of null (reading 'documentElement')",
      stack: 'TypeError: ...\n    at hookFoliateDoc (https://localhost/app.js:900:10)\n    at View.expand (https://localhost/lib/foliate/paginator.js:363:29)',
    },
  }), false);
});

test('position handover payload validation enforces schema and bounds', () => {
  const valid = G.validatePositionMessage({
    type: G.MESSAGE_TYPE,
    position: { bookId: 'book-1', cfi: 'epubcfi(/6/14!/4/2/1:0)', pct: 1.4, last: 1700000000123.9, pages: 320.7 },
    kosync: {
      url: 'https://sync.example.com/syncs/progress',
      authUser: 'reader',
      authKey: VALID_MD5,
      body: JSON.stringify({ document: 'abc123', progress: 'epubcfi(/6/14!/4/2/1:0)', percentage: 0.42 }),
    },
  });
  assert.ok(valid);
  assert.strictEqual(valid.position.bookId, 'book-1');
  assert.strictEqual(valid.position.pct, 1);
  assert.strictEqual(valid.position.last, 1700000000123);
  assert.strictEqual(valid.position.pages, 320);
  assert.strictEqual(valid.kosync.url, 'https://sync.example.com/syncs/progress');

  // Wrong type or invalid position fields
  assert.strictEqual(G.validatePositionMessage({ type: 'OTHER', position: { bookId: 'b1', pct: 0.5 } }), null);
  assert.strictEqual(G.validatePositionMessage({ type: G.MESSAGE_TYPE, position: { bookId: '', pct: 0.5 } }), null);
  assert.strictEqual(G.validatePositionMessage({ type: G.MESSAGE_TYPE, position: { bookId: 'x'.repeat(G.MAX_BOOK_ID_LEN + 1), pct: 0.5 } }), null);
  assert.strictEqual(G.validatePositionMessage({ type: G.MESSAGE_TYPE, position: { bookId: 'b1', cfi: 'c'.repeat(G.MAX_CFI_LEN + 1), pct: 0.5 } }), null);
  assert.strictEqual(G.validatePositionMessage({ type: G.MESSAGE_TYPE, position: { bookId: 'b1', pct: Number.NaN } }), null);

  // Invalid kosync is dropped while preserving valid local position
  const badSyncCases = [
    { url: 'javascript:alert(1)', authUser: 'u', authKey: VALID_MD5, body: '{"document":"d","percentage":0.5}' },
    { url: 'https://user:pass@sync.example.com/syncs/progress', authUser: 'u', authKey: VALID_MD5, body: '{"document":"d","percentage":0.5}' },
    { url: 'https://sync.example.com/users/auth', authUser: 'u', authKey: VALID_MD5, body: '{"document":"d","percentage":0.5}' },
    { url: 'https://sync.example.com/syncs/progress', authUser: 'bad\r\nheader', authKey: VALID_MD5, body: '{"document":"d","percentage":0.5}' },
    { url: 'https://sync.example.com/syncs/progress', authUser: 'u', authKey: 'not-an-md5', body: '{"document":"d","percentage":0.5}' },
    { url: 'https://sync.example.com/syncs/progress', authUser: 'u', authKey: VALID_MD5, body: '{"document":"d","percentage":0.5}' + ' '.repeat(G.MAX_SYNC_BODY_LEN) },
    { url: 'https://sync.example.com/syncs/progress', authUser: 'u', authKey: VALID_MD5, body: 'not-json' },
  ];
  for (const kosync of badSyncCases) {
    const res = G.validatePositionMessage({
      type: G.MESSAGE_TYPE,
      position: { bookId: 'b1', cfi: 'epubcfi(/6/2!/4/2)', pct: 0.5, last: 1000 },
      kosync,
    });
    assert.ok(res);
    assert.strictEqual(res.kosync, null);
    assert.strictEqual(res.position.bookId, 'b1');
  }
});

test('handoverPosition posts to active SW controller and degrades safely without one', () => {
  const posted = [];
  const controller = { postMessage: m => posted.push(m) };
  const cur = { id: 'book-42', cfi: 'epubcfi(/6/10!/4/2/1:0)', pct: 0.65, last: 1700000001000, pages: 210 };
  const kosync = {
    url: 'https://sync.example.com/api/v1/progress',
    authUser: 'alice',
    authKey: VALID_MD5,
    body: JSON.stringify({ document: 'doc42', progress: cur.cfi, percentage: 0.65 }),
  };

  const res = G.handoverPosition(controller, cur, kosync);
  assert.deepStrictEqual(res, { posted: true, syncHandedOff: true });
  assert.strictEqual(posted.length, 1);
  assert.strictEqual(posted[0].type, G.MESSAGE_TYPE);
  assert.strictEqual(posted[0].position.bookId, 'book-42');
  assert.strictEqual(posted[0].kosync.url, 'https://sync.example.com/api/v1/progress');

  // Without controller (e.g. Capacitor / first load)
  assert.deepStrictEqual(G.handoverPosition(null, cur, kosync), { posted: false, syncHandedOff: false });

  // Throwing postMessage
  assert.deepStrictEqual(G.handoverPosition({ postMessage() { throw new Error('closed'); } }, cur, kosync), { posted: false, syncHandedOff: false });
});

test('shouldApplyPosition guards against stale or missing records', () => {
  const existing = { id: 'b1', title: 'Kitap', cfi: 'old', pct: 0.2, last: 2000 };
  assert.strictEqual(G.shouldApplyPosition(existing, { bookId: 'b1', cfi: 'new', pct: 0.3, last: 2000, pages: 0 }), true);
  assert.strictEqual(G.shouldApplyPosition(existing, { bookId: 'b1', cfi: 'stale', pct: 0.1, last: 1999, pages: 0 }), false);
  assert.strictEqual(G.shouldApplyPosition(existing, { bookId: 'b2', cfi: 'new', pct: 0.3, last: 3000, pages: 0 }), false);
  assert.strictEqual(G.shouldApplyPosition(null, { bookId: 'b1', cfi: 'new', pct: 0.3, last: 3000, pages: 0 }), false);

  const merged = G.mergePositionRecord(existing, { bookId: 'b1', cfi: 'new', pct: 0.35, last: 2500, pages: 180 });
  assert.deepStrictEqual(merged, { id: 'b1', title: 'Kitap', cfi: 'new', pct: 0.35, last: 2500, pages: 180 });
});

test('sw.js message handler persists position in IndexedDB and pushes KOSync inside waitUntil', async () => {
  const listeners = new Map();
  const books = new Map([
    ['b1', { id: 'b1', title: 'Deneme', cfi: 'epubcfi(/6/2!/4/2)', pct: 0.1, last: 1000 }],
  ]);
  let closedCount = 0;
  const fetchCalls = [];

  const mockIndexedDB = {
    open() {
      const req = {};
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => true },
          transaction() {
            const tx = {
              objectStore() {
                return {
                  get(id) {
                    const g = {};
                    queueMicrotask(() => {
                      g.result = books.has(id) ? { ...books.get(id) } : undefined;
                      if (g.onsuccess) g.onsuccess();
                      queueMicrotask(() => { if (tx.oncomplete) tx.oncomplete(); });
                    });
                    return g;
                  },
                  put(val) {
                    books.set(val.id, { ...val });
                  },
                };
              },
            };
            return tx;
          },
          close() { closedCount++; },
        };
        if (req.onsuccess) req.onsuccess();
      });
      return req;
    },
  };

  const sandbox = {
    URL,
    Promise,
    Date,
    Number,
    Math,
    Set,
    JSON,
    location: { origin: 'https://lyldz.github.io' },
    indexedDB: mockIndexedDB,
    caches: { open: async () => ({ addAll: async () => {}, match: async () => null, put: async () => {} }), keys: async () => [], delete: async () => true, match: async () => null },
    fetch: async (url, opts) => { fetchCalls.push({ url, opts }); return { ok: true }; },
    importScripts: file => {
      const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
      vm.runInContext(code, ctx);
    },
    addEventListener: (type, fn) => listeners.set(type, fn),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    registration: { scope: 'https://lyldz.github.io/Varak/' },
  };
  sandbox.self = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'), ctx);

  const onMessage = listeners.get('message');
  assert.strictEqual(typeof onMessage, 'function');

  // Invalid message is ignored without waitUntil
  let waitPromise = null;
  onMessage({ data: { type: 'NOPE' }, waitUntil: p => { waitPromise = p; } });
  assert.strictEqual(waitPromise, null);

  // Valid handover updates IDB and calls KOSync
  onMessage({
    data: {
      type: G.MESSAGE_TYPE,
      position: { bookId: 'b1', cfi: 'epubcfi(/6/8!/4/2)', pct: 0.48, last: 2000, pages: 120 },
      kosync: {
        url: 'https://sync.example.com/syncs/progress',
        authUser: 'okur',
        authKey: VALID_MD5,
        body: JSON.stringify({ document: 'hash1', progress: 'epubcfi(/6/8!/4/2)', percentage: 0.48 }),
      },
    },
    waitUntil: p => { waitPromise = p; },
  });
  assert.ok(waitPromise);
  await waitPromise;

  assert.deepStrictEqual(books.get('b1'), {
    id: 'b1',
    title: 'Deneme',
    cfi: 'epubcfi(/6/8!/4/2)',
    pct: 0.48,
    last: 2000,
    pages: 120,
  });
  assert.strictEqual(closedCount, 1);
  assert.strictEqual(fetchCalls.length, 1);
  assert.strictEqual(fetchCalls[0].url, 'https://sync.example.com/syncs/progress');
  assert.strictEqual(fetchCalls[0].opts.method, 'PUT');
  assert.strictEqual(fetchCalls[0].opts.headers['x-auth-user'], 'okur');
  assert.strictEqual(fetchCalls[0].opts.headers['x-auth-key'], VALID_MD5);

  // Stale handover does not overwrite newer record
  waitPromise = null;
  onMessage({
    data: {
      type: G.MESSAGE_TYPE,
      position: { bookId: 'b1', cfi: 'epubcfi(/6/2!/4/2)', pct: 0.1, last: 1500 },
    },
    waitUntil: p => { waitPromise = p; },
  });
  await waitPromise;
  assert.strictEqual(books.get('b1').pct, 0.48);
  assert.strictEqual(closedCount, 2);
});

test('sw-guard-core.js is registered in all build, SW, HTML, CI, and app wiring points', () => {
  for (const file of ['scripts/build-www.js', 'sw.js', 'index.html', '.github/workflows/android.yml']) {
    assert.match(fs.readFileSync(path.join(ROOT, file), 'utf8'), /sw-guard-core\.js/, file);
  }
  const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  assert.match(app, /VarakSwGuard\.isHarmlessFoliateRace\(e\)/);
  assert.match(app, /VarakSwGuard\.handoverPosition\(swCtrl, cur, kosync\)/);
  assert.match(app, /persistPositionOnHide\(!!P\(\)\.autoSync\)/);
  assert.match(app, /window\.addEventListener\('pagehide', \(\) => \{ autoPage\.stop\(\); persistPositionOnHide\(true\); \}\)/);
});
