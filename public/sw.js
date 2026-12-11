// App shell: network-first so every deploy shows up immediately, cache as offline fallback.
// Photos: cache-first in a separate cache that app updates never wipe, capped so browsing the catalog never bloats the phone.
const SHELL_CACHE = 'treino-shell-v17';
const IMAGE_CACHE = 'treino-images-v2';
// Each exercise has two ~15 KB frames: 300 entries keep around 4–5 MB.
const MAX_CACHED_IMAGES = 300;
const APP_SHELL = [
  "./",
  "./index.html",
  "./css/app.css",
  "./catalog.json",
  "./icon.png",
  "./js/config/cardio.js",
  "./js/config/exercises.js",
  "./js/config/templates.js",
  "./js/core/api.js",
  "./js/core/cardio.js",
  "./js/core/catalog.js",
  "./js/core/coaching.js",
  "./js/core/error-reporting.js",
  "./js/core/exercises.js",
  "./js/core/format.js",
  "./js/core/history.js",
  "./js/core/insights.js",
  "./js/core/merge.js",
  "./js/core/plan-generator.js",
  "./js/core/plan-menu.js",
  "./js/core/image-cache.js",
  "./js/core/photos.js",
  "./js/core/profiles.js",
  "./js/core/progression.js",
  "./js/core/store.js",
  "./js/core/sync.js",
  "./js/core/workouts.js",
  "./js/main.js",
  "./js/ui/chart.js",
  "./js/ui/dom.js",
  "./js/ui/fragments.js",
  "./js/ui/media.js",
  "./js/ui/plan-fields.js",
  "./js/ui/rest-timer.js",
  "./js/ui/share-card.js",
  "./js/ui/state.js",
  "./js/ui/wake-lock.js",
  "./js/views/account.js",
  "./js/views/ai-coach.js",
  "./js/views/billing.js",
  "./js/core/billing.js",
  "./js/views/body-weight.js",
  "./js/views/cardio.js",
  "./js/views/coaching-panel.js",
  "./js/views/exercise-picker.js",
  "./js/views/history.js",
  "./js/views/measurements.js",
  "./js/views/photo-sheet.js",
  "./js/views/plan-editor.js",
  "./js/views/overview.js",
  "./js/views/profiles.js",
  "./js/views/progress.js",
  "./js/views/session.js",
  "./js/views/settings.js",
  "./js/views/students.js",
  "./js/views/train.js",
  "./js/views/workouts.js"
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL_CACHE).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  const keep = new Set([SHELL_CACHE, IMAGE_CACHE]);
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => !keep.has(key)).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // API responses are per-user and must never be served from cache.
  if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) return;
  const isImage = url.pathname.includes('/img/') || url.hostname === 'raw.githubusercontent.com';

  // Any failure inside the worker falls back to the plain network, so a worker bug can never blank the app.
  if (isImage) event.respondWith(cacheFirstImage(request).catch(() => fetch(request)));
  else if (url.origin === self.location.origin) event.respondWith(networkFirst(request).catch(() => fetch(request)));
});

async function networkFirst(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    const fallback = request.mode === 'navigate' ? './index.html' : request;
    return (await cache.match(fallback, { ignoreSearch: true })) || Response.error();
  }
}

// Saving runs in the background: Safari throws if waitUntil is called after the handler has awaited something.
async function cacheFirstImage(request) {
  const cache = await caches.open(IMAGE_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok || response.type === 'opaque') {
    cache.put(request, response.clone()).then(() => trimCache(cache, MAX_CACHED_IMAGES)).catch(() => {});
  }
  return response;
}

// Keys come back in insertion order, so the oldest photos go first; workout photos are re-downloaded on the next launch.
async function trimCache(cache, maxEntries) {
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - maxEntries)).map(key => cache.delete(key)));
}
