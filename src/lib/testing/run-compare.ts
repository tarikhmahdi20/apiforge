export interface StepResult { apiRequestId?: string | null; requestName: string; method: string; status: string; statusCode: number; responseTime: number; error?: string | null; assertions?: unknown }
export type StepChange = 'new-failure' | 'fixed' | 'still-failing' | 'slower' | 'added' | 'removed' | 'unchanged';
export interface ComparedStep { name: string; method: string; change: StepChange; before: StepSummary | null; after: StepSummary | null }
interface StepSummary { status: string; statusCode: number; responseTime: number; reason: string }

const reasonOf = (r: StepResult) => (r.status !== 'FAILED' ? '' : r.error || (Array.isArray(r.assertions) ? r.assertions : []).filter((a: any) => a && !a.passed).map((a: any) => a.message).join('; ') || `HTTP ${r.statusCode}`);
const summary = (r: StepResult): StepSummary => ({ status: r.status, statusCode: r.statusCode, responseTime: r.responseTime, reason: reasonOf(r) });

/** Steps are matched by request and by how often it already ran, so iterations line up. */
function keyed<T extends StepResult>(results: T[]): Map<string, T> {
  const seen = new Map<string, number>();
  return new Map(results.map((r) => {
    const id = r.apiRequestId || `${r.method} ${r.requestName}`;
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    return [`${id}#${n}`, r];
  }));
}

/** A step counts as slower only when the difference is large both in proportion and in time. */
const SLOWER = { ratio: 1.5, ms: 200 };

export function compareRuns(before: StepResult[], after: StepResult[]): { steps: ComparedStep[]; summary: Record<StepChange, number> } {
  const [a, b] = [keyed(before), keyed(after)];
  const steps = [...new Set([...b.keys(), ...a.keys()])].map((key): ComparedStep => {
    const [x, y] = [a.get(key), b.get(key)];
    let change: StepChange = 'unchanged';
    if (!x) change = 'added';
    else if (!y) change = 'removed';
    else if (y.status === 'FAILED') change = x.status === 'FAILED' ? 'still-failing' : 'new-failure';
    else if (x.status === 'FAILED' && y.status === 'PASSED') change = 'fixed';
    else if (y.responseTime > x.responseTime * SLOWER.ratio && y.responseTime - x.responseTime > SLOWER.ms) change = 'slower';
    const shown = (y ?? x)!;
    return { name: shown.requestName, method: shown.method, change, before: x ? summary(x) : null, after: y ? summary(y) : null };
  });
  const order: StepChange[] = ['new-failure', 'still-failing', 'slower', 'removed', 'added', 'fixed', 'unchanged'];
  steps.sort((p, q) => order.indexOf(p.change) - order.indexOf(q.change));
  return { steps, summary: Object.fromEntries(order.map((c) => [c, steps.filter((s) => s.change === c).length])) as Record<StepChange, number> };
}

export interface FlakyRequest { apiRequestId: string; name: string; method: string; runs: number; failures: number; flips: number; history: string[] }

/** Requests that went back and forth between passing and failing. One change is a regression or a fix, not flakiness. */
export function findFlaky(results: Array<StepResult & { apiRequestId: string }>): FlakyRequest[] {
  const groups = new Map<string, typeof results>();
  for (const r of results) if (r.status === 'PASSED' || r.status === 'FAILED') groups.set(r.apiRequestId, [...(groups.get(r.apiRequestId) ?? []), r]);
  return [...groups].map(([apiRequestId, list]) => {
    const history = list.map((r) => r.status);
    const flips = history.filter((s, i) => i > 0 && s !== history[i - 1]).length;
    const last = list.at(-1)!;
    return { apiRequestId, name: last.requestName.replace(/^\[Iter \d+\] /, ''), method: last.method, runs: list.length, failures: history.filter((s) => s === 'FAILED').length, flips, history: history.slice(-20) };
  }).filter((f) => f.flips >= 2).sort((a, b) => b.flips / b.runs - a.flips / a.runs);
}
