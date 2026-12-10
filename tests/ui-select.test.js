// Issue #22: arayüzde uzun basınca metin seçimi başlamamalı; giriş alanları ve okunacak metinler seçilebilir kalmalı.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({
  sel: m[1].split(',').map(s => s.trim()),
  decl: m[2].split(';').map(s => s.replace(/\s/g, '')),
}));
const has = (selector, decl) => rules.some(r => r.sel.includes(selector) && r.decl.includes(decl));

test('arayüz genelinde metin seçimi kapalı', () => {
  for (const s of ['html', 'body']) {
    assert.ok(has(s, 'user-select:none'), s);
    assert.ok(has(s, '-webkit-user-select:none'), s);
  }
});

test('giriş alanları ve kopyalanabilir metinler seçilebilir', () => {
  for (const s of ['input', 'textarea', '[contenteditable="true"]', '#fnBody', '#noteQuote', '#baDesc', '#savedList q', '.hlNote', '.loreSummary', '.loreMsgA']) {
    assert.ok(has(s, 'user-select:text'), s);
    assert.ok(has(s, '-webkit-user-select:text'), s);
  }
});

test('kitap detayı gövdesinde bölümler ezilmez, gövde kayar', () => {
  // Esnek sütunda overflow:hidden kartlar 0 yüksekliğe kadar büzülür; kaydırma oluşmaz
  assert.ok(has('.baBody>*', 'flex-shrink:0'));
});
