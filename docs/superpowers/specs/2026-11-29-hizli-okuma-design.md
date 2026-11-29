# Hızlı Okuma modülü — tasarım

## Amaç
Kitabı, kelimeleri tek tek (RSVP) ve odak harfi renkli göstererek hızlı okumak. Referans: kullanıcının paylaştığı iki ekran kaydı (Hızlı Okuma modu). Mağaza sayfası doğrulanamadı; kapsam videolardan çıkarıldı.

## Hedefler
- Açık kitabın görünen sayfasından itibaren oynatma; bölüm sonunda sonrakine geçiş.
- Kapatınca kitap kalınan kelimenin sayfasında açılır; ilerleme, KOSync ve istatistik bu konumu görür.
- Mevcut okuyucuyu bozmamak.

## Hedef dışı (ilk sürüm)
Titreme, dil bazlı hız, emoji filtresi, görsel/tablo duraklaması.

## Yaklaşımlar
1. **Ayrı saf mantık dosyası + tam ekran katman (seçildi):** `speedread-core.js` (kelime ayırma, odak harfi, süre hesabı; `npm test`) ve `app.js`/`index.html`/`style.css` içinde katman. Test edilebilir, mevcut koda az dokunur.
2. Her şeyi `app.js` içine yazmak: daha hızlı ama test edilemez, dosya zaten ~4000 satır.
3. Sayfa içinde kelime vurgulama: kitap düzenini kullanır ama RSVP deneyimi vermez.

## Tasarım
- Giriş: "Daha fazla" menüsüne `data-act="speed"` (Hızlı Okuma).
- Metin: foliate bölüm belgesinden (`fv.sections`) görünen konumdan itibaren kelimeler; konum CFI ile eşlenir.
- Katman: üst/alt odak çizgisi, ortada kelime (odak harfi renkli), oynat/duraklat, dk/kelime. Dokunuşla durur.
- Ayarlar: dakikada kelime (210), parça 1–4, odak rengi, çizgiler, yazı boyutu, noktalama/cümle/paragraf duraklamaları, uzun kelime bölme, geri sayım. Genel ayarlarla birlikte saklanır.
- Dal: `ccr-49ab0fda-y2d4qy`; `main`'e birleştirme kullanıcının onayıyla.

## Builder'a bırakılanlar
Odak harfi kuralı, uzun kelime bölme eşiği (16 harf), duraklama yüzdeleri varsayılanları, CSS ayrıntıları.
