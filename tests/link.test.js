// Dipnota dokununca arkadaki sayfa da kayıyordu: foliate (lib/foliate/view.js #handleLinks) 'link' olayı iptal
// edilmezse bağlantıyı kendisi açar. Köprü olayı iptal edip bağlantıyı uygulamaya vermeli.
const test = require('node:test');
const assert = require('node:assert');

test('kitap içi bağlantıda foliate kendi gezinmez, bağlantı uygulamaya gelir', async () => {
  const view = Object.assign(new EventTarget(), { style: {}, open: async () => {} });
  globalThis.NodeFilter = { SHOW_ELEMENT: 1, SHOW_TEXT: 4, SHOW_CDATA_SECTION: 8, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };
  globalThis.window = new EventTarget();
  globalThis.HTMLElement = class {};
  globalThis.customElements = { define() {}, get() {} };
  globalThis.document = { createElement: () => view };
  await import('../foliate-bridge.js');
  const { createView } = window.VarakFoliate;
  const got = [];
  await createView({ append() {} }, {}, { onLink: (a, href) => got.push([a, href]) });

  const a = {};
  const ev = new Event('link', { cancelable: true });
  ev.detail = { a, href: 'OEBPS/Text/notes.xhtml#n1' };
  // foliate tam olarak bu dönüş değerine bakar: true ise goTo çağırır
  assert.strictEqual(view.dispatchEvent(ev), false);
  assert.deepStrictEqual(got, [[a, 'OEBPS/Text/notes.xhtml#n1']]);
});
