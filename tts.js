import * as Core from './tts-core.js';

const HOST = () => window.VarakTtsHost || {};
const byId = id => document.getElementById(id);
const SAMPLE_TEXT = 'Merhaba, Varak ile kitaplarınızı sesli dinleyebilirsiniz.';
const MEDIA_COVER_SIZE = 320;
const clampRate = value => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0.5, Math.min(2, n)) : 1;
};
const fmtRate = value => Number(clampRate(value)).toLocaleString('tr-TR', {
  minimumFractionDigits: 1, maximumFractionDigits: 2,
}) + '×';
const resetAbort = () => new DOMException('Sesli okuma isteği iptal edildi.', 'AbortError');
const isPlaybackCurrent = request => !request.signal.aborted && request.isReaderCurrent();

const secretStore = Core.createTtsSecretStore({
  sessionStorage: (() => { try { return window.sessionStorage; } catch { return undefined; } })(),
  readSecrets: () => window.VarakSecretBridge?.read?.(),
  patchSecrets: data => window.VarakSecretBridge?.write?.(data),
});
const audioCache = Core.createTtsAudioCache({
  indexedDB: (() => { try { return window.indexedDB; } catch { return null; } })(),
});

let cachedKeys = null;
let playlist = [];
let prefetcher = null;
let controller = null;
let active = false;
let activeIndex = -1;
let playlistSection = null;
let userStopped = false;
let readerGeneration = 0;
let starting = false;
let relocTimer = 0;
let resumeAfterScrub = false;
let lastHighlight = { para: '', sent: '' };
let currentChunk = null;
let wordCfi = '';
let wordSpan = null;
let currentWordMap = null;
let readerRate;
const wordClock = Core.createTtsWordClock(fn => window.requestAnimationFrame(fn), id => window.cancelAnimationFrame(id));
let lastErrorMessage = '';
let currentState = { engine: 'gemini', status: 'idle', error: '', fallbackNotice: '' };
let audioEl = null;
let audioUrl = '';
let deviceUtterance = null;
const sample = { audio: null, url: '', controller: null, onStatus: null, utterance: null };
let nativeOwner = null;
let nativeTrack = null;
let nativeSequence = 0;
let nativeReady = false;
const nativeReplies = new Map();
const nativeListening = new Map();
let listeningSession = null;
let listeningTimer = 0;
const webListening = Core.createTtsListeningMeter({ onDelta: addListeningTime });
const nativeBridge = () => typeof window.VarakTtsNative?.postMessage === 'function' ? window.VarakTtsNative : null;

function paintListeningTime() {
  const elapsed = Math.floor((listeningSession?.ms || 0) / 1000);
  const minutes = Math.floor(elapsed / 60);
  const seconds = String(elapsed % 60).padStart(2, '0');
  const display = minutes < 60 ? String(minutes).padStart(2, '0')
    : Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2, '0');
  const timer = byId('ttsListenTimer');
  if (timer && timer.textContent !== display + ':' + seconds) timer.textContent = display + ':' + seconds;
}

function addListeningTime(target, ms, at = Date.now()) {
  HOST().recordListening?.(target.bookId, ms, at);
  if (target === listeningSession) {
    target.ms += ms;
    paintListeningTime();
  }
}

function startWebListening(id, media) {
  if (!listeningSession || (!media && document.visibilityState === 'hidden')) return;
  webListening.start(listeningSession, {
    id, position: media && (() => media.currentTime), rate: media && (() => media.playbackRate),
  });
  if (!listeningTimer) listeningTimer = window.setInterval?.(() => webListening.tick(), 1000) || 0;
}

function stopWebListening() {
  webListening.stop();
  if (listeningTimer) window.clearInterval?.(listeningTimer);
  listeningTimer = 0;
}

function nativeCall(owner, op, fields = {}) {
  const bridge = nativeBridge();
  if (!owner || !bridge) return Promise.resolve(false);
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
  const id = ++nativeSequence;
  return new Promise(resolve => {
    const finish = ok => { clearTimeout(timer); nativeReplies.delete(id); resolve(ok); };
    const timer = setTimeout(() => finish(false), 5000);
    nativeReplies.set(id, finish);
    try { bridge.postMessage(JSON.stringify({ id, op, session: owner.id, ...fields })); }
    catch { finish(false); }
  });
}

function openNative(kind) {
  if (!nativeBridge()) return null;
  if (nativeOwner?.kind === kind) return nativeOwner;
  const owner = { kind, id: Date.now().toString(36) + (++nativeSequence).toString(36) };
  nativeOwner = owner;
  owner.ready = nativeCall(owner, 'open');
  return owner;
}

function discardNative(kind) {
  const track = nativeTrack;
  if (!track || track.owner.kind !== kind) return;
  nativeTrack = null;
  track.signal.removeEventListener('abort', track.abort);
  track.resolve(false);
  void nativeCall(track.owner, 'discard', { track: track.id });
}

function closeNative(kind) {
  const owner = nativeOwner;
  if (!owner || owner.kind !== kind) return;
  discardNative(kind);
  nativeOwner = null;
  void nativeCall(owner, 'close');
}

async function nativePlay(kind, { audio, text, rate, signal, ended, error, state, title, artist, chapterTimeline, chapterIndex }) {
  const owner = nativeOwner;
  const current = () => owner && nativeOwner === owner && owner.kind === kind && !signal.aborted;
  if (!current()) throw resetAbort();
  if (!await owner.ready) throw new Error('Android ses oynatıcısı başlatılamadı.');
  if (!current()) throw resetAbort();
  if (kind === 'reader') {
    const cover = HOST().getBook?.()?.cover;
    const changed = !owner.artwork || owner.artwork.cover !== cover;
    if (changed) owner.artwork = { cover, data: encodeMediaCover(cover), sent: false };
    if (!owner.artwork.sent || owner.title !== title || owner.artist !== artist) {
      const artwork = owner.artwork;
      const fields = { title, artist };
      if (!artwork.sent) fields.cover = await artwork.data;
      if (!current()) throw resetAbort();
      if (await nativeCall(owner, 'meta', fields)) {
        artwork.sent = true;
        owner.title = title;
        owner.artist = artist;
      }
      if (!current()) throw resetAbort();
    }
  }
  let fields = { rate, text };
  if (audio) {
    if (audio.size > 8 * 1024 * 1024) throw new Error('Ses parçası oynatma sınırını aşıyor.');
    const bytes = new Uint8Array(await audio.arrayBuffer());
    if (!current()) throw resetAbort();
    let binary = '';
    for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
    fields = { rate, audio: btoa(binary), wordProgress: kind === 'reader', ...chapterTimeline?.snapshot(chapterIndex) };
  }
  const id = ++nativeSequence;
  const reportKey = owner.id + ':' + id;
  if (kind === 'reader' && listeningSession) {
    nativeListening.set(reportKey, Core.createNativeListeningReport(listeningSession, addListeningTime));
    if (nativeListening.size > 32) nativeListening.delete(nativeListening.keys().next().value);
  }
  const track = { id, owner, signal, ended, error, state, chapterTimeline, chapterIndex, started: false };
  const playing = new Promise(resolve => { track.resolve = resolve; });
  track.abort = () => { if (nativeTrack === track) discardNative(kind); };
  nativeTrack = track;
  signal.addEventListener('abort', track.abort, { once: true });
  const accepted = await nativeCall(owner, audio ? 'wav' : 'speak', { ...fields, track: id });
  if (!current()) throw resetAbort();
  if (!accepted) {
    nativeListening.delete(reportKey);
    if (nativeTrack === track) discardNative(kind);
    throw new Error('Android ses parçasını kabul etmedi.');
  }
  if (!await playing) {
    if (!current()) throw resetAbort();
    throw new Error('Android ses parçasını oynatamadı.');
  }
  if (!current()) throw resetAbort();
}

