import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { RunError } from '@/lib/errors';
import { prisma } from '@/lib/prisma';
import { compareRuns } from '@/lib/testing/run-compare';

export async function GET(req: Request) {
  try {
    const params = new URL(req.url).searchParams;
    const load = (id: string | null) => prisma.testRun.findUnique({
      where: { id: id ?? '' },
      include: { results: { orderBy: { createdAt: 'asc' }, select: { apiRequestId: true, requestName: true, method: true, status: true, statusCode: true, responseTime: true, error: true, assertions: true } } },
    });
    const [before, after] = await Promise.all([load(params.get('before')), load(params.get('after'))]);
    if (!before || !after) throw new RunError('Choose two stored runs to compare', 404);
    const info = ({ id, name, status, passRate, createdAt }: typeof before) => ({ id, name, status, passRate, createdAt });
    return NextResponse.json({ before: info(before), after: info(after), ...compareRuns(before.results, after.results) });
  } catch (error) {
    return errorResponse(error);
  }
}
