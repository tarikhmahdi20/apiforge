'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Trash2, Upload } from 'lucide-react';
import { api } from '@/lib/client-api';
import type { ContractChange, Severity } from '@/lib/testing/openapi';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';
import SpecTools from '@/components/SpecTools';

interface Spec { id: string; name: string; version: string; createdAt: string }
const LABEL: Record<Severity, [string, string]> = { breaking: ['Breaking', 'var(--danger)'], warning: ['Check', 'var(--warning)'], info: ['Compatible', 'var(--success)'] };

export default function ContractsPage() {
  const { toast, confirm } = useToast();
  const workspaceId = useAppStore((s) => s.activeWorkspaceId);
  const [specs, setSpecs] = useState<Spec[]>([]);
  const [content, setContent] = useState('');
  const [name, setName] = useState('');
  const [version, setVersion] = useState('');
  const [beforeId, setBefore] = useState('');
  const [afterId, setAfter] = useState('');
  const [diff, setDiff] = useState<{ changes: ContractChange[]; compatible: boolean } | null>(null);
  const [filter, setFilter] = useState<Severity | ''>('');

  const load = useCallback(() => {
    api<Spec[]>(`/api/specs?workspaceId=${encodeURIComponent(workspaceId)}`).then((list) => {
      setSpecs(list);
      setDiff(null);
      setAfter(list[0]?.id ?? '');
      setBefore((list.find((s, i) => i > 0 && s.name === list[0].name) ?? list[1])?.id ?? '');
    }).catch((err) => toast.error('Could not load specifications', err.message));
  }, [workspaceId, toast]);
  useEffect(load, [load]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const spec = await api('/api/specs', { workspaceId, content, name: name || undefined, version: version || undefined });
      toast.success('Specification stored', `${spec.name} ${spec.version}`);
      setContent('');
      setName('');
      setVersion('');
      load();
    } catch (err: any) {
      toast.error('Could not store the specification', err.message);
    }
  };
  const remove = async (spec: Spec) => {
    if (!(await confirm({ title: 'Delete this specification?', message: `${spec.name} ${spec.version} will be deleted. Collections are not affected.`, confirmLabel: 'Delete', danger: true }))) return;
    try {
      await api(`/api/specs?id=${encodeURIComponent(spec.id)}`, undefined, 'DELETE');
      load();
    } catch (err: any) {
      toast.error('Could not delete the specification', err.message);
    }
  };
  const compare = async () => {
    try {
      setDiff(await api('/api/specs/diff', { beforeId, afterId }));
      setFilter('');
    } catch (err: any) {
      toast.error('Could not compare', err.message);
    }
  };
  const options = specs.map((s) => <option key={s.id} value={s.id}>{s.name} {s.version}</option>);
  const changes = diff?.changes.filter((c) => !filter || c.severity === filter) ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 800 }}>API contracts</h1>
        <p className="hint">Store OpenAPI versions, find breaking changes between them, and check live responses in the <Link href="/collection-runner" style={{ color: 'var(--info)' }}>Collection Runner</Link>.</p>
      </div>
      <div className="split-pane">
        <form className="glass-card space-y-4" onSubmit={add}>
          <h2 style={{ fontSize: 14, fontWeight: 700 }}>Add a specification</h2>
          <label className="btn btn-secondary" style={{ cursor: 'pointer' }}><Upload size={14} /> Choose JSON or YAML file
            <input type="file" accept=".json,.yaml,.yml" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setContent(await f.text()); }} />
          </label>
          <label className="field">OpenAPI 3 or Swagger 2 document<textarea required className="form-input font-mono" rows={9} value={content} onChange={(e) => setContent(e.target.value)} /></label>
          <div className="field-grid">
            <label className="field">Name<input className="form-input" placeholder="From the document" value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label className="field">Version<input className="form-input" placeholder="From the document" value={version} onChange={(e) => setVersion(e.target.value)} /></label>
          </div>
          <button type="submit" className="btn btn-primary">Store specification</button>
        </form>
        <section className="glass-card" aria-label="Stored specifications">
          <h2 style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>Stored versions</h2>
          {!specs.length ? <p className="hint">Nothing stored yet.</p> : specs.map((s) => (
            <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderBottom: '1px solid var(--border-color)', fontSize: 13 }}>
              <strong style={{ overflowWrap: 'anywhere' }}>{s.name}</strong><span>{s.version}</span><span className="hint" style={{ marginLeft: 'auto' }}>{new Date(s.createdAt).toLocaleDateString()}</span>
              <button type="button" className="icon-btn" aria-label={`Delete ${s.name} ${s.version}`} onClick={() => remove(s)}><Trash2 size={14} /></button>
            </div>
          ))}
        </section>
      </div>
      {specs.length > 0 && <SpecTools specs={specs} workspaceId={workspaceId} />}
      {specs.length > 1 && (
        <section className="glass-card space-y-4" aria-label="Compare versions">
          <h2 style={{ fontSize: 14, fontWeight: 700 }}>Compare versions</h2>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label className="field">Old version<select className="form-select" value={beforeId} onChange={(e) => { setBefore(e.target.value); setDiff(null); }}>{options}</select></label>
            <label className="field">New version<select className="form-select" value={afterId} onChange={(e) => { setAfter(e.target.value); setDiff(null); }}>{options}</select></label>
            <button type="button" className="btn btn-primary" disabled={!beforeId || beforeId === afterId} onClick={compare}>Compare</button>
          </div>
          {diff && (
            <>
              <p className={`notice ${diff.compatible ? 'success' : 'error'}`}>{diff.compatible ? 'Existing clients should keep working.' : 'Existing clients can break with this change.'}</p>
              {diff.changes.length > 0 && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} role="group" aria-label="Filter changes">
                  <button type="button" aria-pressed={!filter} className={`btn btn-sm ${filter ? 'btn-secondary' : 'btn-primary'}`} onClick={() => setFilter('')}>All {diff.changes.length}</button>
                  {(Object.keys(LABEL) as Severity[]).map((s) => <button key={s} type="button" aria-pressed={filter === s} className={`btn btn-sm ${filter === s ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setFilter(s)}>{LABEL[s][0]} {diff.changes.filter((c) => c.severity === s).length}</button>)}
                </div>
              )}
              {!diff.changes.length ? <p className="hint">No differences found.</p> : (
                <div className="table-wrapper"><table className="custom-table"><thead><tr><th>Impact</th><th>Operation</th><th>Location</th><th>Change</th></tr></thead><tbody>
                  {changes.map((c, i) => <tr key={i}><td style={{ color: LABEL[c.severity][1], fontWeight: 600 }}>{LABEL[c.severity][0]}</td><td className="font-mono">{c.operation}</td><td className="font-mono">{c.location}</td><td>{c.message}</td></tr>)}
                </tbody></table></div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