function onNativeEvent(event) {
  if (event?.type === 'listening') {
    const key = event.session + ':' + event.track;
    nativeListening.get(key)?.(event.listenedMs, event.at);
    if (event.terminal && nativeListening.delete(key)) HOST().flushListening?.();
    return;
  }
  const owner = nativeOwner;
  if (!owner || event?.session !== owner.id) return;
  if (event.type === 'closed') {
    if (owner.kind === 'reader') stopSession({ message: 'Android ses oynatması sona erdi.' });
    else stopSample();
    return;
  }
  if (owner.kind === 'reader' && event.type === 'next') { void next(); return; }
  if (owner.kind === 'reader' && event.type === 'previous') { void prev(); return; }
  const track = nativeTrack;
  if (!track || event.track !== track.id || track.signal.aborted) return;
  if (event.type === 'playing' || event.type === 'paused') {
    owner.paused = event.type === 'paused';
    if (owner.kind === 'reader' && owner.paused) clearWordHighlight();
    if (event.type === 'playing' && !track.started) {
      track.started = true;
      track.resolve(true);
    } else track.state?.(event.type);
  } else if (owner.kind === 'reader' && track.started && !owner.paused && event.type === 'range') {
    highlightDeviceWord(currentChunk, event.start, event.end - event.start);
  } else if (owner.kind === 'reader' && track.started && !owner.paused && event.type === 'progress') {
    highlightTimedWord(currentChunk, event.position, event.duration);
  } else if (event.type === 'ended' || event.type === 'error') {
    if (owner.kind === 'reader') clearWordHighlight();
    nativeTrack = null;
    track.signal.removeEventListener('abort', track.abort);
    track.resolve(event.type === 'ended');
    if (event.type === 'ended') track.ended?.();
    else if (track.started) track.error?.();
  }
}

// Decode only local book artwork in the browser's image context and send the
// resized JPEG, including when an EPUB supplied the cover as SVG.
async function encodeMediaCover(cover) {
  let url;
  try {
    if (typeof cover === 'string' && cover.length <= 12 * 1024 * 1024
        && /^data:image\/(?:jpeg|png|webp|gif|svg\+xml);base64,/i.test(cover)) {
      cover = await (await fetch(cover)).blob();
    }
    if (!(cover instanceof Blob) || cover.size > 8 * 1024 * 1024
        || !/^image\/(?:jpeg|png|webp|gif|svg\+xml)$/i.test(cover.type)) return '';
    url = URL.createObjectURL(cover);
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      image.src = url;
    });
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height || width * height > 32 * 1024 * 1024) return '';
    const scale = Math.min(1, MEDIA_COVER_SIZE / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return '';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const encoded = canvas.toDataURL('image/jpeg', 0.8).match(/^data:image\/jpeg;base64,(.*)$/)?.[1] || '';
    return encoded.length <= 256 * 1024 ? encoded : '';
  } catch { return ''; }
  finally { if (url) URL.revokeObjectURL(url); }
}

const geminiClient = Core.createGeminiTtsClient({
  getKeys: async () => {
    const keys = await secretStore.getKeys();
    cachedKeys = keys;
    return keys;
  },
  fetchImpl: (...args) => window.fetch(...args),
});

function getPrefs() {
  const prefs = HOST().getPrefs?.() || {};
  return {
    ttsEnabled: !!prefs.ttsEnabled,
    ttsEngine: prefs.ttsEngine === 'device' ? 'device' : 'gemini',
    ttsModel: prefs.ttsModel === 'gemini-3.8-flash-lite-tts' ? 'gemini-3.8-flash-lite-tts' : 'gemini-3.8-flash-tts',
    ttsVoice: typeof prefs.ttsVoice === 'string' && prefs.ttsVoice ? prefs.ttsVoice : 'Kore',
    ttsRate: clampRate(prefs.ttsRate ?? 1),
    ttsPrefetch: Number.isFinite(Number(prefs.ttsPrefetch)) ? Math.max(0, Math.min(3, Math.round(Number(prefs.ttsPrefetch)))) : 2,
    ttsAutoFallback: prefs.ttsAutoFallback !== false,
  };
}

function announce(message) {
  const el = byId('ttsStatus');
  if (el) el.textContent = message || '';
}

function setError(message) {
  lastErrorMessage = message || '';
}

function errorMessage(error) {
  if (!error) return 'Sesli okuma başlatılamadı.';
  if (error.code === 'keys') return 'Gemini anahtarı gerekli: Ayarlar’dan birincil veya yedek anahtar ekle ya da Cihaz motorunu seç.';
  if (error.code === 'authentication') return 'Gemini anahtarı kabul edilmedi.';
  if (error.code === 'network') return 'Ağ hatası — internet bağlantını kontrol et.';
  if (error.code === 'configuration') return 'Seçili model veya ses geçersiz.';
  if (error.code === 'audio') return 'Gemini oynatılabilir ses döndürmedi.';
  return error.message || 'Sesli okuma başlatılamadı.';
}

function clearWordHighlight(reader = HOST().getReader?.()) {
  if (wordCfi) {
    try { Promise.resolve(reader?.removeAnnotation(wordCfi, 'tts-word')).catch(() => {}); } catch {}
  }
  wordCfi = '';
  wordSpan = null;
}

function paintWordHighlight(chunk, start, end) {
  if (!chunk || chunk !== currentChunk || (wordSpan?.start === start && wordSpan.end === end)) return;
  clearWordHighlight();
  wordSpan = { start, end };
  const prefs = HOST().getPrefs?.();
  if (prefs?.ttsWordHighlight === false || !chunk.wordBlock || chunk.wordStart < 0 || start < chunk.wordOffset) return;
  const reader = HOST().getReader?.();
  currentWordMap ??= buildNormalizedMap(chunk.wordBlock).map;
  const offset = chunk.wordStart - chunk.wordOffset;
  const range = rangeForOffsets(chunk.wordBlock.ownerDocument, currentWordMap, offset + start, offset + end);
  if (!range) return;
  const cfi = reader?.ttsCfiForRange?.(playlistSection, range);
  if (!cfi) return;
  wordCfi = cfi;
  try { Promise.resolve(reader.addAnnotation(cfi, prefs?.ttsHighlightColor, { type: 'tts-word' })).catch(() => {}); } catch {}
}

