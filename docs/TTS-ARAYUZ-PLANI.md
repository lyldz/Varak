# Varak — Gemini TTS Aşama 1–3: Arayüz, Deneyim ve Android Arka Plan Entegrasyon Planı

**Durum:** Geçersiz. Bu planın anlattığı kitap oynatıcısı "Varak Dinle Aşama 1" ile kaldırıldı; belge yalnız geçmiş kayıt olarak duruyor.
**Kapsam:** Önce Aşama 1–2 (çekirdek entegrasyonu, Varak Atölye kartı/alt ekranı, ayarlar, okuyucu mini oynatıcı, vurgulama, tema/erişilebilirlik); **sonra** Aşama 3 (Android arka plan oynatma + Web/PWA farkları).
**Çekirdek kod:** `tts-core.js` Codex Aşama 1 tarafından `origin/feat/gemini-tts` dalına yazılıyor; bu belge `tts-core.js` ihracı, `tts.js` UI katmanı, `app.js`/`foliate-bridge.js` kancaları ve dosya haritasını tanımlar. Bu görevde yalnız bu plan dosyası güncellenmiştir.

## Kilitli kararlar (değişmeyecek)

1. **"Varak'a Sor" akışı ve tutamacı (`#footAsk`, `#mAsk`, `.footAsk`, `.askQ`) değişmeyecek.** TTS düğmesi alt çubuğa eklenmez; alt çubukta yalnız mevcut yaprak tutamacı kalır.
2. **E-Ink teması pasif kalacak** (`EINK_THEME_ENABLED = false`); `body[data-theme=eink]` bloklarına dokunulmaz. Yeni TTS bileşenleri 9 aktif temadan türetilen token'larla boyanır, E-Ink için özel dal açılmaz.
3. **Varsayılanlar ve sınırlar:** `ttsEngine = 'gemini'` (`'device'` seçilebilir); `ttsModel = 'gemini-3.8-flash-tts'` (`'gemini-3.8-flash-lite-tts'` seçilebilir); `ttsVoice = 'Kore'`; `ttsRate = 1.0` (aralık `0.5–2.0`, adım `0.1`); `ttsPrefetch = 2` (aralık `0–3` paragraf); `ttsAutoFallback = true`.
4. **İki Gemini API anahtarı ve kesin sır sözleşmesi:** birincil `geminiTtsKey1`, yedek `geminiTtsKey2`. Web'de `sessionStorage` anahtarları `varak.geminiTtsKey1` / `varak.geminiTtsKey2`; Android'de mevcut `VarakSecrets`/`VarakNative` AES-GCM şifreli JSON'u (`geminiTtsKey1/2` alanları). Anahtarlar `localStorage`'a, JSON yedeğine, loga veya UI metnine girmez. Birincil limit/kota/`429`/`403` engeline takılınca `ttsAutoFallback` açıkken otomatik `geminiTtsKey2`'ye geçilir.
5. **`tts-core.js` kesin ihraçları (`window.VarakTtsCore`):** `splitTtsChunks`, `pcm16ToWav`, `createGeminiTtsClient`, `synthesizeSample`, `createTtsSecretStore`, `createTtsAudioCache`, `createTtsPrefetcher`, `createTtsPlaybackController` (§4.3). Ayarlarda tek dokunuşla **"Örnek Dinle"** (`synthesizeSample` + aynı yedek geçiş zinciri) bulunur.
6. **Orbit adlandırma değişimi (iç ID'ler bozulmadan):** Kullanıcıya görünen merkez başlığı **"Varak Atölye"**, alt gezinme sekmesi **"Atölye"**, geri etiketi **"Varak Atölye'ye dön"**; yardım metinleri "Atölye" olur. Gerçek sunucu/ürün adı **BookOrbit** korunur; kullanıcıya görünen ve sunucuyu kasteden kısa "Orbit" metinleri ("Orbit'e gönder", "Orbit'te ara", "Orbit (OPDS) adresi", "Orbit girişi başarısız" vb.) **"BookOrbit"** olarak netleştirilir. `#paneOrbit`, `#orbSub*`, `#orb...`, `data-p="orbit"`, `data-osub`, fonksiyon/değişken adları değişmez.
7. **Tasarım sistemi:** yalnız `docs/DESIGN.md`'deki anlamsal token'lar (`style.css` `:root` + 9 tema + koyu ortak blok); sabit `#hex` yok; tüm etkileşim hedefleri **≥ 44×44 px**; metin kontrastı **WCAG AA ≥ 4.5:1**; **`prefers-reduced-motion`** altında TTS animasyon/geçişleri kapalı (mevcut global kural `style.css:119` zaten kapatır, yine de `#ttsBar`/`#mTtsSet` için açık `transition:none` eklenir).
8. **Okuyucu girişi ve yerleşim:** Üst panelde (`#bar`) **`#btnTts` kulaklık simgesi** (`#btnAa` ile `#btnMark` arası), **`#ttsBar`** mini oynatıcı ve 9 tema token'lı cümle/paragraf vurgusu korunur. TTS ayarlarının kanonik yeri **Varak Atölye → tam genişlik "Sesli Okuma" kartı → `#orbSubTts` alt ekranı**; okuma içi **Aa → Sistem** ve mini oynatıcı kısayolu aynı formu **`#mTtsSet`** modalında açar. Kart `0/4 Bağlı` sunucu sayacına dahil edilmez.

---

## 1. Ayarlar → Sesli Okuma bölümü

### 1.1 Nerede açılır? (Varak Atölye kartı + alt ekran + `#mTtsSet`)

Mevcut hub: `#orbHubView` içinde 2x2 dört kart (`BookOrbit`, `CrossPoint Sync`, `PDF Çevirici`, `Varak'a sor`) ve altında "Araçlar" başlığıyla tam genişlik `Yedek & Ayarlar` (`#orbSubBackup`). TTS ayarları **`#orbSubBackup` içine gömülmez**; merkezde kendi kartı ve kendi alt ekranı olur:

- **Kart (kanonik giriş):** 2x2 kartların hemen altına, aynı `#orbHubGrid` içinde tam genişlik yeni **`Sesli Okuma`** kartı (`button.orbHubCard.orbHubWide`, `data-osub="tts"`, `grid-column:1/-1`, kulaklık ikonu, başlık `Sesli Okuma`, alt başlık `Gemini TTS · cihaz sesi`, `#orbStTts` durum rozeti: `Hazır` / `Anahtar yok` / `Kapalı`). Bu kart `0/4 Bağlı` sunucu sayacına ve `renderOrbitStatus` sayaç formülüne **dahil edilmez**; yalnız kendi rozeti güncellenir. `"Araçlar"` bölümü (Yedek & Ayarlar) olduğu gibi kalır.
- **Alt ekran (kanonik ayar yeri):** `#orbSubView` içine yeni `<div id="orbSubTts" class="orbSubPanel" hidden>`; `ORB_SUB_META.tts = { title: 'Sesli Okuma', sub: 'Gemini TTS · cihaz sesi', cls: 'orbIcTts', act: 'Örnek Dinle', icon: 'headphones', onAct: () => playTtsSample() }`. `openOrbitSub('tts')` özel dalı `renderOrbitSubTts()` çağırır; `renderOrbitStatus` `orbitSub === 'tts'` iken paneli tazeler; geri düğmesi `closeOrbitSub()` ile Varak Atölye'ye döner.
- **İçerik (tümü burada):** Motor, Model, Ses, Hız, Öntampon, Otomatik yedek geçişi; birincil `geminiTtsKey1` / yedek `geminiTtsKey2` masked alanları, "Kayıtlı / Kayıtlı değil" rozetleri, silme düğmeleri; **"Örnek Dinle"** düğmesi ve etkin yuva/hata rozeti. Form tek bir `renderTtsSettings(container)` bileşeninden üretilir ve aynı `saveTtsSettings()` fonksiyonuyla kaydedilir.
- **Okuma içi kısayollar:** Okuma ayarları → Sistem sekmesine `{ t: 'action', lab: 'Sesli okuma ayarları', run: () => openTtsSettings() }` eklenir (`SCHEMA.sys`, `app.js:5240` civarı); mini oynatıcıdaki anahtar/hata rozetinden "Ayarlar" kısayolu da aynı yeri açar. Bunlar **aynı `renderTtsSettings` formunu `#mTtsSet` modalında** gösterir (`section.modal.sheet`, `role="dialog"`, `aria-modal="true"`, `aria-labelledby="ttsSetTitle"`, `.card.tall` + `.aaGrab` + `.mHead` + `.mBody` + `.mFoot`, `#mAskSet` kalıbı `index.html:457–507`).
- **Adlandırma:** Hub başlığı `Varak Atölye`, alt sekme `Atölye`, geri `aria-label="Varak Atölye'ye dön"`; yardım metinleri `Atölye` (`Orbit > PDF Çevirici` → `Atölye > PDF Çevirici`, `İçe aktarma, Orbit ve bildirim...` → `İçe aktarma, Atölye ve bildirim...`). Sunucuyu kasteden "Orbit" metinleri `BookOrbit` olur: `BookOrbit'e gönder`, `BookOrbit'te ara`, `BookOrbit (OPDS) adresi`, `BookOrbit girişi başarısız`, `BookOrbit kütüphaneleri alınamadı`, `BookOrbit kütüphanesine yükleme yetkin yok`, `BookOrbit yükleme hatası`, `Örnek kitap BookOrbit'e gönderilmez`, `Bu kitap BookOrbit'te zaten mevcut`; `BookOrbit` adı geçen mevcut metinler (Bağlantı Ayarları, gizlilik, kart, alt ekran başlığı) aynen korunur. DOM ID'leri/sınıfları/fonksiyon adları değişmez.
- `#mTtsSet` kapanınca odak `openModal`/`hideModal` (`app.js:4546–4672`) mevcut odak geri dönüşüyle açan düğmeye döner; `#orbSubTts` alt ekranından çıkış `#orbSubBack` ile Varak Atölye hub'ına döner. Ayarlar `Kaydet`/`Vazgeç` davranışı `#mAskSet` gibidir; alt ekranda da form aynı kaydet düğmesini kullanır.

### 1.2 Yerleşim (tam taslak)

```
┌──────────────────────────────────────────────┐
│  ▁▁▁  (aaGrab)                               │
│  Sesli okuma                          [✕]    │  .mHead (h2#ttsSetTitle)
├──────────────────────────────────────────────┤
│  Bağlantı / motor                            │  .aaGroupLabel
│  ┌────────────────────────────────────────┐  │
│  │ Motor     [ Cihaz  |  Gemini ]         │  │  seg (2 sütun, 44px; varsayılan Gemini)
│  │ Model     [ Flash | Flash-Lite ]       │  │  seg (2 sütun, 44px; varsayılan Flash)
│  │ Ses       [ Kore            ▾ ]        │  │  select (varsayılan Kore)
│  │ Hız       1,0×  ────────────────○──    │  │  range 0.5–2.0 (0.1; varsayılan 1,0)
│  │ Öntampon  2 paragraf  ────○────────    │  │  range 0–3 (varsayılan 2)
│  └────────────────────────────────────────┘  │  .aaListCard / .aaGroupCard
│                                              │
│  Gemini API anahtarları                      │  .aaGroupLabel
│  ┌────────────────────────────────────────┐  │
│  │ Birincil anahtar (1)   ● Kayıtlı       │  │  durum rozeti --ok
│  │ [ ••••••••••••••  ] [👁] [🗑]          │  │  passWrap + passEye + 44px sil
│  │ Yedek anahtar (2)      ○ Kayıtlı değil │  │  durum rozeti --mute/--soft
│  │ [ AIza…           ] [👁] [🗑]          │  │
│  │ [ Örnek Dinle ]  Örnek oynatılıyor…    │  │  #ttsSample + #ttsSampleMsg
│  │ yaklaşık iki cümle, Türkçe örnek       │  │  .connHelp
│  └────────────────────────────────────────┘  │
│  ⓘ Etkin yuva: 1. anahtar (birincil)         │  #ttsKeyState (aria-live)
│  ⓘ Yalnız okunan paragraf Google'a gider;    │  .askCallout
│    anahtarlar cihazda şifreli saklanır,      │
│    yedeğe/günlüğe girmez.                    │
│                                              │
│  Davranış                                    │  .aaGroupLabel
│  ┌────────────────────────────────────────┐  │
│  │ [switch] Otomatik yedek geçişi         │  │  .aaSwitchRow (varsayılan AÇIK)
│  │   Birincil limit/kota hatasında yedek  │  │
│  │   anahtara kendiliğinden geçer         │  │
│  └────────────────────────────────────────┘  │
├──────────────────────────────────────────────┤
│  Değişiklikler Kaydet ile uygulanır  [Vazgeç] [Kaydet] │ .mFoot
└──────────────────────────────────────────────┘
```

CSS kalıpları mevcutlardan aynen kullanılır: `.connField`, `.passWrap`, `.passEye`, `.aaChoices`/`.seg` (`[data-cols="2"]`), `.aaSwitchRow` + `.orbSw`, `.aaRange`, `.askCallout`, `.mFoot`. Renkler yalnız `var(--bg)`, `var(--card)`, `var(--soft)`, `var(--surface-input)`, `var(--fg)`, `var(--mute)`, `var(--line)`, `var(--accent)`, `var(--accentSoft)`, `var(--ok/--ok-text)`, `var(--warn/--warn-text)`, `var(--err/--err-text)`, `var(--focus-ring)` token'larıdır.

### 1.3 Kontroller ve davranışları

| Kontrol | Önerilen kimlik / tip | Varsayılan & sınır | Davranış / erişilebilirlik |
|---|---|---|---|
| **Motor** | `#ttsEngine`, `.aaChoices[data-cols="2"]`, `Cihaz` / `Gemini` | `gemini` (Anahtar yoksa çalıştırınca uyarı + Ayarlar bağlantısı; kullanıcı `Cihaz`a geçebilir) | `Cihaz` = web'de `speechSynthesis`, Android'de native `TextToSpeech` köprüsü; `Gemini` = `tts-core.js` + `fetch` + ses tamponu. Seçenek düğmeleri `aria-pressed`, 44px `min-height`. |
| **Model** | `#ttsModel`, `.aaChoices[data-cols="2"]`: `Flash` → `gemini-3.8-flash-tts`, `Flash-Lite` → `gemini-3.8-flash-lite-tts` | `gemini-3.8-flash-tts` (Flash) | Değişiklik bir sonraki parçadan itibaren geçerli; çalan parça kesilmez. Yardımcı metin: "Flash daha doğal ses, Flash-Lite daha hızlı ve ekonomik." |
| **Ses** | `#ttsVoice`, `<select>` | Gemini: `Kore` varsayılan; tts-core'un desteklediği hazır ses listesi (örn. `Kore`, `Puck`, `Aoede`, `Charon`, `Fenrir`, `Leda`, `Orus`, `Zephyr`; ilk sürümde 6–8 ses); Cihaz: platform sesleri | Motor değişince liste yeniden doldurulur; seçili ses yeni motorda yoksa ilk uygun ses + `aria-live` bilgisi. `label for="ttsVoice">Ses</label>`. |
| **Hız** | `#ttsRate`, range `0.5–2.0`, adım `0.1`, çıktı `1,0×` | `1.0` | Cihaz: `utterance.rate`; Gemini: çaların `playbackRate` / native `PlaybackParams` hızı (yeniden API isteği yapmaz). Değer `--dur` animasyonundan bağımsızdır. |
| **Öntampon** | `#ttsPrefetch`, range/seg `0–3` paragraf | `2` | Gemini'de sıradaki paragrafları paralel ön-getirir (`0` = ön tampon kapalı); yüksek değer akıcılık sağlar, kota/RAM tüketimini artırır. Yardımcı metin: "Şu anki paragraftan sonra önceden hazırlanacak paragraf sayısı (0–3)." |
| **Otomatik yedek geçişi** | `#ttsAutoFallback`, checkbox `role="switch"` (`.aaSwitchRow`) | `true` (açık) | Açıkken birincil anahtar `429/403 kota/limit` veya servis hatasında istek yedek anahtarla tekrarlanır; yedek de yoksa hata rozeti gösterilir, kullanıcıya "Yedek anahtar ekle" önerilir. Kapalıyken hata doğrudan gösterilir. |
| **Birincil anahtar** | DOM `#ttsKey1`, sır alanı `geminiTtsKey1`; `type="password"`, `autocomplete="off"`, `spellcheck="false"`, `placeholder="AIza…"` + `.passEye` göster/gizle | boş | `#ttsKey1State` rozeti: "Kayıtlı" (`--ok`) / "Kayıtlı değil" (`--mute`). Sağda 44×44 `trash` düğmesi (`#ttsKey1Del`, `aria-label="Birincil anahtarı sil"`). |
| **Yedek anahtar** | DOM `#ttsKey2`, sır alanı `geminiTtsKey2` (aynı kalıp), `#ttsKey2State`, `#ttsKey2Del` | boş | Aynı davranış; yedek boşken otomatik geçiş yalnız birincil denemeyi yapar. |
| **Örnek Dinle** | `#ttsSample`, `button.outline` (veya `primary`), 44px | — | Tek dokunuşta **sabit, kısa Türkçe örnek metin** sentezlenir (örn. "Varak ile hikâyenin kaldığı yerden devam et. Sessizce açılan her sayfa, yeni bir dünyaya kapı aralar."). Çalan örnek varsa ikinci dokunuş durdurur; düğme `aria-busy` taşır, metni "Örnek Dinle" → "Durdur". Kaydet'e basılmadan **formdaki güncel motor/model/ses/hız ve girilen anahtarlar** ile çalışır; kayıtlı anahtar alanı boş bırakılmışsa güvenli depodaki mevcut değer kullanılır (silme işaretliyse kullanılmaz). |
| **Örnek durumu** | `#ttsSampleMsg`, `role="status" aria-live="polite"` | — | "Örnek oynatılıyor… (birincil anahtar)" / "Birincil anahtar kota verdi — yedek anahtarla oynatıldı" / "Anahtar gerekli: birincil veya yedek anahtar gir" / "Anahtar geçersiz (401/403)" / "Ağ hatası — internet bağlantını kontrol et". Anahtar değeri **asla** metne yazılmaz. |
| **Etkin yuva / hata rozeti** | `#ttsKeyState`, `role="status" aria-live="polite"` | Current slot: `1. yuva (birincil)` | Başarılı istekte aktif yuva; geçici yedekte `2. yuva (yedek) — birincil kota sonrası`; hata durumunda `--err` metni. Ayarlar yeniden açıldığında durum `tts-core` çalışma zamanı durumundan okunur; sayfa yenilenince birincil tekrar denenir. |

> **Örnek Dinle güvenlik notu:** Örnek isteği de doğrudan `tts-core.js` üzerinden gider; anahtarlar URL/query'ye yazılmaz, yalnız Google TTS uç noktasına `x-goog-api-key` başlığıyla gider. Cihaz motorunda ağ isteği yapılmaz. İstek iptal edilebilir olmalıdır (pencere kapanınca `AbortController.abort()` + çalan örnek durdurulur).

### 1.4 Ayar ve anahtar saklama

- **Tercihler (`settings-core.js`):** `createDefaults()` ve `sanitizePrefs()` içine yeni global anahtarlar:
  `ttsEngine: 'gemini'` varsayılan (`'device'` seçilebilir), `ttsModel: 'gemini-3.8-flash-tts'` varsayılan (`'gemini-3.8-flash-lite-tts'` seçilebilir), `ttsVoice: 'Kore'` varsayılan (tts-core listesine karşı doğrulanır; bilinmeyen değer `Kore`'ye düşer), `ttsRate` (0.5–2.0, 0.1 adım, varsayılan `1.0`), `ttsPrefetch` (0–3 tam sayı, varsayılan `2`), `ttsAutoFallback` (boolean, varsayılan `true`).
  `app.js` içindeki `GLOBAL_KEYS` (`app.js:5605` civarı) setine bu anahtarlar eklenir; kitap açıkken de tüm kitaplar için ortak kalır (`P()` kitap prefs'i olsa bile global kaynaktan okunur; `setPref` global kopyayı `gp`'ye yazar).
- **Anahtarlar (`conn` + şifreli depo):** `conn` varsayılanlarına `geminiTtsKey1: ''`, `geminiTtsKey2: ''` eklenir; mevcut `_SECRET_KEYS` (`app.js:153`) listesine `geminiTtsKey1`, `geminiTtsKey2` eklenir. `_secretsJson()` ve `saveConn()` içindeki `ai`/`rest` ayrımına (`app.js:205–240`) dahil edilir; `localStorage`'a **yazılmaz**. Web'de oturumluk `sessionStorage` anahtarları tam olarak **`varak.geminiTtsKey1` / `varak.geminiTtsKey2`**'dir (güvenli köprü yoksa oturum içi yedek yol); Android'de `VarakSecrets` / `VarakNative.getSecrets` AES-GCM dosyası (`MainActivity.java:481–515`) aynı JSON alanlarını opak olarak sakladığı için **Java şifreleme kodu değişmez**. `tts-core.js` ihracı `createTtsSecretStore` bu iki platform yolunu (Android köprü + web sessionStorage) tek arayüzde birleştirir; UI doğrudan bu depoyu kullanır, `saveConn()` ile aynı alan adlarını (`geminiTtsKey1/2`) paylaşır.
- **Yedekleme / gizlilik:** `app.js:4907` (dışa aktarma) ve `app.js:5004` (içe aktarma) ayıklama listelerine `geminiTtsKey1`, `geminiTtsKey2` eklenir; `wipe.js`/veri silme güvenli depoyu ve `varak.geminiTtsKey1/2` sessionStorage anahtarlarını da temizler.
- **Kaydetme anı:** Form `Kaydet`e kadar taslakta tutulur; `Kaydet` tıklanınca `geminiTtsKey1/2` güncellenir → `createTtsSecretStore`/`saveConn()`, tercihler `setPref`/`gp` yazılır, `#ttsKeyState` ve `#orbStTts` yenilenir; `Vazgeç`/`mClose` taslağı atar. Örnek Dinle taslağı kullanır ama kaydetmez.

---

## 2. Okuyucu: Üst çubuk kulaklık düğmesi ve mini oynatıcı

### 2.1 Üst çubukta kulaklık simgesi (`#btnTts`)

**Tam yer:** `<header id="bar">` içinde mevcut okuyucu ikon dizisi korunarak:

```
[#btnBackHome] [#barMid: başlık/yazar] [#btnAa] [#btnTts 🎧] [#btnMark] [#btnMore]
```

- HTML sırası: `#btnAa` (`index.html:35`) → **yeni `#btnTts`** → `#btnMark` → `#btnMore`. Böylece "görüntü/okuma + dinleme" yan yana kalır, en sağdaki menü konumu değişmez.
- Düğme: `<button type="button" id="btnTts" class="ib" aria-label="Sesli okumayı başlat" aria-controls="ttsBar" aria-pressed="false" data-ic="headphones"></button>` (ikon `icons.js` içine `headphones` yolu eklenir; lucide `headphones` yolu kullanılabilir; `data-ic` `fillIcons` ile basılır).
- **Görünürlük:** yalnız kitap açıkken görünür (`body.hasBook #btnTts`); mevcut `style.css:566` kuralında `body.hasBook` dışındaki ikonlar için eklenen gizleme listesine `#btnTts` de girer (`body:not(.hasBook) #btnTts{display:none}`). `chromeOff` ve `focus` durumunda üst çubuk zaten `translateY(-110%)` ile gizlendiği için kulaklık da gizlenir; mini oynatıcı `chromeOff`ta görünür kalır (bkz. §2.2), odak modunda gizlenir.
- **360 px sığma hesabı:**
  - ≤380 px kuralı (`style.css:1880–1884`, `2174–2177`) mevcut 4 ikonu `width:34/36/34/34` + `::after` 44×44 dokunma alanıyla küçültüyor. Yeni `#btnTts` aynı listeye eklenir (`width:34px; height:44px` + `::after` 44×44); toplam ikon genişliği `34*4 + 36 = 172 px` (not: 5 ikonun 4'ü 34, `#btnAa` 36), `padding 4+4=8`, `gap 5*2=10` → **190 px**; `#barMid`'e **170 px** kalır. 2 satırlı başlık `font-size:clamp(15px,4.1vw,19px)` = 15 px ile 170 px'te satır başına ~20 karakter, 2 satırda ~40 karakter taşmadan gösterilir; yazar `text-overflow:ellipsis` ile kırpılır. 381–430 px arasında ikonlar 44×44 görünür: `5*44 + 4*4 gap + 16 padding = 252 px`; 400 px'te başlığa 148 px kalır (mevcut 4 ikonlu düzenden 44 px daha az). **Kabul ölçütü:** 360 px ve 320 px'te yatay taşma (`scrollWidth <= clientWidth`) yok, başlık 2 satır clamp çalışır, her ikonun etkin dokunma alanı ≥44×44 px.
  - `body.hasBook #bar` yüksekliği `calc(var(--sat) + 66px)` ve ikonlar 44×44 olduğundan dokunma hedefi üst çubuk dışına taşmaz; `#btnTts` `flex:none` olur, `#barMid` `flex:1;min-width:0` kalır.
- **Tıklama davranışı (`#btnTts`):**
  1. TTS oturumu yoksa: görünür ilk paragraftan (veya kayıtlı/şu anki sayfa başındaki paragraftan) **okumayı başlatır**, `#ttsBar` mini oynatıcısını açar, `aria-pressed="true"`, `aria-label="Sesli okumayı duraklat"` yapar.
  2. TTS oturumu aktifse: **oynat/duraklat** geçişi yapar (mini oynatıcıdaki ▶/⏸ ile aynı durum); `aria-pressed` oynatma durumunu değil "TTS oturumu açık" durumunu yansıtır, `aria-label` `"Sesli okumayı duraklat"` / `"Sesli okumayı sürdür"` olur. Durdurup kapatmak için mini oynatıcıdaki `✕` (kapat) kullanılır.
  3. Motor Gemini ve iki anahtar da boşsa: okuma başlamaz, `#mTtsSet` açılır ve `#ttsKey1`'e odaklanılır; ayrıca `#ttsSampleMsg` benzeri kısa `toast`/`aria-live`: "Sesli okuma için Gemini anahtarı gerekli ya da Cihaz motorunu seç."
  4. Cihaz motoru Android'de native `TextToSpeech` yoksa/başlatılamazsa `toast`: "Cihaz seslendirmesi kullanılamıyor; Gemini'ye geç."
- **Dokunma hedefi:** 44×44 px (≤380 px'te `::after` ile 44×44); `:focus-visible` `outline:2px solid var(--accent); outline-offset:-2px` (`#readerDock button:focus-visible` kalıbı); `aria-controls="ttsBar"`, `aria-expanded` yerine `aria-pressed` (buton aç/kapa değil oturum durumu). `#btnTts.on` `background:var(--accentSoft); color:var(--accent)`.

### 2.2 Mini oynatıcı `#ttsBar`: yerleşim ve çakışma kuralları

**DOM:** `<nav id="ttsBar" class="ttsBar" role="region" aria-label="Sesli okuma denetimleri" aria-hidden="true" hidden>` (veya `hidden` yerine sınıf ile gizleme; `syncTtsChrome` ile `aria-hidden`/`inert`). `#readerDock`'tan hemen sonra, `#foot`'tan önce eklenir (`index.html:244–269` arası). `role="region"` seçildi çünkü modal değildir; klavye odağı içeride dolaşabilir.

**Konum (tek sabit referans):**
```css
#ttsBar{
  position:fixed;left:max(12px,env(safe-area-inset-left,0px));
  right:max(12px,env(safe-area-inset-right,0px),var(--native-safe-right,0px));
  bottom:calc(max(var(--sab),var(--native-safe-bottom,0px)) + 60px);
  z-index:21;max-width:520px;margin:0 auto;
  display:flex;align-items:center;gap:2px;padding:4px 5px;border-radius:20px;
  background:var(--card);border:1px solid var(--line);
  box-shadow:var(--shadow-md);
  will-change:transform,opacity;
  transition:transform var(--dur-2) var(--ease-out),opacity var(--dur-2) var(--ease-out),visibility 0s linear 0s;
}
```
- `+60px` hem `chromeOn` hem `chromeOff`'ta `#foot` (44 px) + `#scrubWrap` (üstte 15 px taşan kaydırıcı) üstünden güvenli 1 px boşluk bırakır; `#readerDock` ile aynı dikey banttır (`style.css:2150`). Üst çubuk üstte, `#ttsBar` altta olduğundan **üst çubukla çakışmaz**.
- **`chromeOn` (kontroller açık):** `#ttsBar` ile `#readerDock` aynı bandı paylaşmamalıdır. TTS aktifken (`body.ttsOn`) `#readerDock` gizlenir (`opacity:0; transform:translateY(18px); pointer-events:none; visibility:hidden; aria-hidden=true; inert=true`) ve `#ttsBar` onun yerini alır; TTS kapatılınca `#readerDock` geri gelir. Böylece 5'li dock + 5'li TTS çubuğu üst üste binmez, `#jumpCard`/`#selBar`/`#undoBar` (`+126/128px`) ile de çakışmaz.
- **`chromeOff` (normal okuma):** `#readerDock` zaten gizli (`style.css:2151`); **`#ttsBar` tek istisna olarak görünür kalır** (`body.ttsOn.hasBook:not(.focus) #ttsBar` görünür). Böylece kullanıcı tam ekran okurken de duraklat/paragraf ilerlet/kapat'a erişir. `body.ttsOn:not(.chromeOff)` durumunda `#ttsBar` aynı yerde kalır, `#readerDock` gizlenir.
- **`body.focus` (odak modu):** Tüm krom gibi `#ttsBar` da gizlenir (`opacity:0; transform:translateY(18px); pointer-events:none; visibility:hidden; aria-hidden=true; inert=true`); **seslendirme duraklamaz**, arka planda devam eder. Kullanıcı ortaya dokunup odaktan çıktığında çubuk `ttsOn` ise geri gelir ve `aria-live` ile son paragraf duyurulur.
- **`body.scrubbing`:** Kaydırıcı sürüklenirken `#ttsBar` gizlenir ve **seslendirme duraklatılır** (kullanıcı yeni konumu seçerken eski paragraf okunmasın). Kaydırıcı bırakılınca (`#scrubber.onchange`, `app.js:972`) hedef sayfanın ilk paragrafına konumlanılır; TTS çalışıyorduysa oradan devam eder.
- **`body.noTop` / `body.noBot`:** `noBot`ta `#foot` gizliyse `#ttsBar` `bottom:calc(max(var(--sab),var(--native-safe-bottom,0px)) + 12px)` kuralıyla alt güvenli alana iner; `noTop` yalnız üst çubuğu etkiler, alt çakışma yok.
- **Okuma alanı payı (metni örtmeme):** `#reader` mevcut alt payı `body.hasBook:not(.noBot):not(.focus) #reader` (`style.css:139`) 48 px + `--pb`'dir. TTS aktifken 56 px'lik çubuk için ek pay:
  ```css
  body.hasBook.ttsOn:not(.focus) #reader{
    padding-bottom:calc(max(var(--sab),var(--native-safe-bottom,0px)) - var(--sab) + 112px + max(8px,var(--pb)));
  }
  ```
  `112px = 48px (alt bilgi) + 60px (çubuk) + 4px` güvenliği temsil eder; `ttsOn` açılınca/kapanınca Foliate yeniden sayfalanması için `reflow(60, true)` çağrılır (`app.js` `reflow`). Mini oynatıcı açıkken son satır çubuğun altına girmez.
- **Dokunma izolasyonu:** `#readerDock` gibi `pointerdown/touchstart/touchend` olaylarında `stopPropagation` (`app.js:4167–4170` kalıbı), aksi halde çubuk düğmesine dokunmak iframe/`#viewer` click'i tetikleyip `chromeOff`/sayfa çevirme yapabilir.
- **Modal açıkken:** mevcut `.modal` z-index 60 `#ttsBar`'ın üstünde kalır; çubuk görünür kalsa da modal perdesi altında kalır; `syncTtsChrome` modal açıkken `aria-hidden` yapmaz (ses devam eder), yalnız görsel olarak perde altındadır. İstenirse `body:has(.modal:not([hidden]))` yerine JS `anyModalOpen()` ile `inert` uygulanır (planlanan: modal açıkken çubuk `inert`, kapanınca eski haline döner).

### 2.3 Düğmeler ve durumlar

`#ttsBar` içeriği (5 kontrol, tümü `min-width:44px; min-height:46px`, `#readerDock button` stiliyle uyumlu):

| Düğme | Kimlik | İkon / metin | `aria-label` | Davranış |
|---|---|---|---|---|
| Önceki paragraf | `#ttsPrev` | `stepBack` (veya `⏮`) | "Önceki paragraf" | Bir önceki paragrafa/parçaya atlar; gerekirse sayfayı çevirir, vurguyu günceller. İlk paragrafta devre dışı (`aria-disabled`). |
| Oynat / Duraklat | `#ttsPlay` | `play` ↔ `pause` | "Oynat" / "Duraklat" (durumla değişir) | Çalan parçayı duraklatır/sürdürür; `aria-pressed` oynatma durumu. |
| Sonraki paragraf | `#ttsNext` | `stepForward` (veya `⏭`) | "Sonraki paragraf" | Sonraki paragrafa atlar; son paragrafta kitap sonu/`aria-disabled`. |
| Hız | `#ttsSpeed` | `1,0×` (`.ttsSpeedGlyph`) | "Okuma hızı: 1,0x — değiştirmek için dokun" | Tek dokunuşta `0.8 → 1.0 → 1.2 → 1.5 → 2.0` döngüsü; `ttsRate` tercihini günceller, çalan/kuyruktaki parçalara uygular, etiket güncellenir. |
| Kapat | `#ttsClose` | `close` | "Sesli okumayı kapat" | Seslendirmeyi durdurur, kuyruğu/önbelleği iptal eder, vurguyu kaldırır, `body.ttsOn` sınıfını kaldırır, çubuğu kapatır, `#btnTts` `aria-pressed=false`, odak `#btnTts`'e döner (görünürse; değilse `#viewer`'a `focus({preventScroll:true})`). |

- **Durum / duyuru:** `#ttsPlay` dışında `#ttsBar` içinde görünmez `#ttsStatus` (`role="status" aria-live="polite"`) bulunur; yalnız paragraf geçişlerinde ("Paragraf 3 / 12"), hata durumlarında ve anahtar yedek geçişinde güncellenir (kelime kelime değil, ekran okuyucuyu boğmamak için). Hata durumunda çubukta küçük `--err` nokta/rozet ve `aria-label` ile "Anahtar gerekli — Ayarlar" kısayolu (`#ttsOpenSettings`) gösterilir; anahtar yoksa `#ttsPlay` yerine "Ayarlar" düğmesi öne çıkar.
- **Yükleme durumu:** Gemini ilk parçayı hazırlarken `#ttsPlay` `aria-busy="true"` + hafif `.spin` (mevcut `#readerLoad` spinner'ı; `prefers-reduced-motion`de animasyon kapanır, statik nokta kalır). İptal edilebilir (`AbortController`).
- **Odak yönetimi:** Çubuk `#btnTts` ile açıldığında odak `#ttsPlay`'e taşınır (`preventScroll:true`); `:focus-visible` halkası yalnız klavye girişinde görünür (tarayıcı davranışı). Çubuk gizlenirken (focus/scrubbing/modals) odak içerideyse `blur()` + `inert=true` (`syncReaderChrome`'daki dock kalıbı, `app.js:513–523`). Odak çubukta ve okuma aktifken `Esc` seslendirmeyi duraklatır; `Esc` çubuğu kapatmaz (kapatma yalnız `✕`); `closeUiOnEsc` akışına dokunulmaz.

### 2.4 Aktif cümle / paragraf vurgulama yöntemi

**Hedef:** Okunan paragraf hafif zemin, o an okunan cümle/parça daha belirgin vurgu ile işaretlenir; kullanıcı sayfa çevirse bile vurgu doğru yerde kalır. Foliate içeriği iframe belgelerinde olduğundan DOM'a düğüm eklemek/CFI kırmak risklidir; mevcut **Overlayer annotation** altyapısı kullanılır (`foliate-bridge.js:139–177`, `addAnnotation/removeAnnotation`).

**Token eşleşmesi (9 tema):**
- `style.css` `:root,body` türetilmiş token bloğuna (mevcut `--focus-ring` vb. yanına) eklenir:
  ```css
  --tts-hl-para:color-mix(in srgb,var(--accent) 12%,transparent);
  --tts-hl-sent:color-mix(in srgb,var(--accent) 30%,transparent);
  ```
  Tek kaynak `--accent`/türetilmiş karışım olduğundan `cream/white/sepia/sage/sky/dark/navy/forest/black` temalarının hepsinde otomatik uyum sağlar; sabit hex yoktur. `color-mix` desteklemeyen eski WebView için `tts.js` çalışma zamanında `--accent` değerini okuyup `rgba()` üretir; destek varsa `color-mix` çözümü kullanılır (mevcut `style.css` zaten `color-mix` kullanıyor, minSdk WebView 23 için fallback yine de zararsız).
- Overlayer canvas `fillStyle` CSS değişkenini doğrudan okuyamayabilir; bu yüzden `tts.js` görünmez bir prob elemanına `background-color:var(--tts-hl-sent)` verip `getComputedStyle(...).backgroundColor` ile somut `rgb()/rgba()` elde eder ve `fv.addAnnotation(cfi, color, {type:'tts'})` çağrısına verir. Tema değişince (`restyleAll`/`applyLayout` sonrası `window.VarakTts?.refreshHighlight()`) vurgu yeniden boyanır.

**Kancalar (`foliate-bridge.js` + `tts.js`):**
1. **Bölüm/paragraf çıkarımı:** `foliate-bridge.js` adapterine `ttsCurrentSection()` (canlı `view.renderer.getContents()` içinden `{ index, doc }`; `lastLoc.start.index` yorumda "güvenilmez" olarak işaretli olduğu için kullanılmaz, `app.js:316`), `ttsParagraphs(index, doc)` (blok düğümleri: `p,li,h1..h6,blockquote,pre,figcaption,dt,dd`; `PACE_SKIP` gibi görsel/script atlanır; yumuşak tire `\u00AD` temizlenir; her paragraf `{ text, range, startNode/offset }` döner) ve `ttsCfiForRange(index, range)` (`view.getCFI`) eklenir. Paragraflar `tts-core.js` içinde cümlelere bölünür (Türkçe kısaltma/ondalık sayı korumalı; cümle sınırları orijinal aralık offset'lerine eşlenir).
2. **Vurgu ekleme/kaldırma:** `tts.js` aktif paragraf için `fv.addAnnotation(paraCfi, paraColor, {type:'tts-para'})`, aktif cümle için `fv.addAnnotation(sentCfi, sentColor, {type:'tts-sent'})`; ilerlerken önceki `removeAnnotation` edilir. Mevcut `hookFoliateDoc`/`onShowAnnotation` (`app.js:709`) `type` `tts*` olan annotation'lar için not penceresi açmamalıdır (`if (item?.type?.startsWith('tts')) return;`).
3. **Sayfa takibi:** Okunan paragraf o anki görünür alanda değilse `fv.goTo(paragrafCfi)` çağrılır (gerekiyorsa `fv.next()` yerine doğrudan CFI). Bu çağrı `onRelocated`'ı tetikler; TTS'in kendi ilerlemesi **atlama korumasına takılmamalıdır**: `goTo` öncesi mevcut `trustNav` deseni (`app.js:6088–6095`) kullanılır, `trustNav = true` → `fv.goTo` → `onRelocated`'da `savePlace()` ve `jcUpdate(trusted)`; işlem bitince `trustNav=false`. TTS sırasında kullanıcının manuel sayfa çevirmesi (`onRelocated` `reason !== 'anchor'` ve `ttsDrivenNav` değilse) çalan parçayı durdurur, yeni görünür sayfanın ilk paragrafından devam eder (kullanıcı müdahalesi kazanır); `scrubbing` sırasında ses duraklatılır, `#scrubber.onchange` sonrası yeni konumdan devam eder.
4. **Temizlik:** Kitap kapanışı/değişimi `reader-session.js` oturum kapsamıyla yapılır (`reader-session.js:53` `close` → `session.dispose()`): `resetReader()` içindeki kapatma listesine (`app.js:556–558`) `() => window.VarakTts?.onBookClose()` eklenir. `onBookClose`: sesi durdur, tüm `AbortController`'ları iptal et, speechSynthesis/native servisi kapat, `fv.removeAnnotation` ile tts vurgularını kaldır, `document.body.classList.remove('ttsOn')`, `#ttsBar` gizle, `#btnTts` durumunu sıfırla, `syncReaderChrome()` ve `syncTtsChrome()` çağır. Geç gelen async yanıtlar `session.active`/kitap id kontrolüyle yok sayılır (mevcut `session.guard` deseni). Kitap değişiminde `mountReader` yeni oturumda `ttsOn`'u temiz başlatır; çalma durumu kitaplar arası taşınmaz.

---

## 3. Android Arka Plan Oynatma (Aşama 3)

### 3.1 İzinler ve manifest

`android/app/src/main/AndroidManifest.xml`:
```xml
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK" />
<!-- mevcut: INTERNET, POST_NOTIFICATIONS, REQUEST_INSTALL_PACKAGES -->
```
`<application>` içine:
```xml
<service
    android:name=".TtsPlaybackService"
    android:exported="false"
    android:foregroundServiceType="mediaPlayback" />

<receiver
    android:name="androidx.media.session.MediaButtonReceiver"
    android:exported="true">
    <intent-filter>
        <action android:name="android.intent.action.MEDIA_BUTTON" />
        <action android:name="android.media.browse.MediaBrowserService" />
    </intent-filter>
</receiver>
```
Notlar:
- `targetSdk 35` (Android 15) ve Android 14+ için `foregroundServiceType="mediaPlayback"` ve runtime `startForeground(id, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)` (API 29+; API 23–28 için iki argümanlı `startForeground`) zorunlu; tip kaldırılırsa `SecurityException` oluşur.
- `POST_NOTIFICATIONS` zaten var (`AndroidManifest.xml` sonu) ve `MainActivity.Native.requestNotificationPermission()` / `VarakNotifications.canPost()` mevcut (`MainActivity.java:298–314`). İzin yoksa ses çalabilir ama kilit ekranı/bildirim kontrolleri görünmez; `#mTtsSet` içinde "Bildirim izni — medya kontrolleri için gerekli" satırı ve izin isteme kısayolu önerilir. MediaSession `MediaStyle` bildirimi için izin istenir ama Android 13+ izin reddinde FGS bildirimi görev yöneticisinde görünür; ses yine çalar.
- `WAKE_LOCK` gerekmez (MediaPlayer/AudioTrack + FGS sesi aktif tutar; CPU ekran kapalıyken uyanık tutulur). `MODIFY_AUDIO_SETTINGS` gerekmez; ses odağı `AudioManager` ile alınır. `MediaButtonReceiver` yalnız sertifikalı medya tuşu için manifest'te beyan edilir; marka/oynatıcı çakışmasını `MediaSessionCompat` önceliği yönetir.
- Android 12+ (API 31+) arka planda FGS başlatma kısıtı: kullanıcı uygulamadayken (üst çubuktaki kulaklık veya mini oynatıcı) başlatıldığı için sorun yok; bildirim eyleminden gelen `startService` çağrıları (`ACTION_NEXT/PREV/STOP`) servis zaten çalışırken `onStartCommand` ile işlenir; uygulama kapalıyken `MediaButtonReceiver` `ForegroundServiceDidNotStartInTimeException` riskini önlemek için `try/catch` + gerekirse bildirimi güncelle.

### 3.2 Sınıflar, bağımlılıklar ve hafif yaklaşım (RAM/CI uyumlu)

**Bağımlılık:** Mevcut `build.gradle` bağımlılıklarına yalnızca **`implementation "androidx.media:media:1.7.0"`** eklenir (MediaSessionCompat + MediaStyle + MediaButtonReceiver; `androidx.core`/`appcompat` zaten var; APK etkisi ~100–200 KB, Gradle cache/CI süresi düşük). **Media3/ExoPlayer eklenmez** (birkaç MB + sınıf yükü + RAM; basit PCM/WAV kuyruğu için gereksiz). `org.gradle.jvmargs=-Xmx1536m` (`android/gradle.properties:11`) ve `--no-daemon` CI build değişmez; yeni eklenti/Google servis yok.

**Yeni Android sınıfları (hepsi küçük, tek dosya):**
1. **`TtsPlaybackService.java`** (`Service` + `MediaSessionCompat`):
   - `onCreate`: `MediaSessionCompat` oluşturur, `setCallback` ile `onPlay/onPause/onSkipToNext/onSkipToPrevious/onStop`, `AudioManager.requestAudioFocus` (API 26+ `AudioFocusRequest`, altı `requestAudioFocus`), `ACTION_AUDIO_BECOMING_NOISY` için `BroadcastReceiver` (kulaklık çekilince duraklat), `ensureChannels` + `NotificationChannel` (aşağıda).
   - **Oynatıcı:** `android.media.MediaPlayer` (dosya/URI tabanlı, WAV/MP3/OGG destekler) veya düşük gecikmeli PCM için `AudioTrack` + `WAV` başlıksız bayt akışı; öneri: **WAV/PCM parçalarını `cacheDir/tts/` altında geçici dosyaya yazıp `MediaPlayer.setDataSource(path)`** ile sırayla çalmak; tek parça bitince `onCompletion` ile kuyruktaki sonraki dosyaya geç, kuyruk boşsa JS'ten `next` sinyali iste veya kapan. `setPlaybackParams` ile hız (`ttsRate`) uygulanır. Sessizlik/gapless için MediaPlayer'ları önceden hazırlama (`prepareAsync`) veya iki MediaPlayer dönüşümlü kullanılabilir; bellek dostu tercih: tek MediaPlayer + önündeki 1 parçayı `prepareAsync` ile hazırlama.
   - **Kuyruk & JS köprüsü:** JS'ten gelen parça `{ id, path, paragraphIndex, cfi, last, title, chapter }` meta verileriyle kuyruğa eklenir; servis çalarken paragraf değişiminde `MainActivity` WebView'ına `window.varakTtsNativeEvent({type:'progress', paragraphIndex, cfi, playing})` ile haber verir (ana thread `post(() -> webView.evaluateJavascript(...))`). Önbellek azalınca (`queue.size() <= 1`) `window.varakTtsNativeNeedChunks(önbellekSayısı)` çağrısı yapar; JS `tts-core` prefetch'i yeni parçaları `VarakNative.ttsEnqueue(...)` ile gönderir. Uygulama arka plandayken WebView renderer'ı yaşadığı sürece bu çağrı çalışır; FGS aynı süreçte process önceliğini artırır. **Sınır:** OEM pil optimizasyonu WebView'ı öldürürse Gemini ağı için yeni parça üretilemez; çalınan önbellek biter ve servis duraklar (cihaz motoru native `TextToSpeech` ise çalmaya devam eder). Geliştirme notu: ileride Gemini isteğini native'e taşımak (şifreli anahtarı native okur) bu riski kaldırır; ilk sürümde anahtar WebView güvenli deposunda kalır.
   - **Bildirim:** `NotificationCompat.Builder` + `MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0,1,2)`; aksiyonlar `[Önceki] [Oynat/Duraklat] [Sonraki]` (+ genişletilmiş görünümde Kapat). `setSmallIcon(R.drawable.ic_stat_varak)`, `setColor` mevcut `VarakNotifications.ACCENT_COLOR` (`#C45B35` kabul edilmiş mevcut istisna; yeni hex değil), `setContentTitle(bookTitle)`, `setContentText(chapter/paragraf özeti)`, `setOngoing(true)`, `setOnlyAlertOnce(true)`, `setSilent(true)`, `setVisibility(NotificationCompat.VISIBILITY_PRIVATE)` — kilit ekranında kitap adı görünür; istenirse ayarla "Kilit ekranında başlığı gizle" opsiyonu sonraki iş. `contentIntent` `MainActivity`'yi `FLAG_ACTIVITY_SINGLE_TOP|CLEAR_TOP` ile açar. Bildirim buton ikonları için `res/drawable/ic_tts_prev.xml`, `ic_tts_play.xml`, `ic_tts_pause.xml`, `ic_tts_next.xml`, `ic_tts_close.xml` (24dp beyaz vektör, ~0.5 KB x 5) veya ilk sürümde `ic_stat_varak` tekrarı; ayrı vektörler erişilebilir/kaliteli olduğu için önerilir.
   - **Yaşam döngüsü:** `onStartCommand` aksiyonları (`START/ENQUEUE/PAUSE/RESUME/NEXT/PREV/STOP/RATE`), `onDestroy`/`onTaskRemoved`: oynatıcıyı serbest bırak, odağı bırak, `stopForeground(STOP_FOREGROUND_REMOVE)`, `MediaSessionCompat.release()`, `cacheDir/tts` temizliği (veya `MainActivity.onCreate` başında eski `tts/` artıkları temizlenir). `stopSelf` kuyruk bitince. Bildirim `startForeground` çağrısı `onCreate`/`onStartCommand` içinde en geç 5 saniye içinde yapılmalı.
2. **`MainActivity.java` içi `Native` köprüsü** (mevcut `isMainFrameTrusted()` + `isTrustedUrl` kontrolleri korunarak — `MainActivity.java:105–450`):
   - `@JavascriptInterface public boolean ttsSupported()`; `ttsSetConfig(json)` (motor/model/ses/hız/hız/başlık/paragraf); `ttsWriteChunk(base64, mime)` → `cacheDir/tts/<uuid>.wav` dosyasına yazar, path döndürür (dosya adı **sunucudan gelen değil**, native üretir; path traversal yok; boyut üst sınırı örn. 8 MB); `ttsEnqueue(json)`; `ttsPlay() / ttsPause() / ttsResume() / ttsNext() / ttsPrev() / ttsStop() / ttsSetRate(v)`; `ttsGetState()` (JSON: `{playing, paragraphIndex, cfi, queueLen}`). Tümü origin doğrulamalı; UI thread'e `runOnUiThread` ile `startForegroundService`/`startService` çağrısı.
   - Native → JS olayları: `window.varakTtsNativeEvent(json)` (`progress`, `state`, `error`, `needChunks`, `ended`, `audioFocus`), `sendCapture`/`notifyUpdate` kalıbıyla (`MainActivity.java:618–630`).
   - **Cihaz motoru:** `TextToSpeech` (`android.speech.tts.TextToSpeech`, `Locale("tr","TR")`) servis içinde veya `MainActivity` köprüsünde; WebView'da `window.speechSynthesis` genellikle yoktur/boştur, bu yüzden Android'de "Cihaz" motoru **native TTS** ile çalışır. `UtteranceProgressListener` ile paragraf ilerlemesi aynı `varakTtsNativeEvent` kanalından bildirilir; kuyruk `QUEUE_ADD`; hız `setSpeechRate`. Native TTS ile de aynı MediaSession/FGS + bildirim kullanılır, böylece ekran kapalıyken okuma sürer. Native TTS sesi yoksa `ttsSupported`/hata olayı JS'e döner.
   - `MainActivity` `onDestroy` uygulama kapanırken servis `stopService` (normal `finish` dışında arka planda çalmaya devam etmesi için `onTaskRemoved` davranışı ayrıca test edilir).
3. **`VarakNotifications.java`:** `CH_TTS_PLAYBACK = "varak_tts_playback"` kanalı `IMPORTANCE_LOW`, `setShowBadge(false)`, ses/titreşim yok; `ensureChannels()` içine eklenir (`VarakNotifications.java:40–65`). Bildirim üretimi serviste yapılır; `VarakNotifications`'a ortak `buildTtsNotification(...)` veya sabitler eklenir (mevcut `ACCENT_COLOR` korunur).
4. **WorkManager notu:** Mevcut `ReadingReminderWorker`/`UpdateCheckWorker` (`androidx.work:work-runtime:2.9.1`) yalnız periyodik/ertelenmiş iş içindir; **sürekli ses oynatma WorkManager ile yapılmaz** (10 dk sınırı, öncelik ve ses odağı yanlış). WorkManager yalnız isteğe bağlı eski `cacheDir/tts` temizliği için kullanılabilir; gerekirse yeni bağımlılık eklenmez.

### 3.3 Web/PWA ile farklar

| Konu | Android (Capacitor) | Web / PWA |
|---|---|---|
| Arka plan ses | `TtsPlaybackService` (FGS + MediaSession + MediaPlayer/AudioTrack veya native TTS); ekran kapalı/başka uygulamada devam eder | Sayfa içi `HTMLAudioElement` kuyruğu / Web Audio; sekme arka plana alınınca ses genelde devam eder ama **Service Worker ses çalamaz** ve arka planda fetch/timer kısıtlanır; ön tampon kritik. Ekran kapatma/işletim kısıtları tarayıcıya bağlıdır. |
| Bildirim / kilit ekranı | Uygulama kendi `MediaStyle` bildirimi; aksiyonlar native `MediaSession` | `navigator.mediaSession.metadata` + `setActionHandler('play'/'pause'/'previoustrack'/'nexttrack'/'stop')`; bildirim görünümü Chrome/OS'a bağlı, özel aksiyon ikonları yok; `navigator.mediaSession.playbackState` güncellenir. |
| Cihaz motoru | Native `android.speech.tts.TextToSpeech` (WebView `speechSynthesis` yok) | `window.speechSynthesis` (`getVoices()`, `tr-TR` varsa öncelik); arka planda tarayıcıların çoğu konuşmayı duraklatabilir — arka plan için Gemini önerilir. |
| İzin / FGS | `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `POST_NOTIFICATIONS` | İzin gerekmez; otomatik oynatma kısıtı için ilk kullanıcı dokunuşu (`#btnTts`/`#ttsPlay`) gerekir. |
| Anahtar deposu | `VarakSecrets` AES-GCM (AndroidKeyStore) | `localStorage`'da tutulmaz; oturumda `sessionStorage` / mevcut güvenli köprü yoksa yalnız oturum belleği; yedekte yok. |
| Önbellek / offline | Audio parçaları `cacheDir/tts`; uygulama kapanınca silinir | Blob URL'ler oturum ömrü; SW yalnız uygulama kabuğunu (`sw.js` `SHELL`) cache'ler; TTS API yanıtları cache'lenmez. |
| Arka plan durum senkronu | Servis `progress` olayı gönderir; WebView döndüğünde `ttsGetState()` ile highlight/paragraf senkronlanır | `audio.onended` + `visibilitychange`; MediaSession action handler'ları aynı `tts.js` kontrolcüsünü çağırır. |

---

## 4. Somut dosya & kanca haritası (uygulama sırası)

### 4.1 Web kabuğu ve modüller

| Dosya | Satır / bölge | Yapılacak değişiklik |
|---|---|---|
| `index.html` | 17 (`style.css?v=80`), 977–1006 script sırası | CSS sürümünü artır; `tts-core.js` (core; `ask-core.js` sonrası) ve `tts.js` (UI; `ask.js` sonrası) script etiketlerini ekle; yeni sürüm sorguları. |
| `index.html` | 130–190 (`#paneOrbit` / `#orbHubView`), 196, 239 | Adlandırma: `<h1>Varak Atölye</h1>`, alt gezinme sekmesi `<small>Atölye</small>`, geri `aria-label="Varak Atölye'ye dön"`; yardım metinleri Atölye; DOM ID'leri korunur (`#paneOrbit`, `data-p="orbit"`). **`Sesli Okuma` kartı** 2x2 kartların altına aynı `#orbHubGrid` içinde `button.orbHubCard.orbHubWide` (`data-osub="tts"`, `style` yerine CSS `grid-column:1/-1`) olarak eklenir; `#orbStTts` durum rozeti; 0/4 sayacına girmez. `#orbSubView` içine `#orbSubTts` paneli (`#orbSubPdf` sonrası, `#orbSubBackup` öncesi) eklenir. |
| `index.html` | `<header id="bar">` satır 20–40, `#btnAa` satır 35 sonrası | **`#btnTts`** düğmesini `#btnAa` ile `#btnMark` arasına ekle (`data-ic="headphones"`, `aria-label`, `aria-controls="ttsBar"`, `aria-pressed="false"`). |
| `index.html` | 244–269 ( `#readerDock` sonrası, `#foot` öncesi) | **`#ttsBar`** mini oynatıcı işaretlemesi: `#ttsPrev`, `#ttsPlay`, `#ttsNext`, `#ttsSpeed`, `#ttsClose`, görünmez `#ttsStatus` (`aria-live=polite`), hata/Ayarlar kısayolu. |
| `index.html` | 457–507 (`#mAskSet` komşuluğu) | **`#mTtsSet`** bottom-sheet modal işaretlemesi (§1.2); `role="dialog" aria-modal="true" aria-labelledby="ttsSetTitle"`; aynı form bileşenini taşıyan kap (`#mTtsBody`); tüm girişlerin `<label for>` bağlantıları; 44px düğmeler. |
| `style.css` | 60–70 (`:root,body` türetilmiş token) | `--tts-hl-para`, `--tts-hl-sent` token'larını `color-mix` ile ekle (sabit hex yok; `tests/design-tokens.test.js` kuralına uygun). |
| `style.css` | 139 (`#reader` alt payı), 2150–2170 (`#readerDock` blokları) | `#ttsBar` blokları, `body.ttsOn` kuralları (`#readerDock` gizleme, `#reader` alt payı), `chromeOff`/`focus`/`scrubbing`/`noBot` durumları, `#ttsBar button` 44×46, `:focus-visible`, `prefers-reduced-motion` (global kural yeterli + açık `transition:none`), koyu tema gölge ayarı (token'larla). |
| `style.css` | 1879–1884, 2174–2177 (≤380px ve 44px kuralları) | `#btnTts`'i `body.hasBook` ikon genişlik/listelerine ekle; ≤380px'te `width:34px` + `::after` 44×44; 360px taşma testi. |
| `style.css` | 1568–1569 (`#mAskSet` form görünürlük kalıbı), 441–490 (`.aaChoices`, `.passWrap`, `.aaSwitchRow`) | `#mTtsSet` ve `#orbSubTts` ortak form stilleri (`#ttsKey1/2` durum rozetleri `.ttsKeyState`, `.ttsKeyHead`, `.ttsSampleRow`, `.ttsSampleMsg`; renkler yalnız token); `.orbHubCard.orbHubWide{grid-column:1/-1}` (mobil 2 sütunda tam genişlik), `#orbStTts` durum pill'i. `#mAskSet`/`#mAsk`/`.footAsk`/eink bloklarına **dokunma**. |
| `icons.js` | `icons` nesnesi | `headphones`, `play`, `pause`, `stepBack`, `stepForward` (ve gerekirse `volume`) yollarını ekle; `data-ic` ile `fillIcons` otomatik basar. |
| `settings-core.js` | `createDefaults`, `sanitizePrefs` (dosya tamamı 9 KB) | Kilitli varsayılanlar: `ttsEngine: 'gemini'` (`'device'`), `ttsModel: 'gemini-3.8-flash-tts'` (`'gemini-3.8-flash-lite-tts'`), `ttsVoice: 'Kore'`, `ttsRate: 1.0` (0.5–2.0, 0.1 adım), `ttsPrefetch: 2` (0–3 tam sayı), `ttsAutoFallback: true`; `settings.test.js` / `settings-tam.test.js` güncelle. |
| `app.js` | 148–158 (`conn` varsayılanları, `_SECRET_KEYS`) | `geminiTtsKey1`, `geminiTtsKey2` alanları; `_SECRET_KEYS` listesine ekle; `_secretsJson` (`158–163`), `saveConn` (`211–240`), `applyLoadedSecrets` (`243–255`) akışlarına dahil et; web `sessionStorage` adları `varak.geminiTtsKey1/2` (core `createTtsSecretStore` ile aynı). |
| `app.js` | 4907, 5004 (yedek dışa/içe aktarma) | `geminiTtsKey1`, `geminiTtsKey2`'yi güvenli ayıklama listelerine ekle (yedeğe asla girmez). |
| `app.js` | 513–553 (`syncReaderChrome`, `setFocus`), 553–585 (`resetReader`) | `syncTtsChrome()` ekle; `resetReader` kapatma listesine `() => window.VarakTts?.onBookClose()`; `mountReader` TTS durumunu sıfırla; `reflow` tetiklerini `ttsOn` değişiminde çağır. |
| `app.js` | 789–835 (`onRelocated`), 1483–1580 (`hookFoliateDoc`) | TTS sürücülü navigasyonda `ttsDrivenNav`/`trustNav`; manuel sayfa değişiminde TTS'i yeni görünür paragrafa hizala; `hookFoliateDoc` click/tap akışında `#ttsBar` dışı dokunuşlara müdahale etme; TTS annotation `onShowAnnotation` filtresi (`app.js:709`). |
| `app.js` | 4167–4176 (`#readerDock` bağlamaları), 4602–4623 (`syncReaderDockControls`), 4707–4715 (`varakBack`), 5130–5250 (`SCHEMA`), 5615–5650 (`setPref`), 5605 (`GLOBAL_KEYS`) | `#btnTts` tıklama, `#ttsBar` olay izolasyonu, `syncTtsChrome`/dock gizleme; `SCHEMA.sys`'e `Sesli okuma ayarları` aksiyonu; `GLOBAL_KEYS`'e TTS anahtarları; `setPref`/`RERENDER_AA` gerekirse. |
| `app.js` | 6125–6365 (ayar pencereleri kalıbı), 6598–6839 (`ORB_SUB_META`, `renderOrbitStatus`, `openOrbitSub`, `renderOrbitSubBackup`) | `renderTtsSettings(container)` + `saveTtsSettings()` + `openTtsSettings()` (aynı form `#orbSubTts` ve `#mTtsSet` içinde); `renderOrbitSubTts()`; `ORB_SUB_META.tts` ekle; `openOrbitSub` `tts` dalı; `renderOrbitStatus` yalnız `#orbStTts` pill'ini günceller, `0/4` sayacına eklemez; `renderOrbitSubBackup` içine TTS satırı **eklenmez** (`#orbTtsRow` kaldırıldı); `SCHEMA.sys` aksiyonu `openTtsSettings()`; `#mTtsSet` için `hideModal`/`closeModals` akışı (ayar kapanışı sesi kesmez). |
| `app.js` | 5560–5600 (`restyleAll`/`applyLayout`) | Tema değişiminde `window.VarakTts?.refreshHighlight()`; `tts.js` token rengini yeniden çözsün. |
| `reader-session.js` | 53–60 (`close`), 85–110 (`load`) | Yapısal değişiklik gerekmez; TTS temizliği `app.js` `resetReader` kancası + `session.signal` ile yapılır. Yeni testte `session` kapsamı doğrulanır. |
| `foliate-bridge.js` | 220–260 (adapter `currentLocation/getCFI/getLoadedDocs`), 270–360 (`paceText/askSection`), 460–480 (`destroy`) | `ttsCurrentSection()`, `ttsParagraphs(index, doc)`, `ttsCfiForRange(index, range)`, `goTo` sonrası highlight yenileme; `destroy`'da annotation/temp temizliği; `show-annotation` için `{type:'tts'}` item'larını koru. |
| `tts-core.js` | **Codex Aşama 1 (`origin/feat/gemini-tts`)** | Kesin ihraçlar (`window.VarakTtsCore`, UMD/IIFE; `node --test` uyumlu): `splitTtsChunks`, `pcm16ToWav`, `createGeminiTtsClient`, `synthesizeSample`, `createTtsSecretStore`, `createTtsAudioCache`, `createTtsPrefetcher`, `createTtsPlaybackController` (§4.3). Model sabitleri `gemini-3.8-flash-tts` (varsayılan) / `gemini-3.8-flash-lite-tts`, varsayılan ses `Kore`; birincil `geminiTtsKey1` → yedek `geminiTtsKey2` otomatik geçişi. |
| `tts.js` | **Yeni (bu planın Aşama 2 uygulaması)** | `window.VarakTts`: `window.VarakTtsCore` ihraçlarını kullanır (`createTtsPlaybackController`, `createTtsPrefetcher`, `createTtsSecretStore`, `createTtsAudioCache`, `synthesizeSample`); oturum durumu (`idle/loading/playing/paused`), `startFromVisible()`, `onBookOpen/onBookClose`, `toggle/next/prev/stop`, `syncFromNativeState`, `refreshHighlight`, ortak ayar formu/Örnek Dinle, `speechSynthesis`/native/HTMLAudio sürücüleri, `AbortController` yaşam döngüsü, `body.ttsOn` + ARIA senkronu. `app.js`'e bağımlılığı `window.VarakTts` üzerinden gevşek bağ (ask.js kalıbı). |
| `sw.js` | 3 (`CACHE`), 8–30 (`SHELL`) | `tts-core.js`, `tts.js` `SHELL`'e eklenir; aynı sürümde `-pwa1` → **`-pwa2`** (veya son revizyon) artırılır (`DESIGN.md` §4 kuralı). |
| `scripts/build-www.js` | 6 (`files` dizisi) | `tts-core.js`, `tts.js` eklenir; `npm run www` sonrası `node scripts/check-pwa.js origin/main` yeşil olmalı. |
| `.github/workflows/android.yml` | `paths:` listesi | `tts-core.js`, `tts.js` (ve varsa `tests/tts.test.js`) eklenir; aksi halde sadece TTS değişen push'ta APK build tetiklenmez. |
| `package.json` | `scripts.test` | `tests/tts.test.js`, `tests/tts-ui.test.js` (yeni) eklenir; `tests/pwa.browser.js` gerekirse TTS modülü çevrimdışı testi. |

### 4.2 Android dosyaları

| Dosya | Yapılacak değişiklik |
|---|---|
| `android/app/src/main/AndroidManifest.xml` | `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK` izinleri; `.TtsPlaybackService` (`foregroundServiceType="mediaPlayback"`, `exported="false"`); `MediaButtonReceiver` receiver. Mevcut izinler/activity korunur. |
| `android/app/build.gradle` | `implementation "androidx.media:media:1.7.0"` ekle; `versionName`/sürüm artışı **yapılmaz** (plan aşaması). |
| `android/app/src/main/java/io/github/lyldz/varak/TtsPlaybackService.java` | **Yeni:** FGS + `MediaSessionCompat` + `MediaPlayer`/`AudioTrack` + ses odağı + `ACTION_AUDIO_BECOMING_NOISY` + bildirim + JS olay köprüsü + `TextToSpeech` cihaz motoru desteği (§3.2). |
| `android/app/src/main/java/io/github/lyldz/varak/MainActivity.java` | `Native` içine `ttsSupported/ttsWriteChunk/ttsEnqueue/ttsPlay/ttsPause/ttsResume/ttsNext/ttsPrev/ttsStop/ttsSetRate/ttsGetState` (hepsi `isMainFrameTrusted()`); `sendTtsEvent` (`evaluateJavascript`); `onCreate`'de eski `cacheDir/tts` temizliği; `onDestroy` servis kapatma; mevcut `setVolKeys`/bildirim köprüleri korunur. |
| `android/app/src/main/java/io/github/lyldz/varak/VarakNotifications.java` | `CH_TTS_PLAYBACK` kanalı + `ensureChannels()` kaydı + gerekiyorsa ortak TTS bildirim kurucu/sabitleri. |
| `android/app/src/main/res/drawable/ic_tts_*.xml` | Yeni 24dp beyaz vektör medya ikonları (`prev/play/pause/next/close`); mevcut `ic_stat_varak.xml` küçük ikon olarak kalır. |
| `android/gradle.properties`, `variables.gradle` | Değişiklik yok (`-Xmx1536m` yeterli); bağımlılık sürümü istenirse `variables.gradle`'a `androidxMediaVersion = '1.7.0'` eklenebilir. |

### 4.3 `tts-core.js` ↔ `tts.js` ↔ `app.js` sözleşmesi

**Kesin sözleşme (Codex Aşama 1 `tts-core.js` ↔ `tts.js`):** ihraçlar `window.VarakTtsCore` altında birebir bu adlarla bulunur; `tts-core.js` `tts.js`'den önce yüklenir ve `tts.js` başka iç isim tahmin etmeden yalnız bu 8 ihracı kullanır.

- **`splitTtsChunks(text, opts?)`:** paragraf/cümle parçalama; Türkçe kısaltma (`Dr.`, `vb.`, `örn.`), ondalık sayı ve tırnak korumalı; Gemini TTS giriş sınırına göre (örn. 1000–2000 karakter) uzun paragrafı cümle sınırından böler; parça listesi + orijinal offset/sıra bilgisi döndürür.
- **`pcm16ToWav(pcmBytes, { sampleRate, channels })`:** Gemini'nin döndürdüğü PCM16 sesi WAV kapsayıcısına çevirir (Blob/ArrayBuffer; tarayıcı `Audio`/`Blob URL` ve Android dosya yazımı için).
- **`createGeminiTtsClient({ model, voice, rate, secretStore, autoFallback, fetch, onSlotChange })`:** model (`gemini-3.8-flash-tts` varsayılan / `gemini-3.8-flash-lite-tts`), ses (`Kore` varsayılan) ve anahtar yuvasını yönetir; önce `geminiTtsKey1`, kota/limit/`429`/`403`/`5xx`/timeout ve `ttsAutoFallback` açıkken `geminiTtsKey2` dener; `activeSlot`/hata olaylarını `onSlotChange` ile bildirir; hataları normalize eder `{ code: 'quota'|'auth'|'network'|'invalid'|'unknown', status }`.
- **`synthesizeSample({ client, ... })`:** "Örnek Dinle" için sabit kısa Türkçe metni aynı istemci/yedek geçiş zinciriyle sentezler; çalan örnek iptal edilebilir (`AbortSignal`) ve sonucu `{ audio, usedSlot, slot }` benzeri döndürür.
- **`createTtsSecretStore({ bridge?, storage? })`:** `geminiTtsKey1` / `geminiTtsKey2` için okuma, yazma, silme, "kayıtlı mı" durumu; Android'de `VarakSecrets`/`VarakNative` AES-GCM köprüsü, web'de `sessionStorage` anahtarları tam olarak `varak.geminiTtsKey1` / `varak.geminiTtsKey2`; asla `localStorage`'a yazmaz.
- **`createTtsAudioCache(opts?)`:** çözülmüş/WAV parçalar için sınırlı LRU önbellek (`get/set/has/delete/clear`, boyut sınırı); `pcm16ToWav` çıktısını tutar, kitap kapanışında `clear()` edilir.
- **`createTtsPrefetcher({ maxPrefetch, fetchChunk, signal })`:** `maxPrefetch` `0–3` (varsayılan `2`) sıradaki paragrafı ön-getirir; `enqueue(paragraflar)`, `take()`, `abort()`, `clear()`, `size`; aynı anda en fazla `maxPrefetch + 1` parça; hata kuyruğu bozmaz, yeniden dener veya `onError` bildirir.
- **`createTtsPlaybackController({ audio?, cache?, prefetcher?, rate?, onProgress, onEnded, onError, onSlotChange })`:** oynat/duraklat, sonraki/önceki parça, hız (`0.5–2.0`, `playbackRate`; yeniden API isteği yok), kuyruk tüketimi, `AbortController` iptali; tarayıcıda `HTMLAudioElement`/Web Audio, Android Aşama 3'te aynı çağrılar native köprüye bağlanır.
- **Varsayılanlar (settings-core + core ortak):** `ttsEngine: 'gemini'` (`'device'` seçilebilir), `ttsModel: 'gemini-3.8-flash-tts'` (Flash TTS; `'gemini-3.8-flash-lite-tts'` seçilebilir), `ttsVoice: 'Kore'`, `ttsRate: 1.0` (0.5–2.0), `ttsPrefetch: 2` (0–3), `ttsAutoFallback: true`.
- **UI adaptörü (`tts.js`):** `window.VarakTtsCore` yokken net hata (`"tts-core.js yüklenemedi"`); `app.js` yalnız `window.VarakTts?.onBookClose/refreshHighlight/...` opsiyonel çağrıları yapar. Çekirdek birim testleri `node --test` ile tarayıcısız çalışmalı (sahte `fetch`, sahte anahtarlar); `tests/tts.test.js` bu 8 ihracı ve varsayılanları doğrular.

### 4.4 Riskler ve doğrulama listesi

**Riskler / dikkat edilecekler:**
1. **Anahtar güvenliği:** `geminiTtsKey1/2` `localStorage`'a, yedeğe, loga veya UI metnine sızmamalı; web'de yalnız `sessionStorage` (`varak.geminiTtsKey1/2`) veya Android güvenli köprü; `saveConn`/`_secretsJson` dışında kalan `rest`'e yanlışlıkla düşerse düz metin localStorage'a yazılır — `tests/security-stage1/2` ve yeni test bunu doğrulamalı. `#mTtsSet` kapanınca `passEye` alanları `password` tipine döner.
2. **Kota/limit geçişi:** 429/403/503 ayrımı doğru sınıflandırılmalı; yedek anahtar boşken veya geçersizken sonsuz döngü olmamalı (en fazla 2 deneme/parça), kullanıcıya anlaşılır Türkçe hata.
3. **Vurgu ve CFI:** Font/boyut/tema değişiminde Foliate yeniden sayfalarken annotation CFI'leri kayabilir; `restyleAll`/`refreshHighlight` sonrası yeniden ekleme gerekir. `onShowAnnotation`'da TTS annotation'ı not açar; `item.type` filtresi şart. Sayfa dışı paragrafta `goTo` navigasyonu `VarakJump` kartını tetiklememeli (`trustNav`).
4. **Okuma alanı / layout:** `#ttsBar` `#readerDock` veya `#foot`/`#scrubWrap` ile çakışmamalı; `ttsOn` padding değişimi `reflow` çağrılmazsa son satır çubuk altında kalır. 360/320 px üst çubuk taşmamalı. `prefers-reduced-motion`de `#ttsBar` geçişleri kapanmalı.
5. **Android arka plan:** Android 14/15 FGS tipi eksikliği `SecurityException`; `POST_NOTIFICATIONS` reddi; kulaklık çekme ses odağı; OEM pil kısıtı WebView'ı öldürünce Gemini önbelleği bitince duraklama (dokümante; cihaz motoru etkilenmez). Servis sızıntısı/bildirim takılması: `onDestroy` + kapanışta `stopForeground`/`release`. `cacheDir/tts` temizliği.
6. **WebView/Capacitor:** Native köprüye eklenen metotlar mevcut `isMainFrameTrusted`/`isTrustedUrl` kontrollerini atlamamalı; `SUBFRAME_GUARD_JS` iframe'lerde `VarakNative`'i kaldırıyor (mevcut davranış korunur). Base64 parça aktarımı büyük paragraflarda bellek sıçraması yapabilir; parça başına boyut sınırı + teker teker yazma.
7. **Testler / korunan alan:** `#mAsk`, `.footAsk`, `#mAskSet`, pasif E-Ink bloklarına dokunulmamalı (`tests/ask-redesign.test.js`, `tests/a11y.test.js`); `#readerDock` 5 düğme sözleşmesi korunmalı (`tests/one-handed.test.js`; TTS düğmesi üst çubukta olduğu için bu test kırılmaz, yeni üst çubuk testi eklenir). `style.css`'te yeni sabit hex yazılmamalı (`tests/design-tokens.test.js`); yeni modal `role="dialog" aria-modal="true" aria-labelledby` taşımalı (`tests/a11y.test.js`). `sw.js` `SHELL` + `www/` + `.github/workflows/android.yml` `paths:` senkronu (`node scripts/check-pwa.js origin/main`).

**Doğrulama listesi:**
- **Birim/Node:** `npm test` (özellikle `settings`, `settings-tam`, `design-tokens`, `a11y`, `one-handed`, `reader-session`, `ask-redesign`, `security-stage1/2`, yeni `tts` testleri); `npm run www` + `node scripts/check-pwa.js origin/main`; `npm run test:pwa` (Playwright çevrimdışı kabuk yeni `tts-core.js`/`tts.js` içeriyor mu, cache revizyonu).
- **Chromium (Playwright/elle, 430×850 + 360×800 + 320×700, açık/koyu + `reducedMotion: 'reduce'`):**
  - Ayarlar: **Varak Atölye → Sesli Okuma kartı → `#orbSubTts`** açılır; aynı form Aa → Sistem ve mini oynatıcı kısayoluyla `#mTtsSet` modalında açılır; alt gezinme sekmesi `Atölye`, geri etiketi `Varak Atölye'ye dön`, hub başlığı `Varak Atölye`; BookOrbit sunucu metinleri korunmuş, kısa `Orbit` sunucu metinleri `BookOrbit` olmuş; `0/4 Bağlı` sayacı yalnız 4 sunucuyu sayar, `#orbStTts` ayrı rozet; tüm kontroller klavye/TalkBack adına sahip; 9 tema + Otomatik'te token renkleri; masked alanlar, göz ikonu, "Kayıtlı/Kayıtlı değil", silme, Kaydet/Vazgeç; Örnek Dinle: anahtarsız hata, geçerli anahtarla çalar, birincil kota mock'unda yedek anahtara geçiş ve `#ttsSampleMsg` duyurusu; ayarlar kapanınca odak geri döner.
  - Üst çubuk: 360/320 px taşma yok; `#btnTts` `#btnAa` ile `#btnMark` arasında; ≥44×44; tıklayınca okuma başlar, `aria-pressed`/`aria-label` güncellenir; anahtarsız durumda Ayarlar açılır ve odak `#ttsKey1`'e gider.
  - Mini oynatıcı: chromeOff'ta görünür, chromeOn'da `#readerDock` ile yer değiştirir (ikisi birlikte görünmez), odakta gizlenir (ses devam eder), scrubbing'de gizlenir+duraklar ve bırakınca yeni konumdan sürer; `#footAsk`/alt çubuk düzeni bozulmaz; son satır çubuk altına girmez; oynat/duraklat, önceki/sonraki paragraf, hız döngüsü (0.8/1.0/1.2/1.5/2.0), kapat; kapatınca vurgu kalkar, `#readerDock` geri gelir, odak `#btnTts`'e döner; kitap kapatma/değiştirme/başka kitap açma sırasında ses/vurgu/abort temizlenir.
  - Vurgulama: aktif paragraf + cümle 9 temada okunur (kontrast/renk token'ı), tema değişince yenilenir, manuel sayfa çevirmede yeni sayfanın ilk paragrafına hizalanır, `VarakJump` kartı tetiklenmez, seçim/not etkileşimi kırılmaz.
- **Android cihaz (Varak Deneme APK, gerçek telefon):** `npm run sync` + `./gradlew assembleDebug` (CI: `./gradlew assembleDebug --no-daemon`, RAM 1536m, yeni bağımlılık indirme süresi kabul edilebilir); Android 14/15'te FGS başlar, bildirim + kilit ekranı medya kontrolleri (önceki/oynat/duraklat/sonraki/kapat) çalışır; ekran kapalıyken 5+ dk arka planda çalar; bildirim izni reddedilince ses çalar/uyarı doğru; kulaklık çekilince duraklar; telefon çağrısında audio focus; uygulama arka plandan dönünce highlight/paragraf senkronu (`ttsGetState`); WebView süreci öldürülürse davranış (dokümante sınır); cihaz motoru native TTS ile Türkçe ses ve hız; `cacheDir/tts` temizliği; uygulama kapatma/temizleme sonrası servis kapanır; TalkBack ile üst çubuk kulaklık ve mini oynatıcı okunur; 360 px telefon yatay/dikey taşma yok; E-Ink pasif ve "Varak'a Sor" değişmemiş.

---

### Aşama sırası (uygulama için)

0. **Bekleme:** Codex Aşama 1 `origin/feat/gemini-tts` dalına push edene kadar Aşama 2 uygulamasına başlanmaz; `tts-core.js` 8 ihracı ve varsayılanları (`gemini-3.8-flash-tts`, `Kore`, `0.5–2.0`, `0–3`, `ttsAutoFallback` açık) bu daldan olduğu gibi alınır.
1. **Aşama 1 entegrasyonu / iskelet:** `tts.js` (`window.VarakTtsCore` 8 ihracını kullanan adaptör), `foliate-bridge.js` kancaları, `app.js` yaşam döngüsü (`onBookClose`, `syncReaderChrome`, `replace`/trustNav), `settings-core.js` kilitli varsayılanlar.
2. **Aşama 2 — Varak Atölye & ayarlar:** Orbit adlandırma değişimi (Varak Atölye / Atölye / BookOrbit); merkezde tam genişlik `Sesli Okuma` kartı + `#orbSubTts` alt ekranı + `ORB_SUB_META.tts`; ortak `renderTtsSettings` formu (`#orbSubTts` ve `#mTtsSet`), `geminiTtsKey1/2` masked alanlar, `ttsEngine/ttsModel/ttsVoice/ttsRate/ttsPrefetch/ttsAutoFallback`, Örnek Dinle, `#orbStTts`/`#ttsKeyState`; **0/4 sayacı değişmez**.
3. **Aşama 2 — Okuyucu:** üst çubuk `#btnTts` (`#btnAa`–`#btnMark` arası, 360 px sığma), `#ttsBar` mini oynatıcı, 9 tema token'lı cümle/paragraf vurgusu, chromeOff/focus/scrubbing davranışı; CSS token/kontrast/44px/reduced-motion testleri.
4. **Paket/çevrimdışı:** `sw.js` `SHELL` + `-pwaN`, `scripts/build-www.js`, `.github/workflows/android.yml` `paths`, `npm test` + `test:pwa` + `check-pwa.js`.
5. **Aşama 3 (sonra):** `TtsPlaybackService` + `MainActivity` köprüsü + `VarakNotifications` kanalı + `MediaSession`/kilit ekranı + cihaz testleri; Web/PWA `mediaSession` farkları ve `createTtsPlaybackController`'ın native sürücüye bağlanması.
