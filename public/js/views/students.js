import { store } from '../core/store.js';
import { api, ApiError } from '../core/api.js';
import { currentLink } from '../core/sync.js';
import { getExercise, isBuiltInExercise } from '../core/exercises.js';
import { EXERCISES } from '../config/exercises.js';
import { recordHistory, weekStreak } from '../core/insights.js';
import { escapeHtml, formatDate, formatNumber, formatRelativeDays, daysBetween } from '../core/format.js';
import { openSheet, closeSheet, toast } from '../ui/dom.js';
import { emptyState } from '../ui/fragments.js';
import { ui, render, navigate } from '../ui/state.js';
import { GOALS, LEVELS } from './coaching-panel.js';

// Server data for the trainer, kept in memory and refreshed when the tab is opened.
const REFRESH_AFTER_MS = 30_000;
const cache = { list: null, listLoadedAt: 0, details: new Map(), loading: new Set() };

const ADHERENCE_WEEKS = 4;
const INACTIVE_AFTER_DAYS = 7;

function load(key, request, onLoaded) {
  if (cache.loading.has(key)) return;
  cache.loading.add(key);
  request()
    .then(onLoaded)
    .catch(error => toast(error instanceof ApiError && error.status === 404 ? 'Esse aluno não está mais vinculado' : 'Não consegui carregar os alunos'))
    .finally(() => {
      cache.loading.delete(key);
      render();
    });
}

function ensureList() {
  if (cache.list && Date.now() - cache.listLoadedAt < REFRESH_AFTER_MS) return;
  load('list', api.listStudents, ({ students }) => {
    cache.list = students;
    cache.listLoadedAt = Date.now();
  });
}

function ensureDetail(studentId, { force = false } = {}) {
  const cached = cache.details.get(studentId);
  if (cached && !force && Date.now() - cached.loadedAt < REFRESH_AFTER_MS) return;
  load(`detail:${studentId}`, () => api.getStudent(studentId), payload => {
    cache.details.set(studentId, { ...payload, loadedAt: Date.now() });
  });
}

/* ---------- Helpers over the student's own data (not the trainer's store) ---------- */

const exerciseName = (exerciseId, data) =>
  EXERCISES[exerciseId]?.name ?? data?.customExercises?.[exerciseId]?.name ?? getExercise(exerciseId).name;

function adherence(workouts28d, daysPerWeek) {
  if (!daysPerWeek) return { label: `${workouts28d} em ${ADHERENCE_WEEKS} sem.`, level: 'neutral' };
  const expected = daysPerWeek * ADHERENCE_WEEKS;
  const ratio = workouts28d / expected;
  return { label: `${workouts28d}/${expected}`, level: ratio >= 0.75 ? 'good' : ratio >= 0.4 ? 'neutral' : 'bad' };
}

function lastWorkoutLabel(lastWorkoutAt) {
  return lastWorkoutAt ? `último treino ${formatRelativeDays(lastWorkoutAt)}` : 'ainda não treinou';
}

const isInactive = lastWorkoutAt => !lastWorkoutAt || daysBetween(lastWorkoutAt) > INACTIVE_AFTER_DAYS;

/** Latest session per exercise with the one before it, newest first. */
function exerciseRows(sessions) {
  const byExercise = new Map();
  for (const session of [...sessions].sort((a, b) => a.date.localeCompare(b.date))) {
    for (const entry of session.exercises) {
      if (!entry.sets?.length) continue;
      const history = byExercise.get(entry.exerciseId) ?? [];
      history.push({ date: session.date, sets: entry.sets, top: Math.max(0, ...entry.sets.map(set => set.weight || 0)) });
      byExercise.set(entry.exerciseId, history);
    }
  }
  return [...byExercise.entries()]
    .map(([exerciseId, history]) => ({ exerciseId, history, last: history[history.length - 1], previous: history[history.length - 2] }))
    .sort((a, b) => b.last.date.localeCompare(a.last.date));
}

const setsLine = sets => sets.map(set => (set.weight ? `${formatNumber(set.weight)}×${set.reps}` : `${set.reps}`)).join('  ');

/* ---------- List ---------- */

