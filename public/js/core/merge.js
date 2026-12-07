// Pure merge of two data documents (no DOM, no storage) so it can be unit-tested.
// Records are unioned by id and the local copy wins when both sides have it.
// Known limit: something deleted on one device comes back if the other device still has it when they merge.

function unionBy(local, remote, keyOf) {
  const known = new Set(local.map(keyOf));
  return [...local, ...remote.filter(item => !known.has(keyOf(item)))];
}

const byId = item => item.id;
const byIdOrDate = item => item.id ?? `date:${item.date}`;

export function mergeData(local, remote) {
  return {
    ...local,
    version: Math.max(local.version ?? 0, remote.version ?? 0),
    workouts: unionBy(local.workouts, remote.workouts, byId),
    sessions: unionBy(local.sessions, remote.sessions, byId),
    cardio: unionBy(local.cardio, remote.cardio, byId),
    bodyWeights: unionBy(local.bodyWeights, remote.bodyWeights, byIdOrDate),
    measurements: unionBy(local.measurements ?? [], remote.measurements ?? [], byId),
    customExercises: { ...remote.customExercises, ...local.customExercises },
    imageOverrides: { ...remote.imageOverrides, ...local.imageOverrides },
    notes: { ...remote.notes, ...local.notes },
  };
}

// In-progress state stays on the device that started it.
const LOCAL_ONLY_KEYS = ['draft', 'pendingWorkout'];

export function toSyncPayload(data) {
  const payload = { ...data };
  for (const key of LOCAL_ONLY_KEYS) delete payload[key];
  return payload;
}

export function withLocalOnlyState(data, local) {
  const result = { ...data };
  for (const key of LOCAL_ONLY_KEYS) result[key] = local[key] ?? null;
  return result;
}
