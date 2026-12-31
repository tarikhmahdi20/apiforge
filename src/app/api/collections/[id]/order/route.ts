import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { RunError } from '@/lib/errors';
import { prisma } from '@/lib/prisma';

/** Stores the order in which a collection shows and runs its requests. */
export async function PUT(req: Request, props: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await props.params;
    const { requestIds } = await req.json();
    const current = await prisma.apiRequest.findMany({ where: { collectionId: id }, select: { id: true, order: true } });
    const known = new Map(current.map((r) => [r.id, r.order]));
    // A partial or stale list would leave the rest in an arbitrary place.
    if (!Array.isArray(requestIds) || requestIds.length !== known.size || new Set(requestIds).size !== known.size || requestIds.some((r) => !known.has(r))) {
      throw new RunError('The collection has changed in the meantime. Reload it and try again.', 409);
    }
    await prisma.$transaction(requestIds.flatMap((requestId: string, i: number) => (known.get(requestId) === i + 1 ? [] : [prisma.apiRequest.update({ where: { id: requestId }, data: { order: i + 1 } })])));
    return NextResponse.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
