'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { serveVarak } = require('./support/web-server');

const ROOT = path.resolve(__dirname, '..');

function initMocks() {
  window.__listenMock = {
    book: { id: 'book-1', title: 'Test Kitabı' },
    cfgKey: 'test-key',
    cast: ['Alice', 'Bob'],
    castError: null,
    castDelay: 0,
    castGate: null,
    castCalls: 0,
    questions: ['Soru 1', 'Soru 2', 'Soru 3', 'Soru 4', 'Soru 5'],
    qError: null,
    qDelay: 0,
    askError: null,
    askDelay: 0,
    askReply: 'Cevap metni.',
    speakError: null,
    speakDelay: 0,
    speakChunks: 1,
    speakCalls: 0,
    speakLog: [],
    hapticCalls: 0,
    hapticBridge: true,
    hapticNext: { ok: true, source: 'view', reason: 'ok' },
    hapticLast: null,
    micSupported: true,
    isNativeMic: true,
    startError: null,
    startDelay: 0,
    autoSilenceDelay: 0,
    stopResult: { text: 'Merhaba' },
    stopDelay: 0,
    stopCalls: 0,
    threads: [],
    cleared: 0,
    calls: [],
    openModalCalls: 0,
    hideModalCalls: 0,
    log(name, arg) { this.calls.push({ name, arg }); },
  };
  const delay = ms => new Promise(r => setTimeout(r, ms));
  let pendingMic = null;
  window.__listenMock.prefs = { listenVoice: 'Kore', listenSpeed: 1, listenHaptic: true, listenAutoListen: false };
  window.VarakListenHost = {
    getCur: () => window.__listenMock.book,
    getFv: () => ({}),
    getView: () => ({}),
    getToc: () => [],
    getLocation: () => ({ cfi: 'cfi', pct: 0.2, spine: 0 }),
    cfg: () => ({ provider: 'gemini', key: window.__listenMock.cfgKey, base: '' }),
    getPrefs: () => ({ ...window.__listenMock.prefs }),
    setPrefs: patch => {
      window.__listenMock.prefs = { ...window.__listenMock.prefs, ...patch };
      window.__listenMock.log('setPrefs', patch);
    },
    openModal: sel => {
      window.__listenMock.openModalCalls++;
      window.__listenMock.log('openModal', sel);
      const n = document.querySelector(sel);
      if (n) n.hidden = false;
    },
    hideModal: sel => {
      window.__listenMock.hideModalCalls++;
      window.__listenMock.log('hideModal', sel);
      const n = document.querySelector(sel);
      if (n) n.hidden = true;
    },
    toast: msg => window.__listenMock.log('toast', msg),
    openSettings: () => window.__listenMock.log('openSettings'),
    listThreads: async () => window.__listenMock.threads.slice(),
    getThread: async id => window.__listenMock.threads.find(t => t.id === id) || null,
    saveThread: async rec => {
      const arr = window.__listenMock.threads;
      const i = arr.findIndex(t => t.id === rec.id);
      if (i >= 0) arr[i] = rec; else arr.push(rec);
      window.__listenMock.log('saveThread', rec);
      return true;
    },
    deleteThread: async id => { window.__listenMock.threads = window.__listenMock.threads.filter(t => t.id !== id); return true; },
    clearBookThreads: async () => { window.__listenMock.cleared++; window.__listenMock.threads = []; window.__listenMock.log('clearBookThreads'); return true; },
  };
  const EVENTS = {
    listen: { idle: 'listening', speaking: 'listening', error: 'listening' },
    ask: { idle: 'thinking', listening: 'thinking', speaking: 'thinking', error: 'thinking' },
    speak: { idle: 'speaking', thinking: 'speaking' },
    done: { listening: 'idle', thinking: 'idle', speaking: 'idle' },
  };
  window.VarakListenCore = {
    NARRATOR_ID: 'narrator',
    DEFAULT_SPEED: 1,
    clampSpeed: v => Math.max(0.5, Math.min(2, Math.round(Number(v) * 10) / 10)),
    pickCast: raw => Array.isArray(raw) ? raw : (raw && Array.isArray(raw.characters) ? raw.characters : []),
    buildCastPrompt: () => '',
    parseCast: x => x,
    buildQuestionsPrompt: () => '',
    parseQuestions: x => x,
    buildChatPrompt: () => '',
    getCharacterStyle: (_bookId, id, { narratorVoice, gender } = {}) => ({
      color: id === 'narrator' ? 0 : 1,
      voice: id === 'narrator' ? (narratorVoice || 'Kore') : (gender === 'f' ? 'Aoede' : 'Puck'),
    }),
    voiceMeta: name => ({
      name,
      gender: ['Achernar', 'Aoede', 'Autonoe', 'Callirrhoe', 'Despina', 'Erinome', 'Gacrux', 'Kore', 'Laomedeia', 'Leda', 'Pulcherrima', 'Sulafat', 'Vindemiatrix', 'Zephyr'].includes(name) ? 'f' : 'm',
      label: (['Achernar', 'Aoede', 'Autonoe', 'Callirrhoe', 'Despina', 'Erinome', 'Gacrux', 'Kore', 'Laomedeia', 'Leda', 'Pulcherrima', 'Sulafat', 'Vindemiatrix', 'Zephyr'].includes(name) ? 'Kadın' : 'Erkek') + ' · Net',
    }),
    nextState: (cur, event) => {
      if (event === 'cancel' || event === 'stop') return 'idle';
      if (event === 'fail') return 'error';
      return (EVENTS[event] && EVENTS[event][cur]) || cur;
    },
    classifyError: err => {
      if (!err) return 'network';
      if (err.name === 'AbortError') return '';
      if (typeof err === 'string') return err;
      if (err.code) return err.code;
      if (err.kind) return err.kind;
      if (err.status === 401 || err.status === 403) return 'auth';
      if (err.status === 429) return 'quota';
      const msg = String(err.message || '').toLowerCase();
      if (/offline|internet/.test(msg)) return 'offline';
      return 'network';
    },
    sanitizeThread: t => t,
    createSessionThreadId: (() => { let n = 0; return (b, w) => `${b}|${w}|${Date.now()}-${++n}`; })(),
    searchThreads: (threads, q) => {
      const s = String(q || '').toLowerCase();
      if (!s) return threads.slice();
      return threads.filter(t => JSON.stringify(t).toLowerCase().includes(s));
    },
  };
  function saveThread(rec) {
    const arr = window.__listenMock.threads;
    const i = arr.findIndex(t => t.id === rec.id);
    if (i >= 0) arr[i] = rec; else arr.push(rec);
    window.__listenMock.log('saveThread', rec);
    return Promise.resolve(rec);
  }
  window.VarakListenNet = {
    collectReadContext: async () => {
      window.__listenMock.log('collectReadContext');
      if (typeof window.__listenMock.collectCustom === 'function') return window.__listenMock.collectCustom();
      return { bookId: window.__listenMock.book.id, readLen: 500, text: 'Okunan metin.', chapter: 'Bölüm 1' };
    },
    confirmJump: async jump => {
      window.__listenMock.log('confirmJump', jump);
      if (typeof window.__listenMock.confirmJumpCustom === 'function') return window.__listenMock.confirmJumpCustom(jump);
      return { bookId: window.__listenMock.book.id, readLen: 45000, text: '86. bölüm metni.', chapter: jump?.chapter || '86', pct: jump?.pct || 0.72, clipped: false };
    },
    fetchCast: async ctx => {
      window.__listenMock.castCalls++;
      window.__listenMock.log('fetchCast', ctx);
      if (window.__listenMock.castDelay) await delay(window.__listenMock.castDelay);
      if (window.__listenMock.castGate) await window.__listenMock.castGate;
      if (window.__listenMock.castError) throw window.__listenMock.castError;
      const people = window.__listenMock.cast.map((name, i) => typeof name === 'string'
        ? { id: `c:${name.toLowerCase()}`, name, greet: '', color: (i % 7) + 1, voice: 'Puck' }
        : name);
      return { characters: [{ id: 'narrator', name: 'Anlatıcı', greet: '', color: 0, voice: window.__listenMock.prefs.listenVoice }, ...people], context: { bookId: window.__listenMock.book.id, readLen: 500 } };
    },
    fetchQuestions: async q => {
      window.__listenMock.log('fetchQuestions', q);
      if (typeof window.__listenMock.fetchQuestionsCustom === 'function') {
        return window.__listenMock.fetchQuestionsCustom(q);
      }
      if (window.__listenMock.qDelay) await delay(window.__listenMock.qDelay);
      if (window.__listenMock.qError) throw window.__listenMock.qError;
      return { questions: window.__listenMock.questions.slice(), context: { bookId: window.__listenMock.book.id, readLen: 500 } };
    },
    askCharacter: async req => {
      window.__listenMock.log('askCharacter', req);
      if (window.__listenMock.askDelay) await delay(window.__listenMock.askDelay);
      if (window.__listenMock.askError) throw window.__listenMock.askError;
      return { answer: window.__listenMock.askReply, readLen: 500, chapter: 'Bölüm 1', context: { bookId: window.__listenMock.book.id, readLen: 500 } };
    },
    speakText: async req => {
      window.__listenMock.speakCalls++;
      window.__listenMock.speakLog.push(req);
      window.__listenMock.log('speakText', req);
      const kind = req && req.cacheKey && req.cacheKey.kind;
      if (!kind && window.__listenMock.speakHold) {
        await new Promise((resolve, reject) => {
          window.__listenMock._releaseSpeak = resolve;
          req?.signal?.addEventListener('abort', () => {
            if (window.__listenMock._releaseSpeak === resolve) window.__listenMock._releaseSpeak = null;
            reject(new DOMException('İptal', 'AbortError'));
          }, { once: true });
        });
      }
      if (!kind && window.__listenMock.speakSynthesizeDelay) {
        await new Promise((resolve, reject) => {
          const t = setTimeout(resolve, window.__listenMock.speakSynthesizeDelay);
          req?.signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('İptal', 'AbortError')); }, { once: true });
        });
      }
      if (!kind && window.__listenMock.speakError) throw window.__listenMock.speakError;
      if (!kind && typeof req?.onStart === 'function') req.onStart({ fallbackUsed: false, cached: false, totalChunks: window.__listenMock.speakChunks || 1 });
      if (!kind && typeof req?.onChunk === 'function') {
        const total = Math.max(1, Number(window.__listenMock.speakChunks) || 1);
        for (let ci = 0; ci < total; ci++) {
          req.onChunk({ index: ci, total, text: req.text, durationMs: Math.max(120, window.__listenMock.speakDelay || 180) });
        }
      }
      if (window.__listenMock.speakDelay) {
        await new Promise((resolve, reject) => {
          const t = setTimeout(resolve, window.__listenMock.speakDelay);
          req?.signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('İptal', 'AbortError')); }, { once: true });
        });
      }
      if (window.__listenMock.speakError) throw window.__listenMock.speakError;
      return { fallbackUsed: false, cached: false };
    },
    preloadClip: async req => {
      window.__listenMock.log('preloadClip', req);
      return { cached: false, preloaded: true };
    },
    getCachedClipTexts: () => [],
    stopSpeaking: () => window.__listenMock.log('stopSpeaking'),
    triggerHaptic: () => {
      window.__listenMock.hapticCalls++;
      window.__listenMock.log('triggerHaptic');
      const next = window.__listenMock.hapticNext || { ok: true, source: 'view', reason: 'ok' };
      const bridge = !!window.__listenMock.hapticBridge;
      const diag = bridge
        ? { ok: !!next.ok, source: next.source || 'view', reason: next.reason || (next.ok ? 'ok' : 'err'), bridge: true }
        : { ok: !!next.ok, source: 'web', reason: 'no_bridge', bridge: false };
      window.__listenMock.hapticLast = diag;
      return Promise.resolve(diag.ok);
    },
    getHapticDiag: () => ({
      bridge: !!window.__listenMock.hapticBridge,
      last: window.__listenMock.hapticLast ? { ...window.__listenMock.hapticLast } : null,
    }),
    isNativeMic: () => !!window.__listenMock.isNativeMic,
    startListening: ({ signal, onPartial } = {}) => {
      window.__listenMock.log('startListening');
      return new Promise((resolve, reject) => {
        if (window.__listenMock.startError) {
          Promise.resolve(window.__listenMock.startDelay ? delay(window.__listenMock.startDelay) : null)
            .then(() => reject(window.__listenMock.startError));
          return;
        }
        const entry = { resolve, reject, timer: 0 };
        pendingMic = entry;
        if (window.__listenMock.autoSilenceDelay > 0) {
          entry.timer = setTimeout(() => {
            if (pendingMic === entry) pendingMic = null;
            if (typeof onPartial === 'function') onPartial(window.__listenMock.stopResult?.text || '');
            resolve(window.__listenMock.stopResult);
          }, window.__listenMock.autoSilenceDelay);
        }
        signal?.addEventListener('abort', () => {
          clearTimeout(entry.timer);
          if (pendingMic === entry) pendingMic = null;
          reject(new DOMException('İptal', 'AbortError'));
        }, { once: true });
      });
    },
    stopListening: () => {
      window.__listenMock.stopCalls++;
      window.__listenMock.log('stopListening');
      const cur = pendingMic;
      pendingMic = null;
      if (!cur) return;
      clearTimeout(cur.timer);
      Promise.resolve(window.__listenMock.stopDelay ? delay(window.__listenMock.stopDelay) : null)
        .then(() => cur.resolve(window.__listenMock.stopResult));
    },
    cancelListening: () => {
      window.__listenMock.log('cancelListening');
      const cur = pendingMic;
      pendingMic = null;
      if (cur) { clearTimeout(cur.timer); cur.reject(new DOMException('İptal', 'AbortError')); }
    },
    isMicSupported: () => !!window.__listenMock.micSupported,
    listThreads: async () => window.__listenMock.threads.slice(),
    getThread: async id => window.__listenMock.threads.find(t => t.id === id) || null,
    saveThread,
    deleteThread: async id => { window.__listenMock.threads = window.__listenMock.threads.filter(t => t.id !== id); return true; },
    clearBookThreads: async () => { window.__listenMock.cleared++; window.__listenMock.threads = []; return true; },
  };
}

async function setup(t, viewport = { width: 360, height: 720 }, options = {}) {
  const server = await serveVarak(ROOT, {
    transform(name, data) {
      if (name !== 'index.html') return data;
      // Testte yalnız Dinle arayüzü çalışsın: diğer uygulama scriptleri ağırlık yapmasın.
      return data.toString().replace(/<script\b[^>]*src="(?!listen\.js)[^"]*"[^>]*><\/script>\s*/g, '');
    },
  });
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport });
  await context.addInitScript(initMocks);
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  if (options.reducedMotion) await page.emulateMedia({ reducedMotion: options.reducedMotion });
  await page.goto(server.url);
  await page.evaluate(() => document.body.classList.add('hasBook', 'askOn'));
  return { page, context, browser, server };
}

async function openListen(page) {
  const open = await page.evaluate(() => !document.querySelector('#mListen').hidden);
  if (!open) {
    await page.locator('#footListen').click();
    await page.waitForFunction(() => !document.querySelector('#mListen').hidden);
  }
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Hazır');
}
async function closeListen(page) {
  await page.evaluate(() => window.VarakListen.close());
  await page.waitForFunction(() => document.querySelector('#mListen').hidden);
}
async function resetMock(page, patch = {}) {
  await page.evaluate(u => {
    window.__listenMock = Object.assign(window.__listenMock, u, {
      castError: null, castDelay: 0, castGate: null, cast: u.cast !== undefined ? u.cast : ['Alice', 'Bob'],
      questions: u.questions !== undefined ? u.questions : ['Soru 1', 'Soru 2', 'Soru 3', 'Soru 4', 'Soru 5'], qError: null,
      askError: null, askDelay: 0, askReply: u.askReply !== undefined ? u.askReply : 'Cevap metni.',
      speakError: null, speakDelay: 0, speakSynthesizeDelay: 0, speakChunks: 1, speakCalls: 0, speakLog: [], hapticCalls: 0,
      micSupported: true, isNativeMic: true, startError: null, autoSilenceDelay: 0, stopResult: u.stopResult !== undefined ? u.stopResult : { text: 'Merhaba' },
      stopCalls: 0, threads: u.threads !== undefined ? u.threads : [], cleared: 0, calls: [],
    }, u);
  }, patch);
}
async function waitCalls(page, name, min = 1) {
  await page.waitForFunction(([n, c]) => window.__listenMock.calls.filter(x => x.name === n).length >= c, [name, min]);
}
async function pointerDown(page, selector) {
  const box = await page.locator(selector).boundingBox();
  assert.ok(box, `${selector} görünür olmalı`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
}
async function pointerUp(page) { await page.mouse.up(); }

test('320 / 360 / 430 px taşmasız yerleşim: sayfa, sheet, üst bar, küre, kişi ve yazılı görünüm', async t => {
  const { page } = await setup(t, { width: 320, height: 720 });
  await openListen(page);
  await page.waitForSelector('.listenQ');
  for (const width of [320, 360, 430]) {
    await page.setViewportSize({ width, height: 720 });
    await page.waitForTimeout(40);
    const m = await page.evaluate(() => {
      const de = document.documentElement;
      const sheet = document.querySelector('.listenSheet');
      const foot = document.querySelector('#foot');
      const top = document.querySelector('#listenTop');
      const orb = document.querySelector('#listenOrb');
      const box = el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, height: r.height }; };
      return {
        vw: innerWidth, docScroll: de.scrollWidth, docClient: de.clientWidth,
        sheetScroll: sheet.scrollWidth, sheetClient: sheet.clientWidth,
        foot: box(foot), footScroll: foot.scrollWidth, footClient: foot.clientWidth,
        top: box(top), topScroll: top.scrollWidth, topClient: top.clientWidth,
        orb: box(orb),
      };
    });
    assert.ok(m.docScroll <= m.docClient, `${width}px html taşmamalı: ${m.docScroll}/${m.docClient}`);
    assert.ok(m.sheetScroll <= m.sheetClient, `${width}px listenSheet taşmamalı: ${m.sheetScroll}/${m.sheetClient}`);
    assert.ok(m.foot.left >= -0.5 && m.foot.right <= width + 0.5, `${width}px #foot taşmamalı: ${JSON.stringify(m.foot)}`);
    assert.ok(m.footScroll <= m.footClient, `${width}px #foot içeriği taşmamalı`);
    assert.ok(m.top.left >= -0.5 && m.top.right <= width + 0.5, `${width}px #listenTop taşmamalı: ${JSON.stringify(m.top)}`);
    assert.ok(m.topScroll <= m.topClient, `${width}px #listenTop içeriği taşmamalı`);
    const expectedOrb = Math.min(176, Math.max(128, width * 0.38));
    assert.ok(Math.abs(m.orb.width - expectedOrb) <= 1, `${width}px küre ${expectedOrb} bekleniyordu, ${m.orb.width} ölçüldü`);

    await page.locator('#listenPerson').click();
    await page.waitForSelector('#listenCastList .listenCastRow');
    const castOverflow = await page.evaluate(() => {
      const s = document.querySelector('.listenSheet');
      const l = document.querySelector('#listenCastList');
      return [s.scrollWidth, s.clientWidth, l.scrollWidth, l.clientWidth];
    });
    assert.ok(castOverflow[0] <= castOverflow[1] && castOverflow[2] <= castOverflow[3], `${width}px kişi listesi taşmamalı`);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('#listenCastSheet').hidden);

    await page.locator('#listenTextToggle').click();
    await page.waitForFunction(() => !document.querySelector('#listenTextBar').hidden);
    const textOverflow = await page.evaluate(() => {
      const s = document.querySelector('.listenSheet');
      const bar = document.querySelector('#listenTextBar');
      const pane = document.querySelector('#listenTextPane');
      return [s.scrollWidth, s.clientWidth, bar.scrollWidth, bar.clientWidth, pane.scrollWidth, pane.clientWidth];
    });
    assert.ok(textOverflow[0] <= textOverflow[1] && textOverflow[2] <= textOverflow[3] && textOverflow[4] <= textOverflow[5], `${width}px yazılı görünüm taşmamalı`);
    await page.locator('#listenVoiceBack').click();
  }
});

