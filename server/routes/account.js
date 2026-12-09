import { verifyPassword } from '../lib/password.js';
import { clearSessionCookie } from '../lib/sessions.js';

const deleteSchema = {
  body: {
    type: 'object', required: ['password'], additionalProperties: false,
    properties: { password: { type: 'string', minLength: 1, maxLength: 128 } },
  },
};

export default async function accountRoutes(app) {
  app.addHook('preHandler', app.requireAuth);

  // LGPD: everything stored about the user, in a portable format.
  app.get('/export', async (request, reply) => {
    const { user } = request;
    const training = await app.db.trainingData.findUnique({ where: { userId: user.id } });
    reply.header('Content-Disposition', 'attachment; filename="treino-meus-dados.json"');
    return {
      exportedAt: new Date().toISOString(),
      account: { name: user.name, email: user.email, createdAt: user.createdAt },
      trainingData: training ? { data: training.data, revision: training.revision, updatedAt: training.updatedAt } : null,
    };
  });

  // LGPD: permanent erasure. Sessions, resets and training data go with the user (ON DELETE CASCADE).
  app.delete('/', { schema: deleteSchema, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request, reply) => {
    if (!(await verifyPassword(request.body.password, request.user.passwordHash))) {
      return reply.code(401).send({ error: 'invalid_credentials' });
    }
    await app.db.user.delete({ where: { id: request.user.id } });
    clearSessionCookie(reply);
    return reply.code(204).send();
  });
}
