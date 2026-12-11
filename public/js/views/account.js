import { api, ApiError } from '../core/api.js';
import { currentLink, canSync, syncPhase, syncNow, linkAccount, unlinkAccount, onSyncStatus } from '../core/sync.js';
import { activeProfile } from '../core/profiles.js';
import { escapeHtml, formatDate, daysBetween } from '../core/format.js';
import { openSheet, closeSheet, toast } from '../ui/dom.js';
import { render } from '../ui/state.js';

const MIN_PASSWORD_LENGTH = 8;
const RESET_HASH = /^#reset=([\w-]{20,100})$/;

const ERROR_MESSAGES = {
  email_taken: 'Esse e-mail já tem conta. Entre com ele.',
  invalid_credentials: 'Senha incorreta.',
  blocked: 'Essa conta está bloqueada. Fale com o suporte.',
  invalid_token: 'Esse link expirou ou já foi usado. Peça outro.',
  invalid_request: `Confira os dados. A senha precisa de pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`,
};

function errorMessage(error, overrides = {}) {
  if (!(error instanceof ApiError)) return 'Sem conexão com o servidor. Tente de novo.';
  if (error.status === 429) return 'Muitas tentativas. Espere um minuto.';
  const code = error.body?.error;
  return overrides[code] || ERROR_MESSAGES[code] || 'Algo deu errado. Tente de novo.';
}

const fieldValue = id => document.getElementById(id)?.value ?? '';

// Disables the button while the request runs, so a double tap never sends twice.
async function withBusyButton(button, task) {
  button.disabled = true;
  try {
    await task();
  } finally {
    button.disabled = false;
  }
}

function lastSyncedLabel(iso) {
  if (!iso) return '';
  const time = new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return daysBetween(iso) === 0 ? `hoje às ${time}` : `em ${formatDate(iso)} às ${time}`;
}

function statusText() {
  const phase = syncPhase();
  if (phase === 'syncing') return 'Sincronizando…';
  if (phase === 'offline') return 'Sem internet. Sincroniza quando a conexão voltar.';
  if (phase === 'error') return 'Não consegui sincronizar agora. Tento de novo depois.';
  const link = currentLink();
  if (link?.dirty) return 'Alterações aguardando envio.';
  return link?.lastSyncedAt ? `Sincronizado ${lastSyncedLabel(link.lastSyncedAt)}.` : '';
}

const passwordInput = (id, placeholder, autocomplete) =>
  `<input id="${id}" class="input" type="password" placeholder="${placeholder}" maxlength="128" autocomplete="${autocomplete}" enterkeyhint="go">`;

export function renderAccountPanel() {
  const link = currentLink();
  if (link?.user && canSync()) {
    return `
      <div class="panel">
        <h2>Conta</h2>
        <div class="row-between">
          <span><strong>${escapeHtml(link.user.name)}</strong><br><span class="muted">${escapeHtml(link.user.email)}</span></span>
          <button class="small-btn" data-action="sync-now">Sincronizar</button>
        </div>
        <p class="text-block" id="sync-status">${statusText()}</p>
        <div style="margin-top:8px">
          <button class="row-between link-row" data-action="open-change-password"><span>Trocar senha</span><span class="muted">›</span></button>
          <button class="row-between link-row" data-action="export-account"><span>Baixar meus dados</span><span class="muted">›</span></button>
          <button class="row-between link-row" data-action="sign-out"><span>Sair da conta</span><span class="muted">›</span></button>
          <button class="row-between link-row danger" data-action="open-delete-account" style="border-bottom:0"><span>Excluir conta</span><span>›</span></button>
        </div>
      </div>`;
  }
  if (link?.user) {
    return `
      <div class="panel">
        <h2>Conta</h2>
        <p class="text-block">A sessão de ${escapeHtml(link.user.email)} expirou. Entre de novo para continuar sincronizando.</p>
        <div class="finish" style="margin-top:12px">
          <button class="primary" data-action="open-auth" data-mode="login" data-email="${escapeHtml(link.user.email)}">Entrar</button>
        </div>
      </div>`;
  }
  return `
    <div class="panel">
      <h2>Conta</h2>
      <p class="text-block">Crie uma conta grátis para guardar seus treinos na nuvem e usar em mais de um aparelho.</p>
      <div class="finish" style="margin-top:12px">
        <button class="primary" data-action="open-auth" data-mode="register">Criar conta</button>
        <button class="ghost" data-action="open-auth" data-mode="login">Já tenho conta</button>
      </div>
    </div>`;
}

