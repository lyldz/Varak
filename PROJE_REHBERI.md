# Varak — Proje Rehberi & Mimari Dokümantasyonu

> **Son Güncelleme:** 2026-12-01 • **Aktif Sürüm:** `v101.41` (`versionCode = GITHUB_RUN_NUMBER`) • **Ana Dal:** `main` • **Rolling Etiket:** `android-latest`

---

## 1. Proje Ne Yapar? (Gerçek Mimari & Çalışma Mantığı)

**Varak**, çevrimdışı öncelikli **Statik PWA (GitHub Pages) + Capacitor 7 Native Android** hibrit mimarisinde çalışan, `foliate-js` tabanlı, 2D Canvas ve WebGL 3D sayfa çevirme efektli modern bir e-kitap (EPUB) okuyucusudur.

### Temel Çalışma Mantığı
1. **Derleyicisiz Statik PWA + Capacitor 7 Kabuğu:**
   - Kök dizindeki dosyalar (`index.html`, `style.css`, `app.js`, `*.js`, `lib/foliate/`, `fonts/`) doğrudan GitHub Pages üzerinde statik PWA olarak çalışır.
   - Android derlemesi için `npm run www` (`scripts/build-www.js`) açık dosya listesini + `lib/` + `fonts/` klasörlerini `www/` altına kopyalar, `npm run sync` (`npx cap sync android`) bunları Android varlıklarına işler (`capacitor.config.json`: `androidScheme: "https"`, `CapacitorHttp: false`).
   - Service Worker (`sw.js`, `CACHE = 'varak-v101-41'`): uygulama kabuğunu (`SHELL`) ön belleğe alır; HTML/JS/CSS/JSON için *network-first*, diğer aynı kaynaklı varlıklar (ör. `fonts/catalog/*`) için *stale-while-revalidate* uygular; `/opds` ve `/kosync` isteklerini pas geçer.
2. **Çevrimdışı Depolama & Şifreli Gizli Bilgiler:**
   - **IndexedDB (`varak`, v2):** 5 depo: `books` (kitap üstverisi), `files` (EPUB ikili dosyaları), `saved` (yer imi/vurgular), `fonts` (kullanıcı yazı tipleri), `stats` (gün bazlı okuma istatistikleri).
   - **Merkezi Ayarlar (`settings-core.js`):** UMD modülü (`VarakSettings`) varsayılanları, sınır temizlemeyi (`sanitizePrefs`) ve sürüm geçişlerini (ör. kaldırılan `play3d` → `book2`) yönetir.
   - **AndroidKeyStore (`MainActivity.java`):** OPDS, KOSync ve BookOrbit kimlik bilgileri `AndroidKeyStore` içindeki `varak_conn_key` ile AES-256-GCM şifrelenerek `SharedPreferences("varak_secrets")` altında saklanır (`VarakNative.getSecrets()` / `setSecrets()`).
3. **Okuma, Türkçe Arama, Okuma Hızı & Sayfa Çevirme Motorları:**
   - `foliate-bridge.js` + `lib/foliate/`: EPUB görselleştirme, Türkçe duyarlı metin arama (`searchDocTr`, `toLocaleLowerCase('tr')` + yumuşak tire temizliği) ve okuma hızı için normalize metin çıkarımı (`buildPaceText`).
   - `pace-core.js` + `pace.js`: Sayfa geçişlerinden kitap bazlı WPM ölçer (`3–240 sn`, `60–900 WPM`, en az `120 sn` örneklem), 14 günlük ortalama okuma süresinden kalan süre ve tahmini bitiş tarihini (`eta`, `fmtDate`) hesaplar. Yazı boyutundan bağımsız 1800 karakterlik sabit sayfa numaralandırması kullanır.
   - `curl.js` (2D Canvas) & `curl-gl.js` (WebGL 3D): `book` (silindirik kıvrım), `book2` (Play Books tarzı parmak takipli kaydırma/çevirme) ve `book3` ("Kitap 3D" WebGL örgü, sürükleme açısına göre silindirik/konik bükülme ve dinamik gölge). Android API 26+ cihazlarda `VarakNative.capturePage` (`PixelCopy`) canlı WebView görüntüsünü yakalayıp doku olarak besler.