test('dokunma hedefleri: üst bar 44, ana alt düğmeler 48, soru/kisi/menü satırları ≥44', async t => {
  const { page } = await setup(t);
  const footBoxes = await page.evaluate(() => {
    const get = sel => { const r = document.querySelector(sel).getBoundingClientRect(); return { w: r.width, h: r.height }; };
    return { ask: get('#footAsk'), listen: get('#footListen') };
  });
  assert.ok(footBoxes.ask.w >= 44 && footBoxes.ask.h >= 44, '#footAsk 44×44');
  assert.ok(footBoxes.listen.w >= 44 && footBoxes.listen.h >= 44, '#footListen 44×44');

  await openListen(page);
  await page.waitForSelector('.listenQ');
  const measure = async sels => page.evaluate(list => {
    const out = {};
    for (const sel of list) {
      const el = document.querySelector(sel);
      if (!el) { out[sel] = null; continue; }
      const r = el.getBoundingClientRect();
      out[sel] = { w: r.width, h: r.height };
    }
    return out;
  }, sels);
  const topAndQ = await measure(['#listenQuestionsToggle', '#listenMore', '#listenClose', '#listenPerson', '#listenOrb', '#listenTextToggle', '.listenQ']);
  for (const sel of ['#listenQuestionsToggle', '#listenMore', '#listenClose', '#listenPerson', '.listenQ']) {
    assert.ok(topAndQ[sel] && topAndQ[sel].w >= 44 && topAndQ[sel].h >= 44, `${sel} ≥44×44: ${JSON.stringify(topAndQ[sel])}`);
  }
  assert.ok(topAndQ['#listenOrb'] && topAndQ['#listenOrb'].w >= 128 && topAndQ['#listenOrb'].h >= 128, `#listenOrb tıklanabilir küre ≥128×128: ${JSON.stringify(topAndQ['#listenOrb'])}`);
  assert.equal(await page.locator('#listenMic').count(), 0, '#listenMic kaldırılmış olmalı');
  assert.ok(topAndQ['#listenTextToggle'] && topAndQ['#listenTextToggle'].w >= 48 && topAndQ['#listenTextToggle'].h >= 48, `#listenTextToggle 48×48: ${JSON.stringify(topAndQ['#listenTextToggle'])}`);
  await page.locator('#listenTextToggle').click();
  const textTargets = await measure(['#listenVoiceBack', '#listenSend', '#listenIn']);
  for (const sel of ['#listenVoiceBack', '#listenSend']) {
    assert.ok(textTargets[sel] && textTargets[sel].w >= 48 && textTargets[sel].h >= 48, `${sel} 48×48: ${JSON.stringify(textTargets[sel])}`);
  }
  assert.ok(textTargets['#listenIn'].h >= 44, '#listenIn ≥44');
  await page.locator('#listenVoiceBack').click();

  await page.locator('#listenPerson').click();
  await page.waitForSelector('#listenCastList .listenCastRow');
  await page.waitForTimeout(220);
  const castRow = await measure(['.listenCastRow', '#listenCastRefresh', '#listenCastClose']);
  assert.ok(castRow['.listenCastRow'].w >= 44 && castRow['.listenCastRow'].h >= 56, `kişi satırı ≥56: ${JSON.stringify(castRow['.listenCastRow'])}`);
  assert.ok(castRow['#listenCastRefresh'].w >= 44 && castRow['#listenCastRefresh'].h >= 44, `Yenile düğmesi ≥44×44: ${JSON.stringify(castRow['#listenCastRefresh'])}`);
  // Yenile düğmesi cast'i force: true ile yeniden çeker
  const beforeRefresh = await page.evaluate(() => window.__listenMock.castCalls);
  await page.locator('#listenCastRefresh').click();
  await page.waitForFunction(c => window.__listenMock.castCalls > c, beforeRefresh);
  const lastCastArg = await page.evaluate(() => window.__listenMock.calls.filter(c => c.name === 'fetchCast').slice(-1)[0].arg);
  assert.equal(lastCastArg.force, true, 'Yenile düğmesi fetchCast({ force: true }) çağırmalı');
  await page.keyboard.press('Escape');

  await page.locator('#listenMore').click();
  await page.waitForFunction(() => !document.querySelector('#listenMenu').hidden);
  const menuRows = await measure(['#listenClearRow', '#listenVoiceRow', '#listenSpeedRow', '#listenAutoListenRow', '#listenHapticRow']);
  for (const sel of ['#listenClearRow', '#listenVoiceRow', '#listenSpeedRow', '#listenAutoListenRow', '#listenHapticRow']) {
    assert.ok(menuRows[sel] && menuRows[sel].h >= 44 && menuRows[sel].w >= 44, `${sel} ≥44: ${JSON.stringify(menuRows[sel])}`);
  }
  await page.locator('#listenSpeedRow').click();
  await page.waitForFunction(() => !document.querySelector('#listenSpeedPicker').hidden);
  const speedBtns = await measure(['#listenSpeedMinus', '#listenSpeedPlus']);
  for (const sel of ['#listenSpeedMinus', '#listenSpeedPlus']) {
    assert.ok(speedBtns[sel] && speedBtns[sel].w >= 48 && speedBtns[sel].h >= 48, `${sel} 48×48: ${JSON.stringify(speedBtns[sel])}`);
  }
});

test('geçişler ≤300 ms; yalnız listening 1.6s, speaking 1.2s, thinking .9s döngüleri istisna', async t => {
  const { page } = await setup(t);
  await openListen(page);
  await page.locator('#listenMore').click();
  await page.waitForFunction(() => !document.querySelector('#listenMenu').hidden);
  const durations = await page.evaluate(() => {
    const parse = s => s.split(',').map(x => x.trim()).map(x => {
      if (!x || x === 'none') return 0;
      if (x.endsWith('ms')) return parseFloat(x);
      return parseFloat(x) * 1000;
    });
    const sels = ['.listenSheet', '#listenOrb', '#listenOrb .listenOrbRing', '#listenMenu', '#listenTextPane', '#listenTextToggle', '#listenMore'];
    const out = [];
    for (const sel of sels) {
      const el = document.querySelector(sel);
      const cs = getComputedStyle(el);
      out.push({ sel, trans: parse(cs.transitionDuration), anim: parse(cs.animationDuration), transProp: cs.transitionProperty });
    }
    const sheetCs = getComputedStyle(document.querySelector('.listenSheet'));
    return { out, sheetAnimName: sheetCs.animationName, sheetAnim: parse(sheetCs.animationDuration), menuAnimName: getComputedStyle(document.querySelector('#listenMenu')).animationName };
  });
  for (const row of durations.out) {
    for (const d of [...row.trans, ...row.anim]) assert.ok(d <= 300, `${row.sel} süresi 300 ms üstü: ${d}`);
    assert.ok(!/box-shadow|backdrop-filter/.test(row.transProp), `${row.sel} gölge/blur geçişi olmamalı: ${row.transProp}`);
  }
  assert.equal(durations.sheetAnimName, 'listenSheetIn');
  assert.ok(durations.sheetAnim.every(d => d <= 300), 'sheet girişi ≤300 ms');
  assert.equal(durations.menuAnimName, 'listenSubIn');

  const loops = await page.evaluate(() => {
    const parse = s => s.split(',').map(x => x.trim()).map(x => {
      if (!x || x === 'none') return 0;
      if (x.endsWith('ms')) return parseFloat(x);
      return parseFloat(x) * 1000;
    });
    const orb = document.querySelector('#listenOrb');
    const dots = document.querySelector('#listenOrb .listenOrbDots');
    const dot = dots.querySelector('i');
    const res = {};
    orb.dataset.state = 'listening';
    res.listening = parse(getComputedStyle(orb).animationDuration);
    orb.dataset.state = 'speaking';
    res.speaking = parse(getComputedStyle(orb).animationDuration);
    orb.dataset.state = 'thinking';
    res.thinking = parse(getComputedStyle(dot).animationDuration);
    res.thinkingDelay = parse(getComputedStyle(dots.querySelectorAll('i')[1]).animationDelay);
    orb.dataset.state = 'idle';
    return res;
  });
  assert.deepEqual([...new Set(loops.listening)], [1600], 'listening 1.6s');
  assert.deepEqual([...new Set(loops.speaking)], [1200], 'speaking 1.2s');
  assert.deepEqual([...new Set(loops.thinking)], [900], 'thinking 900ms');
  assert.deepEqual([...new Set(loops.thinkingDelay)], [150], 'thinking kademe 150ms');
});

test('prefers-reduced-motion: küre animasyonu ve geçişler kapanır, statik durum metinleri ve tam net canlı metin kalır', async t => {
  const { page } = await setup(t, { width: 360, height: 720 }, { reducedMotion: 'reduce' });
  await openListen(page);
  await page.locator('#listenOrb').click();
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Dinliyor…');
  const listening = await page.evaluate(() => {
    const orb = document.querySelector('#listenOrb');
    const cs = getComputedStyle(orb);
    return {
      animName: cs.animationName,
      durations: [cs.transitionDuration, cs.animationDuration].join(',').split(',').map(x => x.trim()),
      stateText: document.querySelector('#listenStateText').textContent,
      visible: document.querySelector('#listenStateText').getBoundingClientRect().height > 0,
    };
  });
  await page.locator('#listenOrb').click();
  assert.equal(listening.animName, 'none');
  assert.ok(listening.durations.every(d => d === '0s' || d === 'none' || d === '0ms'), `geçişler kapalı: ${listening.durations}`);
  assert.equal(listening.stateText, 'Dinliyor…');
  assert.equal(listening.visible, true);

  await closeListen(page);
  await openListen(page);
  await page.evaluate(() => { window.__listenMock.askDelay = 600; window.__listenMock.speakDelay = 300; window.__listenMock.askReply = 'Tüm kelimeler baştan net görünmeli.'; });
  await page.locator('#listenTextToggle').click();
  await page.locator('#listenIn').fill('Düşünüyor musun?');
  await page.locator('#listenSend').click();
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Düşünüyor…');
  const thinking = await page.evaluate(() => {
    const orb = document.querySelector('#listenOrb');
    const cs = getComputedStyle(orb);
    return {
      animName: cs.animationName,
      transition: cs.transitionDuration,
      stateText: document.querySelector('#listenStateText').textContent,
      visible: document.querySelector('#listenStateText').getBoundingClientRect().height > 0,
    };
  });
  assert.equal(thinking.animName, 'none');
  assert.ok(['0s', 'none', '0ms'].includes(thinking.transition));
  assert.equal(thinking.stateText, 'Düşünüyor…');
  assert.equal(thinking.visible, true);

  await page.waitForSelector('.listenLive .listenWord');
  const allBright = await page.evaluate(() => [...document.querySelectorAll('.listenLive .listenWord')].every(w => w.dataset.spoken === 'true'));
  assert.equal(allBright, true, 'prefers-reduced-motion açıkken tüm kelimeler baştan net olmalı');
});

test('kişi listesi: yükleniyor iskeleti, boş durum ve hata + Tekrar dene', async t => {
  const { page } = await setup(t);
  await page.evaluate(() => {
    window.__listenMock.castGate = new Promise(resolve => { window.__listenMock.__releaseCast = resolve; });
  });
  await openListen(page);
  await page.waitForFunction(() => !document.querySelector('#listenCastSearchNote').hidden);
  assert.equal(await page.locator('#listenCastSearchNote').textContent(), 'Kişiler aranıyor…');
  await page.waitForFunction(() => window.__listenMock.castCalls === 1);
  await page.locator('#listenPerson').click();
  const loading = await page.evaluate(() => ({
    hidden: document.querySelector('#listenCastLoading').hidden,
    text: document.querySelector('#listenCastLoading').textContent,
    skel: document.querySelectorAll('#listenCastLoading .listenSkelRow').length,
    role: document.querySelector('#listenCastLoading').getAttribute('role'),
  }));
  assert.equal(loading.hidden, false);
  assert.match(loading.text, /Kişiler aranıyor…/);
  assert.equal(loading.skel, 3);
  assert.equal(loading.role, 'status');
  assert.equal(await page.evaluate(() => window.__listenMock.castCalls), 1, 'panel açılınca ikinci cast isteği atılmamalı');
  await page.evaluate(() => {
    const release = window.__listenMock.__releaseCast;
    window.__listenMock.__releaseCast = null;
    window.__listenMock.castGate = null;
    if (release) release();
  });
  await page.waitForSelector('#listenCastList .listenCastRow:not(.listenCastNarrator)');
  await page.waitForFunction(() => document.querySelector('#listenCastSearchNote').hidden);
  const narrator = await page.locator('#listenCastList .listenCastRow').first().textContent();
  assert.equal(narrator, 'Anlatıcı');

  await closeListen(page);
  await resetMock(page, { cast: [] });
  await openListen(page);
  await page.locator('#listenPerson').click();
  await page.waitForFunction(() => !document.querySelector('#listenCastEmpty').hidden);
  assert.equal(await page.locator('#listenCastEmpty').textContent(), 'Henüz karakter çıkmadı. Anlatıcı ile konuşabilirsin.');
  const narratorVisible = await page.locator('#listenCastList .listenCastNarrator').isVisible();
  assert.equal(narratorVisible, true);
  assert.equal(await page.locator('#listenCastList .listenCastNarrator').getAttribute('aria-selected'), 'true');

  await closeListen(page);
  await resetMock(page);
  await page.evaluate(() => { window.__listenMock.castError = { status: 500 }; });
  await openListen(page);
  await page.waitForFunction(() => window.__listenMock.speakLog.some(x => x.cacheKey?.kind === 'greet'));
  await page.waitForFunction(() => document.querySelector('#listenCastSearchNote').hidden);
  await page.locator('#listenPerson').click();
  await page.waitForFunction(() => !document.querySelector('#listenCastError').hidden);
  assert.match(await page.locator('#listenCastError').textContent(), /Kişiler yüklenemedi\./);
  assert.equal(await page.locator('#listenCastRetry').textContent(), 'Tekrar dene');
  await page.evaluate(() => { window.__listenMock.castError = null; });
  await page.locator('#listenCastRetry').click();
  await page.waitForSelector('#listenCastList .listenCastRow:not(.listenCastNarrator)');
  assert.equal(await page.locator('#listenCastError').isHidden(), true);
});

test('mikrofon: destek yok, izin reddi, tek dokunuş otomatik algılama, elle durdurma ve konuşmayı kesme', async t => {
  const { page } = await setup(t);
  await openListen(page);
  await page.evaluate(() => { window.__listenMock.micSupported = false; });
  await page.locator('#listenOrb').click();
  await page.waitForFunction(() => !document.querySelector('#listenError').hidden);
  assert.match(await page.locator('#listenError').textContent(), /Bu cihazda ses tanıma yok\. Yazarak sorabilirsin\./);
  assert.equal(await page.locator('#listenErrPrimary').textContent(), 'Yazılı sohbet');

  await closeListen(page);
  await resetMock(page);
  await openListen(page);
  await page.evaluate(() => { window.__listenMock.startError = { kind: 'mic-denied' }; });
  await page.locator('#listenOrb').click();
  await page.waitForFunction(() => !document.querySelector('#listenError').hidden);
  assert.match(await page.locator('#listenError').textContent(), /Mikrofon izni kapalı\. Ayarlardan Varak için mikrofonu aç ya da yazarak sor\./);
  assert.equal(await page.locator('#listenErrPrimary').textContent(), 'Yazılı sohbet');
  assert.equal(await page.locator('#listenErrRetry').textContent(), 'Tekrar dene');

  // Tek dokunuş + otomatik sessizlik algılama (ikinci dokunuş olmadan gönderir)
  await closeListen(page);
  await resetMock(page, { autoSilenceDelay: 600, stopResult: { text: 'Otomatik soru' }, askReply: 'Otomatik cevap' });
  await openListen(page);
  assert.equal(await page.locator('#listenOrbHint').textContent(), 'Konuşmak için küreye dokun');
  await page.locator('#listenOrb').click();
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'listening');
  const micSnap = await page.evaluate(() => ({
    pressed: document.querySelector('#listenOrb').getAttribute('aria-pressed'),
    aria: document.querySelector('#listenOrb').getAttribute('aria-label'),
    hint: document.querySelector('#listenOrbHint').textContent,
  }));
  assert.equal(micSnap.pressed, 'true');
  assert.equal(micSnap.aria, 'Dinliyorum, durdurmak için dokun');
  assert.equal(micSnap.hint, 'Bitirmek için küreye dokun');
  await waitCalls(page, 'askCharacter');
  const autoAsk = await page.evaluate(() => window.__listenMock.calls.filter(c => c.name === 'askCharacter').slice(-1)[0].arg);
  assert.equal(autoAsk.question, 'Otomatik soru');

  // İkinci dokunuşla elle durdurma
  await closeListen(page);
  await resetMock(page, { stopResult: { text: 'Elle durdu' }, askReply: 'Elle cevap' });
  await openListen(page);
  await page.locator('#listenOrb').click();
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'listening');
  await page.locator('#listenOrb').click({ force: true });
  await waitCalls(page, 'askCharacter');
  const manualAsk = await page.evaluate(() => window.__listenMock.calls.filter(c => c.name === 'askCharacter').slice(-1)[0].arg);
  assert.equal(manualAsk.question, 'Elle durdu');
  assert.equal(await page.evaluate(() => window.__listenMock.stopCalls >= 1), true);

  // Durum geçişleri + konuşma sırasında küreye dokunarak susturma
  await closeListen(page);
  await resetMock(page, { askReply: 'Durum cevabı birden fazla kelimeden oluşuyor.' });
  await openListen(page);
  await page.evaluate(() => { window.__listenMock.askDelay = 150; window.__listenMock.speakDelay = 1500; });
  await page.evaluate(() => {
    window.__states = [];
    const orb = document.querySelector('#listenOrb');
    new MutationObserver(() => window.__states.push(orb.dataset.state)).observe(orb, { attributes: true, attributeFilter: ['data-state'] });
  });
  await page.locator('#listenTextToggle').click();
  await page.locator('#listenIn').fill('Durum sorusu');
  await page.locator('#listenSend').click();
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'thinking');
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'speaking');
  await page.locator('#listenVoiceBack').click();
  assert.equal(await page.locator('#listenOrbHint').textContent(), 'Susturmak için küreye dokun');
  // 320 px dar ekranda durum ipucu yatay taşmamalı
  await page.setViewportSize({ width: 320, height: 720 });
  const noClip320 = await page.evaluate(() => {
    const sheet = document.querySelector('.listenSheet');
    return sheet.scrollWidth <= sheet.clientWidth + 1;
  });
  assert.equal(noClip320, true, '320 px ekranda taşma olmamalı');
  await page.setViewportSize({ width: 360, height: 720 });
  await page.locator('#listenOrb').click({ force: true });
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'idle');
  assert.equal(await page.locator('#listenOrbHint').textContent(), 'Konuşmak için küreye dokun');
  await page.waitForFunction(() => {
    const s = window.__states;
    const i = s.indexOf('thinking'), j = s.indexOf('speaking');
    return i >= 0 && j > i && s.lastIndexOf('idle') > j;
  });
  assert.equal(await page.locator('#listenStateText').textContent(), 'Hazır');
});

