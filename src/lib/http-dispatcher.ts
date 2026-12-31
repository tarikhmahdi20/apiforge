import { prisma } from './prisma';
import { RunError } from './errors';
import { replaceVariables } from './variable-replacer';
import { evaluateAssertions, AssertionRule, AssertionResult } from './assertions-engine';
import { executeScriptSandboxAsync } from './script-sandbox';
import { buildCurlFromRequest } from './curl-parser';
import { hasHeader, removeHeader, sendHttp, setHeader, type Timings, type TransportResponse } from './http/transport';
import { applyAuth, digestAuthorization, type AuthConfig } from './http/auth';
import { buildBody } from './http/body';
import { CookieJar } from './http/cookie-jar';
import type { ExtractRule, RetryRule } from './request-settings';
import { JSONPath } from 'jsonpath-plus';

type KeyValue = { key: string; value: string; enabled?: boolean };

export interface DispatchRequestInput {
  name?: string;
  method?: string;
  url: string;
  headers?: KeyValue[] | Record<string, string>;
  queryParams?: KeyValue[];
  bodyType?: string;
  body?: any;
  auth?: AuthConfig | null;
  preScript?: string;
  postScript?: string;
  assertions?: AssertionRule[];
  environmentId?: string | null;
  variables?: Record<string, string>;
  allowSelfSignedSsl?: boolean;
  followRedirects?: boolean;
  timeoutMs?: number;
  baseUrlOverride?: string;
  globalHeadersOverride?: Record<string, string>;
  signal?: AbortSignal;
  /** Scripts of the collection and folders; they run before the request's own. */
  preScripts?: string[];
  postScripts?: string[];
  extract?: ExtractRule[];
  retry?: RetryRule;
  /** Share one jar between requests to keep a session. Without it, cookies last for this request only. */
  jar?: CookieJar;
}

export interface ResponseCookie {
  name: string;
  value: string;
  attributes: Record<string, string>;
}

export interface DispatchRequestOutput {
  finalUrl: string;
  method: string;
  resolvedHeaders: Record<string, string>;
  resolvedBody: any;
  generatedCurl: string;
  statusCode: number;
  statusText: string;
  responseTime: number;
  responseSize: number;
  responseHeaders: Record<string, string>;
  /** Parsed JSON when possible, otherwise text. */
  responseBody: any;
  /** Exact response text; null for binary content. */
  responseText: string | null;
  /** Base64 of binary responses up to 5 MB, for preview and download. */
  responseBase64: string | null;
  cookies: ResponseCookie[];
  timings: Timings | null;
  redirects: TransportResponse['redirects'];
  httpVersion: string;
  remoteAddress: string;
  assertions: AssertionResult[];
  scriptTests: Array<{ name: string; passed: boolean; error?: string }>;
  passed: boolean;
  updatedVariables: Record<string, string>;
  capturedVariables: Record<string, { value: string; source: string }>;
  logs: string[];
  error: string | null;
  /** How often the request was sent, including retries. */
  attempts: number;
}

export interface LoadedEnvironment {
  name: string;
  isProduction: boolean;
  variables: Record<string, string>;
  secretValues: string[];
  /** Names marked secret, including ones without a value yet. */
  secretKeys: string[];
}

export async function loadEnvironment(environmentId?: string | null): Promise<LoadedEnvironment | null> {
  if (!environmentId) return null;
  const env = await prisma.environment.findUnique({ where: { id: environmentId }, include: { variables: true } });
  // Falling back to "no environment" would silently drop variables and the production safeguards.
  if (!env) throw new RunError('The selected environment no longer exists. Choose another one.', 404, 'ENVIRONMENT_NOT_FOUND');
  const enabled = env.variables.filter((v) => v.enabled && v.key);
  return {
    name: env.name,
    isProduction: env.isProduction,
    variables: Object.fromEntries(enabled.map((v) => [v.key, v.value ?? ''])),
    secretValues: enabled.filter((v) => v.isSecret && v.value).map((v) => v.value),
    secretKeys: enabled.filter((v) => v.isSecret).map((v) => v.key),
  };
}

