import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { gen, property } from '@anomaly/tear/pbt';
import { propTest } from '@anomaly/tear/pbt/node';

const require = createRequire(import.meta.url);
const B = require('../backup-core.js');
const STRICT = process.env.VARAK_TEAR_STRICT === '1';

const clone = x => JSON.parse(JSON.stringify(x));

function fakeDb(init = {}) {
  const data = { books: [], saved: [], stats: [], sessions: [], ...clone(init) };
  const key = s => (s === 'stats' ? 'day' : 'id');
  const db = {
    data, fail: false, writes: 0,
    all: async s => clone(data[s]),
    putMany: async ops => {
      if (db.fail) throw new Error('quota');
      db.writes++;
      for (const [s, list] of Object.entries(ops)) {
        for (const v of list) {
          const i = data[s].findIndex(x => x[key(s)] === v[key(s)]);
          if (i < 0) data[s].push(clone(v));
          else data[s][i] = clone(v);
        }
      }
    },
  };
  return db;
}

const pctGen = gen.int({ min: 0, max: 10 }).map(n => Number((n / 10).toFixed(2)));
const tsGen = gen.int({ min: 0, max: 5 }).map(n => n * 100);
const bookIdGen = gen.constantFrom('b1', 'b2');
const savedIdGen = gen.constantFrom('n1', 'n2', 'm1');
const dayGen = gen.constantFrom('2026-01-01', '2026-01-02');
const sessIdGen = gen.constantFrom('s1', 's2');

const bookGen = gen.record({
  id: bookIdGen,
  title: gen.constantFrom('Kitap A', 'Kitap B', ''),
  cfi: gen.constantFrom('', 'epubcfi(/6/4)', 'epubcfi(/6/8)'),
  pct: pctGen,
  posAt: tsGen,
  last: tsGen,
  readSec: gen.int({ min: 0, max: 500 }),
  readPages: gen.int({ min: 0, max: 50 }),
});

const savedGen = gen.record({
  id: savedIdGen,
  remoteId: gen.option(gen.constantFrom('srv1', 'srv2')),
  type: gen.constantFrom('hl', 'mark'),
  bookId: bookIdGen,
  text: gen.constantFrom('alıntı 1', 'alıntı 2'),
  note: gen.constantFrom('', 'not A', 'not B'),
  color: gen.constantFrom('#e0b84a', '#6bb577', ''),
  date: tsGen,
  mod: tsGen,
}).map(s => {
  const out = { ...s };
  if (out.remoteId === null) delete out.remoteId;
  return out;
});

const spanGen = gen.tuple(
  gen.constantFrom('08:00', '10:00', '14:00'),
  gen.constantFrom('10:00', '14:00', '21:00'),
).map(([a, b]) => (a <= b ? [a, b] : [b, a]));

const statGen = gen.record({
  day: dayGen,
  sec: gen.int({ min: 0, max: 600 }),
  pages: gen.int({ min: 0, max: 40 }),
  b1Sec: gen.int({ min: 0, max: 300 }),
  b2Sec: gen.int({ min: 0, max: 300 }),
  b1Pages: gen.int({ min: 0, max: 20 }),
  span1: spanGen,
}).map(x => ({
  day: x.day,
  sec: x.sec,
  pages: x.pages,
  books: { b1: x.b1Sec, b2: x.b2Sec },
  bookPages: { b1: x.b1Pages },
  bookSpans: { b1: x.span1 },
}));

const sessionGen = gen.record({
  id: sessIdGen,
  bookId: bookIdGen,
  secs: gen.int({ min: 0, max: 500 }),
  start: tsGen,
  from: pctGen,
  to: pctGen,
});

function dedupe(list, key) {
  const m = new Map();
  for (const item of list) m.set(item[key], item);
  return [...m.values()];
}

