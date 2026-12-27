# Varak — Android Telefon Cihaz Testi

Bu liste `versionName` 105.03 ve sonrasında `main`e giren değişiklikleri kapsar. Her maddeyi işaretleyin. Beklenen sonuç görülmezse sürümü, telefonu ve adımı not edin.

**Başlamadan önce**

- İki uygulama vardır: **Varak** (yayın) ve **Varak Deneme** (`.deneme`, ayrı veri alanı). Deneme APK'sı `deneme/**` dalına push'ta `android.yml` artifact'ı olarak ya da `npm run sync` + `cd android && ./gradlew assembleDebug` ile üretilir. Yerelde `keystore.properties` yoksa debug anahtarıyla imzalanır; CI'daki deneme APK'sının üzerine kurulamayabilir.
- Gerçek verinizin olduğu uygulamada teste başlamadan **yedek alın** (Yedekle / Geri yükle → Yedeği indir (JSON)). EPUB dosyaları yedeğe girmez; onları ayrıca saklayın.
- KOSync testleri için ayrı bir **test hesabı** ve sahte kitap/not kullanın.

Test bilgisi: Tarih ______ · Telefon / Android ______ · Uygulama sürümü ______

## 1. Kurulum ve güncellemede veri koruma

- [ ] Eski yayın APK'sı kuruluyken bir kitap ekleyin, birkaç sayfa okuyun, yer imi ve not ekleyin; yeni APK'yı **kaldırmadan** üzerine kurun. → Kurulum "güncelleme" olarak tamamlanır; kitap, konum, yer imi, not, istatistik ve ayarlar durur.
- [ ] Kurulum "Uygulama yüklenmedi" / imza çakışması derse durun; uygulamayı **kaldırmayın** (veri silinir). → Sorun kaydedilir: imza anahtarı değişmiş olabilir.
- [ ] Güncellemeden sonra uygulamayı son uygulamalardan kapatıp yeniden açın. → Android uygulama adı ("Varak vX") ve uygulama içindeki sürüm yeni sürümü gösterir. (İlk açılışta eski arayüz görünürse ayrıca not edin.)
- [ ] (Yalnız daha yüksek bir sürüm yayınlandığında) Güncelleme penceresinde "Şimdi Güncelle"ye dokunun; istenirse kurulum iznini verip tekrar dokunun. → APK iner, kurulum ekranı açılır, veriler korunur.
- [ ] Uygulama içinden güncellemeyi kurup Varak'ı ilk kez açın. → Uygulama içindeki sürüm yükselir, aynı güncelleme penceresi tekrar açılmaz ve güncelleme bildirimi kalkar.
- [ ] Başka bir uygulamadan bir `.epub` dosyasını "Varak ile aç / paylaş". → Kitap kitaplığa eklenir; aynı dosya ikinci kez eklenince "zaten kitaplıkta" bilgisi çıkar.

## 2. Çevrimdışı açılış ve PWA güncelleme

- [ ] Uçak modunu açın, uygulamayı tamamen kapatıp açın, bir kitap açın ve sayfa çevirin. → Kitaplık, kitap ve gömülü yazı tipleri hatasız gelir.
- [ ] PWA: Uygulamayı Chrome'da açın (kendi HTTPS adresiniz ya da bilgisayarda `python3 -m http.server 8080` + `adb reverse tcp:8080 tcp:8080` ile `http://localhost:8080`), "Ana ekrana ekle"yin, bir kitap ekleyip açın; uçak modunda yeniden açın. → Uygulama ve kitap çevrimdışı açılır.
- [ ] PWA güncelleme: Sunulan kopyada `sw.js` `CACHE` adındaki `-pwaN` sayısını ve görünür bir metni değiştirin (yalnız test kopyası), sayfayı bir kez yenileyin. → Açık oturum eski sürümle çalışmayı sürdürür, kendiliğinden yenilenmez.
- [ ] Varak'ın **tüm** sekme ve pencerelerini kapatıp yeniden açın (yeni dosyaların inmesi için biraz bekledikten sonra). → Yeni metin görünür; kitap, konum ve notlar durur.

