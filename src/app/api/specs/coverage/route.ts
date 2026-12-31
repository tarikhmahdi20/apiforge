import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { RunError } from '@/lib/errors';
import { prisma } from '@/lib/prisma';
import { specCoverage } from '@/lib/testing/coverage';

/** Coverage from one run (`runId`) or from every functional run of the last `days` days. */
export async function GET(req: Request) {
  try {
    const params = new URL(req.url).searchParams;
    const spec = await prisma.apiSpec.findUnique({ where: { id: params.get('specId') ?? '' } });
    if (!spec) throw new RunError('Specification not found', 404);
    const runId = params.get('runId');
    const days = Math.min(365, Math.max(1, Number(params.get('days')) || 30));
    const results = await prisma.testResult.findMany({
      where: { testRun: runId ? { id: runId, workspaceId: spec.workspaceId } : { workspaceId: spec.workspaceId, type: { not: 'PERFORMANCE' }, createdAt: { gte: new Date(Date.now() - days * 86_400_000) } } },
      select: { method: true, url: true, statusCode: true }, orderBy: { createdAt: 'desc' }, take: 50_000,
    });
    return NextResponse.json({ calls: results.length, ...specCoverage(spec.document, results.map((r) => ({ method: r.method, url: r.url, status: r.statusCode }))) });
  } catch (error) {
    return errorResponse(error);
  }
}
