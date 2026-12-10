import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlan, validatePlan, normalizeProfile, planGaps, weeklySetsPerGroup, PlanError, GOALS, LEVELS, LOCATIONS, FOCUS_AREAS } from '../public/js/core/plan-generator.js';
import { PLAN_MENU_BY_ID } from '../public/js/core/plan-menu.js';
import { EXERCISES } from '../public/js/config/exercises.js';

test('every menu entry is a real exercise: built-in or a catalog id with a photo', async () => {
  const { readFileSync } = await import('node:fs');
  const catalog = new Set(JSON.parse(readFileSync(new URL('../public/catalog.json', import.meta.url))).map(entry => entry.id));
  for (const [id, entry] of PLAN_MENU_BY_ID) {
    if (id.startsWith('db:')) assert.ok(catalog.has(id.slice(3)), id);
    else assert.ok(EXERCISES[id], id);
    assert.ok(catalog.has(entry.imageId), `${id} photo`);
  }
});

test('the rules produce a valid plan for every combination of answers', () => {
  for (const goal of GOALS) for (const level of LEVELS) for (const location of LOCATIONS) {
    for (let daysPerWeek = 1; daysPerWeek <= 6; daysPerWeek += 1) for (const minutes of [30, 45, 60, 90]) {
      const plan = generatePlan({ goal, level, location, daysPerWeek, minutes });
      assert.doesNotThrow(() => validatePlan(plan), JSON.stringify({ goal, level, location, daysPerWeek, minutes }));
      assert.equal(plan.days.length, daysPerWeek);
    }
  }
});

test('home training only uses what is available at home', () => {
  const equipmentOf = id => PLAN_MENU_BY_ID.get(id).equipment;
  const bodyweight = generatePlan({ location: 'home_bodyweight', daysPerWeek: 3, level: 'intermediate' });
  assert.ok(bodyweight.days.flatMap(day => day.items).every(item => equipmentOf(item.exerciseId) === 'bodyweight'));
  const dumbbells = generatePlan({ location: 'home_dumbbells', daysPerWeek: 4 });
  assert.ok(dumbbells.days.flatMap(day => day.items).every(item => ['dumbbell', 'bodyweight'].includes(equipmentOf(item.exerciseId))));
});

test('session length drives the number of exercises and repeated days vary', () => {
  const short = generatePlan({ minutes: 30, daysPerWeek: 2 });
  const long = generatePlan({ minutes: 90, daysPerWeek: 2 });
  assert.equal(short.days[0].items.length, 4);
  assert.equal(long.days[0].items.length, 7);
  assert.notDeepEqual(long.days[0].items.map(i => i.exerciseId), long.days[1].items.map(i => i.exerciseId));
});

test('compound lifts come first and beginners get less volume', () => {
  const plan = generatePlan({ goal: 'hypertrophy', level: 'advanced', daysPerWeek: 3 });
  assert.equal(PLAN_MENU_BY_ID.get(plan.days[0].items[0].exerciseId).compound, true);
  const beginner = generatePlan({ goal: 'hypertrophy', level: 'beginner', daysPerWeek: 3 });
  assert.ok(beginner.days[0].items[0].sets < plan.days[0].items[0].sets);
});

test('profile defaults cover missing or nonsense answers', () => {
  assert.deepEqual(normalizeProfile({ daysPerWeek: '12', minutes: 'x', goal: 'fly' }), {
    goal: 'hypertrophy', level: 'beginner', location: 'gym', daysPerWeek: 6, minutes: 60,
  });
});

