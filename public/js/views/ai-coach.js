import { store, persist } from '../core/store.js';
import { api, ApiError } from '../core/api.js';
import { canSync } from '../core/sync.js';
import { createWorkout } from '../core/workouts.js';
import { generatePlan, validatePlan, exerciseMetaFor } from '../core/plan-generator.js';
import { PLAN_MENU_BY_ID } from '../core/plan-menu.js';
import { escapeHtml } from '../core/format.js';
import { openSheet, closeSheet, toast } from '../ui/dom.js';
import { navigate } from '../ui/state.js';

// The conversation lives only in memory: nothing is stored on the server, and closing the sheet discards it.
const GREETING = 'Oi! Vou montar teu treino sob medida. Pra começar: qual teu objetivo (ganhar massa, emagrecer, força…) e me conta sexo, idade, peso e altura.';
const FOCUS_OPTIONS = [['', 'Equilibrado'], ['glutes', 'Glúteos'], ['legs', 'Pernas'], ['chest', 'Peito'], ['back', 'Costas'], ['shoulders', 'Ombros'], ['arms', 'Braços']];
const LETTER_PREFIX = /^[A-Z]\s*[·.\-–—:]\s*/;

const chat = { messages: [], plan: null, notes: '', source: null, busy: false, mode: 'chat', upsell: false };

function resetChat() {
  Object.assign(chat, { messages: [], plan: null, notes: '', source: null, busy: false, upsell: false, mode: canSync() ? 'chat' : 'form' });
}

const exerciseName = id => PLAN_MENU_BY_ID.get(id)?.name ?? id;

/* ---------- Rendering ---------- */

function renderPlan() {
  const { plan } = chat;
  const hasOwnWorkouts = store.data.workouts.some(workout => !workout.coached);
  return `
    <div class="plan-card">
      <p class="plan-eyebrow">${chat.source === 'rules' ? 'Ficha pelo método padrão' : 'Ficha sugerida'}</p>
      <h3>${escapeHtml(plan.name)}</h3>
      ${plan.days.map(day => `
        <div class="plan-day">
          <strong>${escapeHtml(day.name)}</strong>
          <ol>${day.items.map(item => `<li><span>${escapeHtml(exerciseName(item.exerciseId))}</span><span class="muted">${item.sets}×${escapeHtml(item.reps)}</span></li>`).join('')}</ol>
        </div>`).join('')}
      ${chat.notes ? `<p class="text-block">${escapeHtml(chat.notes)}</p>` : ''}
      <div class="plan-actions">
        <button class="primary" data-action="coach-save" data-mode="${hasOwnWorkouts ? 'replace' : 'add'}">${hasOwnWorkouts ? 'Usar e trocar minhas fichas' : 'Salvar no app'}</button>
        ${hasOwnWorkouts ? '<button class="ghost" data-action="coach-save" data-mode="add">Adicionar às que já tenho</button>' : ''}
      </div>
      ${chat.mode === 'chat' ? '<p class="text-block" style="margin-top:8px">Quer mudar algo? Escreve aqui embaixo, ex.: "troca o leg press por agachamento".</p>' : ''}
    </div>`;
}

function renderMessages() {
  const bubbles = [{ role: 'assistant', content: GREETING }, ...chat.messages]
    .map(message => `<div class="bubble ${message.role}">${escapeHtml(message.content)}</div>`).join('');
  return `${bubbles}${chat.busy ? '<div class="bubble assistant typing" aria-label="Escrevendo"><span></span><span></span><span></span></div>' : ''}${chat.plan ? renderPlan() : ''}`;
}

const select = (id, label, options, selected) => `
  <label class="field"><span>${label}</span><select id="${id}" class="input">
    ${options.map(([value, text]) => `<option value="${value}" ${value === selected ? 'selected' : ''}>${text}</option>`).join('')}
  </select></label>`;

function renderForm() {
  return `
    <div class="coach-form">
      ${select('cf-goal', 'Objetivo', [['hypertrophy', 'Ganhar massa'], ['fat_loss', 'Emagrecer'], ['strength', 'Força'], ['health', 'Saúde']], 'hypertrophy')}
      <div class="field-row">
        ${select('cf-days', 'Dias por semana', [1, 2, 3, 4, 5, 6].map(day => [String(day), String(day)]), '3')}
        ${select('cf-minutes', 'Minutos', [['30', '30'], ['45', '45'], ['60', '60'], ['90', '90']], '60')}
      </div>
      ${select('cf-location', 'Onde', [['gym', 'Academia'], ['home_dumbbells', 'Casa com halteres'], ['home_bodyweight', 'Casa sem equipamento']], 'gym')}
      ${select('cf-level', 'Experiência', [['beginner', 'Menos de 1 ano'], ['intermediate', '1 a 3 anos'], ['advanced', 'Mais de 3 anos']], 'beginner')}
      <div class="field-row">
        ${select('cf-sex', 'Sexo', [['', 'Prefiro não dizer'], ['female', 'Mulher'], ['male', 'Homem']], '')}
        ${select('cf-focus', 'Prioridade', FOCUS_OPTIONS, '')}
      </div>
      <button class="primary" data-action="coach-form-submit">Montar ficha</button>
    </div>`;
}

