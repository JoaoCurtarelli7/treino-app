// Workout plan building blocks shared by the browser and the API (pure: no DOM, no storage).
// - generatePlan: deterministic rules, works offline and when the AI quota runs out.
// - validatePlan: the gate every AI answer must pass before it reaches the user.
import { PLAN_MENU, PLAN_MENU_BY_ID } from './plan-menu.js';

export const GOALS = ['hypertrophy', 'fat_loss', 'strength', 'health', 'performance'];
export const LEVELS = ['beginner', 'intermediate', 'advanced'];
export const LOCATIONS = ['gym', 'home_dumbbells', 'home_bodyweight'];
export const SEXES = ['male', 'female'];
export const FOCUS_AREAS = ['glutes', 'legs', 'chest', 'back', 'shoulders', 'arms', 'core'];

// Which menu groups each priority area grows; glutes also guarantees a glute-dominant lift on lower-body days.
const FOCUS_GROUPS = {
  glutes: ['legs'], legs: ['legs'], chest: ['chest'], back: ['back'], shoulders: ['shoulders'], arms: ['biceps', 'triceps'], core: ['core'],
};
const PRIORITY_MIN_SETS = 8;
const MAJOR_GROUPS = { chest: 'peito', back: 'costas', legs: 'pernas' };
const FOCUS_LABELS = { glutes: 'glúteo', legs: 'perna', chest: 'peito', back: 'costas', shoulders: 'ombro', arms: 'braço', core: 'abdômen' };

const EQUIPMENT_BY_LOCATION = {
  gym: null, // everything
  home_dumbbells: new Set(['dumbbell', 'bodyweight']),
  home_bodyweight: new Set(['bodyweight']),
};

const LIMITS = { days: [1, 6], items: [3, 10], sets: [1, 6], rest: [30, 300], nameLength: 40 };
const REPS_PATTERN = /^(\d{1,2})(?:\s*[–-]\s*(\d{1,2}))?$/;

export class PlanError extends Error {}

const clamp = (value, [min, max]) => Math.min(max, Math.max(min, value));

const numberIn = (value, range) => {
  const number = Number(value);
  return Number.isFinite(number) && number >= range[0] && number <= range[1] ? Math.round(number) : undefined;
};
const shortText = value => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 300) : '');

/** Fills gaps in what the user told us with sensible defaults; personal details are kept only when plausible. */
export function normalizeProfile(raw = {}) {
  const days = Number(raw.daysPerWeek);
  const minutes = Number(raw.minutes);
  const profile = {
    goal: GOALS.includes(raw.goal) ? raw.goal : 'hypertrophy',
    level: LEVELS.includes(raw.level) ? raw.level : 'beginner',
    location: LOCATIONS.includes(raw.location) ? raw.location : 'gym',
    daysPerWeek: Number.isFinite(days) ? clamp(Math.round(days), LIMITS.days) : 3,
    minutes: Number.isFinite(minutes) ? clamp(Math.round(minutes), [20, 120]) : 60,
  };
  const optional = {
    sex: SEXES.includes(raw.sex) ? raw.sex : undefined,
    age: numberIn(raw.age, [12, 99]),
    weightKg: numberIn(raw.weightKg, [30, 300]),
    heightCm: numberIn(raw.heightCm, [120, 230]),
    focus: Array.isArray(raw.focus) ? [...new Set(raw.focus.filter(area => FOCUS_AREAS.includes(area)))] : [],
    limitations: shortText(raw.limitations),
    preferences: shortText(raw.preferences),
  };
  Object.entries(optional).forEach(([key, value]) => {
    if (value !== undefined && value !== '' && !(Array.isArray(value) && !value.length)) profile[key] = value;
  });
  return profile;
}

/* ---------- Rules ---------- */

