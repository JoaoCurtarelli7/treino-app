import { createHmac, timingSafeEqual } from 'node:crypto';

// Mercado Pago over plain fetch (no SDK). Only what the app needs: Pix charges, recurring card subscriptions
// (preapproval) and reading back what a webhook points at.
const API_URL = 'https://api.mercadopago.com';
const TIMEOUT_MS = 15_000;

export class GatewayError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function createPaymentGateway({ accessToken = process.env.MP_ACCESS_TOKEN, fetchImpl = fetch } = {}) {
  async function call(method, path, body, headers = {}) {
    if (!accessToken) throw new GatewayError('not_configured');
    const response = await fetchImpl(`${API_URL}${path}`, {
      method,
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new GatewayError(payload?.message || `mp_${response.status}`, response.status);
    return payload;
  }

  return {
    isConfigured: Boolean(accessToken),

    /** Pix charge; the idempotency key makes a retried request return the same charge instead of a second one. */
    createPixPayment: ({ amountCents, description, email, externalReference, notificationUrl, expiresAt }) =>
      call('POST', '/v1/payments', {
        transaction_amount: amountCents / 100,
        description,
        payment_method_id: 'pix',
        payer: { email },
        external_reference: externalReference,
        notification_url: notificationUrl,
        date_of_expiration: expiresAt.toISOString(),
      }, { 'X-Idempotency-Key': externalReference }),

    getPayment: id => call('GET', `/v1/payments/${encodeURIComponent(id)}`),

    /** Monthly card subscription without a plan: the payer confirms the card on Mercado Pago's own page (init_point). */
    createPreapproval: ({ amountCents, reason, email, externalReference, backUrl, notificationUrl }) =>
      call('POST', '/preapproval', {
        reason,
        external_reference: externalReference,
        payer_email: email,
        back_url: backUrl,
        notification_url: notificationUrl,
        status: 'pending',
        auto_recurring: { frequency: 1, frequency_type: 'months', transaction_amount: amountCents / 100, currency_id: 'BRL' },
      }),

    getPreapproval: id => call('GET', `/preapproval/${encodeURIComponent(id)}`),
    cancelPreapproval: id => call('PUT', `/preapproval/${encodeURIComponent(id)}`, { status: 'cancelled' }),
    getAuthorizedPayment: id => call('GET', `/authorized_payments/${encodeURIComponent(id)}`),
  };
}

/**
 * Checks Mercado Pago's webhook signature: header `x-signature: ts=…,v1=…`, where v1 is the HMAC-SHA256 of
 * `id:<data.id>;request-id:<x-request-id>;ts:<ts>;` with the webhook secret.
 */
export function isValidWebhookSignature({ signature, requestId, dataId, secret }) {
  if (!signature || !secret) return false;
  const parts = Object.fromEntries(String(signature).split(',').map(part => part.split('=').map(value => value.trim())));
  if (!parts.ts || !parts.v1) return false;
  const id = /^[a-z0-9]+$/i.test(String(dataId ?? '')) ? String(dataId).toLowerCase() : String(dataId ?? '');
  const manifest = `${id ? `id:${id};` : ''}${requestId ? `request-id:${requestId};` : ''}ts:${parts.ts};`;
  const expected = createHmac('sha256', secret).update(manifest).digest('hex');
  const received = Buffer.from(parts.v1, 'utf8');
  const wanted = Buffer.from(expected, 'utf8');
  return received.length === wanted.length && timingSafeEqual(received, wanted);
}
