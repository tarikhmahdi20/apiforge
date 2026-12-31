import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { prisma } from '@/lib/prisma';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const q = (searchParams.get('q') || '').trim();
    const workspaceId = searchParams.get('workspaceId') || 'default-workspace-id';

    if (!q) {
      return NextResponse.json({
        collections: [],
        requests: [],
        environments: [],
        suites: [],
        mocks: [],
      });
    }

    const [collections, requests, environments, suites, mocks] = await Promise.all([
      prisma.collection.findMany({
        where: {
          workspaceId,
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { description: { contains: q, mode: 'insensitive' } },
          ],
        },
        take: 8,
        select: { id: true, name: true, description: true },
      }),
      prisma.apiRequest.findMany({
        where: {
          collection: { workspaceId },
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { url: { contains: q, mode: 'insensitive' } },
            { method: { contains: q, mode: 'insensitive' } },
          ],
        },
        take: 15,
        select: { id: true, name: true, method: true, url: true, collectionId: true, collection: { select: { id: true, name: true } } },
      }),
      prisma.environment.findMany({
        where: {
          workspaceId,
          name: { contains: q, mode: 'insensitive' },
        },
        take: 6,
        select: { id: true, name: true, isProduction: true },
      }),
      prisma.testSuite.findMany({
        where: {
          workspaceId,
          name: { contains: q, mode: 'insensitive' },
        },
        take: 6,
        select: { id: true, name: true, category: true },
      }),
      prisma.mockEndpoint.findMany({
        where: {
          workspaceId,
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { path: { contains: q, mode: 'insensitive' } },
          ],
        },
        take: 6,
        select: { id: true, name: true, method: true, path: true },
      }),
    ]);

    return NextResponse.json({
      collections,
      requests,
      environments,
      suites,
      mocks,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

