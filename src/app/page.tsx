'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  Zap,
  FolderTree,
  Send,
  PlaySquare,
  GitCompare,
  CheckCircle2,
  Clock,
  TrendingUp,
  ArrowUpRight,
  ShieldCheck,
  Plus,
  Inbox,
  Upload,
  RefreshCw,
  FileBarChart2,
  Server,
  Globe,
  Activity,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';

interface DashboardData {
  totalCollections: number;
  totalRequests: number;
  totalEnvironments: number;
  totalMocks: number;
  totalTestRuns: number;
  passRate: number;
  avgResponseTime: number;
  passedCount: number;
  failedCount: number;
  trendData: Array<{ date: string; passed: number; failed: number; runs: number }>;
  recentRuns: Array<{
    id: string;
    name: string;
    status: string;
    totalTests: number;
    passedTests: number;
    failedTests: number;
    durationMs: number;
    createdAt: string;
  }>;
  recentComparisons: Array<{
    id: string;
    name: string;
    mode: string;
    summary: any;
    createdAt: string;
  }>;
  slowestApis: Array<{
    id: string;
    name: string;
    method: string;
    time: string;
    responseTimeMs: number;
    url: string;
    statusCode: number;
    status: string;
  }>;
}

export default function Dashboard() {
  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const workspaces = useAppStore((s) => s.workspaces);
  const openImportModal = useAppStore((s) => s.openImportModal);
  const collectionsRefreshTick = useAppStore((s) => s.collectionsRefreshTick);

  const [stats, setStats] = useState<DashboardData>({
    totalCollections: 0,
    totalRequests: 0,
    totalEnvironments: 0,
    totalMocks: 0,
    totalTestRuns: 0,
    passRate: 0,
    avgResponseTime: 0,
    passedCount: 0,
    failedCount: 0,
    trendData: [],
    recentRuns: [],
    recentComparisons: [],
    slowestApis: [],
  });
  const [loading, setLoading] = useState(true);
  const { toast } = useToast();

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/dashboard?workspaceId=${encodeURIComponent(activeWorkspaceId || 'default-workspace-id')}`
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error);
      if (data) {
        setStats({
          totalCollections: data.totalCollections || 0,
          totalRequests: data.totalRequests || 0,
          totalEnvironments: data.totalEnvironments || 0,
          totalMocks: data.totalMocks || 0,
          totalTestRuns: data.totalTestRuns || 0,
          passRate: data.passRate || 0,
          avgResponseTime: data.avgResponseTime || 0,
          passedCount: data.passedCount || 0,
          failedCount: data.failedCount || 0,
          trendData: Array.isArray(data.trendData) ? data.trendData : [],
          recentRuns: Array.isArray(data.recentRuns) ? data.recentRuns : [],
          recentComparisons: Array.isArray(data.recentComparisons) ? data.recentComparisons : [],
          slowestApis: Array.isArray(data.slowestApis) ? data.slowestApis : [],
        });
      }
    } catch (err: any) {
      toast.error('Could not load the dashboard', err.message);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, toast]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard, collectionsRefreshTick]);

  const activeWorkspaceName =
    workspaces.find((w) => w.id === activeWorkspaceId)?.name || 'Main Workspace';

  const pieData =
    stats.passedCount + stats.failedCount > 0
      ? [
          { name: 'Passed', value: stats.passedCount, color: 'var(--success)' },
          { name: 'Failed', value: stats.failedCount, color: 'var(--danger)' },
        ]
      : [{ name: 'No Runs Yet', value: 1, color: 'var(--border-color)' }];

  return (
    <div className="space-y-6">
      {/* Hero Control Banner */}
      <div className="hero-banner">
        <div>
          <div className="flex items-center gap-2" style={{ marginBottom: '8px', flexWrap: 'wrap' }}>
            <span
              style={{
                background: 'rgba(99, 102, 241, 0.2)',
                color: 'var(--accent)',
                fontSize: '11px',
                padding: '2px 10px',
                borderRadius: '20px',
                fontWeight: 700,
                border: '1px solid rgba(99, 102, 241, 0.35)',
              }}
            >
              Workspace: {activeWorkspaceName}
            </span>
            <span
              style={{
                fontSize: '11px',
                color: 'var(--success)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontWeight: 600,
              }}
            >
              <ShieldCheck size={14} /> PostgreSQL + Prisma Live Telemetry
            </span>
          </div>
          <h1 style={{ fontSize: '24px', fontWeight: 800, letterSpacing: '-0.5px' }}>
            APIForge Enterprise Control Center
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '4px', maxWidth: '680px' }}>
            API Testing Studio, Editable cURL Collections, Universal Collection Importer, Baseline-vs-Target Parity Comparator, Streaming Runner, Mock Server, and Executive QA Reports.
          </p>
        </div>

        <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => openImportModal(null)}
            className="btn btn-primary"
          >
            <Upload size={15} /> Import Collection
          </button>
          <Link href="/api-testing" className="btn btn-secondary">
            <Plus size={15} color="var(--success)" /> New API Request
          </Link>
          <Link href="/api-comparator" className="btn btn-secondary">
            <GitCompare size={15} color="var(--accent)" /> Parity Comparator
          </Link>
          <button
            type="button"
            onClick={loadDashboard}
            className="btn btn-secondary btn-sm"
            title="Refresh metrics"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* KPI Metrics Grid */}
      <div className="grid-cols-4">
        <Link href="/collections" style={{ textDecoration: 'none' }} className="glass-card">
          <div className="flex items-center justify-between">
            <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)' }}>Total Endpoints</span>
            <div style={{ padding: '6px', borderRadius: '8px', background: 'rgba(99, 102, 241, 0.15)', color: 'var(--accent)' }}>
              <FolderTree size={16} />
            </div>
          </div>
          <div style={{ fontSize: '28px', fontWeight: 800, marginTop: '8px' }}>
            {stats.totalRequests}
          </div>
          <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '4px', display: 'flex', justifyContent: 'space-between' }}>
            <span>Across {stats.totalCollections} Collections</span>
            <span style={{ color: 'var(--accent)', fontWeight: 600 }}>Manage →</span>
          </div>
        </Link>

        <div className="glass-card">
          <div className="flex items-center justify-between">
            <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)' }}>Assertion Pass Rate</span>
            <div style={{ padding: '6px', borderRadius: '8px', background: 'rgba(16, 185, 129, 0.15)', color: 'var(--success)' }}>
              <CheckCircle2 size={16} />
            </div>
          </div>
          <div
            style={{
              fontSize: '28px',
              fontWeight: 800,
              color: stats.passRate >= 80 ? 'var(--success)' : stats.passRate > 0 ? 'var(--warning)' : 'var(--text-dim)',
              marginTop: '8px',
            }}
          >
            {stats.passRate}%
          </div>
          <div
            style={{
              fontSize: '11px',
              color: stats.passedCount > 0 ? 'var(--success)' : 'var(--text-dim)',
              marginTop: '4px',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
            }}
          >
            <TrendingUp size={12} /> {stats.passedCount} Passed / {stats.failedCount} Failed
          </div>
        </div>

        <div className="glass-card">
          <div className="flex items-center justify-between">
            <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)' }}>Avg Response Latency</span>
            <div style={{ padding: '6px', borderRadius: '8px', background: 'rgba(245, 158, 11, 0.15)', color: 'var(--warning)' }}>
              <Clock size={16} />
            </div>
          </div>
          <div style={{ fontSize: '28px', fontWeight: 800, marginTop: '8px' }}>
            {stats.avgResponseTime} ms
          </div>
          <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '4px' }}>
            {stats.totalEnvironments} Environments &bull; {stats.totalMocks} Active Mocks
          </div>
        </div>

        <Link href="/execution-history" style={{ textDecoration: 'none' }} className="glass-card">
          <div className="flex items-center justify-between">
            <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)' }}>Total Executions &amp; Audits</span>
            <div style={{ padding: '6px', borderRadius: '8px', background: 'rgba(168, 85, 247, 0.15)', color: 'var(--purple)' }}>
              <PlaySquare size={16} />
            </div>
          </div>
          <div style={{ fontSize: '28px', fontWeight: 800, marginTop: '8px' }}>
            {stats.totalTestRuns + stats.recentComparisons.length}
          </div>
          <div style={{ fontSize: '11px', color: 'var(--purple)', marginTop: '4px', display: 'flex', justifyContent: 'space-between' }}>
            <span>{stats.totalTestRuns} Runs &bull; {stats.recentComparisons.length} Audits</span>
            <span style={{ fontWeight: 600 }}>History →</span>
          </div>
        </Link>
      </div>

      {/* Analytics Charts Row: 7-Day Trend + Pass/Fail Distribution */}
      <div className="grid-cols-split">
        <div className="glass-card">
          <div className="flex items-center justify-between" style={{ marginBottom: '14px' }}>
            <div>
              <h2 style={{ fontSize: '14px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Activity size={16} color="var(--accent)" /> 7-Day Execution Trend (Passed vs Failed)
              </h2>
              <p style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                Daily test execution volume across automated runs in this workspace
              </p>
            </div>
            <Link
              href="/collection-runner"
              className="btn btn-secondary btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <PlaySquare size={12} color="var(--success)" /> Run Collection
            </Link>
          </div>

          <div style={{ width: '100%', height: 220 }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={stats.trendData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id="passedGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--success)" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="var(--success)" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="failedGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--danger)" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="var(--danger)" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" />
                <XAxis dataKey="date" stroke="var(--text-dim)" fontSize={11} />
                <YAxis stroke="var(--text-dim)" fontSize={11} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--bg-inset)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: 'var(--text-main)',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="passed"
                  name="Passed Assertions"
                  stroke="var(--success)"
                  strokeWidth={2}
                  fillOpacity={1}
                  fill="url(#passedGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="failed"
                  name="Failed Assertions"
                  stroke="var(--danger)"
                  strokeWidth={2}
                  fillOpacity={1}
                  fill="url(#failedGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="glass-card flex-col justify-between">
          <div>
            <h2 style={{ fontSize: '14px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
              <Zap size={16} color="var(--warning)" /> Quality Gate Distribution
            </h2>
            <p style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
              Cumulative assertion pass/fail ratio &amp; quick workspace actions
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '16px', margin: '10px 0' }}>
            <div style={{ width: 130, height: 130, flexShrink: 0 }}>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={pieData}
                    cx="50%"
                    cy="50%"
                    innerRadius={38}
                    outerRadius={56}
                    paddingAngle={3}
                    dataKey="value"
                  >
                    {pieData.map((entry, idx) => (
                      <Cell key={idx} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--bg-inset)',
                      border: '1px solid var(--border-color)',
                      borderRadius: '8px',
                      fontSize: '11px',
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>

            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                <span style={{ color: 'var(--text-muted)' }}>Passed Endpoints</span>
                <strong style={{ color: 'var(--success)' }}>{stats.passedCount}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                <span style={{ color: 'var(--text-muted)' }}>Failed Endpoints</span>
                <strong style={{ color: 'var(--danger)' }}>{stats.failedCount}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                <span style={{ color: 'var(--text-muted)' }}>Active Environments</span>
                <strong style={{ color: 'var(--info)' }}>{stats.totalEnvironments}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                <span style={{ color: 'var(--text-muted)' }}>Mock Routes</span>
                <strong style={{ color: 'var(--purple)' }}>{stats.totalMocks}</strong>
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            <Link href="/environments" className="btn btn-secondary btn-sm" style={{ justifyContent: 'center', textDecoration: 'none' }}>
              <Globe size={13} color="var(--info)" /> Environments
            </Link>
            <Link href="/mock-server" className="btn btn-secondary btn-sm" style={{ justifyContent: 'center', textDecoration: 'none' }}>
              <Server size={13} color="var(--purple)" /> Mock Server
            </Link>
          </div>
        </div>
      </div>

      {/* Recent Runs, Recent Parity Comparisons & Slowest Endpoints */}
      <div className="grid-cols-2">
        {/* Recent Parity Audits & Collection Runs */}
        <div className="glass-card">
          <div className="flex items-center justify-between" style={{ marginBottom: '14px' }}>
            <h2 style={{ fontSize: '14px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <FileBarChart2 size={16} color="var(--info)" /> Recent Parity Audits &amp; Test Runs
            </h2>
            <Link
              href="/reports"
              style={{
                fontSize: '12px',
                color: 'var(--accent)',
                textDecoration: 'none',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                fontWeight: 600,
              }}
            >
              Reports Hub <ArrowUpRight size={14} />
            </Link>
          </div>

          {stats.recentComparisons.length === 0 && stats.recentRuns.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '36px 16px', color: 'var(--text-dim)' }}>
              <Inbox size={30} style={{ margin: '0 auto 8px auto', opacity: 0.5 }} />
              <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-muted)' }}>No Runs or Parity Audits Yet</div>
              <p style={{ fontSize: '11.5px', marginTop: '4px' }}>
                Import a collection or run a Baseline vs Target comparison to generate interactive executive reports.
              </p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {stats.recentComparisons.slice(0, 4).map((cmp) => {
                const rate = cmp.summary?.compatibilityRate ?? cmp.summary?.passRate ?? 0;
                return (
                  <Link
                    key={cmp.id}
                    href={`/reports?runId=${cmp.id}`}
                    style={{
                      padding: '10px 12px',
                      borderRadius: '10px',
                      background: 'var(--bg-inset)',
                      border: '1px solid var(--border-color)',
                      textDecoration: 'none',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span className="badge badge-post" style={{ fontSize: '9.5px' }}>PARITY</span>
                        <span style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--text-main)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {cmp.name}
                        </span>
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '3px' }}>
                        {new Date(cmp.createdAt).toLocaleString()} &bull; {cmp.summary?.total || 0} endpoints
                      </div>
                    </div>
                    <span className={`badge ${rate >= 80 ? 'badge-passed' : 'badge-changed'}`}>
                      {rate}% Match
                    </span>
                  </Link>
                );
              })}

              {stats.recentRuns.slice(0, 4).map((run) => (
                <Link
                  key={run.id}
                  href={`/reports?runId=${run.id}`}
                  style={{
                    padding: '10px 12px',
                    borderRadius: '10px',
                    background: 'var(--bg-inset)',
                    border: '1px solid var(--border-color)',
                    textDecoration: 'none',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span className="badge badge-get" style={{ fontSize: '9.5px' }}>RUNNER</span>
                      <span style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--text-main)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {run.name}
                      </span>
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '3px' }}>
                      {new Date(run.createdAt).toLocaleString()} &bull; {run.passedTests}/{run.totalTests} passed ({run.durationMs}ms)
                    </div>
                  </div>
                  <span className={`badge ${run.status === 'PASSED' ? 'badge-passed' : 'badge-failed'}`}>
                    {run.status}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>

        {/* Slowest Monitored Endpoints */}
        <div className="glass-card">
          <div className="flex items-center justify-between" style={{ marginBottom: '14px' }}>
            <h2 style={{ fontSize: '14px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Clock size={16} color="var(--warning)" /> Slowest Recorded Endpoints
            </h2>
            <Link
              href="/execution-history"
              style={{
                fontSize: '12px',
                color: 'var(--accent)',
                textDecoration: 'none',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                fontWeight: 600,
              }}
            >
              Full Logs <ArrowUpRight size={14} />
            </Link>
          </div>

          {stats.slowestApis.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '36px 16px', color: 'var(--text-dim)' }}>
              <Send size={28} style={{ margin: '0 auto 8px auto', opacity: 0.5 }} />
              <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-muted)' }}>No Latency Data Recorded</div>
              <p style={{ fontSize: '11.5px', marginTop: '4px' }}>
                Execute endpoints via Collection Runner or API Tester to benchmark latency.
              </p>
            </div>
          ) : (
            <div className="table-wrapper">
              <table className="custom-table">
                <thead>
                  <tr>
                    <th>Method</th>
                    <th>Endpoint</th>
                    <th>Latency</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.slowestApis.map((api, idx) => (
                    <tr key={api.id || idx}>
                      <td>
                        <span className={`badge badge-${(api.method || 'GET').toLowerCase()}`}>
                          {api.method}
                        </span>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600, fontSize: '12.5px' }}>{api.name}</div>
                        <div className="font-mono" style={{ fontSize: '10.5px', color: 'var(--text-dim)', maxWidth: '240px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {api.url}
                        </div>
                      </td>
                      <td className="font-mono" style={{ fontWeight: 700, color: 'var(--warning)' }}>
                        {api.time}
                      </td>
                      <td>
                        <span className={`badge ${api.status === 'PASSED' ? 'badge-passed' : 'badge-failed'}`}>
                          {api.status || `HTTP ${api.statusCode || 200}`}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
