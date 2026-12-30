import { describe, expect, it } from 'vitest';
import { diffOpenApi, validateResponse } from '@/lib/testing/openapi';

const base = () => ({
  openapi: '3.0.3',
  servers: [{ url: 'https://api.example.com/v1' }],
  paths: {
    '/users/{id}': {
      get: {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'expand', in: 'query', schema: { type: 'string', enum: ['a', 'b'] } }],
        responses: { '200': { description: '', content: { 'application/json': { schema: { $ref: '#/components/schemas/User' } } } } },
      },
    },
    '/users/me': { get: { responses: { '200': { description: '' } } } },
    '/users': {
      post: {
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['name'], properties: { name: { type: 'string', maxLength: 50 }, age: { type: 'number' } } } } } },
        responses: { '201': { description: '' } },
      },
    },
  },
  components: { schemas: { User: { type: 'object', required: ['id', 'name'], properties: { id: { type: 'integer' }, name: { type: 'string', nullable: true }, friend: { $ref: '#/components/schemas/User' }, role: { type: 'string', enum: ['admin', 'user'] }, score: { type: 'number', minimum: 0, exclusiveMinimum: true } } } } },
} as any);
const diff = (edit: (d: any) => void) => {
  const after = base();
  edit(after);
  return diffOpenApi(base(), after);
};
const schema = (d: any) => d.paths['/users'].post.requestBody.content['application/json'].schema;
const user = (d: any) => d.components.schemas.User;

describe('diffOpenApi', () => {
  it('reports nothing for identical documents, including recursive schemas', () => {
    expect(diffOpenApi(base(), base())).toMatchObject({ changes: [], compatible: true });
  });
  it.each<[string, (d: any) => void, RegExp]>([
    ['removed operation', (d) => delete d.paths['/users'], /Operation removed/],
    ['new required body field', (d) => { schema(d).properties.email = { type: 'string' }; schema(d).required.push('email'); }, /New required field/],
    ['field becoming required', (d) => schema(d).required.push('age'), /now required/],
    ['narrowed request type', (d) => (schema(d).properties.age.type = 'integer'), /Type changed/],
    ['tighter limit', (d) => (schema(d).properties.name.maxLength = 10), /maxLength/],
    ['removed enum input', (d) => (d.paths['/users/{id}'].get.parameters[1].schema.enum = ['a']), /values removed: b/],
    ['new required parameter', (d) => d.paths['/users'].post.parameters = [{ name: 'X-T', in: 'header', required: true, schema: { type: 'string' } }], /New required parameter/],
    ['removed response field', (d) => delete user(d).properties.role, /Field removed/],
    ['response field no longer guaranteed', (d) => (user(d).required = ['id']), /no longer guaranteed/],
    ['widened response type', (d) => (user(d).properties.id.type = 'number'), /Type changed/],
    ['response becoming nullable', (d) => (user(d).properties.id.nullable = true), /Type changed/],
    ['removed success status', (d) => (d.paths['/users'].post.responses = { '202': {} }), /Response removed/],
    ['authentication added', (d) => (d.security = [{ key: [] }]), /Authentication changed/],
  ])('flags %s as breaking', (_name, edit, message) => {
    const { changes, compatible } = diff(edit);
    expect(compatible).toBe(false);
    expect(changes[0].severity).toBe('breaking');
    expect(changes.filter((c) => c.severity === 'breaking').map((c) => c.message).join()).toMatch(message);
  });
  it.each<[string, (d: any) => void]>([
    ['new operation', (d) => (d.paths['/new'] = { get: { responses: {} } })],
    ['renamed path parameter', (d) => { const p = d.paths['/users/{id}']; p.get.parameters[0].name = 'userId'; delete d.paths['/users/{id}']; d.paths['/users/{userId}'] = p; }],
    ['new optional input', (d) => (schema(d).properties.nick = { type: 'string' })],
    ['new response field', (d) => (user(d).properties.x = { type: 'string' })],
    ['narrower response type', (d) => (user(d).properties.score.type = 'integer')],
    ['refactor into allOf', (d) => { d.components.schemas.Base = { type: 'object', required: ['id'], properties: { id: { type: 'integer' } } }; const u = user(d); delete u.properties.id; d.components.schemas.User = { allOf: [{ $ref: '#/components/schemas/Base' }, { ...u, required: ['name'] }] }; }],
  ])('accepts %s', (_name, edit) => {
    expect(diff(edit)).toMatchObject({ compatible: true });
  });
  it('compares Swagger 2.0 with OpenAPI 3', () => {
    const v2 = { swagger: '2.0', paths: { '/a': { post: { parameters: [{ in: 'body', name: 'b', required: true, schema: { type: 'object', properties: { x: { type: 'string' } } } }, { in: 'query', name: 'q', type: 'string' }], responses: { 200: { schema: { type: 'object', properties: { y: { type: 'string' } } } } } } } } };
    const v3 = { openapi: '3.0.0', paths: { '/a': { post: { parameters: [{ in: 'query', name: 'q', schema: { type: 'string' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { x: { type: 'string' } } } } } }, responses: { 200: { content: { 'application/json': { schema: { type: 'object', properties: { y: { type: 'string' } } } } } } } } } } };
    expect(diffOpenApi(v2, v3).changes).toEqual([]);
  });
  it('rejects non-OpenAPI input', () => expect(() => diffOpenApi({ hello: 1 }, base())).toThrow(/Not an OpenAPI/));
});

describe('validateResponse', () => {
  const check = (body: unknown, over = {}) => validateResponse(base(), { method: 'GET', url: 'https://staging.example.com/v1/users/7?x=1', status: 200, contentType: 'application/json; charset=utf-8', body, ...over });
  it('accepts a valid body, with nullable and nested refs', () => {
    expect(check({ id: 1, name: null, friend: { id: 2, name: 'x' }, score: 1 })).toEqual({ valid: true, operation: 'GET /users/{id}', errors: [] });
  });
  it('explains violations', () => {
    expect(check({ id: 'x', name: 'a', friend: { id: 1 }, score: 0 }).errors.join('\n')).toMatch(/\/id must be integer[\s\S]*friend[\s\S]*required property 'name'|friend[\s\S]*\/id must be integer/);
    expect(check({ id: 1, name: 'a', score: 0 }).valid).toBe(false);
  });
  it('rejects undocumented status, content type and path', () => {
    expect(check({}, { status: 500 }).errors[0]).toMatch(/500 is not documented/);
    expect(check('', { contentType: 'text/html' }).errors[0]).toMatch(/text\/html is not documented/);
    expect(check({}, { url: 'http://x/v1/nope' }).operation).toBeNull();
  });
  it('keeps fields whose names look like OpenAPI keywords', () => {
    const doc = { openapi: '3.0.0', paths: { '/a': { get: { responses: { 200: { content: { 'application/json': { schema: { type: 'object', additionalProperties: false, properties: { example: { type: 'string' }, nullable: { type: 'boolean' } } } } } } } } } } };
    const run = (body: unknown) => validateResponse(doc, { method: 'GET', url: 'http://x/a', status: 200, contentType: 'application/json', body }).valid;
    expect([run({ example: 'a', nullable: true }), run({ example: 1 })]).toEqual([true, false]);
  });
  it('prefers literal paths over parameters', () => expect(check(null, { url: 'http://x/v1/users/me' }).operation).toBe('GET /users/me'));
});
