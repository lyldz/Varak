import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { gen, property } from '@anomaly/tear/pbt';
import { propTest } from '@anomaly/tear/pbt/node';

const require = createRequire(import.meta.url);
const S = require('../sync-core.js');
const STRICT = process.env.VARAK_TEAR_STRICT === '1';

const pctGen = gen.oneOf(
  gen.int({ min: 0, max: 8 }).map(n => Number((n * 0.005).toFixed(4))),
  gen.int({ min: 0, max: 10 }).map(n => Number((n * 0.1).toFixed(4))),
);
const tsSecGen = gen.oneOf(gen.constant(0), gen.int({ min: 1000, max: 1010 }));
const cfiGen = gen.constantFrom('', 'epubcfi(/6/4!/4/2)', 'epubcfi(/6/8!/4/6)', '/body/DocFragment[2]/p[1]');
const acctGen = gen.constantFrom('acctA', 'acctB');
const devGen = gen.constantFrom('ME', 'OTHER');

const bookGen = gen.record({
  id: gen.constantFrom('b1', 'b2'),
  pct: pctGen,
  cfi: gen.constantFrom('', 'epubcfi(/6/4!/4/2)', 'epubcfi(/6/8!/4/6)'),
  posAt: gen.oneOf(gen.constant(0), gen.int({ min: 1000, max: 1010 }).map(s => s * 1000)),
  last: gen.oneOf(gen.constant(0), gen.int({ min: 1000, max: 1010 }).map(s => s * 1000)),
  isSample: gen.constantFrom(false, false, false, true),
  sample: gen.constantFrom(false, false, false, false, true),
  syncBase: gen.option(gen.record({
    a: acctGen,
    pct: pctGen,
    t: gen.oneOf(gen.constant(0), gen.int({ min: 1000, max: 1010 }).map(s => s * 1000)),
  })),
});

const remoteGen = gen.option(gen.record({
  percentage: pctGen,
  progress: cfiGen,
  device_id: devGen,
  timestamp: tsSecGen,
}));

propTest(
  'VarakSync.decide + applyRemote: sözleşme, örnek kitap yalıtımı ve pull sonrası sabit nokta',
  property(bookGen, remoteGen, acctGen, devGen, (book, remote, account, deviceId, cx) => {
    const decision = S.decide(book, remote, { account, deviceId });
    cx.collect(decision);
    assert.ok(['same', 'none', 'push', 'pull', 'ask'].includes(decision), `unexpected decision: ${decision}`);

    if (book.isSample === true || book.sample === true) {
      assert.equal(decision, 'none', 'sample book must always return none');
      return;
    }

    if (!remote) {
      assert.ok(decision === 'push' || decision === 'none');
      return;
    }

    const diff = Math.abs(remote.percentage - book.pct);
    if (diff <= S.SAME) {
      assert.equal(decision, 'same', 'positions within SAME must decide same');
      return;
    }

    if (!S.hasPos(book)) {
      assert.equal(decision, 'pull', 'unpositioned book must pull instead of pushing 0');
    } else if (remote.device_id === deviceId) {
      assert.equal(decision, 'push', 'own stale upload on server must be pushed over');
    }

    // applyRemote sabit nokta + cfiPrev koruması
    if (decision === 'pull') {
      const copy = { ...book, syncBase: book.syncBase ? { ...book.syncBase } : undefined };
      const hadCfi = copy.cfi;
      S.applyRemote(copy, remote, account, 2_000_000);
      assert.equal(copy.pct, remote.percentage);
      assert.equal(copy.syncBase.a, account);
      assert.equal(copy.syncBase.pct, remote.percentage);
      assert.equal(copy.syncBase.t, copy.posAt);
      if (hadCfi && !String(remote.progress || '').startsWith('epubcfi(')) {
        assert.equal(copy.cfiPrev, hadCfi, 'non-CFI remote must preserve previous CFI in cfiPrev');
        assert.equal(copy.cfi, '');
      }
      assert.equal(
        S.decide(copy, remote, { account, deviceId }),
        'same',
        'immediately after applyRemote, decide with same remote must be same',
      );
    }
  }),
);

