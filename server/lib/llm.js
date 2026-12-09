// Chat completions over any OpenAI-compatible API. Defaults to Groq's free tier; switching provider is
// a matter of AI_BASE_URL / AI_MODEL / the key, not code.
const DEFAULTS = {
  baseUrl: 'https://api.groq.com/openai/v1',
  model: 'openai/gpt-oss-120b',
};
// Stays below the function's max duration so a slow provider ends in the rules fallback, not a timeout.
const TIMEOUT_MS = 25_000;

export class LlmError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    // Some models wrap JSON in prose or code fences despite JSON mode.
    const match = String(text).match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]);
    throw new LlmError('invalid_json');
  }
}

export function createLlm({
  apiKey = process.env.GROQ_API_KEY ?? process.env.AI_API_KEY,
  baseUrl = process.env.AI_BASE_URL ?? DEFAULTS.baseUrl,
  model = process.env.AI_MODEL ?? DEFAULTS.model,
  fetchImpl = fetch,
} = {}) {
  return {
    isConfigured: Boolean(apiKey),

    /** Sends the conversation and returns the model's answer parsed as a JSON object. */
    async json(messages, { maxTokens = 1200 } = {}) {
      if (!apiKey) throw new LlmError('not_configured');
      const body = {
        model,
        messages,
        temperature: 0.4,
        max_tokens: maxTokens,
        response_format: { type: 'json_object' },
        // Reasoning models spend tokens thinking; "low" keeps answers fast and inside the free per-minute budget.
        ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
      };
      let response;
      try {
        response = await fetchImpl(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (error) {
        throw new LlmError(error.name === 'TimeoutError' ? 'timeout' : 'network');
      }
      if (!response.ok) throw new LlmError(`http_${response.status}`, response.status);
      const payload = await response.json();
      const content = payload.choices?.[0]?.message?.content;
      if (!content) throw new LlmError('empty_answer');
      return parseJson(content);
    },
  };
}
