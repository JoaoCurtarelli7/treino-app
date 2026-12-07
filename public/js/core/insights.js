// Training insights computed from plain session arrays (no store, no DOM) so they are easy to test.
import { startOfDay } from './format.js';

const DAY_MS = 86_400_000;
// Epley gets unreliable past ~12 reps; heavier sets are what an estimated max should be built on.
const MAX_REPS_FOR_ESTIMATE = 12;
const STALL_WINDOW = 3;
const STALL_RECENT_DAYS = 21;

export const WEEKLY_SET_TARGET = { min: 10, max: 20 };
export const TRACKED_GROUPS = ['chest', 'back', 'shoulders', 'biceps', 'triceps', 'legs', 'core'];

const byDateAsc = (a, b) => a.date.localeCompare(b.date);
const roundHalf = value => Math.round(value * 2) / 2;

/** Monday 00:00 of the week containing `date`; the gym week starts on Monday. */
export function weekStart(date) {
  const monday = startOfDay(new Date(date));
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return monday;
}

/** Estimated one-rep max (Epley). Null when the set can't support an estimate. */
export function estimateOneRepMax(weight, reps) {
  if (!(weight > 0) || !(reps > 0) || reps > MAX_REPS_FOR_ESTIMATE) return null;
  return reps === 1 ? weight : roundHalf(weight * (1 + reps / 30));
}

/** Best estimate across sets, with the set that produced it. */
export function bestEstimate(sets) {
  let best = null;
  for (const set of sets) {
    const value = estimateOneRepMax(set.weight, set.reps);
    if (value !== null && (!best || value > best.value)) best = { value, weight: set.weight, reps: set.reps };
  }
  return best;
}

/** Per-exercise timeline of best estimated max per session, oldest first. */
function estimateTimelines(sessions) {
  const timelines = new Map();
  for (const session of [...sessions].sort(byDateAsc)) {
    for (const entry of session.exercises) {
      const best = bestEstimate(entry.sets);
      if (!best) continue;
      if (!timelines.has(entry.exerciseId)) timelines.set(entry.exerciseId, []);
      timelines.get(entry.exerciseId).push({ date: session.date, ...best });
    }
  }
  return timelines;
}

/**
 * Every time an exercise beat its previous best estimated max, newest first.
 * The first session of an exercise sets the baseline and is not a record.
 */
export function recordHistory(sessions) {
  const records = [];
  for (const [exerciseId, timeline] of estimateTimelines(sessions)) {
    let best = timeline[0].value;
    for (const point of timeline.slice(1)) {
      if (point.value > best) {
        records.push({ exerciseId, date: point.date, value: point.value, weight: point.weight, reps: point.reps, gain: roundHalf(point.value - best) });
        best = point.value;
      }
    }
  }
  return records.sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Exercises whose last three sessions didn't beat the best that came before them, while still being trained.
 * That is the classic signal to change the variation or take a lighter week.
 */
export function stalledExercises(sessions, today = new Date()) {
  const stalled = [];
  for (const [exerciseId, timeline] of estimateTimelines(sessions)) {
    if (timeline.length < STALL_WINDOW + 1) continue;
    const recent = timeline.slice(-STALL_WINDOW);
    const last = recent[recent.length - 1];
    if ((today - new Date(last.date)) / DAY_MS > STALL_RECENT_DAYS) continue;
    const bestBefore = Math.max(...timeline.slice(0, -STALL_WINDOW).map(point => point.value));
    if (recent.every(point => point.value <= bestBefore)) stalled.push({ exerciseId, best: bestBefore, since: recent[0].date });
  }
  return stalled;
}

/** Hard sets per muscle group in the current week, for the tracked groups. */
export function weeklySetsByGroup(sessions, groupOf, today = new Date()) {
  const from = weekStart(today);
  const counts = Object.fromEntries(TRACKED_GROUPS.map(group => [group, 0]));
  for (const session of sessions) {
    if (new Date(session.date) < from) continue;
    for (const entry of session.exercises) {
      const group = groupOf(entry.exerciseId);
      if (group in counts) counts[group] += entry.sets.length;
    }
  }
  return counts;
}

/**
 * Consecutive weeks with at least one workout, counting back from this week.
 * A week still in progress without a workout doesn't break the streak yet.
 */
export function weekStreak(sessions, today = new Date()) {
  const trainedWeeks = new Set(sessions.map(session => weekStart(session.date).getTime()));
  const cursor = weekStart(today);
  if (!trainedWeeks.has(cursor.getTime())) cursor.setDate(cursor.getDate() - 7);
  let streak = 0;
  while (trainedWeeks.has(cursor.getTime())) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 7);
  }
  return streak;
}

/** Average workouts per week over the last `weeks` complete weeks. */
export function weeklyFrequency(sessions, today = new Date(), weeks = 4) {
  const end = weekStart(today);
  const start = new Date(end);
  start.setDate(start.getDate() - weeks * 7);
  const count = sessions.filter(session => {
    const date = new Date(session.date);
    return date >= start && date < end;
  }).length;
  return Math.round((count / weeks) * 10) / 10;
}
