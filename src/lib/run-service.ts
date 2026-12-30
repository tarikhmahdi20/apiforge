import type { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { dispatchHttpRequest, loadEnvironment } from './http-dispatcher';
import { redact } from './security/redaction';
import { validateResponse } from './testing/openapi';

export interface RunOptions {
  workspaceId?: string;
  collectionId?: string;
  folderId?: string;
  suiteId?: string;
  requestIds?: string[];
  runName?: string;
  environmentId?: string | null;
  iterations?: number;
  datasetRows?: Array<Record<string, unknown>>;
  delayMs?: number;
  stopOnFailure?: boolean;
  initialVariables?: Record<string, string>;
  globalHeaders?: Array<{ key: string; value: string; enabled?: boolean }>;
  overrideEndpointHeaders?: boolean;
  forceToken?: string;
  overrideUrlTokens?: boolean;
  overrideAuthHeaders?: boolean;
  allowSelfSignedSsl?: boolean;
  timeoutMs?: number;
  /** Caller has confirmed state-changing requests against a production environment. */
  confirmProduction?: boolean;
  /** Skip DELETE requests when the environment is production. */
  blockDestructive?: boolean;
  /** Check every response against this stored OpenAPI document. */
  contractSpecId?: string;
}

export class RunError extends Error {
  constructor(message: string, public status = 400, public code?: string, public details?: Record<string, unknown>) {
    super(message);
  }
}

export const MAX_RUN_STEPS = 10_000;
const MAX_STORED_BODY = 256 * 1024;
const TOKEN_KEYS = ['token', 'access_token', 'authToken'];
export const isMutating = (method: string) => !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());

/** Loads requests and enforces safety rules. Call before opening a stream so failures return a real HTTP status. */
export async function prepareRun(options: RunOptions) {
  const suite = options.suiteId ? await prisma.testSuite.findUnique({ where: { id: options.suiteId } }) : null;
  if (options.suiteId && !suite) throw new RunError('Test suite not found', 404);
  const ids = options.requestIds?.length ? options.requestIds : suite?.requestIds ?? [];
  const environmentId = options.environmentId ?? suite?.environmentId;

  const include = { folder: true, collection: true } as const;
  let requests: Prisma.ApiRequestGetPayload<{ include: typeof include }>[] = [];
  if (ids.length > 0) {
    const rows = await prisma.apiRequest.findMany({ where: { id: { in: ids } }, include });
    const byId = new Map(rows.map((r) => [r.id, r]));
    requests = ids.flatMap((id) => byId.get(id) ?? []);
  } else if (options.folderId || options.collectionId) {
    requests = await prisma.apiRequest.findMany({
      where: options.folderId ? { folderId: options.folderId } : { collectionId: options.collectionId },
      include,
      orderBy: { order: 'asc' },
    });
  }
  if (requests.length === 0) throw new RunError('No requests found to execute');

  const dataset = Array.isArray(options.datasetRows) ? options.datasetRows : [];
  const iterations = dataset.length || Math.max(1, Math.floor(Number(options.iterations) || 1));
  const totalSteps = iterations * requests.length;
  if (totalSteps > MAX_RUN_STEPS) throw new RunError(`A run is limited to ${MAX_RUN_STEPS} steps; this one needs ${totalSteps}.`);

  const environment = await loadEnvironment(environmentId);
  if (environment?.isProduction && !options.confirmProduction) {
    const mutating = requests.filter((r) => isMutating(r.method) && !(options.blockDestructive && r.method === 'DELETE'));
    if (mutating.length > 0) {
      throw new RunError(
        `"${environment.name}" is a production environment and this run includes ${mutating.length} state-changing request(s).`,
        412,
        'PRODUCTION_CONFIRMATION_REQUIRED'
      );
    }
  }
  const contract = options.contractSpecId ? await prisma.apiSpec.findUnique({ where: { id: options.contractSpecId } }) : null;
  if (options.contractSpecId && !contract) throw new RunError('API specification not found', 404);
  return { suite, requests, dataset, iterations, totalSteps, environment, contract: contract?.document };
}

/** Reads the per-request overrides, ignoring anything malformed. */
export function requestSettings(raw: unknown): { timeoutMs?: number; followRedirects?: boolean } {
  const s = (raw ?? {}) as Record<string, unknown>;
  return {
    timeoutMs: Number(s.timeoutMs) > 0 ? Math.min(600_000, Number(s.timeoutMs)) : undefined,
    followRedirects: s.followRedirects === false ? false : undefined,
  };
}

