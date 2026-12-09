import { store, persist } from '../core/store.js';
import { createId, formatDate, formatNumber, parseNumber } from '../core/format.js';
import { toast } from '../ui/dom.js';
import { render } from '../ui/state.js';

// Circumferences in cm. Waist is the one that best tracks fat loss, so it comes first.
const MEASURES = [
  ['waist', 'Cintura'],
  ['hip', 'Quadril'],
  ['chest', 'Peito'],
  ['arm', 'Braço'],
  ['thigh', 'Coxa'],
];
const VALID_RANGE_CM = { min: 10, max: 250 };

const entriesOldestFirst = () => [...store.data.measurements].sort((a, b) => a.date.localeCompare(b.date));

/** First and latest recorded value of one measure (entries may skip some measures). */
function measureRange(entries, key) {
  const withValue = entries.filter(entry => Number.isFinite(entry.values[key]));
  if (!withValue.length) return null;
  return { first: withValue[0].values[key], latest: withValue[withValue.length - 1].values[key], count: withValue.length };
}

const signed = value => `${value > 0 ? '+' : ''}${formatNumber(Math.round(value * 10) / 10)}`;

function renderSummary(entries) {
  const rows = MEASURES
    .map(([key, label]) => ({ label, range: measureRange(entries, key) }))
    .filter(row => row.range);
  if (!rows.length) return '';
  return `
    <div class="measure-table">
      ${rows.map(({ label, range }) => {
        const change = range.count > 1 ? range.latest - range.first : null;
        return `
          <div class="measure-row">
            <span class="muted">${label}</span>
            <strong>${formatNumber(range.latest)}</strong>
            <span class="delta ${change === null || change === 0 ? '' : change < 0 ? 'down-good' : 'up-neutral'}">${change === null ? '' : signed(change)}</span>
          </div>`;
      }).join('')}
    </div>
    <p class="text-block" style="margin-top:6px">Variação desde a primeira medida, em ${formatDate(entries[0].date)}</p>`;
}

export function renderMeasurements() {
  const entries = entriesOldestFirst();
  const latest = entries[entries.length - 1];
  return `
    <div class="panel" style="margin-top:12px">
      <div class="panel-head"><h2>Medidas</h2><span class="muted">cm</span></div>
      ${renderSummary(entries)}
      <div class="measure-form">
        ${MEASURES.map(([key, label]) => `
          <label class="measure-field">
            <span>${label}</span>
            <input class="input" id="measure-${key}" inputmode="decimal" autocomplete="off" placeholder="${latest?.values[key] ? formatNumber(latest.values[key]) : '–'}">
          </label>`).join('')}
      </div>
      <button class="small-btn solid" style="width:100%;margin-top:10px;padding:11px" data-action="add-measurement">Salvar medidas</button>
      <p class="text-block" style="margin-top:8px">Meça com a fita na mesma hora do dia. Pode preencher só as que quiser.</p>
    </div>
    ${entries.length ? `
      <p class="section-title">Registros de medidas</p>
      <div class="list">
        ${[...entries].reverse().map(entry => `
          <div class="item">
            <div class="main">
              <strong>${formatDate(entry.date, { weekday: 'short', day: '2-digit', month: '2-digit', year: '2-digit' })}</strong>
              <small>${MEASURES.filter(([key]) => Number.isFinite(entry.values[key])).map(([key, label]) => `${label} ${formatNumber(entry.values[key])}`).join(' · ')}</small>
            </div>
            <button class="icon-btn" data-action="delete-measurement" data-id="${entry.id}" aria-label="Excluir medidas">×</button>
          </div>`).join('')}
      </div>` : ''}`;
}

function addMeasurement() {
  const values = {};
  for (const [key] of MEASURES) {
    const raw = document.getElementById(`measure-${key}`).value;
    if (!raw.trim()) continue;
    const value = parseNumber(raw);
    if (value === null || value < VALID_RANGE_CM.min || value > VALID_RANGE_CM.max) {
      toast('Confira as medidas: use centímetros, ex.: 84,5');
      return;
    }
    values[key] = value;
  }
  if (!Object.keys(values).length) {
    toast('Preencha pelo menos uma medida');
    return;
  }
  store.data.measurements.push({ id: createId(), date: new Date().toISOString(), values });
  persist();
  render();
  toast('Medidas salvas');
}

function deleteMeasurement(id) {
  if (!confirm('Excluir esse registro de medidas?')) return;
  store.data.measurements = store.data.measurements.filter(entry => entry.id !== id);
  persist();
  render();
}

export const measurementActions = {
  'add-measurement': () => addMeasurement(),
  'delete-measurement': ({ id }) => deleteMeasurement(id),
};
