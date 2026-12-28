(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakSettings = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const EINK_THEME_ENABLED = false; // E-Ink temasını tek satırla geri açmak için true yap
  const THEMES = new Set(['cream', ...(EINK_THEME_ENABLED ? ['eink'] : []), 'white', 'sepia', 'sage', 'sky', 'dark', 'navy', 'forest', 'black', 'auto']);
  const ALIGNS = new Set(['start', 'justify', 'center']);
  const HYPHS = new Set(['auto', 'manual', 'none']);
  const KERNS = new Set(['auto', 'normal', 'none']);
  const LIGS = new Set(['standard', 'none', 'all']);
  const LANGS = new Set(['book', 'tr', 'en']);
  const DIRS = new Set(['book', 'ltr', 'rtl']);
  const VIEWS = new Set(['paged', 'spread', 'scroll']);
  const FXS = new Set(['slide', 'fade', 'none', 'book', 'book2', 'book3']);
  const NIGHT_IMGS = new Set(['original', 'dim', 'invert']);
  const PAPER_TEXS = new Set(['none', 'felt', 'laid', 'fiber', 'grain', 'dusk']);
  const INK_TEXS = new Set(['none', 'press', 'carbon', 'aged']);
  const HL_COLORS = new Set(['#e0b84a', '#6bb577', '#639cd9', '#d9789b']);
  const HOME_SORTS = new Set(['recent', 'added', 'title', 'author', 'progress', 'series', 'readTime', 'pages']);
  const HOME_SORT_DIRS = new Set(['desc', 'asc']);
  const HOME_VIEWS = new Set(['spine', 'cover', 'collections']);
  const FOOT_MODES = new Set(['chapter', 'book', 'page']);
  const LISTEN_MODES = new Set(['economic', 'live']);
  const LISTEN_STT_MODES = new Set(['auto', 'device']);
  const TTS_MODELS = new Set(['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts']);
  const TTS_VOICES = Object.freeze([
    'Achernar', 'Achird', 'Algenib', 'Algieba', 'Alnilam', 'Aoede', 'Autonoe', 'Callirrhoe',
    'Charon', 'Despina', 'Enceladus', 'Erinome', 'Fenrir', 'Gacrux', 'Iapetus', 'Kore',
    'Laomedeia', 'Leda', 'Orus', 'Puck', 'Pulcherrima', 'Rasalgethi', 'Sadachbia',
    'Sadaltager', 'Schedar', 'Sulafat', 'Umbriel', 'Vindemiatrix', 'Zephyr', 'Zubenelgenubi',
  ]);
  const TTS_VOICE_SET = new Set(TTS_VOICES);

  function createDefaults(isNative) {
    return {
      // Yazı tipi & tipografi
      font: 'literata', size: 20, weight: 400, legibleText: true, kerning: 'auto', ligatures: 'standard',
      letter: 0, word: 0,
      // Düzen & aralık
      view: 'paged', fx: 'slide', overlap: 48, pageDir: 'book', align: 'start',
      line: 1.5, para: 0, indent: 0, maxw: 690, marginL: 12, marginV: 0,
      hyphens: 'auto', lang: 'book', dir: 'book', publisher: true,
      // Görünüm & etkileşim
      theme: 'auto', bw: false, bwAutoOnOpen: false, paperTex: 'none', inkTex: 'none', inkStrength: 60, nightImg: 'original', showTop: true, showBot: true, fullRead: true,
      edgeTap: true, swipe: true, zone: 28, volKeys: 'off', textSel: true,
      // Sistem & davranış (yeni dinamik ayarlar)
      readingReminderOn: false,
      readingReminderTime: '20:00',
      readingReminderDays: [1, 2, 3, 4, 5, 6, 7],
      wakeLock: true,
      autoSync: true,
      syncDebounceMs: 4000,
      footnotePopup: true,
      keyNav: true,
      showEta: true,
      footMode: 'chapter',
      showHomeStats: true,
      autoResume: false,
      backupReminderOn: true,
      autoOpenImport: true,
      hlColor: '#e0b84a',
      curlDurationMs: 480,
      toastMs: 2400,
      idleTimeoutSec: 90,
      streakMinSec: 60,
      donePct: 97,
      homeSort: 'recent',
      homeSortDir: 'desc',
      pdfSendOrbit: false,
      // Eskiden koda gömülü veya ayrı localStorage anahtarındaydı; varsayılanlar eskisiyle aynı
      dailyGoalMin: 30,
      homeView: 'spine',
      statsFlushSec: 30,
      jumpBannerMs: 12000,
      metaSaveDelayMs: 800,
      longPressMs: 520,
      ttsModel: 'gemini-3.8-flash-tts',
      ttsVoice: 'Kore',
      ttsRate: 1,
      ttsAutoFallback: true,
      listenSpeed: 1,
      listenVoice: 'Kore',
      listenMode: 'economic',
      listenSttMode: 'auto',
      listenHaptic: true,
      listenAutoListen: true,
    };
  }

  function clampNum(v, min, max, fallback) {
    let n;
    if (typeof v === 'number') n = v;
    else if (typeof v === 'string' && v.trim() !== '') n = Number(v);
    else return fallback;
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  const round2 = n => {
    const v = Number(Number(n).toFixed(2));
    return v === 0 ? 0 : v;
  };
  const reminderDay = v => {
    if (typeof v === 'number') return Number.isInteger(v) ? v : null;
    if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v);
      return Number.isInteger(n) ? n : null;
    }
    return null;
  };

  function pickEnum(v, allowed, fallback) {
    return allowed.has(v) ? v : fallback;
  }

  function sanitizePrefs(raw, isNative) {
    const def = createDefaults(!!isNative);
    const src = (raw && typeof raw === 'object') ? raw : {};
    const fxRaw = src.fx === 'play3d' ? 'book2' : src.fx;
    const themeRaw = (!EINK_THEME_ENABLED && src.theme === 'eink') ? 'cream' : src.theme;
    const fontRaw = typeof src.font === 'string' && src.font.trim() ? src.font.trim() : def.font;
    return {
      font: fontRaw,
      size: clampNum(src.size, 12, 48, def.size),
      weight: Math.round(clampNum(src.weight, 300, 800, def.weight) / 100) * 100,
      legibleText: typeof src.legibleText === 'boolean' ? src.legibleText : def.legibleText,
      kerning: pickEnum(src.kerning, KERNS, def.kerning),
      ligatures: pickEnum(src.ligatures, LIGS, def.ligatures),
      letter: round2(clampNum(src.letter, -0.05, 0.2, def.letter)),
      word: round2(clampNum(src.word, -0.2, 0.6, def.word)),
      view: pickEnum(src.view, VIEWS, def.view),
      fx: pickEnum(fxRaw, FXS, def.fx),
      overlap: Math.round(clampNum(src.overlap, 0, 160, def.overlap)),
      pageDir: pickEnum(src.pageDir, DIRS, def.pageDir),
      align: pickEnum(src.align, ALIGNS, def.align),
      line: Number(clampNum(src.line, 1, 2.2, def.line).toFixed(2)),
      para: Math.round(clampNum(src.para, 0, 150, def.para)),
      indent: Number(clampNum(src.indent, 0, 3, def.indent).toFixed(2)),
      maxw: Math.round(clampNum(src.maxw, 400, 1200, def.maxw)),
      marginL: Math.round(clampNum(src.marginL, 0, 100, def.marginL)),
      marginV: Math.round(clampNum(src.marginV, 0, 80, def.marginV)),
      hyphens: pickEnum(src.hyphens, HYPHS, def.hyphens),
      lang: pickEnum(src.lang, LANGS, def.lang),
      dir: pickEnum(src.dir, DIRS, def.dir),
      publisher: typeof src.publisher === 'boolean' ? src.publisher : def.publisher,
      theme: pickEnum(themeRaw, THEMES, def.theme),
      bw: typeof src.bw === 'boolean' ? src.bw : def.bw,
      bwAutoOnOpen: typeof src.bwAutoOnOpen === 'boolean' ? src.bwAutoOnOpen : def.bwAutoOnOpen,
      paperTex: pickEnum(src.paperTex, PAPER_TEXS, def.paperTex),
      inkTex: pickEnum(src.inkTex, INK_TEXS, def.inkTex),
      inkStrength: Math.round(clampNum(src.inkStrength, 20, 100, def.inkStrength) / 10) * 10,
      nightImg: pickEnum(src.nightImg, NIGHT_IMGS, def.nightImg),
      showTop: typeof src.showTop === 'boolean' ? src.showTop : def.showTop,
      showBot: typeof src.showBot === 'boolean' ? src.showBot : def.showBot,
      fullRead: typeof src.fullRead === 'boolean' ? src.fullRead : def.fullRead,
      edgeTap: typeof src.edgeTap === 'boolean' ? src.edgeTap : def.edgeTap,
      swipe: typeof src.swipe === 'boolean' ? src.swipe : def.swipe,
      zone: [20, 28, 38].includes(Number(src.zone)) ? Number(src.zone) : def.zone,
      volKeys: def.volKeys, // Eski yedekler için alan korunur.
      textSel: typeof src.textSel === 'boolean' ? src.textSel : def.textSel,
      wakeLock: typeof src.wakeLock === 'boolean' ? src.wakeLock : def.wakeLock,
      autoSync: typeof src.autoSync === 'boolean' ? src.autoSync : def.autoSync,
      syncDebounceMs: Math.round(clampNum(src.syncDebounceMs, 1000, 30000, def.syncDebounceMs)),
      footnotePopup: typeof src.footnotePopup === 'boolean' ? src.footnotePopup : def.footnotePopup,
      keyNav: typeof src.keyNav === 'boolean' ? src.keyNav : def.keyNav,
      showEta: typeof src.showEta === 'boolean' ? src.showEta : def.showEta,
      footMode: pickEnum(src.footMode, FOOT_MODES, def.footMode),
      showHomeStats: typeof src.showHomeStats === 'boolean' ? src.showHomeStats : def.showHomeStats,
      autoResume: typeof src.autoResume === 'boolean' ? src.autoResume : def.autoResume,
      backupReminderOn: typeof src.backupReminderOn === 'boolean' ? src.backupReminderOn : def.backupReminderOn,
      autoOpenImport: typeof src.autoOpenImport === 'boolean' ? src.autoOpenImport : def.autoOpenImport,
      readingReminderOn: typeof src.readingReminderOn === 'boolean' ? src.readingReminderOn : def.readingReminderOn,
      readingReminderTime: typeof src.readingReminderTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(src.readingReminderTime) ? src.readingReminderTime : def.readingReminderTime,
      readingReminderDays: Array.isArray(src.readingReminderDays)
        ? [...new Set(src.readingReminderDays.map(reminderDay).filter(day => day !== null && day >= 1 && day <= 7))].sort((a, b) => a - b)
        : def.readingReminderDays,
      hlColor: pickEnum(src.hlColor, HL_COLORS, def.hlColor),
      curlDurationMs: Math.round(clampNum(src.curlDurationMs, 150, 1200, def.curlDurationMs)),
      toastMs: Math.round(clampNum(src.toastMs, 1000, 8000, def.toastMs)),
      idleTimeoutSec: Math.round(clampNum(src.idleTimeoutSec, 30, 600, def.idleTimeoutSec)),
      streakMinSec: Math.round(clampNum(src.streakMinSec, 30, 3600, def.streakMinSec)),
      donePct: Math.round(clampNum(src.donePct, 80, 100, def.donePct)),
      homeSort: pickEnum(src.homeSort, HOME_SORTS, def.homeSort),
      homeSortDir: pickEnum(src.homeSortDir, HOME_SORT_DIRS, def.homeSortDir),
      pdfSendOrbit: typeof src.pdfSendOrbit === 'boolean' ? src.pdfSendOrbit : def.pdfSendOrbit,
      dailyGoalMin: Math.round(clampNum(src.dailyGoalMin, 5, 240, def.dailyGoalMin)),
      homeView: pickEnum(src.homeView, HOME_VIEWS, def.homeView),
      statsFlushSec: Math.round(clampNum(src.statsFlushSec, 10, 300, def.statsFlushSec)),
      jumpBannerMs: Math.round(clampNum(src.jumpBannerMs, 3000, 30000, def.jumpBannerMs)),
      metaSaveDelayMs: Math.round(clampNum(src.metaSaveDelayMs, 200, 5000, def.metaSaveDelayMs)),
      longPressMs: Math.round(clampNum(src.longPressMs, 300, 1200, def.longPressMs)),
      ttsModel: pickEnum(src.ttsModel, TTS_MODELS, def.ttsModel),
      ttsVoice: pickEnum(typeof src.ttsVoice === 'string' && src.ttsVoice.trim(), TTS_VOICE_SET, def.ttsVoice),
      ttsRate: clampNum(src.ttsRate ?? def.ttsRate, 0.5, 2, def.ttsRate),
      ttsAutoFallback: typeof src.ttsAutoFallback === 'boolean' ? src.ttsAutoFallback : def.ttsAutoFallback,
      listenSpeed: clampNum(src.listenSpeed ?? def.listenSpeed, 0.5, 2, def.listenSpeed),
      listenVoice: pickEnum(src.listenVoice, TTS_VOICE_SET, def.listenVoice),
      listenMode: pickEnum(src.listenMode, LISTEN_MODES, def.listenMode),
      listenSttMode: pickEnum(src.listenSttMode, LISTEN_STT_MODES, def.listenSttMode),
      listenHaptic: typeof src.listenHaptic === 'boolean' ? src.listenHaptic : def.listenHaptic,
      listenAutoListen: typeof src.listenAutoListen === 'boolean' ? src.listenAutoListen : def.listenAutoListen,
    };
  }

  // Eski ayrı localStorage anahtarlarındaki değerleri (kayıtlı tercihte yoksa) tercihlere taşır.
  function applyLegacy(prefs, savedRaw, legacyGoal, legacyView) {
    const saved = (savedRaw && typeof savedRaw === 'object') ? savedRaw : {};
    const out = { ...prefs };
    const goal = parseInt(legacyGoal, 10);
    if (saved.dailyGoalMin === undefined && Number.isFinite(goal)) out.dailyGoalMin = Math.max(5, Math.min(240, goal));
    if (saved.homeView === undefined && HOME_VIEWS.has(legacyView)) out.homeView = legacyView;
    return out;
  }

  return { EINK_THEME_ENABLED, TTS_VOICES, createDefaults, sanitizePrefs, applyLegacy };
});
