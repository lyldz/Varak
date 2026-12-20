# Varak — Görsel İyileştirme Planı (Ayarlar, Eklentiler, Seçenekler)

> **Tarih:** 2026-12-20 • **Durum:** Uygulandı (Faz 0–5 tamamlandı; sonuçlar için bkz. Bölüm 6)
> **Kapsam:** Orbit Merkezi (eklentiler), Orbit alt ekranları, Bağlantı Ayarları, Okuma Ayarları (Aa), Varak'a sor ayarları, Yedekleme modalı ve Seçenekler sayfası.
> **Görseller:** [Görsel rapor](file:///root/repolar/Varak/docs/superpowers/visuals/2026-12-20-gorsel-iyilestirme/rapor.html) · `docs/superpowers/visuals/2026-12-20-gorsel-iyilestirme/karsilastirma/`
> **Yöntem:** Uygulama yerel olarak çalıştırıldı; ekranlar 390×844 @2x boyutunda açık ve koyu temada yakalandı. "Sonrası" görselleri, aynı tasarım diliyle (Krem palet, terakota vurgu, Fraunces + DM Sans) hazırlanan HTML mockup'lardır; henüz koda uygulanmadı.

---

## 1. Kısa Özet

Uygulamanın görsel dili (sıcak kâğıt tonları, Fraunces başlıklar, yuvarlak kartlar) güçlü ve tutarlı. Asıl sorun **ayarlar/eklentiler tarafında bilgi mimarisinin ve bileşen tutarlılığının eksik olması**:

1. **Tek bir hata (P0):** Yedekleme modalındaki açıklama paragrafı, `.note` sınıfının `display:flex` olması yüzünden iki sütuna bölünüyor; cümle ve kalın uyarı yan yana duruyor (`style.css:199`).
2. **Emoji ve sabit pastel renkler:** Orbit alt ekranlarında SVG yerine emoji (`📱📖🔖🖍📌⏱`), ikon zeminlerinde sabit hex renkler (`#e6f4f1`, `#f0e2d8` vb.) var. Koyu temada bu kutular bembeyaz parlıyor; emoji görünümü platforma göre değişiyor.
3. **Orbit Merkezi hiyerarşisi:** 4 eklenti + 1 araç (`Yedek & Ayar`) aynı ızgarada; "Varak'a sor" tam genişlikte 5. kart. Üstteki sayaç yalnız 3 servisi sayıyor (`0/3 Bağlı`) — "Varak'a sor" sayılmıyor.
4. **Bağlantı Ayarları tek uzun form:** 11 alan + 2 seçici, etiketsiz placeholder'larla alt alta. Hangi butonun hangi servisi test ettiği belirsiz; telefonda 2 ekran kaydırma gerekiyor.
5. **Okuma Ayarları'nda öncelik sırası ters:** Aa → Metin sekmesi açılınca ekranın yarısını 6 büyük font kartı kaplıyor; en sık kullanılan **yazı boyutu** kaydırmadan görünmüyor. Sistem sekmesi 15+ ayarı uzun açıklamalı büyük checkbox'larla tek düz liste hâlinde veriyor.
6. **Tema seçicide koyu renkler kayboluyor:** Koyu tema noktaları (Koyu, Lacivert, Orman, Siyah) koyu kart üzerinde neredeyse görünmez; mini sayfa önizlemesi okunabilirliği artırır.
7. **Varak'a sor ayarları:** Model placeholder'ı kesiliyor (`gemini-3.5-flash-lit…`), alan etiketi yok, açıklamalar uzun paragraflar hâlinde; "Sohbetleri temizle" tehlikeli işlem gibi görünmüyor.
8. **Yedekleme modalı:** Buton metinleri iki satıra kırılıyor; yedeklenen/yedeklenmeyen bilgisi tek paragraf.

**Önerilen yön:** Mevcut marka dilini koruyarak (1) SVG ikon + tema tokenlarına geçmek, (2) ayarları gruplu kartlar ve switch'lerle sadeleştirmek, (3) Aa panelini yükseltip hızlı kontrolleri öne almak, (4) Bağlantı Ayarları'nı 3 sekmeye bölmek. Görsel referanslar: `karsilastirma/01…10`.

---

## 2. Ekran Ekran Bulgular ve Öneriler

### 2.1 Orbit Merkezi — `01-orbit-merkezi.png`
**Dosyalar:** `index.html:133-195`, `style.css:856-899`, `app.js:4748-4773`

| Bulgu | Öneri |
|---|---|
| Sayaç `0/3 Bağlı`; 4 servis (BookOrbit, Sync, PDF, Varak'a sor) var. | Sayacı 4 servisi kapsayacak şekilde `0/4 Bağlı` yap (`renderOrbitStatus`, `app.js:4754-4768`). |
| "Yedek & Ayar" bir eklenti değil, araç; 2x2 ızgarada eklentilerle karışıyor. | 4 eklentiyi 2x2 ızgarada bırak; "Yedek & Ayarlar"ı ayrı **"Araçlar"** başlığı altında tam genişlik kompakt satıra taşı. |
| "Varak'a sor" kartı tam genişlikte 5. kart olarak ızgarayı bozuyor. | 2x2 hücreye al; alt başlığı kısalt ("Kitaba soru sor"). |
| Durum kelimeleri karışık: "Kapalı / Aktif / Hazır / Bağlı". | Tek sözlük: pasifken **Kapalı**, aktifken servise göre **Bağlı / Aktif / Hazır**; yeşil nokta yalnız aktifte. |
| Kart başlığı "Kütüphanen, senkron cihazların ve sunucu araçların." uzun ve devrik. | "Kütüphanen, eşitleme ve sunucu araçların tek yerde." gibi kısa/tek satırlık alt başlık. |

### 2.2 CrossPoint Sync + koyu tema — `02-crosspoint-sync.png`, `03-crosspoint-sync-koyu-tema.png`
**Dosyalar:** `app.js:4775-4817`, `style.css:900-930`

| Bulgu | Öneri |
|---|---|
| Cihaz ikonları emoji + sabit pastel `style="background:#e6f4f1;color:#1f7a6e"`; koyu temada parlak kutular. | `icons.js` SVG'leri (`phone`, `book`, `bookmark`, `highlight`, `clock`) + `.icTile` sınıfı; renkler `var(--accentSoft)` / `color-mix(... var(--card))` ile temadan gelsin. |
| 4 yetenek çipi (`İlerleme`, `Not & Vurgu`, `Yer İşareti`, `Oturumlar`) 2x2 ızgarada dağınık; "—" işareti belirsiz. | Tek kart içinde 4 satır (`listCard`); sağda **Kapalı** etiketi; bağlanınca **Aktif**'e dönsün. |
| Otomatik Senkronizasyon satırı etiketsiz, durum metni "Açık/Kapalı" tag'iyle. | Sağda gerçek switch bileşeni; pasif bağlantıda otomatik satırı soluk göster veya "Bağlanınca açılır" açıklaması ekle. |
| Üstteki "Ayar" butonu hangi ayar? | Dişli ikon + **"Bağlantı"** etiketi; `ORB_SUB_META.act` emoji (`⚙ Ayar`, `↻ Test`) yerine SVG ikon. |
| "Kimlik: 1822A8D9B2" ham görünüyor. | Kısaltmayı koru; yanına kopyala ikonu eklemek opsiyonel. |

### 2.3 Yedek & Ayarlar — `04-yedek-ve-ayarlar.png`
**Dosyalar:** `app.js:4851-4923`, `style.css:929-931`

| Bulgu | Öneri |
|---|---|
| 6 satır tek düz liste; yedek, bağlantı ve uygulama ayarları iç içe. | **Yedekleme / Bağlantılar / Uygulama** başlıkları; ilgili satırlar tek kartta, ince ayırıcılarla. |
| Tüm ikon zeminleri sabit pastel hex; koyu temada göz alıyor. | Token tabanlı `.icTile` varyantları (`green`, `blue`, `violet` + nötr). |
| "Tam Yedek Al (JSON)" teknik başlık; "Güncelleme Bildirimleri" satırında hover/odak accent kenarlığı diğerlerinden farklı algılanıyor. | Başlık **Tam Yedek Al**, altyazı "Ayarlar, notlar, vurgular ve istatistikler"; "(JSON)" yalnız butonda. Bildirim satırını diğer satırlarla aynı kenarlıkta tut; "İzin Ver" için uyarı (amber) tonu kullan. |
| "Test" butonu ikonsuz. | Yenile/test SVG ikonu + `aria-label="Servisleri test et"`. |

### 2.4 Bağlantı Ayarları — `05-baglanti-ayarlari.png`
**Dosyalar:** `index.html:341-369`, `app.js:4520-4575`, `style.css:194-200, 270-276`

| Bulgu | Öneri |
|---|---|
| 11 alan + 2 seçici tek form; alan etiketleri yok, yalnız placeholder var. | Üstte **OPDS / KOSync / PDF** sekmeleri (mevcut `.seg` bileşeni); her sekmede 3 alan, görünür `<label>` ve örnek placeholder. |
| "Dene" butonu 3 servisten hangisini test ediyor belirsiz; KOSync'te ayrıca "Sync'i test et" var. | Her sekmede servis kartı (ikon + durum) ve **Bağlantıyı dene** butonu + satır içi durum metni. Kaydet tüm sekmeleri birden saklar. |
| KOSync'e ait "Belge kimliği" ve "Cihaz adı" diğer alanlarla aynı seviyede. | KOSync sekmesinde **Gelişmiş** katlanır bölümüne (`details.adv`) taşı. |
| Koyu tema/klavye erişilebilirliği: placeholder kaybolunca bağlam yok. | Etiketler kalıcı; parola göz butonlarına `aria-label` + `aria-pressed`; hata/durum mesajları `role="status"`. |

### 2.5 Okuma Ayarları — Metin — `06-okuma-ayarlari-metin.png`
**Dosyalar:** `index.html:322-338`, `app.js:3838-4163`, `style.css:203-214, 290-310`

| Bulgu | Öneri |
|---|---|
| Sheet `max-height:64dvh` (`style.css:206`); Metin sekmesinin ilk ekranını 6 büyük önerilen font kartı kaplıyor, **yazı boyutu** ve **kalınlık** kaydırma gerektiriyor. | Sheet yüksekliği ~`88dvh` (`min(90dvh, 820px)`); önizleme kartına **A− / 20 / A+** stepper'ı ekle (doğrudan `size` ayarına bağlı). |
| ⭐ emoji başlık; 2 sütunlu büyük `fontRecGrid`. | SVG yıldız + **yatay kaydırmalı kompakt font şeridi** (her biri "Aa" örnekli 108px çip); tüm font listesi select'te kalmaya devam etsin. |
| Özel font ekleme ve gelişmiş tipografi düz buton/katlanır kutu. | Sade **satır** ("Gelişmiş tipografi ›", "Özel yazı tipi ekle ›") olarak sadeleştir. |
| `label.chk` kare checkbox (24px, kalın kenarlık) modern ayar diline ağır. | Aa panellerinde **switch** bileşeni (`role="switch"` + `aria-checked`), satır kartlarıyla. |

### 2.6 Okuma Ayarları — Tema — `07-okuma-ayarlari-tema.png`
**Dosyalar:** `app.js:3857-3875`, `style.css:287-290`

| Bulgu | Öneri |
|---|---|
| Swatch'larda yalnız renk noktası; koyu temalarda noktalar kayboluyor. | Her swatch'ta temanın kendi renkleriyle mini **"Aa" sayfa önizlemesi** + ince kenarlık; seçili tema accent kenarlık + hafif gölge. |
| Tema, doku, mürekkep, gece görselleri, S/B mod ve görünüm ayarları tek düz yığın. | **Sayfa teması / Doku & efekt / Görünüm** başlıkları; doku ve gece görseli gibi çok seçenekli ayarlar "Yok ›" satırından açılan seçiciyle sadeleşsin. |
| "Siyah-beyaz mod" ve "Açılışta siyah-beyaz modu aç" iki büyük checkbox. | Switch'li satır kartı; açıklama tek kısa cümle. |

### 2.7 Okuma Ayarları — Sistem — `08-okuma-ayarlari-sistem.png`
**Dosya:** `app.js:3943-4010`

| Bulgu | Öneri |
|---|---|
| 15+ ayar tek düz listede; her biri 2 satır açıklamalı büyük checkbox. | **Okuma / Görünüm & başlangıç / Bağlantı & bildirim** grupları; satır başına tek satır kısa açıklama, switch sağda. |
| Gelişmiş süre/eşik ayarları listenin devamında. | Mevcut `details.adv` yapısını koruyup "Gelişmiş zamanlamalar" ve "İstatistik eşikleri" satırlarına indir. |
| Bazı açıklamalar gereksiz uzun ("Sayfa kâğıdı … gibi"). | Açıklamaları ≥1 satıra indir; detay gerekiyorsa `title`/bilgi ikonuna taşı. |

### 2.8 Varak'a sor ayarları — `09-varaka-sor.png`
**Dosyalar:** `index.html:377-424`, `app.js:4533-4550`, `style.css:270-282`

| Bulgu | Öneri |
|---|---|
| Model placeholder'ı input genişliğini aşıyor, kesiliyor: "Model (boş bırak: gemini-3.5-flash-lit…". | Kalıcı `<label>Model</label>` + kısa placeholder/örnek; yardım metni alanın altında. |
| Uzun açıklama paragrafları ve büyük checkbox'lar. | Bilgi kutusu (callout) + switch satırları. |
| "Sohbet yazısı: 17  A−  A+" düğmeleri ayrık ve sıkışık. | `[A− 17 A+]` kapsül stepper'ı; erişilebilir etiketler. |
| "Sohbetleri temizle" accent outline buton; tehlikeli işlem gibi görünmüyor. | Alt kısımda çöp kutusu ikonlu, kırmızı tonlu sade **tehlikeli satır** (onay diyaloğu korunur). |
| Modal dili diğer ayarlardan farklı (ortalanmış kart vs sheet). | Tüm ayar yüzeylerini aynı **alt sheet** düzenine getir (geniş ekranda ortalanmış kart olarak kalabilir). |

### 2.9 Yedekleme modalı — `10-yedekleme-modali.png`
**Dosyalar:** `index.html:399-410`, `style.css:199-200`

| Bulgu | Öneri |
|---|---|
| `.note{display:flex}` paragrafı iki sütuna bölüyor: normal metin ve `<b>` uyarısı yan yana. | **P0 hata:** `.note` varsayılanını `display:block` yap; yalnız ikon/metin yan yana olması gereken yerlerde `.note.row` kullan (`style.css:199`, `:200`, `:554`, `:562`). |
| Buton metinleri iki satıra kırılıyor ("Yedekten geri / yükle"). | Mobilde butonları dikey yığ (`flex-direction:column`), tam genişlik; ikon ekle. |
| Bilgi tek paragraf. | İki özet kartı: **Yedeklenenler** (yeşil onay) ve **Yedeklenmeyenler** (vurgu çarpı); altında tek satır yedek açıklaması. |

### 2.10 Seçenekler (More sheet) — küçük notlar
**Dosyalar:** `index.html:282-319`

Ekran genel olarak iyi. İyileştirme fırsatları: kapak yoksa boş kare yerine harf/monogram yer tutucu; "Bitirildi Yap" accent dolgusu diğer aksiyonlardan fazla baskın — yalnız tamamlanmamış kitaplarda vurgulu göster; "Sync kaydını sıfırla" için onay korunurken kırmızı tonlu ikon kullanılabilir.

### 2.11 Küçük giderilecekler
- `style.css:820` `.optsSeg button.isdef::after` ile aktif varsayılan seçeneğin yanında çıkan "•" işareti açıklamasız; kaldır veya "varsayılan" etiketi kullan.
- `style.css:898-899` Orbit PDF hızlı profil kartlarında metinler kesiliyor (`Akışkan telefon m…`, `Yüksek kontrast X…`); 2 satır clamp veya kısa metin.
- `app.js` içinde çok sayıda sabit renkli inline stil (`#e6f4f1`, `#f0e2d8` vb., satır 4794, 4798, 4832-4833, 4860-4880) → CSS sınıflarına/token'lara taşı.
- `app.js:4748-4753` `ORB_SUB_META.act` içindeki `⚙` / `↻` emojileri → SVG ikon.

---

## 3. Uygulama Planı (Fazlar)

| Faz | İş | Öncelik | Tahmini efor | Bağımlılık |
|---|---|---|---|---|
| 0 | Hızlı hata + token temizliği (`.note`, emoji→SVG, sabit renkler, `isdef`, PDF metin taşması) | P0 | 0.5–1 gün | — |
| 1 | Orbit Merkezi + Sync/PDF/Yedek alt ekranları | P1 | 1–1.5 gün | Faz 0 token/sınıflar |
| 2 | Bağlantı Ayarları'nın sekmeli sheet'e dönüştürülmesi | P1 | 1 gün | Faz 0 |
| 3 | Okuma Ayarları (Metin/Tema/Sistem) yenileme | P1 | 1.5–2 gün | switch/stepper bileşenleri |
| 4 | Varak'a sor + Yedekleme modalı | P2 | 1 gün | Faz 3 bileşenleri |
| 5 | Tutarlılık, erişilebilirlik, açık/koyu/E-Ink kontrolü, testler | P2 | 0.5–1 gün | Tüm fazlar |

### Faz 0 — Hızlı kazanımlar
- `style.css:199-200`: `.note` bloğunu `display:block` yap; flex gereken yerler için `.note.row` sınıfı ekle. `index.html` içindeki 13 `.note` kullanımını (353, 362, 377, 387, 389, 390, 406, 407, 450, 465, 479, 498, 589) gözden geçir.
- `icons.js`: `phone`, `book`, `bookmark`, `highlight`, `clock`, `gear`, `refresh`, `download`, `upload`, `bell`, `star` ikonlarını ekle (mevcut `ic()` yapısıyla).
- `app.js:4775-4923`: emoji ve inline pastel stilleri SVG + sınıflarla değiştir; `.icTile` ve varyantlarını `style.css`'e ekle (açık/koyu/E-Ink uyumlu).
- `style.css:820`: `isdef` noktasını kaldır (veya `aria-label`/görünür "varsayılan" yap).
- `style.css:897-899`: PDF profil kartı metinlerini 2 satır clamp ile düzelt.
- `style.css` `.modal.sheet .mFoot`: dar ekranda butonların sarmasını düzelt (dikey yığma / `flex-wrap`).
- **Kabul:** Yedekleme modalı tek sütun; Orbit ekranlarında emoji yok; koyu temada açık pastel kutu yok; `npm test` yeşil.

### Faz 1 — Orbit Merkezi ve alt ekranlar
- `index.html:133-195`: 4 eklenti kartı 2x2 (`BookOrbit`, `CrossPoint Sync`, `PDF Çevirici`, `Varak'a sor`); "Araçlar" başlığı + `Yedek & Ayarlar` tam genişlik satır.
- `app.js:4754-4768`: sayaç 4 servisi saysın (`opds`, `sync`, `pdf`, `ask`); `setPill` aktif/pasif metinleri tek sözlükte.
- `renderOrbitSubSync`: emoji/çip yerine `listCard` satırları + switch; `renderOrbitSubBackup`: gruplu liste; `renderOrbitSubPdf`: profil metinleri + SVG ikon.
- **Kabul:** 390×844'te yatay taşma yok; koyu temada kontrast korunuyor; hub durum sayacı gerçek servis durumuyla uyumlu.

### Faz 2 — Bağlantı Ayarları
- `index.html:341-369` + `app.js:4520-4575`: `#mConn`'u sheet düzenine al; `OPDS / KOSync / PDF` sekmeleri için `Mo.segment` kullan (mevcut `#aaTabs` deseni). Gizli panellerdeki input'lar DOM'da kalır (kaydetme tüm alanları okur).
- Her alana kalıcı `<label for>` ekle; OPDS/KOSync/PDF için ayrı test butonları ve `role="status"` satır içi mesaj.
- KOSync `Belge kimliği` + `Cihaz adı` → `details.adv` "Gelişmiş".
- **Kabul:** 11 alan + 2 seçici kaydediliyor; test butonları doğru servisi çağırıyor; sekme değişiminde girilen değerler korunuyor; klavye odak sırası mantıklı.

### Faz 3 — Okuma Ayarları
- `style.css:206` sheet `max-height` 64dvh → ~88–90dvh (`min(90dvh, 820px)`).
- Yeni ortak bileşenler: `.switch` (role="switch"), `.stepper`, `.icTile`, `.listCard/.lrow`, `.section-cap`.
- `Metin`: önizleme kartında A−/A+ (`setPref('size', …)`); `FONT_REC` yatay kaydırmalı şerit; yazı boyutu/kalınlık slider'ları ilk ekranda; gelişmiş tipografi ve özel font ekleme satırları `advRow`.
- `Tema`: `THEME_SWATCHES` bg/fg ile mini "Aa" önizlemesi; bölüm başlıkları; doku/gece görselleri için değer satırı + seçici; S/B ve görünüm anahtarları switch.
- `Sistem`: `SCHEMA.sys` maddelerini gruplara ayır (şema seviyesinde opsiyonel `group` alanı veya ayrı `SCHEMA` bölümü); switch satır kartları; `details.adv` korunur.
- `Düzen`: seg kontroller kalır; `isdef` noktası yok; 3'lü grid taşma yapmaz.
- **Kabul:** Metin sekmesinde yazı boyutu kaydırmadan görünür; tüm mevcut tercihler render/persist edilir; "Bu kitap için özel" çalışır; hareket azaltma ve E-Ink'te animasyon kapalı; mevcut testler + gerekirse `renderAa` için yeni saf testler.

### Faz 4 — Varak'a sor & Yedekleme
- `#mAskSet`: sheet + gruplu alanlar; kalıcı etiketler; model placeholder taşması giderilir; switch'ler; stepper; callout; tehlikeli satır. Mevcut ID'ler (`sGeminiKey`, `sAskModel`, `sAskThink`, `sAskWarn`, `sAskShow`, `sAskSize`, `sAskSmall`, `sAskBig`, `sAskClearAll`, `sAskSave`, `sAskProxy`, `sAskUnlink`) korunur.
- `#mBackup`: özet kartları, dikey butonlar, `.note` düzeltmesi; `#btnBackup`, `#btnRestore`, `#storageNote` ID'leri korunur.
- **Kabul:** Yedek indir/geri yükle akışı değişmeden çalışıyor; sor ayarları kaydet/bağlantı kaldır/temizle çalışıyor; modal tek ekrana sığıyor veya düzgün kayıyor.

### Faz 5 — Tutarlılık, erişilebilirlik, doğrulama
- `style.css` içinde token tanıtımı; Orbit ve ayar ekranlarındaki sabit renk taraması (`grep '#[0-9a-fA-F]\{6\}' app.js`), dark/E-Ink kontrolü.
- Dokunma hedefleri ≥44px (küçük pill'ler satır içinde olduğu için sorun değil; bağımsız butonlara dikkat), `:focus-visible` çerçevesi, `aria-label`/`aria-pressed`.
- Görsel doğrulama matrisi: 390×844 + 360×800; açık / koyu / E-Ink; `prefers-reduced-motion`; koyu temada swatch'lar.
- `npm test` ve gerekli yeni testler; sürüm yükseltilecekse 4 nokta (`android/app/build.gradle`, `app.js` `APP_VERSION`, `version.json`, `sw.js` `CACHE`) senkronu ve `PROJE_REHBERI.md` notu (mevcut kural).

---

## 4. Riskler ve Sınırlar
- **"Varak'a sor" aktarım kapsamı beklemede** (`PROJE_REHBERI.md`): bu plan yalnız arayüz/ayar düzenidir; okunan-kısım davranışına, modele gönderilen metne dokunulmaz.
- **Kişisel URL yasağı:** Bağlantı ekranı örnekleri `ornek.com` gibi nötr adreslerdir; kodda varsayılan sunucu adresi tanımlanmaz.
- **4 noktada sürüm eşitleme** kuralı korunur; yeni dosya eklenirse `scripts/build-www.js`, `sw.js` `SHELL`, `.github/workflows/android.yml` listelerine eklenir.
- **Geriye uyumluluk:** Tüm mevcut ayar anahtarları (`settings-core.js`), localStorage/IndexedDB şemaları ve testler değişmeden kalır; yalnız görsel katman ve DOM sunumu değişir.
- **Mockup notu:** `sonrası` görselleri statik HTML mockup'tır; gerçek uygulamada küçük ölçek farkları (satır kırılımı, gerçek font metrikleri, Android emoji/SVG render) oluşabilir. Uygulama sonrası aynı ekran görüntüleri yeniden alınıp karşılaştırılmalıdır.

---

## 5. Görsel Dosya Dizini
`docs/superpowers/visuals/2026-12-20-gorsel-iyilestirme/`
- `rapor.html` — tüm karşılaştırmaları tek sayfada gösteren rapor
- `karsilastirma/01-orbit-merkezi.png`
- `karsilastirma/02-crosspoint-sync.png`
- `karsilastirma/03-crosspoint-sync-koyu-tema.png`
- `karsilastirma/04-yedek-ve-ayarlar.png`
- `karsilastirma/05-baglanti-ayarlari.png`
- `karsilastirma/06-okuma-ayarlari-metin.png`
- `karsilastirma/07-okuma-ayarlari-tema.png`
- `karsilastirma/08-okuma-ayarlari-sistem.png`
- `karsilastirma/09-varaka-sor.png`
- `karsilastirma/10-yedekleme-modali.png`
- `mockup-kaynak/after.html`, `mockup-kaynak/compare.html` — mockup kaynak dosyaları (fontlar için kök `fonts/` klasörüne göreceli yol bekler)

---

## 6. Uygulama Sonucu (2026-12-20)

| Faz | Commit | Özet |
|---|---|---|
| Doküman | `3da92e5` | Plan + 10 öncesi/sonrası görsel + `rapor.html` eklendi |
| Faz 0–1 | `03528d4` | `.note` düzeltmesi, SVG ikonlar, tema tokenları, Orbit Merkezi 2x2 + “Araçlar”, Sync/PDF/Yedek ekranları |
| Faz 2 | `5abb579` | Bağlantı Ayarları: OPDS / KOSync / PDF sekmeleri, kalıcı etiketler, servis başına test, gelişmiş bölüm |
| Faz 3 | `240c4b0` | Okuma Ayarları: A−/A+ stepper, yatay font şeridi, mini “Aa” tema çipleri, bölümlenmiş switch kartları |
| Faz 4 | `c0c2ab4` | Varak’a sor sheet’i (etiketli alanlar, switch, stepper, callout, tehlikeli satır) + Yedekleme özet kartları |
| Faz 5 | bu commit | `:focus-visible` erişilebilirlik çerçeveleri, 360/390 açık-koyu doğrulaması, plan durumu |

**Doğrulama:** `npm test` 193/193; headless Chromium 390×844 ve 360×800’de Orbit hub + Sync + PDF + Yedek + Bağlantı sekmeleri + Aa dört sekmesi + Varak’a sor + Yedekleme modalı açık/koyu temada taşmasız ve konsol hatasız doğrulandı. `tests/ask.test.js` içindeki spoiler uyarısı DOM beklentisi yeni switch yapısına göre güncellendi. Sürüm artırılmadı; APK/CI tetiklenmedi.

**Not:** `antigravity/gemini-helium` alt ajan modeli oturumda mevcut değildi; uygulama ve doğrulama doğrudan yapıldı.
