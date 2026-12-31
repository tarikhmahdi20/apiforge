import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { WebSocketServer } from 'ws';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    appUrl: string;
    targetUrl: string;
    databaseUrl: string;
  }
}

const root = process.cwd();
const listen = (server: http.Server) =>
  new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));

/** Newest modification time under a directory, to detect a stale build. */
function newest(dir: string): number {
  return Math.max(0, ...fs.readdirSync(dir, { withFileTypes: true }).map((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? newest(full) : fs.statSync(full).mtimeMs;
  }));
}

/** A stand-in third-party API for the app to call. */
function targetServer() {
  let flaky = 0;
  const attempts = new Map<string, number>();
  const webhooks = new Map<string, unknown[]>();
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://target');
      const json = (status: number, body: unknown, headers: http.OutgoingHttpHeaders = {}) => {
        res.writeHead(status, { 'content-type': 'application/json', ...headers });
        res.end(JSON.stringify(body));
      };
      if (url.pathname === '/login') return json(200, { access_token: 'secret-token-value-123456' });
      if (url.pathname === '/me') return json(req.headers.authorization === 'Bearer secret-token-value-123456' ? 200 : 401, { ok: true });
      if (url.pathname === '/error') return json(500, { error: 'boom' });
      if (url.pathname === '/flaky') return json(++flaky % 2 ? 200 : 500, {});
      if (url.pathname === '/value') return json(200, { price: Number(url.searchParams.get('v')) });
      if (url.pathname === '/status/404') return json(404, {});
      if (url.pathname.startsWith('/webhook/')) {
        const received = webhooks.get(url.pathname) ?? [];
        if (req.method === 'POST') webhooks.set(url.pathname, [...received, JSON.parse(Buffer.concat(chunks).toString())]);
        return json(200, received);
      }
      if (url.pathname === '/redirect') return json(302, {}, { location: url.searchParams.get('to')! });
      if (url.pathname === '/session/login') return json(302, {}, { location: '/session/me', 'set-cookie': ['sid=abc123; Path=/session; HttpOnly', 'other=1; Path=/elsewhere'] });
      if (url.pathname === '/session/me') return json(req.headers.cookie === 'sid=abc123' ? 200 : 401, { cookie: req.headers.cookie ?? null });
      if (url.pathname === '/eventually') {
        const key = url.searchParams.get('key')!;
        attempts.set(key, (attempts.get(key) ?? 0) + 1);
        return json(attempts.get(key)! >= 3 ? 200 : 503, { state: attempts.get(key)! >= 3 ? 'done' : 'pending' });
      }
      if (url.pathname === '/to-metadata') return json(302, {}, { location: 'http://169.254.169.254/latest/meta-data/' });
      if (url.pathname === '/ai/chat/completions') {
        // Echoes the prompt back so tests can see exactly what would leave the machine.
        const body = JSON.parse(Buffer.concat(chunks).toString());
        const wantsJson = !!body.response_format;
        const content = wantsJson ? JSON.stringify({ script: 'pm.test("status", () => pm.response.to.have.status(200)); pm.test("bad", () => pm.expect(pm.response.json().nope).to.equal(1));', notes: 'n' }) : body.messages[1].content;
        return json(200, { choices: [{ finish_reason: 'stop', message: { content } }] });
      }
      if (url.pathname === '/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('id: 1\nevent: tick\ndata: one\n\n');
        res.write('data: two\ndata: lines\n\n');
        return res.end();
      }
      json(200, { method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body: Buffer.concat(chunks).toString() });
    });
  });
  new WebSocketServer({ server }).on('connection', (socket, req) => {
    socket.send(`auth:${req.headers.authorization ?? ''}`);
    socket.on('message', (data, binary) => (data.toString() === 'bye' ? socket.close(4001, 'done') : socket.send(data, { binary })));
  });
  return server;
}

export default async function setup(project: TestProject) {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl) throw new Error('Set TEST_DATABASE_URL to a disposable database whose name contains "test".');
  // These tests clear data, so refuse anything that is not clearly a test database.
  if (!/test/i.test(new URL(databaseUrl).pathname)) throw new Error('Refusing to run: the TEST_DATABASE_URL database name must contain "test".');

  const buildId = path.join(root, '.next', 'BUILD_ID');
  if (!fs.existsSync(buildId) || fs.statSync(buildId).mtimeMs < newest(path.join(root, 'src'))) {
    throw new Error('The production build is missing or older than src/. Run "npm run build" first.');
  }

  const target = targetServer();
  const targetPort = await listen(target);
  const ai = { APIFORGE_AI_PROVIDER: 'openai', APIFORGE_AI_API_KEY: 'test-ai-key', APIFORGE_AI_MODEL: 'stub', APIFORGE_AI_BASE_URL: `http://127.0.0.1:${targetPort}/ai` };
  const env = { ...process.env, ...ai, DATABASE_URL: databaseUrl, NODE_ENV: 'production' as const, APIFORGE_ENCRYPTION_KEY: '11'.repeat(32), APIFORGE_ALLOWED_HOSTS: '', APIFORGE_ACCESS_TOKEN: '', APIFORGE_NETWORK_POLICY: 'local' };
  execFileSync(process.execPath, [path.join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'], { cwd: root, env, stdio: 'pipe' });

  const probe = http.createServer();
  const port = await listen(probe);
  await new Promise((r) => probe.close(r));

  const app: ChildProcess = spawn(process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', String(port)], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  app.stdout!.on('data', (d) => (log += d));
  app.stderr!.on('data', (d) => (log += d));
  const appUrl = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (app.exitCode !== null || i > 120) throw new Error(`App did not start:\n${log}`);
    if (await fetch(`${appUrl}/api/system/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  project.provide('appUrl', appUrl);
  project.provide('targetUrl', `http://127.0.0.1:${targetPort}`);
  project.provide('databaseUrl', databaseUrl);
  return () => {
    app.kill();
    target.close();
    if (process.env.SHOW_SERVER_LOG) console.log(log);
  };
}
