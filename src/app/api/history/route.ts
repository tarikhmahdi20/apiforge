import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const workspaceId = searchParams.get('workspaceId') || 'default-workspace-id';
    const runId = searchParams.get('runId');

    // Support direct single-run lookup for `/reports?runId=...` deep linking
    if (runId) {
      const [singleRun, singleComp] = await Promise.all([
        prisma.testRun.findUnique({
          where: { id: runId },
          include: { results: { orderBy: { createdAt: 'asc' } } },
        }),
        prisma.comparisonRun.findUnique({
          where: { id: runId },
        }),
      ]);
      return NextResponse.json({
        singleRun,
        singleComparison: singleComp,
      });
    }

    const [runs, comparisons, auditLogs] = await Promise.all([
      prisma.testRun.findMany({
        where: { workspaceId },
        include: {
          results: {
            orderBy: { createdAt: 'asc' },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      prisma.comparisonRun.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      prisma.auditLog.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    ]);

    return NextResponse.json({
      runs,
      comparisons,
      auditLogs,
    });
  } catch (error: any) {
    console.error('History API error:', error);
    return NextResponse.json({ runs: [], comparisons: [], auditLogs: [] }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    const clearAll = searchParams.get('clearAll') === 'true';
    const workspaceId = searchParams.get('workspaceId') || 'default-workspace-id';

    if (clearAll) {
      await prisma.testResult.deleteMany({ where: { testRun: { workspaceId } } });
      await prisma.testRun.deleteMany({ where: { workspaceId } });
      await prisma.comparisonRun.deleteMany({ where: { workspaceId } });
      await prisma.curlComparison.deleteMany({ where: { workspaceId } });
      return NextResponse.json({
        success: true,
        message: 'Workspace execution history cleared successfully',
      });
    }

    if (!id) {
      return NextResponse.json({ error: 'Report ID is required' }, { status: 400 });
    }

    await prisma.testResult.deleteMany({ where: { testRunId: id } });
    await prisma.testRun.deleteMany({ where: { id } });
    await prisma.comparisonRun.deleteMany({ where: { id } });
    await prisma.report.deleteMany({ where: { id } });

    return NextResponse.json({ success: true, message: 'Report deleted successfully' });
  } catch (error: any) {
    console.error('Delete report error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