function highlightDeviceWord(chunk, start, length) {
  if (!chunk || !Number.isInteger(start) || start < 0 || start >= chunk.text.length) return;
  if (length > 0) paintWordHighlight(chunk, start, Math.min(start + length, chunk.text.length));
  else {
    const word = (chunk.words ??= Core.ttsWords(chunk.text)).find(word => word.start <= start && word.end > start);
    if (word) paintWordHighlight(chunk, word.start, word.end);
  }
}

function highlightTimedWord(chunk, position, duration) {
  if (!chunk) return;
  const word = Core.ttsWordAtPosition(chunk.words ??= Core.ttsWords(chunk.text), position, duration);
  if (word) paintWordHighlight(chunk, word.start, word.end);
  else clearWordHighlight();
}

function clearHighlight(adapter) {
  const reader = adapter || HOST().getReader?.();
  clearWordHighlight(reader);
  if (reader) {
    for (const [cfi, type] of [[lastHighlight.para, 'tts-para'], [lastHighlight.sent, 'tts-sent']]) {
      if (cfi) {
        try { Promise.resolve(reader.removeAnnotation(cfi, type)).catch(() => {}); } catch {}
      }
    }
  }
  lastHighlight = { para: '', sent: '' };
  currentChunk = null;
  currentWordMap = null;
}

function applyHighlight(chunk) {
  const reader = HOST().getReader?.();
  if (!reader || !chunk) return;
  clearHighlight(reader);
  currentChunk = chunk;
  const color = HOST().getPrefs?.()?.ttsHighlightColor;
  const add = (cfi, type) => {
    if (!cfi) return;
    try { Promise.resolve(reader.addAnnotation(cfi, color, { type })).catch(() => {}); } catch {}
  };
  if (chunk.paraCfi && chunk.paraCfi !== chunk.sentCfi) {
    add(chunk.paraCfi, 'tts-para');
    lastHighlight.para = chunk.paraCfi;
  }
  if (chunk.sentCfi || chunk.paraCfi) {
    const cfi = chunk.sentCfi || chunk.paraCfi;
    add(cfi, 'tts-sent');
    lastHighlight.sent = cfi;
  }
}

function refreshHighlight() {
  if (!active || !currentChunk) return;
  const chunk = currentChunk;
  const span = wordSpan;
  applyHighlight(chunk);
  if (span) paintWordHighlight(chunk, span.start, span.end);
}

function buildNormalizedMap(block) {
  const doc = block.ownerDocument;
  const tw = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let out = '';
  let pendingSpace = false;
  let started = false;
  const map = [];
  let node;
  while ((node = tw.nextNode())) {
    if (node.nodeType === 1) {
      if (started && node.localName === 'br') pendingSpace = true;
      continue;
    }
    const raw = node.nodeValue || '';
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === '\u00AD') continue;
      if (/\s/.test(ch)) {
        if (started) pendingSpace = true;
        continue;
      }
      if (pendingSpace) {
        out += ' ';
        map.push({ node, offset: i });
        pendingSpace = false;
      }
      started = true;
      out += ch;
      map.push({ node, offset: i });
    }
  }
  return { text: out, map };
}

function rangeForOffsets(doc, map, start, end) {
  const from = map[start];
  const to = map[end - 1];
  if (!from || !to) return null;
  try {
    const range = doc.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset + 1);
    return range;
  } catch { return null; }
}

const textRects = range => Array.from(range?.getClientRects?.() || []).filter(r => r.width > 0 && r.height > 0);

function* splitAtViewport(doc, mapped, text, offset, viewport) {
  const range = (start, end) => mapped && offset >= 0
    ? rangeForOffsets(doc, mapped.map, offset + start, offset + end) : null;
  const piece = (start, end) => {
    while (text[end - 1] === ' ') end--;
    return { text: text.slice(start, end), range: range(start, end), wordStart: offset >= 0 ? offset + start : -1 };
  };
  const full = range(0, text.length);
  const rects = viewport ? textRects(full) : [];
  if (!rects.length || rects.every(rect => viewport.windowOf(rect) === viewport.windowOf(rects[0]))) {
    yield { text, range: full, wordStart: offset };
    return;
  }
  // These are audio boundaries for all engines, including Gemini audio without word timing.
  // Use the first glyph of each word so layout hyphenation cannot split a spoken word.
  let start = 0;
  let currentWindow;
  for (const { index: word } of text.matchAll(/[^ ]+/g)) {
    const rect = textRects(range(word, word + 1))[0];
    if (!rect) continue;
    const nextWindow = viewport.windowOf(rect);
    if (currentWindow != null && nextWindow !== currentWindow && word > start) {
      yield piece(start, word);
      start = word;
    }
    currentWindow = nextWindow;
  }
  yield piece(start, text.length);
}

function buildPlaylist(adapter, expectedIndex) {
  const section = adapter.ttsCurrentSection?.(expectedIndex);
  if (!section || !section.doc) return { chunks: [], sectionIndex: 0, doc: null };
  if (expectedIndex != null && section.index !== expectedIndex) return { chunks: [], sectionIndex: expectedIndex, doc: null };
  const paragraphs = adapter.ttsParagraphs?.(section.index, section.doc) || [];
  const html = section.doc.documentElement;
  const bookLanguage = Array.isArray(section.language) ? section.language[0] : section.language;
  const readerLanguage = HOST().getPrefs?.()?.lang;
  const declaredLanguage = bookLanguage || html?.getAttribute('xml:lang')
    || ((!readerLanguage || readerLanguage === 'book') ? html?.getAttribute('lang') : '');
  const languageCode = /^tr(?:-|$)/i.test(declaredLanguage || '') ? 'tr-TR' : undefined;
  const chunks = [];
  const headings = [];
  const viewport = adapter.ttsViewport?.(section.doc);
  for (const para of paragraphs) {
    const mapped = para.block ? buildNormalizedMap(para.block) : null;
    const source = mapped?.text || para.text;
    let parts = [];
    try { parts = Core.splitTtsChunks(source, { minChars: 1, maxChars: 900 }); } catch { parts = []; }
    if (!parts.length) parts = [source];
    let offset = 0;
    for (const part of parts) {
      const text = String(part || '').trim();
      if (!text) continue;
      const start = source.indexOf(text, offset);
      if (start >= 0) offset = start + text.length;
      for (const piece of splitAtViewport(section.doc, mapped, text, start, viewport)) {
        const sentCfi = piece.range ? adapter.ttsCfiForRange?.(section.index, piece.range) : '';
        const chunk = { ...piece, wordOffset: 0, wordBlock: para.block, paraIndex: para.index,
          paraCfi: para.cfi || '', sentCfi: sentCfi || para.cfi || '' };
        const shortHeading = piece.text.length <= 28 && (/^\p{Nd}{1,6}[.)]?$/u.test(piece.text) || /^h[1-6]$/i.test(para.block?.localName || ''));
        if (shortHeading) {
          if (headings.length === 3) chunks.push(headings.shift());
          headings.push(chunk);
          continue;
        }
        // Pair a short heading with the following text only when they share a screen.
        if (headings.length) {
          const firstRect = viewport && textRects(piece.range)[0];
          const sameScreen = heading => {
            const rect = firstRect && textRects(heading.range)[0];
            return !rect || viewport.windowOf(rect) === viewport.windowOf(firstRect);
          };
          const pair = headings.findIndex(sameScreen);
          if (pair < 0) chunks.push(...headings);
          else {
            chunks.push(...headings.slice(0, pair));
            chunk.text = [...headings.slice(pair).map(heading => heading.text), piece.text].join('\n\n');
            chunk.wordOffset = chunk.text.length - piece.text.length;
          }
          headings.length = 0;
        }
        chunks.push(chunk);
      }
    }
  }
  return { chunks: chunks.concat(headings), sectionIndex: section.index, languageCode };
}

