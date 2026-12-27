# Varak Yükseltme Planı — Keşif ve Planlama

**Tarih:** 2026-12-27
**Entegrasyon tabanı:** `origin/main` → `7deabdb` (`Varak v106.06`, PR #126 birleşmiş hali). `lucide-icons.js` sahip kararıyla dokunulmadı.
**Keşif notu:** Ölçüme `34246b7` (`v106.04`) ile başlandı; PR #125 iş sırasında `main`e birleşti (`eca1b6e`, `v106.05`). Dal bu güncel `main` üzerine rebase edildi ve aşağıdaki sayılar `eca1b6e` üzerinden doğrulandı.
**Dal:** `upgrade/kesif-ve-planlama` (bu dal `origin/main` üzerinden açıldı; eski `feat/ana-sayfa-kitaplik` dalı kullanılmadı)
**Kapsam:** Yalnızca salt-okuma inceleme ve bu plan dosyası. Uygulama koduna, Android/Gradle dosyalarına, testlere, workflow'lara veya görsellere dokunulmadı. Yerel Android Gradle build çalıştırılmadı.

---

## 1. Gerçek Taban Ölçümler (Güncel `origin/main`)

### Mevcut sürüm ve yapı

| Ölçüm | Gerçek durum (2026-12-27) |
|---|---|
| `version.json` | `106.05`; APK adı `Varak-v106.05.apk`; 3 sürüm notu |
| `android/app/build.gradle` | `versionName "106.05"`; `versionCode = GITHUB_RUN_NUMBER ?: 1`; `minifyEnabled false`; `shrinkResources` yok; `proguard-android.txt` + yorum satırlarından oluşan `proguard-rules.pro` |
| Android yapılandırması | minSdk 23, compileSdk/targetSdk 35, AGP 8.7.2, JDK 21, Capacitor 7 |
| Android runtime bağımlılıkları | 8 `implementation` girdisi: appcompat, coordinatorlayout, core-splashscreen, webkit, work-runtime 2.9.1, media 1.7.0, `:capacitor-android`, `:capacitor-cordova-android-plugins` (3 test bağımlılığı ayrı) |
| `package.json` | 2 runtime (`@capacitor/android`, `@capacitor/core`), 3 dev (`@capacitor/cli`, `lucide-static 1.95.0`, `playwright 1.66.1`); yeni bağımlılık gerekmiyor |
| `sw.js` | `CACHE = 'varak-v106-05-pwa2'`; `SHELL` + `catalogFonts()` ile 165 kabuk/asset girdisi (+`sw.js` = 166 dosya); Android WebView'da yeni kabukta `skipWaiting` + sayfayı yenileme akışı var (PR #125) |
| `app.js` | `APP_VERSION = '106.05'`; 8.124 satır / 412.907 B |

### Test ve eşitlik durumu

| Ölçüm | Sonuç |
|---|---|
| `npm test` | **502 test / 502 geçti, 0 başarısız** (~6,0 sn). 36 test dosyası çalıştı (PR #125'in `tests/app-update.test.js` dahil) |
| `tests/pwa.browser.js` (`npm run test:pwa`) | Çalıştırılmadı: yerel worktree'de `www/` yok (gitignore'lu; build gerektirir) |
| `node scripts/check-pwa.js origin/main` | Çalıştırılamadı: `www/` dizini yok. `build-www.js` kopyalama listesi + `sw.js` `SHELL`/`catalogFonts` hesabıyla beklenen www kapsamı **166 dosya** |
| Android Gradle build | Çalıştırılmadı (salt-okuma sınırı) |

### Boyut ve varlık envanteri

| Varlık | Gerçek boyut / adet |
|---|---|
| İzlenen repo toplamı | 349 dosya / **20.713.010 B (19,75 MiB)** |
| `docs/` | **12.393.102 B (12,4 MB)** — repo toplamının ~%60'ı; pakete/APK'ya girmez. 47 PNG ekran görüntüsü (7,2 MB) + `docs/superpowers/visuals` 4,7 MB |
| `www/` hesabı | **6.772.231 B (6,46 MiB)**: `fonts/` 4.310.530 B, `lucide-icons.js` 524.390 B, `app.js` 412.907 B, `style.css` 209.857 B, `index.html` 70.818 B, kök ikonlar 373.437 B, `lib/` ~299 KB, `assets/sample-tr.epub` 9.734 B |
| Arayüz fontları | **2 aile** (DM Sans + Fraunces), 4 WOFF2 = 125.364 B |
| Kitap okuma katalog fontları | **22 aile**, 94 WOFF2 = **4.147.868 B (4,15 MB)** + `fonts/catalog.css` 37.298 B. `catalog.css` içindeki 94 URL'nin tamamı dosyalarla eşleşiyor; **kullanılmayan katalog fontu yok** |
| `fonts/` toplamı | 99 dosya / 4.310.530 B |
| www PNG ikonları (5 dosya) | `icon-512.png` 219.233 B · `icon-maskable-512.png` 94.305 B · `icon-192.png` 30.362 B · `apple-touch-icon.png` 26.884 B · `icon-badge.png` 2.653 B = **373.437 B**; WebP yok |
| Android `res/` PNG'leri | **26 dosya / 518.732 B**: splash PNG'leri (en büyük 57.142 B), `ic_launcher*` ve foreground PNG'leri (en büyük 57.073 B) |
| `lucide-icons.js` | **524.390 B / 2.529 ikon**; arayüzde kullanılan 27 + `ask-registry.js` `ICON_CHOICES` 389 ad. `tests/ask-registry.test.js` tam gömülü (`>1500` ikon) olmasını zorunlu tutuyor |
| `sample-tr.epub` | 9.734 B (açılmış 17.777 B, 12 giriş); `SHELL` ve `www/` kapsamında |
| Ölü dosya/bağımlılık | Taranan kök JS dosyalarının tamamı referanslı (`md5.js`, `toc-core.js`, `wipe.js`, `sample-book-core.js` dahil); kullanılmayan npm bağımlılığı bulunmadı |

### AI Slop ve tipografi taraması

| Kalem | Gerçek sayı / not |
|---|---|
| Ham UI emojileri (çalışma zamanı) | **19 gerçek emoji (pictographic)**: `index.html` 4 (🌐×2, 🔖, ↩), `app.js` 15 (🌐×8, 🔖×2, ⚠, 📚, 📁, ☀, ↕). Ayrıca korunan `ask.js` içinde 1 (⚠) ve `shelf-core.js` yorumlarında 2 (🌐). Sembol işaretleri: ✓ ~40 (index 3 + app 33 + sync-core 2 + ask 2), ✦ 11 (4'ü index, 7'si korunan ask), ★/☆/➤ ask içinde. Testlerde 39 satır emoji anahtarı/fixture var (kullanıcı arayüzü değil) |
| Gradyan (`gradient(`) | `style.css` içinde **35 satır / 37 çağrı**. 7 satır korunan `#mAsk` / Varak'a Sor bloğunda (~1893–2145), 1 satır pasif E-Ink + ask kesişimi; 28 satır dışında (raf/kapak/kâğıt dokusu ve marka token'ları ağırlıklı). Genel mor/indigo/neon gradyan yok |
| Mor/pembe izleri | 5 sabit değer: `--nav-stats:#6e4b9e`, `--tile-violet-tint:#6e4b9e`, `--brand-orbit-2:#4e4376`, koyu tema `--nav-stats:#b998eb`; kullanıcı vurgusu `--hl-pink:#d9789b` (istisna). `--nav-*` 4 renkli bölüm kimliği ve 5 marka gradyan token'ı anti-slop sadeleştirme adayı |
| Blur / `backdrop-filter` | **9 satır**: 7 canlı cam/blur kullanımı (5 `backdrop-filter`, 1 `filter:blur(24px)` `.baBlur`, 1 `blurOn` keyframe), 1 "eink değilse blur kapatma" kuralı, 1 pasif E-Ink sıfırlama bloğu |
| Gölge | 113 `box-shadow` bildirimi; token tabanlı nötr siyah alfa, neon glow bulunmadı. Dekoratif hero blur'u `.baBlur` (24px) performans/anti-slop adayı |
| İç içe kart | Statik HTML/CSS taramasında modal içi `.card` dışında kart-içinde-kart yapısı yok; yeni durum ekranları tek kart/tek CTA kuralına uyacak |
| Kontrast / yazı boyutu / dokunma | `tests/a11y.test.js` 9 aktif temada WCAG AA ≥4.5:1, ≥11px yazı ve ≥44×44px dokunma alanını doğruluyor; testler yeşil |
| `tabular-nums` | `style.css` içinde 28 kuralda var. Eksik adaylar: `#foot` / `#footStat` / `#footPct` / `#footPage`, `#homeMeta`, `#libCount` ve yeni hedef/seri göstergeleri |
| Loglar | `app.js`: **17 çağrı** (15 `console.error`, 2 `console.debug`); build betiklerinde 3 `console.log` (normal çıktı); Android `Log.*` **0**; testlerde 0 |
| Arayüz font ailesi | **2** (DM Sans + Fraunces). Katalog fontları (22 aile) kullanıcı seçilebilir kitap fontlarıdır; arayüz font sınırından ayrı tutulur ve korunur |

