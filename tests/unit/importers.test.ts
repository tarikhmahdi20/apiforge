import { describe, expect, it } from 'vitest';
import { buildImportPlan } from '@/lib/collection-importer';
import { exportToPostmanV21 } from '@/lib/collection-exporter';
import { buildCurlFromRequest, parseCurlCommand } from '@/lib/curl-parser';
import { parseEnvironment } from '@/lib/importers';

const col = (item: any[], extra = {}) => ({ info: { name: 'C' }, item, ...extra });

describe('HAR', () => {
  const entry = (method: string, url: string, extra = {}) => ({ request: { method, url, headers: [{ name: ':authority', value: 'x' }, { name: 'Cookie', value: 'sid=1' }, { name: 'X-A', value: '1' }], ...extra } });
  it('keeps API calls, drops assets and duplicates, and warns about cookies', () => {
    const plan = buildImportPlan({ log: { entries: [entry('GET', 'https://a.test/api?q=a%20b'), entry('GET', 'https://a.test/api?q=a%20b'), entry('GET', 'https://a.test/x.css'), entry('POST', 'https://b.test/f', { postData: { mimeType: 'application/x-www-form-urlencoded', params: [{ name: 'k', value: 'a&b' }] } })] } });
    expect(plan.detectedFormat).toBe('har');
    expect(plan.requests).toHaveLength(2);
    expect(plan.requests[0]).toMatchObject({ url: 'https://a.test/api', queryParams: [{ key: 'q', value: 'a b' }] });
    expect(plan.requests[0].headers.map((h) => h.key)).toEqual(['Cookie', 'X-A']);
    expect(plan.requests[1]).toMatchObject({ bodyType: 'x-www-form-urlencoded', body: 'k=a%26b' });
    expect(plan.folders.map((f) => f.name)).toEqual(['a.test', 'b.test']);
    expect(plan.warnings!.join()).toMatch(/static asset.*repeated.*cookies/s);
  });
});

it('imports Insomnia folders, variables and auth, and reports what it cannot', () => {
  const plan = buildImportPlan({ _type: 'export', __export_format: 4, resources: [
    { _type: 'workspace', _id: 'w', name: 'WS' }, { _type: 'request_group', _id: 'g', parentId: 'w', name: 'G' },
    { _type: 'environment', data: { base: 'http://x', nested: { a: 1 } } },
    { _type: 'request', _id: 'r', parentId: 'g', name: 'R', method: 'post', url: '{{ _.base }}/a', body: { mimeType: 'application/json', text: '{"a":"{{ _.nested.a }}"}' }, authentication: { type: 'bearer', token: '{{ _.t }}' } },
    { _type: 'request', _id: 'r2', parentId: 'w', name: 'R2', url: 'http://x/{% uuid %}', authentication: { type: 'hawk' } },
    { _type: 'grpc_request', _id: 'x' },
  ] });
  expect(plan).toMatchObject({ detectedFormat: 'insomnia', name: 'WS' });
  expect(plan.requests[0]).toMatchObject({ folderTempId: 'g', method: 'POST', url: '{{base}}/a', body: '{"a":"{{nested.a}}"}', auth: { type: 'bearer', token: '{{t}}' } });
  expect(plan.variables).toContainEqual({ key: 'nested.a', value: '1' });
  expect(plan.warnings!.join()).toMatch(/hawk.*uuid.*gRPC/s);
});

it('imports .http files', () => {
  const plan = buildImportPlan(`@host = http://x.test\n\n### List\nGET {{host}}/items\n  ?a=1\n  &b=2\nAccept: application/json\n\n###\n# @name create\nPOST http://x.test/items HTTP/1.1\nContent-Type: application/json\n\n{"n": 1}\n\n> {% client.test() %}\n`);
  expect(plan.detectedFormat).toBe('http');
  expect(plan.requests.map((r) => [r.name, r.method, r.url, r.bodyType, r.body])).toEqual([['List', 'GET', '{{host}}/items', 'none', ''], ['create', 'POST', 'http://x.test/items', 'json', '{"n": 1}']]);
  expect(plan.requests[0].queryParams.map((q) => q.key)).toEqual(['a', 'b']);
  expect(plan.variables).toContainEqual({ key: 'host', value: 'http://x.test' });
  expect(plan.warnings!.join()).toMatch(/response handler/);
});

