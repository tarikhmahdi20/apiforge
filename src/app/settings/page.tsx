'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Settings,
  Shield,
  Database,
  AlertTriangle,
  RefreshCw,
  Plus,
  Trash2,
  CheckCircle2,
  Sun,
  Moon,
  Layers,
  Sparkles,
  Sliders,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';

interface HealthData {
  healthy: boolean;
  database?: string;
  dbLatencyMs: number;
  nodeVersion?: string;
  error?: string;
  counts?: {
    workspaces: number;
    collections: number;
    requests: number;
    environments: number;
    testSuites: number;
    testRuns: number;
    comparisonRuns: number;
    mocks: number;
    auditLogs: number;
  };
}

export default function SettingsPage() {
  const {
    settings,
    updateSettings,
    workspaces,
    activeWorkspaceId,
    setActiveWorkspaceId,
    fetchWorkspaces,
    createWorkspace,
    fetchEnvironments,
    triggerCollectionsRefresh,
  } = useAppStore();
  const { toast, confirm } = useToast();

  const [health, setHealth] = useState<HealthData | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(false);

  const [newWsName, setNewWsName] = useState('');
  const [newWsDesc, setNewWsDesc] = useState('');
  const [creatingWs, setCreatingWs] = useState(false);
  const [processingClear, setProcessingClear] = useState(false);

  const loadHealth = useCallback(async () => {
    setLoadingHealth(true);
    try {
      const res = await fetch(
        `/api/system/health?workspaceId=${encodeURIComponent(activeWorkspaceId)}`
      );
      const data = await res.json();
      setHealth(data);
    } catch (err: any) {
      setHealth({ healthy: false, dbLatencyMs: 0, error: err.message });
    } finally {
      setLoadingHealth(false);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    fetchWorkspaces();
    loadHealth();
  }, [fetchWorkspaces, loadHealth]);

  const handleCreateWorkspace = async () => {
    if (!newWsName.trim()) {
      toast.error('Workspace name is required');
      return;
    }
    setCreatingWs(true);
    const created = await createWorkspace(newWsName.trim(), newWsDesc.trim() || undefined);
    setCreatingWs(false);
    if (created) {
      setNewWsName('');
      setNewWsDesc('');
      toast.success('Workspace created & activated', created.name);
      loadHealth();
    } else {
      toast.error('Failed to create workspace');
    }
  };

  const handleDeleteWorkspace = async (id: string, name: string) => {
    const ok = await confirm({
      title: 'Delete Workspace',
      message: `Are you sure you want to permanently delete workspace "${name}" and all collections, environments, and runs inside it?`,
      confirmLabel: 'Delete Workspace',
      danger: true,
    });
    if (!ok) return;

    try {
      const res = await fetch(`/api/workspaces?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete workspace');
      await fetchWorkspaces();
      if (activeWorkspaceId === id) {
        setActiveWorkspaceId('default-workspace-id');
      }
      toast.success('Workspace deleted', name);
      loadHealth();
    } catch (err: any) {
      toast.error('Delete failed', err.message);
    }
  };

  const handleClearOrReseed = async (reseed: boolean) => {
    const activeWs = workspaces.find((w) => w.id === activeWorkspaceId);
    const wsLabel = activeWs?.name || activeWorkspaceId;
    const ok = await confirm({
      title: reseed ? 'Reset & Seed Starter Data' : 'Wipe Workspace Data',
      message: reseed
        ? `This will clear existing data in "${wsLabel}" and populate a clean Quickstart Sample Collection, Default Environment, and Local Mock Endpoints. Continue?`
        : `This will permanently delete all collections, endpoints, environments, test runs, comparison history, and mocks in "${wsLabel}". Continue?`,
      confirmLabel: reseed ? 'Reset & Seed Starter' : 'Wipe Workspace Data',
      danger: !reseed,
    });
    if (!ok) return;

    setProcessingClear(true);
    try {
      const res = await fetch('/api/system/clear-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId: activeWorkspaceId, reseed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Operation failed');

      await fetchEnvironments(activeWorkspaceId);
      triggerCollectionsRefresh();
      await loadHealth();
      toast.success(reseed ? 'Workspace reset & seeded!' : 'Workspace data cleared', data.message);
    } catch (err: any) {
      toast.error('Operation failed', err.message);
    } finally {
      setProcessingClear(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1
            style={{
              fontSize: '22px',
              fontWeight: 800,
              color: 'var(--text-main)',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
            }}
          >
            <Settings size={22} color="var(--accent)" /> Platform Settings, Workspaces &amp; System Health
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Configure production safeguards, dispatcher defaults, UI theme, workspaces, and live PostgreSQL diagnostics
          </p>
        </div>

        {/* Theme Switcher */}
        <div
          style={{
            display: 'flex',
            gap: '4px',
            background: 'var(--bg-inset)',
            padding: '4px',
            borderRadius: '10px',
            border: '1px solid var(--border-color)',
          }}
        >
          <button
            type="button"
            onClick={() => updateSettings({ theme: 'dark' })}
            style={{
              padding: '6px 12px',
              borderRadius: '8px',
              border: 'none',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              background: settings.theme === 'dark' ? 'var(--primary)' : 'transparent',
              color: settings.theme === 'dark' ? 'white' : 'var(--text-muted)',
            }}
          >
            <Moon size={13} /> Dark Studio
          </button>
          <button
            type="button"
            onClick={() => updateSettings({ theme: 'light' })}
            style={{
              padding: '6px 12px',
              borderRadius: '8px',
              border: 'none',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              background: settings.theme === 'light' ? 'var(--primary)' : 'transparent',
              color: settings.theme === 'light' ? 'white' : 'var(--text-muted)',
            }}
          >
            <Sun size={13} /> Light Studio
          </button>
        </div>
      </div>

      {/* Top Grid: Safety Controls + Dispatcher Defaults + DB Health */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(380px, 100%), 1fr))', gap: '20px' }}>
        {/* Production Safety & Dispatcher Engine */}
        <div className="glass-card flex-col" style={{ padding: '22px', gap: '14px' }}>
          <h2
            style={{
              fontSize: '15px',
              fontWeight: 800,
              color: 'var(--text-main)',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              borderBottom: '1px solid var(--border-color)',
              paddingBottom: '12px',
            }}
          >
            <Shield size={16} color="var(--success)" /> Production Safety &amp; Dispatcher Engine
          </h2>

          {[
            {
              key: 'prodProtection' as const,
              title: 'Production Protection',
              desc: 'Turns on the two production safeguards below',
            },
            {
              key: 'requireConfirmation' as const,
              title: 'Confirm Destructive Requests in Production',
              desc: 'Ask before sending POST, PUT, PATCH, DELETE or custom methods to a Production environment',
            },
            {
              key: 'blockDestructive' as const,
              title: 'Block DELETE in Production',
              desc: 'Skip DELETE steps in collection runs, and refuse them in the request tester, when the environment is Production',
            },
            {
              key: 'allowSelfSignedSsl' as const,
              title: 'Allow Self-Signed / Internal TLS Certificates',
              desc: 'Accept internal corporate CA or local HTTPS gateway certificates during dispatch',
            },
            {
              key: 'maskSecretsInReports' as const,
              title: 'Mask Secret Variables & Tokens in Exports',
              desc: 'Automatically redact Authorization, API keys, and secret headers in exported reports',
            },
          ].map((item) => (
            <label
              key={item.key}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                padding: '12px 14px',
                borderRadius: '10px',
                background: 'var(--bg-inset)',
                border: '1px solid var(--border-color)',
                cursor: 'pointer',
              }}
            >
              <div>
                <div style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--text-main)' }}>{item.title}</div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>{item.desc}</div>
              </div>
              <input
                type="checkbox"
                checked={!!settings[item.key]}
                onChange={(e) => updateSettings({ [item.key]: e.target.checked })}
                style={{ accentColor: 'var(--primary)', width: '16px', height: '16px', flexShrink: 0 }}
              />
            </label>
          ))}

          {/* Default Timeout Selector */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              padding: '12px 14px',
              borderRadius: '10px',
              background: 'var(--bg-inset)',
              border: '1px solid var(--border-color)',
            }}
          >
            <div>
              <div style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Sliders size={13} color="var(--accent)" /> Default Request Timeout
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                Abort upstream HTTP requests exceeding this duration
              </div>
            </div>
            <select
              value={settings.defaultTimeoutMs}
              onChange={(e) => updateSettings({ defaultTimeoutMs: Number(e.target.value) })}
              className="form-input"
              style={{ width: '125px', height: '32px', fontSize: '12px' }}
            >
              <option value={5000}>5,000 ms (5s)</option>
              <option value={15000}>15,000 ms (15s)</option>
              <option value={30000}>30,000 ms (30s)</option>
              <option value={60000}>60,000 ms (60s)</option>
            </select>
          </div>
        </div>

        {/* Live PostgreSQL & System Telemetry */}
        <div className="glass-card flex-col" style={{ padding: '22px', gap: '14px' }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              borderBottom: '1px solid var(--border-color)',
              paddingBottom: '12px',
            }}
          >
            <h2
              style={{
                fontSize: '15px',
                fontWeight: 800,
                color: 'var(--text-main)',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <Database size={16} color="var(--accent)" /> Live Database &amp; Runtime Telemetry
            </h2>
            <button
              type="button"
              onClick={loadHealth}
              disabled={loadingHealth}
              className="btn btn-secondary btn-sm"
              style={{ fontSize: '11px' }}
            >
              <RefreshCw size={12} className={loadingHealth ? 'animate-spin' : ''} /> Ping DB
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12px' }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                padding: '10px 12px',
                borderRadius: '8px',
                background: 'var(--code-bg)',
                border: '1px solid var(--border-color)',
              }}
            >
              <span style={{ color: 'var(--text-muted)' }}>Connection Status:</span>
              {health?.healthy ? (
                <span style={{ color: 'var(--success)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <CheckCircle2 size={14} /> Connected ({health.dbLatencyMs} ms)
                </span>
              ) : (
                <span style={{ color: 'var(--danger)', fontWeight: 700 }}>
                  {loadingHealth ? 'Checking...' : health?.error || 'Unreachable'}
                </span>
              )}
            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                padding: '10px 12px',
                borderRadius: '8px',
                background: 'var(--code-bg)',
                border: '1px solid var(--border-color)',
              }}
            >
              <span style={{ color: 'var(--text-muted)' }}>Database Engine:</span>
              <span className="font-mono" style={{ color: 'var(--text-secondary)', fontWeight: 700 }}>
                {health?.database || 'PostgreSQL + Prisma ORM'}
              </span>
            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                padding: '10px 12px',
                borderRadius: '8px',
                background: 'var(--code-bg)',
                border: '1px solid var(--border-color)',
              }}
            >
              <span style={{ color: 'var(--text-muted)' }}>Node.js Runtime:</span>
              <span className="font-mono" style={{ color: 'var(--accent)', fontWeight: 700 }}>
                {health?.nodeVersion || 'v20+'}
              </span>
            </div>
          </div>

          {/* Workspace Entity Counts */}
          {health?.counts && (
            <div style={{ marginTop: '4px' }}>
              <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px' }}>
                Active Workspace Storage Counts
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: '8px',
                }}
              >
                {[
                  { label: 'Collections', val: health.counts.collections },
                  { label: 'API Endpoints', val: health.counts.requests },
                  { label: 'Environments', val: health.counts.environments },
                  { label: 'Test Suites', val: health.counts.testSuites },
                  { label: 'Runner Runs', val: health.counts.testRuns },
                  { label: 'Parity Audits', val: health.counts.comparisonRuns },
                  { label: 'Mock Routes', val: health.counts.mocks },
                  { label: 'Audit Logs', val: health.counts.auditLogs },
                  { label: 'Workspaces', val: health.counts.workspaces },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    style={{
                      background: 'var(--code-bg)',
                      border: '1px solid var(--border-color)',
                      borderRadius: '8px',
                      padding: '8px 10px',
                    }}
                  >
                    <div style={{ fontSize: '16px', fontWeight: 800, color: 'var(--text-main)' }}>
                      {stat.val}
                    </div>
                    <div style={{ fontSize: '10.5px', color: 'var(--text-dim)' }}>{stat.label}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Grid: Workspace Manager + Workspace Reset / Seed */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(380px, 100%), 1fr))', gap: '20px' }}>
        {/* Workspace Manager */}
        <div className="glass-card flex-col" style={{ padding: '22px', gap: '14px' }}>
          <h2
            style={{
              fontSize: '15px',
              fontWeight: 800,
              color: 'var(--text-main)',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              borderBottom: '1px solid var(--border-color)',
              paddingBottom: '12px',
            }}
          >
            <Layers size={16} color="var(--info)" /> Multi-Workspace Isolation
          </h2>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <input
              type="text"
              value={newWsName}
              onChange={(e) => setNewWsName(e.target.value)}
              placeholder="New workspace name (e.g. Payments QA)"
              className="form-input"
              style={{ flex: 1, minWidth: '180px', height: '34px', fontSize: '12px' }}
            />
            <input
              type="text"
              value={newWsDesc}
              onChange={(e) => setNewWsDesc(e.target.value)}
              placeholder="Optional description"
              className="form-input"
              style={{ flex: 1, minWidth: '150px', height: '34px', fontSize: '12px' }}
            />
            <button
              type="button"
              onClick={handleCreateWorkspace}
              disabled={creatingWs}
              className="btn btn-primary btn-sm"
            >
              <Plus size={14} /> Create
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {workspaces.map((ws) => {
              const isActive = ws.id === activeWorkspaceId;
              const isDefaultWs = ws.isDefault || ws.id === 'default-workspace-id';
              return (
                <div
                  key={ws.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '10px 14px',
                    borderRadius: '10px',
                    background: isActive ? 'rgba(99, 102, 241, 0.16)' : 'var(--code-bg)',
                    border: `1px solid ${isActive ? 'var(--primary)' : 'var(--border-color)'}`,
                  }}
                >
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                      {ws.name}
                      {isDefaultWs && (
                        <span style={{ fontSize: '10px', color: 'var(--text-muted)', fontWeight: 600 }}>
                          (Default)
                        </span>
                      )}
                      {isActive && <span className="badge badge-passed">Active</span>}
                    </div>
                    {ws.description && (
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{ws.description}</div>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    {!isActive && (
                      <button
                        type="button"
                        onClick={() => setActiveWorkspaceId(ws.id)}
                        className="btn btn-secondary btn-sm"
                        style={{ fontSize: '11px' }}
                      >
                        Switch
                      </button>
                    )}
                    {!isDefaultWs && (
                      <button
                        type="button"
                        onClick={() => handleDeleteWorkspace(ws.id, ws.name)}
                        className="btn btn-secondary btn-sm"
                        style={{ color: 'var(--danger)', borderColor: 'rgba(239, 68, 68, 0.35)' }}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Starter Data & Danger Zone */}
        <div
          className="glass-card flex-col"
          style={{
            padding: '22px',
            gap: '14px',
            borderColor: 'rgba(239, 68, 68, 0.3)',
          }}
        >
          <h2
            style={{
              fontSize: '15px',
              fontWeight: 800,
              color: 'var(--danger)',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              borderBottom: '1px solid var(--border-color)',
              paddingBottom: '12px',
            }}
          >
            <AlertTriangle size={16} color="var(--danger)" /> Workspace Data Maintenance &amp; Danger Zone
          </h2>

          <div
            style={{
              padding: '14px',
              borderRadius: '10px',
              background: 'var(--code-bg)',
              border: '1px solid var(--border-color)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '12px',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ flex: 1, minWidth: '200px' }}>
              <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Sparkles size={14} color="var(--info)" /> Reset &amp; Seed Clean Quickstart Data
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '3px' }}>
                Clears the current workspace and populates a ready-to-run Sample Collection, Local Mock Endpoints, and Default Environment.
              </div>
            </div>
            <button
              type="button"
              disabled={processingClear}
              onClick={() => handleClearOrReseed(true)}
              className="btn btn-secondary btn-sm"
              style={{ borderColor: 'var(--info)', color: 'var(--info)' }}
            >
              Reset &amp; Seed Starter
            </button>
          </div>

          <div
            style={{
              padding: '14px',
              borderRadius: '10px',
              background: 'rgba(239, 68, 68, 0.06)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '12px',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ flex: 1, minWidth: '200px' }}>
              <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--danger)' }}>
                Wipe All Active Workspace Data
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '3px' }}>
                Permanently deletes all collections, endpoints, environments, test runs, comparison history, and mocks in the active workspace.
              </div>
            </div>
            <button
              type="button"
              disabled={processingClear}
              onClick={() => handleClearOrReseed(false)}
              className="btn btn-danger btn-sm"
              style={{ background: '#dc2626', color: 'white' }}
            >
              <Trash2 size={13} /> Wipe Workspace
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
