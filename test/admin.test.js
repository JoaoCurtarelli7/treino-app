import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp, TEST_PASSWORD } from './helpers.js';

const payments = { isConfigured: true, cancelPreapproval: async () => ({}) };
const { app, inject, register, uniqueEmail, cleanup } = createTestApp({ payments });
const adminEmail = uniqueEmail();
const previousAdmins = process.env.ADMIN_EMAILS;

before(async () => {
  process.env.ADMIN_EMAILS = `outra@x.dev, ${adminEmail.toUpperCase()}`;
  await app.ready();
});
after(async () => {
  process.env.ADMIN_EMAILS = previousAdmins ?? '';
  await cleanup();
});

const get = (url, cookies) => inject({ method: 'GET', url, cookies });
const post = (url, cookies, payload) => inject({ method: 'POST', url, cookies, ...(payload ? { payload } : {}) });

test('only configured admins see the admin API, others get a plain 404', async () => {
  const admin = await register({ email: adminEmail });
  const regular = await register();
  assert.equal(admin.user.isAdmin, true);
  assert.equal(regular.user.isAdmin, false);
  assert.equal((await get('/api/admin/overview', regular.cookies)).statusCode, 404);
  assert.equal((await get('/api/admin/overview')).statusCode, 401);

  const overview = await get('/api/admin/overview', admin.cookies);
  assert.equal(overview.statusCode, 200);
  const body = overview.json();
  assert.equal(body.users.signups.length, 30);
  assert.equal(typeof body.revenue.mrrCents, 'number');
});

test('search, grant, revoke, with an audit trail', async () => {
  const admin = await register({ email: adminEmail.replace('user-', 'adm2-') });
  process.env.ADMIN_EMAILS += `,${admin.email}`;
  const target = await register({ name: 'Fulana Procurada' });

  const list = (await get(`/api/admin/users?q=${encodeURIComponent('procurada')}`, admin.cookies)).json();
  assert.equal(list.users.length, 1);
  assert.equal(list.users[0].id, target.user.id);

  let detail = (await post(`/api/admin/users/${target.user.id}/grant`, admin.cookies, { plan: 'premium', days: 60 })).json();
  assert.equal(detail.subscriptions[0].active, true);
  assert.equal(detail.subscriptions[0].method, 'manual');
  const billing = (await get('/api/billing', target.cookies)).json();
  assert.equal(billing.entitlements.premium, true);

  detail = (await post(`/api/admin/users/${target.user.id}/revoke`, admin.cookies, { product: 'premium' })).json();
  assert.equal(detail.subscriptions[0].active, false);
  assert.deepEqual(detail.actions.map(action => action.action), ['revoke', 'grant']);
  assert.equal(detail.actions[0].by, admin.email);
});

test('blocking ends sessions and login; unblocking restores it', async () => {
  const admin = await register({ email: adminEmail.replace('user-', 'adm3-') });
  process.env.ADMIN_EMAILS += `,${admin.email}`;
  const target = await register();

  assert.equal((await post(`/api/admin/users/${admin.user.id}/block`, admin.cookies)).statusCode, 400, 'no self-block');
  await post(`/api/admin/users/${target.user.id}/block`, admin.cookies);
  assert.equal((await get('/api/auth/me', target.cookies)).statusCode, 401);
  const login = await post('/api/auth/login', undefined, { email: target.email, password: TEST_PASSWORD });
  assert.equal(login.statusCode, 403);
  assert.equal(login.json().error, 'blocked');

  await post(`/api/admin/users/${target.user.id}/unblock`, admin.cookies);
  assert.equal((await post('/api/auth/login', undefined, { email: target.email, password: TEST_PASSWORD })).statusCode, 200);
});
