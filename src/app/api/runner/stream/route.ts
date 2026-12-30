import { errorResponse, sseResponse } from '@/lib/api-response';
import { executeRun, prepareRun } from '@/lib/run-service';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const options = await req.json();
    const prepared = await prepareRun(options);
    const abort = new AbortController();
    req.signal.addEventListener('abort', () => abort.abort());
    return sseResponse(
      async (emit) => {
        const result = await executeRun(options, prepared, { signal: abort.signal, emit });
        emit('done', { success: true, ...result });
      },
      () => abort.abort()
    );
  } catch (error) {
    return errorResponse(error, 'Runner execution failed');
  }
}