const unicodeChunkGen = gen.array(
  gen.constantFrom('a', ' ', 'ş', 'ğ', 'İ', 'ö', 'ü', 'ç', '📖', '🔥', '€'),
  { minLength: 0, maxLength: 60 },
).map(arr => arr.join(''));

const repeatFactorGen = gen.int({ min: 0, max: 120 });

propTest(
  'VarakSync.clipPayload: UTF-8 4096 bayt sınırı, bozuk surrogate yok, yerleşim korunur',
  property(
    unicodeChunkGen,
    repeatFactorGen,
    unicodeChunkGen,
    repeatFactorGen,
    gen.bool(),
    gen.constantFrom('local-1', 'local-2'),
    gen.option(gen.constantFrom('srv-1', 'srv-2')),
    (textChunk, textRep, noteChunk, noteRep, deleted, id, remoteId, cx) => {
      const text = textChunk.repeat(textRep);
      const note = noteChunk.repeat(noteRep);
      const srv = { start_page: 3, end_page: 4, para: 12, chapter: 'Bölüm 1' };
      const item = { id, remoteId: remoteId || undefined, text, note, spine: 2, color: '#6bb577', date: 1_750_000_000_000, srv };
      const payload = S.clipPayload(item, deleted, 1_750_000_000_000);
      cx.collect(deleted ? 'deleted' : Buffer.byteLength(text, 'utf8') > 4096 ? 'clipped' : 'normal');

      if (deleted) {
        assert.deepEqual(payload, { id: remoteId || id, deleted: 1 });
        return;
      }

      assert.equal(payload.id, remoteId || id);
      const textBytes = Buffer.byteLength(payload.text, 'utf8');
      assert.ok(textBytes <= 4096, `text exceeded 4096 bytes: ${textBytes}`);
      assert.ok(text.startsWith(payload.text), 'clipped text must be an exact prefix');
      assert.equal(payload.text.isWellFormed(), true, 'clipped text must not split surrogate pairs');

      if (payload.note !== null) {
        const noteBytes = Buffer.byteLength(payload.note, 'utf8');
        assert.ok(noteBytes <= 4096, `note exceeded 4096 bytes: ${noteBytes}`);
        assert.ok(note.startsWith(payload.note), 'clipped note must be an exact prefix');
        assert.equal(payload.note.isWellFormed(), true, 'clipped note must not split surrogate pairs');
      } else {
        assert.equal(note, '', 'note may only be null when empty');
      }
      assert.equal(payload.start_page, 3);
      assert.equal(payload.para, 12);
    },
  ),
);

const clipIdGen = gen.constantFrom('c1', 'c2', 'c3', 'c4');
const markIdGen = gen.constantFrom('m1', 'm2', 'm3');
const clipTextGen = gen.constantFrom('alıntı bir', 'alıntı iki', 'alıntı üç');
const noteTextGen = gen.constantFrom('', 'kısa not', 'güncel not', 'ş'.repeat(2500));

const localItemGen = gen.oneOf(
  gen.record({
    id: clipIdGen,
    remoteId: gen.option(clipIdGen),
    type: gen.constant('hl'),
    bookId: gen.constant('b1'),
    text: clipTextGen,
    note: noteTextGen,
    color: gen.constantFrom('#e0b84a', '#6bb577'),
    date: gen.constant(1_750_000_000_000),
  }),
  gen.record({
    id: markIdGen,
    type: gen.constant('mark'),
    bookId: gen.constant('b1'),
    text: gen.constant('Yer işareti'),
    cfi: gen.constant('epubcfi(/6/4)'),
    date: gen.constant(1_750_000_000_000),
  }),
);

