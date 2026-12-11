import { api, ApiError } from '../core/api.js';
import { canSync, currentLink, updateLinkedUser } from '../core/sync.js';
import { coachingState, joinTrainer, leaveTrainer } from '../core/coaching.js';
import { escapeHtml, formatDate } from '../core/format.js';
import { openSheet, closeSheet, toast } from '../ui/dom.js';
import { render } from '../ui/state.js';

export const GOALS = { hypertrophy: 'Ganhar massa', fat_loss: 'Emagrecer', strength: 'Força', health: 'Saúde', performance: 'Performance no esporte' };
export const LEVELS = { beginner: 'Iniciante (menos de 1 ano)', intermediate: 'Intermediário (1 a 3 anos)', advanced: 'Avançado (3 anos ou mais)' };

const JOIN_ERRORS = {
  invalid_code: 'Código não encontrado. Confira com seu personal.',
  already_coached: 'Você já tem um personal. Desvincule antes de trocar.',
  self_coaching: 'Esse é o seu próprio código.',
  trainer_full: 'Seu personal chegou no limite de alunos do plano dele. Avise ele pra liberar mais vagas.',
};

function requestError(error, messages = {}) {
  if (!(error instanceof ApiError)) return 'Sem conexão com o servidor. Tente de novo.';
  if (error.status === 429) return 'Muitas tentativas. Espere um minuto.';
  return messages[error.body?.error] || 'Algo deu errado. Tente de novo.';
}

async function busy(button, task) {
  button.disabled = true;
  try {
    await task();
  } finally {
    button.disabled = false;
  }
}

function renderStudentPanel() {
  const state = coachingState();
  if (!state) {
    return `
      <div class="panel">
        <h2>Personal trainer</h2>
        <p class="text-block">Tem personal? Digite o código dele pra receber as fichas e os comentários direto aqui.</p>
        <div class="inline-form" style="margin-top:10px">
          <input id="coach-code" class="input code-input" maxlength="8" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Código" aria-label="Código do personal">
          <button class="small-btn solid" data-action="join-trainer">Vincular</button>
        </div>
      </div>`;
  }
  return `
    <div class="panel">
      <h2>Personal trainer</h2>
      <div class="row-between">
        <span><strong>${escapeHtml(state.trainerName)}</strong><br><span class="muted">desde ${formatDate(state.since, { day: '2-digit', month: '2-digit', year: '2-digit' })}</span></span>
      </div>
      <p class="text-block">As fichas dele aparecem em Treinar e só ele altera. Os comentários aparecem no exercício durante o treino.</p>
      <div style="margin-top:6px">
        <button class="row-between link-row" data-action="open-anamnesis"><span>Anamnese</span><span class="muted">›</span></button>
        <button class="row-between link-row danger" data-action="leave-trainer" style="border-bottom:0"><span>Desvincular</span><span>›</span></button>
      </div>
    </div>`;
}

function renderTrainerPanel() {
  const user = currentLink().user;
  if (!user.isTrainer) {
    return `
      <div class="panel">
        <h2>Modo personal</h2>
        <p class="text-block">Acompanhe alunos pelo app: envie fichas, veja cargas e recordes e saiba quem está faltando.</p>
        <div class="finish" style="margin-top:12px"><button class="ghost" data-action="enable-trainer">Sou personal trainer</button></div>
      </div>`;
  }
  return `
    <div class="panel">
      <h2>Modo personal</h2>
      <p class="text-block">Seu código de convite. O aluno digita em Ajustes, em Personal trainer.</p>
      <p class="invite-code">${escapeHtml(user.inviteCode ?? '······')}</p>
      <div class="ex-actions">
        <button data-action="share-invite-code">Compartilhar</button>
        <button data-action="rotate-invite-code">Gerar outro</button>
      </div>
    </div>`;
}

export function renderCoachingPanels() {
  if (!canSync()) return '';
  // A trainer without a coach of their own doesn't need the "join a trainer" box taking space.
  const showStudentPanel = Boolean(coachingState()) || !currentLink().user.isTrainer;
  return (showStudentPanel ? renderStudentPanel() : '') + renderTrainerPanel();
}

async function join(button) {
  const code = document.getElementById('coach-code').value.trim();
  if (code.length < 4) return toast('Digite o código do seu personal');
  await busy(button, async () => {
    try {
      await joinTrainer(code);
      render();
      toast(`Vinculado a ${coachingState().trainerName}`);
    } catch (error) {
      toast(requestError(error, JOIN_ERRORS));
    }
  });
}

