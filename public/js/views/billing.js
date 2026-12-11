import { api, ApiError } from '../core/api.js';
import { canSync, currentLink } from '../core/sync.js';
import { billingState, refreshBilling, formatPrice, plansOf } from '../core/billing.js';
import { escapeHtml, formatDate } from '../core/format.js';
import { openSheet, closeSheet, toast } from '../ui/dom.js';
import { render } from '../ui/state.js';

const POLL_MS = 4000;
const PRODUCT_COPY = {
  premium: { title: 'Fitreino Premium', pitch: 'Mais conversas com o assistente por dia, pra montar e ajustar o treino quantas vezes quiser.' },
  trainer: { title: 'Plano do personal', pitch: 'O plano grátis acompanha até 3 alunos. Assine pra acompanhar mais.' },
};
const CHECKOUT_ERRORS = {
  card_subscription_active: 'Esse plano já renova no cartão. Cancele a renovação antes de pagar por Pix.',
  billing_not_configured: 'Pagamentos ainda não estão disponíveis.',
  gateway_error: 'O Mercado Pago não respondeu. Tente de novo em instantes.',
};

const checkout = { product: null, plan: null, method: 'pix', poll: null };

function errorText(error, messages = {}) {
  if (!(error instanceof ApiError)) return 'Sem conexão com o servidor. Tente de novo.';
  if (error.status === 429) return 'Muitas tentativas. Espere um minuto.';
  return messages[error.body?.error] || 'Algo deu errado. Tente de novo.';
}

const shortDate = iso => formatDate(iso, { day: '2-digit', month: '2-digit', year: '2-digit' });

function subscriptionLine(subscription) {
  if (!subscription?.active) return '';
  const until = shortDate(subscription.currentPeriodEnd);
  if (subscription.status === 'canceled') return `Ativo até ${until} · não renova`;
  if (subscription.method === 'card') return `Renova no cartão em ${until}`;
  if (subscription.method === 'manual') return `Liberado até ${until}`;
  return `Pago até ${until} · renove por Pix antes de vencer`;
}

function premiumBlock(state) {
  const subscription = state.subscriptions.premium;
  const [plan] = plansOf('premium');
  if (subscription?.active) {
    return `
      <div class="row-between"><span><strong>Premium</strong><br><span class="muted">${subscriptionLine(subscription)}</span></span><span class="plan-badge">Ativo</span></div>
      <div class="ex-actions">
        ${subscription.method === 'pix' ? '<button data-action="open-plans" data-product="premium">Renovar</button>' : ''}
        ${subscription.status === 'active' && subscription.method === 'card' ? '<button class="danger" data-action="cancel-plan" data-product="premium">Cancelar renovação</button>' : ''}
      </div>`;
  }
  return `
    <p class="text-block">${PRODUCT_COPY.premium.pitch} Hoje: ${state.entitlements.aiDailyCalls} mensagens por dia no grátis.</p>
    <div class="finish" style="margin-top:12px"><button class="primary" data-action="open-plans" data-product="premium" ${state.ready ? '' : 'disabled'}>Assinar Premium · ${plan ? formatPrice(plan.priceCents) : ''}/mês</button></div>`;
}

function trainerBlock(state) {
  const subscription = state.subscriptions.trainer;
  const limit = state.entitlements.maxStudents;
  const students = `${state.usage.students} de ${limit ?? '∞'} alunos`;
  return `
    <div class="row-between" style="margin-top:14px">
      <span><strong>${subscription?.active ? escapeHtml(subscription.planName) : 'Personal grátis'}</strong><br><span class="muted">${students}${subscription?.active ? ` · ${subscriptionLine(subscription)}` : ''}</span></span>
    </div>
    <div class="ex-actions">
      <button data-action="open-plans" data-product="trainer" ${state.ready ? '' : 'disabled'}>${subscription?.active ? 'Mudar ou renovar' : 'Ver planos'}</button>
      ${subscription?.active && subscription.status === 'active' && subscription.method === 'card' ? '<button class="danger" data-action="cancel-plan" data-product="trainer">Cancelar renovação</button>' : ''}
    </div>`;
}

