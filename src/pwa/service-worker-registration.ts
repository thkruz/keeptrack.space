import { t7e } from '@app/engine/locales/keys';
import { errorManagerInstance } from '@app/engine/utils/errorManager';

const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000; // 60 minutes

/**
 * True when the page is being served through Google Translate's proxy
 * (`app-keeptrack-space.translate.goog`). Service worker APIs reject there with a
 * SecurityError because the document origin no longer matches the registration scope.
 */
export function isTranslationProxyHost(hostname: string): boolean {
  return hostname.endsWith('.translate.goog');
}

/** False when this page must not register a service worker (unsupported, opted out, not https or a translation proxy). */
function canRegisterServiceWorker_(): boolean {
  if (!('serviceWorker' in navigator)) {
    return false;
  }

  // Embedded deployments (companion WebView) opt out entirely — a service
  // worker scoped inside the host app would cache-shadow its assets.
  if (typeof settingsManager !== 'undefined' && settingsManager?.isDisableServiceWorker) {
    return false;
  }

  if (window.location.protocol !== 'https:') {
    return false;
  }

  // Translation proxies (Google Translate serves the app from *.translate.goog) rewrite
  // the document origin, so registration rejects with a SecurityError and would only
  // toast a warning at the user. Nothing to do on a proxy; skip silently (#1437).
  if (isTranslationProxyHost(window.location.hostname)) {
    return false;
  }

  return true;
}

/** Check for updates periodically and auto-activate a waiting worker. */
function watchForUpdates_(registration: ServiceWorkerRegistration): void {
  // Check for updates periodically — KeepTrack is an SPA with no
  // page navigations, so the browser's automatic check on navigate
  // never fires after initial load.
  setInterval(() => {
    registration.update().catch(() => {
      // Silently ignore update check failures (offline, etc.)
    });
  }, UPDATE_CHECK_INTERVAL_MS);

  registration.addEventListener('updatefound', () => {
    const newWorker = registration.installing;

    if (!newWorker) {
      return;
    }

    newWorker.addEventListener('statechange', () => {
      // Auto-activate when the new SW is waiting AND there is
      // an existing controller (i.e. this is an update, not first install).
      if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
        registration.waiting?.postMessage({ type: 'SKIP_WAITING' });
      }
    });
  });
}

/**
 * Registers the service worker and sets up periodic update checks.
 * The early inline script in index.html handles the initial update check
 * and controllerchange reload — this function handles registration and
 * mid-session updates detected via the periodic interval.
 */
export function registerServiceWorker(): void {
  if (!canRegisterServiceWorker_()) {
    return;
  }

  navigator.serviceWorker
    .register('./serviceWorker.js')
    .then((registration) => {
      watchForUpdates_(registration);
    })
    .catch((err: unknown) => {
      errorManagerInstance.warn(t7e('errorMsgs.Pwa.registrationFailed'), err);
    });
}