function renderSheet() {
  const notice = chat.mode === 'form'
    ? (canSync() ? '' : '<p class="text-block">Entre na sua conta em Ajustes pra conversar com o assistente. Por enquanto, responde rapidinho:</p>')
    : '<p class="coach-privacy">A conversa vai pra uma IA (Groq) só pra montar a ficha e não fica salva.</p>';
  openSheet(`
    <div class="sheet-head"><h2>Montar treino</h2><button data-action="close-sheet">Fechar</button></div>
    ${notice}
    ${chat.upsell ? '<div class="finish" style="margin-bottom:10px"><button class="ghost" data-action="open-plans" data-product="premium">Com o Premium o limite é bem maior</button></div>' : ''}
    <div class="coach-thread" id="coach-thread">${chat.mode === 'chat' || chat.messages.length ? renderMessages() : ''}${chat.mode === 'form' && !chat.plan ? renderForm() : ''}${chat.mode === 'form' && chat.plan ? renderPlan() : ''}</div>
    ${chat.mode === 'chat' ? `
      <div class="coach-input">
        <textarea id="coach-text" class="input" rows="1" maxlength="1500" placeholder="Escreva aqui" enterkeyhint="send" ${chat.busy ? 'disabled' : ''}></textarea>
        <button class="small-btn solid" data-action="coach-send" ${chat.busy ? 'disabled' : ''} aria-label="Enviar">Enviar</button>
      </div>` : ''}`, { full: true });
  const thread = document.getElementById('coach-thread');
  thread.scrollTop = thread.scrollHeight;
  if (chat.mode === 'chat' && !chat.busy) document.getElementById('coach-text')?.focus({ preventScroll: true });
}

/* ---------- Actions ---------- */

export function openCoach() {
  if (!chat.messages.length && !chat.plan) resetChat();
  renderSheet();
}

function showPlan(plan, { source, notes = '' }) {
  chat.plan = validatePlan(plan);
  chat.source = source;
  chat.notes = notes;
}

async function send() {
  const input = document.getElementById('coach-text');
  const content = input?.value.trim();
  if (!content || chat.busy) return;
  chat.messages.push({ role: 'user', content });
  chat.busy = true;
  renderSheet();
  try {
    const answer = await api.aiCoach(chat.messages.slice(-23), chat.plan);
    chat.messages.push({ role: 'assistant', content: answer.reply });
    if (answer.plan) showPlan(answer.plan, { source: answer.source, notes: answer.notes });
    if (answer.mode === 'form') chat.mode = 'form';
  } catch (error) {
    const quota = error instanceof ApiError && (error.status === 429);
    // Only the daily allowance is worth an upgrade offer; a burst limit just needs a minute.
    chat.upsell = quota && error.body?.error === 'ai_quota' && !error.body?.premium;
    chat.messages.push({
      role: 'assistant',
      content: quota ? 'Você chegou no limite de conversas de hoje. Responde aqui embaixo que eu monto pelo método padrão.' : 'Fiquei sem conexão. Monta pelo formulário aqui embaixo:',
    });
    chat.mode = 'form';
  } finally {
    chat.busy = false;
    renderSheet();
  }
}

function submitForm() {
  const value = id => document.getElementById(id).value;
  const plan = generatePlan({
    goal: value('cf-goal'), daysPerWeek: Number(value('cf-days')), minutes: Number(value('cf-minutes')),
    location: value('cf-location'), level: value('cf-level'), sex: value('cf-sex'),
    focus: value('cf-focus') ? [value('cf-focus')] : [],
  });
  showPlan(plan, { source: 'rules', notes: 'Compostos primeiro, isolados no fim. Quando completar todas as séries no topo das repetições, o app sugere subir a carga.' });
  renderSheet();
}

function savePlan(mode) {
  const { data } = store;
  if (mode === 'replace') {
    if (!confirm('Trocar suas fichas por essas? O histórico de treinos continua todo aqui.')) return;
    // Workouts in progress, with leftovers or sent by a trainer stay.
    const keep = new Set([data.draft?.workoutId, data.pendingWorkout?.workoutId].filter(Boolean));
    data.workouts = data.workouts.filter(workout => workout.coached || keep.has(workout.id));
  }
  for (const day of chat.plan.days) {
    for (const item of day.items) {
      const meta = exerciseMetaFor(item.exerciseId);
      if (meta && !data.customExercises[item.exerciseId]) data.customExercises[item.exerciseId] = meta;
    }
    createWorkout(day.name.replace(LETTER_PREFIX, '') || day.name, day.items);
  }
  persist();
  const count = chat.plan.days.length;
  resetChat();
  closeSheet();
  navigate({ tab: 'train' });
  toast(count === 1 ? 'Ficha salva' : `${count} fichas salvas`);
}

export const aiCoachActions = {
  'open-coach': () => openCoach(),
  'coach-send': () => send(),
  'coach-form-submit': () => submitForm(),
  'coach-save': ({ mode }) => savePlan(mode),
};

export function handleCoachKeydown(event) {
  if (event.target.id !== 'coach-text' || event.key !== 'Enter' || event.shiftKey) return false;
  event.preventDefault();
  send();
  return true;
}
