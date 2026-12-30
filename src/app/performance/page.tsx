'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Play, Square, XCircle } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, download, formatBytes, streamApi, withConfirmation } from '@/lib/client-api';
import { LOAD_LIMITS, type LoadPoint } from '@/lib/testing/load-engine';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';

const PROFILES = [
  ['load', 'Load: ramp up, then hold steady'], ['stress', 'Stress: raise users in four steps'],
  ['spike', 'Spike: sudden burst in the middle'], ['soak', 'Soak: steady for a long time'],
] as const;

export default function PerformancePage() {
  const { toast, confirm } = useToast();
  const workspaceId = useAppStore((s) => s.activeWorkspaceId);
  const environments = useAppStore((s) => s.environments);
  const environmentId = useAppStore((s) => s.activeEnvironmentId);
  const setEnvironment = useAppStore((s) => s.setActiveEnvironmentId);
  const settings = useAppStore((s) => s.settings);

  const [collections, setCollections] = useState<any[]>([]);
  const [collectionId, setCollectionId] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [config, setConfig] = useState({ profile: 'load', vus: 5, durationSec: 20, rampSec: 5, maxRps: 20, thinkTimeMs: 0, abortErrorRate: 50, thresholds: { p95Ms: '', errorRate: '1' } });
  const [running, setRunning] = useState(false);
  const [points, setPoints] = useState<LoadPoint[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [shown, setShown] = useState<any>(null);
  const [compareId, setCompareId] = useState('');
  const abort = useRef<AbortController | null>(null);

  const loadHistory = useCallback(async () => {
    try {
      setHistory(await api(`/api/performance?workspaceId=${encodeURIComponent(workspaceId)}`));
    } catch (err: any) {
      toast.error('Could not load earlier tests', err.message);
    }
  }, [workspaceId, toast]);
  useEffect(() => {
    loadHistory();
    api(`/api/collections?workspaceId=${encodeURIComponent(workspaceId)}`).then((list) => {
      setCollections(list);
      setCollectionId((prev) => (list.some((c: any) => c.id === prev) ? prev : list[0]?.id ?? ''));
    }).catch((err) => toast.error('Could not load collections', err.message));
  }, [workspaceId, loadHistory, toast]);
  useEffect(() => () => abort.current?.abort(), []);

  const requests: any[] = collections.find((c) => c.id === collectionId)?.requests ?? [];
  const field = (key: keyof typeof config, label: string, max: number, min = 0) => (
    <label className="field">{label}
      <input type="number" className="form-input" min={min} max={max} value={config[key] as number} onChange={(e) => setConfig({ ...config, [key]: e.target.value === '' ? '' : Number(e.target.value) })} />
    </label>
  );

  const start = async () => {
    if (!selected.length) return toast.warning('Choose at least one request');
    abort.current = new AbortController();
    setRunning(true);
    try {
      let finished: any = null;
      const outcome = await withConfirmation(confirm, async (flags) => {
        setPoints([]);
        setShown(null);
        await streamApi('/api/performance', { workspaceId, name, requestIds: selected, environmentId: environmentId || undefined, config, allowSelfSignedSsl: settings.allowSelfSignedSsl, timeoutMs: settings.defaultTimeoutMs, ...flags }, (event, data) => {
          if (event === 'point') setPoints((prev) => [...prev, data]);
          if (event === 'done') finished = data;
          if (event === 'error') throw new Error(data.error);
        }, abort.current!.signal);
        return true;
      });
      if (!outcome) return;
      if (finished) {
        setShown(finished);
        toast[finished.summary.result.passed ? 'success' : 'warning'](finished.summary.result.passed ? 'Load test passed' : 'Load test did not pass', finished.name);
      }
    } catch (err: any) {
      if (err.name === 'AbortError') {
        toast.info('Load test stopped');
        // The server stores the partial result once requests in flight have ended.
        await new Promise((r) => setTimeout(r, 1500));
      }
      else toast.error('Load test failed', err.message);
    } finally {
      setRunning(false);
      loadHistory();
    }
  };

  const result = shown?.summary?.result;
  const data: LoadPoint[] = shown?.summary?.points ?? points;
  const compare = history.find((r) => r.id === compareId)?.summary?.result;

  return (
    <div className="space-y-6">
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 800 }}>Performance tests</h1>
        <p className="hint">Send saved requests from many virtual users and measure latency, throughput and errors.</p>
      </div>
      <section className="glass-card space-y-4" aria-label="Test setup">
        <div className="field-grid">
          <label className="field">Test name (optional)<input className="form-input" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="field">Collection
            <select className="form-select" value={collectionId} onChange={(e) => { setCollectionId(e.target.value); setSelected([]); }}>
              {!collections.length && <option value="">No collections yet</option>}
              {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="field">Environment
            <select className="form-select" value={environmentId ?? ''} onChange={(e) => setEnvironment(e.target.value || null)}>
              <option value="">None</option>
              {environments.map((e) => <option key={e.id} value={e.id}>{e.name}{e.isProduction ? ' (production)' : ''}</option>)}
            </select>
          </label>
          <label className="field">Profile
            <select className="form-select" value={config.profile} onChange={(e) => setConfig({ ...config, profile: e.target.value })}>{PROFILES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
          </label>
        </div>
        <fieldset style={{ border: '1px solid var(--border-color)', borderRadius: 10, padding: '6px 12px', maxHeight: 190, overflow: 'auto' }}>
          <legend className="hint" style={{ padding: '0 6px' }}>Requests, sent in this order by each user ({selected.length} chosen)</legend>
          {requests.map((r) => (
            <label key={r.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '5px 0', fontSize: 12.5 }}>
              <input type="checkbox" checked={selected.includes(r.id)} onChange={(e) => setSelected(requests.map((x) => x.id).filter((id) => (id === r.id ? e.target.checked : selected.includes(id))))} />
              <span className={`badge badge-${r.method.toLowerCase()}`}>{r.method}</span> {r.name}
            </label>
          ))}
          {!requests.length && <p className="hint">Save a request to a collection first.</p>}
        </fieldset>
        <div className="field-grid">
          {field('vus', `Virtual users (max ${LOAD_LIMITS.vus})`, LOAD_LIMITS.vus, 1)}
          {field('durationSec', `Duration in seconds (max ${LOAD_LIMITS.durationSec})`, LOAD_LIMITS.durationSec, 1)}
          {['load', 'soak'].includes(config.profile) && field('rampSec', 'Ramp-up in seconds', LOAD_LIMITS.durationSec)}
          {field('maxRps', 'Max requests per second (0 = no cap)', LOAD_LIMITS.rps)}
          {field('thinkTimeMs', 'Pause between requests (ms)', 60000)}
          {field('abortErrorRate', 'Stop early above this error %', 100, 1)}
          <label className="field">Pass if p95 is at most (ms)<input type="number" min={0} className="form-input" placeholder="Not checked" value={config.thresholds.p95Ms} onChange={(e) => setConfig({ ...config, thresholds: { ...config.thresholds, p95Ms: e.target.value } })} /></label>
          <label className="field">Pass if errors are at most (%)<input type="number" min={0} max={100} className="form-input" placeholder="Not checked" value={config.thresholds.errorRate} onChange={(e) => setConfig({ ...config, thresholds: { ...config.thresholds, errorRate: e.target.value } })} /></label>
        </div>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          {running ? <button type="button" className="btn btn-danger" onClick={() => abort.current?.abort()}><Square size={14} /> Stop test</button> : <button type="button" className="btn btn-primary" onClick={start}><Play size={14} /> Start test</button>}
          <p className="hint">Only test services you are allowed to. Pre-request and test scripts do not run here; assertions do.</p>
        </div>
      </section>

      {(running || data.length > 0) && (
        <section className="space-y-4" aria-label="Results">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h2 style={{ fontSize: 16, fontWeight: 700 }}>{shown?.name ?? 'Running'}</h2>
            {result && <span style={{ display: 'inline-flex', gap: 5, alignItems: 'center', fontSize: 12.5, fontWeight: 600 }}>{result.passed ? <CheckCircle2 size={15} color="var(--success)" /> : <XCircle size={15} color="var(--danger)" />}{result.passed ? 'Passed' : 'Did not pass'}</span>}
            {result && result.stopReason !== 'completed' && <span className="hint">{result.stopReason === 'cancelled' ? 'Stopped before it finished' : 'Stopped early: too many errors'}</span>}
            {shown && (
              <span style={{ display: 'flex', gap: 8, marginLeft: 'auto', alignItems: 'center', flexWrap: 'wrap' }}>
                <select className="form-select" aria-label="Compare with" value={compareId} onChange={(e) => setCompareId(e.target.value)}>
                  <option value="">Compare with an earlier test</option>
                  {history.filter((r) => r.id !== shown.id).map((r) => <option key={r.id} value={r.id}>{new Date(r.createdAt).toLocaleString()}: {r.name}</option>)}
                </select>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => download(`load-test-${shown.id}.json`, JSON.stringify(shown, null, 2), 'application/json')}>Export JSON</button>
              </span>
            )}
          </div>
          {result ? <Tiles result={result} compare={compare} /> : <LiveTiles point={data[data.length - 1]} />}
          {result?.thresholds?.length > 0 && (
            <div className="glass-card" style={{ padding: 14 }}>
              {result.thresholds.map((t: any) => <p key={t.name} style={{ display: 'flex', gap: 7, alignItems: 'center', fontSize: 12.5, padding: '3px 0' }}>{t.passed ? <CheckCircle2 size={14} color="var(--success)" /> : <XCircle size={14} color="var(--danger)" />}{t.name}: {t.actual} (limit {t.limit})</p>)}
            </div>
          )}
          <Chart title="Latency (ms)" data={data} series={[['p50', 'p50', 1], ['p95', 'p95', 2], ['p99', 'p99', 3]]} />
          <div className="grid-cols-3">
            <Chart title="Requests per second" data={data} series={[['rps', 'Requests/s', 1]]} height={150} />
            <Chart title="Errors (%)" data={data} series={[['errorRate', 'Errors %', 1]]} height={150} />
            <Chart title="Virtual users" data={data} series={[['vus', 'Users', 1]]} height={150} />
          </div>
          <details className="glass-card" style={{ padding: 14 }}>
            <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>Data table</summary>
            <div className="table-wrapper" style={{ marginTop: 10, maxHeight: 320, overflow: 'auto' }}><table className="custom-table"><thead><tr><th>Second</th><th>Users</th><th>Requests/s</th><th>Errors %</th><th>p50</th><th>p95</th><th>p99</th></tr></thead><tbody>
              {data.map((p, i) => <tr key={i}><td>{p.t}</td><td>{p.vus}</td><td>{p.rps}</td><td>{p.errorRate}</td><td>{p.p50}</td><td>{p.p95}</td><td>{p.p99}</td></tr>)}
            </tbody></table></div>
          </details>
          {result && (
            <div className="grid-cols-2">
              <div className="glass-card" style={{ padding: 14 }}>
                <h3 style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>By request</h3>
                <div className="table-wrapper"><table className="custom-table"><thead><tr><th>Request</th><th>Sent</th><th>Failed</th><th>p95 ms</th></tr></thead><tbody>
                  {result.steps.map((s: any) => <tr key={s.name}><td>{s.name}</td><td>{s.requests}</td><td>{s.failed}</td><td>{s.latency.p95}</td></tr>)}
                </tbody></table></div>
              </div>
              <div className="glass-card" style={{ padding: 14 }}>
                <h3 style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Status codes and errors</h3>
                <div className="table-wrapper"><table className="custom-table"><thead><tr><th>Outcome</th><th>Count</th></tr></thead><tbody>
                  {Object.entries<number>(result.statusCodes).map(([code, n]) => <tr key={code}><td>{code === '0' ? 'No response' : `HTTP ${code}`}</td><td>{n}</td></tr>)}
                  {Object.entries<number>(result.errors).map(([e, n]) => <tr key={e}><td>{e}</td><td>{n}</td></tr>)}
                </tbody></table></div>
              </div>
            </div>
          )}
        </section>
      )}

      <section className="glass-card" style={{ padding: 14 }} aria-label="Earlier tests">
        <h2 style={{ fontSize: 14, fontWeight: 700, marginBottom: 8 }}>Earlier tests</h2>
        {!history.length ? <p className="hint">Finished tests are stored here.</p> : (
          <div className="table-wrapper"><table className="custom-table"><thead><tr><th>Test</th><th>When</th><th>Result</th><th>Requests</th><th>p95 ms</th><th>Errors %</th></tr></thead><tbody>
            {history.map((r) => (
              <tr key={r.id}><td><button type="button" style={{ color: 'var(--info)', textAlign: 'left', background: 'none', border: 0, cursor: 'pointer' }} disabled={running} onClick={() => { setShown(r); setCompareId(''); }}>{r.name}</button></td>
                <td>{new Date(r.createdAt).toLocaleString()}</td><td>{r.summary?.result?.passed ? 'Passed' : 'Did not pass'}</td><td>{r.totalTests}</td><td>{r.summary?.result?.latency.p95}</td><td>{r.summary?.result?.errorRate}</td></tr>
            ))}
          </tbody></table></div>
        )}
      </section>
    </div>
  );
}

