// Admin panel: overview, users and manual actions. Same-origin API with the app's session cookie;
// the server answers 404 to anyone who isn't an admin.
const PLAN_NAMES = { trainer_15: 'Personal 15', trainer_unlimited: 'Personal ilimitado', premium: 'Premium' };
const METHOD_NAMES = { pix: 'Pix', card: 'Cartão', manual: 'Manual' };
const STATUS_NAMES = { active: 'renova', canceled: 'não renova', expired: 'encerrado', pending: 'pendente', approved: 'aprovado', rejected: 'recusado', cancelled: 'cancelado', refunded: 'estornado', charged_back: 'contestado' };
const statusName = status => STATUS_NAMES[status] ?? status;
const ACTION_NAMES = { grant: 'Liberou plano', revoke: 'Revogou plano', block: 'Bloqueou', unblock: 'Desbloqueou' };

const $main = document.getElementById('main');
const $dialog = document.getElementById('user-dialog');
const view = { name: 'overview', query: '', page: 1, userId: null };

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const money = cents => ((cents ?? 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const date = iso => (iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '–');
const dateTime = iso => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–');
const number = value => Number(value ?? 0).toLocaleString('pt-BR');

class HttpError extends Error {
  constructor(status) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

async function call(method, path, body) {
  const response = await fetch(`/api/admin${path}`, {
    method, credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new HttpError(response.status);
  return response.json();
}

function showError(error) {
  if (error.status === 401) {
    $main.innerHTML = `
      <form class="card login" id="login-form">
        <h2>Entrar no painel</h2>
        <p class="muted">Use o e-mail e a senha da sua conta do app.</p>
        <label class="field"><span>E-mail</span><input class="input" id="login-email" type="email" autocomplete="email" required></label>
        <label class="field"><span>Senha</span><input class="input" id="login-password" type="password" autocomplete="current-password" required></label>
        <p class="muted" id="login-error" role="alert"></p>
        <button class="btn primary" type="submit">Entrar</button>
      </form>`;
    document.getElementById('login-email').focus();
  } else if (error.status === 404) {
    $main.innerHTML = '<div class="card"><h2>Sem acesso</h2><p class="muted">Você entrou, mas esta conta não é de administrador. O e-mail dela precisa estar em ADMIN_EMAILS na Vercel.</p><p style="margin-top:12px"><button class="btn" id="logout">Sair e usar outra conta</button></p></div>';
  } else {
    $main.innerHTML = '<div class="card"><h2>Não deu pra carregar</h2><p class="muted">Confira a conexão e tente de novo.</p></div>';
  }
}

function bars(series, label) {
  const max = Math.max(1, ...series.map(point => point.count));
  const total = series.reduce((sum, point) => sum + point.count, 0);
  return `
    <div class="bars" role="img" aria-label="${escapeHtml(label)}: ${number(total)} nos últimos 30 dias">
      ${series.map(point => `<div style="height:${Math.round((point.count / max) * 100)}%" title="${date(point.day)}: ${number(point.count)}"></div>`).join('')}
    </div>
    <div class="bars-axis"><span>${date(series[0]?.day)}</span><span>${date(series.at(-1)?.day)}</span></div>`;
}

const kpi = (label, value, sub = '', accent = false) =>
  `<div class="kpi ${accent ? 'accent' : ''}"><small>${label}</small><strong>${value}</strong>${sub ? `<span class="sub">${sub}</span>` : ''}</div>`;

async function renderOverview() {
  const data = await call('GET', '/overview');
  const planRows = Object.entries(data.subscriptions.byPlan)
    .map(([plan, count]) => `<tr><td>${escapeHtml(PLAN_NAMES[plan] ?? plan)}</td><td class="num">${number(count)}</td></tr>`).join('');
  const payments = data.recentPayments.length
    ? data.recentPayments.map(payment => `
        <tr><td data-label="Data">${dateTime(payment.paidAt)}</td><td data-label="Usuário" class="wrap">${escapeHtml(payment.user)}</td><td data-label="Plano">${escapeHtml(PLAN_NAMES[payment.plan] ?? payment.plan)}</td>
        <td data-label="Forma">${escapeHtml(METHOD_NAMES[payment.method] ?? payment.method)}</td><td data-label="Valor" class="num">${money(payment.amountCents)}</td></tr>`).join('')
    : '<tr><td colspan="5" class="empty">Nenhum pagamento ainda.</td></tr>';

  $main.innerHTML = `
    <section class="kpis" aria-label="Indicadores">
      ${kpi('Receita recorrente (MRR)', money(data.revenue.mrrCents), 'planos ativos que renovam', true)}
      ${kpi('Recebido no mês', money(data.revenue.monthCents), `${number(data.revenue.monthPayments)} pagamentos`)}
      ${kpi('Assinantes ativos', number(data.subscriptions.active), `${number(data.subscriptions.cancellationsThisMonth)} cancelamentos no mês`)}
      ${kpi('Usuários', number(data.users.total), `+${number(data.users.last30)} em 30 dias · ${number(data.users.trainers)} personais`)}
      ${kpi('Treinos registrados', number(data.usage.workoutsLast30), 'últimos 30 dias')}
      ${kpi('Uso da IA', number(data.usage.aiCallsLast30), 'chamadas em 30 dias')}
    </section>
    <section class="grid-2">
      <div class="card"><h2>Cadastros por dia</h2>${bars(data.users.signups, 'Cadastros por dia')}</div>
      <div class="card"><h2>Chamadas da IA por dia</h2>${bars(data.usage.aiCalls, 'Chamadas da IA por dia')}</div>
    </section>
    <section class="grid-2">
      <div class="card"><h2>Assinantes por plano</h2><div class="table-wrap"><table><thead><tr><th>Plano</th><th class="num">Ativos</th></tr></thead><tbody>${planRows}</tbody></table></div></div>
      <div class="card"><h2>Recebido nos últimos 30 dias</h2><p style="font-size:28px;font-weight:700">${money(data.revenue.last30Cents)}</p></div>
    </section>
    <section class="card">
      <h2>Últimos pagamentos</h2>
      <div class="table-wrap"><table class="stack"><thead><tr><th>Data</th><th>Usuário</th><th>Plano</th><th>Forma</th><th class="num">Valor</th></tr></thead><tbody>${payments}</tbody></table></div>
    </section>`;
}

const subscriptionPills = subscriptions => subscriptions.filter(Boolean).map(subscription =>
  `<span class="pill ${subscription.active ? 'on' : ''}">${escapeHtml(PLAN_NAMES[subscription.plan] ?? subscription.plan)}${subscription.active ? '' : ' · vencido'}</span>`).join('') || '<span class="pill">Grátis</span>';

async function renderUsers() {
  const params = new URLSearchParams({ page: String(view.page) });
  if (view.query) params.set('q', view.query);
  const data = await call('GET', `/users?${params}`);
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const rows = data.users.length
    ? data.users.map(user => `
        <tr class="clickable" data-user="${escapeHtml(user.id)}" tabindex="0">
          <td class="user-cell wrap"><strong>${escapeHtml(user.name)}</strong><br><span class="muted">${escapeHtml(user.email)}</span></td>
          <td data-label="Plano"><span>${subscriptionPills(user.subscriptions)}${user.blocked ? '<span class="pill bad">Bloqueado</span>' : ''}</span></td>
          <td data-label="Alunos" class="num">${user.isTrainer ? number(user.students) : '–'}</td>
          <td data-label="Desde">${date(user.createdAt)}</td>
        </tr>`).join('')
    : '<tr><td colspan="4" class="empty">Ninguém encontrado.</td></tr>';

  $main.innerHTML = `
    <form class="toolbar" id="search-form" role="search">
      <label class="search"><span class="muted" style="display:none">Buscar</span><input class="input" style="width:100%" id="search" type="search" placeholder="Buscar por nome ou e-mail" aria-label="Buscar por nome ou e-mail" value="${escapeHtml(view.query)}"></label>
      <button class="btn primary" type="submit">Buscar</button>
    </form>
    <section class="card">
      <div class="table-wrap"><table class="stack">
        <thead><tr><th>Usuário</th><th>Plano</th><th class="num">Alunos</th><th>Desde</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <div class="pager" style="margin-top:12px">
        <span class="muted">${number(data.total)} usuários · página ${data.page} de ${pages}</span>
        <button class="btn" data-page="${data.page - 1}" ${data.page <= 1 ? 'disabled' : ''}>Anterior</button>
        <button class="btn" data-page="${data.page + 1}" ${data.page >= pages ? 'disabled' : ''}>Próxima</button>
      </div>
    </section>`;
}

function renderUserDialog(detail) {
  const { user } = detail;
  const subscriptions = detail.subscriptions.length
    ? detail.subscriptions.map(subscription => `
        <tr><td data-label="Plano">${escapeHtml(PLAN_NAMES[subscription.plan] ?? subscription.plan)}</td><td data-label="Forma">${escapeHtml(METHOD_NAMES[subscription.method] ?? subscription.method)}</td>
        <td data-label="Status"><span>${subscription.active ? '<span class="pill on">Ativo</span>' : '<span class="pill">Inativo</span>'} ${escapeHtml(statusName(subscription.status))}</span></td>
        <td data-label="Até">${date(subscription.currentPeriodEnd)}</td>
        <td class="cell-action">${subscription.active ? `<button class="btn danger" data-revoke="${escapeHtml(subscription.product)}">Revogar</button>` : ''}</td></tr>`).join('')
    : '<tr><td colspan="5" class="empty">Nenhum plano.</td></tr>';
  const payments = detail.payments.length
    ? detail.payments.map(payment => `<tr><td data-label="Data">${dateTime(payment.paidAt ?? payment.createdAt)}</td><td data-label="Plano">${escapeHtml(PLAN_NAMES[payment.plan] ?? payment.plan)}</td><td data-label="Forma">${escapeHtml(METHOD_NAMES[payment.method] ?? payment.method)}</td><td data-label="Status">${escapeHtml(statusName(payment.status))}</td><td data-label="Valor" class="num">${money(payment.amountCents)}</td></tr>`).join('')
    : '<tr><td colspan="5" class="empty">Nenhum pagamento.</td></tr>';
  const actions = detail.actions.length
    ? detail.actions.map(action => `<tr><td data-label="Quando">${dateTime(action.at)}</td><td data-label="Ação">${escapeHtml(ACTION_NAMES[action.action] ?? action.action)}${action.details?.plan ? ` · ${escapeHtml(PLAN_NAMES[action.details.plan] ?? action.details.plan)}` : ''}${action.details?.days ? ` · ${number(action.details.days)} dias` : ''}</td><td data-label="Quem" class="muted wrap">${escapeHtml(action.by)}</td></tr>`).join('')
    : '<tr><td colspan="3" class="empty">Nada ainda.</td></tr>';

  $dialog.innerHTML = `
    <div class="dialog-head">
      <div><h2 id="user-dialog-title">${escapeHtml(user.name)}</h2><p class="muted">${escapeHtml(user.email)} · desde ${date(user.createdAt)}${user.isTrainer ? ` · personal com ${number(user.students)} alunos` : ''} · IA: ${number(user.aiCallsLast30)} chamadas em 30 dias</p></div>
      <button class="btn" data-close>Fechar</button>
    </div>
    <div class="dialog-body">
      <section>
        <h3>Planos</h3>
        <div class="table-wrap"><table class="stack"><thead><tr><th>Plano</th><th>Forma</th><th>Status</th><th>Até</th><th></th></tr></thead><tbody>${subscriptions}</tbody></table></div>
      </section>
      <section>
        <h3>Liberar plano</h3>
        <form class="actions-row" id="grant-form">
          <label><span class="muted" style="display:none">Plano</span><select class="input" id="grant-plan" aria-label="Plano">${Object.entries(PLAN_NAMES).map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}</select></label>
          <label><span class="muted" style="display:none">Dias</span><input class="input" id="grant-days" type="number" min="1" max="366" value="30" aria-label="Dias" style="width:110px"></label>
          <button class="btn primary" type="submit">Liberar</button>
        </form>
      </section>
      <section>
        <h3>Conta</h3>
        <div class="actions-row">
          ${user.blocked
            ? '<span class="pill bad">Bloqueada</span><button class="btn" data-unblock>Desbloquear</button>'
            : '<button class="btn danger" data-block>Bloquear conta</button><span class="muted">Encerra as sessões e impede o login.</span>'}
        </div>
      </section>
      <section>
        <h3>Pagamentos</h3>
        <div class="table-wrap"><table class="stack"><thead><tr><th>Data</th><th>Plano</th><th>Forma</th><th>Status</th><th class="num">Valor</th></tr></thead><tbody>${payments}</tbody></table></div>
      </section>
      <section>
        <h3>Histórico de ações</h3>
        <div class="table-wrap"><table class="stack"><thead><tr><th>Quando</th><th>Ação</th><th>Quem</th></tr></thead><tbody>${actions}</tbody></table></div>
      </section>
    </div>`;
}

async function openUser(id) {
  view.userId = id;
  try {
    renderUserDialog(await call('GET', `/users/${encodeURIComponent(id)}`));
    if (!$dialog.open) $dialog.showModal();
  } catch (error) {
    showError(error);
  }
}

// Every action returns the fresh detail, so the dialog always shows the server's state.
async function act(path, body, confirmText) {
  if (confirmText && !window.confirm(confirmText)) return;
  try {
    renderUserDialog(await call('POST', `/users/${encodeURIComponent(view.userId)}${path}`, body));
  } catch {
    window.alert('Não deu certo. Tente de novo.');
  }
}

async function show(name) {
  view.name = name;
  document.querySelectorAll('.tab').forEach(tab => tab.classList.toggle('on', tab.dataset.view === name));
  $main.innerHTML = '<p class="muted">Carregando…</p>';
  try {
    await (name === 'overview' ? renderOverview() : renderUsers());
  } catch (error) {
    showError(error);
  }
}

document.addEventListener('click', event => {
  const tab = event.target.closest('.tab');
  if (tab) return show(tab.dataset.view);
  const page = event.target.closest('[data-page]');
  if (page && !page.disabled) {
    view.page = Number(page.dataset.page);
    return show('users');
  }
  const row = event.target.closest('[data-user]');
  if (row) return openUser(row.dataset.user);
  if (event.target.closest('[data-close]')) {
    $dialog.close();
    return show(view.name);
  }
  const revoke = event.target.closest('[data-revoke]');
  if (revoke) return act('/revoke', { product: revoke.dataset.revoke }, 'Revogar o plano agora? O acesso termina na hora e a renovação no cartão é cancelada.');
  if (event.target.closest('[data-block]')) return act('/block', null, 'Bloquear esta conta? A pessoa sai de todos os aparelhos e não consegue entrar.');
  if (event.target.closest('[data-unblock]')) return act('/unblock');
  if (event.target.closest('#logout')) {
    return fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).finally(() => show(view.name));
  }
  return undefined;
});

document.addEventListener('keydown', event => {
  const row = event.target.closest?.('[data-user]');
  if (row && event.key === 'Enter') openUser(row.dataset.user);
});

const LOGIN_ERRORS = { 401: 'E-mail ou senha incorretos.', 403: 'Essa conta está bloqueada.', 429: 'Muitas tentativas. Espere um minuto.' };

// Same login as the app: it sets the session cookie, so the app and the panel stay logged in together.
async function login(form) {
  const button = form.querySelector('button');
  const $error = document.getElementById('login-error');
  button.disabled = true;
  $error.textContent = '';
  try {
    const response = await fetch('/api/auth/login', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: document.getElementById('login-email').value.trim(), password: document.getElementById('login-password').value }),
    });
    if (!response.ok) {
      $error.textContent = LOGIN_ERRORS[response.status] ?? 'Não deu pra entrar. Tente de novo.';
      return;
    }
    show(view.name);
  } catch {
    $error.textContent = 'Sem conexão. Tente de novo.';
  } finally {
    button.disabled = false;
  }
}

document.addEventListener('submit', event => {
  event.preventDefault();
  if (event.target.id === 'login-form') {
    login(event.target);
  } else if (event.target.id === 'search-form') {
    view.query = document.getElementById('search').value.trim();
    view.page = 1;
    show('users');
  } else if (event.target.id === 'grant-form') {
    const plan = document.getElementById('grant-plan').value;
    const days = Number(document.getElementById('grant-days').value);
    if (!Number.isInteger(days) || days < 1 || days > 366) return window.alert('Dias entre 1 e 366.');
    act('/grant', { plan, days });
  }
  return undefined;
});

$dialog.addEventListener('close', () => { view.userId = null; });

show('overview');
