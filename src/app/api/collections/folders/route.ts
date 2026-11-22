import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function POST(req: Request) {
  try {
    const { collectionId, parentId = null, name, order } = await req.json();
    if (!collectionId || !name || !String(name).trim()) {
      return NextResponse.json({ error: 'collectionId and folder name are required' }, { status: 400 });
    }

    const existingCount = await prisma.collectionFolder.count({ where: { collectionId } });
    const folder = await prisma.collectionFolder.create({
      data: {
        collectionId,
        parentId: parentId || null,
        name: String(name).trim(),
        order: order ?? existingCount + 1,
      },
    });

    return NextResponse.json(folder, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    const { id, name, parentId, order } = await req.json();
    if (!id) {
      return NextResponse.json({ error: 'Folder ID is required' }, { status: 400 });
    }

    const updated = await prisma.collectionFolder.update({
      where: { id },
      data: {
        ...(name !== undefined && { name: String(name).trim() }),
        ...(parentId !== undefined && { parentId: parentId || null }),
        ...(order !== undefined && { order: Number(order) }),
      },
    });

    return NextResponse.json(updated);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'Folder ID is required' }, { status: 400 });
    }

    await prisma.collectionFolder.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

