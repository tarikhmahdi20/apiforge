// Drives the real UI in an installed Chrome or Edge.
import { readFile } from 'node:fs/promises';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app, call, newWorkspace, target } from '../integration/helpers';

let browser: Browser;
let context: BrowserContext;
let page: Page;
let workspaceId: string;
const problems: string[] = [];

async function open(options: { theme?: 'dark' | 'light'; width?: number } = {}) {
  const ctx = await browser.newContext({ viewport: { width: options.width ?? 1440, height: 900 } });
  const p = await ctx.newPage();
  p.setDefaultTimeout(10_000);
  p.on('pageerror', (e) => problems.push(`${p.url()}: ${e.message}`));
  await p.goto(app);
  await p.getByLabel('Workspace', { exact: true }).selectOption(workspaceId);
  if (options.theme === 'light') await p.getByTitle('Toggle Light / Dark Theme').click();
  return { ctx, p };
}
const response = () => page.getByRole('region', { name: 'Response', exact: true });
const request = () => page.getByRole('region', { name: 'Request', exact: true });
const send = async () => {
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => response().getAttribute('aria-busy')).toBe('false');
};

beforeAll(async () => {
  browser = await chromium.launch({ channel: process.env.E2E_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome') });
  workspaceId = await newWorkspace(`E2E ${Date.now()}`);
  ({ ctx: context, p: page } = await open());
});
afterAll(async () => {
  await browser?.close();
});

describe('request tester', () => {
  it('sends a request, filters the response and builds a schema check', async () => {
    await page.goto(`${app}/api-testing`);
    await page.getByLabel('Request URL').fill(`${target}/hello?a=1`);
    await send();
    await expect.poll(() => response().innerText()).toMatch(/200[\s\S]*"\/hello"/);
    await page.getByLabel('JSONPath filter').fill('$.query.a');
    await expect.poll(() => response().innerText()).toContain('1 match(es)');
    await response().getByRole('tab', { name: /^Tests/ }).click();
    await response().getByRole('button', { name: /JSON Schema check/ }).click();
    await send();
    await expect.poll(() => response().getByRole('tab', { name: /^Tests/ }).innerText()).toContain('2/2');
  });

  it('asks the configured AI provider and adds its tests', async () => {
    await response().getByRole('tab', { name: 'AI' }).click();
    await page.getByLabel('Task').selectOption('tests');
    await response().getByRole('button', { name: 'Run', exact: true }).click();
    await page.getByRole('button', { name: 'Add to Tests' }).click();
    await request().getByRole('tab', { name: /^Tests/ }).click();
    await expect.poll(() => request().locator('textarea').last().inputValue()).toContain('pm.test("status"');
    await request().getByRole('tab', { name: 'Params' }).click();
  });

  it('imports cURL, keeps its credential out of browser storage and restores it after saving', async () => {
    await page.getByRole('button', { name: 'New request' }).click();
    await page.getByRole('button', { name: 'Paste cURL' }).click();
    await request().locator('textarea').fill(`curl -X PATCH '${target}/item' -H 'Authorization: Bearer e2e-secret' -d '{"x":1}'`);
    await request().getByRole('tab', { name: /^Headers/ }).click();
    expect(await page.getByLabel('HTTP method').inputValue()).toBe('PATCH');
    await page.getByLabel('Request name').fill('Patch item');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Save request' });
    await dialog.locator('select').first().selectOption('');
    await dialog.getByLabel('New collection name').fill('E2E collection');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.reload();
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('e2e-secret');
    await page.getByRole('tab', { name: /Patch item/ }).click();
    await request().getByRole('tab', { name: /^cURL/ }).click();
    await expect.poll(() => request().locator('textarea').inputValue()).toContain('e2e-secret');
  });

  it('reopens a request from history', async () => {
    await page.getByRole('button', { name: 'History' }).click();
    const drawer = page.getByRole('dialog', { name: 'Request history' });
    await drawer.locator('.list-btn').first().click();
    await expect.poll(() => page.getByLabel('Request URL').inputValue()).toContain('/hello');
  });
});

it('asks before a state-changing run in production', async () => {
  const env = (await call('POST', '/api/environments', { workspaceId, name: 'Live', isProduction: true, variables: [] })).json;
  await page.goto(`${app}/collection-runner`);
  await page.getByLabel('Environment', { exact: true }).selectOption(env.id);
  await page.getByRole('button', { name: /Start Streaming Run/ }).click();
  await page.getByRole('button', { name: 'Run against production' }).click();
  await page.getByText('1/1 steps passed (100%)').waitFor();
  await page.getByLabel('Environment', { exact: true }).selectOption('');
});

it('keeps secrets out of the documentation page and its HTML export', async () => {
  const ws = await newWorkspace(`Docs ${Date.now()}`);
  const env = (await call('POST', '/api/environments', { workspaceId: ws, name: 'Docs env', variables: [{ key: 'baseUrl', value: target }, { key: 'token', value: 'docs-env-secret', isSecret: true }] })).json;
  const col = (await call('POST', '/api/collections', { workspaceId: ws, name: 'Docs' })).json;
  await call('POST', '/api/requests', { collectionId: col.id, name: 'a', url: '{{baseUrl}}/a', auth: { type: 'bearer', token: '{{token}}' } });
  await call('POST', '/api/requests', { collectionId: col.id, name: 'b', url: '{{baseUrl}}/b', auth: { type: 'bearer', token: 'docs-literal-secret' } });
  const { ctx, p } = await open();
  await p.getByLabel('Workspace', { exact: true }).selectOption(ws);
  await p.goto(`${app}/api-documentation`);
  await p.getByLabel('Environment', { exact: true }).selectOption(env.id);
  await p.getByText(`${target}/a`).first().waitFor();
  for (const lang of ['cURL', 'JS Fetch', 'Python']) {
    await p.getByRole('button', { name: lang, exact: true }).click();
    const text = await p.locator('body').innerText();
    expect(text).toContain('Bearer {{token}}');
    expect(text).toContain('Bearer <token>');
    expect(text).not.toMatch(/docs-env-secret|docs-literal-secret/);
  }
  const [download] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Export HTML Docs' }).click()]);
  const html = await readFile(await download.path(), 'utf8');
  expect(html).toContain(`${target}/a`);
  expect(html).not.toMatch(/docs-env-secret|docs-literal-secret/);
  await ctx.close();
});

it('runs a load test and stores it', async () => {
  await page.goto(`${app}/performance`);
  await page.getByRole('checkbox').first().check();
  await page.getByLabel(/Duration in seconds/).fill('2');
  await page.getByRole('button', { name: 'Start test' }).click();
  await page.getByText('Load test passed').waitFor();
  expect(await page.getByRole('region', { name: 'Earlier tests' }).getByRole('row').count()).toBe(2);
  // Load-test requests must not inflate the dashboard's pass count.
  expect((await call('GET', `/api/dashboard?workspaceId=${workspaceId}`)).json.passedCount).toBe(1);
});

it('reports a breaking contract change', async () => {
  await page.goto(`${app}/contracts`);
  for (const [version, parameters] of [['1.0', []], ['2.0', [{ name: 'k', in: 'query', required: true, schema: { type: 'string' } }]]] as const) {
    await page.getByLabel(/OpenAPI 3 or/).fill(JSON.stringify({ openapi: '3.0.3', info: { title: 'Shop', version }, paths: { '/a': { get: { parameters, responses: { 200: { description: 'ok' } } } } } }));
    await page.getByRole('button', { name: 'Store specification' }).click();
    await page.getByRole('button', { name: `Delete Shop ${version}` }).waitFor();
  }
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await page.getByText('New required parameter').waitFor();
});

it('generates tests from the specification and measures coverage', async () => {
  const tools = page.getByRole('region', { name: 'Coverage and test generation' });
  await tools.getByRole('button', { name: 'Preview' }).click();
  await tools.getByRole('button', { name: 'Create collection' }).click();
  await tools.getByText(/is ready/).waitFor();
  await tools.getByRole('button', { name: 'Measure coverage' }).click();
  await tools.getByText('0 of 1').first().waitFor();
});

it('shares collection auth, reorders requests and compares two runs', async () => {
  const collectionId = (await call('POST', '/api/collections', { workspaceId, name: 'Shared' })).json.id;
  for (const name of ['First', 'Second']) await call('POST', '/api/requests', { collectionId, name, url: `${target}/me`, auth: { type: 'inherit' } });
  const run = async () => (await call('POST', '/api/runner', { workspaceId, collectionId })).json.testRun;
  expect((await run()).status).toBe('FAILED');

  await page.goto(`${app}/collections?collectionId=${collectionId}`);
  await page.getByRole('button', { name: /Shared auth/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Shared settings of Shared' });
  await dialog.getByLabel('Type').selectOption('bearer');
  await dialog.getByRole('textbox', { name: 'Token' }).fill('secret-token-value-123456');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Move Second up' }).click();
  await expect.poll(async () => (await call('GET', `/api/collections/${collectionId}`)).json.requests.map((r: any) => r.name)).toEqual(['Second', 'First']);
  expect((await run()).status).toBe('COMPLETED');

  await page.goto(`${app}/run-comparison`);
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await page.getByText('No new failures.').waitFor();
  expect(await page.getByRole('cell', { name: 'Fixed', exact: true }).count()).toBe(2);
});

it('schedules a collection and runs it on demand', async () => {
  await page.goto(`${app}/schedules`);
  await page.getByRole('button', { name: 'New schedule' }).click();
  const dialog = page.getByRole('dialog', { name: 'New schedule' });
  await dialog.getByLabel('Name').fill('Nightly check');
  await dialog.locator('select').first().selectOption({ label: 'Shared' });
  await dialog.getByLabel(/^When/).selectOption('');
  await dialog.getByLabel('Cron expression').fill('30 2 * * *');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Run Nightly check now' }).click();
  await page.getByText('2 of 2 passed').first().waitFor();
  await page.getByRole('link', { name: /^Report of .* passed/ }).waitFor();
});

it('finds a request that anyone can call', async () => {
  await page.goto(`${app}/permission-tests`);
  await page.getByLabel('Name', { exact: true }).fill('Roles');
  await page.getByLabel('Collection', { exact: true }).selectOption({ label: 'Shared' });
  await page.getByLabel('Add a request').selectOption({ label: 'GET First' });
  await page.getByLabel('Admin may call First').check();
  await page.getByRole('button', { name: 'Save and run' }).click();
  await page.getByText('All 2 checks passed.').waitFor();
  await page.getByLabel('Not signed in may call First').check();
  await page.getByRole('button', { name: 'Save and run' }).click();
  await page.getByText('1 of 2 checks failed.').waitFor();
});

it('exchanges WebSocket messages', async () => {
  await page.goto(`${app}/realtime`);
  await page.getByLabel('URL', { exact: true }).fill(`${target.replace('http', 'ws')}/ws`);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByLabel('Message to send').fill('ping-e2e');
  await expect.poll(() => page.getByRole('button', { name: 'Send', exact: true }).isEnabled()).toBe(true);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => page.getByRole('log').getByText('ping-e2e').count()).toBe(2);
  await context.close();
});

it('fits every page on a phone and raises no script errors', async () => {
  const { p } = await open({ theme: 'light', width: 390 });
  for (const path of ['/', '/api-testing', '/collections', '/collection-runner', '/performance', '/contracts', '/permission-tests', '/schedules', '/run-comparison', '/realtime', '/environments', '/settings', '/reports', '/execution-history', '/api-comparator', '/api-comparator-multicase', '/test-suites', '/curl-matcher', '/mock-server', '/api-documentation', '/json-beautifier', '/json-encoder']) {
    await p.goto(app + path, { waitUntil: 'networkidle' });
    expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} is wider than the screen`).toBeLessThanOrEqual(1);
  }
  expect(problems).toEqual([]);
});
