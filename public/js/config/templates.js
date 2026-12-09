export const planItem = (exerciseId, sets, reps, rest) => ({ exerciseId, sets, reps, rest });

// Ready-made routines a person can copy into their own workouts and then edit freely.
export const TEMPLATES = [
  {
    id: 'abc', name: 'ABC', description: 'Peito + Tríceps · Costas + Bíceps · Pernas + Ombro', workouts: [
      { id: 'abc-a', tag: 'A', name: 'Peito + Tríceps', items: [
        planItem('bench', 4, '6–8', 150), planItem('inclineDumbbell', 3, '8–10', 120), planItem('crossover', 3, '12–15', 60),
        planItem('dips', 3, '8–12', 90), planItem('tricepsRope', 3, '10–12', 60), planItem('tricepsFrench', 3, '10–12', 60),
      ] },
      { id: 'abc-b', tag: 'B', name: 'Costas + Bíceps', items: [
        planItem('pullup', 4, '6–10', 120), planItem('barbellRow', 4, '8–10', 120), planItem('dumbbellRow', 3, '10–12', 90),
        planItem('straightArmPulldown', 2, '12–15', 60), planItem('barbellCurl', 3, '8–10', 60), planItem('hammerCurl', 3, '10–12', 60),
      ] },
      { id: 'abc-c', tag: 'C', name: 'Pernas + Ombro', items: [
        planItem('squat', 4, '6–8', 150), planItem('romanianDeadlift', 3, '8–10', 120), planItem('legPress', 3, '10–12', 120),
        planItem('legCurl', 3, '10–12', 60), planItem('shoulderPress', 3, '8–10', 90), planItem('lateralRaise', 3, '12–15', 60),
        planItem('calfRaise', 3, '12–15', 60),
      ] },
    ],
  },
  {
    id: 'fullbody', name: 'Full Body', description: '2 treinos para o corpo todo, alternados', workouts: [
      { id: 'fb-a', tag: 'A', name: 'Full Body A', items: [
        planItem('squat', 4, '6–8', 150), planItem('bench', 4, '6–8', 150), planItem('barbellRow', 3, '8–10', 120),
        planItem('dumbbellStiff', 3, '8–10', 120), planItem('shoulderPress', 3, '8–12', 90), planItem('barbellCurl', 2, '10–12', 60),
        planItem('plank', 3, '30–45', 60),
      ] },
      { id: 'fb-b', tag: 'B', name: 'Full Body B', items: [
        planItem('deadlift', 3, '5–6', 180), planItem('inclineDumbbell', 4, '8–10', 120), planItem('pullup', 4, '8–10', 120),
        planItem('legPress', 3, '10–12', 120), planItem('lateralRaise', 3, '12–15', 60), planItem('tricepsRope', 2, '10–12', 60),
        planItem('calfRaise', 3, '12–15', 60),
      ] },
    ],
  },
  {
    id: 'upper-lower-glutes', name: 'Superior / Inferior (foco glúteo)',
    description: '4 treinos em sequência, 3 a 5x por semana · 2 inferiores com foco em glúteo e 2 superiores', workouts: [
      { id: 'ulg-a', tag: 'A', name: 'Inferior · Glúteo + Posterior', items: [
        planItem('hipThrust', 4, '8–12', 120), planItem('squat', 4, '8–10', 120), planItem('dumbbellStiff', 3, '10–12', 90),
        planItem('seatedLegCurl', 3, '10–12', 60), planItem('abductor', 3, '15–20', 45), planItem('calfRaise', 3, '12–15', 45),
      ] },
      { id: 'ulg-b', tag: 'B', name: 'Superior · Costas + Ombro', items: [
        planItem('latPulldown', 4, '8–12', 90), planItem('cableRow', 3, '10–12', 75), planItem('shoulderPress', 3, '8–12', 90),
        planItem('lateralRaise', 4, '12–15', 45), planItem('reverseFly', 3, '12–15', 45), planItem('tricepsRope', 3, '10–12', 60),
      ] },
      { id: 'ulg-c', tag: 'C', name: 'Inferior · Quadríceps + Glúteo', items: [
        planItem('legPress', 4, '10–12', 120), planItem('rearLunge', 3, '10–12', 90), planItem('legExtension', 3, '12–15', 60),
        planItem('sumoSquat', 3, '12–15', 75), planItem('cableKickback', 3, '12–15', 45), planItem('abductor', 3, '15–20', 45),
      ] },
      { id: 'ulg-d', tag: 'D', name: 'Superior · Peito + Braço + Abdômen', items: [
        planItem('dumbbellBench', 3, '8–12', 90), planItem('dumbbellRow', 3, '10–12', 75), planItem('inclineDumbbell', 3, '10–12', 90),
        planItem('hammerCurl', 3, '10–12', 60), planItem('tricepsFrench', 3, '10–12', 60), planItem('plank', 3, '30–45', 45),
        planItem('reverseCrunch', 3, '12–15', 45),
      ] },
    ],
  },
];

// Workout ids from templates are kept only to label sessions recorded before workouts became per-person.
export const TEMPLATE_WORKOUTS = Object.fromEntries(
  TEMPLATES.flatMap(template => template.workouts.map(workout => [workout.id, workout]))
);
