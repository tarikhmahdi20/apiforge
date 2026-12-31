import { describe, expect, it } from 'vitest';
import { nextRun, parseCron } from '@/lib/cron';
import { CookieJar } from '@/lib/http/cookie-jar';
import { effectiveAuth, outerScripts } from '@/lib/inheritance';
import { requestSettings } from '@/lib/request-settings';
import { specCoverage } from '@/lib/testing/coverage';
import { generateTests, sample, toCollection } from '@/lib/testing/openapi-tests';
import { compareRuns, findFlaky } from '@/lib/testing/run-compare';

describe('cookie jar', () => {
  const jar = (url: string, ...cookies: string[]) => {
    const j = new CookieJar();
    j.store(url, cookies);
    return j;
  };
  it('sends cookies only to the host, path and scheme they belong to', () => {
    const j = jar('https://api.example.com/v1/login', 'sid=1; Path=/v1', 'all=2; Domain=example.com; Path=/', 'safe=3; Secure; Path=/');
    expect(j.header('https://api.example.com/v1/me')).toBe('sid=1; all=2; safe=3');
    expect(j.header('https://api.example.com/v10')).toBe('all=2; safe=3');
    expect(j.header('http://api.example.com/')).toBe('all=2');
    expect(j.header('https://other.example.com/')).toBe('all=2');
    expect(j.header('https://example.com.evil.test/')).toBe('');
  });
  it('rejects cookies for foreign and top-level domains, and honours expiry and removal', () => {
    const j = jar('https://api.example.com/', 'a=1; Domain=other.com', 'b=1; Domain=com', 'c=1; Max-Age=10', 'd=1');
    expect(j.header('https://api.example.com/')).toBe('c=1; d=1');
    expect(j.header('https://api.example.com/', '', Date.now() + 11_000)).toBe('d=1');
    j.store('https://api.example.com/', ['d=; Expires=Thu, 01 Jan 1970 00:00:00 GMT']);
    expect(j.header('https://api.example.com/')).toBe('c=1');
  });
  it('lets a typed cookie win', () => expect(jar('https://x.test/', 'a=1', 'b=2').header('https://x.test/', 'a=typed')).toBe('a=typed; b=2'));
});

describe('schedule times', () => {
  const from = new Date(2026, 0, 30, 10, 15, 30); // Friday
  it.each([
    ['* * * * *', new Date(2026, 0, 30, 10, 16)], ['*/20 * * * *', new Date(2026, 0, 30, 10, 20)], ['0 9 * * *', new Date(2026, 0, 31, 9, 0)], ['30 9 * * 1-5', new Date(2026, 1, 2, 9, 30)],
    ['0 0 31 * *', new Date(2026, 0, 31, 0, 0)], ['0 0 29 2 *', new Date(2028, 1, 29, 0, 0)], ['0 8 * * 7', new Date(2026, 1, 1, 8, 0)], ['0 0 15 * 1', new Date(2026, 1, 2, 0, 0)],
  ])('%s', (cron, expected) => expect(nextRun(cron, from)).toEqual(expected));
  it.each(['', '* * * *', '60 * * * *', '* 24 * * *', '*/0 * * * *', '5-1 * * * *', 'a * * * *', '1, * * * *'])('rejects "%s"', (cron) => expect(() => parseCron(cron)).toThrow());
  it('says when a date never occurs', () => expect(() => nextRun('0 0 31 2 *')).toThrow('never'));
});

describe('inheritance', () => {
  const source = {
    auth: { type: 'bearer', token: 'c' }, preScript: 'c', postScript: '',
    folders: [{ id: 'a', auth: { type: 'inherit' }, preScript: 'a' }, { id: 'b', parentId: 'a', auth: { type: 'basic' }, preScript: 'b' }, { id: 'open', parentId: 'a', auth: { type: 'none' } }, { id: 'loop', parentId: 'loop' }],
  };
  it('takes the nearest choice', () => {
    const inherit = { type: 'inherit' };
    expect(effectiveAuth(inherit, source, 'b').type).toBe('basic');
    expect(effectiveAuth(inherit, source, 'a').type).toBe('bearer');
    expect(effectiveAuth(inherit, source, 'open').type).toBe('none');
    expect(effectiveAuth(inherit, source, 'loop').type).toBe('bearer');
    expect(effectiveAuth(inherit, null).type).toBe('none');
    expect(effectiveAuth({ type: 'digest' }, source, 'b').type).toBe('digest');
  });
  it('runs outer scripts first', () => expect(outerScripts(source, 'b')).toEqual({ preScripts: ['c', 'a', 'b'], postScripts: [] }));
});

it('ignores malformed request settings', () => {
  expect(requestSettings({ timeoutMs: -1, followRedirects: 'no', extract: [{ name: '', from: 'header', path: 'x' }, { name: 'a', from: 'toString', path: 'x' }], retry: { attempts: 1 } })).toEqual({});
  expect(requestSettings({ retry: { attempts: 999, delayMs: -5, until: 'x' } }).retry).toEqual({ attempts: 20, delayMs: 0, until: 'error' });
});

