'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/client-api';
import type { Coverage } from '@/lib/testing/coverage';
import { CASE_KINDS, type CaseKind } from '@/lib/testing/openapi-tests';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';

interface Preview { cases: Array<{ operation: string; kind: CaseKind; name: string }>; notes: string[] }
const ALL_KINDS = Object.keys(CASE_KINDS) as CaseKind[];
const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

/** Coverage of a stored specification by past runs, and tests generated from it. */
export default function SpecTools({ specs, workspaceId }: { specs: Array<{ id: string; name: string; version: string }>; workspaceId: string }) {
  const { toast } = useToast();
  const refreshCollections = useAppStore((s) => s.triggerCollectionsRefresh);
  const [chosen, setChosen] = useState('');
  const specId = specs.some((s) => s.id === chosen) ? chosen : specs[0].id;
  const [runs, setRuns] = useState<Array<{ id: string; name: string; createdAt: string }>>([]);
  const [scope, setScope] = useState('30');
  const [coverage, setCoverage] = useState<(Coverage & { calls: number }) | null>(null);
  const [kinds, setKinds] = useState<CaseKind[]>(ALL_KINDS);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [created, setCreated] = useState<{ collectionId: string; collectionName: string; count: number; environmentId?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setCoverage(null);
    setPreview(null);
    setCreated(null);
  }, [specId]);
  useEffect(() => {
    api(`/api/runs?workspaceId=${encodeURIComponent(workspaceId)}&limit=30`).then(setRuns).catch(() => setRuns([]));
  }, [workspaceId]);

  const act = async (label: string, action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (err: any) {
      toast.error(label, err.message);
    } finally {
      setBusy(false);
    }
  };
  const measure = () => act('Could not measure coverage', async () => setCoverage(await api(`/api/specs/coverage?specId=${specId}&${/^\d+$/.test(scope) ? 'days' : 'runId'}=${encodeURIComponent(scope)}`)));
  const showPreview = () => act('Could not generate tests', async () => {
    setCreated(null);
    setPreview(await api('/api/specs/generate', { specId, kinds, preview: true }));
  });
  const create = () => act('Could not create the collection', async () => {
    setCreated(await api('/api/specs/generate', { specId, kinds }));
    setPreview(null);
    refreshCollections();
  });
  const s = coverage?.summary;

  return (
    <section className="glass-card space-y-4" aria-label="Coverage and test generation">
      <label className="field" style={{ maxWidth: 320 }}>Specification
        <select className="form-select" value={specId} onChange={(e) => setChosen(e.target.value)}>{specs.map((x) => <option key={x.id} value={x.id}>{x.name} {x.version}</option>)}</select>
      </label>
      <div className="split-pane">
        <div className="space-y-4" role="group" aria-label="Coverage">
          <h2 style={{ fontSize: 14, fontWeight: 700 }}>What do the tests cover?</h2>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label className="field" style={{ minWidth: 0, flex: '1 1 180px' }}>Based on
              <select className="form-select" value={scope} onChange={(e) => { setScope(e.target.value); setCoverage(null); }}>
                <option value="7">All runs of the last 7 days</option><option value="30">All runs of the last 30 days</option>
                {runs.map((r) => <option key={r.id} value={r.id}>{r.name}, {new Date(r.createdAt).toLocaleString()}</option>)}
              </select>
            </label>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={measure}>Measure coverage</button>
          </div>
          {s && (
            <>
              <p style={{ fontSize: 13 }}><strong>{s.coveredOperations} of {s.operations}</strong> operations called ({percent(s.coveredOperations, s.operations)}%), <strong>{s.coveredResponses} of {s.responses}</strong> documented responses seen ({percent(s.coveredResponses, s.responses)}%).</p>
              <div className="table-wrapper" style={{ maxHeight: 380, overflowY: 'auto' }}><table className="custom-table"><thead><tr><th>Operation</th><th>Calls</th><th>Responses</th></tr></thead><tbody>
                {coverage!.operations.map((o) => (
                  <tr key={o.label}><td className="font-mono" style={{ overflowWrap: 'anywhere' }}>{o.label}{o.deprecated && ' (deprecated)'}</td><td style={{ color: o.hits ? undefined : 'var(--danger)' }}>{o.hits || 'Never'}</td>
                    <td>{o.responses.map((r) => <span key={r.status} style={{ marginRight: 8, whiteSpace: 'nowrap', color: r.covered ? 'var(--success)' : 'var(--text-muted)' }}>{r.covered ? '✓' : '○'} {r.status}</span>)}{o.undocumented.length > 0 && <span style={{ color: 'var(--warning)' }}>Not documented: {o.undocumented.join(', ')}</span>}</td></tr>
                ))}
              </tbody></table></div>
              {coverage!.unknown.length > 0 && <details style={{ fontSize: 12 }}><summary>{coverage!.unknown.length} called path(s) are not in this specification</summary><ul className="font-mono" style={{ paddingLeft: 16, overflowWrap: 'anywhere' }}>{coverage!.unknown.map((u) => <li key={u}>{u}</li>)}</ul></details>}
            </>
          )}
        </div>
        <div className="space-y-4" role="group" aria-label="Generate tests">
          <h2 style={{ fontSize: 14, fontWeight: 700 }}>Generate tests</h2>
          <div style={{ display: 'grid', gap: 6, fontSize: 12.5 }}>
            {ALL_KINDS.map((k) => <label key={k} style={{ display: 'flex', gap: 8 }}><input type="checkbox" checked={kinds.includes(k)} onChange={(e) => { setKinds(ALL_KINDS.filter((x) => (x === k ? e.target.checked : kinds.includes(x)))); setPreview(null); }} /> {CASE_KINDS[k]}</label>)}
          </div>
          <button type="button" className="btn btn-secondary" disabled={busy || !kinds.length} onClick={showPreview}>Preview</button>
          {preview && (
            <>
              <p style={{ fontSize: 13 }}><strong>{preview.cases.length}</strong> tests. Nothing has been sent or stored yet.</p>
              {preview.notes.map((n) => <p key={n} className="notice">{n}</p>)}
              <ul style={{ maxHeight: 240, overflowY: 'auto', fontSize: 12, paddingLeft: 16, overflowWrap: 'anywhere' }}>{preview.cases.map((c, i) => <li key={i}>{c.name}</li>)}</ul>
              <button type="button" className="btn btn-primary" disabled={busy || !preview.cases.length} onClick={create}>Create collection</button>
            </>
          )}
          {created && <p className="notice success">“{created.collectionName}” with {created.count} tests is ready. {created.environmentId && <>Fill in the values of its new <Link href="/environments" style={{ color: 'var(--info)' }}>environment</Link>, then </>}{created.environmentId ? 'open' : 'Open'} the <Link href={`/collections?collectionId=${created.collectionId}`} style={{ color: 'var(--info)' }}>collection</Link>.</p>}
        </div>
      </div>
    </section>
  );
}