function hasPoint(range, node, offset) {
  if (!range || !node || (range.endContainer === node && range.endOffset === offset)) return false;
  try { return range.isPointInRange(node, offset); } catch { return false; }
}

function chunkStartsInRange(chunk, visible) {
  return chunk.range && hasPoint(visible, chunk.range.startContainer, chunk.range.startOffset);
}

function chunkCrossesPageStart(chunk, visible) {
  return chunk.range && hasPoint(chunk.range, visible?.startContainer, visible?.startOffset);
}

function visibleStartIndex(chunks, adapter) {
  const doc = chunks.find(chunk => chunk.range)?.range.startContainer.ownerDocument;
  const viewport = doc && adapter.ttsViewport?.(doc);
  if (viewport) {
    const first = chunks.findIndex(({ range }) => {
      if (!range) return false;
      const start = range.cloneRange();
      start.setEnd(range.startContainer, range.startOffset + 1);
      return textRects(start).some(viewport.contains);
    });
    if (first >= 0) return first;
  }
  return Core.visibleTtsChunkIndex(chunks, HOST().getVisibleRange?.());
}

function selectionStartIndex(chunks, selection) {
  return Core.selectionTtsChunkIndex(chunks, selection);
}

function createPrefetcher(book, sectionIndex, chunks, languageCode) {
  const p = getPrefs();
  try { prefetcher?.cancel?.(); } catch {}
  const texts = chunks.map(chunk => chunk.text);
  const chapterTimeline = nativeBridge() && p.ttsEngine === 'gemini'
    ? Core.createTtsChapterTimeline(texts) : null;
  prefetcher = Core.createTtsPrefetcher({
    chunks: texts,
    chapterTimeline,
    onChapterMeasure() {
      const track = nativeTrack;
      if (!track || track.chapterTimeline !== chapterTimeline || track.chapterIndex !== activeIndex
          || track.signal.aborted) return;
      void nativeCall(track.owner, 'chapter', { track: track.id, ...chapterTimeline.snapshot(track.chapterIndex) });
    },
    synthesize: params => geminiClient.synthesize({
      text: params.text, model: params.model, voice: params.voice,
      languageCode: params.languageCode, autoFallback: params.autoFallback, signal: params.signal,
    }),
    cache: audioCache,
    bookId: book?.id || '',
    chapterId: String(sectionIndex),
    model: p.ttsModel,
    voice: p.ttsVoice,
    languageCode,
    prefetch: p.ttsPrefetch,
    autoFallback: p.ttsAutoFallback,
  });
}

function releaseAudio() {
  if (audioEl) {
    wordClock.stop();
    clearWordHighlight();
    stopWebListening();
    try { audioEl.pause(); } catch {}
    audioEl.onended = null;
    audioEl.onerror = null;
    audioEl.onplaying = audioEl.onwaiting = audioEl.onpause = audioEl.onseeking = null;
    audioEl = null;
  }
  if (audioUrl) {
    try { URL.revokeObjectURL(audioUrl); } catch {}
    audioUrl = '';
  }
}

async function navigateToChunk(chunk, keepVisible = false) {
  if (!chunk?.sentCfi || HOST().isScrubbing?.()) return;
  const viewport = chunk.range && HOST().getReader?.()?.ttsViewport?.(chunk.range.startContainer.ownerDocument);
  const rects = viewport ? textRects(chunk.range) : [];
  const visible = HOST().getVisibleRange?.();
  if (rects.length ? rects.every(rect => viewport.contains(rect)) : chunkStartsInRange(chunk, visible)) return;
  if (keepVisible && chunkCrossesPageStart(chunk, visible)) return;
  await HOST().goToCfi?.(chunk.sentCfi);
}

async function advanceAfterEnd(finishedIndex) {
  if (userStopped || !active) return;
  if (finishedIndex + 1 < playlist.length) {
    await playIndex(finishedIndex + 1);
    return;
  }
  await moveSection(1);
}

function hasLinearSection(direction) {
  const reader = HOST().getReader?.();
  const count = reader?.sectionCount?.() ?? 0;
  if (playlistSection == null) return false;
  for (let i = playlistSection + direction; i >= 0 && i < count; i += direction) {
    if (reader.sectionLinear(i)) return true;
  }
  return false;
}

async function moveSection(direction) {
  if (!active || starting) return;
  if (!hasLinearSection(direction)) {
    if (direction > 0) finishSession('Okuma tamamlandı');
    return;
  }
  const reader = HOST().getReader?.();
  const book = HOST().getBook?.();
  const original = playlistSection;
  cancelReaderPlayback();
  starting = true;
  const generation = readerGeneration;
  const current = () => generation === readerGeneration && reader === HOST().getReader?.() && book === HOST().getBook?.();
  const count = reader.sectionCount();
  for (let index = original + direction; index >= 0 && index < count; index += direction) {
    if (!reader.sectionLinear(index)) continue;
    try { await HOST().goToCfi?.(index); } catch {}
    if (!current()) return;
    const built = buildPlaylist(reader, index);
    if (!built.chunks.length) continue;
    playlist = built.chunks;
    playlistSection = built.sectionIndex;
    createPrefetcher(book, playlistSection, playlist, built.languageCode);
    starting = false;
    await playIndex(direction > 0 ? 0 : playlist.length - 1);
    return;
  }
  if (direction > 0) { finishSession('Okuma tamamlandı'); return; }
  // Önceki okunabilir bölüm yoksa, mevcut bölümün başına dön.
  try { await HOST().goToCfi?.(original); } catch {}
  if (!current()) return;
  await startFromVisible({ silent: true });
}

function nativeReaderPlay(request, source, index) {
  return nativePlay('reader', {
    ...source, rate: clampRate(getPrefs().ttsRate), signal: request.signal,
    title: HOST().getBookTitle?.() || '',
    artist: Core.formatTtsMediaSubtitle(HOST().getBook?.()?.author, HOST().getChapterTitle?.()),
    ended: () => { request.onEnded?.(); void advanceAfterEnd(index); },
    error: () => request.onError?.(),
    state: status => controller?.syncPlaybackStatus(status),
  });
}

function readerNativeCommand(op) {
  if (nativeOwner?.kind === 'reader') return nativeCall(nativeOwner, op).then(ok => {
    if (!ok) throw new Error('Android oynatma denetimi kullanılamadı.');
  });
}

