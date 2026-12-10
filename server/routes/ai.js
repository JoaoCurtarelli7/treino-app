import { INTERVIEW_PROMPT, PLAN_PROMPT, planRequest } from '../lib/coach-prompts.js';
import { generatePlan, normalizeProfile, validatePlan, planGaps, PlanError } from '../../public/js/core/plan-generator.js';

// Per account per day. Each message costs one or two model calls; this keeps a single user from eating the
// whole free quota of the provider while still allowing a long conversation and a few adjustments.
export const DAILY_AI_CALLS = 40;
const MAX_MESSAGES = 24;

const coachSchema = {
  body: {
    type: 'object',
    required: ['messages'],
    additionalProperties: false,
    properties: {
      messages: {
        type: 'array', minItems: 1, maxItems: MAX_MESSAGES,
        items: {
          type: 'object', required: ['role', 'content'], additionalProperties: false,
          properties: { role: { type: 'string', enum: ['user', 'assistant'] }, content: { type: 'string', minLength: 1, maxLength: 2000 } },
        },
      },
      currentPlan: { type: 'object' },
    },
  },
};

const FALLBACK_REPLY = 'O assistente está sem fôlego agora (limite grátis da IA). Me responde rapidinho aqui embaixo que eu monto pelo método padrão.';

const today = () => new Date(new Date().toISOString().slice(0, 10));

const cleanProfile = profile => (profile && typeof profile === 'object' && !Array.isArray(profile) ? profile : {});

export default async function aiRoutes(app) {
  app.addHook('preHandler', app.requireAuth);

  /** Counts `calls` against today's allowance; false when it would go over. */
  async function spend(userId, calls) {
    const day = today();
    const usage = await app.db.aiUsage.upsert({
      where: { userId_day: { userId, day } },
      create: { userId, day, count: calls },
      update: { count: { increment: calls } },
    });
    return usage.count <= DAILY_AI_CALLS;
  }

  async function buildPlan({ profile, messages, currentPlan }) {
    const userMessages = messages.filter(message => message.role === 'user').map(message => message.content);
    const conversation = [
      { role: 'system', content: PLAN_PROMPT },
      { role: 'user', content: planRequest({ profile: normalizeProfile(profile), userMessages, currentPlan }) },
    ];
    // One correction round: the validator's message tells the model exactly what to fix.
    // A valid plan that misses a major muscle or a priority also gets that round, but is kept if the retry fails.
    let usable = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const answer = await app.llm.json(conversation, { maxTokens: 3000 });
      let problems;
      try {
        const result = { plan: validatePlan(answer), notes: typeof answer.notes === 'string' ? answer.notes.slice(0, 700) : '' };
        usable = result;
        const gaps = planGaps(result.plan, profile);
        if (!gaps.length) return result;
        problems = gaps.join('; ');
      } catch (error) {
        if (!(error instanceof PlanError)) throw error;
        problems = error.message;
      }
      conversation.push({ role: 'assistant', content: JSON.stringify(answer) }, { role: 'user', content: `Corrija e responda o JSON inteiro de novo: ${problems}` });
    }
    if (usable) return usable;
    throw new PlanError('invalid_after_retry');
  }

  app.post('/coach', { schema: coachSchema, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { messages, currentPlan } = request.body;
    if (!app.llm.isConfigured) return { reply: FALLBACK_REPLY, plan: null, mode: 'form' };
    if (!(await spend(request.user.id, 1))) return reply.code(429).send({ error: 'ai_quota' });

    let interview;
    try {
      interview = await app.llm.json([{ role: 'system', content: INTERVIEW_PROMPT }, ...messages], { maxTokens: 900 });
    } catch (error) {
      request.log.warn({ err: error.message }, 'ai interview failed');
      return { reply: FALLBACK_REPLY, plan: null, mode: 'form' };
    }

    const profile = cleanProfile(interview.profile);
    const replyText = String(interview.reply ?? '').slice(0, 1200) || 'Me conta um pouco mais.';
    if (!interview.ready) return { reply: replyText, profile, plan: null, mode: 'chat' };

    // Building the plan is the expensive call; it only happens once the interview is complete.
    if (!(await spend(request.user.id, 1))) return reply.code(429).send({ error: 'ai_quota' });
    try {
      const { plan, notes } = await buildPlan({ profile, messages, currentPlan });
      return { reply: replyText, notes, profile, plan, source: 'ai', mode: 'chat' };
    } catch (error) {
      request.log.warn({ err: error.message }, 'ai plan failed, using rules');
      return {
        reply: `${replyText} (Montei pelo método padrão, a IA não conseguiu agora.)`,
        profile,
        plan: validatePlan(generatePlan(profile)),
        source: 'rules',
        mode: 'chat',
      };
    }
  });
}
