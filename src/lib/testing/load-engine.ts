/** Load-test engine. Independent of HTTP and the database: callers pass a `send` function. */

export type LoadProfile = 'load' | 'stress' | 'spike' | 'soak';

export interface LoadConfig {
  profile: LoadProfile;
  vus: number;
  durationSec: number;
  rampSec: number;
  /** 0 = as fast as the virtual users can go. */
  maxRps: number;
  thinkTimeMs: number;
  /** Stop early once this share of requests fails (0-100). */
  abortErrorRate: number;
  thresholds: { p95Ms?: number; p99Ms?: number; errorRate?: number };
}

export const LOAD_LIMITS = { vus: 200, durationSec: 600, rps: 1000 };
const ABORT_MIN_REQUESTS = 50;

const clamp = (value: unknown, min: number, max: number, fallback: number) => {
  const n = Number(value);
  return value === '' || value == null || !Number.isFinite(n) ? fallback : Math.min(max, Math.max(min, n));
};
const optional = (value: unknown, max: number) => (value === '' || value == null || !Number.isFinite(Number(value)) ? undefined : Math.min(max, Math.max(0, Number(value))));

export function normalizeConfig(input: any): LoadConfig {
  const profile: LoadProfile = ['load', 'stress', 'spike', 'soak'].includes(input?.profile) ? input.profile : 'load';
  const durationSec = Math.round(clamp(input?.durationSec, 1, LOAD_LIMITS.durationSec, 30));
  return {
    profile,
    vus: Math.round(clamp(input?.vus, 1, LOAD_LIMITS.vus, 10)),
    durationSec,
    rampSec: clamp(input?.rampSec, 0, durationSec, Math.min(5, durationSec / 4)),
    maxRps: clamp(input?.maxRps, 0, LOAD_LIMITS.rps, 0) || 0,
    thinkTimeMs: clamp(input?.thinkTimeMs, 0, 60_000, 0),
    abortErrorRate: clamp(input?.abortErrorRate, 1, 100, 50),
    thresholds: {
      p95Ms: optional(input?.thresholds?.p95Ms, 600_000),
      p99Ms: optional(input?.thresholds?.p99Ms, 600_000),
      errorRate: optional(input?.thresholds?.errorRate, 100),
    },
  };
}

/** Number of virtual users that should be active `t` seconds into the test. */
export function targetVus(config: LoadConfig, t: number): number {
  const { profile, vus, durationSec, rampSec } = config;
  if (profile === 'stress') return Math.max(1, Math.ceil((vus * Math.min(4, Math.floor((t / durationSec) * 4) + 1)) / 4));
  if (profile === 'spike') {
    const phase = t / durationSec;
    return phase >= 0.4 && phase < 0.6 ? vus : Math.max(1, Math.round(vus * 0.1));
  }
  return rampSec > 0 && t < rampSec ? Math.max(1, Math.ceil((vus * t) / rampSec)) : vus;
}

/** Log-scale histogram: about 1% relative error with constant memory, however long the test runs. */
export class Histogram {
  private static readonly GROWTH = Math.log(1.02);
  private buckets = new Map<number, number>();
  count = 0;
  sum = 0;
  min = Infinity;
  max = 0;

  record(ms: number) {
    const value = Math.max(0.01, ms);
    const index = Math.round(Math.log(value) / Histogram.GROWTH);
    this.buckets.set(index, (this.buckets.get(index) ?? 0) + 1);
    this.count++;
    this.sum += ms;
    this.min = Math.min(this.min, ms);
    this.max = Math.max(this.max, ms);
  }
  percentile(p: number): number {
    if (this.count === 0) return 0;
    const rank = Math.ceil((p / 100) * this.count);
    let seen = 0;
    for (const index of [...this.buckets.keys()].sort((a, b) => a - b)) {
      seen += this.buckets.get(index)!;
      if (seen >= rank) return Math.min(this.max, Math.max(this.min, Math.exp(index * Histogram.GROWTH)));
    }
    return this.max;
  }
  summary() {
    const r = (n: number) => Math.round(n * 10) / 10;
    return {
      min: this.count ? r(this.min) : 0,
      avg: this.count ? r(this.sum / this.count) : 0,
      max: r(this.max),
      p50: r(this.percentile(50)),
      p90: r(this.percentile(90)),
      p95: r(this.percentile(95)),
      p99: r(this.percentile(99)),
    };
  }
}

export interface SendResult {
  ok: boolean;
  ms: number;
  status: number;
  bytes: number;
  error?: string;
}

export interface LoadPoint {
  t: number;
  vus: number;
  rps: number;
  errorRate: number;
  p50: number;
  p95: number;
  p99: number;
}

export interface LoadSummary {
  requests: number;
  failed: number;
  errorRate: number;
  rps: number;
  durationMs: number;
  bytes: number;
  peakVus: number;
  latency: ReturnType<Histogram['summary']>;
  statusCodes: Record<string, number>;
  errors: Record<string, number>;
  steps: Array<{ name: string; requests: number; failed: number; latency: ReturnType<Histogram['summary']> }>;
  thresholds: Array<{ name: string; limit: number; actual: number; passed: boolean }>;
  passed: boolean;
  stopReason: 'completed' | 'cancelled' | 'error-rate';
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted || ms <= 0) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });

