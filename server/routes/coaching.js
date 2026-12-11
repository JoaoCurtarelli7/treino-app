import { activeCoachingOfStudent, normalizeInviteCode, publicWorkout, notesMap } from '../lib/coaching.js';
import { anamnesisSchema } from './schemas.js';
import { entitlementsOf } from '../lib/billing.js';

const joinSchema = {
  body: {
    type: 'object', required: ['code'], additionalProperties: false,
    properties: { code: { type: 'string', minLength: 4, maxLength: 12 } },
  },
};

// Student side of the trainer link.
export default async function coachingRoutes(app) {
  app.addHook('preHandler', app.requireAuth);

  async function coachingPayload(coaching) {
    if (!coaching) return { coaching: null };
    const [workouts, notes] = await Promise.all([
      app.db.assignedWorkout.findMany({ where: { coachingId: coaching.id }, orderBy: { position: 'asc' } }),
      app.db.trainerNote.findMany({ where: { coachingId: coaching.id } }),
    ]);
    return {
      coaching: {
        trainer: { name: coaching.trainer.name },
        since: coaching.createdAt,
        workouts: workouts.map(publicWorkout),
        notes: notesMap(notes),
      },
    };
  }

  app.get('/', async request => coachingPayload(await activeCoachingOfStudent(app.db, request.user.id)));

  // Code guessing is the attack here: 31^6 combinations behind a per-IP limit.
  app.post('/join', { schema: joinSchema, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const trainer = await app.db.user.findUnique({ where: { inviteCode: normalizeInviteCode(request.body.code) } });
    if (!trainer?.isTrainer) return reply.code(404).send({ error: 'invalid_code' });
    if (trainer.id === request.user.id) return reply.code(400).send({ error: 'self_coaching' });

    const current = await activeCoachingOfStudent(app.db, request.user.id);
    if (current && current.trainerId !== trainer.id) return reply.code(409).send({ error: 'already_coached' });
    if (!current) {
      const [{ maxStudents }, students] = await Promise.all([
        entitlementsOf(app.db, trainer.id),
        app.db.coaching.count({ where: { trainerId: trainer.id, endedAt: null } }),
      ]);
      if (students >= maxStudents) return reply.code(403).send({ error: 'trainer_full' });
    }
    const coaching = current ?? await app.db.coaching.create({
      data: { trainerId: trainer.id, studentId: request.user.id }, include: { trainer: true },
    });
    return coachingPayload(coaching);
  });

  app.delete('/', async (request, reply) => {
    await app.db.coaching.updateMany({ where: { studentId: request.user.id, endedAt: null }, data: { endedAt: new Date() } });
    return reply.code(204).send();
  });

  app.get('/anamnesis', async request => {
    const row = await app.db.anamnesis.findUnique({ where: { userId: request.user.id } });
    return { anamnesis: row?.data ?? null };
  });

  app.put('/anamnesis', { schema: { body: anamnesisSchema } }, async request => {
    const userId = request.user.id;
    const row = await app.db.anamnesis.upsert({
      where: { userId }, create: { userId, data: request.body }, update: { data: request.body },
    });
    return { anamnesis: row.data };
  });
}
