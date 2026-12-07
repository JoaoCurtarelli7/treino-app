import { defineConfig } from 'prisma/config';

// Prisma 7 no longer reads .env on its own; Vercel injects env vars directly, so a missing file is fine.
try {
  process.loadEnvFile();
} catch {
  // No .env file.
}

// Migrations need a direct connection (advisory locks don't survive Neon's PgBouncer). The app keeps using the
// pooled URL; here the "-pooler" host is swapped for the direct one so no second secret is needed.
const migrationUrl = () => {
  if (process.env.DIRECT_URL) return process.env.DIRECT_URL;
  return process.env.DATABASE_URL?.replace(/-pooler(?=\.)/, '');
};

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Only used by `migrate diff` in CI to prove the hand-written SQL matches the schema.
  datasource: { url: migrationUrl(), shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL },
});
