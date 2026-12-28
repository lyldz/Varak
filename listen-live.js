/* Varak Dinle Canlı Mod (Gemini Live API) WebView köprü istemcisi.
   Android VarakListenLive WebMessageListener üzerinden native ses + WebSocket oturumunu yönetir. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.VarakListenLiveClient = factory(root);
})(typeof self !== 'undefined' ? self : globalThis, function (root) {
  'use strict';

  const core = () => root.VarakListenLiveCore;
  const bridge = () => (typeof root.VarakListenLive?.postMessage === 'function' ? root.VarakListenLive : null);
  const isSupported = () => !!bridge();

  const CONNECT_GUARD_MS = 15000;
  let seq = 0;
  let boundBridge = null;
  let active = null; // { id, state, stage, startedAt, connectedAt, inputBytes, outputBytes, usage, userBuf, modelBuf, timer, connectTimer, callbacks }

  function bindBridge(b) {
    if (!b || boundBridge === b) return;
    const onMsg = event => {
      let msg;
      try { msg = JSON.parse(typeof event === 'string' ? event : event?.data || '{}'); }
      catch { return; }
      handleNativeMessage(msg);
    };
    try {
      if (typeof b.addEventListener === 'function') b.addEventListener('message', onMsg);
      else b.onmessage = onMsg;
    } catch {
      b.onmessage = onMsg;
    }
    boundBridge = b;
  }

  function postBridge(payload) {
    const b = bridge();
    if (!b) return false;
    bindBridge(b);
    try {
      b.postMessage(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  function clearTicker(sess) {
    if (sess && sess.timer) {
      clearInterval(sess.timer);
      sess.timer = 0;
    }
    if (sess && sess.connectTimer) {
      clearTimeout(sess.connectTimer);
      sess.connectTimer = 0;
    }
  }

  function armConnectGuard(sess) {
    if (!sess) return;
    if (sess.connectTimer) clearTimeout(sess.connectTimer);
    sess.connectTimer = setTimeout(() => {
      if (!sess || sess !== active) return;
      if (sess.state !== 'connecting' && sess.state !== 'reconnecting') return;
      const stage = sess.stage || 'setup';
      const detail = stage === 'setup' ? 'setup_timeout' : `${stage}_timeout`;
      clearTicker(sess);
      active = null;
      postBridge({ id: sess.id, op: 'disconnect', reason: 'timeout' });
      sess.callbacks?.onError?.('network', detail);
    }, CONNECT_GUARD_MS);
  }

  function emitMetrics(sess) {
    if (!sess || sess !== active) return;
    const C = core();
    if (!C) return;
    const elapsedMs = sess.startedAt ? Math.max(0, Date.now() - sess.startedAt) : 0;
    const est = C.estimateLiveCost({
      elapsedMs,
      inputBytes: sess.inputBytes,
      outputBytes: sess.outputBytes,
      usage: sess.usage,
    });
    const label = C.formatLiveStatus({
      elapsedMs,
      costUsd: est.usd,
      state: sess.state,
      stage: sess.stage,
      model: sess.activeModel || '',
    });
    sess.callbacks?.onMetrics?.({
      elapsedMs,
      costUsd: est.usd,
      source: est.source,
      label,
      state: sess.state,
      stage: sess.stage,
      activeModel: sess.activeModel || '',
      interrupted: sess.interruptedCount || 0,
    });
  }

  function startTicker(sess) {
    clearTicker(sess);
    emitMetrics(sess);
    if (!sess || sess !== active) return;
    sess.timer = setInterval(() => emitMetrics(sess), 1000);
  }

  function appendTranscript(prev, chunk) {
    const piece = String(chunk || '');
    if (!piece) return prev;
    if (!prev) return piece.trimStart();
    return prev + piece;
  }

  function cleanTranscriptText(text) {
    const C = core();
    const raw = String(text ?? '');
    if (C && typeof C.cleanLiveTranscript === 'function') return C.cleanLiveTranscript(raw);
    return raw.replace(/\s+/g, ' ').trim();
  }

  function commitTurn(sess, interrupted) {
    if (!sess) return;
    const q = cleanTranscriptText(sess.userBuf);
    const a = String(sess.modelBuf || '').replace(/\s+/g, ' ').trim();
    sess.userBuf = '';
    sess.modelBuf = '';
    if (q || a) {
      sess.callbacks?.onTurnComplete?.({
        q: q || '(Sesli soru)',
        a,
        interrupted: !!interrupted,
      });
    }
  }

  // Yalnız kesilen asistan yanıtını kapatır; o sırada başlamış olabilecek yeni kullanıcı
  // transkriptini (userBuf) korur, böylece barge-in sırasında yeni soru kaybolmaz.
  function commitInterruptedModel(sess) {
    if (!sess) return;
    const a = String(sess.modelBuf || '').replace(/\s+/g, ' ').trim();
    sess.modelBuf = '';
    if (a) {
      sess.callbacks?.onTurnComplete?.({
        q: '',
        a,
        interrupted: true,
      });
    }
  }

  // Live usageMetadata oturum boyunca kümülatif gelebiliyor; aynı değerlerin tekrarı
  // (veya artan anlık görüntü) çift sayılmasın diye yalnız artış eklenir. Artımlı rapor
  // gelirse (alanlardan biri geriye düşerse) yeni dilim doğrudan eklenir.
  function mergeUsage(sess, msg) {
    const raw = {
      promptTokens: Math.max(0, Number(msg.promptTokens) || 0),
      cachedTokens: Math.max(0, Number(msg.cachedTokens) || 0),
      responseTokens: Math.max(0, Number(msg.responseTokens) || 0),
      audioInputTokens: Math.max(0, Number(msg.audioInputTokens) || 0),
      audioOutputTokens: Math.max(0, Number(msg.audioOutputTokens) || 0),
    };
    if (!sess.usage) {
      sess.usage = { promptTokens: 0, cachedTokens: 0, responseTokens: 0, audioInputTokens: 0, audioOutputTokens: 0 };
      sess.usageLast = null;
    }
    const last = sess.usageLast;
    let add = raw;
    if (last) {
      const monotonic = raw.promptTokens >= last.promptTokens
        && raw.cachedTokens >= last.cachedTokens
        && raw.responseTokens >= last.responseTokens
        && raw.audioInputTokens >= last.audioInputTokens
        && raw.audioOutputTokens >= last.audioOutputTokens;
      if (monotonic) {
        add = {
          promptTokens: raw.promptTokens - last.promptTokens,
          cachedTokens: raw.cachedTokens - last.cachedTokens,
          responseTokens: raw.responseTokens - last.responseTokens,
          audioInputTokens: raw.audioInputTokens - last.audioInputTokens,
          audioOutputTokens: raw.audioOutputTokens - last.audioOutputTokens,
        };
      }
    }
    for (const key of Object.keys(add)) sess.usage[key] += add[key];
    sess.usageLast = raw;
  }

  function shouldRefreshContext(sess) {
    const C = core();
    const limit = C?.SESSION_REFRESH_MS || (8 * 60 * 1000);
    return !!(sess && sess.connectedAt && (Date.now() - sess.connectedAt) >= limit);
  }

  function handleNativeMessage(msg) {
    if (!msg || !active || msg.id !== active.id) return;
    const sess = active;
    const type = msg.type;

    if (type === 'state') {
      const next = String(msg.state || 'idle');
      const reason = String(msg.reason || '');
      if (msg.activeModel) sess.activeModel = String(msg.activeModel).replace(/^models\//i, '').trim();
      sess.state = next;
      if (next === 'connecting' || next === 'reconnecting') {
        if (reason) sess.stage = reason.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase().slice(0, 20);
        if (sess.stage === 'perm') {
          if (sess.connectTimer) { clearTimeout(sess.connectTimer); sess.connectTimer = 0; }
        } else {
          armConnectGuard(sess);
        }
      } else {
        sess.stage = '';
        if (sess.connectTimer) {
          clearTimeout(sess.connectTimer);
          sess.connectTimer = 0;
        }
      }
      if ((next === 'listening' || next === 'speaking') && !sess.connectedAt) {
        sess.connectedAt = Date.now();
      }
      if (next === 'idle') {
        clearTicker(sess);
        if (sess.modelBuf.trim()) commitTurn(sess, true);
        if (active === sess) active = null;
        sess.callbacks?.onState?.('idle', reason);
        return;
      }
      emitMetrics(sess);
      sess.callbacks?.onState?.(next, reason);
      return;
    }

    if (type === 'rms') {
      sess.callbacks?.onRms?.(Number(msg.level) || 0);
      return;
    }

    if (type === 'speakingStart') {
      sess.callbacks?.onSpeakingStart?.(Number(msg.turnSeq) || 1);
      return;
    }

    if (type === 'transcript') {
      const role = msg.role === 'user' ? 'user' : 'model';
      const text = String(msg.text || '');
      if (role === 'user') {
        sess.userBuf = appendTranscript(sess.userBuf, text);
        const shown = cleanTranscriptText(sess.userBuf);
        if (shown) sess.callbacks?.onTranscript?.({ role: 'user', text: shown, finished: !!msg.finished });
      } else {
        sess.modelBuf = appendTranscript(sess.modelBuf, text);
        sess.callbacks?.onTranscript?.({ role: 'model', text: sess.modelBuf.trim(), finished: !!msg.finished });
      }
      return;
    }

    if (type === 'interrupted') {
      sess.interruptedCount = (sess.interruptedCount || 0) + 1;
      commitInterruptedModel(sess);
      sess.callbacks?.onInterrupted?.();
      emitMetrics(sess);
      return;
    }

    if (type === 'usage') {
      if (msg.activeModel) sess.activeModel = String(msg.activeModel).replace(/^models\//i, '').trim();
      mergeUsage(sess, msg);
      if (Number.isFinite(Number(msg.inputBytes))) sess.inputBytes = Math.max(sess.inputBytes, Number(msg.inputBytes));
      if (Number.isFinite(Number(msg.outputBytes))) sess.outputBytes = Math.max(sess.outputBytes, Number(msg.outputBytes));
      emitMetrics(sess);
      return;
    }

    if (type === 'turnComplete') {
      if (Number.isFinite(Number(msg.inputBytes))) sess.inputBytes = Math.max(sess.inputBytes, Number(msg.inputBytes));
      if (Number.isFinite(Number(msg.outputBytes))) sess.outputBytes = Math.max(sess.outputBytes, Number(msg.outputBytes));
      commitTurn(sess, !!msg.interrupted);
      emitMetrics(sess);
      if (shouldRefreshContext(sess)) {
        sess.callbacks?.onRefreshNeeded?.();
      }
      return;
    }

    if (type === 'keySlot') {
      sess.callbacks?.onKeySlot?.({ slot: Number(msg.slot) || 1, fallbackUsed: !!msg.fallbackUsed });
      return;
    }

    if (type === 'error') {
      clearTicker(sess);
      if (active === sess) active = null;
      const safeDetail = typeof msg.detail === 'string'
        ? msg.detail.replace(/[^A-Za-z0-9_.:@-]/g, '').slice(0, 64)
        : '';
      sess.callbacks?.onError?.(String(msg.code || 'network'), safeDetail);
    }
  }

  function connect({
    context,
    cast,
    character,
    who,
    voice,
    turns = [],
    initialText = '',
    autoFallback = true,
    silenceSleepMs,
    callbacks = {},
  } = {}) {
    disconnect('replace');
    if (!isSupported()) {
      callbacks.onError?.('unsupported');
      return false;
    }
    const C = core();
    if (!C) {
      callbacks.onError?.('no-config');
      return false;
    }
    const contextText = C.buildLiveContext(context, cast);
    const systemPrompt = C.buildLiveSystemPrompt({
      bookTitle: context?.title || '',
      who,
      character,
      contextText,
    });
    const { setup } = C.buildLiveSetup({
      model: C.GEMINI_LIVE_MODEL,
      voice,
      systemPrompt,
    });
    const recap = turns && turns.length ? C.buildRefreshRecap(turns, 4) : '';
    const id = ++seq;
    const sess = {
      id,
      state: 'connecting',
      stage: '',
      startedAt: Date.now(),
      connectedAt: 0,
      inputBytes: 0,
      outputBytes: 0,
      usage: null,
      usageLast: null,
      userBuf: initialText ? String(initialText).trim() : '',
      modelBuf: '',
      activeModel: '',
      interruptedCount: 0,
      timer: 0,
      connectTimer: 0,
      callbacks,
    };
    active = sess;
    startTicker(sess);
    if (active !== sess) return false;
    armConnectGuard(sess);

    const ok = postBridge({
      id,
      op: 'connect',
      setup,
      recap,
      initialText: initialText ? String(initialText).trim() : '',
      autoFallback: autoFallback !== false,
      silenceSleepMs: Number.isFinite(Number(silenceSleepMs)) ? Number(silenceSleepMs) : C.SILENCE_SLEEP_MS,
    });
    if (!ok) {
      clearTicker(sess);
      if (active === sess) active = null;
      callbacks.onError?.('network');
      return false;
    }
    return true;
  }

  function sendText(text) {
    const clean = String(text || '').trim();
    if (!active || !clean) return false;
    active.userBuf = clean;
    active.modelBuf = '';
    active.callbacks?.onTranscript?.({ role: 'user', text: clean, finished: true });
    return postBridge({ id: active.id, op: 'sendText', text: clean });
  }

  function interrupt() {
    if (!active) return false;
    return postBridge({ id: active.id, op: 'interrupt' });
  }

  function disconnect(reason = 'user') {
    const sess = active;
    if (!sess) return;
    active = null;
    clearTicker(sess);
    postBridge({ id: sess.id, op: 'disconnect', reason: String(reason || 'user') });
  }

  function isActive() {
    return !!active && active.state !== 'idle';
  }

  function getState() {
    return active ? active.state : 'idle';
  }

  // Android'de native onPause arka planı yönetir (izin penceresi visibilityState'i hidden yapabilir, iptal etmesin).
  root.document?.addEventListener('visibilitychange', () => {
    if (root.document.visibilityState === 'hidden' && active && !isSupported()) {
      disconnect('background');
    }
  });
  root.addEventListener?.('pagehide', () => {
    if (active) disconnect('pagehide');
  });

  return {
    isSupported,
    connect,
    sendText,
    interrupt,
    disconnect,
    isActive,
    getState,
  };
});