function openAuthSheet(mode, email = '') {
  const isRegister = mode === 'register';
  openSheet(`
    <div class="sheet-head"><h2>${isRegister ? 'Criar conta' : 'Entrar'}</h2><button data-action="close-sheet">Fechar</button></div>
    ${isRegister ? `<input id="auth-name" class="input" placeholder="Nome" maxlength="60" autocomplete="name" value="${escapeHtml(activeProfile()?.name)}">` : ''}
    <input id="auth-email" class="input" type="email" placeholder="E-mail" maxlength="254" autocomplete="email" inputmode="email" autocapitalize="off" value="${escapeHtml(email)}">
    ${passwordInput('auth-password', isRegister ? `Senha (mínimo ${MIN_PASSWORD_LENGTH} caracteres)` : 'Senha', isRegister ? 'new-password' : 'current-password')}
    <button class="primary" data-action="auth-submit" data-mode="${mode}">${isRegister ? 'Criar conta' : 'Entrar'}</button>
    ${isRegister ? '' : '<button class="ghost" data-action="open-forgot">Esqueci minha senha</button>'}
    <button class="ghost" data-action="open-auth" data-mode="${isRegister ? 'login' : 'register'}">${isRegister ? 'Já tenho conta' : 'Criar uma conta'}</button>`);
}

function readAuthForm(isRegister) {
  const form = { name: fieldValue('auth-name').trim(), email: fieldValue('auth-email').trim(), password: fieldValue('auth-password') };
  if (isRegister && !form.name) return { error: 'Digite seu nome.' };
  if (!form.email) return { error: 'Digite seu e-mail.' };
  if (isRegister && form.password.length < MIN_PASSWORD_LENGTH) return { error: ERROR_MESSAGES.invalid_request };
  if (!form.password) return { error: 'Digite sua senha.' };
  return { form };
}

async function connectAccount(user) {
  closeSheet();
  if (!activeProfile()) {
    toast('Pronto. Crie seu perfil e entre com a conta em Ajustes.');
    return;
  }
  toast('Conta conectada. Sincronizando…');
  await linkAccount(user);
  render();
  toast(syncPhase() === 'idle' ? 'Treinos salvos na nuvem' : 'Vou terminar de sincronizar quando der');
}

async function submitAuth(mode, button) {
  const isRegister = mode === 'register';
  const { form, error } = readAuthForm(isRegister);
  if (error) return toast(error);
  await withBusyButton(button, async () => {
    try {
      const { user } = isRegister ? await api.register(form) : await api.login(form);
      await connectAccount(user);
    } catch (requestError) {
      toast(errorMessage(requestError, { invalid_credentials: 'E-mail ou senha incorretos.' }));
    }
  });
}

function openForgotSheet() {
  const typed = fieldValue('auth-email');
  openSheet(`
    <div class="sheet-head"><h2>Recuperar senha</h2><button data-action="close-sheet">Fechar</button></div>
    <p class="text-block">Mandamos um link para o seu e-mail. Ele vale por 30 minutos.</p>
    <input id="forgot-email" class="input" type="email" placeholder="E-mail" maxlength="254" autocomplete="email" inputmode="email" autocapitalize="off" enterkeyhint="send" value="${escapeHtml(typed)}">
    <button class="primary" data-action="forgot-submit">Enviar link</button>`);
}

async function submitForgot(button) {
  const email = fieldValue('forgot-email').trim();
  if (!email) return toast('Digite seu e-mail.');
  await withBusyButton(button, async () => {
    try {
      await api.forgotPassword(email);
      closeSheet();
      toast('Se esse e-mail tiver conta, o link chega em instantes. Olhe o spam também.');
    } catch (error) {
      toast(errorMessage(error));
    }
  });
}

function openResetSheet(token) {
  openSheet(`
    <div class="sheet-head"><h2>Senha nova</h2><button data-action="close-sheet">Fechar</button></div>
    ${passwordInput('reset-password', `Senha nova (mínimo ${MIN_PASSWORD_LENGTH} caracteres)`, 'new-password')}
    <button class="primary" data-action="reset-submit" data-token="${escapeHtml(token)}">Salvar senha</button>`);
}

async function submitReset(token, button) {
  const password = fieldValue('reset-password');
  if (password.length < MIN_PASSWORD_LENGTH) return toast(ERROR_MESSAGES.invalid_request);
  await withBusyButton(button, async () => {
    try {
      const { user } = await api.resetPassword(token, password);
      toast('Senha trocada');
      await connectAccount(user);
    } catch (error) {
      toast(errorMessage(error));
    }
  });
}