// Movement patterns, best option first. A slot picks the first one allowed by the equipment at hand,
// so a session gets e.g. one vertical pull and one row instead of two pulldowns.
export const PATTERNS = {
  flatPress: ['bench', 'dumbbellBench', 'db:Pushups'],
  inclinePress: ['inclineDumbbell', 'db:Barbell_Incline_Bench_Press_-_Medium_Grip', 'db:Decline_Dumbbell_Bench_Press', 'db:Pushups'],
  chestIso: ['crossover', 'db:Butterfly', 'db:Dumbbell_Flyes'],
  verticalPull: ['latPulldown', 'pullup', 'db:Chin-Up'],
  row: ['cableRow', 'barbellRow', 'dumbbellRow', 'db:Lying_T-Bar_Row', 'db:Inverted_Row', 'db:Hyperextensions_With_No_Hyperextension_Bench'],
  backIso: ['straightArmPulldown', 'dumbbellRow', 'db:Hyperextensions_Back_Extensions', 'db:Hyperextensions_With_No_Hyperextension_Bench'],
  overheadPress: ['shoulderPress', 'db:Machine_Shoulder_Military_Press', 'db:Arnold_Dumbbell_Press', 'db:Pushups'],
  lateral: ['lateralRaise', 'db:Front_Dumbbell_Raise'],
  rearDelt: ['reverseFly', 'db:Face_Pull', 'db:Cable_Rear_Delt_Fly'],
  squat: ['squat', 'legPress', 'db:Smith_Machine_Squat', 'db:Dumbbell_Lunges', 'db:Bodyweight_Squat'],
  hinge: ['romanianDeadlift', 'dumbbellStiff', 'hipThrust'],
  singleLeg: ['legPress', 'db:Dumbbell_Lunges', 'db:Dumbbell_Step_Ups', 'db:Bodyweight_Squat'],
  quadIso: ['legExtension', 'db:Dumbbell_Step_Ups', 'db:Bodyweight_Squat'],
  hamIso: ['legCurl', 'seatedLegCurl', 'hipThrust'],
  calves: ['calfRaise', 'db:Seated_Calf_Raise'],
  biceps: ['barbellCurl', 'hammerCurl', 'db:Dumbbell_Bicep_Curl', 'db:Incline_Dumbbell_Curl'],
  triceps: ['tricepsRope', 'tricepsFrench', 'db:Bench_Dips', 'db:Tricep_Dumbbell_Kickback'],
  core: ['plank', 'db:Crunches', 'db:Dead_Bug', 'db:Side_Bridge'],
  glute: ['hipThrust', 'db:Dumbbell_Lunges', 'db:Dumbbell_Step_Ups', 'db:Glute_Kickback'],
};

const DAY_TYPES = {
  full: { label: 'Corpo todo', slots: ['squat', 'flatPress', 'row', 'overheadPress', 'hinge', 'verticalPull', 'biceps', 'core'] },
  push: { label: 'Peito, ombro e tríceps', slots: ['flatPress', 'inclinePress', 'overheadPress', 'lateral', 'triceps', 'chestIso', 'triceps'] },
  pull: { label: 'Costas e bíceps', slots: ['verticalPull', 'row', 'backIso', 'rearDelt', 'biceps', 'biceps', 'core'] },
  legs: { label: 'Pernas', slots: ['squat', 'hinge', 'singleLeg', 'quadIso', 'hamIso', 'calves', 'core'] },
  upper: { label: 'Superiores', slots: ['flatPress', 'row', 'overheadPress', 'verticalPull', 'chestIso', 'biceps', 'triceps'] },
  lower: { label: 'Inferiores', slots: ['squat', 'hinge', 'singleLeg', 'hamIso', 'calves', 'core'] },
};

function splitFor({ daysPerWeek, level, location }) {
  // Bodyweight alone has too few options per muscle for split days; full-body sessions train everything.
  if (daysPerWeek <= 2 || location === 'home_bodyweight') return Array(daysPerWeek).fill('full');
  if (daysPerWeek === 3) return level === 'beginner' ? ['full', 'full', 'full'] : ['push', 'pull', 'legs'];
  if (daysPerWeek === 4) return ['upper', 'lower', 'upper', 'lower'];
  if (daysPerWeek === 5) return ['push', 'pull', 'legs', 'upper', 'lower'];
  return ['push', 'pull', 'legs', 'push', 'pull', 'legs'];
}

const exercisesPerSession = minutes => (minutes <= 30 ? 4 : minutes <= 45 ? 5 : minutes <= 60 ? 6 : 7);

const DOSE = {
  strength: { compound: [4, '4–6', 180], accessory: [3, '8–10', 90] },
  hypertrophy: { compound: [4, '6–10', 120], accessory: [3, '10–12', 75] },
  fat_loss: { compound: [3, '10–12', 75], accessory: [3, '12–15', 45] },
  health: { compound: [3, '8–12', 90], accessory: [2, '12–15', 60] },
  performance: { compound: [4, '5–8', 150], accessory: [3, '8–12', 75] },
};

