import crypto from 'crypto';
import { sendHttp, setHeader } from './transport';

export interface AuthConfig {
  type?: string;
  [field: string]: any;
}
export interface SignableRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: Buffer | string;
}
interface AuthOptions {
  rejectUnauthorized: boolean;
  timeoutMs?: number;
}

const b64url = (input: string | Buffer) => Buffer.from(input).toString('base64url');
const sha256 = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex');
/** RFC 3986 percent-encoding (stricter than encodeURIComponent). */
const rfc3986 = (s: string) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const addQuery = (url: string, key: string, value: string) => {
  const [base, hash] = url.split('#');
  return `${base}${base.includes('?') ? '&' : '?'}${encodeURIComponent(key)}=${encodeURIComponent(value)}${hash ? `#${hash}` : ''}`;
};

/** Applies auth in place. All field values must already have {{variables}} resolved. */
export async function applyAuth(auth: AuthConfig | null | undefined, req: SignableRequest, options: AuthOptions) {
  switch (auth?.type) {
    case 'bearer':
      if (auth.token) setHeader(req.headers, 'Authorization', `Bearer ${auth.token}`);
      break;
    case 'basic':
      if (auth.username !== undefined) {
        setHeader(req.headers, 'Authorization', `Basic ${Buffer.from(`${auth.username}:${auth.password || ''}`).toString('base64')}`);
      }
      break;
    case 'apiKey':
      if (!auth.key) break;
      if (auth.in === 'query') req.url = addQuery(req.url, auth.key, auth.value || '');
      else setHeader(req.headers, auth.key, auth.value || '');
      break;
    case 'jwt':
      setHeader(req.headers, 'Authorization', `Bearer ${signJwt(auth)}`);
      break;
    case 'oauth2':
      setHeader(req.headers, 'Authorization', `Bearer ${await fetchOAuth2Token(auth, options)}`);
      break;
    case 'oauth1':
      setHeader(req.headers, 'Authorization', signOAuth1(auth, req));
      break;
    case 'awsv4':
      signAwsV4(auth, req);
      break;
  }
}

