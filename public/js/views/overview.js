import { store } from '../core/store.js';
import { getExercise } from '../core/exercises.js';
import { MUSCLE_GROUPS } from '../config/exercises.js';
import {
  recordHistory, stalledExercises, weeklySetsByGroup, weekStreak, weeklyFrequency,
  WEEKLY_SET_TARGET, TRACKED_GROUPS,
} from '../core/insights.js';
import { escapeHtml, formatDate, formatNumber, daysBetween } from '../core/format.js';
import { emptyState } from '../ui/fragments.js';

const RECENT_RECORDS = 6;
const RECORD_WINDOW_DAYS = 30;
// Bars are drawn on a fixed scale so a week with 25 sets doesn't squash everything else.
const BAR_SCALE_MAX = 24;

const groupOf = exerciseId => getExercise(exerciseId).group;
const percent = value => `${Math.min(100, (value / BAR_SCALE_MAX) * 100).toFixed(1)}%`;
const plural = (count, one, many) => `${formatNumber(count)} ${count === 1 ? one : many}`;

function setsStatus(count) {
  if (count === 0) return 'zero';
  if (count < WEEKLY_SET_TARGET.min) return 'low';
  return count > WEEKLY_SET_TARGET.max ? 'high' : 'ok';
}

function renderWeeklySets(counts) {
  const band = `left:${percent(WEEKLY_SET_TARGET.min)};width:calc(${percent(WEEKLY_SET_TARGET.max)} - ${percent(WEEKLY_SET_TARGET.min)})`;
  return `
    <div class="panel">
      <div class="panel-head"><h2>Séries nesta semana</h2><span class="muted">faixa ${WEEKLY_SET_TARGET.min}–${WEEKLY_SET_TARGET.max}</span></div>
      <div class="volume-bars">
        ${TRACKED_GROUPS.map(group => `
          <div class="volume-row ${setsStatus(counts[group])}">
            <span class="volume-label">${MUSCLE_GROUPS[group]}</span>
            <span class="volume-track"><span class="volume-band" style="${band}"></span><span class="volume-fill" style="width:${percent(counts[group])}"></span></span>
            <span class="volume-count">${counts[group]}</span>
          </div>`).join('')}
      </div>
      <p class="text-block" style="margin-top:10px">Entre ${WEEKLY_SET_TARGET.min} e ${WEEKLY_SET_TARGET.max} séries por grupo na semana é a faixa que mais rende pra ganhar massa.</p>
    </div>`;
}

function renderStalled(stalled) {
  if (!stalled.length) return '';
  return `
    <p class="section-title">Sem evoluir nos últimos 3 treinos</p>
    <div class="list">
      ${stalled.map(item => `
        <button class="item" data-action="open-exercise" data-id="${escapeHtml(item.exerciseId)}">
          <div class="main"><strong>${escapeHtml(getExercise(item.exerciseId).name)}</strong><small>Melhor marca: ${formatNumber(item.best)} kg (1RM estimado)</small></div>
          <span class="muted">›</span>
        </button>`).join('')}
    </div>
    <p class="text-block" style="margin-top:8px">Troque a variação por umas semanas ou tire uns 10% da carga e volte a subir aos poucos.</p>`;
}

function renderRecords(records) {
  if (!records.length) return '';
  return `
    <p class="section-title">Recordes recentes</p>
    <div class="list">
      ${records.slice(0, RECENT_RECORDS).map(record => `
        <button class="item" data-action="open-exercise" data-id="${escapeHtml(record.exerciseId)}">
          <div class="main">
            <strong>${escapeHtml(getExercise(record.exerciseId).name)}</strong>
            <small>${formatNumber(record.weight)} kg × ${record.reps} · 1RM est. ${formatNumber(record.value)} kg</small>
          </div>
          <div class="side"><strong class="down-good">+${formatNumber(record.gain)} kg</strong><small class="muted">${formatDate(record.date)}</small></div>
        </button>`).join('')}
    </div>`;
}

export function renderOverview() {
  const { sessions } = store.data;
  if (!sessions.length) return emptyState('Nada por aqui ainda', 'Finalize seu primeiro treino para ver sequência, volume e recordes.');

  const records = recordHistory(sessions);
  const recentRecords = records.filter(record => daysBetween(record.date) <= RECORD_WINDOW_DAYS).length;
  const streak = weekStreak(sessions);
  return `
    <div class="stats">
      <div class="stat"><small>Sequência</small><strong>${streak}</strong> <span class="unit">${streak === 1 ? 'semana' : 'semanas'}</span></div>
      <div class="stat"><small>Por semana</small><strong>${formatNumber(weeklyFrequency(sessions))}</strong> <span class="unit">treinos</span></div>
      <div class="stat"><small>Recordes</small><strong>${recentRecords}</strong> <span class="unit">no mês</span></div>
    </div>
    ${renderWeeklySets(weeklySetsByGroup(sessions, groupOf))}
    ${renderStalled(stalledExercises(sessions))}
    ${renderRecords(records)}
    <p class="text-block" style="margin:16px 0 0">${plural(sessions.length, 'treino registrado', 'treinos registrados')} desde ${formatDate(sessions.reduce((first, s) => (s.date < first ? s.date : first), sessions[0].date), { day: '2-digit', month: 'short', year: 'numeric' })}.</p>`;
}
