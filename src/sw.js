// =====================================================================
// Zenith — service worker (Workbox, généré au build par vite-plugin-pwa)
// - Précache : la liste des fichiers de l'app est injectée au build (self.__WB_MANIFEST),
//   plus de liste à tenir à la main. L'app démarre hors ligne dès la première visite.
// - Une nouvelle version attend : l'app affiche « Nouvelle version disponible »
//   et l'active quand on appuie sur « Recharger » (message SKIP_WAITING).
// - Ambiances (sounds/ambiences/) : téléchargées à la première écoute, puis hors ligne.
// - Services Google : jamais mis en cache (aucune route → réseau direct).
// =====================================================================
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching';
import { registerRoute, NavigationRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';

const SOUND_CACHE = 'zenith-sounds-v2';

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// Toute navigation reçoit l'app (une seule page)
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html')));

// Ambiances enregistrées : cache à part, gardé d'une version à l'autre
registerRoute(
  ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/sounds/ambiences/'),
  new CacheFirst({ cacheName: SOUND_CACHE })
);

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

// Passage depuis la v3 (service worker écrit à la main, caches « zenith-3.x.y ») :
// on prend la main tout de suite, une seule fois, pour ne pas rester sur l'ancienne version.
self.addEventListener('install', event => {
  event.waitUntil(caches.keys().then(keys => {
    if (keys.some(k => /^zenith-\d/.test(k))) return self.skipWaiting();
  }));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => /^zenith-\d/.test(k)).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
