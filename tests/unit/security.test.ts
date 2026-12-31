import { beforeAll, describe, expect, it, vi } from 'vitest';
import { roleAllows } from '@/lib/security/roles';
import { evaluateRequest } from '@/lib/security/request-guard';
import { exportToOpenApi30 } from '@/lib/collection-exporter';
import { publicRequest, splitVariables } from '@/lib/security/public-docs';
import { maskVariables, redact, redactText, REDACTED, secretVariableValues } from '@/lib/security/redaction';
import { decryptAuth, decryptSecret, encryptAuth, encryptSecret } from '@/lib/security/secrets';

const base = { method: 'POST', pathname: '/api/execute', host: 'localhost:3000', origin: null, secFetchSite: null, authorization: null };
const local = { allowedHosts: [], accessToken: '' };

describe('request guard', () => {
  it('accepts same-origin and non-browser local calls', () => {
    expect(evaluateRequest(base, local).ok).toBe(true);
    expect(evaluateRequest({ ...base, origin: 'http://localhost:3000', secFetchSite: 'same-origin' }, local).ok).toBe(true);
  });
  it.each([
    [{ origin: 'https://evil.example' }, 403],
    [{ origin: 'null' }, 403],
    [{ origin: 'http://localhost:9999' }, 403],
    [{ secFetchSite: 'cross-site' }, 403],
    [{ host: 'evil.example' }, 421],
    [{ host: null }, 421],
  ])('rejects %j', (patch, status) => expect(evaluateRequest({ ...base, ...patch }, local)).toMatchObject({ ok: false, status }));
  it('keeps mock endpoints callable cross-origin', () => {
    expect(evaluateRequest({ ...base, pathname: '/api/mock/v1/users', origin: 'https://shop.example' }, local).ok).toBe(true);
    expect(evaluateRequest({ ...base, pathname: '/api/mock-server', origin: 'https://shop.example' }, local).ok).toBe(false);
  });
  it('requires a token when exposed', () => {
    const exposed = { ...base, host: 'api.corp' };
    expect(evaluateRequest(exposed, { allowedHosts: ['api.corp'], accessToken: '' })).toMatchObject({ status: 503 });
    const cfg = { allowedHosts: ['api.corp'], accessToken: 's3cret' };
    expect(evaluateRequest(exposed, cfg)).toMatchObject({ status: 401 });
    expect(evaluateRequest({ ...exposed, authorization: 'Bearer s3cre' }, cfg)).toMatchObject({ status: 401 });
    expect(evaluateRequest({ ...exposed, authorization: 'Bearer s3cret' }, cfg).ok).toBe(true);
    expect(evaluateRequest({ ...exposed, authorization: `Basic ${btoa('me:s3cret')}` }, cfg).ok).toBe(true);
  });
});

describe('redaction', () => {
  it('masks credentials wherever they appear', () => {
    const out = JSON.stringify(redact({
      headers: { Authorization: 'Bearer abcdefghijkl', Accept: 'json' },
      rows: [{ key: 'X-Api-Key', value: 'k-123456' }],
      curl: "curl --header 'Authorization: Bearer abcdefghijkl' 'https://x/?access_token=zzz&page=2'",
      body: { user: { password: 'hunter2', name: 'Ann' } },
      captured: { token: { value: 'tok-1', source: 'x' } },
      note: 'uses custom-secret-value here',
    }, ['custom-secret-value']));
    for (const leak of ['abcdefghijkl', 'k-123456', 'zzz', 'hunter2', 'tok-1', 'custom-secret-value']) expect(out).not.toContain(leak);
    for (const kept of ['Ann', 'page=2', 'json']) expect(out).toContain(kept);
  });
  it('masks bare JWTs', () => expect(redactText('x eyJhbGciOiJI.eyJzdWIiOiIx.sig-part y')).toBe(`x ${REDACTED} y`));
});

describe('variables shown during a run', () => {
  it('masks secrets by name, by flag and by value, and keeps the rest', () => {
    const vars = { baseUrl: 'http://x', adminToken: 'abc', sid: 'flagged-1', copy: 'Bearer my-known-secret', n: '2' };
    expect(maskVariables(vars, ['my-known-secret'], ['sid'])).toEqual({ baseUrl: 'http://x', adminToken: REDACTED, sid: REDACTED, copy: `Bearer ${REDACTED}`, n: '2' });
  });
  it('does not treat ordinary text as a secret value', () =>
    expect(secretVariableValues({ tokenType: 'Bearer', tokenUrl: 'https://x/token', adminToken: 'abcdefgh1', sid: 'xyz123' }, ['sid'])).toEqual(['abcdefgh1', 'xyz123']));
});

