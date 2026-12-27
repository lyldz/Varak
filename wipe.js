/* wipe.html: çift onayı verilmiş silme işlemini yürütür (bkz. data-wipe-core.js). */
(function () {
  'use strict';
  const W = window.VarakWipe;
  const $ = id => document.getElementById(id);
  const home = () => location.replace('index.html');
  const show = (title, text) => { $('wTitle').textContent = title; $('wText').textContent = text; };
  // Uygulama kendiliğinden açılmaz: başka sekme silmeyi bitirince burada yeni kayıt oluşmasın
  const idle = () => { show('Varak', 'Devam etmek için uygulamayı aç.'); $('wOk').hidden = false; };
  $('wOk').onclick = home;
  // Onay işareti yoksa bu adres tek başına hiçbir şey silmez
  if (!W.pending(localStorage)) { idle(); return; }
  if (location.hash === '#diger') { // başka sekme siliyor: bu sekme yalnız uygulamadan çıkar
    idle();
    show('Veriler siliniyor', 'Silme başka bir sekmede yürütülüyor.');
    return;
  }

  function clearSecrets() {
    const bridge = window.VarakSecrets;
    if (bridge && typeof bridge.postMessage === 'function') {
      return new Promise(resolve => {
        const timer = setTimeout(() => resolve(false), 5000);
        bridge.onmessage = ev => {
          clearTimeout(timer);
          try { resolve(!!JSON.parse(ev.data).ok); } catch { resolve(false); }
        };
        bridge.postMessage(JSON.stringify({ id: 'wipe', op: 'set', data: '{}' }));
      });
    }
    const native = window.VarakNative;
    return native && native.setSecrets ? native.setSecrets('{}') === true : true;
  }

  const deleteDb = name => new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(name);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => show('Siliniyor…', 'Varak’ın açık diğer sekmelerini kapat.');
  });

  function stopNative() {
    const native = window.VarakNative;
    if (native && native.setReadingReminder) native.setReadingReminder(false, '20:00', '1,2,3,4,5,6,7');
  }

  function clearNativeAudio() {
    const bridge = window.VarakTtsNative;
    if (!bridge || typeof bridge.postMessage !== 'function') return true;
    return new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), 5000);
      bridge.onmessage = ev => {
        try {
          const response = JSON.parse(ev.data);
          if (response.id !== 1) return;
          clearTimeout(timer);
          resolve(response.ok === true);
        } catch { clearTimeout(timer); resolve(false); }
      };
      try { bridge.postMessage(JSON.stringify({ id: 1, op: 'wipe' })); }
      catch { clearTimeout(timer); resolve(false); }
    });
  }

  (async () => {
    // Diğer açık sekmelerin işareti görüp durması için kısa bir bekleme
    await new Promise(r => setTimeout(r, 400));
    const res = await W.run({ local: localStorage, session: sessionStorage, deleteDb, clearSecrets, stopNative, clearNativeAudio });
    if (res.skipped) { idle(); return; } // başka bir sekme bitirdi
    if (res.ok) {
      show('Veriler silindi', 'Bu cihazdaki Varak verileri temizlendi. Sunucudaki veriler duruyor.');
      $('wOk').hidden = false;
    } else {
      show('Silme tamamlanamadı', 'Silinemeyen: ' + res.failed.join(', ') + '.');
      $('wRetry').hidden = false;
      $('wSkip').hidden = false;
    }
  })();

  $('wRetry').onclick = () => location.reload();
  $('wSkip').onclick = () => { W.cancel(localStorage); home(); };
})();