const geminiAdapter = {
  async play(request) {
    releaseAudio();
    const idx = Number.isInteger(request.index) ? request.index : activeIndex;
    if (idx < 0 || idx >= playlist.length) throw new Error('Sesli okuma parçası bulunamadı.');
    activeIndex = idx;
    const chunk = playlist[idx];
    try {
      const { chapterTimeline } = prefetcher;
      const prepared = prefetcher.setActiveIndex(idx);
      prepared.catch(() => {});
      await navigateToChunk(chunk, request.keepVisible);
      if (!isPlaybackCurrent(request)) throw resetAbort();
      applyHighlight(chunk);
      const result = await prepared;
      if (!isPlaybackCurrent(request)) throw resetAbort();
      if (nativeBridge()) {
        await nativeReaderPlay(request, {
          audio: result.audio, chapterTimeline, chapterIndex: idx,
        }, idx);
        if (!isPlaybackCurrent(request)) throw resetAbort();
        return result;
      }
      audioUrl = URL.createObjectURL(result.audio);
      const el = new Audio(audioUrl);
      el.preload = 'auto';
      el.playbackRate = clampRate(getPrefs().ttsRate);
      audioEl = el;
      el.onplaying = () => {
        if (audioEl !== el || !isPlaybackCurrent(request)) return;
        startWebListening(el, el);
        wordClock.start(() => {
          if (audioEl !== el || !isPlaybackCurrent(request) || el.paused || el.ended) {
            wordClock.stop();
            clearWordHighlight();
            return;
          }
          highlightTimedWord(chunk, el.currentTime, el.duration);
        });
      };
      el.onwaiting = el.onpause = el.onseeking = () => {
        if (audioEl !== el) return;
        stopWebListening();
        wordClock.stop();
        clearWordHighlight();
      };
      el.onended = () => {
        if (audioEl !== el) return;
        releaseAudio();
        request.onEnded?.();
        advanceAfterEnd(idx);
      };
      el.onerror = () => {
        if (audioEl !== el) return;
        releaseAudio();
        request.onError?.(new Error('Ses oynatılamadı.'));
      };
      await el.play();
      if (!isPlaybackCurrent(request)) throw resetAbort();
      if (!el.paused && el.readyState >= 3) startWebListening(el, el);
      return result;
    } catch (error) {
      if (!isPlaybackCurrent(request) || error?.name === 'AbortError') throw resetAbort();
      setError(errorMessage(error));
      throw error;
    }
  },
  pause() { if (nativeBridge()) return readerNativeCommand('pause'); if (audioEl) audioEl.pause(); },
  resume() { if (nativeBridge()) return readerNativeCommand('resume'); if (audioEl) return audioEl.play(); },
  stop() { discardNative('reader'); releaseAudio(); },
};

function deviceStop() {
  if (deviceUtterance) {
    stopWebListening();
    clearWordHighlight();
  }
  deviceUtterance = null;
  try { window.speechSynthesis?.cancel(); } catch {}
}

function pickDeviceVoice() {
  try {
    const voices = window.speechSynthesis?.getVoices?.() || [];
    return voices.find(v => /^tr([-_]|$)/i.test(v.lang || '') || /turkish|türkçe/i.test(v.name || '')) || null;
  } catch { return null; }
}

const deviceAdapter = {
  async play(request) {
    if (nativeBridge()) {
      const chunk = playlist[request.index];
      await navigateToChunk(chunk, request.keepVisible);
      if (!isPlaybackCurrent(request)) throw resetAbort();
      applyHighlight(chunk);
      await nativeReaderPlay(request, { text: chunk.text }, request.index);
      if (!isPlaybackCurrent(request)) throw resetAbort();
      return;
    }
    const synth = window.speechSynthesis;
    if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') {
      const error = new Error('Bu cihazda cihaz seslendirmesi kullanılamıyor.');
      setError('Bu cihazda cihaz seslendirmesi kullanılamıyor. Gemini motorunu seçebilirsin.');
      throw error;
    }
    const idx = Number.isInteger(request.index) ? request.index : activeIndex;
    if (idx < 0 || idx >= playlist.length) throw new Error('Sesli okuma parçası bulunamadı.');
    activeIndex = idx;
    const chunk = playlist[idx];
    await navigateToChunk(chunk, request.keepVisible);
    if (!isPlaybackCurrent(request)) throw resetAbort();
    applyHighlight(chunk);
    try { synth.cancel(); } catch {}
    const utterance = new SpeechSynthesisUtterance(chunk.text);
    const prefs = getPrefs();
    utterance.lang = 'tr-TR';
    utterance.rate = clampRate(prefs.ttsRate);
    const voice = pickDeviceVoice();
    if (voice) utterance.voice = voice;
    deviceUtterance = utterance;
    utterance.onboundary = event => {
      if (event.name === 'word' && deviceUtterance === utterance && isPlaybackCurrent(request)
          && !synth.paused && currentState.status !== 'paused') {
        highlightDeviceWord(chunk, event.charIndex, event.charLength);
      }
    };
    utterance.onend = () => {
      if (deviceUtterance !== utterance) return;
      stopWebListening();
      clearWordHighlight();
      deviceUtterance = null;
      request.onEnded?.();
      advanceAfterEnd(idx);
    };
    utterance.onerror = event => {
      if (deviceUtterance !== utterance) return;
      stopWebListening();
      clearWordHighlight();
      if (event?.error === 'interrupted' || event?.error === 'canceled') return;
      deviceUtterance = null;
      setError('Cihaz seslendirmesi kesildi.');
      request.onError?.(new Error('Cihaz seslendirmesi kesildi.'));
    };
    return new Promise((resolve, reject) => {
      const abort = () => finish(resetAbort());
      const finish = error => {
        request.signal.removeEventListener('abort', abort);
        if (error) reject(error);
        else resolve();
      };
      const onError = utterance.onerror;
      const onEnd = utterance.onend;
      utterance.onstart = () => {
        if (deviceUtterance === utterance && isPlaybackCurrent(request)) startWebListening(utterance);
        finish();
      };
      utterance.onpause = () => {
        if (deviceUtterance !== utterance) return;
        stopWebListening();
        clearWordHighlight();
      };
      utterance.onresume = () => {
        if (deviceUtterance === utterance && isPlaybackCurrent(request)) startWebListening(utterance);
      };
      utterance.onerror = event => {
        finish(new Error('Cihaz seslendirmesi kesildi.'));
        onError(event);
      };
      utterance.onend = () => {
        finish();
        onEnd();
      };
      request.signal.addEventListener('abort', abort, { once: true });
      try { synth.speak(utterance); } catch (error) { finish(error); }
    });
  },
  pause() {
    if (nativeBridge()) return readerNativeCommand('pause');
    stopWebListening();
    clearWordHighlight();
    try { window.speechSynthesis?.pause(); } catch {}
  },
  resume() { if (nativeBridge()) return readerNativeCommand('resume'); try { window.speechSynthesis?.resume(); } catch {} },
  stop() { discardNative('reader'); deviceStop(); },
};

