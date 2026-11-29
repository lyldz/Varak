# Okuma hızı ve tahmini bitiş tarihi

Kullanıcı isteği: kitap bazında okuma hızı ve "bu hızla, ortalama şu tarihte kitap biter" tahmini. İlham: başka bir
uygulamanın "Okuma hızı değişiklikleri" ve "Hedefler" ekranları (yalnızca fikir; tasarım Varak'a özgü).

## Amaç ve hedefler
- Her kitap için ölçülmüş **okuma hızı (kelime/dk)** ve buna göre **tahmini bitiş tarihi**.
- Hız, gerçek okumadan ölçülür: sayfa geçişleri arasındaki süre ve o arada geçilen gerçek kelime sayısı.
- Tahmin, kullanıcının son 14 gündeki **günlük ortalama okuma süresiyle** tarihe çevrilir.
- Mevcut "Kitapta ~N dk" tahmini, ölçülen hız varsa onunla düzelir.
- Kayıtlı veri bozulmaz: yalnızca **ek** alanlar yazılır (günlük kayıtta `rw`, `rs`, `bookRW`, `bookRS`; kitap meta'sında `rw`, `rs`, `words`).

## Hedef dışı (ilk sürüm)
Haftalık çizgi grafik, haftalık hedefler, gün detayı ek alanları, sırt stilleri (sonraki turlar).

## Ölçüm kuralı
- Her `relocate`'te konumun kelime sırası hesaplanır: önceki bölümlerin kelime sayısı + bölüm içinde konuma kadar kelime.
- Örnek: önceki konumdan ileri doğru `dWords > 0` ve `dt` sn. Kabul: `3 ≤ dt ≤ 240` ve `60 ≤ dWords·60/dt ≤ 900`.
  Reddedilen: atlama/gezinme (çok hızlı), ara verme (çok yavaş), geri gitme, sayfa gizliyken geçen süre.
- Toplamlar günlük kayda, kitaba ve kitap-günlüğe eklenir. Hız yalnızca ≥120 sn geçerli örnek birikince gösterilir.

## Tahmin
`kalan kelime ÷ hız = kalan dakika`; `kalan dakika ÷ günlük ort. dakika = gün`; tarih = bugün + gün.
Günlük ort. < 5 dk veya veri yetersizse tarih yerine "tahmin için biraz daha oku".
Kalan kelime: açık kitapta tam konumdan, diğerlerinde `words × (1 − %)`.

## Nerede görünür
1. "Daha fazla" sheet'inde kitap kartı: `214 kelime/dk · Tahmini bitiş: 12 Aralık`.
2. İstatistikler > Kitaplar listesinde her kitabın satırı: hız ve (bitmemişse) tahmini bitiş.
3. Alttaki "Kitapta ~N dk" ölçülen hızla.

## Kısıtlar
- Yeni bağımlılık yok. Mantık `pace-core.js` (UMD, `npm test`), arayüz `pace.js`, `app.js`'e 3-4 kanca.
- Kelime sayımı bir kez yapılır ve `varak.pw.<kitapId>` anahtarında saklanır (bozuksa yeniden sayılır).
- Normal okuma (sayfa çevirme, dokunma, kayıtlar) davranışı aynı kalır.

## Builder'a bırakılanlar
Metin biçimleri, küçük görsel ayrıntılar, ay adları.