describe('documentation', () => {
  const rows = [{ key: 'baseUrl', value: 'https://api.test' }, { key: 'sid', value: 'flagged-secret', isSecret: true }, { key: 'token', value: 'named-secret' }, { key: 'auth', value: 'Bearer named-secret' }, { key: 'off', value: 'x', enabled: false }];
  it('never resolves secret variables', () => expect(splitVariables(rows).variables).toEqual({ baseUrl: 'https://api.test', auth: 'Bearer {{token}}' }));
  it('takes literal credentials out of a request and keeps the rest', () => {
    const saved = {
      name: 'r', method: 'POST', url: '{{baseUrl}}/a?access_token=url-literal&page=2&sig=flagged-secret&api_key={{token}}', bodyType: 'json',
      headers: [{ key: 'Authorization', value: 'Bearer header-literal' }, { key: 'X-Api-Key', value: '{{token}}' }, { key: 'Accept', value: 'text/plain' }],
      queryParams: [{ key: 'client_secret', value: 'query-literal' }],
      body: '{"id": {{id}}, "password": "body-literal", "name": "Ann"}',
      auth: { type: 'apiKey', key: 'X-Key', value: 'auth-literal', in: 'header' },
    };
    const doc = publicRequest(saved, splitVariables(rows).secrets);
    expect(JSON.stringify(doc)).not.toMatch(/literal|flagged-secret|named-secret/);
    expect(doc.url).toBe('{{baseUrl}}/a?access_token=<access_token>&page=2&sig={{sid}}&api_key={{token}}');
    expect(doc.headers.map((h) => h.value)).toEqual(['Bearer <token>', '{{token}}', 'text/plain']);
    expect(doc.body).toBe('{"id": {{id}}, "password": "<password>", "name": "Ann"}');
    expect(doc.auth.value).toBe('<X-Key>');
    expect(saved.auth.value).toBe('auth-literal'); // the saved request itself is untouched
    expect(exportToOpenApi30({ name: 'c', requests: [saved] })).not.toContain('literal');
  });
  it('covers form bodies', () => {
    expect(publicRequest({ bodyType: 'x-www-form-urlencoded', body: 'user=ann&password=pw-1' }).body).toBe('user=ann&password=<password>');
    expect(JSON.parse(publicRequest({ bodyType: 'form-data', body: '[{"key":"password","value":"pw-1"}]' }).body)).toEqual([{ key: 'password', value: '<password>' }]);
  });
});

describe('secret encryption', () => {
  beforeAll(() => vi.stubEnv('APIFORGE_ENCRYPTION_KEY', 'ab'.repeat(32)));
  it('round-trips, uses a fresh IV and never double-encrypts', () => {
    const a = encryptSecret('pässword');
    expect(a).toMatch(/^enc:v1:/);
    expect(a).not.toBe(encryptSecret('pässword'));
    expect(encryptSecret(a)).toBe(a);
    expect(decryptSecret(a)).toBe('pässword');
  });
  it('reads legacy plaintext and fails closed on tampering', () => {
    expect(decryptSecret('plain')).toBe('plain');
    const enc = encryptSecret('value');
    const raw = Buffer.from(enc.slice(7), 'base64');
    raw[raw.length - 1] ^= 1;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(decryptSecret(`enc:v1:${raw.toString('base64')}`)).toBe('');
  });
  it('encrypts credentials but leaves names and {{variables}} readable', () => {
    const auth = encryptAuth({ type: 'basic', username: 'ann', password: 'pw' });
    expect(auth.username).toBe('ann');
    expect(auth.password).toMatch(/^enc:v1:/);
    expect(decryptAuth(auth)).toEqual({ type: 'basic', username: 'ann', password: 'pw' });
    expect(encryptAuth({ type: 'bearer', token: '{{token}}' }).token).toBe('{{token}}');
  });
});

describe('roles', () => {
  it.each([
    ['VIEWER', 'GET', '/api/runs', '', true], ['VIEWER', 'POST', '/api/runner', '', false], ['VIEWER', 'POST', '/api/specs/diff', '', true],
    ['TESTER', 'POST', '/api/runner', '', true], ['TESTER', 'DELETE', '/api/history', '?id=1', true], ['TESTER', 'DELETE', '/api/history', '?clearAll=true', false], ['TESTER', 'POST', '/api/workspaces', '', true],
    ['TESTER', 'DELETE', '/api/workspaces', '', false], ['TESTER', 'POST', '/api/system/clear-data', '', false], ['ADMIN', 'POST', '/api/system/clear-data', '', true], ['OWNER', 'GET', '/api/runs', '', false],
  ])('%s %s %s%s: %s', (role, method, path, search, allowed) => expect(roleAllows(role, method, path, search)).toBe(allowed));
});
