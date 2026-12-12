# Varak — Proje Rehberi & Mimari Dokümantasyonu

> **Son Güncelleme:** 2026-12-12 • **Aktif Sürüm:** `v102.00` (`versionCode = GITHUB_RUN_NUMBER`) • **Ana Dal:** `main` • **Rolling Etiket:** `android-latest`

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
| `ask-core.js`, `ask.js` | "Varak'a sor" (deneme): okunan yere kadarki metinle Gemini'ye soru; saf mantık `ask-core.js` (testli), arayüz `ask.js`. Tasarım: `docs/superpowers/specs/2026-12-12-kitaba-sor-design.md`. |
| `motion.js` | Ortak hareket yardımcıları (anahtarlı güncelleme, FLIP, kayan sekme göstergesi, sayı/çubuk animasyonu, "Geri al" kuyruğu). Süre/eğri tokenları `style.css` `:root` içinde; hareket azaltma ve E-Ink'te kapalı. |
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
- [x] **v101.41:** Konsept C logo seti (PWA + Adaptive + Maskable + Splash) + `ic_stat_varak.xml` saf beyaz vektör bildirim ikonu, `POST_NOTIFICATIONS` + WorkManager arka plan güncelleme bildirimi + canlı APK indirme ilerleme bildirimi + CI `paths:` ve dinamik sürüm senkronu + Faz 4 görsel cilaları (klasik tipografik kapaksız ciltler, Devam Et kapak derinliği, yeni boş kütüphane kartı, E-Ink otomatik animasyon/gölge kapatma).

### Yarım Kalan / Yapılacak İşler
- [ ] **Gerçek Cihaz 3D / E-Ink & Bildirim Doğrulaması:** `.deneme` APK üzerinde yeni logo, bildirim ikonu, güncelleme bildirimi ve E-Ink sadeleştirmesinin canlı cihaz kontrolü.

---

## 4. İleride Eklenecek Özellikler (Roadmap)
1. **v101.5x:** Vurgu/not dışa aktarımı (Markdown) ve gelişmiş seri/raf filtreleme.
2. **v102.x:** Otomatik arka plan KOSync eşitleme ve tablet çift sayfa yerleşim iyileştirmeleri.

---

