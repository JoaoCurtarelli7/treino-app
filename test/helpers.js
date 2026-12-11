import { buildApp } from '../server/app.js';

try {
  process.loadEnvFile();
} catch {
  // Env from the shell (CI).
}

export const TEST_PASSWORD = 'senha-forte-123';
// Every simulated client gets its own IP, so per-IP rate limits behave like production.
const randomIp = () => `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 255)).join('.')}`;
export const sessionCookie = response => response.cookies.find(cookie => cookie.name === 'treino_session');

// Test files run in parallel against the same database, so each one owns a domain and cleans only that.
export function createTestApp({ llm, payments } = {}) {
  const domain = `${Math.random().toString(36).slice(2, 10)}.test.dev`;
  const uniqueEmail = () => `user-${Date.now()}-${Math.random().toString(36).slice(2)}@${domain}`;
  const sentEmails = [];
  const mailer = { isConfigured: true, send: async email => { sentEmails.push(email); } };
  const app = buildApp({
    logger: false, mailer,
    llm: llm ?? { isConfigured: false },
    payments: payments ?? { isConfigured: false },
  });

  const inject = options => app.inject({ ...options, headers: { 'x-forwarded-for': randomIp(), ...options.headers } });

  async function register({ email = uniqueEmail(), name = 'Teste', password = TEST_PASSWORD } = {}) {
    const response = await inject({ method: 'POST', url: '/api/auth/register', payload: { name, email, password } });
    return { response, email, user: response.json().user, cookies: { treino_session: sessionCookie(response)?.value } };
  }

  async function cleanup() {
    await app.db.user.deleteMany({ where: { email: { endsWith: `@${domain}` } } });
    await app.close();
    await app.db.$disconnect();
  }

  return { app, inject, register, uniqueEmail, sentEmails, cleanup };
}