function Tile({ label, value, note }: { label: string; value: React.ReactNode; note?: string }) {
  return <div className="glass-card" style={{ padding: 14 }}><div className="stat-label">{label}</div><div className="stat-value">{value}</div>{note && <div className="hint">{note}</div>}</div>;
}
function LiveTiles({ point }: { point?: LoadPoint }) {
  return <div className="grid-cols-4"><Tile label="Elapsed" value={`${point?.t ?? 0} s`} /><Tile label="Requests/s" value={point?.rps ?? 0} /><Tile label="p95 latency" value={`${point?.p95 ?? 0} ms`} /><Tile label="Errors" value={`${point?.errorRate ?? 0}%`} /></div>;
}
function Tiles({ result, compare }: { result: any; compare: any }) {
  const versus = (now: number, before: number | undefined, unit = '') => {
    if (before === undefined) return undefined;
    const change = before ? ` (${now >= before ? '+' : ''}${Math.round(((now - before) / before) * 100)}%)` : '';
    return `Earlier test: ${before}${unit}${change}`;
  };
  return (
    <div className="grid-cols-4">
      <Tile label="Requests" value={result.requests.toLocaleString()} note={versus(result.requests, compare?.requests) ?? `${formatBytes(result.bytes)} received`} />
      <Tile label="Requests/s" value={result.rps} note={versus(result.rps, compare?.rps) ?? `Peak ${result.peakVus} users`} />
      <Tile label="p95 latency" value={`${result.latency.p95} ms`} note={versus(result.latency.p95, compare?.latency.p95, ' ms') ?? `p50 ${result.latency.p50}, p99 ${result.latency.p99}, max ${result.latency.max}`} />
      <Tile label="Errors" value={`${result.errorRate}%`} note={versus(result.errorRate, compare?.errorRate, '%') ?? `${result.failed} failed`} />
    </div>
  );
}

