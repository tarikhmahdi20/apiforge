import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { errorResponse } from '@/lib/api-response';
import { parseEnvironment } from '@/lib/importers';
import { RunError } from '@/lib/run-service';

/** Creates an environment from Postman environment JSON, flat JSON, or a .env file. */
export async function POST(req: Request) {
  try {
    const { workspaceId = 'default-workspace-id', content, name } = await req.json();
    let parsed;
    try {
      parsed = parseEnvironment(String(content ?? ''));
    } catch (err: any) {
      throw new RunError(err.message);
    }
    const env = await prisma.environment.create({
      data: { workspaceId, name: String(name || parsed.name).trim(), variables: { create: parsed.variables } },
      include: { variables: true },
    });
    return NextResponse.json(env, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
