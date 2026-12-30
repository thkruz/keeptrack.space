const currentCacheName = 'KeepTrack-vX.X.X';
// Patched by build/lib/version-manager.ts on every build so the SW file bytes
// change between deploys. Guarantees the browser detects an update and the
// page can offer the update (it never reloads on its own).
const BUILD_ID = '__BUILD_ID__';

const OFFLINE_HTML =
  '<!DOCTYPE html><html><head><title>KeepTrack - Offline</title></head>' +
  '<body style="background:#1f1f1f;color:#ccc;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">' +
  '<div style="text-align:center"><h1>You are offline</h1><p>Please reconnect and refresh the page.</p></div>' +
  '</body></html>';

// Flags to precache on install so they are available offline immediately.
// Country flag SVGs are inlined in the JS bundle; these are the custom org flags.
const PRECACHE_FLAGS = [
  '/img/arabsat.png',
  '/img/cis.png',
  '/img/esa.png',
  '/img/eu.png',
  '/img/eumetsat.png',
  '/img/eutelsat.png',
  '/img/inmarsat.png',
  '/img/intelsat.png',
  '/img/iss.png',
  '/img/nato.png',
  '/img/rascom.png',
  '/img/tbd.png',
  '/img/ussr.png',
];

// App shell: the HTML entry point. Hashed JS/CSS bundles are cached the first time they are
// requested (stale-while-revalidate below), so a visit that has loaded the app once runs offline.
const PRECACHE_SHELL = ['/', '/manifest.webmanifest'];

// Catalog files precached on install, best effort (a failure must not block the install).
const PRECACHE_CATALOG = [
  'https://api.keeptrack.space/v4/sats/brief',
  'https://r2.keeptrack.space/data/star-catalog.json',
  'https://r2.keeptrack.space/data/constellations.json',
  'https://r2.keeptrack.space/data/orgs.json',
];

// Staleness rule: the network always wins when it answers. A cached catalog copy is served only
// when the network request fails or times out, and every such response triggers a
// CATALOG_FROM_CACHE message carrying the copy's age so the page can show it. The page marks a
// copy older than 7 days as possibly out of date. Copies are replaced on every successful fetch.
const CACHED_AT_HEADER = 'x-kt-cached-at';

/**
 * Only public catalog data is cached under the API hosts. Everything else on those hosts
 * (Pro sign-in, token refresh, account sync, user data) is never intercepted, so it is never
 * stored. Requests carrying credentials are never cached either.
 */
function isCatalogRequest(url, request) {
  if (request && request.headers && request.headers.has('Authorization')) {
    return false;
  }
  if (url.hostname === 'api.keeptrack.space') {
    return url.pathname.startsWith('/v4/sats') || url.pathname.startsWith('/v4/satcat') || url.pathname.startsWith('/v4/r2/');
  }
  if (url.hostname === 'r2.keeptrack.space') {
    return url.pathname.startsWith('/data/');
  }
  if (url.hostname === 'app.keeptrack.space') {
    return url.pathname.startsWith('/tle/');
  }

  return false;
}

/**
 * Request kind for code and style resources, or '' for everything else. Judged by file extension
 * first (module scripts, wasm fetched through fetch() have no useful `destination`), then by the
 * request destination for extensionless worker or script URLs.
 */
function codeKind(url, request) {
  const path = url.pathname.toLowerCase();

  if (/\.(?:m?js|cjs)$/u.test(path)) {
    return 'script';
  }
  if (/\.css$/u.test(path)) {
    return 'style';
  }
  if (/\.wasm$/u.test(path)) {
    return 'wasm';
  }
  const dest = request && request.destination;

  if (dest === 'script' || dest === 'worker' || dest === 'sharedworker') {
    return 'script';
  }
  if (dest === 'style') {
    return 'style';
  }

  return '';
}

/**
 * True when a response may stand in for a script, style sheet or wasm module: it must be `ok`
 * (not partial) and carry the content type of that kind. A host that answers an unknown path
 * with index.html and status 200 fails this, so the HTML is never stored under the asset URL.
 * Requests that are not code (kind '') always pass.
 */
function isValidAssetResponse(kind, response) {
  if (!kind) {
    return true;
  }
  if (!response.ok || response.status === 206) {
    return false;
  }
  const type = (response.headers.get('Content-Type') || '').toLowerCase();

  if (kind === 'script') {
    return /(?:java|ecma)script/u.test(type);
  }
  if (kind === 'style') {
    return /^text\/css/u.test(type);
  }

  return /^application\/wasm/u.test(type);
}

