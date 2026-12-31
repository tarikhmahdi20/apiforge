import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { forViewer } from '@/lib/security/roles';
import { prisma } from '@/lib/prisma';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const workspaceId = searchParams.get('workspaceId') || 'default-workspace-id';

    const collections = await prisma.collection.findMany({
      where: { workspaceId },
      include: {
        folders: {
          orderBy: { order: 'asc' },
        },
        requests: {
          orderBy: { order: 'asc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return NextResponse.json(forViewer(req, collections));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { name, description, tags = [], workspaceId = 'default-workspace-id' } = body;

    if (!name || !String(name).trim()) {
      return NextResponse.json({ error: 'Collection name is required' }, { status: 400 });
    }

    await prisma.workspace.upsert({
      where: { id: workspaceId },
      update: {},
      create: {
        id: workspaceId,
        name: 'Main Workspace',
        isDefault: workspaceId === 'default-workspace-id',
      },
    });

    const collection = await prisma.collection.create({
      data: {
        workspaceId,
        name: String(name).trim(),
        description: description ? String(description) : null,
        tags: Array.isArray(tags) ? tags : [],
      },
      include: {
        folders: true,
        requests: true,
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId,
        action: 'CREATE_COLLECTION',
        target: collection.name,
        details: { collectionId: collection.id },
      },
    });

    return NextResponse.json(collection, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
