import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { getDb } from './db.js';
import { readSession } from './lib/sessions.js';
import authRoutes from './routes/auth.js';
import dataRoutes from './routes/data.js';

export function buildApp(options = {}) {
  const app = Fastify({ logger: true, trustProxy: true, ...options });

  app.decorate('db', getDb());
  app.decorateRequest('user', null);
  app.decorate('requireAuth', async (request, reply) => {
    const session = await readSession(app.db, request, reply);
    if (!session) return reply.code(401).send({ error: 'unauthenticated' });
    request.user = session.user;
  });

  app.register(cookie);
  app.register(rateLimit, { global: false });

  app.setErrorHandler((error, request, reply) => {
    if (error.validation) return reply.code(400).send({ error: 'invalid_request', message: error.message });
    if (error.statusCode && error.statusCode < 500) return reply.code(error.statusCode).send({ error: error.code || 'request_error' });
    request.log.error(error);
    return reply.code(500).send({ error: 'internal_error' });
  });

  app.register(async api => {
    api.get('/health', async () => ({ ok: true }));
    api.register(authRoutes, { prefix: '/auth' });
    api.register(dataRoutes, { prefix: '/data' });
  }, { prefix: '/api' });

  return app;
}
