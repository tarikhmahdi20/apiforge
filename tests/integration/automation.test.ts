import { beforeAll, describe, expect, inject, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { exportToApiForgeJson } from '@/lib/collection-exporter';
import { call, newWorkspace, target } from './helpers';

const db = new PrismaClient({ datasourceUrl: inject('databaseUrl') });
let workspaceId = '';
const collection = async (name: string, extra: object = {}) => {
  const id = (await call('POST', '/api/collections', { workspaceId, name })).json.id as string;
  if (Object.keys(extra).length) expect((await call('PUT', `/api/collections/${id}`, extra)).status).toBe(200);
  return id;
};
const request = async (collectionId: string, name: string, path: string, extra: object = {}) => (await call('POST', '/api/requests', { collectionId, name, url: target + path, ...extra })).json.id as string;
const run = async (body: object) => (await call('POST', '/api/runner', { workspaceId, ...body })).json.testRun;
const environment = async (name: string, variables: object[], extra: object = {}) => (await call('POST', '/api/environments', { workspaceId, name, variables, ...extra })).json.id as string;
const TOKEN = 'secret-token-value-123456';
beforeAll(async () => {
  workspaceId = await newWorkspace('automation');
});

describe('sessions, retries and extraction', () => {
  it('keeps cookies between steps unless switched off', async () => {
    const c = await collection('session');
    await request(c, 'login', '/session/login');
    await request(c, 'me', '/session/me');
    expect(await run({ collectionId: c })).toMatchObject({ status: 'COMPLETED', passedTests: 2 });
    expect(await run({ collectionId: c, keepCookies: false })).toMatchObject({ passedTests: 1, failedTests: 1 });
  });
  it('retries until the checks pass and records the attempts', async () => {
    const c = await collection('retry');
    const retry = { attempts: 5, delayMs: 5, until: 'passed' };
    await request(c, 'job', `/eventually?key=${workspaceId}-a`, { settings: { retry }, assertions: [{ type: 'jsonpath', path: '$.state', operator: 'equals', expected: 'done' }] });
    await request(c, 'gives up', `/eventually?key=${workspaceId}-b`, { settings: { retry: { attempts: 2, delayMs: 5, until: 'error' } } });
    const { results } = await run({ collectionId: c });
    expect(results.find((r: any) => r.requestName === 'job')).toMatchObject({ status: 'PASSED', responseData: { attempts: 3 } });
    expect(results.find((r: any) => r.requestName === 'gives up')).toMatchObject({ status: 'FAILED', responseData: { attempts: 2 } });
  });
  it('extracts values for later steps, and fails when there is nothing to extract', async () => {
    const c = await collection('extract');
    await request(c, 'login', '/login', { settings: { extract: [{ name: 'jwt', from: 'jsonpath', path: '$.access_token' }] } });
    await request(c, 'me', '/me', { auth: { type: 'bearer', token: '{{jwt}}' } });
    const ok = await run({ collectionId: c });
    expect(ok.status).toBe('COMPLETED');
    expect(JSON.stringify(ok)).not.toContain(TOKEN);
    const bad = await collection('extract bad');
    await request(bad, 'login', '/login', { settings: { extract: [{ name: 'x', from: 'header', path: 'x-missing' }] } });
    expect((await run({ collectionId: bad })).results[0].status).toBe('FAILED');
  });
});

it('inherits auth and scripts from the collection and folder, in runs and in the tester', async () => {
  const c = await collection('inherit', { auth: { type: 'bearer', token: TOKEN }, preScript: 'pm.variables.set("order", "c")' });
  const folderId = (await call('POST', '/api/collections/folders', { collectionId: c, name: 'f' })).json.id;
  await call('PUT', '/api/collections/folders', { id: folderId, preScript: 'pm.variables.set("order", pm.variables.get("order") + "f")' });
  const extra = { folderId, auth: { type: 'inherit' }, headers: [{ key: 'X-Order', value: '{{order}}', enabled: true }] };
  await request(c, 'me', '/me', extra);
  await request(c, 'echo', '/echo', { ...extra, assertions: [{ type: 'jsonpath', path: '$.headers["x-order"]', operator: 'equals', expected: 'cf' }] });
  await request(c, 'public', '/me', { folderId, auth: { type: 'none' }, assertions: [{ type: 'status', operator: 'equals', expected: '401' }] });
  const result = await run({ collectionId: c });
  expect(result.results.map((r: any) => [r.requestName, r.status])).toEqual(expect.arrayContaining([['me', 'PASSED'], ['echo', 'PASSED'], ['public', 'PASSED']]));
  expect((await call('POST', '/api/execute', { workspaceId, collectionId: c, folderId, url: `${target}/me`, auth: { type: 'inherit' } })).json.statusCode).toBe(200);
  expect(JSON.stringify(await db.collection.findUnique({ where: { id: c } }))).not.toContain(TOKEN);
});

it('keeps auth that a cURL command cannot show when the command is edited', async () => {
  const c = await collection('curl edit');
  const save = async (auth: object, curl: string) => {
    const id = await request(c, 'x', '/a', { auth });
    return (await call('PUT', '/api/requests', { id, curl })).json.auth;
  };
  const plain = `curl ${target}/b`;
  expect(await save({ type: 'inherit' }, plain)).toEqual({ type: 'inherit' });
  expect(await save({ type: 'jwt', secret: 's' }, plain)).toMatchObject({ type: 'jwt', secret: 's' });
  expect(await save({ type: 'bearer', token: 'old' }, plain)).toEqual({ type: 'none' });
  expect(await save({ type: 'inherit' }, `${plain} -H 'Authorization: Bearer new'`)).toMatchObject({ type: 'bearer', token: 'new' });
});

it('stores a new request order and refuses a stale one', async () => {
  const c = await collection('order');
  const ids = [await request(c, 'a', '/a'), await request(c, 'b', '/b'), await request(c, 'c', '/c')];
  const wanted = [ids[2], ids[0], ids[1]];
  expect((await call('PUT', `/api/collections/${c}/order`, { requestIds: wanted })).status).toBe(200);
  expect((await call('GET', `/api/collections/${c}`)).json.requests.map((r: any) => r.id)).toEqual(wanted);
  for (const requestIds of [ids.slice(1), [ids[0], ids[0], ids[1]], 'x']) expect((await call('PUT', `/api/collections/${c}/order`, { requestIds })).status).toBe(409);
});

it('compares two runs and finds flaky requests', async () => {
  const c = await collection('compare');
  const id = await request(c, 'step', '/a');
  const runs = [];
  for (const path of ['/a', '/error', '/a']) {
    await call('PUT', '/api/requests', { id, url: target + path });
    runs.push((await run({ collectionId: c })).id);
  }
  expect((await call('GET', `/api/runs/compare?before=${runs[0]}&after=${runs[1]}`)).json).toMatchObject({ summary: { 'new-failure': 1 }, steps: [{ after: { reason: expect.stringContaining('500') } }] });
  expect((await call('GET', `/api/runs/flaky?workspaceId=${workspaceId}`)).json.flaky).toEqual(expect.arrayContaining([expect.objectContaining({ apiRequestId: id, flips: 2, history: ['PASSED', 'FAILED', 'PASSED'] })]));
  expect((await call('GET', `/api/runs/compare?before=${runs[0]}&after=nope`)).status).toBe(404);
  expect((await call('GET', `/api/runs?workspaceId=${workspaceId}`)).json[0]).not.toHaveProperty('results');
});

it('generates tests from a specification and measures coverage', async () => {
  const document = {
    openapi: '3.0.3', info: { title: 'Gen', version: '1' }, servers: [{ url: target }], components: { securitySchemes: { b: { type: 'http', scheme: 'bearer' } } },
    paths: { '/me': { get: { security: [{ b: [] }], responses: { 200: { description: 'ok' }, 401: { description: 'no' } } } }, '/never': { get: { responses: { 200: { description: 'ok' } } } } },
  };
  const spec = (await call('POST', '/api/specs', { workspaceId, name: 'Gen', content: JSON.stringify(document) })).json;
  const specId = spec.id ?? spec.spec?.id;
  expect(specId).toBeTruthy();
  const preview = (await call('POST', '/api/specs/generate', { specId, operations: ['GET /me'], preview: true })).json;
  expect(preview.cases.map((c: any) => c.kind)).toEqual(['valid', 'auth']);
  const made = await call('POST', '/api/specs/generate', { specId, operations: ['GET /me'] });
  expect(made).toMatchObject({ status: 201, json: { count: 2 } });
  const result = await run({ collectionId: made.json.collectionId, environmentId: made.json.environmentId, initialVariables: { baseUrl: target }, forceToken: undefined });
  expect(result.results.map((r: any) => r.statusCode)).toEqual([401, 401]);
  const coverage = (await call('GET', `/api/specs/coverage?specId=${specId}&runId=${result.id}`)).json;
  expect(coverage).toMatchObject({ calls: 2, summary: { operations: 2, coveredOperations: 1, responses: 3, coveredResponses: 1 } });
});

describe('permission tests', () => {
  it('checks every identity and reports a leak', async () => {
    const c = await collection('perm', { auth: { type: 'bearer', token: '{{who}}' } });
    const [me, open, absent] = [await request(c, 'me', '/me', { auth: { type: 'inherit' } }), await request(c, 'open', '/echo', { auth: { type: 'inherit' }, headers: [{ key: 'X-Api-Key', value: 'k', enabled: true }] }), await request(c, 'absent', '/absent', { auth: { type: 'inherit' } })];
    const identities = [{ id: 'admin', name: 'Admin', environmentId: await environment('admin', [{ key: 'who', value: TOKEN, isSecret: true }]) }, { id: 'guest', name: 'Guest', environmentId: await environment('guest', [{ key: 'who', value: 'wrong' }]) }, { id: 'anon', name: 'Nobody', anonymous: true }];
    const allow = { admin: 'allow' };
    const plan = await call('POST', '/api/permission-plans', { workspaceId, name: 'Roles', requestIds: [me, open, absent], identities, expected: { [me]: allow, [open]: allow } });
    expect(plan.status).toBe(201);
    const result = (await call('POST', '/api/permission-plans/run', { id: plan.json.id })).json;
    expect(result).toMatchObject({ type: 'SECURITY', status: 'FAILED', totalTests: 9 });
    const status = Object.fromEntries(result.results.map((r: any) => [r.requestName, r.status]));
    expect(status).toMatchObject({ 'me as Admin': 'PASSED', 'me as Guest': 'PASSED', 'me as Nobody': 'PASSED', 'open as Admin': 'PASSED', 'open as Guest': 'FAILED', 'open as Nobody': 'FAILED' });
    const anonymous = result.results.find((r: any) => r.requestName === 'open as Nobody').responseData.body;
    expect(anonymous).not.toMatch(/authorization|x-api-key/i);
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });
  it('does not count a 404 for everyone as protection, and asks before changing production', async () => {
    const c = await collection('perm404');
    const id = await request(c, 'gone', '/status/404', { method: 'DELETE' });
    const make = async (environmentId: string | null) => (await call('POST', '/api/permission-plans', { workspaceId, name: 'x', requestIds: [id], identities: [{ id: 'a', name: 'A', environmentId }], expected: {} })).json.id;
    expect((await call('POST', '/api/permission-plans/run', { id: await make(null) })).json.results[0]).toMatchObject({ status: 'FAILED', assertions: [{ message: expect.stringContaining('Not proven') }] });
    const prod = await environment('prod', [], { isProduction: true });
    expect((await call('POST', '/api/permission-plans/run', { id: await make(prod) })).status).toBe(412);
  });
});

describe('schedules', () => {
  const hooks = async () => (await fetch(`${target}/webhook/${workspaceId}`)).json();
  it('validates, runs, alerts, hides the webhook and trims old runs', async () => {
    const c = await collection('sched');
    await request(c, 'bad', '/error');
    const base = { workspaceId, name: 'Nightly', cron: '0 3 * * *', collectionId: c };
    for (const wrong of [{ cron: 'x' }, { collectionId: null }, { name: '' }, { notifyOn: 'x' }]) expect((await call('POST', '/api/schedules', { ...base, ...wrong })).status).toBe(400);
    const saved = await call('POST', '/api/schedules', { ...base, webhookUrl: `${target}/webhook/${workspaceId}`, keepRuns: 2 });
    expect(saved).toMatchObject({ status: 201, json: { webhookHost: new URL(target).host } });
    expect(saved.text).not.toContain('/webhook/');
    const { id } = saved.json;
    expect(JSON.stringify(await db.schedule.findUnique({ where: { id } }))).not.toContain('/webhook/');
    for (let i = 0; i < 3; i++) expect((await call('POST', '/api/schedules/run', { id })).json).toMatchObject({ status: 'FAILED' });
    expect(await db.testRun.count({ where: { scheduleId: id } })).toBe(2);
    expect(await hooks()).toMatchObject([{ status: 'FAILED', failures: ['bad'], text: expect.stringContaining('Nightly') }, {}, {}]);
    await call('POST', '/api/schedules', { id, notifyOn: 'change' });
    await call('POST', '/api/schedules/run', { id });
    expect(await hooks()).toHaveLength(3);
    expect((await call('DELETE', `/api/schedules?id=${id}`)).status).toBe(200);
    expect(await db.testRun.count({ where: { collectionId: c } })).toBe(2);
    const orphan = (await call('POST', '/api/schedules', base)).json.id;
    await call('DELETE', `/api/collections/${c}`);
    expect((await call('POST', '/api/schedules', { id: orphan, enabled: false })).json).toMatchObject({ enabled: false, nextRunAt: null });
  });
  it('asks for the production confirmation when saving, and again for a new target', async () => {
    const [c, other] = [await collection('sp'), await collection('sp2')];
    for (const x of [c, other]) await request(x, 'del', '/x', { method: 'DELETE' });
    const environmentId = await environment('sprod', [], { isProduction: true });
    const body = { workspaceId, name: 'P', cron: '0 3 * * *', collectionId: c, environmentId };
    expect((await call('POST', '/api/schedules', body)).status).toBe(412);
    const { id } = (await call('POST', '/api/schedules', { ...body, confirmProduction: true })).json;
    expect((await call('POST', '/api/schedules', { id, name: 'Renamed' })).status).toBe(200);
    expect((await call('POST', '/api/schedules', { id, collectionId: other })).status).toBe(412);
  });
  it('is picked up by the server when due', async () => {
    const c = await collection('due');
    await request(c, 'ok', '/a');
    const { id } = (await call('POST', '/api/schedules', { workspaceId, name: 'Due', cron: '0 3 * * *', collectionId: c })).json;
    await db.schedule.update({ where: { id }, data: { nextRunAt: new Date(Date.now() - 1000) } });
    let row;
    for (let i = 0; i < 100 && !row?.lastRunAt; i++) {
      await new Promise((r) => setTimeout(r, 200));
      row = await db.schedule.findUnique({ where: { id } });
    }
    expect(row).toMatchObject({ lastStatus: 'COMPLETED' });
    expect(row!.nextRunAt!.getTime()).toBeGreaterThan(Date.now());
    expect(await db.testRun.count({ where: { scheduleId: id } })).toBe(1);
  }, 25_000);
});

it('round-trips inheritance and settings through export and import', async () => {
  const c = await collection('trip', { auth: { type: 'bearer', token: '{{t}}' }, preScript: 'pm.variables.set("a","1")' });
  await request(c, 'r', '/a', { auth: { type: 'inherit' }, settings: { retry: { attempts: 3, delayMs: 1, until: 'passed' } } });
  const content = exportToApiForgeJson((await call('GET', `/api/collections/${c}`)).json);
  const imported = await call('POST', '/api/collections/import', { workspaceId, format: 'apiforge', content });
  expect((await call('GET', `/api/collections/${imported.json.collection.id}`)).json).toMatchObject({ auth: { type: 'bearer', token: '{{t}}' }, preScript: 'pm.variables.set("a","1")', requests: [{ auth: { type: 'inherit' }, settings: { retry: { attempts: 3 } } }] });
});
