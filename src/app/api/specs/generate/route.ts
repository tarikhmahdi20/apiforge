import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { importCollectionIntoDb } from '@/lib/collection-importer';
import { RunError } from '@/lib/errors';
import { prisma } from '@/lib/prisma';
import { generateTests, toCollection } from '@/lib/testing/openapi-tests';

/** With `preview` only the list of tests is returned; otherwise they are stored as a new collection. */
export async function POST(req: Request) {
  try {
    const { specId, kinds, operations, preview, name } = await req.json();
    const spec = await prisma.apiSpec.findUnique({ where: { id: String(specId ?? '') } });
    if (!spec) throw new RunError('Specification not found', 404);
    const generated = generateTests(spec.document, { kinds, operations });
    if (preview) return NextResponse.json({ cases: generated.cases.map((c) => ({ operation: c.operation, kind: c.kind, name: c.name, method: c.method })), variables: generated.variables, notes: generated.notes });
    if (!generated.cases.length) throw new RunError('This selection produces no tests');
    const result = await importCollectionIntoDb({ workspaceId: spec.workspaceId, format: 'apiforge', data: toCollection(String(name || `${spec.name} ${spec.version} tests`).trim(), generated) });
    return NextResponse.json({ collectionId: result.collection?.id, collectionName: result.collection?.name, environmentId: result.createdEnvironmentId, count: result.importedCount, notes: generated.notes }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
