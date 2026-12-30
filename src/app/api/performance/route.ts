import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { errorResponse, sseResponse } from '@/lib/api-response';
import { executeLoad, prepareLoad } from '@/lib/load-service';

export async function GET(req: Request) {
  try {
    const workspaceId = new URL(req.url).searchParams.get('workspaceId') || 'default-workspace-id';
    return NextResponse.json(await prisma.testRun.findMany({ where: { workspaceId, type: 'PERFORMANCE' }, orderBy: { createdAt: 'desc' }, take: 50 }));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Streams a `point` event per second, then `done` with the stored run. */
export async function POST(req: Request) {
  try {
    const options = await req.json();
    const prepared = await prepareLoad(options);
    const abort = new AbortController();
    req.signal.addEventListener('abort', () => abort.abort());
    return sseResponse(async (emit) => {
      emit('start', { config: prepared.config, hosts: prepared.hosts });
      const run = await executeLoad(options, prepared, { signal: abort.signal, onPoint: (p) => emit('point', p) });
      emit('done', run);
    }, () => abort.abort());
  } catch (error) {
    return errorResponse(error);
  }
}
