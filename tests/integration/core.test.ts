import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { app, call, newWorkspace, sse, target } from './helpers';

const db = new PrismaClient({ datasourceUrl: inject('databaseUrl') });
let workspaceId = '';
beforeAll(async () => {
  workspaceId = await newWorkspace('core');
});
afterAll(async () => {
  await db.workspace.delete({ where: { id: workspaceId } });
  await db.$disconnect();
});

describe('request guard', () => {
  it('blocks cross-site calls that would otherwise skip CORS preflight', async () => {
    const res = await call('POST', '/api/execute', JSON.stringify({ url: target }), { 'content-type': 'text/plain', origin: 'http://evil.example' });
    expect(res.status).toBe(403);
  });
  it('rejects sandboxed-iframe origins', async () => {
    expect((await call('GET', '/api/workspaces', undefined, { origin: 'null' })).status).toBe(403);
  });
  it('sends security headers', async () => {
    const res = await call('GET', '/');
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });
});

it('encrypts credential headers and query values of saved requests', async () => {
  const collection = (await call('POST', '/api/collections', { workspaceId, name: 'Secrets' })).json;
  const row = (key: string, value: string) => ({ key, value, enabled: true });
  const headers = [row('Authorization', 'Bearer literal-secret'), row('X-API-Key', '{{key}}'), row('Accept', 'text/plain')];
  const saved = (await call('POST', '/api/requests', { collectionId: collection.id, name: 'r', method: 'GET', url: target, headers, queryParams: [row('access_token', 'q-secret')] })).json;
  const raw = await db.apiRequest.findUniqueOrThrow({ where: { id: saved.id } });
  expect(JSON.stringify(raw)).not.toMatch(/literal-secret|q-secret/);
  expect(raw.headers).toMatchObject([{ value: expect.stringMatching(/^enc:v1:/) }, { value: '{{key}}' }, { value: 'text/plain' }]);
  expect((await call('GET', `/api/requests?id=${saved.id}`)).json.headers).toEqual(headers);
  const listed = (await call('GET', `/api/collections?workspaceId=${workspaceId}`)).json;
  expect(listed.flatMap((c: any) => c.requests ?? []).find((r: any) => r.id === saved.id).headers).toEqual(headers);
});

describe('execute', () => {
  it('sends the request, returns the exact response text and records history', async () => {
    const res = await call('POST', '/api/execute', { workspaceId, name: 'Echo', method: 'POST', url: `${target}/echo`, queryParams: [{ key: 'q', value: 'a b', enabled: true }], bodyType: 'json', body: '{"id": 12345678901234567890}' });
    expect(res.json).toMatchObject({ statusCode: 200, status: 'PASSED' });
    const echoed = JSON.parse(res.json.responseText);
    expect(echoed.query).toEqual({ q: 'a b' });
    expect(echoed.body).toContain('12345678901234567890'); // not rounded by a JSON round trip
    const history = await call('GET', `/api/request-history?workspaceId=${workspaceId}`);
    expect(history.json[0]).toMatchObject({ name: 'Echo', method: 'POST', statusCode: 200 });
  });
  it('works before any workspace has been created by the UI', async () => {
    const before = (await call('GET', '/api/request-history')).json.length;
    await call('POST', '/api/execute', { url: `${target}/default-ws` });
    expect((await call('GET', '/api/request-history')).json.length).toBeGreaterThan(Math.min(before, 99));
  });
  it('contains the sandbox escape that gave code execution in the original app', async () => {
    const res = await call('POST', '/api/execute', { workspaceId, url: target, preScript: 'const p = pm.test.constructor("return process")(); console.log("ESCAPED", p.pid)' });
    expect(res.text).not.toContain('ESCAPED');
    expect(res.json.status).toBe('FAILED');
  });
  it('blocks cloud metadata, directly and through a redirect', async () => {
    for (const url of ['http://169.254.169.254/latest/meta-data/', `${target}/to-metadata`, 'http://[::ffff:169.254.169.254]/']) {
      const { json } = await call('POST', '/api/execute', { workspaceId, url });
      expect(json.error).toMatch(/Blocked/);
      expect(json.status).toBe('FAILED');
    }
  });
  it('returns 400, not a stack trace, for malformed input', async () => {
    expect(await call('POST', '/api/execute', '{oops')).toMatchObject({ status: 400, json: { error: 'Request body is not valid JSON' } });
    expect((await call('POST', '/api/execute', {})).status).toBe(400);
  });
});

