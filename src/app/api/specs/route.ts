import { NextResponse } from 'next/server';
import yaml from 'js-yaml';
import { prisma } from '@/lib/prisma';
import { errorResponse } from '@/lib/api-response';
import { RunError } from '@/lib/run-service';
import { assertOpenApiDocument } from '@/lib/testing/openapi';

export async function GET(req: Request) {
  try {
    const params = new URL(req.url).searchParams;
    const id = params.get('id');
    if (id) {
      const spec = await prisma.apiSpec.findUnique({ where: { id } });
      if (!spec) throw new RunError('Specification not found', 404);
      return NextResponse.json(spec);
    }
    return NextResponse.json(await prisma.apiSpec.findMany({
      where: { workspaceId: params.get('workspaceId') || 'default-workspace-id' },
      select: { id: true, name: true, version: true, createdAt: true },
      orderBy: [{ name: 'asc' }, { createdAt: 'desc' }],
    }));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const { workspaceId = 'default-workspace-id', content, name, version } = await req.json();
    let document: any;
    try {
      document = typeof content === 'string' ? yaml.load(content, { schema: yaml.JSON_SCHEMA }) : content;
      assertOpenApiDocument(document);
    } catch (err: any) {
      throw new RunError(`Could not read the specification: ${String(err.message).split('\n')[0]}`);
    }
    const spec = await prisma.apiSpec.create({
      data: { workspaceId, name: String(name || document.info?.title || 'API').trim(), version: String(version || document.info?.version || '1.0').trim(), document },
      select: { id: true, name: true, version: true, createdAt: true },
    }).catch((err) => {
      if (err?.code === 'P2002') throw new RunError('This version is already stored. Enter a different version label.', 409);
      throw err;
    });
    return NextResponse.json(spec, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(req: Request) {
  try {
    const id = new URL(req.url).searchParams.get('id');
    if (!id) throw new RunError('Specification id is required');
    await prisma.apiSpec.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
