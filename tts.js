import * as Core from './tts-core.js';

const clampRate = value => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0.5, Math.min(2, n)) : 1;
};

const secretStore = Core.createTtsSecretStore({
  sessionStorage: (() => { try { return window.sessionStorage; } catch { return undefined; } })(),
  readSecrets: () => window.VarakSecretBridge?.read?.(),
  patchSecrets: data => window.VarakSecretBridge?.write?.(data),
});

let cachedKeys = null;
const sample = { audio: null, url: '', controller: null, nativeId: 0, nativeDone: null };
let nativeSequence = 0;
let nativeReady = false;
const nativeReplies = new Map();
const nativeBridge = () => typeof window.VarakTtsNative?.postMessage === 'function' ? window.VarakTtsNative : null;
const refreshStatus = () => { try { window.VarakTtsHost?.updateOrbitStatus?.(); } catch {} };

function nativeCall(op, fields = {}, id = ++nativeSequence) {
  const bridge = nativeBridge();
  if (!bridge) return Promise.resolve(false);
  if (!nativeReady) {
    const reply = event => {
      try {
        const msg = JSON.parse(event.data);
        nativeReplies.get(msg.id)?.(msg.ok === true);
      } catch {}
    };
    if (typeof bridge.addEventListener === 'function') bridge.addEventListener('message', reply);
    else bridge.onmessage = reply;
    nativeReady = true;
  }
  return new Promise(resolve => {
    const finish = ok => { clearTimeout(timer); nativeReplies.delete(id); resolve(ok); };
    const timer = setTimeout(() => finish(false), 5000);
    nativeReplies.set(id, finish);
    try { bridge.postMessage(JSON.stringify({ id, op, ...fields })); }
    catch { finish(false); }
  });
}

async function playNative(audio, rate, signal, done) {
  if (audio.size > 8 * 1024 * 1024) throw new Error('Ses parçası oynatma sınırını aşıyor.');
  const bytes = new Uint8Array(await audio.arrayBuffer());
  if (signal.aborted) return;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  const id = ++nativeSequence;
  sample.nativeId = id;
  sample.nativeDone = done;
  const ok = await nativeCall('play', { rate, audio: btoa(binary) }, id);
  if (!signal.aborted && !ok) done(false);
}

function onNativeEvent(event) {
  if (!event || event.id !== sample.nativeId) return;
  if (event.type === 'ended' || event.type === 'error') sample.nativeDone?.(event.type === 'ended');
}

async function getKeys() {
  const keys = await secretStore.getKeys();
  cachedKeys = { key1: keys?.key1 || '', key2: keys?.key2 || '' };
  refreshStatus();
  return { ...cachedKeys };
}

function getKeysSync() {
  return cachedKeys ? { ...cachedKeys } : null;
}

async function setKeys(keys = {}) {
  const clean = {
    key1: typeof keys.key1 === 'string' ? keys.key1.trim() : '',
    key2: typeof keys.key2 === 'string' ? keys.key2.trim() : '',
  };
  const location = await secretStore.setKeys(clean);
  cachedKeys = { ...clean };
  refreshStatus();
  return location;
}

async function clearKeys() {
  await secretStore.clear();
  cachedKeys = { key1: '', key2: '' };
  refreshStatus();
}

function releaseSampleAudio() {
  if (sample.audio) {
    try { sample.audio.pause(); } catch {}
    sample.audio.onended = null;
    sample.audio.onerror = null;
    sample.audio = null;
  }
  if (sample.url) {
    try { URL.revokeObjectURL(sample.url); } catch {}
    sample.url = '';
  }
}

function stopSample() {
  if (sample.controller) {
    try { sample.controller.abort(); } catch {}
    sample.controller = null;
  }
  releaseSampleAudio();
  if (sample.nativeId) {
    sample.nativeId = 0;
    sample.nativeDone = null;
    void nativeCall('stop');
  }
}

