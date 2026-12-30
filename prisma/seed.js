const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  console.log('Seeding APIForge database...');

  // Create Default Workspace
  const workspace = await prisma.workspace.upsert({
    where: { id: 'default-workspace-id' },
    update: {},
    create: {
      id: 'default-workspace-id',
      name: 'Main Workspace',
      description: 'Primary workspace for APIForge API Testing and Comparison',
      isDefault: true,
    },
  });

  // Sample data is added once, so running the seed again cannot duplicate it.
  if (await prisma.collection.count({ where: { workspaceId: workspace.id } })) {
    console.log('The default workspace already has collections. Nothing was added.');
    return;
  }

  // Create Default User
  await prisma.user.upsert({
    where: { email: 'admin@apiforge.io' },
    update: {},
    create: {
      name: 'QA Admin',
      email: 'admin@apiforge.io',
      role: 'ADMIN',
    },
  });

  // Create Environments
  const devEnv = await prisma.environment.create({
    data: {
      workspaceId: workspace.id,
      name: 'Development',
      isProduction: false,
      isDefault: true,
      variables: {
        create: [
          { key: 'baseUrl', value: 'http://localhost:3000/api/mock', isSecret: false, enabled: true },
          { key: 'apiKey', value: 'dev-secret-key-123', isSecret: true, enabled: true },
          { key: 'version', value: 'v1', isSecret: false, enabled: true },
        ],
      },
    },
  });

  const prodEnv = await prisma.environment.create({
    data: {
      workspaceId: workspace.id,
      name: 'Production',
      isProduction: true,
      isDefault: false,
      variables: {
        create: [
          { key: 'baseUrl', value: 'https://api.apiforge.io/v1', isSecret: false, enabled: true },
          { key: 'apiKey', value: 'prod-live-key-999', isSecret: true, enabled: true },
          { key: 'version', value: 'v1', isSecret: false, enabled: true },
        ],
      },
    },
  });

  // Create Baseline Collection (Users & Auth API v1)
  const collectionV1 = await prisma.collection.create({
    data: {
      workspaceId: workspace.id,
      name: 'E-Commerce User Service API v1',
      description: 'Legacy User Management & Authentication Endpoints',
      tags: ['Users', 'Auth', 'v1'],
    },
  });

  // Create Target Collection (Users & Auth API v2)
  const collectionV2 = await prisma.collection.create({
    data: {
      workspaceId: workspace.id,
      name: 'E-Commerce User Service API v2',
      description: 'Upgraded User Management & OAuth Endpoints',
      tags: ['Users', 'Auth', 'v2', 'Refactored'],
    },
  });

  // Add Requests to Collection V1
  const reqV1_1 = await prisma.apiRequest.create({
    data: {
      collectionId: collectionV1.id,
      name: 'Get All Users',
      method: 'GET',
      url: '{{baseUrl}}/users',
      headers: [
        { key: 'Accept', value: 'application/json', enabled: true },
        { key: 'X-API-Key', value: '{{apiKey}}', enabled: true },
      ],
      queryParams: [{ key: 'limit', value: '10', enabled: true }],
      assertions: [
        { type: 'status', operator: 'equals', expected: '200' },
        { type: 'responseTime', operator: 'lessThan', expected: '500' },
      ],
      order: 1,
    },
  });

  const reqV1_2 = await prisma.apiRequest.create({
    data: {
      collectionId: collectionV1.id,
      name: 'Get User By ID',
      method: 'GET',
      url: '{{baseUrl}}/users/101',
      headers: [{ key: 'Authorization', value: 'Bearer {{apiKey}}', enabled: true }],
      assertions: [
        { type: 'status', operator: 'equals', expected: '200' },
        { type: 'jsonpath', target: '$.data.id', operator: 'equals', expected: '101' },
      ],
      order: 2,
    },
  });

  const reqV1_3 = await prisma.apiRequest.create({
    data: {
      collectionId: collectionV1.id,
      name: 'Create User',
      method: 'POST',
      url: '{{baseUrl}}/users',
      bodyType: 'json',
      body: JSON.stringify({ name: 'Alex Johnson', email: 'alex@example.com', role: 'developer' }, null, 2),
      headers: [{ key: 'Content-Type', value: 'application/json', enabled: true }],
      assertions: [{ type: 'status', operator: 'equals', expected: '201' }],
      order: 3,
    },
  });

  // Add Requests to Collection V2 (With deliberate response/field changes for testing comparison)
  await prisma.apiRequest.create({
    data: {
      collectionId: collectionV2.id,
      name: 'Get All Users',
      method: 'GET',
      url: '{{baseUrl}}/users',
      headers: [
        { key: 'Accept', value: 'application/json', enabled: true },
        { key: 'X-API-Key', value: '{{apiKey}}', enabled: true },
      ],
      queryParams: [{ key: 'limit', value: '10', enabled: true }],
      assertions: [{ type: 'status', operator: 'equals', expected: '200' }],
      order: 1,
    },
  });

  await prisma.apiRequest.create({
    data: {
      collectionId: collectionV2.id,
      name: 'Get User By ID',
      method: 'GET',
      url: '{{baseUrl}}/users/101',
      headers: [{ key: 'Authorization', value: 'Bearer {{apiKey}}', enabled: true }],
      assertions: [{ type: 'status', operator: 'equals', expected: '200' }],
      order: 2,
    },
  });

  await prisma.apiRequest.create({
    data: {
      collectionId: collectionV2.id,
      name: 'Create User',
      method: 'POST',
      url: '{{baseUrl}}/users',
      bodyType: 'json',
      body: JSON.stringify({ fullName: 'Alex Johnson', userEmail: 'alex@example.com', role: 'ADMIN' }, null, 2),
      headers: [{ key: 'Content-Type', value: 'application/json', enabled: true }],
      assertions: [{ type: 'status', operator: 'equals', expected: '201' }],
      order: 3,
    },
  });

  // Create Test Suite
  const suite = await prisma.testSuite.create({
    data: {
      workspaceId: workspace.id,
      environmentId: devEnv.id,
      name: 'User Service Core Regression Suite',
      description: 'Smoke and regression tests for authentication and user profile endpoints',
      category: 'REGRESSION',
      requestIds: [reqV1_1.id, reqV1_2.id, reqV1_3.id],
    },
  });

  // Create Mock Endpoints
  await prisma.mockEndpoint.createMany({
    data: [
      {
        workspaceId: workspace.id,
        name: 'Mock Users List',
        path: '/users',
        method: 'GET',
        statusCode: 200,
        responseHeaders: { 'Content-Type': 'application/json' },
        responseBody: JSON.stringify({
          status: 'success',
          count: 2,
          data: [
            { id: 101, name: 'Alice Smith', email: 'alice@apiforge.io', role: 'admin' },
            { id: 102, name: 'Bob Jones', email: 'bob@apiforge.io', role: 'user' }
          ]
        }, null, 2),
        delayMs: 50,
      },
      {
        workspaceId: workspace.id,
        name: 'Mock Single User',
        path: '/users/101',
        method: 'GET',
        statusCode: 200,
        responseHeaders: { 'Content-Type': 'application/json' },
        responseBody: JSON.stringify({
          status: 'success',
          data: { id: 101, name: 'Alice Smith', email: 'alice@apiforge.io', role: 'admin', createdAt: '2026-01-15T10:00:00Z' }
        }, null, 2),
        delayMs: 30,
      },
      {
        workspaceId: workspace.id,
        name: 'Mock Create User Response',
        path: '/users',
        method: 'POST',
        statusCode: 201,
        responseHeaders: { 'Content-Type': 'application/json' },
        responseBody: JSON.stringify({
          status: 'created',
          message: 'User created successfully',
          id: 103
        }, null, 2),
        delayMs: 120,
      }
    ],
  });

  // Add Initial Test Run & Comparison Run for Dashboard Charts
  const run = await prisma.testRun.create({
    data: {
      workspaceId: workspace.id,
      suiteId: suite.id,
      name: 'Initial Regression Run',
      type: 'COLLECTION',
      status: 'COMPLETED',
      totalTests: 3,
      passedTests: 3,
      failedTests: 0,
      skippedTests: 0,
      passRate: 100.0,
      durationMs: 245,
      summary: { total: 3, passed: 3, failed: 0 },
    },
  });

  await prisma.testResult.createMany({
    data: [
      {
        testRunId: run.id,
        apiRequestId: reqV1_1.id,
        requestName: 'Get All Users',
        url: 'http://localhost:3000/api/mock/users',
        method: 'GET',
        statusCode: 200,
        responseTime: 45,
        responseSize: 340,
        status: 'PASSED',
        assertions: [{ type: 'status', status: 'PASSED', detail: 'Status is 200' }],
      },
      {
        testRunId: run.id,
        apiRequestId: reqV1_2.id,
        requestName: 'Get User By ID',
        url: 'http://localhost:3000/api/mock/users/101',
        method: 'GET',
        statusCode: 200,
        responseTime: 32,
        responseSize: 220,
        status: 'PASSED',
        assertions: [{ type: 'status', status: 'PASSED', detail: 'Status is 200' }],
      },
      {
        testRunId: run.id,
        apiRequestId: reqV1_3.id,
        requestName: 'Create User',
        url: 'http://localhost:3000/api/mock/users',
        method: 'POST',
        statusCode: 201,
        responseTime: 128,
        responseSize: 180,
        status: 'PASSED',
        assertions: [{ type: 'status', status: 'PASSED', detail: 'Status is 201' }],
      }
    ],
  });

  console.log('Seeding completed successfully!');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
