/* Zip güvenlik tavanları: zip bomb / aşırı entry / şişirilmiş başlıklara karşı
   hem merkezi dizin metadata'sını hem de gerçekten açılan baytları sınırlar.
   Tarayıcıda `import './zip-guard.js'` ile yan etki olarak globalThis.VarakZipGuard,
   Node testlerinde require() ile aynı fabrika döner. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakZipGuard = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const LIMITS = Object.freeze({
    maxEntries: 20000,
    maxEntrySize: 256 * 1024 * 1024,   // tek dosya: 256 MiB
    maxTotalSize: 512 * 1024 * 1024,   // toplam açılmış boyut: 512 MiB
    maxRatio: 200,                     // tek dosya sıkıştırma oranı üst sınırı
    maxTotalRatio: 200,                // toplam sıkıştırma oranı üst sınırı
    ratioMinSize: 1024 * 1024,         // oran kontrolü için en küçük açılmış boyut
  });

  const MESSAGES = {
    TOO_MANY_ENTRIES: 'Kitap çok fazla dosya içeriyor.',
    ENTRY_TOO_LARGE: 'Kitap içindeki bir dosya güvenli boyut sınırını aşıyor.',
    TOTAL_TOO_LARGE: 'Kitap açıldığında güvenli toplam boyut sınırını aşıyor.',
    RATIO_TOO_HIGH: 'Kitap olağandışı yüksek sıkıştırma oranı içeriyor.',
    INVALID_SIZE: 'Kitap dosya boyutları geçersiz.',
  };

  class ZipLimitError extends Error {
    constructor(code, detail) {
      const base = MESSAGES[code] || 'Kitap güvenlik sınırları aşıldı.';
      super(detail ? `${base} (${detail})` : base);
      this.name = 'ZipLimitError';
      this.code = code;
    }
  }

  function normalizeLimits(overrides) {
    const out = { ...LIMITS };
    if (overrides && typeof overrides === 'object') {
      for (const key of Object.keys(LIMITS)) {
        const v = Number(overrides[key]);
        if (Number.isFinite(v) && v >= 0) out[key] = v;
      }
    }
    return out;
  }

  function validateEntries(entries, limits) {
    const lim = normalizeLimits(limits);
    const list = Array.isArray(entries) ? entries : [];
    if (list.length > lim.maxEntries) {
      throw new ZipLimitError('TOO_MANY_ENTRIES', `${list.length} > ${lim.maxEntries}`);
    }
    let totalUncompressed = 0;
    let totalCompressed = 0;
    for (const entry of list) {
      const name = String(entry && entry.filename || '');
      const u = Number(entry && entry.uncompressedSize !== undefined ? entry.uncompressedSize : 0);
      const c = Number(entry && entry.compressedSize !== undefined ? entry.compressedSize : 0);
      if (!Number.isFinite(u) || !Number.isFinite(c) || u < 0 || c < 0) {
        throw new ZipLimitError('INVALID_SIZE', name || 'bilinmeyen dosya');
      }
      if (u > lim.maxEntrySize) {
        throw new ZipLimitError('ENTRY_TOO_LARGE', `${name}: ${u} > ${lim.maxEntrySize}`);
      }
      if (!entry.directory && u > 0 && u >= lim.ratioMinSize) {
        const ratio = u / Math.max(c, 1);
        if (ratio > lim.maxRatio) {
          throw new ZipLimitError('RATIO_TOO_HIGH', `${name}: ${Math.round(ratio)}:1`);
        }
      }
      totalUncompressed += u;
      totalCompressed += c;
      if (totalUncompressed > lim.maxTotalSize) {
        throw new ZipLimitError('TOTAL_TOO_LARGE', `${totalUncompressed} > ${lim.maxTotalSize}`);
      }
    }
    if (totalUncompressed >= lim.ratioMinSize
        && totalUncompressed / Math.max(totalCompressed, 1) > lim.maxTotalRatio) {
      throw new ZipLimitError('RATIO_TOO_HIGH',
        `toplam ${Math.round(totalUncompressed / Math.max(totalCompressed, 1))}:1`);
    }
    return { entryCount: list.length, totalUncompressed, totalCompressed };
  }

  class ZipBudget {
    constructor(entries, limits) {
      this.limits = normalizeLimits(limits);
      this.stats = validateEntries(entries, this.limits);
      this.actualByEntry = new Map();
      this.actualTotal = 0;
    }

    // zip.js `entry.getData(writer)` akışını, gerçekten yazılan baytları sayan
    // bir WritableStream ile sarar; başlık boyutu yalan söylerse akışı durdurur.
    guardWriter(writer, entry) {
      if (!writer || !writer.writable) throw new Error('Geçersiz zip writer');
      const info = entry && typeof entry === 'object'
        ? entry : { filename: String(entry || '') };
      const name = String(info.filename || '');
      const hasDeclared = Number.isFinite(info.uncompressedSize);
      const maxForEntry = hasDeclared
        ? Math.min(this.limits.maxEntrySize, Math.max(0, Number(info.uncompressedSize)))
        : this.limits.maxEntrySize;
      const destination = writer.writable.getWriter();
      const budget = this;
      let written = 0;
      let totalRecorded = 0;
      const writable = new WritableStream({
        async write(chunk) {
          const len = chunk && (chunk.byteLength !== undefined ? chunk.byteLength : chunk.length) || 0;
          written += len;
          if (written > maxForEntry) {
            throw new ZipLimitError('ENTRY_TOO_LARGE',
              `${name}: açılan ${written} > ${maxForEntry}`);
          }
          if (written > totalRecorded) {
            const prev = budget.actualByEntry.get(name) || 0;
            if (written > prev) {
              budget.actualByEntry.set(name, written);
              budget.actualTotal += written - prev;
              totalRecorded = written;
            }
          }
          if (budget.actualTotal > budget.limits.maxTotalSize) {
            throw new ZipLimitError('TOTAL_TOO_LARGE',
              `açılan toplam ${budget.actualTotal} > ${budget.limits.maxTotalSize}`);
          }
          await destination.write(chunk);
        },
        async close() {
          await destination.close();
        },
        async abort(reason) {
          try { await destination.abort(reason); } catch {}
        },
      });
      return {
        writable,
        size: 0,
        getData() {
          return typeof writer.getData === 'function' ? writer.getData() : undefined;
        },
      };
    }
  }

  return {
    LIMITS,
    MESSAGES,
    ZipLimitError,
    normalizeLimits,
    validateEntries,
    ZipBudget,
  };
});