describe('run comparison', () => {
  const r = (id: string, status: string, responseTime = 10) => ({ apiRequestId: id, requestName: id, method: 'GET', status, statusCode: status === 'PASSED' ? 200 : 500, responseTime });
  it('classifies every step', () => {
    const { steps, summary } = compareRuns([r('a', 'PASSED'), r('b', 'FAILED'), r('c', 'FAILED'), r('d', 'PASSED', 100), r('gone', 'PASSED')], [r('a', 'FAILED'), r('b', 'PASSED'), r('c', 'FAILED'), r('d', 'PASSED', 900), r('new', 'PASSED')]);
    expect(Object.fromEntries(steps.map((s) => [s.name, s.change]))).toEqual({ a: 'new-failure', b: 'fixed', c: 'still-failing', d: 'slower', gone: 'removed', new: 'added' });
    expect(steps[0]).toMatchObject({ name: 'a', after: { reason: 'HTTP 500' } });
    expect(summary.unchanged).toBe(0);
  });
  it('pairs repeated requests by iteration', () => expect(compareRuns([r('a', 'PASSED'), r('a', 'FAILED')], [r('a', 'PASSED'), r('a', 'PASSED')]).summary).toMatchObject({ unchanged: 1, fixed: 1 }));
  it('does not call a single regression flaky', () => {
    const list = (id: string, s: string) => [...s].map((c) => r(id, c === 'P' ? 'PASSED' : 'FAILED'));
    expect(findFlaky([...list('regressed', 'PPPFFF'), ...list('flaky', 'PFPPF'), ...list('ok', 'PPP')])).toMatchObject([{ apiRequestId: 'flaky', flips: 3, failures: 2, runs: 5 }]);
  });
});

const doc = {
  openapi: '3.0.3', info: { title: 'Shop', version: '1' }, servers: [{ url: 'https://shop.test/v1' }],
  components: { securitySchemes: { key: { type: 'apiKey', name: 'X-Key', in: 'header' } } }, security: [{ key: [] }],
  paths: {
    '/orders': {
      get: { security: [], parameters: [{ name: 'limit', in: 'query', required: true, schema: { type: 'integer', minimum: 1, maximum: 50 } }], responses: { 200: { description: 'ok' }, '4XX': { description: 'bad' } } },
      post: {
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['email'], properties: { id: { type: 'integer', readOnly: true }, email: { type: 'string', format: 'email' }, size: { type: 'string', enum: ['S', 'M'] }, note: { type: 'string', minLength: 3, maxLength: 5 } } } } } },
        responses: { 201: { description: 'made' } },
      },
    },
    '/orders/{id}': { get: { security: [], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'ok' }, 404: { description: 'gone' } } } },
  },
};

it('measures which documented responses were seen', () => {
  const hit = (method: string, path: string, status: number) => ({ method, url: `https://shop.test/v1${path}`, status });
  const c = specCoverage(doc, [hit('GET', '/orders?limit=1', 200), hit('GET', '/orders', 422), hit('GET', '/orders/7', 500), hit('GET', '/orders/8', 0), hit('GET', '/nothing', 200)]);
  expect(c.summary).toEqual({ operations: 3, coveredOperations: 2, responses: 5, coveredResponses: 2 });
  expect(c.operations.find((o) => o.label === 'GET /orders/{id}')).toMatchObject({ hits: 1, undocumented: [500] });
  expect(c.unknown).toEqual(['GET /v1/nothing']);
});

describe('test generation', () => {
  const g = generateTests(doc);
  const named = (part: string) => g.cases.find((c) => c.name.includes(part))!;
  it('builds valid and invalid requests from the schema', () => {
    expect(JSON.parse(named('POST /orders: valid').body)).toEqual({ email: 'user@example.com', size: 'S', note: 'examp' });
    expect(named('POST /orders: valid').assertions).toEqual([{ type: 'status', operator: 'equals', expected: '201' }]);
    expect(JSON.parse(named('body "email" missing').body)).not.toHaveProperty('email');
    expect(named('query "limit" missing').queryParams).toEqual([]);
    expect(named('query "limit" above 50').queryParams[0].value).toBe('51');
    expect(JSON.parse(named('body "note" shorter than 3').body).note).toBe('xx');
    expect(named('POST /orders: without credentials').auth).toEqual({ type: 'none' });
    expect(named('path "id" text').url).toBe('{{baseUrl}}/orders/not-valid');
    expect(g.cases.some((c) => c.name.includes('"id"') && c.operation === 'POST /orders')).toBe(false);
  });
  it('turns servers, credentials and path values into variables', () => {
    expect(g.auth).toEqual({ type: 'apiKey', key: 'X-Key', value: '{{apiKey}}', in: 'header' });
    expect(g.variables).toEqual([{ key: 'baseUrl', value: 'https://shop.test/v1' }, { key: 'apiKey', value: '' }, { key: 'id', value: '1' }]);
    expect(toCollection('T', g).collection.folders).toHaveLength(3);
  });
  it('can be narrowed down', () => expect(generateTests(doc, { kinds: ['valid'], operations: ['GET /orders'] }).cases).toHaveLength(1));
  it('survives recursive schemas and keeps numbers inside their limits', () => {
    const node: any = { components: { schemas: { Node: { type: 'object', required: ['child'], properties: { child: { $ref: '#/components/schemas/Node' } } } } } };
    expect(() => sample(node, { $ref: '#/components/schemas/Node' })).not.toThrow();
    const within = (s: any) => sample({}, s);
    expect(within({ type: 'integer', minimum: 5, exclusiveMinimum: true })).toBe(6);
    expect(within({ type: 'number', maximum: -3 })).toBeLessThanOrEqual(-3);
    expect(within({ type: 'integer', minimum: 7, multipleOf: 5 })).toBe(10);
    expect(within({ type: 'integer', maximum: 0 })).toBe(0);
  });
});
