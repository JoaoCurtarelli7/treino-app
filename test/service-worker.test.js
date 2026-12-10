import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const PUBLIC = new URL('../public/', import.meta.url).pathname;

const listJs = dir => readdirSync(dir).flatMap(entry => {
  const path = join(dir, entry);
  return statSync(path).isDirectory() ? listJs(path) : path.endsWith('.js') ? [relative(PUBLIC, path)] : [];
});

// A module missing from the shell works online and breaks the app offline at the gym, so this guards it.
test('every front-end module is precached by the service worker', () => {
  const sw = readFileSync(join(PUBLIC, 'sw.js'), 'utf8');
  const cached = new Set([...sw.matchAll(/"\.\/(js\/[^"]+)"/g)].map(match => match[1]));
  const missing = listJs(join(PUBLIC, 'js')).filter(file => !cached.has(file));
  assert.deepEqual(missing, []);
});

// The page warms the same cache the service worker serves from; a mismatch would download photos nobody reads.
test('service worker and page share the image cache name', async () => {
  const sw = readFileSync(join(PUBLIC, 'sw.js'), 'utf8');
  const { IMAGE_CACHE } = await import('../public/js/core/image-cache.js');
  assert.match(sw, new RegExp(`const IMAGE_CACHE = '${IMAGE_CACHE}';`));
});

test('only the given exercises are queued for offline, without duplicates', async () => {
  const { imagePaths } = await import('../public/js/core/image-cache.js');
  assert.deepEqual(imagePaths(['Squat', 'Squat', 'Row']), ['img/Squat_0.jpg', 'img/Squat_1.jpg', 'img/Row_0.jpg', 'img/Row_1.jpg']);
});

// Safari throws when waitUntil runs after the fetch handler awaited something; a throw there blanked the app.
test('the service worker only extends lifetime synchronously, in install and activate', () => {
  const sw = readFileSync(join(PUBLIC, 'sw.js'), 'utf8');
  assert.equal((sw.match(/\.waitUntil\(/g) || []).length, 2);
});