## 5. Dikkat Edilmesi Gereken Teknik Kısıtlar
- **3 Noktada Sürüm Eşitleme:** `android/app/build.gradle` (`versionName`), `app.js` (`APP_VERSION`) ve `version.json` (`version`, `apkUrl`, `notes`) her sürümde birlikte güncellenmelidir.
- **Yeni Dosyayı 3 Yere Kaydet:** Kök dizine eklenen her yeni JS/CSS/varlık dosyası **mutlaka** `scripts/build-www.js` (`files`), `sw.js` (`SHELL`) ve `.github/workflows/android.yml` (`paths`) listelerine eklenmelidir (`www/` gitignore'ludur).
- **Kişisel Sunucu URL'si Yasağı:** v101.37'de temizlendi; varsayılan OPDS/KOSync/BookOrbit/`pdf-epub` adresleri boş/kullanıcı tanımlı kalmalıdır.
- **3D/Curl Uyumluluğu:** `play3d` kaldırılmıştır; `settings-core.js` içindeki `play3d -> book2` geçişi ve kıvrım hareketi sırasındaki Foliate yatay kaydırma kilidi korunmalıdır.
- **Test & İmza:** Commit öncesi `npm test` (35/35) çalıştırılmalı; `curl.js`, `curl-gl.js`, `settings-core.js`, `pace-core.js` Node'da saf test edilebilir kalmalıdır. `ANDROID_KEYSTORE_B64` / `ANDROID_KEYSTORE_PASSWORD` (veya önbellekteki `varak-keystore-v1`) sürekliliği bozulmamalıdır.

---

## 6. Son Oturum Notları (2026-12-05) — LORE entegrasyonu ve düzeltmeler

> Antigravity: bu bölüm bir önceki oturumda (Claude Code) yapılanları ve **bilerek yapılmayanları** anlatır. LORE sunucu tarafında emin olmadığın şeyi değiştirme (aşağıdaki "Dokunma" listesine bak).

### Varak (bu depo, `main`, v101.46)
- **LORE tam ekran** (`#mLore`, `style.css`): yarım sayfa çekmece yerine tüm ekran; güvenli alanlara saygılı.
- **Sor sekmesi** (`lore.js`): "Temizle" düğmesi; LORE her açıldığında soru geçmişi sıfırlanır (`open()` içinde `askHistory = []`).
- **Ağ sekmesi** (`lore.js` `fitLabels`, `graphDims`): etiketler ekran boyutunda sabit, çakışanlar gizlenir (önemli düğümler öncelikli), yakınlaştıkça açılır; iki parmak/tekerlek zoom; yerleşim alanı ekran oranına göre; kenarlarda kesilme yok.
- **Kök hata:** LORE CSS'i tanımsız `--ink/--muted/--surface` değişkenlerini kullanıyordu → `body{--ink:var(--fg);...}` ile temaya bağlandı (koyu temada görünmeyen etiket/düğmeler buradan).
- **Tema:** koyu temalarda yayıncı stilleri açıkken kitap yazısı okunmuyordu → `contentCSS` (app.js) koyu temada `color/background` zorlar. Varsayılan tema `auto` (sistemi izler); `html{background:none}` + `index.html` içinde ilk-boyama betiği (beyaz parlama giderildi).
- **Akrabalık ilişkileri** (`lore-core.js` `PREDICATE_TR`): PARENT_OF/CHILD_OF/SIBLING_OF/SPOUSE_OF; `UNCATEGORIZED` ilişkide `predicate_raw` fiili gösterilir.
- **Uygulama adı sürümü:** `strings.xml`'de elle yazılı "Varak v101.40" kalıyordu → `build.gradle` `resValue` ile `versionName`'den otomatik üretilir (debug: "Varak Deneme"). Artık sürüm yükseltirken 3 yer yeterli.
- Geri dönüş etiketi: `geri-donus-oncesi-tema` (tema değişikliklerinden önceki durum).

### LORE fork (`lyldz/varak-lore`, `main`)
- Upstream `Jatin-Roopchandani/LORE` v0.4.0 birleştirildi (akrabalık yüklemleri, yüklem-tür kuralları, yabancı unvanlar, graf performansı). Kurallar **okuma anında** çalışır: **mevcut kitapları yeniden taramaya gerek yok** (maliyet yok).
- Türkçe unvanlar (`lore/resolve/normalize.py`): Sayın/Bay/Bayan/Hacı/Yüzbaşı… ve sondaki Bey/Hanım/Paşa/Ağa… isim **karşılaştırmasında** sayılır; varlık kimliği (id) değişmez.
- Web (`web/src`): üst çubukta sürüm etiketi (`v0.4.0 · #<commit sayısı> (kısa-kod)`, `vite.config.ts` `__LORE_BUILD__`, `deploy/update.sh` `LORE_BUILD` build-arg); `predicates.ts` ile ilişki/profil başlıkları Türkçe (RELATIONSHIPS→İlişkiler vb.).
- Python görünür sabitler Türkçe: `SHORT_ANSWER_HEADING` "Kısa cevap", `CONTENTS_HEADING` "İçindekiler", `CLOSE_HEADING`, `UNANSWERED_LEAD`, `NO_SUMMARY_LINE`, `REFUSAL`, `NOTHING_VISIBLE`, `SWITCH_REASON`, `GENERIC`.

### v101.51 (Varak)
- **Siyah-beyaz mod:** Aa → Tema sekmesinde "Siyah-beyaz mod" kutusu (`bw` ayarı, genel/kitaptan bağımsız). `html.bw{filter:grayscale(1) contrast(1.1)}`; `applyLayout` sınıfı yönetir, `index.html` ilk boyama betiği `varak.prefs.bw` okur. Kapatmak için aynı kutu.

### v101.46 (Varak)
- Ağ sekmesi: kişi arama kutusu (sonuca dokununca odak), ilişki türüne göre çizgi rengi (aile/sevgi/çatışma/bağlılık/diğer) + açıklama satırı, odaktaki kişinin bağlarında ilişki adı (ekran boyutunda sabit).
- Sor sekmesi: cevaptaki `##` başlık, `**kalın**` ve `-` madde işaretleri artık ham görünmez (`mdLite`); soru kutusu yer tutucusu kısaltıldı (kesilme yok).
- `lore-core.js`: `relGroup`, `REL_GROUPS` (test eklendi).

### LORE sunucusu (dağıtım yapıldı)
- Konum: `/root/lore` (Docker yok, venv), servis: `varak-lore.service` (`lore ui --host 172.19.0.1 --port 8766`), adres: `https://lore.202-92-21-171.sslip.io/`.
- 2026-12-05: fork `main` (507f715) sunucuya alındı: `git pull --ff-only`, `web/` içinde `npm ci && npm run build`, servis yeniden başlatıldı. `/healthz` 200.
- **Sürüm numarası eklendi:** LORE üst çubuğunda `v0.4.0 · #<commit sayısı> (kısa-kod)` etiketi görünüyor (`__LORE_BUILD__`).
- Veri (`data/`, embedding önbelleği dahil) değişmedi; kitaplar yeniden taranmadı.
- Geri dönüş: `git reset --hard fef577b`, `/root/lore-static-yedek` geri kopyala, servisi başlat; veri yedeği `/root/lore-data-yedek-*`.

### LORE web arayüzü Türkçeleştirme (fork `web/src/messages.ts`, main b1f622f)
- **Yapıldı:** hata iletileri (`errorMessage`; sunucu "Başvuru no:" ile aynı), tema, Gemini anahtar rehberi, PROVIDERS/ONBOARD/USAGE/ESTIMATE, ADMIN ve ADMIN_USERS, PROFILE, SETTINGS (hesap, MCP, veri), LOCAL_MODEL, KOSYNC_GUIDE, KOSYNC. `tsc --noEmit` temiz.
- **Çeviri dersi (2026-12-05):** sabit metinlerin yanında *cümle içinde birleşen* etiketler de çevrilmeli: `recap.py chapter_label` ("Bölüm 1–5"; modele giden `chapter_label_en` İngilizce kalır), adım ayrıntıları ("N bölüm · M olay", "N iddia", "başarısız", "bulunamadı"), uyarı notları ("istek sınırında durdu; yazılmayanlar:", `CHECK_SKIPPED_NOTE`). Fork main 04fcf93. Yeni metin eklerken `detail=f"..."`, `note=`, `heading=` ve `label=` aramasını da yap; derin bir cevabı canlıda baştan sona çalıştırıp ekranda kontrol et.
- **Upstream story-threads birleştirildi (fork main 4f5ed2d):** kim/nerede (identity) cevapları, kısa cevap korumaları, yargı soruları, doğrulama sonrası yeniden yazma. Yalnız `lore/query/`; embedding önbelleği/Tier 1/çıkarım dokunulmadı, yeniden tarama gerekmez. Yeni kırık test yok (agent/deep/storymap'te önceden kırık olanlar duruyor). Sunucuya alınmadı.
- Python değişikliğinde sunucuya alma: `cd /root/lore && git pull --ff-only origin main && systemctl restart varak-lore` (web derlemesi gerekmez).
- **Kalan (çok kullanıcılı/herkese açık sayfalar, tek kullanıcı kurulumda görünmez):** AUTH (giriş/bekleme listesi), HOME (açılış sayfası), BLOG, LEGAL, SELFHOST (kendi sunucu ilk kurulum).
- Dokunma: sunucu cümlesiyle eşleşen metinler (`readyEmptyServer`, ChatPane işlem metni).
- **Sunucuya alındı (2026-12-05):** main b1f622f derlendi (`npm run build`), servis yeniden başlatıldı, `/healthz` 200, Ayarlar Türkçe görünüyor. Yedekler: `/root/lore-static-yedek`, `/root/lore-data-yedek-*`.
- Web testleri (vitest) İngilizce metinleri bekliyordu; eskiden de ~164'ü kırıktı, güncellenmedi.

### Dokunma / bilerek yapılmadı
- **Embedding önbelleği ve hız ayarı** (SQLite önbellek, Tier 1: 50'lik grup, 0.3 sn; `lore/inference/ollama.py`, `lore/resolve/resolver.py` toplu ön-embed). Tembel gruplama denendi, **geri alındı** (`3d6d5d3`). Free-tier Gemini kotası bu düzene bağlı; 800 sayfalık kitap için kritik.
- `READY_EMPTY` ve `lore/query/processing.py` cümleleri: web (`messages.ts` `readyEmptyServer`, ChatPane) bunları **İngilizce metin olarak eşleştirir**; sunucuda çevrilirse web çevirisi bozulur.

### Bilinen açıklar / yapılacaklar
- Fork testleri: Python'da eski `main`'de de ~46 test kırık; web'de ~164 test kırık (önceki Türkçeleştirme testleri güncellememiş). `tsc` temiz.
- Kayıtlı İngilizce çıkarımlar (`lore.db`: olay/geçmiş/değişim özetleri) İngilizce; düzeltme sunucuda yapılmalı. Çıkarım istemi (`lore/extract/prompts.py`) yeni kitaplarda dil kuralını içeriyor ama doğrulanmadı.
- Cevap içinde İngilizceye kayma ve `##` Markdown başlıklarının Varak'ta ham görünmesi (`renderAskMessage`), soru kutusu yer tutucusunun sağdan kesilmesi: yapılmadı.
- Fikirler (onay bekliyor): Ağ'da kişi arama + renk açıklaması, odaktaki kişinin bağlarında ilişki adı, ilişki türüne göre çizgi rengi, bölüm kaydırıcısı, düğüme dokununca alt kart, siyah-beyaz okuma modu seçeneği.

### v101.52–v101.53
- v101.52: LORE ağ ekranında tek parmak sayfayı kaydırır (touch-action:pan-y), iki parmak grafikte gezer/yakınlaştırır; fare/tekerlek aynı.
- v101.53: Ask sekmesinde **Derin analiz** (Kapalı=`depth:focused` varsayılan / Otomatik=`auto` / Açık=`deep`; `varak.loreDepth` içinde saklanır). Sunucunun `plan`/`section`/`short_answer` SSE olayları bölüm bölüm gösterilir; Sor düğmesi cevap sırasında **Durdur** olur (AbortController). Sunucu tarafı değişmedi.

**Güncelleme notları kuralı:** `version.json` içindeki `notes` her sürümde SADECE son kullanıcının henüz görmediği yenilikleri içerir (eski maddeleri taşıma, en fazla 4-5 madde). Sürümü artırırken `notes` baştan yazılır.

### v101.54 — LORE dünya seçici
- Kitabı LORE'a gönderirken `/api/worlds` listesinden kart seçimi (+ "Yeni dünya" alanı); `/api/series-detect` eşleşmesi otomatik seçili gelir.
- Gönderilmiş kitap: başlıktaki dünya etiketine (✎) dokun → "Kitabın dünyası" paneli → `POST /api/books/{id}/move` `{world, create}`. Taşıma sunucuda yeniden yükleme + özet (codex) yenilemesi yapar; biraz kota harcayabilir.
- `version.json` push'u APK yüklenmeden önce canlı olur: CI bitmeden "Güncelle" 404 verebilir; CI bitince haber ver.

### v101.66 — Atlama koruması (#28)
- `jump-core.js` (`VarakJump.step`, test: `tests/jump.test.js`): kayıtlı yerden %10+ (ve en az 5 sayfa) ileri atlama "kaldığın yer" sayılmaz; atlanan yerden 3 sayfa (her biri ≥5 sn) okunursa kaydedilir, eski yerin yakınına dönülürse unutulur. Sabitler dosyanın başında.
- `app.js`: `cur.cfi/cur.pct` = kayıtlı yer (IndexedDB, kitaplık, KOSync); `view` = ekrandaki yer. Ekranla ilgili yeni kod `viewPct()` kullanmalı.
- Elle eşitleme (`pushHere`) ve "Oraya git" (`trustNav`) beklemez.

### v102.00 — Varak'a sor (#32, henüz yayınlanmadı)
- `ask-core.js`, `ask.js`: okunan yere kadarki metinle soru-cevap ve kitap kişileri; ileri atlamada onay. Ayarlar Merkez'deki "Varak'a sor" kutusunda.
- Tasarım: `docs/superpowers/specs/2026-12-12-kitaba-sor-design.md`

### v101.67 — Atlama koruması kartı (#30)
- `#jumpCard` (`index.html`, `style.css`, `app.js` `jc*`): bekleyen atlamayı gösterir; korunan yüzde, "Geri dön", `jump.count` / `PAGES_READ` göstergesi, "Yeni yerin kaydedildi". Koruma kuralı (`jump-core.js`) değişmedi.
- Okumayı kapatmasın diye ilk sayfa çevirişte ya da `jumpBannerMs` dolunca küçülür (`.mini`); × ile kapanır (koruma sürer).
- E-Ink, siyah-beyaz mod ve hareket azaltmada animasyonsuz. Kitap kıvrımı ekran görüntüsünde kartın altı kâğıt rengiyle kapatılır.