export function signJwt(auth: AuthConfig, now = Date.now()): string {
  const alg = auth.algorithm || 'HS256';
  const digest = `sha${alg.slice(2)}`;
  if (!/^(HS|RS|ES)(256|384|512)$/.test(alg)) throw new Error(`Unsupported JWT algorithm: ${alg}`);
  let claims: any;
  try {
    claims = JSON.parse(auth.payload || '{}');
  } catch {
    throw new Error('JWT payload must be valid JSON');
  }
  const iat = Math.floor(now / 1000);
  claims = { iat, exp: iat + (Number(auth.expiresIn) || 300), ...claims };
  const input = `${b64url(JSON.stringify({ alg, typ: 'JWT' }))}.${b64url(JSON.stringify(claims))}`;
  if (!auth.secret) throw new Error('JWT signing key is required');
  const signature = alg.startsWith('HS')
    ? crypto.createHmac(digest, auth.secret).update(input).digest()
    : crypto.sign(digest, Buffer.from(input), { key: auth.secret, dsaEncoding: 'ieee-p1363' });
  return `${input}.${b64url(signature)}`;
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>();

export async function fetchOAuth2Token(auth: AuthConfig, options: AuthOptions): Promise<string> {
  const grant = auth.grantType || 'client_credentials';
  if (!auth.tokenUrl) throw new Error('OAuth 2.0 token URL is required');
  const cacheKey = sha256(JSON.stringify([auth.tokenUrl, grant, auth.clientId, auth.clientSecret, auth.scope, auth.audience, auth.username, auth.password, auth.refreshToken]));
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.token;

  const form = new URLSearchParams({ grant_type: grant });
  if (auth.scope) form.set('scope', auth.scope);
  if (auth.audience) form.set('audience', auth.audience);
  if (grant === 'password') {
    form.set('username', auth.username || '');
    form.set('password', auth.password || '');
  } else if (grant === 'refresh_token') {
    form.set('refresh_token', auth.refreshToken || '');
  } else if (grant !== 'client_credentials') {
    throw new Error(`Unsupported OAuth 2.0 grant: ${grant}`);
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
  if (auth.clientAuth === 'body') {
    form.set('client_id', auth.clientId || '');
    if (auth.clientSecret) form.set('client_secret', auth.clientSecret);
  } else {
    const credentials = `${encodeURIComponent(auth.clientId || '')}:${encodeURIComponent(auth.clientSecret || '')}`;
    headers.Authorization = `Basic ${Buffer.from(credentials).toString('base64')}`;
  }
  const res = await sendHttp({ method: 'POST', url: auth.tokenUrl, headers, body: form.toString(), followRedirects: false, timeoutMs: options.timeoutMs, rejectUnauthorized: options.rejectUnauthorized });
  let json: any = {};
  try {
    json = JSON.parse(res.body.toString('utf8'));
  } catch {
    // handled below: no access_token
  }
  if (res.status >= 400 || !json.access_token) {
    throw new Error(`OAuth 2.0 token request failed (HTTP ${res.status}): ${json.error_description || json.error || 'no access_token in response'}`);
  }
  const ttl = Number(json.expires_in) || 0;
  if (ttl > 60) {
    if (tokenCache.size > 200) tokenCache.clear();
    tokenCache.set(cacheKey, { token: json.access_token, expiresAt: Date.now() + (ttl - 30) * 1000 });
  }
  return json.access_token;
}

export function signOAuth1(auth: AuthConfig, req: SignableRequest, fixed?: { nonce: string; timestamp: string }): string {
  const method = auth.signatureMethod || 'HMAC-SHA1';
  if (!['HMAC-SHA1', 'HMAC-SHA256', 'PLAINTEXT'].includes(method)) throw new Error(`Unsupported OAuth 1.0 signature method: ${method}`);
  const oauth: Record<string, string> = {
    oauth_consumer_key: auth.consumerKey || '',
    oauth_nonce: fixed?.nonce ?? crypto.randomBytes(16).toString('hex'),
    oauth_signature_method: method,
    oauth_timestamp: fixed?.timestamp ?? String(Math.floor(Date.now() / 1000)),
    oauth_version: '1.0',
  };
  if (auth.accessToken) oauth.oauth_token = auth.accessToken;
  const url = new URL(req.url);
  const params: Array<[string, string]> = [...url.searchParams.entries(), ...Object.entries(oauth)];
  const contentType = Object.entries(req.headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] || '';
  if (contentType.includes('application/x-www-form-urlencoded') && req.body) {
    params.push(...new URLSearchParams(req.body.toString()).entries());
  }
  const normalized = params
    .map(([k, v]) => [rfc3986(k), rfc3986(v)])
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
    .map((p) => p.join('='))
    .join('&');
  const base = [req.method.toUpperCase(), rfc3986(`${url.origin}${url.pathname}`), rfc3986(normalized)].join('&');
  const key = `${rfc3986(auth.consumerSecret || '')}&${rfc3986(auth.tokenSecret || '')}`;
  oauth.oauth_signature =
    method === 'PLAINTEXT' ? key : crypto.createHmac(method === 'HMAC-SHA1' ? 'sha1' : 'sha256', key).update(base).digest('base64');
  return `OAuth ${Object.entries(oauth).map(([k, v]) => `${rfc3986(k)}="${rfc3986(v)}"`).join(', ')}`;
}

export function signAwsV4(auth: AuthConfig, req: SignableRequest, now = new Date()) {
  const { accessKey, secretKey, sessionToken } = auth;
  const region = auth.region || 'us-east-1';
  const service = auth.service || 'execute-api';
  if (!accessKey || !secretKey) throw new Error('AWS access key and secret key are required');
  const url = new URL(req.url);
  const amzDate = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const payloadHash = sha256(req.body ?? '');
  setHeader(req.headers, 'X-Amz-Date', amzDate);
  if (service === 's3') setHeader(req.headers, 'X-Amz-Content-Sha256', payloadHash);
  if (sessionToken) setHeader(req.headers, 'X-Amz-Security-Token', sessionToken);

  // Sign host, content-type and x-amz-* only; proxies may alter other headers.
  const signed: Record<string, string> = { host: url.host };
  for (const [k, v] of Object.entries(req.headers)) {
    const name = k.toLowerCase();
    if (name === 'host' || name === 'content-type' || name.startsWith('x-amz-')) signed[name] = v.trim().replace(/\s+/g, ' ');
  }
  const names = Object.keys(signed).sort();
  // S3 signs the path as sent; every other service signs each segment encoded once more.
  const path = service === 's3' ? url.pathname : url.pathname.split('/').map(rfc3986).join('/');
  const query = [...url.searchParams.entries()]
    .map(([k, v]) => [rfc3986(k), rfc3986(v)])
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
    .map((p) => p.join('='))
    .join('&');
  // Send the query exactly as it was signed.
  if (query) {
    url.search = query;
    req.url = url.toString();
  }
  const canonical = [req.method.toUpperCase(), path || '/', query, ...names.map((n) => `${n}:${signed[n]}`), '', names.join(';'), payloadHash].join('\n');
  const scope = `${date}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const hmac = (key: string | Buffer, data: string) => crypto.createHmac('sha256', key).update(data).digest();
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${secretKey}`, date), region), service), 'aws4_request');
  const signature = crypto.createHmac('sha256', signingKey).update(toSign).digest('hex');
  setHeader(req.headers, 'Authorization', `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`);
}

