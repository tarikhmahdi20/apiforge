import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const workspaceId = searchParams.get('workspaceId') || 'default-workspace-id';

    const [
      totalCollections,
      totalRequests,
      totalEnvironments,
      totalMocks,
      runAgg,
      recentRuns,
      recentComparisons,
      slowestResults,
    ] = await Promise.all([
      prisma.collection.count({ where: { workspaceId } }),
      prisma.apiRequest.count({ where: { collection: { workspaceId } } }),
      prisma.environment.count({ where: { workspaceId } }),
      prisma.mockEndpoint.count({ where: { workspaceId, enabled: true } }),
      prisma.testRun.aggregate({
        where: { workspaceId },
        _count: { id: true },
        _sum: {
          passedTests: true,
          failedTests: true,
          durationMs: true,
        },
      }),
      prisma.testRun.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'desc' },
        take: 14,
      }),
      prisma.comparisonRun.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: {
          id: true,
          name: true,
          mode: true,
          summary: true,
          createdAt: true,
        },
      }),
      prisma.testResult.findMany({
        where: { testRun: { workspaceId } },
        orderBy: { responseTime: 'desc' },
        take: 6,
      }),
    ]);

    const totalTestRuns = runAgg._count.id || 0;
    const passedCount = runAgg._sum.passedTests || 0;
    const failedCount = runAgg._sum.failedTests || 0;
    const totalDurationMs = runAgg._sum.durationMs || 0;
    const totalExecutedTests = passedCount + failedCount;

    const passRate =
      totalExecutedTests > 0
        ? parseFloat(((passedCount / totalExecutedTests) * 100).toFixed(1))
        : 0;
    const avgResponseTime =
      totalExecutedTests > 0 ? Math.round(totalDurationMs / totalExecutedTests) : 0;

    // Build 7-day execution trend for Recharts AreaChart
    const daysMap = new Map<string, { date: string; passed: number; failed: number; runs: number }>();
    for (let d = 6; d >= 0; d--) {
      const dt = new Date();
      dt.setDate(dt.getDate() - d);
      const label = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const key = dt.toISOString().split('T')[0];
      daysMap.set(key, { date: label, passed: 0, failed: 0, runs: 0 });
    }

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const runsLast7Days = await prisma.testRun.findMany({
      where: {
        workspaceId,
        createdAt: { gte: sevenDaysAgo },
      },
      select: {
        createdAt: true,
        passedTests: true,
        failedTests: true,
      },
    });

    runsLast7Days.forEach((r) => {
      const key = r.createdAt.toISOString().split('T')[0];
      const bucket = daysMap.get(key);
      if (bucket) {
        bucket.passed += r.passedTests;
        bucket.failed += r.failedTests;
        bucket.runs += 1;
      }
    });

    const trendData = Array.from(daysMap.values());

    const slowestApis = slowestResults.map((r) => ({
      id: r.id,
      name: r.requestName,
      method: r.method,
      time: `${r.responseTime}ms`,
      responseTimeMs: r.responseTime,
      url: r.url,
      statusCode: r.statusCode,
      status: r.status,
    }));

    return NextResponse.json({
      totalCollections,
      totalRequests,
      totalEnvironments,
      totalMocks,
      totalTestRuns,
      passRate,
      avgResponseTime,
      passedCount,
      failedCount,
      trendData,
      recentRuns,
      recentComparisons,
      slowestApis,
    });
  } catch (error: any) {
    console.error('Dashboard stats error:', error);
    return NextResponse.json({
      totalCollections: 0,
      totalRequests: 0,
      totalEnvironments: 0,
      totalMocks: 0,
      totalTestRuns: 0,
      passRate: 0,
      avgResponseTime: 0,
      passedCount: 0,
      failedCount: 0,
      trendData: [],
      recentRuns: [],
      recentComparisons: [],
      slowestApis: [],
    });
  }
}
