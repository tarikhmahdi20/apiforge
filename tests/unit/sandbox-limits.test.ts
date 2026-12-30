import { describe, expect, it } from 'vitest';
import { executeScriptSandboxAsync } from '@/lib/script-sandbox';

const response = { statusCode: 200, statusText: 'OK', responseTime: 42, headers: { 'content-type': 'application/json' }, body: { id: 7, tags: ['a', 'b'], user: { name: 'Ann', nick: null } } };
const run = (code: string, extra: any = {}) =>
  executeScriptSandboxAsync(code, { variables: { base: 'x' }, request: { url: 'http://h/', method: 'GET', headers: { Accept: 'json' } }, response, ...extra }, true);

// Separate file so these CPU-bound cases run in parallel with the other suites.
describe('resource limits', () => {
  it('names the time limit', async () => {
    for (const code of ['while(true){}', 'const f = () => Promise.resolve().then(f); f();']) {
      expect((await run(code)).testResults.at(-1)).toMatchObject({ passed: false, error: expect.stringContaining('time limit') });
    }
  }, 10000);
  it('keeps concurrent scripts alive when one exhausts memory', async () => {
    const [bomb, ...rest] = await Promise.all([run('let a=["x"]; while(true) a = a.concat(a);'), ...[1, 2, 3].map(() => run('pm.test("ok", () => {})'))]);
    expect(bomb.testResults.some((x) => !x.passed)).toBe(true);
    rest.forEach((r) => expect(r.testResults).toEqual([{ name: 'ok', passed: true }]));
  }, 15000);
  it('keeps working afterwards', async () => {
    expect((await run('pm.test("ok", () => {})')).testResults).toEqual([{ name: 'ok', passed: true }]);
  });
});