function playSample(options = {}) {
  stopSample();
  const status = event => { try { options.onStatus?.(event); } catch {} };
  const abort = new AbortController();
  sample.controller = abort;
  const client = Core.createGeminiTtsClient({
    getKeys: async () => {
      if (typeof options.getKeys === 'function') return options.getKeys();
      const keys = await secretStore.getKeys();
      cachedKeys = keys;
      return keys;
    },
    fetchImpl: (...args) => window.fetch(...args),
  });
  status({ status: 'loading', message: 'Örnek hazırlanıyor…' });
  (async () => {
    try {
      const result = await Core.synthesizeSample({
        client,
        model: options.ttsModel,
        voice: options.ttsVoice,
        autoFallback: options.ttsAutoFallback !== false,
        signal: abort.signal,
      });
      if (abort.signal.aborted || sample.controller !== abort) return;
      const slotText = result.activeSlot === 1 ? '1. yuva (birincil)' : result.activeSlot === 2 ? '2. yuva (yedek)' : '';
      const fallbackUsed = !!result.fallbackUsed;
      const endedNote = fallbackUsed ? ' — yedek anahtar kullanıldı' : '';
      if (fallbackUsed) {
        status({
          status: 'fallback',
          message: 'Birincil anahtar kota verdi — yedek anahtarla oynatıldı.',
          activeSlot: result.activeSlot,
          fallbackUsed: true,
          fallbackNotice: result.fallbackNotice,
        });
      } else {
        status({
          status: 'playing',
          message: `Örnek oynatılıyor… (${slotText})`,
          activeSlot: result.activeSlot,
          fallbackUsed: false,
        });
      }
      if (abort.signal.aborted || sample.controller !== abort) return;
      if (nativeBridge()) {
        await playNative(result.audio, clampRate(options.ttsRate), abort.signal, ok => {
          if (sample.controller !== abort) return;
          stopSample();
          status({
            status: ok ? 'idle' : 'error', message: ok ? 'Örnek tamamlandı' + endedNote : 'Örnek sesi oynatılamadı.',
            activeSlot: result.activeSlot, fallbackUsed,
          });
        });
        return;
      }
      sample.url = URL.createObjectURL(result.audio);
      const el = new Audio(sample.url);
      el.playbackRate = clampRate(options.ttsRate);
      sample.audio = el;
      el.onended = () => {
        if (sample.audio !== el) return;
        releaseSampleAudio();
        status({ status: 'idle', message: 'Örnek tamamlandı' + endedNote, activeSlot: result.activeSlot, fallbackUsed });
      };
      el.onerror = () => {
        if (sample.audio !== el) return;
        releaseSampleAudio();
        status({ status: 'error', message: 'Örnek sesi oynatılamadı.', activeSlot: result.activeSlot, fallbackUsed });
      };
      try {
        await el.play();
      } catch {
        if (!abort.signal.aborted && sample.controller === abort && sample.audio === el) {
          releaseSampleAudio();
          status({ status: 'error', message: 'Örnek sesi başlatılamadı.' });
        }
      }
    } catch (error) {
      if (abort.signal.aborted || error?.name === 'AbortError' || sample.controller !== abort) return;
      releaseSampleAudio();
      const message = error?.code === 'keys' ? 'Gemini anahtarı gerekli: birincil veya yedek anahtar gir.'
        : error?.code === 'quota' ? 'Gemini kotası veya harcama sınırı aşıldı.'
          : error?.code === 'authentication' ? 'Gemini anahtarı kabul edilmedi.'
            : error?.code === 'network' ? 'Ağ hatası — internet bağlantını kontrol et.'
              : error?.code === 'configuration' ? 'Seçili model veya ses geçersiz.'
                : error?.message || 'Örnek oynatılamadı.';
      status({ status: 'error', message, code: error?.code || 'unknown' });
    }
  })();
  return true;
}

if (typeof window !== 'undefined') {
  window.VarakTts = { getKeys, getKeysSync, setKeys, clearKeys, playSample, stopSample, onNativeEvent };
  window.addEventListener?.('pagehide', stopSample);
  secretStore.getKeys().then(keys => {
    cachedKeys = { key1: keys?.key1 || '', key2: keys?.key2 || '' };
    refreshStatus();
  }).catch(() => {});
}