async function leave() {
  const state = coachingState();
  if (!confirm(`Desvincular de ${state.trainerName}? As fichas dele saem do app e ele deixa de ver seus treinos.`)) return;
  try {
    await leaveTrainer();
    render();
    toast('Desvinculado');
  } catch (error) {
    toast(requestError(error));
  }
}

const options = (map, selected) => Object.entries(map)
  .map(([value, label]) => `<option value="${value}" ${value === selected ? 'selected' : ''}>${label}</option>`).join('');

async function openAnamnesis() {
  let anamnesis;
  try {
    ({ anamnesis } = await api.getAnamnesis());
  } catch (error) {
    return toast(requestError(error));
  }
  const data = anamnesis ?? {};
  openSheet(`
    <div class="sheet-head"><h2>Anamnese</h2><button data-action="close-sheet">Fechar</button></div>
    <div class="sheet-scroll">
      <p class="text-block">Seu personal vê essas respostas pra montar os treinos. Preencha só o que quiser compartilhar.</p>
      <label class="field"><span>Objetivo</span><select id="an-goal" class="input"><option value="">–</option>${options(GOALS, data.goal)}</select></label>
      <label class="field"><span>Tempo de treino</span><select id="an-experience" class="input"><option value="">–</option>${options(LEVELS, data.experience)}</select></label>
      <label class="field"><span>Dias por semana que pretende treinar</span><select id="an-days" class="input"><option value="">–</option>${[1, 2, 3, 4, 5, 6, 7].map(day => `<option value="${day}" ${day === data.daysPerWeek ? 'selected' : ''}>${day}</option>`).join('')}</select></label>
      <label class="field"><span>Lesões, dores ou limitações</span><textarea id="an-limitations" class="input" rows="2" maxlength="500" placeholder="Ex.: dor no ombro direito ao empurrar acima da cabeça">${escapeHtml(data.limitations ?? '')}</textarea></label>
      <label class="field"><span>Observações</span><textarea id="an-notes" class="input" rows="2" maxlength="1000" placeholder="Rotina, horários, equipamentos disponíveis…">${escapeHtml(data.notes ?? '')}</textarea></label>
      <button class="primary" data-action="save-anamnesis">Salvar</button>
    </div>`, { full: true });
}

function readAnamnesis() {
  const value = id => document.getElementById(id).value.trim();
  const data = {};
  if (value('an-goal')) data.goal = value('an-goal');
  if (value('an-experience')) data.experience = value('an-experience');
  if (value('an-days')) data.daysPerWeek = Number(value('an-days'));
  if (value('an-limitations')) data.limitations = value('an-limitations');
  if (value('an-notes')) data.notes = value('an-notes');
  return data;
}

async function saveAnamnesis(button) {
  await busy(button, async () => {
    try {
      await api.saveAnamnesis(readAnamnesis());
      closeSheet();
      toast('Anamnese salva');
    } catch (error) {
      toast(requestError(error));
    }
  });
}

async function enableTrainer(button) {
  await busy(button, async () => {
    try {
      const { inviteCode } = await api.enableTrainer();
      updateLinkedUser({ isTrainer: true, inviteCode });
      render();
      toast('Modo personal ligado. A aba Alunos apareceu.');
    } catch (error) {
      toast(requestError(error));
    }
  });
}

async function rotateCode(button) {
  if (!confirm('Gerar outro código? O atual para de funcionar. Quem já é seu aluno continua vinculado.')) return;
  await busy(button, async () => {
    try {
      const { inviteCode } = await api.rotateInviteCode();
      updateLinkedUser({ inviteCode });
      render();
    } catch (error) {
      toast(requestError(error));
    }
  });
}

async function shareCode() {
  const code = currentLink()?.user?.inviteCode;
  if (!code) return;
  const text = `Meu código no app Treino: ${code}\nAbra Ajustes → Personal trainer e digite o código.`;
  try {
    if (navigator.share) await navigator.share({ text });
    else {
      await navigator.clipboard.writeText(code);
      toast('Código copiado');
    }
  } catch (error) {
    if (error.name !== 'AbortError') toast('Não consegui compartilhar');
  }
}

export const coachingPanelActions = {
  'join-trainer': (_, button) => join(button),
  'leave-trainer': () => leave(),
  'open-anamnesis': () => openAnamnesis(),
  'save-anamnesis': (_, button) => saveAnamnesis(button),
  'enable-trainer': (_, button) => enableTrainer(button),
  'rotate-invite-code': (_, button) => rotateCode(button),
  'share-invite-code': () => shareCode(),
};

export function handleCoachingKeydown(event) {
  if (event.key !== 'Enter' || event.target.id !== 'coach-code') return false;
  event.preventDefault();
  document.querySelector('[data-action="join-trainer"]')?.click();
  return true;
}
