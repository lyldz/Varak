import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { gen, property } from '@anomaly/tear/pbt';
import { propTest } from '@anomaly/tear/pbt/node';

const require = createRequire(import.meta.url);
const Sync = require('../sync-core.js');
const Live = require('../listen-live-core.js');
const Timeline = require('../timeline-core.js');
const STRICT = process.env.VARAK_TEAR_STRICT === '1';

/* ---------- 1. VarakSync: geçersiz / NaN / sınır dışı uzak konum ---------- */
const dirtyPctGen = gen.oneOf(
  gen.constant(NaN),
  gen.constant(Infinity),
  gen.constant(-Infinity),
  gen.constant(-0.5),
  gen.constant(1.5),
  gen.constant(0),
  gen.constant(0.5),
  gen.constant(1),
);

propTest(
  'VarakSync.decide + applyRemote: NaN/Infinity/sınır-dışı uzak yüzde veriyi bozmaz',
  property(
    dirtyPctGen,
    gen.constantFrom(0, 0.3, 0.7),
    gen.constantFrom(0, 1000),
    gen.constantFrom('ME', 'OTHER'),
    (remotePct, localPct, posAt, devId, cx) => {
      const book = { id: 'b1', pct: localPct, cfi: 'epubcfi(/6/4)', posAt, last: posAt };
      const remote = { percentage: remotePct, progress: '', device_id: devId, timestamp: 2 };
      const decision = Sync.decide(book, remote, { account: 'a1', deviceId: 'ME' });
      const badRemote = !Number.isFinite(remotePct) || remotePct < 0 || remotePct > 1;
      cx.collect(badRemote ? 'invalid-remote-pct' : 'valid-remote-pct');

      if (!Number.isFinite(remotePct)) {
        if (STRICT) {
          assert.notEqual(decision, 'pull', `decide must not pull non-finite remote percentage: ${remotePct}`);
          assert.notEqual(decision, 'ask', `decide must not ask to pull non-finite remote percentage: ${remotePct}`);
        }
      }
      if (decision === 'pull') {
        const copy = { ...book };
        Sync.applyRemote(copy, remote, 'a1', 5000);
        if (STRICT) {
          assert.ok(Number.isFinite(copy.pct) && copy.pct >= 0 && copy.pct <= 1, `applyRemote corrupted book.pct: ${copy.pct}`);
        }
      }
    },
  ),
);

/* ---------- 2. VarakListenLiveCore (v108.00): katı spoiler kilidi + maliyet + durum makinesi ---------- */
const SPOILER = 'GIZLI_SON_BOLUM_SPOILER_999';

propTest(
  'VarakListenLiveCore.buildLiveContext: karakter tavanı ve katı readLen spoiler kilidi',
  property(
    gen.int({ min: -5, max: 200 }),
    gen.int({ min: 1000, max: 16000 }),
    gen.constantFrom('', 'Kitap Adı', 'A'.repeat(200)),
    gen.constantFrom(0, 0.5, -0.2, 2.5, NaN),
    (readLen, maxChars, title, pct, cx) => {
      const prefix = 'Okunan bölüm metni ve diyalog. '.repeat(20);
      const safeCut = Math.max(0, Math.min(prefix.length, readLen));
      const fullText = prefix.slice(0, safeCut) + ' ' + SPOILER + ' devamı.';
      const out = Live.buildLiveContext(
        { title, chapter: '1. Bölüm', pct, text: fullText, readLen },
        [{ id: 'narrator', name: 'Anlatıcı' }, { id: 'c1', name: 'Ali', aliases: ['A'] }],
        { maxChars },
      );
      cx.collect(readLen < 0 ? 'negative-readLen' : readLen === 0 ? 'zero-readLen' : 'positive-readLen');
      assert.ok(out.length <= maxChars, `context length ${out.length} exceeded maxChars ${maxChars}`);
      if (STRICT || readLen >= 0) {
        assert.equal(out.includes(SPOILER), false, `spoiler leaked when readLen=${readLen}`);
      }
    },
  ),
);

