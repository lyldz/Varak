/* Varak güncelleme istemcisinin tek sözleşmesi:
   - Manifest: { versionCode, versionName, version (geriye uyum), apkUrl, notes, releasedAt? }
   - Karşılaştırma yalnız sayısal versionCode üzerinden yapılır (Web/PWA'da versionName yedeği).
   - Kayıtlı sonuç: Android UpdateCheckWorker ile aynı JSON alanlarını paylaşır.
   - Tarih alanları karşılaştırmada asla kullanılmaz. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakUpdateCore = factory();
})(typeof self === 'undefined' ? globalThis : self, function () {
  'use strict';

  const UPD_URL = 'https://raw.githubusercontent.com/lyldz/Varak/main/version.json';
  const ALLOWED_APK_PREFIX = 'https://github.com/lyldz/Varak/releases/download/';
  const RESULT_SCHEMA = 1;
  const VERSION_RE = /^\d+(?:\.\d+)+(?:-[a-z0-9][a-z0-9.-]*)?$/i;
  const STORAGE = Object.freeze({
    result: 'varak.updResultV1',
    cache: 'varak.updCacheV1',
    dismissCode: 'varak.updDismissCode',
    dismissVer: 'varak.updDismissVer',
    dismissAt: 'varak.updDismissAt',
    notifyCode: 'varak.updNotifCode',
  });

  const trimStr = value => (typeof value === 'string' ? value.trim() : '');

  function normalizeVersionName(raw) {
    const clean = trimStr(raw).replace(/^v/i, '');
    return VERSION_RE.test(clean) ? clean : '';
  }

  function parseVersionCode(raw) {
    if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) return raw;
    if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
      const n = Number(raw.trim());
      if (Number.isSafeInteger(n) && n > 0) return n;
    }
    return 0;
  }

  function isAllowedApkUrl(raw, versionName) {
    const url = trimStr(raw);
    if (!url.startsWith(ALLOWED_APK_PREFIX)) return false;
    let parsed;
    try { parsed = new URL(url); } catch { return false; }
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com') return false;
    if (!parsed.pathname.startsWith('/lyldz/Varak/releases/download/')) return false;
    if (parsed.search || parsed.hash) return false;
    const base = (parsed.pathname.split('/').pop() || '');
    if (!/^Varak-v.+\.apk$/.test(base)) return false;
    const v = normalizeVersionName(versionName);
    if (v && base !== `Varak-v${v}.apk`) return false;
    return true;
  }

  function normalizeManifest(input) {
    let obj = input;
    if (typeof obj === 'string') {
      try { obj = JSON.parse(obj); } catch { return null; }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const versionCode = parseVersionCode(obj.versionCode);
    if (!versionCode) return null;
    const rawVersionName = trimStr(obj.versionName);
    const versionName = rawVersionName
      ? normalizeVersionName(rawVersionName)
      : normalizeVersionName(obj.version);
    if (!versionName) return null;
    const apkUrl = trimStr(obj.apkUrl);
    if (!isAllowedApkUrl(apkUrl, versionName)) return null;
    const notes = Array.isArray(obj.notes)
      ? obj.notes.map(item => trimStr(item)).filter(Boolean).slice(0, 8)
      : [];
    return Object.freeze({
      versionCode,
      versionName,
      version: versionName,
      apkUrl,
      notes,
      releasedAt: trimStr(obj.releasedAt),
    });
  }

  function parseManifest(input) {
    return normalizeManifest(input);
  }

  function versionParts(version) {
    return String(version || '').trim().replace(/^v/i, '').split('-', 1)[0]
      .split('.').map(part => parseInt(part, 10) || 0);
  }

  function cmpVersionNames(a, b) {
    const pa = versionParts(a), pb = versionParts(b);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const va = i < pa.length ? pa[i] : 0;
      const vb = i < pb.length ? pb[i] : 0;
      if (va !== vb) return va - vb;
    }
    return 0;
  }

  function compareManifest(manifest, installed = {}) {
    const m = normalizeManifest(manifest);
    if (!m) return { valid: false, hasUpdate: false, outcome: 'current', downgrade: false, basis: 'none' };
    const installedCode = parseVersionCode(installed && installed.versionCode);
    if (installedCode > 0) {
      if (m.versionCode > installedCode) {
        return { valid: true, hasUpdate: true, outcome: 'update', downgrade: false, basis: 'versionCode' };
      }
      if (m.versionCode < installedCode) {
        return { valid: true, hasUpdate: false, outcome: 'current', downgrade: true, basis: 'versionCode' };
      }
      return { valid: true, hasUpdate: false, outcome: 'current', downgrade: false, basis: 'versionCode' };
    }
    const installedName = normalizeVersionName(installed && installed.versionName)
      || trimStr(installed && installed.versionName).replace(/^v/i, '');
    if (!installedName) {
      return { valid: true, hasUpdate: false, outcome: 'current', downgrade: false, basis: 'none' };
    }
    const cmp = cmpVersionNames(m.versionName, installedName);
    return { valid: true, hasUpdate: cmp > 0, outcome: cmp > 0 ? 'update' : 'current', downgrade: cmp < 0, basis: 'versionName' };
  }

  function installedFields(installed) {
    return {
      installedVersionCode: parseVersionCode(installed && installed.versionCode) || null,
      installedVersionName: trimStr(installed && installed.versionName).replace(/^v/i, ''),
    };
  }

  function buildSuccessResult({ manifest, installed, now = Date.now(), source = 'app' } = {}) {
    const m = normalizeManifest(manifest);
    const ins = installedFields(installed);
    const base = {
      schema: RESULT_SCHEMA,
      outcome: 'current',
      error: '',
      checkedAt: 0,
      attemptedAt: 0,
      ...ins,
      remoteVersionCode: null,
      remoteVersionName: '',
      apkUrl: '',
      notes: [],
      source: source === 'worker' ? 'worker' : 'app',
      staleOutcome: '',
    };
    if (!m) return base;
    const cmp = compareManifest(m, installed);
    return {
      ...base,
      outcome: cmp.hasUpdate ? 'update' : 'current',
      checkedAt: now,
      attemptedAt: now,
      remoteVersionCode: m.versionCode,
      remoteVersionName: m.versionName,
      apkUrl: m.apkUrl,
      notes: [...m.notes],
    };
  }

  // Hata anında son başarılı sonucu kaybetmeden hata kaydı üretir; eski sonuç
  // yalnızca checkedAt (son başarılı denetim) ve staleOutcome ile birlikte taşınır.
  function buildErrorResult({ error = 'offline', installed, previous = null, now = Date.now(), source = 'app' } = {}) {
    const prev = parseStoredResult(previous);
    const kind = ['offline', 'http', 'invalid'].includes(error) ? error : 'offline';
    let staleOutcome = '';
    let checkedAt = 0;
    let remoteCode = null;
    let remoteName = '';
    let apkUrl = '';
    let notes = [];
    if (prev) {
      const prevOutcome = prev.outcome === 'error' ? prev.staleOutcome : prev.outcome;
      if (prev.checkedAt > 0 && prev.remoteVersionName && (prevOutcome === 'update' || prevOutcome === 'current')) {
        staleOutcome = prevOutcome;
        checkedAt = prev.checkedAt;
        remoteCode = prev.remoteVersionCode;
        remoteName = prev.remoteVersionName;
        apkUrl = prev.apkUrl;
        notes = [...prev.notes];
      }
    }
    return {
      schema: RESULT_SCHEMA,
      outcome: 'error',
      error: kind,
      checkedAt,
      attemptedAt: now,
      ...installedFields(installed),
      remoteVersionCode: checkedAt ? remoteCode : null,
      remoteVersionName: checkedAt ? remoteName : '',
      apkUrl: checkedAt ? apkUrl : '',
      notes: checkedAt ? notes : [],
      source: source === 'worker' ? 'worker' : 'app',
      staleOutcome: checkedAt ? staleOutcome : '',
    };
  }

  function parseStoredResult(input) {
    let obj = input;
    if (typeof obj === 'string') {
      if (!obj.trim()) return null;
      try { obj = JSON.parse(obj); } catch { return null; }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    if (obj.schema !== undefined && obj.schema !== RESULT_SCHEMA) return null;
    const outcome = trimStr(obj.outcome);
    if (!['current', 'update', 'error'].includes(outcome)) return null;
    const error = trimStr(obj.error);
    const checkedAt = Number.isFinite(Number(obj.checkedAt)) && Number(obj.checkedAt) > 0 ? Math.floor(Number(obj.checkedAt)) : 0;
    const attemptedAt = Number.isFinite(Number(obj.attemptedAt)) && Number(obj.attemptedAt) > 0 ? Math.floor(Number(obj.attemptedAt)) : checkedAt;
    const installedVersionCode = parseVersionCode(obj.installedVersionCode) || null;
    const installedVersionName = trimStr(obj.installedVersionName).replace(/^v/i, '');
    const remoteVersionCode = parseVersionCode(obj.remoteVersionCode) || null;
    const remoteVersionName = normalizeVersionName(obj.remoteVersionName);
    const apkUrl = trimStr(obj.apkUrl);
    const notes = Array.isArray(obj.notes) ? obj.notes.map(item => trimStr(item)).filter(Boolean).slice(0, 8) : [];
    const source = obj.source === 'worker' ? 'worker' : 'app';
    const rawStale = trimStr(obj.staleOutcome);
    const staleOutcome = ['current', 'update'].includes(rawStale) ? rawStale : '';
    if (outcome === 'update') {
      if (!remoteVersionCode || !remoteVersionName || !isAllowedApkUrl(apkUrl, remoteVersionName) || !checkedAt) return null;
    } else if (outcome === 'current') {
      if (!checkedAt) return null;
    } else if (!['offline', 'http', 'invalid'].includes(error)) {
      return null;
    }
    return {
      schema: RESULT_SCHEMA,
      outcome,
      error,
      checkedAt,
      attemptedAt,
      installedVersionCode,
      installedVersionName,
      remoteVersionCode,
      remoteVersionName,
      apkUrl,
      notes,
      source,
      staleOutcome,
    };
  }

  function manifestFromResult(result) {
    const r = parseStoredResult(result);
    if (!r || !r.remoteVersionCode || !r.remoteVersionName || !isAllowedApkUrl(r.apkUrl, r.remoteVersionName)) return null;
    return Object.freeze({
      versionCode: r.remoteVersionCode,
      versionName: r.remoteVersionName,
      version: r.remoteVersionName,
      apkUrl: r.apkUrl,
      notes: [...r.notes],
      releasedAt: '',
    });
  }

  // Bildirim tekilleştirme: yalnız kurulu sürümden yeni ve versionCode başına bir kez.
  function shouldNotifyUpdate({ manifest, installedVersionCode, lastNotifiedCode } = {}) {
    const m = normalizeManifest(manifest);
    const installed = parseVersionCode(installedVersionCode);
    if (!m || !installed) return false;
    if (m.versionCode <= installed) return false;
    return m.versionCode > parseVersionCode(lastNotifiedCode);
  }

  function formatCheckTime(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '';
    try {
      const d = new Date(n);
      const date = d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });
      const time = d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
      return `${date} ${time}`;
    } catch { return ''; }
  }

  // 4 net durumun (denetleniyor / güncel / güncelleme var / hata) görünüm modeli.
  function buildUpdateView({ phase = 'idle', result = null, installed = {} } = {}) {
    const r = parseStoredResult(result);
    const insName = trimStr(installed && installed.versionName).replace(/^v/i, '');
    const insCode = parseVersionCode(installed && installed.versionCode);
    const lastTime = r && r.checkedAt > 0 ? `Son başarılı denetim: ${formatCheckTime(r.checkedAt)}` : '';
    const base = {
      state: 'idle', title: '', detail: '', action: null, icon: 'info',
      badge: '', remoteVersionName: '', stale: null,
    };
    if (phase === 'checking') {
      return {
        ...base,
        state: 'checking',
        title: 'Denetleniyor…',
        detail: lastTime || 'Sürüm bilgisi doğrulanıyor',
        icon: 'sync',
      };
    }
    if (!r) return base;
    if (r.outcome === 'update') {
      if (insCode > 0 && r.remoteVersionCode && r.remoteVersionCode <= insCode) {
        return {
          ...base,
          state: 'current',
          title: `Varak güncel · v${insName || r.installedVersionName}`,
          detail: lastTime,
          action: { label: 'Denetle' },
          icon: 'check',
          badge: 'Güncel',
        };
      }
      return {
        ...base,
        state: 'update',
        title: `v${r.remoteVersionName} hazır`,
        detail: lastTime,
        action: { label: 'Güncellemeyi aç' },
        icon: 'download',
        badge: 'Yeni',
        remoteVersionName: r.remoteVersionName,
      };
    }
    if (r.outcome === 'current') {
      return {
        ...base,
        state: 'current',
        title: `Varak güncel · v${insName || r.installedVersionName}`,
        detail: lastTime,
        action: { label: 'Denetle' },
        icon: 'check',
        badge: 'Güncel',
      };
    }
    if (r.outcome === 'error') {
      let staleOutcome = r.staleOutcome;
      const staleValid = r.checkedAt > 0 && r.remoteVersionName && (staleOutcome === 'update' || staleOutcome === 'current');
      let stale = null;
      let staleText = '';
      if (staleValid) {
        if (staleOutcome === 'update' && insCode > 0 && r.remoteVersionCode && r.remoteVersionCode <= insCode) {
          staleOutcome = 'current';
        }
        stale = { outcome: staleOutcome, versionName: r.remoteVersionName, checkedAt: r.checkedAt };
        staleText = `Önceki sonuç: v${r.remoteVersionName} ${staleOutcome === 'update' ? 'hazır' : 'güncel'} · Son başarılı denetim: ${formatCheckTime(r.checkedAt)}`;
      }
      const title = r.error === 'offline' ? 'Bağlantı yok' : 'Denetim başarısız';
      const detail = staleText || (r.error === 'offline'
        ? 'İnternet bağlantını kontrol edip tekrar dene.'
        : 'Sürüm bilgisi doğrulanamadı.');
      return {
        ...base,
        state: 'error',
        title,
        detail,
        action: { label: 'Tekrar dene' },
        icon: 'info',
        badge: 'Hata',
        remoteVersionName: stale ? stale.versionName : '',
        stale,
      };
    }
    return base;
  }

  return Object.freeze({
    UPD_URL,
    ALLOWED_APK_PREFIX,
    RESULT_SCHEMA,
    STORAGE,
    normalizeVersionName,
    parseVersionCode,
    isAllowedApkUrl,
    normalizeManifest,
    parseManifest,
    cmpVersionNames,
    compareManifest,
    buildSuccessResult,
    buildErrorResult,
    parseStoredResult,
    manifestFromResult,
    shouldNotifyUpdate,
    formatCheckTime,
    buildUpdateView,
  });
});
