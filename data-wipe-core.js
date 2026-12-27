/* "Tüm verimi sil" (saf mantık, testli). Silme ayrı bir sayfada (wipe.html) yapılır: orada uygulama
   kodu çalışmadığından ne eşitleme ne de gecikmeli kayıt veriyi geri yazabilir. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakWipe = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const FLAG = 'varak.wipe'; // çift onaydan sonra yazılır; silme tamamlanana kadar kalır
  const DB_NAME = 'varak';

  const begin = storage => storage.setItem(FLAG, '1');
  const pending = storage => { try { return storage.getItem(FLAG) === '1'; } catch { return false; } };
  const cancel = storage => storage.removeItem(FLAG);

  // Yalnız Varak'ın anahtarları: aynı kökende (ör. GitHub Pages) başka uygulamalar da olabilir
  function clearKeys(storage) {
    const keys = [];
    for (let i = 0; i < storage.length; i++) keys.push(storage.key(i));
    for (const k of keys) if (k && k !== FLAG && k.startsWith('varak.')) storage.removeItem(k);
  }

  async function run({ local, session, deleteDb, clearSecrets, stopNative, clearNativeAudio = () => true }) {
    if (!pending(local)) return { ok: false, skipped: true, failed: [] };
    const failed = [];
    const step = async (name, fn) => {
      try { if ((await fn()) === false) failed.push(name); } catch { failed.push(name); }
    };
    await step('parolalar ve anahtarlar', clearSecrets);
    await step('hatırlatıcı', stopNative);
    await step('Android ses dosyaları', clearNativeAudio);
    await step('kitaplar, notlar ve istatistikler', () => deleteDb(DB_NAME));
    await step('sesli okuma önbelleği', () => deleteDb('varak-tts-audio'));
    await step('ayarlar ve eşitleme kuyruğu', () => { clearKeys(session); clearKeys(local); });
    if (!failed.length) cancel(local);
    return { ok: !failed.length, skipped: false, failed };
  }

  return { FLAG, begin, pending, cancel, run };
});