const focusGroupsOf = profile => new Set((profile.focus ?? []).flatMap(area => FOCUS_GROUPS[area]));

function prescription(entry, { goal, level, age }, focusGroups) {
  if (entry.group === 'core') return { sets: focusGroups.has('core') ? 4 : 3, reps: entry.id === 'plank' || entry.id === 'db:Side_Bridge' ? '30–45' : '12–15', rest: 45 };
  const [baseSets, baseReps, rest] = DOSE[goal][entry.compound ? 'compound' : 'accessory'];
  // Beginners recover from less volume and learn the movement better with fewer, cleaner sets.
  const sets = (level === 'beginner' ? Math.max(2, baseSets - 1) : baseSets) + (focusGroups.has(entry.group) ? 1 : 0);
  // From 60 on, moderate loads build muscle just as well with less joint stress than very low reps.
  const reps = age >= 60 && Number.parseInt(baseReps, 10) < 8 ? '8–12' : baseReps;
  return { sets: Math.min(sets, 5), reps, rest };
}

const TOP_UP_GROUPS = ['legs', 'core', 'triceps', 'shoulders', 'chest', 'back', 'biceps'];
const TOP_UP_ORDER = [...PLAN_MENU].sort((a, b) => TOP_UP_GROUPS.indexOf(a.group) - TOP_UP_GROUPS.indexOf(b.group));

const isAvailable = (entry, allowed) => Boolean(entry) && (!allowed || allowed.has(entry.equipment));

function buildDay(type, variant, profile, allowed) {
  const target = exercisesPerSession(profile.minutes);
  const focusGroups = focusGroupsOf(profile);
  const used = new Set();
  const items = [];
  const add = entry => {
    used.add(entry.id);
    items.push({ exerciseId: entry.id, ...prescription(entry, profile, focusGroups) });
  };
  for (const pattern of DAY_TYPES[type].slots) {
    if (items.length >= target) break;
    const options = PATTERNS[pattern].map(id => PLAN_MENU_BY_ID.get(id)).filter(entry => isAvailable(entry, allowed) && !used.has(entry.id));
    // Repeated day types (A/B variants) rotate through the options so the week isn't the same session twice.
    if (options.length) add(options[variant % options.length]);
  }
  // With little equipment some patterns have no option: top up with whatever the place allows.
  for (const entry of TOP_UP_ORDER) {
    if (items.length >= Math.min(target, 4)) break;
    if (isAvailable(entry, allowed) && !used.has(entry.id)) add(entry);
  }
  addPriorityLifts(type, profile, items, used, allowed, add);
  return items;
}

// A priority earns its own lift on days that train it: a glute-dominant lift with the compounds, arm work before the core, core last.
const PRIORITY_PATTERNS = {
  glutes: { patterns: ['glute'], days: ['legs', 'lower', 'full'] },
  arms: { patterns: ['biceps', 'triceps'], days: ['full', 'upper', 'push', 'pull'] },
  core: { patterns: ['core'], days: ['full', 'legs', 'lower', 'pull'] },
};

function addPriorityLifts(type, profile, items, used, allowed, add) {
  for (const area of profile.focus ?? []) {
    const rule = PRIORITY_PATTERNS[area];
    if (!rule?.days.includes(type)) continue;
    for (const pattern of rule.patterns) {
      if (type !== 'full' && pattern !== 'glute' && !DAY_TYPES[type].slots.includes(pattern)) continue;
      const options = PATTERNS[pattern];
      if (pattern !== 'glute' && items.some(item => options.includes(item.exerciseId))) continue;
      const entry = options.map(id => PLAN_MENU_BY_ID.get(id)).find(option => isAvailable(option, allowed) && !used.has(option.id));
      if (!entry || items.length >= LIMITS.items[1]) continue;
      add(entry);
      const lift = items.pop();
      const anchor = items.findIndex(item => {
        const meta = PLAN_MENU_BY_ID.get(item.exerciseId);
        return entry.compound ? !meta.compound : meta.group === 'core';
      });
      items.splice(anchor < 0 ? items.length : anchor, 0, lift);
    }
  }
}

const GOAL_NAMES = { hypertrophy: 'Hipertrofia', fat_loss: 'Emagrecimento', strength: 'Força', health: 'Saúde', performance: 'Performance' };

