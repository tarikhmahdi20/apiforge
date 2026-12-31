import http from 'http';
import https from 'https';
import { prisma } from './prisma';
import { evaluateAssertions, type AssertionRule } from './assertions-engine';
import { headerMap, resolveRequest, type DispatchRequestInput } from './http-dispatcher';
import { sendHttp } from './http/transport';
import { prepareRun, RunError, type RunOptions } from './run-service';
import { effectiveAuth } from './inheritance';
import { redact } from './security/redaction';
import { assertUrlAllowed } from './security/network-policy';
import { normalizeConfig, runLoad, type LoadPoint, type SendResult } from './testing/load-engine';

const MAX_STEPS = 20;
const LOOPBACK = /^(localhost|127(\.\d+){3}|\[::1\])$/i;
const state = globalThis as unknown as { apiforgeLoadTest?: boolean };

export interface LoadRequest extends Pick<RunOptions, 'workspaceId' | 'requestIds' | 'collectionId' | 'environmentId' | 'confirmProduction' | 'allowSelfSignedSsl' | 'timeoutMs'> {
  name?: string;
  config?: unknown;
  /** Hosts the user has confirmed they may load-test. Loopback needs no confirmation. */
  acknowledgedHosts?: string[];
}

export async function prepareLoad(options: LoadRequest) {
  const { requests, inheritance, environment } = await prepareRun({ ...options, iterations: 1 });
  if (requests.length > MAX_STEPS) throw new RunError(`Choose at most ${MAX_STEPS} requests for a load test.`);
  // Production needs its own confirmation here even for GET requests.
  if (environment?.isProduction && !options.confirmProduction) {
    throw new RunError(`"${environment.name}" is a production environment. Confirm to load-test it.`, 412, 'PRODUCTION_CONFIRMATION_REQUIRED');
  }

  const vars = environment?.variables ?? {};
  const inputs: DispatchRequestInput[] = [];
  const hosts = new Set<string>();
  for (const saved of requests) {
    const input: DispatchRequestInput = { ...(saved as any), auth: effectiveAuth(saved.auth, inheritance.get(saved.collectionId), saved.folderId), allowSelfSignedSsl: options.allowSelfSignedSsl, timeoutMs: options.timeoutMs, environmentId: null };
    const probe = await resolve({ ...input, auth: null }, vars);
    const { host, hostname } = assertUrlAllowed(probe.url);
    if (!LOOPBACK.test(hostname)) hosts.add(host);
    inputs.push(input);
  }
  const unconfirmed = [...hosts].filter((h) => !options.acknowledgedHosts?.includes(h));
  if (unconfirmed.length) {
    throw new RunError(`Load tests can disrupt a service. Confirm that you are authorised to test: ${unconfirmed.join(', ')}`, 412, 'TARGET_CONFIRMATION_REQUIRED', { hosts: unconfirmed });
  }
  if (state.apiforgeLoadTest) throw new RunError('Another load test is running. Wait for it to finish or stop it first.', 409);
  return { requests, inputs, vars, environment, hosts: [...hosts], config: normalizeConfig(options.config) };
}

function resolve(input: DispatchRequestInput, vars: Record<string, string>) {
  return resolveRequest(input, { rawUrl: input.url, rawHeaders: headerMap(input.headers), rawBody: input.body }, vars, {
    method: (input.method || 'GET').toUpperCase(), url: '', headers: {}, body: undefined, display: undefined, auth: null,
  });
}

/** Scripts are not run: their cost would be measured as if it were the server's. */
export async function executeLoad(options: LoadRequest, prepared: Awaited<ReturnType<typeof prepareLoad>>, hooks: { signal?: AbortSignal; onPoint?: (p: LoadPoint) => void }) {
  if (state.apiforgeLoadTest) throw new RunError('Another load test is running.', 409);
  state.apiforgeLoadTest = true;
  const { config, vars, environment, requests, hosts } = prepared;
  const agents = {
    http: new http.Agent({ keepAlive: true, maxSockets: config.vus }),
    https: new https.Agent({ keepAlive: true, maxSockets: config.vus }),
  };
  try {
    const tls = { rejectUnauthorized: options.allowSelfSignedSsl !== true, timeoutMs: options.timeoutMs };
    const steps = prepared.inputs.map((input) => {
        const rules = (input.assertions || []) as AssertionRule[];
        const send = async (signal: AbortSignal): Promise<SendResult> => {
          const started = performance.now();
          try {
            const request = await resolve(input, vars);
            const res = await sendHttp({ ...request, ...tls, timeoutMs: options.timeoutMs || 30_000, signal, agents, followRedirects: false, maxBytes: 5 * 1024 * 1024 });
            let ok = res.status >= 200 && res.status < 400;
            let error: string | undefined;
            if (rules.length) {
              const text = res.body.toString('utf8');
              let body: unknown = text;
              try { body = JSON.parse(text); } catch { /* not JSON */ }
              const failure = evaluateAssertions({ statusCode: res.status, responseTime: Math.round(res.timings.total), headers: res.headers, body }, rules).find((a) => !a.passed);
              ok = !failure;
              if (failure && res.status < 400) error = `Assertion failed: ${failure.rule.type}`;
            }
            return { ok, ms: res.timings.total, status: res.status, bytes: res.body.length, error };
          } catch (err: any) {
            return { ok: false, ms: performance.now() - started, status: 0, bytes: 0, error: err?.code || err?.message || 'Request failed' };
          }
        };
        return { name: String(input.name || input.url), send };
    });

    const { summary, points } = await runLoad(config, steps, hooks);
    const testRun = await prisma.testRun.create({
      data: {
        workspaceId: options.workspaceId || 'default-workspace-id',
        name: options.name?.trim() || `${config.profile[0].toUpperCase()}${config.profile.slice(1)} test: ${requests.length === 1 ? requests[0].name : `${requests.length} requests`}`,
        type: 'PERFORMANCE',
        status: summary.passed ? 'COMPLETED' : 'FAILED',
        totalTests: summary.requests,
        passedTests: summary.requests - summary.failed,
        failedTests: summary.failed,
        passRate: summary.requests ? Math.round((1 - summary.failed / summary.requests) * 1000) / 10 : 0,
        durationMs: summary.durationMs,
        summary: redact({ config, result: summary, points, hosts, environment: environment?.name ?? null }, environment?.secretValues ?? []),
      },
    });
    return testRun;
  } finally {
    state.apiforgeLoadTest = false;
    agents.http.destroy();
    agents.https.destroy();
  }
}
