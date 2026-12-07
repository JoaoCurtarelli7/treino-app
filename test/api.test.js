// Integration tests against a real Postgres: DATABASE_URL must point to a disposable database with migrations applied.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../server/app.js';

try {
  process.loadEnvFile();
} catch {
  // Env from the shell.
}

const app = buildApp({ logger: false });
const uniqueEmail = () => `user-${Date.now()}-${Math.random().toString(36).slice(2)}@test.dev`;
const sessionCookie = response => response.cookies.find(cookie => cookie.name === 'treino_session');

async function register(email = uniqueEmail()) {
  const response = await app.inject({
    method: 'POST', url: '/api/auth/register', payload: { name: 'Teste', email, password: 'senha-forte-123' },
  });
  return { response, email, cookies: { treino_session: sessionCookie(response)?.value } };
}

before(() => app.ready());
after(async () => {
  await app.db.user.deleteMany({ where: { email: { endsWith: '@test.dev' } } });
  await app.close();
  await app.db.$disconnect();
});

test('health responds', async () => {
  const response = await app.inject({ url: '/api/health' });
  assert.equal(response.statusCode, 200);
});

test('register creates the account with an httpOnly session cookie and never leaks the hash', async () => {
  const { response } = await register();
  assert.equal(response.statusCode, 201);
  const cookie = sessionCookie(response);
  assert.ok(cookie?.httpOnly);
  assert.equal(cookie.path, '/api');
  assert.equal(response.json().user.passwordHash, undefined);
});

test('register rejects a duplicate e-mail regardless of case', async () => {
  const { email } = await register();
  const { response } = await register(email.toUpperCase());
  assert.equal(response.statusCode, 409);
});

test('register validates input', async () => {
  const response = await app.inject({
    method: 'POST', url: '/api/auth/register', payload: { name: 'X', email: 'not-an-email', password: '123' },
  });
  assert.equal(response.statusCode, 400);
});

test('login accepts the right password and rejects a wrong one or unknown e-mail the same way', async () => {
  const { email } = await register();
  const ok = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'senha-forte-123' } });
  assert.equal(ok.statusCode, 200);
  assert.ok(sessionCookie(ok));

  const wrong = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'errada-123' } });
  const unknown = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: uniqueEmail(), password: 'x' } });
  assert.equal(wrong.statusCode, 401);
  assert.deepEqual(wrong.json(), unknown.json());
});

test('me requires a session and logout revokes it', async () => {
  const { cookies } = await register();
  assert.equal((await app.inject({ url: '/api/auth/me' })).statusCode, 401);
  assert.equal((await app.inject({ url: '/api/auth/me', cookies })).statusCode, 200);

  await app.inject({ method: 'POST', url: '/api/auth/logout', cookies });
  assert.equal((await app.inject({ url: '/api/auth/me', cookies })).statusCode, 401);
});

test('data sync stores by revision and reports conflicts with the current server copy', async () => {
  const { cookies } = await register();
  const empty = await app.inject({ url: '/api/data', cookies });
  assert.deepEqual(empty.json(), { data: null, revision: 0 });

  const first = await app.inject({ method: 'PUT', url: '/api/data', cookies, payload: { data: { sessions: [1] }, baseRevision: 0 } });
  assert.deepEqual(first.json(), { revision: 1 });

  const second = await app.inject({ method: 'PUT', url: '/api/data', cookies, payload: { data: { sessions: [1, 2] }, baseRevision: 1 } });
  assert.deepEqual(second.json(), { revision: 2 });

  const stale = await app.inject({ method: 'PUT', url: '/api/data', cookies, payload: { data: { sessions: [9] }, baseRevision: 1 } });
  assert.equal(stale.statusCode, 409);
  assert.deepEqual(stale.json().data, { sessions: [1, 2] });
  assert.equal(stale.json().revision, 2);

  const staleCreate = await app.inject({ method: 'PUT', url: '/api/data', cookies, payload: { data: {}, baseRevision: 0 } });
  assert.equal(staleCreate.statusCode, 409);
});

test('data is isolated per user', async () => {
  const alice = await register();
  const bob = await register();
  await app.inject({ method: 'PUT', url: '/api/data', cookies: alice.cookies, payload: { data: { owner: 'alice' }, baseRevision: 0 } });
  const bobData = await app.inject({ url: '/api/data', cookies: bob.cookies });
  assert.equal(bobData.json().data, null);
});

test('data requires a session', async () => {
  const response = await app.inject({ method: 'PUT', url: '/api/data', payload: { data: {}, baseRevision: 0 } });
  assert.equal(response.statusCode, 401);
});