test('5 ince ayar: üst Sorular düğmesi, sesli ara tepki, sesli karşılama ve canlı kelime senkronu', async t => {
  const { page } = await setup(t);
  await openListen(page);
  await page.waitForSelector('.listenQ');

  // 1. Açılışta Anlatıcı sesli karşılama cacheKey ile çağrılır
  const openGreet = await page.evaluate(() => window.__listenMock.speakLog.find(x => x.cacheKey?.kind === 'greet'));
  assert.ok(openGreet && openGreet.cacheKey.characterId === 'narrator', 'açılışta Anlatıcı sesli karşılaması çağrılmalı');

  // 2. Kişi seçince kendi sesi ve selamlamasıyla sesli karşılama
  await page.locator('#listenPerson').click();
  await page.waitForSelector('#listenCastList .listenCastRow:not(.listenCastNarrator)');
  await page.locator('#listenCastList .listenCastRow', { hasText: 'Alice' }).click();
  await page.waitForFunction(() => window.__listenMock.speakLog.some(x => x.cacheKey?.kind === 'greet' && x.cacheKey?.characterId === 'c:alice'));

  // 3. Hızlı AI yanıtı (120 ms < 350 ms) ara tepki tetiklemez; gerçek bekleme (900 ms) ara tepki tetikler
  await page.evaluate(() => {
    window.__listenMock.speakLog = [];
    window.__listenMock.askDelay = 120;
    window.__listenMock.speakDelay = 50;
    window.__listenMock.askReply = 'Hızlı cevap geldi.';
  });
  await page.locator('.listenQ').first().click();
  await page.waitForFunction(() => document.querySelector('#listenThread').textContent.includes('Hızlı cevap geldi.'));
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'idle');
  const fastFillers = await page.evaluate(() => window.__listenMock.speakLog.filter(x => x.cacheKey?.kind === 'filler').length);
  assert.equal(fastFillers, 0, 'AI yanıtı 200 ms içinde döndüğünde ara tepki tetiklenmemeli');

  // Yavaş yanıt (900 ms > 350 ms): ara tepki balonu + sesli ara tepki girer, ardından canlı kelime senkronu çalışır
  await page.locator('#listenQuestionsToggle').click();
  await page.evaluate(() => {
    window.__listenMock.speakLog = [];
    window.__listenMock.askDelay = 900;
    window.__listenMock.speakDelay = 350;
    window.__listenMock.askReply = 'Birinci kelime ikinci kelime üçüncü kelime dördüncü kelime.';
  });
  await page.locator('.listenQ').first().click();
  await page.waitForSelector('.listenFiller');
  assert.equal(await page.locator('#listenQuestions').isHidden(), true, 'soru sorulunca hazır sorular kapanmalı');
  assert.equal(await page.locator('#listenQuestionsToggle').getAttribute('aria-expanded'), 'false');
  const fillerCall = await page.evaluate(() => window.__listenMock.speakLog.find(x => x.cacheKey?.kind === 'filler'));
  assert.ok(fillerCall, 'gerçek beklemede sesli ara tepki çağrılmalı');

  // Canlı kelime senkronu: konuşurken kademeli parlaklaşır, bitince tümü parlak
  await page.waitForSelector('.listenLive .listenWord');
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'idle');
  const wordsEnd = await page.evaluate(() => {
    const els = [...document.querySelectorAll('.listenLive .listenWord')];
    return { total: els.length, spoken: els.filter(e => e.dataset.spoken === 'true').length };
  });
  assert.ok(wordsEnd.total >= 6 && wordsEnd.spoken === wordsEnd.total, `bitişte tüm kelimeler parlak olmalı: ${JSON.stringify(wordsEnd)}`);

  // 4. Üst çubuktaki Sorular düğmesi konuşma sırasında hazır soruları açıp kapatır
  await page.locator('#listenQuestionsToggle').click();
  assert.equal(await page.locator('#listenQuestions').isVisible(), true);
  assert.equal(await page.locator('#listenQuestionsToggle').getAttribute('aria-expanded'), 'true');
  await page.locator('#listenQuestionsToggle').click();
  assert.equal(await page.locator('#listenQuestions').isHidden(), true);
  assert.equal(await page.locator('#listenQuestionsToggle').getAttribute('aria-expanded'), 'false');

  // 5. Regresyon: kişi geçişinde (Alice -> Anlatıcı) geciken eski karakter soruları yeni seçili kişinin sorularını ezmez
  await page.evaluate(() => {
    window.__listenMock.fetchQuestionsCustom = async q => {
      const id = q && q.character && q.character.id;
      if (id === 'c:alice') {
        await new Promise(r => setTimeout(r, 300));
        return { questions: ['Ofisten kovulduğunda sana yardım edemez miydi, Alice?'] };
      }
      return { questions: ['Anlatıcıya 3. şahıs soru 1?', 'Anlatıcıya 3. şahıs soru 2?'] };
    };
  });
  await page.locator('#listenPerson').click();
  await page.locator('#listenCastList .listenCastRow', { hasText: 'Alice' }).click();
  await page.waitForTimeout(30);
  await page.locator('#listenPerson').click();
  await page.locator('#listenCastList .listenCastNarrator').click();
  await page.waitForFunction(() => document.querySelector('#listenQuestions').textContent.includes('Anlatıcıya 3. şahıs soru 1?'));
  await page.waitForTimeout(360);
  const finalQs = await page.locator('#listenQuestions').textContent();
  assert.match(finalQs, /Anlatıcıya 3\. şahıs soru 1\?/);
  assert.doesNotMatch(finalQs, /sana yardım edemez miydi, Alice/, 'geciken eski karakter soruları Anlatıcı listesini ezmemeli');
});

test('regresyon: ses başlamadan 500 ms sonra canlı vurgu hâlâ 0, onStart ile monoton ilerler (başa sarmaz), TTS hatasında tam parlak', async t => {
  const { page } = await setup(t);
  await openListen(page);
  await page.waitForSelector('.listenQ');

  // 1. Ses sentezi beklerken (onStart öncesi): 500 ms sonra vurgu kesinlikle 0'da beklemeli!
  await page.evaluate(() => {
    window.__listenMock.askReply = 'Birinci kelime ikinci kelime üçüncü kelime dördüncü kelime beşinci kelime.';
    window.__listenMock.speakHold = true;
    window.__listenMock.speakSynthesizeDelay = 0;
    window.__listenMock.speakDelay = 350;
    window.__spokenHistory = [];
  });
  await page.locator('#listenTextToggle').click();
  await page.locator('#listenIn').fill('Senkron testi');
  await page.locator('#listenSend').click();
  await page.waitForSelector('.listenLive .listenWord');

  // Gözlemci: tüm data-spoken değişimlerini kaydet (başa sarma tespiti için)
  await page.evaluate(() => {
    const box = document.querySelector('.listenLive');
    const sample = () => window.__spokenHistory.push([...box.querySelectorAll('.listenWord')].filter(w => w.dataset.spoken === 'true').length);
    sample();
    new MutationObserver(sample).observe(box, { attributes: true, subtree: true, attributeFilter: ['data-spoken'] });
  });

  await page.waitForTimeout(500);
  const beforeAudio = await page.evaluate(() => [...document.querySelectorAll('.listenLive .listenWord')].filter(w => w.dataset.spoken === 'true').length);
  assert.equal(beforeAudio, 0, 'gerçek ses başlamadan 500 ms sonra canlı metin vurgusu hâlâ 0 olmalı');

  // Şimdi gerçek ses başlasın; bitince tüm kelimeler parlak ve geçmiş kesinlikle monoton olmalı (hiç azalmamalı!)
  await page.evaluate(() => {
    window.__listenMock.speakHold = false;
    if (typeof window.__listenMock._releaseSpeak === 'function') window.__listenMock._releaseSpeak();
  });
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'idle');
  const after = await page.evaluate(() => {
    const words = [...document.querySelectorAll('.listenLive .listenWord')];
    const h = window.__spokenHistory;
    let rewound = false;
    for (let i = 1; i < h.length; i++) if (h[i] < h[i - 1]) rewound = true;
    return { total: words.length, spoken: words.filter(w => w.dataset.spoken === 'true').length, rewound, history: h };
  });
  assert.equal(after.rewound, false, `vurgu asla başa sarmamalı: ${JSON.stringify(after.history)}`);
  assert.equal(after.spoken, after.total, 'ses bitince tüm kelimeler parlak olmalı');

  // 2. TTS hatası (kota) durumunda tüm kelimeler anında parlak (--fg) gösterilmeli
  await page.evaluate(() => {
    window.__listenMock.speakSynthesizeDelay = 60;
    window.__listenMock.speakDelay = 0;
    window.__listenMock.speakError = { kind: 'tts-quota' };
    window.__listenMock.askReply = 'Ses üretilemediğinde tüm metin anında parlak görünür.';
  });
  await page.locator('#listenIn').fill('Kota testi');
  await page.locator('#listenSend').click();
  await page.waitForFunction(() => !document.querySelector('#listenTtsNote').hidden);
  const onErr = await page.evaluate(() => {
    const words = [...document.querySelectorAll('.listenLive .listenWord')];
    return { total: words.length, spoken: words.filter(w => w.dataset.spoken === 'true').length };
  });
  assert.ok(onErr.total >= 5 && onErr.spoken === onErr.total, `TTS hatasında tüm kelimeler parlak olmalı: ${JSON.stringify(onErr)}`);
});

test('hata durumları: bağlantı yok, AI kotası, TTS kotası ve çevrimdışı', async t => {
  const { page } = await setup(t);
  await page.evaluate(() => { window.__listenMock.cfgKey = ''; });
  await page.locator('#footListen').click();
  await page.waitForFunction(() => !document.querySelector('#listenError').hidden);
  assert.match(await page.locator('#listenError').textContent(), /Bağlantı kurulu değil/);
  assert.equal(await page.locator('#listenErrPrimary').textContent(), 'Ayarları aç');
  await page.locator('#listenErrPrimary').click();
  await waitCalls(page, 'openSettings');
  assert.equal(await page.evaluate(() => window.__listenMock.cfgKey), '');

  await closeListen(page);
  await resetMock(page, { cfgKey: 'test-key' });
  await openListen(page);
  await page.evaluate(() => { window.__listenMock.askError = { kind: 'quota' }; });
  await page.locator('#listenTextToggle').click();
  await page.locator('#listenIn').fill('Kota sorusu');
  await page.locator('#listenSend').click();
  await page.waitForFunction(() => !document.querySelector('#listenError').hidden);
  assert.match(await page.locator('#listenError').textContent(), /Yapay zeka kotası doldu\. Bir süre sonra tekrar dene; acilse Ayarlar'dan bağlantını kontrol et\./);
  assert.equal(await page.locator('#listenErrPrimary').textContent(), 'Tekrar dene');
  assert.equal(await page.locator('#listenErrSecondary').textContent(), 'Ayarları aç');

  await closeListen(page);
  await resetMock(page, { askReply: 'Yazılı cevap', speakError: { kind: 'tts-quota' } });
  await openListen(page);
  await page.locator('#listenTextToggle').click();
  await page.locator('#listenIn').fill('TTS sorusu');
  await page.locator('#listenSend').click();
  await page.waitForFunction(() => !document.querySelector('#listenTtsNote').hidden);
  assert.equal(await page.locator('#listenTtsNoteText').textContent(), 'Ses üretilemedi (kota). Cevap yazılı gösteriliyor.');
  assert.match(await page.locator('#listenThread').textContent(), /Yazılı cevap/);
  await page.evaluate(() => { window.__listenMock.speakError = null; });
  const beforeRetry = await page.evaluate(() => window.__listenMock.speakCalls);
  await page.locator('#listenTtsRetry').click();
  await page.waitForFunction(c => window.__listenMock.speakCalls > c, beforeRetry);

  await closeListen(page);
  await resetMock(page);
  await openListen(page);
  await page.evaluate(() => { window.__listenMock.askError = { kind: 'offline' }; });
  await page.locator('#listenTextToggle').click();
  await page.locator('#listenIn').fill('Çevrimdışı sorusu');
  await page.locator('#listenSend').click();
  await page.waitForFunction(() => !document.querySelector('#listenError').hidden);
  assert.match(await page.locator('#listenError').textContent(), /İnternet bağlantısı yok\. Bağlanınca tekrar dene\./);
  assert.equal(await page.locator('#listenErrPrimary').textContent(), 'Tekrar dene');
});

test('menü: Sohbeti temizle 2 adım, ses seçici 30 satır ve seçim, hız 0,5–2,0 ve tabular-nums', async t => {
  const { page } = await setup(t);
  await openListen(page);
  await page.waitForSelector('.listenQ');
  await page.locator('#listenMore').click();
  await page.waitForFunction(() => !document.querySelector('#listenMenu').hidden);
  await page.locator('#listenClearRow').click();
  assert.equal(await page.locator('#listenClearConfirmBox').isVisible(), true);
  assert.equal(await page.locator('#listenClearCancel').textContent(), 'Vazgeç');
  assert.equal(await page.locator('#listenClearConfirm').textContent(), 'Temizle');
  await page.locator('#listenClearCancel').click();
  assert.equal(await page.locator('#listenClearConfirmBox').isHidden(), true);
  assert.equal(await page.locator('#listenClearRow').isVisible(), true);
  await page.locator('#listenClearRow').click();
  await page.locator('#listenClearConfirm').click();
  await page.waitForFunction(() => window.__listenMock.cleared >= 1);
  assert.equal(await page.locator('#listenThread').textContent(), '');
  assert.equal(await page.locator('#listenPersonName').textContent(), 'Anlatıcı');

  await page.locator('#listenMore').click();
  await page.locator('#listenVoiceRow').click();
  await page.waitForFunction(() => !document.querySelector('#listenVoicePicker').hidden);
  assert.equal(await page.locator('#listenVoiceList .listenVoiceRow').count(), 30);
  const selectedBefore = await page.locator('#listenVoiceList .listenVoiceRow[aria-selected="true"]').textContent();
  assert.match(selectedBefore, /Kore/);
  assert.match(selectedBefore, /Kadın/);
  assert.match(selectedBefore, /✓/);
  const voiceGenderCount = await page.evaluate(() => {
    const metas = [...document.querySelectorAll('#listenVoiceList .listenVoiceMeta')].map(el => el.textContent);
    return { total: metas.length, female: metas.filter(t => t.startsWith('Kadın')).length, male: metas.filter(t => t.startsWith('Erkek')).length };
  });
  assert.deepEqual(voiceGenderCount, { total: 30, female: 14, male: 16 });
  const fifth = page.locator('#listenVoiceList .listenVoiceRow').nth(5);
  const fifthName = await fifth.locator('span').first().textContent();
  await fifth.click();
  assert.equal(await page.evaluate(() => window.VarakListenHost.getPrefs().listenVoice), fifthName);
  assert.equal(await fifth.getAttribute('aria-selected'), 'true');
  assert.match(await fifth.textContent(), /✓/);
  await page.locator('#listenVoiceClose').click();
  await page.waitForFunction(() => document.querySelector('#listenVoicePicker').hidden);

  await page.locator('#listenMore').click();
  await page.locator('#listenSpeedRow').click();
  await page.waitForFunction(() => !document.querySelector('#listenSpeedPicker').hidden);
  assert.equal(await page.locator('#listenSpeedVal').textContent(), '1,0×');
  assert.equal(await page.locator('#listenSpeedVal').evaluate(el => getComputedStyle(el).fontVariantNumeric.includes('tabular-nums')), true);
  assert.deepEqual(await page.locator('#listenSpeedRange').evaluate(el => [el.min, el.max, el.step, el.value]), ['0.5', '2', '0.1', '1']);
  for (let i = 0; i < 6; i++) await page.locator('#listenSpeedMinus').click();
  assert.equal(await page.locator('#listenSpeedVal').textContent(), '0,5×');
  for (let i = 0; i < 20; i++) await page.locator('#listenSpeedPlus').click();
  assert.equal(await page.locator('#listenSpeedVal').textContent(), '2,0×');
  assert.equal(await page.evaluate(() => window.VarakListenHost.getPrefs().listenSpeed), 2);
  assert.equal(await page.locator('#listenSpeedRange').inputValue(), '2');
});

test('yazılı sohbet ve geçmiş: geçiş, boş durum, satıra dokunup açma ve devam etme', async t => {
  const { page } = await setup(t);
  await openListen(page);
  await page.waitForSelector('.listenQ');
  await page.locator('#listenTextToggle').click();
  assert.equal(await page.locator('#listenTextBar').isVisible(), true);
  assert.equal(await page.locator('#listenVoiceBar').isHidden(), true);
  assert.equal(await page.locator('#listenTextPane').isVisible(), true);
  assert.equal(await page.locator('#listenChatTab').getAttribute('aria-selected'), 'true');
  await page.locator('#listenHistTab').click();
  await page.waitForFunction(() => !document.querySelector('#listenHistEmpty').hidden);
  assert.equal(await page.locator('#listenHistEmpty').textContent(), 'Henüz kayıtlı sohbet yok. İlk sorunu sorduğunda burada görünür.');
  assert.ok((await page.locator('#listenHistSearch').boundingBox()).height >= 44);

  const thread = {
    id: 'book-1|narrator', bookId: 'book-1', characterId: 'narrator', characterName: 'Anlatıcı', createdAt: Date.now() - 1000, updatedAt: Date.now(),
    turns: [{ q: 'Eski soru', a: 'Eski cevap', n: 100, at: Date.now() }],
  };
  await page.evaluate(t => { window.__listenMock.threads = [t]; }, thread);
  await page.locator('#listenHistSearch').fill('');
  await page.locator('#listenHistTab').click();
  await page.locator('#listenChatTab').click();
  await page.locator('#listenHistTab').click();
  await page.waitForSelector('#listenHistList .listenHistRow');
  await page.locator('#listenHistList .listenHistRow').first().click();
  assert.match(await page.locator('#listenThread').textContent(), /Eski cevap/);
  assert.equal(await page.locator('#listenHistContinue').isVisible(), true);
  assert.equal(await page.locator('#listenHistContinue').textContent(), 'Bu sohbete devam et');
  assert.ok((await page.locator('#listenHistContinue').boundingBox()).height >= 44);
  await page.locator('#listenHistContinue').click();
  assert.equal(await page.locator('#listenHistPane').isHidden(), true);
  assert.equal(await page.locator('#listenChatTab').getAttribute('aria-selected'), 'true');
});

test('odak tuzağı ve Esc: alt sayfa → kişi listesi → sheet sırası, kapanışta #footListen odağı', async t => {
  const { page } = await setup(t);
  await openListen(page);
  await page.waitForSelector('.listenQ');
  assert.equal(await page.evaluate(() => !!document.activeElement && document.querySelector('#mListen').contains(document.activeElement)), true);
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.querySelector('#mListen').contains(document.activeElement)), true, 'Tab döngüsü #mListen dışına kaçmamalı');
  }
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => document.querySelector('#mListen').contains(document.activeElement)), true, 'Shift+Tab döngüsü dışarı kaçmamalı');
  }
  await page.locator('#listenMore').click();
  await page.waitForFunction(() => !document.querySelector('#listenMenu').hidden);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#listenMenu').hidden);
  assert.equal(await page.locator('#mListen').isVisible(), true);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'listenMore');

  await page.locator('#listenPerson').click();
  await page.waitForFunction(() => !document.querySelector('#listenCastSheet').hidden);
  await page.waitForTimeout(30);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#listenCastSheet').hidden);
  assert.equal(await page.locator('#mListen').isVisible(), true);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'listenPerson');

  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#mListen').hidden);
  assert.equal(await page.evaluate(() => document.body.classList.contains('listenSheetOpen')), false);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'footListen');
});

