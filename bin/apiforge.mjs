#!/usr/bin/env node
// Runs collections and suites on a running APIForge server, for scripts and CI.
import fs from 'node:fs';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import Papa from 'papaparse';

const HELP = `Usage:
  apiforge list                         List collections, suites, environments and API specs
  apiforge run --collection <id|name>   Run a collection
  apiforge run --suite <id|name>        Run a test suite
  apiforge mcp                          Serve these functions to an AI assistant (Model Context Protocol over stdio)

Options:
  --url <url>            APIForge server (default $APIFORGE_URL or http://127.0.0.1:3000)
  --workspace <id>       Workspace (default: the default workspace)
  --folder <id|name>     Only this folder of the collection, including nested folders
  --env <id|name>        Environment
  --var <name=value>     Set a variable, may be repeated
  --data <file>          CSV or JSON data file, one iteration per row
  --iterations <n>       Number of iterations
  --timeout <ms>         Time limit for each request
  --contract <id|name>   Check responses against a stored API specification
  --junit <file>         Write a JUnit XML report
  --json <file>          Write the full JSON result
  --bail                 Stop at the first failure
  --confirm-production   Allow state-changing requests in a production environment

If the server needs an access token, set APIFORGE_ACCESS_TOKEN.
Exit codes: 0 all passed, 1 failures, 2 could not run.`;

class CliError extends Error {}

const { values: opt, positionals } = (() => {
  try {
    const string = { type: 'string' };
    const boolean = { type: 'boolean' };
    return parseArgs({
      allowPositionals: true,
      options: { url: string, workspace: string, collection: string, suite: string, folder: string, var: { ...string, multiple: true }, timeout: string, env: string, data: string, iterations: string, contract: string, junit: string, json: string, bail: boolean, 'confirm-production': boolean, help: { ...boolean, short: 'h' } },
    });
  } catch (err) {
    console.error(`${err.message}\n\n${HELP}`);
    process.exit(2);
  }
})();

