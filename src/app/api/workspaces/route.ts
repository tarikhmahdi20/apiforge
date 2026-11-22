import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function GET() {
  try {
    let workspaces = await prisma.workspace.findMany({
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });

    if (workspaces.length === 0) {
      const def = await prisma.workspace.create({
        data: {
          id: 'default-workspace-id',
          name: 'Main Workspace',
          description: 'Primary Enterprise API Testing & Parity Workspace',
          isDefault: true,
        },
      });
      workspaces = [def];
    }

    return NextResponse.json(workspaces);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const { name, description } = await req.json();
    if (!name || !String(name).trim()) {
      return NextResponse.json({ error: 'Workspace name is required' }, { status: 400 });
    }

    const created = await prisma.workspace.create({
      data: {
        name: String(name).trim(),
        description: description ? String(description).trim() : null,
        isDefault: false,
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId: created.id,
        action: 'CREATE_WORKSPACE',
        target: created.name,
        details: { workspaceId: created.id },
      },
    });

    return NextResponse.json(created, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'Workspace ID is required' }, { status: 400 });
    }

    const ws = await prisma.workspace.findUnique({ where: { id } });
    if (!ws) {
      return NextResponse.json({ error: 'Workspace not found' }, { status: 404 });
    }
    if (ws.isDefault || ws.id === 'default-workspace-id') {
      return NextResponse.json({ error: 'Cannot delete the default workspace' }, { status: 400 });
    }

    await prisma.workspace.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

