# Hızlı Okuma v2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hızlı Okuma'yı kitabın bir okuma modu yapmak: yüzen ▶, alt çubuk, ⚙ çekmecesi, sayfaya dönüşlü akış ve referanstaki tüm ayarlar.

**Architecture:** Saf mantık `speedread-core.js` (test edilir). Köprü `foliate-bridge.js` metin, konum, işaretleme ve kelime sayımı verir. Arayüz yeni `speed-ui.js` (klasik script, `app.js`'ten sonra yüklenir; `cur`, `fv`, `$`, `toast`, `touch`, `P`, `openModal` genel değişkenlerini kullanır). `app.js`'e yalnızca kanca çağrıları eklenir; v1'in `app.js` sonundaki hız kodu `speed-ui.js`'e taşınıp yeniden yazılır.

**Tech Stack:** Vanilla JS, foliate-js, Node `node:test`, Playwright (yalnızca doğrulama).

**Spec:** `docs/superpowers/specs/2026-11-29-hizli-okuma-v2-design.md`

## Global Constraints

- Çalışma dalı `ccr-49ab0fda-y2d4qy`; `main`'e birleştirme yok.
- Kayıtlı veri değişmez: `varak.prefs`, kitap meta, `settings-core.js` ("50 ayar" testi) dokunulmaz. Yeni anahtarlar: `varak.speed`, `varak.spw.<kitapId>`.
- Mod "Normal" iken okuyucu aynen eskisi gibi (▶/çubuk yok).
- Arayüz Türkçe; varsayılanlar: Türkçe 210, diğer diller 170, parça 1, boyut 35, noktalama/cümle/paragraf +%50, geri sayım 1 sn, metin-dışı 5 sn, titreme kapalı, durdurma "Dokun + Kaydır", uzun kelime 16 harf, odak rengi `#ff9800`.
- Yeni dosyalar `sw.js` SHELL, `scripts/build-www.js` ve `index.html` listelerine; `?v=` ve `CACHE` artırılır.
- `version.json` artırılmaz (deneme dalı).

## Review Focus

- Mod Normal iken ▶/çubuk görünmez ve sayfa çevirme/dokunma bölgeleri değişmez.
- PLAY → PAGE → ▶ ile devam: kelime kaybolmaz/tekrarlanmaz; elle sayfa çevrilince `resume` silinir.
- Kitabın dili yok/bilinmiyor: `other` hızı kullanılır; kelime sayımı bitmeden çubuk "—" gösterir, hata vermez.
- Görselli/tablolu bölüm: `mediaPause` 0 iken atlanır, >0 iken göstergede beklenir.
- Dar ekranda çok kelimeli parça, uzun kelime, emoji: sığar, taşmaz.
- Bozuk `varak.speed` / `varak.spw.*` JSON'u: varsayılana döner.

---

### Task 1: Çekirdek v2 (`speedread-core.js`)

**Files:** Modify `speedread-core.js`, `tests/speedread.test.js`

**Interfaces:**
- `DEFAULTS` genişler: `{mode:'normal', wpmByLang:{tr:210, other:170}, chunk:1, color:'#ff9800', customColors:[], lines:true, orp:true, ctx:false, size:35, font:'book', weight:2, hPos:50, vPos:50, pPause:50, sPause:50, parPause:50, gap:true, longSplit:16, emoji:true, countdown:1, mediaPause:5, tremor:0, stop:'swipe'}`
- `sanitizeSpeed(src): typeof DEFAULTS` — sınırlar: wpm 50–1500 (her dil), chunk 1–4, size 16–80, weight 1–5, hPos/vPos 0–100, pause 0–300, longSplit 8–30, countdown 0–5, mediaPause 0–30, tremor 0–5; `mode ∈ {normal,speed}`, `stop ∈ {tap,swipe}`, `customColors` en çok 6 geçerli `#rrggbb`; bozuk → varsayılan. v1 anahtarı `wpm` yok sayılır.
- `wpmFor(s, lang: string): number` — `lang` küçük harf ilk 2 harf; `s.wpmByLang[lang] ?? s.wpmByLang.other`.
- `tokenize(text, opts?: {emoji?: boolean}): Token[]` — `￼` belirteci `{w:'￼', pause:'media'}`; `opts.emoji===false` ise emoji karakterleri `w`'den silinir, boş kalan token atılır; her token `wi` (0 tabanlı kelime sırası) taşır.
- `makeChunks(tokens, chunk, longSplit, mediaPause?)`: parça `{text,start,end,words,pause,wi,media?}`; `pause:'media'` tek başına parça, `mediaPause===0` ise atlanır.
- `chunkTimes(c, s, wpm): {show:number, blank:number}` (ms) — `show` = `60000/wpm*c.words` (media: `mediaPause*1000`, blank 0); duraklama payı: `gap` açıksa `blank`, kapalıysa `show`'a eklenir.
- `fmtRemaining(words:number, wpm:number): string` — `"4 sa 4 dk"`, `"35 dk"`, `"<1 dk"`; `words<=0` → `"—"`.
- `wordsFmt(n): string` — `51042 → "51.0K"`, `812 → "812"`.
- `tremorOffset(level:number, rnd=Math.random): {x:number,y:number}` — |x|,|y| ≤ level; level 0 → `{0,0}`.

- [ ] **Step 1: Failing testler** — her imza için: `wpmFor(S.DEFAULTS,'tr-TR')===210`, `wpmFor(…,'de')===170`; `sanitizeSpeed({mode:'x',stop:'y',weight:9,customColors:['red','#12ab34']})` → mode normal, stop swipe, weight 5, customColors `['#12ab34']`; `tokenize('a ￼ b')` ortadaki `pause:'media'`; `tokenize('merhaba 😀 dünya',{emoji:false})` 2 token; `makeChunks` media tek parça ve `mediaPause=0` ile yok; `chunkTimes` gap açık/kapalı toplamı eşit, `show`/`blank` ayrımı; `fmtRemaining(51042,210)==='4 sa 4 dk'` (51042/210=243.06 dk), `fmtRemaining(0,210)==='—'`; `wordsFmt(51042)==='51.0K'`; `tremorOffset(0)` sıfır, `tremorOffset(3,()=>1)` ±3 sınırında; v1 testleri (orpIndex, splitLong…) aynen geçer.
- [ ] **Step 2:** `npm test` → yeni testler FAIL.
- [ ] **Step 3:** İmzaları yaz; eski `chunkDelayMs` kaldırılır (yerine `chunkTimes`), testi güncellenir.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** `git commit -m "feat: hızlı okuma çekirdek v2 (ayar şeması, dil hızı, medya, süre biçimleri)"`

### Task 2: Köprü v2 (`foliate-bridge.js`)

**Files:** Modify `foliate-bridge.js`

**Interfaces (adapter):**
- `bookLang(): string` — `view.book.metadata.language` (string | dizi | nesne) → küçük harf; yoksa `''`.
- `speedSection(index)`: metin artık `<img>, <svg>, <video>, <audio>, <canvas>, <table>, <object>` karşılaşıldığında `￼` içerir (kendi satırında); dönen nesneye `wordsBefore(offset:number):number` yok — sayım çekirdekte yapılır.
- `cfiRangeAt(index:number, section:{cfiAt…}, start:number, end:number): string` yerine `section.cfiRange(start:number, end:number): string` (bölüm nesnesinde) — aralık CFI.
- `speedMark(cfiRange:string): void` / `speedUnmark(): void` — tek geçici vurgu (annotation `__spd`, renk `#ff9800` yarı saydam), kullanıcı vurgularına dokunmaz.
- `async speedCount(onProgress?:(done:number,total:number)=>void, shouldStop?:()=>boolean): Promise<number[]>` — her bölümün kelime sayısı (`tokenize` ile aynı kural: `\S+` sayımı, `￼` hariç).

- [ ] **Step 1:** `buildSpeedText` medya belirteci ve `cfiRange`; adapter metotlarını ekle.
- [ ] **Step 2:** `node --check --input-type=module < foliate-bridge.js`.
- [ ] **Step 3: Doğrulama** Task 7'deki tarayıcı betiğinde (`speedCount` toplamı `speedSection` metinlerinin `\S+` toplamına eşit; medya belirteci görselli epub'ta var).
- [ ] **Step 4:** `git commit -m "feat: köprüye dil, medya belirteci, aralık CFI, geçici vurgu ve kelime sayımı"`

