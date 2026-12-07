import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

let client = null;

// One client per serverless instance: warm invocations reuse the pool instead of opening a connection per request.
export function getDb() {
  if (client) return client;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is not set');
  client = new PrismaClient({ adapter: new PrismaPg({ connectionString, max: 3 }) });
  return client;
}

export const isUniqueViolation = error => error?.code === 'P2002';
