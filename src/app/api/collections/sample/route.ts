import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { importCollectionIntoDb } from '@/lib/collection-importer';

const ALLOWED_EXTENSIONS = new Set(['.json', '.yaml', '.yml', '.sh', '.txt']);

export async function GET() {
  try {
    const extraDir = path.join(process.cwd(), 'Extra File');
    if (!fs.existsSync(extraDir)) {
      return NextResponse.json({ samples: [] });
    }

    const files = fs
      .readdirSync(extraDir)
      .filter((f) => ALLOWED_EXTENSIONS.has(path.extname(f).toLowerCase()));

    const samples = files.map((filename) => {
      const filePath = path.join(extraDir, filename);
      const stat = fs.statSync(filePath);
      return {
        filename,
        sizeBytes: stat.size,
      };
    });

    return NextResponse.json({ samples });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const { filename, workspaceId = 'default-workspace-id' } = await req.json();
    if (!filename || typeof filename !== 'string') {
      return NextResponse.json({ error: 'Filename is required' }, { status: 400 });
    }

    // Strict basename sanitization to prevent path traversal
    const safeBasename = path.basename(filename);
    const ext = path.extname(safeBasename).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return NextResponse.json({ error: 'Unsupported sample file extension' }, { status: 400 });
    }

    const extraDir = path.resolve(process.cwd(), 'Extra File');
    const filePath = path.resolve(extraDir, safeBasename);

    if (!filePath.startsWith(extraDir) || !fs.existsSync(filePath)) {
      return NextResponse.json({ error: `Sample file '${safeBasename}' not found` }, { status: 404 });
    }

    const content = fs.readFileSync(filePath, 'utf-8');
    const result = await importCollectionIntoDb({
      data: content,
      format: 'auto',
      workspaceId,
    });

    return NextResponse.json({
      success: true,
      importedCount: result.importedCount,
      foldersCount: result.foldersCount,
      detectedFormat: result.detectedFormat,
      createdEnvironmentId: result.createdEnvironmentId,
      variablesCount: result.variablesCount,
      collection: result.collection,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
