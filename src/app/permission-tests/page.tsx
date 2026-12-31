'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus, Trash2 } from 'lucide-react';
import { api, withConfirmation } from '@/lib/client-api';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';

interface Identity { id: string; name: string; environmentId: string | null; anonymous: boolean }
interface Plan { id?: string; name: string; requestIds: string[]; identities: Identity[]; expected: Record<string, Record<string, 'allow' | 'deny'>> }
const newId = () => Math.random().toString(36).slice(2, 10);
const blank = (): Plan => ({ name: '', requestIds: [], identities: [{ id: newId(), name: 'Admin', environmentId: null, anonymous: false }, { id: newId(), name: 'Not signed in', environmentId: null, anonymous: true }], expected: {} });

export default function PermissionTestsPage() {
  const { toast, confirm } = useToast();
  const workspaceId = useAppStore((s) => s.activeWorkspaceId);
  const environments = useAppStore((s) => s.environments);
  const settings = useAppStore((s) => s.settings);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [collections, setCollections] = useState<any[]>([]);
  const [plan, setPlan] = useState<Plan>(blank);
  const [collectionId, setCollectionId] = useState('');
  const [run, setRun] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Plan[]>(`/api/permission-plans?workspaceId=${encodeURIComponent(workspaceId)}`).then(setPlans).catch((err) => toast.error('Could not load permission tests', err.message)), [workspaceId, toast]);
  useEffect(() => {
    setPlan(blank());
    setRun(null);
    load();
    api(`/api/collections?workspaceId=${encodeURIComponent(workspaceId)}`).then((list) => {
      setCollections(list);
      setCollectionId(list[0]?.id ?? '');
    }).catch((err) => toast.error('Could not load collections', err.message));
  }, [load, workspaceId, toast]);

  const update = (patch: Partial<Plan>) => {
    setPlan((p) => ({ ...p, ...patch }));
    setRun(null);
  };
  const setIdentity = (i: number, patch: Partial<Identity>) => update({ identities: plan.identities.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const allowed = (requestId: string, identityId: string) => plan.expected[requestId]?.[identityId] === 'allow';
  const setAllowed = (requestId: string, identityId: string, allow: boolean) => update({ expected: { ...plan.expected, [requestId]: { ...plan.expected[requestId], [identityId]: allow ? 'allow' : 'deny' } } });
  const requests = new Map<string, any>(collections.flatMap((c) => c.requests.map((r: any) => [r.id, r])));
  const missing = plan.requestIds.filter((id) => collections.length && !requests.has(id));

  const save = async () => {
    const saved = await api<Plan>('/api/permission-plans', { ...plan, workspaceId });
    setPlan(saved);
    load();
    return saved;
  };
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
  const start = () => act('Could not run the permission test', async () => {
    const { id } = await save();
    const result = await withConfirmation(confirm, (flags) => api('/api/permission-plans/run', { id, allowSelfSignedSsl: settings.allowSelfSignedSsl, timeoutMs: settings.defaultTimeoutMs, ...flags }));
    if (result) setRun(result);
  });
  const remove = async () => {
    if (!plan.id || !(await confirm({ title: 'Delete this permission test?', message: `“${plan.name}” will be deleted. Stored results are kept.`, confirmLabel: 'Delete', danger: true }))) return;
    act('Could not delete the permission test', async () => {
      await api(`/api/permission-plans?id=${plan.id}`, undefined, 'DELETE');
      setPlan(blank());
      load();
    });
  };
  const failures = run?.results.filter((r: any) => r.status === 'FAILED') ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 800 }}>Permission tests</h1>
        <p className="hint">Send the same requests as different users and check that each one only reaches what they should. Every request is really sent, so use a test system.</p>
      </div>
      <section className="glass-card space-y-4" aria-label="Permission test">
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label className="field" style={{ flex: '1 1 180px' }}>Open<select className="form-select" value={plan.id ?? ''} onChange={(e) => { setPlan(plans.find((p) => p.id === e.target.value) ?? blank()); setRun(null); }}><option value="">New permission test</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label className="field" style={{ flex: '1 1 180px' }}>Name<input className="form-input" value={plan.name} onChange={(e) => update({ name: e.target.value })} /></label>
          {plan.id && <button type="button" className="btn btn-danger" disabled={busy} onClick={remove}>Delete</button>}
        </div>

        <h2 style={{ fontSize: 14, fontWeight: 700 }}>Who</h2>
        <p className="hint">Create one environment for each user, with that user&apos;s token in the same variable. “No credentials” removes authentication, credential headers and cookies.</p>
        {plan.identities.map((x, i) => (
          <div key={x.id} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input className="form-input" style={{ flex: '1 1 140px', width: 'auto' }} aria-label="Identity name" value={x.name} onChange={(e) => setIdentity(i, { name: e.target.value })} />
            <select className="form-select" style={{ flex: '1 1 140px' }} aria-label={`Environment of ${x.name}`} value={x.environmentId ?? ''} onChange={(e) => setIdentity(i, { environmentId: e.target.value || null })}><option value="">No environment</option>{environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
            <label style={{ display: 'flex', gap: 6, fontSize: 12.5 }}><input type="checkbox" checked={x.anonymous} onChange={(e) => setIdentity(i, { anonymous: e.target.checked })} /> No credentials</label>
            <button type="button" className="icon-btn" aria-label={`Remove ${x.name}`} disabled={plan.identities.length < 2} onClick={() => update({ identities: plan.identities.filter((_, j) => j !== i) })}><Trash2 size={13} /></button>
          </div>
        ))}
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => update({ identities: [...plan.identities, { id: newId(), name: '', environmentId: null, anonymous: false }] })}><Plus size={13} /> Add identity</button>

        <h2 style={{ fontSize: 14, fontWeight: 700 }}>What each may do</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label className="field" style={{ flex: '1 1 200px' }}>Collection<select className="form-select" value={collectionId} onChange={(e) => setCollectionId(e.target.value)}>{collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label className="field" style={{ flex: '1 1 200px' }}>Add a request
            <select className="form-select" value="" onChange={(e) => {
              const ids = e.target.value === '*' ? collections.find((c) => c.id === collectionId).requests.map((r: any) => r.id) : [e.target.value];
              update({ requestIds: [...new Set([...plan.requestIds, ...ids])] });
            }}>
              <option value="">Choose</option><option value="*">All requests of this collection</option>
              {(collections.find((c) => c.id === collectionId)?.requests ?? []).filter((r: any) => !plan.requestIds.includes(r.id)).map((r: any) => <option key={r.id} value={r.id}>{r.method} {r.name}</option>)}
            </select>
          </label>
        </div>
        {missing.length > 0 && <p className="notice error">{missing.length} request(s) of this test were deleted. <button type="button" className="btn btn-secondary btn-sm" onClick={() => update({ requestIds: plan.requestIds.filter((id) => !missing.includes(id)) })}>Remove them</button></p>}
        {plan.requestIds.length > 0 && (
          <div className="table-wrapper"><table className="custom-table"><thead><tr><th>Request</th>{plan.identities.map((x) => <th key={x.id}>{x.name || 'Unnamed'}</th>)}<th><span className="sr-only">Remove</span></th></tr></thead><tbody>
            {plan.requestIds.filter((id) => requests.has(id)).map((id) => {
              const r = requests.get(id);
              return (
                <tr key={id}><td>{r.method} {r.name}</td>
                  {plan.identities.map((x) => <td key={x.id}><label style={{ display: 'flex', gap: 6, whiteSpace: 'nowrap', color: allowed(id, x.id) ? 'var(--success)' : 'var(--text-muted)' }}><input type="checkbox" aria-label={`${x.name} may call ${r.name}`} checked={allowed(id, x.id)} onChange={(e) => setAllowed(id, x.id, e.target.checked)} /> {allowed(id, x.id) ? 'Allowed' : 'Refused'}</label></td>)}
                  <td><button type="button" className="icon-btn" aria-label={`Remove ${r.name}`} onClick={() => update({ requestIds: plan.requestIds.filter((y) => y !== id) })}><Trash2 size={13} /></button></td></tr>
              );
            })}
          </tbody></table></div>
        )}
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-primary" disabled={busy || !plan.requestIds.length || !plan.name.trim()} onClick={start}>{busy ? 'Working' : 'Save and run'}</button>
          <button type="button" className="btn btn-secondary" disabled={busy || !plan.requestIds.length || !plan.name.trim()} onClick={() => act('Could not save the permission test', async () => { await save(); toast.success('Permission test saved'); })}>Save</button>
        </div>
        <p className="hint">2xx counts as access. 401, 403, 404 and redirects count as a refusal. Anything else fails the check, because it proves neither.</p>
      </section>
      {run && (
        <section className="glass-card space-y-4" aria-label="Result">
          <p className={`notice ${failures.length ? 'error' : 'success'}`}>{failures.length ? `${failures.length} of ${run.totalTests} checks failed.` : `All ${run.totalTests} checks passed.`} <Link href={`/reports?runId=${run.id}`} style={{ color: 'var(--info)' }}>Open report</Link></p>
          <div className="table-wrapper"><table className="custom-table"><thead><tr><th>Result</th><th>Request</th><th>Details</th></tr></thead><tbody>
            {[...run.results].sort((a: any, b: any) => a.status.localeCompare(b.status)).map((r: any) => <tr key={r.id}><td style={{ color: r.status === 'PASSED' ? 'var(--success)' : 'var(--danger)', fontWeight: 600 }}>{r.status === 'PASSED' ? 'Passed' : 'Failed'}</td><td>{r.method} {r.requestName}</td><td>{r.assertions[0]?.message}</td></tr>)}
          </tbody></table></div>
        </section>
      )}
    </div>
  );
}
