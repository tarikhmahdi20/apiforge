import { beforeAll, describe, expect, it } from 'vitest';
import { app, call, newWorkspace, target } from './helpers';

let workspaceId = '';
const collection = async (name: string) => (await call('POST', '/api/collections', { workspaceId, name })).json.id as string;
const request = async (collectionId: string, name: string, path: string, extra: object = {}) => (await call('POST', '/api/requests', { collectionId, name, url: path.startsWith('http') ? path : target + path, ...extra })).json.id as string;
const run = (body: object) => call('POST', '/api/runner', { workspaceId, ...body });
beforeAll(async () => {
  workspaceId = await newWorkspace('correctness');
});

describe('comparator', () => {
  it('reports a changed value as a difference in EXACT mode', async () => {
    const [a, b] = [await collection('v1'), await collection('v2')];
    await request(a, 'Price', '/value?v=10');
    await request(b, 'Price', '/value?v=99');
    const body = { workspaceId, baselineCollectionId: a, targetCollectionIds: [b] };
    expect((await call('POST', '/api/comparator', { ...body, mode: 'EXACT' })).json.comparisonRun).toMatchObject({ summary: { totalMatched: 0, totalDiffs: 1 }, diffs: [{ verdict: 'VALUE DRIFT', status: 'DIFFERENCES_FOUND' }] });
    expect((await call('POST', '/api/comparator', { ...body, mode: 'FLEXIBLE' })).json.comparisonRun.summary.totalMatched).toBe(1);
  });
  it('asks before changing production, and masks secrets in the stored result', async () => {
    const [a, b] = [await collection('p1'), await collection('p2')];
    for (const id of [a, b]) await request(id, 'Remove', '/x', { method: 'DELETE', headers: [{ key: 'X-Note', value: '{{pin}}', enabled: true }] });
    const prod = (await call('POST', '/api/environments', { workspaceId, name: 'Prod', isProduction: true, variables: [{ key: 'pin', value: 'env-secret-778', isSecret: true }] })).json.id;
    const body = { workspaceId, baselineCollectionId: a, targetCollectionIds: [b], targetEnvironmentId: prod };
    expect(await call('POST', '/api/comparator', body)).toMatchObject({ status: 412, json: { code: 'PRODUCTION_CONFIRMATION_REQUIRED' } });
    const ok = await call('POST', '/api/comparator', { ...body, confirmProduction: true });
    expect(ok.status).toBe(200);
    expect(ok.text).not.toContain('env-secret-778');
    expect((await call('POST', '/api/comparator', { ...body, runLive: false })).status).toBe(200);
    const curl = `curl -X DELETE ${target}/x`;
    expect((await call('POST', '/api/curl-matcher', { workspaceId, curlA: curl, curlB: curl, execute: true, environmentId: prod })).status).toBe(412);
  });
});

describe('runner', () => {
  it('fails a suite that lists a deleted request, and says which', async () => {
    const c = await collection('suite');
    const [keep, gone] = [await request(c, 'keep', '/a'), await request(c, 'gone', '/b')];
    const suite = (await call('POST', '/api/test-suites', { workspaceId, name: 'S', requestIds: [keep, gone] })).json.id;
    await call('DELETE', `/api/requests?id=${gone}`);
    const { testRun } = (await run({ suiteId: suite })).json;
    expect(testRun).toMatchObject({ status: 'FAILED', totalTests: 2, passedTests: 1, failedTests: 1 });
    expect(JSON.stringify(testRun.results)).toContain(`${gone} no longer exists`);
    expect((await call('GET', `/api/test-suites?workspaceId=${workspaceId}`)).json[0].missingRequestIds).toEqual([gone]);
  });
  it('includes nested folders in a folder run', async () => {
    const c = await collection('nested');
    const folder = async (name: string, parentId: string | null) => (await call('POST', '/api/collections/folders', { collectionId: c, name, parentId })).json.id as string;
    const top = await folder('top', null);
    const deep = await folder('deep', await folder('mid', top));
    await request(c, 'in top', '/1', { folderId: top });
    await request(c, 'in deep', '/2', { folderId: deep });
    await request(c, 'outside', '/3');
    const names = (await run({ folderId: top })).json.testRun.results.map((r: any) => r.requestName);
    expect(names.sort()).toEqual(['in deep', 'in top']);
  });
  it('refuses an environment that no longer exists instead of running without it', async () => {
    const c = await collection('env');
    await request(c, 'a', '/a');
    expect((await run({ collectionId: c, environmentId: 'gone' })).status).toBe(404);
    expect((await call('POST', '/api/execute', { workspaceId, url: target, environmentId: 'gone' })).status).toBe(404);
  });
});

it('drops credential headers when a redirect leaves the origin', async () => {
  const elsewhere = target.replace('127.0.0.1', 'localhost');
  const headers = ['X-API-Key', 'Authorization', 'X-Client', 'X-Plain'].map((key) => ({ key, value: 'value-1', enabled: true }));
  const send = async (to: string, extra: object = {}) => JSON.parse((await call('POST', '/api/execute', { workspaceId, url: `${target}/redirect?to=${encodeURIComponent(to)}`, headers, ...extra })).json.responseText).headers;
  const away = await send(`${elsewhere}/echo`);
  expect(away).toMatchObject({ 'x-plain': 'value-1', 'x-client': 'value-1' });
  expect(away).not.toHaveProperty('x-api-key');
  expect(away).not.toHaveProperty('authorization');
  expect(await send(`${elsewhere}/echo`, { auth: { type: 'apiKey', key: 'X-Client', value: 'k', in: 'header' } })).not.toHaveProperty('x-client');
  expect(await send('/echo')).toHaveProperty('x-api-key', 'value-1');
});

describe('mock server', () => {
  const mock = async (path: string, extra: object) => {
    const res = await call('POST', '/api/mock-server', { workspaceId, name: path, path: `/${workspaceId}${path}`, ...extra });
    expect(res.status).toBe(201);
    return (query = '') => fetch(`${app}/api/mock/${workspaceId}${path}${query}`);
  };
  it('answers 204 and 304 without a body', async () => {
    for (const statusCode of [204, 304]) {
      const res = await (await mock(`/s${statusCode}`, { statusCode, responseBody: 'ignored' }))();
      expect([res.status, await res.text()]).toEqual([statusCode, '']);
    }
    expect((await call('POST', '/api/mock-server', { workspaceId, path: '/x', statusCode: 99 })).status).toBe(400);
  });
  it('isolates mocked pages from the app and escapes request values', async () => {
    const html = await (await mock('/page', { responseHeaders: { 'content-type': 'text/html' }, responseBody: '<p>{{q}}</p>' }))('?q=<script>1</script>');
    expect(html.headers.get('content-security-policy')).toContain('sandbox');
    expect(html.headers.get('content-security-policy')).not.toContain('allow-same-origin');
    expect(await html.text()).toBe('<p>&#60;script&#62;1&#60;/script&#62;</p>');
    const json = await (await mock('/json', { responseBody: '{"q":"{{q}}","n":{{n}}}' }))('?q=a%22b&n=5');
    expect(await json.json()).toEqual({ q: 'a"b', n: 5 });
  });
});
