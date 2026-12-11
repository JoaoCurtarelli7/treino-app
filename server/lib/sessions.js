import { createToken, hashToken } from './tokens.js';

export const SESSION_COOKIE = 'treino_session';
const SESSION_DAYS = 30;
const DAY_MS = 86_400_000;

const cookieOptions = expiresAt => ({
  path: '/api',
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  expires: expiresAt,
});

const nextExpiry = () => new Date(Date.now() + SESSION_DAYS * DAY_MS);

export async function startSession(db, reply, userId) {
  const token = createToken();
  const expiresAt = nextExpiry();
  await db.session.create({ data: { userId, tokenHash: hashToken(token), expiresAt } });
  reply.setCookie(SESSION_COOKIE, token, cookieOptions(expiresAt));
}

/** Returns the session with its user, or null. Sliding expiry: renewed once less than half of it is left. */
export async function readSession(db, request, reply) {
  const token = request.cookies[SESSION_COOKIE];
  if (!token) return null;
  const session = await db.session.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
  if (!session) return null;
  if (session.user.blockedAt) {
    await endAllSessions(db, session.userId);
    return null;
  }
  if (session.expiresAt <= new Date()) {
    await db.session.delete({ where: { id: session.id } }).catch(() => {});
    return null;
  }
  if (session.expiresAt - Date.now() < (SESSION_DAYS / 2) * DAY_MS) {
    const expiresAt = nextExpiry();
    await db.session.update({ where: { id: session.id }, data: { expiresAt } });
    reply.setCookie(SESSION_COOKIE, token, cookieOptions(expiresAt));
  }
  return session;
}

/** Revokes every session of the user (password change/reset), then optionally opens a fresh one. */
export async function endAllSessions(db, userId) {
  await db.session.deleteMany({ where: { userId } });
}

export const clearSessionCookie = reply => reply.clearCookie(SESSION_COOKIE, { path: '/api' });

export async function endSession(db, request, reply) {
  const token = request.cookies[SESSION_COOKIE];
  if (token) await db.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  clearSessionCookie(reply);
}
