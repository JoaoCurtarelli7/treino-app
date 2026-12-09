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