test('validation rejects what an AI might invent and normalizes the rest', () => {
  const day = items => ({ days: [{ name: 'A', items }] });
  const ok = { exerciseId: 'bench', sets: 3, reps: '8-12', rest: 90 };
  const more = [{ ...ok, exerciseId: 'legPress' }, { ...ok, exerciseId: 'db:Butterfly' }];
  assert.throws(() => validatePlan(day([{ ...ok, exerciseId: 'Supino Inventado' }, ...more])), PlanError);
  assert.throws(() => validatePlan(day([{ ...ok, sets: 12 }, ...more])), PlanError);
  assert.throws(() => validatePlan(day([ok, ok, ...more])), PlanError);
  assert.throws(() => validatePlan(day([ok])), PlanError);
  assert.throws(() => validatePlan({ days: [] }), PlanError);
  assert.throws(() => validatePlan(day([{ ...ok, reps: 'até a falha' }, ...more])), PlanError);
  const clean = validatePlan({ name: '  Meu   plano ', days: [{ name: '', items: [{ ...ok, rest: 9999, hack: 1 }, ...more] }] });
  assert.equal(clean.name, 'Meu plano');
  assert.equal(clean.days[0].name, 'Treino A');
  assert.deepEqual(clean.days[0].items[0], { exerciseId: 'bench', sets: 3, reps: '8–12', rest: 300 });
});

test('every movement pattern only names exercises that are on the menu', async () => {
  const { PATTERNS } = await import('../public/js/core/plan-generator.js');
  const missing = Object.values(PATTERNS).flat().filter(id => !PLAN_MENU_BY_ID.has(id));
  assert.deepEqual(missing, []);
});

test('personal details are kept only when plausible', () => {
  const profile = normalizeProfile({
    sex: 'female', age: '28', weightKg: 64.4, heightCm: 'x', focus: ['glutes', 'wings', 'glutes'], limitations: '  dor  no joelho ', preferences: 42,
  });
  assert.deepEqual(profile, {
    goal: 'hypertrophy', level: 'beginner', location: 'gym', daysPerWeek: 3, minutes: 60,
    sex: 'female', age: 28, weightKg: 64, focus: ['glutes'], limitations: 'dor no joelho',
  });
});

test('a priority gets more weekly sets, and glutes get a glute-dominant lift on lower days', () => {
  const base = { goal: 'hypertrophy', level: 'intermediate', daysPerWeek: 4, minutes: 60 };
  const balanced = weeklySetsPerGroup(validatePlan(generatePlan(base)));
  const glutePlan = validatePlan(generatePlan({ ...base, focus: ['glutes'] }));
  assert.ok(weeklySetsPerGroup(glutePlan).legs > balanced.legs);
  glutePlan.days.filter(day => day.name.includes('Inferiores')).forEach(day =>
    assert.ok(day.items.some(item => item.exerciseId === 'hipThrust'), day.name));
});

test('rules plans never leave a major muscle or a priority behind', () => {
  for (const location of LOCATIONS) for (const days of [2, 3, 4, 5]) for (const focus of [[], ...FOCUS_AREAS.map(area => [area])]) {
    const profile = { goal: 'hypertrophy', level: 'intermediate', daysPerWeek: days, location, focus };
    const gaps = planGaps(validatePlan(generatePlan(profile)), profile).filter(gap => !gap.includes('prioridade') || location === 'gym');
    assert.deepEqual(gaps, [], JSON.stringify(profile));
  }
});

test('gaps name what the AI must fix', () => {
  const plan = validatePlan({ name: 'x', days: [{ name: 'A', items: [
    { exerciseId: 'squat', sets: 3, reps: '8', rest: 90 }, { exerciseId: 'legPress', sets: 3, reps: '8', rest: 90 }, { exerciseId: 'bench', sets: 3, reps: '8', rest: 90 },
  ] }] });
  assert.deepEqual(planGaps(plan, { focus: ['legs'] }), ['nenhuma série de costas na semana']);
  assert.match(planGaps(plan, { focus: ['chest'] }).join(), /peito é prioridade/);
  assert.match(planGaps(plan, { focus: ['back'] }).join(), /costas/);
});

test('older people keep moderate reps even when chasing strength', () => {
  const plan = generatePlan({ goal: 'strength', level: 'intermediate', age: 67 });
  plan.days.flatMap(day => day.items).forEach(item => assert.ok(!item.reps.startsWith('4'), item.reps));
});
