const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('manual, volume-key and automatic turns share the slow transition settings', () => {
  const app = read('app.js');
  const bridge = read('foliate-bridge.js');
  const paginator = read('lib/foliate/paginator.js');

  assert.match(app, /await turn\('n', true\)/);
  assert.match(app, /window\.varakVol = d => .*turn\(d\)/);
  assert.match(app, /pageTurnDurationMs = \(\) => Math\.max\(600, Math\.min\(1800, P\(\)\.curlDurationMs \|\| 1000\)\)/);
  assert.match(app, /book3dRun\(s, .*'go', pageTurnDurationMs\(\), vx\)/);
  assert.match(bridge, /setAttribute\('animation-duration', String\(p\.curlDurationMs \|\| 1000\)\)/);
  assert.match(paginator, /Number\(this\.getAttribute\('animation-duration'\)\) \|\| 300/);
});

test('auto-page animal icons stay monochrome and keep their labeled controls', () => {
  const html = read('index.html');
  const css = read('style.css');

  assert.match(html, /aria-label="Kaplumbağa:[^"]*"><span class="autoPageAnimalIcon"/);
  assert.match(html, /aria-label="Tavşan:[^"]*"><span class="autoPageAnimalIcon"/);
  assert.match(css, /\.autoPageAnimal\{[^}]*min-width:42px[^}]*font-size:23px/);
  assert.match(css, /\.autoPageAnimalIcon\{[^}]*filter:grayscale\(1\)/);
});
