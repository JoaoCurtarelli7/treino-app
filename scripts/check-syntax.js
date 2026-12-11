// Fails fast on a syntax error anywhere in the front or the API, without a bundler.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOTS = ['public/js', 'public/admin', 'public/sw.js', 'server', 'api', 'scripts'];

const listJs = path => (statSync(path).isDirectory()
  ? readdirSync(path).flatMap(entry => listJs(join(path, entry)))
  : path.endsWith('.js') ? [path] : []);

const files = ROOTS.flatMap(listJs);
for (const file of files) execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
console.log(`${files.length} files OK`);
