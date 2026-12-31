'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { api, withConfirmation } from '@/lib/client-api';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';

interface Schedule {
  id: string; name: string; cron: string; enabled: boolean; collectionId: string | null; suiteId: string | null; environmentId: string | null; notifyOn: string; keepRuns: number; webhookHost: string;
  nextRunAt: string | null; lastRunAt: string | null; lastStatus: string | null; lastMessage: string | null; testRuns: Array<{ id: string; status: string; passRate: number; createdAt: string }>;
}
interface Draft { id?: string; name: string; cron: string; target: string; environmentId: string; notifyOn: string; keepRuns: number; webhookUrl: string; webhookHost: string; removeWebhook: boolean }
const PRESETS: Array<[string, string]> = [['*/15 * * * *', 'Every 15 minutes'], ['0 * * * *', 'Every hour'], ['0 9 * * *', 'Every day at 09:00'], ['0 9 * * 1-5', 'Monday to Friday at 09:00'], ['0 9 * * 1', 'Every Monday at 09:00']];
const NOTIFY: Record<string, string> = { failure: 'When a run fails', change: 'When the result changes', always: 'After every run' };
const when = (d: string | null) => (d ? new Date(d).toLocaleString() : '-');
const STATUS: Record<string, [string, string]> = { COMPLETED: ['Passed', 'var(--success)'], FAILED: ['Failed', 'var(--danger)'], ERROR: ['Could not run', 'var(--danger)'] };

