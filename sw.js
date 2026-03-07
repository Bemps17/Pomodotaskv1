// =====================================================================
// Zenith — Service Worker v2
// Cache First pour app shell + libs CDN
// Network First pour sons Freesound (streaming audio)
// =====================================================================

const CACHE_NAME  = 'zenith-v2';
const SOUND_CACHE = 'zenith-sounds-v1';

// Seuls les fichiers CERTAINS d'exister au precache
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png',
];

// ── Installation ──────────────────────────────────────────────────────
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        // addAll échoue si un seul 404 — on fait des ajouts individuels
        return Promise.allSettled(
          PRECACHE_URLS.map(url =>
            cache.add(url).catch(e => console.warn('[SW] precache skip:', url, e))
          )
        );
      })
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
  // Ignorer les requêtes non-GET et les API Google OAuth
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.hostname.includes('accounts.google.com') ||
      url.hostname.includes('googleapis.com') ||
      url.hostname.includes('gstatic.com') && url.pathname.includes('gsi')) return;

  // Sons Freesound → Network First, cache en fallback
  if (url.hostname === 'cdn.freesound.org') {
    event.respondWith(networkFirst(event.request, SOUND_CACHE));
    return;
  }

  // Tout le reste (app shell, CDN libs, fonts) → Cache First
  event.respondWith(cacheFirst(event.request, CACHE_NAME));
});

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
    const fallback = await caches.match('/index.html');
    return fallback || new Response('Offline', { status: 503 });
  }
}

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
