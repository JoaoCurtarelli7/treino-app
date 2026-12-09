import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  estimateOneRepMax, bestEstimate, recordHistory, stalledExercises,
  weeklySetsByGroup, weekStreak, weeklyFrequency, weekStart,
} from '../public/js/core/insights.js';

const session = (date, exercises) => ({ id: date, date: new Date(date).toISOString(), exercises });
const entry = (exerciseId, ...sets) => ({ exerciseId, sets: sets.map(([weight, reps]) => ({ weight, reps })) });

test('one-rep max follows Epley and refuses sets it cannot estimate', () => {
  assert.equal(estimateOneRepMax(100, 1), 100);
  assert.equal(estimateOneRepMax(30, 10), 40);
  assert.equal(estimateOneRepMax(0, 10), null);
  assert.equal(estimateOneRepMax(20, 15), null);
  assert.deepEqual(bestEstimate([{ weight: 30, reps: 10 }, { weight: 35, reps: 5 }]), { value: 41, weight: 35, reps: 5 });
});

test('records only count improvements after the first session', () => {
  const sessions = [
    session('2026-10-01T20:00', [entry('bench', [30, 10])]),
    session('2026-10-08T20:00', [entry('bench', [30, 8])]),
    session('2026-10-15T20:00', [entry('bench', [32, 10])]),
  ];
  const records = recordHistory(sessions);
  assert.equal(records.length, 1);
  assert.equal(records[0].exerciseId, 'bench');
  assert.equal(records[0].weight, 32);
  assert.equal(records[0].gain, 2.5);
});

test('an exercise is stalled after three recent sessions without beating its earlier best', () => {
  const today = new Date('2026-11-01T12:00');
  const flat = [
    session('2026-10-01T20:00', [entry('row', [40, 10])]),
    session('2026-10-10T20:00', [entry('row', [40, 10])]),
    session('2026-10-20T20:00', [entry('row', [40, 9])]),
    session('2026-10-30T20:00', [entry('row', [40, 10])]),
  ];
  assert.deepEqual(stalledExercises(flat, today).map(s => s.exerciseId), ['row']);

  const improving = [...flat.slice(0, 3), session('2026-10-30T20:00', [entry('row', [42, 10])])];
  assert.deepEqual(stalledExercises(improving, today), []);

  const abandoned = stalledExercises(flat, new Date('2026-12-15T12:00'));
  assert.deepEqual(abandoned, [], 'exercises not trained lately are not flagged');
});

test('weekly sets count only this week, per tracked group', () => {
  const groups = { bench: 'chest', curl: 'biceps', mystery: 'other' };
  const today = new Date('2026-12-09T12:00'); // Wednesday
  const sessions = [
    session('2026-12-07T20:00', [entry('bench', [30, 10], [30, 10], [30, 8]), entry('curl', [10, 12])]),
    session('2026-12-05T20:00', [entry('bench', [30, 10])]), // last week
    session('2026-12-08T20:00', [entry('mystery', [5, 5])]),
  ];
  const counts = weeklySetsByGroup(sessions, id => groups[id], today);
  assert.equal(counts.chest, 3);
  assert.equal(counts.biceps, 1);
  assert.equal(counts.legs, 0);
  assert.equal('other' in counts, false);
});

test('week streak tolerates the current week being empty but stops at a gap', () => {
  const today = new Date('2026-12-09T12:00');
  const sessions = ['2026-12-01T20:00', '2026-11-25T20:00', '2026-11-18T20:00', '2026-11-04T20:00'].map(date => session(date, []));
  assert.equal(weekStreak(sessions, today), 3);
  assert.equal(weekStreak([...sessions, session('2026-12-08T20:00', [])], today), 4);
  assert.equal(weekStreak([], today), 0);
});

test('weekly frequency averages complete weeks only', () => {
  const today = new Date('2026-12-09T12:00');
  const sessions = ['2026-12-08', '2026-12-02', '2026-12-03', '2026-11-26', '2026-11-19', '2026-11-12', '2026-11-11']
    .map(day => session(`${day}T20:00`, []));
  assert.equal(weeklyFrequency(sessions, today), 1.5);
});

test('weeks start on Monday', () => {
  assert.equal(weekStart(new Date('2026-12-13T23:00')).getDay(), 1); // Sunday belongs to the week before
  assert.equal(weekStart(new Date('2026-12-07T00:30')).getDate(), 7);
});
