import Anthropic from '@anthropic-ai/sdk';
import { RunError } from '../run-service';
import { validateJsonSchema } from '../testing/json-schema';

/**
 * AI providers. Configured only through environment variables, so the key never reaches the
 * browser or the database.
 */
export interface AiConfig {
  provider: 'anthropic' | 'openai';
  apiKey: string;
  model: string;
  baseUrl?: string;
}
export interface AiPrompt {
  system: string;
  user: string;
  /** When set, the reply is an object matching this schema. */
  schema?: Record<string, unknown>;
  signal?: AbortSignal;
}

const MAX_TOKENS = 16_000;
const TIMEOUT_MS = 180_000;

export function getAiConfig(env: Record<string, string | undefined> = process.env): AiConfig | null {
  const provider = (env.APIFORGE_AI_PROVIDER || 'anthropic').toLowerCase();
  if (provider !== 'anthropic' && provider !== 'openai') return null;
  const apiKey = env.APIFORGE_AI_API_KEY || (provider === 'anthropic' ? env.ANTHROPIC_API_KEY : '') || '';
  const baseUrl = env.APIFORGE_AI_BASE_URL?.replace(/\/+$/, '') || undefined;
  const model = env.APIFORGE_AI_MODEL || (provider === 'anthropic' ? 'claude-opus-5-6' : '');
  // Local OpenAI-compatible servers often need no key, but always a URL and a model.
  const ready = provider === 'anthropic' ? !!apiKey : !!model && !!(apiKey || baseUrl);
  return ready ? { provider, apiKey, model, baseUrl } : null;
}

const fail = (message: string, status = 502, code = 'AI_ERROR') => new RunError(message, status, code);

async function askAnthropic(config: AiConfig, prompt: AiPrompt): Promise<string> {
  const client = new Anthropic({ apiKey: config.apiKey, authToken: null, baseURL: config.baseUrl, timeout: TIMEOUT_MS, maxRetries: 2 });
  // These options are rejected by older models.
  const current = /(fable|opus|sonnet)-5/.test(config.model);
  try {
    const response = await client.beta.messages.create(
      {
        model: config.model,
        max_tokens: MAX_TOKENS,
        system: prompt.system,
        messages: [{ role: 'user', content: prompt.user }],
        ...(current || prompt.schema
          ? { output_config: { ...(current ? { effort: 'medium' as const } : {}), ...(prompt.schema ? { format: { type: 'json_schema' as const, schema: prompt.schema } } : {}) } }
          : {}),
        ...(current ? { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const } : {}),
      },
      { signal: prompt.signal }
    );
    if (response.stop_reason === 'refusal') throw fail('The AI provider declined this request.', 422, 'AI_REFUSED');
    if (response.stop_reason === 'max_tokens') throw fail('The AI reply was cut off. Try a smaller request.', 502);
    if (response.stop_reason === 'schema_enforcement_failed') throw fail('The AI reply did not have the expected structure. Try again.', 502);
    return response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  } catch (err) {
    if (err instanceof RunError) throw err;
    if (err instanceof Anthropic.AuthenticationError) throw fail('The AI provider rejected the API key. Check APIFORGE_AI_API_KEY.');
    if (err instanceof Anthropic.RateLimitError) throw fail('The AI provider rate limit was reached. Try again shortly.', 429);
    if (err instanceof Anthropic.APIConnectionError) throw fail('Could not reach the AI provider.');
    if (err instanceof Anthropic.APIError) throw fail(`AI provider error (${err.status}): ${err.message.slice(0, 300)}`);
    throw err;
  }
}

async function askOpenAiCompatible(config: AiConfig, prompt: AiPrompt): Promise<string> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${config.baseUrl || 'https://api.openai.com/v1'}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}) },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: 'system', content: prompt.schema ? `${prompt.system}\n\nReply with one JSON object matching this JSON Schema and nothing else:\n${JSON.stringify(prompt.schema)}` : prompt.system },
          { role: 'user', content: prompt.user },
        ],
        ...(prompt.schema ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: prompt.signal ? AbortSignal.any([prompt.signal, timeout]) : timeout,
    });
  } catch {
    throw fail('Could not reach the AI provider.');
  }
  if (res.status === 401 || res.status === 403) throw fail('The AI provider rejected the API key. Check APIFORGE_AI_API_KEY.');
  if (res.status === 429) throw fail('The AI provider rate limit was reached. Try again shortly.', 429);
  const json: any = await res.json().catch(() => null);
  if (!res.ok) throw fail(`AI provider error (${res.status}): ${String(json?.error?.message ?? 'no details').slice(0, 300)}`);
  const choice = json?.choices?.[0];
  if (choice?.finish_reason === 'length') throw fail('The AI reply was cut off. Try a smaller request.');
  if (typeof choice?.message?.content !== 'string') throw fail('The AI provider returned an unexpected reply.');
  return choice.message.content;
}

export async function askAi(prompt: AiPrompt): Promise<any> {
  const config = getAiConfig();
  if (!config) throw new RunError('The AI assistant is not configured. Set APIFORGE_AI_PROVIDER and APIFORGE_AI_API_KEY on the server.', 503, 'AI_NOT_CONFIGURED');
  const text = await (config.provider === 'anthropic' ? askAnthropic : askOpenAiCompatible)(config, prompt);
  if (!prompt.schema) return text;
  let value: unknown;
  try {
    value = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    throw fail('The AI reply was not valid JSON. Try again.');
  }
  const { valid, errors } = validateJsonSchema(prompt.schema, value);
  if (!valid) throw fail(`The AI reply did not have the expected structure: ${errors[0]}`);
  return value;
}
