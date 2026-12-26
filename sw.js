/**
 * Service Worker for Sunshine Optimist
 *
 * Provides offline support by caching static assets.
 * Uses a cache-first strategy for static assets.
 */

const CACHE_VERSION = "v199-d29360a";
const STATIC_CACHE_PREFIX = "sunshine-optimist-static-";
const STATIC_CACHE_NAME = `${STATIC_CACHE_PREFIX}${CACHE_VERSION}`;
const FONT_CACHE_NAME = "sunshine-optimist-fonts-v1";
const FONT_ORIGINS = ["https://fonts.googleapis.com", "https://fonts.gstatic.com"];
const PAGE_VERSION_TIMEOUT_MS = 500;

// Static assets to cache on install
const STATIC_ASSETS = [
  "/",
  "/index.html",
  "/styles.css",
  "/favicon.svg",
  "/manifest.webmanifest",
  "/astronomy-engine/astronomy.browser.min.js",
  "/scripts/app.js",
  "/scripts/messages.js",
  "/scripts/milestones.js",
  "/scripts/formatters/formatters.js",
  "/scripts/controllers/date-controller.js",
  "/scripts/controllers/daylight-controller.js",
  "/scripts/controllers/location-controller.js",
  "/scripts/controllers/milestone-explorer-controller.js",
  "/scripts/controllers/optimistic-controller.js",
  "/scripts/services/geocoding-service.js",
  "/scripts/services/service-worker-service.js",
  "/scripts/services/fetch-service.js",
  "/scripts/services/milestone-scanner-service.js",
  "/scripts/services/seasonal-insights-service.js",
  "/scripts/services/reverse-geocode-service.js",
  "/scripts/services/storage-service.js",
  "/scripts/services/timezone-service.js",
  "/scripts/state/app-state.js",
  "/scripts/data/major-cities.js",
  "/scripts/ui/confetti-ui.js",
  "/scripts/ui/message-ui.js",
  "/scripts/ui/milestone-ui.js",
  "/scripts/ui/share-modal-ui.js",
  "/scripts/ui/story-image-ui.js",
  "/scripts/ui/sun-switch-ui.js",
  "/scripts/ui/tooltip-ui.js",
  "/scripts/utils/astronomy-utils.js",
  "/scripts/utils/date-utils.js",
  "/scripts/utils/dom-utils.js",
  "/scripts/utils/location-utils.js",
  "/scripts/utils/utils.js",
];

// A fresh URL bypasses intermediary caches; reload also bypasses the browser HTTP cache.
const precacheRequest = (path) =>
  new Request(`${self.location.origin}${path}?v=${CACHE_VERSION}`, { cache: "reload" });

/**
 * Install event - cache static assets
 */
const installRelease = async () => {
  const cache = await caches.open(STATIC_CACHE_NAME);
  try {
    await cache.addAll(STATIC_ASSETS.map(precacheRequest));
    // The host can briefly serve an older HTML page while a release propagates.
    for (const path of ["/", "/index.html"]) {
      const response = await cache.match(precacheRequest(path));
      const html = await response?.text();
      if (!html?.includes(`<meta name="app-version" content="${CACHE_VERSION}"`)) {
        throw new Error("The release HTML is not ready yet.");
      }
    }
  } catch (error) {
    await caches.delete(STATIC_CACHE_NAME);
    throw error;
  }
};

self.addEventListener("install", (event) => {
  event.waitUntil(installRelease());
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "ACTIVATE_UPDATE") {
    event.waitUntil(self.skipWaiting());
  }
});

const readPageVersion = (tab) =>
  new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const finish = (version) => {
      clearTimeout(timeout);
      port1.close();
      resolve(version);
    };
    const timeout = setTimeout(() => finish(null), PAGE_VERSION_TIMEOUT_MS);
    port1.onmessage = ({ data }) => finish(typeof data === "string" && data ? data : null);
    try {
      tab.postMessage({ type: "READ_PAGE_VERSION" }, [port2]);
    } catch {
      finish(null);
    }
  });

const activateRelease = async () => {
  const names = await caches.keys();
  // CacheStorage lists names in creation order. Leave subsequently staged releases alone.
  const currentIndex = names.indexOf(STATIC_CACHE_NAME);
  const olderCaches = names
    .slice(0, Math.max(0, currentIndex))
    .filter((name) => name.startsWith(STATIC_CACHE_PREFIX));
  if (olderCaches.length > 0) {
    const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const versions = await Promise.all(tabs.map(readPageVersion));
    // Unresponsive or pre-upgrade tabs may still need an older release.
    if (versions.every(Boolean)) {
      const inUse = new Set(versions.map((version) => `${STATIC_CACHE_PREFIX}${version}`));
      await Promise.all(
        olderCaches.filter((name) => !inUse.has(name)).map((name) => caches.delete(name))
      );
    }
  }
  await self.clients.claim();
};

self.addEventListener("activate", (event) => {
  event.waitUntil(activateRelease());
});

/**
 * Handle static asset requests (cache-first strategy)
 */
const handleStaticRequest = async (request) => {
  const cache = await caches.open(STATIC_CACHE_NAME);
  const requestedVersion = new URL(request.url).searchParams.get("v");
  if (requestedVersion && requestedVersion !== CACHE_VERSION && request.mode !== "navigate") {
    // Only an exact versioned URL may use an older release's cache.
    const response = await caches.match(request, {
      cacheName: `${STATIC_CACHE_PREFIX}${requestedVersion}`,
    });
    return response ?? fetch(request, { cache: "reload" });
  }

  const cachedResponse = await cache.match(request, { ignoreSearch: true });
  if (cachedResponse) {
    return cachedResponse;
  }

  try {
    const networkResponse = await fetch(request);
    if (networkResponse.ok) {
      cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch (error) {
    // If both cache and network fail, return a basic offline page for navigation requests
    if (request.mode === "navigate") {
      return cache.match("/index.html", { ignoreSearch: true });
    }
    throw error;
  }
};

/**
 * Handle Google Font requests (network-first with cache fallback)
 */
const handleFontRequest = async (request) => {
  try {
    const networkResponse = await fetch(request);
    if (networkResponse.ok) {
      const cache = await caches.open(FONT_CACHE_NAME);
      cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch {
    const cachedResponse = await caches.match(request);
    if (cachedResponse) {
      return cachedResponse;
    }
    throw new Error("Font unavailable offline");
  }
};

/**
 * Fetch event - handle static assets and font requests
 */
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Skip non-GET requests
  if (event.request.method !== "GET") {
    return;
  }

  // Skip chrome-extension and other non-http(s) requests
  if (!url.protocol.startsWith("http")) {
    return;
  }

  // Handle Google Fonts with network-first strategy for offline support
  if (FONT_ORIGINS.includes(url.origin)) {
    event.respondWith(handleFontRequest(event.request));
    return;
  }

  // Handle same-origin static assets with cache-first strategy
  if (url.origin === self.location.origin && url.pathname !== "/version.json") {
    event.respondWith(handleStaticRequest(event.request));
  }
});
