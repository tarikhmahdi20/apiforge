// One-off: encrypts variable values and request credentials written before encryption existed.
// Safe to run repeatedly; rows that are already encrypted are skipped.
import fs from 'fs';
import { PrismaClient } from '@prisma/client';
import { encryptAuth, encryptRows, encryptSecret, isEncrypted } from '../src/lib/security/secrets.ts';

if (!process.env.DATABASE_URL && fs.existsSync('.env')) process.loadEnvFile('.env');
const prisma = new PrismaClient();
let variables = 0;
let requests = 0;
for (const row of await prisma.environmentVariable.findMany()) {
  if (!row.value || isEncrypted(row.value)) continue;
  await prisma.environmentVariable.update({ where: { id: row.id }, data: { value: encryptSecret(row.value) } });
  variables++;
}
for (const row of await prisma.apiRequest.findMany({ select: { id: true, auth: true, headers: true, queryParams: true } })) {
  const { id, ...before } = row;
  const data = { auth: encryptAuth(row.auth), headers: encryptRows(row.headers), queryParams: encryptRows(row.queryParams) };
  if (JSON.stringify(data) === JSON.stringify(before)) continue;
  await prisma.apiRequest.update({ where: { id }, data });
  requests++;
}
console.log(`Encrypted ${variables} variable(s) and credentials on ${requests} request(s).`);
await prisma.$disconnect();
