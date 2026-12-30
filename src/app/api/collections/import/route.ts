import { NextResponse } from 'next/server';
import { importCollectionIntoDb, ImportFormat } from '@/lib/collection-importer';

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const {
      format = 'auto',
      content,
      data,
      workspaceId = 'default-workspace-id',
      targetCollectionId = null,
      targetFolderId = null,
      collectionNameOverride,
      createEnvironmentFromVariables = true,
    } = body;

    const payload = content !== undefined ? content : data;
    if (!payload) {
      return NextResponse.json({ error: 'Import content is required' }, { status: 400 });
    }

    const result = await importCollectionIntoDb({
      data: payload,
      format: (format as ImportFormat) || 'auto',
      workspaceId,
      targetCollectionId,
      targetFolderId,
      collectionNameOverride,
      createEnvironmentFromVariables,
    });

    return NextResponse.json({
      success: true,
      detectedFormat: result.detectedFormat,
      importedCount: result.importedCount,
      foldersCount: result.foldersCount,
      createdEnvironmentId: result.createdEnvironmentId,
      variablesCount: result.variablesCount,
      warnings: result.warnings,
      collection: result.collection,
    });
  } catch (error: any) {
    console.error('Import error:', error);
    return NextResponse.json({ error: error.message || 'Import failed' }, { status: 400 });
  }
}
