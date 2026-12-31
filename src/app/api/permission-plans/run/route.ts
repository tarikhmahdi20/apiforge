import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { runPermissionPlan } from '@/lib/permission-service';

export async function POST(req: Request) {
  try {
    const { id, ...options } = await req.json();
    return NextResponse.json(await runPermissionPlan(String(id), options, req.signal));
  } catch (error) {
    return errorResponse(error);
  }
}
