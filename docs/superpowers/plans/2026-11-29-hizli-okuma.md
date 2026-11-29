# Hızlı Okuma Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Açık kitabı kelime kelime (RSVP), odak harfi renkli gösteren, kaldığı konumu kitapla senkron tutan Hızlı Okuma katmanı eklemek.

**Architecture:** Saf mantık `speedread-core.js` içinde (UMD, `npm test` ile test edilir; `settings-core.js` ile aynı kalıp). `foliate-bridge.js` bölüm metnini ve CFI eşlemesini verir. `app.js`/`index.html`/`style.css` tam ekran katmanı, oynatıcıyı ve ayar sayfasını içerir. Hız ayarları `settings-core.js`'e eklenmez (orada "50 ayar" testi var); `varak.speed` anahtarında ayrı saklanır.

**Tech Stack:** Vanilla JS, foliate-js, Node `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-29-hizli-okuma-design.md`

## Global Constraints

- Çalışma dalı `ccr-49ab0fda-y2d4qy`; `main`'e birleştirme yok.
- Arayüz metinleri Türkçe; varsayılan hız 210 dk/kelime; parça 1–4; uzun kelime eşiği 16 harf.
- Yeni npm bağımlılığı yok; `settings-core.js` ve "50 ayar" testi değişmez.
- Yeni dosya `sw.js` SHELL listesine ve `scripts/build-www.js` dosya listesine eklenir; `index.html` script `?v=` değerleri artırılır.

## Review Focus

- Boş / yalnızca görselli bölüm: atlanır, sıradakine geçilir; son bölümde oynatma durur.
- Kitabın sonunda oynatma: durur, konum son kelimede kalır.
- Türkçe `İ/ı` ve uzun tireli kelimeler: odak harfi doğru, kelime bölünmez bozulmaz.
- Oynarken katman kapanırsa: konum son gösterilen kelimeye kaydedilir.
- Bozuk `varak.speed` JSON'u: varsayılanlara dönülür, uygulama açılır.

---

### Task 1: Çekirdek mantık (`speedread-core.js`)

