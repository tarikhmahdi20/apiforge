import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { errorResponse } from '@/lib/api-response';
import { dispatchHttpRequest, loadEnvironment } from '@/lib/http-dispatcher';
import { isMutating, RunError } from '@/lib/run-service';
import { redact, redactText } from '@/lib/security/redaction';

const HISTORY_LIMIT = 500;

export async function POST(req: Request) {
  try {
    const { workspaceId = 'default-workspace-id', environmentId, variables, confirmProduction, ...request } = await req.json();
    if (!request.url || !String(request.url).trim()) throw new RunError('Request URL is required');

    const environment = await loadEnvironment(environmentId);
    if (environment?.isProduction && !confirmProduction && isMutating(request.method || 'GET')) {
      throw new RunError(`"${environment.name}" is a production environment. Confirm to send this ${request.method} request.`, 412, 'PRODUCTION_CONFIRMATION_REQUIRED');
    }

    const res = await dispatchHttpRequest({ ...request, variables: { ...environment?.variables, ...variables }, signal: req.signal });

    const secrets = environment?.secretValues ?? [];
    const { name, method, url, headers, queryParams, bodyType, body, auth, preScript, postScript, assertions } = request;
    const storedBody = typeof body === 'string' && body.length > 256 * 1024 ? '' : body;
    // History must never make a successful request look failed.
    await recordHistory({
      workspaceId,
      name: name || `${res.method} ${res.finalUrl}`,
      method: res.method,
      url: redactText(res.finalUrl, secrets),
      statusCode: res.statusCode,
      responseTime: res.responseTime,
      responseSize: res.responseSize,
      error: res.error,
      request: redact({ name, method, url, headers, queryParams, bodyType, body: storedBody, auth: { type: auth?.type || 'none' }, preScript, postScript, assertions }, secrets),
    }).catch((err) => console.error('[history]', err));

    const { resolvedHeaders, responseHeaders, responseBody, resolvedBody: _b, passed, ...rest } = res;
    return NextResponse.json({ ...rest, headers: responseHeaders, requestHeaders: resolvedHeaders, body: responseBody, status: passed ? 'PASSED' : 'FAILED' });
  } catch (error) {
    return errorResponse(error);
  }
}

async function recordHistory(data: any) {
  await prisma.requestHistory.create({ data });
  const oldest = await prisma.requestHistory.findMany({
    where: { workspaceId: data.workspaceId },
    orderBy: { createdAt: 'desc' },
    skip: HISTORY_LIMIT,
    select: { id: true },
  });
  if (oldest.length) await prisma.requestHistory.deleteMany({ where: { id: { in: oldest.map((r) => r.id) } } });
}
