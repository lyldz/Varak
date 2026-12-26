# Antigravity Proje Talimatları (Varak)

- Her oturum başında ilk olarak `PROJE_REHBERI.md` dosyasını oku ve projenin mevcut durumunu buradan öğren.
- Yeni bir özellik eklendiğinde, sürüm yükseltildiğinde veya mimari değiştiğinde `PROJE_REHBERI.md` dosyasını güncel tut.
- Kök dizine yeni bir JS/CSS/varlık dosyası eklediğinde mutlaka şu 3 yere kaydet: `scripts/build-www.js`, `sw.js` (`SHELL`) ve `.github/workflows/android.yml` (`paths`).
- Sürüm yükseltirken 4 yeri birlikte güncelle: `android/app/build.gradle` (`versionName`), `app.js` (`APP_VERSION`), `version.json` ve `sw.js` (`CACHE`). Aynı sürümde kabuk dosyası değişirse `CACHE` adındaki `-pwaN` revizyonunu artır.
- Kod içine kişisel sunucu/OPDS/KOSync/BookOrbit URL'si yazma; `settings-core.js` içindeki `play3d -> book2` geçişini ve `AndroidKeyStore` AES-GCM gizli anahtar yapısını koru.
- Her kod değişikliğinden sonra `npm test` (Node birim testleri) çalıştırarak doğrula; Service Worker / kabuk değişikliğinde ayrıca `npm run test:pwa` (Playwright Chromium) çalıştır. Yeni test dosyasını `package.json` `test` betiğine ekle.
- `main`e birleştirme, kapsam içindeki dosyalar değiştiyse APK'yı kendiliğinden yeniden yayınlar; istenmeden birleştirme yapma.
- "Varak'a Sor" akışı ve pasif E-Ink teması açıkça istenmeden değiştirilmez.
