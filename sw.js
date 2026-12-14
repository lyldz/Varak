const CACHE = 'varak-v102-13';
const SHELL = [
  './', 'index.html', 'style.css', 'icons.js', 'cover-palette.js', 'settings-core.js',
  'shelf-core.js', 'pace-core.js', 'pace.js', 'jump-core.js', 'ask-core.js',
  'pdf-jobs-core.js', 'file-import-core.js', 'legibility.js', 'paragraph-focus.js', 'ask.js', 'motion.js', 'foliate-bridge.js',
  'app.js', 'curl.js', 'curl-gl.js', 'md5.js', 'manifest.json', 'icon.svg',
  'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'icon-badge.png',
  'apple-touch-icon.png', 'lib/foliate/view.js', 'lib/foliate/epub.js',
  'lib/foliate/epubcfi.js', 'lib/foliate/paginator.js', 'lib/foliate/fixed-layout.js',
  'lib/foliate/overlayer.js', 'lib/foliate/progress.js', 'lib/foliate/search.js',
  'lib/foliate/text-walker.js', 'lib/foliate/footnotes.js', 'lib/foliate/mobi.js',
  'lib/foliate/fb2.js', 'lib/foliate/comic-book.js', 'lib/foliate/vendor/zip.js',
  'lib/foliate/vendor/fflate.js', 'fonts/catalog.css', 'fonts/dm-sans-latin-ext-wght-normal.woff2',
  'fonts/dm-sans-latin-wght-normal.woff2', 'fonts/fraunces-latin-ext-wght-normal.woff2',
  'fonts/fraunces-latin-wght-normal.woff2'
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);

    // Katalog CSS'indeki tüm fontları ilk kurulumda önbelleğe al; böylece
    // kullanıcı daha önce seçmemiş olsa bile fontlar çevrimdışı kullanılabilir.
    const css = await cache.match(new URL('fonts/catalog.css', self.registration.scope));
    if (css) {
      const text = await css.text();
      const fonts = [...text.matchAll(/url\(__BASE__(fonts\/catalog\/[^)]+)\)/g)]
        .map(([, path]) => new URL(path, self.registration.scope).href);
      await cache.addAll(fonts);
    }

    await self.skipWaiting();
  })());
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
