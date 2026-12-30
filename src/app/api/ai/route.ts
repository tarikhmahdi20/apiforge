import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { loadEnvironment } from '@/lib/http-dispatcher';
import { runAiAction } from '@/lib/ai/actions';
import { getAiConfig } from '@/lib/ai/provider';

/** Reports whether AI is available. Never includes the key. */
export async function GET() {
  const config = getAiConfig();
  return NextResponse.json({ configured: !!config, provider: config?.provider ?? null, model: config?.model ?? null });
}

export async function POST(req: Request) {
  try {
    const { environmentId, ...input } = await req.json();
    const environment = await loadEnvironment(environmentId);
    return NextResponse.json(await runAiAction(input, environment?.secretValues ?? [], req.signal));
  } catch (error) {
    return errorResponse(error);
  }
}