function ensureController(engine) {
  if (!controller) {
    controller = Core.createTtsPlaybackController({
      device: deviceAdapter,
      gemini: geminiAdapter,
      engine,
      onStateChange: handleStateChange,
    });
  } else if (controller.getState().engine !== engine) {
    controller.setEngine(engine);
  }
  return controller;
}

function updateUi() {
  const p = getPrefs();
  const status = currentState.status || 'idle';
  const btn = byId('btnTts');
  if (btn) {
    btn.setAttribute('aria-pressed', String(active));
    btn.setAttribute('aria-label', !active ? 'Sesli okumayı başlat'
      : status === 'playing' ? 'Sesli okumayı duraklat'
        : status === 'paused' ? 'Sesli okumayı sürdür'
          : 'Sesli okumayı aç');
    btn.classList.toggle('on', active);
  }
  const playBtn = byId('ttsPlay');
  if (playBtn) {
    const playing = status === 'playing';
    const label = playing ? 'Duraklat' : status === 'paused' ? 'Devam et' : 'Oynat';
    const icon = playing ? 'pause' : 'play';
    playBtn.setAttribute('aria-pressed', String(playing));
    playBtn.setAttribute('aria-label', label);
    playBtn.title = label;
    if (playBtn.getAttribute('data-ic') !== icon || !playBtn.firstElementChild) {
      playBtn.setAttribute('data-ic', icon);
      if (window.VarakIcons?.ic) {
        const svg = new DOMParser().parseFromString(window.VarakIcons.ic(icon), 'image/svg+xml').documentElement;
        if (svg?.namespaceURI === 'http://www.w3.org/2000/svg' && svg.localName === 'svg') {
          playBtn.replaceChildren(document.importNode(svg, true));
        }
      }
    }
  }
  const speed = byId('ttsSpeed');
  if (speed) {
    const label = fmtRate(p.ttsRate);
    const glyph = speed.querySelector('.ttsSpeedGlyph');
    if (glyph) glyph.textContent = label;
    speed.setAttribute('aria-label', `Okuma hızı: ${label}`);
    const range = byId('ttsSpeedRange');
    if (range) {
      range.value = p.ttsRate;
      range.setAttribute('aria-valuetext', label);
      byId('ttsSpeedValue').textContent = label;
      byId('ttsSpeedReset').setAttribute('aria-disabled', String(p.ttsRate === 1));
      byId('ttsSpeedDown').setAttribute('aria-disabled', String(p.ttsRate <= 0.5));
      byId('ttsSpeedUp').setAttribute('aria-disabled', String(p.ttsRate >= 2));
      for (const preset of byId('ttsSpeedPanel').querySelectorAll('[data-rate]')) {
        preset.setAttribute('aria-pressed', String(Number(preset.dataset.rate) === p.ttsRate));
      }
    }
  }
  const prev = byId('ttsPrev');
  if (prev) prev.setAttribute('aria-disabled', String(!active || (activeIndex <= 0 && !hasLinearSection(-1))));
  const next = byId('ttsNext');
  if (next) next.setAttribute('aria-disabled', String(!active || activeIndex < 0 || (activeIndex >= playlist.length - 1 && !hasLinearSection(1))));
  const settings = byId('ttsSettings');
  if (settings) settings.hidden = status !== 'error';
  const retry = byId('ttsRetryBtn');
  if (retry) retry.hidden = status !== 'error';
  const bar = byId('ttsBar');
  if (bar) {
    bar.classList.toggle('error', status === 'error');
    bar.setAttribute('aria-label', status === 'error' ? 'Sesli okuma denetimleri — hata' : 'Sesli okuma denetimleri');
  }
}

function handleStateChange(state) {
  currentState = state || { engine: getPrefs().ttsEngine, status: 'idle', error: '', fallbackNotice: '' };
  if (currentState.status === 'playing') lastErrorMessage = '';
  if (currentState.fallbackNotice) announce(currentState.fallbackNotice);
  if (currentState.status === 'error') {
    closeNative('reader');
    const message = lastErrorMessage || currentState.error || 'Sesli okuma başlatılamadı.';
    announce(message);
    try { HOST().toast?.(message, 3600); } catch {}
  }
  updateUi();
}

async function playIndex(index, keepVisible = false) {
  if (!active || starting || !playlist.length) return;
  const p = getPrefs();
  readerRate = p.ttsRate;
  if (p.ttsEngine === 'gemini' && !prefetcher) return;
  const idx = Math.max(0, Math.min(playlist.length - 1, index));
  activeIndex = idx;
  userStopped = false;
  currentChunk = playlist[idx];
  const ctrl = ensureController(p.ttsEngine);
  openNative('reader');
  updateUi();
  announce(`Paragraf ${idx + 1} / ${playlist.length}`);
  const generation = readerGeneration;
  await ctrl.play({ index: idx, keepVisible, isReaderCurrent: () => generation === readerGeneration });
  if (generation === readerGeneration) updateUi();
}

function cancelReaderPlayback() {
  readerGeneration++;
  starting = false;
  clearTimeout(relocTimer);
  prefetcher?.cancel();
  prefetcher = null;
  try { controller?.stop(); } catch {}
  releaseAudio();
  deviceStop();
  clearHighlight();
}

function stopSession(options = {}) {
  userStopped = true;
  active = false;
  resumeAfterScrub = false;
  cancelReaderPlayback();
  closeNative('reader');
  playlist = [];
  playlistSection = null;
  listeningSession = null;
  paintListeningTime();
  HOST().flushListening?.();
  activeIndex = -1;
  stopSample();
  HOST().setTtsOn?.(false);
  currentState = { ...currentState, status: 'idle', error: '', fallbackNotice: '' };
  updateUi();
  if (options.message) announce(options.message);
  if (options.focusReturn) {
    const btn = byId('btnTts');
    if (btn && btn.offsetParent !== null) { try { btn.focus({ preventScroll: true }); } catch {} }
  }
}

function finishSession(message) {
  stopSession({ message: message || '' });
}

