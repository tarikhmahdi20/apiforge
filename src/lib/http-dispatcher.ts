import axios, { AxiosRequestConfig } from 'axios';
import https from 'https';
import { prisma } from './prisma';
import { replaceVariables } from './variable-replacer';
import { evaluateAssertions, AssertionRule, AssertionResult } from './assertions-engine';
import { executeScriptSandboxAsync } from './script-sandbox';
import { buildCurlFromRequest } from './curl-parser';

export interface DispatchRequestInput {
  name?: string;
  method?: string;
  url: string;
  headers?: Array<{ key: string; value: string; enabled?: boolean }> | Record<string, string>;
  queryParams?: Array<{ key: string; value: string; enabled?: boolean }>;
  bodyType?: string;
  body?: any;
  auth?: {
    type?: string;
    token?: string;
    username?: string;
    password?: string;
    key?: string;
    value?: string;
    in?: 'header' | 'query';
  } | null;
  preScript?: string;
  postScript?: string;
  assertions?: AssertionRule[];
  environmentId?: string | null;
  variables?: Record<string, string>;
  allowSelfSignedSsl?: boolean;
  timeoutMs?: number;
  baseUrlOverride?: string;
  globalHeadersOverride?: Record<string, string>;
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
  responseBody: any;
  assertions: AssertionResult[];
  scriptTests: Array<{ name: string; passed: boolean; error?: string }>;
  passed: boolean;
  updatedVariables: Record<string, string>;
  capturedVariables: Record<string, { value: string; source: string }>;
  logs: string[];
  error: string | null;
}

function isBlockedSsrfHost(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase();
    return (
      host === '169.254.169.254' ||
      host === 'metadata.google.internal' ||
      host === '[fd00:ec2::254]' ||
      host === '100.100.100.200'
    );
  } catch {
    return false;
  }
}

export async function loadEnvironmentVariablesMap(
  environmentId?: string | null
): Promise<Record<string, string>> {
  if (!environmentId) return {};
  try {
    const env = await prisma.environment.findUnique({
      where: { id: environmentId },
      include: { variables: true },
    });
    if (!env) return {};
    const map: Record<string, string> = {};
    env.variables.forEach((v) => {
      if (v.enabled && v.key) {
        map[v.key] = v.value ?? '';
      }
    });
    return map;
  } catch {
    return {};
  }
}

