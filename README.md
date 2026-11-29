# Varak

Sessiz, çevrimdışı çalışan epub okuyucu (PWA + Android). Okuma ve içe aktarma: foliate-js. Kitaplar cihazda (IndexedDB) saklanır.

- Kütüphane, içindekiler, yer işaretleri ve vurgular, kitapta arama
- Okuma ayarları: yazı tipi, aralık, düzen, görüntüleme, sayfa çevirme efekti (kitap — parmağı izleyen kâğıt kıvrımı, Android / kaydır / kıvrım / kart / 3D çevir / solma / yok), tam ekran okuma, E-Paper teması, ses tuşlarıyla sayfa çevirme
- Hızlı Okuma (okuma modu): Okuma ayarları > Hızlı veya Daha fazla menüsünden açılır. Mod açıkken kitap sayfasında yüzen ▶ ve alt çubuk (kalan süre • %, hız, ayar) görünür; ▶ ile kelime kelime akış başlar, dokununca kitap sayfasına dönülür ve kaldığın kelime vurgulanır. Dil başına hız, parça büyüklüğü, odak harfi/rengi/çizgileri, konum, duraklamalar, cümle arası boşluk, geri sayım, görsel/tablo duraklaması, titreme ve durdurma hareketi ayarlanır
- Kitap başına ayar, kendi yazı tipini içe aktarma, odak modu
- İstatistikler, JSON yedekleme / geri yükleme
- Kitabı tek dokunuşla BookOrbit'e gönderme (kütüphane kartlarından veya PDF çevirisi sonrası otomatik)
- OPDS ile sunucudan kitap çekme (BookOrbit vb.)
- KOSync ile okuma ilerlemesi senkronu (KOReader / CrossPoint uyumlu)

## Test

`npm test` (Node 18+).

## Yayınlama

Statik dosyalardır, derleme gerekmez. GitHub Pages: Settings → Pages → Branch `main` / root.

## PDF → epub

Ana ekran / Kütüphane → **PDF çevir**. Dosya, [pdf-epub](https://github.com/lyldz/pdf-epub) servisine gönderilir; bitince epub kütüphaneye eklenir.
Servis adresi **Bağlantı** bölümünden değiştirilir. Servisin yalnızca `Access-Control-Allow-Origin: https://lyldz.github.io` başlığını göndermesi yeterlidir (Caddy'de `epub.…` sitesine `header Access-Control-Allow-Origin "https://lyldz.github.io"`).

## Okuma istatistikleri

Süre (ekran açık ve son 90 sn içinde dokunma varsa sayılır), okunan sayfa, seri, kitap başına süre. Veriler cihazda tutulur.
Sayfa numaraları 1800 karakterlik sabit "sayfa"lardır; yazı boyutu değişince değişmez.

## Sunucu bağlantısı (CORS)

OPDS ve KOSync sunucularının `https://lyldz.github.io` kaynağına CORS izni vermesi gerekir
(`Access-Control-Allow-Origin`, `Access-Control-Allow-Headers: authorization, x-auth-user, x-auth-key, content-type, accept`).
Caddy örneği:

```
header Access-Control-Allow-Origin "https://lyldz.github.io"
header Access-Control-Allow-Headers "authorization, x-auth-user, x-auth-key, content-type, accept"
header Access-Control-Allow-Methods "GET, PUT, POST, OPTIONS"
@options method OPTIONS
respond @options 204
```

Üçüncü parti: foliate-js (MIT), DM Sans ve Fraunces (OFL).
