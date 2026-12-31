import type { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { dispatchHttpRequest, loadEnvironment } from './http-dispatcher';
import { RunError } from './errors';
import { maskVariables, redact, redactText, secretVariableValues } from './security/redaction';
import { validateResponse } from './testing/openapi';
import { CookieJar } from './http/cookie-jar';
import { effectiveAuth, outerScripts, type InheritanceSource } from './inheritance';
import { requestSettings } from './request-settings';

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
  /** Keep cookies from one request to the next, like a browser session. On unless set to false. */
  keepCookies?: boolean;
}

/** Loads what requests can inherit: auth and scripts of these collections and all their folders. */
export async function loadInheritance(collectionIds: string[]): Promise<Map<string, InheritanceSource>> {
  const select = { id: true, auth: true, preScript: true, postScript: true } as const;
  const rows = await prisma.collection.findMany({ where: { id: { in: [...new Set(collectionIds)] } }, select: { ...select, folders: { select: { ...select, parentId: true } } } });
  return new Map(rows.map((c) => [c.id, c]));
}

export { RunError };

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
  /** Requests a suite still lists although they were deleted. They fail the run instead of vanishing from it. */
  let missingIds: string[] = [];
  let requests: Prisma.ApiRequestGetPayload<{ include: typeof include }>[] = [];
  if (ids.length > 0) {
    const rows = await prisma.apiRequest.findMany({ where: { id: { in: ids } }, include });
    const byId = new Map(rows.map((r) => [r.id, r]));
    requests = ids.flatMap((id) => byId.get(id) ?? []);
    missingIds = ids.filter((id) => !byId.has(id));
  } else if (options.folderId || options.collectionId) {
    requests = await prisma.apiRequest.findMany({
      where: options.folderId ? { folderId: { in: await folderTree(options.folderId) } } : { collectionId: options.collectionId },
      include,
      orderBy: { order: 'asc' },
    });
  }
  if (requests.length === 0) throw new RunError(missingIds.length ? 'Every request in this selection has been deleted' : 'No requests found to execute');

  const dataset = Array.isArray(options.datasetRows) ? options.datasetRows : [];
  const iterations = dataset.length || Math.max(1, Math.floor(Number(options.iterations) || 1));
  const totalSteps = iterations * requests.length + missingIds.length;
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
  const inheritance = await loadInheritance(requests.map((r) => r.collectionId));
  return { suite, requests, inheritance, missingIds, dataset, iterations, totalSteps, environment, contract: contract?.document };
}

/** A folder and everything nested in it. */
async function folderTree(rootId: string): Promise<string[]> {
  const root = await prisma.collectionFolder.findUnique({ where: { id: rootId }, select: { collectionId: true } });
  if (!root) throw new RunError('Folder not found', 404);
  const folders = await prisma.collectionFolder.findMany({ where: { collectionId: root.collectionId }, select: { id: true, parentId: true } });
  const found = new Set([rootId]);
  for (let size = 0; size !== found.size; ) {
    size = found.size;
    for (const f of folders) if (f.parentId && found.has(f.parentId)) found.add(f.id);
  }
  return [...found];
}

function truncateBody(body: any) {
  const text = typeof body === 'string' ? body : JSON.stringify(body ?? null);
  return text.length > MAX_STORED_BODY ? `${text.slice(0, MAX_STORED_BODY)}\n[truncated: ${text.length} characters]` : body;
}

