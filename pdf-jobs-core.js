/* PDF Çevirici işlerini izleme: sunucu yanıtlarını ekrandaki sade Türkçe duruma çevirir.
   İş sunucuda yaşar; bağlantı kopması, uygulamanın arka plana geçmesi ya da uzun süren çeviri takibi bitirmez. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakPdfJobs = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  // Sunucunun ana sayfasındaki iş bağlantıları (en yeni en üstte).
  const jobIds = html => [...new Set([...String(html).matchAll(/href="\/is\/([A-Za-z0-9_-]+)"/g)].map(m => m[1]))];

  const REASONS = [
    [/PROHIBITED_CONTENT|blockReason|SAFETY|RECITATION|BLOCKLIST|içerik engeli/i, 'Yapay zekâ kitabın bir bölümünü çevirmeyi reddetti.'],
    [/spending cap|harcama limiti|HTTP 402|kredisi/i, 'Çeviri hesabının harcama sınırı doldu.'],
    [/kota|quota|HTTP 429|RESOURCE_EXHAUSTED/i, 'Çeviri hakkı doldu. Yarın devam edebilirsin.'],
    [/yoğun|overload|HTTP 50[0-9]|UNAVAILABLE/i, 'Çeviri servisi çok yoğun. Biraz sonra devam et.'],
    [/anahtar|API key|HTTP 40[13]/i, 'Çeviri anahtarı geçersiz ya da eksik. Sunucu ayarlarına bak.'],
    [/bağlantısı başarısız|timed out|connection/i, 'Sunucu çeviri servisine ulaşamadı.'],
    [/disk|yeterli .*alan|No space/i, 'Sunucuda yer kalmadı.'],
  ];
  const reason = msg => (REASONS.find(([re]) => re.test(msg || '')) || [null, 'İşlem yarıda kaldı.'])[1];

  // /api/is/<jid> yanıtı → ekranda gösterilecek durum.
  function view(d) {
    const il = d.ilerleme, has = !!(il && il[1]);
    const unit = d.asama === 'ceviri' || d.translate_tr && d.asama !== 'ocr' ? 'parça' : 'sayfa';
    const v = {
      state: 'run', stage: 'Hazırlanıyor', reason: '', canResume: false, canAdd: false,
      count: has ? `${il[0]}/${il[1]} ${unit}` : '',
      pct: has ? Math.min(100, Math.floor(il[0] * 100 / il[1])) : null,
    };
    const still = () => { v.count = ''; v.pct = null; };
    if (d.durum === 'bitti') {
      still(); v.state = 'done'; v.stage = 'Hazır'; v.canAdd = true;
      if (d.untranslated_chunks) v.reason = `${d.untranslated_chunks} parça İngilizce kaldı.`;
    } else if (d.durum === 'hata') {
      v.state = 'error'; v.stage = 'Durdu'; v.reason = reason(d.mesaj); v.canResume = !!d.can_resume;
    } else if (d.durum === 'iptal') {
      still(); v.state = 'cancel'; v.stage = 'İptal edildi';
    } else if (d.bekliyor) {
      v.state = 'wait'; v.stage = 'Beklemede'; v.reason = 'Servis çok yoğun; kendiliğinden tekrar denenecek.';
    } else if (d.durum === 'sirada') {
      still(); v.stage = d.q_pos ? `Sırada (${d.q_pos}.)` : 'Sırada';
    } else if (has) {
      v.stage = d.asama === 'ceviri' ? 'Çevriliyor' : d.translate_tr ? 'Sayfalar hazırlanıyor' : 'Dönüştürülüyor';
    }
    return v;
  }

  // 'gone' ve 'auth' dışındaki her aksilik geçicidir.
  function classify(status, body) {
    if (status === 401) return 'auth';
    if (status === 404 && body && body.ok === false) return 'gone';
    return status >= 200 && status < 300 && body && body.ok ? 'ok' : 'retry';
  }

  // İşi bitene ya da durana kadar izler. get(): {status, body}; ağ hatasında fırlatır.
  async function follow({ get, wait, stopped, onTick, onOffline }) {
    let delay = 2000;
    for (;;) {
      await wait(delay);
      if (stopped()) return { kind: 'stopped' };
      let kind = 'retry', body = null;
      try { const r = await get(); body = r.body; kind = classify(r.status, body); } catch {}
      if (stopped()) return { kind: 'stopped' };
      if (kind === 'gone' || kind === 'auth') return { kind };
      if (kind === 'retry') { delay = Math.min(15000, delay * 2); onOffline(); continue; }
      delay = 2000;
      if (['bitti', 'hata', 'iptal'].includes(body.durum)) return { kind: 'end', d: body };
      onTick(body);
    }
  }

  return { jobIds, reason, view, classify, follow };
});
