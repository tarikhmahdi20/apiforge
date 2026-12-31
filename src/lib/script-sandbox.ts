import { newQuickJSWASMModuleFromVariant, type QuickJSContext, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import releaseSync from '@jitl/quickjs-wasmfile-release-sync';
import { SANDBOX_RUNTIME } from './sandbox-runtime';
import { sendHttp, hasHeader } from './http/transport';
import { validateJsonSchema } from './testing/json-schema';

/**
 * Runs untrusted pre-request / test scripts in QuickJS compiled to WebAssembly.
 * Node's `vm` module is not a security boundary: any host object leaks the host Function
 * constructor. Here the script lives in a separate JS engine and only JSON strings cross over.
 */
export interface ScriptExecutionContext {
  variables: Record<string, string>;
  requestName?: string;
  request: { url: string; method: string; headers: Record<string, string>; body?: string };
  response?: {
    statusCode: number;
    statusText?: string;
    responseTime?: number;
    headers: Record<string, string>;
    body: any;
  };
  allowSelfSignedSsl?: boolean;
  /** Tokens were already picked up, so a second script must not overwrite what the first one set. */
  skipTokenCapture?: boolean;
}

export interface ScriptExecutionResult {
  updatedVariables: Record<string, string>;
  capturedVariables: Record<string, { value: string; source: string }>;
  testResults: Array<{ name: string; passed: boolean; error?: string }>;
  logs: string[];
  request?: { url: string; method: string; headers: Record<string, string>; body?: string };
}

const CPU_BUDGET_MS = 2500;
const MEMORY_LIMIT = 128 * 1024 * 1024;
/**
 * Engines not in use. Each running script holds its own, so a script that aborts its engine
 * (e.g. by exhausting memory) cannot affect others; an engine that misbehaved is dropped.
 */
const idleEngines: QuickJSWASMModule[] = [];
const MAX_IDLE_ENGINES = 8;

function evalOrThrow(vm: QuickJSContext, code: string, filename: string): string {
  const result = vm.evalCode(code, filename);
  if (result.error) {
    const dumped = vm.dump(result.error);
    result.error.dispose();
    const where = String(dumped?.stack || '').match(/user-script\.js:(\d+)/);
    const message = dumped?.message ? `${dumped.name}: ${dumped.message}` : String(dumped);
    throw new Error(where ? `${message} (line ${Math.max(1, Number(where[1]) - 1)})` : message);
  }
  const value = vm.typeof(result.value) === 'string' ? vm.getString(result.value) : '';
  result.value.dispose();
  return value;
}

export async function executeScriptSandboxAsync(
  scriptCode: string,
  context: ScriptExecutionContext,
  isTestScript = false
): Promise<ScriptExecutionResult> {
  const variables = { ...context.variables };
  const autoCaptured: ScriptExecutionResult['capturedVariables'] = {};
  if (isTestScript && context.response && !context.skipTokenCapture) captureAuthTokens(context.response, variables, autoCaptured);

  if (!scriptCode || !scriptCode.trim()) {
    return { updatedVariables: variables, capturedVariables: autoCaptured, testResults: [], logs: [] };
  }

  const quickjs = idleEngines.pop() ?? (await newQuickJSWASMModuleFromVariant(releaseSync));
  let healthy = true;
  const runtime = quickjs.newRuntime();
  runtime.setMemoryLimit(MEMORY_LIMIT);
  runtime.setMaxStackSize(512 * 1024);
  let cpuLeft = CPU_BUDGET_MS;
  let sliceStart = Date.now();
  let timedOut = false;
  const overBudget = () => {
    if (Date.now() - sliceStart > cpuLeft) timedOut = true;
    return timedOut;
  };
  runtime.setInterruptHandler(overBudget);
  /** Counts only time spent executing the script, not time waiting on pm.sendRequest. */
  const timed = <T>(fn: () => T): T => {
    sliceStart = Date.now();
    try {
      return fn();
    } finally {
      cpuLeft = Math.max(0, cpuLeft - (Date.now() - sliceStart));
    }
  };

  const vm = runtime.newContext();
  try {
    const { response } = context;
    const text = typeof response?.body === 'string' ? response.body : JSON.stringify(response?.body ?? '');
    vm.newString(
      JSON.stringify({
        variables,
        isTestScript,
        requestName: context.requestName,
        request: context.request,
        response: response && {
          statusCode: response.statusCode,
          statusText: response.statusText || '',
          responseTime: response.responseTime || 0,
          headers: response.headers,
          text,
        },
      })
    ).consume((h) => vm.setProp(vm.global, '__input', h));
    vm.newFunction('__validateSchema', (schemaHandle, bodyHandle) => {
      let error = '';
      try {
        const outcome = validateJsonSchema(JSON.parse(vm.getString(schemaHandle)), JSON.parse(vm.getString(bodyHandle)));
        error = outcome.valid ? '' : outcome.errors.join('; ');
      } catch (err: any) {
        error = err.message;
      }
      return vm.newString(error);
    }).consume((h) => vm.setProp(vm.global, '__validateSchema', h));

    timed(() => evalOrThrow(vm, SANDBOX_RUNTIME, 'runtime.js'));

    const timeoutMessage = `Script exceeded the ${CPU_BUDGET_MS}ms time limit`;
    const reportFailure = (message: string) => {
      cpuLeft = Math.max(cpuLeft, 250);
      timedOut = false;
      timed(() =>
        evalOrThrow(vm, `__fail(${JSON.stringify(message)}); console.error(${JSON.stringify(`Script execution error: ${message}`)})`, 'runtime.js')
      );
    };
    const pump = () => {
      // In slices: a chain of tiny jobs may never reach the interrupt handler on its own.
      timed(() => {
        while (runtime.hasPendingJob()) {
          if (overBudget()) throw new Error(timeoutMessage);
          const jobs = runtime.executePendingJobs(500);
          if (jobs.error) {
            const dumped = vm.dump(jobs.error);
            jobs.error.dispose();
            throw new Error(dumped?.message || 'Script job failed');
          }
        }
      });
    };

    try {
      timed(() =>
        evalOrThrow(
          vm,
          `globalThis.__done = (async () => {\n${scriptCode}\n})().catch((e) => { __fail((e && e.message) || String(e)); console.error('Script execution error: ' + ((e && e.message) || e)); });`,
          'user-script.js'
        )
      );
      pump();
      for (;;) {
        const batch: Array<{ id: number; req: any }> = JSON.parse(timed(() => evalOrThrow(vm, '__drain()', 'runtime.js')));
        if (batch.length === 0) break;
        for (const { id, req } of batch) {
          const [err, res] = await sendFromScript(req, context.allowSelfSignedSsl);
          const args = [String(id), err ? JSON.stringify(JSON.stringify(err)) : 'null', res ? JSON.stringify(JSON.stringify(res)) : 'null'];
          timed(() => evalOrThrow(vm, `__settle(${args.join(',')})`, 'runtime.js'));
          pump();
        }
      }
      if (timedOut) throw new Error(timeoutMessage);
      const finished = vm.getProp(vm.global, '__done').consume((h) => {
        const state = vm.getPromiseState(h);
        if (state.type === 'fulfilled' && !state.notAPromise) state.value.dispose();
        if (state.type === 'rejected') state.error.dispose();
        return state.type !== 'pending';
      });
      // Without this, every test after the stuck await would silently vanish from the results.
      if (!finished) reportFailure('Script never finished: it is waiting on a promise that nothing will resolve');
    } catch (err: any) {
      if (/out of memory/i.test(err.message)) healthy = false;
      reportFailure(timedOut ? timeoutMessage : err.message);
    }

    cpuLeft = Math.max(cpuLeft, 250);
    timedOut = false;
    const out = JSON.parse(timed(() => evalOrThrow(vm, '__result()', 'runtime.js')));
    return { ...out, capturedVariables: { ...autoCaptured, ...out.capturedVariables } };
  } catch (err: any) {
    // Reached when the engine itself is exhausted, e.g. by the memory limit.
    healthy = false;
    return {
      updatedVariables: variables,
      capturedVariables: autoCaptured,
      testResults: [{ name: 'Script execution', passed: false, error: err.message || 'Script engine failure' }],
      logs: [`[ERROR] ${err.message || 'Script engine failure'}`],
    };
  } finally {
    try {
      vm.dispose();
      runtime.dispose();
    } catch {
      healthy = false;
    }
    if (healthy && idleEngines.length < MAX_IDLE_ENGINES) idleEngines.push(quickjs);
  }
}

async function sendFromScript(spec: any, allowSelfSignedSsl?: boolean): Promise<[string | null, any]> {
  const url = typeof spec?.url === 'string' ? spec.url : spec?.url?.raw;
  if (!url) return ['pm.sendRequest: url is required', null];
  const headers: Record<string, string> = {};
  const rawHeaders = spec.header ?? spec.headers;
  if (Array.isArray(rawHeaders)) rawHeaders.forEach((h: any) => h?.key && (headers[h.key] = String(h.value ?? '')));
  else if (rawHeaders && typeof rawHeaders === 'object') {
    Object.entries(rawHeaders).forEach(([k, v]) => (headers[k] = String(v)));
  }
  let body: string | undefined;
  if (typeof spec.body === 'string') body = spec.body;
  else if (spec.body?.mode === 'raw') {
    body = typeof spec.body.raw === 'string' ? spec.body.raw : JSON.stringify(spec.body.raw);
    if (!hasHeader(headers, 'content-type') && /^\s*[[{]/.test(body || '')) headers['Content-Type'] = 'application/json';
  } else if (spec.body?.mode === 'urlencoded') {
    const pairs = Array.isArray(spec.body.urlencoded) ? spec.body.urlencoded : [];
    body = new URLSearchParams(pairs.filter((p: any) => p?.key).map((p: any) => [p.key, String(p.value ?? '')])).toString();
    if (!hasHeader(headers, 'content-type')) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }
  try {
    const res = await sendHttp({
      method: String(spec.method || 'GET').toUpperCase(),
      url,
      headers,
      body,
      timeoutMs: 10000,
      maxBytes: 5 * 1024 * 1024,
      rejectUnauthorized: !allowSelfSignedSsl,
    });
    return [null, { code: res.status, status: res.statusText, responseTime: Math.round(res.timings.total), headers: res.headers, text: res.body.toString('utf8') }];
  } catch (err: any) {
    return [err.message || 'Request failed', null];
  }
}

const TOKEN_FIELDS = new Set([
  'access_token', 'accesstoken', 'id_token', 'idtoken', 'auth_token', 'authtoken',
  'session_token', 'sessiontoken', 'bearer_token', 'bearertoken', 'jwt', 'token',
]);
const TOKEN_CONTAINERS = new Set(['data', 'result', 'auth', 'session', 'tokens', 'payload']);

/** Picks up tokens from well-known response fields so later requests in a run can use {{token}}. */
function captureAuthTokens(
  response: NonNullable<ScriptExecutionContext['response']>,
  variables: Record<string, string>,
  captured: ScriptExecutionResult['capturedVariables']
) {
  let body = response.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = null;
    }
  }
  const put = (key: string, value: string, source: string) => {
    variables[key] = value;
    captured[key] = { value, source };
  };
  const visit = (obj: any, path: string, depth: number) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj) || depth > 2) return;
    for (const [key, val] of Object.entries(obj)) {
      const here = path ? `${path}.${key}` : key;
      if (typeof val === 'string' && val.length >= 12 && TOKEN_FIELDS.has(key.toLowerCase())) {
        const source = `Auto-Chaining: ${here}`;
        if (!captured['token']) put('token', val, source);
        if (!captured['access_token']) put('access_token', val, source);
        put(key, val, source);
      } else if (val && typeof val === 'object' && TOKEN_CONTAINERS.has(key.toLowerCase())) {
        visit(val, here, depth + 1);
      }
    }
  };
  visit(body, '', 0);

  const header = Object.entries(response.headers || {}).find(([k]) => k.toLowerCase() === 'authorization')?.[1];
  const token = header?.replace(/^Bearer\s+/i, '').trim();
  if (token) {
    put('token', token, 'Header: Authorization');
    put('access_token', token, 'Header: Authorization');
  }
}
