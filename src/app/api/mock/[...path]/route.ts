import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { prisma } from '@/lib/prisma';
import { replaceVariables } from '@/lib/variable-replacer';

export async function GET(req: Request, props: { params: Promise<{ path: string[] }> }) {
  return handleMockRequest(req, props, 'GET');
}

export async function POST(req: Request, props: { params: Promise<{ path: string[] }> }) {
  return handleMockRequest(req, props, 'POST');
}

export async function PUT(req: Request, props: { params: Promise<{ path: string[] }> }) {
  return handleMockRequest(req, props, 'PUT');
}

export async function PATCH(req: Request, props: { params: Promise<{ path: string[] }> }) {
  return handleMockRequest(req, props, 'PATCH');
}

export async function DELETE(req: Request, props: { params: Promise<{ path: string[] }> }) {
  return handleMockRequest(req, props, 'DELETE');
}

export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': '*',
    },
  });
}

function matchRoutePattern(
  routePattern: string,
  actualPath: string
): Record<string, string> | null {
  const normRoute = ('/' + routePattern.replace(/^\/+|\/+$/g, '')).split('/').filter(Boolean);
  const normActual = ('/' + actualPath.replace(/^\/+|\/+$/g, '')).split('/').filter(Boolean);

  if (normRoute.length !== normActual.length) return null;

  const extractedParams: Record<string, string> = {};
  for (let i = 0; i < normRoute.length; i++) {
    const rSeg = normRoute[i];
    const aSeg = normActual[i];

    if (rSeg.startsWith(':') && rSeg.length > 1) {
      extractedParams[rSeg.slice(1)] = decodeURIComponent(aSeg);
    } else if (rSeg.startsWith('{') && rSeg.endsWith('}') && rSeg.length > 2) {
      extractedParams[rSeg.slice(1, -1)] = decodeURIComponent(aSeg);
    } else if (rSeg.toLowerCase() !== aSeg.toLowerCase()) {
      return null;
    }
  }
  return extractedParams;
}

async function handleMockRequest(
  req: Request,
  props: { params: Promise<{ path: string[] }> },
  method: string
) {
  try {
    const params = await props.params;
    const rawPath = params.path ? params.path.join('/') : '';
    const withSlash = '/' + rawPath.replace(/^\/+/, '');

    // Fetch enabled mocks for this HTTP method
    const candidates = await prisma.mockEndpoint.findMany({
      where: {
        method: method.toUpperCase(),
        enabled: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    // 1. Try exact match first
    let matchedMock = candidates.find(
      (m) => m.path.replace(/^\/+|\/+$/g, '').toLowerCase() === rawPath.replace(/^\/+|\/+$/g, '').toLowerCase()
    );
    let pathParams: Record<string, string> = {};

    // 2. Fallback to dynamic parameterized route match (e.g., /users/:id or /orders/{orderId})
    if (!matchedMock) {
      for (const candidate of candidates) {
        const extracted = matchRoutePattern(candidate.path, withSlash);
        if (extracted) {
          matchedMock = candidate;
          pathParams = extracted;
          break;
        }
      }
    }

    if (!matchedMock) {
      return NextResponse.json(
        { error: `Mock endpoint not found for ${method} ${withSlash}` },
        { status: 404 }
      );
    }

    if (matchedMock.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(matchedMock!.delayMs, 30000)));
    }

    // Build template interpolation variables from path params + query params
    const templateVars: Record<string, string> = {};
    Object.entries(pathParams).forEach(([k, v]) => {
      templateVars[k] = v;
      templateVars[`params.${k}`] = v;
    });

    const reqUrl = new URL(req.url);
    reqUrl.searchParams.forEach((v, k) => {
      templateVars[k] = v;
      templateVars[`query.${k}`] = v;
    });

    const interpolatedBody = replaceVariables(matchedMock.responseBody || '', templateVars);

    const headers: Record<string, string> = {
      'Access-Control-Allow-Origin': '*',
      ...((matchedMock.responseHeaders as Record<string, string>) || {
        'Content-Type': 'application/json',
      }),
    };

    // Record mock hit asynchronously in AuditLog
    prisma.auditLog
      .create({
        data: {
          workspaceId: matchedMock.workspaceId,
          action: 'MOCK_HIT',
          target: `${method} ${withSlash}`,
          details: {
            mockId: matchedMock.id,
            mockName: matchedMock.name,
            statusCode: matchedMock.statusCode,
            delayMs: matchedMock.delayMs,
            pathParams,
          },
        },
      })
      .catch(() => {});

    const ct = (headers['Content-Type'] || headers['content-type'] || 'application/json').toLowerCase();
    if (ct.includes('application/json')) {
      try {
        const parsedJson = JSON.parse(interpolatedBody);
        return NextResponse.json(parsedJson, {
          status: matchedMock.statusCode,
          headers,
        });
      } catch {
        return new Response(interpolatedBody, {
          status: matchedMock.statusCode,
          headers,
        });
      }
    }

    return new Response(interpolatedBody, {
      status: matchedMock.statusCode,
      headers,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
