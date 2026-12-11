import { store, onPersistError } from './core/store.js';
import { loadPhotos } from './core/photos.js';
import { loadCatalog } from './core/catalog.js';
import { toast, closeSheet, isSheetBackdrop } from './ui/dom.js';
import { installImageFallback } from './ui/media.js';
import { restActions } from './ui/rest-timer.js';
import { syncWakeLock } from './ui/wake-lock.js';
import { planFieldActions } from './ui/plan-fields.js';
import { ui, setRenderer, navigate } from './ui/state.js';
import { renderTrain, trainActions } from './views/train.js';
import { workoutActions, handleWorkoutKeydown } from './views/workouts.js';
import { sessionActions, updateSetField, elapsedLabel } from './views/session.js';
import { pickerActions, handlePickerInput } from './views/exercise-picker.js';
import { photoActions } from './views/photo-sheet.js';
import { renderProgress, progressActions } from './views/progress.js';
import { bodyWeightActions } from './views/body-weight.js';
import { measurementActions } from './views/measurements.js';
import { renderHistory, historyActions } from './views/history.js';
import { renderSettings, settingsActions, syncOfflinePhotos } from './views/settings.js';
import { planEditorActions } from './views/plan-editor.js';
import { cardioActions } from './views/cardio.js';
import { renderOnboarding, profileActions, handleProfileKeydown } from './views/profiles.js';
import { activeProfile } from './core/profiles.js';
import { installSyncTriggers } from './core/sync.js';
import { installErrorReporting } from './core/error-reporting.js';
import { accountActions, installSyncUi, handleAccountKeydown } from './views/account.js';
import { installCoachingRefresh, isTrainerMode } from './core/coaching.js';
import { coachingPanelActions, handleCoachingKeydown } from './views/coaching-panel.js';
import { renderStudents, studentActions } from './views/students.js';
import { aiCoachActions, handleCoachKeydown } from './views/ai-coach.js';
import { billingActions, handleBillingReturn } from './views/billing.js';

const $app = document.getElementById('app');
const VIEWS = { train: renderTrain, progress: renderProgress, history: renderHistory, students: renderStudents, settings: renderSettings };

const actions = {
  ...workoutActions,
  ...trainActions,
  ...sessionActions,
  ...pickerActions,
  ...photoActions,
  ...progressActions,
  ...bodyWeightActions,
  ...measurementActions,
  ...historyActions,
  ...settingsActions,
  ...planEditorActions,
  ...cardioActions,
  ...profileActions,
  ...accountActions,
  ...coachingPanelActions,
  ...studentActions,
  ...aiCoachActions,
  ...billingActions,
  ...planFieldActions,
  ...restActions,
  'close-sheet': () => closeSheet(),
};

function render() {
  const hasProfile = Boolean(activeProfile());
  document.body.classList.toggle('onboarding-mode', !hasProfile);
  const trainer = hasProfile && isTrainerMode();
  if (ui.tab === 'students' && !trainer) ui.tab = 'train';
  $app.innerHTML = hasProfile ? VIEWS[ui.tab]() : renderOnboarding();
  document.querySelector('[data-tab="students"]').hidden = !trainer;
  document.querySelectorAll('.tabbar button').forEach(button => {
    button.classList.toggle('active', button.dataset.tab === ui.tab);
  });
  syncWakeLock(Boolean(store.data.draft));
}

function bindEvents() {
  document.addEventListener('click', event => {
    if (isSheetBackdrop(event.target)) {
      closeSheet();
      return;
    }
    const tabButton = event.target.closest('[data-tab]');
    if (tabButton) {
      closeSheet();
      navigate({ tab: tabButton.dataset.tab, exerciseId: null, sessionId: null, editingWorkoutId: null, studentId: null });
      return;
    }
    const actionTarget = event.target.closest('[data-action]');
    if (actionTarget && !actionTarget.disabled) actions[actionTarget.dataset.action]?.(actionTarget.dataset, actionTarget);
  });

  document.addEventListener('input', event => {
    if (handlePickerInput(event.target)) return;
    if (event.target.matches('[data-field]')) updateSetField(event.target);
  });

  document.addEventListener('keydown', event => handleProfileKeydown(event) || handleAccountKeydown(event) || handleCoachKeydown(event) || handleCoachingKeydown(event) || handleWorkoutKeydown(event));

  setInterval(() => {
    const clock = document.getElementById('clock');
    if (clock && store.data.draft) clock.textContent = elapsedLabel();
  }, 1000);
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !(location.protocol === 'https:' || location.hostname === 'localhost')) return;
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

async function boot() {
  installErrorReporting();
  onPersistError(() => toast('Não consegui salvar no aparelho'));
  installImageFallback();
  setRenderer(render);
  installSyncUi();
  bindEvents();
  await loadPhotos();
  render();
  // Catalog load also upgrades names of exercises saved by older versions, so render again once it lands.
  loadCatalog().then(render).catch(() => {});
  registerServiceWorker();
  installSyncTriggers();
  installCoachingRefresh(changed => { if (changed) render(); });
  handleBillingReturn();
  navigator.storage?.persist?.().catch(() => {});
  setTimeout(syncOfflinePhotos, 3000);
}

boot();
