import { PLANS, PRODUCTS, extendedPeriodEnd, isEntitled, publicSubscription } from '../lib/billing.js';
import { endAllSessions } from '../lib/sessions.js';

const DAY_MS = 86_400_000;
const PAGE_SIZE = 25;
const userParams = { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } };

const grantSchema = {
  ...userParams,
  body: {
    type: 'object', required: ['plan', 'days'], additionalProperties: false,
    properties: { plan: { type: 'string', enum: Object.keys(PLANS) }, days: { type: 'integer', minimum: 1, maximum: 366 } },
  },
};
const revokeSchema = {
  ...userParams,
  body: { type: 'object', required: ['product'], additionalProperties: false, properties: { product: { type: 'string', enum: PRODUCTS } } },
};
const listSchema = {
  querystring: {
    type: 'object', additionalProperties: false,
    properties: { q: { type: 'string', maxLength: 100 }, page: { type: 'integer', minimum: 1, maximum: 10000, default: 1 } },
  },
};

const dayKey = date => date.toISOString().slice(0, 10);
const startOfMonth = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** Fills every day of the window, so charts show zero days instead of skipping them. */
function dailySeries(rows, days, now = new Date()) {
  const counts = new Map(rows.map(row => [dayKey(new Date(row.day)), Number(row.count)]));
  return Array.from({ length: days }, (_, index) => {
    const day = dayKey(new Date(now.getTime() - (days - 1 - index) * DAY_MS));
    return { day, count: counts.get(day) ?? 0 };
  });
}

const adminUser = (user, extra = {}) => ({
  id: user.id, name: user.name, email: user.email, isTrainer: user.isTrainer,
  blocked: Boolean(user.blockedAt), createdAt: user.createdAt, ...extra,
});