async function startFromVisible(options = {}) {
  const book = HOST().getBook?.();
  const adapter = HOST().getReader?.();
  if (!book || !adapter) {
    if (!options.silent) HOST().toast?.('Önce bir kitap aç', 2400);
    return false;
  }
  const prefs = getPrefs();
  if (!prefs.ttsEnabled) HOST().setTtsPref?.('ttsEnabled', true);
  cancelReaderPlayback();
  stopSample();
  openNative('reader');
  const generation = readerGeneration;
  const isCurrent = () => generation === readerGeneration && book === HOST().getBook?.() && adapter === HOST().getReader?.();
  starting = true;
  if (prefs.ttsEngine === 'gemini') {
    try {
      const keys = await secretStore.getKeys();
      if (!isCurrent()) return false;
      cachedKeys = keys;
    } catch {}
  }
  if (!isCurrent()) return false;
  starting = false;
  if (prefs.ttsEngine === 'gemini' && !(cachedKeys && (cachedKeys.key1 || cachedKeys.key2))) {
    closeNative('reader');
    if (active) stopSession();
    if (!options.silent) {
      HOST().toast?.('Sesli okuma için Gemini anahtarı gerekli ya da Cihaz motorunu seç.', 3400);
      HOST().openSettings?.();
    }
    return false;
  }
  HOST().setTtsOn?.(true);
  const built = buildPlaylist(adapter);
  if (!built.chunks.length) {
    closeNative('reader');
    if (active) stopSession();
    else HOST().setTtsOn?.(false);
    if (!options.silent) HOST().toast?.('Bu bölümde okunacak metin bulunamadı', 2800);
    return false;
  }
  playlist = built.chunks;
  playlistSection = built.sectionIndex;
  if (!listeningSession || listeningSession.bookId !== book.id) listeningSession = { bookId: book.id, ms: 0 };
  paintListeningTime();
  createPrefetcher(book, built.sectionIndex, playlist, built.languageCode);
  active = true;
  const selected = options.selection ? selectionStartIndex(playlist, options.selection) : -1;
  activeIndex = selected >= 0 ? selected : visibleStartIndex(playlist, adapter);
  userStopped = false;
  updateUi();
  try { HOST().updateOrbitStatus?.(); } catch {}
  if (!options.silent) announce(`Sesli okuma başladı. Paragraf ${activeIndex + 1} / ${playlist.length}`);
  await playIndex(activeIndex, true);
  return isCurrent();
}

async function startFromSelection(selection) {
  if (!selection || (!selection.cfi && !selection.text && !selection.range)) {
    HOST().toast?.('Önce metin seç', 2400);
    return false;
  }
  return startFromVisible({ selection });
}

async function toggle() {
  if (starting) return;
  if (!active) return startFromVisible();
  const status = currentState.status;
  if (status === 'playing') {
    try { await controller?.pause(); } catch {}
    return true;
  }
  if (status === 'paused') {
    try { await controller?.resume(); } catch {}
    return true;
  }
  if (status === 'loading' && nativeOwner?.paused) {
    try { await readerNativeCommand('resume'); } catch {}
    return true;
  }
  if (status === 'loading') return true;
  if (status === 'idle') return startFromVisible();
  return playIndex(activeIndex >= 0 ? activeIndex : 0);
}

async function next() {
  if (!active || starting) return;
  if (activeIndex + 1 < playlist.length) await playIndex(activeIndex + 1);
  else if (hasLinearSection(1)) await moveSection(1);
}

async function prev() {
  if (!active || starting) return;
  if (activeIndex > 0) await playIndex(activeIndex - 1);
  else await moveSection(-1);
}

async function retryLast() {
  if (starting) return false;
  if (!active || !playlist.length) return startFromVisible({ silent: true });
  const idx = activeIndex >= 0 && activeIndex < playlist.length ? activeIndex : 0;
  currentState = { ...currentState, status: 'loading', error: '', fallbackNotice: '' };
  updateUi();
  await playIndex(idx, true);
  return currentState.status !== 'error';
}

function onBookClose() {
  stopSession();
}

function onUserRelocate() {
  if (!active && !starting) return;
  cancelReaderPlayback();
  const generation = readerGeneration;
  starting = true;
  relocTimer = setTimeout(() => {
    if (generation !== readerGeneration) return;
    if (!HOST().isReaderReady?.()) { stopSession(); return; }
    startFromVisible({ silent: true });
  }, 220);
}

function onScrubStart() {
  if (!active) return;
  const status = currentState.status;
  resumeAfterScrub = status === 'playing' || status === 'paused' || status === 'loading';
  if (status === 'playing') {
    try { controller?.pause(); } catch {}
  } else if (status === 'loading') {
    // Yükleme sırasında kaydırma başladıysa yeni konumdan yeniden başlatılacak.
    cancelReaderPlayback();
    announce('Kaydırma sırasında duraklatıldı');
  }
}

function onScrubCancel() {
  if (!active || !resumeAfterScrub) return;
  resumeAfterScrub = false;
  if (currentState.status === 'paused') {
    try { controller?.resume(); } catch {}
  } else if (currentState.status === 'idle') startFromVisible({ silent: true });
}

function onScrubEnd() {
  if (!active || !resumeAfterScrub) return;
  resumeAfterScrub = false;
  startFromVisible({ silent: false });
}

function onSettingsChanged() {
  const prefs = getPrefs();
  if (readerRate !== prefs.ttsRate) {
    readerRate = prefs.ttsRate;
    clearWordHighlight();
  }
  if (audioEl) { webListening.tick(); audioEl.playbackRate = clampRate(prefs.ttsRate); }
  if (nativeOwner?.kind === 'reader') void nativeCall(nativeOwner, 'rate', { rate: clampRate(prefs.ttsRate) });
  if (active && currentState.engine && currentState.engine !== prefs.ttsEngine) {
    stopSession();
    startFromVisible({ silent: true });
    return;
  }
  updateUi();
  try { HOST().updateOrbitStatus?.(); } catch {}
}

async function getKeys() {
  const keys = await secretStore.getKeys();
  cachedKeys = { key1: keys?.key1 || '', key2: keys?.key2 || '' };
  try { HOST().updateOrbitStatus?.(); } catch {}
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
  geminiClient.resetCooldown();
  cachedKeys = { ...clean };
  try { HOST().updateOrbitStatus?.(); } catch {}
  return location;
}

async function clearKeys() {
  await secretStore.clear();
  geminiClient.resetCooldown();
  cachedKeys = { key1: '', key2: '' };
  try { HOST().updateOrbitStatus?.(); } catch {}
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
  if (sample.utterance) {
    sample.utterance = null;
    try { window.speechSynthesis?.cancel(); } catch {}
  }
  releaseSampleAudio();
  closeNative('sample');
  sample.onStatus = null;
}

