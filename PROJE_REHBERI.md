# Varak — Proje Rehberi & Mimari Dokümantasyonu

> **Son Güncelleme:** 2026-12-28 • **Sürüm:** `v108.08` (`versionCode = GITHUB_RUN_NUMBER`) • **Ana Dal:** `main` • **Rolling Etiket:** `android-latest`
> **Son Birleştirmeler:** PR #119–#138 • **Yedek:** `yedek-2026-12-28-v10801-oncesi`

---

## 1. Proje Ne Yapar? (Gerçek Mimari & Çalışma Mantığı)

**Varak**, çevrimdışı öncelikli **Statik PWA (GitHub Pages) + Capacitor 7 Native Android** hibrit mimarisinde çalışan, `foliate-js` tabanlı, 2D Canvas ve WebGL 3D sayfa çevirme efektli modern bir e-kitap (EPUB) okuyucusudur.

### Temel Çalışma Mantığı
1. **Derleyicisiz Statik PWA + Capacitor 7 Kabuğu:**
   - Kök dizindeki dosyalar (`index.html`, `style.css`, `app.js`, `*.js`, `lib/foliate/`, `fonts/`) doğrudan GitHub Pages üzerinde statik PWA olarak çalışır.
   - Android derlemesi için `npm run www` (`scripts/build-www.js`) açık dosya listesini + `lib/` + `fonts/` klasörlerini `www/` altına kopyalar, `npm run sync` (`npx cap sync android`) bunları Android varlıklarına işler (`capacitor.config.json`: `androidScheme: "https"`, `CapacitorHttp: false`).
   - Service Worker (`sw.js`, `CACHE = 'varak-v108-08-pwa3'`) kabuğu ve katalog fontlarını ağdan tek revizyon olarak kurar. Web PWA’da yeni worker, kurulum tamamlanıp eski worker'ı kullanan son sekme kapanınca etkinleşir. Kabuk kurulumu 60 saniye ile sınırlıdır. Etkin revizyonun dosyaları önbellekten gelir. Eksik bir girdi için ağ isteği, yanıt gövdesi dahil en fazla 3 saniye bekler. Android APK sürümü paket bilgisinden okunur. Android WebView'da kabuk kurulunca worker hemen etkinleşir ve eski Varak önbelleği silindiyse açık sayfayı yeniler.
