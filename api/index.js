import { buildApp } from '../server/app.js';

// Single Vercel Function: vercel.json rewrites every /api/* request here and Fastify does the routing.
const app = buildApp();

export default async function handler(request, response) {
  await app.ready();
  app.server.emit('request', request, response);
}