function openChangePasswordSheet() {
  openSheet(`
    <div class="sheet-head"><h2>Trocar senha</h2><button data-action="close-sheet">Fechar</button></div>
    ${passwordInput('current-password', 'Senha atual', 'current-password')}
    ${passwordInput('new-password', `Senha nova (mínimo ${MIN_PASSWORD_LENGTH} caracteres)`, 'new-password')}
    <p class="text-block">Os outros aparelhos conectados vão precisar entrar de novo.</p>
    <button class="primary" data-action="change-password-submit">Salvar</button>`);
}

async function submitChangePassword(button) {
  const current = fieldValue('current-password');
  const next = fieldValue('new-password');
  if (!current) return toast('Digite a senha atual.');
  if (next.length < MIN_PASSWORD_LENGTH) return toast(ERROR_MESSAGES.invalid_request);
  await withBusyButton(button, async () => {
    try {
      await api.changePassword(current, next);
      closeSheet();
      toast('Senha trocada');
    } catch (error) {
      toast(errorMessage(error, { invalid_credentials: 'A senha atual está incorreta.' }));
    }
  });
}

function downloadJson(data, filename) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const anchor = Object.assign(document.createElement('a'), { href: url, download: filename });
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportAccount(button) {
  await withBusyButton(button, async () => {
    try {
      downloadJson(await api.exportAccount(), `treino-conta-${new Date().toISOString().slice(0, 10)}.json`);
    } catch (error) {
      toast(errorMessage(error));
    }
  });
}

function openDeleteAccountSheet() {
  const link = currentLink();
  openSheet(`
    <div class="sheet-head"><h2>Excluir conta</h2><button data-action="close-sheet">Fechar</button></div>
    <p class="text-block">A conta <strong style="color:var(--text)">${escapeHtml(link.user.email)}</strong> e tudo o que está salvo na nuvem serão apagados para sempre. Não dá para desfazer.</p>
    <p class="text-block">Os treinos que estão neste aparelho continuam aqui.</p>
    ${passwordInput('delete-password', 'Digite sua senha para confirmar', 'current-password')}
    <button class="primary" style="background:var(--bad);color:#fff" data-action="delete-account-submit">Excluir para sempre</button>`);
}

async function submitDeleteAccount(button) {
  const password = fieldValue('delete-password');
  if (!password) return toast('Digite sua senha.');
  await withBusyButton(button, async () => {
    try {
      await api.deleteAccount(password);
      await unlinkAccount({ endServerSession: false });
      closeSheet();
      render();
      toast('Conta excluída');
    } catch (error) {
      toast(errorMessage(error));
    }
  });
}

async function signOut() {
  if (!confirm('Sair da conta? Seus treinos continuam salvos neste aparelho.')) return;
  await unlinkAccount();
  render();
  toast('Você saiu da conta');
}

function refreshStatus() {
  const element = document.getElementById('sync-status');
  if (element) element.textContent = statusText();
}

/** Opens the "new password" sheet when the app is launched from a reset e-mail link. */
function handleResetLink() {
  const match = location.hash.match(RESET_HASH);
  if (!match) return;
  // Drop the token from the address bar so it doesn't linger in history or get shared by accident.
  history.replaceState(null, '', location.pathname + location.search);
  openResetSheet(match[1]);
}

export function installSyncUi() {
  onSyncStatus(({ phase, dataChanged }) => {
    if (dataChanged || phase === 'signed-out') render();
    else refreshStatus();
  });
  handleResetLink();
  // The app may already be open in this tab when the e-mail link is tapped: then only the hash changes.
  window.addEventListener('hashchange', handleResetLink);
}

export const accountActions = {
  'open-auth': ({ mode, email }) => openAuthSheet(mode, email),
  'auth-submit': ({ mode }, button) => submitAuth(mode, button),
  'open-forgot': () => openForgotSheet(),
  'forgot-submit': (_, button) => submitForgot(button),
  'reset-submit': ({ token }, button) => submitReset(token, button),
  'open-change-password': () => openChangePasswordSheet(),
  'change-password-submit': (_, button) => submitChangePassword(button),
  'export-account': (_, button) => exportAccount(button),
  'open-delete-account': () => openDeleteAccountSheet(),
  'delete-account-submit': (_, button) => submitDeleteAccount(button),
  'sync-now': () => syncNow(),
  'sign-out': () => signOut(),
};

const ENTER_SUBMITS = {
  'auth-password': 'auth-submit',
  'forgot-email': 'forgot-submit',
  'reset-password': 'reset-submit',
  'new-password': 'change-password-submit',
};

export function handleAccountKeydown(event) {
  const action = ENTER_SUBMITS[event.target.id];
  if (event.key !== 'Enter' || !action) return false;
  event.preventDefault();
  document.querySelector(`[data-action="${action}"]`)?.click();
  return true;
}
