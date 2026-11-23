# Varak

Sessiz, çevrimdışı çalışan epub okuyucu (PWA). Kitaplar cihazda (IndexedDB) saklanır.

- Kütüphane, içindekiler, yer işaretleri ve vurgular, kitapta arama
- Okuma ayarları: yazı tipi, aralık, düzen, görüntüleme, sayfa çevirme efekti (kaydır / solma / 3D / yok)
- Kitap başına ayar, kendi yazı tipini içe aktarma, odak modu
- OPDS ile sunucudan kitap çekme (BookOrbit vb.)
- KOSync ile okuma ilerlemesi senkronu (KOReader / CrossPoint uyumlu)

## Yayınlama

Statik dosyalardır, derleme gerekmez. GitHub Pages: Settings → Pages → Branch `main` / root.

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

Üçüncü parti: epub.js (BSD-2), JSZip (MIT), DM Sans ve Fraunces (OFL).