/** Stand-in for a code URL the host answered with the wrong thing: a real 404, never HTML. */
function missingAssetResponse() {
  return new Response('', { status: 404, statusText: 'Not Found' });
}

/** A response is storable when it is complete and not marked private or uncacheable. */
function isStorableCatalogResponse(response) {
  if (!response.ok || response.status === 206) {
    return false;
  }
  const cc = (response.headers.get('Cache-Control') || '').toLowerCase();

  return !/no-store|private/u.test(cc) && !response.headers.has('Set-Cookie');
}

/** Copies a response and stamps it with the time it was stored. */
function stampResponse(response, now) {
  return response.blob().then((body) => {
    const headers = new Headers(response.headers);

    headers.set(CACHED_AT_HEADER, String(now));

    return new Response(body, { status: response.status, statusText: response.statusText, headers });
  });
}

function cacheCatalogResponse(request, response) {
  return stampResponse(response, Date.now())
    .then((stamped) => caches.open(currentCacheName).then((cache) => cache.put(request, stamped)))
    .catch(() => undefined);
}

function notifyCatalogFromCache(cached) {
  const cachedAt = Number(cached.headers.get(CACHED_AT_HEADER));

  if (!cachedAt || !self.clients) {
    return Promise.resolve();
  }

  return self.clients
    .matchAll({ type: 'window' })
    .then((clients) => clients.forEach((client) => client.postMessage({ type: 'CATALOG_FROM_CACHE', cachedAt })))
    .catch(() => undefined);
}

function precacheCatalog(cache) {
  return Promise.allSettled(
    PRECACHE_CATALOG.map((href) =>
      fetchWithTimeout(new Request(href), 15000).then((response) => {
        if (!isStorableCatalogResponse(response)) {
          return undefined;
        }

        return stampResponse(response, Date.now()).then((stamped) => cache.put(href, stamped));
      }),
    ),
  );
}

// Install: precache shell and flags (required), catalog (best effort), then wait for explicit
// activation signal from the page
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(currentCacheName).then((cache) =>
      cache
        .addAll(PRECACHE_FLAGS)
        .then(() => Promise.allSettled(PRECACHE_SHELL.map((path) => cache.add(path))))
        .then(() => precacheCatalog(cache)),
    ),
  );
  // Do NOT call skipWaiting() here — let the page control when to activate
  // so in-flight requests from the old cache are not disrupted mid-session.
});

