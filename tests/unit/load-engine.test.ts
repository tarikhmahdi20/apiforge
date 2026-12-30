import { describe, expect, it } from 'vitest';
import { Histogram, normalizeConfig, runLoad, targetVus, type SendResult } from '@/lib/testing/load-engine';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ok = (ms = 5): SendResult => ({ ok: true, ms, status: 200, bytes: 10 });

describe('config', () => {
  it('enforces hard limits whatever the client sends', () => {
    expect(normalizeConfig({ vus: 1e9, durationSec: 1e9, maxRps: 1e9, abortErrorRate: 0 })).toMatchObject({ vus: 200, durationSec: 600, maxRps: 1000, abortErrorRate: 1 });
    expect(normalizeConfig({ vus: 'x', durationSec: -4, profile: 'nope' })).toMatchObject({ vus: 10, durationSec: 1, profile: 'load' });
    expect(normalizeConfig({ thresholds: { p95Ms: '', errorRate: '0' } }).thresholds).toEqual({ p95Ms: undefined, p99Ms: undefined, errorRate: 0 });
  });
  it('shapes virtual users by profile', () => {
    const at = (profile: string, times: number[]) => times.map((t) => targetVus(normalizeConfig({ profile, vus: 100, durationSec: 100, rampSec: 10 }), t));
    expect(at('load', [0, 5, 10, 99])).toEqual([1, 50, 100, 100]);
    expect(at('stress', [0, 25, 50, 75, 100])).toEqual([25, 50, 75, 100, 100]);
    expect(at('spike', [0, 39, 40, 59, 60])).toEqual([10, 10, 100, 100, 10]);
  });
});

it('computes percentiles within 1.5% of the exact value', () => {
  const h = new Histogram();
  for (let i = 1; i <= 10000; i++) h.record(i / 10);
  for (const [p, exact] of [[50, 500], [90, 900], [95, 950], [99, 990]]) expect(Math.abs(h.percentile(p) - exact) / exact).toBeLessThan(0.015);
  expect(h.summary()).toMatchObject({ min: 0.1, max: 1000 });
  expect(new Histogram().summary()).toMatchObject({ p99: 0, avg: 0, min: 0 });
});

describe.concurrent('runLoad', () => {
  it('counts every request once and never exceeds the VU limit', async () => {
    let inFlight = 0, peak = 0, sent = 0;
    const send = async () => {
      peak = Math.max(peak, ++inFlight);
      sent++;
      await delay(10);
      inFlight--;
      return ok(10);
    };
    const { summary, points } = await runLoad(normalizeConfig({ vus: 5, durationSec: 1, rampSec: 0 }), [{ name: 'a', send }], { intervalMs: 200 });
    expect(peak).toBe(5);
    expect(summary.peakVus).toBe(5);
    expect(summary.requests).toBe(sent);
    expect(summary).toMatchObject({ passed: true, stopReason: 'completed', failed: 0 });
    expect(points.length).toBeGreaterThanOrEqual(3);
  });
  it('honours the rate cap', async () => {
    const { summary } = await runLoad(normalizeConfig({ vus: 20, durationSec: 1, rampSec: 0, maxRps: 50 }), [{ name: 'a', send: async () => ok() }]);
    expect(summary.requests).toBeGreaterThan(35);
    expect(summary.requests).toBeLessThanOrEqual(52);
  });
  it('aborts a failing target quickly', async () => {
    const { summary } = await runLoad(normalizeConfig({ vus: 5, durationSec: 30, rampSec: 0 }), [{ name: 'a', send: async () => { await delay(1); return { ok: false, ms: 1, status: 500, bytes: 0 }; } }]);
    expect(summary).toMatchObject({ stopReason: 'error-rate', passed: false });
    expect(summary.requests).toBeLessThan(60);
    expect(summary.errors).toEqual({ 'HTTP 500': summary.failed });
  });
  it('fails thresholds, and never passes with zero requests', async () => {
    const slow = await runLoad(normalizeConfig({ vus: 1, durationSec: 1, rampSec: 0, thresholds: { p95Ms: 5 } }), [{ name: 'a', send: async () => { await delay(20); return ok(20); } }]);
    expect(slow.summary).toMatchObject({ passed: false, thresholds: [{ limit: 5, passed: false }] });
    const none = await runLoad(normalizeConfig({ vus: 1, durationSec: 1 }), [{ name: 'a', send: async (signal) => { await new Promise((r) => signal.addEventListener('abort', r)); return { ok: false, ms: 1000, status: 0, bytes: 0 }; } }]);
    expect(none.summary).toMatchObject({ requests: 0, passed: false });
  });
  it('stops when cancelled', async () => {
    const c = new AbortController();
    setTimeout(() => c.abort(), 150);
    const { summary } = await runLoad(normalizeConfig({ vus: 2, durationSec: 60 }), [{ name: 'a', send: async () => { await delay(5); return ok(); } }], { signal: c.signal });
    expect(summary.stopReason).toBe('cancelled');
    expect(summary.durationMs).toBeLessThan(1000);
  });
});
