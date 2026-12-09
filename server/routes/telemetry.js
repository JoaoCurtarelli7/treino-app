// Front-end crashes land in the Vercel function logs: free error tracking without a third-party SDK.
const clientErrorSchema = {
  body: {
    type: 'object', required: ['message'], additionalProperties: false,
    properties: {
      message: { type: 'string', maxLength: 500 },
      stack: { type: 'string', maxLength: 4000 },
      url: { type: 'string', maxLength: 500 },
      userAgent: { type: 'string', maxLength: 300 },
      appVersion: { type: 'string', maxLength: 40 },
    },
  },
};

export default async function telemetryRoutes(app) {
  app.post('/client-errors', {
    schema: clientErrorSchema,
    bodyLimit: 16 * 1024,
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    request.log.warn({ clientError: request.body }, 'client error');
    return reply.code(204).send();
  });
}
