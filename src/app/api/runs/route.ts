import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { prisma } from '@/lib/prisma';

/** Functional runs without their results, newest first. */
export async function GET(req: Request) {
  try {
    const params = new URL(req.url).searchParams;
    return NextResponse.json(await prisma.testRun.findMany({
      where: { workspaceId: params.get('workspaceId') || 'default-workspace-id', type: { not: 'PERFORMANCE' } },
      select: { id: true, name: true, type: true, status: true, totalTests: true, passedTests: true, failedTests: true, passRate: true, durationMs: true, createdAt: true, suiteId: true, collectionId: true, scheduleId: true },
      orderBy: { createdAt: 'desc' }, take: Math.min(200, Number(params.get('limit')) || 100),
    }));
  } catch (error) {
    return errorResponse(error);
  }
}