4. **Native Android Köprüsü (`VarakNative` — `MainActivity.java`, `VarakNotifications.java`, `UpdateCheckWorker.java`):**
   - Tam ekran (`hideSystemBars`, `SHORT_EDGES`, IME alt boşluğu), ses tuşlarıyla sayfa çevirme (`setVolKeys`), ekran parlaklığı (`setBrightness`), sistem paylaşımı, harici tarayıcı, MediaStore indirme (`Downloads/Varak/`).
   - `.epub` ve `.pdf` "Varak ile Aç / Paylaş" (`ACTION_VIEW` / `ACTION_SEND`) intent alıcısı (`cacheDir/incoming/`).
   - Uygulama içi APK güncelleyici + **Arka Plan Güncelleme Bildirimi**: `UpdateCheckWorker` (AndroidX WorkManager, 12 saatte bir, yalnızca internet varken) `version.json` kontrol eder; yeni sürüm varsa `VarakNotifications` üzerinden yeni saf beyaz `ic_stat_varak.xml` vektör ikonuyla sistem bildirimi gönderir, bildirime dokununca doğrudan güncelleme ekranı açılır; APK indirilirken canlı ilerleme bildirimi gösterir.
5. **Dış Entegrasyonlar & Yazı Tipleri:** OPDS, KOSync (KOReader/CrossPoint uyumlu), BookOrbit ve `pdf-epub` (tamamı kullanıcı tanımlı, kod içinde kişisel URL yok). 2 arayüz yazı tipi (`DM Sans`, `Fraunces`) + `fonts/catalog/` altında **22 gömülü çevrimdışı okuma yazı tipi** (varsayılan `Literata`) + 11 tema (`eink`, `cream`, `sepia`, `dark`, `black`, `auto` vb.).

---

## 2. Klasör ve Dosya Yapısı

### A. Web / PWA & Okuma Motoru
| Dosya / Klasör | Görev |
|---|---|
| `index.html`, `style.css` | Kütüphane, okuyucu arayüzü, diyaloglar ve 11 okuma teması. |
| `app.js` | Ana kontrolcü: IndexedDB, kütüphane, okuyucu, yer imi/vurgular, istatistikler, OPDS/KOSync/BookOrbit/`pdf-epub`, JSON yedekleme, bildirim ayarları ve güncelleyici (`APP_VERSION`). |
| `settings-core.js`, `pace-core.js`, `pace.js`, `md5.js` | Ayar şeması/migrasyonları, WPM & bitiş tarihi motoru, KOSync MD5 yardımcısı. |
| `foliate-bridge.js`, `lib/foliate/*` | Gömülü `foliate-js` EPUB motoru ve Türkçe arama/hız köprüsü. |
| `curl.js`, `curl-gl.js` | 2D Canvas (`book`, `book2`) ve WebGL 3D (`book3`) sayfa çevirme motorları. |
| `sw.js`, `manifest.json`, `version.json` | PWA Service Worker (`varak-v101-41`), manifest (`icon-maskable-512.png` dahil) ve sürüm denetim dosyası. |
| `icon.svg`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `icon-badge.png` | Konsept C (koyu espresso + fildişi/terakota yaprak-V) marka ikon seti ve bildirim rozeti. |
| `fonts/` & `fonts/catalog/` | UI yazı tipleri ve 22 çevrimdışı okuma yazı tipi (`fonts/catalog.css`). |

### B. Android (Capacitor 7), Testler & CI/CD
| Dosya / Klasör | Görev |
|---|---|
| `capacitor.config.json`, `package.json`, `scripts/build-www.js` | Capacitor 7 yapılandırması (`io.github.lyldz.varak`), npm betikleri (`test`, `www`, `sync`) ve `www/` paketleyici. |
| `android/app/build.gradle`, `android/variables.gradle` | SDK 23–35, JDK 21, `versionName "101.41"`, WorkManager 2.9.1, `.deneme` yan yana test build'i (`io.github.lyldz.varak.deneme`), release imzalama. |
| `android/app/src/main/AndroidManifest.xml` | `INTERNET`, `REQUEST_INSTALL_PACKAGES`, `POST_NOTIFICATIONS`, `.epub`/`.pdf` `VIEW`/`SEND` intent filtreleri ve `FileProvider`. |
| `android/app/src/main/java/io/github/lyldz/varak/` | `MainActivity.java` (`VarakNative` köprüsü), `VarakNotifications.java` (bildirim kanalları ve canlı indirme bildirimi), `UpdateCheckWorker.java` (WorkManager arka plan sürüm kontrolü). |
| `android/app/src/main/res/` | Konsept C Adaptive Icon (`ic_launcher_background.xml` radyal gradyan + `ic_launcher_foreground.png`), `drawable/ic_stat_varak.xml` (saf beyaz vektör bildirim & monochrome ikonu), yeni splash ekranları. |
| `tests/*.test.js` | Node yerleşik test paketi (`settings`, `settings-tam`, `curl`, `pace`, `curl-gl` — **35/35 OK**). |
| `.github/workflows/android.yml` | `main` ve `deneme/**` push'larında `npm test` + `npm run sync`; `main`'de imzalı release APK (`android-latest` release), `deneme/**`'de `.deneme` debug artifact üretir. |

