// Retours haptiques : plugin Capacitor sur Android, sinon vibration courte du navigateur.
// Réglage « Vibrations » (activé par défaut) : voir setHapticsEnabled, branché sur les Réglages.
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { IS_NATIVE } from './native.js';

let enabled = true;
export function setHapticsEnabled(on) { enabled = on !== false; }
export function hapticsEnabled() { return enabled; }

// Durées de repli (ms) pour navigator.vibrate quand le plugin natif n'est pas là.
const WEB_PATTERN = { light: 8, medium: 18, success: [12, 40, 18], selection: 6 };

/** @param {'light'|'medium'|'success'|'selection'} kind */
export function haptic(kind = 'light') {
  if (!enabled) return;
  try {
    if (IS_NATIVE) {
      if (kind === 'success') Haptics.notification({ type: NotificationType.Success }).catch(() => {});
      else if (kind === 'selection') Haptics.selectionChanged().catch(() => {});
      else Haptics.impact({ style: kind === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light }).catch(() => {});
      return;
    }
    navigator.vibrate?.(WEB_PATTERN[kind] ?? WEB_PATTERN.light);
  } catch { /* pas de vibreur : sans conséquence */ }
}
