import { defineConfig } from 'prisma/config';

// Prisma 7 no longer reads .env on its own; Vercel injects env vars directly, so a missing file is fine.
try {
  process.loadEnvFile();
} catch {
  // No .env file.
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DATABASE_URL },
});
