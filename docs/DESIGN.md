# Varak — Tasarım Sistemi ve Tema Token Rehberi

Bu belge, **Varak** arayüzündeki renk temalarını, anlamsal CSS değişkenlerini (design tokens), bilinçli istisnaları ve yeni bileşen eklerken uyulacak katkı kurallarını tanımlar. Tüm token tanımları `style.css` dosyasının üst bölümünde (`:root`, tema blokları ve koyu tema ortak bloğu) toplanır.

---

## 1. Temalar (9 Aktif Tema + `auto` + Pasif `eink`)

Varak kullanıcıya **9 aktif okuma teması** ve sistem görünümünü izleyen **`auto` (Otomatik)** seçeneğini sunar. `auto` seçiliyken `boot.js` ve `app.js`, işletim sisteminin `prefers-color-scheme: dark` tercihine göre ilk boyamada `dark` veya `cream` temasını uygular; böylece açılışta beyaz parlama oluşmaz.

### Aktif 9 Tema

| Tema (`data-theme`) | Grup | Arka Plan (`--bg`) | Kart (`--card`) | Birincil Metin (`--fg`) | İkincil Metin (`--mute`) | Vurgu (`--accent`) |
|---|---|---|---|---|---|---|
| `cream` (`:root` varsayılanı) | Açık | `#f7f4ed` | `#fff` | `#2b2a27` | `#746f64` | `#9b4a33` |
| `white` | Açık | `#fff` | `#fff` *(kalıtım)* | `#2b2a27` *(kalıtım)* | `#746f64` *(kalıtım)* | `#9b4a33` *(kalıtım)* |
| `sepia` | Açık | `#f1e4c8` | `#f8eed8` | `#3b2f1e` | `#6a5a3d` | `#9b4a33` *(kalıtım)* |
| `sage` | Açık | `#e6eee4` | `#eef4ec` | `#223026` | `#5d6e60` | `#3e6e4c` |
| `sky` | Açık | `#e8eff6` | `#f2f6fa` | `#1e2a38` | `#5d6d82` | `#35669a` |
| `dark` | Koyu | `#1c1b19` | `#2b2a27` | `#dad5c9` | `#969185` | `#d98f6e` |
| `navy` | Koyu | `#131b2b` | `#1c273d` | `#d6e0ee` | `#8596b0` | `#78a9e6` |
| `forest` | Koyu | `#16221c` | `#1f3027` | `#d7e3d8` | `#869c8b` | `#85c29b` |
| `black` | Koyu | `#000` | `#151514` | `#cbc7bc` | `#8a867c` | `#d98f6e` |

> **Pasif E-Ink Teması (`eink`):** `settings-core.js` içindeki `EINK_THEME_ENABLED = false` bayrağıyla kullanıcı seçiminden gizlidir; önceden seçili kayıtlar otomatik olarak `cream` temasına geçirilir. `style.css` içindeki `body[data-theme=eink]` blokları ve animasyon/gölge kapatma kuralları geri açılabilmesi için korunur; değişiklik yapılmaz.

---

## 2. Anlamsal Token Tablosu

Açık temalar (`cream`, `white`, `sepia`, `sage`, `sky`) ortak anlamsal token'ları `:root` üzerinden kalıtır. Koyu temalar (`dark`, `navy`, `forest`, `black`) kendi temel renklerini `body[data-theme=<tema>]` bloğunda, ortak koyu yüzey/durum/gezinme/raf token'larını ise `body:is([data-theme=dark],[data-theme=black],[data-theme=navy],[data-theme=forest])` bloğunda tanımlar.

### A. Yüzey, Arka Plan, Overlay ve Gölge