describe('secrets and environments', () => {
  it('encrypts credentials in the database and still uses them', async () => {
    const env = (await call('POST', '/api/environments', { workspaceId, name: 'E', variables: [{ key: 'pw', value: 'hunter2-plaintext', isSecret: true }] })).json;
    const col = (await call('POST', '/api/collections', { workspaceId, name: 'C' })).json;
    const saved = (await call('POST', '/api/requests', { collectionId: col.id, name: 'R', url: `${target}/echo`, auth: { type: 'bearer', token: 'plain-bearer-token' } })).json;

    const raw = await db.environmentVariable.findFirstOrThrow({ where: { environmentId: env.id } });
    expect(raw.value).toMatch(/^enc:v1:/);
    const rawReq = await db.apiRequest.findUniqueOrThrow({ where: { id: saved.id } });
    expect(JSON.stringify(rawReq.auth)).not.toContain('plain-bearer-token');

    const res = await call('POST', '/api/execute', { workspaceId, environmentId: env.id, url: `${target}/echo`, headers: [{ key: 'X-Pw', value: '{{pw}}', enabled: true }], auth: { type: 'bearer', token: 'plain-bearer-token' } });
    const echoed = JSON.parse(res.json.responseText);
    expect(echoed.headers['x-pw']).toBe('hunter2-plaintext');
    const history = JSON.stringify(await db.requestHistory.findMany({ where: { workspaceId } }));
    expect(history).not.toContain('hunter2-plaintext');
    expect(history).not.toContain('plain-bearer-token');
  });
  it('requires confirmation for state-changing requests in production', async () => {
    const env = (await call('POST', '/api/environments', { workspaceId, name: 'Prod', isProduction: true })).json;
    const req = { workspaceId, environmentId: env.id, method: 'DELETE', url: `${target}/x` };
    expect(await call('POST', '/api/execute', req)).toMatchObject({ status: 412, json: { code: 'PRODUCTION_CONFIRMATION_REQUIRED' } });
    expect((await call('POST', '/api/execute', { ...req, confirmProduction: true })).json.statusCode).toBe(200);
    expect((await call('POST', '/api/execute', { ...req, method: 'GET' })).json.statusCode).toBe(200);
  });
});