## 3. KOSync eşitleme ve geri yükleme (test hesabı)

- [ ] Bağlantı → KOSync'e adres, kullanıcı, parola girip "Bağlantıyı dene". → Başarı mesajı çıkar.
- [ ] Kitapta ilerleyin, menüden (⋯ → Diğer işlemler) "Şimdi senkronla". → "Senkron güncel" ya da "Sunucuya gönderildi" mesajı çıkar.
- [ ] Aynı EPUB'u aynı hesaba bağlı ikinci cihazda/uygulamada ilerletip eşitleyin; ilk cihazda kitaba dönün. → "… %N konumunda" şeridi çıkar; "Oraya git" o konuma götürür, "Kapat" yerinizi değiştirmez.
- [ ] Uçak modunda yer imi ve not ekleyip "Şimdi senkronla". → "Güncel ✓" denmez; hata ya da kuyrukta bekleyen sayısı bildirilir.
- [ ] İnterneti açıp uygulamayı açık tutun (ya da yeniden "Şimdi senkronla"). → Bekleyen kayıtlar gönderilir; sunucuda/ikinci cihazda görünür (düz KOReader sunucusu not ve yer imini desteklemez).
- [ ] İki cihazda da aynı kitabı farklı yerlere ilerletin, sonra kitap kapalıyken Orbit → CrossPoint Sync ekranında "Eşitle"ye dokunun. → "Konumlar farklı" sorusu çıkar; "Bu cihazdaki kalsın" yerel konumu korur, "Sunucudakine geç" uzaktakini alır.
- [ ] Yedek alın, bir notu değiştirin, sonra "Yedekten geri yükle" ile aynı yedeği seçin. → "Yedek geri yüklendi" mesajı; daha yeni not eski yedekle ezilmez, kitaplar ikilenmez.
- [ ] Yalnız **Deneme**: yedeği boş kurulumda geri yükleyin, sonra aynı EPUB'u ekleyin. → Kitap kaydı kurulur ve "EPUB dosyaları yedekte yok…" denir; dosya eklenince konum ve notlar yerine gelir.

## 4. Not ve yer imi: "Geri al"

- [ ] Yer imi ekleyip aynı düğmeyle kaldırın, 5 sn içinde "Geri al". → Yer imi geri gelir.
- [ ] Bir vurguyu kayıt listesinden "sil" ile silip "Geri al". → Vurgu, notu ve sayfadaki boyasıyla geri gelir.
- [ ] Silip 5 sn bekleyin, uygulamayı kapatıp açın. → Kayıt geri gelmez.
- [ ] Silip hemen uygulamayı arka plana alın. → Silme o anda kesinleşir; dönüşte "Geri al" yoktur.

## 5. Tüm verimi sil + sunucu verisi (**yalnız Varak Deneme, sahte veri, test hesabı**)

- [ ] Ana ekrandaki simgeden **Varak Deneme** adlı uygulamayı açtığınızı doğrulayın. → Değilse bu bölümü yapmayın.
- [ ] Sahte kitap ve not ekleyip test hesabıyla eşitleyin. Okuma ayarları → Sistem → "Veri ve gizlilik" → "Tüm verimi sil"; ilk onayda vazgeçin. → Hiçbir şey silinmez.
- [ ] Tekrar deneyip "Devam et" → ikinci onayda vazgeçin. → Hiçbir şey silinmez.
- [ ] "Devam et" → "Kalıcı olarak sil". → "Veriler silindi" sayfası; "Uygulamayı aç" ile boş kitaplık, varsayılan ayarlar, boş bağlantı bilgileri.
- [ ] Sunucuyu (ya da ikinci cihazı) kontrol edin. → Sunucudaki konum, not ve yer imleri **duruyor**.
- [ ] Aynı test hesabını yeniden bağlayıp aynı EPUB'u ekleyin ve açın, eşitleyin. → Sunucudaki konum ve notlar geri alınabilir.
- [ ] Yayın **Varak** uygulamasını açın. → Verileri etkilenmemiştir.

