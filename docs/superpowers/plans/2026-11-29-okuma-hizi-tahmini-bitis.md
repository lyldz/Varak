# Okuma hızı ve tahmini bitiş Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Kitap bazında ölçülmüş okuma hızı ve buna göre tahmini bitiş tarihi göstermek.

**Architecture:** `pace-core.js` (saf mantık, test edilir) + köprüde kelime sayımı/konum eşleme + `pace.js` (ölçüm ve arayüz yapıştırıcısı) + `app.js` kancaları.

**Tech Stack:** Vanilla JS, foliate-js, Node `node:test`, Playwright (yalnızca doğrulama).

**Spec:** `docs/superpowers/specs/2026-11-29-okuma-hizi-tahmini-bitis-design.md`

## Global Constraints

- Dal `ccr-49ab0fda-y2d4qy`; `main`'e birleştirme yok. Yalnızca **ek** alanlar yazılır; mevcut kayıtlar/ayarlar değişmez.
- `settings-core.js` ve "50 ayar" testi dokunulmaz. Arayüz Türkçe.
- Ölçüm: kabul `3 ≤ dt ≤ 240` sn ve `60 ≤ wpm ≤ 900`; hız ≥120 sn örnekle gösterilir; günlük ort. son 14 gün.
- Yeni dosyalar `sw.js` SHELL, `scripts/build-www.js`, `index.html` (`?v=`) listelerine; `CACHE` artırılır. `version.json` artırılmaz.

## Review Focus