---

## 3. Tamamlanan Özellikler & Yapılacak İşler

### Tamamlananlar
- [x] Çevrimdışı `foliate-js` EPUB okuyucu, 22 gömülü okuma yazı tipi + özel font içe aktarma, 11 tema ve kitap bazlı ayarlar.
- [x] Türkçe duyarlı arama, yer imi/vurgular, günlük okuma istatistikleri, WPM ölçümü ve tahmini bitiş tarihi (`pace-core.js`).
- [x] 2D Canvas (`book`, `book2`) ve WebGL 3D (`book3`) sayfa çevirme + Android `PixelCopy` ekran yakalama (`play3d` çakışması v101.40'ta kaldırıldı).
- [x] OPDS, KOSync, BookOrbit, `pdf-epub` entegrasyonu ve AndroidKeyStore AES-256-GCM kimlik bilgisi şifreleme.
- [x] `.epub`/`.pdf` sistemden açma, ses tuşuyla sayfa çevirme, JSON yedekleme, uygulama içi APK güncelleyici, `.deneme` test dalı ve 35/35 birim testi.
- [x] **v101.41:** Konsept C logo seti (PWA + Adaptive + Maskable + Splash) + `ic_stat_varak.xml` saf beyaz vektör bildirim ikonu, `POST_NOTIFICATIONS` + WorkManager arka plan güncelleme bildirimi + canlı APK indirme ilerleme bildirimi + CI `paths:` ve dinamik sürüm senkronu.

### Yarım Kalan / Yapılacak İşler
- [ ] **Faz 4 — Görsel & UX Cilaları:** Ana sayfa "Devam Et" kartı cilası, kapaksız EPUB'lar için tipografik cilt üreteci, E-Ink otomatik animasyon sadeleştirme.
- [ ] **Gerçek Cihaz 3D / E-Ink Doğrulaması:** Farklı Android WebView GPU'larında `book3` WebGL 3D geçiş performansı ve E-Paper cihaz testleri.

---

## 4. İleride Eklenecek Özellikler (Roadmap)
1. **v101.4x:** Görsel & UX cilaları (Faz 4) ve ek birim testleri.
2. **v101.5x:** Vurgu/not dışa aktarımı (Markdown) ve gelişmiş seri/raf filtreleme.
3. **v102.x:** Otomatik arka plan KOSync eşitleme ve tablet çift sayfa yerleşim iyileştirmeleri.

---

## 5. Dikkat Edilmesi Gereken Teknik Kısıtlar
- **3 Noktada Sürüm Eşitleme:** `android/app/build.gradle` (`versionName`), `app.js` (`APP_VERSION`) ve `version.json` (`version`, `apkUrl`, `notes`) her sürümde birlikte güncellenmelidir.
- **Yeni Dosyayı 3 Yere Kaydet:** Kök dizine eklenen her yeni JS/CSS/varlık dosyası **mutlaka** `scripts/build-www.js` (`files`), `sw.js` (`SHELL`) ve `.github/workflows/android.yml` (`paths`) listelerine eklenmelidir (`www/` gitignore'ludur).
- **Kişisel Sunucu URL'si Yasağı:** v101.37'de temizlendi; varsayılan OPDS/KOSync/BookOrbit/`pdf-epub` adresleri boş/kullanıcı tanımlı kalmalıdır.
- **3D/Curl Uyumluluğu:** `play3d` kaldırılmıştır; `settings-core.js` içindeki `play3d -> book2` geçişi ve kıvrım hareketi sırasındaki Foliate yatay kaydırma kilidi korunmalıdır.
- **Test & İmza:** Commit öncesi `npm test` (35/35) çalıştırılmalı; `curl.js`, `curl-gl.js`, `settings-core.js`, `pace-core.js` Node'da saf test edilebilir kalmalıdır. `ANDROID_KEYSTORE_B64` / `ANDROID_KEYSTORE_PASSWORD` (veya önbellekteki `varak-keystore-v1`) sürekliliği bozulmamalıdır.