## 6. Tema, yazı boyutu, erişilebilirlik

- [ ] Aa → Tema: her temayı seçin. → 9 tema + "Otomatik" vardır, E-Kâğıt listede yoktur; metin, menüler ve alt çubuk okunur.
- [ ] "Otomatik" seçiliyken telefonun açık/koyu görünümünü değiştirip uygulamayı açın. → Açıkta krem, koyuda koyu tema; açılışta beyaz parlama yok.
- [ ] "Siyah-beyaz mod"u açıp kapatın. → Ekran gri tona döner ve geri gelir.
- [ ] Aa → Metin: A− / A+ ve "Yazı boyutu" sürgüsü. → Boyut 0,5 adımlarla 12–48 arasında değişir, okuma yeri kaybolmaz; yeniden açınca kalır.
- [ ] Telefonu yan çevirin ve geri çevirin. → Aynı yerde kalırsınız; düğmeler ekran dışına taşmaz.
- [ ] TalkBack açıkken alt hızlı erişim çubuğunda gezinin. → "Kitaplığa dön", "İçindekiler ve yer imleri", "Yer işareti ekle/kaldır", "Okuma ayarları", "Kitap menüsü ve okuma süresi" okunur.
- [ ] Android geri tuşu: açık pencere varken basın. → Önce pencere kapanır, uygulamadan birden çıkılmaz.

## 7. Tek elle okuyucu çubuğu

- [ ] Kitap açın. → Tam ekran başlar; hızlı erişim çubuğu görünmez.
- [ ] Sayfanın ortasına dokunun. → Alt bilginin üstünde Kitaplık · Bölümler · Yer imi · Ayarlar · Menü çubuğu açılır; tek elle başparmakla ulaşılır.
- [ ] Her düğmeyi deneyin. → Sırasıyla kitaplık, bölüm/yer imi listesi, yer imi ekle-kaldır, okuma ayarları, kitap menüsü açılır; pencere kapanınca sayfa çevrilmemiştir.
- [ ] Alt kaydırıcıyı sürükleyin. → Sürükleme sırasında çubuk gizlenir, sayfa önizlemesi görünür.
- [ ] Ortaya tekrar dokunun; ayrıca odak modunu deneyin. → Çubuk gizlenir, metni örtmez.

## 8. Varak'a Sor değişmedi mi?

- [ ] Alt bilgi şeridinin sağ ucundaki yaprak düğmesine dokunun. → Sayfa çevrilmeden Varak'a Sor tam ekran açılır.
- [ ] Sor ana ekranına bakın (bağlantı tanımlı değilse yerinde bağlantı yönlendirmesi çıkar). → "✦ Bu bölümde ne oldu?", soru grupları, Kişiler ve Olaylar; üstte "← Kitaba dön".
- [ ] Bağlantı tanımlıysa bir soru sorun. → Yanıt yalnız okuduğunuz yere kadarki metne dayanır.
- [ ] Alt ekrandan geri tuşuna iki kez basın. → Önce Sor ana ekranı, sonra kitabın aynı yeri.

## 9. R8 ve kaynak küçültme açıkken imzalı release APK

Bu bölümü CI'ın `assembleRelease` ile ürettiği imzalı **Varak** APK'sıyla, test verisi kullanarak uygulayın. APK'nın derleme numarasını ve cihazın WebView sürümünü test kaydına ekleyin.

