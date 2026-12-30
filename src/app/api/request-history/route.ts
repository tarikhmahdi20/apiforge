import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { errorResponse } from '@/lib/api-response';

export async function GET(req: Request) {
  try {
    const params = new URL(req.url).searchParams;
    const q = params.get('q')?.trim();
    const rows = await prisma.requestHistory.findMany({
      where: { workspaceId: params.get('workspaceId') || 'default-workspace-id', ...(q ? { url: { contains: q, mode: 'insensitive' } } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return NextResponse.json(rows);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(req: Request) {
  try {
    const workspaceId = new URL(req.url).searchParams.get('workspaceId') || 'default-workspace-id';
    const { count } = await prisma.requestHistory.deleteMany({ where: { workspaceId } });
    return NextResponse.json({ success: true, count });
  } catch (error) {
    return errorResponse(error);
  }
}