- Kitabın ortasında açma: konum→kelime sırası doğru (bölüm sırası CFI'dan çözülür; `relocate` ayrıntısındaki `start.index` güvenilmez, hep 0).
- Sayfa çevirmeyi hızlı/atlayarak yapma, ara verme, uygulamayı arka plana alma: örnek sayılmaz.
- Sayım bitmeden ve bozuk `varak.pw.*`/eksik alanlı eski kayıtlarda: hata yok, hız "—".
- Bitmiş kitap, hiç okunmamış kitap, günlük ort. = 0: tarih yerine uygun metin.
- Kayıt/yedek: eski stats ve kitap kayıtları aynen okunur; yedek JSON'a yeni alanlar sorunsuz girer.

---

### Task 1: Çekirdek (`pace-core.js`)

**Files:** Create `pace-core.js`, `tests/pace.test.js`; Modify `package.json` (test script'ine ekle)

**Interfaces (`window.VarakPace` / `module.exports`):**
- `accept(dWords:number, dtSec:number): boolean`
- `add(rec:{rw?:number,rs?:number}, dWords, dtSec): void` — alanları oluşturur/artırır.
- `wpmOf(rec, minSec=120): number|null`
- `avgDailyMin(statsMap:Record<string,{sec?:number}>, now:Date, days=14): number`
- `eta(o:{remainingWords:number, wpm:number|null, dailyMin:number, now:Date}): null | {minutes:number, days:number, date:Date}` — `remainingWords<=0` veya `wpm` yok → `null`; `dailyMin<5` → `{minutes, days:null, date:null}`.
- `fmtDate(date:Date, now:Date): string` — "bugün" / "yarın" / "12 Aralık" (yıl farklıysa "12 Aralık 2027").
- `fmtMinutes(min:number): string` — "4 sa 20 dk", "35 dk", "<1 dk".

- [ ] **Step 1: Failing testler:** `accept(250,60)` true (250 wpm); `accept(250,2)` false (kısa); `accept(250,300)` false (uzun); `accept(100,60)` true (100 wpm); `accept(40,60)` false (40 wpm <60); `accept(2000,60)` false (>900); `accept(-5,10)` false; `add` toplar ve eksik alanları 0'dan başlatır; `wpmOf({rw:500,rs:150})===200`, `wpmOf({rw:500,rs:100})===null`, `wpmOf({})===null`; `avgDailyMin` son 14 günün `sec` toplamı/14/60 ve eksik günler 0; `eta` (remainingWords 6000, wpm 200, dailyMin 30 → minutes 30, days 1, tarih = ertesi gün; `dailyMin 3` → days null; `remainingWords 0` → null; `wpm null` → null); `fmtDate` bugün/yarın/ay adı/yıl; `fmtMinutes(260)==='4 sa 20 dk'`, `fmtMinutes(35)==='35 dk'`, `fmtMinutes(0.4)==='<1 dk'`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Yaz (UMD, `settings-core.js` kalıbı; ay adları dizi, `toLocaleDateString`'a bağımlı olma).
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** `git commit -m "feat: okuma hızı çekirdeği"`

### Task 2: Köprü — metin, sayım, CFI→bölüm

**Files:** Modify `foliate-bridge.js`

**Interfaces (adapter):** `sectionCount():number`, `sectionLinear(i):boolean`, `cfiSectionIndex(cfi):number` (`view.resolveCFI(cfi).index`, hata → -1), `async paceText(i):Promise<{text:string, offsetOfCfi(cfi):number}>`, `async paceCount(onProgress?, shouldStop?):Promise<number[]|null>` (doğrusal olmayan bölüm 0; bir bölüm okunamazsa `null`).
Metin kuralı: blok sınırında `\n`, boşluklar tek boşluk, yumuşak tire atılır, görsel/tablo/svg içeriği ve `script/style` atlanır (kelime sayılmaz).

- [ ] **Step 1:** Yaz (eski `buildSpeedText` yaklaşımı, medya belirteci olmadan).
- [ ] **Step 2:** `node --check --input-type=module`.
- [ ] **Step 3: Doğrulama** (Task 5'te tarayıcıyla): toplam sayım = bölüm metinlerinin `\S+` toplamı; kitabın ortasında `cfiSectionIndex` ≠ 0.
- [ ] **Step 4:** `git commit -m "feat: köprüye kelime sayımı ve konum eşleme"`

### Task 3: Ölçüm (`pace.js`) ve veri alanları

**Files:** Create `pace.js`; Modify `app.js` (kancalar), `index.html`, `sw.js`, `scripts/build-www.js`

**Interfaces (`window.Pace`):** `onBookOpen()`, `onBookClose()`, `onRelocate(loc)`, `bookWpm(book):number|null`, `bookEta(book, statsMap):null|{…eta}` , `wordsOf(book):number|null`.
- Sayım: `varak.pw.<id>` önbellek (uzunluk = bölüm sayısı, tamsayı); yoksa `fv.paceCount`; sonra `cur.words = toplam` (bir kez, `queueMeta()`).
- `onRelocate`: konum kelime sırası = önceki bölümlerin toplamı + bölüm içi; en son çağrı kazanır (jeton); sayfa gizliyken/önceki örnek yokken yalnızca konumu güncelle; kabul edilen örnekler `add` ile: `stat.rw/rs`, `stat.bookRW[id]/bookRS[id]` (`loadToday()` sonrası `statDirty=true`) ve `cur.rw/rs` (`queueMeta()`).
- Kitap/gizlilik: kitap açılınca/kapanınca ve `visibilitychange: hidden` ile önceki konum sıfırlanır.

- [ ] **Step 1:** Yaz; `app.js`'e kancalar (`openBook` sonu, `closeBook` başı, `onRelocated` sonu).
- [ ] **Step 2: Doğrulama** — tarayıcıda sahte saatle (Date.now kaydır) kitabın ortasında 8 sayfa çevir: `cur.rs ≈ geçerli sürelerin toplamı`, `cur.rw ≈ geçilen gerçek kelime`, hız beklenenle ±%5; çok hızlı/çok yavaş geçişler sayılmaz; hiçbir `varak.*` diğer anahtar değişmez.
- [ ] **Step 3:** `git commit -m "feat: okuma hızı ölçümü"`

### Task 4: Arayüz — kitap kartı, Kitaplar listesi, alt tahmin

**Files:** Modify `app.js`, `index.html` (`#moreBookPace`), `style.css`

- [ ] **Step 1:** "Daha fazla" kartında `#moreBookPace`: `214 kelime/dk · Tahmini bitiş: 12 Aralık`; veri yoksa "Hız için biraz daha oku"; bitmişse gizli.
- [ ] **Step 2:** İstatistikler > Kitaplar satırlarına hız ve (bitmemişse) tahmini bitiş.
- [ ] **Step 3:** `onRelocated` içindeki "Kitapta ~N dk": hız ve kelime sayısı biliniyorsa onlarla; yoksa eski hesap.
- [ ] **Step 4: Doğrulama** (tarayıcı, 360 px, ekran görüntüsü): üç yer, koyu tema, veri yok / var / bitmiş kitap.
- [ ] **Step 5:** `git commit -m "feat: kitap bazında okuma hızı ve tahmini bitiş arayüzü"`

### Task 5: Bütünleşik doğrulama ve yayın

- [ ] **Step 1:** Senaryolar (kullanıcının epub'u + küçük epub'lar, 360×760 ve 412×915): kitap başında/ortasında/sonunda; sayfa atlama/geri; arka plan; eski kayıtlı kitap/stats ile açılış; yedekle/geri yükle; diğer `localStorage` anahtarları değişmedi; tarama hataları yok.
- [ ] **Step 2:** README; `CACHE` + `?v=`; `npm test`.
- [ ] **Step 3:** Bağımsız inceleme, bulguları düzelt.
- [ ] **Step 4:** Push; deneme APK (workflow_dispatch) ve ana ekran etiketi (`v101.24 · hız-1`) ile bildir.
