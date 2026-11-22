'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { History, Inbox, RefreshCw, ShieldAlert, Trash2, ArrowUpRight } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';

export default function ExecutionHistoryPage() {
  const { toast, confirm } = useToast();
  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);

  const [activeTab, setActiveTab] = useState<'runs' | 'comparisons' | 'audit'>('runs');
  const [runs, setRuns] = useState<any[]>([]);
  const [comparisons, setComparisons] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchHistory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/history?workspaceId=${encodeURIComponent(activeWorkspaceId || 'default-workspace-id')}`
      );
      const data = await res.json();
      setRuns(Array.isArray(data.runs) ? data.runs : []);
      setComparisons(Array.isArray(data.comparisons) ? data.comparisons : []);
      setAuditLogs(Array.isArray(data.auditLogs) ? data.auditLogs : []);
    } catch (err) {
      console.error('History fetch error:', err);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  const handleDeleteEntry = async (id: string) => {
    const ok = await confirm({
      title: 'Delete History Record?',
      message: 'Remove this execution record permanently?',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await fetch(`/api/history?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      toast.success('Deleted');
      fetchHistory();
    } catch (err: any) {
      toast.error('Delete Failed', err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '22px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '10px' }}>
            <History size={22} color="#818cf8" /> Execution History &amp; Audit Trail
          </h1>
          <p style={{ fontSize: '13px', color: '#94a3b8', marginTop: '2px' }}>
            Complete timeline of Collection Runs, Baseline-vs-Target Parity Audits, and Workspace Activity Logs
          </p>
        </div>

        <button type="button" onClick={fetchHistory} className="btn btn-secondary btn-sm">
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {/* Category Tabs */}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => setActiveTab('runs')}
          className={activeTab === 'runs' ? 'btn btn-primary' : 'btn btn-secondary'}
        >
          Collection &amp; Suite Runs ({runs.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('comparisons')}
          className={activeTab === 'comparisons' ? 'btn btn-primary' : 'btn btn-secondary'}
        >
          Parity Comparisons ({comparisons.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={activeTab === 'audit' ? 'btn btn-primary' : 'btn btn-secondary'}
        >
          <ShieldAlert size={14} /> Audit Trail Logs ({auditLogs.length})
        </button>
      </div>

      {/* Tab 1: Test Runs */}
      {activeTab === 'runs' && (
        <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
          {runs.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '48px 20px', color: '#64748b' }}>
              <Inbox size={34} style={{ margin: '0 auto 10px auto', opacity: 0.5 }} />
              <div style={{ fontSize: '14px', fontWeight: 700, color: '#94a3b8' }}>No Test Runs Yet</div>
              <p style={{ fontSize: '12px', marginTop: '4px' }}>
                Execute a collection or test suite to record historical runs.
              </p>
            </div>
          ) : (
            <div className="table-wrapper">
              <table className="custom-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Run Name</th>
                    <th>Type</th>
                    <th>Status</th>
                    <th>Passed / Failed</th>
                    <th>Duration</th>
                    <th>Executed At</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r, idx) => (
                    <tr key={r.id}>
                      <td>{idx + 1}</td>
                      <td style={{ fontWeight: 700 }}>{r.name}</td>
                      <td>
                        <span className="badge badge-get">{r.type}</span>
                      </td>
                      <td>
                        <span className={`badge ${r.status === 'COMPLETED' ? 'badge-passed' : 'badge-failed'}`}>
                          {r.status}
                        </span>
                      </td>
                      <td className="font-mono">
                        <span style={{ color: '#34d399', fontWeight: 700 }}>{r.passedTests}</span> /{' '}
                        <span style={{ color: '#f87171', fontWeight: 700 }}>{r.failedTests}</span> ({r.passRate}%)
                      </td>
                      <td className="font-mono" style={{ color: '#fbbf24' }}>{r.durationMs}ms</td>
                      <td style={{ fontSize: '11.5px', color: '#94a3b8' }}>
                        {new Date(r.createdAt).toLocaleString()}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <Link
                            href={`/reports?runId=${r.id}`}
                            className="btn btn-secondary btn-sm"
                            style={{ textDecoration: 'none' }}
                          >
                            Report <ArrowUpRight size={12} />
                          </Link>
                          <button
                            type="button"
                            onClick={() => handleDeleteEntry(r.id)}
                            className="btn btn-danger btn-sm"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Parity Comparisons */}
      {activeTab === 'comparisons' && (
        <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
          {comparisons.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '48px 20px', color: '#64748b' }}>
              <Inbox size={34} style={{ margin: '0 auto 10px auto', opacity: 0.5 }} />
              <div style={{ fontSize: '14px', fontWeight: 700, color: '#94a3b8' }}>No Parity Comparisons Yet</div>
            </div>
          ) : (
            <div className="table-wrapper">
              <table className="custom-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Comparison Name</th>
                    <th>Mode</th>
                    <th>Matched / Total</th>
                    <th>Rate</th>
                    <th>Executed At</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {comparisons.map((c, idx) => (
                    <tr key={c.id}>
                      <td>{idx + 1}</td>
                      <td style={{ fontWeight: 700 }}>{c.name}</td>
                      <td>
                        <span className="badge badge-post">{c.mode}</span>
                      </td>
                      <td className="font-mono">
                        {c.summary?.totalMatched ?? 0} / {c.summary?.totalEndpoints ?? 0}
                      </td>
                      <td className="font-mono" style={{ color: '#38bdf8', fontWeight: 700 }}>
                        {c.summary?.matchRate ?? 0}%
                      </td>
                      <td style={{ fontSize: '11.5px', color: '#94a3b8' }}>
                        {new Date(c.createdAt).toLocaleString()}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <Link
                            href={`/reports?runId=${c.id}`}
                            className="btn btn-secondary btn-sm"
                            style={{ textDecoration: 'none' }}
                          >
                            Report <ArrowUpRight size={12} />
                          </Link>
                          <button
                            type="button"
                            onClick={() => handleDeleteEntry(c.id)}
                            className="btn btn-danger btn-sm"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Audit Trail Logs */}
      {activeTab === 'audit' && (
        <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
          {auditLogs.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '48px 20px', color: '#64748b' }}>
              <Inbox size={34} style={{ margin: '0 auto 10px auto', opacity: 0.5 }} />
              <div style={{ fontSize: '14px', fontWeight: 700, color: '#94a3b8' }}>No Audit Events Recorded</div>
            </div>
          ) : (
            <div className="table-wrapper">
              <table className="custom-table">
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Action</th>
                    <th>Target Resource</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td style={{ fontSize: '11.5px', color: '#94a3b8', whiteSpace: 'nowrap' }}>
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                      <td>
                        <span className="badge badge-put">{log.action}</span>
                      </td>
                      <td style={{ fontWeight: 700 }}>{log.target || '-'}</td>
                      <td className="font-mono" style={{ fontSize: '11px', color: '#cbd5e1', maxWidth: '420px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {log.details ? JSON.stringify(log.details) : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