const base = (opt.url || process.env.APIFORGE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const workspaceId = opt.workspace || 'default-workspace-id';

async function api(path, body) {
  const token = process.env.APIFORGE_ACCESS_TOKEN;
  let res;
  try {
    res = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new CliError(`Could not reach APIForge at ${base}. Is it running?`);
  }
  if (!res.ok) {
    const { error, code } = await res.json().catch(() => ({}));
    throw new CliError(code === 'PRODUCTION_CONFIRMATION_REQUIRED' ? `${error} ${positionals[0] === 'mcp' ? 'The user has to start this run in APIForge.' : 'Pass --confirm-production to allow this.'}` : error || `Server answered ${res.status}`);
  }
  return res;
}
const list = async (path) => (await api(`${path}?workspaceId=${encodeURIComponent(workspaceId)}`)).json();

const find = async (path, label, ref) => pick(await list(path), label, ref);
function pick(items, label, ref) {
  const matches = items.filter((x) => x.id === ref || x.name === ref);
  if (matches.length === 1) return matches[0].id;
  if (matches.length > 1) throw new CliError(`Several ${label}s are named "${ref}". Use the id: ${matches.map((m) => m.id).join(', ')}`);
  throw new CliError(`No ${label} "${ref}". Available: ${items.map((x) => x.name).join(', ') || 'none'}`);
}

function readData(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const rows = /\.json$/i.test(file) ? JSON.parse(text) : Papa.parse(text, { header: true, skipEmptyLines: true }).data;
  if (!Array.isArray(rows) || rows.length === 0) throw new CliError(`${file} contains no rows`);
  return rows;
}

// Control characters are not allowed in XML 1.0, even escaped.
const xml = (s) => String(s ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

function junit(name, results, durationMs) {
  const failed = results.filter((r) => r.status === 'FAILED').length;
  const skipped = results.filter((r) => r.status === 'SKIPPED').length;
  const cases = results.map((r) => {
    const reasons = [r.error, ...(r.assertions || []).filter((a) => !a.passed).map((a) => a.message)].filter(Boolean);
    const inner = r.status === 'FAILED' ? `<failure message="${xml(reasons[0] || `HTTP ${r.statusCode}`)}">${xml(reasons.join('\n'))}</failure>` : r.status === 'SKIPPED' ? `<skipped message="${xml(r.error)}"/>` : '';
    return `    <testcase classname="${xml(r.folderName || name)}" name="${xml(`${r.method} ${r.requestName}`)}" time="${(r.responseTime || 0) / 1000}">${inner}</testcase>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n  <testsuite name="${xml(name)}" tests="${results.length}" failures="${failed}" skipped="${skipped}" time="${durationMs / 1000}">\n${cases.join('\n')}\n  </testsuite>\n</testsuites>\n`;
}

async function* events(res) {
  let buffer = '';
  for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    for (let i; (i = buffer.indexOf('\n\n')) >= 0; buffer = buffer.slice(i + 2)) {
      const block = buffer.slice(0, i);
      yield [/^event: (.*)$/m.exec(block)?.[1], JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? 'null')];
    }
  }
}

const findFolder = async (collectionId, ref) => pick((await (await api(`/api/collections/${collectionId}`)).json()).folders, 'folder', ref);
function variables(list = []) {
  return Object.fromEntries(list.map((entry) => {
    const at = entry.indexOf('=');
    if (at < 1) throw new CliError(`--var needs name=value, got "${entry}"`);
    return [entry.slice(0, at), entry.slice(at + 1)];
  }));
}

async function run() {
  if (!opt.collection === !opt.suite) throw new CliError('Pass either --collection or --suite.');
  if (opt.folder && !opt.collection) throw new CliError('--folder needs --collection.');
  if (opt.timeout && !(Number(opt.timeout) > 0)) throw new CliError('--timeout needs a number of milliseconds.');
  const body = {
    workspaceId,
    ...(opt.collection ? { collectionId: await find('/api/collections', 'collection', opt.collection) } : { suiteId: await find('/api/test-suites', 'suite', opt.suite) }),
    ...(opt.env ? { environmentId: await find('/api/environments', 'environment', opt.env) } : {}),
    ...(opt.contract ? { contractSpecId: await find('/api/specs', 'API specification', opt.contract) } : {}),
    ...(opt.data ? { datasetRows: readData(opt.data) } : {}),
    ...(opt.timeout ? { timeoutMs: Number(opt.timeout) } : {}),
    initialVariables: variables(opt.var),
    // A variable called "token" is only a variable here; it must not replace the auth of every request.
    overrideAuthHeaders: false,
    overrideUrlTokens: false,
    iterations: Number(opt.iterations) || 1,
    stopOnFailure: !!opt.bail,
    confirmProduction: !!opt['confirm-production'],
  };
  if (opt.folder) body.folderId = await findFolder(body.collectionId, opt.folder);
  const results = [];
  let done = false;
  const started = Date.now();
  for await (const [event, payload] of events(await api('/api/runner/stream', body))) {
    if (event === 'error') throw new CliError(payload.error);
    if (event === 'step_result') {
      const r = payload.result;
      results.push(r);
      console.log(`${{ PASSED: 'PASS', FAILED: 'FAIL', SKIPPED: 'SKIP' }[r.status]}  ${r.method.padEnd(6)} ${r.requestName}  ${r.statusCode || '-'}  ${r.responseTime}ms`);
      if (r.status === 'FAILED') {
        if (r.error) console.log(`      ${r.error}`);
        (r.assertions || []).filter((a) => !a.passed).forEach((a) => console.log(`      ${a.message}`));
      }
    } else if (!['init', 'step_start'].includes(event)) done = true;
  }
  if (!done) throw new CliError('The connection closed before the run finished.');
  const count = (s) => results.filter((r) => r.status === s).length;
  const durationMs = Date.now() - started;
  console.log(`\n${count('PASSED')} passed, ${count('FAILED')} failed, ${count('SKIPPED')} skipped in ${(durationMs / 1000).toFixed(1)}s`);
  if (opt.junit) fs.writeFileSync(opt.junit, junit(opt.collection || opt.suite, results, durationMs));
  if (opt.json) fs.writeFileSync(opt.json, JSON.stringify({ passed: count('PASSED'), failed: count('FAILED'), skipped: count('SKIPPED'), durationMs, results }, null, 2));
  return count('FAILED') > 0 || results.length === 0 ? 1 : 0;
}

const text = (description) => ({ type: 'string', description });
const TOOLS = {
  list_items: { description: 'List the collections, test suites, environments and API specifications in APIForge.', input: {}, call: async () => Object.fromEntries(await Promise.all(Object.entries(LISTS).map(async ([title, path]) => [title, (await list(path)).map(({ id, name, version, isProduction }) => ({ id, name, version, isProduction }))]))) },
  run_tests: {
    description: 'Run a collection, one of its folders, or a test suite, and return what passed and failed. This sends real HTTP requests to the tested API. State-changing requests against a production environment are refused.',
    input: { collection: text('Collection id or name'), folder: text('Folder id or name within the collection'), suite: text('Test suite id or name, instead of a collection'), environment: text('Environment id or name'), contract: text('API specification id or name to check responses against') },
    call: async (a) => {
      if (!a.collection === !a.suite) throw new CliError('Pass either collection or suite.');
      const collectionId = a.collection && (await find('/api/collections', 'collection', a.collection));
      const { testRun } = await (await api('/api/runner', {
        workspaceId, ...(collectionId ? { collectionId } : { suiteId: await find('/api/test-suites', 'suite', a.suite) }),
        ...(collectionId && a.folder ? { folderId: await findFolder(collectionId, a.folder) } : {}),
        ...(a.environment ? { environmentId: await find('/api/environments', 'environment', a.environment) } : {}), ...(a.contract ? { contractSpecId: await find('/api/specs', 'API specification', a.contract) } : {}),
      })).json();
      return describeRun(testRun);
    },
  },
  list_runs: { description: 'List recent test runs, newest first.', input: {}, call: async () => (await list('/api/runs')).slice(0, 30) },
  get_run: { description: 'Get the steps of a stored test run, with the reason for each failure.', input: { run: text('Run id') }, required: ['run'], call: async (a) => {
    const { singleRun } = await (await api(`/api/history?runId=${encodeURIComponent(a.run)}`)).json();
    if (!singleRun) throw new CliError(`No run with id ${a.run}`);
    return describeRun(singleRun);
  } },
  compare_runs: { description: 'Compare two stored runs: new failures, fixed, still failing, slower, added and removed steps.', input: { before: text('Id of the earlier run'), after: text('Id of the later run') }, required: ['before', 'after'], call: async (a) => { const c = await (await api(`/api/runs/compare?before=${encodeURIComponent(a.before)}&after=${encodeURIComponent(a.after)}`)).json(); return { ...c, steps: c.steps.filter((s) => s.change !== 'unchanged') }; } },
  find_flaky: { description: 'Find requests that keep alternating between passing and failing in recent runs.', input: {}, call: () => list('/api/runs/flaky') },
  spec_coverage: { description: 'Show which operations and documented responses of an API specification the tests of the last 30 days have reached.', input: { specification: text('API specification id or name') }, required: ['specification'], call: async (a) => (await api(`/api/specs/coverage?specId=${await find('/api/specs', 'API specification', a.specification)}`)).json() },
};
const LISTS = { Collections: '/api/collections', Suites: '/api/test-suites', Environments: '/api/environments', 'API specs': '/api/specs' };

/** Response bodies are left out: they can be large and may hold personal data. */
const describeRun = (r) => ({
  id: r.id, name: r.name, status: r.status, passed: r.passedTests, failed: r.failedTests, skipped: r.skippedTests, durationMs: r.durationMs,
  steps: (r.results || []).map((s) => ({ name: s.requestName, method: s.method, status: s.status, statusCode: s.statusCode, responseTime: s.responseTime, ...(s.status === 'FAILED' ? { reasons: [s.error, ...(s.assertions || []).filter((x) => !x.passed).map((x) => x.message)].filter(Boolean) } : {}) })),
});

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
async function answer({ method, params = {} }) {
  if (method === 'initialize') return { protocolVersion: PROTOCOLS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOLS[0], capabilities: { tools: {} }, serverInfo: { name: 'apiforge', version: '2.0.0' } };
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, inputSchema: { type: 'object', properties: t.input, required: t.required ?? [], additionalProperties: false }, annotations: { readOnlyHint: name !== 'run_tests' } })) };
  if (method === 'tools/call') {
    if (!Object.hasOwn(TOOLS, params.name)) throw Object.assign(new Error(`Unknown tool: ${params.name}`), { rpc: -32602 });
    const tool = TOOLS[params.name];
    try {
      const args = params.arguments ?? {};
      for (const key of tool.required ?? []) if (!args[key]) throw new CliError(`Missing argument: ${key}`);
      return { content: [{ type: 'text', text: JSON.stringify(await tool.call(args), null, 1) }] };
    } catch (err) {
      return { isError: true, content: [{ type: 'text', text: err.message }] };
    }
  }
  throw Object.assign(new Error(`Method not found: ${method}`), { rpc: -32601 });
}

/** One JSON-RPC message per line. Nothing else may be written to stdout. */
async function mcp() {
  const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const pending = [];
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      send({ id: null, error: { code: -32700, message: 'Parse error' } });
      continue;
    }
    // Messages without an id are notifications and get no answer.
    if (message?.id === undefined || !message.method) continue;
    pending.push(answer(message).then((result) => send({ id: message.id, result }), (err) => send({ id: message.id, error: { code: err.rpc ?? -32603, message: err.message } })));
  }
  await Promise.all(pending);
}

try {
  if (opt.help || positionals.length === 0) console.log(HELP);
  else if (positionals[0] === 'run') process.exitCode = await run();
  else if (positionals[0] === 'mcp') await mcp();
  else if (positionals[0] === 'list') {
    for (const [title, path] of Object.entries(LISTS)) {
      console.log(title);
      for (const x of await list(path)) console.log(`  ${x.id}  ${x.name}${x.version ? ` ${x.version}` : ''}`);
    }
  } else throw new CliError(`Unknown command "${positionals[0]}".\n\n${HELP}`);
} catch (err) {
  console.error(err instanceof CliError || err.code === 'ENOENT' ? err.message : err);
  process.exitCode = 2;
}
