import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp, uniqueEmail, sessionCookie, TEST_PASSWORD } from './helpers.js';

const { app, inject, register, sentEmails, cleanup } = createTestApp();

before(() => app.ready());
after(cleanup);

const tokenFrom = email => email.text.match(/#reset=([\w-]+)/)[1];
const login = (email, password) => inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });

test('forgot answers 204 for unknown e-mails and sends nothing', async () => {
  const before = sentEmails.length;
  const response = await inject({ method: 'POST', url: '/api/auth/forgot', payload: { email: uniqueEmail() } });
  assert.equal(response.statusCode, 204);
  assert.equal(sentEmails.length, before);
});

test('reset link changes the password once, logs out other devices and signs this one in', async () => {
  const { email, cookies: oldDevice } = await register();
  await inject({ method: 'POST', url: '/api/auth/forgot', payload: { email: email.toUpperCase() } });
  const sent = sentEmails.at(-1);
  assert.equal(sent.to, email);
  const token = tokenFrom(sent);

  const reset = await inject({ method: 'POST', url: '/api/auth/reset', payload: { token, password: 'nova-senha-456' } });
  assert.equal(reset.statusCode, 200);
  assert.ok(sessionCookie(reset));
  assert.equal(reset.json().user.email, email);

  assert.equal((await inject({ url: '/api/auth/me', cookies: oldDevice })).statusCode, 401);
  assert.equal((await login(email, TEST_PASSWORD)).statusCode, 401);
  assert.equal((await login(email, 'nova-senha-456')).statusCode, 200);

  const reused = await inject({ method: 'POST', url: '/api/auth/reset', payload: { token, password: 'outra-senha-789' } });
  assert.equal(reused.statusCode, 400);
});

test('requesting a new link invalidates the previous one', async () => {
  const { email } = await register();
  await inject({ method: 'POST', url: '/api/auth/forgot', payload: { email } });
  const first = tokenFrom(sentEmails.at(-1));
  await inject({ method: 'POST', url: '/api/auth/forgot', payload: { email } });
  const response = await inject({ method: 'POST', url: '/api/auth/reset', payload: { token: first, password: 'nova-senha-456' } });
  assert.equal(response.statusCode, 400);
});

test('expired reset links are rejected', async () => {
  const { email } = await register();
  await inject({ method: 'POST', url: '/api/auth/forgot', payload: { email } });
  const token = tokenFrom(sentEmails.at(-1));
  await app.db.passwordReset.updateMany({ where: { user: { email } }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const response = await inject({ method: 'POST', url: '/api/auth/reset', payload: { token, password: 'nova-senha-456' } });
  assert.equal(response.statusCode, 400);
});

test('a garbage token is rejected', async () => {
  const response = await inject({ method: 'POST', url: '/api/auth/reset', payload: { token: 'x'.repeat(43), password: 'nova-senha-456' } });
  assert.equal(response.statusCode, 400);
});

test('change password needs the current one and keeps only the device that changed it', async () => {
  const { email, cookies } = await register();
  const other = await login(email, TEST_PASSWORD);
  const otherCookies = { treino_session: sessionCookie(other).value };

  const wrong = await inject({ method: 'POST', url: '/api/auth/password', cookies, payload: { currentPassword: 'errada', newPassword: 'nova-senha-456' } });
  assert.equal(wrong.statusCode, 401);

  const ok = await inject({ method: 'POST', url: '/api/auth/password', cookies, payload: { currentPassword: TEST_PASSWORD, newPassword: 'nova-senha-456' } });
  assert.equal(ok.statusCode, 204);
  const renewed = { treino_session: sessionCookie(ok).value };
  assert.equal((await inject({ url: '/api/auth/me', cookies: renewed })).statusCode, 200);
  assert.equal((await inject({ url: '/api/auth/me', cookies: otherCookies })).statusCode, 401);
});

test('export returns the account and its training data, never the password hash', async () => {
  const { cookies, email } = await register();
  await inject({ method: 'PUT', url: '/api/data', cookies, payload: { data: { sessions: [{ id: 'a' }] }, baseRevision: 0 } });
  const response = await inject({ url: '/api/account/export', cookies });
  assert.equal(response.statusCode, 200);
  assert.match(response.headers['content-disposition'], /attachment/);
  const body = response.json();
  assert.equal(body.account.email, email);
  assert.deepEqual(body.trainingData.data, { sessions: [{ id: 'a' }] });
  assert.doesNotMatch(response.body, /scrypt/);
});

test('delete account requires the password and erases everything', async () => {
  const { cookies, email, user } = await register();
  await inject({ method: 'PUT', url: '/api/data', cookies, payload: { data: { x: 1 }, baseRevision: 0 } });

  const wrong = await inject({ method: 'DELETE', url: '/api/account', cookies, payload: { password: 'errada' } });
  assert.equal(wrong.statusCode, 401);

  const ok = await inject({ method: 'DELETE', url: '/api/account', cookies, payload: { password: TEST_PASSWORD } });
  assert.equal(ok.statusCode, 204);
  assert.equal(await app.db.user.count({ where: { email } }), 0);
  assert.equal(await app.db.trainingData.count({ where: { userId: user.id } }), 0);
  assert.equal(await app.db.session.count({ where: { userId: user.id } }), 0);
  assert.equal((await login(email, TEST_PASSWORD)).statusCode, 401);
});

test('client errors are accepted and validated', async () => {
  const ok = await inject({ method: 'POST', url: '/api/client-errors', payload: { message: 'boom', stack: 'at x', url: '/' } });
  assert.equal(ok.statusCode, 204);
  const bad = await inject({ method: 'POST', url: '/api/client-errors', payload: { nope: 1 } });
  assert.equal(bad.statusCode, 400);
});
