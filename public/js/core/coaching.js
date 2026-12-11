import { store, persist } from './store.js';
import { activeProfile } from './profiles.js';
import { api, ApiError } from './api.js';
import { canSync, currentLink, updateLinkedUser } from './sync.js';
import { isBuiltInExercise } from './exercises.js';

// Student side: workouts and notes the trainer sent. The server is the source of truth; locally they are
// regular workouts flagged `coached` (read-only in the editor), so the whole training flow works unchanged.
const COACHED_PREFIX = 'coach-';
const stateKey = profileId => `treino-coaching:${profileId}`;

function readState() {
  const profile = activeProfile();
  if (!profile) return null;
  try {
    return JSON.parse(localStorage.getItem(stateKey(profile.id)));
  } catch {
    return null;
  }
}

function writeState(state) {
  const profile = activeProfile();
  if (!profile) return;
  try {
    if (state) localStorage.setItem(stateKey(profile.id), JSON.stringify(state));
    else localStorage.removeItem(stateKey(profile.id));
  } catch {
    // Storage blocked: the next refresh fetches it again.
  }
}

/** { trainerName, since, notes } of the active profile's trainer, or null. */
export const coachingState = () => readState();
export const coachNote = exerciseId => readState()?.notes?.[exerciseId] || '';
export const isTrainerMode = () => Boolean(currentLink()?.user?.isTrainer) && canSync();

function toLocalWorkout(workout) {
  return {
    id: `${COACHED_PREFIX}${workout.id}`,
    name: workout.name,
    items: workout.items.map(({ exercise, ...item }) => item),
    coached: true,
  };
}

// Exercises from the catalog that the student never used need a name and photo locally.
function registerExercises(workouts) {
  for (const item of workouts.flatMap(workout => workout.items)) {
    if (item.exercise && !isBuiltInExercise(item.exerciseId) && !store.data.customExercises[item.exerciseId]) {
      store.data.customExercises[item.exerciseId] = { group: 'other', ...item.exercise };
    }
  }
}

/** Replaces the coached workouts with the server's list. Returns true when something changed. */
function applyWorkouts(serverWorkouts) {
  const { data } = store;
  // A workout in progress (or with leftovers) stays until it's finished, even if the trainer removed it.
  const inUse = new Set([data.draft?.workoutId, data.pendingWorkout?.workoutId].filter(Boolean));
  const incoming = serverWorkouts.map(toLocalWorkout);
  const incomingIds = new Set(incoming.map(workout => workout.id));
  const kept = data.workouts.filter(workout => !workout.coached || (inUse.has(workout.id) && !incomingIds.has(workout.id)));
  const next = [...incoming, ...kept];
  if (JSON.stringify(next) === JSON.stringify(data.workouts)) return false;
  registerExercises(serverWorkouts);
  data.workouts = next;
  return true;
}

function removeAllCoachedWorkouts() {
  return applyWorkouts([]);
}

/** Pulls the trainer link (and account flags) from the server. Returns true when anything on screen may change. */
export async function refreshCoaching() {
  if (!canSync()) return false;
  try {
    const [{ user }, { coaching }] = await Promise.all([api.me(), api.getCoaching()]);
    const before = JSON.stringify([currentLink().user, readState()]);
    updateLinkedUser({ name: user.name, isTrainer: user.isTrainer, inviteCode: user.inviteCode, isAdmin: user.isAdmin });
    writeState(coaching ? { trainerName: coaching.trainer.name, since: coaching.since, notes: coaching.notes } : null);
    const workoutsChanged = applyWorkouts(coaching?.workouts ?? []);
    if (workoutsChanged) persist();
    return workoutsChanged || before !== JSON.stringify([currentLink().user, readState()]);
  } catch (error) {
    if (!(error instanceof ApiError)) return false; // Offline: keep what we have.
    throw error;
  }
}

export async function joinTrainer(code) {
  const { coaching } = await api.joinCoaching(code);
  writeState({ trainerName: coaching.trainer.name, since: coaching.since, notes: coaching.notes });
  if (applyWorkouts(coaching.workouts)) persist();
}

export async function leaveTrainer() {
  await api.leaveCoaching();
  writeState(null);
  if (removeAllCoachedWorkouts()) persist();
}

export function installCoachingRefresh(onChange) {
  const refresh = () => refreshCoaching().then(changed => onChange(changed)).catch(() => {});
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh();
  });
  refresh();
}