### Task 3: `speed-ui.js` iskeleti — mod, yüzen ▶, alt çubuk, çekmece

**Files:** Create `speed-ui.js`; Modify `index.html` (markup, script), `style.css`, `app.js` (v1 hız kodunu sil, 3 kanca, menü), `sw.js`, `scripts/build-www.js`

**Interfaces (genel, `window.SpeedUI`):**
- `SpeedUI.onBookOpen()`, `SpeedUI.onBookClose()`, `SpeedUI.onRelocate(loc)` — `app.js` `openBook` sonunda, `closeBook` içinde, `onRelocated` sonunda çağrılır (`window.SpeedUI && …`).
- `SpeedUI.setMode('normal'|'speed')`, `SpeedUI.openSheet()`, `SpeedUI.start()`, `SpeedUI.stop()`, `SpeedUI.settings(): typeof DEFAULTS`, `SpeedUI.save(patch)`.
- DOM: `#spFab` (yuvarlak ▶), `#spPill` (`#spLeft` "kalan • %pct", `#spRight` "⏱ hız ⚙"), `#spSheet` (`.modal.sheet`).
- Görünürlük: `body.spMode` (mod hızlı + kitap açık), `body.spPlaying`; ▶/çubuk yalnızca `spMode:not(spPlaying)`, çubuk PLAY'de de görünür; `chromeOff` iken alt boşluk azalır.
- Menü: "Daha fazla" içindeki `data-act="speed"` → `SpeedUI.setMode(toggle)`; etiketi "Okuma modu: Hızlı/Normal".