export async function runLoad(
  config: LoadConfig,
  steps: Array<{ name: string; send: (signal: AbortSignal) => Promise<SendResult> }>,
  hooks: { signal?: AbortSignal; onPoint?: (point: LoadPoint) => void; intervalMs?: number } = {}
): Promise<{ summary: LoadSummary; points: LoadPoint[] }> {
  const intervalMs = hooks.intervalMs ?? 1000;
  const stop = new AbortController();
  let stopReason: LoadSummary['stopReason'] = 'completed';
  const cancel = () => {
    stopReason = 'cancelled';
    stop.abort();
  };
  if (hooks.signal?.aborted) cancel();
  hooks.signal?.addEventListener('abort', cancel);

  const total = new Histogram();
  const perStep = steps.map(() => ({ histogram: new Histogram(), failed: 0 }));
  const statusCodes: Record<string, number> = {};
  const errors: Record<string, number> = {};
  const points: LoadPoint[] = [];
  let failed = 0;
  let bytes = 0;
  let peakVus = 0;
  let active = 0;
  let window = new Histogram();
  let windowFailed = 0;
  let windowStart = performance.now();

  const startedAt = performance.now();
  const elapsed = () => (performance.now() - startedAt) / 1000;
  const endTimer = setTimeout(() => stop.abort(), config.durationSec * 1000);

  // Rate limiter: each request reserves the next free slot.
  let nextSlot = startedAt;
  const waitForSlot = async () => {
    if (!config.maxRps) return;
    const now = performance.now();
    nextSlot = Math.max(nextSlot, now);
    const wait = nextSlot - now;
    nextSlot += 1000 / config.maxRps;
    await sleep(wait, stop.signal);
  };

  const user = async (id: number) => {
    active++;
    peakVus = Math.max(peakVus, active);
    try {
      while (!stop.signal.aborted && id < targetVus(config, elapsed())) {
        for (let i = 0; i < steps.length && !stop.signal.aborted; i++) {
          await waitForSlot();
          if (stop.signal.aborted) break;
          const result = await steps[i].send(stop.signal);
          // Requests cut off by the end of the test say nothing about the server.
          if (stop.signal.aborted && !result.status) break;
          total.record(result.ms);
          window.record(result.ms);
          perStep[i].histogram.record(result.ms);
          bytes += result.bytes;
          statusCodes[result.status] = (statusCodes[result.status] ?? 0) + 1;
          if (!result.ok) {
            failed++;
            windowFailed++;
            perStep[i].failed++;
            const reason = result.error || `HTTP ${result.status}`;
            if (reason in errors || Object.keys(errors).length < 20) errors[reason] = (errors[reason] ?? 0) + 1;
            if (total.count >= ABORT_MIN_REQUESTS && (failed / total.count) * 100 >= config.abortErrorRate && !stop.signal.aborted) {
              stopReason = 'error-rate';
              stop.abort();
            }
          }
          if (config.thinkTimeMs) await sleep(config.thinkTimeMs, stop.signal);
          // A connection that fails instantly must not become a busy loop.
          else if (!result.status) await sleep(50, stop.signal);
        }
      }
    } finally {
      active--;
    }
  };

  const running = new Map<number, Promise<void>>();
  const adjust = () => {
    const wanted = targetVus(config, elapsed());
    for (let id = 0; id < wanted; id++) {
      if (!running.has(id)) running.set(id, user(id).finally(() => running.delete(id)));
    }
  };
  const flush = () => {
    const seconds = (performance.now() - windowStart) / 1000;
    if (seconds < 0.05) return;
    const s = window.summary();
    const point = {
      t: Math.round(elapsed() * 10) / 10,
      vus: active,
      rps: Math.round((window.count / seconds) * 10) / 10,
      errorRate: window.count ? Math.round((windowFailed / window.count) * 1000) / 10 : 0,
      p50: s.p50,
      p95: s.p95,
      p99: s.p99,
    };
    points.push(point);
    hooks.onPoint?.(point);
    window = new Histogram();
    windowFailed = 0;
    windowStart = performance.now();
  };

  let lastFlush = performance.now();
  while (!stop.signal.aborted) {
    adjust();
    await sleep(Math.min(100, intervalMs), stop.signal);
    if (!stop.signal.aborted && performance.now() - lastFlush >= intervalMs) {
      flush();
      lastFlush = performance.now();
    }
  }
  const durationMs = Math.round(performance.now() - startedAt);
  clearTimeout(endTimer);
  hooks.signal?.removeEventListener('abort', cancel);
  await Promise.all(running.values());
  if (window.count) flush();

  const latency = total.summary();
  const errorRate = total.count ? Math.round((failed / total.count) * 10000) / 100 : 0;
  const checks: Array<[string, number | undefined, number]> = [
    ['p95 latency (ms)', config.thresholds.p95Ms, latency.p95],
    ['p99 latency (ms)', config.thresholds.p99Ms, latency.p99],
    ['Error rate (%)', config.thresholds.errorRate, errorRate],
  ];
  const thresholds = checks.flatMap(([name, limit, actual]) => (limit === undefined ? [] : [{ name, limit, actual, passed: total.count > 0 && actual <= limit }]));

  return {
    points,
    summary: {
      requests: total.count,
      failed,
      errorRate,
      rps: Math.round((total.count / Math.max(0.001, durationMs / 1000)) * 10) / 10,
      durationMs,
      bytes,
      peakVus,
      latency,
      statusCodes,
      errors,
      steps: steps.map((s, i) => ({ name: s.name, requests: perStep[i].histogram.count, failed: perStep[i].failed, latency: perStep[i].histogram.summary() })),
      thresholds,
      passed: stopReason === 'completed' && total.count > 0 && thresholds.every((x) => x.passed),
      stopReason,
    },
  };
}
