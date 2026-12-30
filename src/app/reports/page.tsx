'use client';

import React, { useState, useEffect, useCallback, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  FileText,
  Download,
  FileSpreadsheet,
  FileCode,
  Printer,
  ChevronDown,
  ChevronRight,
  Search,
  Trash2,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  ReportData,
  exportAsHTML,
  exportAsCSV,
  exportAsJSON,
  exportAsJUnitXML,
  exportAsExcelXLSX,
  exportAsPDF,
  openInteractiveParityReport,
  openAndPrintParityReport,
} from '@/lib/report-downloader';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';
import JsonDiffViewer from '@/components/JsonDiffViewer';
import CodeEditor from '@/components/CodeEditor';

function getGenericSampleReport(): ReportData {
  return {
    title: 'Sample Parity Audit — Orders Service v1 vs Orders Gateway v2',
    subtitle: 'Preview Executive Report (Run a Collection or Comparison to generate live PostgreSQL reports)',
    type: 'COMPARISON',
    generatedAt: new Date().toLocaleString(),
    baselineName: 'Orders Core API (v1)',
    targetName: 'Orders Microservice Gateway (v2)',
    environmentName: 'Staging QA',
    summary: {
      total: 3,
      passedOrMatched: 2,
      failedOrChanged: 1,
      rate: 66.7,
      avgLatencyMs: 54,
    },
    items: [
      {
        id: 'sample-1',
        name: 'GET /v1/orders',
        folder: 'Orders',
        method: 'GET',
        url: 'https://api-v2.example.com/v1/orders',
        baselineUrl: 'https://api-v1.example.com/v1/orders',
        status: 'MATCHED',
        verdict: 'EXACT MATCH',
        baselineStatus: 200,
        newStatus: 200,
        responseTime: 42,
        findingAudit: 'Status 200 OK — identical JSON response schema and values',
        baselineResponse: { status: 'ok', count: 2, items: [{ orderId: 'ORD-101', total: 99.5 }] },
        targetResponse: { status: 'ok', count: 2, items: [{ orderId: 'ORD-101', total: 99.5 }] },
      },
      {
        id: 'sample-2',
        name: 'POST /v1/orders/checkout',
        folder: 'Checkout',
        method: 'POST',
        url: 'https://api-v2.example.com/v1/orders/checkout',
        baselineUrl: 'https://api-v1.example.com/v1/orders/checkout',
        status: 'CHANGED',
        verdict: 'SCHEMA DRIFT',
        baselineStatus: 201,
        newStatus: 201,
        responseTime: 78,
        findingAudit: 'Target renamed currencyCode -> currency and added gatewayVersion',
        baselineResponse: { orderId: 'ORD-102', amount: 150, currencyCode: 'USD' },
        targetResponse: { orderId: 'ORD-102', amount: 150, currency: 'USD', gatewayVersion: '2.1' },
        bodyDifferences: [
          { path: 'currencyCode', baseline: 'USD', target: undefined, type: 'MISSING', severity: 'WARNING' },
          { path: 'currency', baseline: undefined, target: 'USD', type: 'ADDED', severity: 'INFO' },
        ],
      },
      {
        id: 'sample-3',
        name: 'GET /v1/health',
        folder: 'System',
        method: 'GET',
        url: 'https://api-v2.example.com/v1/health',
        baselineUrl: 'https://api-v1.example.com/v1/health',
        status: 'MATCHED',
        verdict: 'EXACT MATCH',
        baselineStatus: 200,
        newStatus: 200,
        responseTime: 18,
        findingAudit: 'Health probe 100% compliant',
        baselineResponse: { healthy: true },
        targetResponse: { healthy: true },
      },
    ],
  };
}