### Mikro-animasyon ve `prefers-reduced-motion`

| Kalem | Gerçek durum |
|---|---|
| Süre tokenları | `--dur-1:180ms`, `--dur-2:280ms`, **`--dur-3:380ms`**, **`--dur-count:600ms`** |
| >300 ms token kullanımı | `--dur-3`: 10 CSS + 3 `motion.js` (`t.d3`) = **13**; `--dur-count`: 3 CSS + 1 `motion.js` (`t.count`) = **4**; toplam **17 kullanım** |
| >300 ms sabit süreler | `.spin .8s linear infinite` (sürekli yükleniyor), sayfa çevirme `ptCurlN/P 360ms` (2), `ptFlipN/P 320ms` (2), `#toast.drop 680ms`, `.toastTxt 420ms + 240ms gecikme`, `#home rise .36s`, korunan `#mAsk` `askWait 1.8s` + `askSkelLine 1.4s` |
| `app.js` sayfa çevirme varsayılanı | `curl` 360 ms (kullanıcı ayarı 180–800 ms, `curlDurationMs`), `flip` 320 ms, `cover` 280 ms; 3B `curl-gl.js` korumalı |
| GPU dostu olmayan animasyonlar | 4 kuralda `box-shadow` geçişi (satır 525, 1077, 1201, 1398), 1 kuralda `grid-template-rows` geçişi (satır 535, `.advBody`), 1 `backdrop-filter` keyframe'i (`blurOn`, satır 316). `motion.js` animasyonları `transform`/`opacity` tabanlı; `segment()` genişliği animasyonsuz atıyor |
| Easing | `--ease-out` doğru; `--ease-spring: cubic-bezier(.34,1.45,.64,1)` aşırı yaylanma (overshoot) içeriyor; STANDARDS 3.2'deki yüksek sönümlü hareketle uyumsuz |
| `prefers-reduced-motion` | 1 global kapatma kuralı (satır 121) + 10 ek kural (312, 844, 1399, 1413, 1424, 1452, 2023, 2158, 2237, 2308) + `motion.js` `reduceMQ`/`on()` kapısı. Kapsam güçlü; eksik tek yer `app.js:4889` koşulsuz `behavior:'smooth'` sayfa başı kaydırma |

