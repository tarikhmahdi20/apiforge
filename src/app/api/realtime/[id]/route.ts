import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { sendToSession } from '@/lib/realtime';

export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  try {
    const { data, binary } = await req.json();
    sendToSession((await props.params).id, { data: String(data ?? ''), binary: !!binary });
    return NextResponse.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
