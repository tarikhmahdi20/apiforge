import crypto from 'crypto';
import http from 'http';
import type { AddressInfo } from 'net';
import zlib from 'zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyAuth, digestAuthorization, signAwsV4, signJwt, signOAuth1 } from '@/lib/http/auth';
import { buildBody } from '@/lib/http/body';
import { sendHttp } from '@/lib/http/transport';

describe('auth signatures against published vectors', () => {
  it('AWS SigV4: get-vanilla-query-order-key-case', () => {
    const req = { method: 'GET', url: 'https://example.amazonaws.com/?Param2=value2&Param1=value1', headers: {} as Record<string, string> };
    signAwsV4({ accessKey: 'AKIDEXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', region: 'us-east-1', service: 'service' }, req, new Date('2015-08-30T12:36:00Z'));
    expect(req.headers.Authorization).toContain('Signature=b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500');
  });
  it('AWS SigV4: get-vanilla', () => {
    const req = { method: 'GET', url: 'https://example.amazonaws.com/', headers: {} as Record<string, string> };
    signAwsV4({ accessKey: 'AKIDEXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', region: 'us-east-1', service: 'service' }, req, new Date('2015-08-30T12:36:00Z'));
    expect(req.headers.Authorization).toContain('Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
  });
  it('OAuth 1.0a: RFC 5849 section 1.2 example', () => {
    const header = signOAuth1(
      { consumerKey: 'dpf43f3p2l4k3l03', consumerSecret: 'kd94hf93k423kf44', accessToken: 'nnch734d00sl2jdk', tokenSecret: 'pfkkdhi9sl3r4s00' },
      { method: 'GET', url: 'http://photos.example.net/photos?file=vacation.jpg&size=original', headers: {} },
      { nonce: 'kllo9940pd9333jh', timestamp: '1191242096' }
    );
    // Same request as the OAuth Core 1.0 appendix, which includes oauth_version.
    expect(header).toContain('oauth_signature="tR3%2BTy81lMeYAr%2FFid0kMTYa%2FWM%3D"');
  });
  it('Digest: RFC 7616 section 3.9.1 example (MD5 and SHA-256)', () => {
    const auth = { username: 'Mufasa', password: 'Circle of Life' };
    const challenge = (alg: string) => `Digest realm="http-auth@example.org", qop="auth, auth-int", algorithm=${alg}, nonce="7ypf/xlj9XXwfDPEoM4URrv/xwf94BcCAzFZH4GiTo0v", opaque="FQhe/qaU925kfnzjCev0ciny7QMkPqMAFRtzCUYo5tdS"`;
    const cnonce = 'f2/wE4q74E6zIJEtWaHKaf5wv/H5QzzpXusqGemxURZJ';
    const url = 'http://www.example.org/dir/index.html';
    expect(digestAuthorization(auth, 'GET', url, challenge('MD5'), cnonce)).toContain('response="8ca523f5e9506fed4657c9700eebdbec"');
    expect(digestAuthorization(auth, 'GET', url, challenge('SHA-256'), cnonce)).toContain('response="753927fa0e85d155564e2e272a28d1802ca10daf4496794697cf8db5856cb6c1"');
  });
  it('JWT HS256 and RS256 verify independently', () => {
    const [h, p, s] = signJwt({ algorithm: 'HS256', secret: 'k', payload: '{"sub":"1"}' }).split('.');
    expect(s).toBe(crypto.createHmac('sha256', 'k').update(`${h}.${p}`).digest('base64url'));
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const [h2, p2, s2] = signJwt({ algorithm: 'RS256', secret: privateKey.export({ type: 'pkcs8', format: 'pem' }) }).split('.');
    expect(crypto.verify('sha256', Buffer.from(`${h2}.${p2}`), publicKey, Buffer.from(s2, 'base64url'))).toBe(true);
  });
});

describe('bodies', () => {
  it('sends JSON byte-for-byte so large integers survive', () => {
    expect(buildBody('json', '{"id": 12345678901234567890, "v":"{{x}}"}', { x: 'y' }).payload).toBe('{"id": 12345678901234567890, "v":"y"}');
  });
  it('wraps raw GraphQL and encodes form fields', () => {
    expect(JSON.parse(buildBody('graphql', '{ me { id } }', {}).payload as string)).toEqual({ query: '{ me { id } }' });
    expect(buildBody('x-www-form-urlencoded', '[{"key":"a b","value":"{{v}}"},{"key":"off","value":"1","enabled":false}]', { v: 'c&d' }).payload).toBe('a+b=c%26d');
  });
});

describe('transport', () => {
  let server: http.Server;
  let other: http.Server;
  let base = '';
  let otherBase = '';
  const handler: http.RequestListener = (req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c)).on('end', () => {
      const path = new URL(req.url!, 'http://x').pathname;
      const json = (o: any) => res.setHeader('content-type', 'application/json').end(JSON.stringify(o));
      if (path === '/gzip') return res.setHeader('content-encoding', 'gzip').end(zlib.gzipSync('hello'));
      if (path === '/bomb') return res.setHeader('content-encoding', 'gzip').end(zlib.gzipSync(Buffer.alloc(5_000_000)));
      if (path === '/slow') return void setTimeout(() => res.end('late'), 2000);
      if (path === '/loop') return res.writeHead(302, { location: '/loop' }).end();
      if (path === '/cross') return res.writeHead(307, { location: `${otherBase}/echo` }).end();
      if (path === '/post302') return res.writeHead(302, { location: '/echo' }).end();
      if (path === '/meta') return res.writeHead(302, { location: 'http://169.254.169.254/' }).end();
      if (path === '/token') return json({ access_token: `t-${Buffer.concat(chunks)}`, expires_in: 0 });
      json({ method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
    });
  };
  const listen = (s: http.Server) => new Promise<string>((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));
  beforeAll(async () => {
    base = await listen((server = http.createServer(handler)));
    otherBase = await listen((other = http.createServer(handler)));
  });
  afterAll(() => {
    [server, other].forEach((s) => (s.closeAllConnections(), s.close()));
  });
  const echo = async (path: string, init: any = {}) => JSON.parse((await sendHttp({ method: 'GET', url: base + path, ...init })).body.toString());

  it('decompresses and reports timings', async () => {
    const r = await sendHttp({ method: 'GET', url: `${base}/gzip` });
    expect(r.body.toString()).toBe('hello');
    expect(r.timings.total).toBeGreaterThan(0);
  });
  it('limits decompressed size', () => expect(sendHttp({ method: 'GET', url: `${base}/bomb`, maxBytes: 100_000 })).rejects.toThrow());
  it('enforces the total timeout', () => expect(sendHttp({ method: 'GET', url: `${base}/slow`, timeoutMs: 100 })).rejects.toThrow(/timed out/));
  it('supports custom methods', async () => expect((await echo('/echo', { method: 'PURGE' })).method).toBe('PURGE'));
  it('stops redirect loops and re-checks policy per hop', async () => {
    await expect(sendHttp({ method: 'GET', url: `${base}/loop` })).rejects.toThrow(/10 redirects/);
    await expect(sendHttp({ method: 'GET', url: `${base}/meta` })).rejects.toThrow(/Blocked/);
  });
  it('drops credentials across origins, keeps the body on 307', async () => {
    const r = await echo('/cross', { method: 'POST', body: 'data', headers: { Authorization: 'Bearer x', Cookie: 'a=1', 'X-Keep': '1' } });
    expect(r).toMatchObject({ method: 'POST', body: 'data' });
    expect(r.headers.authorization).toBeUndefined();
    expect(r.headers.cookie).toBeUndefined();
    expect(r.headers['x-keep']).toBe('1');
  });
  it('turns POST into GET on 302', async () => expect(await echo('/post302', { method: 'POST', body: 'data' })).toMatchObject({ method: 'GET', body: '' }));
  it('sends multipart text and binary parts', async () => {
    const built = buildBody('form-data', JSON.stringify([{ key: 'a', value: '1' }, { key: 'f', type: 'file', fileName: 'x.txt', data: Buffer.from('FILE').toString('base64') }]), {});
    const r = await echo('/echo', { method: 'POST', body: built.payload, headers: { 'Content-Type': built.contentType } });
    const form = await new Response(r.body, { headers: { 'Content-Type': built.contentType! } }).formData();
    expect(form.get('a')).toBe('1');
    expect(await (form.get('f') as File).text()).toBe('FILE');
  });
  it('OAuth 2.0 client credentials fetches a token', async () => {
    const req = { method: 'GET', url: `${base}/echo`, headers: {} as Record<string, string> };
    await applyAuth({ type: 'oauth2', tokenUrl: `${base}/token`, clientId: 'a', clientSecret: 'b', scope: 'read' }, req, { rejectUnauthorized: true });
    expect(req.headers.Authorization).toBe('Bearer t-grant_type=client_credentials&scope=read');
  });
});
