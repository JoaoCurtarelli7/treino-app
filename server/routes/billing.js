import {
  PLANS, PRODUCTS, applyApprovedPayment, entitlementsOf, publicPlans, publicSubscription, subscriptionsOf, isEntitled,
} from '../lib/billing.js';
import { isValidWebhookSignature, GatewayError } from '../lib/mercadopago.js';
import { appBaseUrl } from '../lib/mailer.js';

const PIX_MINUTES = 30;
const FAILED_STATUSES = new Set(['rejected', 'cancelled', 'refunded', 'charged_back', 'expired']);

const checkoutSchema = {
  body: {
    type: 'object', required: ['plan', 'method'], additionalProperties: false,
    properties: { plan: { type: 'string', enum: Object.keys(PLANS) }, method: { type: 'string', enum: ['pix', 'card'] } },
  },
};
const productSchema = {
  body: { type: 'object', required: ['product'], additionalProperties: false, properties: { product: { type: 'string', enum: PRODUCTS } } },
};
const syncSchema = {
  body: { type: 'object', required: ['preapprovalId'], additionalProperties: false, properties: { preapprovalId: { type: 'string', minLength: 1, maxLength: 64 } } },
};

// Card subscriptions carry who and what in the reference; Pix charges point at our own payment row.
const cardReference = (userId, plan) => `sub:${userId}:${plan}`;
const parseCardReference = reference => {
  const [kind, userId, plan] = String(reference ?? '').split(':');
  return kind === 'sub' && PLANS[plan] ? { userId, plan } : null;
};
const centsOf = amount => Math.round(Number(amount) * 100);

