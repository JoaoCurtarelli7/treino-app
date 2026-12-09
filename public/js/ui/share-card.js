import { getExercise } from '../core/exercises.js';
import { formatNumber } from '../core/format.js';

// Instagram portrait (4:5). Drawn on canvas so the image doesn't depend on the page layout.
const WIDTH = 1080;
const HEIGHT = 1350;
const PAD = 84;
const MAX_ROWS = 7;
const COLORS = { bg: '#0e1013', surface: '#171a1f', line: '#2a2f38', text: '#f2f4f7', muted: '#8b93a1', accent: '#c6f432', ink: '#0e1013' };
const FONT = '-apple-system, "SF Pro Display", "Segoe UI", Roboto, sans-serif';

const font = (size, weight = 600) => `${weight} ${size}px ${FONT}`;

function fitText(context, text, maxWidth) {
  if (context.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && context.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

function bestSetLabel(sets) {
  const loaded = sets.filter(set => set.weight > 0);
  if (!loaded.length) return `${Math.max(...sets.map(set => set.reps || 0))} reps`;
  const top = loaded.reduce((best, set) => (set.weight > best.weight || (set.weight === best.weight && set.reps > best.reps) ? set : best));
  return `${formatNumber(top.weight)} kg × ${top.reps}`;
}

function drawStat(context, x, label, value, unit) {
  context.fillStyle = COLORS.muted;
  context.font = font(24, 600);
  context.fillText(label.toUpperCase(), x, 520);
  context.fillStyle = COLORS.text;
  context.font = font(76, 700);
  context.fillText(value, x, 600);
  if (unit) {
    const valueWidth = context.measureText(value).width;
    context.fillStyle = COLORS.muted;
    context.font = font(30, 600);
    context.fillText(unit, x + valueWidth + 10, 600);
  }
}

function drawRule(context, y) {
  context.fillStyle = COLORS.line;
  context.fillRect(PAD, y, WIDTH - PAD * 2, 2);
}

export function drawSummaryCard(summary, date = new Date()) {
  const canvas = Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT });
  const context = canvas.getContext('2d');
  context.textBaseline = 'alphabetic';
  context.fillStyle = COLORS.bg;
  context.fillRect(0, 0, WIDTH, HEIGHT);

  const dateLabel = date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).replace('.', '');
  context.fillStyle = COLORS.accent;
  context.font = font(26, 700);
  context.fillText(`TREINO · ${dateLabel.toUpperCase()}`, PAD, PAD + 26);

  context.fillStyle = COLORS.text;
  context.font = font(80, 800);
  context.fillText(fitText(context, summary.workoutName, WIDTH - PAD * 2), PAD, 260);

  const records = summary.rows.filter(row => row.isRecord).length;
  if (records) {
    const label = records === 1 ? '1 recorde batido' : `${records} recordes batidos`;
    context.font = font(30, 700);
    const width = context.measureText(label).width + 40;
    context.fillStyle = COLORS.accent;
    context.beginPath();
    context.roundRect(PAD, 300, width, 56, 14);
    context.fill();
    context.fillStyle = COLORS.ink;
    context.fillText(label, PAD + 20, 338);
  }

  drawRule(context, 440);
  const column = (WIDTH - PAD * 2) / 3;
  drawStat(context, PAD, 'Duração', String(summary.minutes), 'min');
  drawStat(context, PAD + column, 'Séries', String(summary.setCount));
  drawStat(context, PAD + column * 2, 'Volume', formatNumber(Math.round(summary.volume)), 'kg');
  drawRule(context, 660);

  const rows = summary.rows.slice(0, MAX_ROWS);
  rows.forEach((row, index) => {
    const y = 740 + index * 72;
    const right = bestSetLabel(row.sets);
    context.font = font(32, 600);
    const rightWidth = context.measureText(right).width;
    context.fillStyle = COLORS.muted;
    context.fillText(right, WIDTH - PAD - rightWidth, y);

    const badgeWidth = row.isRecord ? 76 : 0;
    context.fillStyle = COLORS.text;
    context.font = font(34, 600);
    const name = fitText(context, getExercise(row.exerciseId).name, WIDTH - PAD * 2 - rightWidth - badgeWidth - 40);
    context.fillText(name, PAD, y);
    if (row.isRecord) {
      const x = PAD + context.measureText(name).width + 16;
      context.fillStyle = COLORS.accent;
      context.beginPath();
      context.roundRect(x, y - 30, 60, 38, 9);
      context.fill();
      context.fillStyle = COLORS.ink;
      context.font = font(22, 800);
      context.fillText('PR', x + 14, y - 3);
    }
  });
  const hidden = summary.rows.length - rows.length;
  if (hidden > 0) {
    context.fillStyle = COLORS.muted;
    context.font = font(28, 600);
    context.fillText(`+ ${hidden} exercício${hidden > 1 ? 's' : ''}`, PAD, 740 + rows.length * 72);
  }

  context.fillStyle = COLORS.accent;
  context.fillRect(PAD, HEIGHT - PAD - 22, 22, 22);
  context.fillStyle = COLORS.muted;
  context.font = font(26, 600);
  context.fillText('registrado no Treino', PAD + 38, HEIGHT - PAD - 1);
  return canvas;
}

/** Opens the system share sheet with the image (Instagram, WhatsApp…), or downloads it where sharing files isn't supported. */
export async function shareSummaryCard(summary) {
  const canvas = drawSummaryCard(summary, new Date(summary.date ?? Date.now()));
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  const file = new File([blob], `treino-${new Date().toISOString().slice(0, 10)}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
    } catch (error) {
      if (error.name !== 'AbortError') throw error;
    }
    return;
  }
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