export default function SchedulesPage() {
  const { toast, confirm } = useToast();
  const workspaceId = useAppStore((s) => s.activeWorkspaceId);
  const environments = useAppStore((s) => s.environments);
  const [schedules, setSchedules] = useState<Schedule[] | null>(null);
  const [collections, setCollections] = useState<any[]>([]);
  const [suites, setSuites] = useState<any[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [running, setRunning] = useState('');

  const load = useCallback(() => api<Schedule[]>(`/api/schedules?workspaceId=${encodeURIComponent(workspaceId)}`).then(setSchedules).catch((err) => toast.error('Could not load schedules', err.message)), [workspaceId, toast]);
  useEffect(() => {
    load();
    const query = `?workspaceId=${encodeURIComponent(workspaceId)}`;
    Promise.all([api(`/api/collections${query}`), api(`/api/test-suites${query}`)]).then(([c, s]) => {
      setCollections(c);
      setSuites(s);
    }).catch((err) => toast.error('Could not load collections and suites', err.message));
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [load, workspaceId, toast]);

  const open = (s?: Schedule) => setDraft(s
    ? { id: s.id, name: s.name, cron: s.cron, target: s.suiteId ? `suite:${s.suiteId}` : `collection:${s.collectionId}`, environmentId: s.environmentId ?? '', notifyOn: s.notifyOn, keepRuns: s.keepRuns, webhookUrl: '', webhookHost: s.webhookHost, removeWebhook: false }
    : { name: '', cron: '0 9 * * *', target: collections[0] ? `collection:${collections[0].id}` : suites[0] ? `suite:${suites[0].id}` : '', environmentId: '', notifyOn: 'failure', keepRuns: 100, webhookUrl: '', webhookHost: '', removeWebhook: false });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    const [kind, targetId] = [draft.target.slice(0, draft.target.indexOf(':')), draft.target.slice(draft.target.indexOf(':') + 1)];
    try {
      const saved = await withConfirmation(confirm, (flags) => api('/api/schedules', {
        id: draft.id, workspaceId, name: draft.name, cron: draft.cron, collectionId: kind === 'collection' ? targetId : null, suiteId: kind === 'suite' ? targetId : null, environmentId: draft.environmentId || null, notifyOn: draft.notifyOn, keepRuns: draft.keepRuns,
        ...(draft.removeWebhook ? { webhookUrl: '' } : draft.webhookUrl ? { webhookUrl: draft.webhookUrl } : {}), ...flags,
      }));
      if (!saved) return;
      toast.success('Schedule saved', saved.nextRunAt ? `Next run: ${when(saved.nextRunAt)}` : 'It is paused.');
      setDraft(null);
      load();
    } catch (err: any) {
      toast.error('Could not save the schedule', err.message);
    }
  };
  const act = async (label: string, action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (err: any) {
      toast.error(label, err.message);
    }
    load();
  };
  const runNow = async (s: Schedule) => {
    setRunning(s.id);
    await act('Could not run the schedule', async () => {
      const r = await api('/api/schedules/run', { id: s.id });
      (r.status === 'COMPLETED' ? toast.success : toast.error)(`${s.name}: ${STATUS[r.status]?.[0] ?? r.status}`, r.message);
    });
    setRunning('');
  };
  const toggle = (s: Schedule) => act('Could not change the schedule', () => withConfirmation(confirm, (flags) => api('/api/schedules', { id: s.id, enabled: !s.enabled, ...flags })));
  const remove = async (s: Schedule) => {
    if (await confirm({ title: 'Delete this schedule?', message: `“${s.name}” will no longer run. Its stored runs are kept.`, confirmLabel: 'Delete', danger: true })) act('Could not delete the schedule', () => api(`/api/schedules?id=${s.id}`, undefined, 'DELETE'));
  };
  const targetName = (s: Schedule) => (s.suiteId ? suites.find((x) => x.id === s.suiteId)?.name : collections.find((x) => x.id === s.collectionId)?.name) ?? 'Deleted';
  const set = (patch: Partial<Draft>) => setDraft((d) => d && { ...d, ...patch });
  const custom = draft && !PRESETS.some(([c]) => c === draft.cron);

  return (
    <div className="space-y-6">
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 800 }}>Schedules</h1>
          <p className="hint">Run a collection or suite automatically and get an alert. Schedules only run while the APIForge server is running; missed times run once when it starts again.</p>
        </div>
        <button type="button" className="btn btn-primary" disabled={!collections.length && !suites.length} onClick={() => open()}><Plus size={14} /> New schedule</button>
      </div>
      <section className="glass-card" aria-label="Schedules">
        {!schedules ? <p className="hint">Loading</p> : !schedules.length ? <p className="hint">Nothing is scheduled yet.{!collections.length && !suites.length && ' Create a collection or suite first.'}</p> : (
          <div className="table-wrapper"><table className="custom-table"><thead><tr><th>Name</th><th>Runs</th><th>Next</th><th>Last result</th><th>Recent runs</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>
            {schedules.map((s) => (
              <tr key={s.id}>
                <td><strong>{s.name}</strong><div className="hint">{targetName(s)}{s.environmentId && `, ${environments.find((x) => x.id === s.environmentId)?.name ?? 'deleted environment'}`}</div></td>
                <td>{PRESETS.find(([c]) => c === s.cron)?.[1] ?? <span className="font-mono">{s.cron}</span>}{s.webhookHost && <div className="hint">Alert: {NOTIFY[s.notifyOn].toLowerCase()} ({s.webhookHost})</div>}</td>
                <td>{s.enabled ? when(s.nextRunAt) : 'Paused'}</td>
                <td>{s.lastStatus ? <><span style={{ color: STATUS[s.lastStatus]?.[1], fontWeight: 600 }}>{STATUS[s.lastStatus]?.[0] ?? s.lastStatus}</span><div className="hint">{when(s.lastRunAt)}<br />{s.lastMessage}</div></> : '-'}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{[...s.testRuns].reverse().map((r) => <Link key={r.id} href={`/reports?runId=${r.id}`} title={`${when(r.createdAt)}: ${r.passRate}%`} aria-label={`Report of ${when(r.createdAt)}, ${r.status === 'COMPLETED' ? 'passed' : 'failed'}`} style={{ color: r.status === 'COMPLETED' ? 'var(--success)' : 'var(--danger)', padding: 3 }}>{r.status === 'COMPLETED' ? '✓' : '✗'}</Link>)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => toggle(s)}>{s.enabled ? 'Pause' : 'Resume'}</button>
                  <button type="button" className="icon-btn" disabled={!!running} aria-label={`Run ${s.name} now`} onClick={() => runNow(s)}><Play size={14} className={running === s.id ? 'animate-pulse' : ''} /></button>
                  <button type="button" className="icon-btn" aria-label={`Edit ${s.name}`} onClick={() => open(s)}><Pencil size={14} /></button>
                  <button type="button" className="icon-btn" aria-label={`Delete ${s.name}`} onClick={() => remove(s)}><Trash2 size={14} /></button>
                </td>
              </tr>
            ))}
          </tbody></table></div>
        )}
      </section>
      {draft && (
        <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && setDraft(null)}>
          <form className="glass-panel space-y-4" role="dialog" aria-modal="true" aria-label={draft.id ? 'Edit schedule' : 'New schedule'} style={{ width: '100%', maxWidth: 520, padding: 22, maxHeight: '90vh', overflowY: 'auto' }} onSubmit={save} onKeyDown={(e) => e.key === 'Escape' && setDraft(null)}>
            <h2 style={{ fontSize: 15, fontWeight: 700 }}>{draft.id ? 'Edit schedule' : 'New schedule'}</h2>
            <label className="field">Name<input autoFocus required className="form-input" value={draft.name} onChange={(e) => set({ name: e.target.value })} /></label>
            <div className="field-grid">
              <label className="field">Run
                <select required className="form-select" value={draft.target} onChange={(e) => set({ target: e.target.value })}>
                  <optgroup label="Collections">{collections.map((c) => <option key={c.id} value={`collection:${c.id}`}>{c.name}</option>)}</optgroup>
                  <optgroup label="Test suites">{suites.map((c) => <option key={c.id} value={`suite:${c.id}`}>{c.name}</option>)}</optgroup>
                </select>
              </label>
              <label className="field">Environment<select className="form-select" value={draft.environmentId} onChange={(e) => set({ environmentId: e.target.value })}><option value="">{draft.target.startsWith('suite:') ? 'As set in the suite' : 'None'}</option>{environments.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
              <label className="field">When<select className="form-select" value={custom ? '' : draft.cron} onChange={(e) => set({ cron: e.target.value })}>{PRESETS.map(([c, l]) => <option key={c} value={c}>{l}</option>)}<option value="">Custom</option></select></label>
              {custom && <label className="field">Cron expression<input required className="form-input font-mono" placeholder="minute hour day month weekday" value={draft.cron} onChange={(e) => set({ cron: e.target.value })} /></label>}
              <label className="field">Runs to keep<input type="number" min={1} max={5000} className="form-input" value={draft.keepRuns} onChange={(e) => set({ keepRuns: Number(e.target.value) })} /></label>
            </div>
            <p className="hint">Times are in the server&apos;s time zone. Older runs of this schedule are deleted.</p>
            <label className="field">Webhook for alerts (Slack, Teams, Discord or your own)
              <input type="url" className="form-input font-mono" autoComplete="off" disabled={draft.removeWebhook} placeholder={draft.webhookHost ? `Stored (${draft.webhookHost}). Enter a new one to replace it.` : 'https://hooks.example.com/...'} value={draft.webhookUrl} onChange={(e) => set({ webhookUrl: e.target.value })} />
            </label>
            {draft.webhookHost && <label style={{ display: 'flex', gap: 8, fontSize: 12.5 }}><input type="checkbox" checked={draft.removeWebhook} onChange={(e) => set({ removeWebhook: e.target.checked })} /> Remove the stored webhook</label>}
            <label className="field">Send an alert<select className="form-select" value={draft.notifyOn} onChange={(e) => set({ notifyOn: e.target.value })}>{Object.entries(NOTIFY).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setDraft(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Save</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
