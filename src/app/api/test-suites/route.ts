import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const workspaceId = searchParams.get('workspaceId') || 'default-workspace-id';

    const testSuites = await prisma.testSuite.findMany({
      where: { workspaceId },
      include: {
        environment: true,
        testRuns: {
          take: 5,
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return NextResponse.json(testSuites);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const {
      name,
      description,
      category = 'REGRESSION',
      environmentId,
      requestIds = [],
      workspaceId = 'default-workspace-id',
    } = body;

    if (!name || !String(name).trim()) {
      return NextResponse.json({ error: 'Suite name is required' }, { status: 400 });
    }

    const suite = await prisma.testSuite.create({
      data: {
        workspaceId,
        name: String(name).trim(),
        description: description ? String(description) : null,
        category,
        environmentId: environmentId || null,
        requestIds: Array.isArray(requestIds) ? requestIds : [],
      },
      include: { environment: true, testRuns: true },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId,
        action: 'CREATE_TEST_SUITE',
        target: suite.name,
        details: { suiteId: suite.id, endpointCount: suite.requestIds.length },
      },
    });

    return NextResponse.json(suite, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    const body = await req.json();
    const { id, name, description, category, environmentId, requestIds } = body;

    if (!id) {
      return NextResponse.json({ error: 'Suite ID is required' }, { status: 400 });
    }

    const updated = await prisma.testSuite.update({
      where: { id },
      data: {
        ...(name !== undefined && { name: String(name).trim() }),
        ...(description !== undefined && { description: description ? String(description) : null }),
        ...(category !== undefined && { category }),
        ...(environmentId !== undefined && { environmentId: environmentId || null }),
        ...(requestIds !== undefined && { requestIds: Array.isArray(requestIds) ? requestIds : [] }),
      },
      include: {
        environment: true,
        testRuns: { take: 5, orderBy: { createdAt: 'desc' } },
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
      return NextResponse.json({ error: 'Suite ID is required' }, { status: 400 });
    }

    await prisma.testSuite.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
