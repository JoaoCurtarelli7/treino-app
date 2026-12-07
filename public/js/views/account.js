import { api, ApiError } from '../core/api.js';
import { currentLink, canSync, syncPhase, syncNow, linkAccount, unlinkAccount, onSyncStatus } from '../core/sync.js';
import { activeProfile } from '../core/profiles.js';
import { escapeHtml, formatDate, daysBetween } from '../core/format.js';
import { openSheet, closeSheet, toast } from '../ui/dom.js';
import { render } from '../ui/state.js';

const MIN_PASSWORD_LENGTH = 8;

const ERROR_MESSAGES = {
  email_taken: 'Esse e-mail já tem conta. Entre com ele.',
  invalid_credentials: 'E-mail ou senha incorretos.',
  invalid_request: `Confira os dados. A senha precisa de pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`,
};

function errorMessage(error) {
  if (!(error instanceof ApiError)) return 'Sem conexão com o servidor. Tente de novo.';
  if (error.status === 429) return 'Muitas tentativas. Espere um minuto.';
  return ERROR_MESSAGES[error.body?.error] || 'Algo deu errado. Tente de novo.';
}

function lastSyncedLabel(iso) {
  if (!iso) return '';
  const time = new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return daysBetween(iso) === 0 ? `hoje às ${time}` : `em ${formatDate(iso)} às ${time}`;
}

function statusText() {
  const phase = syncPhase();
  if (phase === 'syncing') return '⏳ Sincronizando…';
  if (phase === 'offline') return 'Sem internet. Sincroniza quando a conexão voltar.';
  if (phase === 'error') return 'Não consegui sincronizar agora. Tento de novo depois.';
  const link = currentLink();
  if (link?.dirty) return 'Alterações aguardando envio.';
  return link?.lastSyncedAt ? `✅ Sincronizado ${lastSyncedLabel(link.lastSyncedAt)}.` : '';
}

export function renderAccountPanel() {
  const link = currentLink();
  if (link?.user && canSync()) {
    return `
      <div class="panel">
        <h2>Conta</h2>
        <div class="row-between">
          <span><strong>${escapeHtml(link.user.name)}</strong><br><span class="muted">${escapeHtml(link.user.email)}</span></span>
        </div>
        <p class="text-block" id="sync-status">${statusText()}</p>
        <div class="ex-actions">
          <button data-action="sync-now">Sincronizar agora</button>
          <button class="danger" data-action="sign-out">Sair</button>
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
    <input id="auth-password" class="input" type="password" placeholder="${isRegister ? `Senha (mínimo ${MIN_PASSWORD_LENGTH} caracteres)` : 'Senha'}" maxlength="128" autocomplete="${isRegister ? 'new-password' : 'current-password'}" enterkeyhint="go">
    <button class="primary" data-action="auth-submit" data-mode="${mode}">${isRegister ? 'Criar conta' : 'Entrar'}</button>
    <button class="ghost" data-action="open-auth" data-mode="${isRegister ? 'login' : 'register'}">${isRegister ? 'Já tenho conta' : 'Criar uma conta'}</button>`);
}

function readAuthForm(isRegister) {
  const value = id => document.getElementById(id)?.value ?? '';
  const form = { name: value('auth-name').trim(), email: value('auth-email').trim(), password: value('auth-password') };
  if (isRegister && !form.name) return { error: 'Digite seu nome.' };
  if (!form.email) return { error: 'Digite seu e-mail.' };
  if (isRegister && form.password.length < MIN_PASSWORD_LENGTH) return { error: ERROR_MESSAGES.invalid_request };
  if (!form.password) return { error: 'Digite sua senha.' };
  return { form };
}

async function submitAuth(mode, button) {
  const isRegister = mode === 'register';
  const { form, error } = readAuthForm(isRegister);
  if (error) {
    toast(error);
    return;
  }
  button.disabled = true;
  try {
    const { user } = isRegister ? await api.register(form) : await api.login(form);
    closeSheet();
    toast('Conta conectada. Sincronizando…');
    await linkAccount(user);
    render();
    toast(syncPhase() === 'idle' ? 'Treinos salvos na nuvem' : 'Vou terminar de sincronizar quando der');
  } catch (requestError) {
    toast(errorMessage(requestError));
  } finally {
    button.disabled = false;
  }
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

export function installSyncUi() {
  onSyncStatus(({ phase, dataChanged }) => {
    if (dataChanged || phase === 'signed-out') render();
    else refreshStatus();
  });
}

export const accountActions = {
  'open-auth': ({ mode, email }) => openAuthSheet(mode, email),
  'auth-submit': ({ mode }, button) => submitAuth(mode, button),
  'sync-now': () => syncNow(),
  'sign-out': () => signOut(),
};

export function handleAccountKeydown(event) {
  if (event.key !== 'Enter' || event.target.id !== 'auth-password') return false;
  event.preventDefault();
  document.querySelector('[data-action="auth-submit"]')?.click();
  return true;
}
