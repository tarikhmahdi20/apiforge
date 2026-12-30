import { PrismaClient } from '@prisma/client';
import { decryptAuth, decryptRows, decryptSecret, encryptAuth, encryptRows, encryptSecret } from './security/secrets';

const encryptValue = (row: any) => (typeof row?.value === 'string' ? { ...row, value: encryptSecret(row.value) } : row);
const encryptRequest = (row: any) => ({
  ...row,
  ...(row?.auth !== undefined && { auth: encryptAuth(row.auth) }),
  ...(row?.headers !== undefined && { headers: encryptRows(row.headers) }),
  ...(row?.queryParams !== undefined && { queryParams: encryptRows(row.queryParams) }),
});
const each = (data: any, fn: (row: any) => any) => (Array.isArray(data) ? data.map(fn) : fn(data));

/**
 * Encryption at rest lives here so no route can forget it: environment variable values and request
 * credentials are encrypted on write and decrypted on read, including nested reads.
 */
function createClient() {
  const base = new PrismaClient({ log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'] });
  return base.$extends({
    result: {
      environmentVariable: { value: { needs: { value: true }, compute: (row) => decryptSecret(row.value) } },
      apiRequest: {
        auth: { needs: { auth: true }, compute: (row) => decryptAuth(row.auth) },
        headers: { needs: { headers: true }, compute: (row) => decryptRows(row.headers) },
        queryParams: { needs: { queryParams: true }, compute: (row) => decryptRows(row.queryParams) },
      },
    },
    query: {
      environmentVariable: {
        create: ({ args, query }) => query({ ...args, data: encryptValue(args.data) }),
        createMany: ({ args, query }) => query({ ...args, data: each(args.data, encryptValue) }),
        update: ({ args, query }) => query({ ...args, data: encryptValue(args.data) }),
      },
      environment: {
        create: ({ args, query }) => {
          const rows = args.data.variables?.create;
          if (!rows) return query(args);
          return query({ ...args, data: { ...args.data, variables: { ...args.data.variables, create: each(rows, encryptValue) } } as any });
        },
      },
      apiRequest: {
        create: ({ args, query }) => query({ ...args, data: encryptRequest(args.data) }),
        createMany: ({ args, query }) => query({ ...args, data: each(args.data, encryptRequest) }),
        update: ({ args, query }) => query({ ...args, data: encryptRequest(args.data) }),
      },
    },
  });
}

const globalForPrisma = globalThis as unknown as { prisma?: ReturnType<typeof createClient> };
export const prisma = globalForPrisma.prisma ?? createClient();
if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
