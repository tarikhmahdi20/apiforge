import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { forViewer } from '@/lib/security/roles';
import { prisma } from '@/lib/prisma';
import { authAfterCurlEdit, parseCurlCommand } from '@/lib/curl-parser';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'ID is required' }, { status: 400 });
    }
    const request = await prisma.apiRequest.findUnique({
      where: { id },
      include: { collection: true, folder: true },
    });
    if (!request) {
      return NextResponse.json({ error: 'Request not found' }, { status: 404 });
    }
    return NextResponse.json(forViewer(req, request));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    let {
      collectionId,
      folderId,
      name,
      method = 'GET',
      url,
      headers = [],
      queryParams = [],
      bodyType = 'none',
      body: reqBody = '',
      auth = {},
      preScript = '',
      postScript = '',
      assertions = [],
      settings = {},
      order,
      curl,
    } = body;

    // Support creating an endpoint directly from a raw cURL command string!
    if (curl && typeof curl === 'string' && curl.trim()) {
      const parsed = parseCurlCommand(curl);
      method = parsed.method || method;
      url = parsed.url || url;
      headers = parsed.headers || headers;
      queryParams = parsed.queryParams || queryParams;
      bodyType = parsed.bodyType || bodyType;
      reqBody = parsed.body ?? reqBody;
      auth = parsed.auth || auth;
      if (!name) name = parsed.name;
    }

    if (!collectionId || !url) {
      return NextResponse.json({ error: 'Collection ID and URL are required' }, { status: 400 });
    }

    const col = await prisma.collection.findUnique({ where: { id: collectionId } });
    if (!col) {
      return NextResponse.json({ error: 'Collection not found' }, { status: 404 });
    }

    const count = await prisma.apiRequest.count({ where: { collectionId } });

    const newRequest = await prisma.apiRequest.create({
      data: {
        collectionId,
        folderId: folderId || null,
        name: name || `${String(method).toUpperCase()} ${url}`,
        method: String(method).toUpperCase(),
        url,
        headers,
        queryParams,
        bodyType,
        body: typeof reqBody === 'string' ? reqBody : JSON.stringify(reqBody ?? ''),
        auth,
        preScript: preScript || '',
        postScript: postScript || '',
        assertions,
        settings,
        order: order ?? count + 1,
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId: col.workspaceId,
        action: 'CREATE_ENDPOINT',
        target: `${newRequest.method} ${newRequest.name}`,
        details: { requestId: newRequest.id, collectionId },
      },
    });

    return NextResponse.json(newRequest, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(req: Request) {
  try {
    const body = await req.json();
    let {
      id,
      folderId,
      name,
      method,
      url,
      headers,
      queryParams,
      bodyType,
      body: reqBody,
      auth,
      preScript,
      postScript,
      assertions,
      settings,
      order,
      curl,
    } = body;

    if (!id) {
      return NextResponse.json({ error: 'Request ID is required for update' }, { status: 400 });
    }

    // Support updating an endpoint directly by saving an edited cURL command!
    if (curl && typeof curl === 'string' && curl.trim()) {
      const parsed = parseCurlCommand(curl);
      if (parsed.url) {
        method = parsed.method;
        url = parsed.url;
        headers = parsed.headers;
        queryParams = parsed.queryParams;
        bodyType = parsed.bodyType;
        reqBody = parsed.body;
        auth = authAfterCurlEdit(parsed, (await prisma.apiRequest.findUnique({ where: { id }, select: { auth: true } }))?.auth);
      }
    }

    const updated = await prisma.apiRequest.update({
      where: { id },
      data: {
        ...(folderId !== undefined && { folderId: folderId || null }),
        ...(name !== undefined && { name }),
        ...(method !== undefined && { method: String(method).toUpperCase() }),
        ...(url !== undefined && { url }),
        ...(headers !== undefined && { headers }),
        ...(queryParams !== undefined && { queryParams }),
        ...(bodyType !== undefined && { bodyType }),
        ...(reqBody !== undefined && {
          body: typeof reqBody === 'string' ? reqBody : JSON.stringify(reqBody ?? ''),
        }),
        ...(auth !== undefined && { auth }),
        ...(preScript !== undefined && { preScript }),
        ...(postScript !== undefined && { postScript }),
        ...(assertions !== undefined && { assertions }),
        ...(settings !== undefined && { settings }),
        ...(order !== undefined && { order: Number(order) }),
      },
      include: { collection: true },
    });

    if (updated.collection) {
      await prisma.auditLog.create({
        data: {
          workspaceId: updated.collection.workspaceId,
          action: 'UPDATE_ENDPOINT',
          target: `${updated.method} ${updated.name}`,
          details: { requestId: updated.id, collectionId: updated.collectionId, viaCurl: Boolean(curl) },
        },
      });
    }

    return NextResponse.json(updated);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'Request ID is required' }, { status: 400 });
    }

    const existing = await prisma.apiRequest.findUnique({
      where: { id },
      include: { collection: true },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Request not found' }, { status: 404 });
    }

    await prisma.apiRequest.delete({ where: { id } });

    if (existing.collection) {
      await prisma.auditLog.create({
        data: {
          workspaceId: existing.collection.workspaceId,
          action: 'DELETE_ENDPOINT',
          target: `${existing.method} ${existing.name}`,
          details: { requestId: id, collectionId: existing.collectionId },
        },
      });
    }

    return NextResponse.json({ success: true, id });
  } catch (error) {
    return errorResponse(error);
  }
}
