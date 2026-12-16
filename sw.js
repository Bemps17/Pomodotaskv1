// =====================================================================
// Zenith — Service Worker v3
// FIX 2 — cacheFirst ne retourne plus /index.html pour les requêtes non-navigate
//          → les fetch qui échouent reçoivent un vrai 503, pas un 200 trompeur
// =====================================================================

const CACHE_NAME  = 'zenith-3.7.0';  // ← suit la version de l'app (scripts/bump-version.mjs) → force le rechargement à chaque release
const SOUND_CACHE = 'zenith-sounds-v2'; // v2 : ambiances embarquées dans l'app

// App shell + bibliothèques locales (vendor/) : tout est précaché, l'app
// démarre hors ligne dès la première visite. Plus aucun CDN.
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/style.css',
  '/sounds.js',
  '/core.js',
  '/app.js',
  '/manifest.json',
  '/icon-96x96.png',
  '/icon-192x192.png',
  '/icon-512x512.png',
  '/favicon.ico',
  // <vendor> — généré par scripts/vendor-libs.mjs, ne pas modifier à la main
  '/vendor/anime.min.js',
  '/vendor/chart.umd.min.js',
  '/vendor/confetti.browser.js',
  '/vendor/dayjs-locale-fr.js',
  '/vendor/dayjs-relativeTime.js',
  '/vendor/dayjs.min.js',
  '/vendor/fonts/dm-sans-latin-ext-opsz-normal.woff2',
  '/vendor/fonts/dm-sans-latin-opsz-normal.woff2',
  '/vendor/fonts/fonts.css',
  '/vendor/fonts/syne-latin-400-normal.woff2',
  '/vendor/fonts/syne-latin-600-normal.woff2',
  '/vendor/fonts/syne-latin-700-normal.woff2',
  '/vendor/fonts/syne-latin-800-normal.woff2',
  '/vendor/fonts/syne-latin-ext-400-normal.woff2',
  '/vendor/fonts/syne-latin-ext-600-normal.woff2',
  '/vendor/fonts/syne-latin-ext-700-normal.woff2',
  '/vendor/fonts/syne-latin-ext-800-normal.woff2',
  '/vendor/fuse.min.js',
  '/vendor/idb.umd.js',
  '/vendor/marked.min.js',
  '/vendor/phosphor/fill/Phosphor-Fill.woff2',
  '/vendor/phosphor/fill/style.css',
  '/vendor/phosphor/regular/Phosphor.woff2',
  '/vendor/phosphor/regular/style.css',
  '/vendor/purify.min.js',
  '/vendor/sortable.min.js',
  // </vendor>
];

// ── Installation ──────────────────────────────────────────────────────
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => Promise.allSettled(
        PRECACHE_URLS.map(url =>
          cache.add(url).catch(e => console.warn('[SW] precache skip:', url, e))
        )
      ))
      .then(() => self.skipWaiting())
  );
});

// ── Activation ────────────────────────────────────────────────────────
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(k => k !== CACHE_NAME && k !== SOUND_CACHE)
          .map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

// ── Fetch ─────────────────────────────────────────────────────────────
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  // Google OAuth → toujours réseau direct, pas de cache
  if (url.hostname.includes('accounts.google.com') ||
      url.hostname.includes('googleapis.com') ||
      (url.hostname.includes('gstatic.com') && url.pathname.includes('gsi'))) return;

  // FIX 2 — Requêtes avec cache-busting (_z=timestamp) → réseau direct, pas de SW cache
  //         catch explicite pour éviter un unhandled rejection en console si offline
  if (url.searchParams.has('_z')) {
    event.respondWith(
      fetch(event.request).catch(() =>
        new Response(JSON.stringify({ offline: true }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' }
        })
      )
    );
    return;
  }

  // Ambiances enregistrées (sounds/ambiences/) → Cache First dans un cache à part,
  // téléchargées une fois puis disponibles hors ligne, sans alourdir l'installation
  if (url.origin === self.location.origin && url.pathname.includes('/sounds/ambiences/')) {
    event.respondWith(cacheFirst(event.request, SOUND_CACHE));
    return;
  }

  // App shell + vendor/ → Cache First
  event.respondWith(cacheFirst(event.request, CACHE_NAME));
});

// ── Cache First (FIX 2: fallback correct selon le type de requête) ────
async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok && response.status < 300) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    // FIX 2 — Retourner /index.html SEULEMENT pour les navigations (pages)
    //          Pour les assets/fetch API → 503 propre afin que checkOnline() détecte bien l'offline
    if (request.mode === 'navigate') {
      const fallback = await caches.match('/index.html');
      return fallback || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
    }
    // Assets, scripts, fetch API → 503 explicite
    return new Response(JSON.stringify({ offline: true }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

// ── Network First ─────────────────────────────────────────────────────
async function networkFirst(request, cacheName) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await caches.match(request);
    return cached || new Response('', { status: 503 });
  }
}