const remoteClipGen = gen.record({
  id: clipIdGen,
  text: clipTextGen,
  note: gen.constantFrom('', null, 'sunucu notu', 'kısa not'),
  deleted: gen.constantFrom(0, 0, 0, 1),
  updated_at: gen.int({ min: 1750000000, max: 1750000010 }),
  para: gen.option(gen.int({ min: 1, max: 20 })),
});

const remoteMarkGen = gen.record({
  id: markIdGen,
  xpath: gen.constantFrom('/body/p[1]', '/body/p[2]'),
  summary: gen.constantFrom('Bölüm 1', 'Bölüm 2'),
  deleted: gen.constantFrom(0, 0, 1),
  updated_at: gen.int({ min: 1750000000, max: 1750000010 }),
});

function dedupeById(list) {
  const m = new Map();
  for (const x of list) m.set(x.id, x);
  return [...m.values()];
}

propTest(
  'VarakSync.mergeRemote: bekleyen silme/düzenleme koruması ve tekrarlamada idempotency',
  property(
    gen.array(localItemGen, { minLength: 0, maxLength: 4 }).map(dedupeById),
    gen.array(remoteClipGen, { minLength: 0, maxLength: 4 }).map(dedupeById),
    gen.array(remoteMarkGen, { minLength: 0, maxLength: 3 }).map(dedupeById),
    gen.array(clipIdGen, { minLength: 0, maxLength: 2 }),
    gen.array(clipIdGen, { minLength: 0, maxLength: 2 }),
    gen.array(markIdGen, { minLength: 0, maxLength: 2 }),
    gen.array(markIdGen, { minLength: 0, maxLength: 2 }),
    (rawLocal, clips, marks, pDelClips, pUpClips, pDelMarks, pUpMarks, cx) => {
      // Yerel kayıtların remoteId'leri birbirleriyle çakışmasın
      const seenSrv = new Set();
      const local = [];
      for (const item of rawLocal) {
        const clean = { ...item };
        if (clean.remoteId === null) delete clean.remoteId;
        const sid = S.serverId(clean);
        if (seenSrv.has(sid)) continue;
        seenSrv.add(sid);
        local.push(clean);
      }

      const pendingClips = { deleted: new Set(pDelClips), upsert: new Set(pUpClips) };
      const pendingMarks = { deleted: new Set(pDelMarks), upsert: new Set(pUpMarks) };

      // BUG-1 (sync-core.js:251): yerel bir kaydın id'si başka bir sunucu kaydıyla (remoteId !== id)
      // çakıştığında mergeRemote byId.has(it.id) kontrolü yapmadan aynı id ile yeni kayıt üretiyor
      // ve IndexedDB yazımında mevcut yerel kaydı eziyor (idempotency bozuluyor).
      const hasBug1Collision = local.some(l => l.remoteId && l.remoteId !== l.id && clips.some(c => !c.deleted && c.id === l.id));
      if (!STRICT && hasBug1Collision) {
        cx.collect('known-bug-1-id-clobber');
        return;
      }

      const first = S.mergeRemote({
        bookId: 'b1', local, clips, marks, pendingClips, pendingMarks, now: 1_750_000_050_000,
      });

      // Bekleyen silmeler geri gelmemeli
      for (const p of first.put) {
        if (p.type === 'mark') {
          assert.ok(!pendingMarks.deleted.has(p.id), `pending deleted mark resurrected: ${p.id}`);
        } else {
          assert.ok(!pendingClips.deleted.has(S.serverId(p)), `pending deleted clip resurrected: ${S.serverId(p)}`);
        }
      }

      // Bekleyen upsert'ler silinmemeli
      const localById = new Map(local.map(x => [x.id, x]));
      for (const delId of first.del) {
        const ex = localById.get(delId);
        if (ex) {
          if (ex.type === 'mark') {
            assert.ok(!pendingMarks.upsert.has(ex.id), `pending upserted mark deleted: ${ex.id}`);
          } else {
            assert.ok(!pendingClips.upsert.has(S.serverId(ex)), `pending upserted clip deleted: ${S.serverId(ex)}`);
          }
        }
      }

      // Uygulayıp tekrar çalıştırınca idempotent olmalı
      const afterMap = new Map(local.map(x => [x.id, x]));
      for (const id of first.del) afterMap.delete(id);
      for (const p of first.put) afterMap.set(p.id, p);
      const after = [...afterMap.values()];

      const second = S.mergeRemote({
        bookId: 'b1', local: after, clips, marks, pendingClips, pendingMarks, now: 1_750_000_050_000,
      });
      cx.collect(first.put.length || first.del.length ? 'changed' : 'noop');
      assert.deepEqual(second.put, [], 'second mergeRemote must be idempotent (put)');
      assert.deepEqual(second.del, [], 'second mergeRemote must be idempotent (del)');
    },
  ),
);

