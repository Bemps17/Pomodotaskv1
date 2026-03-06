// =====================================================================
// Zenith — Service Worker v1
// Stratégie : Cache First pour assets statiques,
//             Network First pour les sons Freesound (optionnels)
// =====================================================================

const CACHE_NAME    = 'zenith-v1';
const SOUND_CACHE   = 'zenith-sounds-v1';

// Assets à précacher au premier chargement
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png',
  '/icons/apple-touch-icon.png',
  // Libs JS (CDN) — mises en cache à la première utilisation
];

// ── Installation ──────────────────────────────────────────────────────
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

// ── Activation (nettoyage des anciens caches) ─────────────────────────
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(k => k !== CACHE_NAME && k !== SOUND_CACHE)
          .map(k => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

// ── Fetch — stratégie hybride ─────────────────────────────────────────
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);

  // Sons Freesound → Network First (qualité), fallback cache
  if (url.hostname === 'cdn.freesound.org') {
    event.respondWith(networkFirstSound(event.request));
    return;
  }

  // Libs CDN (cdnjs, jsdelivr) → Cache First (perf)
  if (url.hostname.includes('cdnjs.cloudflare.com') ||
      url.hostname.includes('cdn.jsdelivr.net') ||
      url.hostname.includes('fonts.googleapis.com') ||
      url.hostname.includes('fonts.gstatic.com') ||
      url.hostname.includes('accounts.google.com')) {
    event.respondWith(cacheFirstCDN(event.request));
    return;
  }

  // App shell (index.html, assets locaux) → Cache First
  event.respondWith(cacheFirstApp(event.request));
});

// ── Stratégies ────────────────────────────────────────────────────────

/** Cache First — app shell */
async function cacheFirstApp(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    // Offline et pas en cache → page offline de secours
    const fallback = await caches.match('/index.html');
    return fallback || new Response('Offline', { status: 503 });
  }
}

/** Cache First — libs CDN */
async function cacheFirstCDN(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return new Response('', { status: 503 });
  }
}

/** Network First — sons (stream audio) */
async function networkFirstSound(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(SOUND_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await caches.match(request);
    return cached || new Response('', { status: 503 });
  }
}