test("Varak'a Sor dokunulmamıştır: #footAsk çalışır kuralı korunur, Dinle açıkken görünür kalır", async t => {
  const { page } = await setup(t);
  const initial = await page.evaluate(() => ({
    askVisible: getComputedStyle(document.querySelector('#footAsk')).display !== 'none',
    listenVisible: getComputedStyle(document.querySelector('#footListen')).display !== 'none',
    mAskHidden: document.querySelector('#mAsk').hidden,
  }));
  assert.equal(initial.askVisible, true);
  assert.equal(initial.listenVisible, true);
  assert.equal(initial.mAskHidden, true);
  await page.locator('#footAsk').click();
  const afterAsk = await page.evaluate(() => ({
    mAskHidden: document.querySelector('#mAsk').hidden,
    askSheetOpen: document.body.classList.contains('askSheetOpen'),
    listenVisible: getComputedStyle(document.querySelector('#footListen')).display !== 'none',
  }));
  assert.equal(afterAsk.mAskHidden, true, '#mAsk gizli kalmalı (mevcut davranış bozulmaz)');
  assert.equal(afterAsk.askSheetOpen, false);
  assert.equal(afterAsk.listenVisible, true);

  await openListen(page);
  const during = await page.evaluate(() => {
    const ask = document.querySelector('#footAsk');
    const listen = document.querySelector('#footListen');
    return {
      askDisplay: getComputedStyle(ask).display,
      askBox: ask.getBoundingClientRect().width,
      listenDisplay: getComputedStyle(listen).display,
      mAskHidden: document.querySelector('#mAsk').hidden,
      listenSheetOpen: document.body.classList.contains('listenSheetOpen'),
      askSheetOpen: document.body.classList.contains('askSheetOpen'),
    };
  });
  assert.notEqual(during.askDisplay, 'none', '#footAsk, Dinle açıkken de görünür kalmalı');
  assert.ok(during.askBox >= 44);
  assert.equal(during.listenDisplay, 'none', '#footListen, kendi sheet’i açıkken gizlenir');
  assert.equal(during.mAskHidden, true);
  assert.equal(during.listenSheetOpen, true);
  assert.equal(during.askSheetOpen, false);
});

test('uçtan uca entegrasyon: gerçek listen-core + listen-io + listen.js + settings-core + ask-core birlikte hatasız çalışır', async t => {
  const server = await serveVarak(ROOT, {
    transform(name, data) {
      if (name !== 'index.html') return data;
      // Gerçek settings-core, ask-registry, ask-core, listen-core, listen-io ve listen.js birlikte yüklensin.
      const keep = new Set(['settings-core.js', 'ask-registry.js', 'ask-core.js', 'listen-core.js', 'listen-io.js', 'listen.js']);
      return data.toString().replace(/<script\b[^>]*src="([^"?]+)(?:\?[^"]*)?"[^>]*><\/script>\s*/g, (m, src) => keep.has(src) ? m : '');
    },
  });
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 360, height: 720 } });
  await context.addInitScript(() => {
    const bookText = '"Gel," dedi Ayşe bahçeden.\n'.repeat(12);
    const threads = new Map();
    let prefs = { listenVoice: 'Kore', listenSpeed: 1, listenHaptic: true, listenAutoListen: false };
    let currentCfi = '0:0:' + bookText.length;
    const micListeners = [];
    const fetchLog = [];
    const playedAudios = [];
    window.__e2e = { threads, fetchLog, playedAudios, setCfi: c => { currentCfi = c; }, getPrefs: () => prefs };

    const reader = {
      sectionLinear: i => i === 0,
      cfiSectionIndex: cfi => Number(String(cfi).split(':')[0]),
      resolveHref: href => ({ index: Number(href), anchor: null }),
      async askSection() {
        return {
          text: bookText,
          offsetOfCfi: (cfi, atEnd) => Number(String(cfi).split(':')[atEnd ? 2 : 1]),
          offsetOfAnchor: () => 0,
        };
      },
    };
    window.VarakAskHost = {
      getFv: () => reader,
      getCur: () => ({ id: 'book-e2e', title: 'Bahçe Romanı' }),
      getView: () => ({ cfi: currentCfi }),
      getToc: () => [{ href: '0', label: 'Bölüm 1' }],
      getLocation: () => ({ cfi: currentCfi, pct: 0.4 }),
      noteSection: () => -1,
      cfg: () => ({ provider: 'gemini', key: 'e2e-key', base: '', model: '', warn: false }),
    };
    window.VarakListenHost = {
      ...window.VarakAskHost,
      openModal: sel => { const n = document.querySelector(sel); if (n) n.hidden = false; },
      hideModal: sel => { const n = document.querySelector(sel); if (n) n.hidden = true; },
      toast: () => {},
      openSettings: () => {},
      getPrefs: () => ({ ...prefs }),
      setPrefs: patch => {
        prefs = { ...prefs, ...patch };
        localStorage.setItem('varak.prefs', JSON.stringify(prefs));
      },
      listThreads: async bookId => [...threads.values()].filter(r => r.bookId === bookId),
      getThread: async id => threads.get(id) || null,
      saveThread: async rec => { threads.set(rec.id, rec); return true; },
      deleteThread: async id => threads.delete(id),
      clearBookThreads: async () => { threads.clear(); return true; },
    };
    window.VarakTts = { getKeys: async () => ({ key1: 'tts-key-1', key2: '' }) };
    window.VarakListenMic = {
      addEventListener: (_, fn) => micListeners.push(fn),
      postMessage(raw) {
        const msg = JSON.parse(raw);
        if (msg.op === 'start') {
          setTimeout(() => micListeners.forEach(fn => fn({ data: JSON.stringify({ id: msg.id, type: 'partial', text: 'Ayşe bahçede' }) })), 20);
          setTimeout(() => micListeners.forEach(fn => fn({ data: JSON.stringify({ id: msg.id, type: 'result', text: 'Ayşe bahçede ne gördü?' }) })), 90);
        } else if (msg.op === 'stop') {
          setTimeout(() => micListeners.forEach(fn => fn({ data: JSON.stringify({ id: msg.id, type: 'result', text: 'Ayşe bahçede ne gördü?' }) })), 20);
        }
      },
    };
    class FakeAudio {
      constructor(url) { this.url = url; this.playbackRate = 1; playedAudios.push(this); }
      async play() {
        setTimeout(() => { if (this.onended) this.onended(); }, 40);
      }
      pause() {}
    }
    window.Audio = FakeAudio;
    const origFetch = window.fetch.bind(window);
    window.fetch = async (url, options = {}) => {
      const u = String(url);
      if (!u.includes('generativelanguage.googleapis.com')) return origFetch(url, options);
      const body = JSON.parse(options.body || '{}');
      fetchLog.push({ url: u, body });
      if (body.generationConfig?.speechConfig) {
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/l16', data: 'AAAAAA==' } }] } }] }), { status: 200 });
      }
      const prompt = JSON.stringify(body);
      if (/soru yaz/.test(prompt)) {
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ questions: ['Bahçede kim vardı?', 'Ayşe neden çağırdı?', 'Sonra ne oldu?', 'Kapı neden açıktı?', 'Anahtar kime aitti?'] }) }] } }] }), { status: 200 });
      }
      if (body.generationConfig?.responseMimeType === 'application/json') {
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ list: [{ name: 'Ayşe', greet: 'Bahçeye hoş geldin.', gender: 'f' }] }) }] } }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Bahçede eski bir anahtar gördüm.' }] } }] }), { status: 200 });
    };
  });
  t.after(() => context.close());
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  page.setDefaultTimeout(6000);
  await page.goto(server.url);
  await page.evaluate(() => document.body.classList.add('hasBook'));

  // 1. Açılış, gerçek hazır sorular ve önbellekli Anlatıcı sesli karşılaması
  await page.locator('#footListen').click();
  await page.waitForSelector('.listenQ');
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Hazır');

  // 2. Gerçek hız ve ses tercihi (VarakListenHost.setPrefs -> varak.prefs)
  await page.locator('#listenMore').click();
  await page.locator('#listenSpeedRow').click();
  await page.locator('#listenSpeedPlus').click();
  await page.locator('#listenSpeedPlus').click();
  assert.equal(await page.evaluate(() => window.__e2e.getPrefs().listenSpeed), 1.2);
  await page.locator('#listenSpeedClose').click();

  // 3. Gerçek kişi listesi (parseCast + pickCast + getCharacterStyle) ve sesli karakter karşılaması (gidip gelince önbellekten 0 API)
  await page.locator('#listenPerson').click();
  await page.waitForSelector('#listenCastList .listenCastRow:not(.listenCastNarrator)');
  const ayseRow = page.locator('#listenCastList .listenCastRow', { hasText: 'Ayşe' });
  await ayseRow.click();
  await page.waitForSelector('.listenQ');
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Hazır');
  assert.equal(await page.locator('#listenPersonName').textContent(), 'Ayşe');
  assert.equal(await page.locator('#listenGreet').textContent(), 'Bahçeye hoş geldin.');
  const spIdx = await page.locator('.listenSheet').getAttribute('data-sp');
  assert.ok(Number(spIdx) >= 1 && Number(spIdx) <= 7, `karakter küre rengi 1..7 olmalı: ${spIdx}`);

  const ttsBeforeRevisit = await page.evaluate(() => window.__e2e.fetchLog.filter(r => r.body.generationConfig?.speechConfig).length);
  await page.locator('#listenPerson').click();
  await page.locator('#listenCastList .listenCastNarrator').click();
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Hazır');
  await page.locator('#listenPerson').click();
  await page.locator('#listenCastList .listenCastRow', { hasText: 'Ayşe' }).click();
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Hazır');
  const ttsAfterRevisit = await page.evaluate(() => window.__e2e.fetchLog.filter(r => r.body.generationConfig?.speechConfig).length);
  assert.equal(ttsAfterRevisit, ttsBeforeRevisit, 'aynı kişi karşılaması önbellekten 0 ek API çağrısı ile çalmalı');

  // 4. Tek-dokunuş küre (otomatik sessizlik algılama) -> sesli ara tepki -> askCharacter -> saveThread(n=readLen) -> canlı metin + speakText
  await page.locator('#listenOrb').click();
  await page.waitForFunction(() => document.querySelector('#listenThread').textContent.includes('Bahçede eski bir anahtar gördüm.'));
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'idle');

  const check = await page.evaluate(() => {
    const saved = [...window.__e2e.threads.values()].find(t => t.characterId === 'c:ayşe');
    const ttsReqs = window.__e2e.fetchLog.filter(r => r.body.generationConfig?.speechConfig);
    const replyTts = ttsReqs.find(r => r.body.contents?.[0]?.parts?.[0]?.text?.includes('anahtar'));
    const expectedStyle = window.VarakListenCore.getCharacterStyle('book-e2e', 'c:ayşe', { gender: 'f' });
    const isFemale = window.VarakListenCore.FEMALE_VOICES.includes(expectedStyle.voice);
    const words = [...document.querySelectorAll('.listenLive .listenWord')];
    return {
      saved,
      audioCount: window.__e2e.playedAudios.length,
      lastRate: window.__e2e.playedAudios.at(-1)?.playbackRate,
      ttsVoice: replyTts?.body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,
      expectedVoice: expectedStyle.voice,
      isFemale,
      wordCount: words.length,
      spokenCount: words.filter(w => w.dataset.spoken === 'true').length,
    };
  });
  assert.ok(check.saved && check.saved.characterId === 'c:ayşe', 'sohbet canonical characterId ile kaydedilmeli');
  assert.equal(check.saved.turns.length, 1);
  assert.ok(check.saved.turns[0].n > 0, `turda spoiler koruması için readLen (n) saklanmalı: ${JSON.stringify(check.saved.turns[0])}`);
  assert.ok(check.audioCount >= 3, 'karşılamalar ve ana yanıt oynatılmalı');
  assert.equal(check.lastRate, 1.2, 'VarakListenHost.setPrefs hızı TTS oynatmaya geçmeli');
  assert.equal(check.ttsVoice, check.expectedVoice, 'karakterin deterministik kadın sesi kullanılmalı');
  assert.equal(check.isFemale, true, 'kadın karaktere kadın sesi atanmalı');
  assert.ok(check.wordCount >= 5 && check.spokenCount === check.wordCount, 'canlı metin kelimeleri konuşma sonunda tamamen parlak olmalı');

  // 5. Spoiler koruması: daha ileride (n=90000) kayıtlı tur geçmiş aramada gizlenir
  await page.evaluate(() => {
    const rec = [...window.__e2e.threads.values()].find(t => t.characterId === 'c:ayşe');
    rec.turns.push({ q: 'Finalde ne oldu?', a: 'Gizli final sırrı.', n: 90000, at: Date.now() });
  });
  await page.locator('#listenTextToggle').click();
  await page.locator('#listenHistTab').click();
  await page.locator('#listenHistSearch').fill('Gizli final');
  await page.waitForFunction(() => !document.querySelector('#listenHistEmpty').hidden);
  assert.equal(await page.locator('#listenHistList .listenHistRow').count(), 0, 'okunan yerin ilerisindeki tur geçmiş aramada çıkmamalı');

  // 6. Kapatma ve sıfır çalışma zamanı hatası
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#mListen').hidden);
  assert.deepEqual(pageErrors, [], `Entegrasyonda çalışma zamanı hatası olmamalı: ${pageErrors.join('; ')}`);
});

test('ileri atlama onayı: 86. bölümde Buradan devam et kartı, 320/360/430 taşmasız >=44px, Kayıtlı yerde kal, onay sonrası yenileme ve geri dönüş', async t => {
  const { page } = await setup(t, { width: 320, height: 700 });
  await page.evaluate(() => {
    window.__jumpState = { confirmed: false, mode: 'kunye', chapter: '86', s: 88, o: 1200, pct: 0.72 };
    window.__listenMock.collectCustom = async () => {
      const st = window.__jumpState;
      if (st.mode === 'linear') {
        return { bookId: 'book-1', readLen: 5000, text: 'Bölüm 2 doğrusal metin.', chapter: '2', pct: 0.05, clipped: false };
      }
      if (st.mode === 'back20') {
        return { bookId: 'book-1', readLen: 15000, text: 'Bölüm 20 metni.', chapter: '20', pct: 0.22, clipped: false };
      }
      if (st.confirmed) {
        return { bookId: 'book-1', readLen: 68000, text: 'Bölüm 86: Maximilian Kohler ve Langdon.', chapter: '86', pct: 0.72, clipped: false };
      }
      if (st.mode === 'cover') {
        const err = new Error('Burada henüz okunmuş metin yok.');
        err.code = 'no-text';
        err.jump = { bookId: 'book-1', s: st.s, o: st.o, chapter: st.chapter, pct: st.pct, savedChapter: '' };
        throw err;
      }
      return {
        bookId: 'book-1', readLen: 350, text: 'Orijinal adı ve yayın hakları künye metni.', chapter: 'Künye', pct: 0.01, clipped: true,
        jump: { bookId: 'book-1', s: st.s, o: st.o, chapter: st.chapter, pct: st.pct, savedChapter: 'Künye' },
      };
    };
    window.__listenMock.confirmJumpCustom = async jump => {
      window.__jumpState.confirmed = true;
      return { bookId: 'book-1', readLen: 68000, text: 'Bölüm 86: Maximilian Kohler ve Langdon.', chapter: jump.chapter, pct: jump.pct, clipped: false };
    };
    window.__listenMock.fetchQuestionsCustom = async q => {
      if (q && q.context && q.context.chapter === '86') {
        return { questions: ['Maximilian Kohler neden Langdon ile yüzleşti?', 'Vatikan arşivindeki ipucu neyi açığa çıkardı?'], context: q.context };
      }
      return { questions: ['Kitabın orijinal adı nedir?', 'Kapak düzenini kim yapmıştır?'], context: q.context };
    };
    window.__listenMock.cast = ['Maximilian Kohler', 'Robert Langdon'];
  });

  // 1. Yeni kitapta 86. bölüme atlama: onay kartı soru listesinin üstünde görünür, 320/360/430 px taşma yok, düğmeler >=44 px
  await openListen(page);
  await page.waitForSelector('#listenJumpCard:not([hidden])');
  await page.waitForSelector('.listenQ');
  const cardText = await page.locator('#listenJumpText').textContent();
  assert.match(cardText, /86/);
  assert.match(cardText, /%72/);
  const layoutOrder = await page.evaluate(() => {
    const card = document.querySelector('#listenJumpCard').getBoundingClientRect();
    const qs = document.querySelector('#listenQuestions').getBoundingClientRect();
    return { cardBottom: card.bottom, qsTop: qs.top };
  });
  assert.ok(layoutOrder.cardBottom <= layoutOrder.qsTop + 2, 'onay kartı soru listesinin üstünde olmalı');

  for (const width of [320, 360, 430]) {
    await page.setViewportSize({ width, height: 700 });
    const metrics = await page.evaluate(() => {
      const sheet = document.querySelector('#mListen .listenSheet');
      const ok = document.querySelector('#listenJumpConfirm').getBoundingClientRect();
      const stay = document.querySelector('#listenJumpStay').getBoundingClientRect();
      const card = document.querySelector('#listenJumpCard').getBoundingClientRect();
      return {
        overflow: sheet.scrollWidth > sheet.clientWidth + 1,
        cardOverflow: card.right > window.innerWidth + 1,
        okH: ok.height, okW: ok.width, stayH: stay.height, stayW: stay.width,
      };
    });
    assert.equal(metrics.overflow, false, `${width}px'te sheet yatay taşmamalı`);
    assert.equal(metrics.cardOverflow, false, `${width}px'te onay kartı yatay taşmamalı`);
    assert.ok(metrics.okH >= 44 && metrics.okW >= 44 && metrics.stayH >= 44 && metrics.stayW >= 44, `${width}px'te düğmeler >=44px olmalı: ${JSON.stringify(metrics)}`);
  }

  // 2. "Kayıtlı yerde kal": sınır ilerlemez, kart kapanır ve aynı konumda tekrar açınca rahatsız etmez
  await page.locator('#listenJumpStay').click();
  assert.equal(await page.locator('#listenJumpCard').isHidden(), true);
  assert.equal(await page.evaluate(() => window.__jumpState.confirmed), false);
  await page.locator('#listenClose').click();
  await openListen(page);
  await page.waitForSelector('.listenQ');
  assert.equal(await page.locator('#listenJumpCard').isHidden(), true, 'aynı konumda Kayıtlı yerde kal seçimi korunmalı');

  // 3. Farklı bir ileri konuma geçince kart yeniden görünür; "Buradan devam et" ile 86. bölüm soruları + cast yenilenir
  await page.locator('#listenClose').click();
  await page.evaluate(() => { window.__jumpState.o = 1500; window.__listenMock.castCalls = 0; });
  await openListen(page);
  await page.waitForSelector('#listenJumpCard:not([hidden])');
  await page.locator('#listenJumpConfirm').click();
  await page.waitForFunction(() => document.querySelector('#listenJumpCard').hidden === true);
  await page.waitForFunction(() => document.querySelector('#listenQuestions').textContent.includes('Maximilian Kohler'));
  const qsAfter = await page.locator('#listenQuestions').textContent();
  assert.doesNotMatch(qsAfter, /orijinal adı|Kapak düzeni/, 'künye soruları onay sonrası temizlenmeli');
  assert.ok(await page.evaluate(() => window.__listenMock.castCalls >= 1), 'onay sonrası cast yenilenmeli');
  await page.locator('#listenPerson').click();
  await page.waitForSelector('#listenCastList .listenCastRow:not(.listenCastNarrator)');
  assert.match(await page.locator('#listenCastList').textContent(), /Maximilian Kohler/);
  await page.locator('#listenCastClose').click();

  // 4. Tekrar açılışta 86. bölüm korunur, kart tekrar çıkmaz
  await page.locator('#listenClose').click();
  await openListen(page);
  await page.waitForFunction(() => document.querySelector('#listenQuestions').textContent.includes('Maximilian Kohler'));
  assert.equal(await page.locator('#listenJumpCard').isHidden(), true);

  // 5. 20. bölüme geri dönüş ve normal doğrusal okuma: onay kartı çıkmaz
  await page.locator('#listenClose').click();
  await page.evaluate(() => { window.__jumpState.mode = 'back20'; });
  await openListen(page);
  await page.waitForSelector('.listenQ');
  assert.equal(await page.locator('#listenJumpCard').isHidden(), true);

  await page.locator('#listenClose').click();
  await page.evaluate(() => { window.__jumpState.mode = 'linear'; });
  await openListen(page);
  await page.waitForSelector('.listenQ');
  assert.equal(await page.locator('#listenJumpCard').isHidden(), true);

  // 6. Kapak (<200 karakter, no-text + jump): bloke hata ekranı yerine onay kartı açılır ve onaylayınca 86 açılır
  await page.locator('#listenClose').click();
  await page.evaluate(() => { window.__jumpState = { confirmed: false, mode: 'cover', chapter: '86', s: 88, o: 2200, pct: 0.72 }; });
  await openListen(page);
  await page.waitForSelector('#listenJumpCard:not([hidden])');
  assert.equal(await page.locator('#listenError').isHidden(), true);
  await page.locator('#listenJumpConfirm').click();
  await page.waitForFunction(() => document.querySelector('#listenQuestions').textContent.includes('Maximilian Kohler'));
  assert.equal(await page.locator('#listenJumpCard').isHidden(), true);
});