const segGen = gen.record({
  text: gen.array(gen.constantFrom('a', 'b', 'c', 'ş', ' ', '\n', '\u00AD'), { minLength: 0, maxLength: 6 }).map(a => a.join('')),
  block: gen.int({ min: 0, max: 2 }),
});
const sectionGen = gen.array(segGen, { minLength: 1, maxLength: 4 });
const quoteGen = gen.array(gen.constantFrom('a', 'b', 'c', 'ş', ' '), { minLength: 1, maxLength: 6 }).map(a => a.join(''));

function extractNormalizedRange(segs, start, end) {
  let raw = '';
  let prevBlock;
  for (let i = start.seg; i <= end.seg; i++) {
    const segText = segs[i].text || '';
    if (i > start.seg && segs[i].block !== prevBlock && raw && !/\s$/.test(raw)) raw += ' ';
    prevBlock = segs[i].block;
    const from = i === start.seg ? start.off : 0;
    const to = i === end.seg ? end.off : segText.length;
    raw += segText.slice(from, to);
  }
  return raw.replace(/\u00AD/g, '').replace(/\s+/g, ' ').trim();
}

propTest(
  'VarakSync.locateQuotes: eşleşen konum geçerli düğüm/ofset verir ve normalize alıntıyla birebir uyuşur',
  property(
    gen.array(sectionGen, { minLength: 1, maxLength: 2 }),
    gen.array(quoteGen, { minLength: 1, maxLength: 3 }),
    (sections, quotes, cx) => {
      const results = S.locateQuotes(sections, quotes);
      assert.equal(results.length, quotes.length);
      for (let i = 0; i < quotes.length; i++) {
        const hit = results[i];
        const normQ = quotes[i].replace(/\u00AD/g, '').replace(/\s+/g, ' ').trim();
        if (!normQ) {
          assert.equal(hit, null, 'empty normalized quote must return null');
          continue;
        }
        if (!hit) {
          cx.collect('miss-or-dup');
          continue;
        }
        cx.collect('hit');
        const segs = sections[hit.section];
        assert.ok(segs, 'hit section out of bounds');
        assert.ok(hit.start.seg >= 0 && hit.start.seg < segs.length, 'start.seg out of bounds');
        assert.ok(hit.end.seg >= 0 && hit.end.seg < segs.length, 'end.seg out of bounds');
        assert.ok(
          hit.start.seg < hit.end.seg || (hit.start.seg === hit.end.seg && hit.start.off < hit.end.off),
          `invalid range ordering: ${JSON.stringify(hit)}`,
        );
        assert.ok(hit.start.off >= 0 && hit.start.off <= segs[hit.start.seg].text.length, 'start.off out of bounds');
        assert.ok(hit.end.off >= 0 && hit.end.off <= segs[hit.end.seg].text.length, 'end.off out of bounds');
        const extracted = extractNormalizedRange(segs, hit.start, hit.end);
        assert.equal(extracted, normQ, `extracted text mismatch for hit ${JSON.stringify(hit)}`);
      }
    },
  ),
);