export default async function billingRoutes(app) {
  const gateway = app.payments;

  /** Applies whatever Mercado Pago says about a payment; the API, not the webhook body, is the source of truth. */
  async function processPayment(mpPayment, context = {}) {
    if (!mpPayment?.id) return;
    const reference = String(mpPayment.external_reference ?? '');
    const mpPaymentId = String(mpPayment.id);
    const paidAt = mpPayment.date_approved ? new Date(mpPayment.date_approved) : new Date();

    if (reference.startsWith('pay:')) {
      const row = await app.db.payment.findUnique({ where: { id: reference.slice(4) } });
      if (!row) return;
      if (mpPayment.status === 'approved') {
        if (centsOf(mpPayment.transaction_amount) !== row.amountCents) {
          app.log.error({ mpPaymentId }, 'pix amount mismatch');
          return;
        }
        await applyApprovedPayment(app.db, { userId: row.userId, plan: row.plan, method: 'pix', amountCents: row.amountCents, mpPaymentId, paidAt, paymentRowId: row.id });
      } else if (FAILED_STATUSES.has(mpPayment.status) && row.status === 'pending') {
        await app.db.payment.update({ where: { id: row.id }, data: { status: mpPayment.status } });
      }
      return;
    }

    const card = parseCardReference(reference) ?? (context.userId ? context : null);
    if (!card || mpPayment.status !== 'approved') return;
    const plan = PLANS[card.plan];
    if (centsOf(mpPayment.transaction_amount) < plan.priceCents) {
      app.log.error({ mpPaymentId }, 'card amount below plan price');
      return;
    }
    const user = await app.db.user.findUnique({ where: { id: card.userId } });
    if (!user) return;
    await applyApprovedPayment(app.db, {
      userId: card.userId, plan: card.plan, method: 'card', amountCents: plan.priceCents, mpPaymentId, paidAt,
      preapprovalId: context.preapprovalId ?? mpPayment.metadata?.preapproval_id,
    });
  }

  /** Card authorization changed: link it to the account, or mark the plan as not renewing. */
  async function processPreapproval(preapproval) {
    if (!preapproval?.id) return;
    const card = parseCardReference(preapproval.external_reference);
    if (!card) return;
    const { product } = PLANS[card.plan];
    const user = await app.db.user.findUnique({ where: { id: card.userId } });
    if (!user) return;
    const current = await app.db.subscription.findUnique({ where: { userId_product: { userId: card.userId, product } } });

    if (preapproval.status === 'authorized') {
      // A new card plan replaces the old authorization, so the person is never charged twice.
      if (current?.mpPreapprovalId && current.mpPreapprovalId !== preapproval.id) {
        await gateway.cancelPreapproval(current.mpPreapprovalId).catch(error => app.log.warn({ err: error.message }, 'old preapproval cancel failed'));
      }
      const data = { plan: card.plan, method: 'card', status: 'active', mpPreapprovalId: preapproval.id, canceledAt: null };
      await app.db.subscription.upsert({
        where: { userId_product: { userId: card.userId, product } },
        create: { userId: card.userId, product, ...data },
        update: data,
      });
    } else if (['cancelled', 'paused'].includes(preapproval.status) && current?.mpPreapprovalId === preapproval.id) {
      await app.db.subscription.update({ where: { id: current.id }, data: { status: 'canceled', canceledAt: current.canceledAt ?? new Date() } });
    }
  }

  async function processAuthorizedPayment(id) {
    const authorized = await gateway.getAuthorizedPayment(id);
    const paymentId = authorized?.payment?.id;
    if (!paymentId) return;
    const subscription = await app.db.subscription.findUnique({ where: { mpPreapprovalId: String(authorized.preapproval_id) } });
    const context = subscription ? { userId: subscription.userId, plan: subscription.plan, preapprovalId: subscription.mpPreapprovalId } : {};
    await processPayment(await gateway.getPayment(paymentId), context);
  }

  // Public: Mercado Pago calls this. Signed when MP_WEBHOOK_SECRET is set; either way every change is read back from the API.
  app.post('/webhook', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (request, reply) => {
    const dataId = request.query?.['data.id'] ?? request.body?.data?.id ?? request.query?.id;
    const type = request.body?.type ?? request.query?.type ?? request.query?.topic;
    const secret = process.env.MP_WEBHOOK_SECRET;
    if (secret && !isValidWebhookSignature({ signature: request.headers['x-signature'], requestId: request.headers['x-request-id'], dataId, secret })) {
      return reply.code(401).send({ error: 'invalid_signature' });
    }
    if (!dataId || !gateway.isConfigured) return reply.code(200).send({ ok: true });

    try {
      if (type === 'payment') await processPayment(await gateway.getPayment(dataId));
      else if (type === 'subscription_preapproval' || type === 'preapproval') await processPreapproval(await gateway.getPreapproval(dataId));
      else if (type === 'subscription_authorized_payment') await processAuthorizedPayment(dataId);
    } catch (error) {
      // A non-2xx makes Mercado Pago retry later, which is what we want for a transient failure.
      request.log.error({ err: error.message, type, dataId }, 'webhook processing failed');
      return reply.code(500).send({ error: 'retry' });
    }
    return { ok: true };
  });

  app.register(async authed => {
    authed.addHook('preHandler', app.requireAuth);

    authed.get('/', async request => {
      const userId = request.user.id;
      const [subscriptions, entitlements, students, usage] = await Promise.all([
        subscriptionsOf(app.db, userId),
        entitlementsOf(app.db, userId),
        app.db.coaching.count({ where: { trainerId: userId, endedAt: null } }),
        app.db.aiUsage.findUnique({ where: { userId_day: { userId, day: new Date(new Date().toISOString().slice(0, 10)) } } }),
      ]);
      return {
        plans: publicPlans(),
        ready: gateway.isConfigured,
        subscriptions: { trainer: publicSubscription(subscriptions.trainer) ?? null, premium: publicSubscription(subscriptions.premium) ?? null },
        entitlements: { ...entitlements, maxStudents: Number.isFinite(entitlements.maxStudents) ? entitlements.maxStudents : null },
        usage: { students, aiCallsToday: usage?.count ?? 0 },
      };
    });

    authed.post('/checkout', { schema: checkoutSchema, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
      if (!gateway.isConfigured) return reply.code(503).send({ error: 'billing_not_configured' });
      const { plan: planId, method } = request.body;
      const plan = PLANS[planId];
      const { user } = request;
      const current = (await subscriptionsOf(app.db, user.id))[plan.product];
      const base = appBaseUrl(request);
      const notificationUrl = `${base}/api/billing/webhook`;

      try {
        if (method === 'card') {
          const preapproval = await gateway.createPreapproval({
            amountCents: plan.priceCents, reason: plan.name, email: user.email,
            externalReference: cardReference(user.id, planId), backUrl: `${base}/?billing=return`, notificationUrl,
          });
          return { method, url: preapproval.init_point };
        }

        // A running card plan already renews by itself; paying Pix on top would charge twice for the same month.
        if (current?.method === 'card' && current.status === 'active' && isEntitled(current)) {
          return reply.code(409).send({ error: 'card_subscription_active' });
        }
        const row = await app.db.payment.create({
          data: { userId: user.id, plan: planId, method: 'pix', amountCents: plan.priceCents, status: 'pending', expiresAt: new Date(Date.now() + PIX_MINUTES * 60_000) },
        });
        const pix = await gateway.createPixPayment({
          amountCents: plan.priceCents, description: plan.name, email: user.email,
          externalReference: `pay:${row.id}`, notificationUrl, expiresAt: row.expiresAt,
        });
        const data = pix.point_of_interaction?.transaction_data ?? {};
        await app.db.payment.update({ where: { id: row.id }, data: { mpPaymentId: String(pix.id), pixQrCode: data.qr_code ?? null } });
        return {
          method, paymentId: row.id, amountCents: row.amountCents, expiresAt: row.expiresAt,
          qrCode: data.qr_code ?? null, qrCodeBase64: data.qr_code_base64 ?? null, ticketUrl: data.ticket_url ?? null,
        };
      } catch (error) {
        if (!(error instanceof GatewayError)) throw error;
        request.log.error({ err: error.message }, 'checkout failed');
        return reply.code(502).send({ error: 'gateway_error' });
      }
    });

    // Polled while the Pix screen is open; also asks Mercado Pago directly, so a lost webhook never leaves a paid charge pending.
    authed.get('/payments/:id', { schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } } }, async (request, reply) => {
      let row = await app.db.payment.findFirst({ where: { id: request.params.id, userId: request.user.id } });
      if (!row) return reply.code(404).send({ error: 'not_found' });
      if (row.status === 'pending' && row.mpPaymentId && gateway.isConfigured) {
        await processPayment(await gateway.getPayment(row.mpPaymentId)).catch(error => request.log.warn({ err: error.message }, 'payment refresh failed'));
        row = await app.db.payment.findUnique({ where: { id: row.id } });
      }
      return { status: row.status, plan: row.plan };
    });

    // Back from Mercado Pago's card page: confirm the authorization without waiting for the webhook.
    authed.post('/sync', { schema: syncSchema }, async (request, reply) => {
      if (!gateway.isConfigured) return reply.code(503).send({ error: 'billing_not_configured' });
      const preapproval = await gateway.getPreapproval(request.body.preapprovalId).catch(() => null);
      const card = parseCardReference(preapproval?.external_reference);
      if (!card || card.userId !== request.user.id) return reply.code(404).send({ error: 'not_found' });
      await processPreapproval(preapproval);
      return { status: preapproval.status };
    });

    // Stops renewing; access stays until the paid month ends.
    authed.post('/cancel', { schema: productSchema }, async (request, reply) => {
      const current = (await subscriptionsOf(app.db, request.user.id))[request.body.product];
      if (!current) return reply.code(404).send({ error: 'not_found' });
      if (current.mpPreapprovalId && current.status === 'active') {
        try {
          await gateway.cancelPreapproval(current.mpPreapprovalId);
        } catch (error) {
          request.log.error({ err: error.message }, 'preapproval cancel failed');
          return reply.code(502).send({ error: 'gateway_error' });
        }
      }
      const updated = await app.db.subscription.update({ where: { id: current.id }, data: { status: 'canceled', canceledAt: new Date() } });
      return { subscription: publicSubscription(updated) };
    });
  });
}