function Chart({ title, data, series, height = 230 }: { title: string; data: LoadPoint[]; series: Array<[key: keyof LoadPoint, label: string, color: number]>; height?: number }) {
  const tick = { fill: 'var(--text-muted)', fontSize: 11 };
  return (
    <figure className="glass-card" style={{ padding: 14, minWidth: 0 }}>
      <figcaption style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12.5, fontWeight: 600, marginBottom: 8 }}>
        {title}
        {series.length > 1 && series.map(([key, label, color]) => <span key={key} style={{ display: 'inline-flex', gap: 5, alignItems: 'center', fontWeight: 400 }}><span style={{ width: 14, height: 2, background: `var(--series-${color})` }} />{label}</span>)}
      </figcaption>
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border-color)" vertical={false} />
          <XAxis dataKey="t" type="number" domain={[0, 'dataMax']} tick={tick} tickLine={false} axisLine={{ stroke: 'var(--border-color)' }} unit="s" minTickGap={30} />
          <YAxis tick={tick} tickLine={false} axisLine={false} width={46} domain={[0, 'auto']} />
          <Tooltip isAnimationActive={false} cursor={{ stroke: 'var(--text-dim)' }} labelFormatter={(t) => `${t} s`} contentStyle={{ background: 'var(--bg-sidebar)', border: '1px solid var(--border-color)', borderRadius: 8, fontSize: 12 }} itemStyle={{ color: 'var(--text-main)' }} labelStyle={{ color: 'var(--text-muted)' }} />
          {series.map(([key, label, color]) => <Line key={key} dataKey={key} name={label} stroke={`var(--series-${color})`} strokeWidth={2} dot={data.length < 2} activeDot={{ r: 4 }} isAnimationActive={false} />)}
        </LineChart>
      </ResponsiveContainer>
    </figure>
  );
}
