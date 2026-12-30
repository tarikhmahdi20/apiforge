#!/usr/bin/env node
// Runs collections and suites on a running APIForge server, for scripts and CI.
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import Papa from 'papaparse';

const HELP = `Usage:
  apiforge list                         List collections, suites, environments and API specs
  apiforge run --collection <id|name>   Run a collection
  apiforge run --suite <id|name>        Run a test suite

Options:
  --url <url>            APIForge server (default $APIFORGE_URL or http://127.0.0.1:3000)
  --workspace <id>       Workspace (default: the default workspace)
  --env <id|name>        Environment
  --data <file>          CSV or JSON data file, one iteration per row
  --iterations <n>       Number of iterations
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
      options: { url: string, workspace: string, collection: string, suite: string, env: string, data: string, iterations: string, contract: string, junit: string, json: string, bail: boolean, 'confirm-production': boolean, help: { ...boolean, short: 'h' } },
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
    throw new CliError(code === 'PRODUCTION_CONFIRMATION_REQUIRED' ? `${error} Pass --confirm-production to allow this.` : error || `Server answered ${res.status}`);
  }
  return res;
}
const list = async (path) => (await api(`${path}?workspaceId=${encodeURIComponent(workspaceId)}`)).json();

async function find(path, label, ref) {
  const items = await list(path);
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

async function run() {
  if (!opt.collection === !opt.suite) throw new CliError('Pass either --collection or --suite.');
  const body = {
    workspaceId,
    ...(opt.collection ? { collectionId: await find('/api/collections', 'collection', opt.collection) } : { suiteId: await find('/api/test-suites', 'suite', opt.suite) }),
    ...(opt.env ? { environmentId: await find('/api/environments', 'environment', opt.env) } : {}),
    ...(opt.contract ? { contractSpecId: await find('/api/specs', 'API specification', opt.contract) } : {}),
    ...(opt.data ? { datasetRows: readData(opt.data) } : {}),
    iterations: Number(opt.iterations) || 1,
    stopOnFailure: !!opt.bail,
    confirmProduction: !!opt['confirm-production'],
  };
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

try {
  if (opt.help || positionals.length === 0) console.log(HELP);
  else if (positionals[0] === 'run') process.exitCode = await run();
  else if (positionals[0] === 'list') {
    for (const [title, path] of [['Collections', '/api/collections'], ['Suites', '/api/test-suites'], ['Environments', '/api/environments'], ['API specs', '/api/specs']]) {
      console.log(title);
      for (const x of await list(path)) console.log(`  ${x.id}  ${x.name}${x.version ? ` ${x.version}` : ''}`);
    }
  } else throw new CliError(`Unknown command "${positionals[0]}".\n\n${HELP}`);
} catch (err) {
  console.error(err instanceof CliError || err.code === 'ENOENT' ? err.message : err);
  process.exitCode = 2;
}