export function generatePlan(rawProfile) {
  const profile = normalizeProfile(rawProfile);
  const allowed = EQUIPMENT_BY_LOCATION[profile.location];
  const seen = {};
  const days = splitFor(profile).map((type, index) => {
    seen[type] = (seen[type] ?? -1) + 1;
    return {
      name: `${String.fromCharCode(65 + index)} · ${DAY_TYPES[type].label}`,
      items: buildDay(type, seen[type], profile, allowed),
    };
  });
  return { name: `${GOAL_NAMES[profile.goal]} ${profile.daysPerWeek}x por semana`, days };
}

/* ---------- Validation ---------- */

function normalizeReps(value) {
  const match = String(value).trim().match(REPS_PATTERN);
  if (!match) throw new PlanError(`reps inválido: "${value}" (use "10" ou "8–12")`);
  const [low, high] = [Number(match[1]), Number(match[2] ?? match[1])];
  if (low < 1 || high > 60 || high < low) throw new PlanError(`reps fora do intervalo: "${value}"`);
  return low === high ? String(low) : `${low}–${high}`;
}

const cleanName = (value, fallback) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.nameLength) || fallback;

/** Returns a safe, normalized plan or throws PlanError with a message the AI can act on. */
export function validatePlan(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.days)) throw new PlanError('faltou "days" (lista de treinos)');
  if (raw.days.length < LIMITS.days[0] || raw.days.length > LIMITS.days[1]) throw new PlanError('use de 1 a 6 treinos');
  const days = raw.days.map((day, index) => {
    if (!Array.isArray(day?.items) || day.items.length < LIMITS.items[0] || day.items.length > LIMITS.items[1]) {
      throw new PlanError(`treino ${index + 1}: use de 3 a 10 exercícios`);
    }
    const seen = new Set();
    const items = day.items.map(item => {
      if (!PLAN_MENU_BY_ID.has(item?.exerciseId)) throw new PlanError(`exercício fora da lista: "${item?.exerciseId}"`);
      if (seen.has(item.exerciseId)) throw new PlanError(`exercício repetido no treino ${index + 1}: "${item.exerciseId}"`);
      seen.add(item.exerciseId);
      const sets = Number(item.sets);
      if (!Number.isInteger(sets) || sets < LIMITS.sets[0] || sets > LIMITS.sets[1]) throw new PlanError(`séries inválidas em "${item.exerciseId}"`);
      return {
        exerciseId: item.exerciseId,
        sets,
        reps: normalizeReps(item.reps),
        rest: clamp(Math.round(Number(item.rest) || 90), LIMITS.rest),
      };
    });
    return { name: cleanName(day.name, `Treino ${String.fromCharCode(65 + index)}`), items };
  });
  return { name: cleanName(raw.name, 'Meu treino'), days };
}

/** Weekly sets per menu group, the volume measure the training literature uses. */
export function weeklySetsPerGroup(plan) {
  const totals = {};
  plan.days.forEach(day => day.items.forEach(item => {
    const group = PLAN_MENU_BY_ID.get(item.exerciseId)?.group;
    if (group) totals[group] = (totals[group] ?? 0) + item.sets;
  }));
  return totals;
}

/** What a valid plan still misses for this person: an untrained major muscle, or a priority without extra work. Empty when fine. */
export function planGaps(plan, rawProfile = {}) {
  const totals = weeklySetsPerGroup(plan);
  const gaps = Object.entries(MAJOR_GROUPS).filter(([group]) => !totals[group]).map(([, label]) => `nenhuma série de ${label} na semana`);
  const average = Object.values(totals).reduce((sum, sets) => sum + sets, 0) / Math.max(1, Object.keys(totals).length);
  normalizeProfile(rawProfile).focus?.forEach(area => {
    const areaSets = FOCUS_GROUPS[area].reduce((sum, group) => sum + (totals[group] ?? 0), 0);
    // A priority needs a real dose: most of the plan's average, capped at the ~8 weekly sets where growth is clear.
    if (areaSets < Math.min(average * 0.8, PRIORITY_MIN_SETS)) gaps.push(`${FOCUS_LABELS[area]} é prioridade da pessoa e está com poucas séries na semana`);
  });
  return gaps;
}

/** Name/group/photo for catalog exercises, so the app can register ones the user never used. */
export function exerciseMetaFor(exerciseId) {
  const entry = PLAN_MENU_BY_ID.get(exerciseId);
  return entry && exerciseId.startsWith('db:') ? { name: entry.name, group: entry.group, imageId: entry.imageId } : null;
}
