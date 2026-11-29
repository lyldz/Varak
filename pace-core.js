(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakPace = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
  const MIN_DT = 3, MAX_DT = 240, MIN_WPM = 60, MAX_WPM = 900, MIN_SEC = 120, MIN_DAILY_MIN = 5;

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

  return { accept, add, wpmOf, avgDailyMin, eta, fmtDate, fmtMinutes, dayKey };
});