- [ ] **Step 1:** v1 hız kodunu `app.js`'ten çıkar (`SPD`…`spSettingsClick`, `renderSpeedTab`, `#speedLayer` işleyicileri, Esc satırı `SpeedUI` kancasına), `speed-ui.js` iskeletini yaz.
- [ ] **Step 2:** Markup/CSS: FAB (accent, gölge, 56px), çubuk (alt, kapsül), çekmece (Okuma modu seg, hız düğmeleri 2×5 + −/+, "Dil · N kelime" satırı, "Aa ayarları", "TÜM AYARLAR").
- [ ] **Step 3: Doğrulama** — `node --check`, `npm test`, tarayıcıda: mod Normal'de ▶ yok; mod Hızlı'da ▶ ve çubuk var; ⚙ çekmeceyi açar; hız düğmesi `varak.speed`'e yazar ve çubukta güncellenir; sayfa çevirme/dokunma bölgeleri etkilenmez (kenar dokunuşu hâlâ sayfa çevirir).
- [ ] **Step 4:** `git commit -m "feat: hızlı okuma modu, yüzen oynat düğmesi, alt çubuk ve ayar çekmecesi"`

### Task 4: PLAY ekranı ve sayfaya dönüş

**Files:** Modify `speed-ui.js`, `index.html` (`#spPlay` katmanı), `style.css`

**Interfaces:**
- `SpeedUI.start()`: `resume` varsa oradan, yoksa görünen sayfanın başından (`speedStart`); geri sayım; akış; bölüm sonunda sonrakine (linear=no atla); kitap sonunda durur ve çubukta bildirir.
- `SpeedUI.stop()`: akışı durdurur, `goTo(cfi)` (hiç ilerlenmediyse dokunma), kelime aralığını `speedMark` ile vurgular, `resume={index,off}` kaydeder.
- Yerleşim: `#spBand` dikey konum `vPos%`, odak harfi yatay `hPos%`, yazı tipi/kalınlık/boyut, `orp` kapalıysa odak harfi renksiz, `lines` kapalıysa çizgi yok, `ctx` açıksa kelimenin devamı soluk küçük (≈30 harf), taşan metin küçülür, `tremor` her karede kayma, `gap` açıkken cümle sonunda boş ekran, medya parçasında "Görsel / tablo" göstergesi ve `mediaPause` sn bekleme.
- Hareket: `stop==='tap'` → dokunuş `stop()`; `'swipe'` → `pointerdown` duraklatır, `pointerup` (hareket <40px) devam ettirir, ≥40px `stop()`. Geri tuşu/`Esc`/`#spBack` → `stop()`.
- Relocate kancası: kendi `goTo`'muz dışında konum değişirse `resume` ve vurgu silinir.

