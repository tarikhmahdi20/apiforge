import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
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
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(req: Request) {
  try {
    const { id, name, parentId, order, auth, preScript, postScript } = await req.json();
    if (!id) {
      return NextResponse.json({ error: 'Folder ID is required' }, { status: 400 });
    }

    const updated = await prisma.collectionFolder.update({
      where: { id },
      data: {
        ...(name !== undefined && { name: String(name).trim() }),
        ...(parentId !== undefined && { parentId: parentId || null }),
        ...(order !== undefined && { order: Number(order) }),
        ...(auth !== undefined && { auth }),
        ...(preScript !== undefined && { preScript: String(preScript) }),
        ...(postScript !== undefined && { postScript: String(postScript) }),
      },
    });

    return NextResponse.json(updated);
  } catch (error) {
    return errorResponse(error);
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
  } catch (error) {
    return errorResponse(error);
  }
}