describe('runner', () => {
  it('chains tokens, streams progress, reports failures and masks stored secrets', async () => {
    const col = (await call('POST', '/api/collections', { workspaceId, name: 'Flow' })).json;
    const add = (name: string, path: string, extra: object = {}) => call('POST', '/api/requests', { collectionId: col.id, name, url: target + path, ...extra });
    await add('login', '/login', { order: 1 });
    await add('me', '/me', { order: 2, auth: { type: 'bearer', token: '{{token}}' }, assertions: [{ type: 'status', operator: 'equals', expected: '200' }] });
    await add('broken test', '/echo', { order: 3, postScript: 'pm.test("fails", () => { undefinedFn(); });' });

    const { status, events } = await sse('/api/runner/stream', { workspaceId, collectionId: col.id });
    expect(status).toBe(200);
    expect(events.filter((e) => e.event === 'step_result').map((e) => e.data.result.status)).toEqual(['PASSED', 'PASSED', 'FAILED']);

    const run = await db.testRun.findFirstOrThrow({ where: { workspaceId }, include: { results: true }, orderBy: { createdAt: 'desc' } });
    expect(run).toMatchObject({ status: 'FAILED', passedTests: 2, failedTests: 1 });
    expect(JSON.stringify(run)).not.toContain('secret-token-value-123456');
  });
  it('uses secrets in requests but never streams, returns or stores them', async () => {
    const env = (await call('POST', '/api/environments', { workspaceId, name: 'Vault', variables: [{ key: 'sid', value: 'flagged-value-1', isSecret: true }, { key: 'region', value: 'eu-1' }] })).json;
    const col = (await call('POST', '/api/collections', { workspaceId, name: 'Vault' })).json;
    await call('POST', '/api/requests', { collectionId: col.id, name: 'login', url: `${target}/login`, order: 1, postScript: 'pm.environment.set("adminToken", pm.response.json().access_token);' });
    await call('POST', '/api/requests', {
      collectionId: col.id, name: 'me', url: `${target}/me?s={{sid}}`, order: 2, auth: { type: 'bearer', token: '{{adminToken}}' }, assertions: [{ type: 'status', operator: 'equals', expected: '200' }],
    });
    const body = { workspaceId, collectionId: col.id, environmentId: env.id };
    const [streamed, direct] = await Promise.all([sse('/api/runner/stream', body), call('POST', '/api/runner', body)]);
    const done = streamed.events.find((e) => e.event === 'done')!.data;
    // Passing proves that the real token was sent.
    for (const r of [done, direct.json]) {
      expect(r.testRun).toMatchObject({ passedTests: 2, failedTests: 0 });
      expect(r.vault).toMatchObject({ adminToken: '[REDACTED]', sid: '[REDACTED]', region: 'eu-1' });
    }
    expect(streamed.events.filter((e) => e.event === 'step_result')).toHaveLength(2);
    const stored = await db.testRun.findMany({ where: { collectionId: col.id }, include: { results: true } });
    for (const seen of [streamed.events, direct.json, stored]) expect(JSON.stringify(seen)).not.toMatch(/secret-token-value-123456|flagged-value-1/);
  });
  it('runs a data-driven suite selected by id only', async () => {
    const col = (await call('POST', '/api/collections', { workspaceId, name: 'Data' })).json;
    const r = (await call('POST', '/api/requests', { collectionId: col.id, name: 'row', url: `${target}/users/{{id}}` })).json;
    const suite = (await call('POST', '/api/test-suites', { workspaceId, name: 'S', requestIds: [r.id] })).json;
    const res = await call('POST', '/api/runner', { workspaceId, suiteId: suite.id, datasetRows: [{ id: 1 }, { id: 2 }] });
    expect(res.status).toBe(200);
    const results = await db.testResult.findMany({ where: { testRun: { suiteId: suite.id } }, orderBy: { createdAt: 'asc' } });
    expect(results.map((x) => new URL(x.url).pathname).sort()).toEqual(['/users/1', '/users/2']);
  });
  it('answers 404 / 400 for missing input', async () => {
    expect((await call('POST', '/api/runner', { workspaceId, suiteId: 'nope' })).status).toBe(404);
    expect((await call('POST', '/api/runner', { workspaceId })).status).toBe(400);
  });
});

describe('mock server and comparator', () => {
  it('serves dynamic mock routes', async () => {
    const mock = await call('POST', '/api/mock-server', { workspaceId, name: 'M', path: `/it-${workspaceId}/:id`, method: 'GET', statusCode: 201, responseBody: '{"id":"{{params.id}}"}' });
    expect(mock.status).toBeLessThan(300);
    const res = await fetch(`${app}/api/mock/it-${workspaceId}/42`);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: '42' });
  });
  it('compares two collections live', async () => {
    const [a, b] = await Promise.all(['A', 'B'].map(async (name) => (await call('POST', '/api/collections', { workspaceId, name })).json));
    await call('POST', '/api/requests', { collectionId: a.id, name: 'Same', url: `${target}/error` });
    await call('POST', '/api/requests', { collectionId: b.id, name: 'Same', url: `${target}/error` });
    const res = await call('POST', '/api/comparator', { workspaceId, baselineCollectionId: a.id, targetCollectionIds: [b.id] });
    expect(res.status).toBe(200);
    expect(res.text).toContain('500');
  });
});
