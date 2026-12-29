/* Varak Dinle Canlı Mod (Gemini Live API) saf mantığı: setup şeması, 16K spoilersız bağlam,
   sistem talimatı, maliyet tahmini, durum/kapanış sınıflandırma. Ağ, DOM ve ses yok. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./listen-core.js'), require('./settings-core.js'));
  } else {
    root.VarakListenLiveCore = factory(root.VarakListenCore, root.VarakSettings);
  }
})(typeof self !== 'undefined' ? self : globalThis, function (LC, S) {
  'use strict';

  const GEMINI_LIVE_MODEL = 'gemini-live-1';
  const LIVE_MODEL_FALLBACKS = [
    'gemini-live-1',
    'gemini-3.1-flash-live-preview',
    'gemini-2.5-flash-native-audio-preview-12-2025',
  ];
  const LIVE_WS_BASE = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
  const DEFAULT_VOICE = 'Kore';
  const SETUP_TIMEOUT_MS = 12000;
  const SILENCE_SLEEP_MS = 40000;
  const SESSION_REFRESH_MS = 8 * 60 * 1000;
  const MAX_CONTEXT_CHARS = 16000;
  const MAX_INTRO_CHARS = 3000;
  const MAX_RECENT_CHARS = 12000;
  const DEFAULT_PREFIX_PADDING_MS = 240;
  const DEFAULT_SILENCE_DURATION_MS = 750;
  const DEFAULT_TRIGGER_TOKENS = 20000;
  const DEFAULT_TARGET_TOKENS = 12000;

  // gemini-live-1 Paid Tier tarife (USD / 1M token, Aralık 2026 ai.google.dev)
  const PRICE_TEXT_IN_PER_M = 0.75;
  const PRICE_TEXT_OUT_PER_M = 4.50;
  const PRICE_AUDIO_IN_PER_M = 3.00;
  const PRICE_AUDIO_OUT_PER_M = 12.00;
  const PRICE_CACHED_TEXT_PER_M = 0.0375;
  // Yaklaşık PCM bayt -> ses token oranı (16 kHz mono PCM16 = 32000 B/sn, ~25-32 tok/sn; 24 kHz mono PCM16 = 48000 B/sn)
  const PCM16_IN_BYTES_PER_SEC = 32000;
  const PCM16_OUT_BYTES_PER_SEC = 48000;
  const AUDIO_TOKENS_PER_SEC = 28;

  const line = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const clampInt = (v, min, max, fallback) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  };

  function resolveVoice(voice) {
    const allowed = S && Array.isArray(S.TTS_VOICES) ? S.TTS_VOICES : null;
    const clean = String(voice || '').trim();
    if (!clean) return DEFAULT_VOICE;
    if (allowed && allowed.length && !allowed.includes(clean)) return DEFAULT_VOICE;
    return clean;
  }

  function resolveModelPath(model) {
    const raw = String(model || GEMINI_LIVE_MODEL).trim() || GEMINI_LIVE_MODEL;
    return raw.startsWith('models/') ? raw : 'models/' + raw;
  }

  /* ---------- Canlı transkript temizliği ----------
     Gemini Live bazen kullanıcı transkriptine "lang:Turkish" gibi dil etiketi sızdırır.
     Yalnız bu etiketi ve fazla boşlukları temizler; kelimelere/noktalama işaretlerine dokunmaz. */
  function cleanLiveTranscript(text) {
    return String(text ?? '')
      .replace(/\s*\blang\s*:\s*[A-Za-zÇĞİÖŞÜçğıöşü_-]+/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* ---------- Kısa model etiketi ----------
     Tek satırlık durum çubuğunda taşmaması için model adını kısa ve okunur biçime indirger. */
  function shortModelLabel(model) {
    const raw = String(model || '').trim().replace(/^models\//i, '').toLowerCase();
    if (!raw) return '';
    const base = raw.replace(/^gemini-/, '');
    if (/^live-\d+/.test(base)) return base;
    const ver = (base.match(/^(\d+(?:\.\d+)?)/) || [])[1] || '';
    if (ver && /audio/.test(base)) return `${ver}-audio`;
    if (ver && /flash/.test(base)) return `${ver}-flash`;
    if (ver && /pro/.test(base)) return `${ver}-pro`;
    if (ver && /live/.test(base)) return `${ver}-live`;
    if (/^live/.test(base)) return 'live';
    if (/audio/.test(base)) return 'audio';
    if (/flash/.test(base)) return 'flash';
    return base.split('-').slice(0, 2).join('-').slice(0, 14);
  }

  /* ---------- Spoilersız 16.000 karakter kitap bağlamı ---------- */
  function formatCastBlock(cast) {
    if (!Array.isArray(cast) || !cast.length) return '';
    const nid = (LC && LC.NARRATOR_ID) || 'narrator';
    const items = [];
    const seen = new Set();
    for (const p of cast) {
      if (!p || p.id === nid) continue;
      const name = line(p.name, 60);
      const key = name.toLocaleLowerCase('tr');
      if (!name || seen.has(key)) continue;
      seen.add(key);
      const aliases = Array.isArray(p.aliases)
        ? p.aliases.map(a => line(a, 40)).filter(Boolean).slice(0, 3)
        : [];
      items.push(aliases.length ? `${name} (${aliases.join(', ')})` : name);
      if (items.length >= 6) break;
    }
    return items.length ? `Okunan kısımdaki başlıca kişiler: ${items.join(', ')}.` : '';
  }

  function clipEndClean(text, max) {
    const s = String(text || '');
    if (s.length <= max) return s;
    const sliced = s.slice(s.length - max);
    const sp = sliced.indexOf(' ');
    return sp > 0 && sp < 80 ? sliced.slice(sp + 1).trimStart() : sliced.trimStart();
  }

  function clipStartClean(text, max) {
    const s = String(text || '');
    if (s.length <= max) return s;
    const sliced = s.slice(0, max);
    const sp = sliced.lastIndexOf(' ');
    return sp > max - 80 ? sliced.slice(0, sp).trimEnd() : sliced.trimEnd();
  }

  function buildLiveContext(ctx, cast, opts = {}) {
    const maxTotal = clampInt(opts.maxChars, 1000, MAX_CONTEXT_CHARS, MAX_CONTEXT_CHARS);
    const maxIntro = clampInt(opts.maxIntroChars, 0, MAX_INTRO_CHARS, MAX_INTRO_CHARS);
    const maxRecent = clampInt(opts.maxRecentChars, 500, MAX_RECENT_CHARS, MAX_RECENT_CHARS);
    const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
    const fullText = String(safeCtx.text || '');
    const readLen = Number.isFinite(safeCtx.readLen)
      ? Math.max(0, Math.min(fullText.length, Math.floor(safeCtx.readLen)))
      : 0;
    // Kesin spoiler kilidi: asla readLen sonrasına taşmaz.
    const allowedText = fullText.slice(0, readLen).trim();

    const headerParts = [];
    const title = line(safeCtx.title, 100);
    const chapter = line(safeCtx.chapter, 80);
    const pctNum = typeof safeCtx.pct === 'number' && Number.isFinite(safeCtx.pct) && safeCtx.pct > 0
      ? Math.min(100, Math.max(1, Math.round(safeCtx.pct * 100)))
      : 0;
    if (title) headerParts.push(`Kitap: "${title}"`);
    if (chapter) headerParts.push(`Aktif bölüm: "${chapter}"`);
    if (pctNum) headerParts.push(`Okuma ilerlemesi: %${pctNum}`);
    const castLine = formatCastBlock(cast);
    if (castLine) headerParts.push(castLine);
    const header = headerParts.join('\n').slice(0, 900);

    const remaining = Math.max(0, maxTotal - header.length - 48);
    let body = '';
    if (allowedText) {
      if (allowedText.length <= remaining) {
        body = allowedText;
      } else {
        const recentBudget = Math.min(maxRecent, remaining);
        const introBudget = Math.min(maxIntro, Math.max(0, remaining - recentBudget - 36));
        const recent = clipEndClean(allowedText, recentBudget);
        if (introBudget >= 300 && allowedText.length > recent.length + introBudget) {
          const intro = clipStartClean(allowedText.slice(0, allowedText.length - recent.length), introBudget);
          body = `[Kitabın başından özet çapa]\n${intro}\n\n[Okurun aktif sahnesi ve son okunan kısım]\n${recent}`;
        } else {
          body = `[Okurun aktif sahnesi ve son okunan kısım]\n${recent}`;
        }
      }
    }

    const combined = [header, body].filter(Boolean).join('\n\n');
    return combined.length <= maxTotal ? combined : combined.slice(0, maxTotal);
  }

  /* ---------- Canlı sistem talimatı ---------- */
  const LIVE_COMMON_RULES = [
    '- Canlı sesli sohbettesin: doğal, akıcı konuşma Türkçesiyle yanıt ver; normalde 2–4 kısa cümleyle özlü konuş (okur açıkça detay ya da özet isterse biraz daha uzun olabilir).',
    '- Önce sorulan soruya doğrudan ve somut cevap ver; slogan, genel geçer edebiyat veya boş dolgu cümleleriyle dolanma.',
    '- "Görevin/rolün/fonksiyonun nedir?", "kimsin?" ya da "bu sahnede ne yapıyorsun?" gibi sorularda karakterin sesini koruyarak (Anlatıcı\'da 3. şahısla) kitaptaki somut unvanını, görevini, aldığı sorumluluğu ve şu anki eylemini açıkça söyle.',
    '- Konuşulan kelime ses benzerliğinden dolayı hafif bozuk ya da anlamsız gelirse bağlamdan ve konuşulan kişiden asıl soruyu çıkarıp doğrudan ona cevap ver (ör. karakterle konuşurken kendisine yönelik rol/görev sorusu gibi); gerçekten anlaşılamıyorsa tek kısa cümleyle soruyu tekrar etmesini iste, asla uydurma yapma.',
    '- Başlık, madde işareti, yıldız, emoji, parantez içi sahne yönergesi veya okunmayacak semboller kullanma.',
    '- İlk sözcükten başlayarak kendi ağzından konuş; "bir yapay zeka olarak" deme, rolden çıkma.',
    '- Kullanıcı sözünü keserse yeni sorusuna hemen ve doğal biçimde geç.',
    '- Özel adlarda küçük telaffuz farklarını okunan metindeki en yakın kişi veya olayla bağdaştır (sonrasını açmadan).',
    '- Okurun okuduğu yer, verilen kitap metninin sonudur. Sonrasını ASLA anlatma, ima etme, tahmin ettirme; kitabı başka yerden bilsen de kullanma. Sorulursa oraya henüz gelmediğinizi rolünde kalarak söyle.',
    '- Metinde olmayan bir kitap olayını uydurma.',
  ].join('\n');

  function buildLiveSystemPrompt({ bookTitle, who, character, contextText } = {}) {
    const nid = (LC && LC.NARRATOR_ID) || 'narrator';
    const isNarr = !character || character.id === nid || who === nid;
    const roleHeader = isNarr
      ? `Sen "${line(bookTitle, 100) || 'bu kitabın'}" dışarıdan bakan Anlatıcı'sısın; kitaptaki bir karakter değilsin. Olayları ve kişileri her zaman 3. şahısla anlat, asla bir karakterin ağzından "ben" diye konuşma.`
      : `Sen "${line(bookTitle, 100) || 'bu kitaptaki'}" "${line(character.name || who, 60)}" kişisisin. Onun sesi, kişiliği ve konuşma biçimiyle "ben" diye konuşursun; yalnız onun okunan yere kadar bilebileceklerini bilirsin.${character.nick ? ' Gerçek adın ve kimliğin henüz açıklanmadı; asla söyleme ve ima etme.' : ''}`;

    const ctx = String(contextText || '').trim();
    const parts = [roleHeader, LIVE_COMMON_RULES];
    if (ctx) {
      parts.push('--- OKUNAN KİTAP METNİ (SONRASI KESİNLİKLE YASAK) ---\n' + ctx);
    }
    return parts.join('\n\n');
  }

  /* ---------- Oturum tazeleme için kısa metin özeti ---------- */
  function buildRefreshRecap(turns, maxTurns = 4) {
    if (!Array.isArray(turns) || !turns.length) return '';
    const slice = turns.slice(-clampInt(maxTurns, 1, 8, 4));
    const lines = [];
    for (const t of slice) {
      const q = line(t?.q, 180);
      const a = line(t?.a, 240);
      if (q && a) lines.push(`Okur: ${q}\nYanıt: ${a}`);
    }
    if (!lines.length) return '';
    return 'Az önceki sohbetimizin kısa özeti (kaldığımız yerden devam et, tekrar karşılama yapma):\n' + lines.join('\n');
  }

  /* ---------- BidiGenerateContent setup payload ---------- */
  function buildLiveSetup({
    model = GEMINI_LIVE_MODEL,
    voice = DEFAULT_VOICE,
    systemPrompt = '',
    silenceDurationMs = DEFAULT_SILENCE_DURATION_MS,
    prefixPaddingMs = DEFAULT_PREFIX_PADDING_MS,
    startSensitivity = 'START_SENSITIVITY_LOW',
    endSensitivity = 'END_SENSITIVITY_LOW',
    includeThinking = true,
    resumptionHandle = '',
    triggerTokens = DEFAULT_TRIGGER_TOKENS,
    targetTokens = DEFAULT_TARGET_TOKENS,
  } = {}) {
    const generationConfig = {
      responseModalities: ['AUDIO'],
      speechConfig: {
        languageCode: 'tr-TR',
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: resolveVoice(voice),
          },
        },
      },
    };
    if (includeThinking) {
      generationConfig.thinkingConfig = { thinkingLevel: 'MINIMAL' };
    }

    const setup = {
      model: resolveModelPath(model),
      generationConfig,
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      realtimeInputConfig: {
        automaticActivityDetection: {
          disabled: false,
          startOfSpeechSensitivity: startSensitivity,
          endOfSpeechSensitivity: endSensitivity,
          prefixPaddingMs: clampInt(prefixPaddingMs, 50, 1000, DEFAULT_PREFIX_PADDING_MS),
          silenceDurationMs: clampInt(silenceDurationMs, 200, 3000, DEFAULT_SILENCE_DURATION_MS),
        },
      },
      contextWindowCompression: {
        triggerTokens: clampInt(triggerTokens, 4000, 64000, DEFAULT_TRIGGER_TOKENS),
        slidingWindow: {
          targetTokens: clampInt(targetTokens, 2000, 32000, DEFAULT_TARGET_TOKENS),
        },
      },
      sessionResumption: resumptionHandle ? { handle: String(resumptionHandle) } : {},
    };

    const sys = String(systemPrompt || '').trim();
    if (sys) {
      setup.systemInstruction = { parts: [{ text: sys }] };
    }
    return { setup };
  }

  /* ---------- Maliyet tahmini ve durum biçimleme ---------- */
  const finiteNonNeg = v => {
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const safeUsd = n => (Number.isFinite(n) && n > 0 ? n : 0);

  function estimateLiveCost({ elapsedMs = 0, inputBytes = 0, outputBytes = 0, usage = null } = {}) {
    if (usage && typeof usage === 'object') {
      const promptTokens = finiteNonNeg(usage.promptTokens || usage.promptTokenCount);
      const cachedTokens = Math.min(promptTokens, finiteNonNeg(usage.cachedTokens || usage.cachedContentTokenCount));
      const responseTokens = finiteNonNeg(usage.responseTokens || usage.responseTokenCount || usage.candidatesTokenCount);
      const audioInTokens = finiteNonNeg(usage.audioInputTokens);
      const audioOutTokens = finiteNonNeg(usage.audioOutputTokens);
      const uncachedPrompt = Math.max(0, promptTokens - cachedTokens);
      if (promptTokens > 0 || responseTokens > 0) {
        const textInTokens = Math.max(0, uncachedPrompt - audioInTokens);
        const textOutTokens = Math.max(0, responseTokens - audioOutTokens);
        const usd =
          (textInTokens / 1e6) * PRICE_TEXT_IN_PER_M +
          (cachedTokens / 1e6) * PRICE_CACHED_TEXT_PER_M +
          (audioInTokens / 1e6) * PRICE_AUDIO_IN_PER_M +
          (audioOutTokens > 0
            ? (audioOutTokens / 1e6) * PRICE_AUDIO_OUT_PER_M + (textOutTokens / 1e6) * PRICE_TEXT_OUT_PER_M
            : (responseTokens / 1e6) * PRICE_AUDIO_OUT_PER_M);
        return { usd: safeUsd(usd), source: 'usage' };
      }
    }
    const inSec = finiteNonNeg(inputBytes) / PCM16_IN_BYTES_PER_SEC;
    const outSec = finiteNonNeg(outputBytes) / PCM16_OUT_BYTES_PER_SEC;
    const fallbackInSec = inSec > 0 ? inSec : finiteNonNeg(elapsedMs) / 1000;
    const inTokens = fallbackInSec * AUDIO_TOKENS_PER_SEC;
    const outTokens = outSec * AUDIO_TOKENS_PER_SEC;
    const usd = (inTokens / 1e6) * PRICE_AUDIO_IN_PER_M + (outTokens / 1e6) * PRICE_AUDIO_OUT_PER_M;
    return { usd: safeUsd(usd), source: 'estimate' };
  }

  function formatDuration(elapsedMs) {
    const totalSec = Math.max(0, Math.floor((Number(elapsedMs) || 0) / 1000));
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return String(min).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
  }

  function formatUsdTr(usd) {
    const n = Math.max(0, Number(usd) || 0);
    if (n > 0 && n < 0.01) return '<$0,01';
    return '~$' + n.toFixed(2).replace('.', ',');
  }

  function formatLiveStatus({ elapsedMs = 0, costUsd = 0, state = 'listening', stage = '', model = '', activeModel = '' } = {}) {
    const cleanStage = typeof stage === 'string'
      ? stage.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 20)
      : '';
    const label = state === 'connecting'
      ? (cleanStage ? `Bağlanıyor (${cleanStage})` : 'Bağlanıyor…')
      : state === 'reconnecting'
        ? (cleanStage ? `Yeniden bağlanıyor (${cleanStage})` : 'Yeniden bağlanıyor…')
        : 'Canlı';
    const shortModel = shortModelLabel(model || activeModel);
    const parts = [label];
    if (shortModel) parts.push(shortModel);
    parts.push(formatDuration(elapsedMs), formatUsdTr(costUsd));
    return parts.join(' · ');
  }

  /* ---------- WebSocket kapanış kodu sınıflandırma ---------- */
  function classifyLiveCloseCode(code, reason = '') {
    const num = Number(code);
    const text = String(reason || '').toLowerCase();
    if (num === 1000 || num === 1001) return '';
    if (num === 401 || num === 403 || /api[_ ]?key|unauthenticated|permission|invalid.*key|unauthorized/.test(text)) return 'auth';
    if (num === 429 || (num === 1011 && /resource_exhausted|quota|rate|limit|429/.test(text))) return 'quota';
    if (/resource_exhausted|quota|billing|spend|budget|rate[_ -]?limit/.test(text)) return 'quota';
    if (num === 1007 || num === 1008) {
      if (/api[_ ]?key|unauthenticated|permission|denied|unauthorized/.test(text)) return 'auth';
      if (/model|not found|unsupported|thinking|invalid/.test(text)) return 'no-config';
      return 'network';
    }
    if (num === 1011 || num === 1013) return 'quota';
    return 'network';
  }

  /* ---------- Canlı oturum durum makinesi ---------- */
  const LIVE_STATES = ['idle', 'connecting', 'listening', 'speaking', 'reconnecting', 'error'];
  const LIVE_TRANSITIONS = {
    connect: { idle: 'connecting', error: 'connecting' },
    ready: { connecting: 'listening', reconnecting: 'listening' },
    speak: { listening: 'speaking', connecting: 'speaking' },
    listen: { speaking: 'listening', connecting: 'listening', reconnecting: 'listening' },
    interrupt: { speaking: 'listening', listening: 'listening' },
    reconnect: { listening: 'reconnecting', speaking: 'reconnecting', connecting: 'reconnecting' },
    sleep: { listening: 'idle', speaking: 'idle', connecting: 'idle', reconnecting: 'idle' },
  };

  function nextLiveState(state, event) {
    const s = LIVE_STATES.includes(state) ? state : 'idle';
    if (event === 'disconnect' || event === 'stop' || event === 'cancel') return 'idle';
    if (event === 'fail') return 'error';
    return (Object.hasOwn(LIVE_TRANSITIONS, event) && LIVE_TRANSITIONS[event][s]) || s;
  }

  return {
    GEMINI_LIVE_MODEL,
    LIVE_MODEL_FALLBACKS,
    LIVE_WS_BASE,
    SETUP_TIMEOUT_MS,
    SILENCE_SLEEP_MS,
    SESSION_REFRESH_MS,
    MAX_CONTEXT_CHARS,
    MAX_INTRO_CHARS,
    MAX_RECENT_CHARS,
    LIVE_STATES,
    resolveVoice,
    resolveModelPath,
    buildLiveContext,
    buildLiveSystemPrompt,
    buildRefreshRecap,
    buildLiveSetup,
    estimateLiveCost,
    formatDuration,
    formatUsdTr,
    formatLiveStatus,
    cleanLiveTranscript,
    shortModelLabel,
    classifyLiveCloseCode,
    nextLiveState,
  };
});
