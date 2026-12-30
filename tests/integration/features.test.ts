import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { app, call, newWorkspace, sse, target } from './helpers';

const db = new PrismaClient({ datasourceUrl: inject('databaseUrl') });
let workspaceId = '';
let collectionId = '';
const addRequest = async (name: string, path: string, extra: object = {}) => (await call('POST', '/api/requests', { collectionId, name, url: target + path, ...extra })).json.id as string;
beforeAll(async () => {
  workspaceId = await newWorkspace('features');
  collectionId = (await call('POST', '/api/collections', { workspaceId, name: 'F' })).json.id;
});
afterAll(async () => {
  await db.workspace.delete({ where: { id: workspaceId } });
  await db.$disconnect();
});

describe('performance', () => {
  it('runs, streams points, stores the result and allows one test at a time', async () => {
    const id = await addRequest('perf', '/perf');
    const body = { workspaceId, requestIds: [id], config: { vus: 3, durationSec: 2, rampSec: 0, maxRps: 100, thresholds: { p95Ms: 2000, errorRate: 1 } } };
    const first = sse('/api/performance', body);
    await new Promise((r) => setTimeout(r, 500));
    expect((await call('POST', '/api/performance', body)).status).toBe(409);
    const { events } = await first;
    expect(events[0].event).toBe('start');
    expect(events.some((e) => e.event === 'point')).toBe(true);
    const run = events.at(-1)!;
    expect(run).toMatchObject({ event: 'done', data: { type: 'PERFORMANCE', status: 'COMPLETED', failedTests: 0 } });
    expect(run.data.summary.result.requests).toBeGreaterThan(100);
    expect((await call('GET', `/api/performance?workspaceId=${workspaceId}`)).json).toHaveLength(1);
  });
  it('requires the user to confirm external hosts and production', async () => {
    const id = (await call('POST', '/api/requests', { collectionId, name: 'ext', url: 'https://api.example.com/x' })).json.id;
    expect(await call('POST', '/api/performance', { workspaceId, requestIds: [id] })).toMatchObject({ status: 412, json: { code: 'TARGET_CONFIRMATION_REQUIRED', hosts: ['api.example.com'] } });
    const prod = (await call('POST', '/api/environments', { workspaceId, name: 'P', isProduction: true })).json.id;
    expect(await call('POST', '/api/performance', { workspaceId, requestIds: [await addRequest('g', '/x')], environmentId: prod })).toMatchObject({ status: 412, json: { code: 'PRODUCTION_CONFIRMATION_REQUIRED' } });
  });
});

describe('API contracts', () => {
  const spec = (type: string) => ({ openapi: '3.0.0', info: { title: 'T', version: type }, paths: { '/thing': { get: { responses: { 200: { content: { 'application/json': { schema: { type: 'object', required: ['method'], properties: { method: { type } } } } } } } } } } });
  it('stores versions, diffs them, and validates runs against one', async () => {
    const [good, bad] = [await call('POST', '/api/specs', { workspaceId, content: JSON.stringify(spec('string')) }), await call('POST', '/api/specs', { workspaceId, content: spec('integer') })];
    expect([good.status, bad.status]).toEqual([201, 201]);
    expect((await call('POST', '/api/specs', { workspaceId, content: spec('string') })).status).toBe(409);
    expect((await call('POST', '/api/specs', { workspaceId, content: 'a: [' })).status).toBe(400);
    expect((await call('POST', '/api/specs/diff', { beforeId: good.json.id, afterId: bad.json.id })).json).toMatchObject({ compatible: false, summary: { breaking: 1 } });

    const id = await addRequest('thing', '/thing');
    const status = async (contractSpecId: string) => (await sse('/api/runner/stream', { workspaceId, requestIds: [id], contractSpecId })).events.find((e) => e.event === 'step_result')!.data.result;
    expect(await status(good.json.id)).toMatchObject({ status: 'PASSED' });
    const failed = await status(bad.json.id);
    expect(failed.status).toBe('FAILED');
    expect(failed.assertions[0].message).toMatch(/Contract violation.*must be integer/);
  });
});