function renderList() {
  ensureList();
  const code = currentLink()?.user?.inviteCode;
  const header = `<header class="top"><h1>Alunos</h1>${code ? `<p class="sub">Código de convite <b class="code-inline">${escapeHtml(code)}</b></p>` : ''}</header>`;
  if (!cache.list) return `${header}<p class="text-block">Carregando…</p>`;
  if (!cache.list.length) {
    return header + emptyState('Nenhum aluno ainda', `Passe o código ${escapeHtml(code ?? '')} pro aluno digitar em Ajustes, em Personal trainer.`);
  }
  const inactive = cache.list.filter(student => isInactive(student.lastWorkoutAt)).length;
  return `
    ${header}
    <div class="stats">
      <div class="stat"><small>Alunos</small><strong>${cache.list.length}</strong></div>
      <div class="stat"><small>Treinos 7d</small><strong>${cache.list.reduce((sum, s) => sum + s.workouts7d, 0)}</strong></div>
      <div class="stat"><small>Parados</small><strong class="${inactive ? 'bad-text' : ''}">${inactive}</strong></div>
    </div>
    <div class="list">
      ${cache.list.map(student => {
        const rate = adherence(student.workouts28d, student.daysPerWeek);
        return `
          <button class="item" data-action="open-student" data-id="${student.id}">
            <span class="avatar">${escapeHtml(student.name.trim().charAt(0).toUpperCase())}</span>
            <div class="main grow"><strong>${escapeHtml(student.name)}</strong><small class="${isInactive(student.lastWorkoutAt) ? 'bad-text' : ''}">${lastWorkoutLabel(student.lastWorkoutAt)}</small></div>
            <div class="side"><strong class="rate-${rate.level}">${rate.label}</strong><small class="muted">treinos 4 sem.</small></div>
          </button>`;
      }).join('')}
    </div>
    <p class="text-block" style="margin-top:12px">Aderência: treinos feitos nas últimas 4 semanas contra os dias por semana que o aluno marcou na anamnese.</p>`;
}

/* ---------- Detail ---------- */

function renderAnamnesis(anamnesis) {
  if (!anamnesis || !Object.keys(anamnesis).length) {
    return '<div class="panel"><h2>Anamnese</h2><p class="text-block">O aluno ainda não preencheu.</p></div>';
  }
  const rows = [
    ['Objetivo', GOALS[anamnesis.goal]],
    ['Experiência', LEVELS[anamnesis.experience]],
    ['Dias por semana', anamnesis.daysPerWeek],
  ].filter(([, value]) => value);
  return `
    <div class="panel">
      <h2>Anamnese</h2>
      ${rows.map(([label, value]) => `<div class="kv"><span class="muted">${label}</span><span>${escapeHtml(String(value))}</span></div>`).join('')}
      ${anamnesis.limitations ? `<p class="alert-note"><b>Limitações</b>${escapeHtml(anamnesis.limitations)}</p>` : ''}
      ${anamnesis.notes ? `<p class="text-block" style="margin-top:8px">${escapeHtml(anamnesis.notes)}</p>` : ''}
    </div>`;
}

function renderAssigned(detail) {
  return `
    <p class="section-title">Fichas enviadas</p>
    ${detail.workouts.length ? `
      <div class="list">
        ${detail.workouts.map(workout => `
          <div class="item">
            <div class="main"><strong>${escapeHtml(workout.name)}</strong><small>${workout.items.length} exercícios</small></div>
            <button class="icon-btn" data-action="remove-student-workout" data-source="${escapeHtml(workout.sourceWorkoutId)}" aria-label="Remover ficha">×</button>
          </div>`).join('')}
      </div>` : '<p class="text-block">Nenhuma ficha enviada ainda.</p>'}
    <div class="finish" style="margin-top:10px"><button class="ghost" data-action="pick-workout-to-send">Enviar ou atualizar ficha</button></div>`;
}