function ReportsHubInner() {
  const searchParams = useSearchParams();
  const { toast, confirm } = useToast();

  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);

  const [testRuns, setTestRuns] = useState<any[]>([]);
  const [comparisons, setComparisons] = useState<any[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'passed' | 'failed'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedItems, setExpandedItems] = useState<Record<number, boolean>>({});
  const [loading, setLoading] = useState(true);

  const loadReports = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/history?workspaceId=${encodeURIComponent(activeWorkspaceId || 'default-workspace-id')}`
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load reports');
      const runs = Array.isArray(data.runs) ? data.runs.filter((r: any) => r.type !== 'PERFORMANCE') : [];
      const comps = Array.isArray(data.comparisons) ? data.comparisons : [];
      setTestRuns(runs);
      setComparisons(comps);

      const urlRunId = searchParams.get('runId');
      setSelectedRunId((prev) => {
        if (urlRunId && (runs.some((r: any) => r.id === urlRunId) || comps.some((c: any) => c.id === urlRunId))) {
          return urlRunId;
        }
        if (prev && (runs.some((r: any) => r.id === prev) || comps.some((c: any) => c.id === prev))) {
          return prev;
        }
        if (comps.length > 0) return comps[0].id;
        if (runs.length > 0) return runs[0].id;
        return 'sample-preview';
      });
    } catch {
      // Ignore transient error
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, searchParams]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const buildActiveReport = (): ReportData | null => {
    if (selectedRunId === 'sample-preview') {
      return getGenericSampleReport();
    }

    const comp = comparisons.find((c) => c.id === selectedRunId);
    if (comp) {
      const diffs: any[] = Array.isArray(comp.diffs) ? comp.diffs : [];
      const summary = comp.summary || {};
      return {
        title: comp.name || 'API Parity Comparison Report',
        subtitle: `Mode: ${comp.mode} • ${summary.runLive ? 'Live HTTP Execution' : 'Static Schema Comparison'}`,
        type: 'COMPARISON',
        generatedAt: new Date(comp.createdAt).toLocaleString(),
        baselineName: summary.baselineName || 'Baseline Collection',
        targetName: summary.targetName || 'Target Collection',
        summary: {
          total: summary.totalEndpoints ?? diffs.length,
          passedOrMatched: summary.totalMatched ?? 0,
          failedOrChanged: summary.totalDiffs ?? 0,
          rate: summary.matchRate ?? 0,
        },
        items: diffs.map((d, idx) => ({
          id: `${comp.id}_${idx}`,
          index: idx + 1,
          name: d.name || d.endpoint || 'Endpoint',
          method: d.method || 'GET',
          url: d.url || d.baselineUrl || '',
          baselineUrl: d.baselineUrl || '',
          status: d.status === 'MATCHED' ? 'MATCHED' : 'CHANGED',
          verdict: d.verdict || d.status,
          findingAudit: d.findingAudit,
          baselineStatus: d.baselineStatusCode ?? d.baselineStatus ?? '-',
          newStatus: d.targetStatusCode ?? d.targetStatus ?? '-',
          responseTime: d.responseTime ?? 0,
          targetCurl: d.targetCurl,
          baselineCurl: d.baselineCurl,
          baselineResponse: d.baselineResponse ?? d.baselineBody,
          targetResponse: d.targetResponse ?? d.targetBody,
          bodyDifferences: (d.diffs || []).map((bd: any) => ({
            path: bd.path,
            baseline: bd.baselineValue,
            target: bd.targetValue,
            type: bd.type,
            severity: bd.severity,
            message: bd.message,
          })),
        })),
      };
    }

    const run = testRuns.find((r) => r.id === selectedRunId);
    if (run) {
      const results: any[] = Array.isArray(run.results) ? run.results : [];
      return {
        title: run.name || 'Collection Runner Report',
        subtitle: `Type: ${run.type} • Total Duration: ${run.durationMs || 0}ms`,
        type: run.type || 'COLLECTION',
        generatedAt: new Date(run.createdAt).toLocaleString(),
        summary: {
          total: run.totalTests ?? results.length,
          passedOrMatched: run.passedTests ?? 0,
          failedOrChanged: run.failedTests ?? 0,
          rate: run.passRate ?? 0,
          totalDurationMs: run.durationMs ?? 0,
        },
        items: results.map((r, idx) => ({
          id: r.id || `res_${idx}`,
          index: idx + 1,
          name: r.requestName,
          folder: r.requestData?.folder || 'General',
          method: r.method,
          url: r.url,
          status: r.status,
          verdict: r.status,
          statusCode: r.statusCode,
          newStatus: r.statusCode,
          responseTime: r.responseTime,
          targetCurl: r.requestData?.curl,
          targetResponse: r.responseData?.body,
          assertions: r.assertions || [],
          error: r.error,
        })),
      };
    }

    return null;
  };

  const activeReport = buildActiveReport();

  const handleDeleteCurrentReport = async () => {
    if (!selectedRunId || selectedRunId === 'sample-preview') return;
    const ok = await confirm({
      title: 'Delete Report?',
      message: 'Permanently delete this execution report from PostgreSQL?',
      confirmLabel: 'Delete Report',
      danger: true,
    });
    if (!ok) return;

    try {
      await fetch(`/api/history?id=${encodeURIComponent(selectedRunId)}`, { method: 'DELETE' });
      toast.success('Report Deleted');
      setSelectedRunId('');
      loadReports();
    } catch (err: any) {
      toast.error('Delete Failed', err.message);
    }
  };

  const handleClearAllReports = async () => {
    const ok = await confirm({
      title: 'Clear All Workspace Reports?',
      message: 'Delete all historical test runs and parity comparisons in this workspace?',
      confirmLabel: 'Clear All History',
      danger: true,
    });
    if (!ok) return;

    try {
      await fetch(
        `/api/history?clearAll=true&workspaceId=${encodeURIComponent(activeWorkspaceId || 'default-workspace-id')}`,
        { method: 'DELETE' }
      );
      toast.success('Workspace History Cleared');
      setSelectedRunId('sample-preview');
      loadReports();
    } catch (err: any) {
      toast.error('Clear Failed', err.message);
    }
  };

  const filteredItems = (activeReport?.items || []).filter((item) => {
    const isGood = item.status === 'PASSED' || item.status === 'MATCHED';
    if (statusFilter === 'passed' && !isGood) return false;
    if (statusFilter === 'failed' && isGood) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        (item.name || '').toLowerCase().includes(q) ||
        (item.url || '').toLowerCase().includes(q) ||
        (item.method || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const slug = (activeReport?.title || 'apiforge_report')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, 48);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '22px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '10px' }}>
            <FileText size={22} color="var(--info)" /> Executive QA &amp; Parity Reports Hub
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Inspect historical runs &amp; comparisons and export multi-sheet Excel (.xlsx), Vector PDF (.pdf), Interactive HTML, CSV, and JUnit XML
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '12px',
              cursor: 'pointer',
              padding: '6px 10px',
              borderRadius: '8px',
              background: 'var(--bg-inset)',
              border: '1px solid var(--border-color)',
            }}
          >
            <input
              type="checkbox"
              checked={settings.maskSecretsInReports}
              onChange={(e) => updateSettings({ maskSecretsInReports: e.target.checked })}
            />
            <ShieldCheck size={14} color="var(--success)" /> Mask Tokens in Exports
          </label>

          <button type="button" onClick={loadReports} className="btn btn-secondary btn-sm">
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>

          {(testRuns.length > 0 || comparisons.length > 0) && (
            <button type="button" onClick={handleClearAllReports} className="btn btn-danger btn-sm">
              <Trash2 size={13} /> Clear All
            </button>
          )}
        </div>
      </div>

      {/* Report Selector & Export Toolbar */}
      <div className="glass-card space-y-4">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: '280px' }}>
            <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
              Select Execution or Parity Report
            </label>
            <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
              <select
                className="form-select"
                style={{ flex: 1 }}
                value={selectedRunId}
                onChange={(e) => {
                  setSelectedRunId(e.target.value);
                  setExpandedItems({});
                }}
              >
                {comparisons.length > 0 && (
                  <optgroup label="Parity Comparisons">
                    {comparisons.map((c) => (
                      <option key={c.id} value={c.id}>
                        [PARITY] {c.name} ({new Date(c.createdAt).toLocaleString()})
                      </option>
                    ))}
                  </optgroup>
                )}
                {testRuns.length > 0 && (
                  <optgroup label="Collection & Suite Runs">
                    {testRuns.map((r) => (
                      <option key={r.id} value={r.id}>
                        [{r.type}] {r.name} — {r.passRate}% ({new Date(r.createdAt).toLocaleString()})
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Sample Preview">
                  <option value="sample-preview">[SAMPLE] Orders Service v1 vs v2 Parity Preview</option>
                </optgroup>
              </select>

              {selectedRunId && selectedRunId !== 'sample-preview' && (
                <button
                  type="button"
                  onClick={handleDeleteCurrentReport}
                  className="btn btn-danger btn-sm"
                  title="Delete selected report"
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          </div>

          {activeReport && (
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                onClick={() => openInteractiveParityReport(activeReport, settings.maskSecretsInReports)}
                className="btn btn-primary btn-sm"
              >
                <ExternalLink size={13} /> Interactive HTML
              </button>
              <button
                type="button"
                onClick={() => exportAsExcelXLSX(slug, activeReport, settings.maskSecretsInReports)}
                className="btn btn-secondary btn-sm"
              >
                <FileSpreadsheet size={13} color="var(--success)" /> Excel (.xlsx)
              </button>
              <button
                type="button"
                onClick={() => exportAsPDF(slug, activeReport, settings.maskSecretsInReports)}
                className="btn btn-secondary btn-sm"
              >
                <FileText size={13} color="var(--danger)" /> PDF (.pdf)
              </button>
              <button
                type="button"
                onClick={() => exportAsHTML(slug, activeReport, settings.maskSecretsInReports)}
                className="btn btn-secondary btn-sm"
              >
                <FileCode size={13} color="var(--info)" /> .HTML
              </button>
              <button
                type="button"
                onClick={() => exportAsCSV(slug, activeReport)}
                className="btn btn-secondary btn-sm"
              >
                .CSV
              </button>
              <button
                type="button"
                onClick={() => exportAsJUnitXML(slug, activeReport.title, activeReport.items)}
                className="btn btn-secondary btn-sm"
              >
                JUnit .XML
              </button>
              <button
                type="button"
                onClick={() => exportAsJSON(slug, activeReport, settings.maskSecretsInReports)}
                className="btn btn-secondary btn-sm"
              >
                <Download size={12} /> .JSON
              </button>
              <button
                type="button"
                onClick={() => openAndPrintParityReport(activeReport, settings.maskSecretsInReports)}
                className="btn btn-secondary btn-sm"
              >
                <Printer size={12} /> Print
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Active Report Summary & Detailed Items */}
      {activeReport && (
        <div className="space-y-4">
          <div className="grid-cols-4">
            <div className="glass-card">
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 700 }}>Total Evaluated</div>
              <div style={{ fontSize: '26px', fontWeight: 800, marginTop: '6px' }}>
                {activeReport.summary.total}
              </div>
            </div>
            <div className="glass-card">
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 700 }}>Passed / Matched</div>
              <div style={{ fontSize: '26px', fontWeight: 800, color: 'var(--success)', marginTop: '6px' }}>
                {activeReport.summary.passedOrMatched}
              </div>
            </div>
            <div className="glass-card">
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 700 }}>Failed / Diverged</div>
              <div style={{ fontSize: '26px', fontWeight: 800, color: 'var(--danger)', marginTop: '6px' }}>
                {activeReport.summary.failedOrChanged}
              </div>
            </div>
            <div className="glass-card">
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 700 }}>Pass / Compatibility Rate</div>
              <div style={{ fontSize: '26px', fontWeight: 800, color: 'var(--info)', marginTop: '6px' }}>
                {activeReport.summary.rate}%
              </div>
            </div>
          </div>

          <div className="glass-card space-y-4">
            <div className="flex items-center justify-between" style={{ gap: '10px', flexWrap: 'wrap' }}>
              <div style={{ position: 'relative', flex: 1, minWidth: '240px' }}>
                <Search size={14} style={{ position: 'absolute', left: 12, top: '10px', color: 'var(--text-dim)' }} />
                <input
                  className="form-input"
                  style={{ paddingLeft: '34px' }}
                  placeholder="Filter endpoints..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', gap: '6px' }}>
                {(['all', 'passed', 'failed'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setStatusFilter(t)}
                    className={statusFilter === t ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
                    style={{ textTransform: 'capitalize' }}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {filteredItems.map((item, idx) => {
                const isOpen = !!expandedItems[idx];
                const isGood = item.status === 'PASSED' || item.status === 'MATCHED';
                const isComparison = item.baselineResponse !== undefined;

                return (
                  <div
                    key={item.id || idx}
                    style={{
                      borderRadius: '10px',
                      background: 'var(--code-bg)',
                      border: isOpen ? '1px solid var(--primary)' : '1px solid var(--border-color)',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      onClick={() => setExpandedItems((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                      style={{
                        padding: '12px 16px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        cursor: 'pointer',
                        gap: '10px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        <span className={`badge badge-${(item.method || 'GET').toLowerCase()}`}>
                          {item.method}
                        </span>
                        <span style={{ fontWeight: 700, fontSize: '13.5px' }}>{item.name}</span>
                        <span className="font-mono" style={{ fontSize: '11px', color: 'var(--text-dim)' }}>
                          {item.url}
                        </span>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        {item.responseTime !== undefined && (
                          <span className="font-mono" style={{ fontSize: '11.5px', color: 'var(--warning)' }}>
                            {item.responseTime}ms
                          </span>
                        )}
                        <span className={`badge ${isGood ? 'badge-passed' : 'badge-failed'}`}>
                          {item.verdict || item.status}
                        </span>
                      </div>
                    </div>

                    {isOpen && (
                      <div
                        style={{
                          padding: '14px 16px',
                          borderTop: '1px solid var(--border-color)',
                          background: 'var(--code-bg)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '12px',
                        }}
                      >
                        {(item.findingAudit || item.error) && (
                          <div style={{ fontSize: '12px', color: 'var(--info)' }}>
                            <strong>Audit Finding:</strong> {item.findingAudit || item.error}
                          </div>
                        )}

                        {isComparison ? (
                          <JsonDiffViewer
                            baseline={item.baselineResponse}
                            target={item.targetResponse}
                            baselineTitle={`Baseline (HTTP ${item.baselineStatus ?? '-'})`}
                            targetTitle={`Target (HTTP ${item.newStatus ?? '-'})`}
                          />
                        ) : (
                          <CodeEditor
                            value={
                              typeof item.targetResponse === 'object'
                                ? JSON.stringify(item.targetResponse, null, 2)
                                : String(item.targetResponse ?? '')
                            }
                            readOnly
                            language="json"
                            label={`RESPONSE PAYLOAD (HTTP ${item.statusCode ?? '-'})`}
                            minHeight="160px"
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ReportsPage() {
  return (
    <Suspense fallback={<div style={{ padding: '32px', color: 'var(--text-muted)' }}>Loading Reports Hub...</div>}>
      <ReportsHubInner />
    </Suspense>
  );
}
