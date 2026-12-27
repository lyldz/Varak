const DEFAULT_MODEL = 'gemini-3.8-flash-tts';
const DEFAULT_VOICE = 'Kore';
const MODELS = new Set([DEFAULT_MODEL, 'gemini-3.8-flash-lite-tts']);
const SAMPLE_TEXT = 'Merhaba, Varak ile kitaplarınızı sesli dinleyebilirsiniz.';
const FALLBACK_NOTICE = 'Sesli okuma yedek Gemini anahtarıyla devam ediyor.';
const DB_NAME = 'varak-tts-audio';
const SECRET_FIELDS = ['geminiTtsKey1', 'geminiTtsKey2'];
const ABBREVIATIONS = new Set([
  'dr', 'prof', 'doç', 'yrd', 'yrd.doç', 'sn', 'av', 'uzm', 'öğr', 'bkz', 'vb', 'vs', 'vd',
  'örn', 'ör', 'sf', 's', 'sy', 'no', 'mah', 'cad', 'sok', 'apt', 'tel', 'mr', 'mrs', 'ms',
  'st', 'jr', 'sr', 'etc', 'e.g', 'i.e',
]);

function integerBetween(value, min, max, fallback) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
}

function lastBoundary(boundaries, limit) {
  let left = 0;
  let right = boundaries.length;
  while (left < right) {
    const middle = (left + right) >>> 1;
    if (boundaries[middle] <= limit) left = middle + 1;
    else right = middle;
  }
  return boundaries[left - 1] ?? 0;
}

