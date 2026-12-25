/* KİTAP kategorileri (Mekânlar, Gizemler…): istek, metne göre doğrulama, konum damgalı kayıt ve aşamalı güncelleme.
   Her bilginin n değeri, çıkarıldığı parçanın sonudur; modelden alınmaz. Ağ yalnız verilen fetch ile. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./ask-core.js'));
  else root.VarakAskCatalog = factory(root.VarakAskCore);
})(typeof self !== 'undefined' ? self : globalThis, function (A) {
  'use strict';

  const R = A.registry;
  const CHUNK = { deepseek: 180000, gemini: 2000000 };
  const MIN_ITEMS = 2;          // bundan az kaydı olan kategori gizlenir
  const MAIN_TILES = 4;         // Kişiler ve Olaylar'dan sonra gösterilen; gerisi "Tüm kategoriler"de
  const MAX_PER_CATEGORY = 8;   // tek yanıtta
  const CHAPTERLESS_CHARS = 20000; // bölüm başlığı olmayan kitapta güncelleme aralığı
  const MAX_TRIES = 2;
  const OWN_PANEL = ['kisiler', 'olaylar'];
  const CROSS_STORY = ['ortak_temalar', 'tekrar_tipler']; // öyküler karışmasın
  const LOCAL = ['oyku_dizini']; // cihazda hazırlanır, istenmez
  // adı metinde geçmek zorunda olan somut kategoriler (soyutlarda yalnız kanıt cümlesi aranır)
  const LITERAL = new Set(['mekanlar', 'kurumlar', 'nesneler', 'kavramlar', 'gercek_baglantilar', 'supheliler', 'kurbanlar', 'donen_kisiler', 'tarihi_kisiler', 'rol_modeller', 'etkileyenler', 'irklar', 'hanedanlar', 'bolgeler', 'hitaplar', 'eski_ifadeler', 'dusunurler', 'donem_sozleri']);

  const low = s => String(s || '').replace(/\u00AD/g, '').normalize('NFC').toLocaleLowerCase('tr');
  const norm = s => low(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const oneLine = (s, max) => {
    const t = typeof s === 'string' ? s.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim() : '';
    return t.length <= max ? t : t.slice(0, max - 1).replace(/\s+\S*$/, '').trim() + '…';
  };
  const nonNeg = v => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  const size = provider => CHUNK[A.normalizeProvider(provider)];

  const catalogCategories = (classification, story) => R.categoriesFor(classification)
    .filter(c => !OWN_PANEL.includes(c.key) && !LOCAL.includes(c.key) && !(story && CROSS_STORY.includes(c.key)));

  // Ekranda gösterilecekler: istenen kategoriler + (tür sonradan değiştiyse) kayıtta duran öbürleri
  const ALL = [...R.UNIVERSAL, ...Object.values(R.GENRES).flatMap(g => g.categories), ...Object.values(R.TAGS).flatMap(g => g.categories)];
  function displayCategories(classification, catalog, story) {
    const out = catalogCategories(classification, story), have = new Set(out.map(c => c.key));
    for (const c of ALL) if (!have.has(c.key) && catalog.cats[c.key]) out.push({ ...c, source: 'genre' });
    return out;
  }
  const category = key => ALL.find(c => c.key === key) || null;

  /* ---------- İstek ---------- */
  const catalogAsk = ({ categories, known, from, story }) => `KİTAP BÖLÜMLERİ görevi. Yukarıdaki metin ${from > 0 ? `${story ? 'öykünün' : 'kitabın'} yalnız yeni okunan parçasıdır; yalnız bu parçada geçen ya da bu parçada değişen kayıtları döndür` : `${story ? 'öykünün' : 'kitabın'} okunan kısmıdır`}. Aşağıdaki kategoriler için somut kayıtlar çıkar:
${categories.map(c => `${c.key} = ${c.title}`).join('\n')}
Kurallar:
- Yalnız bu metinde açıkça olanı yaz. Niyet, ilişki ya da kimlik uydurma; belirsizse status alanına "Henüz açıklanmadı" yaz. İleride olacakları ima etme.
- Her kayıtta "evidence": o kaydı gösteren, metinden HARFİ HARFİNE kopyalanmış kısa bir cümle (en az 3 kelime).
- "alintilar" kategorisinde name alanı metinden harfi harfine alınan alıntının kendisidir.
${R.REAL_WORLD_RULE}
- "gercek_baglantilar": yalnız metnin adını açıkça andığı gerçek kişi, eser ya da yer.
- Kategori başına en çok 6, toplam en çok 40 kayıt; kaydı olmayan kategoriyi boş bırak. name en çok 6 kelime (alıntı hariç), summary en çok 25 kelimelik tek Türkçe cümle.${known ? `
- Daha önce kaydedilenler aşağıda. Aynı şeyi yeniden kaydederken name alanında AYNI adı kullan; yeni bilgi yoksa hiç yazma.
${known}` : ''}
Yanıtı yalnız şu biçimde geçerli bir JSON nesnesi olarak döndür:
{"categories": {"kategori_anahtarı": [{"name": "...", "aliases": [], "summary": "...", "status": "", "tags": [], "evidence": "..."}]}}`;

  function buildCatalogRequest(opts) {
    const req = A.aiRequest({ ...opts, summaries: [] }, catalogAsk(opts));
    if (A.normalizeProvider(opts.provider) === 'deepseek') req.body.max_tokens = 8192;
    else req.body.generationConfig.maxOutputTokens = 16384;
    return req;
  }

  /* ---------- Doğrulama ---------- */
  // Türkçe ek alan adlar ("mektup" → "mektubu") için her kelimenin kökü aranır
  const inText = (padded, name) => {
    const words = norm(name).split(' ').filter(Boolean);
    return !!words.length && words.every(w => padded.includes(' ' + (w.length < 5 ? w : w.slice(0, -1))));
  };
  const quoted = (padded, s, minWords) => {
    const q = norm(s);
    return q.split(' ').length >= minWords && padded.includes(' ' + q + ' ');
  };

  // Geçersiz ya da yarım yanıt: null. Geçerli ama boş: {}.
  function parseCatalog(text, chunk, categories) {
    let parsed = null;
    try { parsed = JSON.parse(String(text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { return null; }
    const found = parsed && parsed.categories;
    if (!found || typeof found !== 'object' || Array.isArray(found)) return null;
    const padded = ' ' + norm(chunk) + ' ';
    const out = {};
    for (const { key } of categories) {
      if (!Array.isArray(found[key])) continue;
      const list = [], seen = new Set();
      for (const x of found[key]) {
        if (list.length >= MAX_PER_CATEGORY) break;
        if (!x || typeof x !== 'object') continue;
        const quote = key === 'alintilar';
        const name = oneLine(x.name, quote ? 200 : 80), id = norm(name);
        if (!id || seen.has(id)) continue;
        if (quote ? !quoted(padded, name, 2) : !quoted(padded, x.evidence, 3)) continue;
        if (!quote && LITERAL.has(key) && !inText(padded, name)) continue;
        seen.add(id);
        // gerçek bağlantılarda modelin anlatımı değil kitabın cümlesi gösterilir: kitap dışı bilgi giremez
        const fromBook = key === 'gercek_baglantilar' && !R.RULES.outsideKnowledge;
        list.push({
          name,
          aliases: (Array.isArray(x.aliases) ? x.aliases : []).map(a => oneLine(a, 60)).filter(a => a && inText(padded, a)).slice(0, 4),
          summary: fromBook ? oneLine(x.evidence, 180) : oneLine(x.summary, 180),
          status: fromBook ? '' : oneLine(x.status, 30),
          tags: fromBook ? [] : (Array.isArray(x.tags) ? x.tags : []).map(t => oneLine(t, 24)).filter(Boolean).slice(0, 3),
        });
      }
      if (list.length) out[key] = list;
    }
    return out;
  }

  /* ---------- Saklama ve birleştirme ---------- */
  // n: taranan son konum; end: süren taramanın hedefi; ch: o taramadaki bölüm sayısı
  const emptyCatalog = () => ({ v: 1, n: 0, end: 0, ch: 0, cats: {}, fail: null });

  function sanitizeCatalog(raw) {
    const out = emptyCatalog();
    if (!raw || typeof raw !== 'object' || raw.v !== 1 || !raw.cats || typeof raw.cats !== 'object') return out;
    out.n = nonNeg(raw.n); out.end = nonNeg(raw.end); out.ch = nonNeg(raw.ch);
    if (raw.fail && typeof raw.fail === 'object') out.fail = { from: nonNeg(raw.fail.from), ch: nonNeg(raw.fail.ch), times: nonNeg(raw.fail.times) };
    for (const [k, list] of Object.entries(raw.cats)) {
      const ok = (Array.isArray(list) ? list : []).map(e => {
        if (!e || typeof e !== 'object' || typeof e.name !== 'string' || !e.name.trim()) return null;
        const facts = (Array.isArray(e.facts) ? e.facts : [])
          .filter(f => f && typeof f === 'object')
          .map(f => ({
            n: nonNeg(f.n),
            summary: typeof f.summary === 'string' ? f.summary : '',
            status: typeof f.status === 'string' ? f.status : '',
            tags: Array.isArray(f.tags) ? f.tags.filter(t => typeof t === 'string') : [],
          }));
        if (!facts.length) return null;
        const aliases = (Array.isArray(e.aliases) ? e.aliases : [])
          .filter(a => a && typeof a === 'object' && typeof a.a === 'string' && a.a.trim())
          .map(a => ({ a: a.a, n: nonNeg(a.n) }));
        return { name: e.name, firstSeen: nonNeg(e.firstSeen), aliases, facts };
      }).filter(Boolean);
      if (ok.length) out.cats[k] = ok;
    }
    return out;
  }

  const namesOf = e => [e.name, ...e.aliases.map(a => a.a)].map(norm);

  // Özetin üstüne yazılmaz: değişen bilgi yeni sürüm olarak eklenir, eski yere dönünce eskisi görünür
  function mergeCatalog(catalog, found, n) {
    const cats = {};
    for (const [k, list] of Object.entries(catalog.cats)) cats[k] = list.map(e => ({ ...e, aliases: e.aliases.slice(), facts: e.facts.slice() }));
    for (const [k, list] of Object.entries(found || {})) {
      const mine = cats[k] || (cats[k] = []);
      for (const x of list) {
        const theirs = [x.name, ...(x.aliases || [])].map(norm);
        let e = mine.find(m => namesOf(m).some(id => theirs.includes(id)));
        if (!e) { e = { name: x.name, firstSeen: n, aliases: [], facts: [] }; mine.push(e); }
        for (const a of [x.name, ...(x.aliases || [])]) if (!namesOf(e).includes(norm(a))) e.aliases.push({ a, n });
        const last = e.facts[e.facts.length - 1];
        const fact = { n, summary: x.summary || (last ? last.summary : ''), status: x.status || (last ? last.status : ''), tags: x.tags && x.tags.length ? x.tags : (last ? last.tags : []) };
        if (!last || last.summary !== fact.summary || last.status !== fact.status || String(last.tags) !== String(fact.tags)) e.facts.push(fact);
      }
    }
    return { ...catalog, cats };
  }

  // Okunan yerde bilinenler. Geriye dönülünce sonraki kayıt, özet, durum ve takma ad görünmez.
  function visibleCatalog(catalog, readLen) {
    const out = {};
    if (!(readLen > 0)) return out;
    const lim = readLen + A.SPOILER_SLACK;
    for (const [k, list] of Object.entries(catalog.cats)) {
      const seen = [];
      for (const e of list) {
        const facts = e.facts.filter(f => f.n <= lim);
        if (e.firstSeen > lim || !facts.length) continue;
        const f = facts[facts.length - 1];
        seen.push({ name: e.name, aliases: e.aliases.filter(a => a.n <= lim).map(a => a.a), summary: f.summary, status: f.status, tags: f.tags || [] });
      }
      if (seen.length) out[k] = seen;
    }
    return out;
  }

  // Modele verilen "bilinenler": yalnız yeni parçanın başladığı yere kadar öğrenilen adlar
  function knownNames(catalog, categories, upTo) {
    const lines = [];
    for (const { key } of categories) {
      const names = (catalog.cats[key] || []).filter(e => e.firstSeen <= upTo).slice(-30).map(e => e.name);
      if (names.length) lines.push(`${key}: ${names.join('; ')}`);
    }
    return lines.join('\n');
  }

  // {main, more}: en az MIN_ITEMS kaydı olanlar; yoğun olan önde, eşitlikte türe özel olan önce
  function layoutCatalog(view, categories) {
    const rows = categories
      .map((c, i) => ({ ...c, i, count: (view[c.key] || []).length }))
      .filter(c => c.count >= MIN_ITEMS)
      .sort((a, b) => b.count - a.count || (a.source === 'universal') - (b.source === 'universal') || a.i - b.i)
      .map(({ i, ...c }) => c);
    return { main: rows.slice(0, MAIN_TILES), more: rows.slice(MAIN_TILES) };
  }

  /* ---------- Ne taranacak? ---------- */
  // null: istek yok. {from, end}: yalnız bu aralık gider.
  function planScan(catalog, { len, chapters }) {
    const { n, end, ch, fail } = catalog;
    if (len < A.AI_MIN_CHARS || len - n < 1) return null;
    if (fail && fail.from === n && fail.times >= MAX_TRIES && chapters <= fail.ch) return null;
    if (n < end) return { from: n, end: Math.min(len, end) }; // yarım kalan tarama
    if (n > 0) {
      const fresh = len - n;
      const due = (chapters > ch && fresh >= A.AI_MIN_CHARS) || (chapters <= 1 && fresh >= CHAPTERLESS_CHARS);
      if (!due) return null;
    }
    return { from: n, end: len };
  }

  const markFailed = (catalog, { from, chapters }) => ({
    ...catalog,
    fail: { from, ch: chapters, times: catalog.fail && catalog.fail.from === from && catalog.fail.ch === chapters ? catalog.fail.times + 1 : 1 },
  });

  // [from, end) aralığından bir sonraki parçanın sonu (satır sonunda)
  function chunkEnd(text, from, end, provider) {
    const max = size(provider);
    if (end - from <= max) return end;
    const cut = text.lastIndexOf('\n', from + max - 1);
    return cut > from + max / 2 ? cut + 1 : from + max;
  }
  const chunkCount = (from, end, provider) => Math.ceil(Math.max(0, end - from) / size(provider));

  async function scan({ fetch: f, key, signal, onUsage, onBackendInfo, ...rest }) {
    const text = await A.send(f, key, !!rest.base, buildCatalogRequest(rest), signal, rest.provider, onUsage, onBackendInfo);
    return parseCatalog(text, rest.bookText, rest.categories);
  }

  return Object.freeze({ MIN_ITEMS, MAIN_TILES, MAX_PER_CATEGORY, catalogCategories, displayCategories, category, buildCatalogRequest, parseCatalog, emptyCatalog, sanitizeCatalog, mergeCatalog, visibleCatalog, knownNames, layoutCatalog, planScan, markFailed, chunkEnd, chunkCount, scan });
});