export async function loadEnvironmentVariablesMap(environmentId?: string | null): Promise<Record<string, string>> {
  return (await loadEnvironment(environmentId))?.variables ?? {};
}

const TEXTUAL = /^(text\/|application\/(.*\+)?(json|xml|javascript|graphql|x-www-form-urlencoded|x-ndjson|yaml|x-yaml))|image\/svg/i;

function isBinary(contentType: string, body: Buffer): boolean {
  if (TEXTUAL.test(contentType)) return false;
  return body.subarray(0, 1024).includes(0) || /^(image|audio|video|font)\/|octet-stream|pdf|zip/i.test(contentType);
}

function parseCookie(line: string): ResponseCookie {
  const [pair, ...attrs] = line.split(';').map((s) => s.trim());
  const eq = pair.indexOf('=');
  return {
    name: pair.slice(0, eq),
    value: pair.slice(eq + 1),
    attributes: Object.fromEntries(attrs.filter(Boolean).map((a) => {
      const i = a.indexOf('=');
      return i < 0 ? [a, 'true'] : [a.slice(0, i), a.slice(i + 1)];
    })),
  };
}

const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

function resolveUrl(input: DispatchRequestInput, rawUrl: string, vars: Record<string, string>): string {
  let url = replaceVariables(rawUrl || '', vars).trim();
  // Fill :param path segments that match a variable.
  url = url.replace(/\/:([a-zA-Z0-9_]+)(?=\/|\?|$)/g, (full, name) => (vars[name] ? `/${encodeURIComponent(vars[name])}` : full));

  if (input.baseUrlOverride?.trim()) {
    const base = replaceVariables(input.baseUrlOverride.trim(), vars).replace(/\/+$/, '');
    if (/^https?:\/\/[^/]+/i.test(url)) url = url.replace(/^https?:\/\/[^/]+/i, () => base);
    else url = `${base}${url.startsWith('/') ? '' : '/'}${url}`;
  }

  const params = (input.queryParams || []).filter((q) => q && q.enabled !== false && q.key?.trim());
  if (params.length > 0) {
    const [withoutHash, hash] = url.split('#');
    const existing = new Set((withoutHash.split('?')[1] || '').split('&').filter(Boolean).map((p) => safeDecode(p.split('=')[0])));
    const added = params
      .map((q) => [replaceVariables(q.key.trim(), vars), replaceVariables(String(q.value ?? ''), vars)])
      .filter(([k]) => !existing.has(k))
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
    url = withoutHash + (added.length ? (withoutHash.includes('?') ? '&' : '?') + added.join('&') : '') + (hash ? `#${hash}` : '');
  }
  return url;
}

export interface ResolvedRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Buffer | string | undefined;
  /** Body as shown to the user; file contents are summarised. */
  display: any;
  auth: AuthConfig | null;
}

/**
 * Applies variables, body encoding, header overrides and auth. Fills `request` in place so that a
 * failure part-way still leaves the caller something to show.
 */