### Durumlar (Yükleniyor / Boş / Hata / Tekrar dene)

| Ekran | Yükleniyor | Boş | Hata | Tekrar dene |
|---|---|---|---|---|
| Ana Ekran | Yok (IndexedDB okuması sessiz) | Var: "Kitaplığın henüz boş" + EPUB/PDF Ekle + Örnek kitapla dene | Yok | Yok |
| Kitaplık | Yok | Boş kitaplık kartı var; koleksiyon sekmelerinde açıklayıcı metin var | Yok | Yok |
| Okuyucu | Var: `#readerLoad` "Kitap açılıyor…" | — | Sadece `toast('Dosya açılamadı')`; teknik ayrıntı yok | Yok |
| Eşitleme / Ayarlar | Test satırında "Deneniyor…" metni var; `aria-busy` yok | Boş alanlar yardımcı metinli | "Hata: 500", "Ulaşılamadı (CORS?)" metinleri var | Ayrı düğme yok; test düğmesine yeniden basılıyor |
| İstatistik / Zaman | Yok | Var: "Henüz okuma kaydı yok" / "Henüz oturum kaydı yok" (eylem önerisi yok) | Yok | Yok |
| Sesli Okuma (TTS) | Sentez/oynatma durum metni var | — | `ttsStatus` ve `#ttsBar.error` ile anlaşılır mesaj var | Yok (oynat'a yeniden basılıyor) |

### Ölü kod ve eski doküman notları

- **Kod:** Kullanılmayan kök dosya/bağımlılık yok. `lucide-icons.js` kasten tam gömülü ve testle kilitli; kırpma için sahip onayı gerekir. `docs/screenshots` + `docs/superpowers/visuals` paket dışı ama repo boyutunun 11,9 MB'ı.
- **Eski dokümanlar:**
  - `README.md:194` ve `:203` hâlâ "secret yoksa Actions önbelleğindeki anahtar kullanılır, yoksa yeni anahtar üretilir" diyor; `android.yml` artık secret zorunlu kılıyor ve sertifika SHA-256 parmak izini doğruluyor, yeni anahtar üretmiyor.
  - `PROJE_REHBERI.md:98` aynı eski önbellek anlatımını taşıyor ("2026-12-26 itibarıyla secret'lar tanımlı değildir, Actions önbelleği...").
  - `PROJE_REHBERI.md:4` "Son Birleştirmeler PR #109–#118 (v105.04)" diyor; PR #119–#124 ve v106.00–v106.04 notları eksik. `README.md` özellik listesinde Sesli Okuma (v106) yok; `docs/TTS-ARAYUZ-PLANI.md` hâlâ "Aşama 1–2 sonra başlayacak" diyor; `docs/CIHAZ-TESTI.md` TTS/R8 kontrolü içermiyor.
  - `README.md:183` ve `PROJE_REHBERI.md` sürüm 106.05'e güncellendi; ancak `PROJE_REHBERI.md:4` hâlâ PR #109–#118 listeliyor ve v106.00–v106.05 notları yok.

### `PORTFOLIO_BOARD.md` eski tahminleriyle fark

| Kalem | Eski pano notu | Gerçek (2026-12-27, `origin/main` `eca1b6e`) |
|---|---|---|
| Taban sürüm | `v105.04` (`47fb9ad`), yerel kopya eski dal | `v106.05` (`eca1b6e`), `main` güncel (PR #125 birleşti) |
| Boyut | 11,17 MB / 30,2K | İzlenen repo 20,71 MB (19,75 MiB); `www/` 6,46 MiB; `docs/` 12,4 MB (paket dışı); kök JS+HTML+CSS ~11,5K, `lib/` dahil ~26,8K satır |
| Test | 22 | 36 test dosyası, **502 test** + 1 Playwright PWA dosyası |
| R8 | `false` / — | Doğrulandı: `minifyEnabled false`, `shrinkResources` yok, `proguard-rules.pro` boş |
| Emoji | 85 | Çalışma zamanı UI'da **19** gerçek emoji (korunan ask 1 + yorum 2 ayrı); testlerde 39 satır |
| Gradyan / blur | 62 | 35 gradyan satırı + 9 blur satırı (7 canlı; 7 gradyan satırı korunan `#mAsk` içinde) |
| Violet iz | 6 | 4 mora çalan token değeri (+1 istisna `--hl-pink`) |
| Log | 4 | `app.js` 17 (`15 error`, `2 debug`) + 3 build betiği logu; Android `Log.*` 0 |
| Büyük PNG | 11 | www ikonu 5 PNG (373 KB) + Android `res/` 26 PNG (519 KB); `docs/` 47 PNG paket dışı |

---

## 2. Korunan Kararlar ve PR #125 Çakışma Koruması

### Korunan kararlar (hiçbir paket bunları değiştirmez)

1. **"Varak'a Sor" iç akışı:** `ask.js`, `ask-core.js`, `ask-registry.js`, `ask-catalog-core.js` ve `#mAsk`, `.footAsk`, `.askQ` arayüzleri, tetikleyicileri, metinleri ve testleri değiştirilmez. `style.css` içindeki `#mAsk` bloklarındaki 7 gradyan satırı, `askWait`/`askSkelLine` animasyonları ve `✦`/`★` işaretleri bu istisnaya dahildir.
2. **Pasif E-Ink teması:** `settings-core.js` içindeki `EINK_THEME_ENABLED = false` kalır; `body[data-theme=eink]` tema ve animasyon/gölge/blur kapatma blokları silinmez veya değiştirilmez (`tests/a11y.test.js`, `tests/design-tokens.test.js` denetler).
3. **3D sayfa çevirme:** `curl-gl.js` dosyasına ve 3B `book3d` akışına dokunulmaz. 2D `curl.js` de kapsam dışıdır. Kullanıcının seçtiği sayfa çevirme süresi (`curlDurationMs`, 180–800 ms) bir okuma efekti tercihidir; varsayılanlar dışında zorla kısaltılmaz.
4. **Kitap okuma fontları:** `fonts/catalog/` altındaki 22 aile / 94 WOFF2 ve `fonts/catalog.css` korunur; arayüz font sınırı (2 aile: DM Sans + Fraunces) ile karıştırılmaz. Yeni arayüz fontu eklenmez.
5. **Android imza anahtarı:** `ANDROID_KEYSTORE_B64` ve `ANDROID_KEYSTORE_PASSWORD` GitHub Secrets üzerinden yönetilir; `.github/workflows/android.yml` içindeki zorunlu secret kontrolü ve SHA-256 sertifika parmak izi doğrulaması korunur. Bu plan hiçbir paketin `android.yml`, keystore veya gizli dosyalara dokunmasına izin vermez.

### PR #125 çakışma koruması

- **PR #125 durumu:** `feat/selbar-and-speed-v10605` → `main`, görev verildiğinde açıktı; keşif sırasında **2026-12-27'de `main`e birleşti**: `eca1b6e` ("Varak v106.05: Seçim menüsü (#selBar), elle hız paneli ve çift güncelleme düzeltmesi (#125)"). Eski taban `34246b7`; birleşen commit 22 dosya değiştirdi ve şunları getirdi: tema uyumlu `#selBar`, elle hız kontrol paneli (`tts.js`), Android'de güncelleme sonrası eski WebView kabuğunu temizleme (`sw.js` `skipWaiting`/yenileme + Android çalışanları), `tests/app-update.test.js`.
- **Kritik kural (çakışma koruması):** Aşağıdaki 22 dosya PR #125'te değişti. Paketler **`eca1b6e` tabanlı** dallardan çalışır; eski `34246b7` tabanlı bir dal (ör. başka bir işçinin eski kopyası) varsa önce `eca1b6e` üzerine rebase edilir. PR #125'in getirdiği `#selBar`, hız paneli, Android WebView yenileme akışı ve `tests/app-update.test.js` kaldırılmaz/bozulmaz. Sürüm `106.05` ve önbellek `varak-v106-05-pwa2` tabandır.
- **PR #125'te değişen dosyalar (paketlerde işaretli):**
  1. `PROJE_REHBERI.md`
  2. `README.md`
  3. `android/app/build.gradle`
  4. `android/app/src/main/java/io/github/lyldz/varak/MainActivity.java`
  5. `android/app/src/main/java/io/github/lyldz/varak/UpdateCheckWorker.java`
  6. `android/app/src/main/java/io/github/lyldz/varak/VarakNotifications.java`
  7. `app.js`
  8. `docs/CIHAZ-TESTI.md`
  9. `index.html`
  10. `package.json`
  11. `style.css`
  12. `sw.js`
  13. `tests/a11y.test.js`
  14. `tests/app-update.test.js`
  15. `tests/ask-redesign.test.js`
  16. `tests/ask.test.js`
  17. `tests/design-tokens.test.js`
  18. `tests/pwa.browser.js`
  19. `tests/scrub.test.js`
  20. `tests/tts-ui.test.js`
  21. `tts.js`
  22. `version.json`
- **PR #125'te değişmeyen dosyalar:** `pace-core.js`, `shelf-core.js`, `toc-core.js`, `motion.js`, `docs/DESIGN.md`, `proguard-rules.pro`, Android `res/` PNG'leri, kök PNG ikonları, `tests/pace.test.js`, `tests/shelf.test.js`, `tests/toc.test.js`, `tests/motion.test.js`, yeni test dosyaları.
- **Sıra:** PR #125 birleşti ve `origin/main` artık `eca1b6e`; paketler bu commit üzerinden dal açar. TTS/otomatik sayfa çevirme davranışı PR #125'in kapsamındadır; Paket B, `tts.js` içinde yalnızca hata/tekrar dene durumu ekler, PR #125'in hız paneli, `#selBar` ve mini oynatıcı mantığına dokunmaz.

---

## 3. Sıfır Çakışmalı 3 Paket

**Dosya sahipliği kuralı:** Aşağıdaki tabloda her dosya yalnızca tek pakette yer alır. Paketler kendi dosyası dışına çıkmaz; gerekirse Baş Müdür'e blokaj notu bırakır. A ve B dosya-çakışmasız dallarda paralel çalışabilir; C'nin test/build entegrasyonu A+B birleştikten sonra yapılır. Yeni çalışma zamanı dosyası eklenmediği için `scripts/build-www.js`, `sw.js` `SHELL` listesi ve `android.yml` `paths` listesine yeni dosya eklenmez; `sw.js` yalnızca önbellek revizyonu ve küçük düzeltme için güncellenir.

### Paket A — Çekirdek & Özellik (`bot:Pi`)

**Dosyalar (7):** `app.js` *(PR #125'te değişti)* · `pace-core.js` · `shelf-core.js` · `toc-core.js` · `tests/pace.test.js` · `tests/shelf.test.js` · `tests/toc.test.js`

**Önerilen 3 özellik (sahip özellik bütçesi: en fazla 3):**

1. **Okuma serisi (streak) ve hedef özeti:** `pace-core.js` içine saf `readingStreak(dailyMap, now, goalMin)` hesabı eklenir (mevcut günlük istatistiklerden ardışık hedef-tutulmuş gün sayısı; bugün henüz hedef tamamlanmadıysa seri bozulmaz). İstatistikler hedef kartı ve ana sayfa özetinde "Günlük hedef"in yanında sade seri bilgisi gösterilir. Yeni depolama alanı/şeması yoktur.
2. **Kitaplıkta çoklu seçim ve toplu durum işlemi:** `shelf-core.js` içine seçim yardımcıları eklenir; `app.js` uzun basma/seçim moduyla kitaplıkta birden çok kitap seçtirir, toplu olarak "Okunacak / Okunuyor / Bitirildi" durumu değiştirir. **Toplu silme bu turun kapsamı dışında** (veri kaybı riski yok). Değişiklik mevcut 5 sn "Geri al" ve onay akışlarıyla uyumlu çalışır.
3. **İçindekilerde bölüm ilerlemesi:** `toc-core.js` içine bölüm `href` → konum oranı/etkin bölüm eşleyen saf yardımcı eklenir; açık kitabın İçindekiler listesinde etkin bölüm işaretlenir ve bölüm ilerleme yüzdesi gösterilir (okunan/mevcut bölüm vurgusu). Kullanıcı seçilebilir fontlar ve `#mAsk` akışı etkilenmez.

**Küçük mantık / hata / log temizliği (aynı paket, `app.js` sahipliği nedeniyle):**

- `app.js` içindeki 17 log çağrısı temizlenir: 2 `console.debug` kaldırılır, 15 `console.error` sessiz güvenli akışa veya kullanıcıya dönük mesaja çevrilir (hassas veri loglanmaz).
- `app.js:4889` `scrollTo({behavior:'smooth'})` hareket azaltma tercihinde `auto` olur (`VarakMotion.on()` / `matchMedia`).
- Sayfa geçişi varsayılanları `flip 320→280 ms`, `curl 360→300 ms` yapılır; kullanıcı ayarı (`curlDurationMs`) ve 3D/curl motoru korunur.
- Paket B'nin hazırlayacağı boş/hata/tekrar dene işaretlemesine `app.js` tarafında metin ve "Tekrar dene" geri çağrıları bağlanır (ana ekran/kitaplık yükleme-hatası, okuyucu açma hatası, eşitleme/OPDS/PDF test hatası).
- Paket B'nin belirlediği sade kopya kuralına göre `app.js` içindeki 15 emoji kaldırılır (🌐, 🔖, 📚, 📁, ⚠, ☀, ↕); sembol ✓/oklar ve korunan `✦` değişmez.

**Notlar:** `app.js` içindeki durum metinleri B'nin tasarımına göre yazılır; B yalnızca `index.html`/`style.css` işaretlemesini ve `tts.js` TTS durumunu değiştirir. Testler A'nın kendi test dosyalarında güncellenir; `npm test` yeşil bırakılır.

### Paket B — Tasarım & Animasyon (`bot:Pi`)

**Dosyalar (10):** `style.css` *(PR #125'te değişti)* · `index.html` *(PR #125'te değişti)* · `motion.js` · `tts.js` *(PR #125'te değişti)* · `docs/DESIGN.md` · `tests/motion.test.js` · `tests/a11y.test.js` *(PR #125'te değişti)* · `tests/design-tokens.test.js` *(PR #125'te değişti)* · `tests/tts-ui.test.js` *(PR #125'te değişti)* · `tests/pwa.browser.js` *(PR #125'te değişti)*

**İşler:**

1. **Süre ve hareket:** `--dur-3: 380→280 ms`, `--dur-count: 600→280 ms` (17 kullanımın tamamı ≤300 ms olur); `--ease-spring` aşırı yaylanması kaldırılır (`cubic-bezier(.2,.8,.2,1)` ya da düşük yaylanmalı eşdeğeri). UI geçişlerinde >300 ms sabitler düzeltilir: `#toast.drop 680→≤280 ms`, `.toastTxt 420+240→≤280 ms`, `#home rise .36s→≤.28s`; `ptCurl/ptFlip` CSS varsayılanları 280 ms'ye çekilir (gerçek sayfa çevirme süresi A'nın varsayılanları/kullanıcı ayarıyla yönetilir). `.spin` yükleme göstergesi (sürekli, `linear`) ve korunan `#mAsk` animasyonları belgelenmiş istisnadır.
2. **GPU dostu animasyonlar:** `.advBody` `grid-template-rows` geçişi (layout) opacity/transform veya anlık açılışa çevrilir; 4 kuraldaki `box-shadow` geçişleri kaldırılır (kenarlık/renk/transform geri bildirimi); `blurOn` `backdrop-filter` keyframe'i kaldırılır. Canlı cam/blur temizliği: `.modal`, `.updOverlay`, `#dropZone`, `#homeMeta`, `.baClose` `backdrop-filter` ve `.baBlur` `filter:blur(24px)` düz yüzey/karartma token'larına indirilir (pasif E-Ink sıfırlama bloklarına dokunulmaz). `prefers-reduced-motion` kapsamı yeni durum/animasyonlar için doğrulanır; `motion.js` `on()` kapısı korunur.
3. **AI-slop ve tipografi:** `index.html` içindeki 4 emoji (🌐, 🔖, ↩) sade metin/`data-ic` ikonuyla değiştirilir; korunan `#btnAskSel`/`#mAsk`/`.footAsk` işaretleri değişmez. 4 renkli `--nav-*` ve 5 marka gradyanı tek vurgu + nötr yüzey token'larına sadeleştirilir; `--tile-violet-tint` / `--brand-orbit-2` gibi mor tonlar kaldırılır (kapak paleti, kullanıcı vurgu renkleri, kâğıt/mürekkep dokuları, SVG logolar, E-Ink ve `#mAsk` istisnaları korunur). `tabular-nums` eksiklerine eklenir: `#foot`, `#footStat`, `#footPct`, `#footPage`, `#homeMeta`, `#libCount`. İç içe kart yok; yeni durumlar tek kart/tek CTA, 44px dokunma alanı ve 8px ritmine uyar.
4. **Durumlar (arayüz/işaretleme):** `index.html` + `style.css` içinde tasarlanmış durumlar: Ana Ekran/Kitaplık yükleme iskeleti ve okuma hatası; Okuyucu `#readerLoad` yanında `#readerErr` (hata + "Tekrar dene"/"Kapat"); Eşitleme/Ayarlar test satırlarında `aria-busy` ve hata sonrası yeniden deneme düğmesi; İstatistik/Zaman boş durumuna tek cümle yönlendirme + eylem; TTS hatasında `#ttsBar` içinde "Tekrar dene" (son cümle/parçadan devam, `tts.js` içinde yalnız bu durum). Teknik stack trace gösterilmez. `app.js` bağlantıları A tarafından yapılır.
5. **`docs/DESIGN.md`:** Yeni süre/easing tokenları, GPU/blur kuralları, durum desenleri, korunan istisnalar (sayfa çevirme süresi, `.spin`, `#mAsk`, pasif E-Ink) ve test kuralları güncellenir.

### Paket C — Hız, Temizlik & Test (`bot:Codex`)

**Dosyalar (41 + koşullu 3):**
`android/app/build.gradle` *(PR #125'te değişti)* · `android/app/proguard-rules.pro` · `android/app/src/main/res/**/*.png` (26 dosya → WebP) · `icon-512.png`, `icon-maskable-512.png`, `icon-192.png`, `apple-touch-icon.png`, `icon-badge.png` (aynı adla yeniden sıkıştırma, 5 dosya) · `sw.js` *(PR #125'te değişti)* · `package.json` *(PR #125'te değişti)* · `README.md` *(PR #125'te değişti)* · `PROJE_REHBERI.md` *(PR #125'te değişti)* · `docs/CIHAZ-TESTI.md` *(PR #125'te değişti)* · `tests/android-r8-config.test.js` (yeni) · `tests/sw-cache.test.js` (yeni) · `tests/upgrade-regression.test.js` (yeni)

**Koşullu (sahip onayı olmadan yapılmaz, 3 dosya):** `scripts/build-lucide.js`, `lucide-icons.js`, `tests/ask-registry.test.js` — 2.529 ikonun yalnız kullanılan ~400 ikona indirilmesi; `tests/ask-registry.test.js` şu an tam gömülü istiyor, bu yüzden ayrı karar gerekir (tahmini kazanç ~450 KB, www'nin ~%7'si).

**İşler:**

1. **R8 (`build.gradle` + `proguard-rules.pro`):** Release build'de `minifyEnabled true`, `shrinkResources true`, `getDefaultProguardFile('proguard-android-optimize.txt')` ve `proguard-rules.pro`. İmza yapılandırması, debug `.deneme` bloğu, `versionName` ve `android.yml`/secret akışı değiştirilmez. Keep kuralları en az şunları kapsar:
   - WebView köprüsü: `-keepclassmembers class * { @android.webkit.JavascriptInterface <methods>; }` ve `MainActivity$Native`, `MainActivity` (JS'ten çağrılan `VarakNative`/`VarakSecrets` adları korunur);
   - Capacitor: `-keep class com.getcapacitor.** { *; }`, `-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }` (Capacitor 7 köprü/plugin yansıması);
   - Uygulama bileşenleri: `TtsPlaybackService`, `TtsPlaybackService$ButtonReceiver`, `TtsPlaybackBridge`, `VarakNotifications`, `ReadingReminderWorker`, `UpdateCheckWorker` (WorkManager ve manifest/Service yansıması);
   - `-keepattributes SourceFile,LineNumberTable` (sürüm hata ayıklama satırları için).
   - Yeni `tests/android-r8-config.test.js` bu ayarları ve korunan secret/SHA-256 akışının dosyalarda kalmadığını/varlığını doğrular.
2. **Varlık optimizasyonu:** Android `res/` içindeki 26 PNG (518.732 B) aynı kaynak adlarıyla WebP'ye çevrilir (minSdk 23 WebP'yi destekler; `R.mipmap.ic_launcher` bildirim ikonu ve adaptive icon XML adları değişmez; beklenen tasarruf ~200–350 KB APK). Kök PWA ikonları (5 dosya, 373.437 B) PWA/iOS uyumluluğu için PNG adları korunarak kayıpsız/paletli yeniden sıkıştırılır (WebP'ye çevrilmez; `manifest.json` ve `index.html` değişmez). Katalog fontları (22 aile / 94 dosya, 4,15 MB) tümü kullanımda olduğu için çıkarılmaz; arayüz fontları 2 ailede kalır.
3. **`sw.js` ve build/test:** Yeni çalışma zamanı dosyası yok; `sw.js` `CACHE` revizyonu A+B sonrası bir sonraki `-pwaN` değerine yükseltilir (taban `eca1b6e`: `varak-v106-05-pwa2` → sonraki). PR #125'in Android WebView `skipWaiting`/yenileme akışı korunur. Fetch zaman aşımı `setTimeout`'u istek bitince `clearTimeout` ile temizlenir. `package.json` `test` betiğine 3 yeni test eklenir; yeni bağımlılık eklenmez. `npm run www` + `node scripts/check-pwa.js <taban>` + `npm test` + `npm run test:pwa` çalıştırılır. Yeni `tests/sw-cache.test.js` kabuk değişince önbellek revizyonunu ve zamanlayıcı temizliğini doğrular.
4. **Temizlik ve dokümanlar:** `README.md`/`PROJE_REHBERI.md` içindeki eski keystore önbellek anlatımı secret zorunluluğu + SHA-256 doğrulamasıyla düzeltilir; sürüm/PR listesi ve v106 TTS notları güncellenir; `docs/CIHAZ-TESTI.md` R8 köprü testleri + TTS + yeni durumlar için elle test senaryolarıyla tamamlanır. `docs/screenshots` ve `docs/superpowers/visuals` (11,9 MB, paket dışı) bu turda silinmez; istenirse ayrı bir doküman temizliği önerilir. `lucide-icons.js` kırpma koşullu adımdır.
5. **Regresyon testleri:** Mevcut 502 test korunur; `tests/upgrade-regression.test.js` yeni özellik/durum metinlerini, kalan log/emoji sayısını, ≤300 ms kuralını ve doküman tutarlılığını denetler; A/B kendi test dosyalarını günceller, C'nin yeni testleri A+B birleştikten sonra çalışır.

### Paket dosya sayıları

| Paket | Sorumlu | Dosya sayısı | PR #125'te değişen dosya |
|---|---|---:|---|
| Paket A — Çekirdek & Özellik | `bot:Pi` | 7 | `app.js` (1) |
| Paket B — Tasarım & Animasyon | `bot:Pi` | 10 | `style.css`, `index.html`, `tts.js`, `tests/a11y.test.js`, `tests/design-tokens.test.js`, `tests/tts-ui.test.js`, `tests/pwa.browser.js` (7) |
| Paket C — Hız, Temizlik & Test | `bot:Codex` | 41 (+3 koşullu) | `android/app/build.gradle`, `sw.js`, `package.json`, `README.md`, `PROJE_REHBERI.md`, `docs/CIHAZ-TESTI.md` (6) |
| **Toplam** | | **58 (+3 koşullu)** | 14 farklı dosya PR #125'te değişti; PR #125'in kalan 8 dosyasına paketler dokunmaz |

> Not: 2026-12-27 günü `bot:Opencode go` kullanılmayacak; kritik/R8/build işleri `bot:Codex`, diğer paketler `bot:Pi`.

---

## 4. Öncelik Sırası, Riskler ve Kalite Kapısı

### Öncelik sırası

1. **P0 — Taban doğrulama (tamamlandı):** PR #125 birleşti; `origin/main` `eca1b6e` (`v106.05`), `npm test` 502/502 yeşil, önbellek `varak-v106-05-pwa2`. Paket dalları bu commit üzerinden açılır; eski `34246b7` tabanlı varsa önce rebase edilir.
2. **P1 — Paket A ve Paket B (paralel başlayabilir):** Dosya kümeleri ayrık. A önce `app.js` log/temizlik + küçük düzeltmeleri, sonra 3 özelliği tamamlar; B önce süre/GPU/blur/emoji/tnum temizliğini, sonra durum arayüzlerini ve `docs/DESIGN.md`'yi tamamlar. Her paket kendi test dosyalarını günceller. A ve B birbirine yalnız B'nin işaretlemesi / A'nın `app.js` bağlantısı noktasında dokümanla bağlanır; dosya el değiştirmez.
3. **P2 — Paket C (entegrasyon):** A+B birleştikten sonra (veya A+B ile aynı entegrasyon dalında en son) R8/proguard, WebP, ikon sıkıştırma, `sw.js` önbellek revizyonu, `package.json`, doküman düzeltmeleri ve yeni regresyon testleri tamamlanır. PR doğrulaması `sw.js` revizyonunu taban commit'e göre denetler; bu yüzden A/B ayrı PR açacaksa `sw.js` yalnız C'de olduğundan **A ve B ayrı ayrı PR açmaz; Baş Müdür tek entegratör dalda A+B+C'yi birleştirir**.
4. **P3 — Kalite Kapısı ve sürüm:** Baş Müdür `npm test`, `npm run www`, `scripts/check-pwa.js`, `npm run test:pwa`, Android release R8 build ve cihaz testlerini doğrular; sürüm artışı gerekirse 4 nokta (`build.gradle` `versionName`, `app.js` `APP_VERSION`, `version.json`, `sw.js` `CACHE`) birlikte yapılır.

### Riskler

- **R8 + Capacitor/WebView yansıması (yüksek):** Yanlış/eğreti keep kuralları release APK'da `VarakNative` JS metotlarını, `VarakSecrets`/`TtsPlaybackBridge`, WorkManager işlerini, `TtsPlaybackService$ButtonReceiver`'ı veya Capacitor plugin sınıflarını sislendirebilir; debug'da çalışıp release'te kırılır. Azaltma: yukarıdaki keep kuralları, release build üzerinde cihaz testi (gizli bilgi kaydetme/okuma, TTS oynatma/kilit ekranı, paylaşım/kaydetme, güncelleme bildirimi, okuma hatırlatıcısı, `capturePage`), CI release çıktısında sınıf/metot adı doğrulaması. `minifyEnabled`/`shrinkResources` aynı anda açılır ve `android.yml`'ye (secret/SHA-256 akışına) dokunulmaz.
- **PR #125 sonrası koruma ve TTS (yüksek):** PR #125 birleşti (`eca1b6e`); 14 dosyada değişiklik bıraktı. Paketler bu tabandan çalışmalı; `#selBar`, `tts.js` hız paneli, Android WebView yenileme akışı ve `tests/app-update.test.js` korunmalı. `tts.js`'de Paket B yalnız hata/tekrar dene durumuna dokunur, hız/otomatik sayfa çevirme mantığına dokunulmaz. Paket C'nin R8 keep kuralları PR #125'in değiştirdiği `MainActivity`, `UpdateCheckWorker` ve `VarakNotifications` sınıflarını kapsar. Sürüm `106.05` → yeni sürüm eşitlemesi Baş Müdür'de kalır.
- **Önbellek revizyonu ve PR doğrulaması (orta):** A/B kabuk dosyalarını değiştirdiği için `sw.js` `CACHE` değişmeden PR doğrulaması düşer; tek dosya sahipliği gereği revizyon C'nin entegrasyon adımında yapılır. `npm run www` ve `check-pwa.js` sonrası test edilir.
- **Android WebP dönüşümü (düşük):** minSdk 23 WebP'yi destekler; adaptive icon/foreground ve `R.mipmap.ic_launcher` decode adımları cihazda doğrulanmalı. Kaynak adları değişmediği için manifest/XML güncellemesi gerekmez.
- **Özellik ve durum kapsamı (orta):** Yeni özellikler mevcut veri şemasını değiştirmez; toplu silme kapsam dışıdır. Durum ekranları eklerken iç içe kart, 44px altı hedef, düşük kontrast veya >300 ms animasyon oluşturulmamalı; `#mAsk`, E-Ink, `curl-gl.js`, katalog fontları ve `android.yml` regresyon testleriyle korunmalı.
- **`lucide-icons.js` kararı (düşük):** Kırpma yapılırsa `tests/ask-registry.test.js` ve sahip onayı gerekir; onay yoksa 524 KB olduğu gibi kalır.

### Kalite Kapısı — 5 madde kontrol listesi

1. **Derleme & test:** `npm test` (mevcut 502 + yeni testler) yeşil; `npm run www` sonrası `node scripts/check-pwa.js <taban>` başarılı; `npm run test:pwa` yeşil; Android release `assembleRelease` R8 açık ve hatasız (Baş Müdür/CI doğrulaması) — yerel keşifte Android build çalıştırılmadı.
2. **Boyut karşılaştırması:** Öncesi `www/` 6.772.231 B (6,46 MiB), kök ikonlar 373.437 B, Android res PNG 518.732 B; R8 APK öncesi/sonrası boyut CI artifact'ından yazılır; bağımlılık sayısı 2 runtime + 3 dev olarak korunur; conditional lucide yapılırsa kazancı ayrıca yazılır.
3. **AI Slop denetimi:** Çalışma zamanı UI emojileri 19 → 0 (korunan `✦`/ask ve E-Ink istisnaları hariç); canlı blur/cam 7 satır → 0; generic mor/indigo tonlar ve 4 renkli nav/5 marka gradyanı sadeleştirildi; `tabular-nums` eksikleri kapatıldı; iç içe kart yok; 9 temada WCAG AA ≥4.5:1, ≥11px, ≥44×44px testleri yeşil.
4. **Animasyon & akıcılık:** Tüm UI süre tokenları ve geçişleri ≤300 ms (`--dur-3 280`, `--dur-count 280`), `box-shadow`/`grid-template-rows`/`backdrop-filter` animasyonu yok, kalan animasyonlar transform/opacity; `prefers-reduced-motion` global + JS kapısı doğrulandı; `.spin`, korunan `#mAsk`, kullanıcı sayfa çevirme süresi ve 3B `curl-gl.js` DESIGN.md'de istisna olarak yazıldı.
5. **Değişiklik özeti:** En fazla 3 yeni özellik (okuma serisi/hedef, çoklu seçimle toplu durum, içindekilerde bölüm ilerlemesi) + silinen log/emoji/blur/gradyan/ölü kodlar + en az 2–3 manuel cihaz senaryosu: (a) R8 release APK'da gizli bilgi kaydet/oku, TTS başlat/duraklat/kilit ekranı ve paylaş/kaydet; (b) PWA çevrimdışı kurulum + yeni `sw.js` revizyonuyla yenileme; (c) yeni okuma serisi/çoklu seçim/TOC ilerlemesi ve boş/hata/tekrar dene durumları.

## Varak Dinle Aşama 1 (2026-12-27, dal `feat/varak-dinle-asama1`)

- Kitap seslendirme oynatıcısı, takip vurguları, dinleme istatistikleri, cihaz sesi ve Android oynatma servisi kaldırıldı; Gemini ses altyapısı ve "Örnek Dinle" korundu (`TtsSamplePlayer`).
- Eski yedeklerdeki dinleme alanları doğrulanmadan ve kullanılmadan kabul edilir.
- Ses önbelleğinin (`createTtsAudioCache`) şu an çalışma anında çağıranı yoktur; Aşama 2 için bırakıldı.
- Aşama 2 kodlanmadı.
