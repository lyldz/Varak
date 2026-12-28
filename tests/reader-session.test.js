const { test } = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../reader-session');

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function fixture(overrides = {}) {
  const events = [];
  const library = {
    getBook: async id => ({ id, title: id, cfi: 'epubcfi(/6/2)', pct: 0.2 }),
    getFile: async id => ({ id }),
    createReadingId: () => 'session-id',
    saveReading: reading => events.push(['reading', { ...reading }]),
    savePosition: book => events.push(['position', { ...book }]),
    saveStats: () => events.push(['stats']),
    ...overrides.library,
  };
  const reader = {
    create: async (_, session) => ({
      init: async cfi => events.push(['init', session.id, cfi]),
      goToFraction: async pct => events.push(['fraction', session.id, pct]),
      destroy: () => events.push(['destroy', session.id]),
    }),
    prepare: session => events.push(['prepare', session.id]),
    positionReady: restored => events.push(['restored', restored]),
    restoreHighlights: async session => events.push(['highlights', session.id]),
    position: () => 0.4,
    ...overrides.reader,
  };
  const device = {
    documentId: book => 'doc-' + book.id,
    connect: () => {},
    syncClosing: () => {},
    syncOpened: () => {},
    ...overrides.device,
  };
  const ui = {
    mount: session => events.push(['mount', session.id]),
    reset: () => events.push(['reset']),
    missing: book => events.push(['missing', book?.id]),
    ready: session => events.push(['ready', session.id]),
    failed: error => events.push(['failed', error.message]),
  };
  return { reader: create({ library, device, reader, ui }), events };
}

test('geciken kitaplık sorgusu yeni oturumun üstüne okuyucu bağlamaz', async () => {
  const files = deferred();
  const { reader, events } = fixture({
    library: { getFile: id => id === 'A' ? files.promise : { id } },
  });
  const a = reader.open('A');
  const b = await reader.open('B');
  files.resolve({ id: 'A' });
  assert.equal(await a, undefined);
  assert.equal(reader.current, b);
  assert.deepEqual(events.filter(([kind]) => kind === 'mount'), [['mount', 'B']]);
});

test('kapanan oturum kaynaklarını hemen bırakır, geciken EPUB görünümünü de imha eder', async () => {
  const creating = deferred(), lateView = deferred();
  const target = new EventTarget();
  const cleared = [];
  let scope, staleEvent;
  const { reader, events } = fixture({
    reader: {
      create: (_, session) => {
        if (session.id === 'B') return { init() {}, destroy() {} };
        scope = session;
        staleEvent = session.guard(() => events.push(['stale']));
        target.addEventListener('relocate', staleEvent, { signal: session.signal });
        session.own(() => { cleared.push('wake lock'); throw new Error('native failure'); });
        session.own(() => cleared.push('document'));
        creating.resolve();
        return lateView.promise;
      },
    },
  });
  const a = reader.open('A');
  await creating.promise;
  const frame = scope.wait(() => 42, id => cleared.push(id));
  const b = await reader.open('B');
  assert.equal(await frame, null);
  lateView.resolve({
    init: () => assert.fail('İptal edilen görünüm başlatıldı'),
    destroy: () => cleared.push('late view'),
  });
  await a;
  target.dispatchEvent(new Event('relocate'));
  staleEvent();
  assert.equal(reader.current, b);
  assert.equal(scope.signal.aborted, true);
  assert.deepEqual(cleared, ['wake lock', 'document', 42, 'late view']);
  assert.deepEqual(events.filter(([kind]) => kind === 'ready' || kind === 'stale'), [['ready', 'B']]);
});

test('bozuk EPUB kaynakları kapatılır, sonraki kitap CFI ve vurgularla açılır', async () => {
  const { reader, events } = fixture({
    reader: {
      create: (_, session) => ({
        init: cfi => {
          if (session.id === 'broken') throw new Error('Eksik EPUB bölümü');
          events.push(['init', session.id, cfi]);
        },
        destroy: () => events.push(['destroy', session.id]),
      }),
    },
  });
  assert.equal(await reader.open('broken'), undefined);
  assert.equal(reader.current, null);
  assert.equal((await reader.open('good')).id, 'good');
  assert.deepEqual(events.filter(([kind]) => ['destroy', 'failed', 'init', 'highlights', 'ready'].includes(kind)), [
    ['destroy', 'broken'], ['failed', 'Eksik EPUB bölümü'], ['init', 'good', 'epubcfi(/6/2)'],
    ['highlights', 'good'], ['ready', 'good'],
  ]);
});

test('bağlantı hatasında çevrimdışı konum ve oturum verileri kapanışta saklanır', async () => {
  const { reader, events } = fixture({
    library: { getBook: id => ({ id, pct: 0.2 }) },
    device: {
      connect() { throw new Error('Cihaz bağlantısı yok'); },
      async syncOpened() { throw new Error('Çevrimdışı'); },
      syncClosing() { throw new Error('Eşitleme başarısız'); },
    },
  });
  const session = await reader.open('A');
  assert.equal(await reader.open('A'), session);
  assert.ok(events.some(row => row[0] === 'fraction' && row[2] === 0.2));
  session.book.cfi = 'epubcfi(/6/4)';
  session.book.pct = 0.4;
  session.reading.sec = 15;
  reader.close();
  assert.equal(reader.current, null);
  const entries = Object.fromEntries(events);
  assert.equal(entries.position.cfi, 'epubcfi(/6/4)');
  assert.equal(entries.position.pct, 0.4);
  assert.equal(entries.reading.sec, 15);
  assert.equal(entries.reading.toPct, 0.4);
  assert.equal(entries.reading.bookId, 'A');
  assert.equal(entries.destroy, 'A');
});

test('wait: schedule senkron tetiklense de TDZ hatası vermez ve tamamlanan zamanlayıcı iptal edilmez', async () => {
  const { reader } = fixture();
  const session = await reader.open('A');
  const cancelled = [];
  const syncValue = await session.wait(done => { done('hemen'); return 7; }, id => cancelled.push(id));
  assert.equal(syncValue, 'hemen');
  let fire;
  const late = session.wait(done => { fire = done; return 11; }, id => cancelled.push(id));
  fire('sonra');
  assert.equal(await late, 'sonra');
  reader.close();
  assert.deepEqual(cancelled, []);
});

test('reader.create null döndürünce zombi oturum kapanır, kayıt yapılmaz ve kitap yeniden açılabilir', async () => {
  let first = true;
  const { reader, events } = fixture({
    reader: {
      create: async (_, session) => {
        if (first) { first = false; return null; }
        return { init: async () => {}, destroy: () => events.push(['destroy', session.id]) };
      },
    },
  });
  assert.equal(await reader.open('A'), undefined);
  assert.equal(reader.current, null);
  assert.equal(events.some(([kind]) => kind === 'reading' || kind === 'position'), false);
  assert.equal((await reader.open('A')).id, 'A');
});
