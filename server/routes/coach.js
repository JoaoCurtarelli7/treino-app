import { isUniqueViolation } from '../db.js';
import { generateInviteCode, activeCoachingFor, studentActivity, publicWorkout, notesMap } from '../lib/coaching.js';
import { workoutItemsSchema, uuidParam } from './schemas.js';

const MAX_CODE_ATTEMPTS = 5;

const studentParams = { type: 'object', required: ['studentId'], properties: { studentId: uuidParam } };
const workoutParams = {
  type: 'object', required: ['studentId', 'sourceId'],
  properties: { studentId: uuidParam, sourceId: { type: 'string', minLength: 1, maxLength: 120 } },
};
const noteParams = {
  type: 'object', required: ['studentId', 'exerciseId'],
  properties: { studentId: uuidParam, exerciseId: { type: 'string', minLength: 1, maxLength: 120 } },
};

const putWorkoutSchema = {
  params: workoutParams,
  body: {
    type: 'object', required: ['name', 'items'], additionalProperties: false,
    properties: {
      name: { type: 'string', minLength: 1, maxLength: 60 },
      items: workoutItemsSchema,
      position: { type: 'integer', minimum: 0, maximum: 100 },
    },
  },
};

const putNoteSchema = {
  params: noteParams,
  body: { type: 'object', required: ['text'], additionalProperties: false, properties: { text: { type: 'string', maxLength: 500 } } },
};

/** Gives the user a fresh, unique invite code (retrying on the rare collision). */
async function assignNewInviteCode(db, userId, extra = {}) {
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
    try {
      const user = await db.user.update({ where: { id: userId }, data: { ...extra, inviteCode: generateInviteCode() } });
      return user.inviteCode;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }
  throw new Error('invite_code_exhausted');
}

export default async function coachRoutes(app) {
  app.addHook('preHandler', app.requireAuth);

  const requireTrainer = async (request, reply) => {
    if (!request.user.isTrainer) return reply.code(403).send({ error: 'not_trainer' });
  };

  // Resolves the active link with :studentId or answers 404, so a trainer can't probe other people's data.
  const requireStudent = async (request, reply) => {
    const coaching = await activeCoachingFor(app.db, request.user.id, request.params.studentId);
    if (!coaching) return reply.code(404).send({ error: 'student_not_found' });
    request.coaching = coaching;
  };

  app.get('/me', async request => ({ isTrainer: request.user.isTrainer, inviteCode: request.user.inviteCode }));

  app.post('/enable', async request => {
    if (request.user.isTrainer && request.user.inviteCode) return { inviteCode: request.user.inviteCode };
    return { inviteCode: await assignNewInviteCode(app.db, request.user.id, { isTrainer: true }) };
  });

  app.post('/invite-code', { preHandler: requireTrainer }, async request => ({
    inviteCode: await assignNewInviteCode(app.db, request.user.id),
  }));

  app.get('/students', { preHandler: requireTrainer }, async request => {
    const coachings = await app.db.coaching.findMany({
      where: { trainerId: request.user.id, endedAt: null },
      include: { student: { include: { trainingData: true, anamnesis: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return {
      students: coachings.map(({ student, createdAt }) => ({
        id: student.id,
        name: student.name,
        email: student.email,
        since: createdAt,
        daysPerWeek: student.anamnesis?.data?.daysPerWeek ?? null,
        ...studentActivity(student.trainingData?.data),
      })),
    };
  });

  app.get('/students/:studentId', { schema: { params: studentParams }, preHandler: [requireTrainer, requireStudent] }, async request => {
    const { coaching } = request;
    const [student, workouts, notes] = await Promise.all([
      app.db.user.findUnique({ where: { id: coaching.studentId }, include: { trainingData: true, anamnesis: true } }),
      app.db.assignedWorkout.findMany({ where: { coachingId: coaching.id }, orderBy: { position: 'asc' } }),
      app.db.trainerNote.findMany({ where: { coachingId: coaching.id } }),
    ]);
    return {
      student: { id: student.id, name: student.name, email: student.email, since: coaching.createdAt },
      data: student.trainingData?.data ?? null,
      anamnesis: student.anamnesis?.data ?? null,
      workouts: workouts.map(publicWorkout),
      notes: notesMap(notes),
    };
  });

  app.put('/students/:studentId/workouts/:sourceId', { schema: putWorkoutSchema, preHandler: [requireTrainer, requireStudent] }, async request => {
    const { name, items, position = 0 } = request.body;
    const coachingId = request.coaching.id;
    const sourceWorkoutId = request.params.sourceId;
    const workout = await app.db.assignedWorkout.upsert({
      where: { coachingId_sourceWorkoutId: { coachingId, sourceWorkoutId } },
      create: { coachingId, sourceWorkoutId, name, items, position },
      update: { name, items, position },
    });
    return { workout: publicWorkout(workout) };
  });

  app.delete('/students/:studentId/workouts/:sourceId', { schema: { params: workoutParams }, preHandler: [requireTrainer, requireStudent] }, async (request, reply) => {
    await app.db.assignedWorkout.deleteMany({ where: { coachingId: request.coaching.id, sourceWorkoutId: request.params.sourceId } });
    return reply.code(204).send();
  });

  app.put('/students/:studentId/notes/:exerciseId', { schema: putNoteSchema, preHandler: [requireTrainer, requireStudent] }, async (request, reply) => {
    const coachingId = request.coaching.id;
    const { exerciseId } = request.params;
    const text = request.body.text.trim();
    if (!text) {
      await app.db.trainerNote.deleteMany({ where: { coachingId, exerciseId } });
      return reply.code(204).send();
    }
    await app.db.trainerNote.upsert({
      where: { coachingId_exerciseId: { coachingId, exerciseId } },
      create: { coachingId, exerciseId, text },
      update: { text },
    });
    return reply.code(204).send();
  });

  app.delete('/students/:studentId', { schema: { params: studentParams }, preHandler: [requireTrainer, requireStudent] }, async (request, reply) => {
    await app.db.coaching.update({ where: { id: request.coaching.id }, data: { endedAt: new Date() } });
    return reply.code(204).send();
  });
}
