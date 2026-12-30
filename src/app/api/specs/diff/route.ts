import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { errorResponse } from '@/lib/api-response';
import { RunError } from '@/lib/run-service';
import { diffOpenApi } from '@/lib/testing/openapi';

export async function POST(req: Request) {
  try {
    const { beforeId, afterId } = await req.json();
    const specs = await prisma.apiSpec.findMany({ where: { id: { in: [beforeId, afterId].map(String) } } });
    const [before, after] = [beforeId, afterId].map((id) => specs.find((s) => s.id === id));
    if (!before || !after) throw new RunError('Choose two stored versions to compare', 404);
    return NextResponse.json(diffOpenApi(before.document, after.document));
  } catch (error) {
    return errorResponse(error);
  }
}
