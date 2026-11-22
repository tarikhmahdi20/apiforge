import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function GET(req: Request, props: { params: Promise<{ id: string }> }) {
  try {
    const params = await props.params;
    const collection = await prisma.collection.findUnique({
      where: { id: params.id },
      include: {
        folders: {
          orderBy: { order: 'asc' },
        },
        requests: {
          orderBy: { order: 'asc' },
        },
      },
    });

    if (!collection) {
      return NextResponse.json({ error: 'Collection not found' }, { status: 404 });
    }

    return NextResponse.json(collection);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PUT(req: Request, props: { params: Promise<{ id: string }> }) {
  try {
    const params = await props.params;
    const body = await req.json();
    const { name, description, tags } = body;

    const updated = await prisma.collection.update({
      where: { id: params.id },
      data: {
        ...(name !== undefined && { name: String(name).trim() }),
        ...(description !== undefined && { description: description ? String(description) : null }),
        ...(tags !== undefined && { tags: Array.isArray(tags) ? tags : [] }),
      },
      include: {
        folders: { orderBy: { order: 'asc' } },
        requests: { orderBy: { order: 'asc' } },
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId: updated.workspaceId,
        action: 'UPDATE_COLLECTION',
        target: updated.name,
        details: { collectionId: updated.id },
      },
    });

    return NextResponse.json(updated);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function DELETE(req: Request, props: { params: Promise<{ id: string }> }) {
  try {
    const params = await props.params;
    const existing = await prisma.collection.findUnique({ where: { id: params.id } });
    await prisma.collection.delete({
      where: { id: params.id },
    });

    if (existing) {
      await prisma.auditLog.create({
        data: {
          workspaceId: existing.workspaceId,
          action: 'DELETE_COLLECTION',
          target: existing.name,
          details: { collectionId: params.id },
        },
      });
    }

    return NextResponse.json({ success: true, message: 'Collection deleted' });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
