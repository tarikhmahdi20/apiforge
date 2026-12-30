import http from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { executeScriptSandboxAsync } from '@/lib/script-sandbox';

const response = { statusCode: 200, statusText: 'OK', responseTime: 42, headers: { 'content-type': 'application/json' }, body: { id: 7, tags: ['a', 'b'], user: { name: 'Ann', nick: null } } };
const run = (code: string, extra: any = {}) =>
  executeScriptSandboxAsync(code, { variables: { base: 'x' }, request: { url: 'http://h/', method: 'GET', headers: { Accept: 'json' } }, response, ...extra }, true);

describe('isolation', () => {
  it.each([
    'pm.test.constructor("return process")()',
    'this.constructor.constructor("return process")()',
    'await (async()=>{}).constructor("return process")()',
    'pm.expect(1).constructor.constructor("return globalThis.process.env")().PATH.length',
    'require("fs").readFileSync("package.json")',
    'await import("fs")',
  ])('cannot reach the host: %s', async (code) => {
    const r = await run(`const v = ${code}; console.log("LEAKED", typeof v);`);
    // Every attempt has to throw inside the guest, and be reported as a failure.
    expect(r.logs.join()).not.toContain('LEAKED');
    expect(r.testResults).toMatchObject([{ name: 'Script execution', passed: false }]);
  });
  it('has no host globals', async () => {
    const r = await run('console.log([typeof process, typeof require, typeof fetch, typeof Buffer].join())');
    expect(r.logs).toEqual(['undefined,undefined,undefined,undefined']);
  });
});

describe('failure reporting', () => {
  it('fails a script stuck on a promise that never settles', async () => {
    const r = await run('await new Promise(() => {}); pm.test("skipped", () => { throw new Error("x"); });');
    expect(r.testResults).toMatchObject([{ passed: false, error: expect.stringContaining('never finished') }]);
  });
});

describe('pm API', () => {
  it('supports Postman assertion styles', async () => {
    const r = await run(`
      const j = pm.response.json();
      pm.test('status', () => pm.response.to.have.status(200));
      pm.test('ok prop', () => pm.response.to.be.ok);
      pm.test('ok call', () => pm.response.to.be.ok());
      pm.test('eql', () => pm.expect(j.tags).to.eql(['a','b']));
      pm.test('types', () => { pm.expect(j).to.be.an('object'); pm.expect(j.tags).to.be.an('array').that.includes('a'); });
      pm.test('legacy call form', () => { pm.expect(true).to.be.true(); pm.expect(null).to.be.null(); });
      pm.test('not', () => { pm.expect(j.id).to.not.equal(8); pm.expect(j.id).not.to.be.null; });
      pm.test('property', () => pm.expect(j.user).to.have.property('name', 'Ann'));
      pm.test('header', () => pm.expect(pm.response.headers.get('Content-Type')).to.include('json'));
      pm.test('jsonBody', () => pm.response.to.have.jsonBody('tags[1]', 'b'));
      pm.test('schema', () => pm.response.to.have.jsonSchema({ type:'object', required:['id'], properties:{ id:{ type:'integer' } } }));
      pm.test('time', () => pm.expect(pm.response.responseTime).to.be.below(100));
      tests['legacy'] = responseCode.code === 200;`);
    expect(r.testResults.filter((t) => !t.passed)).toEqual([]);
    expect(r.testResults).toHaveLength(13);
  });
  it('reports failures, including negated and schema ones', async () => {
    const r = await run(`
      pm.test('a', () => pm.expect(1).to.equal(2));
      pm.test('b', () => pm.expect(1).to.not.equal(1));
      pm.test('c', () => pm.expect(false).to.be.true);
      pm.test('d', () => pm.response.to.have.jsonSchema({ type:'object', required:['missing'] }));
      pm.test('e', async () => { throw new Error('async'); });`);
    expect(r.testResults.map((t) => t.passed)).toEqual([false, false, false, false, false]);
    expect(r.testResults[3].error).toContain('missing');
  });
  it('fails the run when the script itself crashes', async () => {
    expect((await run('\nundefinedFn();')).testResults[0]).toMatchObject({ passed: false, error: expect.stringContaining('undefinedFn') });
    expect((await run('const = 1')).testResults[0].passed).toBe(false);
  });
  it('sets variables and mutates the request', async () => {
    const r = await run(`pm.environment.set('n', {a:1}); pm.request.headers.upsert({key:'accept', value:'xml'}); pm.request.url += '?q=1'; console.log(btoa('héllo'.normalize()), atob('aGk='));`);
    expect(r.updatedVariables).toMatchObject({ base: 'x', n: '{"a":1}' });
    expect(r.request).toMatchObject({ url: 'http://h/?q=1', headers: { accept: 'xml' } });
    expect(r.logs[0]).toMatch(/ hi$/);
  });
  it('captures nested tokens automatically', async () => {
    const r = await run('', { response: { ...response, body: { data: { accessToken: 'abcdefghijklmnop' } } } });
    expect(r.updatedVariables).toMatchObject({ token: 'abcdefghijklmnop', accessToken: 'abcdefghijklmnop' });
  });
});

describe('pm.sendRequest', () => {
  let server: http.Server;
  let url = '';
  beforeAll(async () => {
    server = http.createServer((req, res) => res.end(JSON.stringify({ path: req.url })));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());
  it('works with callbacks, promises and nesting', async () => {
    const r = await run(`
      pm.sendRequest('${url}/cb', (err, res) => { pm.environment.set('cb', res.json().path);
        pm.sendRequest('${url}/nested', (e, r2) => pm.test('nested', () => pm.expect(r2.json().path).to.equal('/nested'))); });
      const p = await pm.sendRequest({ url: '${url}/p', method: 'POST' }); pm.environment.set('p', p.json().path);`);
    expect(r.updatedVariables).toMatchObject({ cb: '/cb', p: '/p' });
    expect(r.testResults).toEqual([{ name: 'nested', passed: true }]);
  });
  it('applies the network policy', async () => {
    const r = await run(`pm.sendRequest('http://169.254.169.254/', (err) => console.log(err.message));`);
    expect(r.logs[0]).toContain('Blocked');
  });
});
