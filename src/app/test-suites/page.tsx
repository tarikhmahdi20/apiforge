'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import {
  CheckSquare,
  Plus,
  Play,
  Edit3,
  Trash2,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Square,
  Upload,
  X,
  Save,
  ArrowUpRight,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';
import { api, streamApi, withConfirmation } from '@/lib/client-api';
import { parseDatasetFile, type DataRow } from '@/lib/dataset';

export default function TestSuitesPage() {
  const { toast, confirm } = useToast();
  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const environments = useAppStore((s) => s.environments);
  const activeEnvironmentId = useAppStore((s) => s.activeEnvironmentId);
  const collectionsRefreshTick = useAppStore((s) => s.collectionsRefreshTick);

  const [testSuites, setTestSuites] = useState<any[]>([]);
  const [collections, setCollections] = useState<any[]>([]);

  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('REGRESSION');
  const [suiteEnvId, setSuiteEnvId] = useState('');
  const [selectedReqIds, setSelectedReqIds] = useState<string[]>([]);

  const [runningSuiteId, setRunningSuiteId] = useState<string | null>(null);
  const [suiteRunResult, setSuiteRunResult] = useState<any>(null);
  const settings = useAppStore((s) => s.settings);
  const [specs, setSpecs] = useState<Array<{ id: string; name: string; version: string }>>([]);
  const [runDialog, setRunDialog] = useState<any>(null);
  const [dataset, setDataset] = useState<{ name: string; rows: DataRow[] } | null>(null);
  const [iterations, setIterations] = useState(1);
  const [contractSpecId, setContractSpecId] = useState('');
  const [progress, setProgress] = useState({ step: 0, total: 0, label: '', failed: 0 });
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setContractSpecId('');
    api(`/api/specs?workspaceId=${encodeURIComponent(activeWorkspaceId)}`).then(setSpecs).catch(() => setSpecs([]));
  }, [activeWorkspaceId]);

  const fetchData = useCallback(async () => {
    try {
      const ws = encodeURIComponent(activeWorkspaceId || 'default-workspace-id');
      const [suitesRes, colsRes] = await Promise.all([
        fetch(`/api/test-suites?workspaceId=${ws}`),
        fetch(`/api/collections?workspaceId=${ws}`),
      ]);
      const [suitesData, colsData] = await Promise.all([suitesRes.json(), colsRes.json()]);
      if (Array.isArray(suitesData)) setTestSuites(suitesData);
      if (Array.isArray(colsData)) setCollections(colsData);
    } catch {}
  }, [activeWorkspaceId]);

  useEffect(() => {
    fetchData();
  }, [fetchData, collectionsRefreshTick]);

  const openCreateModal = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setCategory('REGRESSION');
    setSuiteEnvId(activeEnvironmentId || '');
    setSelectedReqIds([]);
    setShowModal(true);
  };

  const openEditModal = (suite: any) => {
    setEditingId(suite.id);
    setName(suite.name || '');
    setDescription(suite.description || '');
    setCategory(suite.category || 'REGRESSION');
    setSuiteEnvId(suite.environmentId || '');
    setSelectedReqIds(Array.isArray(suite.requestIds) ? suite.requestIds : []);
    setShowModal(true);
  };

  const toggleReqSelection = (reqId: string) => {
    setSelectedReqIds((prev) =>
      prev.includes(reqId) ? prev.filter((id) => id !== reqId) : [...prev, reqId]
    );
  };

  const toggleEntireCollection = (col: any) => {
    const colReqIds = (col.requests || []).map((r: any) => r.id);
    const allSelected = colReqIds.every((id: string) => selectedReqIds.includes(id));
    if (allSelected) {
      setSelectedReqIds((prev) => prev.filter((id) => !colReqIds.includes(id)));
    } else {
      setSelectedReqIds((prev) => Array.from(new Set([...prev, ...colReqIds])));
    }
  };

  const handleSaveSuite = async () => {
    if (!name.trim()) {
      toast.warning('Suite Name Required', 'Provide a name for the test suite.');
      return;
    }

    try {
      const method = editingId ? 'PUT' : 'POST';
      const res = await fetch('/api/test-suites', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingId || undefined,
          workspaceId: activeWorkspaceId,
          name: name.trim(),
          description,
          category,
          environmentId: suiteEnvId || null,
          requestIds: selectedReqIds,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save suite');
      toast.success(editingId ? 'Suite Updated' : 'Suite Created', `"${data.name}" saved.`);
      setShowModal(false);
      fetchData();
    } catch (err: any) {
      toast.error('Save Failed', err.message);
    }
  };

  const handleDeleteSuite = async (suite: any) => {
    const ok = await confirm({
      title: 'Delete Test Suite?',
      message: `Delete test suite "${suite.name}"?`,
      confirmLabel: 'Delete Suite',
      danger: true,
    });
    if (!ok) return;
    try {
      await fetch(`/api/test-suites?id=${encodeURIComponent(suite.id)}`, { method: 'DELETE' });
      toast.success('Suite Deleted');
      fetchData();
    } catch (err: any) {
      toast.error('Delete Failed', err.message);
    }
  };

  const handleRunSuite = async (suite: any) => {
    const reqIds: string[] = Array.isArray(suite.requestIds) ? suite.requestIds : [];
    if (reqIds.length === 0) {
      toast.warning(
        'Empty Suite',
        `Suite "${suite.name}" has 0 endpoints assigned. Click Edit to pick endpoints from your collections.`
      );
      return;
    }

    setRunDialog(null);
    setRunningSuiteId(suite.id);
    setSuiteRunResult(null);
    setProgress({ step: 0, total: 0, label: 'Starting', failed: 0 });
    const controller = (abortRef.current = new AbortController());
    try {
      let run: any = null;
      const body = {
        workspaceId: activeWorkspaceId,
        suiteId: suite.id,
        runName: `Suite Run: ${suite.name}`,
        environmentId: suite.environmentId || activeEnvironmentId || undefined,
        iterations,
        datasetRows: dataset?.rows,
        contractSpecId: contractSpecId || undefined,
        allowSelfSignedSsl: settings.allowSelfSignedSsl,
        timeoutMs: settings.defaultTimeoutMs,
        blockDestructive: settings.prodProtection && settings.blockDestructive,
      };
      const started = await withConfirmation(confirm, async (flags) => {
        await streamApi('/api/runner/stream', { ...body, ...flags }, (event, payload) => {
          if (event === 'step_start') setProgress((p) => ({ ...p, step: payload.stepNumber, total: payload.totalPlannedSteps, label: `${payload.method} ${payload.requestName}` }));
          else if (event === 'step_result') setProgress((p) => ({ ...p, step: payload.stepNumber, total: payload.totalPlannedSteps, failed: payload.failedCount }));
          else if (event === 'done') run = payload.testRun;
          else if (event === 'error') throw new Error(payload.error);
        }, controller.signal);
        return true;
      });
      if (!started) return;
      if (!run) throw new Error('The connection closed before the run finished.');
      setSuiteRunResult({ suiteName: suite.name, ...run });
      const summary = `${run.passedTests}/${run.totalTests} passed (${run.passRate}%)`;
      if (run.failedTests > 0) toast.error('Suite failed', summary);
      else toast.success('Suite passed', summary);
      fetchData();
    } catch (err: any) {
      if (err.name === 'AbortError') toast.info('Run stopped');
      else toast.error('Could not run the suite', err.message);
    } finally {
      setRunningSuiteId(null);
      abortRef.current = null;
    }
  };

  const removeDeleted = async (suite: any) => {
    try {
      await api('/api/test-suites', { id: suite.id, requestIds: suite.requestIds.filter((id: string) => !suite.missingRequestIds.includes(id)) }, 'PUT');
      fetchData();
    } catch (err: any) {
      toast.error('Could not update the suite', err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '22px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '10px' }}>
            <CheckSquare size={22} color="var(--accent)" /> Automated QA Test Suites
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Combine endpoints across multiple collections into Smoke, Sanity, Security, and Regression quality gates
          </p>
        </div>

        <button type="button" onClick={openCreateModal} className="btn btn-primary">
          <Plus size={15} /> Create Test Suite
        </button>
      </div>

      {/* Suite Run Banner */}
      {suiteRunResult && (
        <div
          className="glass-card"
          style={{
            borderLeft: `4px solid ${suiteRunResult.failedTests === 0 ? 'var(--success)' : 'var(--danger)'}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {suiteRunResult.failedTests === 0 ? <CheckCircle2 size={20} color="var(--success)" /> : <XCircle size={20} color="var(--danger)" />}
            <div>
              <h3 style={{ fontSize: '15px', fontWeight: 800 }}>{suiteRunResult.suiteName}</h3>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Passed: <strong style={{ color: 'var(--success)' }}>{suiteRunResult.passedTests}</strong> &bull; Failed:{' '}
                <strong style={{ color: 'var(--danger)' }}>{suiteRunResult.failedTests}</strong> &bull; Rate:{' '}
                <strong>{suiteRunResult.passRate}%</strong> ({suiteRunResult.durationMs}ms)
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            {suiteRunResult.id && (
              <Link
                href={`/reports?runId=${suiteRunResult.id}`}
                className="btn btn-primary btn-sm"
                style={{ textDecoration: 'none' }}
              >
                Open Executive Report <ArrowUpRight size={13} />
              </Link>
            )}
            <button onClick={() => setSuiteRunResult(null)} className="btn btn-secondary btn-sm">
              Dismiss
            </button>
          </div>
          {suiteRunResult.failedTests > 0 && (
            <ul style={{ flexBasis: '100%', fontSize: 12, display: 'grid', gap: 6, maxHeight: 260, overflowY: 'auto' }} aria-label="Failed steps">
              {(suiteRunResult.results || []).filter((r: any) => r.status === 'FAILED').map((r: any) => (
                <li key={r.id} style={{ overflowWrap: 'anywhere' }}>
                  <strong>{r.method} {r.requestName}</strong>{' '}
                  <span className="hint">{r.error || (r.assertions || []).filter((a: any) => !a.passed).map((a: any) => a.message).join('; ') || `HTTP ${r.statusCode}`}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Suites Grid */}
      {testSuites.length === 0 ? (
        <div className="glass-card" style={{ padding: '44px', textAlign: 'center', color: 'var(--text-muted)' }}>
          <p style={{ fontSize: '15px', fontWeight: 700 }}>No Test Suites Created Yet</p>
          <p style={{ fontSize: '12.5px', marginTop: '4px', marginBottom: '14px' }}>
            Bundle critical API endpoints across your collections into reusable Regression or Smoke suites.
          </p>
          <button onClick={openCreateModal} className="btn btn-primary btn-sm">
            <Plus size={14} /> Create First Suite
          </button>
        </div>
      ) : (
        <div className="grid-cols-2">
          {testSuites.map((suite) => {
            const count = Array.isArray(suite.requestIds) ? suite.requestIds.length : 0;
            const lastRun = suite.testRuns?.[0];
            return (
              <div key={suite.id} className="glass-card flex-col justify-between" style={{ gap: '12px' }}>
                <div>
                  <div className="flex items-center justify-between" style={{ marginBottom: '8px' }}>
                    <span className="badge badge-post">{suite.category}</span>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        type="button"
                        onClick={() => openEditModal(suite)}
                        className="btn btn-secondary btn-sm"
                        title="Edit Suite & Endpoints"
                      >
                        <Edit3 size={12} /> Edit ({count})
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSuite(suite)}
                        className="btn btn-danger btn-sm"
                        title="Delete Suite"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                  <h2 style={{ fontSize: '16px', fontWeight: 800 }}>{suite.name}</h2>
                  <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                    {suite.description || 'Curated API regression suite'}
                  </p>
                </div>

                <div
                  style={{
                    paddingTop: '12px',
                    borderTop: '1px solid var(--border-color)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '8px',
                    fontSize: '11.5px',
                  }}
                >
                  <div style={{ color: 'var(--text-muted)' }}>
                    <strong>{count}</strong> Endpoints &bull; Env:{' '}
                    <strong>{suite.environment?.name || 'Active Workspace Env'}</strong>
                    {lastRun && (
                      <span style={{ marginLeft: '8px', color: lastRun.status === 'COMPLETED' ? 'var(--success)' : 'var(--danger)' }}>
                        (Last: {lastRun.passRate}%)
                      </span>
                    )}
                  </div>

                  {runningSuiteId === suite.id ? (
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => abortRef.current?.abort()}><Square size={12} /> Stop</button>
                  ) : (
                    <button type="button" onClick={() => setRunDialog(suite)} disabled={!!runningSuiteId} className="btn btn-primary btn-sm"><Play size={12} /> Run Suite</button>
                  )}
                </div>
                {suite.missingRequestIds?.length > 0 && (
                  <p className="notice error" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <AlertTriangle size={13} /> {suite.missingRequestIds.length} request(s) in this suite were deleted, so its runs fail.
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => removeDeleted(suite)}>Remove them</button>
                  </p>
                )}
                {runningSuiteId === suite.id && (
                  <div role="status" style={{ fontSize: 12 }}>
                    <progress value={progress.step} max={progress.total || 1} style={{ width: '100%' }} aria-label="Suite progress" />
                    <div className="hint" style={{ overflowWrap: 'anywhere' }}>{progress.step}/{progress.total || '?'} {progress.label}{progress.failed > 0 ? `, ${progress.failed} failed` : ''}</div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {runDialog && (
        <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && setRunDialog(null)}>
          <form className="glass-panel space-y-4" role="dialog" aria-modal="true" aria-label="Run suite" style={{ width: '100%', maxWidth: 440, padding: 22 }} onKeyDown={(e) => e.key === 'Escape' && setRunDialog(null)} onSubmit={(e) => { e.preventDefault(); handleRunSuite(runDialog); }}>
            <h2 style={{ fontSize: 15, fontWeight: 700 }}>Run {runDialog.name}</h2>
            <div>
              <label className="btn btn-secondary" style={{ cursor: 'pointer' }}><Upload size={14} /> {dataset ? `${dataset.name} (${dataset.rows.length} rows)` : 'Choose data file (CSV, Excel, JSON)'}
                <input type="file" accept=".csv,.xlsx,.xls,.json" className="sr-only" onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  try {
                    setDataset({ name: file.name, rows: await parseDatasetFile(file) });
                  } catch (err: any) {
                    toast.error('Could not read the data file', err.message);
                  }
                }} />
              </label>
              {dataset && <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 8 }} onClick={() => setDataset(null)}>Remove file</button>}
              <p className="hint" style={{ marginTop: 6 }}>Optional. The suite runs once per row, with the columns as variables.</p>
            </div>
            {!dataset && <label className="field" style={{ maxWidth: 160 }}>Iterations<input type="number" min={1} max={1000} className="form-input" value={iterations} onChange={(e) => setIterations(Math.max(1, Number(e.target.value) || 1))} /></label>}
            <label className="field">Check responses against
              <select className="form-select" value={contractSpecId} onChange={(e) => setContractSpecId(e.target.value)}>
                <option value="">No specification</option>
                {specs.map((s) => <option key={s.id} value={s.id}>{s.name} {s.version}</option>)}
              </select>
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setRunDialog(null)}>Cancel</button>
              <button type="submit" autoFocus className="btn btn-primary"><Play size={13} /> Run</button>
            </div>
          </form>
        </div>
      )}

      {/* Create / Edit Modal with Multi-Collection Endpoint Picker */}
      {showModal && (
        <div className="modal-overlay">
          <div
            className="glass-panel"
            style={{ width: '100%', maxWidth: '720px', maxHeight: '90vh', padding: '24px', overflowY: 'auto' }}
          >
            <div className="flex items-center justify-between" style={{ marginBottom: '16px' }}>
              <h2 style={{ fontSize: '16px', fontWeight: 800 }}>
                {editingId ? 'Edit Test Suite' : 'Create Test Suite'}
              </h2>
              <button onClick={() => setShowModal(false)} className="btn btn-secondary btn-sm">
                <X size={14} />
              </button>
            </div>

            <div className="space-y-4">
              <div className="grid-cols-2">
                <div>
                  <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                    Suite Name
                  </label>
                  <input
                    className="form-input"
                    style={{ marginTop: '4px' }}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g., Checkout & Payment Smoke Gate"
                  />
                </div>
                <div className="grid-cols-2">
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                      Category
                    </label>
                    <select
                      className="form-select"
                      style={{ width: '100%', marginTop: '4px' }}
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                    >
                      <option value="SMOKE">SMOKE</option>
                      <option value="REGRESSION">REGRESSION</option>
                      <option value="SANITY">SANITY</option>
                      <option value="SECURITY">SECURITY</option>
                      <option value="CONTRACT">CONTRACT</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                      Target Environment
                    </label>
                    <select
                      className="form-select"
                      style={{ width: '100%', marginTop: '4px' }}
                      value={suiteEnvId}
                      onChange={(e) => setSuiteEnvId(e.target.value)}
                    >
                      <option value="">Use Active Header Env</option>
                      {environments.map((env) => (
                        <option key={env.id} value={env.id}>
                          {env.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                  Description
                </label>
                <input
                  className="form-input"
                  style={{ marginTop: '4px' }}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional description of quality gate coverage..."
                />
              </div>

              {/* Multi-Collection Endpoint Picker */}
              <div>
                <div className="flex items-center justify-between" style={{ marginBottom: '8px' }}>
                  <label style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-secondary)' }}>
                    Select Endpoints to Include ({selectedReqIds.length} selected)
                  </label>
                </div>

                <div
                  style={{
                    maxHeight: '300px',
                    overflowY: 'auto',
                    border: '1px solid var(--border-color)',
                    borderRadius: '10px',
                    padding: '10px',
                    background: 'var(--code-bg)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                  }}
                >
                  {collections.length === 0 ? (
                    <div style={{ padding: '16px', textAlign: 'center', color: 'var(--text-dim)', fontSize: '12px' }}>
                      No collections available. Import or create a collection first.
                    </div>
                  ) : (
                    collections.map((col) => (
                      <div key={col.id} style={{ borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>
                        <div className="flex items-center justify-between" style={{ marginBottom: '6px' }}>
                          <strong style={{ fontSize: '12.5px', color: 'var(--accent)' }}>{col.name}</strong>
                          <button
                            type="button"
                            onClick={() => toggleEntireCollection(col)}
                            className="btn btn-secondary btn-sm"
                            style={{ fontSize: '10.5px', padding: '2px 8px' }}
                          >
                            Toggle All ({col.requests?.length || 0})
                          </button>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          {(col.requests || []).map((req: any) => (
                            <label
                              key={req.id}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                fontSize: '12px',
                                cursor: 'pointer',
                                padding: '4px 6px',
                                borderRadius: '6px',
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={selectedReqIds.includes(req.id)}
                                onChange={() => toggleReqSelection(req.id)}
                              />
                              <span className={`badge badge-${(req.method || 'GET').toLowerCase()}`} style={{ fontSize: '9.5px' }}>
                                {req.method}
                              </span>
                              <span>{req.name}</span>
                              <span className="font-mono" style={{ fontSize: '10.5px', color: 'var(--text-dim)' }}>
                                {req.url}
                              </span>
                            </label>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button onClick={() => setShowModal(false)} className="btn btn-secondary">
                  Cancel
                </button>
                <button onClick={handleSaveSuite} className="btn btn-primary">
                  <Save size={14} /> Save Test Suite
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
