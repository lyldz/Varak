(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakPace = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
  const MIN_DT = 3, MAX_DT = 240, MIN_WPM = 60, MAX_WPM = 900, MIN_SEC = 120, MIN_DAILY_MIN = 5, DEFAULT_WPM = 200;
  const FOOT_MODES = ['chapter', 'book', 'page'];

  // Sayfa geçişleri arasındaki bir aralık gerçek okuma sayılır mı?
  function accept(dWords, dtSec) {
    if (!(dWords > 0) || !(dtSec > 0)) return false;
    if (dtSec < MIN_DT || dtSec > MAX_DT) return false;
    const wpm = dWords * 60 / dtSec;
    return wpm >= MIN_WPM && wpm <= MAX_WPM;
  }

  function add(rec, dWords, dtSec) {
    rec.rw = (rec.rw || 0) + dWords;
    rec.rs = (rec.rs || 0) + dtSec;
  }

  // Ölçülen hız (kelime/dk); yeterli örnek yoksa null.
  function wpmOf(rec, minSec) {
    if (!rec || !(rec.rs >= (minSec == null ? MIN_SEC : minSec)) || !(rec.rw > 0)) return null;
    return Math.round(rec.rw / rec.rs * 60);
  }

  const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // Son `days` günün (bugün dahil, boş günler 0) günlük ortalama okuma dakikası.
  function avgDailyMin(statsMap, now, days) {
    const n = days || 14;
    let sec = 0;
    for (let i = 0; i < n; i++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const rec = statsMap && statsMap[dayKey(d)];
      sec += (rec && rec.sec) || 0;
    }
    return sec / n / 60;
  }

  // Günlük okuma sürelerinden ardışık hedef-tutulmuş gün sayısı. Bugün henüz hedefe ulaşılmadıysa dünkü seri korunur.
  function readingStreak(dailyMap, now, goalMin) {
    const need = Number(goalMin) * 60;
    if (!dailyMap || !(need > 0)) return 0;
    const base = now instanceof Date ? now : new Date(now == null ? Date.now() : now);
    if (isNaN(base)) return 0;
    const secOf = rec => typeof rec === 'number' ? rec : (rec && Number(rec.sec)) || 0;
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
    if (!(secOf(dailyMap[dayKey(d)]) >= need)) d.setDate(d.getDate() - 1);
    let n = 0;
    while (secOf(dailyMap[dayKey(d)]) >= need) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }

  // Kalan kelime + hız + günlük ortalamadan tahmini bitiş. Veri yoksa null.
  function eta(o) {
    if (!(o.remainingWords > 0) || !(o.wpm > 0)) return null;
    const minutes = o.remainingWords / o.wpm;
    if (!(o.dailyMin >= MIN_DAILY_MIN)) return { minutes, days: null, date: null };
    const days = Math.max(1, Math.ceil(minutes / o.dailyMin));
    const now = o.now || new Date();
    return { minutes, days, date: new Date(now.getFullYear(), now.getMonth(), now.getDate() + days) };
  }

  function fmtDate(date, now) {
    const n = now || new Date();
    const a = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
    const b = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const diff = Math.round((b - a) / 86400000);
    if (diff === 0) return 'bugün';
    if (diff === 1) return 'yarın';
    return `${date.getDate()} ${MONTHS[date.getMonth()]}${date.getFullYear() !== n.getFullYear() ? ' ' + date.getFullYear() : ''}`;
  }

  function fmtMinutes(min) {
    const m = Math.round(min);
    if (m < 1) return '<1 dk';
    if (m < 60) return m + ' dk';
    return Math.floor(m / 60) + ' sa' + (m % 60 ? ' ' + (m % 60) + ' dk' : '');
  }

  // Ölçülen hız varsa onu, yoksa 200 kelime/dk varsayımını (approx: true) döndürür.
  function effectiveWpm(rec, minSec) {
    const measured = wpmOf(rec, minSec);
    return measured != null ? { wpm: measured, approx: false } : { wpm: DEFAULT_WPM, approx: true };
  }

  // st.prefix (uzunluk N+1), spine bölüm sırası idx ve kitap başından kelime sırası currentWords'ten bölüm ve kitap kalan kelimesi.
  function chapterRemainingWords(prefix, idx, currentWords) {
    if (!Array.isArray(prefix) || prefix.length < 2) return null;
    if (!Number.isInteger(idx) || idx < 0 || idx >= prefix.length - 1) return null;
    if (typeof currentWords !== 'number' || !Number.isFinite(currentWords) || currentWords < 0) return null;
    const total = prefix[prefix.length - 1];
    if (!(total > 0)) return null;
    const chapterEnd = prefix[idx + 1];
    const chapterWords = Math.max(0, chapterEnd - currentWords);
    const bookWords = Math.max(0, total - currentWords);
    const isLastChapter = total - chapterEnd <= 0;
    return { chapterWords, bookWords, isLastChapter };
  }

  function nextFootMode(mode) {
    const i = FOOT_MODES.indexOf(mode);
    return FOOT_MODES[(i >= 0 ? i + 1 : 1) % FOOT_MODES.length];
  }

  // Alt çubuk sağ alan metni (Varyant A — tek satır 44px).
  function formatFooterStat(o) {
    const src = o || {};
    const pctNum = Number.isFinite(src.pct) ? Math.max(0, Math.min(100, Math.round(src.pct))) : 0;
    const pctText = '%' + pctNum;
    const pageText = (src.page && src.page.total > 0) ? `${src.page.x} / ${src.page.total}` : '';
    const showEta = src.showEta !== false;
    const mode = FOOT_MODES.includes(src.mode) ? src.mode : 'chapter';
    const wide = !!src.wide;

    let text = '';
    let modeUsed = 'page';
    if (!showEta || mode === 'page') {
      text = pageText;
      modeUsed = 'page';
    } else if (src.done || (src.countsReady && src.bookMin != null && src.bookMin <= 0) || pctNum >= 100) {
      text = 'Kitap bitti';
      modeUsed = 'done';
    } else if (!src.countsReady) {
      text = pageText;
      modeUsed = 'counting';
    } else {
      const fmtBook = min => {
        if (!(min > 0)) return 'Kitap bitti';
        if (min < 1) return wide ? 'Kitapta <1 dk' : 'Kitap <1 dk';
        return (wide ? 'Kitapta ~' : 'Kitap ~') + fmtMinutes(min);
      };
      if (mode === 'chapter' && !src.isLastChapter && src.chapterMin != null) {
        text = src.chapterMin < 1
          ? 'Bölüm bitiyor'
          : (wide ? 'Bu bölümde ~' : 'Bölüm ~') + fmtMinutes(src.chapterMin);
        modeUsed = 'chapter';
      } else if (src.bookMin != null) {
        text = fmtBook(src.bookMin);
        modeUsed = 'book';
      } else {
        text = pageText;
        modeUsed = 'page';
      }
    }
    return { text, pctText, showSep: Boolean(text), modeUsed, interactive: showEta };
  }

  // "⋯" kitap menüsü ilerleme kartı metinleri.
  function formatMoreCard(o) {
    const src = o || {};
    const spent = src.readSecText ? `Okunmuş: ${src.readSecText}` : '';
    if (src.done) {
      return {
        label: 'Okuma tamamlandı',
        time: 'Bitti ✓',
        chapter: '',
        date: src.finishedDateText ? `Bitirildi · ${src.finishedDateText}` : '',
        spent,
      };
    }
    if (src.showEta === false) {
      const pctNum = Number.isFinite(src.pct) ? Math.max(0, Math.min(100, Math.round(src.pct))) : 0;
      const pageTxt = (src.page && src.page.total > 0) ? `${src.page.x} / ${src.page.total} sayfa` : `%${pctNum}`;
      return { label: 'Okuma ilerlemesi', time: pageTxt, chapter: '', date: '', spent };
    }
    if (!src.countsReady) {
      return { label: 'Kalan okuma süresi', time: 'Süre hesaplanıyor…', chapter: '', date: '', spent };
    }
    if (src.bookMin != null && src.bookMin <= 0) {
      return { label: 'Okuma durumu', time: 'Kitap bitti', chapter: '', date: '', spent };
    }
    const time = src.bookMin == null
      ? '—'
      : (src.bookMin < 1 ? '<1 dk' : (src.approx ? '~' : '') + fmtMinutes(src.bookMin));
    let chapter = '';
    if (src.chapterMin != null && !src.isLastChapter) {
      chapter = src.chapterMin < 1 ? 'Bölüm bitiyor' : `Bu bölümde ~${fmtMinutes(src.chapterMin)}`;
    } else if (src.isLastChapter) {
      chapter = 'Son bölüm';
    }
    const speedNote = src.approx ? 'henüz tahmini' : (src.wpm ? `${src.wpm} kel/dk` : '');
    let date = '';
    if (!src.statsLoaded) {
      date = speedNote;
    } else {
      const datePart = src.etaDateText ? `Tahmini bitiş · ${src.etaDateText}` : 'Tahmini bitiş · henüz yeterli veri yok';
      date = speedNote ? `${datePart} · ${speedNote}` : datePart;
    }
    return { label: 'Kalan okuma süresi', time, chapter, date, spent };
  }

  return {
    DEFAULT_WPM,
    accept, add, wpmOf, effectiveWpm, avgDailyMin, readingStreak, eta, fmtDate, fmtMinutes, dayKey,
    chapterRemainingWords, nextFootMode, formatFooterStat, formatMoreCard,
  };
});
