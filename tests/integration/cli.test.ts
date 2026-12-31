import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import { app, call, newWorkspace, target } from './helpers';

let workspaceId = '';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apiforge-cli-'));
const cli = (...args: string[]) =>
  new Promise<{ code: number; out: string }>((resolve) =>
    execFile(process.execPath, ['bin/apiforge.mjs', ...args, '--url', app, '--workspace', workspaceId], (err, stdout, stderr) => resolve({ code: err ? Number(err.code) : 0, out: stdout + stderr }))
  );
beforeAll(async () => {
  workspaceId = await newWorkspace('cli');
  const good = (await call('POST', '/api/collections', { workspaceId, name: 'Good' })).json.id;
  const bad = (await call('POST', '/api/collections', { workspaceId, name: 'Bad' })).json.id;
  await call('POST', '/api/requests', { collectionId: good, name: 'u', url: `${target}/u/{{id}}` });
  await call('POST', '/api/requests', { collectionId: bad, name: 'a <b> & "c"', url: `${target}/error` });
});

it('passes, with a CSV data file', async () => {
  const file = path.join(dir, 'd.csv');
  fs.writeFileSync(file, '\uFEFFid\n1\n"2"\n');
  const res = await cli('run', '--collection', 'Good', '--data', file);
  expect(res.out).toContain('2 passed, 0 failed');
  expect(res.code).toBe(0);
});
it('exits 1 on failure and writes escaped JUnit XML', async () => {
  const file = path.join(dir, 'r.xml');
  expect((await cli('run', '--collection', 'Bad', '--junit', file)).code).toBe(1);
  expect(fs.readFileSync(file, 'utf8')).toMatch(/failures="1"[\s\S]*a &lt;b&gt; &amp; &quot;c&quot;[\s\S]*<failure/);
});
it('exits 2 when it cannot run', async () => {
  expect(await cli('run', '--collection', 'Nope')).toMatchObject({ code: 2, out: expect.stringContaining('Available: ') });
  expect((await cli('run')).code).toBe(2);
});
it('lists items', async () => expect((await cli('list')).out).toMatch(/Collections[\s\S]*Good/));
it('runs one folder with variables', async () => {
  const collectionId = (await call('POST', '/api/collections', { workspaceId, name: 'Foldered' })).json.id;
  const folderId = (await call('POST', '/api/collections/folders', { collectionId, name: 'Inner' })).json.id;
  await call('POST', '/api/requests', { collectionId, name: 'outer', url: `${target}/error` });
  await call('POST', '/api/requests', { collectionId, folderId, name: 'inner', url: `${target}/echo?a={{a}}`, assertions: [{ type: 'jsonpath', path: '$.query.a', operator: 'equals', expected: 'x=y' }] });
  expect(await cli('run', '--collection', 'Foldered', '--folder', 'Inner', '--var', 'a=x=y', '--timeout', '5000')).toMatchObject({ code: 0, out: expect.stringContaining('1 passed, 0 failed') });
  expect((await cli('run', '--collection', 'Foldered', '--folder', 'Nope')).code).toBe(2);
  expect((await cli('run', '--collection', 'Foldered', '--var', 'broken')).code).toBe(2);
});
it('serves tools over MCP and never offers a production override', async () => {
  const environment = (await call('POST', '/api/environments', { workspaceId, name: 'Live', isProduction: true })).json.id;
  const danger = (await call('POST', '/api/collections', { workspaceId, name: 'Danger' })).json.id;
  await call('POST', '/api/requests', { collectionId: danger, name: 'd', method: 'DELETE', url: `${target}/x` });
  const tool = (id: number, name: string, args: object = {}) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
  const messages = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }, { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' }, tool(3, 'run_tests', { collection: 'Bad' }), tool(4, 'run_tests', { collection: 'Danger', environment }), tool(5, 'nope'), tool(6, 'get_run', { run: 'x' }), { jsonrpc: '2.0', id: 7, method: 'nope' },
  ];
  const out = await new Promise<string>((resolve) => {
    const child = execFile(process.execPath, ['bin/apiforge.mjs', 'mcp', '--url', app, '--workspace', workspaceId], (_e, stdout) => resolve(stdout));
    child.stdin!.end(messages.map((m) => JSON.stringify(m)).join('\n') + '\n{broken\n');
  });
  const replies = Object.fromEntries(out.trim().split('\n').map((line) => JSON.parse(line)).map((m) => [String(m.id), m]));
  expect(Object.keys(replies).sort()).toEqual(['1', '2', '3', '4', '5', '6', '7', 'null']);
  expect(replies[1].result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'apiforge' } });
  expect(JSON.stringify(replies[2].result.tools)).not.toMatch(/confirmProduction|confirm-production/);
  expect(JSON.parse(replies[3].result.content[0].text)).toMatchObject({ status: 'FAILED', failed: 1, steps: [{ statusCode: 500, reasons: expect.any(Array) }] });
  expect(replies[4].result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('production') }] });
  expect(replies[5].error.code).toBe(-32602);
  expect(replies[6].result.isError).toBe(true);
  expect(replies[7].error.code).toBe(-32601);
});
