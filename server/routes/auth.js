import { hashPassword, verifyPassword, burnPasswordCheck } from '../lib/password.js';
import { startSession, endSession } from '../lib/sessions.js';
import { isUniqueViolation } from '../db.js';

const email = { type: 'string', format: 'email', maxLength: 254 };
const password = { type: 'string', minLength: 8, maxLength: 128 };

const registerSchema = {
  body: {
    type: 'object',
    required: ['name', 'email', 'password'],
    additionalProperties: false,
    properties: { name: { type: 'string', minLength: 1, maxLength: 60 }, email, password },
  },
};

const loginSchema = {
  body: {
    type: 'object',
    required: ['email', 'password'],
    additionalProperties: false,
    properties: { email, password: { type: 'string', minLength: 1, maxLength: 128 } },
  },
};

// Brute-force guard. Memory-backed, so it is per serverless instance: a speed bump, not a wall.
const authRateLimit = { rateLimit: { max: 10, timeWindow: '1 minute' } };

const normalizeEmail = value => value.trim().toLowerCase();
const publicUser = user => ({ id: user.id, name: user.name, email: user.email });

export default async function authRoutes(app) {
  app.post('/register', { schema: registerSchema, config: authRateLimit }, async (request, reply) => {
    const { name, password: plain } = request.body;
    try {
      const user = await app.db.user.create({
        data: { name: name.trim(), email: normalizeEmail(request.body.email), passwordHash: await hashPassword(plain) },
      });
      await startSession(app.db, reply, user.id);
      return reply.code(201).send({ user: publicUser(user) });
    } catch (error) {
      if (isUniqueViolation(error)) return reply.code(409).send({ error: 'email_taken' });
      throw error;
    }
  });

  app.post('/login', { schema: loginSchema, config: authRateLimit }, async (request, reply) => {
    const user = await app.db.user.findUnique({ where: { email: normalizeEmail(request.body.email) } });
    if (!user) {
      await burnPasswordCheck(request.body.password);
      return reply.code(401).send({ error: 'invalid_credentials' });
    }
    if (!(await verifyPassword(request.body.password, user.passwordHash))) {
      return reply.code(401).send({ error: 'invalid_credentials' });
    }
    await startSession(app.db, reply, user.id);
    return { user: publicUser(user) };
  });

  app.post('/logout', async (request, reply) => {
    await endSession(app.db, request, reply);
    return reply.code(204).send();
  });

  app.get('/me', { preHandler: app.requireAuth }, async request => ({ user: publicUser(request.user) }));
}