export async function resolveRequest(
  input: DispatchRequestInput,
  raw: { rawUrl: string; rawHeaders: Record<string, string>; rawBody: any },
  vars: Record<string, string>,
  request: ResolvedRequest
): Promise<ResolvedRequest> {
  const { headers, method } = request;
  for (const [k, v] of Object.entries(raw.rawHeaders)) setHeader(headers, replaceVariables(k, vars), replaceVariables(v, vars));
  request.url = resolveUrl(input, raw.rawUrl, vars);
  if (!/^https?:\/\//i.test(request.url)) {
    throw Object.assign(
      new Error(`Invalid or unresolved URL: "${request.url}". Include http:// or https://, or define the {{variables}} it uses.`),
      { code: 'INVALID_URL' }
    );
  }

  const bodyType = (input.bodyType || 'none').toLowerCase();
  if (!['GET', 'HEAD'].includes(method)) {
    const built = buildBody(bodyType, raw.rawBody, vars);
    request.body = built.payload;
    request.display = built.display;
    if (built.contentType && (bodyType === 'form-data' || !hasHeader(headers, 'content-type'))) {
      // A multipart boundary must match the body, so it replaces any user-set value.
      setHeader(headers, 'Content-Type', built.contentType);
    }
  }

  const auth: AuthConfig | null = input.auth
    ? Object.fromEntries(Object.entries(input.auth).map(([k, v]) => [k, typeof v === 'string' ? replaceVariables(v, vars) : v]))
    : null;
  request.auth = auth;
  // Overrides go first so signature-based auth covers the final headers; an explicit
  // Authorization override still wins and is re-applied afterwards.
  const overrides = Object.entries(input.globalHeadersOverride || {}).filter(([k, v]) => k && String(v ?? '').trim());
  overrides.forEach(([k, v]) => setHeader(headers, k, replaceVariables(String(v), vars)));
  if (!hasHeader(headers, 'user-agent')) headers['User-Agent'] = 'APIForge/2.0';
  await applyAuth(auth, request, { rejectUnauthorized: input.allowSelfSignedSsl !== true, timeoutMs: input.timeoutMs });
  overrides
    .filter(([k]) => /^authorization$/i.test(k) || k.toLowerCase() === String(auth?.key || '').toLowerCase())
    .forEach(([k, v]) => setHeader(headers, k, replaceVariables(String(v), vars)));
  return request;
}

/** Header rows or a plain object to a plain object, dropping disabled rows. */
export function headerMap(headers: DispatchRequestInput['headers']): Record<string, string> {
  const rows: KeyValue[] = Array.isArray(headers) ? headers : Object.entries(headers || {}).map(([key, value]) => ({ key, value }));
  return Object.fromEntries(rows.filter((h) => h && h.enabled !== false && h.key?.trim()).map((h) => [h.key.trim(), String(h.value ?? '')]));
}

/** Reads one value from a response, or undefined when it is not there. */
function extractValue(rule: ExtractRule, res: { body: unknown; text: string; headers: Record<string, string>; cookies: ResponseCookie[] }): string | undefined {
  let value: unknown;
  if (rule.from === 'header') value = res.headers[rule.path.toLowerCase()];
  else if (rule.from === 'cookie') value = res.cookies.find((c) => c.name === rule.path)?.value;
  else if (rule.from === 'regex') {
    const m = new RegExp(rule.path).exec(res.text);
    value = m?.[1] ?? m?.[0];
  } else if (res.body && typeof res.body === 'object') value = JSONPath({ path: rule.path, json: res.body, eval: 'safe' })?.[0];
  return value === undefined || value === null ? undefined : typeof value === 'object' ? JSON.stringify(value) : String(value);
}

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done);
  });

/** Trying again cannot help when the request itself is wrong or not allowed. */
const PERMANENT = new Set(['BLOCKED_TARGET', 'INVALID_URL']);

export async function dispatchHttpRequest(input: DispatchRequestInput): Promise<DispatchRequestOutput> {
  const { retry, signal } = input;
  const jar = input.jar ?? new CookieJar();
  const logs: string[] = [];
  for (let attempt = 1; ; attempt++) {
    const out = await dispatchOnce({ ...input, jar });
    logs.push(...out.logs);
    const temporary = out.error ? !PERMANENT.has(out.statusText) : out.statusCode === 429 || out.statusCode >= 500;
    const again = retry?.until === 'passed' ? !out.passed && !(out.error && !temporary) : temporary;
    if (!retry || !again || attempt >= retry.attempts || signal?.aborted) return { ...out, logs, attempts: attempt };
    logs.push(`[RETRY] Attempt ${attempt} of ${retry.attempts}: ${out.error ?? `HTTP ${out.statusCode}`}. Next try in ${retry.delayMs}ms.`);
    await wait(retry.delayMs, signal);
    if (signal?.aborted) return { ...out, logs, attempts: attempt };
  }
}