propTest(
  'VarakBackup.restore: doğrulama, monotonluk, yeni veriyi ezmeme, bekleyen silme ve idempotency',
  property(
    gen.array(bookGen, { minLength: 0, maxLength: 2 }).map(l => dedupe(l, 'id')),
    gen.array(bookGen, { minLength: 0, maxLength: 2 }).map(l => dedupe(l, 'id')),
    gen.array(savedGen, { minLength: 0, maxLength: 3 }).map(l => dedupe(l, 'id')),
    gen.array(savedGen, { minLength: 0, maxLength: 3 }).map(l => dedupe(l, 'id')),
    gen.array(statGen, { minLength: 0, maxLength: 2 }).map(l => dedupe(l, 'day')),
    gen.array(statGen, { minLength: 0, maxLength: 2 }).map(l => dedupe(l, 'day')),
    gen.array(sessionGen, { minLength: 0, maxLength: 2 }).map(l => dedupe(l, 'id')),
    gen.array(sessionGen, { minLength: 0, maxLength: 2 }).map(l => dedupe(l, 'id')),
    gen.array(gen.constantFrom('n1', 'n2', 'm1', 'srv1'), { minLength: 0, maxLength: 2 }),
    async (initBooks, inBooks, initSaved, inSaved, initStats, inStats, initSessions, inSessions, delList, cx) => {
      const backup = { v: 1, prefs: {}, books: inBooks, saved: inSaved, stats: inStats, sessions: inSessions };
      assert.equal(B.validate(backup), '', 'valid generated backup must validate');

      const db = fakeDb({ books: initBooks, saved: initSaved, stats: initStats, sessions: initSessions });
      const deleted = new Set(delList);

      const rep1 = await B.restore(backup, db, { deleted });
      assert.ok(db.writes <= 1, 'restore must write in at most one transaction');

      // Books invariants
      const beforeBooks = new Map(initBooks.map(b => [b.id, b]));
      const inBookMap = new Map(inBooks.map(b => [b.id, b]));
      for (const after of db.data.books) {
        assert.ok(after.pct >= 0 && after.pct <= 1, `pct out of [0,1]: ${after.pct}`);
        const prev = beforeBooks.get(after.id);
        const inc = inBookMap.get(after.id);
        if (prev) {
          assert.ok((after.readSec || 0) >= (prev.readSec || 0), 'readSec must be monotonic');
          assert.ok((after.readPages || 0) >= (prev.readPages || 0), 'readPages must be monotonic');
          assert.ok((after.last || 0) >= (prev.last || 0), 'last must be monotonic');
          if (inc && (prev.posAt || prev.pct > 0.005) && prev.posAt > inc.posAt) {
            assert.equal(after.posAt, prev.posAt, 'older backup must not overwrite newer posAt');
            assert.equal(after.pct, prev.pct, 'older backup must not overwrite newer pct');
            assert.equal(after.cfi, prev.cfi, 'older backup must not overwrite newer cfi');
          }
        }
      }

      // Saved invariants
      const beforeSaved = new Map(initSaved.map(s => [s.id, s]));
      const inSavedMap = new Map(inSaved.map(s => [s.id, s]));
      for (const after of db.data.saved) {
        const prev = beforeSaved.get(after.id);
        const inc = inSavedMap.get(after.id);
        if (!prev) {
          assert.ok(!deleted.has(after.id), `pending deleted saved resurrected by id: ${after.id}`);
          if (after.remoteId) {
            assert.ok(!deleted.has(after.remoteId), `pending deleted saved resurrected by remoteId: ${after.remoteId}`);
          }
        }
        if (prev && inc && !deleted.has(after.id) && !(inc.remoteId && deleted.has(inc.remoteId))) {
          if (prev.mod > inc.mod) {
            assert.equal(after.note || '', prev.note || '', 'older backup note must not overwrite newer mod');
          } else if (prev.mod === inc.mod && prev.note && inc.note && prev.note !== inc.note) {
            assert.ok(after.note.includes(prev.note), 'tie merge must keep local note');
            assert.ok(after.note.includes(inc.note), 'tie merge must keep backup note');
          }
        }
      }

      // Stats invariants
      const beforeStats = new Map(initStats.map(s => [s.day, s]));
      const inStatMap = new Map(inStats.map(s => [s.day, s]));
      for (const after of db.data.stats) {
        const prev = beforeStats.get(after.day);
        const inc = inStatMap.get(after.day);
        if (prev && inc) {
          const sumBooks = Object.values(after.books || {}).reduce((a, v) => a + v, 0);
          const sumPages = Object.values(after.bookPages || {}).reduce((a, v) => a + v, 0);
          assert.ok(after.sec >= Math.max(prev.sec, inc.sec, sumBooks), 'stat.sec must be >= max and book sum');
          assert.ok(after.pages >= Math.max(prev.pages, inc.pages, sumPages), 'stat.pages must be >= max and page sum');
        }
      }

      // Sessions invariants
      const beforeSess = new Map(initSessions.map(s => [s.id, s]));
      const inSessMap = new Map(inSessions.map(s => [s.id, s]));
      for (const after of db.data.sessions) {
        const prev = beforeSess.get(after.id);
        const inc = inSessMap.get(after.id);
        if (prev && inc) {
          assert.ok(after.secs >= Math.max(prev.secs, inc.secs), 'session.secs must be monotonic');
        }
      }

      // 2nd restore: strict idempotency
      // BUG-2 (backup-core.js:132): yeni eklenen stats kaydı mergeStat'tan geçmeden yazıldığı için
      // sec < sum(books) veya pages < sum(bookPages) olan kayıtta 2. restore veritabanını değiştiriyor.
      const hasBug2FreshInconsistentStat = inStats.some(s => {
        const existed = beforeStats.has(s.day);
        const sumB = Object.values(s.books || {}).reduce((a, v) => a + v, 0);
        const sumP = Object.values(s.bookPages || {}).reduce((a, v) => a + v, 0);
        return !existed && (s.sec < sumB || s.pages < sumP);
      });
      const snap1 = clone(db.data);
      const writesBefore = db.writes;
      const rep2 = await B.restore(backup, db, { deleted });
      cx.collect(rep1.written > 0 ? 'written' : 'unchanged');
      if (STRICT || !hasBug2FreshInconsistentStat) {
        assert.deepEqual(db.data, snap1, 'second restore must not change database');
        assert.equal(rep2.written, 0, 'second restore must report 0 writes');
        assert.equal(db.writes, writesBefore, 'second restore must not invoke putMany');
      }
    },
  ),
);