export default async function adminRoutes(app) {
  app.addHook('preHandler', app.requireAdmin);

  const log = (request, targetUserId, action, details) =>
    app.db.adminAction.create({ data: { adminEmail: request.user.email, targetUserId, action, details } });

  app.get('/overview', async () => {
    const now = new Date();
    const since30 = new Date(now.getTime() - 30 * DAY_MS);
    const monthStart = startOfMonth(now);

    const [totalUsers, newUsers, trainers, signups, subscriptions, monthRevenue, revenue30, cancellations, aiDaily, workouts, recentPayments] = await Promise.all([
      app.db.user.count(),
      app.db.user.count({ where: { createdAt: { gte: since30 } } }),
      app.db.user.count({ where: { isTrainer: true } }),
      app.db.$queryRaw`SELECT date_trunc('day', created_at) AS day, count(*) AS count FROM users WHERE created_at >= ${since30} GROUP BY 1`,
      app.db.subscription.findMany({ where: { currentPeriodEnd: { gte: new Date(now.getTime() - 3 * DAY_MS) } } }),
      app.db.payment.aggregate({ _sum: { amountCents: true }, _count: true, where: { status: 'approved', paidAt: { gte: monthStart } } }),
      app.db.payment.aggregate({ _sum: { amountCents: true }, where: { status: 'approved', paidAt: { gte: since30 } } }),
      app.db.subscription.count({ where: { canceledAt: { gte: monthStart } } }),
      app.db.$queryRaw`SELECT day, sum(count) AS count FROM ai_usage WHERE day >= ${since30} GROUP BY 1`,
      app.db.$queryRaw`SELECT count(*) AS count FROM training_data, jsonb_array_elements(COALESCE(data->'sessions', '[]'::jsonb)) AS s WHERE s->>'date' >= ${since30.toISOString()}`,
      app.db.payment.findMany({ where: { status: 'approved' }, orderBy: { paidAt: 'desc' }, take: 10, include: { user: true } }),
    ]);

    const active = subscriptions.filter(subscription => isEntitled(subscription, now));
    const byPlan = Object.fromEntries(Object.keys(PLANS).map(plan => [plan, active.filter(subscription => subscription.plan === plan).length]));
    // Monthly recurring revenue: what the active, still-renewing plans bring in a month (manual grants are free).
    const mrrCents = active
      .filter(subscription => subscription.status === 'active' && subscription.method !== 'manual')
      .reduce((sum, subscription) => sum + PLANS[subscription.plan].priceCents, 0);
    const aiSeries = dailySeries(aiDaily, 30, now);

    return {
      users: { total: totalUsers, last30: newUsers, trainers, signups: dailySeries(signups, 30, now) },
      subscriptions: { active: active.length, byPlan, cancellationsThisMonth: cancellations },
      revenue: {
        mrrCents,
        monthCents: monthRevenue._sum.amountCents ?? 0,
        monthPayments: monthRevenue._count,
        last30Cents: revenue30._sum.amountCents ?? 0,
      },
      usage: { aiCalls: aiSeries, aiCallsLast30: aiSeries.reduce((sum, point) => sum + point.count, 0), workoutsLast30: Number(workouts[0]?.count ?? 0) },
      recentPayments: recentPayments.map(payment => ({
        id: payment.id, user: payment.user.email, plan: payment.plan, method: payment.method, amountCents: payment.amountCents, paidAt: payment.paidAt,
      })),
    };
  });

  app.get('/users', { schema: listSchema }, async request => {
    const { q, page } = request.query;
    const term = q?.trim();
    const where = term ? { OR: [{ email: { contains: term, mode: 'insensitive' } }, { name: { contains: term, mode: 'insensitive' } }] } : {};
    const [total, users] = await Promise.all([
      app.db.user.count({ where }),
      app.db.user.findMany({
        where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
        include: { subscriptions: true, _count: { select: { coachingAsTrainer: { where: { endedAt: null } } } } },
      }),
    ]);
    return {
      total, page, pageSize: PAGE_SIZE,
      users: users.map(user => adminUser(user, {
        students: user._count.coachingAsTrainer,
        subscriptions: user.subscriptions.map(publicSubscription),
      })),
    };
  });

  async function userDetail(id) {
    const user = await app.db.user.findUnique({
      where: { id },
      include: {
        subscriptions: true,
        payments: { orderBy: { createdAt: 'desc' }, take: 20 },
        adminActions: { orderBy: { createdAt: 'desc' }, take: 20 },
        _count: { select: { coachingAsTrainer: { where: { endedAt: null } } } },
      },
    });
    if (!user) return null;
    const ai = await app.db.aiUsage.aggregate({ _sum: { count: true }, where: { userId: id, day: { gte: new Date(Date.now() - 30 * DAY_MS) } } });
    return {
      user: adminUser(user, { students: user._count.coachingAsTrainer, aiCallsLast30: ai._sum.count ?? 0 }),
      subscriptions: user.subscriptions.map(publicSubscription),
      payments: user.payments.map(payment => ({
        id: payment.id, plan: payment.plan, method: payment.method, amountCents: payment.amountCents,
        status: payment.status, paidAt: payment.paidAt, createdAt: payment.createdAt,
      })),
      actions: user.adminActions.map(action => ({ action: action.action, by: action.adminEmail, details: action.details, at: action.createdAt })),
    };
  }

  app.get('/users/:id', { schema: userParams }, async (request, reply) => (await userDetail(request.params.id)) ?? reply.code(404).send({ error: 'not_found' }));

  // Free time on a plan (support, partners, refunds): stacks on what the person already has.
  app.post('/users/:id/grant', { schema: grantSchema }, async (request, reply) => {
    const { id } = request.params;
    const { plan, days } = request.body;
    const { product } = PLANS[plan];
    if (!(await app.db.user.findUnique({ where: { id } }))) return reply.code(404).send({ error: 'not_found' });
    const current = await app.db.subscription.findUnique({ where: { userId_product: { userId: id, product } } });
    const currentPeriodEnd = extendedPeriodEnd(current?.plan === plan ? current.currentPeriodEnd : null, new Date(), days);
    // A running card plan keeps its method so renewals still land on it.
    const data = { plan, currentPeriodEnd, status: 'active', canceledAt: null, method: current?.mpPreapprovalId && current.status === 'active' ? current.method : 'manual' };
    await app.db.subscription.upsert({ where: { userId_product: { userId: id, product } }, create: { userId: id, product, ...data }, update: data });
    await log(request, id, 'grant', { plan, days });
    return userDetail(id);
  });

  // Ends access now and stops any card renewal.
  app.post('/users/:id/revoke', { schema: revokeSchema }, async (request, reply) => {
    const { id } = request.params;
    const current = await app.db.subscription.findUnique({ where: { userId_product: { userId: id, product: request.body.product } } });
    if (!current) return reply.code(404).send({ error: 'not_found' });
    if (current.mpPreapprovalId && current.status === 'active' && app.payments.isConfigured) {
      await app.payments.cancelPreapproval(current.mpPreapprovalId).catch(error => request.log.warn({ err: error.message }, 'preapproval cancel failed'));
    }
    await app.db.subscription.update({ where: { id: current.id }, data: { status: 'expired', currentPeriodEnd: new Date(), canceledAt: current.canceledAt ?? new Date() } });
    await log(request, id, 'revoke', { product: request.body.product, plan: current.plan });
    return userDetail(id);
  });

  app.post('/users/:id/block', { schema: userParams }, async (request, reply) => {
    const { id } = request.params;
    if (id === request.user.id) return reply.code(400).send({ error: 'cannot_block_self' });
    const user = await app.db.user.findUnique({ where: { id } });
    if (!user) return reply.code(404).send({ error: 'not_found' });
    await app.db.user.update({ where: { id }, data: { blockedAt: new Date() } });
    await endAllSessions(app.db, id);
    await log(request, id, 'block');
    return userDetail(id);
  });

  app.post('/users/:id/unblock', { schema: userParams }, async (request, reply) => {
    const { id } = request.params;
    if (!(await app.db.user.findUnique({ where: { id } }))) return reply.code(404).send({ error: 'not_found' });
    await app.db.user.update({ where: { id }, data: { blockedAt: null } });
    await log(request, id, 'unblock');
    return userDetail(id);
  });
}
