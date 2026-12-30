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
