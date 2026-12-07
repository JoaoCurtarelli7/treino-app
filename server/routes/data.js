import { isUniqueViolation } from '../db.js';

// Vercel caps request bodies at 4.5 MB; years of training logs stay well below this.
const BODY_LIMIT = 4 * 1024 * 1024;

const putSchema = {
  body: {
    type: 'object',
    required: ['data', 'baseRevision'],
    additionalProperties: false,
    properties: {
      data: { type: 'object' },
      baseRevision: { type: 'integer', minimum: 0 },
    },
  },
};

export default async function dataRoutes(app) {
  app.addHook('preHandler', app.requireAuth);

  app.get('/', async request => {
    const row = await app.db.trainingData.findUnique({ where: { userId: request.user.id } });
    return { data: row?.data ?? null, revision: row?.revision ?? 0 };
  });

  // Optimistic concurrency: a write only lands on the revision the client last saw; otherwise the client merges and retries.
  app.put('/', { schema: putSchema, bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const { data, baseRevision } = request.body;
    const userId = request.user.id;
    const revision = baseRevision + 1;

    if (baseRevision === 0) {
      try {
        await app.db.trainingData.create({ data: { userId, data, revision } });
        return { revision };
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    } else {
      const { count } = await app.db.trainingData.updateMany({
        where: { userId, revision: baseRevision },
        data: { data, revision },
      });
      if (count === 1) return { revision };
    }

    const current = await app.db.trainingData.findUnique({ where: { userId } });
    return reply.code(409).send({ error: 'revision_conflict', data: current?.data ?? null, revision: current?.revision ?? 0 });
  });
}
