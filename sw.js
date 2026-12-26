importScripts('sw-guard-core.js');

const CACHE = 'varak-v105-03';
const SHELL = [
  './', 'index.html', 'boot.js', 'style.css', 'icons.js', 'cover-palette.js', 'settings-core.js',
  'shelf-core.js', 'toc-core.js', 'pace-core.js', 'pace.js', 'timeline-core.js', 'jump-core.js', 'scrub-core.js', 'lucide-icons.js', 'ask-registry.js', 'ask-core.js', 'ask-catalog-core.js',
  'pdf-jobs-core.js', 'file-import-core.js', 'sw-guard-core.js', 'sync-core.js', 'backup-core.js', 'legibility.js', 'paper-ink-core.js', 'ask.js', 'motion.js', 'foliate-bridge.js',
  'app.js', 'curl.js', 'curl-gl.js', 'md5.js', 'manifest.json', 'icon.svg',
  'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'icon-badge.png',
  'apple-touch-icon.png', 'THIRD_PARTY_NOTICES.md', 'lib/foliate/view.js', 'lib/foliate/epub.js',
  'lib/foliate/zip-guard.js', 'lib/foliate/sanitize.js',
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
      await Promise.allSettled(fonts.map(u => cache.add(u)));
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
        if (res.ok) caches.open(CACHE).then(c => c.put(req, res.clone())).catch(() => {});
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

function savePositionInIdb(position) {
  if (typeof indexedDB === 'undefined') return Promise.resolve(false);
  return new Promise(resolve => {
    let db = null;
    const req = indexedDB.open('varak', 5);
    req.onupgradeneeded = () => {
      const d = req.result;
      for (const [n, k] of [['books', 'id'], ['files', 'id'], ['saved', 'id'], ['fonts', 'id'], ['stats', 'day'], ['sessions', 'id']])
        if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: k });
      if (!d.objectStoreNames.contains('askThreads')) {
        const st = d.createObjectStore('askThreads', { keyPath: 'id' });
        st.createIndex('bookId', 'bookId', { unique: false });
      } else if (req.transaction) {
        const st = req.transaction.objectStore('askThreads');
        if (!st.indexNames.contains('bookId')) st.createIndex('bookId', 'bookId', { unique: false });
      }
      if (!d.objectStoreNames.contains('askCatalog')) {
        const st = d.createObjectStore('askCatalog', { keyPath: 'id' });
        st.createIndex('bookId', 'bookId', { unique: false });
      }
    };
    req.onerror = () => resolve(false);
    req.onblocked = () => resolve(false);
    req.onsuccess = () => {
      db = req.result;
      try {
        const tx = db.transaction('books', 'readwrite');
        const store = tx.objectStore('books');
        const getReq = store.get(position.bookId);
        let updated = false;
        getReq.onsuccess = () => {
          const existing = getReq.result;
          if (self.VarakSwGuard && self.VarakSwGuard.shouldApplyPosition(existing, position)) {
            store.put(self.VarakSwGuard.mergePositionRecord(existing, position));
            updated = true;
          }
        };
        tx.oncomplete = () => { try { db.close(); } catch {} resolve(updated); };
        tx.onerror = () => { try { db.close(); } catch {} resolve(false); };
        tx.onabort = () => { try { db.close(); } catch {} resolve(false); };
      } catch {
        try { db.close(); } catch {}
        resolve(false);
      }
    };
  });
}

async function pushPositionToKosync(kosync) {
  if (!kosync) return false;
  try {
    const res = await fetch(kosync.url, {
      method: 'PUT',
      headers: {
        Accept: 'application/vnd.koreader.v1+json',
        'Content-Type': 'application/json',
        'x-auth-user': kosync.authUser,
        'x-auth-key': kosync.authKey,
      },
      body: kosync.body,
    });
    return !!res.ok;
  } catch {
    return false;
  }
}

async function handlePositionHandover(msg) {
  const tasks = [savePositionInIdb(msg.position)];
  if (msg.kosync) tasks.push(pushPositionToKosync(msg.kosync));
  await Promise.allSettled(tasks);
}

self.addEventListener('message', e => {
  const msg = self.VarakSwGuard && self.VarakSwGuard.validatePositionMessage(e.data);
  if (!msg) return;
  if (typeof e.waitUntil === 'function') e.waitUntil(handlePositionHandover(msg));
  else handlePositionHandover(msg);
});
