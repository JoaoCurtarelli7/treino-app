// Transactional e-mail through Resend's HTTP API (free tier: 3k/month). No SDK: one fetch is all it takes.
const RESEND_URL = 'https://api.resend.com/emails';

export function createMailer({ apiKey = process.env.RESEND_API_KEY, from = process.env.EMAIL_FROM } = {}) {
  return {
    isConfigured: Boolean(apiKey && from),
    async send({ to, subject, text, html }) {
      if (!apiKey || !from) throw new Error('email_not_configured');
      const response = await fetch(RESEND_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to, subject, text, html }),
      });
      if (!response.ok) throw new Error(`email_failed_${response.status}`);
    },
  };
}

/** Base URL for links sent by e-mail. Never derived from the Host header in production (it can be forged). */
export function appBaseUrl(request) {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, '');
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  if (process.env.NODE_ENV !== 'production') return `${request.protocol}://${request.host}`;
  throw new Error('APP_URL is not set');
}
