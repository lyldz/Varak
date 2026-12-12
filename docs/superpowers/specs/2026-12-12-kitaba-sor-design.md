# Varak'a sor — tasarım notu (deneme sürümü)

İlk adı "Kitaba sor" idi; kodda dosya adları `ask*`.

## Amaç
Okurken kitap hakkında yapay zekaya soru sormak (bölüm, olaylar, kişiler). İlk sürüm yazılı.

## Yaklaşımlar
1. **Telefondan doğrudan Gemini, tüm "okunan metin" istekle gider (seçilen).** Sunucu yok, az kod. Maliyet Gemini'nin örtük önbelleğiyle düşer.
2. Telefonda parçalama + arama (yalnız ilgili parçalar gider). Ucuz ama "bu bölümde ne oldu" gibi sorularda eksik kalır, çok daha fazla kod.
3. LORE sunucusu. RAM yüzünden kapalı; elendi.

## Kararlar
- **Model:** `gemini-3.5-flash-lite` (ayardan değiştirilebilir). `generateContent`, anahtar `x-goog-api-key` başlığında.
  `thinkingConfig` gönderilmez: Flash-Lite'ta varsayılan zaten "minimal".
- **Spoiler yok:** yalnız okunan yere kadarki metin gider; sınır, ekrandaki sayfanın sonu ile "kaldığın yer"den geride olanıdır
  (atlama koruması beklerken ileri sayfa gönderilmez). Kitap adı ve yazar gönderilmez (model kitabı hatırlamasın).
- **Önbellek:** istekte önce sabit talimat, sonra kitap metni (bölüm başlıklarıyla, hep aynı biçimde), en sona geçmiş ve soru.
  Okudukça metin yalnız sondan uzar.
- **Okuma ekranı:** sayfanın altında metne ayrılmış ince bir şerit; "✦ Varak'a sor" düğmesi orada durur, metni örtmez.
  Bölümün son sayfasında aynı şeritte "Bu bölümde ne oldu?" ve "Kimler vardı?" belirir. Ayardan kapatılabilir.
- **İsimden sorma:** metin seçim çubuğuna "✦ Sor": kısa seçim "… kim?" diye sorar. LORE'un "Kimdi?" düğmesi aynen kalır.
- **Anahtar:** Bağlantı ayarlarına girilir. Android'de AndroidKeyStore, tarayıcıda yalnız sessionStorage. localStorage'a,
  yedek dosyasına, loga yazılmaz.
- **Sohbet:** yalnız bellekte, kitap başına; uygulama kapanınca silinir. Son 6 soru-cevap gönderilir.
- **Kapsam dışı:** ses, akışlı cevap, açık (explicit) önbellek, LORE ekranı, sayfa çevirme motorları.

## Dosyalar
`ask-core.js` (saf mantık, Node testli), `ask.js` (arayüz ve metin toplama), `foliate-bridge.js` (bölüm metni + CFI konumu).

## Sonradan eklenen istekler (2026-12-12)
- **Bölüme özel sorular:** sohbet açılınca, yalnız bölümün okunan kısmından 3 soru (ana olay, kişi/ilişki, açık kalan merak).
  Bölüm başına bir kez üretilip saklanır; daha geriye dönülürse gösterilmez. Sayfa çevirirken çağrı yapılmaz.
  Fikir kaynağı: LORE'un sohbet örnekleri ve "Sor" sekmesindeki hazır sorular (metinler kopyalanmadı).
- **Uyarılar:** dakikalık sınır, günlük sınır, harcama tavanı/kredi, anahtar, internet, Google yoğun, genel.
  Ekranda hata kodu ya da İngilizce metin yok; soru kalır, "Tekrar dene" düğmesi var. 429'un türü Google'ın
  belgelerinde ayrıntılı tanımlı olmadığı için `quotaId`/ileti metninden tahmin edilir; emin olunamazsa "dakikalık".
- **Aktarma sunucusu (uygulama tarafı hazır, sunucu tarafı BEKLİYOR):** `varakdeneme://varak-sor?u=<https adresi>&k=<kod>`
  bağlantısı onay sorup kodu güvenli depoya yazar; istekler `Authorization: Bearer <kod>` ile o adrese gider.
  Adres ve kod repoda yoktur, yedeğe girmez. Elle anahtar girme yolu aynen çalışır.
