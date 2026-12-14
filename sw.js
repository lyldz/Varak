const CACHE = 'varak-v102-10';
const SHELL = ['./', 'index.html', 'style.css', 'icons.js', 'cover-palette.js', 'settings-core.js', 'shelf-core.js', 'pace-core.js', 'pace.js', 'jump-core.js', 'ask-core.js', 'pdf-jobs-core.js', 'file-import-core.js', 'ask.js', 'motion.js', 'foliate-bridge.js', 'app.js', 'curl.js', 'curl-gl.js', 'md5.js', 'manifest.json', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'icon-badge.png', 'apple-touch-icon.png', 'lib/foliate/view.js', 'lib/foliate/epub.js', 'lib/foliate/epubcfi.js', 'lib/foliate/paginator.js', 'lib/foliate/fixed-layout.js', 'lib/foliate/overlayer.js', 'lib/foliate/progress.js', 'lib/foliate/search.js', 'lib/foliate/text-walker.js', 'lib/foliate/footnotes.js', 'lib/foliate/mobi.js', 'lib/foliate/fb2.js', 'lib/foliate/comic-book.js', 'lib/foliate/vendor/zip.js', 'lib/foliate/vendor/fflate.js', 'fonts/catalog.css', 'fonts/catalog/literata-latin-ext-5cbb2d23ff.woff2', 'fonts/catalog/literata-latin-bfd127921b.woff2', 'fonts/catalog/literata-latin-ext-6e3db26e5e.woff2', 'fonts/catalog/literata-latin-0e2344b53d.woff2', 'fonts/catalog/lexend-latin-ext-b5d815d420.woff2', 'fonts/catalog/lexend-latin-b7e7538f59.woff2',  'fonts/dm-sans-latin-ext-wght-normal.woff2', 'fonts/dm-sans-latin-wght-normal.woff2', 'fonts/fraunces-latin-ext-wght-normal.woff2', 'fonts/fraunces-latin-wght-normal.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.includes('/opds') || url.pathname.includes('/kosync')) return;

  const isAppShell = req.mode === 'navigate' || /\.(html|js|css|json)(\?|$)/i.test(url.pathname) || url.pathname.endsWith('/');
  if (isAppShell) {
    e.respondWith(
      fetch(req).then(res => {
        if (res.ok) caches.open(CACHE).then(c => c.put(req, res.clone()));
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: true }))
    );
    return;
  }

  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => {
      const net = fetch(req).then(res => {
        if (res.ok) caches.open(CACHE).then(c => c.put(req, res.clone()));
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});
