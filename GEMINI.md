# Antigravity Proje Talimatları (Varak)

- Her oturum başında ilk olarak `PROJE_REHBERI.md` dosyasını oku ve projenin mevcut durumunu buradan öğren.
- Yeni bir özellik eklendiğinde, sürüm yükseltildiğinde veya mimari değiştiğinde `PROJE_REHBERI.md` dosyasını güncel tut.
- Kök dizine yeni bir JS/CSS/varlık dosyası eklediğinde mutlaka şu 3 yere kaydet: `scripts/build-www.js`, `sw.js` (`SHELL`) ve `.github/workflows/android.yml` (`paths`).
- Sürüm yükseltirken 3 yeri birlikte güncelle: `android/app/build.gradle` (`versionName`), `app.js` (`APP_VERSION`) ve `version.json`.
- Kod içine kişisel sunucu/OPDS/KOSync/BookOrbit URL'si yazma; `settings-core.js` içindeki `play3d -> book2` geçişini ve `AndroidKeyStore` AES-GCM gizli anahtar yapısını koru.
- Her kod değişikliğinden sonra `npm test` (35/35 Node birim testi) çalıştırarak doğrula.