| Token | Rolü | Kullanım Alanı |
|---|---|---|
| `--bg` | Ana arka plan | Sayfa zemini, okuyucu alanı (`#viewer`), ikincil kutular |
| `--chrome` | Krom yüzeyi | Üst çubuk (`#bar`), alt bilgi çubuğu (`#foot`), çekmece (`#drawer`) |
| `--card` | Kart yüzeyi | Kartlar, düğmeler, alt gezinme çubuğu (`#bnav`), okuyucu hızlı erişim çubuğu (`#readerDock`) |
| `--soft` | Yumuşak ikincil yüzey | Segmentli sekme zemini, ilerleme izi, alıntı/not kutuları, kapalı rozetler |
| `--surface-elevated` | Yükseltilmiş yüzey | Modal ve bottom-sheet kartları (`.card`) |
| `--surface-input` | Giriş yüzeyi | `input`, `select`, `textarea` form alanları |
| `--surface-toast` | Ters bildirim yüzeyi | `#toast`, `#undoBar`, `#selBar`, `#jumpBack` |
| `--overlay-scrim` | Çekmece perdesi | `#scrim` arka plan karartması |
| `--overlay-dim` | Modal perdesi | `.modal::before` varsayılan karartma |
| `--overlay-drop` | Sürükle-bırak perdesi | `#dropZone` dosya bırakma katmanı |
| `--shadow-1` … `--shadow-8` | Gölge opaklık basamakları | İnce kenar/kapak iç gölgeleri ve katman derinliği |
| `--shadow-sm`, `--shadow-md`, `--shadow-lg`, `--shadow-sheet` | Hazır yükselti gölgeleri | Aktif sekmeler, toast/yüzen düğmeler, modallar, bottom sheet'ler |

### B. Çizgi, Kenarlık ve Odak Halkası

| Token | Rolü | Kullanım Alanı |
|---|---|---|
| `--line` | Birincil çizgi | Kart kenarlıkları, liste ayırıcıları, çubuk alt/üst çizgileri |
| `--border-subtle` | İnce kenarlık | Tema renk örneği noktası (`.swatch i`) ve küçük rozet çevresi |
| `--focus-ring` | Klavye odak halkası | Düğme, seçici, `summary`, `[role="button"]`, `[role="switch"]` `:focus-visible` |
| `--focus-ring-soft` | Yumuşak odak halkası | `input` ve `textarea` `:focus-visible` çerçevesi |

### C. Metin ve Kontrastlı Ön Planlar

| Token | Rolü | Kullanım Alanı |
|---|---|---|
| `--fg` | Birincil metin | Gövde yazısı, başlıklar, aktif düğme metinleri |
| `--mute` | İkincil / yardımcı metin | Yazar adları, tarih/süre meta bilgileri, açıklamalar |
| `--on-inverse` | Ters yüzey üzeri metin | `button.primary`, `#toast`, `#undoBar`, `#selBar`, `#jumpBack` metinleri |
| `--on-accent` | Vurgu / koyu dolgu üzeri metin | Ana eylem düğmeleri (`.baPlay`, `.updNow`, `.orbPrimaryBtn`, `.hCta`), anahtar başlığı (`.orbSw`), onay işareti |
| `--on-accent-fill` | Koyu temada koyulaşan vurgu metni | Boş kütüphane CTA düğmesi (`.emptyAddBtn`) |
| `--on-lib-accent` | Kitaplık vurgu üzeri metin | `.libAddPill` ve `#paneLib .hTabs button.on` |
| `--on-cover`, `--on-cover-strong`, `--on-cover-frame` | Üretilmiş kapak üzeri metin/çerçeve | `.book .cv`, `.cv.gen` başlık/yazar yazısı ve iç çerçeve |
| `--cover-shade`, `--cover-sheen` | Kapak ışık/gölge katmanı | `.cv.gen::before` cilt derinliği |

### D. Vurgu ve Anlamsal Durum Renkleri (`ok`, `warn`, `err`, Seçim/Vurgu)