test('v107.01 regresyon: selectWho tekil fetchQuestions çağırır, cast qs yedeği devreye girer ve güvenli Türkçe hata mesajı gösterilir', async t => {
  const { page } = await setup(t);
  await page.evaluate(() => {
    window.__qCallsByWho = {};
    window.__listenMock.cast = [
      { id: 'c:vittoria-vetra', name: 'Vittoria Vetra', greet: 'Babamın anısını savunuyorum.', gender: 'f', qs: ['Antimadde silindiri ne kadar dayanır?', 'Langdon ile neden Roma yoluna çıktın?'] },
      { id: 'c:carlo-ventresca', name: 'Carlo Ventresca', greet: 'Kilisenin zor anında görevimi yapıyorum.', gender: 'm', qs: [] },
    ];
    window.__listenMock.fetchQuestionsCustom = async q => {
      const id = q && q.character ? q.character.id : 'narrator';
      window.__qCallsByWho[id] = (window.__qCallsByWho[id] || 0) + 1;
      if (id === 'c:vittoria-vetra') {
        const err = new Error('Sorular hazırlanamadı. Tekrar dene.');
        err.code = 'network';
        throw err;
      }
      if (id === 'c:carlo-ventresca') {
        if (window.__carloRawErr) {
          const err = new Error('{"error":{"code":503}}\n  at fetch (/app.js:1:1)');
          err.code = 'network';
          throw err;
        }
        const err = new Error('Google şu an çok yoğun. Biraz sonra tekrar dene.');
        err.code = 'network';
        throw err;
      }
      return { questions: ['Vatikan arşivinde ne bulundu?', 'Kohler neden aradı?'] };
    };
  });

  await openListen(page);
  await page.waitForSelector('.listenQ');

  // 1. Vittoria Vetra seçilince fetchQuestions TAM 1 kez çağrılır; hata verince cast qs yedeği 0 ek API ile görünür
  await page.locator('#listenPerson').click();
  await page.waitForSelector('#listenCastList .listenCastRow:not(.listenCastNarrator)');
  await page.locator('#listenCastList .listenCastRow', { hasText: 'Vittoria Vetra' }).click();
  await page.waitForFunction(() => document.querySelector('#listenQuestions').textContent.includes('Antimadde silindiri ne kadar dayanır?'));
  assert.equal(await page.evaluate(() => window.__qCallsByWho['c:vittoria-vetra']), 1, 'selectWho sırasında fetchQuestions tam 1 kez çağrılmalı (çift istek olmamalı)');
  assert.equal(await page.locator('.listenQNote').count(), 0, 'cast qs yedeği varken hata mesajı gösterilmemeli');

  // 2. Carlo Ventresca (qs boş) seçilince fetchQuestions TAM 1 kez çağrılır ve güvenli Türkçe hata mesajı gösterilir
  await page.locator('#listenPerson').click();
  await page.locator('#listenCastList .listenCastRow', { hasText: 'Carlo Ventresca' }).click();
  await page.waitForSelector('.listenQNote');
  assert.equal(await page.evaluate(() => window.__qCallsByWho['c:carlo-ventresca']), 1, 'Carlo Ventresca için de fetchQuestions tam 1 kez çağrılmalı');
  assert.match(await page.locator('.listenQNote').textContent(), /Google şu an çok yoğun/);

  // 3. Ham JSON/stacktrace içeren hata mesajı asla ekrana sızmaz, güvenli "Sorular yüklenemedi." yedeğine düşer
  await page.evaluate(() => { window.__carloRawErr = true; });
  await page.locator('.listenQNote button').click();
  await page.waitForFunction(() => document.querySelector('.listenQNote')?.textContent.includes('Sorular yüklenemedi.'));
  assert.doesNotMatch(await page.locator('.listenQNote').textContent(), /\{|error|app\.js/);
});

test('v107.02: hibrit STT audio modu (Dinliyorum… -> rms -> Çözümleniyor… -> gönderim), Çözümleniyor iptali, çevrimdışı device yedeği ve #listenMenu Ses algılama (320/360/430 px)', async t => {
  const server = await serveVarak(ROOT, {
    transform(name, data) {
      if (name !== 'index.html') return data;
      const keep = new Set(['settings-core.js', 'ask-registry.js', 'ask-core.js', 'listen-core.js', 'listen-io.js', 'listen.js']);
      return data.toString().replace(/<script\b[^>]*src="([^"?]+)(?:\?[^"]*)?"[^>]*><\/script>\s*/g, (m, src) => keep.has(src) ? m : '');
    },
  });
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 320, height: 700 } });
  await context.addInitScript(() => {
    const bookText = 'Robert Langdon ve Vittoria Vetra Vatikan arşivinde ipuçlarını inceledi.\n'.repeat(12);
    const threads = new Map();
    let prefs = { listenVoice: 'Kore', listenSpeed: 1, listenSttMode: 'auto', listenHaptic: true, listenAutoListen: false };
    let online = true;
    let keys = { key1: 'ai-studio-key-1', key2: '' };
    let holdStt = false;
    let releaseStt = null;
    const micListeners = [];
    const micSent = [];
    const toasts = [];
    window.__sttTest = {
      micSent, toasts,
      emitMic: msg => micListeners.forEach(fn => fn({ data: JSON.stringify(msg) })),
      setOnline: v => { online = v; },
      setKeys: k => { keys = k; },
      setHoldStt: v => { holdStt = v; },
      releaseStt: () => { if (releaseStt) { const r = releaseStt; releaseStt = null; r(); } },
      getPrefs: () => ({ ...prefs }),
    };
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
    const reader = {
      sectionLinear: i => i === 0,
      cfiSectionIndex: () => 0,
      resolveHref: () => ({ index: 0, anchor: null }),
      async askSection() {
        return { text: bookText, offsetOfCfi: (_, end) => (end ? bookText.length : 0), offsetOfAnchor: () => 0 };
      },
    };
    window.VarakAskHost = {
      getFv: () => reader,
      getCur: () => ({ id: 'melekler', title: 'Melekler ve Şeytanlar' }),
      getView: () => ({ cfi: '0:0:' + bookText.length }),
      getToc: () => [{ href: '0', label: '86' }],
      getLocation: () => ({ cfi: '0:0:' + bookText.length, pct: 0.72 }),
      noteSection: () => -1,
      cfg: () => ({ provider: 'gemini', key: 'ask-key', base: '', model: '', warn: false }),
    };
    window.VarakListenHost = {
      ...window.VarakAskHost,
      openModal: sel => { const n = document.querySelector(sel); if (n) n.hidden = false; },
      hideModal: sel => { const n = document.querySelector(sel); if (n) n.hidden = true; },
      toast: msg => toasts.push(msg),
      openSettings: () => {},
      getPrefs: () => ({ ...prefs }),
      setPrefs: patch => { prefs = { ...prefs, ...patch }; localStorage.setItem('varak.prefs', JSON.stringify(prefs)); },
      listThreads: async () => [...threads.values()],
      getThread: async id => threads.get(id) || null,
      saveThread: async rec => { threads.set(rec.id, rec); return true; },
      deleteThread: async id => threads.delete(id),
      clearBookThreads: async () => { threads.clear(); return true; },
    };
    window.VarakTts = { getKeys: async () => keys, getKeysSync: () => keys };
    window.VarakListenMic = {
      addEventListener: (_, fn) => micListeners.push(fn),
      postMessage(raw) { micSent.push(JSON.parse(raw)); },
    };
    class FakeAudio {
      constructor() { this.playbackRate = 1; }
      async play() { setTimeout(() => { if (this.onended) this.onended(); }, 25); }
      pause() {}
    }
    window.Audio = FakeAudio;
    const origFetch = window.fetch.bind(window);
    window.fetch = async (url, options = {}) => {
      const u = String(url);
      if (!u.includes('generativelanguage.googleapis.com')) return origFetch(url, options);
      const body = JSON.parse(options.body || '{}');
      if (body.generationConfig?.speechConfig) {
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/l16', data: 'AAAAAA==' } }] } }] }), { status: 200 });
      }
      if (body.contents?.[0]?.parts?.[0]?.inlineData?.mimeType === 'audio/wav') {
        if (holdStt) {
          await new Promise((resolve, reject) => {
            releaseStt = resolve;
            options.signal?.addEventListener('abort', () => reject(new DOMException('İptal', 'AbortError')), { once: true });
          });
        }
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Vetra ile aran nasıl?' }] } }] }), { status: 200 });
      }
      const prompt = JSON.stringify(body);
      if (/soru yaz/.test(prompt)) {
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ questions: ['Vatikan arşivinde ne var?', 'Langdon ne buldu?', 'Vetra ne saklıyor?'] }) }] } }] }), { status: 200 });
      }
      if (body.generationConfig?.responseMimeType === 'application/json') {
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ list: [{ name: 'Robert Langdon', aliases: ['Langdon'], lead: true, gender: 'm', greet: 'Merhaba, ben Robert Langdon.' }, { name: 'Vittoria Vetra', aliases: ['Vetra'], gender: 'f', greet: 'Merhaba.' }] }) }] } }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Vittoria ile aramız oldukça iyi, birlikte çalışıyoruz.' }] } }] }), { status: 200 });
    };
  });
  t.after(() => context.close());
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  page.setDefaultTimeout(6000);
  await page.goto(server.url);
  await page.evaluate(() => document.body.classList.add('hasBook'));

  await page.locator('#footListen').click();
  await page.waitForSelector('.listenQ');
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Hazır');

  // 1. Audio modu: Dinliyorum… -> rms (--mic-level) -> Çözümleniyor… -> Gemini STT -> mesaj gönderimi
  await page.evaluate(() => window.__sttTest.setHoldStt(true));
  await page.locator('#listenOrb').click();
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Dinliyorum…');
  const start1 = await page.evaluate(() => window.__sttTest.micSent.at(-1));
  assert.equal(start1.mode, 'audio');
  await page.evaluate(id => window.__sttTest.emitMic({ id, type: 'rms', level: 0.65 }), start1.id);
  const micLevel = await page.evaluate(() => ({
    level: document.querySelector('#listenOrb').style.getPropertyValue('--mic-level'),
    audioFlag: document.querySelector('#listenOrb').dataset.audio,
  }));
  assert.equal(micLevel.audioFlag, 'true');
  assert.ok(Number(micLevel.level) > 0.5, `--mic-level güncellenmeli: ${JSON.stringify(micLevel)}`);

  await page.evaluate(id => window.__sttTest.emitMic({ id, type: 'audio', mimeType: 'audio/wav', data: 'UklGRg==' }), start1.id);
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Çözümleniyor…');
  assert.equal(await page.locator('#listenOrb').getAttribute('aria-label'), 'Çözümleniyor, iptal etmek için dokun');

  await page.evaluate(() => window.__sttTest.releaseStt());
  await page.waitForFunction(() => document.querySelector('#listenThread').textContent.includes('Vetra ile aran nasıl?'));
  await page.waitForFunction(() => document.querySelector('#listenThread').textContent.includes('Vittoria ile aramız oldukça iyi'));
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Hazır');

  // 2. Çözümleniyor… sırasında iptal -> AbortController iptal eder ve Hazır'a döner
  await page.evaluate(() => window.__sttTest.setHoldStt(true));
  await page.locator('#listenOrb').click();
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Dinliyorum…');
  const start2 = await page.evaluate(() => window.__sttTest.micSent.at(-1));
  await page.evaluate(id => window.__sttTest.emitMic({ id, type: 'audio', mimeType: 'audio/wav', data: 'UklGRg==' }), start2.id);
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Çözümleniyor…');
  await page.locator('#listenOrb').click();
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Hazır');
  assert.equal(await page.locator('#listenOrbHint').textContent(), 'Konuşmak için küreye dokun');

  // 3. Anahtarsız veya çevrimdışıyken device yedeğine geçer
  await page.evaluate(() => { window.__sttTest.setHoldStt(false); window.__sttTest.setKeys({ key1: '', key2: '' }); });
  await page.locator('#listenOrb').click();
  await page.waitForFunction(() => window.__sttTest.micSent.at(-1)?.mode === 'device');
  const start3 = await page.evaluate(() => window.__sttTest.micSent.at(-1));
  assert.equal(start3.mode, 'device');
  await page.evaluate(id => window.__sttTest.emitMic({ id, type: 'error', code: 'cancelled' }), start3.id);
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Hazır');

  // 4. #listenMenu "Ses algılama" seçimi (Akıllı / Telefon) + 320/360/430 px taşma ve >=44 px kontrolü
  await page.evaluate(() => window.__sttTest.setKeys({ key1: 'ai-studio-key-1', key2: '' }));
  await page.locator('#listenMore').click();
  await page.waitForFunction(() => !document.querySelector('#listenMenu').hidden);
  assert.equal(await page.locator('#listenSttAuto').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#listenSttDevice').getAttribute('aria-pressed'), 'false');

  for (const width of [320, 360, 430]) {
    await page.setViewportSize({ width, height: 700 });
    const m = await page.evaluate(() => {
      const menu = document.querySelector('#listenMenu');
      const a = document.querySelector('#listenSttAuto').getBoundingClientRect();
      const d = document.querySelector('#listenSttDevice').getBoundingClientRect();
      return {
        overflow: menu.scrollWidth > menu.clientWidth + 1,
        aH: a.height, aW: a.width, dH: d.height, dW: d.width,
      };
    });
    assert.equal(m.overflow, false, `${width}px'te #listenMenu yatay taşmamalı`);
    assert.ok(m.aH >= 44 && m.aW >= 44 && m.dH >= 44 && m.dW >= 44, `${width}px'te Ses algılama düğmeleri >=44px olmalı: ${JSON.stringify(m)}`);
  }

  await page.locator('#listenSttDevice').click();
  assert.equal(await page.locator('#listenSttDevice').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#listenSttAuto').getAttribute('aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => window.__sttTest.getPrefs().listenSttMode), 'device');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#listenMenu').hidden);

  // Telefon modu seçiliyken anahtar olsa bile device modu açılır
  await page.locator('#listenOrb').click();
  await page.waitForFunction(() => window.__sttTest.micSent.at(-1)?.id > 0);
  const start4 = await page.evaluate(() => window.__sttTest.micSent.at(-1));
  assert.equal(start4.mode, 'device');
  await page.evaluate(id => window.__sttTest.emitMic({ id, type: 'error', code: 'cancelled' }), start4.id);

  assert.deepEqual(pageErrors, [], `Çalışma zamanı hatası olmamalı: ${pageErrors.join('; ')}`);
});