describe('realtime', () => {
  const open = async (body: object) => {
    const res = await fetch(`${app}/api/realtime`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    const next = async (): Promise<{ event: string; data: any }> => {
      while (!buffer.includes('\n\n')) {
        const { value, done } = await reader.read();
        if (done) return { event: 'end', data: null };
        buffer += value;
      }
      const i = buffer.indexOf('\n\n');
      const block = buffer.slice(0, i);
      buffer = buffer.slice(i + 2);
      return { event: /^event: (.*)$/m.exec(block)![1], data: JSON.parse(/^data: (.*)$/m.exec(block)![1]) };
    };
    return { status: res.status, next, cancel: () => reader.cancel() };
  };
  it('talks to a WebSocket with custom headers', async () => {
    const ws = await open({ protocol: 'websocket', url: target.replace('http', 'ws'), headers: [{ key: 'Authorization', value: 'Bearer x' }] });
    const { data } = await ws.next();
    expect((await ws.next()).data.data).toBe('auth:Bearer x');
    await call('POST', `/api/realtime/${data.id}`, { data: 'hello' });
    expect((await ws.next()).data).toMatchObject({ data: 'hello', binary: false });
    await call('POST', `/api/realtime/${data.id}`, { data: 'bye' });
    expect(await ws.next()).toEqual({ event: 'close', data: { code: 4001, reason: 'done' } });
    expect((await call('POST', `/api/realtime/${data.id}`, { data: 'x' })).status).toBe(410);
  });
  it('reads server-sent events and explains a non-stream reply', async () => {
    const { events } = await sse('/api/realtime', { protocol: 'sse', url: `${target}/events` });
    expect(events.filter((e) => e.event === 'message').map((e) => [e.data.event, e.data.data])).toEqual([['tick', 'one'], ['message', 'two\nlines']]);
    const bad = await sse('/api/realtime', { protocol: 'sse', url: `${target}/echo` });
    expect(bad.events[0]).toMatchObject({ event: 'failure', data: { error: expect.stringContaining('application/json') } });
  });
  it('applies the network policy', async () => {
    expect((await call('POST', '/api/realtime', { protocol: 'websocket', url: 'ws://169.254.169.254/' })).status).toBe(400);
  });
});

describe('AI assistant', () => {
  it('reports status without the key', async () => {
    const res = await call('GET', '/api/ai');
    expect(res.json).toEqual({ configured: true, provider: 'openai', model: 'stub' });
  });
  it('masks credentials before they leave the server', async () => {
    const env = (await call('POST', '/api/environments', { workspaceId, name: 'S', variables: [{ key: 'k', value: 'my-secret-value', isSecret: true }] })).json.id;
    const res = await call('POST', '/api/ai', { action: 'explain', environmentId: env, prompt: 'why my-secret-value?', context: { request: { headers: [{ key: 'Authorization', value: 'Bearer abcdefghijk' }] }, response: { body: 'x my-secret-value y' } } });
    expect(res.status).toBe(200);
    expect(res.json.text).toContain('[REDACTED]');
    expect(res.json.text).not.toMatch(/my-secret-value|abcdefghijk/);
  });
  it('tries generated tests on the captured response', async () => {
    const res = await call('POST', '/api/ai', { action: 'tests', context: { response: { statusCode: 200, body: { a: 1 } } } });
    expect(res.json.check).toMatchObject([{ name: 'status', passed: true }, { name: 'bad', passed: false }]);
  });
  it('rejects unknown actions and missing context', async () => {
    expect((await call('POST', '/api/ai', { action: 'x' })).status).toBe(400);
    expect((await call('POST', '/api/ai', { action: 'explain' })).status).toBe(400);
  });
});

describe('import', () => {
  it('imports an environment file and encrypts it', async () => {
    const res = await call('POST', '/api/environments/import', { workspaceId, name: 'dotenv', content: 'API_KEY=plain-value-1' });
    expect(res.status).toBe(201);
    expect((await db.environmentVariable.findFirstOrThrow({ where: { environmentId: res.json.id } })).value).toMatch(/^enc:v1:/);
    expect((await call('POST', '/api/environments/import', { workspaceId, content: '???' })).status).toBe(400);
  });
  it('returns warnings with an imported collection', async () => {
    const res = await call('POST', '/api/collections/import', { workspaceId, content: '### a\nGET http://x.test/a\n\n< ./f.json\n' });
    expect(res.json).toMatchObject({ detectedFormat: 'http', importedCount: 1, warnings: [expect.stringContaining('file')] });
  });
});
