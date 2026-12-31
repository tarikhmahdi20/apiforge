import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { USER_HEADER } from '@/lib/security/roles';

const databaseUrl = inject('databaseUrl');
const db = new PrismaClient({ datasourceUrl: databaseUrl });
const env = { ...process.env, DATABASE_URL: databaseUrl, APIFORGE_USERS: 'on', APIFORGE_ACCESS_TOKEN: 'shared-token-1', APIFORGE_ALLOWED_HOSTS: '', APIFORGE_ENCRYPTION_KEY: '11'.repeat(32), APIFORGE_SCHEDULER: 'off', NODE_ENV: 'production' as const };
const names = { admin: `A ${Date.now()}`, tester: `Tëster ${Date.now()}`, viewer: `V ${Date.now()}` };
const tokens: Record<string, string> = {};
const users = (...args: string[]) => execFileSync(process.execPath, ['scripts/users.mjs', ...args], { env, encoding: 'utf8' });
const tokenIn = (out: string) => /afu_[\w-]+/.exec(out)![0];
let base = '';
let server: ChildProcess;

const as = async (token: string | null, method: string, path: string, body?: object, headers: Record<string, string> = {}) => {
  const res = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, text, json: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : null, headers: res.headers };
};

beforeAll(async () => {
  for (const [role, name] of Object.entries(names)) tokens[role] = tokenIn(users('add', name, role));
  const probe = http.createServer();
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
  const { port } = probe.address() as AddressInfo;
  await new Promise((r) => probe.close(r));
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port)], { env, stdio: 'ignore' });
  for (let i = 0; i < 120 && !(await fetch(base).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 250));
});
afterAll(async () => {
  server?.kill();
  await db.user.deleteMany({ where: { name: { in: Object.values(names) } } });
  await db.$disconnect();
});

it('lets nobody in without a valid token and stores only its hash', async () => {
  for (const token of [null, 'afu_wrong', '']) expect((await as(token, 'GET', '/api/collections')).status).toBe(401);
  expect((await as(null, 'GET', '/collections')).headers.get('www-authenticate')).toContain('Basic');
  expect((await as('shared-token-1', 'GET', '/api/collections')).status).toBe(200);
  expect((await as(null, 'GET', '/api/collections', undefined, { authorization: `Basic ${btoa(`x:${tokens.viewer}`)}` })).status).toBe(200);
  expect(JSON.stringify(await db.user.findMany())).not.toContain(tokens.viewer);
});

it('enforces roles and hides credentials from viewers', async () => {
  const workspaceId = (await as(tokens.admin, 'POST', '/api/workspaces', { name: 'roles' })).json.id;
  const collectionId = (await as(tokens.tester, 'POST', '/api/collections', { workspaceId, name: 'c' })).json.id;
  await as(tokens.tester, 'POST', '/api/requests', { collectionId, name: 'r', url: 'http://x.test/a', auth: { type: 'bearer', token: 'request-credential' }, headers: [{ key: 'X-Api-Key', value: 'header-credential', enabled: true }] });
  await as(tokens.tester, 'POST', '/api/environments', { workspaceId, name: 'e', variables: [{ key: 'pin', value: 'env-credential', isSecret: true }] });

  for (const path of [`/api/collections?workspaceId=${workspaceId}`, `/api/collections/${collectionId}`, `/api/environments?workspaceId=${workspaceId}`, `/api/search?workspaceId=${workspaceId}&q=r`]) {
    expect((await as(tokens.viewer, 'GET', path)).text).not.toContain('-credential');
    expect((await as(tokens.viewer, 'GET', path)).status).toBe(200);
  }
  expect((await as(tokens.tester, 'GET', `/api/collections/${collectionId}`)).text).toContain('request-credential');
  expect((await as(tokens.viewer, 'POST', '/api/execute', { url: 'http://x.test' })).status).toBe(403);
  expect((await as(tokens.viewer, 'DELETE', `/api/collections/${collectionId}`)).status).toBe(403);
  expect((await as(tokens.tester, 'POST', '/api/system/clear-data', {})).status).toBe(403);
  expect((await as(tokens.tester, 'DELETE', `/api/workspaces?id=${workspaceId}`)).status).toBe(403);
  expect((await as(tokens.tester, 'DELETE', `/api/history?clearAll=true&workspaceId=${workspaceId}`)).status).toBe(403);

  // The audit log names the real user, whatever the client claims.
  await as(tokens.tester, 'PUT', `/api/collections/${collectionId}`, { name: 'c2' }, { [USER_HEADER]: 'Somebody else' });
  const audit = await db.auditLog.findMany({ where: { workspaceId, action: 'UPDATE_COLLECTION' } });
  expect(audit.map((a) => a.user)).toEqual([names.tester]);
});

it('applies role changes, new tokens and blocks immediately', async () => {
  users('role', names.viewer, 'tester');
  expect((await as(tokens.viewer, 'GET', '/api/system/health')).json.user).toEqual({ name: names.viewer, role: 'TESTER' });
  const next = tokenIn(users('token', names.viewer));
  expect((await as(tokens.viewer, 'GET', '/api/collections')).status).toBe(401);
  expect((await as(next, 'GET', '/api/collections')).status).toBe(200);
  users('disable', names.viewer);
  expect((await as(next, 'GET', '/api/collections')).status).toBe(401);
});
