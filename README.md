<div align="center">

<img src="icon-192.png" alt="Varak simgesi" width="112" height="112">

# Varak

**Sessiz, çevrimdışı çalışan EPUB okuyucu — PWA ve Android.**

[![Android](https://img.shields.io/badge/platform-Android%206.0%2B-3DDC84?logo=android&logoColor=white)](https://github.com/lyldz/Varak/releases/tag/android-latest)
[![PWA](https://img.shields.io/badge/PWA-çevrimdışı-5A0FC8?logo=pwa&logoColor=white)](manifest.json)
[![Capacitor](https://img.shields.io/badge/Capacitor-7-119EFF?logo=capacitor&logoColor=white)](https://capacitorjs.com)
[![JavaScript](https://img.shields.io/badge/JavaScript-vanilla-F7DF1E?logo=javascript&logoColor=black)](app.js)
[![Son sürüm](https://img.shields.io/github/v/release/lyldz/Varak?display_name=release&label=son%20s%C3%BCr%C3%BCm)](https://github.com/lyldz/Varak/releases/tag/android-latest)
[![Android APK](https://img.shields.io/github/actions/workflow/status/lyldz/Varak/android.yml?label=Android%20APK)](https://github.com/lyldz/Varak/actions/workflows/android.yml)

</div>

---

## Genel bakış

Varak, kitaplarını bulut hesabına bağlamadan okumak isteyenler için geliştirilmiş, derleme gerektirmeyen statik bir web uygulamasıdır. Aynı kod tabanı hem tarayıcıda PWA olarak hem de [Capacitor](https://capacitorjs.com) kabuğuyla Android uygulaması olarak çalışır. Okuma ve içe aktarma motoru [foliate-js](https://github.com/johnfactotum/foliate-js)'dir; kitaplar cihazda (IndexedDB) saklanır.

Varak şunlar için uygundur:

- Kitaplarını cihazında tutan ve internetsiz okuyan okurlar,
- Kendi OPDS kütüphanesinden (ör. BookOrbit) kitap çekmek ve okuma ilerlemesini KOSync ile (KOReader / CrossPoint uyumlu) eşitlemek isteyenler,
- E-Paper ekranlı veya Xteink cihazlı kullanıcılar.

### Ekran görüntüleri

<!-- Ekran görüntüsü buraya eklenecek -->

## Özellikler

### Okuma deneyimi
- Sayfalı, çift sayfa ve kaydırmalı görünüm; tam ekran okuma ve odak modu.
- Yazı tipi, boyut, kalınlık, satır/harf/kelime aralığı, hizalama, heceleme, kerning, ligatür, dil ve yön ayarları.
- İsteğe bağlı okunurluk düzeltmesi: çok ince veya belirgin küçük metinleri büyütüp kalınlaştırır; resimleri, kodu ve üst/alt simgeleri korur.
- 22 gömülü çevrimdışı yazı tipi ailesi (varsayılan Literata; OpenDyslexic ve Atkinson Hyperlegible dahil) ve kendi yazı tipini içe aktarma.
- 9 tema: `cream`, `white`, `sepia`, `sage`, `sky`, `dark`, `navy`, `forest`, `black` ve sistemi izleyen `auto` seçeneği (`eink` / E-Paper teması şimdilik pasif); ayrıca siyah-beyaz mod, isteğe bağlı kâğıt/mürekkep dokuları ve karanlık temada görsel seçenekleri (orijinal / kıs / ters çevir).
- Tek elle okuma için alt hızlı erişim çubuğu (Kitaplık, Bölümler, Yer imi, Ayarlar, Menü); sayfanın ortasına dokununca açılır.
- Kitap başına ayar, dipnot açılır penceresi ve kenara dokunarak sayfa çevirme.

### Sayfa çevirme efektleri
- `slide` (kaydır), `fade` (solma), `none` (yok).
- `book` ve `book2`: 2D Canvas ile parmağı izleyen kâğıt kıvrımı / sola kayan sayfa (Play Kitaplar benzeri).
- `book3`: WebGL ile "Kitap 3D" sayfa çevirme.

### Kütüphane ve düzenleme
- Raf, kapak ve koleksiyon görünümleri; son okunan, eklenme, başlık, yazar, ilerleme, seri, okuma süresi ve sayfa sayısına göre sıralama.
- Birden çok EPUB/PDF seçimini içe aktarma; EPUB'lar eklenir, PDF'ler sırayla işlenir ve sonuçlar dosya adına göre gösterilir.
- İçindekiler, yer işaretleri, vurgular (4 renk), notlar, kitapta arama (Türkçe harf duyarlı) ve vurgu/notları Markdown olarak paylaşma.
- Kitap künyesi ve seri bilgisi düzenleme.

### İstatistik ve okuma hızı
- Okuma süresi, okunan sayfa, seri ve kitap başına süre; günlük hedef. Veriler cihazda tutulur.
- Sayfa geçişlerinden kitap başına kelime/dk ölçümü, kalan süre ve tahmini bitiş tarihi. Sayfa numaraları 1800 karakterlik sabit "sayfa"lardır; yazı boyutu değişince değişmez. Süre, ekran açıkken ve son 90 sn içinde dokunma varsa sayılır.
- JSON yedekleme ve geri yükleme (EPUB ve yazı tipi dosyaları yedeğe girmez); yedek yoksa ya da 30 günden eskiyse ana sayfada kapatılabilir hatırlatma.

### Veri güvenliği
- Silme ve ayar sıfırlama gibi işlemlerde 5 saniyelik "Geri al".
- "Veri ve gizlilik" penceresinden, iki onayla bu cihazdaki tüm Varak verisini silme (sunucudaki veriler silinmez).

### Varak'a Sor
- Okunan yere kadarki metinle yapay zekâya (Google Gemini ya da DeepSeek) soru sorma; kendi anahtarınız ya da kendi sunucunuz gerekir.

### Bağlantılar (hepsi kullanıcı tanımlı)
- **OPDS / BookOrbit:** sunucudaki kütüphaneden kitap arama ve indirme; kitabı tek dokunuşla BookOrbit'e gönderme.
- **KOSync:** okuma ilerlemesi eşitleme (KOReader / CrossPoint uyumlu).
- **PDF/CBZ → EPUB dönüştürücü:** [pdf-epub](https://github.com/lyldz/pdf-epub) servisi; ayrıca Xteink (`.xtch`, `.xtc`, Xteink EPUB) çıktıları.

### Android'e özgü
- `.epub` ve `.pdf` dosyalarını "Varak ile aç / paylaş" ile alma.
- Uygulama içi APK güncelleyici ve 12 saatte bir arka plan güncelleme bildirimi (WorkManager).
- OPDS / KOSync / BookOrbit kimlik bilgileri `AndroidKeyStore` ile şifrelenerek saklanır.
- Release (`Varak`) ile yan yana kurulabilen `Varak Deneme` (`.deneme`) test sürümü.

### v108.01 Kararlılık ve sınır güvenliği

- Eşitleme kuyruğu (`sync-core.js`), okuyucu oturumu yaşam döngüsü (`reader-session.js`) ve yedek geri yükleme (`backup-core.js`) akışlarındaki 15 uç durum hatası ve 5 savunma iyileştirmesi giderildi.
- Varak Dinle Canlı Mod bağlam kilidi (`listen-live-core.js`, `listen-live.js`), zaman çizelgesi biçimlendirmesi (`timeline-core.js`) ve ayar temizleme (`settings-core.js`) sınırları sıkılaştırıldı.
- `@anomaly/tear` tabanlı özellik (PBT) ve model tabanlı testler (`npm test` ve `npm run test:tear`) eklendi.

### v108.00 Varak Dinle Canlı Mod

- Çift konuşma modu: Varsayılan **Ekonomik** mod korunarak `#listenMenu` içine **Canlı** (Gemini Live API `BidiGenerateContent`) gerçek zamanlı sesli sohbet modu eklendi.
- Sıfır harici bağımlılıklı Android native ses ve WebSocket köprüsü (`LiteWebSocket.java`, `ListenLiveBridge.java`): saf Java RFC 6455 TLS WebSocket (opcode 1/2 UTF-8 JSON, arka plan I/O, 10 sn socket / 12 sn setup timeout), donanım AEC/NS (16 kHz giriş / 24 kHz çıkış), anlık söz kesme (barge-in), 40 sn sessizlik uykusu, 1→2 `AndroidKeyStore` anahtar failover ve resmi model sırası fallback (`gemini-live-1` → `gemini-3.1-flash-live-preview` → `gemini-2.5-flash-native-audio-preview-12-2025`).
- 16.000 karakter spoilersız kitap bağlamı (`listen-live-core.js`), tek satır canlı süre/maliyet/aşama göstergesi (`#listenLiveBar`) ve hata/kota anında tek dokunuşla Ekonomik moda geçiş eklendi.

### v107.05 Varak Dinle

- Köprü kayıt sırası düzeltmesi: `MainActivity.load()` içinde tüm WebMessageListener/JS köprüleri (`VarakSecrets`, `VarakTtsNative`, `VarakListenMic`, `VarakNative`) `super.load()` ilk `loadUrl` öncesinde kaydedilir; soğuk açılışta ilk belgede köprü yokluğu giderildi.
- Android 15/16 ve HyperOS uyumlu dokunsal geri bildirim: `TtsSamplePlayer` `op: 'haptic'` UI thread'de bağlı `WebView` üzerinde `View.performHapticFeedback` (`CONFIRM` API 30+ / `VIRTUAL_KEY` API < 30) kullanır ve gerçek boolean sonucu kısa tanı koduyla JS'ye döndürür.
- Tek satır teşhis: `#listenMenu` içindeki "Titreşim" satırının hemen altında köprü ve son titreşim durumunu gösteren sade tek satırlık teşhis notu eklendi.

### v107.04 Varak Dinle

- Android 13–15 ve Xiaomi/HyperOS titreşim düzeltmesi: `TtsSamplePlayer` içinde `VibrationAttributes.USAGE_MEDIA` (API 33+) / `AudioAttributes.USAGE_MEDIA` (API 26–32) ve tek vuruşlu `createOneShot(45 ms, 220/DEFAULT_AMPLITUDE)` kullanıldı; `listen-io.js` native hata/false dönüşünde `navigator.vibrate(45)` yedeğine düşer; `#listenMenu` içinde "Titreşim" açıldığında anında tek test titreşimi verilir.
- Okuyucu üst çubuk sadeleştirmesi: alt hızlı erişim çubuğunda (`#readerDock`) zaten yer alan Aa, Yer imi ve ⋯ düğmeleri üst çubuktan kaldırıldı; üstte yalnız geri düğmesi ve kitap adı/yazarı kaldı.

### v107.03 Varak Dinle

- Eller serbest mod ve tıklanabilir küre: alt geniş konuşma tuşu kaldırıldı, `#listenOrb` erişilebilir küre düğmesine çevrildi; karşılama ve cevap sesi bittikten ~300 ms sonra otomatik dinleme başlar, menüden "Otomatik dinleme" açılıp kapatılabilir.
- Dokunsal titreşim: asıl cevap sesi çalmaya başladığında (yalnız ilk parça) Android `VibrationEffect` (`EFFECT_HEAVY_CLICK` / `createOneShot`) ve web `navigator.vibrate` ile tekil orta güçlükte titreşim; menüden "Titreşim" ile açılıp kapatılabilir.
- Temiz açılış: Varak Dinle her açılışta temiz soru ekranıyla başlar; önceki sohbetler IndexedDB'de ve Yazılı mod → Geçmiş sekmesinde saklanır.

### v107.02 Varak Dinle

- Hibrit ses algılama eklendi: `AudioRecord` (16 kHz WAV + uyarlanabilir RMS VAD + 400 ms pre-roll) ve mevcut Google AI Studio anahtarlarıyla Gemini ses algılama, çevrimdışı/hata durumunda `EXTRA_BIASING_STRINGS` + n-best destekli telefon mikrofonu yedeği ve `#listenMenu` içinden "Ses algılama" (Akıllı / Telefon) seçimi.
- Karakter karşılama metinlerinin kelime ortasından kesilmesi (`trimSentence`) giderildi; karakter `aliases` koruması ve aktif kişi listesi bağlamı eklendi.

### v107.01 Varak Dinle

- Karakter seçerken oluşan "Sorular yüklenemedi." hatası giderildi: 5 aday soru, 140 karakter sınırı, esnek JSON/satır soru ayrıştırması, JSON'a özel sistem talimatı, tekil soru isteği ve `cast` hazır soru yedeği eklendi.

### v107.00 Varak Dinle

- Anlatıcı veya okunan yere kadar karşılaşılan kitap karakterleriyle (cinsiyet uyumlu Gemini sesleri, tek-dokunuş konuşma tuşu, başa sarmayan canlı metin vurgusu, aktif sahneye özel hazır sorular, tekrarsız sesli ara tepkiler ve ileri atlama onayıyla) sesli/yazılı sohbet eklendi.
- Kitabı baştan sona okuyan eski oynatıcı, takip vurguları, "Dinle" seçim düğmesi, dinleme istatistikleri, cihaz sesi ve arka plan oynatma servisi kaldırıldı. Atölye'deki Gemini anahtar/ses ayarları ve "Örnek Dinle" duruyor. Aşağıdaki v106 sesli okuma notları geçmişi anlatır.

### v106.09 sesli okuma

- Android kilit ekranında ve bildirim oynatıcısında ilerleme, Gemini sesinde artık parça yerine bölümün tamamını gösteriyor; süre yaklaşıktır.
- Cihaz sesinde ilerleme eskisi gibi parça bazlı gösterilir.

### v106.08 sesli okuma

- Sesli okumaya seçili renge uyumlu, açılıp kapatılabilir kelime vurgusu eklendi. Cihaz sesinde gerçek zamanlı, Gemini’de yaklaşık çalışır.
- Kilit ekranı ve bildirim oynatıcısında kitap kapağı ile yazar · bölüm bilgisi gösteriliyor.
- Alt çubuk gizlendiğinde mini oynatıcının ekranın alt kenarına yapışması düzeltildi.
- Sesli okuma oynat/duraklat simgesinin v106.07’de görünmemesi düzeltildi.

### Sesli okuma (v106.00–v106.06)

- **v106.00–v106.02** ile Gemini TTS, Varak Atölye, Android'de arka planda oynatma, Türkçe ses iyileştirmeleri ve aktif dinleme süresi geldi.
- **v106.03–v106.05** ile görünür sayfadan veya seçili metinden dinleme, sayfa sınırında otomatik geçiş, kilit ekranında kitap bilgisi, yeni seçim menüsü ve elle hız ayarı eklendi. Android'de aynı APK güncellemesinin tekrar gösterilmesi düzeltildi.
- **v106.06** ile dört renkli takip kutusu, durdurma sonrası ses önbelleği, dakika sınırı ile kota için ayrı uyarılar ve günlük, 7 günlük, 30 günlük dinleme özetleri eklendi.

## Teknoloji yığını ve mimari

| Katman | Teknoloji |
|---|---|
| Arayüz | Vanilla JavaScript, HTML, CSS (derleme adımı yok) |
| EPUB motoru | foliate-js (`lib/foliate/`) |
| Depolama | IndexedDB, `localStorage` |
| PWA | Service Worker (`sw.js`), `manifest.json` |
| Android | Capacitor 7, Java (`MainActivity`, `VarakNotifications`, `UpdateCheckWorker`), WorkManager |
| Sayfa efektleri | 2D Canvas (`curl.js`), WebGL (`curl-gl.js`) |
| Test / CI | Node yerleşik test çalıştırıcısı, GitHub Actions |

```mermaid
flowchart LR
    subgraph Web["Statik web uygulaması"]
        UI["index.html / style.css / app.js"]
        FOL["foliate-bridge.js + lib/foliate"]
        FX["curl.js (2D) / curl-gl.js (WebGL)"]
        CORE["settings-core / shelf-core / pace-core"]
        SW["sw.js (Service Worker)"]
        DB[("IndexedDB")]
    end
    UI --> FOL
    UI --> FX
    UI --> CORE
    UI --> DB
    SW -. önbellek .-> UI
    subgraph Android["Android kabuğu (Capacitor 7)"]
        MA["MainActivity — VarakNative köprüsü"]
        UW["UpdateCheckWorker + VarakNotifications"]
    end
    UI <--> MA
    UW --> MA
    subgraph Ext["Kullanıcı tanımlı hizmetler"]
        OPDS["OPDS / BookOrbit"]
        KOS["KOSync"]
        PDF["pdf-epub"]
    end
    UI --> OPDS
    UI --> KOS
    UI --> PDF
```

```text
Varak/
├── index.html, style.css, app.js     # arayüz ve ana denetleyici
├── settings-core.js, shelf-core.js,
│   pace-core.js, jump-core.js        # ayar, raf, okuma hızı ve konum koruma
├── reader-session.js                 # açık kitabın oturum yaşam döngüsü
├── sync-core.js, backup-core.js      # eşitleme güvenliği ve yedek geri yükleme
├── confirm-undo-core.js,
│   data-wipe-core.js, wipe.html/js   # onay, "Geri al" ve tüm verimi sil
├── ask.js, ask-*.js, pdf-jobs-core.js,
│   file-import-core.js               # Varak'a Sor, PDF işleri ve dosya içe aktarma
├── pace.js                           # okuma hızı
├── foliate-bridge.js, lib/foliate/   # EPUB motoru ve köprü
├── curl.js, curl-gl.js               # sayfa çevirme efektleri
├── sw.js, manifest.json, version.json
├── fonts/                            # arayüz + 22 çevrimdışı okuma yazı tipi
├── android/                          # Capacitor Android projesi
├── scripts/build-www.js              # www/ paketleyici
├── tests/                            # Node birim testleri (npm test) + PWA testi (npm run test:pwa)
└── .github/workflows/
    ├── pr-validation.yml             # PR doğrulaması
    └── android.yml                   # test + APK derleme
```

Ayrıntılı mimari notlar için [PROJE_REHBERI.md](PROJE_REHBERI.md) dosyasına bakın.

## Kurulum

### Önkoşullar

| Araç | Sürüm | Ne için |
|---|---|---|
| Node.js | 22 (CI bunu kullanır; Capacitor CLI en az 20 ister) | test, `www/` üretimi |
| JDK | 21 (CI: Temurin) | yalnız Android derlemesi |
| Android SDK | `minSdk 23`, `compileSdk`/`targetSdk 35` | yalnız Android derlemesi |

### Web (PWA)

Derleme gerekmez; kök dizin statik olarak sunulabilir.

```bash
git clone https://github.com/lyldz/Varak.git
cd Varak
python3 -m http.server 8080   # veya herhangi bir statik dosya sunucusu
```

Ardından `http://localhost:8080` adresini açın. GitHub Pages ile yayınlamak için: Settings → Pages → Branch `main` / root.

### Test

```bash
npm install
npm test                              # Node birim testleri
npx playwright install chromium       # bir kez
npm run test:pwa                      # PWA geçişi ve çevrimdışı açılış (Chromium)
```

`main` hedefli pull request'lerde [`pr-validation.yml`](.github/workflows/pr-validation.yml) bu testleri ve `www/` / sürüm kontrolünü (`scripts/check-pwa.js`) çalıştırır. Telefonda elle doğrulama listesi: [docs/CIHAZ-TESTI.md](docs/CIHAZ-TESTI.md).

### Android

Hazır APK: [Releases → `android-latest`](https://github.com/lyldz/Varak/releases/tag/android-latest) (`Varak.apk`). Kaynaktaki güncel `versionName` **108.04** (yayınlanan APK, sürüm numarası artmadan `main`e sonradan giren değişiklikleri de içerebilir).

Kendiniz derlemek için:

```bash
npm install
npm run sync                  # www/ üretir ve npx cap sync android çalıştırır
cd android
./gradlew assembleDebug       # Varak Deneme (.deneme) APK
```

Release derlemesi imza bilgisini `android/app/keystore.properties` dosyasından okur. İmza dosyaları `.gitignore` kapsamındadır. GitHub Actions, `ANDROID_KEYSTORE_B64` ve `ANDROID_KEYSTORE_PASSWORD` secret'larının ikisini de zorunlu tutar. CI, `varak` alias'ının sertifikasını çıkarır ve SHA-256 parmak izi iş akışındaki beklenen değerle eşleştiğinde derlemeye geçer. Eksik secret, geçersiz anahtar deposu veya farklı sertifika derlemeyi durdurur.

### Ortam değişkenleri

Uygulama `.env` kullanmaz; sunucu adresleri ve anahtarlar uygulamada **Bağlantı** bölümünden girilir. Aşağıdakiler yalnızca CI / derleme içindir:

| Değişken | Zorunlu mu? | Açıklama | Örnek Değer |
|---|---|---|---|
| `GITHUB_RUN_NUMBER` | Hayır | Android `versionCode` değeri; verilmezse `1` olur. | `123` |
| `ANDROID_KEYSTORE_B64` | Evet (Android CI) | Base64 kodlu yayın anahtar deposu (GitHub Secret). | — |
| `ANDROID_KEYSTORE_PASSWORD` | Evet (Android CI) | Yayın anahtar deposu parolası (GitHub Secret). | — |

Docker veya `docker-compose` yapılandırması bulunmamaktadır.

## Kullanım ve yapılandırma

- **Kitap ekleme:** Kitap Ekle ile dosya seçin, dosyayı Varak ile açın/paylaşın veya OPDS kaynağından indirin.
- **Okuma ayarları:** Okurken **Aa** menüsü (yazı tipi, düzen, tema, efektler) ve kitap başına ayar.
- **Bağlantı:** OPDS, KOSync, BookOrbit, `pdf-epub` adresleri / anahtarları **Bağlantı** bölümünden girilir. Varsayılan olarak hiçbir sunucu tanımlı değildir.
- **PDF → epub:** Ana ekran / Kütüphane → **PDF çevir**. Dosya [pdf-epub](https://github.com/lyldz/pdf-epub) servisine gönderilir; bitince epub kütüphaneye eklenir. Servis adresi **Bağlantı** bölümünden değiştirilir.
- **Yedekleme:** İstatistikler ve ayarlar dahil JSON yedeğini indirip geri yükleyebilirsiniz.

### Sunucu bağlantısı (CORS)

PWA'yı GitHub Pages üzerinden kullanıyorsanız OPDS, KOSync ve `pdf-epub` sunucularının `https://lyldz.github.io` kaynağına CORS izni vermesi gerekir (`Access-Control-Allow-Origin`, `Access-Control-Allow-Headers: authorization, x-auth-user, x-auth-key, content-type, accept`). Caddy örneği:

```caddyfile
header Access-Control-Allow-Origin "https://lyldz.github.io"
header Access-Control-Allow-Headers "authorization, x-auth-user, x-auth-key, content-type, accept"
header Access-Control-Allow-Methods "GET, PUT, POST, DELETE, OPTIONS"
@options method OPTIONS
respond @options 204
```

## Geliştirme notları

- Sürüm yükseltirken dört yer birlikte güncellenir: `android/app/build.gradle` (`versionName`), `app.js` (`APP_VERSION`), `version.json` (`version`/`apkUrl`/`notes`) ve `sw.js` (`CACHE`).
- Kök dizine yeni bir JS/CSS/varlık dosyası eklenirse `scripts/build-www.js`, `sw.js` (`SHELL`) ve `.github/workflows/android.yml` (`paths`) listelerine de eklenmelidir.
- Kod içine kişisel sunucu adresi yazılmaz; her commit öncesi `npm test` çalıştırılır.
- `main` dalındaki iş akışı kapsam içindeki dosyalar değiştiğinde test/sync yapar ve imzalı APK'yı `android-latest` sürümüne yükler; `deneme/**` dalları `.deneme` debug APK artifact'ı üretir.

## Yol haritası

Güncel geliştirme teklifleri ve bekleyen işler [GitHub Issues](https://github.com/lyldz/Varak/issues) üzerinden izlenir. Bu README'de tamamlanmış özellikler bekleyen iş gibi tekrarlanmaz.

## Lisans

Depoda bir `LICENSE` dosyası bulunmadığından **lisans belirtilmemiştir**.

### Üçüncü parti bileşenler

- [foliate-js](https://github.com/johnfactotum/foliate-js) — MIT
- DM Sans ve Fraunces — OFL
- Okunurluk düzeltmesi `legibility.js` — [Bihruze/murekkep](https://github.com/Bihruze/murekkep), MIT; ayrıntı ve lisans metni [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) içinde.
- Kâğıt ve mürekkep dokusu `paper-ink-core.js` — [Sadsnake1/libri](https://github.com/Sadsnake1/libri) (`Inks.kt`, `PaperInk.kt`), MIT; ayrıntı ve atıf [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) içinde.
