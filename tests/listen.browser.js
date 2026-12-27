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
    castCalls: 0,
    questions: ['Soru 1', 'Soru 2', 'Soru 3', 'Soru 4', 'Soru 5'],
    qError: null,
    qDelay: 0,
    askError: null,
    askDelay: 0,
    askReply: 'Cevap metni.',
    speakError: null,
    speakDelay: 0,
    speakCalls: 0,
    micSupported: true,
    startError: null,
    startDelay: 0,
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
  window.VarakListenHost = {
    getCur: () => window.__listenMock.book,
    getFv: () => ({}),
    getView: () => ({}),
    getToc: () => [],
    getLocation: () => ({ cfi: 'cfi', pct: 0.2, spine: 0 }),
    cfg: () => ({ provider: 'gemini', key: window.__listenMock.cfgKey, base: '' }),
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
  window.VarakListenCore = {
    NARRATOR_ID: 'narrator',
    DEFAULT_SPEED: 1,
    clampSpeed: v => Math.max(0.5, Math.min(2, Math.round(Number(v) * 10) / 10)),
    pickCast: raw => Array.isArray(raw) ? raw : (raw && Array.isArray(raw.cast) ? raw.cast : []),
    buildCastPrompt: () => '',
    parseCast: x => x,
    buildQuestionsPrompt: () => '',
    parseQuestions: x => x,
    buildChatPrompt: () => '',
    getCharacterStyle: name => ({ greeting: `${name} seninle konuşuyor.` }),
    nextState: (cur, target) => target || cur,
    classifyError: err => {
      if (!err) return 'generic';
      if (typeof err === 'string') return err;
      if (err.kind) return err.kind;
      if (err.status === 401 || err.status === 403) return 'auth';
      if (err.status === 429) return 'quota';
      const msg = String(err.message || '').toLowerCase();
      if (/offline|internet/.test(msg)) return 'offline';
      return 'generic';
    },
    sanitizeThread: t => t,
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
    return Promise.resolve(true);
  }
  window.VarakListenNet = {
    collectReadContext: async () => { window.__listenMock.log('collectReadContext'); return { bookId: window.__listenMock.book.id }; },
    fetchCast: async ctx => {
      window.__listenMock.castCalls++;
      window.__listenMock.log('fetchCast', ctx);
      if (window.__listenMock.castDelay) await delay(window.__listenMock.castDelay);
      if (window.__listenMock.castError) throw window.__listenMock.castError;
      return window.__listenMock.cast.slice();
    },
    fetchQuestions: async q => {
      window.__listenMock.log('fetchQuestions', q);
      if (window.__listenMock.qDelay) await delay(window.__listenMock.qDelay);
      if (window.__listenMock.qError) throw window.__listenMock.qError;
      return window.__listenMock.questions.slice();
    },
    askCharacter: async req => {
      window.__listenMock.log('askCharacter', req);
      if (window.__listenMock.askDelay) await delay(window.__listenMock.askDelay);
      if (window.__listenMock.askError) throw window.__listenMock.askError;
      return window.__listenMock.askReply;
    },
    speakText: async req => {
      window.__listenMock.speakCalls++;
      window.__listenMock.log('speakText', req);
      if (window.__listenMock.speakDelay) await delay(window.__listenMock.speakDelay);
      if (window.__listenMock.speakError) throw window.__listenMock.speakError;
      return true;
    },
    stopSpeaking: () => window.__listenMock.log('stopSpeaking'),
    startListening: async () => {
      window.__listenMock.log('startListening');
      if (window.__listenMock.startDelay) await delay(window.__listenMock.startDelay);
      if (window.__listenMock.startError) throw window.__listenMock.startError;
      return { ok: true };
    },
    stopListening: async () => {
      window.__listenMock.stopCalls++;
      window.__listenMock.log('stopListening');
      if (window.__listenMock.stopDelay) await delay(window.__listenMock.stopDelay);
      return window.__listenMock.stopResult;
    },
    cancelListening: () => window.__listenMock.log('cancelListening'),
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
  page.setDefaultTimeout(6000);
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
      castError: null, castDelay: 0, cast: u.cast !== undefined ? u.cast : ['Alice', 'Bob'],
      questions: u.questions !== undefined ? u.questions : ['Soru 1', 'Soru 2', 'Soru 3', 'Soru 4', 'Soru 5'], qError: null,
      askError: null, askDelay: 0, askReply: u.askReply !== undefined ? u.askReply : 'Cevap metni.',
      speakError: null, speakDelay: 0, speakCalls: 0,
      micSupported: true, startError: null, stopResult: u.stopResult !== undefined ? u.stopResult : { text: 'Merhaba' },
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
  const topAndQ = await measure(['#listenMore', '#listenClose', '#listenPerson', '#listenMic', '#listenTextToggle', '.listenQ']);
  for (const sel of ['#listenMore', '#listenClose', '#listenPerson', '.listenQ']) {
    assert.ok(topAndQ[sel] && topAndQ[sel].w >= 44 && topAndQ[sel].h >= 44, `${sel} ≥44×44: ${JSON.stringify(topAndQ[sel])}`);
  }
  for (const sel of ['#listenMic', '#listenTextToggle']) {
    assert.ok(topAndQ[sel] && topAndQ[sel].w >= 48 && topAndQ[sel].h >= 48, `${sel} 48×48: ${JSON.stringify(topAndQ[sel])}`);
  }
  await page.locator('#listenTextToggle').click();
  const textTargets = await measure(['#listenVoiceBack', '#listenSend', '#listenIn']);
  for (const sel of ['#listenVoiceBack', '#listenSend']) {
    assert.ok(textTargets[sel] && textTargets[sel].w >= 48 && textTargets[sel].h >= 48, `${sel} 48×48: ${JSON.stringify(textTargets[sel])}`);
  }
  assert.ok(textTargets['#listenIn'].h >= 44, '#listenIn ≥44');
  await page.locator('#listenVoiceBack').click();

  await page.locator('#listenPerson').click();
  await page.waitForSelector('#listenCastList .listenCastRow');
  const castRow = await measure(['.listenCastRow']);
  assert.ok(castRow['.listenCastRow'].w >= 44 && castRow['.listenCastRow'].h >= 56, `kişi satırı ≥56: ${JSON.stringify(castRow['.listenCastRow'])}`);
  await page.keyboard.press('Escape');

  await page.locator('#listenMore').click();
  await page.waitForFunction(() => !document.querySelector('#listenMenu').hidden);
  const menuRows = await measure(['#listenClearRow', '#listenVoiceRow', '#listenSpeedRow']);
  for (const sel of ['#listenClearRow', '#listenVoiceRow', '#listenSpeedRow']) {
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
    const sels = ['.listenSheet', '#listenOrb', '#listenOrb .listenOrbRing', '#listenMenu', '#listenTextPane', '#listenMic', '#listenMore'];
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

test('prefers-reduced-motion: küre animasyonu ve geçişler kapanır, statik durum metinleri kalır', async t => {
  const { page } = await setup(t, { width: 360, height: 720 }, { reducedMotion: 'reduce' });
  await openListen(page);
  await pointerDown(page, '#listenMic');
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
  await pointerUp(page);
  assert.equal(listening.animName, 'none');
  assert.ok(listening.durations.every(d => d === '0s' || d === 'none' || d === '0ms'), `geçişler kapalı: ${listening.durations}`);
  assert.equal(listening.stateText, 'Dinliyor…');
  assert.equal(listening.visible, true);

  await closeListen(page);
  await openListen(page);
  await page.evaluate(() => { window.__listenMock.askDelay = 400; window.__listenMock.askReply = 'Gecikmeli cevap'; });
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
});

test('kişi listesi: yükleniyor iskeleti, boş durum ve hata + Tekrar dene', async t => {
  const { page } = await setup(t);
  await openListen(page);
  await page.waitForSelector('.listenQ');
  await page.evaluate(() => { window.__listenMock.castDelay = 250; });
  await page.locator('#listenPerson').click();
  const loading = await page.evaluate(() => ({
    hidden: document.querySelector('#listenCastLoading').hidden,
    text: document.querySelector('#listenCastLoading').textContent,
    skel: document.querySelectorAll('#listenCastLoading .listenSkelRow').length,
    role: document.querySelector('#listenCastLoading').getAttribute('role'),
  }));
  assert.equal(loading.hidden, false);
  assert.match(loading.text, /Kişiler hazırlanıyor…/);
  assert.equal(loading.skel, 3);
  assert.equal(loading.role, 'status');
  await page.waitForSelector('#listenCastList .listenCastRow:not(.listenCastNarrator)');
  const narrator = await page.locator('#listenCastList .listenCastRow').first().textContent();
  assert.equal(narrator, 'Anlatıcı');

  await closeListen(page);
  await resetMock(page, { cast: [] });
  await openListen(page);
  await page.evaluate(() => { window.__listenMock.castLoaded = false; });
  await page.locator('#listenPerson').click();
  await page.waitForFunction(() => !document.querySelector('#listenCastEmpty').hidden);
  assert.equal(await page.locator('#listenCastEmpty').textContent(), 'Henüz karakter çıkmadı. Anlatıcı ile konuşabilirsin.');
  const narratorVisible = await page.locator('#listenCastList .listenCastNarrator').isVisible();
  assert.equal(narratorVisible, true);
  assert.equal(await page.locator('#listenCastList .listenCastNarrator').getAttribute('aria-selected'), 'true');

  await closeListen(page);
  await resetMock(page);
  await openListen(page);
  await page.evaluate(() => { window.__listenMock.castError = { status: 500 }; });
  await page.locator('#listenPerson').click();
  await page.waitForFunction(() => !document.querySelector('#listenCastError').hidden);
  assert.match(await page.locator('#listenCastError').textContent(), /Kişiler yüklenemedi\./);
  assert.equal(await page.locator('#listenCastRetry').textContent(), 'Tekrar dene');
  await page.evaluate(() => { window.__listenMock.castError = null; });
  await page.locator('#listenCastRetry').click();
  await page.waitForSelector('#listenCastList .listenCastRow:not(.listenCastNarrator)');
  assert.equal(await page.locator('#listenCastError').isHidden(), true);
});

test('mikrofon: destek yok, izin reddi, kısa dokunuş kilitli dinleme, basılı tut gönderimi ve durum geçişleri', async t => {
  const { page } = await setup(t);
  await openListen(page);
  await page.evaluate(() => { window.__listenMock.micSupported = false; });
  await page.locator('#listenMic').click();
  await page.waitForFunction(() => !document.querySelector('#listenError').hidden);
  assert.match(await page.locator('#listenError').textContent(), /Bu cihazda ses tanıma yok\. Yazarak sorabilirsin\./);
  assert.equal(await page.locator('#listenErrPrimary').textContent(), 'Yazılı sohbet');

  await closeListen(page);
  await resetMock(page);
  await openListen(page);
  await page.evaluate(() => { window.__listenMock.startError = { kind: 'mic-denied' }; });
  await page.locator('#listenMic').click();
  await page.waitForFunction(() => !document.querySelector('#listenError').hidden);
  assert.match(await page.locator('#listenError').textContent(), /Mikrofon izni kapalı\. Ayarlardan Varak için mikrofonu aç ya da yazarak sor\./);
  assert.equal(await page.locator('#listenErrPrimary').textContent(), 'Yazılı sohbet');
  assert.equal(await page.locator('#listenErrRetry').textContent(), 'Tekrar dene');

  await closeListen(page);
  await resetMock(page, { stopResult: { text: 'Kilitli soru' }, askReply: 'Kilitli cevap' });
  await openListen(page);
  await pointerDown(page, '#listenMic');
  await page.waitForTimeout(50);
  await pointerUp(page);
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'listening');
  assert.equal(await page.locator('#listenMic').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#listenMicHint').textContent(), 'Durdurmak için dokun');
  await page.waitForFunction(() => window.__listenMock.calls.some(c => c.name === 'startListening'));
  await page.locator('#listenMic').click();
  await waitCalls(page, 'askCharacter');
  const lockedAsk = await page.evaluate(() => window.__listenMock.calls.filter(c => c.name === 'askCharacter').slice(-1)[0].arg);
  assert.equal(lockedAsk.text, 'Kilitli soru');

  await closeListen(page);
  await resetMock(page, { stopResult: { text: 'Tutuldu' }, askReply: 'Tutma cevabı' });
  await openListen(page);
  await pointerDown(page, '#listenMic');
  await page.waitForTimeout(320);
  await pointerUp(page);
  await waitCalls(page, 'askCharacter');
  const holdAsk = await page.evaluate(() => window.__listenMock.calls.filter(c => c.name === 'askCharacter').slice(-1)[0].arg);
  assert.equal(holdAsk.text, 'Tutuldu');
  assert.equal(await page.evaluate(() => window.__listenMock.stopCalls >= 1), true);

  await closeListen(page);
  await resetMock(page, { stopResult: { text: 'Durum sorusu' }, askReply: 'Durum cevabı' });
  await page.evaluate(() => { window.__listenMock.askDelay = 150; window.__listenMock.speakDelay = 180; });
  await openListen(page);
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
  await page.waitForFunction(() => document.querySelector('#listenOrb').dataset.state === 'idle');
  await page.waitForFunction(() => {
    const s = window.__states;
    const i = s.indexOf('thinking'), j = s.indexOf('speaking');
    return i >= 0 && j > i && s.lastIndexOf('idle') > j;
  });
  assert.equal(await page.locator('#listenStateText').textContent(), 'Hazır');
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
  await page.locator('#listenTtsRetry').click();
  await page.waitForFunction(() => window.__listenMock.speakCalls >= 2);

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
  assert.match(selectedBefore, /✓/);
  const fifth = page.locator('#listenVoiceList .listenVoiceRow').nth(5);
  const fifthName = await fifth.locator('span').first().textContent();
  await fifth.click();
  assert.equal(await page.evaluate(() => localStorage.getItem('varak.listenVoice')), fifthName);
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
  assert.equal(await page.evaluate(() => localStorage.getItem('varak.listenSpeed')), '2');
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
    id: 'book-1|narrator', bookId: 'book-1', who: 'narrator', displayName: 'Anlatıcı', updatedAt: Date.now(),
    turns: [{ role: 'user', text: 'Eski soru' }, { role: 'character', text: 'Eski cevap' }],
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
