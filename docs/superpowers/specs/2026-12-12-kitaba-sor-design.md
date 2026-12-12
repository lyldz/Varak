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
- **Spoiler yok:** baştan ekrandaki sayfanın sonuna kadarki metin gider (İçindekiler'den atlansa da). Atlama korumasının
  "kaldığın yer"i yalnız dipnot bağlantısıyla bakarken ya da metin sırası dışındaki ek dosyalarda sınır olur. Kitap adı ve yazar gönderilmez (model kitabı hatırlamasın).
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

## Telefon denemesi sonrası (2026-12-12)
- "Metin yok" hatası: sınır "kaldığın yer"e çekiliyordu; İçindekiler'den atlayınca orası hâlâ kapaktı.
- Talimat gevşetildi: kesin cevap yoksa okunan kısımda bilinen anlatılır; 3-5 cümle, sohbet dili.
- "Temizle" düğmesi (o kitabın sohbeti); sohbet başlayınca hazır sorular tek satır.
- Düşünme düzeyi ayarı (varsayılan MEDIUM, koordinatörün gerçek model denemesine göre; hazır soru üretimi minimal); "neden/nasıl" sorularında çıkarım. "Bulamadım" ve hata cevapları geçmişe girmez.
- Metin toplarken etiketler arası boşluk korunur ve tablo içi de alınır (okuma hızı hesabı değişmedi).
- Ücretsiz katman (dakikada 250 bin giriş tokeni): bölüm soruları artık yalnız düğmeye basınca üretilir;
  sınır uyarısı kaç saniye bekleneceğini söyler.

## İkinci telefon denemesi (2026-12-12)
- Sohbet tam ekran; başlık altı satır kesilmez, alt satıra geçer.
- Cevaplar emin ve doğrudan: "metne göre" gibi kaynak gösteren kalıp yok; önce tek cümle cevap, sonra 2-4 cümle;
  bilinmeyen için "henüz belli değil". Kişi rolünde de aynı. Spoiler ve kitap dışı bilgi yasağı değişmedi.

## Sade ekran (2026-12-12)
- Hazır sorular yalnız sohbet boşken, en fazla 3 düğme; Temizle (çöp simgesi) geri getirir.
- Sohbette yalnız başlık, soru-cevaplar ve yazı kutusu. Kişi listesi başlıktaki ada dokununca açılır.
- Yeni soru üstte görünecek şekilde kaydırılır.

## Alt düğme (2026-12-12)
- Yazılı düğme yerine yalnız Varak yaprak-V logosu, yazı renginde, 44px dokunma alanı; kitap açılınca üç kez çift atış (2,4 sn), sonra soluk (%60) durur (sahibi B seçeneğini seçti).
- E-Ink, azaltılmış hareket, açık sohbet ve arka planda hareketsiz. Bölüm sonu soru düğmeleri aynen.

- Sohbet yazısı Lexend (uygulamayla gelir, çevrimdışı), 17px; başlıkta A− / A+ (saklanır). Alt satır tek satır ("35. bölüm").

- Büyük istekler (soru, kişi listesi) sırayla gider; kişi listesi yalnız düğmeyle üretilir.

## İleri atlama koruması ve cevapsız kalma (2026-12-12)
- Sayfa sayfa okudukça "okunan en ileri yer" tutulur. Ekran bundan 2 bölümden fazla (ya da çok uzun) ilerideyse ilk
  soruda onay sorulur; "Hayır" denirse yalnız o yere kadarki metin gider, yer bilinmiyorsa okuduğu sayfaya dönmesi söylenir.
- Geriye dönünce (2-3 sayfadan fazla) ilerideki sohbet ve kişi listesi gösterilmez, gönderilmez.
- Boş/engellenmiş cevapta soru ekranda kalır, sade cümle ve "Tekrar dene"; klavye kapanınca son soru üstte kalır.

- Ayarlar Merkez'de LORE kutusunun altındaki "Varak'a sor" kutusunda. Sürüm numarası 102.00.

- İlk açılış ekranı (alt başlık, açıklama, hazır sorular, giriş kutusu) ölçülü büyütüldü ve A− / A+ ile değişir;
  sohbet yazısı aynı. Beklerken atan küçük logo + her soruda değişen cümle (30 cümle); kişide "Ad düşünüyor…".

## Alt çubuk ve kişi ağzı (2026-12-13)
- Alt çubuk açıkken logo çubuğun içinde (bölüm adı ile sayaç arasında; çubuk 44px), kapalıyken metnin altındaki boşlukta
  ortada. Menüler açıkken bölüm sonu soru düğmeleri gizlenir (metnin üstüne çıkmasınlar).
- Kişi rolü (sahibinin kalıcı kuralı, her kişi için): ilk sözcükten "ben"; hatırlatma sorunun yanında da gider. Başlıkta kişi yoksa rol de gönderilmez.

## Spoiler uyarısı ayarı (2026-12-13)
- Ayar kutusunda "Spoiler uyarısı" (varsayılan açık). Açıkken uyarı ekran açılır açılmaz başlığın altında görünür.
- Kapalıyken sormaz; ekrandaki sayfaya kadarki metin kullanılır, ilerisi yine gitmez. Geriye dönünce gizleme aynı.
- "Evet" denen yer kitap başına saklanır (güncellemede de kalır); aynı kitapta oraya kadar bir daha sorulmaz.

- Kural düzeltildi: okunan yer yalnız sayfa sayfa okuyunca ilerler (devamından en çok birkaç sayfa); her atlama
  (İçindekiler, ilerleme çubuğu, küçük de olsa) uyarır. Ekranda "Spoiler uyarısı: açık/kapalı" yazar.
- Kişi seçimi başlık altında tek sıra, yana kayan küçük düğmeler; "Varak" ilk.

## Kitap kişileriyle soru-cevap (sahibi onayladı, 2026-12-12)
- Sohbette kiminle konuşulacağı seçilir: "Varak" ya da okunan yere kadar geçen en fazla 6 kişi. Yalnız yazı.
- Model en fazla 10 aday verir; uygulama okunan metinde sayarak süzer: en az 6 kez geçmeli, birden çok bölümde
  (ya da 15+ kez) olmalı, konuşmalı (ya da 18+ kez anılmalı); "Kohler / Maximilian Kohler / Bay Kohler" tek sayılır.
  En çok anılan 6 kişi kalır. Liste boş ya da yanıt bozuksa "Varak" aynen çalışır.
- Liste, karşılama ve 3 örnek soru tek istekte, yalnız düğmeye basınca üretilir; kitap başına saklanır. Daha geriye
  dönülürse gösterilmez; 20 bin karakterden fazla okunduysa "Yeni kişiler" düğmesi çıkar.
- Rol kuralı sabit talimatta; son soruya yalnız "ROL: ad" eklenir (metin önbelleği bozulmaz). Her kişinin sohbeti ayrıdır.
