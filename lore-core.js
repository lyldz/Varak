(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakLoreCore = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  function stripSoftHyphens(s) {
    return String(s || '').replace(/\u00ad/g, '');
  }

  function normalizeHeading(s) {
    return stripSoftHyphens(s)
      .normalize('NFC')
      .toLocaleLowerCase('tr')
      .replace(/ı/g, 'i')
      .replace(/['’`"“”.,:;!?()\[\]{}\-–—_/\\]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeTitle(s) {
    return String(s || '')
      .toLocaleLowerCase('tr')
      .replace(/['’`"“”.,:;!?()\[\]{}\-–—_/\\]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function matchLoreBook(varakBook, loreBooks) {
    if (!varakBook || !Array.isArray(loreBooks) || !loreBooks.length) return null;
    if (varakBook.loreBookId) {
      const exact = loreBooks.find(b => b && (b.id === varakBook.loreBookId || b.book_id === varakBook.loreBookId));
      if (exact) return exact;
    }
    const vTitle = normalizeTitle(varakBook.title);
    const vAuthor = normalizeTitle(varakBook.author);
    if (!vTitle) return null;

    let best = null, bestScore = 0;
    for (const b of loreBooks) {
      if (!b) continue;
      const bTitle = normalizeTitle(b.title || b.name || '');
      const bAuthor = normalizeTitle(b.author || '');
      if (!bTitle) continue;
      let score = 0;
      if (bTitle === vTitle) score += 100;
      else if (bTitle.includes(vTitle) || vTitle.includes(bTitle)) score += 70;
      else {
        const vw = new Set(vTitle.split(' ').filter(w => w.length > 2));
        const bw = bTitle.split(' ').filter(w => w.length > 2);
        const hits = bw.filter(w => vw.has(w)).length;
        if (hits && vw.size) score += Math.round((hits / Math.max(vw.size, bw.length)) * 60);
      }
      if (score >= 50 && vAuthor && bAuthor) {
        if (bAuthor === vAuthor || bAuthor.includes(vAuthor) || vAuthor.includes(bAuthor)) score += 20;
      }
      if (score > bestScore) { bestScore = score; best = b; }
    }
    return bestScore >= 60 ? best : null;
  }

  function findTocEntry(tocFlat, currentHref, tocItem) {
    const rawHref = String((tocItem && tocItem.href) || currentHref || '').trim();
    let idx = -1;
    if (Array.isArray(tocFlat) && tocFlat.length && rawHref) {
      idx = tocFlat.findIndex(item => item && item.href && String(item.href).trim() === rawHref);
      if (idx < 0) {
        const clean = rawHref.split('#')[0];
        idx = tocFlat.findIndex(item => item && item.href && String(item.href).split('#')[0] === clean);
      }
    }
    const tocLbl = idx >= 0 && tocFlat[idx] && tocFlat[idx].label ? String(tocFlat[idx].label).trim() : '';
    const itemLbl = tocItem && tocItem.label ? String(tocItem.label).trim() : '';
    return { idx, label: tocLbl || itemLbl };
  }

  function chapterFromLocation(tocFlat, currentHref, pct, loreBook, tocItem) {
    const sections = loreBook && Array.isArray(loreBook.sections) && loreBook.sections.length ? loreBook.sections : null;
    const entry = findTocEntry(tocFlat, currentHref, tocItem);
    const frac = Math.max(0, Math.min(1, Number(pct) || 0));

    if (sections) {
      const targetNorm = normalizeHeading(entry.label);
      if (targetNorm) {
        const candidates = [];
        for (let i = 0; i < sections.length; i++) {
          const sec = sections[i];
          if (sec && normalizeHeading(sec.heading) === targetNorm) candidates.push({ sec, secIdx: i });
        }
        if (!candidates.length) {
          const compactTarget = targetNorm.replace(/\s+/g, '');
          if (compactTarget) {
            for (let i = 0; i < sections.length; i++) {
              const sec = sections[i];
              const ch = normalizeHeading(sec && sec.heading).replace(/\s+/g, '');
              if (ch && ch === compactTarget) candidates.push({ sec, secIdx: i });
            }
          }
        }
        if (candidates.length === 1) {
          return Math.max(1, Number(candidates[0].sec.seq) || (candidates[0].secIdx + 1));
        }
        if (candidates.length > 1) {
          const refRatio = (entry.idx >= 0 && Array.isArray(tocFlat) && tocFlat.length > 1)
            ? (entry.idx / (tocFlat.length - 1))
            : frac;
          const denom = Math.max(1, sections.length - 1);
          let best = candidates[0], bestDist = Infinity;
          for (const c of candidates) {
            const dist = Math.abs((c.secIdx / denom) - refRatio);
            if (dist < bestDist) { bestDist = dist; best = c; }
          }
          return Math.max(1, Number(best.sec.seq) || (best.secIdx + 1));
        }
      }

      if (entry.idx >= 0 && Array.isArray(tocFlat) && tocFlat.length > 0) {
        const si = tocFlat.length === sections.length
          ? entry.idx
          : (tocFlat.length > 1
            ? Math.min(sections.length - 1, Math.max(0, Math.round((entry.idx / (tocFlat.length - 1)) * (sections.length - 1))))
            : 0);
        return Math.max(1, Number(sections[si] && sections[si].seq) || (si + 1));
      }

      const si = frac <= 0 ? 0 : Math.min(sections.length - 1, Math.max(0, Math.ceil(frac * sections.length) - 1));
      return Math.max(1, Number(sections[si] && sections[si].seq) || (si + 1));
    }

    const totalChapters = Math.max(1, Number(loreBook && (loreBook.chapter_count || loreBook.chapters_count || (Array.isArray(loreBook.chapters) ? loreBook.chapters.length : 0))) || 0);
    if (entry.idx >= 0 && Array.isArray(tocFlat) && tocFlat.length) {
      if (totalChapters > 1 && tocFlat.length > 1) {
        return Math.max(1, Math.min(totalChapters, Math.round(((entry.idx + 1) / tocFlat.length) * totalChapters)));
      }
      return entry.idx + 1;
    }
    if (totalChapters > 1) return Math.max(1, Math.min(totalChapters, Math.ceil(frac * totalChapters) || 1));
    return 1;
  }

  function formatChapterLabel(sections, seq, opts) {
    const short = !!(opts && opts.short);
    const prefix = short ? 'Böl.' : 'Bölüm';
    const sec = Array.isArray(sections) ? sections.find(s => s && Number(s.seq) === Number(seq)) : null;
    if (!sec) return `${prefix} ${seq}`;
    const h = stripSoftHyphens(sec.heading || '').trim();
    if (!h) return `${prefix} ${sec.number != null ? sec.number : seq}`;
    if (/^\d+$/.test(h)) return `${prefix} ${h}`;
    if (/(^|\s)(bölüm|böl\.|chapter|ch\.|kısım|part)(\s|$)/i.test(h)) return h;
    if (short && h.length > 24) return h.slice(0, 23) + '…';
    return h;
  }

  const KIND_MAP = {
    person: { label: 'Kişi', plural: 'Kişiler', shape: 'circle', key: 'person' },
    character: { label: 'Kişi', plural: 'Kişiler', shape: 'circle', key: 'person' },
    place: { label: 'Mekân', plural: 'Mekânlar', shape: 'square', key: 'place' },
    location: { label: 'Mekân', plural: 'Mekânlar', shape: 'square', key: 'place' },
    group: { label: 'Grup', plural: 'Gruplar', shape: 'hex', key: 'group' },
    organization: { label: 'Grup', plural: 'Gruplar', shape: 'hex', key: 'group' },
    faction: { label: 'Grup', plural: 'Gruplar', shape: 'hex', key: 'group' },
    event: { label: 'Olay', plural: 'Olaylar', shape: 'diamond', key: 'event' },
    object: { label: 'Nesne', plural: 'Nesneler', shape: 'diamond', key: 'other' },
  };

  function kindMeta(kind) {
    const k = String(kind || '').toLowerCase().trim();
    return KIND_MAP[k] || { label: kind || 'Diğer', plural: 'Diğer', shape: 'circle', key: 'other' };
  }

  const PREDICATE_TR = {
    INTERACTS_WITH: 'etkileşimde',
    LOCATED_IN: 'bulunduğu yer',
    ALLEGIANCE_TO: 'bağlı',
    MEMBER_OF: 'üyesi',
    OPPOSES: 'karşı',
    LOVES: 'seviyor',
    KILLS: 'öldürdü',
    POSSESSES: 'sahip',
    BECOMES: 'dönüştü',
    EXPERIENCES: 'yaşadı',
    IDENTIFIED_AS: 'biliniyor',
    KNOWS: 'tanıyor',
    MEETS: 'tanıştı',
    SPEAKS_TO: 'konuştu',
    RELATED_TO: 'akraba',
    FAMILY_OF: 'ailesi',
    WORKS_FOR: 'çalışıyor',
    HELPS: 'yardım etti',
    BETRAYS: 'ihanet etti',
    PARENT_OF: 'ebeveyni',
    CHILD_OF: 'çocuğu',
    SIBLING_OF: 'kardeşi',
    SPOUSE_OF: 'eşi',
    UNCATEGORIZED: 'ilişkili',
  };

  // Kategorisiz bir ilişki, çıkarılan kendi fiiliyle gösterilir ("resembles"); LORE v0.4.0.
  function formatPredicateTr(pred, predRaw) {
    let raw = String(pred || '').trim();
    if (/^uncategorized$/i.test(raw) && predRaw) raw = String(predRaw).trim();
    if (!raw) return 'ilişkili';
    const upper = raw.toUpperCase().replace(/\s+/g, '_');
    if (PREDICATE_TR[upper]) return PREDICATE_TR[upper];
    return raw.toLowerCase().replace(/_/g, ' ');
  }

  // İlişki türü grubu: grafikte çizgi rengi ve açıklama için.
  const REL_GROUPS = {
    family: { label: 'Aile', preds: ['PARENT_OF', 'CHILD_OF', 'SIBLING_OF', 'SPOUSE_OF', 'FAMILY_OF', 'RELATED_TO'] },
    love: { label: 'Sevgi / dostluk', preds: ['LOVES', 'HELPS', 'KNOWS', 'MEETS'] },
    conflict: { label: 'Çatışma', preds: ['OPPOSES', 'KILLS', 'BETRAYS'] },
    bond: { label: 'Bağlılık / üyelik', preds: ['ALLEGIANCE_TO', 'MEMBER_OF', 'WORKS_FOR', 'LOCATED_IN', 'POSSESSES'] },
  };
  function relGroup(pred) {
    const u = String(pred || '').toUpperCase().replace(/\s+/g, '_');
    for (const k of Object.keys(REL_GROUPS)) if (REL_GROUPS[k].preds.includes(u)) return k;
    return 'other';
  }

  function layoutGraph(rawNodes, rawEdges, opts) {
    const cfg = Object.assign({ width: 760, height: 520, iterations: 90, maxNodes: 64 }, opts || {});
    const cx = cfg.width / 2, cy = cfg.height / 2;
    const deg = new Map();
    const validEdges = [];
    for (const e of (rawEdges || [])) {
      const s = e.source || e.source_id || e.from;
      const t = e.target || e.target_id || e.to;
      if (!s || !t || s === t) continue;
      deg.set(s, (deg.get(s) || 0) + 1);
      deg.set(t, (deg.get(t) || 0) + 1);
      validEdges.push({
        id: e.id || `${s}->${t}:${e.predicate || ''}`,
        source: s,
        target: t,
        predicate: e.predicate || e.label || '',
        label: formatPredicateTr(e.predicate || e.label || '', e.predicate_raw),
        chunk_id: e.chunk_id || e.passage_id || '',
        chapter_seq: e.chapter_seq || e.chapter || null,
        book_id: e.book_id || '',
        evidence: e.evidence || '',
      });
    }

    const sortedNodes = (rawNodes || [])
      .filter(n => n && (n.id || n.entity_id))
      .map(n => {
        const id = n.id || n.entity_id;
        return {
          id,
          name: n.name || n.label || id,
          kind: n.kind || 'Person',
          meta: kindMeta(n.kind),
          degree: deg.get(id) || Number(n.degree || n.mentions || 0),
          mentions: Number(n.mentions || n.count || 0),
        };
      })
      .sort((a, b) => (b.degree - a.degree) || (b.mentions - a.mentions) || a.name.localeCompare(b.name, 'tr'))
      .slice(0, cfg.maxNodes);

    const keep = new Set(sortedNodes.map(n => n.id));
    const edges = validEdges.filter(e => keep.has(e.source) && keep.has(e.target));
    const nCount = sortedNodes.length;
    if (!nCount) return { nodes: [], edges: [], width: cfg.width, height: cfg.height };

    const maxDeg = Math.max(1, ...sortedNodes.map(n => n.degree));
    const nodes = sortedNodes.map((n, i) => {
      const angle = (i / Math.max(1, nCount)) * Math.PI * 2;
      const ring = i === 0 ? 0 : (i < 9 ? 0.24 : 0.42);
      const r = 11 + Math.round((n.degree / maxDeg) * 11);
      return Object.assign({}, n, {
        r,
        x: cx + Math.cos(angle) * cfg.width * ring,
        y: cy + Math.sin(angle) * cfg.height * ring,
        vx: 0,
        vy: 0,
      });
    });

    const byId = new Map(nodes.map(n => [n.id, n]));
    const area = cfg.width * cfg.height;
    const k = Math.sqrt(area / Math.max(4, nCount)) * 0.72;
    const pad = cfg.pad || 44;

    for (let iter = 0; iter < cfg.iterations; iter++) {
      const temp = Math.max(1.5, (1 - iter / cfg.iterations) * 18);
      for (let i = 0; i < nCount; i++) {
        const a = nodes[i];
        a.vx = 0; a.vy = 0;
        for (let j = 0; j < nCount; j++) {
          if (i === j) continue;
          const b = nodes[j];
          let dx = a.x - b.x, dy = a.y - b.y;
          const dist = Math.hypot(dx, dy) || 0.01;
          const rep = (k * k) / dist;
          a.vx += (dx / dist) * rep * 0.35;
          a.vy += (dy / dist) * rep * 0.35;
        }
        // Gentle pull to center so disconnected components stay in frame
        a.vx += (cx - a.x) * 0.045;
        a.vy += (cy - a.y) * 0.045;
      }
      for (const e of edges) {
        const a = byId.get(e.source), b = byId.get(e.target);
        if (!a || !b) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        const att = (dist * dist) / Math.max(10, k) * 0.08;
        const fx = (dx / dist) * att, fy = (dy / dist) * att;
        a.vx += fx; a.vy += fy;
        b.vx -= fx; b.vy -= fy;
      }
      for (const n of nodes) {
        const disp = Math.hypot(n.vx, n.vy) || 0.01;
        const step = Math.min(disp, temp);
        n.x = Math.max(pad, Math.min(cfg.width - pad, n.x + (n.vx / disp) * step));
        n.y = Math.max(pad, Math.min(cfg.height - pad, n.y + (n.vy / disp) * step));
      }
    }

    return {
      width: cfg.width,
      height: cfg.height,
      nodes: nodes.map(({ vx, vy, ...rest }) => ({ ...rest, x: Math.round(rest.x * 10) / 10, y: Math.round(rest.y * 10) / 10 })),
      edges,
    };
  }

  function filterDualTimeline(items, otherId, otherName) {
    if (!Array.isArray(items)) return [];
    if (!otherId && !otherName) return items;
    const normName = normalizeTitle(otherName || '');
    return items.filter(it => {
      if (!it) return false;
      if (otherId && (it.other_id === otherId || it.target_id === otherId || it.source_id === otherId)) return true;
      if (Array.isArray(it.participants) && it.participants.some(p => p === otherId || (p && p.id === otherId))) return true;
      if (normName) {
        const hay = normalizeTitle([it.other_name, it.target, it.source, it.summary, it.evidence, it.text].filter(Boolean).join(' '));
        if (hay.includes(normName)) return true;
      }
      return false;
    });
  }

  const WORLD_PALETTE = [
    '#6c4b9e', '#2b6cb0', '#1f7a6e', '#b84a32',
    '#9c6b21', '#7a3b69', '#3b6e4c', '#4a5568',
  ];

  function worldBadge(worldName, seriesIndex) {
    const clean = String(worldName || '').trim();
    if (!clean) return null;
    const norm = normalizeTitle(clean);
    let h = 0;
    for (let i = 0; i < norm.length; i++) h = ((h * 31) + norm.charCodeAt(i)) >>> 0;
    const color = WORLD_PALETTE[h % WORLD_PALETTE.length];
    const idx = seriesIndex != null && String(seriesIndex).trim() !== '' ? ` #${seriesIndex}` : '';
    return { name: clean, label: clean + idx, color };
  }

  return {
    stripSoftHyphens,
    normalizeHeading,
    normalizeTitle,
    matchLoreBook,
    chapterFromLocation,
    formatChapterLabel,
    kindMeta,
    formatPredicateTr,
    relGroup,
    REL_GROUPS,
    layoutGraph,
    filterDualTimeline,
    worldBadge,
  };
});
