import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createTestApp } from './helpers.js';
import { PLANS, FREE_MAX_STUDENTS } from '../server/lib/billing.js';
import { isValidWebhookSignature } from '../server/lib/mercadopago.js';

// In-memory Mercado Pago: records what the app asked for and answers reads from `remote`.
const remote = { payments: new Map(), preapprovals: new Map(), authorized: new Map() };
const requests = [];
let nextId = 1000;
const payments = {
  isConfigured: true,
  async createPixPayment(input) {
    requests.push(['pix', input]);
    const id = nextId++;
    remote.payments.set(String(id), { id, status: 'pending', external_reference: input.externalReference, transaction_amount: input.amountCents / 100 });
    return { id, point_of_interaction: { transaction_data: { qr_code: '000201pix', qr_code_base64: 'iVBOR', ticket_url: 'https://mp/ticket' } } };
  },
  async getPayment(id) { return remote.payments.get(String(id)); },
  async createPreapproval(input) {
    requests.push(['preapproval', input]);
    const id = `pre${nextId++}`;
    remote.preapprovals.set(id, { id, status: 'pending', external_reference: input.externalReference });
    return { id, init_point: `https://mp/checkout?preapproval_id=${id}` };
  },
  async getPreapproval(id) { return remote.preapprovals.get(id); },
  async cancelPreapproval(id) { requests.push(['cancel', id]); remote.preapprovals.get(id).status = 'cancelled'; return {}; },
  async getAuthorizedPayment(id) { return remote.authorized.get(String(id)); },
};

const { app, inject, register, cleanup } = createTestApp({ payments });
before(() => app.ready());
after(cleanup);
beforeEach(() => { requests.length = 0; delete process.env.MP_WEBHOOK_SECRET; });

const webhook = (type, id, headers = {}) =>
  inject({ method: 'POST', url: `/api/billing/webhook?data.id=${id}&type=${type}`, headers, payload: { type, data: { id: String(id) } } });
const approve = (id, extra = {}) => Object.assign(remote.payments.get(String(id)), { status: 'approved', date_approved: new Date().toISOString(), ...extra });
const billing = async cookies => (await inject({ method: 'GET', url: '/api/billing', cookies })).json();

test('Pix: checkout, webhook approval, and a repeated webhook grants the month only once', async () => {
  const { cookies, user } = await register();
  const checkout = await inject({ method: 'POST', url: '/api/billing/checkout', cookies, payload: { plan: 'premium', method: 'pix' } });
  assert.equal(checkout.statusCode, 200);
  const body = checkout.json();
  assert.equal(body.qrCode, '000201pix');
  assert.equal(requests[0][1].amountCents, PLANS.premium.priceCents, 'price comes from the server');

  const mpId = [...remote.payments.keys()].at(-1);
  assert.equal((await inject({ method: 'GET', url: `/api/billing/payments/${body.paymentId}`, cookies })).json().status, 'pending');

  approve(mpId);
  assert.equal((await webhook('payment', mpId)).statusCode, 200);
  assert.equal((await webhook('payment', mpId)).statusCode, 200);

  const state = await billing(cookies);
  assert.equal(state.entitlements.premium, true);
  const end = new Date(state.subscriptions.premium.currentPeriodEnd);
  const days = Math.round((end - Date.now()) / 86_400_000);
  assert.equal(days, 30, 'one month, not two');
  assert.equal(await app.db.payment.count({ where: { userId: user.id, status: 'approved' } }), 1);
});

test('polling confirms a paid Pix even when the webhook never arrives', async () => {
  const { cookies } = await register();
  const { paymentId } = (await inject({ method: 'POST', url: '/api/billing/checkout', cookies, payload: { plan: 'trainer_15', method: 'pix' } })).json();
  approve([...remote.payments.keys()].at(-1));
  const status = (await inject({ method: 'GET', url: `/api/billing/payments/${paymentId}`, cookies })).json();
  assert.equal(status.status, 'approved');
  assert.equal((await billing(cookies)).entitlements.maxStudents, 15);
});

test('a Pix paid with the wrong amount grants nothing', async () => {
  const { cookies } = await register();
  await inject({ method: 'POST', url: '/api/billing/checkout', cookies, payload: { plan: 'trainer_unlimited', method: 'pix' } });
  const mpId = [...remote.payments.keys()].at(-1);
  approve(mpId, { transaction_amount: 0.01 });
  await webhook('payment', mpId);
  assert.equal((await billing(cookies)).subscriptions.trainer, null);
});