| Token | Rolü | Kullanım Alanı |
|---|---|---|
| `--accent` | Ana tema vurgusu | Aktif bağlantılar, ilerleme çubukları, seçili kontroller |
| `--accentSoft` | Yumuşak vurgu dolgusu | Aktif satır arka planı, ikon karesi, odak vurguları |
| `--accent-warm` | Sıcak vurgu geçişi | Güncelleme indirme ilerleme çubuğu gradyanı |
| `--ok`, `--ok-dot`, `--ok-text` | Başarılı / bağlı durum | Sync yeşil noktası (`#syncDot.ok`), Orbit bağlı rozetleri, Yedeklenenler başlığı |
| `--ok-done`, `--ok-bright`, `--ok-deep` | Tamamlandı / bitirildi durumu | Kitap sırtı ve kapak bitirildi rozetleri, kutlama rozeti (`.finBadge`), kilometre taşları |
| `--warn`, `--warn-text`, `--warn-gold` | Uyarı ve altın vurgu | Orbit uyarı etiketi (`.orbMiniTag.warn`), kitap sırtı ilerleme çizgisi, seri numarası rozeti |
| `--err`, `--err-dot`, `--err-text` | Hata ve tehlike metni | Sync hata noktası (`#syncDot.err`), tehlikeli menü satırları (`.moreDangerRow`, `.askDangerRow`, `--menuDanger`) |
| `--err-solid`, `--err-solid-hover`, `--err-border` | Güçlü tehlike eylemi | Onay sheet'i tehlike düğmesi (`.confirmBtn.danger`), "Tüm verimi sil" (`.privDanger`) |
| `--err-rose`, `--err-hover` | Silme satırı / hover | Kitap detayı kaldır satırı (`.baRow.danger`), kapak silme düğmesi hover |
| `--sel-hover`, `--sel-sep`, `--sel-dot-ring` | Seçim çubuğu içi ayırıcılar | `#selBar` buton hover, ayırıcı çizgi, vurgu noktası halkası |
| `--hl-yellow`, `--hl-green`, `--hl-blue`, `--hl-pink` | Kullanıcı vurgu paleti | `.hlDot.hl-yellow/green/blue/pink` renk seçicileri |

### E. Bölüm Kimliği, Raf, Okuyucu Menüsü ve Marka İkon Token'ları

| Token Grubu | Rolü |
|---|---|
| `--nav-home`, `--nav-lib`, `--nav-orbit`, `--nav-stats`, `--nav-pill-alpha` | Alt gezinme çubuğundaki 4 sekmenin kimlik renkleri ve aktif sekme opaklığı (`#paneLib`, `#paneStats` ve `.icTile` ile paylaşılır) |
| `--tile-blue-tint`, `--tile-violet-tint` | Orbit alt ekran ikon karelerinin zemin karışım tonları |
| `--shelf-wall-1/2`, `--shelf-wood-1/2/3`, `--shelf-ribbon` | Ana sayfa iki raflı kitaplık duvarı, ahşap raf ve ayraç kurdelesi |
| `--rack-wood-1/2/3`, `--rack-wood-mid`, `--rack-shadow` | Kitaplık sırt görünümü ahşap raf tahtası |
| `--badge-new-bg`, `--badge-new-fg` | Yeni eklenen kitap rozeti (`.hNew`) |
| `--menu-primary-a/b`, `--menu-primary-fg`, `--menu-primary-mix-1/2` | Okuyucu kitap menüsü (`#mMore`) "Notlar ve Kaydedilenler" vurgulu düğme gradyanı |
| `--brand-orbit-1/2`, `--brand-sync-1/2`, `--brand-pdf-1/2`, `--brand-backup-1/2`, `--brand-ask-1/2` | Orbit Merkezi servis kartı ikon zemin gradyanları |

### F. Tipografi, Yerleşim ve Hareket

- **Tipografi:** `--ui` (`DM Sans`), `--disp` (`Fraunces`).
- **Okuma Alanı ve Güvenli Alanlar:** `--sat`, `--sab`, `--pt`, `--pb`, `--pl`, `--pr`, `--mw`.
- **Hareket (`motion.js` ile ortak):** `--dur-1` (`180ms`), `--dur-2` (`280ms`), `--dur-3` (`380ms`), `--dur-count` (`600ms`), `--ease-out`, `--ease-spring`.

---

## 3. Bilinçli İstisnalar

Aşağıdaki renk kullanımları tasarım sisteminin dışındaki veri, doku, görsel varlık veya korunan kapsam parçalarıdır; sabit değer olarak belgelenerek korunur:

1. **Kapak Paletleri (`cover-palette.js`):** Kapaksız kitaplar için başlıktan deterministik üretilen cilt renkleri tema bağımsız kitap kimliğidir; tema token'larına dönüştürülmez.
2. **Kullanıcı Vurgu Renkleri (`#e0b84a`, `#6bb577`, `#639cd9`, `#d9789b`):** Metin vurguları IndexedDB'de, JSON yedeğinde ve CrossPoint/KOSync kayıtlarında bu sabit hex değerleriyle saklanır (`settings-core.js` `HL_COLORS` ve `index.html` `data-c` öznitelikleri). Arayüzdeki renk noktalarının görünümü ise `--hl-yellow/green/blue/pink` token'larıyla stil alır.
3. **Kâğıt ve Mürekkep Dokuları (`paper-ink-core.js` ve E-Ink `data:image/svg+xml`):** Okuma kâğıdı/mürekkep dokularındaki gürültü ve lif desenleri SVG/canvas veri görselleri olarak üretilir.
4. **Logo ve SVG İllüstrasyonları (`index.html` `<svg>`, `icon.svg`, `select` data-URI oku):** Orbit servis kartlarındaki çok renkli `<svg>` çizimleri, marka logosu ve `select` oku görsel varlık kapsamındadır.
5. **Belge `<meta name="theme-color">` (`index.html`):** İlk boyama öncesi tarayıcı çubuğu varsayılan rengi (`#f7f4ed`); çalışma zamanında `app.js` aktif temaya göre günceller.
6. **Pasif `eink` Bloğu (`style.css`):** `body[data-theme=eink]` tema ve bileşen kuralları (`EINK_THEME_ENABLED = false`) bozulmadan korunur (`tests/a11y.test.js` tarafından denetlenir).
7. **Korunan "Varak'a Sor" Yüzeyi (`#mAsk`, `.footAsk`, `.askQ`):** Sahip kararı gereği "Varak'a Sor" akışı, tutamacı (`.footAsk` açık temada `#000000`, koyu temada `#ffffff`) ve `#mAsk` içi stil blokları bu temizliğin kapsamı dışındadır (`tests/ask-redesign.test.js` tarafından denetlenir).

---

## 4. Katkı Kuralları

Varak arayüzüne yeni ekran, bileşen veya durum rengi eklerken şu kurallara uyun:

1. **Sabit hex yazma → token kullan:** `style.css` içinde tema/token blokları dışına yeni sabit `#hex` renk yazmayın; `index.html` içine `<svg>` dışında inline `style="...#hex..."` eklemeyin. Gerekliyse önce `:root` ve koyu tema ortak bloğunda anlamsal token tanımlayın.
2. **WCAG AA kontrast `>= 4.5:1`:** Aktif 9 temanın tamamında birincil (`--fg`) ve ikincil (`--mute`) metinler, `--bg` ve `--card` yüzeyleri üzerinde en az `4.5:1` kontrast sağlamalıdır (`tests/a11y.test.js`).
3. **Arayüz yazısı `>= 11px`:** Minyatür üretilmiş kapaklar (`.cv.gen .gt`, `.cv.gen .ga`) dışında `11px` altı `font-size` tanımlamayın (`tests/a11y.test.js`).
4. **Dokunma alanı `>= 44×44px`:** Tüm etkileşimli düğme, sekme, switch ve simge kontrolleri doğrudan boyutla veya `::before`/`::after` dokunma alanı genişletmesiyle en az `44×44px` olmalıdır (`tests/a11y.test.js`).
5. **`www/` senkronu ve `sw.js` önbellek revizyonu:** `style.css`, `index.html` veya kabuk dosyalarından herhangi biri değiştiğinde:
   - Aynı ürün sürümündeyseniz `sw.js` içindeki `CACHE` değerinin `-pwaN` revizyonunu bir artırın (sürüm numarasını yükseltmeden).
   - `npm run www` çalıştırıp `node scripts/check-pwa.js origin/main` ile kök/`www/` eşitliğini doğrulayın.
   - `npm test` (tüm birim testleri, `tests/design-tokens.test.js` ve `tests/a11y.test.js` dahil) ve `npm run test:pwa` komutlarının geçtiğini onaylayın.