- [ ] Bağlantı → KOSync'e test hesabı girip kaydedin. Uygulamayı tamamen kapatıp açın, "Bağlantıyı dene"ye dokunun. → Kayıtlı gizli bilgi yeniden girilmeden okunur ve bağlantı başarılı olur. Varak Atölye'de Gemini test anahtarıyla kaydetme ve yeniden açmayı da deneyin.
- [ ] Bir kitapta sesli okumayı başlatın, uygulamayı arka plana alın ve ekranı kilitleyin. → Oynatma sürer, kilit ekranında kitap bilgisi görünür. Kilit ekranından ve medya bildiriminden duraklatın, sürdürün ve durdurun. → Ses ve okuyucudaki durum eşleşir.
- [ ] Okuyucuda seçili metni paylaşın ve JSON yedeğini dosyaya kaydedin. → Android paylaşım/dosya seçicileri açılır, paylaşım hedefi metni alır ve kaydedilen dosya yeniden açılabilir.
- [ ] Sistem bildirim iznini verin ve güncelleme bildirimlerini açın. Daha yeni sürüm erişilebilirken cihazı internete bağlı bırakıp arka plan kontrolünü bekleyin. → Bildirime dokunmak güncelleme ekranını açar. Güncel APK kurulduktan sonra aynı sürüm için bildirim ve pencere tekrar görünmez.
- [ ] Sistem ayarlarında okuma hatırlatıcısını açıp bugüne yakın bir saat seçin, uygulamayı arka plana alın. → Bildirim seçilen gün ve saat için gelir. Hatırlatıcıyı kapatıp sonraki planlanan saatte bildirim gelmediğini doğrulayın.
- [ ] Ana ekranda Varak simgesine ve soğuk açılış ekranına bakın. Farklı ekran yoğunluklarında, dikey ve yatay açılışta şekil, saydam kenarlar ve arka planı kontrol edin. Destekleyen cihazda yuvarlak ve temalı launcher ikonunu da deneyin. → WebP görseller eksiksiz ve doğru ölçekle görünür.

## 10. Sesli okuma ve dinleme durumları

- [ ] Görünür sayfadan oynatın, ardından metin seçip "Dinle"ye dokunun. → Oynatma beklenen konumdan başlar. Bir sonraki sayfaya geçerken ilk paragraf okunur ve takip kutusu güncel parçayı izler.
- [ ] Takip kutusu için Gökyüzü, Sonbahar, Sarı ve Yeşil kartlarını seçin. → Seçilen renk okunmakta olan parçaya uygulanır. Bir parçayı durdurup aynı parçayı yeniden dinleyin. → Önbellekteki ses tekrar kullanılır.
- [ ] Gemini anahtarı olmadan Gemini motorunu açın, ardından test hesabında 429 dakika sınırı ve kota hatası durumlarını ayrı ayrı doğrulayın. → Anahtar eksikliği, geçici dakika sınırı ve kota ayrı mesajlar gösterir. Otomatik yedek geçişi etkinse birincil anahtar sınırına ulaşıldığında yedek anahtarla oynatma ve durum mesajı görünür.
- [ ] Sesli okumayı başlatın, bekleyin ve duraklatın. İstatistikler'deki günlük, 7 günlük ve 30 günlük dinleme özetlerini, 7 günlük grafiği ve en çok dinlenen kitaplar listesini kontrol edin. → Aktif dinleme ilgili özetlerde ve kitap kaydında görünür.

## 11. Okuma serisi, kitaplık seçimi ve bölüm ilerlemesi

- [ ] Boş profilde İstatistikler'in Özet ve Zaman sekmelerini açın. → Her sekme kendi yönlendirmesini gösterir. Bir okuma oturumu kaydedip günlük hedefi tamamlayın. → Boş durum metinleri kaybolur ve seri Ana Sayfa ile İstatistikler'de aynı görünür.
- [ ] Kitaplıkta iki kitap seçin ve toplu olarak Bitirildi durumuna alın. → İki kitabın durumu güncellenir. Geri al'a dokunun. → Önceki durumlar geri gelir. Seçim çubuğunda üç raf durumu ve Vazgeç bulunur.
- [ ] Çok bölümlü bir EPUB'da İçindekiler'i açın. Birkaç sayfa okuyup listeyi tekrar açın, sonra başka bir bölüme geçin. → Yüzde güncellenir ve etkin bölüm vurgusu yeni bölüme taşınır.
- [ ] Test profilinde okunamayan EPUB'u açın. → Okuyucu hata mesajı Tekrar dene ve Kapat eylemlerini sunar. Kapat'a dokunun. → Okuyucu hatası kapanır ve kitaplığa dönülebilir.
