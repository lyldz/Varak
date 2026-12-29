// Web dosyalarını Capacitor'un okuyacağı www/ klasörüne kopyalar.
const fs = require('fs'), path = require('path');
const out = path.join(__dirname, '..', 'www');
const root = path.join(__dirname, '..');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const files = ['index.html', 'boot.js', 'style.css', 'icons.js', 'cover-palette.js', 'settings-core.js', 'tts-core.js', 'tts.js', 'listen.css', 'listen-core.js', 'listen-live-core.js', 'listen-io.js', 'listen-live.js', 'listen.js', 'shelf-core.js', 'toc-core.js', 'pace-core.js', 'pace.js', 'timeline-core.js', 'jump-core.js', 'scrub-core.js', 'lucide-icons.js', 'ask-registry.js', 'ask-core.js', 'ask-catalog-core.js', 'pdf-jobs-core.js', 'file-import-core.js', 'sw-guard-core.js', 'sync-core.js', 'backup-core.js', 'legibility.js', 'paper-ink-core.js', 'THIRD_PARTY_NOTICES.md', 'ask.js', 'motion.js', 'confirm-undo-core.js', 'data-wipe-core.js', 'sample-book-core.js', 'wipe.html', 'wipe.js', 'foliate-bridge.js', 'reader-session.js', 'update-core.js', 'app.js', 'curl.js', 'curl-gl.js', 'md5.js', 'manifest.json', 'version.json', 'sw.js', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'icon-badge.png', 'apple-touch-icon.png'];
for (const f of files) fs.copyFileSync(path.join(root, f), path.join(out, f));
for (const d of ['lib', 'fonts', 'assets']) fs.cpSync(path.join(root, d), path.join(out, d), { recursive: true });
console.log('www hazır');
