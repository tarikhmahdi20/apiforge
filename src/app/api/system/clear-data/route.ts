import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { prisma } from '@/lib/prisma';

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { reseed = false, workspaceId = 'default-workspace-id' } = body;

    // Scoped to one workspace, and atomic so a failure cannot leave it half-deleted.
    await prisma.$transaction([
      prisma.testResult.deleteMany({ where: { testRun: { workspaceId } } }),
      prisma.testRun.deleteMany({ where: { workspaceId } }),
      prisma.comparisonRun.deleteMany({ where: { workspaceId } }),
      prisma.curlComparison.deleteMany({ where: { workspaceId } }),
      prisma.auditLog.deleteMany({ where: { workspaceId } }),
      prisma.apiRequest.deleteMany({ where: { collection: { workspaceId } } }),
      prisma.collectionFolder.deleteMany({ where: { collection: { workspaceId } } }),
      prisma.testSuite.deleteMany({ where: { workspaceId } }),
      prisma.environmentVariable.deleteMany({ where: { environment: { workspaceId } } }),
      prisma.collection.deleteMany({ where: { workspaceId } }),
      prisma.environment.deleteMany({ where: { workspaceId } }),
      prisma.mockEndpoint.deleteMany({ where: { workspaceId } }),
      prisma.requestHistory.deleteMany({ where: { workspaceId } }),
      prisma.apiSpec.deleteMany({ where: { workspaceId } }),
    ]);

    await prisma.workspace.upsert({
      where: { id: workspaceId },
      update: {},
      create: {
        id: workspaceId,
        name: 'Main Workspace',
        description: 'Enterprise API Testing & Parity Studio Workspace',
        isDefault: workspaceId === 'default-workspace-id',
      },
    });

    if (reseed) {
      await prisma.environment.create({
        data: {
          workspaceId,
          name: 'Local Mock Environment (Default)',
          isDefault: true,
          isProduction: false,
          variables: {
            create: [
              { key: 'baseUrl', value: 'http://localhost:3000/api/mock', enabled: true },
              { key: 'apiVersion', value: 'v1', enabled: true },
              { key: 'token', value: 'demo_bearer_token_2026', isSecret: true, enabled: true },
            ],
          },
        },
      });

      await prisma.mockEndpoint.createMany({
        data: [
          {
            workspaceId,
            name: 'List Users (v1)',
            path: '/v1/users',
            method: 'GET',
            statusCode: 200,
            responseBody: JSON.stringify(
              {
                status: 'ok',
                version: '1.0',
                users: [
                  { id: 'usr_101', name: 'Alex Morgan', role: 'engineer' },
                  { id: 'usr_102', name: 'Jordan Lee', role: 'qa_lead' },
                ],
              },
              null,
              2
            ),
            enabled: true,
          },
          {
            workspaceId,
            name: 'Get User By ID (Dynamic)',
            path: '/v1/users/:id',
            method: 'GET',
            statusCode: 200,
            responseBody: JSON.stringify(
              {
                status: 'ok',
                user: {
                  id: '{{params.id}}',
                  name: 'Sample User',
                  traceId: '{{$uuid}}',
                },
              },
              null,
              2
            ),
            enabled: true,
          },
        ],
      });

      const starterCol = await prisma.collection.create({
        data: {
          workspaceId,
          name: 'Quickstart Sample API Collection',
          description: 'Clean starter endpoints pointing to the local APIForge Mock Server',
          tags: ['Starter', 'Sample'],
        },
      });

      const usersFolder = await prisma.collectionFolder.create({
        data: {
          collectionId: starterCol.id,
          name: 'Users Service',
          order: 1,
        },
      });

      await prisma.apiRequest.createMany({
        data: [
          {
            collectionId: starterCol.id,
            folderId: usersFolder.id,
            name: 'List All Users',
            method: 'GET',
            url: '{{baseUrl}}/{{apiVersion}}/users',
            headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
            bodyType: 'none',
            body: '',
            assertions: [{ type: 'status', operator: 'equals', expected: '200' }],
            order: 1,
          },
          {
            collectionId: starterCol.id,
            folderId: usersFolder.id,
            name: 'Get Single User by ID',
            method: 'GET',
            url: '{{baseUrl}}/{{apiVersion}}/users/usr_101',
            headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
            bodyType: 'none',
            body: '',
            assertions: [{ type: 'status', operator: 'equals', expected: '200' }],
            order: 2,
          },
        ],
      });
    }

    await prisma.auditLog.create({
      data: {
        workspaceId,
        action: reseed ? 'RESET_AND_RESEED_WORKSPACE' : 'CLEAR_WORKSPACE_DATA',
        target: workspaceId,
        details: { reseed },
      },
    });

    return NextResponse.json({
      success: true,
      message: reseed
        ? 'Workspace data cleared and clean starter collection & mocks seeded!'
        : 'All collections, test runs, comparison runs, and history in this workspace have been cleared.',
    });
  } catch (error) {
    return errorResponse(error, 'Failed to clear data');
  }
}