// Listen for skip-waiting message from the page
self.addEventListener('message', (event) => {
  // Verify the message origin matches our service worker's origin
  if (event.origin !== self.location.origin) {
    return;
  }
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Activate: purge old version caches.
// Do NOT call clients.claim() — let clients pick up the new SW on next
// navigation.  Claiming mid-session can swap the fetch handler while the
// page is still loading, which causes hangs when cached assets are stale.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(cacheNames.filter((name) => name !== currentCacheName && name.startsWith('KeepTrack-')).map((name) => caches.delete(name))),
      ),
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') {
    return;
  }

  const url = new URL(e.request.url);

  // Skip analytics/tracking
  if (url.hostname.includes('google') || url.hostname.includes('zaraz')) {
    return;
  }

  // Skip dev server SSE endpoint
  if (url.pathname === '/__reload') {
    return;
  }

  // --- Navigation: network-first (revalidated, never the HTTP cache) with a 3 s timeout, cache under '/' so all query-param variants share one entry ---
  // The Craftworks editor is another page in a frame. Stored under '/', it would replace KeepTrack offline.
  if (e.request.mode === 'navigate' && url.pathname.includes('/craftworks/')) {
    return;
  }
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetchWithTimeout(e.request, SHELL_TIMEOUT_MS)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();

            caches.open(currentCacheName).then((cache) => cache.put('/', clone)).catch(() => undefined);
          }

          return response;
        })
        .catch(() =>
          caches.match('/').then((cached) => cached || new Response(OFFLINE_HTML, { status: 503, headers: { 'Content-Type': 'text/html' } })),
        ),
    );

    return;
  }

  // --- KeepTrack catalog data (TLE, stars, constellations, orgs): network-first with cache fallback ---
  // On an online visit the SW stores these public files. Offline, the cached copy is served and
  // the page is told how old it is. Other requests to the API hosts (auth, account, user data)
  // fall through to the browser untouched and are never cached.
  if (isCatalogRequest(url, e.request)) {
    e.respondWith(
      fetchWithTimeout(e.request, 8000)
        .then((response) => {
          if (isStorableCatalogResponse(response)) {
            e.waitUntil(cacheCatalogResponse(e.request, response.clone()));
          }

          return response;
        })
        .catch((err) =>
          caches.match(e.request).then((cached) => {
            if (cached) {
              return notifyCatalogFromCache(cached).then(() => cached);
            }
            throw err;
          }),
        ),
    );

    return;
  }

  // Skip other cross-origin requests
  if (url.origin !== self.location.origin) {
    return;
  }

  // --- Settings files: network-first so profile overrides apply immediately,
  //     with cache fallback for offline. settingsOverride.js controls runtime
  //     flags (isAutoStart, plugin enables, data sources) and must never be stale.
  if (url.pathname.startsWith('/settings/')) {
    e.respondWith(
      fetchWithTimeout(e.request, SHELL_TIMEOUT_MS)
        .then((response) => {
          if (response.ok && response.status !== 206) {
            const clone = response.clone();

            caches.open(currentCacheName).then((cache) => cache.put(e.request, clone)).catch(() => undefined);
          }

          return response;
        })
        .catch(() => caches.match(e.request).then((cached) => cached || new Response('', { status: 504, statusText: 'Gateway Timeout' }))),
    );

    return;
  }

  // Script, style and wasm URLs are only ever answered with, or stored as, a response of that kind.
  const kind = codeKind(url, e.request);

  // --- Static assets (textures, meshes, images, fonts, audio): cache-first ---
  if (isStaticAsset(url) || isHashedAsset(url)) {
    e.respondWith(
      caches.match(e.request).then((cached) => {
        if (cached && isValidAssetResponse(kind, cached)) {
          return cached;
        }

        return fetch(e.request).then((response) => {
          if (!isValidAssetResponse(kind, response)) {
            return missingAssetResponse();
          }
          if (response.ok && response.status !== 206) {
            const clone = response.clone();

            caches.open(currentCacheName).then((cache) => cache.put(e.request, clone)).catch(() => undefined);
          }

          return response;
        });
      }),
    );

    return;
  }

  // --- Everything else (unhashed JS, CSS, workers, data): network-first ---
  // These names do not change with their content, so a cached copy can be old. When online the
  // newest copy is fetched (revalidated, never the HTTP cache) and stored for offline use; the
  // cached copy answers only when the network fails or takes longer than the timeout.
  e.respondWith(
    fetchWithTimeout(e.request, SHELL_TIMEOUT_MS)
      .then((response) => {
        if (!isValidAssetResponse(kind, response)) {
          return caches.match(e.request).then((found) => (found && isValidAssetResponse(kind, found) ? found : missingAssetResponse()));
        }
        if (response.ok && response.status !== 206) {
          const clone = response.clone();

          caches.open(currentCacheName).then((cache) => cache.put(e.request, clone)).catch(() => undefined);
        }

        return response;
      })
      .catch(() =>
        caches.match(e.request).then((found) => {
          // A copy of the wrong kind (HTML stored under a script URL by an older worker) is a miss.
          if (found && isValidAssetResponse(kind, found)) {
            return found;
          }

          return new Response('', { status: 504, statusText: 'Gateway Timeout' });
        }),
      ),
  );
});

/** How long the network gets to answer for the app shell and unhashed files before the cached copy is used. */
const SHELL_TIMEOUT_MS = 3000;

/** Fetches with a time limit. `cache: 'no-cache'` makes the browser revalidate, so the HTTP cache never hands back an old copy. */
function fetchWithTimeout(request, ms) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), ms);

  return fetch(request, { signal: controller.signal, cache: 'no-cache' }).finally(() => clearTimeout(id));
}

/** Content-hashed bundle files (`name.<hash>.js`): the name changes with the content, so a cached copy is never stale. */
function isHashedAsset(url) {
  return /\.[0-9a-f]{8,}\.(?:m?js|css)$/iu.test(url.pathname);
}

function isStaticAsset(url) {
  const path = url.pathname;

  return (
    path.startsWith('/textures/') ||
    path.startsWith('/meshes/') ||
    path.startsWith('/img/') ||
    path.startsWith('/res/') ||
    path.startsWith('/simulation/') ||
    /\.(?:png|jpg|jpeg|gif|svg|webp|ico|woff2?|ttf|eot|otf|mp3|wav|flac|m4a|obj|mtl|wasm)$/iu.test(path)
  );
}

// Test hook: lets unit tests load this file in a plain module context (no effect in a worker).
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { codeKind, isHashedAsset, isValidAssetResponse, isCatalogRequest, isStorableCatalogResponse, stampResponse, CACHED_AT_HEADER };
}
