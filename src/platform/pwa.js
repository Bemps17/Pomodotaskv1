// Service worker de la PWA (Workbox) et bandeau « Nouvelle version disponible ».
// Dans l'app Android, les fichiers sont déjà dans l'APK : pas de service worker.
import { Workbox } from 'workbox-window';
import { IS_NATIVE } from './native.js';
import { showActionToast } from '../ui/toast.js';

export function registerPwa() {
  if (IS_NATIVE || !('serviceWorker' in navigator) || import.meta.env.DEV) return;
  const wb = new Workbox('/sw.js');
  // Une nouvelle version est prête : on propose de recharger, sans couper l'utilisateur
  wb.addEventListener('waiting', () => {
    wb.addEventListener('controlling', () => window.location.reload());
    showActionToast('<i class="ph ph-arrow-circle-up" style="font-size:13px"></i> Nouvelle version disponible', {
      duration: null,
      action: { label: 'Recharger', run: () => wb.messageSkipWaiting() },
    });
  });
  wb.register().catch(e => console.warn('[SW] Échec :', e));
}
