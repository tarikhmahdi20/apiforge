import { randomUUID } from 'crypto';
import { RunError } from './errors';
import { dispatchHttpRequest, headerMap, loadEnvironment, type LoadedEnvironment } from './http-dispatcher';
import { CookieJar } from './http/cookie-jar';
import { effectiveAuth, outerScripts } from './inheritance';
import { prisma } from './prisma';
import { requestSettings } from './request-settings';
import { isMutating, prepareRun } from './run-service';
import { isSecretName, redact } from './security/redaction';

export interface Identity { id: string; name: string; environmentId: string | null; anonymous: boolean }
export type Expectation = 'allow' | 'deny';
const MAX_CALLS = 500;

export function cleanIdentities(raw: unknown): Identity[] {
  const list = (Array.isArray(raw) ? raw : []).map((i: any) => ({ id: String(i?.id || randomUUID()), name: String(i?.name ?? '').trim(), environmentId: i?.environmentId || null, anonymous: i?.anonymous === true }));
  if (list.length === 0) throw new RunError('Add at least one identity');
  if (list.some((i) => !i.name)) throw new RunError('Every identity needs a name');
  return list;
}

export type Access = 'allowed' | 'denied' | 'unclear';
/** 404 is a common way to hide a resource. A redirect means the content was not served, usually in favour of a login page. */
export function accessOf(status: number): Access {
  if (status >= 200 && status < 300) return 'allowed';
  if ([301, 302, 303, 307, 308, 401, 403, 404].includes(status)) return 'denied';
  return 'unclear';
}

/** Calls every request as every identity and compares the outcome with what the plan expects. */
export async function runPermissionPlan(id: string, options: { confirmProduction?: boolean; allowSelfSignedSsl?: boolean; timeoutMs?: number }, signal?: AbortSignal) {
  const plan = await prisma.permissionPlan.findUnique({ where: { id } });
  if (!plan) throw new RunError('Permission test not found', 404);
  const identities = cleanIdentities(plan.identities);
  const expected = plan.expected as Record<string, Record<string, Expectation>>;
  const { requests, inheritance, missingIds } = await prepareRun({ workspaceId: plan.workspaceId, requestIds: plan.requestIds });
  if (missingIds.length) throw new RunError(`${missingIds.length} request(s) of this plan were deleted. Edit the plan first.`, 409);
  if (requests.length * identities.length > MAX_CALLS) throw new RunError(`A permission test is limited to ${MAX_CALLS} calls`);

  const environments = new Map<string, LoadedEnvironment | null>();
  for (const i of identities) environments.set(i.id, await loadEnvironment(i.environmentId));
  const production = [...environments.values()].find((e) => e?.isProduction);
  if (production && !options.confirmProduction && requests.some((r) => isMutating(r.method))) {
    throw new RunError(`"${production.name}" is a production environment and this test sends state-changing requests.`, 412, 'PRODUCTION_CONFIRMATION_REQUIRED');
  }

  const sessions = new Map(identities.map((i) => [i.id, { jar: new CookieJar(), variables: { ...environments.get(i.id)?.variables } }]));
  const started = Date.now();
  const results: any[] = [];
  for (const request of requests) {
    const want = (i: Identity): Expectation => (expected[request.id]?.[i.id] === 'allow' ? 'allow' : 'deny');
    const source = inheritance.get(request.collectionId);
    const calls: Array<{ identity: Identity; out: Awaited<ReturnType<typeof dispatchHttpRequest>> }> = [];
    // Those who should be refused go first: after a permitted DELETE everybody would get a 404, which proves nothing.
    for (const identity of [...identities].sort((a, b) => want(b).localeCompare(want(a)))) {
      if (signal?.aborted) throw new RunError('The test was cancelled', 499);
      const session = sessions.get(identity.id)!;
      const { retry: _r, ...settings } = requestSettings(request.settings);
      const isCredential = (name: string) => isSecretName(name);
      const rows = (list: unknown) => (Array.isArray(list) ? list : []).filter((r: any) => !identity.anonymous || !isCredential(String(r?.key ?? '')));
      const scripts = outerScripts(source, request.folderId);
      const out = await dispatchHttpRequest({
        ...settings,
        // Scripts may add credentials, so they stay out of the anonymous call. Post-scripts and checks describe the normal user, not this test.
        ...(identity.anonymous ? {} : { preScripts: scripts.preScripts, preScript: request.preScript }),
        name: request.name, method: request.method, url: request.url, headers: headerMap(rows(request.headers) as any), queryParams: rows(request.queryParams) as any, bodyType: request.bodyType, body: request.body,
        auth: identity.anonymous ? null : effectiveAuth(request.auth, source, request.folderId),
        jar: identity.anonymous ? undefined : session.jar, variables: session.variables, followRedirects: false,
        allowSelfSignedSsl: options.allowSelfSignedSsl, timeoutMs: settings.timeoutMs ?? options.timeoutMs, signal,
      });
      if (!identity.anonymous) session.variables = out.updatedVariables;
      calls.push({ identity, out });
    }
    const reachable = calls.some((c) => accessOf(c.out.statusCode) === 'allowed');
    for (const { identity, out } of calls) {
      const wanted = want(identity);
      const access = out.error ? 'unclear' : accessOf(out.statusCode);
      const unproven = wanted === 'deny' && out.statusCode === 404 && !reachable;
      const passed = !unproven && access === (wanted === 'allow' ? 'allowed' : 'denied');
      const got = out.error ?? `HTTP ${out.statusCode}`;
      const message = passed ? `${identity.name} is ${access} as expected (${got})`
        : unproven ? `Not proven: ${identity.name} got a 404, but nobody could open this resource. Check that it exists.`
        : access === 'unclear' ? `Unclear result for ${identity.name}: ${got} is neither access nor a refusal`
        : `${identity.name} should be ${wanted === 'allow' ? 'allowed' : 'refused'}, but was ${access} (${got})`;
      results.push({
        apiRequestId: request.id, requestName: `${request.name} as ${identity.name}`, url: out.finalUrl, method: out.method, statusCode: out.statusCode, responseTime: out.responseTime, responseSize: out.responseSize,
        status: passed ? 'PASSED' : 'FAILED', error: out.error, requestData: { identityId: identity.id, identity: identity.name, expected: wanted, access, curl: out.generatedCurl, folder: request.folder?.name ?? 'Ungrouped' },
        // The body may be another user's data, so only a short excerpt is kept as evidence.
        responseData: { statusCode: out.statusCode, body: (out.responseText ?? '').slice(0, 2000) },
        assertions: [{ rule: { type: 'permission', operator: wanted, expected: identity.name }, passed, actual: got, message }],
      });
    }
  }
  const failed = results.filter((r) => r.status === 'FAILED').length;
  const secrets = [...environments.values()].flatMap((e) => e?.secretValues ?? []);
  return prisma.testRun.create({
    data: {
      workspaceId: plan.workspaceId, name: `Permission test: ${plan.name}`, type: 'SECURITY', status: failed ? 'FAILED' : 'COMPLETED', totalTests: results.length, passedTests: results.length - failed, failedTests: failed,
      passRate: Math.round((1 - failed / results.length) * 1000) / 10, durationMs: Date.now() - started, summary: { permissionPlanId: plan.id, identities: identities.map((i) => i.name) },
      results: { create: results.map((r) => redact(r, secrets)) },
    },
    include: { results: true },
  });
}