function truncateBody(body: any) {
  const text = typeof body === 'string' ? body : JSON.stringify(body ?? null);
  return text.length > MAX_STORED_BODY ? `${text.slice(0, MAX_STORED_BODY)}\n[truncated: ${text.length} characters]` : body;
}

export async function executeRun(
  options: RunOptions,
  prepared: Awaited<ReturnType<typeof prepareRun>>,
  hooks: { signal?: AbortSignal; emit?: (event: string, payload: any) => void } = {}
) {
  const { suite, requests, dataset, iterations, totalSteps, environment, contract } = prepared;
  const { signal } = hooks;
  const emit = hooks.emit ?? (() => {});
  const workspaceId = options.workspaceId || 'default-workspace-id';

  const masterToken = String(options.forceToken || options.initialVariables?.token || '').trim();
  const tokenVars = masterToken ? Object.fromEntries(TOKEN_KEYS.map((k) => [k, masterToken])) : {};
  let vars: Record<string, string> = { ...environment?.variables, ...options.initialVariables, ...tokenVars };

  const results: any[] = [];
  const vaultHistory: any[] = [];
  let passedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let step = 0;
  let halted = false;
  const startedAt = Date.now();
  emit('init', { totalPlannedSteps: totalSteps, iterations, requestsPerIteration: requests.length });

  for (let iteration = 0; iteration < iterations && !halted; iteration++) {
    const row = Object.fromEntries(Object.entries(dataset[iteration] ?? {}).map(([k, v]) => [k, String(v ?? '')]));

    for (const saved of requests) {
      if (signal?.aborted) {
        halted = true;
        break;
      }
      step++;
      const label = iterations > 1 ? `[Iter ${iteration + 1}] ${saved.name}` : saved.name;
      const folderName = saved.folder?.name || 'Ungrouped';
      emit('step_start', { stepNumber: step, totalPlannedSteps: totalSteps, iteration: iteration + 1, requestName: label, method: saved.method, url: saved.url });

      if (environment?.isProduction && options.blockDestructive && saved.method === 'DELETE') {
        skippedCount++;
        const skipped = {
          apiRequestId: saved.id, requestName: label, folderName, url: saved.url, method: saved.method, statusCode: 0, responseTime: 0,
          responseSize: 0, status: 'SKIPPED', requestData: { folder: folderName }, responseData: {}, assertions: [], error: 'Skipped: DELETE is blocked in production', capturedVariables: {},
        };
        results.push(skipped);
        emit('step_result', { stepNumber: step, totalPlannedSteps: totalSteps, passedCount, failedCount, skippedCount, result: skipped, vault: vars });
        continue;
      }

      const delay = Math.min(60_000, Math.max(0, Number(options.delayMs) || 0));
      if (delay && step > 1) await new Promise((r) => setTimeout(r, delay));

      const isLocal = /localhost|127\.0\.0\.1/.test(saved.url);
      const headerOverrides = Object.fromEntries(
        (Array.isArray(options.globalHeaders) ? options.globalHeaders : [])
          .filter((h) => h && h.enabled !== false && String(h.key || '').trim())
          .filter((h) => (h.key.trim().toLowerCase() === 'host' ? isLocal : options.overrideEndpointHeaders !== false))
          .map((h) => [h.key.trim(), String(h.value ?? '')])
      );
      let url = saved.url;
      if (masterToken && options.overrideUrlTokens !== false) {
        url = url.replace(/([?&](?:token|access_token|authToken|auth_token|jwt)=)[^&]*/gi, (_m, p) => p + encodeURIComponent(masterToken));
      }

      const out = await dispatchHttpRequest({
        name: saved.name,
        method: saved.method,
        url,
        headers: saved.headers as any,
        queryParams: saved.queryParams as any,
        bodyType: saved.bodyType,
        body: saved.body,
        auth: masterToken && options.overrideAuthHeaders !== false ? { type: 'bearer', token: masterToken } : (saved.auth as any),
        preScript: saved.preScript,
        postScript: saved.postScript,
        assertions: saved.assertions as any,
        variables: { ...vars, ...row },
        globalHeadersOverride: headerOverrides,
        allowSelfSignedSsl: options.allowSelfSignedSsl,
        timeoutMs: requestSettings(saved.settings).timeoutMs ?? options.timeoutMs,
        followRedirects: requestSettings(saved.settings).followRedirects,
        signal,
      });

      if (contract && !out.error) {
        const check = validateResponse(contract, {
          method: out.method, url: out.finalUrl, status: out.statusCode, contentType: out.responseHeaders['content-type'] || '', body: out.responseBody,
        });
        out.assertions.push({
          rule: { type: 'contract', operator: 'matches', expected: check.operation ?? 'API specification' },
          passed: check.valid,
          actual: check.valid ? 'matches' : check.errors.join('; '),
          message: check.valid ? `Matches the contract: ${check.operation}` : `Contract violation: ${check.errors.join('; ')}`,
        });
        // Without other assertions the contract decides, so a documented 404 passes.
        out.passed = out.assertions.every((a) => a.passed);
      }

      // Dataset columns belong to one iteration only, unless a script changed them.
      const next = { ...out.updatedVariables };
      for (const key of Object.keys(row)) {
        if (next[key] === row[key]) {
          if (key in vars) next[key] = vars[key];
          else delete next[key];
        }
      }
      vars = { ...next, ...tokenVars };

      if (Object.keys(out.capturedVariables).length > 0) vaultHistory.push({ stepName: label, captured: out.capturedVariables });
      if (out.passed) passedCount++;
      else failedCount++;

      const result = {
        apiRequestId: saved.id,
        requestName: label,
        folderName,
        url: out.finalUrl,
        method: out.method,
        statusCode: out.statusCode,
        responseTime: out.responseTime,
        responseSize: out.responseSize,
        status: out.passed ? 'PASSED' : 'FAILED',
        requestData: { url: out.finalUrl, method: out.method, headers: out.resolvedHeaders, body: out.resolvedBody ?? null, curl: out.generatedCurl, folder: folderName, iteration: iteration + 1 },
        responseData: { statusCode: out.statusCode, headers: out.responseHeaders, body: truncateBody(out.responseBody), responseTime: out.responseTime, capturedVariables: out.capturedVariables, logs: out.logs },
        assertions: out.assertions,
        error: out.error,
        capturedVariables: out.capturedVariables,
      };
      results.push(result);
      emit('step_result', { stepNumber: step, totalPlannedSteps: totalSteps, passedCount, failedCount, skippedCount, result, vault: vars });

      if (options.stopOnFailure && !out.passed) {
        halted = true;
        break;
      }
    }
  }

  const executed = passedCount + failedCount;
  const passRate = executed > 0 ? Math.round((passedCount / executed) * 1000) / 10 : 0;
  const durationMs = Date.now() - startedAt;
  const aborted = signal?.aborted ?? false;
  const title = suite?.name || requests[0].collection?.name || requests[0].name;
  // Everything below is stored, so credentials are masked first.
  const secrets = [...(environment?.secretValues ?? []), masterToken].filter(Boolean);

  const testRun = await prisma.testRun.create({
    data: {
      workspaceId,
      suiteId: suite?.id ?? null,
      name: options.runName || `${suite ? 'Suite Run' : 'Collection Run'}: ${title} (${results.length} steps)`,
      type: suite ? 'SUITE' : 'COLLECTION',
      status: failedCount === 0 && !aborted ? 'COMPLETED' : 'FAILED',
      totalTests: results.length,
      passedTests: passedCount,
      failedTests: failedCount,
      skippedTests: skippedCount,
      passRate,
      durationMs,
      summary: redact(
        { iterations, dataDriven: dataset.length > 0, passedCount, failedCount, skippedCount, totalDuration: durationMs, aborted, activeVariables: vars, vaultHistory },
        secrets
      ),
      results: {
        create: results.map(({ folderName: _f, capturedVariables: _c, ...r }) => redact(r, secrets)),
      },
    },
    include: { results: true },
  });
  await prisma.auditLog.create({
    data: {
      workspaceId,
      action: suite ? 'EXECUTE_TEST_SUITE' : 'EXECUTE_COLLECTION_RUN',
      target: testRun.name,
      details: { testRunId: testRun.id, totalTests: results.length, passedCount, failedCount, skippedCount, durationMs },
    },
  });
  return { testRun, vault: vars, vaultHistory };
}