- [ ] **Step 1:** Katman ve akış motoru (v1'deki `SP.gen` sayacı + yükleme hatası/linear/gen kontrolleri korunur), yerleşim ayarları.
- [ ] **Step 2:** Durdurma hareketleri, `stop()` akışı, vurgu ve `resume`.
- [ ] **Step 3: Doğrulama** (tarayıcı, 360 px): ▶ → PLAY (çubuk görünür); dokun → sayfa + vurgu + ▶; ▶ → kaldığı kelimeden devam (kelime tekrarlanmaz); elle sayfa çevir → vurgu silinir, ▶ sayfa başından; `tap` ve `swipe` modları; `chunk=4`, `ctx` açık, `tremor=3`, `gap` — taşma yok.
- [ ] **Step 4:** `git commit -m "feat: hız ekranı, sayfaya dönüş, kelime vurgusu ve durdurma hareketleri"`

### Task 5: "Hızlı" ayar sekmesi (tüm ayarlar)

**Files:** Modify `speed-ui.js`, `app.js` (yalnızca `aaTab==='speed'` kancası), `style.css`

**Arayüz:** referanstaki sırayla bölümler: Okuma modu (select) · Okuma hızı (Türkçe / diğer / eklenen diller + "Başka bir dil ekle": dil seçimi + hız) · Yazı tipi (`FONT_OPTS()` select) + kalınlık −/+ · Ana metin boyutu −/+ · Sürekli metni göster · Odak noktasını göster · Renk (6 hazır + eklenen + "Renk ekle" `input[type=color]`) · Odak hatlarını göster · Yatay/Dikey konum (range) · Parça büyüklüğü (range 1–4) · Uzun kelime eşiği · Emoji filtresi · Noktalama/Cümle sonu/Paragraf sonu duraklaması · Cümleler arası boşluk · Okumadan önce geri sayım · Metin-dışı öğe duraklaması · Titreme (Kapalı/1–5) · Okumayı durdurmak için hareket (radyo). Her değişiklik `SpeedUI.save(patch)`.

- [ ] **Step 1:** Sekme gövdesini yaz; "TÜM AYARLAR" bu sekmeyi açar.
- [ ] **Step 2: Doğrulama:** her kontrolün değeri `varak.speed`'e yazılır (tarayıcı betiği), sekme dışındaki Okuma ayarları ve `varak.prefs` değişmez; ekran görüntüsü.
- [ ] **Step 3:** `git commit -m "feat: Hızlı sekmesinde tüm hızlı okuma ayarları"`

### Task 6: Kitap kelime sayısı ve kalan süre

**Files:** Modify `speed-ui.js`

**Interfaces:** `spCount(): Promise<number[]|null>` — `varak.spw.<kitapId>` önbelleği (bozuksa yeniden sayar), yoksa arka planda `fv.speedCount` (bölümler arasında `await` ile arayüzü bırakır, kitap kapanınca iptal). `spRemainingWords(): number` — PAGE'de `offsetOfCfi` + bölüm sayımı, PLAY'de `chunk.wi`. Çubuk ve çekmece "Dil · 51.0K kelime" ve `fmtRemaining` ile güncellenir; sayım bitmeden "—".

- [ ] **Step 1:** Sayım + önbellek + kalan kelime; çubuğu her relocate'te ve PLAY'de ~1 sn'de bir yenile.
- [ ] **Step 2: Doğrulama:** test epub'unda sayım toplamı = bölüm metinlerinin `\S+` toplamı; sayfa ilerledikçe kalan süre azalır; hız değişince süre değişir; ikinci açılışta önbellekten gelir.
- [ ] **Step 3:** `git commit -m "feat: kitap kelime sayısı ve kalan süre"`

### Task 7: Bütünleşik doğrulama, belge, yayın

**Files:** Modify `README.md`, `index.html`/`sw.js` sürümleri; geçici doğrulama betikleri scratchpad'te.

- [ ] **Step 1:** Tarayıcı senaryo matrisi (360×760 ve 412×915; kullanıcının epub'u + görselli/tablolu + `<br>`'li epub): mod aç/kapa, ▶/dur/devam, çekmece, her ayar, gece teması, tam ekran okuma (`chromeOff`), kenar dokunmayla sayfa çevirme, Aa ayarları, mevcut vurgu/yer işareti, `localStorage` diğer anahtarların değişmediği. Ekran görüntüleri incelenir.
- [ ] **Step 2:** README ve sürüm/önbellek; `npm test`.
- [ ] **Step 3:** Tüm dal için bağımsız inceleme, bulguların düzeltilmesi.
- [ ] **Step 4:** Push; deneme APK (workflow_dispatch) ve sonucu bildir.
