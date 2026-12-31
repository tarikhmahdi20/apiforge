import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { RunError } from '@/lib/errors';
import { cleanIdentities } from '@/lib/permission-service';
import { prisma } from '@/lib/prisma';

export async function GET(req: Request) {
  try {
    const workspaceId = new URL(req.url).searchParams.get('workspaceId') || 'default-workspace-id';
    return NextResponse.json(await prisma.permissionPlan.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' } }));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const { id, workspaceId = 'default-workspace-id', name, requestIds, identities, expected } = await req.json();
    if (!String(name ?? '').trim()) throw new RunError('Enter a name for the permission test');
    if (!Array.isArray(requestIds) || requestIds.length === 0) throw new RunError('Choose at least one request');
    const people = cleanIdentities(identities);
    const data = {
      name: String(name).trim(), requestIds: requestIds.map(String), identities: people as any,
      expected: Object.fromEntries(requestIds.map((r: string) => [r, Object.fromEntries(people.map((i) => [i.id, expected?.[r]?.[i.id] === 'allow' ? 'allow' : 'deny']))])),
    };
    const saved = id ? await prisma.permissionPlan.update({ where: { id }, data }) : await prisma.permissionPlan.create({ data: { ...data, workspaceId } });
    return NextResponse.json(saved, { status: id ? 200 : 201 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(req: Request) {
  try {
    const id = new URL(req.url).searchParams.get('id');
    if (!id) throw new RunError('Permission test id is required');
    await prisma.permissionPlan.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
