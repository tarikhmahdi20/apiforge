import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ prisma: {} }));
import { askAi, getAiConfig } from '@/lib/ai/provider';
import { createSseParser } from '@/lib/realtime';

let reply: { status?: number; body: any };
let seen: any;
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    seen = { url: req.url, headers: req.headers, body: JSON.parse(raw) };
    res.writeHead(reply.status ?? 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(reply.body));
  });
});
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  vi.stubEnv('APIFORGE_AI_PROVIDER', 'anthropic');
  vi.stubEnv('APIFORGE_AI_API_KEY', 'k');
  vi.stubEnv('APIFORGE_AI_MODEL', '');
  vi.stubEnv('APIFORGE_AI_BASE_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
});
afterAll(() => {
  vi.unstubAllEnvs();
  server.close();
});
const message = (text: string, stop_reason = 'end_turn') => ({ body: { type: 'message', role: 'assistant', content: [{ type: 'text', text }], stop_reason, usage: {} } });
beforeEach(() => (reply = message('hi')));

const schema = { type: 'object', additionalProperties: false, required: ['a'], properties: { a: { type: 'integer' } } };

it('sends a well-formed request to the Anthropic Messages API', async () => {
  expect(await askAi({ system: 's', user: 'u' })).toBe('hi');
  expect(seen.url).toMatch(/^\/v1\/messages/);
  expect(seen.headers.authorization).toBe('Bearer k');
  expect(seen.headers['anthropic-beta']).toContain('server-side-fallback-2026-07-01');
  expect(seen.body).toMatchObject({ model: 'claude-opus-5-6', fallbacks: 'default', output_config: { effort: 'medium' } });
  for (const key of ['temperature', 'thinking', 'tool_choice']) expect(seen.body).not.toHaveProperty(key);
});
it('returns validated structured output', async () => {
  reply = message('{"a":1}');
  expect(await askAi({ system: 's', user: 'u', schema })).toEqual({ a: 1 });
  expect(seen.body.output_config.format).toEqual({ type: 'json_schema', schema });
  reply = message('{"a":"x"}');
  await expect(askAi({ system: 's', user: 'u', schema })).rejects.toThrow(/expected structure/);
});
it.each([['refusal', /declined/], ['max_tokens', /cut off/], ['schema_enforcement_failed', /structure/]])('handles stop reason %s', async (reason, error) => {
  reply = message('partial', reason);
  await expect(askAi({ system: 's', user: 'u' })).rejects.toThrow(error);
});
it('turns provider errors into safe messages', async () => {
  reply = { status: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'x' } } };
  await expect(askAi({ system: 's', user: 'u' })).rejects.toThrow(/rejected the API key/);
});
it('knows when it is not configured', () => {
  expect(getAiConfig({})).toBeNull();
  expect(getAiConfig({ APIFORGE_AI_PROVIDER: 'openai', APIFORGE_AI_API_KEY: 'k' })).toBeNull();
  expect(getAiConfig({ APIFORGE_AI_PROVIDER: 'openai', APIFORGE_AI_BASE_URL: 'http://localhost:11434/v1/', APIFORGE_AI_MODEL: 'm' })).toMatchObject({ baseUrl: 'http://localhost:11434/v1' });
});
it('parses event streams split at any byte', () => {
  const text = ': c\r\nid: 7\r\nevent: a\r\ndata: 1\r\ndata:2\r\n\r\ndata: x\n\n';
  for (let cut = 0; cut <= text.length; cut++) {
    const events: any[] = [];
    const parse = createSseParser((e) => events.push(e));
    parse(text.slice(0, cut));
    parse(text.slice(cut));
    expect(events).toEqual([{ event: 'a', data: '1\n2', id: '7' }, { event: 'message', data: 'x', id: '7' }]);
  }
});