function renderExercises(detail) {
  const rows = exerciseRows(detail.data?.sessions ?? []);
  if (!rows.length) return '';
  return `
    <p class="section-title">Cargas por exercício</p>
    <div class="list">
      ${rows.map(({ exerciseId, last, previous }) => {
        const diff = previous && last.top && previous.top ? last.top - previous.top : null;
        const note = detail.notes[exerciseId];
        return `
          <button class="item" data-action="open-student-exercise" data-id="${escapeHtml(exerciseId)}">
            <div class="main grow">
              <strong>${escapeHtml(exerciseName(exerciseId, detail.data))}</strong>
              <small>${setsLine(last.sets)} · ${formatDate(last.date)}${note ? ' · com comentário' : ''}</small>
            </div>
            <div class="side">${last.top ? `<strong>${formatNumber(last.top)} kg</strong>` : ''}${diff ? `<small class="${diff > 0 ? 'down-good' : 'bad-text'}">${diff > 0 ? '+' : ''}${formatNumber(diff)} kg</small>` : ''}</div>
          </button>`;
      }).join('')}
    </div>`;
}

function renderRecords(detail) {
  const records = recordHistory(detail.data?.sessions ?? []).slice(0, 5);
  if (!records.length) return '';
  return `
    <p class="section-title">Recordes recentes</p>
    <div class="list">
      ${records.map(record => `
        <div class="item">
          <div class="main"><strong>${escapeHtml(exerciseName(record.exerciseId, detail.data))}</strong><small>${formatNumber(record.weight)} kg × ${record.reps} · 1RM est. ${formatNumber(record.value)} kg</small></div>
          <div class="side"><strong class="down-good">+${formatNumber(record.gain)} kg</strong><small class="muted">${formatDate(record.date)}</small></div>
        </div>`).join('')}
    </div>`;
}

function renderDetail(studentId) {
  ensureDetail(studentId);
  const detail = cache.details.get(studentId);
  const back = '<button class="back" data-action="close-student">‹ Alunos</button>';
  if (!detail) return `${back}<p class="text-block" style="margin-top:16px">Carregando…</p>`;

  const sessions = detail.data?.sessions ?? [];
  const summary = cache.list?.find(student => student.id === studentId);
  const rate = summary ? adherence(summary.workouts28d, detail.anamnesis?.daysPerWeek) : null;
  const last = sessions.reduce((latest, session) => (!latest || session.date > latest ? session.date : latest), null);
  return `
    ${back}
    <header class="top"><h1>${escapeHtml(detail.student.name)}</h1><p class="sub">${escapeHtml(detail.student.email)} · aluno desde ${formatDate(detail.student.since, { day: '2-digit', month: '2-digit', year: '2-digit' })}</p></header>
    <div class="stats">
      <div class="stat"><small>Aderência</small><strong class="rate-${rate?.level ?? 'neutral'}">${rate?.label ?? '–'}</strong></div>
      <div class="stat"><small>Último</small><strong class="${isInactive(last) ? 'bad-text' : ''}" style="font-size:17px">${last ? formatRelativeDays(last) : '–'}</strong></div>
      <div class="stat"><small>Sequência</small><strong>${weekStreak(sessions)}</strong> <span class="unit">sem.</span></div>
    </div>
    ${renderAnamnesis(detail.anamnesis)}
    ${renderAssigned(detail)}
    ${renderExercises(detail)}
    ${renderRecords(detail)}
    <div class="finish" style="margin-top:24px"><button class="ghost danger" data-action="end-student">Encerrar acompanhamento</button></div>`;
}

export function renderStudents() {
  return ui.studentId ? renderDetail(ui.studentId) : renderList();
}

/* ---------- Actions ---------- */

const currentDetail = () => cache.details.get(ui.studentId);

// Catalog exercises the student may not have yet travel with their name and photo.
function payloadItems(workout) {
  return workout.items.map(item => {
    const plain = { exerciseId: item.exerciseId, sets: item.sets, reps: String(item.reps), rest: item.rest };
    if (isBuiltInExercise(item.exerciseId)) return plain;
    const { name, group, imageId } = getExercise(item.exerciseId);
    return { ...plain, exercise: { name, ...(group ? { group } : {}), ...(imageId ? { imageId } : {}) } };
  });
}

function pickWorkoutToSend() {
  const own = store.data.workouts.filter(workout => !workout.coached && workout.items.length);
  const sent = new Set(currentDetail().workouts.map(workout => workout.sourceWorkoutId));
  openSheet(`
    <div class="sheet-head"><h2>Enviar ficha</h2><button data-action="close-sheet">Fechar</button></div>
    <p class="text-block">Escolha uma das suas fichas. Se você já mandou, ela é atualizada no app do aluno.</p>
    ${own.length ? `<div class="choice">
      ${own.map(workout => `
        <button data-action="send-workout" data-id="${workout.id}">${escapeHtml(workout.name)}<small>${workout.items.length} exercícios${sent.has(workout.id) ? ' · atualizar a enviada' : ''}</small></button>`).join('')}
    </div>` : '<p class="text-block">Monte a ficha em Ajustes, em Meus treinos, e volte aqui.</p>'}`);
}