2. **Çevrimdışı Depolama & Şifreli Gizli Bilgiler:**
   - **IndexedDB (`varak`, v6):** 9 depo: `books` (kitap üstverisi), `files` (EPUB ikili dosyaları), `saved` (yer imi/vurgular ve kaydedilen Varak'a sor notları), `fonts` (kullanıcı yazı tipleri), `stats` (gün bazlı okuma istatistikleri), `sessions` (oturum bazlı okuma kayıtları), `askThreads` (`bookId` indeksli kitap bazlı kalıcı Varak'a sor sohbet geçmişi; varsayılan JSON yedeğe girmez), `askCatalog` (`bookId` indeksli Varak'a sor katalog kayıtları) ve `listenThreads` (`bookId` indeksli Varak Dinle sohbet geçmişi; yedeğe girmez).
   - **Merkezi Ayarlar (`settings-core.js`):** UMD modülü (`VarakSettings`) varsayılanları, sınır temizlemeyi (`sanitizePrefs`) ve sürüm geçişlerini (ör. kaldırılan `play3d` → `book2`) yönetir.
   - **AndroidKeyStore (`MainActivity.java`):** OPDS, KOSync ve BookOrbit kimlik bilgileri `AndroidKeyStore` içindeki `varak_conn_key` ile AES-256-GCM şifrelenerek `SharedPreferences("varak_secrets")` altında saklanır (`VarakNative.getSecrets()` / `setSecrets()`).
3. **Okuma, Türkçe Arama, Okuma Hızı & Sayfa Çevirme Motorları:**
   - `foliate-bridge.js` + `lib/foliate/`: EPUB görselleştirme, Türkçe duyarlı metin arama (`searchDocTr`, `toLocaleLowerCase('tr')` + yumuşak tire temizliği) ve okuma hızı için normalize metin çıkarımı (`buildPaceText`).
   - `pace-core.js` + `pace.js`: Sayfa geçişlerinden kitap bazlı WPM ölçer (`3–240 sn`, `60–900 WPM`, en az `120 sn` örneklem), 14 günlük ortalama okuma süresinden kalan süre ve tahmini bitiş tarihini (`eta`, `fmtDate`) hesaplar. Yazı boyutundan bağımsız 1800 karakterlik sabit sayfa numaralandırması kullanır.
   - `curl.js` (2D Canvas) & `curl-gl.js` (WebGL 3D): `book` (silindirik kıvrım), `book2` (Play Books tarzı parmak takipli kaydırma/çevirme) ve `book3` ("Kitap 3D" WebGL örgü, sürükleme açısına göre silindirik/konik bükülme ve dinamik gölge). Android API 26+ cihazlarda `VarakNative.capturePage` (`PixelCopy`) canlı WebView görüntüsünü yakalayıp doku olarak besler.
4. **Native Android Köprüsü (`VarakNative` — `MainActivity.java`, `VarakNotifications.java`, `UpdateCheckWorker.java`):**
   - Tam ekran (`hideSystemBars`, `SHORT_EDGES`, IME alt boşluğu), ekran parlaklığı (`setBrightness`), sistem paylaşımı, harici tarayıcı ve MediaStore indirme (`Downloads/Varak/`). Yan tuşlar Android’in ses denetimine bırakılır.
   - `.epub` ve `.pdf` "Varak ile Aç / Paylaş" (`ACTION_VIEW` / `ACTION_SEND`) intent alıcısı (`cacheDir/incoming/`).
   - Uygulama içi APK güncelleyici + **Arka Plan Güncelleme Bildirimi**: `UpdateCheckWorker` (AndroidX WorkManager, 12 saatte bir, yalnızca internet varken) `version.json` kontrol eder; yeni sürüm varsa `VarakNotifications` üzerinden yeni saf beyaz `ic_stat_varak.xml` vektör ikonuyla sistem bildirimi gönderir, bildirime dokununca doğrudan güncelleme ekranı açılır; APK indirilirken canlı ilerleme bildirimi gösterir.
5. **Dış Entegrasyonlar & Yazı Tipleri:** OPDS, KOSync (KOReader/CrossPoint uyumlu), BookOrbit ve `pdf-epub` (tamamı kullanıcı tanımlı, kod içinde kişisel URL yok). 2 arayüz yazı tipi (`DM Sans`, `Fraunces`) + `fonts/catalog/` altında **22 gömülü çevrimdışı okuma yazı tipi** (varsayılan `Literata`) + 9 aktif tema (`cream`, `white`, `sepia`, `sage`, `sky`, `dark`, `navy`, `forest`, `black`) ve sistemi izleyen `auto`; `eink` teması pasiftir (`EINK_THEME_ENABLED = false`).

---

## 2. Klasör ve Dosya Yapısı

### A. Web / PWA & Okuma Motoru
| Dosya / Klasör | Görev |
|---|---|
| `index.html`, `style.css` | Kütüphane, okuyucu arayüzü, diyaloglar ve okuma temaları (9 aktif + `auto` + pasif `eink`; bkz. `docs/DESIGN.md`). |
| `app.js` | Ana kontrolcü: IndexedDB, kütüphane, okuyucu, yer imi/vurgular, istatistikler, OPDS/KOSync/BookOrbit/`pdf-epub`, JSON yedekleme, bildirim ayarları ve güncelleyici (`APP_VERSION`). |
| `settings-core.js`, `shelf-core.js`, `pace-core.js`, `pace.js`, `timeline-core.js`, `jump-core.js`, `scrub-core.js`, `md5.js` | Ayar şeması/migrasyonları, raf filtre/sıralama, WPM & bitiş tarihi, zaman çizelgesi (birleştirme/tekilleştirme/kilometre taşı/boşluk), atlama koruması, alt çubuk önizleme/yapışma, KOSync MD5 yardımcısı. |
| `sync-core.js`, `backup-core.js` | Eşitleme güvenliği (konum kararı, kalıcı gönderim kuyruğu, not sayfalama, CFI'siz vurguyu metinden bulma) ve güvenli yedek geri yükleme; test: `tests/sync-safety.test.js`, `tests/backup.test.js`. |
| `reader-session.js` | Açık kitabın oturum kapsamı (`VarakReaderSession`): kitap kapanınca/değişince bekleyen işler iptal edilir, kaynaklar bırakılır; test: `tests/reader-session.test.js`. |
| `data-wipe-core.js`, `wipe.html`, `wipe.js` | "Tüm verimi sil": uygulama kodunun çalışmadığı ayrı sayfada güvenli depo, hatırlatıcı, IndexedDB `varak` ve `varak.*` anahtarlarını siler; test: `tests/data-safety.test.js`. |
| `toc-core.js` | Kitabın içindekiler ağacını gösterim sırası ve derinliği korunarak düzleştirir. |
| `pdf-jobs-core.js`, `file-import-core.js`, `sw-guard-core.js`, `paper-ink-core.js` | PDF iş takibi; EPUB/PDF dosyalarını sınıflandırma ve sıralı PDF kuyruğu; `foliate-js/paginator.js` yükleme yarışı filtresi ve PWA kapanış konum devri doğrulaması; opsiyonel kâğıt/mürekkep dokuları (`Inks.kt`/`PaperInk.kt` esinli). |
| `legibility.js` | Kitap bölümlerinde çok ince veya ana metnin %80'inden küçük yazıları düzeltir; dipnot işaretlerini, üst/alt simgeleri ve görselleri korur. Okuyucu ayarları değişince düzeltmeler yeniden hesaplanabilir veya kapatılabilir. |
| `foliate-bridge.js`, `lib/foliate/*` | Gömülü `foliate-js` EPUB motoru ve Türkçe arama/hız köprüsü. |
| `ask-core.js`, `ask.js` | "Varak'a sor": okunan yere kadarki metinle Gemini'ye soru; saf mantık `ask-core.js` (testli), arayüz `ask.js`. Tasarım: `docs/superpowers/specs/2026-12-12-kitaba-sor-design.md`. |
| `listen-core.js`, `listen-live-core.js`, `listen-io.js`, `listen-live.js`, `listen.js`, `listen.css` | "Varak Dinle": kitap Anlatıcısı veya okunan yere kadar görünen en çok 6 kişiyle çift modlu sesli/yazılı sohbet; varsayılan Ekonomik mod (`ListenMicBridge` + `TtsSamplePlayer`) ve isteğe bağlı Gemini Live API Canlı mod (`VarakListenLive` + 16K spoilersız bağlam + 40 sn sessizlik uykusu + tek satır canlı süre/maliyet/aşama çubuğu) + `listenThreads` (IndexedDB v6) kalıcı sohbet geçmişi. |
| `motion.js`, `confirm-undo-core.js` | Ortak hareket yardımcıları (anahtarlı güncelleme, FLIP, kayan sekme göstergesi, sayı/çubuk animasyonu) ve uygulama içi onay sheet'i (`#mConfirm` / `askConfirm`) ile 5 sn "Geri al" kuyruğu (`VarakConfirmUndo`); test: `tests/motion.test.js`, `tests/confirm-undo.test.js`. |
| `sample-book-core.js`, `assets/sample-tr.epub` | İlk açılışta boş kitaplıkta `"Örnek kitapla dene"` akışı, özgün telifsiz Türkçe örnek EPUB (`Kâğıdın Sessizliği`, `< 30 KB`), `"Örnek"` etiketi, kalıcı silmede `varak.sampleDismissed` kaydı ve KOSync/BookOrbit yalıtımı; test: `tests/sample-book.test.js`. |
| `curl.js`, `curl-gl.js` | 2D Canvas (`book`, `book2`) ve WebGL 3D (`book3`) sayfa çevirme motorları. |
| `sw.js`, `manifest.json`, `version.json` | PWA Service Worker (`varak-v108-08-pwa3`), manifest (`icon-maskable-512.png` dahil) ve sürüm denetim dosyası. |
| `icon.svg`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `icon-badge.png` | Konsept C (koyu espresso + fildişi/terakota yaprak-V) marka ikon seti ve bildirim rozeti. |
| `fonts/` & `fonts/catalog/` | UI yazı tipleri ve 22 çevrimdışı okuma yazı tipi (`fonts/catalog.css`). |

### B. Android (Capacitor 7), Testler & CI/CD
| Dosya / Klasör | Görev |
|---|---|
| `capacitor.config.json`, `package.json`, `scripts/build-www.js` | Capacitor 7 yapılandırması (`io.github.lyldz.varak`), npm betikleri (`test`, `test:pwa`, `www`, `sync`) ve `www/` paketleyici. |
| `android/app/build.gradle`, `android/app/proguard-rules.pro`, `android/variables.gradle` | SDK 23–35, JDK 21, `versionName "108.08"`, WorkManager 2.9.1, `.deneme` yan yana test build'i (`io.github.lyldz.varak.deneme`), release imzalama, R8 ve kaynak küçültme (sıfır ek harici ağ kütüphanesi). |
| `android/app/src/main/AndroidManifest.xml` | `INTERNET`, `REQUEST_INSTALL_PACKAGES`, `POST_NOTIFICATIONS`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `VIBRATE`, `.epub`/`.pdf` `VIEW`/`SEND` intent filtreleri ve `FileProvider`. |
| `android/app/src/main/java/io/github/lyldz/varak/` | `MainActivity` (`VarakNative`, `VarakSecrets`, `VarakTtsNative`, `VarakListenMic`, `VarakListenLive` WebView giriş noktaları), `TtsSamplePlayer` (geçici ses odaklı Gemini WAV oynatıcı), `ListenMicBridge` (`tr-TR` Android konuşma tanıma köprüsü), `ListenLiveBridge` & `LiteWebSocket` (sıfır bağımlılıklı saf Java RFC 6455 TLS WebSocket + `AudioRecord` AEC/NS + 24 kHz `AudioTrack` canlı ses köprüsü), `VarakNotifications` (bildirimler), `UpdateCheckWorker` ve `ReadingReminderWorker` (WorkManager işleri). |
| `android/app/src/main/res/` | Konsept C Adaptive Icon (`ic_launcher_background.xml` radyal gradyan ve `ic_launcher_foreground.webp`), `drawable/ic_stat_varak.xml` (beyaz vektör bildirim ve monochrome ikonu), kayıpsız WebP açılış görselleri. |
| `tests/*.test.js` | Node yerleşik test paketi; `npm test` ayarlar, raf, sayfa efektleri, konum koruma, kitapla soru-cevap, PDF işleri, dosya içe aktarma ve diğer saf modülleri çalıştırır. `npm run test:pwa` (`tests/pwa.browser.js`, Playwright Chromium) PWA geçişi ve çevrimdışı açılışı ayrıca sınar; `npm test` içinde değildir. |
| `.github/workflows/pr-validation.yml` | `main` hedefli PR’larda `npm ci` → `npm test` → `npm run www` → `scripts/check-pwa.js` (kök/www varlık ve sürüm kontrolü) → `npm run test:pwa`. İmza anahtarı kullanmaz, APK üretmez. |
| `.github/workflows/android.yml` | Kapsam içindeki `main` ve `deneme/**` push'larında `npm test` + `npm run sync`; `main`'de imzalı release APK (`android-latest` release), `deneme/**`'de `.deneme` debug artifact üretir. |

---

## 3. Tamamlanan Özellikler & Yapılacak İşler

### Tamamlananlar
- [x] Çevrimdışı `foliate-js` EPUB okuyucu, 22 gömülü okuma yazı tipi + özel font içe aktarma, 11 tema ve kitap bazlı ayarlar.
- [x] Türkçe duyarlı arama, yer imi/vurgular, günlük okuma istatistikleri, WPM ölçümü ve tahmini bitiş tarihi (`pace-core.js`).
- [x] Alt çubukta bölüm sınırları ve yer imi işaretleri; sürükleyerek sayfa önizleme ve konuma gitme. Eşitlenen yer imleri açık kitapta güncellenir.
- [x] 2D Canvas (`book`, `book2`) ve WebGL 3D (`book3`) sayfa çevirme + Android `PixelCopy` ekran yakalama (`play3d` çakışması v101.40'ta kaldırıldı).
- [x] OPDS, KOSync, BookOrbit, `pdf-epub` entegrasyonu ve AndroidKeyStore AES-256-GCM kimlik bilgisi şifreleme.
- [x] `.epub`/`.pdf` sistemden açma, birden fazla EPUB/PDF içe aktarma, sıralı PDF işleme ve dosya bazlı sonuç bildirimi.
- [x] JSON yedekleme, uygulama içi APK güncelleyici, `.deneme` test dalı ve `npm test` test paketi.
- [x] **v101.41:** Konsept C logo seti (PWA + Adaptive + Maskable + Splash) + `ic_stat_varak.xml` saf beyaz vektör bildirim ikonu, `POST_NOTIFICATIONS` + WorkManager arka plan güncelleme bildirimi + canlı APK indirme ilerleme bildirimi + CI `paths:` ve dinamik sürüm senkronu + Faz 4 görsel cilaları (klasik tipografik kapaksız ciltler, Devam Et kapak derinliği, yeni boş kütüphane kartı, E-Ink otomatik animasyon/gölge kapatma).

### Açık İşler
- Yeni özellik istekleri ve durumları [GitHub Issues](https://github.com/lyldz/Varak/issues) üzerinden izlenir. Markdown dışa aktarma ve raf/seri filtreleme mevcut özelliklerdir; eski planlarda tamamlanmamış gösterilmemelidir.
- `Varak'a sor` aktarım kapsamı kullanıcı üründe okunan-kısım davranışını deneyene kadar beklemede; bu akış için kod/UI değişikliği yapılmamalıdır.

---

## 4. Yol Haritası
Özellik istekleri, bekleyen kararlar ve öneriler canlı durumlarıyla [GitHub Issues](https://github.com/lyldz/Varak/issues) üzerinde tutulur. Bu dosyada ikinci, elle kopyalanan bir backlog tutulmaz.

---

## 5. Dikkat Edilmesi Gereken Teknik Kısıtlar
- **4 Noktada Sürüm Eşitleme:** `android/app/build.gradle` (`versionName`), `app.js` (`APP_VERSION`), `version.json` (`version`, `apkUrl`, `notes`) ve `sw.js` (`CACHE`) her sürümde birlikte güncellenmelidir. Aynı ürün sürümünde PWA kabuğu veya worker değişirse `-pwaN` revizyonunu artır. PR doğrulaması, kabuk değiştiğinde önbellek adını taban commit ile karşılaştırır.
- **Yeni Dosyayı 3 Yere Kaydet:** Kök dizine eklenen her yeni JS/CSS/varlık dosyası **mutlaka** `scripts/build-www.js` (`files`), `sw.js` (`SHELL`) ve `.github/workflows/android.yml` (`paths`) listelerine eklenmelidir (`www/` gitignore'ludur).
- **Kişisel Sunucu URL'si Yasağı:** v101.37'de temizlendi; varsayılan OPDS/KOSync/BookOrbit/`pdf-epub` adresleri boş/kullanıcı tanımlı kalmalıdır.
- **3D/Curl Uyumluluğu:** `play3d` kaldırılmıştır; `settings-core.js` içindeki `play3d -> book2` geçişi ve kıvrım hareketi sırasındaki Foliate yatay kaydırma kilidi korunmalıdır.
- **Test ve imza.** `npm test`, R8 yapılandırmasını, imza akışını ve Service Worker yaşam döngüsünü de sınar. `android.yml` hem `ANDROID_KEYSTORE_B64` hem `ANDROID_KEYSTORE_PASSWORD` GitHub secret'ını gerektirir. `varak` alias'ından çıkarılan sertifikanın SHA-256 parmak izi doğrulanınca CI imza ayarlarını yazar. Eksik secret veya eşleşmeyen sertifika iş akışını durdurur. İmzalı release APK doğrulama adımları `docs/CIHAZ-TESTI.md` içindedir.

### KOSync arka plan kapsamı
- Otomatik eşitleme açıkken konum değişiklikleri gecikmeli gönderilir; uygulama gizlenirken konum kaydı ve gönderim denenir, geri görünürken sunucu konumu sorgulanır. `pagehide` sırasında ayardan bağımsız gönderim de denenir. Service Worker varsa konum ve uygun KOSync isteği ona devredilir; yoksa `keepalive` isteği denenir.
- Bunlar en iyi çaba denemeleridir: yaşam döngüsü olayı, Service Worker veya ağ isteğinin süreç kapatıldıktan sonra tamamlanması garanti değildir. Konum gönderimi kuyruğa girmez (sonraki eşitlemede karar yeniden verilir); not, yer imi ve oturum gönderimleri kalıcı kuyruktadır (aşağıda). Mevcut Android WorkManager işi yalnızca sürüm kontrolü içindir; KOSync için OS arka plan işi değildir.
- Gerçek arka plan eşitlemesi ayrı bir iş olarak tanımlanmadan önce hedef platformlar, teslim/yeniden deneme beklentisi ve zorla durdurma sınırları; kalıcı kuyruk ve güvenli kimlik bilgisi erişimi; bağlantı, pil/veri koşulları ve cihazlar arası konum çakışmaları kararlaştırılmalıdır. Android WorkManager seçilse bile çalıştırma zamanı OS koşullarına bağlıdır ve anlık teslim garantisi vermez. Çevrimdışı, süreç sonlanması, kimlik bilgisi değişimi ve çakışan cihazlar cihaz üzerinde ayrıca doğrulanmalıdır.

---

## 6. Son Oturum Notları

### v108.01 Kararlılık, sınır güvenliği ve PBT/Tear test paketi (#138)

- **Eşitleme, oturum ve yedek düzeltmeleri (`sync-core.js`, `reader-session.js`, `backup-core.js`):** `createQueue().flush` içinde `busy` durumu senkron `finally` ile yönetilerek aynı tick'teki gönderimlerin kaçırılması önlendi; `reader.create` `null` döndüğünde aktif oturum temizleniyor ve `session.ready` yalnız açılış/geri yükleme tamamlanınca `true` oluyor; `attachFile` konumu olan kayıtların yüzde/CFI bilgilerini koruyor, `stats.day` gerçek takvim günü doğrulaması ve `report.noFile` tekilleştirmesi eklendi; `syncAll` hata sayımı örnek kitapları dışlıyor, `mergeRemote` yerel `mark`/`ask` kayıtlarını sunucu vurgusuyla ezmiyor.
- **Sınır sözleşmeleri (`listen-live-core.js`, `listen-live.js`, `timeline-core.js`, `settings-core.js`):** `buildLiveContext` negatif/sonlu olmayan `readLen` değerlerini fail-safe `0`'a kapatır; `listen-live.js` senkron iptal durumunda köprü bağlantısı açmaz; zaman çizelgesi boşluk biçimlendirmesindeki taşmalar ve `sanitizePrefs` içinde `-0` sızıntısı ile geçersiz `readingReminderTime`/`readingReminderDays` girdileri giderildi.
- **Test altyapısı:** `@anomaly/tear` tabanlı 4 PBT dosyası (`tests/*.pbt.test.mjs`, `npm test` içinde) ve 2 model tabanlı Tear testi (`tests/reader-session.tear.ts`, `tests/sync-queue.tear.ts`, `npm run test:tear`) eklendi.

### v108.00 Varak Dinle Canlı Mod (Gemini Live API, çift konuşma modu, sıfır ek bağımlılık)

- **Çift Konuşma Modu (`settings-core.js`, `app.js`, `index.html`, `listen.css`, `listen.js`):** Varsayılan `listenMode: 'economic'` korunarak `#listenMenu` içine "Konuşma modu" (`Ekonomik` / `Canlı`) seçici eklendi. Canlı Mod açıkken `#listenLiveBar` tek satırda `tabular-nums` ile anlık süre/maliyet/aşama bilgisini (`Bağlanıyor (tls/setup) · 00:02 · ~$0,00` → `Canlı · 01:42 · ~$0,04`) veya kısa güvenli hata kodunu gösterir; hata/kota durumunda tek dokunuşla Ekonomik moda geçiş sunulur.
- **Saf Mantık ve Köprü (`listen-live-core.js`, `listen-live.js`):** Katı `readLen` spoiler kilidiyle 16.000 karakterlik kitap bağlamı (`buildLiveContext`), Anlatıcı 3. şahıs / karakter 1. şahıs canlı sistem talimatı (`buildLiveSystemPrompt`), `BidiGenerateContent` `setup` üretimi (`models/gemini-live-1` birincil + `gemini-3.1-flash-live-preview` / `gemini-2.5-flash-native-audio-preview-12-2025` yedek sırası), 8 dk oturum tazeleme özeti, 40 sn sessizlik uykusu ve 15 sn JS emniyet zaman aşımı eklendi.
- **Sıfır Bağımlılıklı Android Native Canlı Ses & WebSocket (`LiteWebSocket.java`, `ListenLiveBridge.java`, `MainActivity.java`, `AndroidManifest.xml`):**
  - `android/app/build.gradle` `dependencies` bloğuna tek satır eklemeden saf Java RFC 6455 `SSLSocket` TLS WebSocket istemcisi (`LiteWebSocket`) yazıldı: tüm ağ I/O arka plan thread'lerindedir (`varak-live-ws-rx` / `varak-live-ws-tx`), hem TEXT (opcode 1) hem Gemini Live API'nin JSON yanıtlarında kullandığı BINARY (opcode 2) tek/parçalı çerçeveleri UTF-8 olarak çözümler, 10 sn connect/handshake timeout ve anahtar/URL sızdırmayan aşama/hata sınıflandırması sunar.
  - `ListenLiveBridge`: `AudioRecord(VOICE_COMMUNICATION, 16 kHz)` + donanım `AcousticEchoCanceler`/`NoiseSuppressor`, `AudioTrack(USAGE_VOICE_COMMUNICATION, 24 kHz)`, `<50 ms` barge-in flush, kulaklık yoksa hoparlör yönlendirmesi + garantili `MODE_NORMAL` temizliği, doğrudan `AndroidKeyStore` 1→2 anahtar failover'ı, 12 sn `setupComplete` timeout, `1007`/`1008` otomatik model fallback, 40 sn sessizlik uykusu ve `speakingStart` ilk PCM parçasıyla tekil titreşim tetikleme.
- **Testler:** `tests/listen-live-core.test.js` (Node) ve `LiteWebSocketTest.java` (12 JUnit testi — RFC 6455, opcode 2 binary, yerel `ServerSocket` uçtan uca `setupComplete`/1008, anahtar sızıntısı koruması) eklendi.

### v107.05 Köprü kayıt sırası, View.performHapticFeedback titreşimi ve tek satır teşhis

- **`MainActivity.java`:** `BridgeActivity.load()` geçersiz kılınarak `installNativeBridge(findViewById(com.getcapacitor.android.R.id.webview))` çağrısı `super.load()` (`Bridge.<init> -> loadWebView() -> webView.loadUrl(appUrl)`) **öncesine** taşındı; böylece `WebViewCompat.addWebMessageListener` (`VarakSecrets`, `VarakTtsNative`, `VarakListenMic`), `SUBFRAME_GUARD_JS` ve `VarakNative` ilk belgede enjekte edilir. `bridgedWebView` idempotency koruması ve mevcut `origin`/ana çerçeve kontrolleri korundu; `buildTrustedOrigins()` `super.load()` öncesinde `CapConfig.loadDefault(this)` ile güvenilen yerel kökeni hesaplar.
- **`TtsSamplePlayer.java` (`op: 'haptic'`):** `Vibrator`/`VibrationAttributes` kaldırıldı; görünür/bağlı `WebView` üzerinde UI thread'de `View.performHapticFeedback(...)` (`Build.VERSION_CODES.R` API 30+ `CONFIRM`, API < 30 `VIRTUAL_KEY`) yürütülür, gerçek boolean dönüşü `ok` olarak ve kısa ASCII tanı alanlarıyla (`source: 'view'|'none'`, `reason: 'ok'|'view_false'|'no_view'|'err'`) döndürülür; kullanıcı sistem dokunsal ayarına saygı gereği otomatik `USAGE_MEDIA`/`NOTIFICATION`/`ALARM` yedeği kullanılmaz.
- **`listen-io.js`, `listen.js`, `index.html`, `listen.css`:** `getHapticDiag()` ve `#listenMenu` içinde Titreşim satırının hemen altında tek satırlık sade `#listenHapticDiag` teşhis notu eklendi (`Durum: hazır · Köprü: bağlı` / `Köprü: yok · Web`, `Son: gönderildi (uygulama)`, `Son: sistem engelledi`, `Son: köprü yok (web)`, `Son: hata (<code>)`).

### v107.04 Varak Dinle titreşim düzeltmesi (Android 13–15 & HyperOS) ve okuyucu üst çubuk sadeleştirmesi

- **`TtsSamplePlayer.java` (`op: 'haptic'`):** API 33+ cihazlarda tek argümanlı (`USAGE_UNKNOWN`) çağrı ve API 29+ cihazlarda `createOneShot` yolunu gölgeleyen koşulsuz `EFFECT_HEAVY_CLICK` kaldırıldı. API 26+ için `VibrationEffect.createOneShot(45L, amp)` (`hasAmplitudeControl() ? 220 : DEFAULT_AMPLITUDE`), API 33+ için `VibrationAttributes.USAGE_MEDIA` (`AudioAttributes.USAGE_MEDIA` yedeğiyle), API 26–32 için `AudioAttributes.USAGE_MEDIA`, API 23–25 için `vibrate(45L, HAPTIC_AUDIO_ATTRIBUTES)` ve `VibratorManager` → `VIBRATOR_SERVICE` düşüşü eklendi.
- **`listen-io.js` & `listen.js`:** `triggerHaptic()` artık native `ok: false`/hata dönüşünü yutmak yerine sessizce `navigator.vibrate(45)` web yedeğini dener; `#listenMenu` içindeki **"Titreşim"** anahtarı kapalıdan açığa alındığında anında 1 kez test titreşimi verir (kapatırken ve ilk açılışta titremez).
- **Okuyucu üst çubuk sadeleştirmesi (`index.html`, `style.css`, `app.js`):** `#readerDock` tüm ekran boyutlarında ve temalarda (mobil, masaüstü, yatay, E-Ink) `#bar` ile birebir aynı koşullarda göründüğünden üst çubukta yinelenen `#btnAa`, `#btnMark` ve `#btnMore` kaldırıldı; üst çubukta yalnız `#btnBackHome` (`<`) ve kitap adı/yazarı (`#barMid`) kaldı, tüm eylemler alt hızlı erişim çubuğundan (`#dockMark`, `#dockAa`, `#dockMore`) eksiksiz çalışmaya devam eder.

### v107.03 Varak Dinle titreşim, temiz açılış ve eller serbest küre

- **Anlık dokunsal titreşim (`AndroidManifest.xml`, `TtsSamplePlayer.java`, `listen-io.js`, `listen.js`):** `VIBRATE` normal izni ve `TtsSamplePlayer` içinde ayrı `op: 'haptic'` komutu (`VibratorManager` API 31+ / `EFFECT_HEAVY_CLICK` API 29+ / `createOneShot(30, 160)` API 26–28 / `vibrate(30)` API 23–25; Web PWA `navigator.vibrate(30)` yedeği) eklendi. Yalnızca `speakReply()` asıl cevabının ilk ses parçası (`onChunk`, `index === 0`) gerçekten çalmaya başladığında 1 kez tetiklenir; ara tepki (`playFiller`), karşılama (`speakGreeting`), sonraki parçalar ve Atölye → Örnek Dinle titremez. `#listenMenu` içine **"Titreşim"** (`listenHaptic`, varsayılan açık) eklendi.
- **Her açılışta temiz ekran + geçmiş koruması (`listen-core.js`, `listen.js`):** `open()` her açılışta temiz soru ekranıyla (`state.turns = []`) ve benzersiz oturum kimliğiyle (`createSessionThreadId`: `bookId|who|<ts>-<seq>`) başlar; `persistThread()` boş kayıt yazmaz, oturum içi kişi geçişlerinde `sessionThreads` ile o oturumdaki konuşmalar korunur, tüm eski kayıtlar (eski `bookId|who` dahil) IndexedDB şeması değişmeden Yazılı mod → Geçmiş'te kalır.
- **Eller serbest mod ve tıklanabilir küre (`index.html`, `listen.css`, `listen.js`, `settings-core.js`, `app.js`):** Alt geniş `#listenMic` tuşu kaldırıldı; `#listenOrb` erişilebilir `<button>` oldu (`aria-label` duruma göre dinamik) ve `#listenMenu` içine **"Otomatik dinleme"** (`listenAutoListen`, varsayılan açık) eklendi. Karşılama ve asıl cevap sesi bitiminden ~300 ms sonra otomatik dinleme başlar; manuel susturmada tetiklenmez, 7 sn sessizlikte `idle` kalır, menü/kişiler/yazılı mod/sorular/arka plan/kapanışta zamanlayıcı ve mikrofon anında iptal edilir.

### v107.02 Varak Dinle hibrit ses algılama ve karşılama düzeltmesi

- `ListenMicBridge.java` çift modlu hibrit yapıya geçirildi: `audio` modunda 16 kHz mono WAV `AudioRecord` (`VOICE_RECOGNITION` / `MIC`), 240 ms ortam gürültü kalibrasyonlu uyarlanabilir RMS VAD, 400 ms pre-roll halka tamponu, ~1,3 sn sessizlikte otomatik durdurma, ~7 sn konuşmasız zaman aşımı, 30 sn tavan ve canlı `rms` olayları; `device` modunda `EXTRA_MAX_RESULTS = 5`, sessizlik eşikleri, API 33+ `EXTRA_BIASING_STRINGS`, tüm aday/güven listesi ve `onRmsChanged`. `MainActivity.java` mikrofon başlarken `ttsSample.stop()` ile geçici ses odağını kesin bırakır.
- `listen-io.js` mevcut `VarakTts.getKeys()` (1→2 anahtar otomatik yedeklemeli) üzerinden doğrudan `generativelanguage.googleapis.com` (`gemini-3.5-flash-lite`) ile Türkçe bağlamsal `audio/wav` diktesi yapar; çevrimdışı/anahtarsız/hata durumunda telefon mikrofonuna düşer, web'de `maxAlternatives = 5` ile en iyi adayı seçer.
- `listen-core.js` `greetingText()` 200 karakter sert kesmesi yerine cümle/kelime sınırı gözeten `trimSentence(..., 280)` kullanır, `buildCastPrompt` içine 160 karakterlik karşılama ipucu, `pickCast`/`writeCastCache` içine `aliases` korunumu, `buildChatPrompt` içine aktif kişi listesi, `buildSttHints` ve `pickBestTranscript` eklendi.
- `settings-core.js`, `app.js`, `index.html`, `listen.css`, `listen.js`: `listenSttMode` (`auto`/`device`) ayarı `#listenMenu` altına ("Ses algılama": Akıllı (Gemini) / Telefon), canlı `--mic-level` küre tepkisi (`prefers-reduced-motion` uyumlu) ve iptal edilebilir `"Çözümleniyor…"` durumu eklendi.

### v107.01 Varak Dinle hazır soru kararlılığı

- Karakter modunda hazır soru üretimi 5 adaya çıkarıldı, `MAX_QUESTION` 140'a yükseltildi, `parseQuestions` düz dizi / farklı anahtar / tırnaklı bitiş / kesilme (`…`) ve satır bazlı son çare ile esnekleştirildi, JSON'a özel `systemInstruction` + `thinking: 'MINIMAL'` eklendi.
- `selectWho()` içindeki çift `fetchQuestions` çağrısı tekilleştirildi, `cast` yanıtından gelen `qs` soruları sıfır-API yedeği olarak bağlandı ve `loadQuestionsFor` güvenli Türkçe hata mesajını gösterecek şekilde güncellendi.

### v107.00 Varak Dinle

- **Sesli okuma temizliği (Aşama 1):** Kitabı baştan sona okuyan oynatıcı, takip vurguları, "Dinle" seçim düğmesi, dinleme istatistikleri, cihaz sesi ve arka plan oynatma servisi kaldırıldı. Atölye'deki Gemini anahtar/ses ayarları ve "Örnek Dinle" duruyor. Aşağıdaki v106 sesli okuma notları geçmişi anlatır.
- **Varak Dinle (Aşama 2 + saha iyileştirmeleri):** Okuyucu alt çubuğuna `#footListen` kulaklık düğmesi ve tam ekran `#mListen` Varak Dinle yüzeyi (`listen-core.js`, `listen-io.js`, `listen.js`, `listen.css`) eklendi. Anlatıcı (katı 3. şahıs + 2. tekil şahıs soru filtresi) ve okunan metinde geçen en çok 6 karakterle (14 Kadın / 16 Erkek resmi Gemini ses eşlemesi, ilerlemede otomatik yenilenen ve elle "Yenile" düğmeli kişi listesi) spoiler korumalı (`n = readLen`) sesli/yazılı sohbet, tek-dokunuş otomatik sessizlik algılayan mikrofon (`ListenMicBridge`, `tr-TR`), `TtsSamplePlayer` geçici ses odağı (`AUDIOFOCUS_GAIN_TRANSIENT`), tekrarsız sesli ara tepkiler (350 ms hızlı yanıt eşiği), başa sarmayan canlı metin vurgusu, ileri atlama onayı (`Buradan devam et` / `Kayıtlı yerde kal`, kalıcı `varak.listenRead.<bookId>`), IndexedDB v6 `listenThreads` deposu (yedeğe girmez) ve `settings-core.js` `listenSpeed`/`listenVoice` tercihleri bağlandı; `Varak'a Sor` ve pasif E-Ink korundu.

### v106.09 sesli okuma

- Android kilit ekranında ve bildirim oynatıcısında ilerleme, Gemini sesinde artık parça yerine bölümün tamamını gösteriyor; süre yaklaşıktır.
- Cihaz sesinde ilerleme eskisi gibi parça bazlı gösterilir.

### v106.08 sesli okuma

- Sesli okumaya seçili renge uyumlu, açılıp kapatılabilir kelime vurgusu eklendi. Cihaz sesinde gerçek zamanlı, Gemini’de yaklaşık çalışır.
- Kilit ekranı ve bildirim oynatıcısında kitap kapağı ile yazar · bölüm bilgisi gösteriliyor.
- Alt çubuk gizlendiğinde mini oynatıcının ekranın alt kenarına yapışması düzeltildi.
- Sesli okuma oynat/duraklat simgesinin v106.07’de görünmemesi düzeltildi.

### v106.00–v106.06 sesli okuma ve Android güncellemeleri

| Sürüm | Değişiklik |
|---|---|
| v106.00 (#120) | Gemini TTS, Varak Atölye ve Android arka plan oynatma eklendi. |
| v106.01 (#121) | Oynat/duraklat simgesi, otomatik sayfa çevirme ve Türkçe ses iyileştirildi. |
| v106.02 (#122) | Aktif sesli okuma süresi sayacı ve dinleme istatistikleri eklendi. |
| v106.03 (#123) | Görünür sayfadan ve seçili metinden dinleme, otomatik sayfa çevirme ve kilit ekranı bilgisi eklendi. |
| v106.04 (#124) | Sayfa sınırındaki otomatik çevirme ve sonraki sayfanın ilk paragrafına geçiş düzeltildi. |
| v106.05 (#125) | Seçim menüsü ve elle hız paneli güncellendi. Android'de çift güncelleme uyarısı giderildi ve WebView kabuğu kurulumdan sonra yenilenir. |
| v106.06 (#126) | Renkli takip kutusu, durdurma sonrası ses önbelleği, ayrı 429 ve kota durumları, geçici yedek anahtar kullanımı ve dinleme özetleri eklendi. |

### v105.04 ile gelen ayarlar ve saklanan anahtarlar
- `backupReminderOn` (varsayılan açık, genel): yedek hatırlatması; son yedek zamanı `localStorage` `varak.lastBackupAt`.
- `varak.sampleDismissed` (`localStorage`, cihaz içi): kullanıcı örnek kitabı kalıcı sildiğinde (`#undoBar` 5 sn süresi dolunca; Undo ile geri alındıysa yazılmaz) `"1"` olarak kaydedilir ve boş kitaplıkta `"Örnek kitapla dene"` bir daha önerilmez. Cihaz içi onboarding tercihi olduğu için JSON yedeğine girmez; `"Tüm verimi sil"` (`data-wipe-core.js`) tüm `varak.*` anahtarlarıyla birlikte temizler.
- `footMode` (`chapter` → `book` → `page`, varsayılan `chapter`): alt çubuk okuma süresi görünümü (`showEta` açıkken).
- `askShowUsage` (varsayılan kapalı, bağlantı ayarı): Varak'a sor kullanım özeti.

### İlk açılışta "Örnek kitapla dene" (v105.04)
- **Hafif telifsiz Türkçe EPUB (`assets/sample-tr.epub`, `scripts/generate-sample-epub.py`):** `Kâğıdın Sessizliği` (kapak SVG, künye, EPUB3 nav + EPUB2 NCX içindekiler ve 3 özgün kısa Türkçe deneme bölümü; `< 30 KB`). `sw.js` `SHELL`, `scripts/build-www.js` ve `.github/workflows/android.yml` kapsamındadır; çevrimdışı açılır.
- **Boş kitaplık, etiket, 5 sn Undo & tekrar önerilmeme (`sample-book-core.js`, `app.js`, `style.css`):** Boş kitaplıkta ana ekleme düğmesinin yanında token uyumlu, `>= 44×44px` dokunma alanlı `"Örnek kitapla dene"` düğmesi görünür; tıklandığında örnek EPUB yerel olarak içe aktarılıp otomatik açılır ve kitaplıkta (ana sayfa, raf, kapak, liste, kitap detayı) `"Örnek"` etiketi taşır. Normal kitap gibi silinir ve 5 sn `"Geri al"` (`#undoBar`) ile çalışır; Undo yapılırsa `varak.sampleDismissed` yazılmaz, silme kesinleştiğinde yazılır ve bir daha önerilmez.
- **Senkron ve BookOrbit yalıtımı (`sync-core.js`, `app.js`):** `isSample: true` / `sample: true` kayıtlar `VarakSync.decide`, `VarakSync.syncAll`, `syncQueue`, `syncPush`, `syncPull`, `syncAnnotationsPull`, `syncSessionPush`, `syncClippingPush`, `syncBookmarkPush`, `resetBookSync`, SW handover ve `sendBookToOrbit` akışlarından dışlanır; yedek hatırlatması yalnızca örnek kitap varken tetiklenmez. `sw.js` önbellek revizyonu `varak-v105-03-pwa8` olarak artırıldı.

### Tema token temizliği ve tasarım sistemi dokümantasyonu (v105.04)
- **Anlamsal CSS token'ları (`style.css`, `index.html`):** `:root` ve aktif 9 tema (`cream`, `white`, `sepia`, `sage`, `sky`, `dark`, `navy`, `forest`, `black`) + koyu tema ortak bloğu altında yüzey/overlay/gölge, çizgi/odak, metin/ters-vurgu üzeri, durum (`ok`/`warn`/`err`), seçim/vurgu paleti, bölüm kimliği ve raf/menü token'ları toplandı. `style.css` tema dışı sabit hex kullanımları ile `index.html` `.hlDot` inline `style="background:#..."` kuralları token'lara bağlandı (`data-c` değerleri, kapak paletleri, kâğıt/mürekkep dokuları, `<svg>` görselleri, pasif `eink` bloğu ve `"Varak'a Sor"` `#mAsk`/`.footAsk` kuralları korundu).
- **Dokümantasyon & regresyon testi (`docs/DESIGN.md`, `tests/design-tokens.test.js`):** 9 aktif tema + `auto` + pasif `eink`, token tablosu, bilinçli istisnalar ve katkı kuralları (`>= 4.5:1`, `>= 11px`, `>= 44×44px`, `www/` ve `sw.js` `-pwaN`) belgelendi; `tests/design-tokens.test.js` `npm test` paketine eklendi ve `sw.js` önbelleği `varak-v105-03-pwa7` revizyonuna yükseltildi.

### Tek elle okuma içi erişim kolaylığı (v105.04)
- **Alt başparmak erişim çubuğu (`#readerDock`):** Açık kitapta okuma araç çubuğu (`!chromeOff && !focus`) açıldığında `#foot` ve kaydırıcının hemen üstünde sakin 5'li başparmak çubuğu (`#dockBack` Kitaplık, `#dockToc` Bölümler → `#mQuickNav`, `#dockMark` Yer imi, `#dockAa` Ayarlar → `#mAa`, `#dockMore` Menü/okuma süresi → `#mMore`) görünür; normal okumada (`chromeOff`), odak modunda ve kaydırma önizlemesinde (`scrubbing`) gizlenerek okuma alanını daraltmaz ve metni örtmez.
- **Korunanlar & erişilebilirlik:** Üst çubuğun 4 ikonlu sadeliği, `v105.02` alt panel okuma süresi düzeni (`#footStat`), `#footAsk` ("Varak'a Sor" tutamacı) ve pasif E-Ink (`EINK_THEME_ENABLED = false`) korunur; tüm alt erişim kontrolleri `>= 44×44px` etkin dokunma alanı, Türkçe `aria-label`, eşzamanlı `aria-pressed`/`aria-expanded`, `:focus-visible`, `inert`/`aria-hidden` ve modal kapanışında odak geri dönüşü (`restoreDialogFocus`) taşır; `#mQuickNav` bölüm ve yer imi satırları klavye ile odaklanabilir `<button>` öğelerine yükseltilmiştir.

### Veri ve gizlilik, yedek hatırlatması, not araması (v105.04)
- **Tüm verimi sil:** "Veri ve gizlilik" penceresi (Orbit → Yedek & Ayarlar ve Okuma ayarları → Sistem). İki onaydan sonra `varak.wipe` işareti yazılır ve `wipe.html`'e geçilir; silme (`data-wipe-core.js` + `wipe.js`) uygulama kodu çalışmayan bu sayfada yapılır: güvenli depo, hatırlatıcı, IndexedDB `varak`, `varak.*` yerel/oturum anahtarları (eşitleme kuyruğu dahil). Yarım kalırsa `boot.js` sonraki açılışta sayfaya döner. Sunucu verisi silinmez. **Yeni bir depolama alanı eklenirse silmeye de eklenmeli.**
- **Yedek:** `varak.lastBackupAt` bu cihazdaki son başarılı yedek (tarayıcıda indirme başlatılınca, Android'de kayıt onaylanınca). `backupReminderOn` (varsayılan açık): yedek yoksa ya da 30 günden eskiyse ana sayfada kart.
- **Not araması:** boşken açık kitabın kayıtları; yazılınca tüm kitaplarda alıntı, not ve kitap adı (`VarakShelfCore.searchSaved`, Türkçe İ/ı).

### Veri güvenliği ve eşitleme (v105.04)
- **Konum:** `books.posAt` konumun değiştiği zamandır (`last` yalnız son açılış/etkinlik); `books.syncBase` sunucuyla en son anlaşılan konumdur. "Tümünü senkronla" / kitap kapalıyken "Senkronla" (`VarakSync.decide`): yalnız uzak değiştiyse alınır, yerel yeniyse gönderilir, ikisi de değiştiyse ya da bilinmiyorsa sorulur ("Vazgeç" hiçbir tarafı değiştirmez). CFI'siz (KOReader/CrossPoint) uzak konum, yerel o hesapla son eşitlemeden beri değişmediyse sorulmadan yüzde olarak alınır (eski CFI `books.cfiPrev`'de durur, mesajda "yüzde olarak" yazar); gerçek çakışmada sorulur. Yalnız yeniden dizilim (döndürme, yazı boyutu; relocate `reason: 'anchor'`) konum değişikliği sayılmaz ve gönderim başlatmaz. Ağ/401/5xx hatasında sayı gösterilir, "güncel ✓" denmez.
- **Kuyruk:** not, yer imi ve oturum değişiklikleri `localStorage` `varak.syncQueue`'da sunucudan yanıt gelene kadar bekler (sunucu+kullanıcı etiketli, parola içermez, yedeğe girmez). Açılışta, `online`/görünür olunca, dakikada bir ve elle eşitlemede gönderilir; yalnız uygulama açıkken (OS arka plan işi yok). 404/405/501 (düz KOReader) kaydı düşürür. Bekleyen silme, sunucudan çekmede ve yedekten yüklemede notu geri getirmez.
- **Yedek:** dosya önce tümden doğrulanır; kitap, not, istatistik, oturum ve sohbet tek IndexedDB işleminde yazılır. Konumda `posAt` yeni olan, istatistikte büyük değer, notta `mod` yeni olan kalır; hangisi yeni bilinmiyorsa iki metin de notta durur. Ayarlar ve sunucu bilgileri işlemden sonra uygulanır (boş alan eldekini silmez).
- **Temiz kurulum:** yedekteki kitaplar `noFile` kaydı olarak kurulur; aynı EPUB eklenince kayda bağlanır. EPUB ve font dosyaları yedekte yoktur.
- **CFI'siz vurgu:** metni bütün kitapta tek yerde geçiyorsa CFI verilip boyanır; yoksa listede kalır. Sunucu notları `since`/`more` ile 100'erli sayfalarla tamamen alınır.
- **Sunucu kimliği:** bir not sunucu kaydına `remoteId` (yoksa `id`) ile bağlanır; metinle eşleşen yerel vurgu ilk alımda bu kimliğe bağlanır. Düzenlemede sunucudan gelen yerleşim alanları (`srv`: sayfa, paragraf, bölüm, ofset) geri gönderilir; metin ve not 4096 bayta kırpılarak gönderilir, yereldeki uzun not korunur. Silinen not metni `note: null` ile sunucuda da silinir (web'de düzenlenen notu sunucu korur). Varak'ın yer imleri (epubcfi) CrossPoint cihazında görünmez; cihaz yalnız kendi xpath kimlikli yer imlerini işler.
- **Eşitleme tanı özeti:** Atölye → Eşitleme ekranında kısa, kopyalanabilir özet (`varak.syncDiag`): son başarılı eşitleme zamanı, son hata türü (konum/puan/not-yer işareti · kimlik/ağ/HTTP/desteklenmiyor/kuyruk), HTTP durum sınıfı, etkilenen kitap sayısı, aktif arka uç (CrossPoint/BookOrbit/Yok) ve uygulama sürümü. Kitap adı/kimliği, konum/CFI, dosya yolu, sunucu adresi, kullanıcı/e-posta, parola/anahtar ve header bilgisi yazılmaz; `sync-core.js` beyaz listesiyle sanitize edilir (`VarakSync.createSyncDiag`, `formatSyncSummary`), `tests/sync-diagnostics.test.js` gizliliği sentinel değerlerle sınar. Tam başarılı eşitleme son hatayı temizler; tek işlem başarısı yalnız son başarı zamanını günceller. `varak.syncDiag` `varak.*` veri silme kapsamındadır.

### v105.03 — Varak'a sor aktif API arka uç etiketi
- `ask-core.js`, `ask-catalog-core.js`, `ask.js`, `app.js`, `index.html`, `style.css`, `tests/ask.test.js`: DeepSeek sunucu proxy yanıtlarındaki gizli olmayan `X-Varak-Backend` / `X-Varak-Model` başlıkları (`parseBackendHeaders`) ve ayar açılışındaki `GET <askUrl>/backend-info` isteği (`fetchBackendInfo`, 5 sn zaman aşımı, sessiz hata) `localStorage` (`varak.askBackendInfo`) içinde `askUrl` kapsamlı saklanır; bağlantı kaldırılınca veya sunucu adresi değişince temizlenir.
- Varak'a sor → Bağlantı → Sağlayıcı seçicisi ve altındaki `#sAskBackendNote` kutusu (`formatProviderOption` / `formatProviderLabel` / `providerDetailNote`), Gemini için `Google Gemini API`, DeepSeek için etkin arka uç + model adını (ör. `Vercel Token Pass · deepseek/deepseek-v4.1-flash`, alınamadıysa `DeepSeek (sunucu üzerinden)`), doğrudan anahtar modunda ise `Google Gemini API (doğrudan anahtar)` / `DeepSeek API (doğrudan anahtar)` olarak E-Ink ve koyu temalarla uyumlu biçimde gösterir.

### v105.02 — Güvenlik Aşama 1+2 ve okuma süresi alt paneli (Varyant A)
- **Güvenlik Aşama 1:** `index.html` CSP'si `script-src 'self'` olacak şekilde sıkılaştırıldı; ilk boyama betiği harici `boot.js` dosyasına taşındı. ZIP tavanları (`lib/foliate/zip-guard.js`) hem `readBookInfo` hem kitap açma yolunda uygulanır; aşırı entry/boyut/sıkıştırma oranı `ZipLimitError` ile reddedilir. Kitap içi script çalıştırma kapatıldı.
- **Güvenlik Aşama 2:** `lib/foliate/sanitize.js` EPUB/SVG içeriğini temizler; kitap CSP'si enjekte edilir, dış ağ istekleri engellenir, `replaceCSS`/`loadReplaced` güvenli hale getirilir. Android `MainActivity.java` `VarakSecrets` WebMessageListener köprüsüne yalnız güvenilir kökenden ve ana çerçeveden erişir; eski `VarakNative` yüzeyi daraltıldı.

**Okuma süresi alt paneli (Varyant A — tek satır 44px)**
- `pace-core.js`, `pace.js`, `settings-core.js`, `index.html`, `style.css`, `app.js`: Okuyucu alt çubuğu 44px tek satır korunarak sağ alan (`#footStat`, `#footSep`, `#footPage`, `#footPct`) dokununca dönen ve kalıcı hatırlanan (`footMode`: `chapter` → `book` → `page`) bir düğmeye çevrildi (`Bölüm ~12 dk | %27`, `≥430px` ekranda `Bu bölümde ~12 dk` / `Kitapta ~3 sa 20 dk`).
- Bölüm kalan süresi `pace.js` içinde spine `st.prefix` verisinden hesaplanır (`Pace.chapterRemaining`, `Pace.bookRemaining`, `Pace.remainingMinAtFraction`); `Pace.onRelocate` konumu güncelledikten sonra `Promise` ve `varak-pace-update` / `Pace.onUpdate` ile okuyucuyu bilgilendirir. `app.js` `onRelocated` sıra hatası, `~2 sa 0 dk` biçim hatası ve `showEta` bağlantısı düzeltildi.
- Okunmuş süre (`Okunmuş: ...`) ve `Bu bölümde ~12 dk` satırı `"⋯"` kitap menüsü kartına (`#moreEtaChap`, `#moreEtaSpent`) taşındı; ölçülmemiş hızda 200 kelime/dk varsayımı (`henüz tahmini` notuyla) tek yöntem olarak kullanılır.

### v105.01 — Raf ve okuma arayüzünde beş görsel iyileştirme

1. **Raf ışığı:** Kenarlardaki iç gölge hafifletildi, ahşap tonları matlaştırıldı ve kitap diplerine temas gölgeleri eklendi. Raf ölçüleri, kitapların dizilişi ve öne alma animasyonu korundu.
2. **Kitap sırtları:** Geniş bantlar ince cilt çizgilerine çevrildi, parlaklık azaltıldı ve dikey yazı alanı açıldı. Kapak renkleri, sırt ölçüleri ve ilerleme ayraçları aynı kaldı.
3. **Ana sayfa bilgisi:** Yazar kendi satırında, okuma durumu ile tahmini kalan süre ayrı hizalarda. Mevcut süre hesabı, kapak rengindeki okuma düğmesi ve düğmedeki ilerleme dolgusu korunuyor.
4. **Aa önizlemesi:** A− ve A+ 44 × 44 piksel boyutunda ayrı düğmeler olarak çiziliyor. Canlı önizleme ve 0,5 piksel boyut adımı aynı şekilde çalışıyor.
5. **Güncelleme işareti:** Yeşil nabız animasyonu sabit indirme simgesine çevrildi. Otomatik kontrol, pencerenin tetiklenmesi, erteleme ve indirme akışı korunuyor.

### v101.46
- **Tema:** koyu temalarda yayıncı stilleri açıkken kitap yazısı okunmuyordu → `contentCSS` (app.js) koyu temada `color/background` zorlar. Varsayılan tema `auto` (sistemi izler); `html{background:none}` + `index.html` içinde ilk-boyama betiği (beyaz parlama giderildi).
- **Uygulama adı sürümü:** `strings.xml`'de elle yazılı "Varak v101.40" kalıyordu → `build.gradle` `resValue` ile `versionName`'den otomatik üretilir (debug: "Varak Deneme"). Artık sürüm yükseltirken 3 yer yeterli.
- Geri dönüş etiketi: `geri-donus-oncesi-tema` (tema değişikliklerinden önceki durum).

### v101.51 (Varak)
- **Siyah-beyaz mod:** Aa → Tema sekmesinde "Siyah-beyaz mod" kutusu (`bw` ayarı, genel/kitaptan bağımsız). `html.bw{filter:grayscale(1) contrast(1.1)}`; `applyLayout` sınıfı yönetir, `index.html` ilk boyama betiği `varak.prefs.bw` okur. Kapatmak için aynı kutu.
- Aynı sekmedeki "Açılışta siyah-beyaz modu aç" (`bwAutoOnOpen`) genel tercihi açıksa mod her uygulama açılışında etkinleşir; oturum içinde elle kapatılabilir.

**Güncelleme notları kuralı:** `version.json` içindeki `notes` her sürümde SADECE son kullanıcının henüz görmediği yenilikleri içerir (eski maddeleri taşıma, en fazla 4-5 madde). Sürümü artırırken `notes` baştan yazılır.
Android yayımlama akışı aynı maddeleri GitHub sürüm açıklamasına ekler.

### v101.54
- `version.json` push'u APK yüklenmeden önce canlı olur: CI bitmeden "Güncelle" 404 verebilir; CI bitince haber ver.

### v101.66 — Atlama koruması (#28)
- `jump-core.js` (`VarakJump.step`, test: `tests/jump.test.js`): kayıtlı yerden %10+ (ve en az 5 sayfa) ileri atlama "kaldığın yer" sayılmaz; atlanan yerden 3 sayfa (her biri ≥5 sn) okunursa kaydedilir, eski yerin yakınına dönülürse unutulur. Sabitler dosyanın başında.
- `app.js`: `cur.cfi/cur.pct` = kayıtlı yer (IndexedDB, kitaplık, KOSync); `view` = ekrandaki yer. Ekranla ilgili yeni kod `viewPct()` kullanmalı.
- Elle eşitleme (`pushHere`) ve "Oraya git" (`trustNav`) beklemez.

### v102.00 — Varak'a sor (#32)
- `ask-core.js`, `ask.js`: okunan yere kadarki metinle soru-cevap ve kitap kişileri; ileri atlamada onay. Ayarlar Merkez'deki "Varak'a sor" kutusunda.
- Tasarım: `docs/superpowers/specs/2026-12-12-kitaba-sor-design.md`

### v101.67 — Atlama koruması kartı (#30)
- `#jumpCard` (`index.html`, `style.css`, `app.js` `jc*`): bekleyen atlamayı gösterir; korunan yüzde, "Geri dön", `jump.count` / `PAGES_READ` göstergesi, "Yeni yerin kaydedildi". Koruma kuralı (`jump-core.js`) değişmedi.
- Okumayı kapatmasın diye ilk sayfa çevirişte ya da `jumpBannerMs` dolunca küçülür (`.mini`); × ile kapanır (koruma sürer).
- E-Ink, siyah-beyaz mod ve hareket azaltmada animasyonsuz. Kitap kıvrımı ekran görüntüsünde kartın altı kâğıt rengiyle kapatılır.

### v102.02 — Dipnotta arka sayfa kayması
- `lib/foliate/view.js` kitap içi bağlantıyı 'link' olayı iptal edilmezse kendisi açar. `foliate-bridge.js` olayı iptal eder; gezinme ve dipnot penceresi yalnız `app.js` `openLink`'tedir (test: `tests/link.test.js`). Kitap belgesine yeni bağlantı dinleyicisi ekleme.

### v102.04 — PDF işleri sunucudan izlenir
- `pdf-jobs-core.js` (`VarakPdfJobs`, test: `tests/pdf-jobs.test.js`): takip zaman aşımsızdır; ağ hatası, arka plan ya da 5xx işi unutturmaz. `varak.pdfJob` yalnız sunucu "iş yok" dediğinde, iş bitip alındığında ya da devam edilemez biçimde durduğunda silinir.
- Orbit > PDF Çevirici "Çevirilerim" kartı listeyi sunucunun ana sayfasındaki `/is/<id>` bağlantılarından, durumu `/api/is/<id>`den okur (sunucuda ayrı liste ucu yok; ana sayfanın bağlantı biçimi değişirse kart boş kalır).

### v102.06 — Varak'a sor kişi listesi kuralları
- `ask-core.js`, `ask.js`: en fazla 6 kişi (sayı dolsun diye ekleme yok); `lead` (anlatıcı/baş kişi, bölümden bölüme değişen anlatıcılar dahil) adı az geçse de ilk sırada; diğer yaşayanlar modelin önem sırasıyla (geçiş sayısı yalnız alt sınır); `dead` ölenler yer kalırsa en sonda; metinde bulunmayan yazım temizlenmiş karşılaştırmayla atılır; `nick` lakaplı kişi konuşuyorsa en fazla 1 ve yalnız lakabıyla, sohbette kimliği açılmaz. Önbellek `varak.askWho` `v: 3` (`CAST_VERSION`).

### v102.07 — İlk çevrimdışı okuma fontu
- `sw.js`: varsayılan Literata'nın Latin/Latin-ext normal/italik dosyaları ilk kabuk önbelleğinde; yeni `varak-v102-07` cache.

### v102.09 — Çevrimdışı katalog yazı tipleri
- Katalog CSS'inde tanımlı tüm yazı tipleri PWA'nın ilk kurulum önbelleğine alınır.
- Android APK `versionName` değeri artırılır; cihaz güncelleme denetimi yeni sürümü görür.

### v102.08 — Çoklu EPUB/PDF içe aktarma
- `file-import-core.js`: seçilen dosyaları uzantı ve MIME tipine göre EPUB/PDF olarak ayırır; PDF işlerini sırayla çalıştırır.
- Kütüphaneye ekle ve sürükle-bırak akışlarında seçilen tüm EPUB/PDF dosyaları işlenir. İptal, ek karar veya etkin başka PDF işi kalanları durdurursa bekleyen dosyalar adlarıyla bildirilir.

### Varak'a sor — Öykü Kitabı / Antoloji Modu
- `ask-core.js`, `ask.js`: `detectStoryBook(meta)` künye/başlık/tanıtıma göre öykü kitaplarını algılar (roman negatif korumasıyla); `#askMode` (`Tür: Öykü ⇄` / `Tür: Roman ⇄`, `varak.askMode.<id>`) ile kitap başına tek dokunuşla değiştirilebilir.
- Öykü modunda yalnız aktif öykünün okunan kısmı gönderilir (`SYSTEM_STORY`, `SUGGEST_STORY`), kişi sohbeti gizlenir, sohbet ve spoiler ilerlemesi (`varak.askStoryRead.<id>`) öykü başına izlenir.

### v102.10 — Varak’a sor öykü modu
- Varak’a sor öykü kitaplarını antoloji olarak tanıyabilir; etkin öykü başına okunan kısmı kullanır.
- Paragraf odağı kaldırılarak odağı bozan ayrı mod kapatıldı.

### v103.00 — Zaman Çizelgesi (Timeline)
- `timeline-core.js` (`VarakTimeline`, test: `tests/timeline.test.js`): yerel oturumlar (IndexedDB `varak` v3 `sessions` deposu) + sunucu `GET /api/v1/stats/sessions/export` NDJSON çıktısını birleştirip tekilleştirir; `<1 dk` göz atmaları gruplar, `%25/%50/%75/Bitti` kilometre taşlarını ve oturumlar arası boşlukları hesaplar, öğlene yazılmış saati bilinmeyen günleri saat yazmadan tek satır (`15 Ara · 23 dk`) gösterir.
- İstatistikler ekranına 4. sekme (`Zaman`) + kitap seçici + kitap detayındaki okuma süresi kartına `Zaman çizelgesi` düğmesi ve tek kitap özet kartı (toplam süre, kalan süre, bitiş tarihi, 14 günlük mini grafik) eklendi. Oturumlar JSON yedek/geri yüklemeye dahil.

### v103.01 — E-Ink teması deneme amaçlı pasife alındı
- `settings-core.js` içindeki tek bayrak `EINK_THEME_ENABLED = false` ile `eink` teması `THEMES` ve `app.js` `THEME_SWATCHES` listesinden gizlendi; `style.css` ve `motion.js` içindeki E-Ink stilleri ve animasyon kapatma kuralları korundu.
- Önceden `eink` seçili kayıtlı genel/kitap ayarları otomatik olarak `cream` (Krem) temasına geçer; tek satırla (`EINK_THEME_ENABLED = true`) geri açılabilir.

### v103.02 — Görsel iyileştirme (Ayarlar, Orbit ve seçenekler)
- Orbit Merkezi 4 eklenti (BookOrbit, CrossPoint Sync, PDF Çevirici, Varak'a sor) + “Araçlar” bölümüne ayrıldı; sayaç 4 servisi sayar (`0/4 Bağlı`). Sync/PDF/Yedek alt ekranları token tabanlı ikonlar, gruplu listeler ve switch'lerle yenilendi; `saveP` tanımsız hatası düzeltildi.
- Bağlantı Ayarları OPDS / KOSync / PDF sekmelerine ayrıldı; görünür etiketler, servis başına test ve KOSync için “Gelişmiş” bölümü eklendi. Okuma Ayarları'nda önizleme içi A−/A+ stepper, yatay font şeridi, mini “Aa” temalı swatch'lar ve gruplu switch kartları var.
- Varak'a sor sheet'e taşındı; Yedekleme modalı özet kartları ve dikey butonlarla yenilendi (`.note` flex taşma hatası giderildi). `:focus-visible` odak stilleri eklendi. Plan/rapor: `docs/superpowers/plans/2026-12-20-gorsel-iyilestirme-plani.md`.

### v103.03 — Varak'a sor için opsiyonel DeepSeek sağlayıcısı ve kıvrım günlüğü temizliği
- `ask-core.js`, `ask.js`, `app.js`, `index.html`, `style.css`: Gemini varsayılan sağlayıcı olarak korunurken Varak'a sor ayarlarına opsiyonel **DeepSeek** (`deepseek-flash`, OpenAI uyumlu `/v1/chat/completions`) desteği eklendi. Hem sunucu proxy modu (`Authorization: Bearer <kod>`) hem doğrudan anahtar girişi (`AndroidKeyStore` şifreli, yedeğe/localStorage'a girmez), prefix önbellek sırası, spoiler koruması, öykü modu, kişi sohbeti ("hep ben") ve `parseUsage`/`formatUsage` token önbellek özeti desteklenir.
- Ayar penceresinde sunucu bağlantısı varken "API anahtarı sunucu üzerinden yönetilir" notu, yokken doğrudan anahtar açıklama notu gösterilir.
- `app.js`: Deneme paketlerinde alt gezinme çubuğunu örten `b3dbg` / `KIVRIM GÜNLÜĞÜ (ms)` hata ayıklama kutusu kaldırıldı (PR #74 + PR #73).

### v103.04 — DeepSeek inceleme düzeltmeleri ve bağlantı/anahtar yönlendirmesi (PR #75)
- `ask-core.js`, `ask.js`, `tests/ask.test.js`: DeepSeek yardımcı JSON çağrılarında (`buildSuggestRequest`, `buildCastRequest`) `reasoning_effort: 'none'` ve geniş `max_tokens` (`2048`/`8192`) ayarlandı; boş içerik + `finish_reason: 'length'` + `reasoning_content`/`reasoning_tokens` için ayrı Türkçe düşünme bütçesi uyarısı ve `formatUsage` içinde `Düşünme: N token` gösterimi eklendi.
- Sağlayıcıya duyarlı `clipBook` (`DEEPSEEK_MAX_CHARS = 200000`, Gemini `MAX_CHARS = 2500000` korundu), `TimeoutError` ayrımı, 5xx önceliği + daraltılmış bakiye regex'i (`load balancer` ≠ bakiye), 400 bağlam/model/parametre ve DeepSeek proxy 401 mesajları, tur bazlı `turn.provider` kullanım satırı takibi (`formatTurnUsage`) ile anahtar/sunucu yokken `"Bağlan / Ayarlar"` yönlendirmesi eklendi.

### v103.05 — Varak'a Sor UX hızlı kazanımları (PR #76)
- `ask-core.js`, `ask.js`, `app.js`, `index.html`, `style.css`, `tests/ask.test.js`: 11 UX iyileştirmesi eklendi — DeepSeek 200 bin karakter kısaltma şeffaflığı (`clipInfo`/`clipNote`/`subLine` + kapatılabilir `#askClipNote`), her zaman görünür sağlayıcı/bağlantı yolu ve ayarlara giden `#askSpoil` düğmesi (`metaLine`), öykü modu `open()` eski sohbet parlaması düzeltmesi (`Öykü hazırlanıyor…`), `#sAskUnlink` için `Kaydet`e ertelenen kaldırma ve `Geri al` koruması, sağlayıcıya duyarlı `#sAskThink` etiketleri ve normalizasyon, nötr kısa seçim sorusu (`“…” kim ya da ne?`), yapılandırma hatalarında (`key`/`code`/`model`/`param`) `Ayarları aç` kısayolu, roman modu 3. bölüm sonu çipi (`#askSoFar`) ve 40–42px E-Ink dokunma hedefleri, son cevap altında 3 sıfır-maliyetli takip çipi (`Kısaca anlat`, `Daha basit anlat`, `Örnek ver`), `confirm()` korumalı temizleme ayrımı (`askRead2`/`askStoryRead` korunur) ile `Bir soru yaz…` / `Öykü modu ⇄` mikrokopyası ve engelleyici olmayan `#askOffline` uyarısı.

### v103.06 — Varak'a Sor kalıcı sohbet geçmişi (IDB v4), arama ve Kaydedilenler'e kaydetme (PR #77)
- `ask-core.js`, `ask.js`, `app.js`, `sw.js`, `index.html`, `style.css`, `tests/ask.test.js`, `tests/timeline.test.js`: `varak` IndexedDB veritabanı v3'ten v4'e yükseltilerek `bookId` indeksli `askThreads` deposu eklendi (mevcut 6 depo korunur; `askThreads` varsayılan JSON yedekten hariçtir). Tamamlanan turlar (`t.n`, `provider`, `usage`, `updatedAt`, karakter `displayName`/`who`/`nick`, yalıtılmış `story|*` öykü anahtarları) kalıcı olarak saklanır ve kitap açılışında yüklenir; geriye dönünce `shown()` spoiler süzgeci korunur. Varak'a Sor içine E-Ink uyumlu **Sohbetler** geçmiş & arama görünümü ve `.askA` cevap kartlarına **Kaydet** düğmesi eklendi; `type: 'ask'` notları `saved` deposunda saklanır, `renderSaved` ve Markdown dışa aktarmada temiz gösterilir, CrossPoint `syncClippingPush` akışından açıkça hariç tutulur.

### v103.07 — Varak'a Sor özet önbelleği, "Nerede kalmıştım?", API'siz Kişiler paneli ve kullanım özeti (PR #78)
- `ask-core.js`, `ask.js`, `app.js`, `index.html`, `style.css`, `tests/ask.test.js`:
  - **Bölüm özet önbelleği + "Nerede kalmıştım?" kartı (`varak.askSum.<id>`):** IDB v4 şemasını değiştirmeden `localStorage`'da (varsayılan JSON yedekten hariç) roman ve öykü modu (`storyKey`) için ayrı, katı spoiler korumalı (`endPos <= readLen`) özet ve recap önbelleği eklendi. İstek ön eki kararlı sırada (`system → sabit eski özet bloğu → son tam metin → geçmiş → soru`) tutulur; özet üretimi yalnız açık kullanıcı aksiyonuyla veya bağlam sınırına yaklaşıldığında onay (`confirm`) ile tetiklenir. E-Ink uyumlu `#askRecapCard` kartı son okunan bölüm/yüzdeyi ve tek dokunuşla `"Buraya kadar özetle"` düğmesini sunar.
  - **API'siz "Kişiler / sözlük" paneli (`#askCastBtn` / `#askCast`):** Önceden önbelleklenmiş `varak.askWho.<id>` verisini mevcut `n` spoiler süzgeciyle (geriye dönünce gizlenir) yeniden kullanarak ek API çağrısı yapmadan kişi adları, takma adlar (`nick: true` için gizli), karşılama/ipucu ve hızlı `"Kim?"` / `"Sohbet et"` eylemlerini gösterir; öykü modunda gizlidir.
  - **Opsiyonel kullanım özeti (Gemini + DeepSeek):** `parseUsage` Gemini `usageMetadata` (`thoughtsTokenCount` dahil) ve DeepSeek `usage` alanlarını ortak biçimde toplar; oturum ve kitap bazlı (`varak.askUsage.<id>`) soru/token özetleri varsayılan kapalı (`askShowUsage: false`) ayarla `#mAskSet` ve `#askUsageBar`'da `(tahmini)` etiketiyle, sabit fiyat yazmadan gösterilir.

### v103.08 — "Nerede kalmıştım?" kartında kalıcı bölüm özetleme erişimi (PR #79)
- `ask.js`, `tests/ask.test.js`: `renderRecapCard()` içinde bağlam sınırına yaklaşıldığında veya metin kısaltıldığında (`cfg.key` ve `chunkPlan.canSummarize` etkinse) `"Baştakileri özetle (1 istek)"` düğmesi (sürerken `"Özetleniyor…"` ve devre dışı) mevcut `.askRecapBtn.muted` stiliyle hem açık hem kompakt `#askRecapCard` görünümünde gösterilir; böylece `#askClipNote` uyarısı `×` ile kapatılsa da bölüm özetleme akışına ulaşılabilir kalır.

### v103.09 — "Nerede kalmıştım?" kart başlığı ve düğme yerleşimi düzeltmesi (PR #80)
- `style.css`, `tests/ask.test.js`: `#askRecapCard` içindeki `.askRecapHead` dikey yığın (`flex-direction: column; align-items: stretch; min-width: 0`) olacak şekilde güncellendi; başlık/alt bilgi üstte, sarılabilir `.askRecapActs` düğmeleri (`white-space: normal`, `max-width: 100%`, `min-height: 40px`) altta yer alır. Böylece dar telefon ekranlarında kart başlığı ile özetleme düğmelerinin üst üste binmesi önlendi.

### v103.10 — Kişi sohbetinde "Nerede kalmıştım?" kartını gizleme ve dar sohbet düzeni düzeltmesi (PR #81)
- `ask.js`, `style.css`, `tests/ask.test.js`: Kişi sohbeti aktifken (`who` dolu) `renderRecapCard()` içinde `#askRecapCard` gizlenir ve `Varak` sohbetine dönünce yeniden gösterilir; `renderWho()` içinde seçili kişi hapı `scrollIntoView({ inline: "nearest", block: "nearest" })` ile yatay şeritte görünür alana kaydırılır. `#askThread` minimum okunabilir yükseklik (`min(30dvh, 180px)`), `.askRecapCard` esneyip kendi içinde kaydırılabilir yerleşim (`flex: 0 2 auto`, `min-height: 0`, `overflow-y: auto`) ve `#askSugs` kaydırma/kesilme korumasıyla dar ekran yüksekliğinde sohbet alanının ezilmesi önlendi.

### v103.11 — Varak'a Sor tek dikey kaydırma düzeni düzeltmesi (PR #82)
- `index.html`, `style.css`, `ask.js`, `tests/ask.test.js`: `.askSheet` içinde `#askClipNote`, `#askRecapCard`, `#askThread` ve `#askSugs` öğeleri tek bir dikey kaydırma kabı (`#askMain.askScroll`) içine alındı; üst sabit başlık/şerit (`.mHead`, `#askSub`, `.askMeta`, `#askWarn`, `#askWho`, `#askWhoNote`), kardeş paneller (`#askHist`, `#askCast`) ve sabit alt giriş çubuğu (`#askUsageBar`, `#askOffline`, `#askForm`) korundu. `.askRecapCard`, `.askRecapBody`, `#askThread` ve `#askSugs` üzerindeki sıkıştırıcı/iç içe kaydırma kısıtları kaldırıldı; `ask.js` içinde `#askMain` görünürlüğü (`histOpen || castOpen`), `showLastQuestion` ve `ResizeObserver` hedefi `#askMain` (`#askThread` yedekli) olacak şekilde güncellendi.

### v104.00 — Sade Varak'a Sor ekranı, Olaylar özetleri ve Android güvenli kenar yaprağı (PR #83)
- `index.html`, `style.css`, `ask.js`, `ask-core.js`, `app.js`, `sw.js`, `MainActivity.java`, `tests/ask-redesign.test.js`, `tests/ask.test.js`: Okuyucu girişi sağ altta 18 px görsel / 48×48 px dokunma hedefiyle güvenli sağ kenardan 16 px, alt kenardan 24 px içeri alındı; Android `getInsetsIgnoringVisibility(navigationBars/displayCutout)` payı `--native-safe-bottom/right` ile CSS'e taşındı. Sürekli alt şerit, bölüm sonu çipleri ve 38 px okuma rezervi kaldırıldı; `#reader` 24 px alt payı ve sayfa hareketleri korundu.
- Sor ekranı başlık, kısa kapsam satırı, kapalı Kişiler/Olaylar satırları ve sabit giriş kutusuna sadeleştirildi; yatay karakter şeridi, A−/A+, spoiler/model satırı, Roman/Öykü düğmesi ve token satırı ana yüzeyden kaldırıldı; kitap türü Ayarlar'a, sohbet geçmişi başlıktaki Geçmiş alt sayfasına taşındı. Olaylar'da yerel iki cümlelik özet önizlemesi, açık eylemle tek uçuşlu hatırlatma/bölüm özeti, yalnız okunmuş bölüm listesi ve `endPos <= readLen` spoiler süzgeci eklendi; panelleri açmak 0 sağlayıcı isteği yapar. Kişiler tek yüzeyde `Varak'a sor` / `X ile konuş` olarak ayrıldı, karakter sohbetine `← Varak'a dön` eklendi. `#askMain` tek kaydırma kabı, X/geri sonrası aynı okuma konumu ve IDB v4 / eski v1 özet uyumu korundu.

### v104.01 — Okuyucu yaprağı görünürlüğü ve metne binmeyen güvenli yerleşim (PR #84)
- `style.css`, `ask.js`, `MainActivity.java`, `tests/ask-redesign.test.js`, `tests/ask.test.js`: Tam ekran okuyucuda sağ alttaki 18 px yaprak simgesi 48×48 px dokunma hedefi içinde 40 px tema uyumlu yuvarlak yüzeyle (var(--card), ince çerçeve, yumuşak gölge; E-Ink'te gölgesiz ve fg çerçeveli) belirgin hale getirildi. `#reader` alt boşluğu güvenli kenardan itibaren 80 px'e çıkarılarak son metin satırının yaprağın altına girmesi engellendi; kalıcı alt şerit eklenmedi.
- Android `getSafeAreaInsets()` artık yalnız görünür gezinme çubuğu payını (`getInsets(navigationBars)`) ve çentiği veriyor; tam ekranda gizli çubuk yaprağı metnin üstüne itmiyor. IME kapanınca sistem çubukları yeniden gizleniyor; inset değişiminde `VarakAsk.syncSafeArea()` CSS değişkenlerini güncelliyor. Alt araç çubuğu açıkken `#footAsk` girişi, sayfa hareketleri, temalar, E-Ink ve seçili metinden `✦ Sor` korunur.

### v104.08 — Varak'a Sor soru grupları ve tam ekran düzeni
- Sağ kenar kulakçığı Varak'a Sor'u doğrudan tam ekran açar; yarım panel kaldırıldı. Ana ekranda "← Kitaba dön", alt ekranların hepsinde "← Ana ekran" var; Android geri tuşu alt ekran → Sor ana ekranı → kitap sırasını izler (`askStepBack`, `VarakAsk.back()`). Notlar ve Ayarlar da aynı yere döner.
- Ana ekran: "Bu bölümde ne oldu?", 2×3 soru grubu (`C.questionGroups`), Kişiler ve Olaylar. ☆ ile sabitlenen sorular `localStorage` `varak.askFav` altında, tüm kitaplar için ortaktır (yedeğe girmez). Üretilen "bu bölüme özel" sorular sabitlenemez (ileriyi ele verebilir; v104.09 ile kitaba bağlı yıldız geldi).
- Cevap altında "Gruba dön" ve aynı gruptan sıradaki soru.

### v104.09 — Varak'a Sor: kitaba özel soru grupları ve sorular
- Sor ilk açıldığında okunan metinden 1 istekle 4 grup (`C.aiGroups`); "Bölüm" ve "Kayıtlı sorularım" sabit. Yaklaşık 10 bölümde bir yenilenir. Gruba ilk girişte 1 istekle 5 soru (`C.aiGroupQuestions`), kitap + bölüm + grup başına saklanır (`localStorage` `varak.askGrp.<kitap>`).
- İstek sohbetle aynı kurulur (talimat → okunan metin → istem), spoiler sınırı ve önbellek sırası aynıdır. Saklanan üretim, okuma yeri üretildiği yerden geriye giderse gösterilmez.
- Yanıt JSON doğrulanır; hata, kota, internetsizlik ya da geçersiz yanıtta genel takım ve "Genel sorular gösteriliyor" notu. 1500 harften az okunmuş kitapta istek gitmez.
- Üretilen sorular da yıldızlanır: `varak.askFavBook.<kitap>`, yalnız o kitapta (öyküde o öyküde) ve yıldızlandığı okuma yerinden itibaren görünür. Genel sorular eskisi gibi ortak `varak.askFav` altında.

### v105.00 — Çeşitli Güvenlik Güncelleştirmeleri ve Kararlılık İyileştirmeleri
- **Güvenlik:** `app.js` içindeki DOM XSS noktaları (`metaSeriesBox`, OPDS hata mesajı, Orbit Sync/PDF kartları) `textContent`/`escHtml` ile kapatıldı; `index.html`'e uyumlu CSP eklendi. `saveConn` Android'de güvenli depo başarısız olduğunda parolaları düz metin `localStorage`'a yazmaz. `MainActivity.java`: `downloadAndInstallApk` HTTPS + GitHub release host/redirect doğrulaması ve hata temizliği, `openUrl` şema izni, `dispatchKeyEvent` null koruması, `capturePage` sınır/boyut koruması, `secretsLock`, `incoming/` kuyruğu ve boyut sınırı. `file_paths.xml` yalnız `cache/updates/` ile daraltıldı; `AndroidManifest.xml` `allowBackup="false"` yapıldı. `http://` uzak sunucu adresleri bozulmadan uyarı verir.
- **İşleyiş & Veri:** `openBook` yarış token'ı (`openSeq`), `closeBook` 3D/arama temizliği, `bookDirty` sürüm sayacı (`placeVer`), global tercih kalıcılığı, `importBlob` yetim dosya temizliği, `loadToday` tek uçuş + `cur` koruması, yedek geri yükleme doğrulama ve `last` koruması, OPDS sayfalama hatası ve yarış düzeltmesi, `orbitLogin` şifre anahtarı, okuyucu açıkken `controllerchange` yenileme engeli.
- **Varak'a Sor & Görsel:** Eski bölüm/özet/kişi yanıtlarının `readLen`/spoiler ezmesi engellendi; `savedId` `askThreads` içine kaydedilir; `searchThreads` bilinmeyen öyküde spoiler döndürmez; `resetUsage(undefined)` yalnız oturumu siler; kitap silinince tüm `varak.ask*.<id>` önbellekleri temizlenir; `ask-catalog-core.js` alt öğe doğrulaması; `curl.js` `flipMatrix` `Infinity` düzeltmesi; `curl-gl.js` WebGL context loss yönetimi; `ReadingReminderWorker` çift bildirim ve açılış sıfırlama düzeltmesi.
- **Bellek, SW & CI:** `foliate-bridge.js` `readBookInfo` `book.destroy()`, sınırlı `loadedDocs` ve arama iptali; `motion.js` observer temizliği; kapak önizleme ve OPDS kapak blob temizliği; `sw.js` `THIRD_PARTY_NOTICES.md`, `allSettled` font önbellekleme ve `onblocked`; `.github/workflows/android.yml` eksik `paths:` (`lucide-icons.js`, `ask-registry.js`, `ask-catalog-core.js`, `THIRD_PARTY_NOTICES.md`) ve `npm ci`.
