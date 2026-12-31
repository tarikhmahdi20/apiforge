import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { prisma } from '@/lib/prisma';
import { findFlaky } from '@/lib/testing/run-compare';

/** Looks for requests that alternate between passing and failing in the most recent runs. */
export async function GET(req: Request) {
  try {
    const params = new URL(req.url).searchParams;
    const runs = await prisma.testRun.findMany({
      where: { workspaceId: params.get('workspaceId') || 'default-workspace-id', type: { in: ['COLLECTION', 'SUITE'] } },
      orderBy: { createdAt: 'desc' }, take: Math.min(200, Math.max(3, Number(params.get('runs')) || 50)), select: { id: true },
    });
    const results = await prisma.testResult.findMany({
      where: { testRunId: { in: runs.map((r) => r.id) }, apiRequestId: { not: null } },
      select: { apiRequestId: true, requestName: true, method: true, status: true, statusCode: true, responseTime: true, createdAt: true }, orderBy: { createdAt: 'asc' }, take: 20_000,
    });
    return NextResponse.json({ runs: runs.length, flaky: findFlaky(results as any) });
  } catch (error) {
    return errorResponse(error);
  }
}
