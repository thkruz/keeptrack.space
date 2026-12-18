import { ToastMsgType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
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

/** How long the update notice stays up. The user may be looking at the globe, so it outlasts a normal toast. */
const NOTICE_MS_ = 60_000;

export interface ServiceWorkerRegistrationOptions {
  /** Shows the "update ready" notice; `reload` is the action button's callback. */
  prompt?: (reload: () => void) => void;
  /** Reloads the page once the new worker controls it. Defaults to `location.reload()`. */
  reload?: () => void;
}

const showNotice_ = (applyUpdate: () => void): void => {
  const ui = ServiceLocator.getUiManager();

  ui?.toast(t7e('pwaUpdate.message'), ToastMsgType.normal, true, { label: t7e('pwaUpdate.reload'), callback: applyUpdate, durationMs: NOTICE_MS_ });
};

/**
 * Check for updates periodically and tell the user when a new worker is waiting.
 *
 * A new worker installs and waits. Nothing here activates it or reloads the page by itself: the
 * notice's action posts SKIP_WAITING and reloads once after `controllerchange`. Without the action
 * the worker takes over when every page of the old version has closed. The notice is shown once
 * per waiting worker and never on a first install (no controller yet).
 */
function watchForUpdates_(registration: ServiceWorkerRegistration, options: ServiceWorkerRegistrationOptions): void {
  const prompt = options.prompt ?? showNotice_;
  const reload = options.reload ?? (() => globalThis.location.reload());
  const announced = new WeakSet<ServiceWorker>();
  let isReloading = false;

  const applyUpdate = (worker: ServiceWorker): void => {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!isReloading) {
        isReloading = true;
        reload();
      }
    });
    (registration.waiting ?? worker).postMessage({ type: 'SKIP_WAITING' });
  };

  const announce = (worker: ServiceWorker | null): void => {
    // No controller = first install: the page already runs the newest code, nothing to offer.
    if (!worker || !navigator.serviceWorker.controller || announced.has(worker)) {
      return;
    }
    announced.add(worker);
    prompt(() => applyUpdate(worker));
  };

  // A worker that finished installing on an earlier visit and is still waiting.
  announce(registration.waiting);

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
      if (newWorker.state === 'installed') {
        announce(newWorker);
      }
    });
  });
}

/**
 * Registers the service worker, sets up periodic update checks and offers (never forces) an
 * update. Embedded deployments opt out in canRegisterServiceWorker_, so they never register,
 * never see the notice and never reload.
 */
export function registerServiceWorker(options: ServiceWorkerRegistrationOptions = {}): void {
  if (!canRegisterServiceWorker_()) {
    return;
  }

  navigator.serviceWorker
    .register('./serviceWorker.js')
    .then((registration) => {
      watchForUpdates_(registration, options);
    })
    .catch((err: unknown) => {
      errorManagerInstance.warn(t7e('errorMsgs.Pwa.registrationFailed'), err);
    });
}