/** Shortcut to the admin panel, only for admin accounts; the server still checks every admin request. */
export function renderAdminShortcut() {
  if (!canSync() || !currentLink().user.isAdmin) return '';
  return '<a class="admin-shortcut" href="/admin/"><span><strong>Painel admin</strong><br><span class="muted">Usuários, assinaturas e receita</span></span><span aria-hidden="true">›</span></a>';
}

/** Plan panel in Settings. Renders from cache and refreshes in the background. */
export function renderPlanPanel() {
  if (!canSync()) return '';
  const user = currentLink().user;
  const state = billingState();
  refreshBilling().then(fresh => { if (fresh !== state) render(); }).catch(() => {});
  if (!state) return '<div class="panel"><h2>Plano</h2><p class="text-block muted">Carregando…</p></div>';
  return `
    <div class="panel">
      <h2>Plano</h2>
      ${premiumBlock(state)}
      ${user.isTrainer ? trainerBlock(state) : ''}
      ${state.ready ? '' : '<p class="text-block muted" style="margin-top:10px">Pagamentos ainda não estão disponíveis.</p>'}
    </div>`;
}

function renderPlansSheet() {
  const plans = plansOf(checkout.product);
  checkout.plan ??= plans[0]?.id;
  const copy = PRODUCT_COPY[checkout.product];
  openSheet(`
    <div class="sheet-head"><h2>${copy.title}</h2><button data-action="close-plans">Fechar</button></div>
    <div class="sheet-scroll">
      <p class="text-block">${copy.pitch}</p>
      <div class="plan-options" role="radiogroup" aria-label="Plano">
        ${plans.map(plan => `
          <button class="plan-option ${plan.id === checkout.plan ? 'selected' : ''}" role="radio" aria-checked="${plan.id === checkout.plan}" data-action="pick-plan" data-plan="${plan.id}">
            <span><strong>${escapeHtml(plan.name)}</strong>${plan.product === 'trainer' ? `<br><span class="muted">${plan.maxStudents ? `até ${plan.maxStudents} alunos` : 'alunos sem limite'}</span>` : ''}</span>
            <span class="plan-price">${formatPrice(plan.priceCents)}<small>/mês</small></span>
          </button>`).join('')}
      </div>
      <p class="billing-label">Pagar com</p>
      <div class="segmented compact" role="radiogroup" aria-label="Forma de pagamento">
        <button role="radio" aria-checked="${checkout.method === 'pix'}" class="${checkout.method === 'pix' ? 'on' : ''}" data-action="pick-method" data-method="pix">Pix</button>
        <button role="radio" aria-checked="${checkout.method === 'card'}" class="${checkout.method === 'card' ? 'on' : ''}" data-action="pick-method" data-method="card">Cartão</button>
      </div>
      <p class="text-block muted">${checkout.method === 'pix' ? 'Pix vale 30 dias. Pra continuar, é só pagar de novo antes de vencer (o app mostra a data em Ajustes).' : 'O cartão renova sozinho todo mês, pelo Mercado Pago. Cancele quando quiser.'}</p>
      <button class="primary" data-action="start-checkout">Continuar</button>
    </div>`, { full: true });
}

function stopPolling() {
  clearInterval(checkout.poll);
  checkout.poll = null;
}