export function splitTtsChunks(text, { minChars = 500, maxChars = 1000 } = {}) {
  const source = typeof text === 'string' ? text.replace(/\r\n?/g, '\n').trim() : '';
  if (!source) return [];
  const max = integerBetween(maxChars, 2, Number.MAX_SAFE_INTEGER, 1000);
  const min = integerBetween(minChars, 1, max, Math.min(500, max));
  const paragraphs = Array.from(source.matchAll(/\n[^\S\n]*\n/g), match => match.index);
  const spaces = Array.from(source.matchAll(/\s+/g), match => match.index);
  const sentences = [];
  for (const match of source.matchAll(/([.!?…]+)[”’"'»)\]]*(?=\s|$)/gu)) {
    if (match[1] === '.') {
      const token = source.slice(Math.max(0, match.index - 32), match.index).match(/[\p{L}.]+$/u)?.[0];
      const word = token?.toLowerCase();
      if (word && (word.length === 1 || ABBREVIATIONS.has(word) || /^(?:\p{L}\.)+\p{L}$/u.test(word))) continue;
    }
    sentences.push(match.index + match[0].length);
  }

  const chunks = [];
  let start = 0;
  while (start < source.length) {
    const limit = Math.min(start + max, source.length);
    let end = limit;
    if (limit < source.length) {
      const paragraph = lastBoundary(paragraphs, limit);
      const sentence = lastBoundary(sentences, limit);
      const space = lastBoundary(spaces, limit);
      if (paragraph >= start + min) end = paragraph;
      else if (sentence >= start + min) end = sentence;
      else if (Math.max(paragraph, sentence) > start) end = Math.max(paragraph, sentence);
      else if (space > start) end = space;
      else if (/[\uD800-\uDBFF]/.test(source[end - 1])) end--;
    }
    chunks.push(source.slice(start, end).trim());
    start = end;
    while (start < source.length && /\s/.test(source[start])) start++;
  }
  return chunks;
}

export function pcm16ToWav(pcm, { sampleRate = 24000, channels = 1 } = {}) {
  const bytes = ArrayBuffer.isView(pcm) ? new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
    : pcm instanceof ArrayBuffer ? new Uint8Array(pcm) : null;
  const frameSize = channels * 2;
  if (!bytes || !bytes.length || bytes.length > 0xffffffff - 36 ||
      !Number.isInteger(channels) || channels < 1 || channels > 32 || bytes.length % frameSize ||
      !Number.isInteger(sampleRate) || sampleRate < 1 || sampleRate * frameSize > 0xffffffff) {
    throw new Error('Geçersiz PCM ses verisi.');
  }
  const wav = new Uint8Array(44 + bytes.length);
  const header = new DataView(wav.buffer);
  wav.set([82, 73, 70, 70], 0); // RIFF
  header.setUint32(4, wav.length - 8, true);
  wav.set([87, 65, 86, 69, 102, 109, 116, 32], 8); // WAVEfmt
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, channels, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * frameSize, true);
  header.setUint16(32, frameSize, true);
  header.setUint16(34, 16, true);
  wav.set([100, 97, 116, 97], 36); // data
  header.setUint32(40, bytes.length, true);
  wav.set(bytes, 44);
  return wav;
}

const abortError = () => new DOMException('Sesli okuma isteği iptal edildi.', 'AbortError');
function checkAbort(signal) {
  if (signal?.aborted) throw abortError();
}

function ttsError(code, message, status) {
  const error = new Error(message);
  error.code = code;
  if (Number.isInteger(status)) error.status = status;
  return error;
}

function rejectionCode(status, apiError) {
  const details = Array.isArray(apiError?.details) ? apiError.details : [];
  const text = [apiError?.status, apiError?.message, ...details.map(detail => JSON.stringify(detail))].join(' ');
  // Gemini's generic 429 message can mention plan and billing details.
  if (/spend|budget|billing[_ -]+(?:limit|cap|disabled|not[_ -]enabled|quota|(?:is |must be )?required)|payment[_ -]+required|insufficient[_ -]?quota|hard[_ -]?quota|daily|per[_ -]?day|\b[rt]pd\b/i.test(text)) return 'quota';
  if (status === 401 || /api[_ ]key[_ ]invalid/i.test(text)) return 'authentication';
  if (status === 429 || /rate[_ -]?limit|per[_ -]?minute|\b[rt]pm\b|RetryInfo|resource[_ ]exhausted/i.test(text)) return 'rate_limit';
  if (/quota/i.test(text)) return 'quota';
  if (status === 403) return 'authentication';
  return 'request';
}

function retryDelayMs(response, apiError, now) {
  const header = response.headers?.get?.('Retry-After')?.trim();
  const delays = [];
  if (header) delays.push(/^\d+(?:\.\d+)?$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now);
  if (Array.isArray(apiError?.details)) {
    for (const { retryDelay } of apiError.details.filter(Boolean)) {
      if (typeof retryDelay === 'string' && /^\d+(?:\.\d+)?s$/.test(retryDelay)) {
        delays.push(Number.parseFloat(retryDelay) * 1000);
      } else if (retryDelay && typeof retryDelay === 'object') {
        delays.push(Number(retryDelay.seconds ?? 0) * 1000 + Number(retryDelay.nanos ?? 0) / 1e6);
      }
    }
  }
  return Math.max(0, ...delays.filter(delay => Number.isFinite(delay) && delay > 0));
}

function readAudio(payload) {
  for (const candidate of payload?.candidates ?? []) {
    for (const part of candidate?.content?.parts ?? []) {
      const audio = part?.inlineData;
      const mime = typeof audio?.mimeType === 'string' ? audio.mimeType.toLowerCase() : '';
      const format = mime.split(';', 1)[0].trim();
      if (typeof audio?.data !== 'string' || !audio.data || !['audio/l16', 'audio/wav'].includes(format)) continue;
      const bytes = Uint8Array.from(atob(audio.data), char => char.charCodeAt(0));
      if (format === 'audio/wav') {
        if (bytes.length <= 44 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'RIFF' ||
            String.fromCharCode(...bytes.subarray(8, 12)) !== 'WAVE') continue;
        return new Blob([bytes], { type: 'audio/wav' });
      }
      const sampleRate = Number(mime.match(/;\s*rate\s*=\s*(\d+)/)?.[1] ?? 24000);
      const channels = Number(mime.match(/;\s*channels\s*=\s*(\d+)/)?.[1] ?? 1);
      return new Blob([pcm16ToWav(bytes, { sampleRate, channels })], { type: 'audio/wav' });
    }
  }
  return null;
}

const cleanKey = value => typeof value === 'string' ? value.trim() : '';

export function createGeminiTtsClient({
  getKeys, fetchImpl = globalThis.fetch?.bind(globalThis),
  baseUrl = 'https://generativelanguage.googleapis.com', now = Date.now,
} = {}) {
  const endpoint = baseUrl.replace(/\/+$/, '').replace(/\/v1beta$/, '') + '/v1beta/models/';
  let keyPair;
  let primaryBlockedUntil = 0;

  function resetCooldown() {
    keyPair = undefined;
    primaryBlockedUntil = 0;
  }

  async function request(key, model, body, signal) {
    let response;
    try {
      response = await fetchImpl(endpoint + model + ':generateContent', {
        method: 'POST', signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body,
      });
    } catch {
      checkAbort(signal);
      throw ttsError('network', 'Gemini ses hizmetine bağlanılamadı.');
    }
    checkAbort(signal);
    const payload = await Promise.resolve().then(() => response.json()).catch(() => null);
    checkAbort(signal);
    if (!response.ok || payload?.error) {
      const status = response.ok ? payload?.error?.code : response.status;
      const code = rejectionCode(status, payload?.error);
      const message = {
        rate_limit: 'Gemini dakikalık istek sınırına ulaşıldı — birkaç saniye sonra tekrar dene.',
        quota: 'Gemini kotası veya harcama sınırı aşıldı.',
        authentication: 'Gemini sesli okuma anahtarı kabul edilmedi.',
        request: 'Gemini sesli okuma isteği başarısız oldu.',
      }[code];
      const error = ttsError(code, message, status);
      if (code === 'rate_limit' || code === 'quota') error.retryDelayMs = retryDelayMs(response, payload?.error, now());
      throw error;
    }
    let audio;
    try { audio = readAudio(payload); } catch { /* Geçersiz uzak ses yanıtı. */ }
    if (!audio) throw ttsError('audio', 'Gemini oynatılabilir ses döndürmedi.');
    return audio;
  }

  async function synthesize({ text, model = DEFAULT_MODEL, voice = DEFAULT_VOICE, languageCode, autoFallback = true, signal } = {}) {
    checkAbort(signal);
    if (typeof text !== 'string' || !text.trim()) throw ttsError('text', 'Sesli okuma metni boş.');
    if (!MODELS.has(model) || typeof voice !== 'string' || !voice.trim()) {
      throw ttsError('configuration', 'Gemini sesli okuma modeli veya sesi geçersiz.');
    }
    let keys;
    try { keys = await getKeys?.(); } catch {
      checkAbort(signal);
      throw ttsError('keys', 'Gemini sesli okuma anahtarları okunamadı.');
    }
    checkAbort(signal);
    const key1 = cleanKey(keys?.key1 ?? keys?.geminiTtsKey1);
    const key2 = cleanKey(keys?.key2 ?? keys?.geminiTtsKey2);
    if (keyPair?.key1 !== key1 || keyPair?.key2 !== key2) {
      resetCooldown();
      keyPair = { key1, key2 };
    }
    const requestKeys = keyPair;
    const canFallback = autoFallback === true && key2 && key2 !== key1;
    if (!key1 && !canFallback) throw ttsError('keys', 'Gemini sesli okuma anahtarı eksik.');
    const body = JSON.stringify({
      contents: [{ parts: [{ text: text.trim() }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice.trim() } }, languageCode },
      },
    });
    if (key1 && (!canFallback || now() >= primaryBlockedUntil)) {
      try {
        const audio = await request(key1, model, body, signal);
        return { audio, activeSlot: 1, fallbackUsed: false, fallbackNotice: '' };
      } catch (error) {
        checkAbort(signal);
        const limited = error.code === 'rate_limit' || error.code === 'quota';
        if (limited && keyPair === requestKeys) {
          const delay = error.retryDelayMs || (error.code === 'rate_limit' ? 60000 : 600000);
          primaryBlockedUntil = Math.max(primaryBlockedUntil, now() + delay);
        }
        if (!canFallback || (!limited && error.code !== 'authentication')) throw error;
      }
    }
    checkAbort(signal);
    const audio = await request(key2, model, body, signal);
    return { audio, activeSlot: 2, fallbackUsed: true, fallbackNotice: FALLBACK_NOTICE };
  }

  return { synthesize, resetCooldown };
}

