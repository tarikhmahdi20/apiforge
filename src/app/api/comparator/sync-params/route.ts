import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { prisma } from '@/lib/prisma';

function normalizePath(rawUrl: string): string {
  try {
    const isAbsolute = rawUrl.startsWith('http://') || rawUrl.startsWith('https://');
    const u = new URL(
      isAbsolute ? rawUrl : `http://internal-dummy.local${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`
    );
    return u.pathname.replace(/\/+/g, '/').replace(/\/$/, '').toLowerCase();
  } catch {
    return rawUrl
      .replace(/^https?:\/\/[^/]+/, '')
      .split('?')[0]
      .replace(/\/+/g, '/')
      .replace(/\/$/, '')
      .toLowerCase();
  }
}

function extractQueryParamsFromUrl(rawUrl: string): Array<{ key: string; value: string }> {
  try {
    const isAbsolute = rawUrl.startsWith('http://') || rawUrl.startsWith('https://');
    const u = new URL(
      isAbsolute ? rawUrl : `http://internal-dummy.local${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`
    );
    const params: Array<{ key: string; value: string }> = [];
    u.searchParams.forEach((val, key) => {
      params.push({ key, value: val });
    });
    return params;
  } catch {
    return [];
  }
}

function buildMergedUrl(rawUrl: string, paramsToAdd: Array<{ key: string; value: string }>): string {
  try {
    const isAbsolute = rawUrl.startsWith('http://') || rawUrl.startsWith('https://');
    const dummyBase = 'http://internal-dummy.local';
    const u = new URL(
      isAbsolute ? rawUrl : `${dummyBase}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`
    );

    for (const p of paramsToAdd) {
      if (p.key && !u.searchParams.has(p.key)) {
        u.searchParams.set(p.key, p.value ?? '');
      }
    }

    return isAbsolute ? u.toString() : u.pathname + u.search;
  } catch {
    const queryJoin = rawUrl.includes('?') ? '&' : '?';
    const qs = paramsToAdd
      .map((p) => `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value ?? '')}`)
      .join('&');
    return `${rawUrl}${queryJoin}${qs}`;
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const {
      sourceCollectionId,
      targetCollectionId,
      action = 'preview',
      newCollectionName,
      selectedFixes,
    } = body;

    if (!sourceCollectionId || !targetCollectionId) {
      return NextResponse.json(
        { error: 'sourceCollectionId and targetCollectionId are required' },
        { status: 400 }
      );
    }

    const source = await prisma.collection.findUnique({
      where: { id: sourceCollectionId },
      include: { requests: { orderBy: { order: 'asc' } } },
    });

    const target = await prisma.collection.findUnique({
      where: { id: targetCollectionId },
      include: {
        folders: { orderBy: { order: 'asc' } },
        requests: { orderBy: { order: 'asc' } },
      },
    });

    if (!source || !target) {
      return NextResponse.json(
        { error: 'Source or Target collection not found' },
        { status: 404 }
      );
    }

    const sourceByPath = new Map<string, any[]>();
    const sourceByName = new Map<string, any>();

    source.requests.forEach((r) => {
      const path = normalizePath(r.url);
      if (!sourceByPath.has(path)) {
        sourceByPath.set(path, []);
      }
      sourceByPath.get(path)!.push(r);
      sourceByName.set(r.name.trim().toLowerCase(), r);
    });

    const analysisItems: any[] = [];
    let totalMissingParamsCount = 0;
    let totalMissingHeadersCount = 0;

    for (const targetReq of target.requests) {
      const targetPath = normalizePath(targetReq.url);
      const targetName = targetReq.name.trim().toLowerCase();

      const candidates = sourceByPath.get(targetPath) || [];
      let matchingSourceReq: any =
        candidates.find((s) => s.method.toUpperCase() === targetReq.method.toUpperCase()) ||
        candidates[0];

      if (!matchingSourceReq) {
        matchingSourceReq = sourceByName.get(targetName);
      }

      if (!matchingSourceReq) {
        analysisItems.push({
          targetRequestId: targetReq.id,
          name: targetReq.name,
          method: targetReq.method,
          targetUrl: targetReq.url,
          matched: false,
          missingParams: [],
          missingHeaders: [],
          proposedUrl: targetReq.url,
        });
        continue;
      }

      const sourceUrlParams = extractQueryParamsFromUrl(matchingSourceReq.url);
      const sourceDbParams = Array.isArray(matchingSourceReq.queryParams)
        ? matchingSourceReq.queryParams
        : [];
      const combinedSourceParamsMap = new Map<string, string>();

      sourceUrlParams.forEach((p) => combinedSourceParamsMap.set(p.key.toLowerCase(), p.value));
      sourceDbParams.forEach((p: any) => {
        if (p?.key && !combinedSourceParamsMap.has(p.key.toLowerCase())) {
          combinedSourceParamsMap.set(p.key.toLowerCase(), p.value ?? '');
        }
      });

      const targetUrlParams = extractQueryParamsFromUrl(targetReq.url);
      const targetDbParams = Array.isArray(targetReq.queryParams) ? targetReq.queryParams : [];
      const targetParamKeys = new Set<string>();

      targetUrlParams.forEach((p) => targetParamKeys.add(p.key.toLowerCase()));
      targetDbParams.forEach((p: any) => {
        if (p?.key) targetParamKeys.add(p.key.toLowerCase());
      });

      const missingParams: Array<{ key: string; value: string }> = [];
      combinedSourceParamsMap.forEach((val, key) => {
        if (!targetParamKeys.has(key)) {
          const orig =
            sourceUrlParams.find((p) => p.key.toLowerCase() === key) ||
            sourceDbParams.find((p: any) => p?.key?.toLowerCase() === key);
          const origKey = orig ? orig.key : key;
          missingParams.push({ key: origKey, value: val });
        }
      });

      const sourceHeaders = Array.isArray(matchingSourceReq.headers)
        ? matchingSourceReq.headers
        : [];
      const targetHeaders = Array.isArray(targetReq.headers) ? targetReq.headers : [];
      const targetHeaderKeys = new Set<string>(
        targetHeaders.map((h: any) => (h?.key || '').toLowerCase())
      );

      const missingHeaders: Array<{ key: string; value: string; description?: string; enabled: boolean }> = [];
      sourceHeaders.forEach((sh: any) => {
        if (sh?.key && !targetHeaderKeys.has(sh.key.toLowerCase())) {
          const lk = sh.key.toLowerCase();
          if (lk !== 'content-length' && lk !== 'host') {
            missingHeaders.push({
              key: sh.key,
              value: sh.value ?? '',
              description: sh.description || 'Synced from Baseline',
              enabled: true,
            });
          }
        }
      });

      const proposedUrl =
        missingParams.length > 0 ? buildMergedUrl(targetReq.url, missingParams) : targetReq.url;

      totalMissingParamsCount += missingParams.length;
      totalMissingHeadersCount += missingHeaders.length;

      analysisItems.push({
        targetRequestId: targetReq.id,
        name: targetReq.name,
        method: targetReq.method,
        targetUrl: targetReq.url,
        matched: true,
        sourceRequestId: matchingSourceReq.id,
        sourceRequestName: matchingSourceReq.name,
        sourceUrl: matchingSourceReq.url,
        missingParams,
        missingHeaders,
        proposedUrl,
      });
    }

    const temporaryFixedRequests = target.requests.map((origReq) => {
      const fix = analysisItems.find((a) => a.targetRequestId === origReq.id);
      if (!fix || (fix.missingParams.length === 0 && fix.missingHeaders.length === 0)) {
        return origReq;
      }
      const curHeaders = Array.isArray(origReq.headers) ? origReq.headers : [];
      return {
        ...origReq,
        url: fix.proposedUrl,
        headers: [...curHeaders, ...fix.missingHeaders],
      };
    });

    const temporaryFixedCollection = {
      ...target,
      id: `temp-fixed-${target.id}`,
      name: `${target.name} (Fixed Params)`,
      description: `${target.description || ''} [Temporary Param-Synced Collection]`,
      isTemporary: true,
      originalCollectionId: target.id,
      requests: temporaryFixedRequests,
    };

    if (action === 'preview') {
      return NextResponse.json({
        success: true,
        sourceCollectionName: source.name,
        targetCollectionName: target.name,
        totalEndpoints: target.requests.length,
        totalMatchedEndpoints: analysisItems.filter((i) => i.matched).length,
        endpointsNeedingFix: analysisItems.filter(
          (i) => i.missingParams.length > 0 || i.missingHeaders.length > 0
        ).length,
        totalMissingParamsCount,
        totalMissingHeadersCount,
        analysis: analysisItems,
        temporaryCollection: temporaryFixedCollection,
      });
    }

    if (action === 'save_as_new') {
      const targetName =
        newCollectionName && newCollectionName.trim()
          ? newCollectionName.trim()
          : `${target.name} (Param Synced)`;

      const newCollection = await prisma.collection.create({
        data: {
          workspaceId: target.workspaceId,
          name: targetName,
          description: target.description
            ? `${target.description} (Param Synced)`
            : 'Created via APIForge Param Fixer & Sync Studio',
          tags: Array.from(new Set([...(target.tags || []), 'Param-Synced', 'Fixed'])),
          auth: target.auth ?? {},
          preScript: target.preScript,
          postScript: target.postScript,
        },
      });

      // Two-pass folder clone preserving nested `parentId` hierarchy!
      const folderMap = new Map<string, string>();
      if (Array.isArray(target.folders) && target.folders.length > 0) {
        for (const f of target.folders) {
          const newFolder = await prisma.collectionFolder.create({
            data: {
              collectionId: newCollection.id,
              name: f.name,
              order: f.order,
              auth: f.auth ?? {},
              preScript: f.preScript,
              postScript: f.postScript,
            },
          });
          folderMap.set(f.id, newFolder.id);
        }
        // Second pass: wire parentId links
        for (const f of target.folders) {
          if (f.parentId && folderMap.has(f.id) && folderMap.has(f.parentId)) {
            await prisma.collectionFolder.update({
              where: { id: folderMap.get(f.id)! },
              data: { parentId: folderMap.get(f.parentId)! },
            });
          }
        }
      }

      const fixesToApply =
        Array.isArray(selectedFixes) && selectedFixes.length > 0
          ? analysisItems.filter((item) => selectedFixes.includes(item.targetRequestId))
          : analysisItems.filter(
              (item) => item.missingParams.length > 0 || item.missingHeaders.length > 0
            );

      const fixMap = new Map<string, any>(fixesToApply.map((f) => [f.targetRequestId, f]));

      let updatedCount = 0;
      for (const origReq of target.requests) {
        const fix = fixMap.get(origReq.id);
        const finalUrl = fix ? fix.proposedUrl : origReq.url;
        const currentHeaders = Array.isArray(origReq.headers) ? origReq.headers : [];
        const finalHeaders =
          fix && fix.missingHeaders.length > 0
            ? [...currentHeaders, ...fix.missingHeaders]
            : currentHeaders;

        if (fix && (fix.missingParams.length > 0 || fix.missingHeaders.length > 0)) {
          updatedCount++;
        }

        await prisma.apiRequest.create({
          data: {
            collectionId: newCollection.id,
            folderId: origReq.folderId ? folderMap.get(origReq.folderId) || null : null,
            name: origReq.name,
            method: origReq.method,
            url: finalUrl,
            headers: finalHeaders,
            queryParams: origReq.queryParams || [],
            bodyType: origReq.bodyType || 'none',
            body: origReq.body || '',
            auth: origReq.auth || {},
            preScript: origReq.preScript || '',
            postScript: origReq.postScript || '',
            assertions: origReq.assertions || [],
            settings: origReq.settings || {},
            order: origReq.order,
          },
        });
      }

      await prisma.auditLog.create({
        data: {
          workspaceId: target.workspaceId,
          action: 'PARAM_SYNC_COLLECTION',
          target: targetName,
          details: { newCollectionId: newCollection.id, updatedCount },
        },
      });

      const fullNewCollection = await prisma.collection.findUnique({
        where: { id: newCollection.id },
        include: {
          folders: { orderBy: { order: 'asc' } },
          requests: { orderBy: { order: 'asc' } },
        },
      });

      return NextResponse.json({
        success: true,
        message: `Successfully created new collection "${targetName}" with ${updatedCount} fixed endpoints! Existing collections remain untouched.`,
        newCollection: fullNewCollection,
        updatedCount,
      });
    }

    return NextResponse.json({ error: 'Invalid action specified' }, { status: 400 });
  } catch (error) {
    return errorResponse(error, 'Internal Server Error');
  }
}