test('v107.03: temiz açılış + geçmiş koruması + oturum içi kişi geçişi + boş kayıt yazmama', async t => {
  const { page } = await setup(t);
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  const legacyThread = {
    id: 'book-1|narrator',
    bookId: 'book-1',
    characterId: 'narrator',
    characterName: 'Anlatıcı',
    createdAt: Date.now() - 60000,
    updatedAt: Date.now() - 30000,
    turns: [{ q: 'Önceki oturum sorusu', a: 'Önceki oturum cevabı', n: 200, at: Date.now() - 30000 }],
  };
  await page.evaluate(tr => { window.__listenMock.threads = [tr]; }, legacyThread);

  // 1. Açılışta eski sohbet ekranda GÖRÜNMEZ; boş kapatılınca boş kayıt yazılmaz
  await openListen(page);
  await page.waitForSelector('.listenQ');
  assert.equal(await page.locator('#listenThread').textContent(), '', 'açılışta eski sohbet ekrana gelmemeli');
  await closeListen(page);
  const savesOnEmpty = await page.evaluate(() => window.__listenMock.calls.filter(c => c.name === 'saveThread').length);
  assert.equal(savesOnEmpty, 0, 'soru sorulmadan kapatılınca boş thread kaydedilmemeli');

  // 2. Yazılı mod -> Geçmiş sekmesinde eski sohbet korunur ve açılabilir
  await openListen(page);
  await page.locator('#listenTextToggle').click();
  await page.locator('#listenHistTab').click();
  await page.waitForSelector('#listenHistList .listenHistRow');
  assert.match(await page.locator('#listenHistList').textContent(), /Önceki oturum cevabı/);
  await page.locator('#listenVoiceBack').click();

  // 3. Yeni oturumda soru sorulur -> eski kaydı ezmeden benzersiz oturum kimliğiyle kaydedilir
  await page.evaluate(() => { window.__listenMock.askReply = 'Yeni oturum cevabı.'; });
  await page.locator('.listenQ').first().click();
  await page.waitForFunction(() => document.querySelector('#listenThread').textContent.includes('Yeni oturum cevabı.'));
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'idle');
  const threadIds = await page.evaluate(() => window.__listenMock.threads.map(x => x.id));
  assert.equal(threadIds.length, 2, 'eski sohbet korunmalı, yeni oturum ayrı kayıt olmalı');
  assert.ok(threadIds.includes('book-1|narrator'));

  // 4. Aynı açık panelde Alice -> Anlatıcı geçişinde o oturumdaki konuşma kaybolmaz
  await page.locator('#listenPerson').click();
  await page.waitForSelector('#listenCastList .listenCastRow:not(.listenCastNarrator)');
  await page.locator('#listenCastList .listenCastRow', { hasText: 'Alice' }).click();
  await page.waitForFunction(() => document.querySelector('#listenPersonName').textContent === 'Alice');
  assert.equal(await page.locator('#listenThread').textContent(), '', 'yeni seçilen karakter temiz başlamalı');
  await page.locator('#listenPerson').click();
  await page.locator('#listenCastList .listenCastNarrator').click();
  await page.waitForFunction(() => document.querySelector('#listenPersonName').textContent === 'Anlatıcı');
  assert.match(await page.locator('#listenThread').textContent(), /Yeni oturum cevabı\./, 'oturum içi geri dönüşte bu oturumun sorusu korunmalı');

  // 5. Panel kapanıp tekrar açılınca yeniden temiz ekran açılır
  await closeListen(page);
  await openListen(page);
  assert.equal(await page.locator('#listenThread').textContent(), '', 'yeniden açılışta tekrar temiz ekran gelmeli');
  assert.deepEqual(pageErrors, []);
});

test('v107.03: titreşim yalnız speakReply ilk ses parçasında (onChunk 0) 1 kez tetiklenir; filler/greeting/2.+ parça ve kapalı ayarda titremez', async t => {
  const { page } = await setup(t);
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  // 1. Açılışta greeting oynar -> haptic 0
  await openListen(page);
  await page.waitForSelector('.listenQ');
  assert.equal(await page.evaluate(() => window.__listenMock.hapticCalls), 0, 'greeting sırasında titrememeli');

  // 2. Yavaş yanıt -> filler oynar (haptic 0), ana yanıt metni gelir ama ses başlamadan (speakHold=true) hâlâ haptic 0
  await page.evaluate(() => {
    window.__listenMock.askDelay = 900;
    window.__listenMock.speakHold = true;
    window.__listenMock.speakChunks = 3;
    window.__listenMock.speakDelay = 40;
    window.__listenMock.askReply = 'Üç parçalık asıl cevap metni.';
  });
  await page.locator('.listenQ').first().click();
  await page.waitForSelector('.listenFiller');
  assert.equal(await page.evaluate(() => window.__listenMock.hapticCalls), 0, 'ara tepki (filler) sırasında titrememeli');
  await page.waitForSelector('.listenLive .listenWord');
  assert.equal(await page.evaluate(() => window.__listenMock.hapticCalls), 0, 'metin gelip ses henüz çalmaya başlamadan titrememeli');

  // 3. Ses gerçekten başlar (3 parça: 0, 1, 2) -> tam 1 kez titrer
  await page.evaluate(() => {
    window.__listenMock.speakHold = false;
    window.__listenMock._releaseSpeak();
  });
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'idle');
  assert.equal(await page.evaluate(() => window.__listenMock.hapticCalls), 1, '3 parçalı asıl cevapta tam 1 kez (index 0) titremeli');

  // 4. Menüden Titreşim kapatılınca (açık -> kapalı) test titreşimi olmaz ve sonraki cevapta hiç titremez
  await page.locator('#listenMore').click();
  await page.waitForFunction(() => !document.querySelector('#listenMenu').hidden);
  assert.equal(await page.locator('#listenHapticRow').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#listenHapticVal').textContent(), 'Açık');
  await page.locator('#listenHapticRow').click();
  assert.equal(await page.locator('#listenHapticRow').getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('#listenHapticVal').textContent(), 'Kapalı');
  assert.equal(await page.evaluate(() => window.__listenMock.prefs.listenHaptic), false);
  assert.equal(await page.evaluate(() => window.__listenMock.hapticCalls), 1, 'Titreşim kapatılırken test titreşimi tetiklenmemeli');
  await page.keyboard.press('Escape');

  await page.evaluate(() => { window.__listenMock.askDelay = 0; window.__listenMock.speakChunks = 2; });
  await page.locator('#listenTextToggle').click();
  await page.locator('#listenIn').fill('Titreşimsiz soru');
  await page.locator('#listenSend').click();
  await page.waitForFunction(() => document.querySelector('#listenThread').textContent.includes('Titreşimsiz soru'));
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'idle');
  assert.equal(await page.evaluate(() => window.__listenMock.hapticCalls), 1, 'listenHaptic kapalıyken titrememeli');

  // 5. Menüden Titreşim tekrar açılınca (kapalı -> açık) anında 1 kez test titreşimi tetiklenir ve tek satır teşhis güncellenir
  await page.locator('#listenMore').click();
  await page.waitForFunction(() => !document.querySelector('#listenMenu').hidden);
  assert.equal(await page.locator('#listenHapticDiag').textContent(), 'Son: gönderildi (uygulama)');
  await page.locator('#listenHapticRow').click();
  assert.equal(await page.locator('#listenHapticRow').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#listenHapticVal').textContent(), 'Açık');
  assert.equal(await page.evaluate(() => window.__listenMock.prefs.listenHaptic), true);
  assert.equal(await page.evaluate(() => window.__listenMock.hapticCalls), 2, 'Titreşim açıldığında anında 1 test titreşimi tetiklenmeli');
  await page.waitForFunction(() => document.querySelector('#listenHapticDiag').textContent === 'Son: gönderildi (uygulama)');

  // 6. v107.05: view_false -> "Son: sistem engelledi", bridge yok -> "Son: köprü yok (web)", hata -> "Son: hata (timeout)"
  await page.evaluate(() => { window.__listenMock.hapticNext = { ok: false, source: 'view', reason: 'view_false' }; });
  await page.locator('#listenHapticRow').click(); // kapat -> 0 test titreşimi
  await page.locator('#listenHapticRow').click(); // aç -> 1 test titreşimi (view_false)
  await page.waitForFunction(() => document.querySelector('#listenHapticDiag').textContent === 'Son: sistem engelledi');

  await page.evaluate(() => { window.__listenMock.hapticBridge = false; window.__listenMock.hapticNext = { ok: true, source: 'web', reason: 'no_bridge' }; });
  await page.locator('#listenHapticRow').click(); // kapat
  await page.locator('#listenHapticRow').click(); // aç -> köprü yok (web)
  await page.waitForFunction(() => document.querySelector('#listenHapticDiag').textContent === 'Son: köprü yok (web)');

  await page.evaluate(() => { window.__listenMock.hapticBridge = true; window.__listenMock.hapticNext = { ok: false, source: 'view', reason: 'timeout' }; });
  await page.locator('#listenHapticRow').click(); // kapat
  await page.locator('#listenHapticRow').click(); // aç -> hata (timeout)
  await page.waitForFunction(() => document.querySelector('#listenHapticDiag').textContent === 'Son: hata (timeout)');

  // İlk açılış teşhis metni (henüz tetiklenmediyse)
  await page.evaluate(() => { window.__listenMock.hapticLast = null; window.__listenMock.hapticBridge = true; });
  await page.keyboard.press('Escape');
  await page.locator('#listenMore').click();
  await page.waitForFunction(() => !document.querySelector('#listenMenu').hidden);
  assert.equal(await page.locator('#listenHapticDiag').textContent(), 'Durum: hazır · Köprü: bağlı');

  await page.evaluate(() => { window.__listenMock.hapticBridge = false; });
  await page.keyboard.press('Escape');
  await page.locator('#listenMore').click();
  await page.waitForFunction(() => !document.querySelector('#listenMenu').hidden);
  assert.equal(await page.locator('#listenHapticDiag').textContent(), 'Köprü: yok · Web');
  assert.deepEqual(pageErrors, []);
});

test('v107.03: eller serbest otomatik dinleme (~300 ms), manuel susturma, no-speech, iptal kuralları, web PWA koruması ve 320/360/430 px', async t => {
  const { page } = await setup(t, { width: 320, height: 700 });
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  // Eller serbest açık (varsayılan üretim davranışı)
  await page.evaluate(() => {
    window.__listenMock.prefs = { listenVoice: 'Kore', listenSpeed: 1, listenHaptic: true, listenAutoListen: true };
    window.__listenMock.speakDelay = 30;
  });

  // 1. Açılışta karşılama bittikten ~300 ms sonra otomatik dinleme başlar
  await page.locator('#footListen').click();
  await page.waitForFunction(() => !document.querySelector('#mListen').hidden);
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'listening', { timeout: 2500 });

  // 2. Soru gönderilip asıl cevap bittikten ~300 ms sonra tekrar otomatik dinleme başlar
  await page.evaluate(() => { window.__listenMock.stopResult = { text: 'Eller serbest soru' }; window.__listenMock.askReply = 'Eller serbest cevap.'; });
  await page.locator('#listenOrb').click({ force: true }); // dinlemeyi bitirip gönder
  await page.waitForFunction(() => document.querySelector('#listenThread').textContent.includes('Eller serbest cevap.'));
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'listening', { timeout: 2500 });

  // 3. Menü açılınca açık mikrofon + zamanlayıcı anında iptal edilir
  await page.locator('#listenMore').click();
  await page.waitForFunction(() => !document.querySelector('#listenMenu').hidden);
  assert.equal(await page.locator('#listenOrb').getAttribute('data-state'), 'idle');
  await page.keyboard.press('Escape');

  // 4. Manuel susturma (speaking sırasında küreye dokunma) otomatik dinlemeyi tetiklemez
  await page.evaluate(() => { window.__listenMock.speakDelay = 1200; window.__listenMock.askReply = 'Uzun cevap metni.'; });
  await page.locator('#listenQuestionsToggle').click();
  await page.waitForSelector('.listenQ');
  await page.locator('.listenQ').first().click();
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'speaking');
  await page.locator('#listenOrb').click({ force: true });
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'idle');
  await page.waitForTimeout(450);
  assert.equal(await page.locator('#listenOrb').getAttribute('data-state'), 'idle', 'manuel susturma sonrası otomatik dinleme başlamamalı');

  // 5. no-speech sonrası sonsuz döngüye girmez, idle kalır
  await page.evaluate(() => {
    window.__listenMock.speakDelay = 30;
    window.__listenMock.startError = { code: 'no-speech' };
  });
  await page.locator('#listenQuestionsToggle').click();
  await page.locator('.listenQ').first().click();
  await page.waitForFunction(() => document.querySelector('#listenHintNote')?.textContent.includes('küreye dokun'), { timeout: 2500 });
  const startsAfterNoSpeech = await page.evaluate(() => window.__listenMock.calls.filter(c => c.name === 'startListening').length);
  await page.waitForTimeout(450);
  const startsLater = await page.evaluate(() => window.__listenMock.calls.filter(c => c.name === 'startListening').length);
  assert.equal(startsLater, startsAfterNoSpeech, 'no-speech sonrası sonsuz döngü olmamalı');
  assert.equal(await page.locator('#listenOrb').getAttribute('data-state'), 'idle');

  // 6. Web PWA koruması: isNativeMic=false iken auto-listen mic-denied alırsa hata ekranı basmadan sessizce idle düşer
  await page.evaluate(() => {
    window.__listenMock.isNativeMic = false;
    window.__listenMock.startError = { code: 'mic-denied' };
  });
  await page.locator('#listenQuestionsToggle').click();
  await page.locator('.listenQ').first().click();
  await page.waitForFunction(() => document.querySelector('#listenHintNote')?.textContent.includes('Konuşmak için küreye dokun'), { timeout: 2500 });
  assert.equal(await page.locator('#listenError').isHidden(), true, 'web PWA otomatik dinleme engeli bloklayıcı hata göstermemeli');
  assert.equal(await page.locator('#listenOrb').getAttribute('data-state'), 'idle');

  // 7. Yazılı moda geçiş bekleyen 300 ms otomatik dinleme zamanlayıcısını anında iptal eder
  await page.evaluate(() => { window.__listenMock.isNativeMic = true; window.__listenMock.startError = null; window.__listenMock.speakDelay = 600; });
  const startsBeforeText = await page.evaluate(() => window.__listenMock.calls.filter(c => c.name === 'startListening').length);
  await page.locator('#listenQuestionsToggle').click();
  await page.locator('.listenQ').first().click();
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'speaking');
  await page.evaluate(() => {
    const orb = document.querySelector('#listenOrb');
    const obs = new MutationObserver(() => {
      if (orb.dataset.state === 'idle') {
        obs.disconnect();
        document.querySelector('#listenTextToggle').click();
      }
    });
    obs.observe(orb, { attributes: true, attributeFilter: ['data-state'] });
  });
  await page.waitForFunction(() => !document.querySelector('#listenTextBar').hidden);
  await page.waitForTimeout(450);
  assert.equal(await page.evaluate(() => window.__listenMock.calls.filter(c => c.name === 'startListening').length), startsBeforeText, 'yazılı moda geçince bekleyen otomatik dinleme iptal edilmeli');
  await page.locator('#listenVoiceBack').click();
  await page.evaluate(() => { window.__listenMock.speakDelay = 300; });

  // 8. Menüden "Otomatik dinleme" kapatılınca cevap sonrası idle kalır, küre elle hâlâ çalışır
  await page.locator('#listenMore').click();
  await page.waitForFunction(() => !document.querySelector('#listenMenu').hidden);
  for (const width of [320, 360, 430]) {
    await page.setViewportSize({ width, height: 700 });
    const m = await page.evaluate(() => {
      const sheet = document.querySelector('.listenSheet');
      const menu = document.querySelector('#listenMenu');
      const autoBtn = document.querySelector('#listenAutoListenRow').getBoundingClientRect();
      const hapBtn = document.querySelector('#listenHapticRow').getBoundingClientRect();
      return {
        sheetOv: sheet.scrollWidth > sheet.clientWidth + 1,
        menuOv: menu.scrollWidth > menu.clientWidth + 1,
        autoH: autoBtn.height, hapH: hapBtn.height,
      };
    });
    assert.equal(m.sheetOv, false, `${width}px sheet taşmamalı`);
    assert.equal(m.menuOv, false, `${width}px menu taşmamalı`);
    assert.ok(m.autoH >= 44 && m.hapH >= 44, `${width}px menü toggle satırları ≥44px olmalı`);
  }
  await page.locator('#listenAutoListenRow').click();
  assert.equal(await page.locator('#listenAutoListenVal').textContent(), 'Kapalı');
  assert.equal(await page.evaluate(() => window.__listenMock.prefs.listenAutoListen), false);
  await page.keyboard.press('Escape');

  const startsManualOnly = await page.evaluate(() => window.__listenMock.calls.filter(c => c.name === 'startListening').length);
  await page.locator('#listenQuestionsToggle').click();
  await page.locator('.listenQ').first().click();
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'speaking');
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'idle');
  await page.waitForTimeout(420);
  assert.equal(await page.evaluate(() => window.__listenMock.calls.filter(c => c.name === 'startListening').length), startsManualOnly, 'otomatik dinleme kapalıyken kendiliğinden başlamamalı');
  await page.locator('#listenOrb').click();
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'listening');
  await closeListen(page);
  assert.deepEqual(pageErrors, []);
});