async function sendWorkout(workoutId, button) {
  const workout = store.data.workouts.find(item => item.id === workoutId);
  const detail = currentDetail();
  const existing = detail.workouts.findIndex(item => item.sourceWorkoutId === workoutId);
  button.disabled = true;
  try {
    await api.sendWorkout(ui.studentId, workoutId, {
      name: workout.name,
      items: payloadItems(workout),
      position: existing >= 0 ? existing : detail.workouts.length,
    });
    closeSheet();
    toast(existing >= 0 ? 'Ficha atualizada no app do aluno' : 'Ficha enviada');
    ensureDetail(ui.studentId, { force: true });
  } catch {
    toast('Não consegui enviar a ficha');
    button.disabled = false;
  }
}

async function removeWorkout(sourceId) {
  if (!confirm('Remover essa ficha do app do aluno? O histórico dele continua.')) return;
  try {
    await api.removeWorkout(ui.studentId, sourceId);
    ensureDetail(ui.studentId, { force: true });
  } catch {
    toast('Não consegui remover');
  }
}

function openStudentExercise(exerciseId) {
  const detail = currentDetail();
  const row = exerciseRows(detail.data?.sessions ?? []).find(item => item.exerciseId === exerciseId);
  openSheet(`
    <div class="sheet-head"><h2>${escapeHtml(exerciseName(exerciseId, detail.data))}</h2><button data-action="close-sheet">Fechar</button></div>
    <div class="sheet-scroll">
      <div class="list">
        ${[...(row?.history ?? [])].reverse().slice(0, 6).map(point => `
          <div class="item"><div class="main"><strong>${formatDate(point.date, { weekday: 'short', day: '2-digit', month: '2-digit' })}</strong><small>${setsLine(point.sets)}</small></div></div>`).join('')}
      </div>
      <label class="field"><span>Comentário pro aluno</span>
        <textarea id="trainer-note" class="input" rows="3" maxlength="500" placeholder="Ex.: desce até 90° e segura 1s embaixo">${escapeHtml(detail.notes[exerciseId] ?? '')}</textarea>
      </label>
      <p class="text-block">Aparece no card desse exercício quando o aluno for treinar. Deixe vazio pra apagar.</p>
      <button class="primary" data-action="save-trainer-note" data-id="${escapeHtml(exerciseId)}">Salvar comentário</button>
    </div>`, { full: true });
}

async function saveTrainerNote(exerciseId, button) {
  const text = document.getElementById('trainer-note').value;
  button.disabled = true;
  try {
    await api.saveTrainerNote(ui.studentId, exerciseId, text);
    closeSheet();
    toast(text.trim() ? 'Comentário salvo' : 'Comentário apagado');
    ensureDetail(ui.studentId, { force: true });
  } catch {
    toast('Não consegui salvar');
    button.disabled = false;
  }
}

async function endStudent() {
  const detail = currentDetail();
  if (!confirm(`Encerrar o acompanhamento de ${detail.student.name}? Você deixa de ver os treinos e as fichas enviadas saem do app dele.`)) return;
  try {
    await api.endStudent(ui.studentId);
    cache.details.delete(ui.studentId);
    cache.list = cache.list?.filter(student => student.id !== ui.studentId) ?? null;
    navigate({ studentId: null });
    toast('Acompanhamento encerrado');
  } catch {
    toast('Não consegui encerrar');
  }
}

export const studentActions = {
  'open-student': ({ id }) => navigate({ studentId: id }),
  'close-student': () => navigate({ studentId: null }),
  'pick-workout-to-send': () => pickWorkoutToSend(),
  'send-workout': ({ id }, button) => sendWorkout(id, button),
  'remove-student-workout': ({ source }) => removeWorkout(source),
  'open-student-exercise': ({ id }) => openStudentExercise(id),
  'save-trainer-note': ({ id }, button) => saveTrainerNote(id, button),
  'end-student': () => endStudent(),
};