const dirtyNumGen = gen.oneOf(
  gen.constant(undefined),
  gen.constant(null),
  gen.constant(NaN),
  gen.constant(Infinity),
  gen.constant(-Infinity),
  gen.constant(-100),
  gen.constant(-0),
  gen.int({ min: 0, max: 100000 }),
);

propTest(
  'VarakListenLiveCore.estimateLiveCost + nextLiveState: sonlu negatif-olmayan maliyet ve kapalı durum makinesi',
  property(
    dirtyNumGen,
    dirtyNumGen,
    dirtyNumGen,
    dirtyNumGen,
    dirtyNumGen,
    dirtyNumGen,
    gen.constantFrom('idle', 'connecting', 'listening', 'speaking', 'reconnecting', 'error', 'bogus', '__proto__'),
    gen.constantFrom('connect', 'ready', 'speak', 'listen', 'interrupt', 'reconnect', 'sleep', 'disconnect', 'stop', 'cancel', 'fail', 'toString', 'constructor', 'unknown'),
    (elapsedMs, inputBytes, outputBytes, promptTokens, cachedTokens, responseTokens, state, event, cx) => {
      const est = Live.estimateLiveCost({
        elapsedMs,
        inputBytes,
        outputBytes,
        usage: { promptTokens, cachedTokens, responseTokens },
      });
      cx.collect(est.source);
      const hasNonFiniteInput = [elapsedMs, inputBytes, outputBytes, promptTokens, cachedTokens, responseTokens]
        .some(v => typeof v === 'number' && !Number.isFinite(v));
      if (STRICT || !hasNonFiniteInput) {
        assert.ok(Number.isFinite(est.usd) && est.usd >= 0 && !Object.is(est.usd, -0), `invalid cost usd: ${est.usd}`);
      }

      const next = Live.nextLiveState(state, event);
      assert.ok(Live.LIVE_STATES.includes(next), `nextLiveState returned invalid state: ${next}`);
    },
  ),
);

/* ---------- 3. VarakTimeline: fmtGap sınırları ve mergeSessions kimlik tekilleştirme ---------- */
propTest(
  'VarakTimeline.fmtGap: dakika bileşeni hiçbir zaman 60 olmamalı',
  property(
    gen.oneOf(
      gen.int({ min: 3540, max: 3660 }),
      gen.int({ min: 86340, max: 86460 }),
      gen.int({ min: 0, max: 200000 }),
    ),
    (sec, cx) => {
      const label = Timeline.fmtGap(sec);
      cx.collect(sec < 3600 ? 'under-hour' : sec < 86400 ? 'under-day' : 'days');
      assert.equal(typeof label, 'string');
      if (STRICT) {
        assert.doesNotMatch(label, /\b60 dk ara$/, `fmtGap produced 60 dk for sec=${sec}: "${label}"`);
      }
    },
  ),
);

propTest(
  'VarakTimeline.mergeSessions: aynı kimlikli (id) oturumlar zaman farkı > 90 sn olsa da tekilleşmeli',
  property(
    gen.int({ min: 1_700_000_000, max: 1_700_000_050 }),
    gen.int({ min: 0, max: 300 }),
    gen.int({ min: 10, max: 600 }),
    gen.int({ min: 10, max: 600 }),
    (baseStart, deltaSec, secs1, secs2, cx) => {
      const local = [{ id: 'sess-dup', bookId: 'b1', start: baseStart, secs: secs1 }];
      const remote = [{ id: 'sess-dup', bookId: 'b1', start: baseStart + deltaSec, secs: secs2 }];
      const merged = Timeline.mergeSessions(local, remote, [{ id: 'b1', title: 'Kitap' }]);
      cx.collect(deltaSec > Timeline.DEDUPE_WINDOW_SEC ? 'delta-gt-90s' : 'delta-le-90s');
      if (STRICT || deltaSec <= Timeline.DEDUPE_WINDOW_SEC) {
        assert.equal(merged.length, 1, `duplicate session id survived merge when deltaSec=${deltaSec}`);
        assert.equal(merged[0].secs, Math.max(secs1, secs2));
      }
    },
  ),
);