test('v108.04: gerçek listen-io cfg.key yokken/reddedilirken kişileri VarakTts 1->2 failover ile doldurur; Yenile ve Tekrar dene çalışır', async t => {
  const server = await serveVarak(ROOT, {
    transform(name, data) {
      if (name !== 'index.html') return data;
      const keep = new Set(['settings-core.js', 'ask-registry.js', 'ask-core.js', 'listen-core.js', 'listen-io.js', 'listen.js']);
      return data.toString().replace(/<script\b[^>]*src="([^"?]+)(?:\?[^"]*)?"[^>]*><\/script>\s*/g, (m, src) => keep.has(src) ? m : '');
    },
  });
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 360, height: 720 } });
  await context.addInitScript(() => {
    const bookText = '"Gel," dedi Ayşe bahçeden.\n"Olur," dedi Mehmet kapıdan.\n'.repeat(10);
    const keys = { key1: 'ts-1', key2: 'ts-2' };
    const state = { key: '', castFail: false, castRound: 0, sent: [] };
    window.__v10804 = state;
    const reader = {
      sectionLinear: i => i === 0,
      cfiSectionIndex: cfi => Number(String(cfi).split(':')[0]),
      resolveHref: href => ({ index: Number(href), anchor: null }),
      async askSection() {
        return {
          text: bookText,
          offsetOfCfi: (cfi, atEnd) => Number(String(cfi).split(':')[atEnd ? 2 : 1]),
          offsetOfAnchor: () => 0,
        };
      },
    };
    const hostBase = {
      getFv: () => reader,
      getCur: () => ({ id: 'book-cast', title: 'Bahçe Romanı' }),
      getView: () => ({ cfi: '0:0:' + bookText.length }),
      getToc: () => [{ href: '0', label: 'Bölüm 1' }],
      getLocation: () => ({ cfi: '0:0:' + bookText.length, pct: 0.4 }),
      noteSection: () => -1,
      cfg: () => ({ provider: 'gemini', key: state.key, base: '', model: '', warn: false }),
    };
    window.VarakAskHost = hostBase;
    window.VarakListenHost = {
      ...hostBase,
      openModal: sel => { const n = document.querySelector(sel); if (n) n.hidden = false; },
      hideModal: sel => { const n = document.querySelector(sel); if (n) n.hidden = true; },
      toast: () => {},
      openSettings: () => {},
      getPrefs: () => ({ listenVoice: 'Kore', listenSpeed: 1, listenHaptic: false, listenAutoListen: false, listenMode: 'economic' }),
      setPrefs: () => {},
      listThreads: async () => [],
      getThread: async () => null,
      saveThread: async rec => rec,
      deleteThread: async () => true,
      clearBookThreads: async () => true,
    };
    window.VarakTts = { getKeys: async () => keys, getKeysSync: () => keys };
    class FakeAudio {
      constructor(url) { this.url = url; this.playbackRate = 1; }
      async play() { setTimeout(() => { if (this.onended) this.onended(); }, 20); }
      pause() {}
    }
    window.Audio = FakeAudio;
    const origFetch = window.fetch.bind(window);
    window.fetch = async (url, options = {}) => {
      const u = String(url);
      if (!u.includes('generativelanguage.googleapis.com')) return origFetch(url, options);
      const body = JSON.parse(options.body || '{}');
      const key = options.headers?.['x-goog-api-key'] || '';
      const prompt = JSON.stringify(body);
      const speech = !!body.generationConfig?.speechConfig;
      if (speech) {
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/l16', data: 'AAAAAA==' } }] } }] }), { status: 200 });
      }
      const isCast = /voiceProfile/.test(prompt) && /Varak Dinle yanıtı/.test(prompt);
      const isQuestions = /soru yaz/.test(prompt);
      state.sent.push({ key, isCast, isQuestions, thinking: body.generationConfig?.thinkingConfig?.thinkingLevel, mime: body.generationConfig?.responseMimeType });
      const unauthorized = () => new Response(JSON.stringify({ error: { message: 'API key not valid' } }), { status: 401 });
      if (key !== 'ts-2') return unauthorized();
      if (isCast) {
        if (state.castFail) return unauthorized();
        const list = state.castRound === 0
          ? [{ name: 'Ayşe', gender: 'f', greet: 'Bahçeye hoş geldin.' }, { name: 'Mehmet', gender: 'm' }]
          : [{ name: 'Mehmet', gender: 'm' }];
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ list }) }] } }] }), { status: 200 });
      }
      if (isQuestions) {
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ questions: ['Ayşe bahçede ne gördü?', 'Mehmet nereden geldi?', 'Kapı neden açıktı?'] }) }] } }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Bahçede eski bir anahtar vardı.' }] } }] }), { status: 200 });
    };
  });
  t.after(() => context.close());
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  page.setDefaultTimeout(10000);
  await page.goto(server.url);
  await page.evaluate(() => document.body.classList.add('hasBook'));

  // 1. cfg.key yok, Atölye anahtarları var: Dinle açılır, sorular ts-2'den gelir.
  await page.locator('#footListen').click();
  await page.waitForSelector('.listenQ');
  const qSent = await page.evaluate(() => window.__v10804.sent.filter(x => x.isQuestions));
  assert.deepEqual(qSent.map(x => x.key), ['ts-1', 'ts-2']);
  assert.ok(qSent.every(x => x.thinking === 'MINIMAL' && x.mime === 'application/json'));

  // 2. Kişiler cfg.key yokken 1->2 failover ile doluyor.
  await page.locator('#listenPerson').click();
  await page.waitForSelector('#listenCastList .listenCastRow:not(.listenCastNarrator)');
  await page.waitForFunction(() => document.querySelector('#listenCastList').textContent.includes('Ayşe'));
  assert.match(await page.locator('#listenCastList').textContent(), /Ayşe/);
  assert.match(await page.locator('#listenCastList').textContent(), /Mehmet/);
  const cast1 = await page.evaluate(() => window.__v10804.sent.filter(x => x.isCast));
  assert.deepEqual(cast1.map(x => x.key), ['ts-1', 'ts-2']);
  assert.ok(cast1.every(x => x.thinking === 'MINIMAL' && x.mime === 'application/json'));

  // 3. Yenile: cfg.key artık reddediliyor (bad-key 401), önce Varak'a Sor yolu, sonra ts-1 -> ts-2
  await page.evaluate(() => { window.__v10804.key = 'bad-key'; window.__v10804.castRound = 1; });
  const castBefore = cast1.length;
  await page.locator('#listenCastRefresh').click();
  await page.waitForFunction(() => !document.querySelector('#listenCastList').textContent.includes('Ayşe'));
  const cast2 = await page.evaluate(n => window.__v10804.sent.filter(x => x.isCast).slice(n), castBefore);
  assert.deepEqual(cast2.map(x => x.key), ['bad-key', 'ts-1', 'ts-2']);
  assert.match(await page.locator('#listenCastList').textContent(), /Mehmet/);

  // 4. Tekrar dene: iki anahtar da reddedilince hata durumu, anahtar düzelince kişiler yeniden dolar
  await page.evaluate(() => { window.__v10804.castFail = true; });
  await page.locator('#listenCastRefresh').click();
  await page.waitForFunction(() => !document.querySelector('#listenCastError').hidden);
  assert.match(await page.locator('#listenCastError').textContent(), /Kişiler yüklenemedi\./);
  await page.evaluate(() => { window.__v10804.castFail = false; window.__v10804.castRound = 0; });
  await page.locator('#listenCastRetry').click();
  await page.waitForFunction(() => document.querySelector('#listenCastList').textContent.includes('Ayşe'));
  assert.equal(await page.locator('#listenCastError').isHidden(), true);
  assert.match(await page.locator('#listenCastList').textContent(), /Mehmet/);
  assert.deepEqual(pageErrors, []);
});

test('v108.07: Aşama 1 hedef bazlı ses kilidi: karakter ve Anlatıcı seçimi kalıcı, Yenile sonrası korunur, sıfırlama varsayılana döner', async t => {
  const server = await serveVarak(ROOT, {
    transform(name, data) {
      if (name !== 'index.html') return data;
      const keep = new Set(['settings-core.js', 'ask-registry.js', 'ask-core.js', 'listen-core.js', 'listen-io.js', 'listen.js']);
      return data.toString().replace(/<script\b[^>]*src="([^"?]+)(?:\?[^"]*)?"[^>]*><\/script>\s*/g, (m, src) => keep.has(src) ? m : '');
    },
  });
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 360, height: 720 } });
  await context.addInitScript(() => {
    const bookText = 'Ayşe bahçede yürüdü. Mehmet kapıyı açtı. '.repeat(20);
    const threads = new Map();
    let prefs = { listenVoice: 'Kore', listenSpeed: 1, listenHaptic: false, listenAutoListen: false, listenMode: 'economic' };
    const speechVoices = [];
    window.__sesTest = {
      castRound: 0, castCalls: 0, speechVoices,
      setPref: (k, v) => { prefs = { ...prefs, [k]: v }; },
    };
    const reader = {
      sectionLinear: i => i === 0,
      cfiSectionIndex: () => 0,
      resolveHref: () => ({ index: 0, anchor: null }),
      async askSection() {
        return { text: bookText, offsetOfCfi: (_, end) => (end ? bookText.length : 0), offsetOfAnchor: () => 0 };
      },
    };
    const hostBase = {
      getFv: () => reader,
      getCur: () => ({ id: 'book-ses', title: 'Ses Romanı' }),
      getView: () => ({ cfi: '0:0:' + bookText.length }),
      getToc: () => [{ href: '0', label: 'Bölüm 1' }],
      getLocation: () => ({ cfi: '0:0:' + bookText.length, pct: 0.4 }),
      noteSection: () => -1,
      cfg: () => ({ provider: 'gemini', key: 'ask-key', base: '', model: '', warn: false }),
    };
    window.VarakAskHost = hostBase;
    window.VarakListenHost = {
      ...hostBase,
      openModal: sel => { const n = document.querySelector(sel); if (n) n.hidden = false; },
      hideModal: sel => { const n = document.querySelector(sel); if (n) n.hidden = true; },
      toast: () => {},
      openSettings: () => {},
      getPrefs: () => ({ ...prefs }),
      setPrefs: patch => { prefs = { ...prefs, ...patch }; localStorage.setItem('varak.prefs', JSON.stringify(prefs)); },
      listThreads: async () => [...threads.values()],
      getThread: async id => threads.get(id) || null,
      saveThread: async rec => { threads.set(rec.id, rec); return true; },
      deleteThread: async id => threads.delete(id),
      clearBookThreads: async () => { threads.clear(); return true; },
    };
    window.VarakTts = { getKeys: async () => ({ key1: 'tts-key', key2: '' }), getKeysSync: () => ({ key1: 'tts-key', key2: '' }) };
    class FakeAudio {
      constructor() { this.playbackRate = 1; }
      async play() { setTimeout(() => { if (this.onended) this.onended(); }, 15); }
      pause() {}
    }
    window.Audio = FakeAudio;
    const origFetch = window.fetch.bind(window);
    window.fetch = async (url, options = {}) => {
      const u = String(url);
      if (!u.includes('generativelanguage.googleapis.com')) return origFetch(url, options);
      const body = JSON.parse(options.body || '{}');
      if (body.generationConfig?.speechConfig) {
        speechVoices.push(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName);
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/l16', data: 'AAAAAA==' } }] } }] }), { status: 200 });
      }
      const prompt = JSON.stringify(body);
      if (/soru yaz/.test(prompt)) {
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ questions: ['Ayşe ne gördü?', 'Mehmet neden geldi?', 'Kapı neden açıktı?'] }) }] } }] }), { status: 200 });
      }
      if (body.generationConfig?.responseMimeType === 'application/json') {
        window.__sesTest.castCalls++;
        const list = window.__sesTest.castRound === 0
          ? [{ name: 'Ayşe', gender: 'f', greet: 'Merhaba, ben Ayşe.' }, { name: 'Mehmet', gender: 'm' }]
          : [{ name: 'Ayşe', gender: 'm', greet: 'Merhaba, ben Ayşe.' }, { name: 'Mehmet', gender: 'f' }];
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ list }) }] } }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Bahçede eski bir anahtar vardı.' }] } }] }), { status: 200 });
    };
  });
  t.after(() => context.close());
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  page.setDefaultTimeout(10000);
  await page.goto(server.url);
  await page.evaluate(() => document.body.classList.add('hasBook'));

  const store = () => page.evaluate(() => JSON.parse(localStorage.getItem('varak.listenVoices.book-ses') || 'null'));
  const pickVoice = name => page.evaluate(n => {
    const row = [...document.querySelectorAll('#listenVoiceList .listenVoiceRow')]
      .find(r => r.querySelector('.listenVoiceName')?.textContent === n);
    if (!row) throw new Error('ses satırı yok: ' + n);
    row.click();
  }, name);

  await page.locator('#footListen').click();
  await page.waitForSelector('.listenQ');
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Hazır');

  // 1. İlk cast çekimi eski deterministik sesleri src:'legacy' olarak kilitler
  await page.locator('#listenPerson').click();
  await page.waitForSelector('#listenCastList .listenCastRow:not(.listenCastNarrator)');
  let st = await store();
  assert.equal(st.v, 1);
  assert.deepEqual([st.voices.narrator.voice, st.voices.narrator.src], ['Kore', 'legacy']);
  assert.equal(st.voices['c:ayşe'].src, 'legacy');
  assert.equal(st.voices['c:ayşe'].gender, 'f');
  const legacyAyse = st.voices['c:ayşe'].voice;
  const legacyMehmet = st.voices['c:mehmet'].voice;

  // 2. Hedef Ayşe: seçici başlığı, kilitli satır ve sıfırlama düğmesi
  await page.locator('#listenCastList .listenCastRow', { hasText: 'Ayşe' }).click();
  await page.waitForFunction(() => document.querySelector('#listenPersonName').textContent === 'Ayşe');
  await page.locator('#listenMore').click();
  await page.waitForFunction(() => !document.querySelector('#listenMenu').hidden);
  await page.locator('#listenVoiceRow').click();
  await page.waitForFunction(() => !document.querySelector('#listenVoicePicker').hidden);
  assert.equal(await page.locator('#listenVoiceTitle').textContent(), 'Ayşe sesi');
  assert.equal(await page.locator('#listenVoiceReset').isVisible(), true);
  assert.equal(await page.locator('#listenVoiceList .listenVoiceRow[aria-selected="true"] .listenVoiceName').textContent(), legacyAyse);
  const pickedAyse = legacyAyse === 'Leda' ? 'Puck' : 'Leda';
  await pickVoice(pickedAyse);
  st = await store();
  assert.deepEqual([st.voices['c:ayşe'].voice, st.voices['c:ayşe'].src], [pickedAyse, 'manual']);
  assert.ok(st.voices['c:ayşe'].updatedAt > 0);
  assert.equal(await page.locator('#listenVoiceList .listenVoiceRow[aria-selected="true"] .listenVoiceName').textContent(), pickedAyse);
  await page.waitForFunction(name => window.__sesTest.speechVoices.includes(name), pickedAyse);
  await page.locator('#listenVoiceClose').click();
  await page.waitForFunction(() => document.querySelector('#listenVoicePicker').hidden);

  // 3. Kapatıp yeniden açınca elle seçilen ses korunur (karşılama yeni sesle üretilir)
  await closeListen(page);
  await page.locator('#footListen').click();
  await page.waitForSelector('.listenQ');
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Hazır');
  await page.locator('#listenPerson').click();
  await page.waitForSelector('#listenCastList .listenCastRow:not(.listenCastNarrator)');
  await page.locator('#listenCastList .listenCastRow', { hasText: 'Ayşe' }).click();
  await page.waitForFunction(() => document.querySelector('#listenPersonName').textContent === 'Ayşe');
  await page.waitForFunction(name => window.__sesTest.speechVoices.at(-1) === name, pickedAyse);

  // 4. Yenile (force): cinsiyetler ters dönse de manual ve legacy kilitler değişmez
  await page.locator('#listenPerson').click();
  await page.waitForSelector('#listenCastList .listenCastRow:not(.listenCastNarrator)');
  const callsBefore = await page.evaluate(() => window.__sesTest.castCalls);
  await page.evaluate(() => { window.__sesTest.castRound = 1; });
  await page.locator('#listenCastRefresh').click();
  await page.waitForFunction(c => window.__sesTest.castCalls > c, callsBefore);
  await page.waitForFunction(() => document.querySelector('#listenCastList').textContent.includes('Ayşe'));
  st = await store();
  assert.equal(st.voices['c:ayşe'].voice, pickedAyse);
  assert.equal(st.voices['c:ayşe'].src, 'manual');
  assert.equal(st.voices['c:mehmet'].voice, legacyMehmet);
  assert.equal(st.voices['c:mehmet'].src, 'legacy');
  await page.locator('#listenCastList .listenCastRow', { hasText: 'Ayşe' }).click();
  await page.waitForFunction(() => document.querySelector('#listenPersonName').textContent === 'Ayşe');
  await page.waitForFunction(name => window.__sesTest.speechVoices.at(-1) === name, pickedAyse);

  // 5. Karakter için sıfırlama: manual kilit kalkar; profil yoksa deterministik legacy kilidi olur
  await page.locator('#listenMore').click();
  await page.waitForFunction(() => !document.querySelector('#listenMenu').hidden);
  await page.locator('#listenVoiceRow').click();
  await page.waitForFunction(() => !document.querySelector('#listenVoicePicker').hidden);
  await page.locator('#listenVoiceReset').click();
  st = await store();
  const fallbackAyse = await page.evaluate(() => window.VarakListenCore.getCharacterStyle('book-ses', 'c:ayşe', { gender: 'm' }).voice);
  assert.deepEqual([st.voices['c:ayşe'].voice, st.voices['c:ayşe'].src], [fallbackAyse, 'legacy']);
  assert.equal(await page.locator('#listenVoiceReset').isVisible(), true);
  assert.equal(await page.locator('#listenVoiceList .listenVoiceRow[aria-selected="true"] .listenVoiceName').textContent(), fallbackAyse);
  await page.locator('#listenVoiceClose').click();
  await page.waitForFunction(() => document.querySelector('#listenVoicePicker').hidden);

  // 6. Anlatıcı hedefi: kitap bazlı kilit; genel listenVoice değişse bile kilitli kitap kilitli kalır; reset genel varsayılana döner
  await page.locator('#listenPerson').click();
  await page.waitForSelector('#listenCastList .listenCastRow:not(.listenCastNarrator)');
  await page.locator('#listenCastList .listenCastNarrator').click();
  await page.waitForFunction(() => document.querySelector('#listenPersonName').textContent === 'Anlatıcı');
  await page.locator('#listenMore').click();
  await page.waitForFunction(() => !document.querySelector('#listenMenu').hidden);
  await page.locator('#listenVoiceRow').click();
  await page.waitForFunction(() => !document.querySelector('#listenVoicePicker').hidden);
  assert.equal(await page.locator('#listenVoiceTitle').textContent(), 'Anlatıcı sesi');
  assert.equal(await page.locator('#listenVoiceReset').isVisible(), true);
  await pickVoice('Charon');
  st = await store();
  assert.deepEqual([st.voices.narrator.voice, st.voices.narrator.src], ['Charon', 'manual']);
  assert.equal(await page.evaluate(() => window.VarakListenHost.getPrefs().listenVoice), 'Charon');
  // Başka kitaptaki varsayılan değişimi bu kitabın manual kilidini ezmez
  await page.evaluate(() => window.VarakListenHost.setPrefs({ listenVoice: 'Kore' }));
  assert.equal((await store()).voices.narrator.voice, 'Charon');
  // 320/360/430 px: başlık + sıfırlama + kapat taşmaz, dokunma hedefleri >=44px
  for (const width of [320, 360, 430]) {
    await page.setViewportSize({ width, height: 720 });
    await page.waitForTimeout(30);
    const m = await page.evaluate(() => {
      const picker = document.querySelector('#listenVoicePicker');
      const reset = document.querySelector('#listenVoiceReset').getBoundingClientRect();
      const close = document.querySelector('#listenVoiceClose').getBoundingClientRect();
      const title = document.querySelector('#listenVoiceTitle');
      return {
        overflow: picker.scrollWidth > picker.clientWidth + 1,
        resetW: reset.width, resetH: reset.height, closeW: close.width, closeH: close.height,
        title: title.textContent,
      };
    });
    assert.equal(m.overflow, false, `${width}px'te ses seçici yatay taşmamalı`);
    assert.equal(m.title, 'Anlatıcı sesi');
    assert.ok(m.resetW >= 44 && m.resetH >= 44 && m.closeW >= 44 && m.closeH >= 44, `${width}px'te düğmeler >=44px olmalı: ${JSON.stringify(m)}`);
  }
  await page.locator('#listenVoiceReset').click();
  st = await store();
  assert.deepEqual([st.voices.narrator.voice, st.voices.narrator.src], ['Kore', 'legacy']);
  assert.equal(await page.locator('#listenVoiceReset').isVisible(), true);
  assert.equal(await page.locator('#listenVoiceList .listenVoiceRow[aria-selected="true"] .listenVoiceName').textContent(), 'Kore');
  assert.deepEqual(pageErrors, []);
});

