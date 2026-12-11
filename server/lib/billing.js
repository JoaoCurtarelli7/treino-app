// Plans, prices and what each one unlocks. Prices live here, never in the client, so a tampered request can't pay less.
export const PLANS = {
  trainer_15: { product: 'trainer', name: 'Personal até 15 alunos', priceCents: 2490, maxStudents: 15 },
  trainer_unlimited: { product: 'trainer', name: 'Personal sem limite de alunos', priceCents: 3990, maxStudents: Infinity },
  premium: { product: 'premium', name: 'Fitreino Premium', priceCents: 990 },
};
export const PRODUCTS = ['trainer', 'premium'];
export const FREE_MAX_STUDENTS = 3;
// Each assistant message costs one or two model calls; free accounts get about one plan a day.
export const AI_DAILY_CALLS = { free: 15, premium: 80 };

export const PERIOD_DAYS = 30;
// A late Pix or a card retry shouldn't cut access the same day the month ends.
const GRACE_DAYS = 3;
const DAY_MS = 86_400_000;

export const addDays = (date, days) => new Date(date.getTime() + days * DAY_MS);

/** Access holds while the paid period (plus grace) lasts, whatever the renewal status. */
export const isEntitled = (subscription, now = new Date()) =>
  Boolean(subscription?.currentPeriodEnd && addDays(subscription.currentPeriodEnd, GRACE_DAYS) > now && subscription.status !== 'expired');

/** New period end after a payment: paying early stacks on top of the time left. */
export const extendedPeriodEnd = (currentEnd, paidAt, days = PERIOD_DAYS) =>
  addDays(currentEnd && currentEnd > paidAt ? currentEnd : paidAt, days);

export async function subscriptionsOf(db, userId) {
  const rows = await db.subscription.findMany({ where: { userId } });
  return Object.fromEntries(rows.map(row => [row.product, row]));
}

export async function entitlementsOf(db, userId) {
  const subscriptions = await subscriptionsOf(db, userId);
  const trainer = isEntitled(subscriptions.trainer) ? PLANS[subscriptions.trainer.plan] : null;
  const premium = isEntitled(subscriptions.premium);
  return {
    premium,
    maxStudents: trainer?.maxStudents ?? FREE_MAX_STUDENTS,
    aiDailyCalls: premium ? AI_DAILY_CALLS.premium : AI_DAILY_CALLS.free,
  };
}

export const publicSubscription = subscription => subscription && {
  product: subscription.product,
  plan: subscription.plan,
  planName: PLANS[subscription.plan]?.name ?? subscription.plan,
  status: subscription.status,
  method: subscription.method,
  currentPeriodEnd: subscription.currentPeriodEnd,
  active: isEntitled(subscription),
};

export const publicPlans = () => Object.entries(PLANS).map(([id, plan]) => ({
  id, product: plan.product, name: plan.name, priceCents: plan.priceCents,
  maxStudents: Number.isFinite(plan.maxStudents) ? plan.maxStudents : null,
}));

/**
 * Applies an approved payment once: records it and pushes the period forward. Safe to call again with the
 * same Mercado Pago payment (webhook retries, polling), because the payment id is unique.
 */
export async function applyApprovedPayment(db, { userId, plan, method, amountCents, mpPaymentId, paidAt = new Date(), paymentRowId, preapprovalId }) {
  const { product } = PLANS[plan];
  return db.$transaction(async tx => {
    const existing = mpPaymentId ? await tx.payment.findUnique({ where: { mpPaymentId } }) : null;
    if (existing?.status === 'approved') return false;

    if (paymentRowId) {
      await tx.payment.update({ where: { id: paymentRowId }, data: { status: 'approved', paidAt, mpPaymentId } });
    } else if (existing) {
      await tx.payment.update({ where: { id: existing.id }, data: { status: 'approved', paidAt } });
    } else {
      await tx.payment.create({ data: { userId, plan, method, amountCents, status: 'approved', mpPaymentId, paidAt } });
    }

    const current = await tx.subscription.findUnique({ where: { userId_product: { userId, product } } });
    // Switching plan starts a fresh month; renewing the same plan stacks on the time left.
    const currentPeriodEnd = extendedPeriodEnd(current?.plan === plan ? current.currentPeriodEnd : null, paidAt);
    const data = {
      plan, method, currentPeriodEnd, status: 'active', canceledAt: null,
      ...(preapprovalId ? { mpPreapprovalId: preapprovalId } : {}),
    };
    await tx.subscription.upsert({ where: { userId_product: { userId, product } }, create: { userId, product, ...data }, update: data });
    return true;
  });
}
