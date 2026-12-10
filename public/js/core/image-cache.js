// Shared with sw.js: photos live in their own cache so app updates never wipe them.
// v2: only the photos of the person's own workouts are downloaded ahead; bumping the name drops the old full-catalog cache.
export const IMAGE_CACHE = 'treino-images-v2';
const CONCURRENCY = 4;

export const imagePaths = imageIds => [...new Set(imageIds)].flatMap(imageId => [0, 1].map(frame => `img/${imageId}_${frame}.jpg`));

async function cachedSet(cache) {
  return new Set((await cache.keys()).map(request => new URL(request.url).pathname));
}

const pathnameOf = path => new URL(path, location.href).pathname;

export async function imageCacheStatus(imageIds) {
  if (!('caches' in window)) return null;
  const cache = await caches.open(IMAGE_CACHE);
  const cached = await cachedSet(cache);
  const paths = imagePaths(imageIds);
  return { cached: paths.filter(path => cached.has(pathnameOf(path))).length, total: paths.length };
}

// Downloads the given photos once, in the background, so the gym's bad signal never matters.
export async function warmImageCache(imageIds, onProgress = () => {}) {
  if (!('caches' in window) || navigator.connection?.saveData) return;
  const cache = await caches.open(IMAGE_CACHE);
  const cached = await cachedSet(cache);
  const paths = imagePaths(imageIds);
  const missing = paths.filter(path => !cached.has(pathnameOf(path)));
  let done = paths.length - missing.length;

  const worker = async () => {
    while (missing.length) {
      const path = missing.shift();
      try {
        await cache.add(path);
        done += 1;
        onProgress({ cached: done, total: paths.length });
      } catch {
        // Offline or flaky network: the next app launch picks up where this stopped.
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
}
