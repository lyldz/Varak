// lucide-static simgelerini tek dosyaya (lucide-icons.js) çevirir: ad → SVG içi.
// Kullanım: npm install && node scripts/build-lucide.js [paket klasörü]
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const pkg = path.resolve(process.argv[2] || path.join(root, 'node_modules', 'lucide-static'));
const { version } = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8'));
const pinned = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).devDependencies['lucide-static'];
if (version !== pinned) throw new Error(`lucide-static ${pinned} bekleniyor, bulunan ${version}`);
const icons = {};
for (const file of fs.readdirSync(path.join(pkg, 'icons')).filter(f => f.endsWith('.svg')).sort()) {
  const svg = fs.readFileSync(path.join(pkg, 'icons', file), 'utf8');
  icons[file.slice(0, -4)] = svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>'))
    .replace(/\s+/g, ' ').replace(/> </g, '><').replace(/ \/>/g, '/>').trim();
}
fs.writeFileSync(path.join(root, 'lucide-icons.js'), `/* ÜRETİLEN DOSYA (scripts/build-lucide.js): elle değiştirme. lucide-static ${version}, ISC + MIT: THIRD_PARTY_NOTICES.md */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VarakLucide = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';
  const icons = ${JSON.stringify(icons)};
  const has = name => typeof name === 'string' && Object.prototype.hasOwnProperty.call(icons, name);
  return Object.freeze({ version: '${version}', icons: Object.freeze(icons), has });
});
`);
console.log(Object.keys(icons).length + ' simge yazıldı');
