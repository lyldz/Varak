const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const J = require('../pdf-jobs-core.js');

test('sunucunun ana sayfasındaki işler yeniden eskiye, tekrarsız okunur', () => {
  const html = `<a href="/is/fe0a1a80c50e" style="x">A</a><form action="/sil/fe0a1a80c50e"></form>
    <a class="btn" href="/is/fe0a1a80c50e">A</a><a href="/is/7bec8893d430">B</a><script>fetch('/api/is/'+id)</script>`;
  assert.deepStrictEqual(J.jobIds(html), ['fe0a1a80c50e', '7bec8893d430']);
});

test('süren çeviri: aşama, parça sayısı ve yüzde', () => {
  const v = J.view({ durum: 'calisiyor', asama: 'ceviri', translate_tr: true, ilerleme: [48, 311] });
  assert.deepStrictEqual([v.state, v.stage, v.count, v.pct], ['run', 'Çevriliyor', '48/311 parça', 15]);
  const o = J.view({ durum: 'calisiyor', asama: 'ocr', translate_tr: true, ilerleme: [10, 200] });
  assert.deepStrictEqual([o.stage, o.count, o.pct], ['Sayfalar hazırlanıyor', '10/200 sayfa', 5]);
});

test('ilerleme henüz [0,0] ya da boşken yüzde uydurulmaz', () => {
  for (const ilerleme of [[0, 0], null]) {
    const v = J.view({ durum: 'calisiyor', asama: 'ceviri', ilerleme });
    assert.deepStrictEqual([v.stage, v.count, v.pct], ['Hazırlanıyor', '', null]);
  }
});

test('sırada, beklemede, hazır ve iptal', () => {
  assert.strictEqual(J.view({ durum: 'sirada', q_pos: 2 }).stage, 'Sırada (2.)');
  const w = J.view({ durum: 'sirada', bekliyor: true, ilerleme: [5, 10] });
  assert.strictEqual(w.state, 'wait');
  assert.match(w.reason, /kendiliğinden/);
  const d = J.view({ durum: 'bitti', untranslated_chunks: 2 });
  assert.deepStrictEqual([d.state, d.canAdd, d.reason], ['done', true, '2 parça İngilizce kaldı.']);
  assert.strictEqual(J.view({ durum: 'iptal' }).state, 'cancel');
});

test('duran iş: sade neden ve devam hakkı, teknik metin sızmaz', () => {
  const v = J.view({ durum: 'hata', can_resume: true, translate_tr: true, ilerleme: [48, 311],
    mesaj: "Gemini (gemini-3.5-flash-lite) yanıt adayı döndürmedi ({'blockReason': 'PROHIBITED_CONTENT'})." });
  assert.deepStrictEqual([v.state, v.canResume, v.count, v.pct], ['error', true, '48/311 parça', 15]);
  for (const [mesaj, re] of [
    [v.mesaj || "{'blockReason': 'PROHIBITED_CONTENT'}", /reddetti/],
    ['gemini-3.1-flash-lite günlük API kotasına ulaştı (HTTP 429).', /hakkı doldu/],
    ['model yoğunluk nedeniyle yanıt vermedi (HTTP 503: x)', /yoğun/],
    ['Gemini API anahtarı geçersiz veya yetkisiz (HTTP 403).', /anahtar/i],
    ['Google AI Studio projesinin aylık harcama limiti (spending cap) doldu', /harcama sınırı/],
    ['Gemini API bağlantısı başarısız: timed out', /ulaşamadı/],
    ["KeyError: 'x'", /yarıda kaldı/],
  ]) {
    const r = J.reason(mesaj);
    assert.match(r, re, mesaj);
    assert.doesNotMatch(r, /gemini|HTTP|API|Error|\{/i, r);
  }
});

test('yanıt sınıflandırma: yalnızca "iş yok" ya da giriş hatası kalıcıdır', () => {
  assert.strictEqual(J.classify(200, { ok: true }), 'ok');
  assert.strictEqual(J.classify(404, { ok: false }), 'gone');
  assert.strictEqual(J.classify(401, null), 'auth');
  for (const [s, b] of [[502, null], [404, null], [200, null], [500, { ok: false }]]) assert.strictEqual(J.classify(s, b), 'retry');
});

test('takip: bağlantı kopsa ve saatler sürse de iş bırakılmaz', async () => {
  const answers = [
    () => { throw new TypeError('Failed to fetch'); },
    () => ({ status: 502, body: null }),
    ...Array(2000).fill(() => ({ status: 200, body: { ok: true, durum: 'calisiyor' } })),
    () => { throw new TypeError('Failed to fetch'); },
    () => ({ status: 200, body: { ok: true, durum: 'bitti' } }),
  ];
  let i = 0, waited = 0, offline = 0;
  const end = await J.follow({
    get: async () => answers[i++](),
    wait: async ms => { waited += ms; },
    stopped: () => false,
    onOffline: () => offline++,
    onTick: () => {},
  });
  assert.deepStrictEqual([end.kind, end.d.durum], ['end', 'bitti']);
  assert.strictEqual(offline, 3);
  assert.ok(waited > 45 * 60000);
});

test('takip: sunucu işi tanımıyorsa, giriş isterse ya da iptal edilirse durur', async () => {
  const run = (res, stopped = () => false) => J.follow({ get: async () => res, wait: async () => {}, stopped, onOffline() {}, onTick() {} });
  assert.strictEqual((await run({ status: 404, body: { ok: false } })).kind, 'gone');
  assert.strictEqual((await run({ status: 401, body: null })).kind, 'auth');
  assert.strictEqual((await run({ status: 200, body: { ok: true, durum: 'calisiyor' } }, () => true)).kind, 'stopped');
  assert.strictEqual((await run({ status: 200, body: { ok: true, durum: 'hata' } })).d.durum, 'hata');
});

test('app.js hata yakalayınca ya da süre dolunca iş kaydını silmiyor', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const poll = app.slice(app.indexOf('async function pollPdfJob'), app.indexOf('async function resumePdfJob'));
  assert.doesNotMatch(poll, /45 \* 60000|Zaman aşımı/);
  assert.doesNotMatch(poll.slice(poll.lastIndexOf('} catch (e)')), /forgetPdfJob|removeItem/);
});

test('pdf-jobs-core.js paket listelerinde', () => {
  for (const f of ['scripts/build-www.js', 'sw.js', '.github/workflows/android.yml', 'index.html']) {
    assert.match(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), /pdf-jobs-core\.js/, f);
  }
});
