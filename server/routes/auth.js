import { hashPassword, verifyPassword, burnPasswordCheck } from '../lib/password.js';
import { startSession, endSession, endAllSessions } from '../lib/sessions.js';
import { createToken, hashToken } from '../lib/tokens.js';
import { appBaseUrl } from '../lib/mailer.js';
import { passwordResetEmail } from '../lib/emails.js';
import { isUniqueViolation } from '../db.js';
import { isAdminEmail } from '../lib/admin.js';

const RESET_MINUTES = 30;

const email = { type: 'string', format: 'email', maxLength: 254 };
const newPassword = { type: 'string', minLength: 8, maxLength: 128 };
const anyPassword = { type: 'string', minLength: 1, maxLength: 128 };

const body = (required, properties) => ({
  body: { type: 'object', required, additionalProperties: false, properties },
});

const registerSchema = body(['name', 'email', 'password'], {
  name: { type: 'string', minLength: 1, maxLength: 60 }, email, password: newPassword,
});
const loginSchema = body(['email', 'password'], { email, password: anyPassword });
const forgotSchema = body(['email'], { email });
const resetSchema = body(['token', 'password'], { token: { type: 'string', minLength: 20, maxLength: 100 }, password: newPassword });
const changePasswordSchema = body(['currentPassword', 'newPassword'], { currentPassword: anyPassword, newPassword });

// Brute-force guard. Memory-backed, so it is per serverless instance: a speed bump, not a wall.
const authRateLimit = { rateLimit: { max: 10, timeWindow: '1 minute' } };
const emailRateLimit = { rateLimit: { max: 5, timeWindow: '1 minute' } };

const normalizeEmail = value => value.trim().toLowerCase();
export const publicUser = user => ({
  id: user.id, name: user.name, email: user.email, isTrainer: user.isTrainer, inviteCode: user.inviteCode,
  isAdmin: isAdminEmail(user.email),
});

export default async function authRoutes(app) {
  app.post('/register', { schema: registerSchema, config: authRateLimit }, async (request, reply) => {
    const { name, password } = request.body;
    try {
      const user = await app.db.user.create({
        data: { name: name.trim(), email: normalizeEmail(request.body.email), passwordHash: await hashPassword(password) },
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
    // Only after the password check, so a blocked account can't be discovered by guessing.
    if (user.blockedAt) return reply.code(403).send({ error: 'blocked' });
    await startSession(app.db, reply, user.id);
    return { user: publicUser(user) };
  });

  app.post('/logout', async (request, reply) => {
    await endSession(app.db, request, reply);
    return reply.code(204).send();
  });

  app.get('/me', { preHandler: app.requireAuth }, async request => ({ user: publicUser(request.user) }));

  // Always 204, whether or not the e-mail has an account, so this can't be used to find out who is registered.
  app.post('/forgot', { schema: forgotSchema, config: emailRateLimit }, async (request, reply) => {
    const user = await app.db.user.findUnique({ where: { email: normalizeEmail(request.body.email) } });
    if (user) {
      try {
        await sendResetLink(app, request, user);
      } catch (error) {
        request.log.error({ err: error }, 'password reset e-mail not sent');
      }
    }
    return reply.code(204).send();
  });

  app.post('/reset', { schema: resetSchema, config: authRateLimit }, async (request, reply) => {
    const reset = await app.db.passwordReset.findUnique({
      where: { tokenHash: hashToken(request.body.token) }, include: { user: true },
    });
    if (!reset || reset.usedAt || reset.expiresAt <= new Date()) return reply.code(400).send({ error: 'invalid_token' });

    const passwordHash = await hashPassword(request.body.password);
    // Conditional update so two clicks on the same link can't both succeed.
    const { count } = await app.db.passwordReset.updateMany({
      where: { id: reset.id, usedAt: null }, data: { usedAt: new Date() },
    });
    if (count === 0) return reply.code(400).send({ error: 'invalid_token' });

    await app.db.user.update({ where: { id: reset.userId }, data: { passwordHash } });
    await endAllSessions(app.db, reset.userId);
    await startSession(app.db, reply, reset.userId);
    return { user: publicUser(reset.user) };
  });

  app.post('/password', { schema: changePasswordSchema, preHandler: app.requireAuth, config: authRateLimit }, async (request, reply) => {
    const { currentPassword, newPassword: password } = request.body;
    if (!(await verifyPassword(currentPassword, request.user.passwordHash))) {
      return reply.code(401).send({ error: 'invalid_credentials' });
    }
    await app.db.user.update({ where: { id: request.user.id }, data: { passwordHash: await hashPassword(password) } });
    // Any other device that knew the old password gets logged out.
    await endAllSessions(app.db, request.user.id);
    await startSession(app.db, reply, request.user.id);
    return reply.code(204).send();
  });
}

async function sendResetLink(app, request, user) {
  const token = createToken();
  await app.db.$transaction([
    app.db.passwordReset.deleteMany({ where: { userId: user.id, usedAt: null } }),
    app.db.passwordReset.create({
      data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + RESET_MINUTES * 60_000) },
    }),
  ]);
  const link = `${appBaseUrl(request)}/#reset=${token}`;
  await app.mailer.send({ to: user.email, ...passwordResetEmail({ name: user.name, link, minutes: RESET_MINUTES }) });
}
