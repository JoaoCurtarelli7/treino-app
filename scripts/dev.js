// Local dev: the same API plus the static front on one origin, like production on Vercel.
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import { buildApp } from '../server/app.js';

try {
  process.loadEnvFile();
} catch {
  // No .env file: expect env vars from the shell.
}

const app = buildApp({ logger: { level: 'info' } });
app.register(fastifyStatic, { root: fileURLToPath(new URL('../public', import.meta.url)) });

const port = Number(process.env.PORT) || 3000;
app.listen({ port, host: '0.0.0.0' }).catch(error => {
  app.log.error(error);
  process.exit(1);
});
