const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const www = path.join(root, 'www');
const read = file => fs.readFileSync(path.join(root, file));
const sw = read('sw.js').toString();
const context = vm.createContext({ importScripts() {}, self: { addEventListener() {} } });
const catalog = read('fonts/catalog.css').toString();
vm.runInContext(sw, context);
context.catalog = catalog;
const { cache, assets } = vm.runInContext('({ cache: CACHE, assets: [...SHELL, ...catalogFonts(catalog)] })', context);
const versionManifest = JSON.parse(read('version.json'));
const { version, versionName, versionCode, apkUrl } = versionManifest;
const cacheVersion = `varak-v${version.replace('.', '-')}`;

assert.match(cache, /^varak-v\d+-\d+-pwa[1-9]\d*$/);
assert.equal(cache.replace(/-pwa\d+$/, ''), cacheVersion);
assert.equal(/const APP_VERSION = '([^']+)'/.exec(read('app.js'))?.[1], version);
assert.equal(/versionName "([^"]+)"/.exec(read('android/app/build.gradle'))?.[1], version);
assert.equal(versionName, version);
assert.ok(Number.isInteger(versionCode) && versionCode > 0, 'version.json sayısal versionCode taşımalı');
assert.equal(path.basename(new URL(apkUrl).pathname), `Varak-v${version}.apk`);
assert.equal(new Set(assets).size, assets.length, 'Tekrarlı kabuk dosyası');

function filesUnder(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort();
}

const expected = [...assets, 'sw.js'].sort();
assert.deepEqual(filesUnder(www), expected, 'www ve PWA kabuk dosya listeleri uyuşmuyor');
for (const file of expected) {
  assert.deepEqual(fs.readFileSync(path.join(www, file)), read(file), `www/${file} kökten farklı`);
}
for (const dir of ['fonts', 'lib']) {
  assert.deepEqual(expected.filter(file => file.startsWith(dir + '/')),
    filesUnder(path.join(root, dir)).map(file => `${dir}/${file}`), `${dir} PWA kapsamı eksik`);
}
const html = read('index.html').toString();
const manifest = JSON.parse(read('manifest.json'));
const links = [
  ...[...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/g)].map(([, url]) => url),
  ...manifest.icons.map(icon => icon.src),
];
for (const url of links) {
  const resolved = new URL(url, 'https://example.invalid/Varak/');
  if (!resolved.href.startsWith('https://example.invalid/Varak/')) continue;
  assert.ok(expected.includes(resolved.pathname.slice('/Varak/'.length)), `HTML/manifest varlığı eksik: ${url}`);
}

const base = process.argv[2];
if (base) {
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const oldCache = /const CACHE = '([^']+)'/.exec(git(['show', `${base}:sw.js`]))?.[1];
  const changed = new Set(git(['diff', '--name-only', base, 'HEAD']).trim().split('\n'));
  if (expected.some(file => changed.has(file))) {
    assert.notEqual(cache, oldCache, 'Kabuk değişti. sw.js içindeki PWA önbellek revizyonunu güncelleyin.');
  }
}

console.log(`Varak ${version}: ${expected.length} kök/www varlığı ve ${cache} doğrulandı`);
