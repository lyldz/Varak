importScripts('sw-guard-core.js');

// Aynı uygulama sürümünde kabuk değişirse pwa revizyonunu artır.
const CACHE = 'varak-v108-08-pwa2';
// Eski tek parçalı sürümler ile v103 döneminin iki -sor adı da Varak'a ait.
const VARAK_CACHE = /^varak-v(?:\d+(?:-\d+(?:-pwa[1-9]\d*)?)?|103-(?:12|13)-sor)$/;
const INSTALL_TIMEOUT_MS = 60000;
const FETCH_TIMEOUT_MS = 3000;
const ANDROID_WEBVIEW = /; wv\)/i.test(self.navigator?.userAgent || '');
const SHELL = [
  'index.html', 'boot.js', 'style.css', 'icons.js', 'cover-palette.js', 'settings-core.js', 'tts-core.js', 'tts.js', 'listen.css', 'listen-core.js', 'listen-live-core.js', 'listen-io.js', 'listen-live.js', 'listen.js',
  'shelf-core.js', 'toc-core.js', 'pace-core.js', 'pace.js', 'timeline-core.js', 'jump-core.js', 'scrub-core.js', 'lucide-icons.js', 'ask-registry.js', 'ask-core.js', 'ask-catalog-core.js',
  'pdf-jobs-core.js', 'file-import-core.js', 'sw-guard-core.js', 'sync-core.js', 'backup-core.js', 'legibility.js', 'paper-ink-core.js', 'ask.js', 'motion.js', 'confirm-undo-core.js', 'data-wipe-core.js', 'sample-book-core.js', 'wipe.html', 'wipe.js', 'foliate-bridge.js',
  'reader-session.js', 'update-core.js', 'app.js', 'curl.js', 'curl-gl.js', 'md5.js', 'manifest.json', 'version.json', 'icon.svg',
  'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'icon-badge.png',
  'apple-touch-icon.png', 'THIRD_PARTY_NOTICES.md', 'assets/sample-tr.epub', 'lib/foliate/view.js', 'lib/foliate/epub.js',
  'lib/foliate/zip-guard.js', 'lib/foliate/sanitize.js',
  'lib/foliate/epubcfi.js', 'lib/foliate/paginator.js', 'lib/foliate/fixed-layout.js',
  'lib/foliate/overlayer.js', 'lib/foliate/progress.js', 'lib/foliate/search.js',
  'lib/foliate/text-walker.js', 'lib/foliate/footnotes.js', 'lib/foliate/mobi.js',
  'lib/foliate/fb2.js', 'lib/foliate/comic-book.js', 'lib/foliate/vendor/zip.js',
  'lib/foliate/vendor/fflate.js', 'fonts/catalog.css', 'fonts/dm-sans-latin-ext-wght-normal.woff2',
  'fonts/dm-sans-latin-wght-normal.woff2', 'fonts/fraunces-latin-ext-wght-normal.woff2',
  'fonts/fraunces-latin-wght-normal.woff2'
];

function catalogFonts(css) {
  return [...new Set([...css.matchAll(/url\(__BASE__(fonts\/catalog\/[^)]+)\)/g)]
    .map(([, path]) => path))];
}

async function installShell() {
  // Yeni revizyon kendi önbelleğini kullanır. Hatalı kurulum bekleyen
  // worker oluşturmaz ve etkin worker'ın kabuğunu olduğu gibi bırakır.
  const installed = new URL('.varak-shell-installed', self.registration.scope);
  if (await caches.match(installed, { cacheName: CACHE })) return;
  await caches.delete(CACHE);
  const cache = await caches.open(CACHE);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), INSTALL_TIMEOUT_MS);
  try {
    const request = path => new Request(new URL(path, self.registration.scope), {
      cache: 'reload', signal: controller.signal,
    });
    await cache.addAll(SHELL.map(request));
    const css = await cache.match(request('fonts/catalog.css'));
    const fonts = catalogFonts(await css.text());
    if (!fonts.length) throw new Error('Varak font catalog is empty');
    await cache.addAll(fonts.map(request));
    await cache.put(installed, new Response('ready'));
  } catch (error) {
    await caches.delete(CACHE);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('install', e => {
  // Tarayıcı, eski worker'ı kullanan son sekme kapanana kadar bekler.
  e.waitUntil(installShell().then(() => {
    if (ANDROID_WEBVIEW) return self.skipWaiting();
  }));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const deleted = await Promise.all((await caches.keys())
      .filter(key => key !== CACHE && VARAK_CACHE.test(key))
      .map(key => caches.delete(key)));
    if (!ANDROID_WEBVIEW || !deleted.some(Boolean)) return;
    const windows = await self.clients.matchAll({ type: 'window' });
    if (!windows.length) return;
    await self.clients.claim();
    for (const client of windows) {
      // Fetch olayları activate bitene kadar bekleyebilir. Gezinmeyi bekleme.
      void client.navigate(client.url).catch(() => {});
    }
  })());
});

const SHELL_PATHS = new Set(SHELL);

self.addEventListener('fetch', e => {
  const req = e.request;
  const scope = self.registration.scope;
  if (req.method !== 'GET' || !req.url.startsWith(scope)) return;
  const url = new URL(req.url);
  let path = url.pathname.slice(new URL(scope).pathname.length);
  if (req.mode === 'navigate' && path === '') path = 'index.html';
  if (!SHELL_PATHS.has(path) && !path.startsWith('fonts/catalog/')) return;

  e.respondWith((async () => {
    const hit = await caches.match(new URL(path, scope), { cacheName: CACHE });
    if (hit) return hit;
    // Önbellek girdisi kaybolmuşsa sınırlandırılmış ağ denemesi yap.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(req, { signal: controller.signal });
      // Başlıklardan sonra takılan gövdeyi de zaman aşımına dahil et.
      // Özgün yanıtı döndürerek URL ve diğer yanıt bilgilerini koru.
      if (response.body) await response.clone().arrayBuffer();
      return response;
    } catch {
      return Response.error();
    } finally {
      clearTimeout(timer);
    }
  })());
});

function savePositionInIdb(position) {
  if (typeof indexedDB === 'undefined') return Promise.resolve(false);
  return new Promise(resolve => {
    let db = null;
    const req = indexedDB.open('varak', 6);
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
      if (!d.objectStoreNames.contains('listenThreads')) {
        d.createObjectStore('listenThreads', { keyPath: 'id' }).createIndex('bookId', 'bookId', { unique: false });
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