const safeBase64 = value => (/^[A-Za-z0-9+/=]+$/.test(value ?? '') ? value : null);
const safeUrl = value => (/^https:\/\//.test(value ?? '') ? value : null);

function renderPix(result) {
  const qr = safeBase64(result.qrCodeBase64);
  const ticket = safeUrl(result.ticketUrl);
  openSheet(`
    <div class="sheet-head"><h2>Pagar com Pix</h2><button data-action="close-plans">Fechar</button></div>
    <div class="sheet-scroll pix-box">
      <p class="pix-amount">${formatPrice(result.amountCents)}</p>
      ${qr ? `<img class="pix-qr" src="data:image/png;base64,${qr}" alt="QR Code do Pix">` : ''}
      <label class="field"><span>Pix copia e cola</span><textarea id="pix-code" class="input" rows="3" readonly>${escapeHtml(result.qrCode ?? '')}</textarea></label>
      <button class="primary" data-action="copy-pix">Copiar código</button>
      ${ticket ? `<a class="ghost-link" href="${escapeHtml(ticket)}" target="_blank" rel="noopener">Abrir no Mercado Pago</a>` : ''}
      <p class="text-block muted" id="pix-status" role="status">Esperando o pagamento… vence às ${new Date(result.expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.</p>
    </div>`, { full: true });

  stopPolling();
  checkout.poll = setInterval(async () => {
    if (!document.getElementById('pix-status')) return stopPolling();
    try {
      const { status } = await api.paymentStatus(result.paymentId);
      if (status === 'approved') {
        stopPolling();
        await refreshBilling({ force: true }).catch(() => {});
        closeSheet();
        render();
        toast('Pagamento confirmado. Plano ativo!');
      } else if (status !== 'pending' || Date.now() > new Date(result.expiresAt).getTime()) {
        stopPolling();
        document.getElementById('pix-status').textContent = 'Esse Pix venceu. Feche e gere outro.';
      }
    } catch {
      // Network blip: the next tick tries again.
    }
  }, POLL_MS);
}

async function startCheckout(button) {
  button.disabled = true;
  try {
    const result = await api.checkout(checkout.plan, checkout.method);
    if (result.method === 'card') {
      const url = safeUrl(result.url);
      if (url) location.href = url;
      return;
    }
    renderPix(result);
  } catch (error) {
    toast(errorText(error, CHECKOUT_ERRORS));
  } finally {
    button.disabled = false;
  }
}

async function cancelPlan({ product }) {
  const subscription = billingState()?.subscriptions?.[product];
  if (!subscription) return;
  if (!confirm(`Cancelar a renovação? O plano continua até ${shortDate(subscription.currentPeriodEnd)}.`)) return;
  try {
    await api.cancelSubscription(product);
    await refreshBilling({ force: true });
    render();
    toast('Renovação cancelada');
  } catch (error) {
    toast(errorText(error, CHECKOUT_ERRORS));
  }
}

/** Opens the plans of a product; other screens (AI limit, student limit) call it too. */
export async function openPlans(product) {
  try {
    await refreshBilling();
  } catch (error) {
    return toast(errorText(error));
  }
  if (!billingState()?.ready) return toast('Pagamentos ainda não estão disponíveis.');
  Object.assign(checkout, { product, plan: null });
  renderPlansSheet();
}

/** Back from Mercado Pago's card page (?billing=return&preapproval_id=…): confirm right away instead of waiting for the webhook. */
export async function handleBillingReturn() {
  const params = new URLSearchParams(location.search);
  if (params.get('billing') !== 'return') return;
  const preapprovalId = params.get('preapproval_id');
  history.replaceState(null, '', location.pathname + location.hash);
  if (!preapprovalId || !canSync()) return;
  try {
    const { status } = await api.syncBilling(preapprovalId);
    await refreshBilling({ force: true });
    render();
    toast(status === 'authorized' ? 'Assinatura ativada. A primeira cobrança aparece em instantes.' : 'Assinatura em processamento pelo Mercado Pago.');
  } catch (error) {
    toast(errorText(error));
  }
}

export const billingActions = {
  'open-plans': ({ product }) => openPlans(product),
  'pick-plan': ({ plan }) => { checkout.plan = plan; renderPlansSheet(); },
  'pick-method': ({ method }) => { checkout.method = method; renderPlansSheet(); },
  'start-checkout': (_, button) => startCheckout(button),
  'cancel-plan': data => cancelPlan(data),
  'close-plans': () => { stopPolling(); closeSheet(); },
  'copy-pix': async () => {
    const code = document.getElementById('pix-code')?.value;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      toast('Código Pix copiado');
    } catch {
      document.getElementById('pix-code').select();
    }
  },
};
