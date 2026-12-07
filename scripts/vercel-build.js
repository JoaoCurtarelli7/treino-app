// Vercel build: apply pending migrations, then generate the client. Without a database configured the
// front still deploys (the API just answers 500), instead of the whole deploy being blocked.
import { execFileSync } from 'node:child_process';

const run = args => execFileSync('npx', ['prisma', ...args], { stdio: 'inherit' });

if (process.env.DATABASE_URL) run(['migrate', 'deploy']);
else console.warn('⚠ DATABASE_URL não configurada: migrations puladas. A API não vai funcionar neste deploy.');
run(['generate']);