export function synthesizeSample({ client, model, voice, text = SAMPLE_TEXT, autoFallback, signal } = {}) {
  const sample = splitTtsChunks(text, { minChars: 1, maxChars: 180 })[0] || SAMPLE_TEXT;
  return client.synthesize({ text: sample, model, voice, autoFallback, signal });
}

// The native adapters read and replace the full secrets object. Serialize writes and
// preserve unrelated fields. A failed native read must never trigger a replacement.
export function createTtsSecretStore({ sessionStorage, readSecrets, writeSecrets, patchSecrets } = {}) {
  if (!sessionStorage) {
    try { sessionStorage = globalThis.sessionStorage; } catch { /* Storage is unavailable. */ }
  }
  let pending = Promise.resolve();
  let current;

  async function readNative() {
    if (typeof readSecrets !== 'function') return null;
    try {
      const raw = await readSecrets();
      const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch { /* The caller only receives a safe status. */ }
    return null;
  }

  async function getKeys() {
    await pending;
    if (current) return { ...current };
    const native = await readNative();
    const values = SECRET_FIELDS.map(field => {
      try {
        const sessionValue = sessionStorage?.getItem('varak.' + field);
        if (sessionValue != null) return cleanKey(sessionValue);
      } catch { /* Fall back to the native value. */ }
      return cleanKey(native?.[field]);
    });
    return current ? { ...current } : { key1: values[0], key2: values[1] };
  }

  function setKeys({ key1 = '', key2 = '' } = {}) {
    const values = [cleanKey(key1), cleanKey(key2)];
    const save = pending.then(async () => {
      let stored = false;
      const patch = { [SECRET_FIELDS[0]]: values[0], [SECRET_FIELDS[1]]: values[1] };
      try {
        if (typeof patchSecrets === 'function') stored = await patchSecrets(patch) === true;
        else if (typeof writeSecrets === 'function') {
          const native = await readNative();
          if (native) stored = await writeSecrets({ ...native, ...patch }) === true;
        }
      } catch { /* Use session storage if the native write fails. */ }
      let location = stored ? 'native' : 'memory';
      try {
        if (sessionStorage) {
          for (const [index, field] of SECRET_FIELDS.entries()) {
            if (stored) sessionStorage.removeItem('varak.' + field);
            else sessionStorage.setItem('varak.' + field, values[index]);
          }
          if (!stored) location = 'session';
        }
      } catch { /* The current process still has the new values. */ }
      current = { key1: values[0], key2: values[1] };
      return location;
    });
    pending = save;
    return save;
  }

  return { getKeys, setKeys, clear: () => setKeys() };
}

function audioCacheKey({ bookId, chapterId, model, voice, chunkHash, languageCode }) {
  const key = [bookId, chapterId, model, voice, chunkHash];
  if (languageCode) key.push(languageCode);
  return JSON.stringify(key);
}

export function createTtsAudioCache({
  indexedDB = globalThis.indexedDB, maxEntries = 96, maxBytes = 64 * 1024 * 1024, now = Date.now,
} = {}) {
  const memory = new Map();
  const storeName = 'audio';
  maxEntries = integerBetween(maxEntries, 0, Number.MAX_SAFE_INTEGER, 96);
  maxBytes = integerBetween(maxBytes, 0, Number.MAX_SAFE_INTEGER, 64 * 1024 * 1024);

  async function update(change, mode = 'readwrite') {
    if (!indexedDB) return change([...memory.values()], memory);
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(storeName, { keyPath: 'key' });
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(new Error('Ses önbelleği açılamadı.'));
    });
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction(storeName, mode);
        const store = transaction.objectStore(storeName);
        const records = store.getAll();
        let result;
        records.onsuccess = () => {
          try {
            result = change(records.result, {
              set: (key, value) => store.put(value),
              delete: key => store.delete(key),
              clear: () => store.clear(),
            });
          } catch {
            transaction.abort();
          }
        };
        transaction.oncomplete = () => resolve(result);
        transaction.onabort = () => reject(new Error('Ses önbelleği işlemi tamamlanamadı.'));
      });
    } finally {
      db.close();
    }
  }

  // Every read-write transaction computes a later timestamp even when accesses share a clock tick.
  const nextAccess = records => records.reduce((time, record) => Math.max(time, record.access + 1), now());

  function get(identity) {
    const key = audioCacheKey(identity);
    return update((records, store) => {
      const hit = records.find(record => record.key === key);
      if (!hit) return null;
      store.set(key, { ...hit, access: nextAccess(records) });
      return hit.audio;
    });
  }

  function put(identity, audio) {
    const key = audioCacheKey(identity);
    if (!(audio instanceof Blob) || !audio.size || audio.size > maxBytes || !maxEntries) return Promise.resolve(false);
    return update((records, store) => {
      const existing = records.filter(record => record.key !== key).sort((a, b) => a.access - b.access);
      let bytes = existing.reduce((sum, record) => sum + record.audio.size, audio.size);
      let count = existing.length + 1;
      for (const record of existing) {
        if (bytes <= maxBytes && count <= maxEntries) break;
        bytes -= record.audio.size;
        count--;
        store.delete(record.key);
      }
      store.set(key, { key, audio, access: nextAccess(records) });
      return true;
    });
  }

  return { get, put, clear: () => update((records, store) => { store.clear(); }) };
}