export async function executeRun(
  options: RunOptions,
  prepared: Awaited<ReturnType<typeof prepareRun>>,
  hooks: { signal?: AbortSignal; scheduleId?: string; emit?: (event: string, payload: any) => void } = {}
) {
  const { suite, requests, inheritance, missingIds, dataset, iterations, totalSteps, environment, contract } = prepared;
  const { signal } = hooks;
  const emit = hooks.emit ?? (() => {});
  const workspaceId = options.workspaceId || 'default-workspace-id';

  const masterToken = String(options.forceToken || options.initialVariables?.token || '').trim();
  const tokenVars = masterToken ? Object.fromEntries(TOKEN_KEYS.map((k) => [k, masterToken])) : {};
  let vars: Record<string, string> = { ...environment?.variables, ...options.initialVariables, ...tokenVars };

  // Requests use the real values; everything that is streamed, returned or stored is masked with these.
  const secretKeys = environment?.secretKeys ?? [];
  const secretSet = new Set([...(environment?.secretValues ?? []), masterToken, ...secretVariableValues(vars, secretKeys)].filter(Boolean));
  const secrets = () => [...secretSet];

  const jar = options.keepCookies === false ? undefined : new CookieJar();
  const results: any[] = [];
  const vaultHistory: any[] = [];
  let passedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let step = 0;
  let halted = false;
  const startedAt = Date.now();
  emit('init', { totalPlannedSteps: totalSteps, iterations, requestsPerIteration: requests.length });

  for (const id of missingIds) {
    step++;
    failedCount++;
    const result = {
      apiRequestId: null, requestName: 'Deleted request', folderName: 'Ungrouped', url: '', method: 'GET', statusCode: 0, responseTime: 0, responseSize: 0, status: 'FAILED',
      requestData: { deletedRequestId: id }, responseData: {}, assertions: [], error: `Request ${id} no longer exists. Remove it from the suite or add its replacement.`, capturedVariables: {},
    };
    results.push(result);
    emit('step_result', { stepNumber: step, totalPlannedSteps: totalSteps, passedCount, failedCount, skippedCount, result: redact(result, secrets()), vault: maskVariables(vars, secrets(), secretKeys) });
  }
  if (missingIds.length && options.stopOnFailure) halted = true;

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
      emit('step_start', { stepNumber: step, totalPlannedSteps: totalSteps, iteration: iteration + 1, requestName: label, method: saved.method, url: redactText(saved.url, secrets()) });

      if (environment?.isProduction && options.blockDestructive && saved.method === 'DELETE') {
        skippedCount++;
        const skipped = {
          apiRequestId: saved.id, requestName: label, folderName, url: saved.url, method: saved.method, statusCode: 0, responseTime: 0,
          responseSize: 0, status: 'SKIPPED', requestData: { folder: folderName }, responseData: {}, assertions: [], error: 'Skipped: DELETE is blocked in production', capturedVariables: {},
        };
        results.push(skipped);
        emit('step_result', { stepNumber: step, totalPlannedSteps: totalSteps, passedCount, failedCount, skippedCount, result: redact(skipped, secrets()), vault: maskVariables(vars, secrets(), secretKeys) });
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

      const source = inheritance.get(saved.collectionId);
      const settings = requestSettings(saved.settings);
      const out = await dispatchHttpRequest({
        ...settings,
        ...outerScripts(source, saved.folderId),
        jar,
        name: saved.name,
        method: saved.method,
        url,
        headers: saved.headers as any,
        queryParams: saved.queryParams as any,
        bodyType: saved.bodyType,
        body: saved.body,
        auth: masterToken && options.overrideAuthHeaders !== false ? { type: 'bearer', token: masterToken } : effectiveAuth(saved.auth, source, saved.folderId),
        preScript: saved.preScript,
        postScript: saved.postScript,
        assertions: saved.assertions as any,
        variables: { ...vars, ...row },
        globalHeadersOverride: headerOverrides,
        allowSelfSignedSsl: options.allowSelfSignedSsl,
        timeoutMs: settings.timeoutMs ?? options.timeoutMs,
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
      secretVariableValues({ ...row, ...out.updatedVariables }, secretKeys).forEach((v) => secretSet.add(v));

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
        responseData: { statusCode: out.statusCode, headers: out.responseHeaders, body: truncateBody(out.responseBody), responseTime: out.responseTime, capturedVariables: out.capturedVariables, logs: out.logs, attempts: out.attempts },
        assertions: out.assertions,
        error: out.error,
        capturedVariables: out.capturedVariables,
      };
      results.push(result);
      emit('step_result', { stepNumber: step, totalPlannedSteps: totalSteps, passedCount, failedCount, skippedCount, result: redact(result, secrets()), vault: maskVariables(vars, secrets(), secretKeys) });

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
  const vault = maskVariables(vars, secrets(), secretKeys);
  const history = redact(vaultHistory, secrets());

  const testRun = await prisma.testRun.create({
    data: {
      workspaceId,
      suiteId: suite?.id ?? null,
      // A hand-picked selection is not a run of the collection, so it is not comparable with one.
      collectionId: suite || options.requestIds?.length ? null : requests[0].collectionId,
      scheduleId: hooks.scheduleId ?? null,
      name: options.runName || `${suite ? 'Suite Run' : 'Collection Run'}: ${title} (${results.length} steps)`,
      type: suite ? 'SUITE' : 'COLLECTION',
      status: failedCount === 0 && !aborted ? 'COMPLETED' : 'FAILED',
      totalTests: results.length,
      passedTests: passedCount,
      failedTests: failedCount,
      skippedTests: skippedCount,
      passRate,
      durationMs,
      summary: { iterations, dataDriven: dataset.length > 0, passedCount, failedCount, skippedCount, totalDuration: durationMs, aborted, activeVariables: vault, vaultHistory: history },
      results: {
        create: results.map(({ folderName: _f, capturedVariables: _c, ...r }) => redact(r, secrets())),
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
  return { testRun, vault, vaultHistory: history };
}
