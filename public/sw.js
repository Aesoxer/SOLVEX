/* SOLVEX service worker: offline shell + cached catalog. Build placeholders are replaced by scripts/build.ts. */
const BUILD = '__BUILD__';
const SHELL = `solvex-shell-${BUILD}`;
const DATA = 'solvex-data-v1';
const COVERS = 'solvex-covers-v1';
const MAX_COVERS = 160;
// the relief of «Карты»: its folders are versioned and never change, so they are kept between builds
const MAP = 'solvex-map-v1';
const PRECACHE = __PRECACHE__;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('solvex-shell-') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
  if (event.data === 'clear-data-cache') {
    caches.delete(DATA);
    caches.delete(COVERS);
  }
});

/** keeps only the newest pictures so the cover cache cannot grow without limit */
async function trim(cache, max) {
  const keys = await cache.keys();
  if (keys.length > max) await Promise.all(keys.slice(0, keys.length - max).map((k) => cache.delete(k)));
}

const CATALOG_API = /^\/api\/(catalog|config|theory)/;

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Pages: network first, the cached shell when offline (the app is a single page)
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then((res) => {
        if (res.ok && url.pathname === '/') caches.open(SHELL).then((c) => c.put('/index.html', res.clone()));
        return res;
      }).catch(() => caches.match('/index.html').then((r) => r || new Response('Нет сети', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }))),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/map/')) {
    event.respondWith(
      caches.open(MAP).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone()).catch(() => undefined);
        return res;
      }),
    );
    return;
  }

  // Hashed build files and icons never change under the same name: cache first
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) caches.open(SHELL).then((c) => c.put(req, res.clone()));
        return res;
      })),
    );
    return;
  }

  // Textbook covers: the server sends them with a week-long cache lifetime, so a copy on the phone is used first
  if (url.pathname.startsWith('/api/covers/')) {
    event.respondWith(
      caches.open(COVERS).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone()).then(() => trim(cache, MAX_COVERS)).catch(() => undefined);
        return res;
      }),
    );
    return;
  }

  // Catalog and config: show the last known answer at once, refresh in the background
  if (CATALOG_API.test(url.pathname)) {
    event.respondWith(
      caches.open(DATA).then(async (cache) => {
        const hit = await cache.match(req);
        const fresh = fetch(req).then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        });
        if (hit) { fresh.catch(() => undefined); return hit; }
        return fresh;
      }),
    );
  }
  // everything else (solve, ocr, account, history): network only, never cached
});
