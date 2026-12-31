import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { runSchedule } from '@/lib/schedule-service';

export async function POST(req: Request) {
  try {
    const { id } = await req.json();
    return NextResponse.json(await runSchedule(String(id)));
  } catch (error) {
    return errorResponse(error);
  }
}
