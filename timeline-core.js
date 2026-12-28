(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakTimeline = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const MONTHS_SHORT = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
  const DAYS_SHORT = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
  const PEEK_MAX_SEC = 60;
  const DEDUPE_WINDOW_SEC = 90;
  const GAP_SAME_DAY_MIN_SEC = 1800; // 30 dk
  const GAP_CROSS_DAY_MIN_DAYS = 2;
  const MILESTONES = [
    { pct: 0.25, code: 25, label: '%25' },
    { pct: 0.50, code: 50, label: '%50' },
    { pct: 0.75, code: 75, label: '%75' },
    { pct: 0.99, code: 100, label: 'Bitti' },
  ];

  const pad2 = n => String(n).padStart(2, '0');
  const normText = s => String(s || '').trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');
  const normDoc = s => String(s || '').trim().toLowerCase();

  function parseStartSec(val) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return val >= 1e12 ? Math.floor(val / 1000) : Math.floor(val);
    }
    if (typeof val === 'string' && val.trim()) {
      const n = Number(val);
      if (Number.isFinite(n) && n > 0) return n >= 1e12 ? Math.floor(n / 1000) : Math.floor(n);
      const ms = Date.parse(val);
      if (Number.isFinite(ms) && ms > 0) return Math.floor(ms / 1000);
    }
    return null;
  }

  function parseTzOffset(val) {
    if (typeof val === 'number' && Number.isFinite(val) && Math.abs(val) <= 840) return Math.round(val);
    if (typeof val === 'string' && val.trim() !== '') {
      const n = Number(val);
      if (Number.isFinite(n) && Math.abs(n) <= 840) return Math.round(n);
    }
    return null;
  }

  function parseFracPair(rawFrom, rawTo) {
    const f0 = (rawFrom != null && rawFrom !== '' && Number.isFinite(Number(rawFrom))) ? Number(rawFrom) : null;
    const t0 = (rawTo != null && rawTo !== '' && Number.isFinite(Number(rawTo))) ? Number(rawTo) : null;
    const scale100 = (f0 != null && f0 > 1) || (t0 != null && t0 > 1);
    const clamp = v => (v == null ? null : Math.max(0, Math.min(1, scale100 ? v / 100 : v)));
    return [clamp(f0), clamp(t0)];
  }

  // Unix saniye + opsiyonel UTC offset (dakika) -> { year, month, day, hour, minute, second, dow, key }
  function localParts(unixSec, tzMin) {
    if (tzMin != null) {
      const d = new Date((unixSec + tzMin * 60) * 1000);
      const year = d.getUTCFullYear(), month = d.getUTCMonth(), day = d.getUTCDate();
      return {
        year, month, day,
        hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds(),
        dow: d.getUTCDay(),
        key: `${year}-${pad2(month + 1)}-${pad2(day)}`,
      };
    }
    const d = new Date(unixSec * 1000);
    const year = d.getFullYear(), month = d.getMonth(), day = d.getDate();
    return {
      year, month, day,
      hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds(),
      dow: d.getDay(),
      key: `${year}-${pad2(month + 1)}-${pad2(day)}`,
    };
  }

  function isNoonEstimated(raw, start, tz, source) {
    if (raw && (raw.estimated === true || raw.approx === true || raw.time_unknown === true || raw.synthetic === true || raw.source === 'daily')) {
      return true;
    }
    if (source === 'local') return false;
    const p = localParts(start, tz);
    return p.hour === 12 && p.minute === 0 && p.second === 0;
  }

  function normalizeSession(raw, source) {
    if (!raw || typeof raw !== 'object') return null;
    const start = parseStartSec(raw.start ?? raw.started_at ?? raw.startedAt);
    const secs = Math.round(Number(raw.secs ?? raw.seconds ?? raw.sec ?? 0));
    if (!(start > 0) || !(secs > 0)) return null;
    const tz = parseTzOffset(raw.tz ?? raw.utc_offset_minutes);
    const [from, to] = parseFracPair(raw.from ?? raw.from_pct ?? raw.fromPct, raw.to ?? raw.to_pct ?? raw.toPct);
    const doc = normDoc(raw.doc ?? raw.document);
    const title = String(raw.title || '').trim();
    const bookId = raw.bookId ? String(raw.bookId) : null;
    const src = source === 'local' ? 'local' : 'remote';
    const id = raw.id || raw.session_id ? String(raw.id || raw.session_id) : '';
    const estimated = isNoonEstimated(raw, start, tz, src);
    return {
      id,
      bookId,
      doc,
      title,
      start,
      secs,
      end: start + secs,
      tz,
      from,
      to,
      source: src,
      estimated,
    };
  }

  // Sunucu NDJSON (veya JSON dizisi) export çıktısını ayrıştırır.
  function parseExport(text) {
    if (!text || typeof text !== 'string') return [];
    const trimmed = text.trim();
    if (!trimmed) return [];
    const out = [];
    if (trimmed[0] === '[') {
      try {
        const arr = JSON.parse(trimmed);
        if (Array.isArray(arr)) {
          for (const item of arr) {
            const s = normalizeSession(item, 'remote');
            if (s) out.push(s);
          }
        }
      } catch {}
      return out;
    }
    const lines = trimmed.split(/\r?\n/);
    for (const line of lines) {
      const t = line.trim();
      if (!t) continue;
      try {
        const obj = JSON.parse(t);
        const s = normalizeSession(obj, 'remote');
        if (s) out.push(s);
      } catch {}
    }
    return out;
  }

  function buildBookIndex(books) {
    const byId = new Map();
    const byDoc = new Map();
    const byTitle = new Map();
    for (const b of (books || [])) {
      if (!b || !b.id) continue;
      byId.set(String(b.id), b);
      if (b.hashContent) byDoc.set(normDoc(b.hashContent), b);
      if (b.hashName) byDoc.set(normDoc(b.hashName), b);
      const nt = normText(b.title);
      if (nt && !byTitle.has(nt)) byTitle.set(nt, b);
    }
    return { byId, byDoc, byTitle };
  }

  function attachBook(s, idx) {
    let b = null;
    if (s.bookId && idx.byId.has(s.bookId)) b = idx.byId.get(s.bookId);
    else if (s.doc && idx.byDoc.has(s.doc)) b = idx.byDoc.get(s.doc);
    else if (s.title) {
      const nt = normText(s.title);
      if (nt && idx.byTitle.has(nt)) b = idx.byTitle.get(nt);
    }
    const bookId = b ? String(b.id) : (s.bookId || null);
    const title = (b && b.title) || s.title || 'Bilinmeyen kitap';
    const color = (b && b.spineColor) || '';
    const bookKey = bookId ? ('id:' + bookId) : (s.doc ? ('doc:' + s.doc) : ('title:' + normText(title)));
    return { ...s, bookId, title, color, bookKey };
  }

  function sameSessionPair(a, b) {
    if (a.id && b.id) return a.id === b.id;
    const sameBook = a.bookKey === b.bookKey || (a.doc && b.doc && a.doc === b.doc);
    if (!sameBook) return false;
    // Yerel oturum başka bir yerel (veya zaten yerel içeren) oturumla birleştirilmez
    const aHasLocal = a.source === 'local' || a.source === 'merged';
    const bHasLocal = b.source === 'local' || b.source === 'merged';
    if (aHasLocal && bHasLocal) return false;
    if (Math.abs(a.start - b.start) <= DEDUPE_WINDOW_SEC) return true;
    // Aynı gün iki tahmini kayıt aynı kitaba aitse tekilleştir
    if (a.estimated && b.estimated && localParts(a.start, a.tz).key === localParts(b.start, b.tz).key) return true;
    return false;
  }

  function mergeTwo(a, b) {
    const prefLocal = a.source === 'local' ? a : (b.source === 'local' ? b : a);
    const other = prefLocal === a ? b : a;
    const secs = Math.max(a.secs, b.secs);
    const start = prefLocal.estimated && !other.estimated ? other.start : prefLocal.start;
    const tz = prefLocal.tz != null ? prefLocal.tz : other.tz;
    const from = prefLocal.from != null ? prefLocal.from : other.from;
    const to = prefLocal.to != null ? prefLocal.to : other.to;
    return {
      id: prefLocal.id || other.id,
      bookId: prefLocal.bookId || other.bookId,
      doc: prefLocal.doc || other.doc,
      title: prefLocal.title || other.title,
      color: prefLocal.color || other.color,
      bookKey: prefLocal.bookKey || other.bookKey,
      start,
      secs,
      end: start + secs,
      tz,
      from,
      to,
      source: 'merged',
      estimated: !!(a.estimated && b.estimated),
    };
  }

  // Yerel ve sunucu oturumlarını birleştirir, aynı oturumu tekilleştirir.
  function mergeSessions(localList, remoteList, books) {
    const idx = buildBookIndex(books);
    const all = [];
    for (const raw of (localList || [])) {
      const s = normalizeSession(raw, 'local');
      if (s) all.push(attachBook(s, idx));
    }
    for (const raw of (remoteList || [])) {
      const s = normalizeSession(raw, 'remote');
      if (s) all.push(attachBook(s, idx));
    }
    all.sort((a, b) => a.start - b.start || b.secs - a.secs);
    const merged = [];
    const idAt = new Map();
    for (const s of all) {
      let hit = -1;
      if (s.id && idAt.has(s.id)) {
        hit = idAt.get(s.id);
      } else {
        for (let i = merged.length - 1; i >= 0; i--) {
          if (s.start - merged[i].start > DEDUPE_WINDOW_SEC && !(s.estimated && merged[i].estimated)) break;
          if (sameSessionPair(merged[i], s)) { hit = i; break; }
        }
      }
      if (hit >= 0) {
        const prev = merged[hit];
        const mergedSession = mergeTwo(prev, s);
        if (prev.id && prev.id !== mergedSession.id && idAt.get(prev.id) === hit) idAt.delete(prev.id);
        merged[hit] = mergedSession;
        if (mergedSession.id) idAt.set(mergedSession.id, hit);
      } else {
        const idx = merged.length;
        merged.push(s);
        if (s.id) idAt.set(s.id, idx);
      }
    }
    return merged;
  }

  // Kronolojik sıradaki oturumlara kitap başına kilometre taşlarını (%25/%50/%75/Bitti) ekler.
  function attachMilestones(sessions) {
    const sorted = [...sessions].sort((a, b) => a.start - b.start);
    const highByBook = new Map();
    return sorted.map(s => {
      const prevMax = highByBook.get(s.bookKey) || 0;
      const base = s.from != null ? Math.max(prevMax, s.from) : prevMax;
      const reached = s.to != null ? s.to : null;
      const milestones = [];
      if (reached != null && reached > base) {
        for (const m of MILESTONES) {
          if (base < m.pct && reached >= m.pct) milestones.push({ code: m.code, label: m.label });
        }
      }
      const nextMax = Math.max(prevMax, s.from != null ? s.from : 0, reached != null ? reached : 0);
      highByBook.set(s.bookKey, nextMax);
      return { ...s, milestones };
    });
  }

  function fmtDur(sec) {
    const s = Math.max(0, Math.round(sec || 0));
    if (!s) return '0 dk';
    if (s < 60) return s + ' sn';
    const m = Math.round(s / 60);
    if (m < 60) return m + ' dk';
    const h = Math.floor(m / 60), r = m % 60;
    return r ? `${h} sa ${r} dk` : `${h} sa`;
  }

  function fmtGap(sec) {
    const s = Math.max(0, Math.round(sec || 0));
    if (s < 3600) {
      const m = Math.round(s / 60);
      return m >= 60 ? '1 sa ara' : `${m} dk ara`;
    }
    if (s < 86400) {
      let h = Math.floor(s / 3600);
      let m = Math.round((s % 3600) / 60);
      if (m >= 60) { m = 0; h += 1; }
      if (h >= 24) return '1 gün ara';
      return m >= 5 ? `${h} sa ${m} dk ara` : `${h} sa ara`;
    }
    const d = Math.round(s / 86400);
    if (d < 30) return `${d} gün ara`;
    const mo = Math.round(d / 30);
    return `${mo} ay ara`;
  }

  function fmtClock(unixSec, tzMin) {
    const p = localParts(unixSec, tzMin);
    return `${pad2(p.hour)}:${pad2(p.minute)}`;
  }

  function fmtPctRange(from, to) {
    const f = from != null ? Math.round(from * 100) : null;
    const t = to != null ? Math.round(to * 100) : null;
    if (f != null && t != null) return f !== t ? `%${f} → %${t}` : `%${t}`;
    if (t != null) return `%${t}`;
    if (f != null) return `%${f}`;
    return '';
  }

  function dayDiff(dayKeyA, dayKeyB) {
    const a = Date.parse(dayKeyA + 'T00:00:00Z');
    const b = Date.parse(dayKeyB + 'T00:00:00Z');
    return Math.round((a - b) / 86400000);
  }

  function fmtDayLabel(dayKey, now) {
    const n = now || new Date();
    const todayKey = `${n.getFullYear()}-${pad2(n.getMonth() + 1)}-${pad2(n.getDate())}`;
    const diff = dayDiff(todayKey, dayKey);
    const [y, m, d] = dayKey.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const shortDate = `${d} ${MONTHS_SHORT[m - 1]}${y !== n.getFullYear() ? ' ' + y : ''}`;
    if (diff === 0) return { title: 'Bugün', shortDate, full: `Bugün · ${shortDate}` };
    if (diff === 1) return { title: 'Dün', shortDate, full: `Dün · ${shortDate}` };
    const wd = DAYS_SHORT[dt.getDay()];
    return { title: `${wd}, ${shortDate}`, shortDate, full: `${wd}, ${shortDate}` };
  }

  // Bir günün (yeniden eskiye) öğelerini hazırlar: <1 dk göz atmaları gruplar, aynı gün içi boşlukları ekler.
  function buildDayItems(daySessions) {
    // Kronolojik sırada (eskiden yeniye) gruplama ve boşluk hesabı daha tutarlı, sonra ters çeviririz.
    const asc = [...daySessions].sort((a, b) => a.start - b.start);
    const grouped = [];
    for (const s of asc) {
      const isPeek = !s.estimated && s.secs < PEEK_MAX_SEC && (!s.milestones || s.milestones.length === 0);
      const prev = grouped[grouped.length - 1];
      if (isPeek && prev && prev.type === 'peeks') {
        prev.count += 1;
        prev.secs += s.secs;
        prev.end = Math.max(prev.end, s.end);
        if (!prev.bookTitles.includes(s.title)) prev.bookTitles.push(s.title);
      } else if (isPeek) {
        grouped.push({
          type: 'peeks',
          count: 1,
          secs: s.secs,
          start: s.start,
          end: s.end,
          tz: s.tz,
          bookTitles: [s.title],
          estimated: false,
        });
      } else {
        grouped.push({
          type: 'session',
          ...s,
          pctText: fmtPctRange(s.from, s.to),
          timeText: s.estimated ? '' : fmtClock(s.start, s.tz),
          endTimeText: s.estimated ? '' : fmtClock(s.end, s.tz),
        });
      }
    }

    // Yeniden eskiye sırala ve komşu saatli öğeler arasında >=30 dk boşluk varsa ekle
    const desc = grouped.reverse();
    const out = [];
    for (let i = 0; i < desc.length; i++) {
      out.push(desc[i]);
      if (i + 1 < desc.length) {
        const newer = desc[i];
        const older = desc[i + 1];
        if (!newer.estimated && !older.estimated) {
          const gapSec = newer.start - older.end;
          if (gapSec >= GAP_SAME_DAY_MIN_SEC) {
            out.push({ type: 'gap', secs: gapSec, label: fmtGap(gapSec) });
          }
        }
      }
    }
    return out;
  }

  // Ana zaman çizelgesi kurucu: filtreler, kilometre taşlarını hesaplar, günlere ayırır ve günler arası boşluğu ekler.
  function buildTimeline(sessions, opts) {
    const o = opts || {};
    const now = o.now || new Date();
    const filterKey = o.bookKey || (o.bookId ? ('id:' + o.bookId) : null);

    // Kilometre taşlarını tüm oturumlar üzerinde kitap bazlı hesapla, sonra filtrele
    const withMs = attachMilestones(sessions || []);
    const filtered = filterKey
      ? withMs.filter(s => s.bookKey === filterKey || (o.bookId && s.bookId === String(o.bookId)))
      : withMs;

    if (!filtered.length) {
      return { days: [], totalSecs: 0, sessionCount: 0, dayCount: 0 };
    }

    const byDay = new Map();
    let totalSecs = 0;
    for (const s of filtered) {
      const k = localParts(s.start, s.tz).key;
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(s);
      totalSecs += s.secs;
    }

    const dayKeys = [...byDay.keys()].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)); // yeniden eskiye
    const days = [];
    for (let i = 0; i < dayKeys.length; i++) {
      const k = dayKeys[i];
      const list = byDay.get(k);
      const daySecs = list.reduce((acc, x) => acc + x.secs, 0);
      const estimatedOnly = list.every(x => x.estimated);
      const lbl = fmtDayLabel(k, now);
      const bookTitles = [...new Set(list.map(x => x.title).filter(Boolean))];
      const items = estimatedOnly ? [] : buildDayItems(list);
      const dayObj = {
        dayKey: k,
        label: lbl.title,
        shortDate: lbl.shortDate,
        totalSecs: daySecs,
        totalLabel: fmtDur(daySecs),
        estimatedOnly,
        estimatedLine: `${lbl.shortDate} · ${fmtDur(daySecs)}`,
        bookTitles,
        items,
        gapAfter: null,
      };
      if (i + 1 < dayKeys.length) {
        const diffDays = dayDiff(k, dayKeys[i + 1]);
        if (diffDays >= GAP_CROSS_DAY_MIN_DAYS) {
          dayObj.gapAfter = { days: diffDays, label: fmtGap(diffDays * 86400) };
        }
      }
      days.push(dayObj);
    }

    return {
      days,
      totalSecs,
      sessionCount: filtered.length,
      dayCount: days.length,
    };
  }

  // Tüm kitaplar görünümündeki kitap seçici seçenekleri (en son okunana göre sıralı)
  function listBooks(sessions) {
    const map = new Map();
    for (const s of (sessions || [])) {
      const prev = map.get(s.bookKey) || { bookKey: s.bookKey, bookId: s.bookId || null, title: s.title, secs: 0, last: 0 };
      prev.secs += s.secs;
      prev.last = Math.max(prev.last, s.start);
      if (!prev.bookId && s.bookId) prev.bookId = s.bookId;
      map.set(s.bookKey, prev);
    }
    return [...map.values()].sort((a, b) => b.last - a.last || b.secs - a.secs);
  }

  // Tek kitap özet kartındaki küçük grafik için son N günlük (varsayılan 14) okuma süreleri
  function bookDailyChart(sessions, now, numDays) {
    const n = numDays || 14;
    const base = now || new Date();
    const byDay = new Map();
    for (const s of (sessions || [])) {
      const k = localParts(s.start, s.tz).key;
      byDay.set(k, (byDay.get(k) || 0) + s.secs);
    }
    const bars = [];
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i);
      const k = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
      bars.push({
        dayKey: k,
        dayNum: d.getDate(),
        sec: byDay.get(k) || 0,
        today: i === 0,
      });
    }
    return bars;
  }

  return {
    PEEK_MAX_SEC,
    DEDUPE_WINDOW_SEC,
    GAP_SAME_DAY_MIN_SEC,
    parseExport,
    normalizeSession,
    mergeSessions,
    attachMilestones,
    buildTimeline,
    listBooks,
    bookDailyChart,
    fmtDur,
    fmtGap,
    fmtClock,
    fmtPctRange,
    fmtDayLabel,
    localParts,
  };
});
