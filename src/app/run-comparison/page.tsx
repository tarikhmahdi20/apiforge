'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/client-api';
import type { ComparedStep, FlakyRequest, StepChange } from '@/lib/testing/run-compare';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';

interface Run { id: string; name: string; status: string; passRate: number; createdAt: string; suiteId: string | null; collectionId: string | null; scheduleId: string | null }
interface Result { before: Run; after: Run; steps: ComparedStep[]; summary: Record<StepChange, number> }
const CHANGES: Record<StepChange, [label: string, color: string]> = {
  'new-failure': ['New failure', 'var(--danger)'], 'still-failing': ['Still failing', 'var(--danger)'], slower: ['Slower', 'var(--warning)'], removed: ['Not in later run', 'var(--warning)'],
  added: ['Only in later run', 'var(--info)'], fixed: ['Fixed', 'var(--success)'], unchanged: ['Unchanged', 'var(--text-muted)'],
};
const sameSource = (a: Run, b: Run) => (a.suiteId ? a.suiteId === b.suiteId : !!a.collectionId && a.collectionId === b.collectionId);
const label = (r: Run) => `${new Date(r.createdAt).toLocaleString()}: ${r.name}, ${r.passRate}%`;

export default function RunComparisonPage() {
  const { toast } = useToast();
  const workspaceId = useAppStore((s) => s.activeWorkspaceId);
  const [runs, setRuns] = useState<Run[]>([]);
  const [flaky, setFlaky] = useState<{ runs: number; flaky: FlakyRequest[] } | null>(null);
  const [before, setBefore] = useState('');
  const [after, setAfter] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    const query = `workspaceId=${encodeURIComponent(workspaceId)}`;
    setResult(null);
    Promise.all([api<Run[]>(`/api/runs?${query}`), api(`/api/runs/flaky?${query}`)]).then(([list, f]) => {
      setRuns(list);
      setFlaky(f);
      // Start with the newest run that has an earlier run of the same thing.
      const later = list.find((r, i) => list.slice(i + 1).some((x) => sameSource(r, x)));
      setAfter(later?.id ?? list[0]?.id ?? '');
      setBefore((later ? list.slice(list.indexOf(later) + 1).find((x) => sameSource(later, x)) : list[1])?.id ?? '');
    }).catch((err) => toast.error('Could not load runs', err.message));
  }, [workspaceId, toast]);

  const chooseAfter = (id: string) => {
    setAfter(id);
    setResult(null);
    const run = runs.find((r) => r.id === id)!;
    const earlier = runs.slice(runs.indexOf(run) + 1).find((x) => sameSource(run, x));
    if (earlier) setBefore(earlier.id);
  };
  const compare = async () => {
    try {
      setResult(await api(`/api/runs/compare?before=${before}&after=${after}`));
    } catch (err: any) {
      toast.error('Could not compare the runs', err.message);
    }
  };
  const steps = result?.steps.filter((s) => showAll || s.change !== 'unchanged') ?? [];
  const cell = (s: ComparedStep['before']) => (s ? `${s.status === 'PASSED' ? 'Passed' : s.status === 'SKIPPED' ? 'Skipped' : 'Failed'}, HTTP ${s.statusCode || '-'}, ${s.responseTime} ms` : '-');
  const options = runs.map((r) => <option key={r.id} value={r.id}>{label(r)}</option>);

  return (
    <div className="space-y-6">
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 800 }}>Compare runs</h1>
        <p className="hint">See what changed between two runs, and which requests pass and fail without a clear pattern.</p>
      </div>
      <section className="glass-card space-y-4" aria-label="Comparison">
        {runs.length < 2 ? <p className="hint">Run a collection or suite at least twice in the <Link href="/collection-runner" style={{ color: 'var(--info)' }}>Collection Runner</Link> first.</p> : (
          <div className="field-grid" style={{ alignItems: 'end' }}>
            <label className="field">Later run<select className="form-select" value={after} onChange={(e) => chooseAfter(e.target.value)}>{options}</select></label>
            <label className="field">Compared with<select className="form-select" value={before} onChange={(e) => { setBefore(e.target.value); setResult(null); }}>{options}</select></label>
            <button type="button" className="btn btn-primary" disabled={!before || before === after} onClick={compare}>Compare</button>
          </div>
        )}
        {result && (
          <>
            <p className={`notice ${result.summary['new-failure'] ? 'error' : 'success'}`}>{result.summary['new-failure'] ? `${result.summary['new-failure']} step(s) passed before and fail now.` : 'No new failures.'}</p>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12.5 }}>{(Object.keys(CHANGES) as StepChange[]).filter((c) => result.summary[c]).map((c) => <span key={c}><strong style={{ color: CHANGES[c][1] }}>{result.summary[c]}</strong> {CHANGES[c][0].toLowerCase()}</span>)}</div>
            <label style={{ display: 'flex', gap: 8, fontSize: 12.5 }}><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show unchanged steps</label>
            {steps.length > 0 && (
              <div className="table-wrapper"><table className="custom-table"><thead><tr><th>Change</th><th>Step</th><th>Before</th><th>After</th></tr></thead><tbody>
                {steps.map((s, i) => <tr key={i}><td style={{ color: CHANGES[s.change][1], fontWeight: 600 }}>{CHANGES[s.change][0]}</td><td>{s.method} {s.name}</td><td>{cell(s.before)}</td><td>{cell(s.after)}{s.after?.reason && <div className="hint" style={{ overflowWrap: 'anywhere' }}>{s.after.reason}</div>}</td></tr>)}
              </tbody></table></div>
            )}
          </>
        )}
      </section>
      <section className="glass-card space-y-4" aria-label="Flaky requests">
        <h2 style={{ fontSize: 14, fontWeight: 700 }}>Flaky requests</h2>
        {!flaky ? <p className="hint">Loading</p> : !flaky.flaky.length ? <p className="hint">None found in the last {flaky.runs} run(s). A request counts as flaky when its result changed at least twice.</p> : (
          <div className="table-wrapper"><table className="custom-table"><thead><tr><th>Request</th><th>Failed</th><th>Result changes</th><th>Latest results, oldest first</th></tr></thead><tbody>
            {flaky.flaky.map((f) => (
              <tr key={f.apiRequestId}><td><Link href={`/api-testing?endpointId=${f.apiRequestId}`} style={{ color: 'var(--info)' }}>{f.method} {f.name}</Link></td><td>{f.failures} of {f.runs}</td><td>{f.flips}</td>
                <td className="font-mono" aria-label={f.history.map((h) => (h === 'PASSED' ? 'passed' : 'failed')).join(', ')}>{f.history.map((h, i) => <span key={i} aria-hidden style={{ color: h === 'PASSED' ? 'var(--success)' : 'var(--danger)' }}>{h === 'PASSED' ? '✓' : '✗'}</span>)}</td></tr>
            ))}
          </tbody></table></div>
        )}
      </section>
    </div>
  );
}
