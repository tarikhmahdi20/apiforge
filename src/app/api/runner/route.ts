import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { executeRun, prepareRun } from '@/lib/run-service';

export async function POST(req: Request) {
  try {
    const options = await req.json();
    const result = await executeRun(options, await prepareRun(options), { signal: req.signal });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return errorResponse(error, 'Runner execution failed');
  }
}
