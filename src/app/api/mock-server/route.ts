import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const workspaceId = searchParams.get('workspaceId') || 'default-workspace-id';
    const includeLogs = searchParams.get('includeLogs') === 'true';

    const mockEndpoints = await prisma.mockEndpoint.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
    });

    if (includeLogs) {
      const recentHits = await prisma.auditLog.findMany({
        where: { workspaceId, action: 'MOCK_HIT' },
        orderBy: { createdAt: 'desc' },
        take: 30,
      });
      return NextResponse.json({ endpoints: mockEndpoints, recentHits });
    }

    return NextResponse.json(mockEndpoints);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const {
      name,
      path,
      method = 'GET',
      statusCode = 200,
      responseHeaders = { 'Content-Type': 'application/json' },
      responseBody = '{}',
      delayMs = 0,
      enabled = true,
      workspaceId = 'default-workspace-id',
    } = body;

    if (!path || !String(path).trim()) {
      return NextResponse.json({ error: 'Mock path is required' }, { status: 400 });
    }

    const cleanPath = String(path).trim().startsWith('/')
      ? String(path).trim()
      : `/${String(path).trim()}`;

    const mock = await prisma.mockEndpoint.create({
      data: {
        workspaceId,
        name: name || `${String(method).toUpperCase()} ${cleanPath}`,
        path: cleanPath,
        method: String(method).toUpperCase(),
        statusCode: Number(statusCode) || 200,
        responseHeaders,
        responseBody: typeof responseBody === 'string' ? responseBody : JSON.stringify(responseBody, null, 2),
        delayMs: Math.max(0, Number(delayMs) || 0),
        enabled: Boolean(enabled),
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId,
        action: 'CREATE_MOCK_ENDPOINT',
        target: `${mock.method} ${mock.path}`,
        details: { mockId: mock.id },
      },
    });

    return NextResponse.json(mock, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    const body = await req.json();
    const {
      id,
      name,
      path,
      method,
      statusCode,
      responseHeaders,
      responseBody,
      delayMs,
      enabled,
    } = body;

    if (!id) {
      return NextResponse.json({ error: 'Mock ID is required' }, { status: 400 });
    }

    const cleanPath =
      path !== undefined
        ? String(path).trim().startsWith('/')
          ? String(path).trim()
          : `/${String(path).trim()}`
        : undefined;

    const updated = await prisma.mockEndpoint.update({
      where: { id },
      data: {
        ...(name !== undefined && { name }),
        ...(cleanPath !== undefined && { path: cleanPath }),
        ...(method !== undefined && { method: String(method).toUpperCase() }),
        ...(statusCode !== undefined && { statusCode: Number(statusCode) || 200 }),
        ...(responseHeaders !== undefined && { responseHeaders }),
        ...(responseBody !== undefined && {
          responseBody:
            typeof responseBody === 'string'
              ? responseBody
              : JSON.stringify(responseBody, null, 2),
        }),
        ...(delayMs !== undefined && { delayMs: Math.max(0, Number(delayMs) || 0) }),
        ...(enabled !== undefined && { enabled: Boolean(enabled) }),
      },
    });

    return NextResponse.json(updated);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'Mock ID is required' }, { status: 400 });
    }

    await prisma.mockEndpoint.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
