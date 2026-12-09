import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeData, toSyncPayload, withLocalOnlyState } from '../public/js/core/merge.js';

const doc = overrides => ({
  version: 3, workouts: [], sessions: [], cardio: [], bodyWeights: [],
  customExercises: {}, imageOverrides: {}, notes: {}, draft: null, pendingWorkout: null, ...overrides,
});

test('unions records by id and keeps the local copy on collisions', () => {
  const local = doc({ sessions: [{ id: 's1', note: 'local' }, { id: 's2' }] });
  const remote = doc({ sessions: [{ id: 's1', note: 'remote' }, { id: 's3' }] });
  const merged = mergeData(local, remote);
  assert.deepEqual(merged.sessions.map(session => session.id), ['s1', 's2', 's3']);
  assert.equal(merged.sessions[0].note, 'local');
});

test('body weights without id dedupe by date', () => {
  const merged = mergeData(
    doc({ bodyWeights: [{ date: '2026-12-01', weight: 80 }] }),
    doc({ bodyWeights: [{ date: '2026-12-01', weight: 81 }, { date: '2026-12-02', weight: 79.5 }] }),
  );
  assert.deepEqual(merged.bodyWeights.map(entry => entry.weight), [80, 79.5]);
});

test('maps merge with local winning', () => {
  const merged = mergeData(doc({ notes: { a: 'local' } }), doc({ notes: { a: 'remote', b: 'remote' } }));
  assert.deepEqual(merged.notes, { a: 'local', b: 'remote' });
});

test('in-progress workout never leaves the device and survives a remote apply', () => {
  const local = doc({ draft: { workoutId: 'w1' }, pendingWorkout: { workoutId: 'w1', exerciseIds: [] } });
  const payload = toSyncPayload(local);
  assert.equal('draft' in payload, false);
  assert.equal('pendingWorkout' in payload, false);
  assert.deepEqual(withLocalOnlyState(doc(), local).draft, { workoutId: 'w1' });
});

test('measurements are unioned by id, and older documents without them still merge', () => {
  const local = doc({ measurements: [{ id: 'm1', date: '2026-12-01', values: { waist: 84 } }] });
  const remote = doc({ measurements: [{ id: 'm2', date: '2026-12-08', values: { waist: 83 } }] });
  assert.deepEqual(mergeData(local, remote).measurements.map(entry => entry.id), ['m1', 'm2']);
  const legacy = doc();
  delete legacy.measurements;
  assert.deepEqual(mergeData(legacy, remote).measurements.map(entry => entry.id), ['m2']);
});