export async function dispatchHttpRequest(
  input: DispatchRequestInput
): Promise<DispatchRequestOutput> {
  const method = (input.method || 'GET').toUpperCase();
  const envVars = await loadEnvironmentVariablesMap(input.environmentId);
  let activeVars: Record<string, string> = {
    ...envVars,
    ...(input.variables || {}),
  };

  const allLogs: string[] = [];
  const allCaptured: Record<string, { value: string; source: string }> = {};

  // Build initial header dictionary before pre-script
  const initialHeaders: Record<string, string> = {};
  if (Array.isArray(input.headers)) {
    input.headers.forEach((h) => {
      if (h && h.enabled !== false && h.key && h.key.trim()) {
        initialHeaders[h.key.trim()] = String(h.value ?? '');
      }
    });
  } else if (input.headers && typeof input.headers === 'object') {
    Object.entries(input.headers).forEach(([k, v]) => {
      if (k && v !== undefined && v !== null) {
        initialHeaders[k.trim()] = String(v);
      }
    });
  }

  // Run Pre-request Script if provided
  if (input.preScript && input.preScript.trim() !== '') {
    const preRes = await executeScriptSandboxAsync(
      input.preScript,
      {
        variables: activeVars,
        request: {
          url: input.url,
          method,
          headers: initialHeaders,
          body: typeof input.body === 'string' ? input.body : JSON.stringify(input.body ?? ''),
        },
      },
      false
    );
    activeVars = { ...activeVars, ...preRes.updatedVariables };
    Object.assign(allCaptured, preRes.capturedVariables);
    allLogs.push(...preRes.logs);
  }

  // Resolve URL & base override
  let resolvedUrl = replaceVariables(input.url || '', activeVars).trim();

  // Replace :param or {param} path tokens if present in activeVars
  resolvedUrl = resolvedUrl.replace(/\/:([a-zA-Z0-9_]+)(?=\/|\?|$)/g, (full, paramName) => {
    if (Object.prototype.hasOwnProperty.call(activeVars, paramName) && activeVars[paramName]) {
      return `/${encodeURIComponent(activeVars[paramName])}`;
    }
    return full;
  });

  if (input.baseUrlOverride && input.baseUrlOverride.trim()) {
    const cleanBase = replaceVariables(input.baseUrlOverride.trim(), activeVars).replace(/\/+$/, '');
    if (/^https?:\/\/[^/]+/i.test(resolvedUrl)) {
      resolvedUrl = resolvedUrl.replace(/^https?:\/\/[^/]+/i, cleanBase);
    } else if (resolvedUrl.startsWith('/')) {
      resolvedUrl = `${cleanBase}${resolvedUrl}`;
    } else {
      resolvedUrl = `${cleanBase}/${resolvedUrl}`;
    }
  }

  // Append Query Params
  if (Array.isArray(input.queryParams) && input.queryParams.length > 0) {
    const enabledQp = input.queryParams.filter((q) => q && q.enabled !== false && q.key && q.key.trim());
    if (enabledQp.length > 0) {
      const existingQuery = resolvedUrl.includes('?') ? resolvedUrl.split('?')[1] : '';
      const existingKeys = new Set(
        existingQuery
          .split('&')
          .filter(Boolean)
          .map((pair) => decodeURIComponent(pair.split('=')[0]))
      );
      const queryChunks: string[] = [];
      enabledQp.forEach((qp) => {
        const k = replaceVariables(qp.key.trim(), activeVars);
        const v = replaceVariables(String(qp.value ?? ''), activeVars);
        if (!existingKeys.has(k)) {
          queryChunks.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
        }
      });
      if (queryChunks.length > 0) {
        resolvedUrl += (resolvedUrl.includes('?') ? '&' : '?') + queryChunks.join('&');
      }
    }
  }

  // Resolve Headers
  const resolvedHeaders: Record<string, string> = {};
  Object.entries(initialHeaders).forEach(([k, v]) => {
    const rk = replaceVariables(k, activeVars);
    const rv = replaceVariables(v, activeVars);
    resolvedHeaders[rk] = rv;
  });

  // Apply Auth
  const auth = input.auth;
  if (auth && auth.type && auth.type !== 'none') {
    if (auth.type === 'bearer' && auth.token) {
      const tok = replaceVariables(auth.token, activeVars);
      resolvedHeaders['Authorization'] = `Bearer ${tok}`;
    } else if (auth.type === 'basic' && auth.username !== undefined) {
      const user = replaceVariables(auth.username || '', activeVars);
      const pass = replaceVariables(auth.password || '', activeVars);
      const encoded = Buffer.from(`${user}:${pass}`).toString('base64');
      resolvedHeaders['Authorization'] = `Basic ${encoded}`;
    } else if (auth.type === 'apiKey' && auth.key) {
      const k = replaceVariables(auth.key, activeVars);
      const v = replaceVariables(auth.value || '', activeVars);
      if (auth.in === 'query') {
        const sep = resolvedUrl.includes('?') ? '&' : '?';
        resolvedUrl += `${sep}${encodeURIComponent(k)}=${encodeURIComponent(v)}`;
      } else {
        resolvedHeaders[k] = v;
      }
    }
  }

  // Apply Global Headers Override (highest priority, case-insensitive dedupe)
  if (input.globalHeadersOverride) {
    Object.entries(input.globalHeadersOverride).forEach(([gk, gv]) => {
      if (!gk || gv === undefined || gv === null || String(gv).trim() === '') return;
      const existingMatch = Object.keys(resolvedHeaders).find(
        (ek) => ek.toLowerCase() === gk.toLowerCase()
      );
      if (existingMatch && existingMatch !== gk) {
        delete resolvedHeaders[existingMatch];
      }
      resolvedHeaders[gk] = replaceVariables(String(gv), activeVars);
    });
  }

  if (!Object.keys(resolvedHeaders).some((k) => k.toLowerCase() === 'user-agent')) {
    resolvedHeaders['User-Agent'] = 'APIForge-Engine/2.0';
  }

  // Resolve Request Body
  let resolvedBody: any = undefined;
  const bodyType = (input.bodyType || 'none').toLowerCase();
  if (!['GET', 'HEAD'].includes(method) && bodyType !== 'none' && input.body !== undefined && input.body !== null) {
    if (bodyType === 'json') {
      const rawStr = typeof input.body === 'string' ? replaceVariables(input.body, activeVars) : JSON.stringify(input.body);
      if (rawStr.trim() !== '') {
        try {
          resolvedBody = JSON.parse(rawStr);
        } catch {
          resolvedBody = rawStr;
        }
        if (!Object.keys(resolvedHeaders).some((k) => k.toLowerCase() === 'content-type')) {
          resolvedHeaders['Content-Type'] = 'application/json';
        }
      }
    } else if (bodyType === 'graphql') {
      let gqlPayload: any = input.body;
      if (typeof input.body === 'string') {
        const replaced = replaceVariables(input.body, activeVars);
        try {
          gqlPayload = JSON.parse(replaced);
        } catch {
          gqlPayload = { query: replaced };
        }
      }
      resolvedBody = gqlPayload;
      if (!Object.keys(resolvedHeaders).some((k) => k.toLowerCase() === 'content-type')) {
        resolvedHeaders['Content-Type'] = 'application/json';
      }
    } else if (bodyType === 'x-www-form-urlencoded') {
      if (typeof input.body === 'string') {
        resolvedBody = replaceVariables(input.body, activeVars);
      } else if (typeof input.body === 'object') {
        const sp = new URLSearchParams();
        Object.entries(input.body).forEach(([k, v]) => {
          sp.append(replaceVariables(k, activeVars), replaceVariables(String(v ?? ''), activeVars));
        });
        resolvedBody = sp.toString();
      }
      if (!Object.keys(resolvedHeaders).some((k) => k.toLowerCase() === 'content-type')) {
        resolvedHeaders['Content-Type'] = 'application/x-www-form-urlencoded';
      }
    } else {
      resolvedBody = typeof input.body === 'string' ? replaceVariables(input.body, activeVars) : input.body;
    }
  }

  const generatedCurl = buildCurlFromRequest({
    method,
    url: resolvedUrl,
    headers: resolvedHeaders,
    bodyType,
    body: resolvedBody,
  });

  if (!/^https?:\/\//i.test(resolvedUrl)) {
    return {
      finalUrl: resolvedUrl,
      method,
      resolvedHeaders,
      resolvedBody,
      generatedCurl,
      statusCode: 0,
      statusText: 'INVALID_URL',
      responseTime: 0,
      responseSize: 0,
      responseHeaders: {},
      responseBody: { error: `Invalid or unresolved URL '${resolvedUrl}'. Ensure protocol (http:// or https://) or environment {{baseUrl}} is configured.` },
      assertions: [],
      scriptTests: [],
      passed: false,
      updatedVariables: activeVars,
      capturedVariables: allCaptured,
      logs: allLogs,
      error: `Invalid or unresolved URL: ${resolvedUrl}`,
    };
  }

  if (isBlockedSsrfHost(resolvedUrl)) {
    return {
      finalUrl: resolvedUrl,
      method,
      resolvedHeaders,
      resolvedBody,
      generatedCurl,
      statusCode: 403,
      statusText: 'FORBIDDEN_HOST',
      responseTime: 0,
      responseSize: 0,
      responseHeaders: {},
      responseBody: { error: 'Requests to cloud metadata endpoints are blocked by SSRF policy.' },
      assertions: [],
      scriptTests: [],
      passed: false,
      updatedVariables: activeVars,
      capturedVariables: allCaptured,
      logs: allLogs,
      error: 'Blocked metadata endpoint (SSRF protection)',
    };
  }

  const startTime = Date.now();
  let statusCode = 0;
  let statusText = 'ERROR';
  let responseTime = 0;
  let responseHeaders: Record<string, string> = {};
  let responseBody: any = null;
  let responseSize = 0;
  let networkError: string | null = null;

  try {
    const httpsAgent = new https.Agent({
      rejectUnauthorized: input.allowSelfSignedSsl === false ? true : false,
    });

    const axiosConfig: AxiosRequestConfig = {
      method,
      url: resolvedUrl,
      headers: resolvedHeaders,
      data: resolvedBody,
      timeout: input.timeoutMs && input.timeoutMs >= 1000 ? input.timeoutMs : 30000,
      validateStatus: () => true,
      httpsAgent,
      maxBodyLength: 25 * 1024 * 1024,
      maxContentLength: 25 * 1024 * 1024,
    };

    const res = await axios(axiosConfig);
    responseTime = Date.now() - startTime;
    statusCode = res.status;
    statusText = res.statusText || String(res.status);
    responseBody = res.data;

    Object.entries(res.headers || {}).forEach(([hk, hv]) => {
      responseHeaders[hk] = Array.isArray(hv) ? hv.join(', ') : String(hv ?? '');
    });

    const serialized =
      typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '');
    responseSize = Buffer.byteLength(serialized, 'utf8');
  } catch (err: any) {
    responseTime = Date.now() - startTime;
    networkError = err?.message || 'Network execution failed';
    statusText = err?.code || 'NETWORK_ERROR';
    responseBody = {
      error: networkError,
      code: err?.code || 'UNKNOWN',
    };
  }

  // Run Post-response / Test Script
  let scriptTests: Array<{ name: string; passed: boolean; error?: string }> = [];
  if ((input.postScript && input.postScript.trim() !== '') || statusCode > 0) {
    const postRes = await executeScriptSandboxAsync(
      input.postScript || '',
      {
        variables: activeVars,
        request: {
          url: resolvedUrl,
          method,
          headers: resolvedHeaders,
          body: typeof resolvedBody === 'string' ? resolvedBody : JSON.stringify(resolvedBody ?? ''),
        },
        response: {
          statusCode,
          responseTime,
          headers: responseHeaders,
          body: responseBody,
        },
      },
      true
    );
    activeVars = { ...activeVars, ...postRes.updatedVariables };
    Object.assign(allCaptured, postRes.capturedVariables);
    allLogs.push(...postRes.logs);
    scriptTests = postRes.testResults;
  }

  // Evaluate declarative assertions
  const evaluatedAssertions = evaluateAssertions(
    {
      statusCode,
      responseTime,
      headers: responseHeaders,
      body: responseBody,
    },
    input.assertions || []
  );

  // Merge pm.test results into assertion list for unified UI & DB reporting
  const scriptAssertionItems: AssertionResult[] = scriptTests.map((st) => ({
    rule: {
      type: 'script',
      operator: 'pm.test',
      expected: st.name,
    },
    passed: st.passed,
    actual: st.passed ? 'PASSED' : st.error || 'FAILED',
    message: st.passed ? `Passed: ${st.name}` : `Failed: ${st.name} (${st.error || 'Assertion failed'})`,
  }));

  const combinedAssertions = [...evaluatedAssertions, ...scriptAssertionItems];

  const passed =
    networkError === null &&
    statusCode > 0 &&
    (combinedAssertions.length > 0
      ? combinedAssertions.every((a) => a.passed)
      : statusCode >= 200 && statusCode < 400);

  return {
    finalUrl: resolvedUrl,
    method,
    resolvedHeaders,
    resolvedBody,
    generatedCurl,
    statusCode,
    statusText,
    responseTime,
    responseSize,
    responseHeaders,
    responseBody,
    assertions: combinedAssertions,
    scriptTests,
    passed,
    updatedVariables: activeVars,
    capturedVariables: allCaptured,
    logs: allLogs,
    error: networkError,
  };
}

