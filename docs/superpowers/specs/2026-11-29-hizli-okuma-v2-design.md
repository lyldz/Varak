# Hızlı Okuma v2 — okuma modu olarak entegrasyon

Bu not `2026-11-29-hizli-okuma-design.md` ilk sürümünün yerine geçer. İlk sürüm ayrı bir tam ekran katmandı;
kullanıcı geri bildirimi: "şablon gibi olmuş, kitap uygulamasının parçası olmamış. Normalde kitap sayfasını
görmek isterken hızlı okumaya geçebilmeliyim, videodaki gibi."

## Referans (kullanıcının iki ekran kaydı, Quickify)
1. Okuma modu **Hızlı Okuma** iken kitap sayfasının üstünde yüzen **▶ düğmesi** vardır. Altta bir çubuk:
   `4 sa 4 dk • %35` (kalan süre, yüzde) ve `⏱ • 210 • ⚙` (hız, ayar).
2. ▶ ile sayfa kaybolur; odak çizgileri arasında kelimeler tek tek akar, odak harfi renkli.
3. Ekrana dokununca akış durur ve **kitap sayfasına dönülür**; kalınan kelime sayfada belirgindir, ▶ yeniden çıkar.
4. ⚙ alt çekmece açar: Okuma modu seçimi, "Dakikada kelime" düğmeleri (190…235), dil ve kitabın kelime sayısı,
   **TÜM AYARLAR**.
5. Tüm ayarlar: dil başına hız, yazı tipi/kalınlık, ana metin boyutu, sürekli metni göster, odak noktası,
   renk (+renk ekle), odak hatları, yatay/dikey konum, parça büyüklüğü, uzun kelime bölme, emoji filtresi,
   noktalama/cümle/paragraf duraklamaları, cümleler arası boş alan, geri sayım, metin-dışı öğe duraklaması,
   titreme, durdurma hareketi (Dokun / Dokun + Kaydır).

## Hedefler
- Hızlı Okuma, Varak'ta bir **okuma modu** (Normal / Hızlı Okuma). Kitap açıkken normal sayfa ile hız ekranı
  arasında tek dokunuşla geçiş; her geçişte konum korunur ve kitabın kendi ilerlemesine (yüzde, KOSync,
  istatistik) yansır.
- Referanstaki tüm ayarların hepsi çalışır (yukarıdaki liste), "Okuma ayarları" içinde **Hızlı** sekmesinde.
- Kalan süre, kitabın gerçek kelime sayısından ve seçili dil hızından hesaplanır.
- Mevcut hiçbir kayıtlı veri/ayar değişmez: ayarlar `varak.speed`, kelime sayıları `varak.spw.<kitapId>` anahtarında.

## Hedef dışı / anti-hedef
- Kitap meta kaydına, `varak.prefs`'e, `settings-core.js`'e (50 ayar testi) dokunmamak.
- Mod kapalıyken (Normal) okuyucunun görünümü ve davranışı değişmez (ne ▶ ne çubuk).
- Yapay zekâ (sparkle) düğmesi ve Stil sekmesi: Varak'ın kendi Aa ayarları zaten var; çekmecede Stil yerine
  "Aa ayarları" kısayolu.

## Yaklaşımlar
1. **Ayrı tam ekran katman + menü girişi (v1, reddedildi):** kitaptan kopuk hissettirir.
2. **Okuma modu + yüzen ▶ + sayfaya dönüşlü akış, kod ayrı dosyada (seçildi):** referansın akışı; konum her an
   kitapla bire bir. Mantık `speedread-core.js` (test edilir), arayüz `speed-ui.js` (app.js'e 3 satırlık kanca).
3. Sayfa içinde kelimeyi yerinde büyüterek akıtmak: iframe içi DOM değişimi pagination'ı bozar; riskli.

## Tasarım
- **Durumlar:** `PAGE` (normal sayfa; mod Hızlı ise ▶ ve alt çubuk görünür), `PLAY` (hız ekranı).
- **PLAY → PAGE:** `goTo(kelime CFI)`, kelime aralığı geçici vurgu (annotation) ile işaretlenir, `resume` kaydı tutulur;
  sayfa elle çevrilirse `resume` ve vurgu silinir.
- **Çubuk:** `kalan süre • %pct` | `⏱ hız • ⚙`. Kalan süre = kalan kelime / dile göre hız.
- **Çekmece (⚙):** Okuma modu (Normal | Hızlı), hız düğmeleri + −/+, "Türkçe · 51.0K kelime", Aa ayarları, TÜM AYARLAR.
- **Durdurma hareketi:** *Dokun*: dokunuş akışı durdurur ve sayfaya döner. *Dokun + Kaydır*: dokunuş basılı
  kaldıkça kısa duraklatır, bırakınca devam eder; kaydırma durdurur.
- **Metin-dışı öğeler** (img, svg, video, table…): akışta ayarlı süre (sn) "Görsel / tablo" göstergesi; 0 = atla.
- **Cümleler arası boşluk:** cümle/paragraf sonu ek duraklaması boş ekranla geçer.
- **Titreme:** her kelimede 1–5 px rastgele kayma.
- **Dil:** kitabın dili (`metadata.language`) → `wpmByLang[dil] ?? wpmByLang.other`; varsayılan tr 210, diğer 170;
  "Başka bir dil ekle".

## Kısıtlar
- Sıfır yeni bağımlılık; saf JS; `npm test` yeşil.
- Yeni dosyalar `sw.js` SHELL, `scripts/build-www.js`, `index.html` (`?v=`) listelerine eklenir.
- Telefon (360–412 px) birincil hedef; metin sığmazsa küçülür.

## Builder'a bırakılanlar
CSS ayrıntıları, simgeler, animasyon süreleri, vurgu rengi tonu.
