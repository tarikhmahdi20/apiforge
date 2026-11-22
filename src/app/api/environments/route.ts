import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const workspaceId = searchParams.get('workspaceId') || 'default-workspace-id';

    const environments = await prisma.environment.findMany({
      where: { workspaceId },
      include: {
        variables: {
          orderBy: { key: 'asc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return NextResponse.json(environments);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const { name, isProduction = false, isDefault = false, variables = [], workspaceId = 'default-workspace-id' } = await req.json();
    if (!name || !String(name).trim()) {
      return NextResponse.json({ error: 'Environment name is required' }, { status: 400 });
    }

    if (isDefault) {
      await prisma.environment.updateMany({
        where: { workspaceId },
        data: { isDefault: false },
      });
    }

    const env = await prisma.environment.create({
      data: {
        workspaceId,
        name: String(name).trim(),
        isProduction: !!isProduction,
        isDefault: !!isDefault,
        variables: {
          create: variables
            .filter((v: any) => v && v.key && String(v.key).trim() !== '')
            .map((v: any) => ({
              key: String(v.key).trim(),
              value: String(v.value ?? ''),
              isSecret: !!v.isSecret,
              enabled: v.enabled !== false,
            })),
        },
      },
      include: { variables: true },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId,
        action: 'CREATE_ENVIRONMENT',
        target: env.name,
        details: { environmentId: env.id, isProduction: env.isProduction, varCount: env.variables.length },
      },
    }).catch(() => {});

    return NextResponse.json(env, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    const { id, name, isProduction, isDefault, variables } = await req.json();
    if (!id) {
      return NextResponse.json({ error: 'Environment ID required' }, { status: 400 });
    }

    const existing = await prisma.environment.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: 'Environment not found' }, { status: 404 });
    }

    if (isDefault === true) {
      await prisma.environment.updateMany({
        where: { workspaceId: existing.workspaceId, id: { not: id } },
        data: { isDefault: false },
      });
    }

    // 1. Update basic environment properties
    await prisma.environment.update({
      where: { id },
      data: {
        name: name !== undefined ? String(name).trim() : undefined,
        isProduction: isProduction !== undefined ? !!isProduction : undefined,
        isDefault: isDefault !== undefined ? !!isDefault : undefined,
      },
    });

    // 2. Synchronize variables if provided
    if (Array.isArray(variables)) {
      await prisma.environmentVariable.deleteMany({
        where: { environmentId: id },
      });

      const validVariables = variables
        .filter((v: any) => v && v.key && String(v.key).trim() !== '')
        .map((v: any) => ({
          environmentId: id,
          key: String(v.key).trim(),
          value: String(v.value ?? ''),
          isSecret: !!v.isSecret,
          enabled: v.enabled !== false,
        }));

      if (validVariables.length > 0) {
        await prisma.environmentVariable.createMany({
          data: validVariables,
        });
      }
    }

    const updated = await prisma.environment.findUnique({
      where: { id },
      include: {
        variables: {
          orderBy: { key: 'asc' },
        },
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId: existing.workspaceId,
        action: 'UPDATE_ENVIRONMENT',
        target: updated?.name || existing.name,
        details: { environmentId: id, varCount: updated?.variables.length ?? 0 },
      },
    }).catch(() => {});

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
      return NextResponse.json({ error: 'Environment ID required' }, { status: 400 });
    }

    const existing = await prisma.environment.findUnique({ where: { id } });

    await prisma.environment.delete({
      where: { id },
    });

    if (existing) {
      await prisma.auditLog.create({
        data: {
          workspaceId: existing.workspaceId,
          action: 'DELETE_ENVIRONMENT',
          target: existing.name,
          details: { environmentId: id },
        },
      }).catch(() => {});
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
