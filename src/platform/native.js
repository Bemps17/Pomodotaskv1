// Plateforme : version de l'app et accès aux plugins natifs Android (Capacitor).

/** Version de l'app, lue dans package.json au moment du build (voir vite.config.mjs). */
export const APP_VERSION = __APP_VERSION__;

// App Android (Capacitor) : les plugins natifs sont exposés par window.Capacitor.Plugins.
export const IS_NATIVE = !!window.Capacitor?.isNativePlatform?.();
export const NativePlugins = window.Capacitor?.Plugins || {};
// Sur Android, l'onglet Agenda lit l'agenda du téléphone (qui inclut les agendas Google synchronisés).
export const PHONE_CAL = IS_NATIVE && !!NativePlugins.CapacitorCalendar;
