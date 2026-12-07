// Shared JSON schemas for coaching payloads.

export const workoutItemsSchema = {
  type: 'array',
  maxItems: 40,
  items: {
    type: 'object',
    required: ['exerciseId', 'sets', 'reps', 'rest'],
    additionalProperties: false,
    properties: {
      exerciseId: { type: 'string', minLength: 1, maxLength: 120 },
      sets: { type: 'integer', minimum: 1, maximum: 20 },
      reps: { type: 'string', minLength: 1, maxLength: 20 },
      rest: { type: 'integer', minimum: 0, maximum: 900 },
      // Name/photo for exercises outside the built-in list, so the student's app can show them.
      exercise: {
        type: 'object',
        required: ['name'],
        additionalProperties: false,
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 80 },
          group: { type: 'string', maxLength: 20 },
          imageId: { type: 'string', maxLength: 120 },
        },
      },
    },
  },
};

export const ANAMNESIS_GOALS = ['hypertrophy', 'fat_loss', 'strength', 'health', 'performance'];
export const ANAMNESIS_LEVELS = ['beginner', 'intermediate', 'advanced'];

export const anamnesisSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    goal: { type: 'string', enum: ANAMNESIS_GOALS },
    experience: { type: 'string', enum: ANAMNESIS_LEVELS },
    daysPerWeek: { type: 'integer', minimum: 1, maximum: 7 },
    limitations: { type: 'string', maxLength: 500 },
    notes: { type: 'string', maxLength: 1000 },
  },
};

export const uuidParam = { type: 'string', format: 'uuid' };
