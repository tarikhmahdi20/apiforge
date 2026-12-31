import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { parseCurlCommand } from '@/lib/curl-parser';
import { compareResponses, compareObjects } from '@/lib/diff-engine';
import { dispatchHttpRequest, loadEnvironment } from '@/lib/http-dispatcher';
import { isMutating, RunError } from '@/lib/run-service';
import { prisma } from '@/lib/prisma';
import { redact, redactText } from '@/lib/security/redaction';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const workspaceId = searchParams.get('workspaceId') || 'default-workspace-id';
    const history = await prisma.curlComparison.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return NextResponse.json(history);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const {
      curlA,
      curlB,
      execute = false,
      environmentId = null,
      ignoredFields = ['timestamp', 'requestId', 'createdAt', 'updatedAt'],
      mode = 'EXACT',
      workspaceId = 'default-workspace-id',
      allowSelfSignedSsl = false,
      timeoutMs = 30000,
      confirmProduction = false,
    } = await req.json();

    if (!curlA || !curlB) {
      return NextResponse.json(
        { error: 'Two cURL commands are required for comparison' },
        { status: 400 }
      );
    }

    const parsedA = parseCurlCommand(curlA);
    const parsedB = parseCurlCommand(curlB);

    const environment = execute ? await loadEnvironment(environmentId) : null;
    if (environment?.isProduction && !confirmProduction && [parsedA, parsedB].some((p) => isMutating(p.method))) {
      throw new RunError(`"${environment.name}" is a production environment and a command changes state.`, 412, 'PRODUCTION_CONFIRMATION_REQUIRED');
    }

    const requestDiffs = compareObjects(
      {
        method: parsedA.method,
        url: parsedA.url,
        queryParams: parsedA.queryParams,
        headers: parsedA.headers,
        bodyType: parsedA.bodyType,
        body: parsedA.body,
      },
      {
        method: parsedB.method,
        url: parsedB.url,
        queryParams: parsedB.queryParams,
        headers: parsedB.headers,
        bodyType: parsedB.bodyType,
        body: parsedB.body,
      },
      {
        mode: 'EXACT',
        ignoredFields: [],
      }
    );

    let responseA: any = null;
    let responseB: any = null;
    let responseComparison: any = null;

    if (execute) {
      const [dispatchedA, dispatchedB] = await Promise.all([
        dispatchHttpRequest({
          method: parsedA.method,
          url: parsedA.url,
          headers: parsedA.headers,
          queryParams: parsedA.queryParams,
          bodyType: parsedA.bodyType,
          body: parsedA.body,
          auth: parsedA.auth,
          environmentId,
          allowSelfSignedSsl,
          timeoutMs,
        }),
        dispatchHttpRequest({
          method: parsedB.method,
          url: parsedB.url,
          headers: parsedB.headers,
          queryParams: parsedB.queryParams,
          bodyType: parsedB.bodyType,
          body: parsedB.body,
          auth: parsedB.auth,
          environmentId,
          allowSelfSignedSsl,
          timeoutMs,
        }),
      ]);

      responseA = {
        url: dispatchedA.finalUrl,
        statusCode: dispatchedA.statusCode,
        statusText: dispatchedA.statusText,
        responseTime: dispatchedA.responseTime,
        responseSize: dispatchedA.responseSize,
        headers: dispatchedA.responseHeaders,
        body: dispatchedA.responseBody,
        error: dispatchedA.error,
      };

      responseB = {
        url: dispatchedB.finalUrl,
        statusCode: dispatchedB.statusCode,
        statusText: dispatchedB.statusText,
        responseTime: dispatchedB.responseTime,
        responseSize: dispatchedB.responseSize,
        headers: dispatchedB.responseHeaders,
        body: dispatchedB.responseBody,
        error: dispatchedB.error,
      };

      responseComparison = compareResponses(
        {
          statusCode: responseA.statusCode,
          headers: responseA.headers,
          body: responseA.body,
          responseTime: responseA.responseTime,
        },
        {
          statusCode: responseB.statusCode,
          headers: responseB.headers,
          body: responseB.body,
          responseTime: responseB.responseTime,
        },
        {
          mode: mode as any,
          ignoredFields,
        }
      );
    }

    const curlRun = await prisma.curlComparison.create({
      data: {
        workspaceId,
        name: redactText(`cURL Match: ${parsedA.method} ${parsedA.url} vs ${parsedB.method} ${parsedB.url}`),
        curlA: redactText(curlA),
        curlB: redactText(curlB),
        diffResult: redact({
          parsedA,
          parsedB,
          requestDiffs,
          executedLive: execute,
          responseA,
          responseB,
          responseComparison,
        }) as any,
      },
    });

    return NextResponse.json({
      success: true,
      parsedA,
      parsedB,
      requestDiffs,
      responseA,
      responseB,
      responseComparison,
      curlRun,
    });
  } catch (error) {
    return errorResponse(error, 'cURL matching failed');
  }
}