it('round-trips form-data and advanced auth through Postman format', () => {
  const item = { name: 'U', request: { method: 'POST', url: 'http://x', auth: { type: 'awsv4', awsv4: [{ key: 'accessKey', value: 'A' }, { key: 'region', value: 'r' }] }, body: { mode: 'formdata', formdata: [{ key: 'a', value: '1', type: 'text' }, { key: 'f', type: 'file', src: '/tmp/p.png' }] } } };
  const plan = buildImportPlan(col([item, { name: 'H', request: { url: 'http://x', auth: { type: 'hawk' } } }]));
  expect(plan.requests[0]).toMatchObject({ bodyType: 'form-data', auth: { type: 'awsv4', accessKey: 'A', region: 'r' } });
  expect(plan.warnings!.join()).toMatch(/choose the file.*hawk/s);
  const again = buildImportPlan(exportToPostmanV21({ ...plan, folders: [] } as any));
  expect(again.requests[0]).toMatchObject({ bodyType: 'form-data', body: plan.requests[0].body, auth: plan.requests[0].auth });
});

it('resolves OpenAPI $ref parameters and form bodies', () => {
  const plan = buildImportPlan({ openapi: '3.0.0', info: { title: 'T' }, components: { parameters: { P: { name: 'page', in: 'query', required: true, schema: { default: 1 } } } }, paths: { '/u': { post: { parameters: [{ $ref: '#/components/parameters/P' }], requestBody: { content: { 'multipart/form-data': { schema: { type: 'object', properties: { a: { type: 'string' } } } } } }, responses: { 201: {} } } } } });
  expect(plan.requests[0]).toMatchObject({ bodyType: 'form-data', queryParams: [{ key: 'page', value: '1', enabled: true }] });
});

describe('cURL', () => {
  it('parses -F as multipart and rebuilds it', () => {
    const parsed = parseCurlCommand(`curl http://x -H 'Content-Type: multipart/form-data; boundary=abc' -F 'a=1' -F 'file=@/tmp/a b.png;type=image/png'`);
    expect(parsed).toMatchObject({ method: 'POST', bodyType: 'form-data', headers: [] });
    expect(JSON.parse(parsed.body)).toMatchObject([{ key: 'a', value: '1' }, { key: 'file', type: 'file', fileName: 'a b.png' }]);
    const curl = buildCurlFromRequest(parsed);
    expect(curl).toContain(`--form 'a=1'`);
    expect(curl).toContain(`--form 'file=@a b.png'`);
  });
  it('keeps large integers and survives stray percent signs', () => {
    expect(parseCurlCommand(`curl http://x -d '{"id":12345678901234567890}'`).body).toContain('12345678901234567890');
    expect(parseCurlCommand(`curl 'http://x?a=100%'`).queryParams[0].value).toBe('100%');
  });
  it('maps --digest', () => expect(parseCurlCommand('curl --digest -u a:b http://x').auth).toMatchObject({ type: 'digest', username: 'a' }));
});

describe('environments', () => {
  it('parses Postman, flat JSON and .env', () => {
    expect(parseEnvironment('{"name":"E","values":[{"key":"a","value":"1","enabled":false},{"key":"b","value":"x","type":"secret"}]}')).toEqual({ name: 'E', variables: [{ key: 'a', value: '1', isSecret: false, enabled: false }, { key: 'b', value: 'x', isSecret: true, enabled: true }] });
    expect(parseEnvironment('{"n":5}').variables[0].value).toBe('5');
    expect(parseEnvironment('# c\nexport API_KEY="a b"\nX=1 # note').variables.map((v) => [v.key, v.value, v.isSecret])).toEqual([['API_KEY', 'a b', true], ['X', '1', false]]);
  });
  it('rejects collections and junk', () => {
    expect(() => parseEnvironment('{"info":{}}')).toThrow(/collection/);
    expect(() => parseEnvironment('hello')).toThrow(/No variables/);
  });
});