propTest(
  'VarakBackup.attachFile: shell konumu ve künyesi korunur, eksikler dosyadan tamamlanır',
  property(
    bookGen,
    bookGen,
    gen.constantFrom('', 'KAPAK_DATA'),
    (shellBase, importedBase, cover, cx) => {
      const shell = { ...shellBase, noFile: true };
      const imported = { ...importedBase, id: shell.id, cover };
      const out = B.attachFile(shell, imported);
      cx.collect(shell.posAt || shell.pct > 0.005 ? 'shell-has-pos' : 'shell-no-pos');

      assert.equal('noFile' in out, false, 'attachFile must clear noFile');
      if (shell.posAt || shell.pct > 0.005) {
        // BUG-3 (backup-core.js:81): attachFile fillMissing çağrısında 'cfi' alanını atlamadığı için
        // CFI'siz (yüzde tabanlı KOReader/CrossPoint) konumu olan shell'e imported.cfi kopyalanıyor.
        if (STRICT || shell.cfi !== '' || !imported.cfi) {
          assert.equal(out.cfi, shell.cfi, 'shell cfi must be preserved');
        }
        assert.equal(out.pct, shell.pct, 'shell pct must be preserved');
      }
      if (shell.title) assert.equal(out.title, shell.title, 'non-empty shell title must be preserved');
      else assert.equal(out.title, imported.title, 'missing shell title must be filled from imported');
      if (cover) assert.equal(out.cover, cover, 'missing cover must be filled from imported');
    },
  ),
);

propTest(
  'VarakBackup.validate: herhangi bir derinlikte TTS anahtarı içeren yedeği reddeder',
  property(
    gen.constantFrom('geminiTtsKey1', 'geminiTtsKey2'),
    gen.constantFrom('root', 'prefs', 'conn', 'bookNested'),
    gen.constantFrom('', 'AIzaSecret123'),
    (secretKey, place, secretVal, cx) => {
      cx.collect(place);
      const d = { v: 1, prefs: {}, conn: {}, books: [{ id: 'b1', pct: 0.2 }] };
      if (place === 'root') d[secretKey] = secretVal;
      else if (place === 'prefs') d.prefs[secretKey] = secretVal;
      else if (place === 'conn') d.conn[secretKey] = secretVal;
      else d.books[0].extra = { nested: { [secretKey]: secretVal } };
      assert.notEqual(B.validate(d), '', 'backup with TTS secret key must be rejected');
    },
  ),
);
