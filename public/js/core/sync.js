import { store, normalizeData, replaceData, onPersist } from './store.js';
import { activeProfile } from './profiles.js';
import { api, ApiError } from './api.js';
import { mergeData, toSyncPayload, withLocalOnlyState } from './merge.js';

// Each local profile can be linked to one account. Only the profile whose account owns this device's
// session cookie syncs, so switching profiles never pushes one person's data into someone else's account.
const PUSH_DELAY_MS = 2000;
const MAX_CONFLICT_RETRIES = 3;
const DEVICE_SESSION_KEY = 'treino-sync:session-user';
const linkKey = profileId => `treino-sync:${profileId}`;

function readJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage blocked: sync state lives only in memory until the next launch.
  }
}

const readLink = profileId => readJson(linkKey(profileId));
const updateLink = (profileId, changes) => writeJson(linkKey(profileId), { ...readLink(profileId), ...changes });

/** Link of the active profile: { user, revision, dirty, lastSyncedAt }, or null when it isn't linked. */
export const currentLink = () => {
  const profile = activeProfile();
  return profile ? readLink(profile.id) : null;
};

/** Refreshes the cached account details (e.g. trainer mode turned on) of the active profile's link. */
export function updateLinkedUser(changes) {
  const profile = activeProfile();
  const link = profile && readLink(profile.id);
  if (link?.user) updateLink(profile.id, { user: { ...link.user, ...changes } });
}

/** True when the active profile is linked and this device is signed in as that account. */
export function canSync() {
  const link = currentLink();
  return Boolean(link?.user && readJson(DEVICE_SESSION_KEY) === link.user.id);
}

let statusListener = () => {};
export const onSyncStatus = listener => { statusListener = listener; };
let phase = 'idle';
export const syncPhase = () => phase;
const setPhase = (next, { dataChanged = false } = {}) => {
  phase = next;
  statusListener({ phase, dataChanged });
};

// Writing remote data into the store goes through persist(); this flag keeps it from counting as a local edit.
let applyingRemote = false;

function applyRemote(data) {
  const next = normalizeData(withLocalOnlyState(data, store.data));
  const changed = JSON.stringify(toSyncPayload(next)) !== JSON.stringify(toSyncPayload(store.data));
  if (!changed) return false;
  applyingRemote = true;
  try {
    replaceData(next);
  } finally {
    applyingRemote = false;
  }
  return true;
}

let pushTimer = null;
function schedulePush() {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(syncNow, PUSH_DELAY_MS);
}

onPersist(() => {
  if (applyingRemote || !canSync()) return;
  updateLink(activeProfile().id, { dirty: true });
  schedulePush();
});

async function push(profileId) {
  let dataChanged = false;
  for (let attempt = 0; attempt < MAX_CONFLICT_RETRIES; attempt += 1) {
    const payload = toSyncPayload(store.data);
    const sentJson = JSON.stringify(payload);
    try {
      const { revision } = await api.putData(payload, readLink(profileId).revision);
      // Edits made while the request was in flight still need their own push.
      const editedMeanwhile = JSON.stringify(toSyncPayload(store.data)) !== sentJson;
      updateLink(profileId, { revision, dirty: editedMeanwhile, lastSyncedAt: new Date().toISOString() });
      if (editedMeanwhile) schedulePush();
      return dataChanged;
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409)) throw error;
      const { data, revision } = error.body;
      if (data) dataChanged = applyRemote(mergeData(store.data, normalizeData(data))) || dataChanged;
      updateLink(profileId, { revision });
    }
  }
  throw new Error('sync_conflict_retries_exhausted');
}

async function pull(profileId) {
  const remote = await api.getData();
  const link = readLink(profileId);
  // A local edit landed during the request: push it and let a conflict trigger the merge.
  if (link.dirty) return push(profileId);
  if (remote.revision === link.revision) {
    updateLink(profileId, { lastSyncedAt: new Date().toISOString() });
    return false;
  }
  const dataChanged = remote.data ? applyRemote(remote.data) : false;
  updateLink(profileId, { revision: remote.revision, lastSyncedAt: new Date().toISOString() });
  return dataChanged;
}

async function runSync() {
  const profile = activeProfile();
  if (!profile || !canSync()) return;
  if (!navigator.onLine) {
    setPhase('offline');
    return;
  }
  setPhase('syncing');
  try {
    const dataChanged = readLink(profile.id).dirty ? await push(profile.id) : await pull(profile.id);
    // The user may have switched profiles mid-request; the next sync picks the new one up.
    if (activeProfile()?.id === profile.id) setPhase('idle', { dataChanged });
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      writeJson(DEVICE_SESSION_KEY, null);
      setPhase('signed-out');
      return;
    }
    setPhase(navigator.onLine ? 'error' : 'offline');
  }
}

let running = null;
export function syncNow() {
  clearTimeout(pushTimer);
  running ??= runSync().finally(() => { running = null; });
  return running;
}

/** After login/register: merges what is on this device with the account and uploads the result. */
export async function linkAccount(user) {
  const profile = activeProfile();
  writeJson(DEVICE_SESSION_KEY, user.id);
  const previous = readLink(profile.id);
  const remote = await api.getData();
  if (remote.data) applyRemote(mergeData(store.data, normalizeData(remote.data)));
  const matchesServer = remote.data
    && JSON.stringify(toSyncPayload(store.data)) === JSON.stringify(toSyncPayload(normalizeData(remote.data)));
  writeJson(linkKey(profile.id), {
    user,
    revision: remote.revision,
    dirty: !matchesServer,
    lastSyncedAt: previous?.lastSyncedAt ?? null,
  });
  await syncNow();
}

/** Stops syncing this profile; local data stays on the device. `endServerSession: false` when the server already did it. */
export async function unlinkAccount({ endServerSession = true } = {}) {
  const profile = activeProfile();
  clearTimeout(pushTimer);
  if (endServerSession) {
    try {
      await api.logout();
    } catch {
      // Offline or already expired: the server session dies on its own.
    }
  }
  writeJson(DEVICE_SESSION_KEY, null);
  writeJson(linkKey(profile.id), null);
  setPhase('idle');
}

export function installSyncTriggers() {
  window.addEventListener('online', () => syncNow());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') syncNow();
  });
  syncNow();
}
