import { api } from './api.js';
import { canSync } from './sync.js';

// The account's plans as the server sees them. Kept in memory only: prices and access are always the server's call.
const STALE_MS = 60_000;
let cache = null;
let fetchedAt = 0;
let inFlight = null;

export const billingState = () => cache;

/** Fetches the plans when missing or older than a minute; `force` after a payment or cancel. */
export async function refreshBilling({ force = false } = {}) {
  if (!canSync()) {
    cache = null;
    return null;
  }
  if (!force && cache && Date.now() - fetchedAt < STALE_MS) return cache;
  inFlight ??= api.billing()
    .then(state => {
      cache = state;
      fetchedAt = Date.now();
      return state;
    })
    .finally(() => { inFlight = null; });
  return inFlight;
}

export const clearBilling = () => {
  cache = null;
  fetchedAt = 0;
};

export const formatPrice = cents => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const plansOf = product => (cache?.plans ?? []).filter(plan => plan.product === product);
