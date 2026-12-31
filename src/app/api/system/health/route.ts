import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ROLE_HEADER, USER_HEADER } from '@/lib/security/roles';

export async function GET(req: Request) {
  const start = Date.now();
  try {
    const { searchParams } = new URL(req.url);
    const workspaceId = searchParams.get('workspaceId') || 'default-workspace-id';

    await prisma.$queryRaw`SELECT 1`;
    const dbLatencyMs = Date.now() - start;

    const [
      workspaces,
      collections,
      requests,
      environments,
      testSuites,
      testRuns,
      comparisonRuns,
      mocks,
      auditLogs,
    ] = await Promise.all([
      prisma.workspace.count(),
      prisma.collection.count({ where: { workspaceId } }),
      prisma.apiRequest.count({ where: { collection: { workspaceId } } }),
      prisma.environment.count({ where: { workspaceId } }),
      prisma.testSuite.count({ where: { workspaceId } }),
      prisma.testRun.count({ where: { workspaceId } }),
      prisma.comparisonRun.count({ where: { workspaceId } }),
      prisma.mockEndpoint.count({ where: { workspaceId } }),
      prisma.auditLog.count({ where: { workspaceId } }),
    ]);

    return NextResponse.json({
      healthy: true,
      user: req.headers.has(USER_HEADER) ? { name: decodeURIComponent(req.headers.get(USER_HEADER)!), role: req.headers.get(ROLE_HEADER) } : null,
      database: 'PostgreSQL (Prisma ORM)',
      dbLatencyMs,
      nodeVersion: process.version,
      counts: {
        workspaces,
        collections,
        requests,
        environments,
        testSuites,
        testRuns,
        comparisonRuns,
        mocks,
        auditLogs,
      },
    });
  } catch (error) {
    console.error('[health]', error);
    return NextResponse.json(
      {
        healthy: false,
        dbLatencyMs: Date.now() - start,
        error: 'Database connection failed. Check DATABASE_URL and the server log.',
      },
      { status: 503 }
    );
  }
}