/** Builds the Authorization header answering a `WWW-Authenticate: Digest` challenge, or null. */
export function digestAuthorization(auth: AuthConfig, method: string, rawUrl: string, challenge: string, cnonce = crypto.randomBytes(8).toString('hex')): string | null {
  if (!/^\s*Digest\s/i.test(challenge)) return null;
  const field = (name: string) => {
    const m = challenge.match(new RegExp(`(?:^|[\\s,])${name}=(?:"([^"]*)"|([^\\s,]+))`, 'i'));
    return m ? m[1] ?? m[2] : undefined;
  };
  const realm = field('realm') || '';
  const nonce = field('nonce') || '';
  const opaque = field('opaque');
  const algorithm = field('algorithm') || 'MD5';
  const hashName = /^SHA-256/i.test(algorithm) ? 'sha256' : /^MD5/i.test(algorithm) ? 'md5' : null;
  if (!hashName) return null;
  const offered = (field('qop') || '').split(',').map((q) => q.trim());
  const qop = offered.includes('auth') ? 'auth' : undefined;
  if (!qop && field('qop')) return null; // auth-int only
  const hash = (s: string) => crypto.createHash(hashName).update(s).digest('hex');
  const url = new URL(rawUrl);
  const uri = url.pathname + url.search;
  const nc = '00000001';
  let ha1 = hash(`${auth.username || ''}:${realm}:${auth.password || ''}`);
  if (/-sess$/i.test(algorithm)) ha1 = hash(`${ha1}:${nonce}:${cnonce}`);
  const ha2 = hash(`${method.toUpperCase()}:${uri}`);
  const response = qop ? hash(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`) : hash(`${ha1}:${nonce}:${ha2}`);
  const parts = [`username="${(auth.username || '').replace(/["\\]/g, '\\$&')}"`, `realm="${realm}"`, `nonce="${nonce}"`, `uri="${uri}"`, `algorithm=${algorithm}`, `response="${response}"`];
  if (qop) parts.push(`qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`);
  if (opaque !== undefined) parts.push(`opaque="${opaque}"`);
  return `Digest ${parts.join(', ')}`;
}