**Files:**
- Create: `speedread-core.js`
- Test: `tests/speedread.test.js`
- Modify: `package.json` (test script'ine dosyayı ekle)

**Interfaces:**
- Produces (`window.VarakSpeed` / `module.exports`):
  - `DEFAULTS: {wpm:210, chunk:1, color:'#ff9800', lines:true, size:35, pPause:50, sPause:50, parPause:50, longSplit:16, countdown:1}`
  - `sanitizeSpeed(src: any): typeof DEFAULTS` — sınırlar: wpm 50–1500, chunk 1–4, size 16–80, pause 0–300, longSplit 8–30, countdown 0–5; geçersiz → varsayılan.
  - `tokenize(text: string): {w:string, start:number, end:number, pause:'none'|'punct'|'sentence'|'para'}[]` — boşlukla ayırır; `,;:` → punct, `.!?…` → sentence, sonrasında `\n` varsa para.
  - `orpIndex(word: string): number` — harf sayısı 1→0, 2–5→1, 6–9→2, 10–13→3, ≥14→4 (noktalama sayılmaz, baştaki tırnak/parantez atlanır).
  - `makeChunks(tokens, chunk: number, longSplit: number): {text:string, start:number, end:number, words:number, pause:string}[]`
  - `chunkDelayMs(c, s: typeof DEFAULTS): number` — `60000/wpm*c.words`, pause'a göre `1 + yüzde/100` çarpanı.

- [ ] **Step 1: Failing testler** — `tests/speedread.test.js`: `orpIndex('a')===0`, `orpIndex('kitap')===1`, `orpIndex('"merhaba,"')===2`; `tokenize('Ali geldi.\n\nSonra')` → 3 token, ikincisi `pause:'para'`; `makeChunks` 2 kelimelik parça `words:2`, 20 harfli kelime `longSplit:16` ile ikiye bölünür ve `start/end` özgün metni kapsar; `chunkDelayMs` wpm 210 için 1 kelime ≈ 285.7 ms, `sentence` ile ×1.5; `sanitizeSpeed({wpm:'x',chunk:9})` → wpm 210, chunk 4; `sanitizeSpeed(null)` → DEFAULTS; Türkçe `'İstanbul'` odak indeksi 2.
- [ ] **Step 2:** `npm test` → yeni testler FAIL (modül yok).
- [ ] **Step 3:** `speedread-core.js` içinde yukarıdaki imzaları yaz (UMD, `settings-core.js` kalıbı).
- [ ] **Step 4:** `npm test` → tümü PASS.
- [ ] **Step 5:** `git add speedread-core.js tests/speedread.test.js package.json && git commit -m "feat: hızlı okuma çekirdek mantığı"`

### Task 2: Bölüm metni ve konum eşlemesi (`foliate-bridge.js`)

**Files:**
- Modify: `foliate-bridge.js` (adapter nesnesine, `searchTr`'ın yanına)

**Interfaces:**
- Consumes: `view.book.sections[i].createDocument()`, `view.getCFI(i, range)`, `CFI` (içe aktarılmış), `lastLoc.start.{cfi,index}`.
- Produces (adapter):
  - `sectionCount(): number`
  - `async speedSection(index: number): Promise<{text:string, offsetOfCfi(cfi:string):number, cfiAt(offset:number):string}>` — blok öğeler (`p, div, li, h1–h6, br`) arası `\n`, soft-hyphen (`­`) silinir; boş bölümde `text===''`.
  - `speedStart(): {index:number, cfi:string}` — `currentLocation()`'dan.

- [ ] **Step 1:** `speedSection`'ı ekle: bir kez `createDocument()`, metin düğümlerini yürü (`searchDocTr` gibi), her düğüm için `{node, textStart}` listesi tut; `cfiAt` ilgili düğümde `range.setStart` kurup `view.getCFI(index, range)` döner; `offsetOfCfi` `CFI.parse` + `CFI.toRange(doc, parts)` ile aralığın başlangıç düğümünü bulup `textStart + offset` döner (bulunamazsa 0).
- [ ] **Step 2:** `sectionCount` ve `speedStart` ekle.
- [ ] **Step 3: Doğrulama** — Task 3'te Playwright duman testiyle (bu görev tek başına arayüzsüz).
- [ ] **Step 4:** `git commit -am "feat: hızlı okuma için bölüm metni ve CFI eşlemesi"`

### Task 3: Katman, oynatıcı, ayarlar ve menü (`index.html`, `style.css`, `app.js`)

**Files:**
- Modify: `index.html` (`<div id="speedLayer" hidden>`, "Daha fazla" menüsüne `data-act="speed"`, `speedread-core.js` script'i), `style.css`, `app.js`, `sw.js` (SHELL + cache sürümü), `scripts/build-www.js`

**Interfaces:**
- Consumes: Task 1 `VarakSpeed.*`; Task 2 adapter metotları; `fv.goTo(cfi)`, `toast`, `closeModals`, `openOverlay`/`$` yardımcıları (mevcut kalıbı izle).
- Produces: `openSpeed()` / `closeSpeed()` (app.js içi), `varak.speed` localStorage anahtarı.

- [ ] **Step 1:** Menü: `a === 'speed'` dalı `openSpeed()` çağırır; kitap yoksa `toast('Önce bir kitap aç')`.
- [ ] **Step 2:** `openSpeed()`: `speedStart()` → o bölümün metni → `offsetOfCfi` → `tokenize` → `makeChunks`, o ofsetten başlayan ilk parçadan başla. Bölüm bitince `index+1`; boş bölüm atlanır; son bölümde dur.
- [ ] **Step 3:** Katman: üst/alt çizgi (`lines`), ortada kelime (odak harfi `color`, odak harfi ekranın ortasında sabit), oynat/duraklat düğmesi, hız göstergesi, ekrana dokununca duraklat/başlat. Oynatma döngüsü `setTimeout(chunkDelayMs)`; başlamadan `countdown` sn geri sayım.
- [ ] **Step 4:** Ayar sayfası (katman içinde alt çekmece): hız ve parça `−/+`, renk (kırmızı, turuncu, sarı, yeşil, mavi, pembe), çizgiler, boyut, üç duraklama yüzdesi, uzun kelime eşiği, geri sayım. Değişiklikler `sanitizeSpeed` ile `varak.speed`'e yazılır (try/catch'li okuma).
- [ ] **Step 5:** Kapanış: `cfiAt(şu anki parça başlangıcı)` → `fv.goTo(cfi)`; aynı anda mevcut istatistik/ilerleme yolu (relocate) çalışır. Oynarken geçen süre okuma süresi olarak sayılsın: mevcut istatistik kaydının dokunma/aktiflik sayacını her parça geçişinde güncelle.
- [ ] **Step 6: Duman testi** — Playwright (hazır Chromium) ile statik sunucuda uygulamayı aç, scratchpad'te üretilen küçük bir epub'u içe aktar, menüden Hızlı Okuma'yı aç, 3 sn oynat, kapat; kitap kaldığı sayfada açılmalı. Ekran görüntüsü al.
- [ ] **Step 7:** `npm test` PASS; `git commit -am "feat: Hızlı Okuma katmanı"`

### Task 4: Sürüm ve belge

**Files:**
- Modify: `README.md`, `version.json`, `index.html` (`?v=`), `sw.js` (cache adı)

- [ ] **Step 1:** README özellik listesine "Hızlı Okuma (kelime kelime okuma, odak harfi, hız ve duraklama ayarları)" ekle.
- [ ] **Step 2:** `version.json` ve `sw.js` cache sürümünü, değişen script'lerin `?v=` değerlerini bir artır (önceki sürüm commit'leri örnek).
- [ ] **Step 3:** `npm test` PASS; `git commit -am "chore: hızlı okuma sürüm ve belge"`