test('card: authorization links the plan, each approved charge adds a month, cancel stops renewal', async () => {
  const { cookies, user } = await register();
  const checkout = (await inject({ method: 'POST', url: '/api/billing/checkout', cookies, payload: { plan: 'trainer_unlimited', method: 'card' } })).json();
  assert.match(checkout.url, /^https:\/\/mp\/checkout/);
  const preId = [...remote.preapprovals.keys()].at(-1);

  remote.preapprovals.get(preId).status = 'authorized';
  assert.equal((await inject({ method: 'POST', url: '/api/billing/sync', cookies, payload: { preapprovalId: preId } })).statusCode, 200);

  const chargeId = String(nextId++);
  remote.payments.set(chargeId, { id: chargeId, status: 'approved', date_approved: new Date().toISOString(), transaction_amount: 39.9, external_reference: `sub:${user.id}:trainer_unlimited` });
  remote.authorized.set('77', { id: 77, preapproval_id: preId, payment: { id: chargeId } });
  await webhook('subscription_authorized_payment', 77);

  let state = await billing(cookies);
  assert.equal(state.subscriptions.trainer.method, 'card');
  assert.equal(state.entitlements.maxStudents, null, 'unlimited');

  assert.equal((await inject({ method: 'POST', url: '/api/billing/checkout', cookies, payload: { plan: 'trainer_unlimited', method: 'pix' } })).statusCode, 409, 'no Pix on top of a running card');

  await inject({ method: 'POST', url: '/api/billing/cancel', cookies, payload: { product: 'trainer' } });
  assert.deepEqual(requests.at(-1), ['cancel', preId]);
  state = await billing(cookies);
  assert.equal(state.subscriptions.trainer.status, 'canceled');
  assert.equal(state.entitlements.maxStudents, null, 'paid month still holds');
});

test('someone else cannot claim a card authorization', async () => {
  const owner = await register();
  const other = await register();
  await inject({ method: 'POST', url: '/api/billing/checkout', cookies: owner.cookies, payload: { plan: 'premium', method: 'card' } });
  const preId = [...remote.preapprovals.keys()].at(-1);
  assert.equal((await inject({ method: 'POST', url: '/api/billing/sync', cookies: other.cookies, payload: { preapprovalId: preId } })).statusCode, 404);
});

test('webhook signature is checked when the secret is set', async () => {
  process.env.MP_WEBHOOK_SECRET = 'segredo';
  assert.equal((await webhook('payment', '123', { 'x-signature': 'ts=1,v1=abc', 'x-request-id': 'r1' })).statusCode, 401);
  const v1 = createHmac('sha256', 'segredo').update('id:123;request-id:r1;ts:1;').digest('hex');
  assert.ok(isValidWebhookSignature({ signature: `ts=1,v1=${v1}`, requestId: 'r1', dataId: '123', secret: 'segredo' }));
  assert.equal((await webhook('payment', '123', { 'x-signature': `ts=1,v1=${v1}`, 'x-request-id': 'r1' })).statusCode, 200);
});

test('free trainers take a limited number of students', async () => {
  const trainer = await register();
  const { inviteCode } = (await inject({ method: 'POST', url: '/api/coach/enable', cookies: trainer.cookies })).json();
  for (let index = 0; index < FREE_MAX_STUDENTS; index += 1) {
    const student = await register();
    assert.equal((await inject({ method: 'POST', url: '/api/coaching/join', cookies: student.cookies, payload: { code: inviteCode } })).statusCode, 200);
  }
  const extra = await register();
  const full = await inject({ method: 'POST', url: '/api/coaching/join', cookies: extra.cookies, payload: { code: inviteCode } });
  assert.equal(full.statusCode, 403);
  assert.equal(full.json().error, 'trainer_full');
});

test('checkout needs an account and a configured gateway', async () => {
  assert.equal((await inject({ method: 'POST', url: '/api/billing/checkout', payload: { plan: 'premium', method: 'pix' } })).statusCode, 401);
  const { cookies } = await register();
  assert.equal((await inject({ method: 'POST', url: '/api/billing/checkout', cookies, payload: { plan: 'premium', method: 'boleto' } })).statusCode, 400);
});