test('v108.07: Aşama 1 Canlı modda aktif oturumda ses değişince state.turns korunarak yeni sesle reconnect yapılır', async t => {
  const { page } = await setup(t, { width: 360, height: 720 });
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  await page.evaluate(() => {
    window.__listenMock.prefs.listenMode = 'live';
    window.__listenMock.prefs.listenAutoListen = false;
    window.VarakTts = { getKeys: async () => ({ key1: 'tts-key', key2: '' }), getKeysSync: () => ({ key1: 'tts-key', key2: '' }) };
    window.__liveTest = { connects: [], active: false, ready: null };
    window.VarakListenLiveClient = {
      isSupported: () => true,
      isActive: () => window.__liveTest.active,
      getState: () => (window.__liveTest.active ? 'listening' : 'idle'),
      connect(opts) {
        window.__liveTest.connects.push({ voice: opts.voice, who: opts.who, turns: Array.isArray(opts.turns) ? opts.turns.length : 0 });
        window.__liveTest.active = true;
        window.__liveTest.ready = opts.callbacks;
        return true;
      },
      disconnect() { window.__liveTest.active = false; },
      sendText: () => true,
      interrupt: () => true,
    };
  });
  await openListen(page);
  await page.waitForSelector('.listenQ');

  // 1. Oturum başlat; ilk ses Anlatıcı varsayılanı (Kore)
  await page.locator('#listenOrb').click();
  await page.waitForFunction(() => window.__liveTest.connects.length === 1);
  let live = await page.evaluate(() => window.__liveTest.connects[0]);
  assert.deepEqual([live.voice, live.who], ['Kore', 'narrator']);
  await page.evaluate(() => window.__liveTest.ready.onState('listening', ''));
  await page.waitForFunction(() => document.querySelector('#listenOrbHint').textContent === 'Doğal konuş · Duraklatmak için küreye dokun');
  // Bir tur tamamlanmış olsun; reconnect recap için korunmalı
  await page.evaluate(() => window.__liveTest.ready.onTurnComplete({ q: 'Merhaba', a: 'Merhaba, dinliyorum.', interrupted: false }));

  // 2. Menü ve ses seçici açık oturumu kesmez; Anlatıcı sesi değişince yeni sesle reconnect edilir
  await page.locator('#listenMore').click();
  await page.waitForFunction(() => !document.querySelector('#listenMenu').hidden);
  assert.equal(await page.evaluate(() => window.__liveTest.active), true, 'menü açılınca canlı oturum kesilmemeli');
  await page.locator('#listenVoiceRow').click();
  await page.waitForFunction(() => !document.querySelector('#listenVoicePicker').hidden);
  assert.equal(await page.locator('#listenVoiceTitle').textContent(), 'Anlatıcı sesi');
  await page.evaluate(() => {
    const row = [...document.querySelectorAll('#listenVoiceList .listenVoiceRow')]
      .find(r => r.querySelector('.listenVoiceName')?.textContent === 'Charon');
    row.click();
  });
  await page.waitForFunction(() => window.__liveTest.connects.length === 2);
  assert.equal(await page.locator('#listenStateText').textContent(), 'Yeniden bağlanıyor…');
  const second = await page.evaluate(() => window.__liveTest.connects[1]);
  assert.deepEqual([second.voice, second.who, second.turns], ['Charon', 'narrator', 1]);
  await page.evaluate(() => window.__liveTest.ready.onState('listening', ''));
  await page.waitForFunction(() => document.querySelector('#listenOrbHint').textContent === 'Doğal konuş · Duraklatmak için küreye dokun');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('varak.listenVoices.book-1')));
  assert.deepEqual([stored.voices.narrator.voice, stored.voices.narrator.src], ['Charon', 'manual']);
  assert.deepEqual(pageErrors, []);
});

test('v108.08: Aşama 2 açılışta Kişiler aranıyor; okunan yere kadar tek paylaşılan cast isteği, gizli profil eşleştirmesi ve kalıcı auto kilit', async t => {
  const server = await serveVarak(ROOT, {
    transform(name, data) {
      if (name !== 'index.html') return data;
      const keep = new Set(['settings-core.js', 'ask-registry.js', 'ask-core.js', 'listen-core.js', 'listen-io.js', 'listen.js']);
      return data.toString().replace(/<script\b[^>]*src="([^"?]+)(?:\?[^"]*)?"[^>]*><\/script>\s*/g, (m, src) => keep.has(src) ? m : '');
    },
  });
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 360, height: 720 } });
  await context.addInitScript(() => {
    const early = 'Ayşe bahçede yürüdü. Mehmet kapıyı açtı. '.repeat(14);
    const bookText = early + 'GİZLİ GELECEK SPOILER '.repeat(12);
    const threads = new Map();
    let prefs = { listenVoice: 'Kore', listenSpeed: 1, listenHaptic: false, listenAutoListen: false, listenMode: 'economic' };
    window.__profilTest = { castRound: 0, castCalls: 0, castDelay: 0, castGate: null, castPrompts: [], speechVoices: [] };
    const reader = {
      sectionLinear: i => i === 0,
      cfiSectionIndex: () => 0,
      resolveHref: () => ({ index: 0, anchor: null }),
      async askSection() {
        return {
          text: bookText,
          offsetOfCfi: (cfi, end) => Number(String(cfi).split(':')[end ? 2 : 1]),
          offsetOfAnchor: () => 0,
        };
      },
    };
    const currentCfi = '0:0:' + early.length;
    const hostBase = {
      getFv: () => reader,
      getCur: () => ({ id: 'book-profil', title: 'Profil Romanı' }),
      getView: () => ({ cfi: currentCfi }),
      getToc: () => [{ href: '0', label: 'Bölüm 1' }],
      getLocation: () => ({ cfi: currentCfi, pct: 0.4 }),
      noteSection: () => -1,
      cfg: () => ({ provider: 'gemini', key: 'ask-key', base: '', model: '', warn: true }),
    };
    window.VarakAskHost = hostBase;
    window.VarakListenHost = {
      ...hostBase,
      openModal: sel => { const n = document.querySelector(sel); if (n) n.hidden = false; },
      hideModal: sel => { const n = document.querySelector(sel); if (n) n.hidden = true; },
      toast: () => {},
      openSettings: () => {},
      getPrefs: () => ({ ...prefs }),
      setPrefs: patch => { prefs = { ...prefs, ...patch }; localStorage.setItem('varak.prefs', JSON.stringify(prefs)); },
      listThreads: async () => [...threads.values()],
      getThread: async id => threads.get(id) || null,
      saveThread: async rec => { threads.set(rec.id, rec); return true; },
      deleteThread: async id => threads.delete(id),
      clearBookThreads: async () => { threads.clear(); return true; },
    };
    window.VarakTts = { getKeys: async () => ({ key1: 'tts-key', key2: '' }), getKeysSync: () => ({ key1: 'tts-key', key2: '' }) };
    class FakeAudio {
      constructor() { this.playbackRate = 1; }
      async play() { setTimeout(() => { if (this.onended) this.onended(); }, 10); }
      pause() {}
    }
    window.Audio = FakeAudio;
    const origFetch = window.fetch.bind(window);
    window.fetch = async (url, options = {}) => {
      const u = String(url);
      if (!u.includes('generativelanguage.googleapis.com')) return origFetch(url, options);
      const body = JSON.parse(options.body || '{}');
      if (body.generationConfig?.speechConfig) {
        window.__profilTest.speechVoices.push(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName);
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/l16', data: 'AAAAAA==' } }] } }] }), { status: 200 });
      }
      const prompt = JSON.stringify(body);
      if (/soru yaz/.test(prompt)) {
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ questions: ['Ayşe ne gördü?', 'Mehmet neden geldi?', 'Kapı neden açıktı?'] }) }] } }] }), { status: 200 });
      }
      if (body.generationConfig?.responseMimeType === 'application/json') {
        const test = window.__profilTest;
        test.castCalls++;
        test.castPrompts.push(prompt);
        if (test.castDelay) await new Promise(resolve => setTimeout(resolve, test.castDelay));
        if (test.castGate) await test.castGate;
        const round = test.castRound;
        const list = round === 0
          ? [
              { name: 'Ayşe', gender: 'f', lead: true, greet: 'Merhaba, ben Ayşe.', voiceProfile: { gender: 'f', age: 'genc', pitch: 'ince', tone: 'enerjik', style: 'dogal' } },
              { name: 'Mehmet', gender: 'm', voiceProfile: { gender: 'm', age: 'olgun', pitch: 'kalin', tone: 'net', style: 'resmi' } },
            ]
          : [
              { name: 'Ayşe', gender: 'f', lead: true, greet: 'Merhaba, ben Ayşe.', voiceProfile: { gender: 'f', age: 'orta', pitch: 'orta', tone: 'sakin', style: 'resmi' } },
              { name: 'Mehmet', gender: 'm', voiceProfile: { gender: 'm', age: 'genc', pitch: 'orta', tone: 'enerjik', style: 'dogal' } },
            ];
        const narrator = round === 0
          ? { pov: 'third-limited', gender: 'f', leadGender: 'f', voiceProfile: { gender: 'f', age: 'genc', pitch: 'orta', tone: 'sakin', style: 'hikayeci' } }
          : { pov: 'first', gender: 'm', leadGender: 'm', voiceProfile: { gender: 'm', age: 'olgun', pitch: 'kalin', tone: 'enerjik', style: 'resmi' } };
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ list, narrator }) }] } }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Bahçede eski bir anahtar vardı.' }] } }] }), { status: 200 });
    };
  });
  t.after(() => context.close());
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  page.setDefaultTimeout(12000);
  await page.goto(server.url);
  await page.evaluate(() => {
    document.body.classList.add('hasBook');
    // Aşama 1'in eski hash sesleri: ilk açılışta profil gelince bir kez auto'ya yükselmeli
    localStorage.setItem('varak.listenVoices.book-profil', JSON.stringify({
      v: 1,
      voices: {
        narrator: { voice: 'Kore', src: 'legacy', updatedAt: 1 },
        'c:ayşe': { voice: 'Zephyr', src: 'legacy', updatedAt: 1, gender: 'f' },
        'c:mehmet': { voice: 'Puck', src: 'legacy', updatedAt: 1, gender: 'm' },
      },
    }));
  });
  await page.evaluate(() => {
    window.__profilTest.castGate = new Promise(resolve => { window.__profilTest.__releaseCast = resolve; });
  });
  await page.locator('#footListen').click();
  await page.waitForFunction(() => !document.querySelector('#listenCastSearchNote').hidden);
  assert.equal(await page.locator('#listenCastSearchNote').textContent(), 'Kişiler aranıyor…');
  await page.waitForFunction(() => window.__profilTest.castCalls === 1);
  // Arama sürerken kişi paneli açılırsa aynı uçuşan istek paylaşılır (ikinci istek yok)
  await page.locator('#listenPerson').click();
  assert.equal(await page.locator('#listenCastLoading').isVisible(), true);
  await page.evaluate(() => {
    const release = window.__profilTest.__releaseCast;
    window.__profilTest.__releaseCast = null;
    window.__profilTest.castGate = null;
    if (release) release();
  });
  await page.waitForSelector('#listenCastList .listenCastRow:not(.listenCastNarrator)');
  await page.waitForFunction(() => document.querySelector('#listenCastSearchNote').hidden);
  assert.equal(await page.evaluate(() => window.__profilTest.castCalls), 1, 'tek paylaşılan cast isteği atılmalı');

  const prompt = await page.evaluate(() => window.__profilTest.castPrompts[0]);
  assert.match(prompt, /voiceProfile/);
  assert.match(prompt, /narrator/);
  assert.match(prompt, /Ayşe bahçede yürüdü/);
  assert.doesNotMatch(prompt, /GİZLİ GELECEK SPOILER/, 'okunan yerin sonrası modele sızmamalı');

  let st = await page.evaluate(() => JSON.parse(localStorage.getItem('varak.listenVoices.book-profil')));
  const cache = await page.evaluate(() => JSON.parse(localStorage.getItem('varak.listenCast.book-profil')));
  assert.equal(cache.v, 4);
  assert.equal(cache.narrator.pov, 'third-limited');
  assert.deepEqual(cache.characters.find(c => c.id === 'c:ayşe').voiceProfile, { gender: 'f', age: 'genc', pitch: 'ince', tone: 'enerjik', style: 'dogal' });
  assert.equal(st.voices.narrator.src, 'auto');
  assert.equal(st.voices['c:ayşe'].src, 'auto');
  assert.equal(st.voices['c:mehmet'].src, 'auto');
  assert.deepEqual(st.voices.narrator.profile, { gender: 'f', age: 'genc', pitch: 'orta', tone: 'sakin', style: 'hikayeci' });
  assert.deepEqual(st.voices['c:ayşe'].profile, { gender: 'f', age: 'genc', pitch: 'ince', tone: 'enerjik', style: 'dogal' });
  const narratorVoice = st.voices.narrator.voice;
  const ayseVoice = st.voices['c:ayşe'].voice;
  const mehmetVoice = st.voices['c:mehmet'].voice;
  assert.ok(await page.evaluate(v => window.VarakListenCore.FEMALE_VOICES.includes(v), narratorVoice), '3. şahıs sınırlı kadın kahraman → kadın anlatıcı');
  assert.notEqual(narratorVoice, ayseVoice, 'anlatıcı ana kahramanla aynı ses olmamalı');
  assert.equal(new Set([narratorVoice, ayseVoice, mehmetVoice]).size, 3);

  // Gizli profil DOM'a sızmamalı; kişi satırları yalnız adları göstermeli
  const rowTexts = await page.locator('#listenCastList .listenCastRow').allTextContents();
  assert.deepEqual(rowTexts, ['Anlatıcı', 'Ayşe', 'Mehmet']);
  const greetText = await page.locator('#listenGreet').textContent();
  assert.doesNotMatch(greetText, /voiceProfile|genc|sakin|hikayeci|enerjik|sicak/i);
  await page.waitForFunction(v => window.__profilTest.speechVoices.includes(v), narratorVoice);
  await page.locator('#listenCastClose').click();
  await page.waitForFunction(() => document.querySelector('#listenCastSheet').hidden);

  // Kapatıp yeniden aç: v4 önbellek 0 ek cast isteği; Anlatıcı ilk selamlaması kilitli auto sesle
  await closeListen(page);
  const callsBeforeReopen = await page.evaluate(() => window.__profilTest.castCalls);
  const speechBeforeReopen = await page.evaluate(() => window.__profilTest.speechVoices.length);
  await page.locator('#footListen').click();
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Hazır');
  await page.waitForFunction(([v, n]) => window.__profilTest.speechVoices.length > n && window.__profilTest.speechVoices.slice(n).every(x => x === v), [narratorVoice, speechBeforeReopen]);
  assert.equal(await page.evaluate(() => window.__profilTest.castCalls), callsBeforeReopen, 'taze v4 önbellek ek istek yapmamalı');

  // force Yenile: model farklı profil/POV döndürse bile auto kilitler değişmez
  await page.locator('#listenPerson').click();
  await page.waitForSelector('#listenCastList .listenCastRow:not(.listenCastNarrator)');
  await page.evaluate(() => { window.__profilTest.castRound = 1; window.__profilTest.castDelay = 60; });
  const callsBeforeRefresh = await page.evaluate(() => window.__profilTest.castCalls);
  await page.locator('#listenCastRefresh').click();
  await page.waitForFunction(c => window.__profilTest.castCalls > c, callsBeforeRefresh);
  await page.waitForFunction(() => document.querySelector('#listenCastLoading').hidden);
  await page.waitForFunction(() => document.querySelector('#listenCastList').textContent.includes('Ayşe'));
  st = await page.evaluate(() => JSON.parse(localStorage.getItem('varak.listenVoices.book-profil')));
  assert.deepEqual([st.voices.narrator.voice, st.voices.narrator.src], [narratorVoice, 'auto']);
  assert.deepEqual([st.voices['c:ayşe'].voice, st.voices['c:ayşe'].src], [ayseVoice, 'auto']);
  assert.deepEqual([st.voices['c:mehmet'].voice, st.voices['c:mehmet'].src], [mehmetVoice, 'auto']);
  assert.deepEqual(st.voices['c:ayşe'].profile, { gender: 'f', age: 'genc', pitch: 'ince', tone: 'enerjik', style: 'dogal' });

  // Sıfırlama (auto → auto): kayıtlı güncel profille deterministik eşleştirme, src auto kalır
  await page.locator('#listenCastList .listenCastRow', { hasText: 'Ayşe' }).click();
  await page.waitForFunction(() => document.querySelector('#listenPersonName').textContent === 'Ayşe');
  await page.locator('#listenMore').click();
  await page.waitForFunction(() => !document.querySelector('#listenMenu').hidden);
  await page.locator('#listenVoiceRow').click();
  await page.waitForFunction(() => !document.querySelector('#listenVoicePicker').hidden);
  assert.equal(await page.locator('#listenVoiceTitle').textContent(), 'Ayşe sesi');
  await page.locator('#listenVoiceReset').click();
  st = await page.evaluate(() => JSON.parse(localStorage.getItem('varak.listenVoices.book-profil')));
  const expected = await page.evaluate(([used, profile]) => window.VarakListenCore.matchVoice(profile, {
    used, gender: 'f', bookId: 'book-profil', id: 'c:ayşe',
  }), [[narratorVoice, mehmetVoice], { gender: 'f', age: 'orta', pitch: 'orta', tone: 'sakin', style: 'resmi' }]);
  assert.equal(st.voices['c:ayşe'].src, 'auto');
  assert.equal(st.voices['c:ayşe'].voice, expected);
  assert.deepEqual(st.voices['c:ayşe'].profile, { gender: 'f', age: 'orta', pitch: 'orta', tone: 'sakin', style: 'resmi' });
  assert.deepEqual(pageErrors, []);
});

test('v108.08: açılış cast araması 5,5 sn zaman aşımında akış donmaz; not sessizce gizlenir; 320/360/430 taşmaz', async t => {
  const { page } = await setup(t, { width: 320, height: 720 });
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  await page.evaluate(() => {
    window.__listenMock.prefs.listenAutoListen = false;
    window.__listenMock.castGate = new Promise(() => {});
  });
  await page.locator('#footListen').click();
  await page.waitForFunction(() => !document.querySelector('#listenCastSearchNote').hidden);
  assert.equal(await page.locator('#listenCastSearchNote').textContent(), 'Kişiler aranıyor…');
  for (const width of [320, 360, 430]) {
    await page.setViewportSize({ width, height: 720 });
    await page.waitForTimeout(30);
    const m = await page.evaluate(() => {
      const sheet = document.querySelector('.listenSheet');
      const note = document.querySelector('#listenCastSearchNote').getBoundingClientRect();
      return { overflow: sheet.scrollWidth > sheet.clientWidth + 1, noteRight: note.right, noteW: note.width, inner: window.innerWidth };
    });
    assert.equal(m.overflow, false, `${width}px'te sheet yatay taşmamalı`);
    assert.ok(m.noteRight <= m.inner + 1 && m.noteW > 0, `${width}px'te arama notu görünür ve taşmasız olmalı: ${JSON.stringify(m)}`);
  }
  // 5,5 sn güvenli zaman aşımı sonrası selamlama varsayılan sesle başlar, arama notu gizlenir
  await page.waitForFunction(() => window.__listenMock.speakLog.some(x => x.cacheKey?.kind === 'greet'), null, { timeout: 10000 });
  const greet = await page.evaluate(() => window.__listenMock.speakLog.find(x => x.cacheKey?.kind === 'greet'));
  assert.equal(greet.voice, 'Kore');
  await page.waitForFunction(() => document.querySelector('#listenCastSearchNote').hidden);
  assert.equal(await page.evaluate(() => window.__listenMock.castCalls), 1, 'zaman aşımı ek cast isteği tetiklememeli');
  await page.waitForFunction(() => document.querySelector('#listenStateText').textContent === 'Hazır');
  assert.deepEqual(pageErrors, []);
});