function playSample(options = {}) {
  if (active || starting) stopSession();
  stopSample();
  const prefs = { ...getPrefs(), ...options };
  const status = event => { try { options.onStatus?.(event); } catch {} };
  if (nativeBridge()) openNative('sample');
  if (prefs.ttsEngine === 'device') {
    if (nativeBridge()) {
      const abort = new AbortController();
      sample.controller = abort;
      status({ status: 'loading', message: 'Örnek hazırlanıyor… (Cihaz)' });
      const finish = (state, message) => {
        if (sample.controller !== abort) return;
        stopSample();
        status({ status: state, message, engine: 'device' });
      };
      nativePlay('sample', { text: SAMPLE_TEXT, rate: clampRate(prefs.ttsRate), signal: abort.signal,
        ended: () => finish('idle', 'Örnek tamamlandı'),
        error: () => finish('error', 'Örnek oynatılamadı.'),
      }).then(() => {
        if (!abort.signal.aborted) status({ status: 'playing', message: 'Örnek oynatılıyor… (Cihaz)' });
      }).catch(() => finish('error', 'Cihazda örnek oynatılamadı.'));
      return true;
    }
    let synth = null;
    try { synth = window.speechSynthesis; } catch {}
    if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') {
      status({ status: 'error', message: 'Bu cihazda cihaz seslendirmesi kullanılamıyor; Gemini motorunu seç.', code: 'device' });
      return false;
    }
    try {
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(SAMPLE_TEXT);
      utterance.lang = 'tr-TR';
      utterance.rate = clampRate(prefs.ttsRate);
      const voice = pickDeviceVoice();
      if (voice) utterance.voice = voice;
      sample.utterance = utterance;
      sample.onStatus = status;
      utterance.onstart = () => {
        if (sample.utterance === utterance) status({ status: 'playing', message: 'Örnek oynatılıyor… (Cihaz)', engine: 'device' });
      };
      utterance.onend = () => {
        if (sample.utterance !== utterance) return;
        sample.utterance = null;
        status({ status: 'idle', message: 'Örnek tamamlandı', engine: 'device' });
      };
      utterance.onerror = event => {
        if (sample.utterance !== utterance) return;
        if (event?.error === 'interrupted' || event?.error === 'canceled') return;
        sample.utterance = null;
        status({ status: 'error', message: 'Örnek oynatılamadı.', engine: 'device' });
      };
      status({ status: 'loading', message: 'Örnek hazırlanıyor… (Cihaz)' });
      if (sample.utterance === utterance) synth.speak(utterance);
      return true;
    } catch {
      status({ status: 'error', message: 'Örnek oynatılamadı.', engine: 'device' });
      return false;
    }
  }
  const abort = new AbortController();
  sample.controller = abort;
  sample.onStatus = status;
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
        model: prefs.ttsModel,
        voice: prefs.ttsVoice,
        autoFallback: prefs.ttsAutoFallback !== false,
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
        const finish = (state, message) => {
          if (sample.controller !== abort) return;
          stopSample();
          status({ status: state, message, activeSlot: result.activeSlot, fallbackUsed });
        };
        await nativePlay('sample', { audio: result.audio, rate: clampRate(prefs.ttsRate), signal: abort.signal,
          ended: () => finish('idle', 'Örnek tamamlandı' + endedNote),
          error: () => finish('error', 'Örnek sesi oynatılamadı.'),
        });
        return;
      }
      sample.url = URL.createObjectURL(result.audio);
      const el = new Audio(sample.url);
      el.playbackRate = clampRate(prefs.ttsRate);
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
      closeNative('sample');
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

function setRate(rate) {
  const next = clampRate(Math.round(Number(rate) * 100) / 100);
  if (next !== getPrefs().ttsRate) HOST().setTtsPref?.('ttsRate', next);
}

function closeSpeedPanel(restoreFocus = false) {
  const panel = byId('ttsSpeedPanel');
  if (!panel || panel.hidden) return false;
  const speed = byId('ttsSpeed');
  const focusInside = panel.contains(document.activeElement);
  panel.hidden = true;
  speed.setAttribute('aria-expanded', 'false');
  if (restoreFocus && focusInside) speed.focus({ preventScroll: true });
  return true;
}

function bindUi() {
  const on = (id, event, handler, options) => {
    const el = byId(id);
    if (el) el.addEventListener(event, handler, options);
  };
  on('btnTts', 'click', () => toggle());
  on('ttsPlay', 'click', () => toggle());
  on('ttsPrev', 'click', () => prev());
  on('ttsNext', 'click', () => next());
  on('ttsSpeed', 'click', () => {
    if (closeSpeedPanel()) return;
    byId('ttsSpeedPanel').hidden = false;
    byId('ttsSpeed').setAttribute('aria-expanded', 'true');
  });
  on('ttsSpeedDown', 'click', () => setRate(getPrefs().ttsRate - 0.1));
  on('ttsSpeedUp', 'click', () => setRate(getPrefs().ttsRate + 0.1));
  on('ttsSpeedRange', 'input', e => setRate(e.target.value));
  on('ttsSpeedReset', 'click', () => setRate(1));
  on('ttsSpeedPanel', 'click', e => {
    const preset = e.target.closest('[data-rate]');
    if (preset) setRate(preset.dataset.rate);
  });
  document.addEventListener?.('pointerdown', e => {
    if (!e.target.closest?.('#ttsSpeed,#ttsSpeedPanel')) closeSpeedPanel();
  }, { capture: true, passive: true });
  on('ttsRetryBtn', 'click', () => { void retryLast(); });
  on('ttsSettings', 'click', () => HOST().openSettings?.());
  on('ttsClose', 'click', () => stopSession({ focusReturn: true, message: 'Sesli okuma kapatıldı' }));
  const bar = byId('ttsBar');
  if (bar) {
    bar.addEventListener('pointerdown', e => { if (e && e.stopPropagation) e.stopPropagation(); });
    bar.addEventListener('touchstart', e => { if (e && e.stopPropagation) e.stopPropagation(); }, { passive: true });
    bar.addEventListener('touchend', e => { if (e && e.stopPropagation) e.stopPropagation(); }, { passive: true });
  }
  const btn = byId('btnTts');
  if (btn) btn.setAttribute('aria-pressed', 'false');
  updateUi();
}

if (typeof window !== 'undefined') {
  window.VarakTts = {
    startFromVisible,
    startFromSelection,
    toggle,
    retry: retryLast,
    stop: () => stopSession({ focusReturn: true, message: 'Sesli okuma kapatıldı' }),
    next,
    prev,
    isActive: () => active || starting,
    isNavigating: () => !!HOST().isTtsNavigating?.(),
    onBookClose,
    onUserRelocate,
    onScrubStart,
    onScrubCancel,
    onScrubEnd,
    refreshHighlight,
    closeSpeedPanel,
    onSettingsChanged,
    getState: () => ({ ...currentState }),
    getKeys,
    getKeysSync,
    setKeys,
    clearKeys,
    playSample,
    stopSample,
    onNativeEvent,
  };
  window.addEventListener?.('pagehide', () => {
    webListening.tick();
    HOST().flushListening?.();
    closeNative('reader'); closeNative('sample');
  });
  document.addEventListener?.('visibilitychange', async () => {
    // Web Speech has no position clock for suspended background tabs.
    if (deviceUtterance && document.visibilityState === 'hidden') stopWebListening();
    if (deviceUtterance && document.visibilityState === 'visible' && currentState.status === 'playing'
        && window.speechSynthesis?.speaking && !window.speechSynthesis.paused) startWebListening(deviceUtterance);
    webListening.tick();
    if (document.visibilityState === 'hidden') HOST().flushListening?.();
    if (document.visibilityState !== 'visible' || !active || starting || HOST().isTtsNavigating?.() ||
        HOST().isScrubbing?.() || !['playing', 'paused'].includes(currentState.status)) return;
    const generation = readerGeneration;
    const chunk = currentChunk;
    await navigateToChunk(chunk, true);
    if (generation === readerGeneration && chunk === currentChunk) refreshHighlight();
  });
  bindUi();
  try {
    secretStore.getKeys().then(keys => {
      cachedKeys = { key1: keys?.key1 || '', key2: keys?.key2 || '' };
      HOST().updateOrbitStatus?.();
    }).catch(() => {});
  } catch {}
}
