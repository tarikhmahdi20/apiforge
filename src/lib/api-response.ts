import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { RunError } from './run-service';

/** Maps known failures to accurate status codes and never leaks database internals to the client. */
export function errorResponse(err: any, fallback = 'Something went wrong') {
  if (err instanceof RunError) return NextResponse.json({ error: err.message, code: err.code, ...err.details }, { status: err.status });
  if (['BLOCKED_TARGET', 'INVALID_URL'].includes(err?.code)) return NextResponse.json({ error: err.message, code: err.code }, { status: 400 });
  if (err instanceof SyntaxError) return NextResponse.json({ error: 'Request body is not valid JSON' }, { status: 400 });
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2025') return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (err.code === 'P2002') return NextResponse.json({ error: 'An item with these details already exists' }, { status: 409 });
    if (err.code === 'P2003') return NextResponse.json({ error: 'A referenced item does not exist' }, { status: 400 });
  }
  console.error('[api]', err);
  const internal = err?.name?.startsWith?.('PrismaClient');
  return NextResponse.json({ error: internal ? 'Database error. Check the server log.' : err?.message || fallback }, { status: 500 });
}

/** Server-sent events response. `run` gets an `emit` function; the stream closes when it settles. */
export function sseResponse(run: (emit: (event: string, payload: any) => void) => Promise<void>, onCancel?: () => void): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event: string, payload: any) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`));
        } catch {
          // The client disconnected.
        }
      };
      try {
        await run(emit);
      } catch (err: any) {
        console.error('[api] stream failed', err);
        emit('error', { error: err?.message || 'Execution failed' });
      }
      try {
        controller.close();
      } catch {
        // Already closed by the client.
      }
    },
    cancel: onCancel,
  });
  return new Response(stream, {
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' },
  });
}
