import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { getDb } from './db.js';
import { readSession } from './lib/sessions.js';
import { createMailer } from './lib/mailer.js';
import { createLlm } from './lib/llm.js';
import { createPaymentGateway } from './lib/mercadopago.js';
import { isAdminEmail } from './lib/admin.js';
import authRoutes from './routes/auth.js';
import dataRoutes from './routes/data.js';
import accountRoutes from './routes/account.js';
import telemetryRoutes from './routes/telemetry.js';
import coachRoutes from './routes/coach.js';
import coachingRoutes from './routes/coaching.js';
import aiRoutes from './routes/ai.js';
import billingRoutes from './routes/billing.js';
import adminRoutes from './routes/admin.js';

export function buildApp({ mailer = createMailer(), llm = createLlm(), payments = createPaymentGateway(), ...options } = {}) {
  const app = Fastify({ logger: true, trustProxy: true, ...options });

  app.decorate('db', getDb());
  app.decorate('mailer', mailer);
  app.decorate('llm', llm);
  app.decorate('payments', payments);
  app.decorateRequest('user', null);
  app.decorateRequest('coaching', null);
  app.decorate('requireAuth', async (request, reply) => {
    const session = await readSession(app.db, request, reply);
    if (!session) return reply.code(401).send({ error: 'unauthenticated' });
    request.user = session.user;
  });
  // Not found rather than forbidden: the admin area doesn't advertise itself.
  app.decorate('requireAdmin', async (request, reply) => {
    await app.requireAuth(request, reply);
    if (reply.sent) return;
    if (!isAdminEmail(request.user.email)) return reply.code(404).send({ error: 'not_found' });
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
    api.register(accountRoutes, { prefix: '/account' });
    api.register(telemetryRoutes);
    api.register(coachRoutes, { prefix: '/coach' });
    api.register(coachingRoutes, { prefix: '/coaching' });
    api.register(aiRoutes, { prefix: '/ai' });
    api.register(billingRoutes, { prefix: '/billing' });
    api.register(adminRoutes, { prefix: '/admin' });
  }, { prefix: '/api' });

  return app;
}