async function dispatchOnce(input: DispatchRequestInput): Promise<Omit<DispatchRequestOutput, 'attempts'>> {
  let vars: Record<string, string> = { ...(await loadEnvironmentVariablesMap(input.environmentId)), ...(input.variables || {}) };
  const logs: string[] = [];
  const captured: DispatchRequestOutput['capturedVariables'] = {};
  const scriptTests: DispatchRequestOutput['scriptTests'] = [];

  let method = (input.method || 'GET').toUpperCase();
  let rawUrl = input.url || '';
  let rawBody = input.body;
  let rawHeaders = headerMap(input.headers);

  for (const script of [...(input.preScripts ?? []), input.preScript ?? '']) {
    if (!script.trim()) continue;
    const bodyText = typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody ?? '');
    const pre = await executeScriptSandboxAsync(script, {
      variables: vars,
      requestName: input.name,
      request: { url: rawUrl, method, headers: rawHeaders, body: bodyText },
      allowSelfSignedSsl: input.allowSelfSignedSsl,
    });
    vars = pre.updatedVariables;
    Object.assign(captured, pre.capturedVariables);
    logs.push(...pre.logs);
    scriptTests.push(...pre.testResults);
    if (pre.request) {
      rawUrl = pre.request.url;
      method = pre.request.method.toUpperCase();
      rawHeaders = pre.request.headers;
      if (pre.request.body !== bodyText) rawBody = pre.request.body;
    }
  }

  const headers: Record<string, string> = {};
  const request: ResolvedRequest = { method, url: '', headers, body: undefined, display: undefined, auth: null };
  const bodyType = (input.bodyType || 'none').toLowerCase();
  let response: TransportResponse | null = null;
  let error: string | null = null;
  let errorCode = 'ERROR';
  const started = Date.now();

  try {
    await resolveRequest(input, { rawUrl, rawHeaders, rawBody }, vars, request);
    const { auth } = request;
    const resolvedHeaders = request.headers;

    const send = () =>
      sendHttp({
        method,
        url: request.url,
        headers: request.headers,
        body: request.body,
        timeoutMs: Math.max(1, input.timeoutMs || 30000),
        rejectUnauthorized: input.allowSelfSignedSsl !== true,
        followRedirects: input.followRedirects,
        sensitiveHeaders: auth?.type === 'apiKey' && auth.key ? [String(auth.key)] : [],
        signal: input.signal,
        jar: input.jar,
      });
    response = await send();
    if (auth?.type === 'digest' && response.status === 401) {
      const header = digestAuthorization(auth, method, request.url, response.headers['www-authenticate'] || '');
      if (header) {
        setHeader(resolvedHeaders, 'Authorization', header);
        response = await send();
      }
    }
  } catch (err: any) {
    error = err?.message || err?.code || 'Network request failed';
    if (errorCode === 'ERROR') errorCode = err?.code || 'REQUEST_ERROR';
    if (/CERT|SELF_SIGNED|UNABLE_TO_(VERIFY|GET)/.test(err?.code || '')) {
      error += ' (enable "Allow self-signed certificates" in Settings to skip TLS verification)';
    }
  }
  const resolvedHeaders = request.headers;
  const displayBody = request.display;
  removeHeader(resolvedHeaders, 'content-length');

  const contentType = response?.headers['content-type'] || '';
  const binary = response ? isBinary(contentType, response.body) : false;
  const responseText = response && !binary ? response.body.toString('utf8') : null;
  let responseBody: any = error ? { error, code: errorCode } : binary ? `[binary ${contentType || 'data'}: ${response!.body.length} bytes]` : responseText;
  if (responseText && (/json/i.test(contentType) || /^\s*[[{]/.test(responseText))) {
    try {
      responseBody = JSON.parse(responseText);
    } catch {
      // Keep the raw text when the server mislabels its content.
    }
  }
  const statusCode = response?.status ?? 0;
  const responseTime = response ? Math.round(response.timings.total) : Date.now() - started;
  const responseHeaders = response?.headers ?? {};
  const cookies = (response?.setCookies || []).map(parseCookie);
  if (response?.sentCookie) setHeader(resolvedHeaders, 'Cookie', response.sentCookie);

  const extractFailures: AssertionResult[] = [];
  const scripts = ['', ...(input.postScripts ?? []), input.postScript ?? ''];
  for (const [i, script] of response ? scripts.entries() : []) {
    if (i > 0 && !script.trim()) continue;
    // The empty first pass only picks up tokens; the user's own extraction rules then win over it.
    const post = await executeScriptSandboxAsync(
      script,
      {
        skipTokenCapture: i > 0,
        variables: vars,
        requestName: input.name,
        request: { url: response!.url, method, headers: resolvedHeaders, body: typeof displayBody === 'string' ? displayBody : JSON.stringify(displayBody ?? '') },
        response: { statusCode, statusText: response!.statusText, responseTime, headers: responseHeaders, body: responseText ?? '' },
        allowSelfSignedSsl: input.allowSelfSignedSsl,
      },
      true
    );
    vars = post.updatedVariables;
    Object.assign(captured, post.capturedVariables);
    logs.push(...post.logs);
    scriptTests.push(...post.testResults);
    if (i > 0) continue;
    for (const rule of input.extract ?? []) {
      let value: string | undefined;
      let reason = 'not found in the response';
      try {
        value = extractValue(rule, { body: responseBody, text: responseText ?? '', headers: responseHeaders, cookies });
      } catch (err: any) {
        reason = err.message;
      }
      if (value !== undefined) {
        vars = { ...vars, [rule.name]: value };
        captured[rule.name] = { value, source: `${rule.from}: ${rule.path}` };
      } else {
        // Later requests would run with an old or empty value, so this has to be visible.
        extractFailures.push({ rule: { type: 'extract', operator: 'exists', path: rule.path, expected: rule.name }, passed: false, actual: reason, message: `Failed: could not set {{${rule.name}}} from ${rule.from} "${rule.path}" (${reason})` });
      }
    }
  }

  const assertions: AssertionResult[] = [
    ...(response
      ? evaluateAssertions(
          { statusCode, responseTime, headers: responseHeaders, body: responseBody },
          (input.assertions || []).map((a) => ({ ...a, expected: replaceVariables(String(a.expected ?? ''), vars) }))
        )
      : []),
    ...extractFailures,
    ...scriptTests.map((t) => ({
      rule: { type: 'script', operator: 'pm.test', expected: t.name },
      passed: t.passed,
      actual: t.passed ? 'PASSED' : t.error || 'FAILED',
      message: t.passed ? `Passed: ${t.name}` : `Failed: ${t.name} (${t.error || 'Assertion failed'})`,
    })),
  ];

  return {
    finalUrl: response?.url || request.url,
    method,
    resolvedHeaders,
    resolvedBody: displayBody,
    generatedCurl: buildCurlFromRequest({ method, url: request.url, headers: resolvedHeaders, bodyType, body: displayBody }),
    statusCode,
    statusText: response ? response.statusText || String(statusCode) : errorCode,
    responseTime,
    responseSize: response?.body.length ?? 0,
    responseHeaders,
    responseBody,
    responseText,
    responseBase64: binary && response!.body.length <= 5 * 1024 * 1024 ? response!.body.toString('base64') : null,
    cookies,
    timings: response?.timings ?? null,
    redirects: response?.redirects ?? [],
    httpVersion: response?.httpVersion ?? '',
    remoteAddress: response?.remoteAddress ?? '',
    assertions,
    scriptTests,
    passed: !error && (assertions.length > 0 ? assertions.every((a) => a.passed) : statusCode >= 200 && statusCode < 400),
    updatedVariables: vars,
    capturedVariables: captured,
    logs,
    error,
  };
}
