import vm from 'vm';
import axios from 'axios';

export interface ScriptExecutionContext {
  variables: Record<string, string>;
  request: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string;
  };
  response?: {
    statusCode: number;
    responseTime?: number;
    headers: Record<string, string>;
    body: any;
  };
}

export interface ScriptExecutionResult {
  updatedVariables: Record<string, string>;
  capturedVariables: Record<string, { value: string; source: string }>;
  testResults: Array<{ name: string; passed: boolean; error?: string }>;
  logs: string[];
}

function isBlockedMetadataHost(urlStr: string): boolean {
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

function createPmExpect(actual: any, responseStatus?: number) {
  return {
    to: {
      eql: (expected: any) => {
        if (JSON.stringify(actual) !== JSON.stringify(expected)) {
          throw new Error(`Expected ${JSON.stringify(actual)} to equal ${JSON.stringify(expected)}`);
        }
      },
      equal: (expected: any) => {
        if (actual !== expected) {
          throw new Error(`Expected ${actual} to equal ${expected}`);
        }
      },
      include: (expected: any) => {
        if (typeof actual === 'string' || Array.isArray(actual)) {
          if (!actual.includes(expected)) {
            throw new Error(`Expected ${JSON.stringify(actual)} to include ${JSON.stringify(expected)}`);
          }
        } else {
          throw new Error(`Expected target to be string or array for .include()`);
        }
      },
      be: {
        null: () => {
          if (actual !== null) throw new Error(`Expected ${actual} to be null`);
        },
        true: () => {
          if (actual !== true) throw new Error(`Expected ${actual} to be true`);
        },
        false: () => {
          if (actual !== false) throw new Error(`Expected ${actual} to be false`);
        },
        above: (n: number) => {
          if (typeof actual !== 'number' || actual <= n) {
            throw new Error(`Expected ${actual} to be above ${n}`);
          }
        },
        below: (n: number) => {
          if (typeof actual !== 'number' || actual >= n) {
            throw new Error(`Expected ${actual} to be below ${n}`);
          }
        },
        oneOf: (list: any[]) => {
          if (!Array.isArray(list) || !list.includes(actual)) {
            throw new Error(`Expected ${actual} to be one of [${(list || []).join(', ')}]`);
          }
        },
        a: (typeName: string) => {
          const t = Array.isArray(actual) ? 'array' : actual === null ? 'null' : typeof actual;
          if (t !== typeName.toLowerCase()) {
            throw new Error(`Expected ${JSON.stringify(actual)} to be a ${typeName}, got ${t}`);
          }
        },
        an: (typeName: string) => {
          const t = Array.isArray(actual) ? 'array' : actual === null ? 'null' : typeof actual;
          if (t !== typeName.toLowerCase()) {
            throw new Error(`Expected ${JSON.stringify(actual)} to be an ${typeName}, got ${t}`);
          }
        },
      },
      have: {
        property: (prop: string, val?: any) => {
          if (actual == null || typeof actual !== 'object' || !(prop in actual)) {
            throw new Error(`Expected object to have property '${prop}'`);
          }
          if (val !== undefined && actual[prop] !== val) {
            throw new Error(`Expected property '${prop}' to equal ${val}, got ${actual[prop]}`);
          }
        },
        lengthOf: (len: number) => {
          if (actual == null || actual.length !== len) {
            throw new Error(`Expected length ${len}, got ${actual?.length}`);
          }
        },
        status: (expectedStatus: number) => {
          if (responseStatus !== expectedStatus) {
            throw new Error(`Expected status ${expectedStatus} but got ${responseStatus}`);
          }
        },
      },
      exist: () => {
        if (actual === undefined || actual === null) {
          throw new Error(`Expected value to exist`);
        }
      },
      contain: {
        oneOf: (list: any[]) => {
          if (!Array.isArray(list) || !list.includes(actual)) {
            throw new Error(`Expected ${actual} to be one of [${(list || []).join(', ')}]`);
          }
        },
      },
    },
    not: {
      to: {
        be: {
          null: () => {
            if (actual === null) throw new Error(`Expected value not to be null`);
          },
          undefined: () => {
            if (actual === undefined) throw new Error(`Expected value not to be undefined`);
          },
          empty: () => {
            if (!actual || (typeof actual === 'string' && actual.length === 0) || (Array.isArray(actual) && actual.length === 0)) {
              throw new Error(`Expected value not to be empty`);
            }
          },
        },
        equal: (expected: any) => {
          if (actual === expected) throw new Error(`Expected value not to equal ${expected}`);
        },
      },
    },
  };
}

function buildSandboxObjects(
  context: ScriptExecutionContext,
  isTestScript: boolean,
  pendingRequests?: Array<{ req: any; callback?: (err: any, res: any) => void }>
) {
  const updatedVariables: Record<string, string> = { ...context.variables };
  const capturedVariables: Record<string, { value: string; source: string }> = {};
  const testResults: Array<{ name: string; passed: boolean; error?: string }> = [];
  const logs: string[] = [];

  if (isTestScript && context.response?.body) {
    try {
      const parsedBody =
        typeof context.response.body === 'string'
          ? JSON.parse(context.response.body)
          : context.response.body;
      extractCommonAuthTokens(parsedBody, updatedVariables, capturedVariables);
    } catch {
      // Non-JSON response body
    }

    if (context.response.headers) {
      const authHeader =
        context.response.headers['authorization'] || context.response.headers['Authorization'];
      if (authHeader) {
        const tokenVal = authHeader.replace(/^Bearer\s+/i, '').trim();
        if (tokenVal) {
          updatedVariables['token'] = tokenVal;
          updatedVariables['access_token'] = tokenVal;
          capturedVariables['token'] = { value: tokenVal, source: 'Header: Authorization' };
        }
      }
    }
  }

  const makeVarStore = (sourceLabel: string) => ({
    get: (key: string) => updatedVariables[key],
    set: (key: string, value: any) => {
      const valStr = typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '');
      updatedVariables[key] = valStr;
      capturedVariables[key] = { value: valStr, source: sourceLabel };
    },
    unset: (key: string) => {
      delete updatedVariables[key];
      delete capturedVariables[key];
    },
    has: (key: string) => Object.prototype.hasOwnProperty.call(updatedVariables, key),
    toObject: () => ({ ...updatedVariables }),
  });

  const pm = {
    environment: makeVarStore('pm.environment.set'),
    globals: makeVarStore('pm.globals.set'),
    collectionVariables: makeVarStore('pm.collectionVariables.set'),
    variables: makeVarStore('pm.variables.set'),
    info: {
      eventName: isTestScript ? 'test' : 'prerequest',
    },
    request: {
      url: context.request.url,
      method: context.request.method,
      headers: { ...context.request.headers },
      body: context.request.body,
    },
    response: {
      code: context.response?.statusCode || 0,
      status: String(context.response?.statusCode || 0),
      responseTime: context.response?.responseTime || 0,
      headers: context.response?.headers || {},
      text: () =>
        typeof context.response?.body === 'string'
          ? context.response.body
          : JSON.stringify(context.response?.body ?? ''),
      json: () => {
        if (typeof context.response?.body === 'object' && context.response?.body !== null) {
          return context.response.body;
        }
        try {
          return JSON.parse(context.response?.body || '{}');
        } catch {
          return {};
        }
      },
      to: {
        have: {
          status: (code: number) => {
            if (context.response?.statusCode !== code) {
              throw new Error(`Expected HTTP status ${code} but got ${context.response?.statusCode}`);
            }
          },
          jsonBody: (path?: string) => {
            const parsed =
              typeof context.response?.body === 'object'
                ? context.response?.body
                : JSON.parse(String(context.response?.body || 'null'));
            if (!parsed || typeof parsed !== 'object') {
              throw new Error('Expected valid JSON response body');
            }
            if (path && !(path in parsed)) {
              throw new Error(`Expected JSON body to contain '${path}'`);
            }
          },
        },
        be: {
          ok: () => {
            const st = context.response?.statusCode || 0;
            if (st < 200 || st >= 300) {
              throw new Error(`Expected 2xx status but got ${st}`);
            }
          },
        },
      },
    },
    test: (name: string, fn: () => void) => {
      try {
        fn();
        testResults.push({ name, passed: true });
      } catch (err: any) {
        testResults.push({ name, passed: false, error: err?.message || 'Assertion failed' });
      }
    },
    expect: (actual: any) => createPmExpect(actual, context.response?.statusCode),
    sendRequest: (req: any, callback?: (err: any, res: any) => void) => {
      if (pendingRequests) {
        pendingRequests.push({ req, callback });
      } else {
        const target = typeof req === 'string' ? req : req?.url || 'unknown';
        logs.push(`[pm.sendRequest] Queued request for ${target}`);
        if (callback) {
          callback(null, {
            code: 200,
            status: 'OK',
            json: () => ({}),
            text: () => '{}',
          });
        }
      }
    },
  };

  const sandboxConsole = {
    log: (...args: any[]) =>
      logs.push(args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ')),
    info: (...args: any[]) =>
      logs.push('[INFO] ' + args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ')),
    warn: (...args: any[]) =>
      logs.push('[WARN] ' + args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ')),
    error: (...args: any[]) =>
      logs.push('[ERROR] ' + args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ')),
  };

  let responseBodyObj: any = null;
  if (context.response?.body) {
    try {
      responseBodyObj =
        typeof context.response.body === 'object'
          ? context.response.body
          : JSON.parse(context.response.body);
    } catch {
      responseBodyObj = null;
    }
  }

  return {
    pm,
    sandboxConsole,
    responseBodyObj,
    updatedVariables,
    capturedVariables,
    testResults,
    logs,
  };
}

function runVmIsolated(
  scriptCode: string,
  pm: any,
  sandboxConsole: any,
  responseBodyObj: any,
  statusCode: number,
  logs: string[]
) {
  const rawContext = Object.create(null);
  rawContext.pm = pm;
  rawContext.console = sandboxConsole;
  rawContext.responseBody = typeof responseBodyObj === 'object' && responseBodyObj !== null ? JSON.stringify(responseBodyObj) : String(responseBodyObj ?? '');
  rawContext.responseItem = responseBodyObj;
  rawContext.statuscode = statusCode;
  rawContext.JSON = JSON;
  rawContext.Math = Math;
  rawContext.Date = Date;
  rawContext.Number = Number;
  rawContext.String = String;
  rawContext.Boolean = Boolean;
  rawContext.Array = Array;
  rawContext.Object = Object;
  rawContext.RegExp = RegExp;
  rawContext.parseInt = parseInt;
  rawContext.parseFloat = parseFloat;
  rawContext.isNaN = isNaN;
  rawContext.encodeURIComponent = encodeURIComponent;
  rawContext.decodeURIComponent = decodeURIComponent;
  rawContext.btoa = (s: string) => Buffer.from(String(s), 'binary').toString('base64');
  rawContext.atob = (s: string) => Buffer.from(String(s), 'base64').toString('binary');
  rawContext.tests = Object.create(null);

  const vmContext = vm.createContext(rawContext, {
    codeGeneration: { strings: false, wasm: false },
  });

  try {
    const wrappedScript = new vm.Script(
      `"use strict";\n${scriptCode}\n;if (typeof tests === 'object' && tests !== null) { for (const [k, v] of Object.entries(tests)) { pm.test(k, () => { if (!v) throw new Error('Expected truthy test condition'); }); } }`,
      { filename: 'apiforge-user-script.vm.js' }
    );
    wrappedScript.runInContext(vmContext, { timeout: 2500 });
  } catch (err: any) {
    logs.push(`[ERROR] Script execution error: ${err?.message || String(err)}`);
  }
}

/**
 * Synchronous isolated script execution (backwards compatible).
 */
export function executeScriptSandbox(
  scriptCode: string,
  context: ScriptExecutionContext,
  isTestScript = false
): ScriptExecutionResult {
  const {
    pm,
    sandboxConsole,
    responseBodyObj,
    updatedVariables,
    capturedVariables,
    testResults,
    logs,
  } = buildSandboxObjects(context, isTestScript);

  if (!scriptCode || scriptCode.trim() === '') {
    return { updatedVariables, capturedVariables, testResults, logs };
  }

  runVmIsolated(scriptCode, pm, sandboxConsole, responseBodyObj, context.response?.statusCode || 0, logs);

  return {
    updatedVariables,
    capturedVariables,
    testResults,
    logs,
  };
}

/**
 * Asynchronous isolated script execution supporting live HTTP calls in `pm.sendRequest`.
 */
export async function executeScriptSandboxAsync(
  scriptCode: string,
  context: ScriptExecutionContext,
  isTestScript = false
): Promise<ScriptExecutionResult> {
  const pendingRequests: Array<{ req: any; callback?: (err: any, res: any) => void }> = [];
  const {
    pm,
    sandboxConsole,
    responseBodyObj,
    updatedVariables,
    capturedVariables,
    testResults,
    logs,
  } = buildSandboxObjects(context, isTestScript, pendingRequests);

  if (!scriptCode || scriptCode.trim() === '') {
    return { updatedVariables, capturedVariables, testResults, logs };
  }

  runVmIsolated(scriptCode, pm, sandboxConsole, responseBodyObj, context.response?.statusCode || 0, logs);

  // Dispatch any queued pm.sendRequest calls (up to 5 per script for safety)
  for (const item of pendingRequests.slice(0, 5)) {
    const reqSpec = item.req;
    const url = typeof reqSpec === 'string' ? reqSpec : reqSpec?.url;
    if (!url || typeof url !== 'string') continue;

    if (isBlockedMetadataHost(url)) {
      logs.push(`[ERROR] pm.sendRequest blocked forbidden host: ${url}`);
      if (item.callback) item.callback(new Error('Blocked host'), null);
      continue;
    }

    const method = (typeof reqSpec === 'object' && reqSpec?.method ? reqSpec.method : 'GET').toUpperCase();
    const headers: Record<string, string> = {};
    if (typeof reqSpec === 'object' && reqSpec?.header) {
      if (Array.isArray(reqSpec.header)) {
        reqSpec.header.forEach((h: any) => {
          if (h?.key) headers[h.key] = String(h.value ?? '');
        });
      } else if (typeof reqSpec.header === 'object') {
        Object.assign(headers, reqSpec.header);
      }
    }

    let data: any = undefined;
    if (typeof reqSpec === 'object' && reqSpec?.body) {
      if (reqSpec.body.mode === 'raw') {
        data = reqSpec.body.raw;
        try {
          data = JSON.parse(reqSpec.body.raw);
        } catch {}
      } else if (reqSpec.body.mode === 'urlencoded' && Array.isArray(reqSpec.body.urlencoded)) {
        const params = new URLSearchParams();
        reqSpec.body.urlencoded.forEach((p: any) => {
          if (p?.key) params.append(p.key, String(p.value ?? ''));
        });
        data = params.toString();
        if (!headers['Content-Type']) headers['Content-Type'] = 'application/x-www-form-urlencoded';
      }
    }

    try {
      logs.push(`[pm.sendRequest] ${method} ${url}`);
      const res = await axios({
        url,
        method,
        headers,
        data,
        timeout: 10000,
        validateStatus: () => true,
      });

      if (item.callback) {
        const pmRes = {
          code: res.status,
          status: res.statusText,
          headers: res.headers,
          json: () => (typeof res.data === 'object' ? res.data : JSON.parse(String(res.data || '{}'))),
          text: () => (typeof res.data === 'string' ? res.data : JSON.stringify(res.data)),
        };
        try {
          item.callback(null, pmRes);
        } catch (cbErr: any) {
          logs.push(`[ERROR] pm.sendRequest callback error: ${cbErr?.message || String(cbErr)}`);
        }
      }
    } catch (netErr: any) {
      logs.push(`[ERROR] pm.sendRequest failed: ${netErr?.message || String(netErr)}`);
      if (item.callback) {
        try {
          item.callback(netErr, null);
        } catch {}
      }
    }
  }

  return {
    updatedVariables,
    capturedVariables,
    testResults,
    logs,
  };
}

/**
 * Automatically inspects top-level and auth container JSON objects for explicit token patterns
 * so downstream collection steps can chain authentication tokens seamlessly without clobbering unrelated fields.
 */
function extractCommonAuthTokens(
  body: any,
  variables: Record<string, string>,
  captured: Record<string, { value: string; source: string }>
) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;

  const explicitTokenFields = [
    'access_token',
    'accessToken',
    'id_token',
    'idToken',
    'auth_token',
    'authToken',
    'session_token',
    'sessionToken',
    'bearer_token',
    'bearerToken',
    'jwt',
    'token',
  ];

  const allowedContainers = new Set(['data', 'result', 'auth', 'session', 'tokens', 'payload']);

  const searchObj = (obj: any, path = '', depth = 0) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj) || depth > 2) return;

    for (const [key, val] of Object.entries(obj)) {
      const currentPath = path ? `${path}.${key}` : key;
      if (typeof val === 'string' && val.length >= 12) {
        if (explicitTokenFields.some((cf) => cf.toLowerCase() === key.toLowerCase())) {
          variables[key] = val;
          if (!captured['token']) {
            variables['token'] = val;
            captured['token'] = { value: val, source: `Auto-Chaining: ${currentPath}` };
          }
          if (!captured['access_token']) {
            variables['access_token'] = val;
            captured['access_token'] = { value: val, source: `Auto-Chaining: ${currentPath}` };
          }
          captured[key] = { value: val, source: `Auto-Chaining: ${currentPath}` };
        }
      } else if (
        typeof val === 'object' &&
        val !== null &&
        !Array.isArray(val) &&
        allowedContainers.has(key.toLowerCase())
      ) {
        searchObj(val, currentPath, depth + 1);
      }
    }
  };

  searchObj(body);
}
